import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDefaultEvalConfig, type EvalWorkbenchStoredConfig } from "./config-store.ts";
import {
  getAllProseEvalScenarios,
  getR06DatasetFingerprint,
  resolveProseEvalPlan,
} from "./prose-eval-registry.ts";
import {
  getR06Scenarios,
  reproduceR06WpABaselines,
  R06_S1_SHARED_LATEST_PLAYER_INPUT,
} from "./r06-prose-eval-datasets.ts";
import {
  buildPilotArmGuidance,
  buildPilotCellForScenarioArm,
  buildPilotCells,
  buildPilotProseUserPrompt,
  getPilotDatasetFingerprint,
  getPilotScenarios,
  PILOT_PROSE_SYSTEM_PROMPT,
} from "./v534-prose-pilot-datasets.ts";
import {
  buildPilotRevealKeyJson,
  computePilotCellCacheKey,
  getPilotCatalog,
  normalizeSafeEndpoint,
  previewPilotPreflight,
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
  baseUrl?: string;
  inputUsdPer1M?: number | null;
  outputUsdPer1M?: number | null;
  maxTokens?: number;
}): EvalWorkbenchStoredConfig {
  const cfg: EvalWorkbenchStoredConfig = createDefaultEvalConfig();
  cfg.prose.reuseBrain = false;
  cfg.prose.provider = "openai";
  cfg.prose.baseUrl = overrides?.baseUrl ?? "https://mock-r06.example.test/v1";
  cfg.prose.apiKey = "sk-r06-test-secret-001";
  cfg.prose.model = overrides?.model ?? "mock-prose-r06";
  cfg.prose.temperature = 0.7;
  cfg.prose.maxTokens = overrides?.maxTokens ?? 1200;
  cfg.prose.useArmor = false;
  cfg.prose.inputUsdPer1M = overrides?.inputUsdPer1M === undefined ? 1.2 : overrides.inputUsdPer1M;
  cfg.prose.outputUsdPer1M = overrides?.outputUsdPer1M === undefined ? 4.8 : overrides.outputUsdPer1M;
  cfg.execution.maxCallsPerRun = overrides?.maxCallsPerRun ?? 40;
  cfg.execution.maxBudgetUsd = overrides?.maxBudgetUsd ?? 10.0;
  cfg.execution.delayMsBetweenCalls = 0;
  return cfg;
}

function makeMockOpenAiFetch(opts?: {
  sameTextEveryCall?: string;
  onDispatch?: (callIdx: number, body: Record<string, unknown>) => void;
}) {
  let count = 0;
  const fetchImpl: typeof fetch = async (_url, init) => {
    count += 1;
    const callIdx = count;
    const parsed = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
    opts?.onDispatch?.(callIdx, parsed);
    const content =
      opts?.sameTextEveryCall ??
      `【模拟独立采样 #${callIdx}】台灯暖光落在桌沿，她停顿半拍，先顺着对方刚才递过来的话头接了一句，再按自己的判断给出不卑不亢的回应，留出自然接话的余地。`;
    return new Response(
      JSON.stringify({
        id: `mock-r06-${callIdx}`,
        model: String(parsed.model || "mock-prose-r06"),
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content },
          },
        ],
        usage: { prompt_tokens: 1800, completion_tokens: 180 },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };
  return { fetchImpl, getCount: () => count };
}

test("R06-1: R05 legacy scenarios, 14-unit pilot_all_14, fingerprint, and cache.v3 key are 100% preserved", () => {
  const r05Scenarios = getPilotScenarios();
  assert.equal(r05Scenarios.length, 2);
  assert.equal(getPilotDatasetFingerprint(), "feb77b74c533");

  const r05Cells = buildPilotCells("pilot_all_14");
  assert.equal(r05Cells.length, 14);
  assert.deepEqual(
    r05Cells.map((c) => c.cellId),
    [
      "S1__A",
      "S1__B",
      "S1__C",
      "S1__D",
      "S1__E_q",
      "S1__E_s",
      "S1__F",
      "S2__A",
      "S2__B",
      "S2__C",
      "S2__D",
      "S2__E_q",
      "S2__E_s",
      "S2__F",
    ]
  );

  // Resolve pilot_all_14 via unified registry: strictly 14 cells, NEVER silently expanded by R06
  const plan = resolveProseEvalPlan({ pack: "pilot_all_14" });
  assert.equal(plan.valid, true);
  assert.equal(plan.suite, "R05");
  assert.equal(plan.cells.length, 14);

  // Verify sampleIndex=1 cache key matches the exact legacy cache.v3 schema byte-for-byte
  const cfg = makeTestConfig();
  const s1a = r05Cells[0];
  const { cacheEndpointDigest } = normalizeSafeEndpoint(cfg.prose.baseUrl);
  const expectedLegacyKey = createHash("sha256")
    .update(
      JSON.stringify({
        schema: "nde.v534.prose_pilot.cache.v3",
        cellId: s1a.cellId,
        fullPromptHash: s1a.fullPromptHash,
        provider: cfg.prose.provider,
        cacheEndpointDigest,
        model: cfg.prose.model,
        temperature: cfg.prose.temperature,
        maxTokens: cfg.prose.maxTokens,
        useArmor: cfg.prose.useArmor,
        customHeadersHash: "none",
      }),
      "utf-8"
    )
    .digest("hex")
    .slice(0, 24);
  assert.equal(computePilotCellCacheKey(s1a, cfg.prose), expectedLegacyKey);

  // Repeat r2 gets a strictly different cellId and independent cache key
  const s1aR2 = buildPilotCellForScenarioArm(r05Scenarios[0], "A", 2);
  assert.equal(s1aR2.cellId, "S1__A__r2");
  assert.notEqual(
    computePilotCellCacheKey(s1aR2, cfg.prose),
    computePilotCellCacheKey(s1a, cfg.prose)
  );
});

test("R06-2: All 5 R06 scenario entries have unique IDs/shortCodes, zero fabricated Arm B, live WP-A Arm C match, and 4 alt inputs", () => {
  const all = getAllProseEvalScenarios();
  assert.equal(all.length, 7);
  assert.equal(new Set(all.map((s) => s.scenarioId)).size, 7);
  assert.equal(new Set(all.map((s) => s.shortCode)).size, 7);

  const r06 = getR06Scenarios();
  assert.equal(r06.length, 5);
  assert.equal(getR06DatasetFingerprint().length, 12);

  const liveBaselines = reproduceR06WpABaselines();

  for (const sc of r06) {
    assert.equal(sc.suite, "R06");
    assert.equal(sc.supportedArms?.includes("B"), false, `${sc.shortCode} must NOT support Arm B`);
    assert.equal(sc.frozenV533ArmBText, "", `${sc.shortCode} must have empty frozenV533ArmBText`);
    assert.throws(() => buildPilotArmGuidance(sc, "B"), /不支持实验臂 B|未冻结/);

    // Live WP-A compilation reproduces Arm C byte-for-byte
    const baseline = liveBaselines[sc.shortCode as keyof typeof liveBaselines];
    assert.equal(sc.armCText, baseline.d0Text, `${sc.shortCode} Arm C must match live WP-A`);
    assert.equal(sc.armCSha256, baseline.d0Sha256);
    assert.equal(sc.armCMatchesActualWpA, true);

    // 4 alternative player inputs covering all 4 directions
    assert.equal(sc.alternativePlayerInputs.length, 4);
    assert.deepEqual(
      new Set(sc.alternativePlayerInputs.map((a) => a.directionKind)),
      new Set(["continue_topic", "shift_focus", "refuse_or_exit", "creative_unexpected"])
    );

    // Backstage leak guards do not appear in any supported arm prompt
    for (const arm of sc.supportedArms || []) {
      const prompt = buildPilotProseUserPrompt(sc, arm);
      for (const guard of sc.backstageLeakGuards) {
        assert.equal(
          prompt.includes(guard),
          false,
          `${sc.shortCode} Arm ${arm} leaked backstage guard: ${guard}`
        );
      }
      // Guidance must stay identical regardless of player input (zero peeking)
      const gDefault = buildPilotArmGuidance(sc, arm);
      assert.equal(buildPilotProseUserPrompt(sc, arm, sc.alternativePlayerInputs[0].text).includes(gDefault), true);
    }
  }
});

test("R06-3: Paired S1a/S1b share byte-identical latest player input; S2 adults explicit; S4 has 26 raw turns & zero milestone cheat sheet", () => {
  const r06 = new Map(getR06Scenarios().map((s) => [s.scenarioId, s]));

  // S1a & S1b paired latest player input byte-identical
  const s1a = r06.get("R06_S1A_BEFORE")!;
  const s1b = r06.get("R06_S1B_AFTER")!;
  assert.equal(s1a.latestPlayerInput.text, R06_S1_SHARED_LATEST_PLAYER_INPUT);
  assert.equal(s1b.latestPlayerInput.text, R06_S1_SHARED_LATEST_PLAYER_INPUT);
  assert.equal(s1a.latestPlayerInput.text, s1b.latestPlayerInput.text);
  assert.notEqual(s1a.characterUnderstandingBlock, s1b.characterUnderstandingBlock);

  // S2 explicit adult characters & zero numeric meters
  const s2 = r06.get("R06_S2_INTIMACY")!;
  assert.match(s2.sharedContext.playerRole, /31岁/);
  assert.match(s2.sharedContext.presentCharacters.join(" "), /29岁/);
  assert.doesNotMatch(s2.characterUnderstandingBlock, /好感度|亲密度|数值|评分|阶段\d/);

  // S3 3 NPCs + player with strictly non-overlapping knowledge walls
  const s3 = r06.get("R06_S3_CAUSAL_GROUP")!;
  assert.equal(s3.sharedContext.presentCharacters.length, 4);
  assert.ok(s3.sharedContext.npcKnowledgeBoundaries.length >= 3);
  assert.ok(s3.sharedContext.unconfirmedOrPrivateWalls.length >= 3);

  // S4 26 raw turns, ZERO artificial milestone summary cheat sheet for Arm A, exact contextStats
  const s4 = r06.get("R06_S4_LONG_CONTEXT")!;
  assert.equal(s4.rawLongHistoryMode, true);
  assert.equal(s4.recentPublicTurns.length, 26);
  assert.equal(s4.sharedContext.longTermHistoryMilestones.length, 0);
  assert.equal(s4.sharedContext.npcKnowledgeBoundaries.length, 0);
  assert.equal(s4.sharedContext.unconfirmedOrPrivateWalls.length, 0);
  const armAPrompt = buildPilotProseUserPrompt(s4, "A");
  assert.equal(armAPrompt.includes("此前长期相处与公开经历摘要"), false);
  assert.equal(armAPrompt.includes("各方公开知情边界"), false);
  assert.equal(armAPrompt.includes("【对话历史记录】"), true);
  assert.equal(armAPrompt.includes("[F1 · "), true);
  assert.equal(armAPrompt.includes("[F26 · "), true);
  assert.ok(s4.contextStats);
  assert.equal(s4.contextStats!.rawDialogueTurns, 26);
  assert.equal(s4.contextStats!.sharedPromptChars, armAPrompt.length);
  assert.ok(s4.contextStats!.estimatedPromptTokens > 1500);
});

test("R06-4: Preset Slice A (18), Slice B (16), and Slice C (12 total / 4 cache hits / 8 new HTTP calls after A+B) match preflight & runtime 100%", async () => {
  const dir = makeTempDir("nde-r06-slices-");
  try {
    const cfg = makeTestConfig({ maxCallsPerRun: 40, maxBudgetUsd: 10 });

    // Slice A preflight + live mock run: 18 units (S4 5x2=10 + S2 4x2=8)
    const preA = previewPilotPreflight({ pack: "r06_slice_a_18", rootDir: dir, configOverride: cfg });
    assert.equal(preA.blockedByInvalidPlan, false);
    assert.equal(preA.totalUnits, 18);
    assert.equal(preA.cachedUnits, 0);
    assert.equal(preA.plannedLiveHttpCalls, 18);
    assert.equal(preA.expectedExecutableLiveCalls, 18);

    const mockA = makeMockOpenAiFetch();
    const runA = await runV534ProsePilot({
      pack: "r06_slice_a_18",
      rootDir: dir,
      configOverride: cfg,
      fetchImpl: mockA.fetchImpl,
      blindSeed: "seed-slice-a",
    });
    assert.equal(runA.status, "completed");
    assert.equal(runA.metrics.totalUnits, 18);
    assert.equal(runA.metrics.okUnits, 18);
    assert.equal(runA.metrics.newIndependentOkUnits, 18);
    assert.equal(runA.metrics.cacheHits, 0);
    assert.equal(runA.metrics.actualHttpDispatches, 18);
    assert.equal(mockA.getCount(), 18);

    // Slice B preflight + live mock run: 16 units (S1a 4x1 + S1b 4x1 + S3 4x2)
    const preB = previewPilotPreflight({ pack: "r06_slice_b_16", rootDir: dir, configOverride: cfg });
    assert.equal(preB.totalUnits, 16);
    assert.equal(preB.cachedUnits, 0);
    assert.equal(preB.plannedLiveHttpCalls, 16);

    const mockB = makeMockOpenAiFetch();
    const runB = await runV534ProsePilot({
      pack: "r06_slice_b_16",
      rootDir: dir,
      configOverride: cfg,
      fetchImpl: mockB.fetchImpl,
      blindSeed: "seed-slice-b",
    });
    assert.equal(runB.status, "completed");
    assert.equal(runB.metrics.totalUnits, 16);
    assert.equal(runB.metrics.actualHttpDispatches, 16);
    assert.equal(mockB.getCount(), 16);

    // Slice C AFTER Slice A + B: 12 total units, 4 cached hits (S2 E_q r1/r2 + S3 E_q r1/r2), strictly 8 NEW live HTTP calls!
    const preC = previewPilotPreflight({ pack: "r06_slice_c_12", rootDir: dir, configOverride: cfg });
    assert.equal(preC.totalUnits, 12);
    assert.equal(preC.cachedUnits, 4);
    assert.equal(preC.plannedLiveHttpCalls, 8);
    assert.equal(preC.expectedExecutableLiveCalls, 8);

    const mockC = makeMockOpenAiFetch();
    const runC = await runV534ProsePilot({
      pack: "r06_slice_c_12",
      rootDir: dir,
      configOverride: cfg,
      fetchImpl: mockC.fetchImpl,
      blindSeed: "seed-slice-c",
    });
    assert.equal(runC.status, "completed");
    assert.equal(runC.metrics.totalUnits, 12);
    assert.equal(runC.metrics.okUnits, 12);
    assert.equal(runC.metrics.cacheHits, 4);
    assert.equal(runC.metrics.newIndependentOkUnits, 8);
    assert.equal(runC.metrics.actualHttpDispatches, 8);
    assert.equal(mockC.getCount(), 8);

    // Blind packet & reveal key check on Slice C (2 groups × 6 slots each across E_q/E_s × 3)
    const blindMd = renderPilotBlindPacketMarkdown(runC);
    const reveal = buildPilotRevealKeyJson(runC);
    assert.equal(reveal.groups.length, 2);
    assert.equal(reveal.groups[0].slots.length, 6);
    assert.equal(reveal.groups[1].slots.length, 6);
    // Blind packet must NEVER leak arm names, sample indices (__r2/__r3), or scenario IDs
    assert.equal(blindMd.includes("R06_S2"), false);
    assert.equal(blindMd.includes("R06_S3"), false);
    assert.equal(blindMd.includes("E_q"), false);
    assert.equal(blindMd.includes("E_s"), false);
    assert.equal(blindMd.includes("__r2"), false);
    assert.equal(blindMd.includes("__r3"), false);

    // Reveal key contains full traceable metadata (arm, sampleIndex, fromCache, fullPromptHash)
    const s2Group = reveal.groups.find((g) => g.scenarioId === "R06_S2_INTIMACY")!;
    assert.equal(s2Group.slots.filter((s) => s.arm === "E_q").length, 3);
    assert.equal(s2Group.slots.filter((s) => s.arm === "E_s").length, 3);
    assert.equal(s2Group.slots.filter((s) => s.fromCache).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("R06-5: Invalid selections (Arm B on R06, invalid samplesPerCell, empty plan) block with 0 HTTP dispatches", async () => {
  const dir = makeTempDir("nde-r06-invalid-");
  try {
    const cfg = makeTestConfig();
    const mock = makeMockOpenAiFetch();

    // 1. Arm B on R06 scenario blocked
    const runArmB = await runV534ProsePilot({
      pack: "custom",
      scenarioIds: ["R06_S2_INTIMACY"],
      arms: ["B", "C"],
      samplesPerCell: 1,
      rootDir: dir,
      configOverride: cfg,
      fetchImpl: mock.fetchImpl,
    });
    assert.equal(runArmB.status, "failed_preflight");
    assert.match(runArmB.stopReason || "", /不支持实验臂 B/);
    assert.equal(mock.getCount(), 0);

    // 2. Invalid samplesPerCell (0, 4, 1.5) blocked
    for (const badRepeat of [0, 4, 1.5, -1, "abc"]) {
      const pre = previewPilotPreflight({
        pack: "custom",
        scenarioIds: ["R06_S1A_BEFORE"],
        arms: ["C"],
        samplesPerCell: badRepeat,
        rootDir: dir,
        configOverride: cfg,
      });
      assert.equal(pre.blockedByInvalidPlan, true, `samplesPerCell=${String(badRepeat)} must block`);
      assert.equal(pre.totalUnits, 0);
    }

    // 3. Unknown pack blocked (no silent fallback to pilot_all_14!)
    const preUnknown = previewPilotPreflight({
      pack: "nonexistent_pack" as any,
      rootDir: dir,
      configOverride: cfg,
    });
    assert.equal(preUnknown.blockedByInvalidPlan, true);
    assert.equal(preUnknown.totalUnits, 0);
    assert.equal(mock.getCount(), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("R06-6: Duplicate prose across repeats emits warning WITHOUT auto-retry; blind packet uses runtime context snapshot", async () => {
  const dir = makeTempDir("nde-r06-dup-snap-");
  try {
    const cfg = makeTestConfig({ maxCallsPerRun: 10 });
    const mockSame = makeMockOpenAiFetch({
      sameTextEveryCall: "她抬眼看了看桌上的样书，指腹轻轻抚过深烟灰的锁线书脊，语气平稳地把自己的想法说明白了。",
    });

    const run = await runV534ProsePilot({
      pack: "custom",
      entries: [{ scenarioId: "R06_S4_LONG_CONTEXT", arms: ["C"], samplesPerCell: 2 }],
      rootDir: dir,
      configOverride: cfg,
      fetchImpl: mockSame.fetchImpl,
      blindSeed: "seed-dup",
    });

    // Strictly 2 HTTP calls (NEVER auto-retried on duplicate prose!)
    assert.equal(run.status, "completed");
    assert.equal(run.metrics.actualHttpDispatches, 2);
    assert.equal(mockSame.getCount(), 2);
    assert.equal(run.duplicateProseWarnings?.length, 1);
    assert.equal(run.cells[1].duplicateOfCellId, "R06_S4__C");

    // Full report includes R06-S4 context stats, duplicate warning, and skips bogus V5.3.3 bundle SHA
    const fullMd = renderPilotFullReportMarkdown(run);
    assert.equal(fullMd.includes("重复采样重合提示"), true);
    assert.equal(fullMd.includes("真实长上下文规模统计"), true);
    assert.equal(fullMd.includes("NDE-V5.3.3.json"), false);

    // Mutate runtime snapshot in memory to verify renderPilotBlindPacketMarkdown reads snapshot, NOT live dataset
    const mutatedRun = JSON.parse(JSON.stringify(run));
    mutatedRun.reviewContextSnapshots.R06_S4_LONG_CONTEXT.publicWorldAndCardSetup =
      "SNAPSHOT_FROZEN_MARKER_V534_HISTORICAL_CONTEXT";
    const blindMd = renderPilotBlindPacketMarkdown(mutatedRun);
    assert.equal(blindMd.includes("SNAPSHOT_FROZEN_MARKER_V534_HISTORICAL_CONTEXT"), true);
    assert.equal(blindMd.includes("已确认长期经历与关系演变"), false);

    // Catalog reports all 7 scenarios and R06 fingerprint cleanly
    const catalog = getPilotCatalog(dir, cfg);
    assert.equal(catalog.scenarios.length, 7);
    assert.equal(catalog.packs.length, 6);
    assert.equal(catalog.cachedRepeatCountsByScenario.R06_S4_LONG_CONTEXT.r1, 1);
    assert.equal(catalog.cachedRepeatCountsByScenario.R06_S4_LONG_CONTEXT.r2, 1);
    assert.equal(catalog.cachedRepeatCountsByScenario.R06_S4_LONG_CONTEXT.r3, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
