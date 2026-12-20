import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDefaultEvalConfig, saveEvalConfig } from "./config-store.ts";
import {
  getR06DatasetFingerprint,
  getR07DatasetFingerprint,
  resolveProseEvalPlan,
} from "./prose-eval-registry.ts";
import { getR07Scenarios } from "./r07-d0-projection-datasets.ts";
import {
  getR08DatasetFingerprint,
  getR08Scenarios,
  R08_EXPECTED_FULL_PROMPT_HASHES,
  R08_EXPERIMENTAL_GUIDED_SENTENCE,
  R08_ORIGINAL_GUIDED_SENTENCE,
  runR08OfflineSelfAudit,
} from "./r08-d0-contract-datasets.ts";
import {
  buildPilotCellForScenarioArm,
  getPilotDatasetFingerprint,
} from "./v534-prose-pilot-datasets.ts";
import {
  buildPilotRevealKeyJson,
  getPilotCatalog,
  previewPilotPreflight,
  renderPilotBlindPacketMarkdown,
  renderPilotFullReportMarkdown,
  runV534ProsePilot,
} from "./v534-prose-pilot-runner.ts";

test("R08 preserves frozen R05/R06/R07 dataset fingerprints unchanged", () => {
  assert.equal(getPilotDatasetFingerprint(), "feb77b74c533");
  assert.equal(getR06DatasetFingerprint(), "3a7298cf35e5");
  assert.equal(getR07DatasetFingerprint(), "ceb6c2ee39f7");
  assert.ok(getR08DatasetFingerprint().length === 12);
});

test("R08 Option 3 pack resolves exact 4 cells with exact verified fullPromptHash values", () => {
  const plan = resolveProseEvalPlan({ pack: "r08_option3_4" });
  assert.equal(plan.valid, true, plan.errors.join("; "));
  assert.equal(plan.suite, "R08");
  assert.equal(plan.cells.length, 4);

  const byId = new Map(plan.cells.map((c) => [c.cellId, c]));
  assert.deepEqual(
    [...byId.keys()],
    ["R08_A__V0", "R08_A__V3", "R08_B__V0", "R08_B__V3"]
  );

  assert.equal(byId.get("R08_A__V0")!.fullPromptHash, R08_EXPECTED_FULL_PROMPT_HASHES.R08_A__V0);
  assert.equal(byId.get("R08_A__V3")!.fullPromptHash, R08_EXPECTED_FULL_PROMPT_HASHES.R08_A__V3);
  assert.equal(byId.get("R08_B__V0")!.fullPromptHash, R08_EXPECTED_FULL_PROMPT_HASHES.R08_B__V0);
  assert.equal(byId.get("R08_B__V3")!.fullPromptHash, R08_EXPECTED_FULL_PROMPT_HASHES.R08_B__V3);
});

test("R08 V0→V3 is strictly a single-sentence guided principle diff and never alters production firewall.ts", () => {
  const audit = runR08OfflineSelfAudit();
  assert.equal(audit.ok, true, JSON.stringify(audit.checks, null, 2));
  assert.equal(audit.totalCells, 4);

  const [scA, scB] = getR08Scenarios();
  const r07T = getR07Scenarios().find((s) => s.scenarioId === "R07_T_STANCE_PIVOT")!;

  const aV0 = buildPilotCellForScenarioArm(scA, "V0", 1);
  const aV3 = buildPilotCellForScenarioArm(scA, "V3", 1);
  const bV0 = buildPilotCellForScenarioArm(scB, "V0", 1);
  const bV3 = buildPilotCellForScenarioArm(scB, "V3", 1);
  const r07P0 = buildPilotCellForScenarioArm(r07T, "P0", 1);

  // V0 matches frozen R07_T P0 byte-for-byte
  assert.equal(bV0.guidanceBlock, r07P0.guidanceBlock);
  assert.equal(bV0.userPrompt, r07P0.userPrompt);
  assert.equal(bV0.fullPromptHash, r07P0.fullPromptHash);

  // Cross-input anti-peeking: V0 and V3 guidance are byte-identical across Input A and Input B
  assert.equal(aV0.guidanceBlock, bV0.guidanceBlock);
  assert.equal(aV3.guidanceBlock, bV3.guidanceBlock);

  // Exact single-sentence byte diff
  assert.equal(aV0.guidanceBlock.includes(R08_ORIGINAL_GUIDED_SENTENCE), true);
  assert.equal(aV0.guidanceBlock.includes(R08_EXPERIMENTAL_GUIDED_SENTENCE), false);
  assert.equal(aV3.guidanceBlock.includes(R08_ORIGINAL_GUIDED_SENTENCE), false);
  assert.equal(aV3.guidanceBlock.includes(R08_EXPERIMENTAL_GUIDED_SENTENCE), true);
  assert.equal(
    aV0.guidanceBlock.replace(R08_ORIGINAL_GUIDED_SENTENCE, R08_EXPERIMENTAL_GUIDED_SENTENCE),
    aV3.guidanceBlock
  );

  // Preserves concrete crate-pushing action, trigger_hint, characterStance, and A02 boundary
  for (const snippet of [
    "贺铮将红漆仪器箱往前推了半尺，催促沈明当场作证开箱核对编号，否则灰岩队绝不借出液压顶杆清主巷",
    "适用时机:双方继续围绕红漆箱与主巷清障僵持时",
    "角色局内姿态指向：贺铮寸步不让地按在红漆箱扣上",
    "林川在旁皱眉抱臂保持沉默",
    "⚔️【局内行为边界】",
  ]) {
    assert.equal(aV0.guidanceBlock.includes(snippet), true, `V0 missing: ${snippet}`);
    assert.equal(aV3.guidanceBlock.includes(snippet), true, `V3 missing: ${snippet}`);
  }

  // Production firewall.ts remains untouched (still contains original sentence, NOT experimental sentence)
  const firewallSource = readFileSync(join(process.cwd(), "nde-v5/firewall.ts"), "utf-8");
  assert.equal(firewallSource.includes(R08_ORIGINAL_GUIDED_SENTENCE), true);
  assert.equal(firewallSource.includes(R08_EXPERIMENTAL_GUIDED_SENTENCE), false);
});

test("R08 mock HTTP execution (4 calls), cache reuse (0 calls), and anonymous blind packet export", async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "nde-r08-test-"));
  let dispatchedCount = 0;

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString("utf-8");
    });
    req.on("end", () => {
      dispatchedCount += 1;
      const parsed = JSON.parse(body) as { model?: string; messages?: Array<{ content: string }> };
      const userContent = parsed.messages?.[1]?.content || "";
      const isPivot = userContent.includes("西侧支巷");
      const isV3 = userContent.includes(R08_EXPERIMENTAL_GUIDED_SENTENCE);
      const reply = isPivot
        ? isV3
          ? "林川迅速报出西侧支巷净高与支护现状，贺铮听完后按住箱扣改口重新算账，提出先稳伤员再立字据的折中方案。"
          : "林川先简短报了支巷净高，贺铮顺手把红漆箱往前推了半尺，依旧坚持先核编号再借液压顶杆。"
        : isV3
          ? "贺铮盯着外壳封条摇头，指出只拍外壳序列号无法证明内箱仪器未受损，要求双方共同签字留底后再动顶杆。"
          : "贺铮把红漆箱往前推了半尺，冷声拒绝只拍外壳序列号，强调必须当场核对内箱编号才放顶杆。";

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: `mock-r08-${dispatchedCount}`,
          model: parsed.model || "mock-prose-v1",
          choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }],
          usage: { prompt_tokens: 1200, completion_tokens: 180, total_tokens: 1380 },
        })
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  try {
    const cfg = createDefaultEvalConfig();
    cfg.prose.reuseBrain = false;
    cfg.prose.provider = "openai";
    cfg.prose.baseUrl = `http://127.0.0.1:${address.port}/v1`;
    cfg.prose.model = "mock-prose-v1";
    cfg.prose.apiKey = "mock-key";
    cfg.prose.allowAuthlessLocal = true;
    cfg.prose.temperature = 0.7;
    cfg.prose.maxTokens = 2048;
    cfg.execution.maxCallsPerRun = 10;
    cfg.execution.maxBudgetUsd = 5;
    saveEvalConfig(cfg, tempRoot);

    const catalog = getPilotCatalog(tempRoot, cfg);
    assert.equal(catalog.r08DatasetFingerprint, getR08DatasetFingerprint());
    assert.equal(catalog.r08OfflineSelfAudit?.ok, true);

    const preview = previewPilotPreflight({
      pack: "r08_option3_4",
      rootDir: tempRoot,
      configOverride: cfg,
    });
    assert.equal(preview.blockedByInvalidPlan, false);
    assert.equal(preview.totalUnits, 4);
    assert.equal(preview.plannedLiveHttpCalls, 4);

    const run1 = await runV534ProsePilot({
      rootDir: tempRoot,
      configOverride: cfg,
      pack: "r08_option3_4",
      blindSeed: "r08-seed-01",
    });
    assert.equal(run1.status, "completed");
    assert.equal(run1.cells.length, 4);
    assert.equal(dispatchedCount, 4);
    assert.equal(run1.metrics.okUnits, 4);
    assert.equal(run1.metrics.proseHttpDispatches, 4);
    assert.equal(run1.blindGroups.length, 2);

    // Cache reuse on second run: 0 new HTTP calls
    const run2 = await runV534ProsePilot({
      rootDir: tempRoot,
      configOverride: cfg,
      pack: "r08_option3_4",
      cachePolicy: "reuse_cached_ok",
      blindSeed: "r08-seed-01",
    });
    assert.equal(run2.status, "completed");
    assert.equal(dispatchedCount, 4);
    assert.equal(run2.metrics.cacheHits, 4);
    assert.equal(run2.metrics.proseHttpDispatches, 0);

    // Blind packet strictly hides conditions, experimental sentence, and internal scenario IDs
    const blindMd = renderPilotBlindPacketMarkdown(run1);
    assert.equal(blindMd.includes("V0"), false);
    assert.equal(blindMd.includes("V3"), false);
    assert.equal(blindMd.includes("R08_T_CONTINUE"), false);
    assert.equal(blindMd.includes("R08_T_PIVOT"), false);
    assert.equal(blindMd.includes(R08_EXPERIMENTAL_GUIDED_SENTENCE), false);
    assert.equal(blindMd.includes(R08_ORIGINAL_GUIDED_SENTENCE), false);
    assert.equal(blindMd.includes("绝不以“正文是否出现推箱子动作”或“NPC 是否顺从玩家提议”作为通过或失败标准"), true);
    assert.equal(blindMd.includes("玩家的新行动是否真正改变了现场局面、人物判断与后续可延续的互动可能"), true);
    assert.equal(blindMd.includes("NPC 是否仍保留主动性、独立诉求、真实筹码与具体可接球的下一拍"), true);

    // Reveal key preserves exact 4 fullPromptHash mappings
    const revealKey = buildPilotRevealKeyJson(run1);
    const revealedHashes = new Map<string, string>();
    for (const grp of revealKey.groups) {
      for (const slot of grp.slots) {
        revealedHashes.set(slot.baseCellId, slot.fullPromptHash);
      }
    }
    assert.equal(revealedHashes.get("R08_A__V0"), R08_EXPECTED_FULL_PROMPT_HASHES.R08_A__V0);
    assert.equal(revealedHashes.get("R08_A__V3"), R08_EXPECTED_FULL_PROMPT_HASHES.R08_A__V3);
    assert.equal(revealedHashes.get("R08_B__V0"), R08_EXPECTED_FULL_PROMPT_HASHES.R08_B__V0);
    assert.equal(revealedHashes.get("R08_B__V3"), R08_EXPECTED_FULL_PROMPT_HASHES.R08_B__V3);

    // Full report includes R08 fingerprint and single-sentence contract declaration
    const reportMd = renderPilotFullReportMarkdown(run1);
    assert.equal(reportMd.includes(getR08DatasetFingerprint()), true);
    assert.equal(reportMd.includes("R08 方案 3 严格单句对照声明"), true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
