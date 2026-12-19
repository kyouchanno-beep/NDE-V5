import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDefaultEvalConfig, type EvalWorkbenchStoredConfig } from "./config-store.ts";
import {
  buildPilotCells,
  getPilotScenarios,
  PILOT_ARM_ORDER,
} from "./v534-prose-pilot-datasets.ts";
import {
  exportPilotRunArtifact,
  getPilotCatalog,
  previewPilotPreflight,
  runV534ProsePilot,
} from "./v534-prose-pilot-runner.ts";

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), "nde-v534-pilot-test-"));
}

function makeTestConfig(overrides?: Partial<EvalWorkbenchStoredConfig["prose"]>): EvalWorkbenchStoredConfig {
  const cfg = createDefaultEvalConfig();
  cfg.prose = {
    ...cfg.prose,
    provider: "openai",
    baseUrl: "https://mock-prose.example.com/v1",
    apiKey: "sk-mock-prose-secret-12345",
    model: "mock-prose-v1",
    temperature: 0.7,
    maxTokens: 2048,
    reuseBrain: false,
    ...overrides,
  };
  cfg.execution.delayMsBetweenCalls = 0;
  cfg.execution.maxCallsPerRun = 20;
  cfg.execution.maxBudgetUsd = 10;
  return cfg;
}

function makeMockOpenAiResponse(content: string, model = "mock-prose-v1", finishReason = "stop") {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-mock",
      object: "chat.completion",
      model,
      choices: [
        {
          index: 0,
          message: { role: "assistant", content },
          finish_reason: finishReason,
        },
      ],
      usage: { prompt_tokens: 420, completion_tokens: 180, total_tokens: 600 },
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

test("WP-B-1 (Dataset Fairness, Frozen Arm B Integrity, Anti-Peeking & Zero Backstage Provenance Leak)", () => {
  const scenarios = getPilotScenarios();
  assert.equal(scenarios.length, 2, "Must have exactly 2 brand-new scenarios (S1 & S2)");

  const allCells = buildPilotCells("pilot_all_14");
  const s1Cells = buildPilotCells("pilot_s1_7");
  const s2Cells = buildPilotCells("pilot_s2_7");
  assert.equal(allCells.length, 14);
  assert.equal(s1Cells.length, 7);
  assert.equal(s2Cells.length, 7);

  // E_s must run on BOTH S1 and S2 (never cherry-picked)
  assert.ok(s1Cells.some((c) => c.arm === "E_s"));
  assert.ok(s2Cells.some((c) => c.arm === "E_s"));

  for (const sc of scenarios) {
    // Frozen V5.3.3 Arm B SHA-256 must match verbatim
    const actualSha = createHash("sha256").update(sc.frozenV533ArmBText).digest("hex");
    assert.equal(actualSha, sc.frozenV533ArmBSha256, `${sc.shortCode} frozen Arm B SHA-256 mismatch`);

    const scCells = allCells.filter((c) => c.scenarioId === sc.scenarioId);
    assert.deepEqual(
      scCells.map((c) => c.arm),
      PILOT_ARM_ORDER
    );

    // Byte-identical shared prompt hash across all 7 arms
    const sharedHashes = new Set(scCells.map((c) => c.sharedPromptHash));
    assert.equal(sharedHashes.size, 1, `${sc.shortCode} must share byte-identical public context & player input across all 7 arms`);

    // Arm A has zero guidance
    const armA = scCells.find((c) => c.arm === "A")!;
    assert.equal(armA.guidanceBlock, "");
    assert.ok(!armA.userPrompt.includes("<director_guidance"));

    // Arm C has zero character-understanding or thinking-prompt additions
    const armC = scCells.find((c) => c.arm === "C")!;
    assert.ok(!armC.guidanceBlock.includes("人物与关系归纳参考"));
    assert.ok(!armC.guidanceBlock.includes("视角启发"));

    // Arm D adds character understanding only; E_q & E_s add thinking support only; F combines D + E_q
    const armD = scCells.find((c) => c.arm === "D")!;
    const armEq = scCells.find((c) => c.arm === "E_q")!;
    const armEs = scCells.find((c) => c.arm === "E_s")!;
    const armF = scCells.find((c) => c.arm === "F")!;
    assert.ok(armD.guidanceBlock.includes("人物与关系归纳参考"));
    assert.ok(!armD.guidanceBlock.includes("视角启发"));
    assert.ok(!armEq.guidanceBlock.includes("人物与关系归纳参考"));
    assert.ok(armEq.guidanceBlock.includes("视角启发"));
    assert.ok(armEq.guidanceBlock.includes("？"), "E_q must use interrogative syntax");
    assert.ok(!armEs.guidanceBlock.includes("人物与关系归纳参考"));
    assert.ok(armEs.guidanceBlock.includes("视角启发"));
    assert.ok(!armEs.guidanceBlock.includes("？"), "E_s must use declarative syntax without question marks");
    assert.ok(armF.guidanceBlock.includes("人物与关系归纳参考"));
    assert.ok(armF.guidanceBlock.includes("视角启发"));

    // Zero backstage provenance or arm label leakage into ANY prose prompt
    for (const cell of scCells) {
      for (const guard of sc.backstageLeakGuards) {
        assert.ok(
          !cell.systemPrompt.includes(guard) && !cell.userPrompt.includes(guard),
          `Backstage marker "${guard}" leaked into prose prompt of ${cell.cellId}`
        );
      }
      for (const prov of sc.characterUnderstandingProvenance) {
        assert.ok(
          !cell.userPrompt.includes(prov.itemId),
          `Provenance ID ${prov.itemId} leaked into prose prompt of ${cell.cellId}`
        );
        assert.ok(
          !cell.userPrompt.includes(prov.supportingEvidence),
          `Backstage supportingEvidence leaked into prose prompt of ${cell.cellId}`
        );
      }
    }
  }

  // Strict time-lag anti-peeking check on S2 pivot scenario
  for (const arm of ["C", "D", "E_q", "E_s", "F"] as const) {
    const cell = s2Cells.find((c) => c.arm === arm)!;
    assert.ok(
      !cell.guidanceBlock.includes("留存数字先放一放") &&
        !cell.guidanceBlock.includes("你也别藏着了") &&
        !cell.guidanceBlock.includes("画了红圈"),
      `S2 ${arm} guidance must NEVER peek at F32 player pivot input`
    );
  }
});

test("WP-B-2 (Full 14-Call Offline Mock Run, Cache Reuse, Retry-Failed, Preflight Guards & 4 Strict Exports)", async () => {
  const tmp = makeTempDir();
  try {
    const config = makeTestConfig();

    // 1) Preflight high-cost guard blocks reuseBrain=true without confirmReuseBrain=true (0 HTTP)
    const reuseBrainCfg = makeTestConfig({ reuseBrain: true });
    let guardCalls = 0;
    const blockedReuse = await runV534ProsePilot({
      pack: "pilot_s1_7",
      localDir: tmp,
      configOverride: reuseBrainCfg,
      fetchImpl: (async () => {
        guardCalls += 1;
        return makeMockOpenAiResponse("should not run");
      }) as typeof fetch,
    });
    assert.equal(blockedReuse.status, "failed_preflight");
    assert.equal(guardCalls, 0, "High-cost reuseBrain guard must block with 0 HTTP calls");

    // 2) Preflight expectedModel mismatch blocks with 0 HTTP
    const blockedModel = await runV534ProsePilot({
      pack: "pilot_s1_7",
      expectedModel: "wrong-model-id",
      localDir: tmp,
      configOverride: config,
      fetchImpl: (async () => {
        guardCalls += 1;
        return makeMockOpenAiResponse("should not run");
      }) as typeof fetch,
    });
    assert.equal(blockedModel.status, "failed_preflight");
    assert.equal(guardCalls, 0, "expectedModel mismatch must block with 0 HTTP calls");

    // 3) Full 14-call mock run: exactly 14 prose HTTP dispatches, 0 Brain/Sync/Judge
    let liveCallCount = 0;
    const run14 = await runV534ProsePilot({
      pack: "pilot_all_14",
      cachePolicy: "force_resample",
      blindSeed: "pilot-seed-v534",
      localDir: tmp,
      configOverride: config,
      fetchImpl: (async (_input, init) => {
        liveCallCount += 1;
        const body = JSON.parse(String(init?.body || "{}"));
        const prompt = String(body?.messages?.[1]?.content || "");
        const tag = prompt.includes("清墨斋") ? "茶香袅袅，许微抬手将素瓷杯推近半寸。" : "会议室内灯光微冷，顾清和翻开附件第三页。";
        return makeMockOpenAiResponse(`第 ${liveCallCount} 份模拟正文：${tag} 双方顺着当下话头自然推进到接球处收笔。`);
      }) as typeof fetch,
    });

    assert.equal(run14.status, "completed");
    assert.equal(liveCallCount, 14);
    assert.equal(run14.metrics.okUnits, 14);
    assert.equal(run14.metrics.actualHttpDispatches, 14);
    assert.equal(run14.metrics.proseHttpDispatches, 14);
    assert.equal(run14.metrics.brainHttpDispatches, 0);
    assert.equal(run14.metrics.syncHttpDispatches, 0);
    assert.equal(run14.metrics.judgeHttpDispatches, 0);
    assert.equal(run14.blindGroups.length, 2);
    assert.equal(run14.blindGroups[0].slots.length, 7);
    assert.equal(run14.blindGroups[1].slots.length, 7);

    // 4) Strict anonymous blind packet & reveal key & full report & raw JSON exports
    const blindExp = exportPilotRunArtifact(run14, "blind_packet_md");
    const revealExp = exportPilotRunArtifact(run14, "reveal_key_json");
    const reportExp = exportPilotRunArtifact(run14, "report_md");
    const rawExp = exportPilotRunArtifact(run14, "raw_json");

    // Zero leakage of arm names, internal IDs, guidance tags, or backstage provenance in blind packet
    for (const forbidden of [
      "Arm A",
      "Arm B",
      "Arm C",
      "Arm D",
      "Arm E_q",
      "Arm E_s",
      "Arm F",
      "PILOT_S1_DAILY",
      "PILOT_S2_PIVOT",
      "<director_guidance",
      "人物与关系归纳参考",
      "视角启发",
      "S1-CU-1",
      "S2-CU-1",
      "sk-mock-prose-secret",
    ]) {
      assert.ok(
        !blindExp.content.includes(forbidden),
        `Blind packet MUST NOT contain "${forbidden}"`
      );
    }

    const revealParsed = JSON.parse(revealExp.content);
    assert.equal(revealParsed.groups.length, 2);
    const revealedArmsS1 = revealParsed.groups[0].slots.map((s: { arm: string }) => s.arm).sort();
    assert.deepEqual(revealedArmsS1, [...PILOT_ARM_ORDER].sort());

    // Full report includes B->C diff, backstage provenance, frozen Arm B hash, and non-overclaim disclaimer
    assert.ok(reportExp.content.includes("B -> C"));
    assert.ok(reportExp.content.includes("S1-CU-1"));
    assert.ok(reportExp.content.includes("S2-CU-1"));
    assert.ok(reportExp.content.includes("正文模型接收端上限潜力"));
    assert.ok(reportExp.content.includes("方向性先导实验"));
    assert.ok(!reportExp.content.includes("sk-mock-prose-secret"));

    const rawParsed = JSON.parse(rawExp.content);
    assert.equal(rawParsed.runId, run14.runId);
    assert.equal(rawParsed.cells.length, 14);

    // 5) Cache reuse: second run with reuse_cached_ok makes 0 HTTP calls!
    let cacheRunCalls = 0;
    const cachedRun = await runV534ProsePilot({
      pack: "pilot_all_14",
      cachePolicy: "reuse_cached_ok",
      localDir: tmp,
      configOverride: config,
      fetchImpl: (async () => {
        cacheRunCalls += 1;
        return makeMockOpenAiResponse("unexpected live call");
      }) as typeof fetch,
    });
    assert.equal(cachedRun.status, "completed");
    assert.equal(cacheRunCalls, 0);
    assert.equal(cachedRun.metrics.cacheHits, 14);
    assert.equal(cachedRun.metrics.actualHttpDispatches, 0);

    // 6) Catalog & preflight preview reflect cached status cleanly
    const catalog = getPilotCatalog(tmp, config);
    assert.equal(catalog.cachedOkTotal, 14);
    const preview = previewPilotPreflight({
      pack: "pilot_s2_7",
      cachePolicy: "reuse_cached_ok",
      localDir: tmp,
      configOverride: config,
    });
    assert.equal(preview.totalUnits, 7);
    assert.equal(preview.cachedUnits, 7);
    assert.equal(preview.plannedLiveHttpCalls, 0);
    assert.equal(preview.brainCalls, 0);
    assert.equal(preview.syncCalls, 0);
    assert.equal(preview.judgeCalls, 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("WP-B-3 (Failure, Truncation & Model-Mismatch Handling): strict single dispatch never auto-retries, excludes bad outputs from cache & blind review, and retry-via-cache only re-calls failed cells", async () => {
  const tmp = makeTempDir();
  try {
    const config = makeTestConfig();
    let calls = 0;
    const partialRun = await runV534ProsePilot({
      pack: "pilot_s1_7",
      cachePolicy: "force_resample",
      localDir: tmp,
      configOverride: config,
      fetchImpl: (async () => {
        calls += 1;
        if (calls === 2) {
          return new Response("upstream error", { status: 500 });
        }
        if (calls === 3) {
          return makeMockOpenAiResponse("半截被截断的正文...", "mock-prose-v1", "length");
        }
        if (calls === 4) {
          return makeMockOpenAiResponse("错误模型输出", "totally-different-model", "stop");
        }
        return makeMockOpenAiResponse(`完整正常正文 #${calls}。`);
      }) as typeof fetch,
    });

    assert.equal(calls, 7, "Strict single dispatch MUST NOT auto-retry HTTP 500");
    assert.equal(partialRun.status, "partial");
    assert.equal(partialRun.metrics.okUnits, 4);
    assert.equal(partialRun.metrics.failedUnits, 1);
    assert.equal(partialRun.metrics.incompleteUnits, 1);
    assert.equal(partialRun.metrics.modelMismatchUnits, 1);
    assert.equal(partialRun.cells[1].status, "failed");
    assert.equal(partialRun.cells[1].actualNetworkDispatches, 1);
    assert.equal(partialRun.cells[2].status, "incomplete");
    assert.equal(partialRun.cells[3].status, "model_mismatch");
    // Only the 4 valid OK cells enter blind review
    assert.equal(partialRun.blindGroups[0].slots.length, 4);

    // Retry using reuse_cached_ok: 4 cached OK cells hit cache, ONLY the 3 non-OK cells dispatch!
    let retryCalls = 0;
    const recovered = await runV534ProsePilot({
      pack: "pilot_s1_7",
      cachePolicy: "reuse_cached_ok",
      localDir: tmp,
      configOverride: config,
      fetchImpl: (async () => {
        retryCalls += 1;
        return makeMockOpenAiResponse(`补跑成功正文 #${retryCalls}。`);
      }) as typeof fetch,
    });
    assert.equal(retryCalls, 3, "Only failed/incomplete/mismatch cells should be re-dispatched");
    assert.equal(recovered.status, "completed");
    assert.equal(recovered.metrics.cacheHits, 4);
    assert.equal(recovered.metrics.actualHttpDispatches, 3);
    assert.equal(recovered.metrics.okUnits, 7);
    assert.equal(recovered.blindGroups[0].slots.length, 7);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
