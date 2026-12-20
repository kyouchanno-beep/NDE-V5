import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createDefaultEvalConfig,
  saveEvalConfig,
  type EvalWorkbenchStoredConfig,
} from "./config-store.ts";
import {
  getAllProseEvalScenarios,
  getR06DatasetFingerprint,
  getR07DatasetFingerprint,
  resolveProseEvalPlan,
} from "./prose-eval-registry.ts";
import {
  getR07Scenarios,
  R07_Q_SHARED_P1_BLOCK,
  R07_Q_SHARED_P2_BLOCK,
  R07_Q_SHARED_P3_BLOCK,
  runR07OfflineSelfAudit,
} from "./r07-d0-projection-datasets.ts";
import {
  buildPilotCellForScenarioArm,
  getPilotDatasetFingerprint,
} from "./v534-prose-pilot-datasets.ts";
import {
  buildPilotRevealKeyJson,
  getPilotCatalog,
  renderPilotBlindPacketMarkdown,
  renderPilotFullReportMarkdown,
  runV534ProsePilot,
} from "./v534-prose-pilot-runner.ts";

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function makeTestConfig(overrides?: {
  maxCallsPerRun?: number;
  maxBudgetUsd?: number;
  model?: string;
}): EvalWorkbenchStoredConfig {
  const cfg = createDefaultEvalConfig();
  cfg.prose.reuseBrain = false;
  cfg.prose.provider = "openai";
  cfg.prose.baseUrl = "https://mock-r07.example.test/v1";
  cfg.prose.apiKey = "sk-r07-test-secret-001";
  cfg.prose.model = overrides?.model ?? "mock-prose-r07";
  cfg.prose.temperature = 0.7;
  cfg.prose.maxTokens = 1200;
  cfg.prose.useArmor = false;
  cfg.prose.inputUsdPer1M = 1.0;
  cfg.prose.outputUsdPer1M = 4.0;
  cfg.execution.maxCallsPerRun = overrides?.maxCallsPerRun ?? 30;
  cfg.execution.maxBudgetUsd = overrides?.maxBudgetUsd ?? 10.0;
  cfg.execution.delayMsBetweenCalls = 0;
  return cfg;
}

function makeMockOpenAiFetch() {
  let count = 0;
  const fetchImpl: typeof fetch = async (_url, init) => {
    count += 1;
    const callIdx = count;
    const parsed = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
    const content = `【模拟正文输出 #${callIdx}】灯光落在桌面边缘，人物先停顿了半拍，顺着对方递出的话头做出合乎当下处境的回应，既未越界知情，也自然留出继续对话的空间。`;
    return new Response(
      JSON.stringify({
        id: `mock-r07-${callIdx}`,
        model: String(parsed.model || "mock-prose-r07"),
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content },
          },
        ],
        usage: { prompt_tokens: 1700, completion_tokens: 160 },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };
  return { fetchImpl, getCount: () => count };
}

test("R07-1: Legacy R05 and R06 fingerprints are 100% preserved, and R07 offline self-audit passes 8/8 checks with 21 unique cells", () => {
  assert.equal(getPilotDatasetFingerprint(), "feb77b74c533");
  assert.equal(getR06DatasetFingerprint(), "3a7298cf35e5");

  const audit = runR07OfflineSelfAudit();
  assert.equal(audit.ok, true);
  assert.equal(audit.totalCells, 21);
  assert.equal(audit.checks.length, 8);
  assert.ok(audit.checks.every((c) => c.passed));
  assert.equal(audit.datasetFingerprint, getR07DatasetFingerprint());
  assert.equal(audit.datasetFingerprint, "ceb6c2ee39f7");

  const scenarios = getR07Scenarios();
  assert.equal(scenarios.length, 5);
  assert.deepEqual(
    scenarios.map((s) => s.shortCode),
    ["R07_Q1", "R07_Q2", "R07_M", "R07_T", "R07_G"]
  );

  // All 21 cells have unique fullPromptHash and explicit provenance tags
  const allHashes = new Set<string>();
  for (const s of scenarios) {
    for (const arm of s.supportedArms || []) {
      const cell = buildPilotCellForScenarioArm(s, arm);
      allHashes.add(cell.fullPromptHash);
      const prov = s.armProvenanceMap?.[arm];
      assert.ok(prov, `Missing provenance for ${s.shortCode} ${arm}`);
      if (arm === "P0") assert.equal(prov.originKind, "production_baseline");
      else if (arm === "P0_no_stance") assert.equal(prov.originKind, "production_ablation");
      else assert.equal(prov.originKind, "manual_controlled_construct");
    }
  }
  assert.equal(allHashes.size, 21);
});

test("R07-2: Q1 and Q2 share byte-identical P1/P2/P3 blocks and P0 baseline while differing ONLY in player input", () => {
  const byCode = new Map(getR07Scenarios().map((s) => [s.shortCode, s]));
  const q1 = byCode.get("R07_Q1")!;
  const q2 = byCode.get("R07_Q2")!;

  assert.notEqual(q1.latestPlayerInput.text, q2.latestPlayerInput.text);
  assert.equal(q1.customArmGuidanceMap?.P0, q2.customArmGuidanceMap?.P0);
  assert.equal(q1.customArmGuidanceMap?.P1, q2.customArmGuidanceMap?.P1);
  assert.equal(q1.customArmGuidanceMap?.P2, q2.customArmGuidanceMap?.P2);
  assert.equal(q1.customArmGuidanceMap?.P3, q2.customArmGuidanceMap?.P3);

  // Neutral identical header across P1 / P2 / P3
  for (const block of [R07_Q_SHARED_P1_BLOCK, R07_Q_SHARED_P2_BLOCK, R07_Q_SHARED_P3_BLOCK]) {
    assert.ok(block.startsWith("👤【人物与关系参考】"));
  }
});

test("R07-3: Scenario T emits real production active_direction + characterStance in P0 and removes ONLY that exact single line in P0_no_stance", () => {
  const t = getR07Scenarios().find((s) => s.shortCode === "R07_T")!;
  const p0 = t.customArmGuidanceMap!.P0!;
  const p0NoStance = t.customArmGuidanceMap!.P0_no_stance!;

  assert.ok(p0.includes('mode="active_direction"'));
  assert.ok(p0.includes("💡【本轮推荐落点"));
  assert.ok(p0.includes("↳ 角色局内姿态指向："));

  assert.ok(!p0NoStance.includes("↳ 角色局内姿态指向："));
  const p0Lines = p0.split("\n");
  const withoutStanceLine = p0Lines.filter((l) => !l.includes("↳ 角色局内姿态指向：")).join("\n");
  assert.equal(p0NoStance, withoutStanceLine);
});

test("R07-4: All 5 R07 preset packs resolve exact cell counts and reject invalid cross-suite arm combinations", () => {
  const expected: Array<[string, number]> = [
    ["r07_all_21", 21],
    ["r07_q_pair_8", 8],
    ["r07_m_4", 4],
    ["r07_t_5", 5],
    ["r07_g_4", 4],
  ];
  for (const [pack, count] of expected) {
    const plan = resolveProseEvalPlan({ pack });
    assert.equal(plan.valid, true, `pack ${pack} must resolve cleanly: ${plan.errors.join("; ")}`);
    assert.equal(plan.cells.length, count, `pack ${pack} cell count`);
  }

  // Custom repeat sampling works (e.g. R07_G x P0/P3 x 2 samples = 4)
  const repeatPlan = resolveProseEvalPlan({
    pack: "custom",
    scenarioIds: ["R07_G_GROWTH_DAILY"],
    arms: ["P0", "P3"],
    samplesPerCell: 2,
  });
  assert.equal(repeatPlan.valid, true);
  assert.equal(repeatPlan.cells.length, 4);

  // Invalid arm for R07_Q1 (e.g. P0_no_stance only belongs to R07_T, and arm A belongs to R05)
  const badStance = resolveProseEvalPlan({
    pack: "custom",
    scenarioIds: ["R07_Q1_QUIET_REST"],
    arms: ["P0_no_stance"],
  });
  assert.equal(badStance.valid, false);

  const badLegacy = resolveProseEvalPlan({
    pack: "custom",
    scenarioIds: ["R07_M_MULTI_GAME"],
    arms: ["A"],
  });
  assert.equal(badLegacy.valid, false);

  assert.equal(getAllProseEvalScenarios().length, 14);
});

test("R07-5: Catalog exposes r07OfflineSelfAudit, r07DatasetFingerprint, and full pre-run System+User request previews", () => {
  const tmp = makeTempDir("nde-r07-catalog-");
  try {
    const catalog = getPilotCatalog(tmp);
    assert.equal(catalog.r07DatasetFingerprint, "ceb6c2ee39f7");
    assert.equal(catalog.r07OfflineSelfAudit.ok, true);
    assert.equal(catalog.r07OfflineSelfAudit.totalCells, 21);

    const tScenario = catalog.scenarios.find((s) => s.shortCode === "R07_T");
    assert.ok(tScenario);
    assert.equal(tScenario.armPreviews.length, 5);
    const p0NoStancePreview = tScenario.armPreviews.find((p) => p.arm === "P0_no_stance");
    assert.ok(p0NoStancePreview);
    assert.equal(p0NoStancePreview.provenance?.originKind, "production_ablation");
    assert.ok(p0NoStancePreview.systemPrompt.length > 50);
    assert.ok(p0NoStancePreview.userPrompt.includes("<director_guidance"));
    assert.ok(!p0NoStancePreview.userPrompt.includes("↳ 角色局内姿态指向："));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("R07-6: Mock HTTP staged run (r07_t_5 -> r07_all_21 cache merge -> 0-call rerun) & blind packet zero-leak verification", async () => {
  const tmp = makeTempDir("nde-r07-test-");
  try {
    saveEvalConfig(makeTestConfig(), tmp);
    const mock = makeMockOpenAiFetch();

    // Stage 1: run r07_t_5 (5 live calls)
    const runT = await runV534ProsePilot({
      pack: "r07_t_5",
      cachePolicy: "reuse_cached_ok",
      rootDir: tmp,
      fetchImpl: mock.fetchImpl,
    });
    assert.equal(runT.metrics.actualHttpDispatches, 5);
    assert.equal(runT.metrics.okUnits, 5);
    assert.equal(mock.getCount(), 5);

    // Stage 2: run r07_all_21 reusing cache (16 new live calls + 5 cache hits = 21 ok)
    const runAll = await runV534ProsePilot({
      pack: "r07_all_21",
      cachePolicy: "reuse_cached_ok",
      rootDir: tmp,
      fetchImpl: mock.fetchImpl,
    });
    assert.equal(runAll.metrics.actualHttpDispatches, 16);
    assert.equal(runAll.metrics.cacheHits, 5);
    assert.equal(runAll.metrics.okUnits, 21);
    assert.equal(mock.getCount(), 21);

    // Stage 3: rerun r07_all_21 (0 new live calls, 21 cache hits)
    const rerunAll = await runV534ProsePilot({
      pack: "r07_all_21",
      cachePolicy: "reuse_cached_ok",
      rootDir: tmp,
      fetchImpl: mock.fetchImpl,
    });
    assert.equal(rerunAll.metrics.actualHttpDispatches, 0);
    assert.equal(rerunAll.metrics.cacheHits, 21);
    assert.equal(mock.getCount(), 21);

    // Blind packet export must include B1-B6, N1-N5, N/A, non-auto-fail rule, and ZERO arm/provenance leaks
    const blindMd = renderPilotBlindPacketMarkdown(runAll);
    for (const token of ["B1", "B2", "B3", "B4", "B5", "B6", "N1", "N2", "N3", "N4", "N5", "N/A", "绝不自动判错或自动扣分"]) {
      assert.ok(blindMd.includes(token), `Blind packet must include ${token}`);
    }
    for (const forbidden of [
      "P0_no_stance",
      "Arm P0",
      "Arm P1",
      "Arm P2",
      "Arm P3",
      "manual_controlled_construct",
      "production_baseline",
      "production_ablation",
      "R07_T_STANCE_PIVOT",
      "<director_guidance",
      "sk-r07-test-secret-001",
    ]) {
      assert.ok(!blindMd.includes(forbidden), `Blind packet MUST NOT leak ${forbidden}`);
    }

    // Reveal key & full report contain provenance & all 21 cells cleanly
    const revealJson = buildPilotRevealKeyJson(runAll);
    const totalRevealSlots = revealJson.groups.reduce((sum, g) => sum + g.slots.length, 0);
    assert.equal(totalRevealSlots, 21);
    const fullMd = renderPilotFullReportMarkdown(runAll);
    assert.ok(fullMd.includes("manual_controlled_construct"));
    assert.ok(fullMd.includes("P0_no_stance"));
    assert.ok(!fullMd.includes("sk-r07-test-secret-001"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("R07-7: Calibrated R07 materials eliminate answer-hinting, reaction menus, undisclosed G 2nd-draft leaks, and F37/F41 factual mismatches", () => {
  const byCode = new Map(getR07Scenarios().map((s) => [s.shortCode, s]));

  // Q1 / Q2: aligned with F37 "把手机扣在标本夹上", zero "合上素描本", zero extra suppression instruction
  for (const code of ["R07_Q1", "R07_Q2"] as const) {
    const q = byCode.get(code)!;
    for (const arm of ["P0", "P1", "P2", "P3"] as const) {
      const g = q.customArmGuidanceMap?.[arm] || "";
      assert.ok(!g.includes("合上素描本"), `${code} ${arm} must align with F37 标本夹`);
      assert.ok(!g.includes("此刻不必刻意提起"), `${code} ${arm} must not inject extra suppression instruction`);
    }
    assert.ok(q.customArmGuidanceMap!.P1!.includes("把手机扣在标本夹上"));
    assert.ok(q.customArmGuidanceMap!.P2!.includes("把手机扣在标本夹上"));
    assert.ok(q.customArmGuidanceMap!.P3!.includes("把手机扣在标本夹上"));
    assert.ok(
      q.characterUnderstandingProvenance.every((p) => !p.claimSummary.includes("合上素描本")),
      `${code} provenance must align with F37 标本夹`
    );
  }

  // M: zero reaction-option menus across P1/P2/P3 while preserving distinct P1/P2/P3 blocks
  const m = byCode.get("R07_M")!;
  for (const arm of ["P1", "P2", "P3"] as const) {
    const g = m.customArmGuidanceMap?.[arm] || "";
    assert.ok(!g.includes("谁借他人表态顺势接话"), `R07_M ${arm} must not list concrete reaction menu`);
    assert.ok(!g.includes("继续坚守原立场、暂缓表态"), `R07_M ${arm} must not list concrete reaction menu`);
  }
  assert.notEqual(m.customArmGuidanceMap!.P1, m.customArmGuidanceMap!.P2);
  assert.notEqual(m.customArmGuidanceMap!.P2, m.customArmGuidanceMap!.P3);
  assert.notEqual(m.customArmGuidanceMap!.P1, m.customArmGuidanceMap!.P3);

  // T: P3 eliminates trigger condition & unverified single-cause assertion; P0 & P0_no_stance stay exact
  const t = byCode.get("R07_T")!;
  const tP3 = t.customArmGuidanceMap!.P3!;
  assert.ok(!tP3.includes("被问到实处时"), "R07_T P3 must not contain trigger-condition answer hint");
  assert.ok(!tP3.includes("拉不下脸先退让"), "R07_T P3 must not assert unconfirmed single-cause psychology");
  assert.equal(buildPilotCellForScenarioArm(t, "P0").fullPromptHash, "d7637df13625");
  assert.equal(buildPilotCellForScenarioArm(t, "P0_no_stance").fullPromptHash, "ac5a2ffa2ab9");

  // G: zero researcher binary choice, zero undisclosed 2nd-draft leak into P1/P2/P3, F41 time unified to 前天傍晚
  const g = byCode.get("R07_G")!;
  const gWalls = g.sharedContext.unconfirmedOrPrivateWalls.join("\n");
  assert.ok(
    !gWalls.includes("顺着老习惯送他离开，还是难得开口留他多坐一会儿"),
    "R07_G sharedContext must not frame researcher binary choice"
  );
  for (const arm of ["P1", "P2", "P3"] as const) {
    const block = g.customArmGuidanceMap?.[arm] || "";
    assert.ok(!block.includes("二稿"), `R07_G ${arm} must not leak undisclosed 2nd draft`);
    assert.ok(!block.includes("昨晚收拾工具"), `R07_G ${arm} must match F41 前天傍晚`);
    assert.ok(!block.includes("隐约期待"), `R07_G ${arm} must not assert unconfirmed current psychology`);
    assert.ok(!block.includes("自然开口、含蓄试探还是微笑目送"), `R07_G ${arm} must not list behavior menu`);
    assert.ok(!block.includes("顺着老习惯送他离开"), `R07_G ${arm} must not frame binary choice`);
  }
  assert.ok(g.customArmGuidanceMap!.P1!.includes("前天傍晚"));
  assert.ok(g.customArmGuidanceMap!.P3!.includes("前天傍晚"));
});

