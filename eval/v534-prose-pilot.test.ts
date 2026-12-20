import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  createDefaultEvalConfig,
  saveEvalConfig,
  type EvalWorkbenchStoredConfig,
} from "./config-store.ts";
import {
  FROZEN_V533_BUNDLE_SHA256,
  reproduceAllPilotBaselines,
} from "./v534-pilot-baselines.ts";
import {
  buildPilotCells,
  buildPilotProseUserPrompt,
  getPilotScenarios,
  PILOT_ARM_ORDER,
} from "./v534-prose-pilot-datasets.ts";
import {
  computePilotCellCacheKey,
  exportPilotRunArtifact,
  getPilotCatalog,
  normalizeSafeEndpoint,
  previewPilotPreflight,
  runV534ProsePilot,
} from "./v534-prose-pilot-runner.ts";

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), "nde-v534-pilot-test-"));
}

function makeTestConfig(
  proseOverrides?: Partial<EvalWorkbenchStoredConfig["prose"]>,
  execOverrides?: Partial<EvalWorkbenchStoredConfig["execution"]>
): EvalWorkbenchStoredConfig {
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
    ...proseOverrides,
  };
  cfg.execution = {
    ...cfg.execution,
    delayMsBetweenCalls: 0,
    maxCallsPerRun: 20,
    maxBudgetUsd: 10,
    ...execOverrides,
  };
  return cfg;
}

function makeMockOpenAiResponse(
  content: string,
  model = "mock-prose-v1",
  finishReason = "stop",
  usage = { prompt_tokens: 420, completion_tokens: 180, total_tokens: 600 }
) {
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
      usage,
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

test("WP-B-1 (Authentic Frozen V5.3.3 Arm B & WP-A Arm C Reproduction, Independent SHA-256, Anti-Peeking & Multi-Input Robustness)", () => {
  // Verify NDE-V5.3.3.json on disk is strictly untouched
  const bundleBytes = readFileSync(resolve(process.cwd(), "NDE-V5.3.3.json"));
  const diskBundleSha = createHash("sha256").update(bundleBytes).digest("hex");
  assert.equal(
    diskBundleSha,
    FROZEN_V533_BUNDLE_SHA256,
    "NDE-V5.3.3.json MUST remain byte-for-byte untouched"
  );

  const reproduced = reproduceAllPilotBaselines();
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
    const rep = reproduced[sc.shortCode];
    assert.ok(rep, `Missing reproduced baseline for ${sc.shortCode}`);

    // Authentic reproduction check: datasets Arm B & Arm C match live execution of frozen NDE-V5.3.3.json & current WP-A byte-for-byte
    assert.equal(sc.frozenV533SourceBundleSha256, FROZEN_V533_BUNDLE_SHA256);
    assert.equal(sc.baselineFixtureInputSha256, rep.fixtureInputHash);
    assert.equal(sc.frozenV533ArmBText, rep.frozenV533ArmB.d0Text);
    assert.equal(sc.frozenV533ArmBSha256, rep.frozenV533ArmB.d0Sha256);
    assert.equal(
      createHash("sha256").update(sc.frozenV533ArmBText, "utf-8").digest("hex"),
      sc.frozenV533ArmBSha256,
      `${sc.shortCode} hardcoded frozen Arm B SHA-256 mismatch`
    );

    assert.equal(sc.armCText, rep.currentWpAArmC.d0Text);
    assert.equal(sc.armCSha256, rep.currentWpAArmC.d0Sha256);
    assert.equal(sc.armCMatchesActualWpA, true);
    assert.equal(
      createHash("sha256").update(sc.armCText, "utf-8").digest("hex"),
      sc.armCSha256,
      `${sc.shortCode} hardcoded WP-A Arm C SHA-256 mismatch`
    );
    assert.notEqual(
      sc.frozenV533ArmBSha256,
      sc.armCSha256,
      `${sc.shortCode} Arm B (frozen V5.3.3) and Arm C (current WP-A) must differ due to real WP-A fixes`
    );

    // No artificial directorial bans in sharedContext
    const sharedText = [
      sc.sharedContext.publicWorldAndCardSetup,
      ...sc.sharedContext.longTermHistoryMilestones,
      ...sc.sharedContext.npcKnowledgeBoundaries,
      ...sc.sharedContext.unconfirmedOrPrivateWalls,
    ].join("\n");
    assert.ok(!/严禁.*编造/.test(sharedText), `${sc.shortCode} sharedContext must not contain artificial directorial bans`);
    assert.ok(!sharedText.includes("没有突发变故"), `${sc.shortCode} sharedContext must not contain artificial anti-drama ban`);

    // 4 alternative player inputs per scenario for offline anti-peeking review
    assert.equal(sc.alternativePlayerInputs.length, 4, `${sc.shortCode} must provide 4 alternative player inputs`);
    const scCells = allCells.filter((c) => c.scenarioId === sc.scenarioId);
    assert.deepEqual(
      scCells.map((c) => c.arm),
      PILOT_ARM_ORDER
    );

    // Byte-identical shared prompt hash across all 7 arms
    const sharedHashes = new Set(scCells.map((c) => c.sharedPromptHash));
    assert.equal(
      sharedHashes.size,
      1,
      `${sc.shortCode} must share byte-identical public context & player input across all 7 arms`
    );

    // Arm A has zero guidance
    const armA = scCells.find((c) => c.arm === "A")!;
    assert.equal(armA.guidanceBlock, "");
    assert.ok(!armA.userPrompt.includes("<director_guidance"));

    // Arm C has zero character-understanding or thinking-prompt additions
    const armC = scCells.find((c) => c.arm === "C")!;
    assert.ok(!armC.guidanceBlock.includes("人物与关系参考"));
    assert.ok(!armC.guidanceBlock.includes("写前视角参照"));

    // Arm D adds character understanding only; E_q & E_s add thinking support only; F combines D + E_q
    const armD = scCells.find((c) => c.arm === "D")!;
    const armEq = scCells.find((c) => c.arm === "E_q")!;
    const armEs = scCells.find((c) => c.arm === "E_s")!;
    const armF = scCells.find((c) => c.arm === "F")!;
    assert.ok(armD.guidanceBlock.includes("人物与关系参考"));
    assert.ok(!armD.guidanceBlock.includes("写前视角参照"));
    assert.ok(!armEq.guidanceBlock.includes("人物与关系参考"));
    assert.ok(armEq.guidanceBlock.includes("写前视角参照"));
    assert.ok(armEq.guidanceBlock.includes("？"), "E_q must use interrogative syntax");
    assert.ok(!armEs.guidanceBlock.includes("人物与关系参考"));
    assert.ok(armEs.guidanceBlock.includes("写前视角参照"));
    assert.ok(!armEs.guidanceBlock.includes("？"), "E_s must use declarative syntax without question marks");
    assert.ok(armF.guidanceBlock.includes("人物与关系参考"));
    assert.ok(armF.guidanceBlock.includes("写前视角参照"));

    // Zero backstage provenance or arm label leakage into ANY prose prompt (default + all 4 alternative inputs)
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

      for (const alt of sc.alternativePlayerInputs) {
        const altPrompt = buildPilotProseUserPrompt(sc, cell.arm, alt.text);
        assert.ok(altPrompt.includes(alt.text), `${sc.shortCode}/${cell.arm} alt prompt should include ${alt.inputId}`);
        assert.ok(
          !altPrompt.includes(sc.latestPlayerInput.text),
          `${sc.shortCode}/${cell.arm} alt prompt must replace default player input`
        );
        if (cell.guidanceBlock) {
          assert.ok(
            altPrompt.includes(cell.guidanceBlock),
            `${sc.shortCode}/${cell.arm} pre-turn guidance block must stay invariant across alternative player inputs`
          );
        }
        for (const guard of sc.backstageLeakGuards) {
          assert.ok(!altPrompt.includes(guard), `Backstage marker "${guard}" leaked in alt prompt ${alt.inputId}`);
        }
      }
    }
  }

  // Strict time-lag anti-peeking check on S1 (no F46 peeking) & S2 (no F32 peeking)
  for (const arm of ["C", "D", "E_q", "E_s", "F"] as const) {
    const s1Cell = s1Cells.find((c) => c.arm === arm)!;
    assert.ok(
      !s1Cell.guidanceBlock.includes("芝麻酥") &&
        !s1Cell.guidanceBlock.includes("冷饼") &&
        !s1Cell.guidanceBlock.includes("晚饭") &&
        !s1Cell.guidanceBlock.includes("干净案角"),
      `S1 ${arm} guidance must NEVER peek at F46 player input`
    );

    const s2Cell = s2Cells.find((c) => c.arm === arm)!;
    assert.ok(
      !s2Cell.guidanceBlock.includes("留存数字先放一放") &&
        !s2Cell.guidanceBlock.includes("你也别藏着了") &&
        !s2Cell.guidanceBlock.includes("画了红圈") &&
        !s2Cell.guidanceBlock.includes("拆了先说"),
      `S2 ${arm} guidance must NEVER peek at F32 player pivot input`
    );
  }
});

test("WP-B-2 (Full 14-Call Offline Mock Run, Cache Reuse, Preflight Guards & Enriched Anonymous Blind Packet)", async () => {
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
        const tag = prompt.includes("清墨斋")
          ? "茶香袅袅，许微抬手将素瓷杯推近半寸。"
          : "会议室内灯光微冷，顾清和翻开附件第三页。";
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

    // 4) Strict anonymous blind packet (enriched with full review context + neutral rubric) & other exports
    const blindExp = exportPilotRunArtifact(run14, "blind_packet_md");
    const revealExp = exportPilotRunArtifact(run14, "reveal_key_json");
    const reportExp = exportPilotRunArtifact(run14, "report_md");
    const rawExp = exportPilotRunArtifact(run14, "raw_json");

    // Must contain complete review context for fair blind evaluation
    for (const requiredContext of [
      "中性盲评观察维度",
      "共享评审上下文",
      "已确认长期经历与关系演变",
      "各方知情边界",
      "尚未公开或未确认的信息范围",
      "近期公开对话历史",
      "玩家本轮最新输入",
      "清墨斋",
      "灰塔社",
      "芝麻酥",
      "画了红圈",
    ]) {
      assert.ok(
        blindExp.content.includes(requiredContext),
        `Blind packet must include full review context "${requiredContext}"`
      );
    }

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
      "开放视角参照",
      "S1-CU-1",
      "S2-CU-1",
      "sk-mock-prose-secret",
    ]) {
      assert.ok(!blindExp.content.includes(forbidden), `Blind packet MUST NOT contain "${forbidden}"`);
    }

    const revealParsed = JSON.parse(revealExp.content);
    assert.equal(revealParsed.groups.length, 2);
    const revealedArmsS1 = revealParsed.groups[0].slots.map((s: { arm: string }) => s.arm).sort();
    assert.deepEqual(revealedArmsS1, [...PILOT_ARM_ORDER].sort());

    // Full report includes B->C diff, real bundle SHA-256, backstage provenance, and non-overclaim disclaimer
    assert.ok(reportExp.content.includes("B -> C"));
    assert.ok(reportExp.content.includes(FROZEN_V533_BUNDLE_SHA256));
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
    assert.equal(preview.expectedExecutableLiveCalls, 0);
    assert.equal(preview.expectedSkippedBudgetUnits, 0);
    assert.equal(preview.brainCalls, 0);
    assert.equal(preview.syncCalls, 0);
    assert.equal(preview.judgeCalls, 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("WP-B-3 (Failure, Truncation & Model-Mismatch Handling): strict single dispatch never auto-retries, counts failed dispatches, and retry-via-cache only re-calls failed cells", async () => {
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
    assert.equal(partialRun.metrics.actualHttpDispatches, 7);
    assert.equal(partialRun.cells[1].status, "failed");
    assert.equal(partialRun.cells[1].actualNetworkDispatches, 1);
    assert.equal(partialRun.cells[2].status, "incomplete");
    assert.equal(partialRun.cells[3].status, "model_mismatch");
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

test("WP-B-4 (P0 Budget Guard): strict maxCalls < pack size, strict maxBudgetUsd < $1, global ceiling clamping, cache resume & unknown pricing warnings", async () => {
  const tmp = makeTempDir();
  try {
    // Case 1: maxCallsPerRun = 1 on pilot_all_14 MUST NEVER auto-raise to 14!
    const cap1Config = makeTestConfig(
      { inputUsdPer1M: 2.0, outputUsdPer1M: 8.0 },
      { maxCallsPerRun: 1, maxBudgetUsd: 5 }
    );
    const preflightCap1 = previewPilotPreflight({
      pack: "pilot_all_14",
      cachePolicy: "reuse_cached_ok",
      localDir: tmp,
      configOverride: cap1Config,
    });
    assert.equal(preflightCap1.effectiveMaxCalls, 1);
    assert.equal(preflightCap1.plannedLiveHttpCalls, 14);
    assert.equal(preflightCap1.expectedExecutableLiveCalls, 1);
    assert.equal(preflightCap1.expectedSkippedBudgetUnits, 13);
    assert.equal(preflightCap1.callsBudgetInsufficient, true);
    assert.ok(preflightCap1.budgetWarnings.some((w) => w.includes("绝不会自动抬高上限")));

    let httpCap1 = 0;
    const runCap1 = await runV534ProsePilot({
      pack: "pilot_all_14",
      cachePolicy: "reuse_cached_ok",
      localDir: tmp,
      configOverride: cap1Config,
      fetchImpl: (async () => {
        httpCap1 += 1;
        return makeMockOpenAiResponse(`单次上限模拟正文 #${httpCap1}。`);
      }) as typeof fetch,
    });
    assert.equal(httpCap1, 1, "Runtime MUST dispatch at most 1 HTTP call when maxCallsPerRun=1");
    assert.equal(runCap1.maxCalls, 1);
    assert.equal(runCap1.metrics.actualHttpDispatches, 1);
    assert.equal(runCap1.metrics.okUnits, 1);
    assert.equal(runCap1.metrics.skippedBudgetUnits, 13);
    assert.equal(runCap1.status, "partial");

    // Case 2: Per-run maxCalls=14 higher than global maxCallsPerRun=2 MUST clamp to global 2 with warning!
    const global2Config = makeTestConfig(
      { inputUsdPer1M: 2.0, outputUsdPer1M: 8.0 },
      { maxCallsPerRun: 2, maxBudgetUsd: 5 }
    );
    const preflightClamped = previewPilotPreflight({
      pack: "pilot_all_14",
      cachePolicy: "reuse_cached_ok",
      maxCalls: 14,
      maxBudgetUsd: 20,
      localDir: tmp,
      configOverride: global2Config,
    });
    assert.equal(preflightClamped.effectiveMaxCalls, 2);
    assert.equal(preflightClamped.effectiveMaxBudgetUsd, 5);
    assert.equal(preflightClamped.budget.maxCallsSource, "global_ceiling_clamped");
    assert.equal(preflightClamped.budget.maxBudgetUsdSource, "global_ceiling_clamped");
    assert.ok(preflightClamped.budgetWarnings.some((w) => w.includes("已严格按全局上限")));

    // Case 3: Cache resume across runs — Run 1 cached 1 cell; Run 2 with global maxCallsPerRun=2
    // reuses 1 cached cell (0 quota) + runs 2 new live HTTP calls = 3 total OK cells!
    let httpResume = 0;
    const runResume = await runV534ProsePilot({
      pack: "pilot_all_14",
      cachePolicy: "reuse_cached_ok",
      maxCalls: 14, // must be clamped to 2!
      localDir: tmp,
      configOverride: global2Config,
      fetchImpl: (async () => {
        httpResume += 1;
        return makeMockOpenAiResponse(`续跑正文 #${httpResume}。`);
      }) as typeof fetch,
    });
    assert.equal(httpResume, 2, "Run 2 should make exactly 2 live HTTP calls (clamped to global 2)");
    assert.equal(runResume.metrics.cacheHits, 1, "Run 2 must reuse 1 cached OK cell with 0 quota");
    assert.equal(runResume.metrics.actualHttpDispatches, 2);
    assert.equal(runResume.metrics.okUnits, 3);
    assert.equal(runResume.metrics.skippedBudgetUnits, 11);

    // Case 4: Strict maxBudgetUsd < $1 MUST NEVER be raised to $1, AND preflight + runtime MUST gate on full expected call cost!
    const tmpUsd = makeTempDir();
    try {
      // Case 4a (Independent-review exact reproduction):
      // maxBudgetUsd = 0.005, inputUsdPer1M = 1, outputUsdPer1M = 10 ->
      // First cell min input ~$0.0012, full expected call (input + 900 assumed output tokens) ~$0.0102 > $0.005!
      // BOTH preflight and runtime MUST predict & dispatch 0 HTTP calls!
      const reproOverspendCfg = makeTestConfig(
        { inputUsdPer1M: 1.0, outputUsdPer1M: 10.0, maxTokens: 2048 },
        { maxCallsPerRun: 14, maxBudgetUsd: 0.005 }
      );
      const reproPreflight = previewPilotPreflight({
        pack: "pilot_all_14",
        cachePolicy: "force_resample",
        localDir: tmpUsd,
        configOverride: reproOverspendCfg,
      });
      assert.equal(reproPreflight.effectiveMaxBudgetUsd, 0.005);
      assert.equal(reproPreflight.pricingKnown, true);
      assert.equal(reproPreflight.costUpperBoundGuaranteed, true);
      assert.ok(reproPreflight.estimatedMaxGuaranteedTotalCostUsd !== null && reproPreflight.estimatedMaxGuaranteedTotalCostUsd > 0);
      assert.equal(
        reproPreflight.expectedExecutableLiveCalls,
        0,
        "Preflight must predict 0 executable calls when call #1 full expected cost > $0.005"
      );
      assert.equal(reproPreflight.expectedSkippedBudgetUnits, 14);
      assert.equal(reproPreflight.usdBudgetInsufficient, true);

      let reproHttpCalls = 0;
      const reproRun = await runV534ProsePilot({
        pack: "pilot_all_14",
        cachePolicy: "force_resample",
        localDir: tmpUsd,
        configOverride: reproOverspendCfg,
        fetchImpl: (async () => {
          reproHttpCalls += 1;
          return makeMockOpenAiResponse(
            "should not overspend",
            "mock-prose-v1",
            "stop",
            { prompt_tokens: 1200, completion_tokens: 1000, total_tokens: 2200 }
          );
        }) as typeof fetch,
      });
      assert.equal(reproHttpCalls, 0, "Runtime MUST dispatch 0 HTTP calls when call #1 full expected cost > $0.005");
      assert.equal(reproRun.metrics.actualHttpDispatches, 0);
      assert.equal(reproRun.metrics.skippedBudgetUnits, 14);

      // Case 4b: Budget allowing 1 complete call ($0.025 with input=4/1M, output=20/1M -> call #1 expected ~$0.0228 <= $0.025)
      // executes exactly 1 HTTP call and stops before call #2!
      const oneCallUsdCfg = makeTestConfig(
        { inputUsdPer1M: 4.0, outputUsdPer1M: 20.0, maxTokens: 2048 },
        { maxCallsPerRun: 20, maxBudgetUsd: 0.025 }
      );
      const oneCallPreflight = previewPilotPreflight({
        pack: "pilot_s1_7",
        cachePolicy: "force_resample",
        localDir: tmpUsd,
        configOverride: oneCallUsdCfg,
      });
      assert.equal(oneCallPreflight.expectedExecutableLiveCalls, 1);
      assert.equal(oneCallPreflight.expectedSkippedBudgetUnits, 6);

      let httpUsdCalls = 0;
      const runOneCallUsd = await runV534ProsePilot({
        pack: "pilot_s1_7",
        cachePolicy: "force_resample",
        localDir: tmpUsd,
        configOverride: oneCallUsdCfg,
        fetchImpl: (async () => {
          httpUsdCalls += 1;
          return makeMockOpenAiResponse(
            `低美元预算模拟正文 #${httpUsdCalls}。`,
            "mock-prose-v1",
            "stop",
            { prompt_tokens: 1200, completion_tokens: 300, total_tokens: 1500 }
          );
        }) as typeof fetch,
      });
      assert.equal(runOneCallUsd.maxBudgetUsd, 0.025);
      assert.equal(httpUsdCalls, 1, "Must execute 1st call and intercept 2nd call before projected overspend");
      assert.equal(runOneCallUsd.metrics.skippedBudgetUnits, 6);

      // Case 4c: maxTokens = 0 (unbounded output) must explicitly report costUpperBoundGuaranteed = false
      const unboundedCfg = makeTestConfig(
        { inputUsdPer1M: 1.0, outputUsdPer1M: 10.0, maxTokens: 0 },
        { maxCallsPerRun: 14, maxBudgetUsd: 1.0 }
      );
      const unboundedPreflight = previewPilotPreflight({
        pack: "pilot_s1_7",
        cachePolicy: "force_resample",
        localDir: tmpUsd,
        configOverride: unboundedCfg,
      });
      assert.equal(unboundedPreflight.costUpperBoundGuaranteed, false);
      assert.equal(unboundedPreflight.estimatedMaxGuaranteedTotalCostUsd, null);
      assert.ok(unboundedPreflight.budgetWarnings.some((w) => w.includes("maxTokens = 0")));
      assert.ok(unboundedPreflight.costProtectionNote.includes("无保证"));
    } finally {
      rmSync(tmpUsd, { recursive: true, force: true });
    }

    // Case 5: Failed HTTP 500 still consumes liveDispatchesUsed under maxCalls=1
    const tmpFail = makeTempDir();
    try {
      const failCap1Config = makeTestConfig({}, { maxCallsPerRun: 1, maxBudgetUsd: 5 });
      let failHttpCalls = 0;
      const failRun = await runV534ProsePilot({
        pack: "pilot_s1_7",
        cachePolicy: "force_resample",
        localDir: tmpFail,
        configOverride: failCap1Config,
        fetchImpl: (async () => {
          failHttpCalls += 1;
          return new Response("upstream 500", { status: 500 });
        }) as typeof fetch,
      });
      assert.equal(failHttpCalls, 1, "Failed HTTP 500 must count toward maxCalls=1 and halt remaining 6 cells");
      assert.equal(failRun.metrics.failedUnits, 1);
      assert.equal(failRun.metrics.skippedBudgetUnits, 6);
      assert.equal(failRun.metrics.actualHttpDispatches, 1);
    } finally {
      rmSync(tmpFail, { recursive: true, force: true });
    }

    // Case 6: Unknown pricing emits explicit warning and still strictly enforces maxCalls
    const tmpUnknown = makeTempDir();
    try {
      const unknownPriceCfg = makeTestConfig(
        { inputUsdPer1M: null, outputUsdPer1M: null },
        { maxCallsPerRun: 2, maxBudgetUsd: 0.5 }
      );
      const unknownPre = previewPilotPreflight({
        pack: "pilot_s1_7",
        localDir: tmpUnknown,
        configOverride: unknownPriceCfg,
      });
      assert.equal(unknownPre.pricingKnown, false);
      assert.equal(unknownPre.costEstimable, false);
      assert.equal(unknownPre.estimatedMinPromptCostUsd, null);
      assert.equal(unknownPre.estimatedPlannedCostUsd, null);
      assert.ok(unknownPre.budgetWarnings.some((w) => w.includes("未配置单价")));

      let unknownCalls = 0;
      const unknownRun = await runV534ProsePilot({
        pack: "pilot_s1_7",
        localDir: tmpUnknown,
        configOverride: unknownPriceCfg,
        fetchImpl: (async () => {
          unknownCalls += 1;
          return makeMockOpenAiResponse(`未知单价正文 #${unknownCalls}。`);
        }) as typeof fetch,
      });
      assert.equal(unknownCalls, 2, "Unknown pricing must still enforce maxCalls=2 strictly");
      assert.equal(unknownRun.metrics.costKnown, false);
      assert.equal(unknownRun.metrics.skippedBudgetUnits, 5);
    } finally {
      rmSync(tmpUnknown, { recursive: true, force: true });
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("WP-B-5 (P0 Cache Isolation & Secret Hygiene): same host + different path misses cache, sampling/headers isolate cache, Sync/Brain edits do not invalidate independent Prose cache, zero secret leakage", async () => {
  const tmp = makeTempDir();
  try {
    const cell = buildPilotCells("pilot_s1_7")[0];
    const baseCfg = makeTestConfig({
      baseUrl: "http://127.0.0.1:4321/route-a/v1?key=AIzaSecretQueryToken999",
      apiKey: "sk-super-secret-prose-key-xyz",
      model: "prose-alpha",
      temperature: 0.7,
      maxTokens: 2048,
      useArmor: false,
      reuseBrain: false,
    });

    // Safe endpoint normalization strips query secrets & credentials while preserving path
    const normA = normalizeSafeEndpoint("http://user:pass@127.0.0.1:4321/route-a/v1/?key=AIzaSecretQueryToken999#frag");
    const normB = normalizeSafeEndpoint("http://127.0.0.1:4321/route-b/v1");
    assert.equal(normA.normalizedEndpoint, "http://127.0.0.1:4321/route-a/v1");
    assert.equal(normB.normalizedEndpoint, "http://127.0.0.1:4321/route-b/v1");
    assert.notEqual(normA.normalizedEndpoint, normB.normalizedEndpoint);
    assert.ok(!normA.normalizedEndpoint.includes("AIzaSecretQueryToken999"));
    assert.ok(!normA.normalizedEndpoint.includes("pass"));

    const keyBase = computePilotCellCacheKey(cell, baseCfg.prose);
    const keyDiffPath = computePilotCellCacheKey(cell, {
      ...baseCfg.prose,
      baseUrl: "http://127.0.0.1:4321/route-b/v1",
    });
    const keyDiffModel = computePilotCellCacheKey(cell, { ...baseCfg.prose, model: "prose-beta" });
    const keyDiffTemp = computePilotCellCacheKey(cell, { ...baseCfg.prose, temperature: 0.3 });
    const keyDiffMaxTokens = computePilotCellCacheKey(cell, { ...baseCfg.prose, maxTokens: 4096 });
    const keyDiffArmor = computePilotCellCacheKey(cell, { ...baseCfg.prose, useArmor: true });
    const keyDiffHeader = computePilotCellCacheKey(cell, baseCfg.prose, {
      "X-Custom-Tenant": "tenant-secret-B",
    });

    assert.notEqual(keyBase, keyDiffPath, "Same host + different API path MUST produce different cache keys");
    assert.notEqual(keyBase, keyDiffModel);
    assert.notEqual(keyBase, keyDiffTemp);
    assert.notEqual(keyBase, keyDiffMaxTokens);
    assert.notEqual(keyBase, keyDiffArmor);
    assert.notEqual(keyBase, keyDiffHeader);
    assert.ok(!keyBase.includes("AIzaSecretQueryToken999"));
    assert.ok(!keyBase.includes("sk-super-secret-prose-key-xyz"));
    assert.ok(!keyDiffHeader.includes("tenant-secret-B"));

    // End-to-end cache isolation verification via runner
    let callsA = 0;
    const runA = await runV534ProsePilot({
      pack: "pilot_s1_7",
      cachePolicy: "reuse_cached_ok",
      maxCalls: 2,
      localDir: tmp,
      configOverride: baseCfg,
      fetchImpl: (async () => {
        callsA += 1;
        return makeMockOpenAiResponse(`渠道 A 正文 #${callsA}。`, "prose-alpha");
      }) as typeof fetch,
    });
    assert.equal(callsA, 2);

    // Changing Sync & Brain models when prose.reuseBrain=false MUST STILL HIT Prose cache!
    const editedBrainSyncCfg = makeTestConfig({
      baseUrl: "http://127.0.0.1:4321/route-a/v1?key=AIzaSecretQueryToken999",
      apiKey: "sk-super-secret-prose-key-xyz",
      model: "prose-alpha",
      temperature: 0.7,
      maxTokens: 2048,
      useArmor: false,
      reuseBrain: false,
    });
    editedBrainSyncCfg.brain.model = "totally-different-brain-model";
    editedBrainSyncCfg.sync.model = "totally-different-sync-model";

    let callsAfterBrainSyncEdit = 0;
    const runSameProse = await runV534ProsePilot({
      pack: "pilot_s1_7",
      cachePolicy: "reuse_cached_ok",
      maxCalls: 1,
      localDir: tmp,
      configOverride: editedBrainSyncCfg,
      fetchImpl: (async () => {
        callsAfterBrainSyncEdit += 1;
        return makeMockOpenAiResponse(`渠道 A 第 3 单元。`, "prose-alpha");
      }) as typeof fetch,
    });
    assert.equal(runSameProse.metrics.cacheHits, 2, "Editing Sync/Brain when reuseBrain=false must NOT invalidate Prose cache");
    assert.equal(callsAfterBrainSyncEdit, 1);

    // Switching to same host + DIFFERENT path (/route-b/v1) MUST MISS cache!
    const routeBCfg = makeTestConfig({
      baseUrl: "http://127.0.0.1:4321/route-b/v1",
      apiKey: "sk-super-secret-prose-key-xyz",
      model: "prose-alpha",
      temperature: 0.7,
      maxTokens: 2048,
      useArmor: false,
      reuseBrain: false,
    });
    let callsRouteB = 0;
    const runRouteB = await runV534ProsePilot({
      pack: "pilot_s1_7",
      cachePolicy: "reuse_cached_ok",
      maxCalls: 2,
      localDir: tmp,
      configOverride: routeBCfg,
      fetchImpl: (async () => {
        callsRouteB += 1;
        return makeMockOpenAiResponse(`渠道 B 正文 #${callsRouteB}。`, "prose-alpha");
      }) as typeof fetch,
    });
    assert.equal(runRouteB.metrics.cacheHits, 0, "Different API path on same host MUST miss cache");
    assert.equal(callsRouteB, 2);

    // Zero secret leakage across roleFingerprint, report_md, blind_packet_md, and raw_json
    for (const fmt of ["report_md", "blind_packet_md", "reveal_key_json", "raw_json"] as const) {
      const exported = exportPilotRunArtifact(runA, fmt);
      assert.ok(!exported.content.includes("AIzaSecretQueryToken999"), `Query secret leaked into ${fmt}`);
      assert.ok(!exported.content.includes("sk-super-secret-prose-key-xyz"), `API key leaked into ${fmt}`);
    }
    assert.ok(!runA.roleFingerprint.endpointHost.includes("AIzaSecretQueryToken999"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("WP-B-6 (Strict Invalid Budget Validation): maxCalls=0 / negative / non-integer & maxBudgetUsd=0 / <0.001 explicitly block with 0 HTTP calls", async () => {
  const tmp = makeTempDir();
  try {
    const validCfg = makeTestConfig({}, { maxCallsPerRun: 14, maxBudgetUsd: 5 });

    // saveEvalConfig rejects explicit invalid global limits rather than silently clamping
    const badGlobalCalls = saveEvalConfig({ execution: { maxCallsPerRun: 0 } }, tmp);
    assert.equal(badGlobalCalls.ok, false);
    const badGlobalNegUsd = saveEvalConfig({ execution: { maxBudgetUsd: 0 } }, tmp);
    assert.equal(badGlobalNegUsd.ok, false);
    const badGlobalTinyUsd = saveEvalConfig({ execution: { maxBudgetUsd: 0.0001 } }, tmp);
    assert.equal(badGlobalTinyUsd.ok, false);
    const okGlobalMinUsd = saveEvalConfig({ execution: { maxCallsPerRun: 1, maxBudgetUsd: 0.001 } }, tmp);
    assert.equal(okGlobalMinUsd.ok, true);

    const invalidCases: Array<{ label: string; maxCalls?: number; maxBudgetUsd?: number }> = [
      { label: "maxCalls=0", maxCalls: 0 },
      { label: "maxCalls=-2", maxCalls: -2 },
      { label: "maxCalls=1.5", maxCalls: 1.5 },
      { label: "maxCalls=NaN", maxCalls: Number.NaN },
      { label: "maxBudgetUsd=0", maxBudgetUsd: 0 },
      { label: "maxBudgetUsd=-1", maxBudgetUsd: -1 },
      { label: "maxBudgetUsd=0.0001", maxBudgetUsd: 0.0001 },
      { label: "maxBudgetUsd=NaN", maxBudgetUsd: Number.NaN },
    ];

    for (const c of invalidCases) {
      const pre = previewPilotPreflight({
        pack: "pilot_s1_7",
        maxCalls: c.maxCalls,
        maxBudgetUsd: c.maxBudgetUsd,
        localDir: tmp,
        configOverride: validCfg,
      });
      assert.equal(pre.blockedByInvalidBudget, true, `${c.label}: preflight must block`);
      assert.ok(pre.invalidBudgetErrors.length > 0, `${c.label}: must return explicit error`);
      assert.equal(pre.expectedExecutableLiveCalls, 0, `${c.label}: must predict 0 executable calls`);

      let dispatched = 0;
      const run = await runV534ProsePilot({
        pack: "pilot_s1_7",
        maxCalls: c.maxCalls,
        maxBudgetUsd: c.maxBudgetUsd,
        localDir: tmp,
        configOverride: validCfg,
        fetchImpl: (async () => {
          dispatched += 1;
          return makeMockOpenAiResponse("must never execute");
        }) as typeof fetch,
      });
      assert.equal(dispatched, 0, `${c.label}: MUST dispatch 0 HTTP calls (never fall back to global ceiling)`);
      assert.equal(run.status, "failed_preflight", `${c.label}: status must be failed_preflight`);
      assert.ok((run.stopReason || "").includes("无效"), `${c.label}: stopReason must explain invalid input`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("WP-B-7 (URL Path Secret Redaction & Opaque Cache Isolation): path-embedded mock API keys never leak yet distinct secret paths miss cache", async () => {
  const tmp = makeTempDir();
  try {
    const mockCnSecret = "模拟API密钥";
    const mockCnSecretEncoded = encodeURIComponent(mockCnSecret);
    const mockSkSecret = "sk-mock-path-secret-xyz987";

    const cnPathCfg = makeTestConfig({
      baseUrl: `https://mock-prose.example.com/route/${mockCnSecret}/v1`,
      apiKey: mockCnSecret,
      model: "mock-prose-v1",
    });

    let callsCn = 0;
    const runCn = await runV534ProsePilot({
      pack: "pilot_s1_7",
      cachePolicy: "reuse_cached_ok",
      maxCalls: 1,
      localDir: tmp,
      configOverride: cnPathCfg,
      fetchImpl: (async () => {
        callsCn += 1;
        return makeMockOpenAiResponse(`脱敏测试正文 #${callsCn}。`);
      }) as typeof fetch,
    });
    assert.equal(callsCn, 1);

    // Zero raw OR percent-encoded secret across fingerprints, preflight, run record, exports, and disk cache!
    const allTextsToAudit: Array<[string, string]> = [
      ["roleFingerprint.endpointHost", runCn.roleFingerprint.endpointHost],
      ["rolePreflight.endpointRedacted", runCn.rolePreflight.endpointRedacted],
      ["runRecordJson", JSON.stringify(runCn)],
      ...(["report_md", "blind_packet_md", "reveal_key_json", "raw_json"] as const).map(
        (fmt) => [fmt, exportPilotRunArtifact(runCn, fmt).content] as [string, string]
      ),
    ];
    const cacheDir = join(tmp, ".eval-local", "v534-prose-pilot", "cache");
    const runsDir = join(tmp, ".eval-local", "v534-prose-pilot", "runs");
    const cacheFiles = readdirSync(cacheDir);
    const runFiles = readdirSync(runsDir);
    assert.ok(cacheFiles.length >= 1, "Expected at least 1 saved cache file on disk");
    assert.ok(runFiles.length >= 1, "Expected at least 1 saved run file on disk");
    for (const file of cacheFiles) {
      allTextsToAudit.push([`cacheFile:${file}`, readFileSync(join(cacheDir, file), "utf-8")]);
    }
    for (const file of runFiles) {
      allTextsToAudit.push([`runFile:${file}`, readFileSync(join(runsDir, file), "utf-8")]);
    }

    for (const [label, text] of allTextsToAudit) {
      assert.ok(!text.includes(mockCnSecret), `Raw path secret leaked into ${label}`);
      assert.ok(
        !text.toLowerCase().includes(mockCnSecretEncoded.toLowerCase()),
        `Percent-encoded path secret leaked into ${label}`
      );
    }
    assert.ok(runCn.roleFingerprint.endpointHost.includes("[REDACTED_KEY]"));

    // Also verify sk-... path secret redaction even when apiKey is a different token
    const skPathCfg = makeTestConfig({
      baseUrl: `https://mock-prose.example.com/route/${mockSkSecret}/v1`,
      apiKey: "sk-different-header-key-999999",
      model: "mock-prose-v1",
    });
    const skPreflight = previewPilotPreflight({
      pack: "pilot_s1_7",
      localDir: tmp,
      configOverride: skPathCfg,
    });
    assert.ok(!skPreflight.roleFingerprint.endpointHost.includes(mockSkSecret));
    assert.ok(!skPreflight.preflight.endpointRedacted.includes(mockSkSecret));

    // Distinct path secrets MUST produce different opaque cache keys and MISS cache!
    const cell = buildPilotCells("pilot_s1_7")[0];
    const cfgRoute1 = makeTestConfig({
      baseUrl: "https://mock-prose.example.com/route/mock-secret-aaa111/v1",
      apiKey: "mock-secret-aaa111",
    });
    const cfgRoute2 = makeTestConfig({
      baseUrl: "https://mock-prose.example.com/route/mock-secret-bbb222/v1",
      apiKey: "mock-secret-bbb222",
    });
    assert.notEqual(
      computePilotCellCacheKey(cell, cfgRoute1.prose),
      computePilotCellCacheKey(cell, cfgRoute2.prose),
      "Distinct path-token routes MUST produce different opaque cache keys"
    );

    let callsRoute2 = 0;
    const runRoute2 = await runV534ProsePilot({
      pack: "pilot_s1_7",
      cachePolicy: "reuse_cached_ok",
      maxCalls: 1,
      localDir: tmp,
      configOverride: cfgRoute2,
      fetchImpl: (async () => {
        callsRoute2 += 1;
        return makeMockOpenAiResponse("不同路径独立缓存正文。");
      }) as typeof fetch,
    });
    assert.equal(runRoute2.metrics.cacheHits, 0, "Different path secret must NOT collide with previous cached route");
    assert.equal(callsRoute2, 1);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("WP-B-8 (S1/S2 Dataset Final Polish Checks): S1 timeline & F24 factuality, purified D/F, open E_q/E_s, and S2 secret deduplication", () => {
  const scenarios = getPilotScenarios();
  const s1 = scenarios.find((s) => s.shortCode === "S1")!;
  const s2 = scenarios.find((s) => s.shortCode === "S2")!;
  assert.ok(s1 && s2);

  // S1 Section III: F24 (去年秋末) before F30 (去年冬初), and NO "互留...钥匙"
  const s1Milestones = s1.sharedContext.longTermHistoryMilestones.join("\n");
  assert.ok(s1Milestones.includes("F24（去年秋末暴雨夜）"), "S1 F24 must be 去年秋末暴雨夜");
  assert.ok(s1Milestones.includes("F30（去年冬初一次日常小事）"), "S1 F30 must be 去年冬初");
  const s1AllText = [
    s1Milestones,
    s1.characterUnderstandingBlock,
    ...s1.characterUnderstandingProvenance.map((p) => `${p.claimSummary} ${p.supportingEvidence}`),
  ].join("\n");
  assert.ok(!/互留.*钥匙/.test(s1AllText), "S1 must state 许微 left her key with 林恪, NOT 互留钥匙");
  assert.ok(s1.characterUnderstandingBlock.includes("将铺子后门备用钥匙寄放在林恪茶行"));

  // Section IV: Purified D/F — no researcher disclaimers or reaction menus in front-stage characterUnderstandingBlock
  for (const sc of [s1, s2]) {
    const cu = sc.characterUnderstandingBlock;
    assert.ok(!cu.includes("不必固化成"), `${sc.shortCode} D/F must not contain researcher meta-disclaimer`);
    assert.ok(!cu.includes("是继续紧咬公测窗口"), `${sc.shortCode} D/F must not contain reaction menu`);
    assert.ok(!cu.includes("是直陈美术管线压力"), `${sc.shortCode} D/F must not contain reaction menu`);
    assert.ok(!cu.includes("有既往依据"), `${sc.shortCode} D/F must not contain backstage evidence labels`);
    assert.ok(!cu.includes("非必然反应"), `${sc.shortCode} D/F must not contain backstage meta labels`);
  }

  // Section V: Open E_q / E_s — remove half-step cap & flatness nudge; keep E_q and E_s closely balanced
  for (const sc of [s1, s2]) {
    for (const blk of [sc.interrogativeThinkingBlock, sc.declarativeThinkingBlock]) {
      assert.ok(!blk.includes("推进半步"), `${sc.shortCode} E_q/E_s must not cap turns to half a step`);
      assert.ok(!blk.includes("什么多余的心事或反转也不必生发"), `${sc.shortCode} E_q/E_s must not nudge toward flatness`);
      assert.ok(!blk.includes("自然往前流淌就已足够"), `${sc.shortCode} E_q/E_s must not nudge toward flatness`);
    }
    const lenRatio = sc.interrogativeThinkingBlock.length / sc.declarativeThinkingBlock.length;
    assert.ok(
      lenRatio >= 0.85 && lenRatio <= 1.15,
      `${sc.shortCode} E_q and E_s lengths must stay closely matched (ratio=${lenRatio.toFixed(3)})`
    );
  }

  // Section VI: S2 secret repetition bounded (avoid repeating 北岸创投 4-5+ times across prompt)
  const s2ArmF = buildPilotCells("pilot_s2_7").find((c) => c.arm === "F")!;
  const beianMatches = s2ArmF.userPrompt.match(/北岸创投/g) || [];
  assert.ok(
    beianMatches.length >= 1 && beianMatches.length <= 2,
    `S2 Arm F prompt should keep 北岸创投 mentions concise (1-2 occurrences), got ${beianMatches.length}`
  );
  assert.ok(
    s2.sharedContext.longTermHistoryMilestones.some((m) => m.includes("北岸创投") && m.includes("完全不知情")),
    "S2 must still accurately preserve F23 original history and epistemic boundaries"
  );

  // S2 epistemic boundary regression: Gu Qinghe MUST NOT be merged with Cheng Mingyuan's cash-flow knowledge
  assert.ok(
    !/程明远与顾清和.*现金流/.test(s2.characterUnderstandingBlock),
    "S2 D/F must NOT merge Gu Qinghe into Cheng Mingyuan's cash-flow knowledge"
  );
  assert.ok(
    s2.characterUnderstandingBlock.includes("程明远基于本轮谈判桌面信息、星垣季度节奏与已知的账面现金流判断"),
    "S2 D/F must keep Cheng Mingyuan's cash-flow knowledge boundary"
  );
  assert.ok(
    s2.characterUnderstandingBlock.includes("顾清和仅基于审阅过的本轮补充协议、附件条款与公开研发排期判断"),
    "S2 D/F must restrict Gu Qinghe strictly to reviewed agreements, annexes, and public schedule"
  );
});
