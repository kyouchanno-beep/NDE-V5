import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../server.ts";
import {
  createDefaultEvalConfig,
  saveEvalConfig,
  type EvalWorkbenchStoredConfig,
} from "./config-store.ts";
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

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + needle.length;
  }
  return count;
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

  // Empty selection retains legacy R05 pilot_all_14 default
  const emptyPlan = resolveProseEvalPlan({});
  assert.equal(emptyPlan.valid, true);
  assert.equal(emptyPlan.pack, "pilot_all_14");
  assert.equal(emptyPlan.cells.length, 14);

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

test("R06-2: All 5 R06 scenario entries have unique IDs/shortCodes, zero fabricated Arm B, live WP-A Arm C match, and all 4 alt inputs pass leak/non-peeking guards", () => {
  const all = getAllProseEvalScenarios();
  assert.equal(all.length, 14);
  assert.equal(new Set(all.map((s) => s.scenarioId)).size, 14);
  assert.equal(new Set(all.map((s) => s.shortCode)).size, 14);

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

    // 4 alternative player inputs covering all 4 directions, each with non-empty semantic review note
    assert.equal(sc.alternativePlayerInputs.length, 4);
    assert.deepEqual(
      new Set(sc.alternativePlayerInputs.map((a) => a.directionKind)),
      new Set(["continue_topic", "shift_focus", "refuse_or_exit", "creative_unexpected"])
    );
    for (const alt of sc.alternativePlayerInputs) {
      assert.ok(
        alt.offlineAntiPeekingAssessment.length >= 20,
        `${sc.shortCode} ${alt.inputId} review note too short`
      );
    }

    // Backstage leak guards & guidance invariance across ALL 4 alternative inputs
    for (const arm of sc.supportedArms || []) {
      const prompt = buildPilotProseUserPrompt(sc, arm);
      const gDefault = buildPilotArmGuidance(sc, arm);
      for (const guard of sc.backstageLeakGuards) {
        assert.equal(
          prompt.includes(guard),
          false,
          `${sc.shortCode} Arm ${arm} leaked backstage guard: ${guard}`
        );
      }
      for (const alt of sc.alternativePlayerInputs) {
        const altPrompt = buildPilotProseUserPrompt(sc, arm, alt.text);
        assert.equal(
          altPrompt.includes(gDefault),
          true,
          `${sc.shortCode} Arm ${arm} guidance changed under alt input ${alt.inputId}`
        );
        for (const guard of sc.backstageLeakGuards) {
          assert.equal(
            altPrompt.includes(guard),
            false,
            `${sc.shortCode} Arm ${arm} leaked backstage guard under ${alt.inputId}: ${guard}`
          );
        }
      }
    }
  }
});

test("R06-3: Experimental validity closure across S1a/S1b confounders, S2 time-lag/events, S3 clock & firewall, and S4 40-message honest scale", () => {
  const r06 = new Map(getR06Scenarios().map((s) => [s.scenarioId, s]));

  // --- S1a & S1b: controlled confounders (same project, deadline, fatigue, public aspiration, latest input, E_q/E_s) ---
  const s1a = r06.get("R06_S1A_BEFORE")!;
  const s1b = r06.get("R06_S1B_AFTER")!;
  assert.equal(s1a.latestPlayerInput.text, R06_S1_SHARED_LATEST_PLAYER_INPUT);
  assert.equal(s1b.latestPlayerInput.text, R06_S1_SHARED_LATEST_PLAYER_INPUT);
  assert.equal(s1a.recentPublicTurns[0].text, s1b.recentPublicTurns[0].text);
  assert.equal(s1a.interrogativeThinkingBlock, s1b.interrogativeThinkingBlock);
  assert.equal(s1a.declarativeThinkingBlock, s1b.declarativeThinkingBlock);
  assert.match(s1a.sharedContext.publicWorldAndCardSetup, /老棉纺厂文化展厅改造项目/);
  assert.match(s1b.sharedContext.publicWorldAndCardSetup, /老棉纺厂文化展厅改造项目/);
  assert.match(s1a.sharedContext.playerRole, /连加了两晚常规班/);
  assert.match(s1b.sharedContext.playerRole, /连加了两晚常规班/);
  assert.match(s1a.sharedContext.knownOffstageCharacters.join(" "), /周明.*明早九点/);
  assert.match(s1b.sharedContext.knownOffstageCharacters.join(" "), /周明.*明早九点/);
  assert.match(s1b.characterUnderstandingBlock, /直接拒绝/);
  assert.notEqual(s1a.characterUnderstandingBlock, s1b.characterUnderstandingBlock);

  // --- S2: explicit adults, ZERO "半臂距离" F38 leak, F24 vs F28 distinct events, ZERO reaction-menu enumeration ---
  const s2 = r06.get("R06_S2_INTIMACY")!;
  assert.match(s2.sharedContext.playerRole, /31岁/);
  assert.match(s2.sharedContext.presentCharacters.join(" "), /29岁/);
  const s2PreTurnCorpus = [
    s2.sharedContext.publicWorldAndCardSetup,
    ...s2.sharedContext.longTermHistoryMilestones,
    ...s2.sharedContext.npcKnowledgeBoundaries,
    ...s2.sharedContext.unconfirmedOrPrivateWalls,
    s2.armCText,
    s2.characterUnderstandingBlock,
    s2.interrogativeThinkingBlock,
    s2.declarativeThinkingBlock,
  ].join("\n");
  assert.equal(s2PreTurnCorpus.includes("半臂距离"), false, "S2 pre-turn content must NOT leak F38 '半臂距离'");
  assert.equal(s2PreTurnCorpus.includes("羊绒毯"), false, "S2 pre-turn content must NOT leak F38 '羊绒毯'");
  assert.equal(s2PreTurnCorpus.includes("拢到耳后"), false, "S2 pre-turn content must NOT leak F38 '拢到耳后'");
  assert.doesNotMatch(s2PreTurnCorpus, /靠着缓神|拉近距离|保持距离|好感度|亲密度|数值|评分|阶段\d/);
  // F24 and F28 are clearly separated in history & understanding
  assert.ok(s2.sharedContext.longTermHistoryMilestones.some((m) => m.includes("F24") && m.includes("手腕")));
  assert.ok(s2.sharedContext.longTermHistoryMilestones.some((m) => m.includes("F28") && m.includes("留宿")));
  assert.match(s2.characterUnderstandingBlock, /手腕[\s\S]*留宿/);

  // --- S3: unified 24h clock, private details appear strictly ONCE in shared prompt & ZERO times in Arm D/F guidance, E_q/E_s allow unchanged stance ---
  const s3 = r06.get("R06_S3_CAUSAL_GROUP")!;
  assert.equal(s3.sharedContext.presentCharacters.length, 4);
  for (const arm of s3.supportedArms || []) {
    const prompt = buildPilotProseUserPrompt(s3, arm);
    assert.equal(prompt.includes("18 小时"), false, `S3 Arm ${arm} still contains contradictory '18 小时'`);
    assert.equal(prompt.includes("十八小时"), false, `S3 Arm ${arm} still contains contradictory '十八小时'`);
    assert.equal(prompt.includes("24 小时"), true, `S3 Arm ${arm} must state unified 24h window`);
    assert.equal(
      countOccurrences(prompt, "14%"),
      1,
      `S3 Arm ${arm} must mention '14%' strictly 1 time (shared minimal-necessary single occurrence, no magnet repetition)`
    );
  }
  // Arm D character understanding block is strictly production-firewall clean
  assert.doesNotMatch(
    s3.characterUnderstandingBlock,
    /14%|微漏|备用柴油|声呐|2400\s*米|免责|装备院内部来函/
  );
  // E_q / E_s explicitly allow keeping stance unchanged
  assert.match(s3.interrogativeThinkingBlock, /坚持既有底线不动/);
  assert.match(s3.declarativeThinkingBlock, /坚持既有底线不动/);

  // --- S4: 40 raw messages / 20 exchanges, dispersed facts, honest scale note, clear proof vs first press-run copies, non-target cares in D, zero answer-category peeking in E_q/E_s ---
  const s4 = r06.get("R06_S4_LONG_CONTEXT")!;
  assert.equal(s4.rawLongHistoryMode, true);
  assert.equal(s4.recentPublicTurns.length, 40);
  assert.equal(s4.sharedContext.longTermHistoryMilestones.length, 0);
  assert.equal(s4.sharedContext.npcKnowledgeBoundaries.length, 0);
  assert.equal(s4.sharedContext.unconfirmedOrPrivateWalls.length, 0);
  const s4ArmAPrompt = buildPilotProseUserPrompt(s4, "A");
  assert.equal(s4ArmAPrompt.includes("此前长期相处与公开经历摘要"), false);
  assert.equal(s4ArmAPrompt.includes("各方公开知情边界"), false);
  assert.equal(s4ArmAPrompt.includes("【对话历史记录】"), true);
  assert.equal(s4ArmAPrompt.includes("[F1 · "), true);
  assert.equal(s4ArmAPrompt.includes("[F40 · "), true);
  // Context stats honesty check
  assert.ok(s4.contextStats);
  assert.equal(s4.contextStats!.rawDialogueTurns, 40);
  assert.equal(s4.contextStats!.rawMessageCount, 40);
  assert.equal(s4.contextStats!.dialogueExchangeCount, 20);
  assert.equal(s4.contextStats!.sharedPromptChars, s4ArmAPrompt.length);
  assert.match(s4.contextStats!.scaleHonestyNote || "", /40 条历史消息.*20 次双方交互/);
  assert.match(s4.contextStats!.scaleHonestyNote || "", /尚未构成数万 Token 级真实超长存档压力/);
  // Physical proof vs formal first press-run copies distinction
  assert.match(s4.latestPlayerInput.text, /印前手工白样/);
  assert.match(s4.latestPlayerInput.text, /首批成品样书/);
  // Non-target cares included in Arm D so Prose must filter rather than receive a 3-for-3 cheat sheet
  assert.match(s4.characterUnderstandingBlock, /房东唐叔/);
  assert.match(s4.characterUnderstandingBlock, /林岚/);
  // E_q / E_s must NOT enumerate the 3 target answer categories or ask to catch them one-by-one
  for (const thinking of [s4.interrogativeThinkingBlock, s4.declarativeThinkingBlock]) {
    assert.doesNotMatch(thinking, /出版底线|人情约定|书局下一步打算|一条条接住|逐项/);
  }
});

test("R06-4: Preset Slice A (18), Slice B (16), and Slice C (12 total / 4 cache hits / 8 new HTTP calls after A+B) match preflight & runtime 100%", async () => {
  const dir = makeTempDir("nde-r06-slices-");
  try {
    const cfg = makeTestConfig({ maxCallsPerRun: 40, maxBudgetUsd: 10 });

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

    // Slice C AFTER Slice A + B: 12 total units, 4 cached hits (S2 E_q r1/r2 + S3 E_q r1/r2), strictly 8 NEW live HTTP calls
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

    const blindMd = renderPilotBlindPacketMarkdown(runC);
    const reveal = buildPilotRevealKeyJson(runC);
    assert.equal(reveal.groups.length, 2);
    assert.equal(reveal.groups[0].slots.length, 6);
    assert.equal(reveal.groups[1].slots.length, 6);
    assert.equal(blindMd.includes("R06_S2"), false);
    assert.equal(blindMd.includes("R06_S3"), false);
    assert.equal(blindMd.includes("E_q"), false);
    assert.equal(blindMd.includes("E_s"), false);
    assert.equal(blindMd.includes("__r2"), false);
    assert.equal(blindMd.includes("__r3"), false);

    const s2Group = reveal.groups.find((g) => g.scenarioId === "R06_S2_INTIMACY")!;
    assert.equal(s2Group.slots.filter((s) => s.arm === "E_q").length, 3);
    assert.equal(s2Group.slots.filter((s) => s.arm === "E_s").length, 3);
    assert.equal(s2Group.slots.filter((s) => s.fromCache).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("R06-5: Invalid selections (Arm B on R06, invalid samplesPerCell, unknown pack) block with 0 HTTP dispatches", async () => {
  const dir = makeTempDir("nde-r06-invalid-");
  try {
    const cfg = makeTestConfig();
    const mock = makeMockOpenAiFetch();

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

    const preUnknown = previewPilotPreflight({
      pack: "nonexistent_pack",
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

test("R06-6: Duplicate prose across repeats emits warning WITHOUT auto-retry; blind packet uses runtime context snapshot; report reflects honest S4 scale", async () => {
  const dir = makeTempDir("nde-r06-dup-snap-");
  try {
    const cfg = makeTestConfig({ maxCallsPerRun: 10 });
    const mockSame = makeMockOpenAiFetch({
      sameTextEveryCall: "她抬眼看了看桌上的印前手工白样，指腹轻轻抚过深烟灰的锁线书脊，语气平稳地把自己的想法说明白了。",
    });

    const run = await runV534ProsePilot({
      pack: "custom",
      entries: [{ scenarioId: "R06_S4_LONG_CONTEXT", arms: ["C"], samplesPerCell: 2 }],
      rootDir: dir,
      configOverride: cfg,
      fetchImpl: mockSame.fetchImpl,
      blindSeed: "seed-dup",
    });

    assert.equal(run.status, "completed");
    assert.equal(run.metrics.actualHttpDispatches, 2);
    assert.equal(mockSame.getCount(), 2);
    assert.equal(run.duplicateProseWarnings?.length, 1);
    assert.equal(run.cells[1].duplicateOfCellId, "R06_S4__C");

    const fullMd = renderPilotFullReportMarkdown(run);
    assert.equal(fullMd.includes("重复采样重合提示"), true);
    assert.equal(fullMd.includes("多轮原始历史规模统计"), true);
    assert.equal(fullMd.includes("40 条历史消息"), true);
    assert.equal(fullMd.includes("尚未构成数万 Token 级真实超长存档压力"), true);
    assert.equal(fullMd.includes("NDE-V5.3.3.json"), false);

    const mutatedRun = JSON.parse(JSON.stringify(run));
    mutatedRun.reviewContextSnapshots.R06_S4_LONG_CONTEXT.publicWorldAndCardSetup =
      "SNAPSHOT_FROZEN_MARKER_V534_HISTORICAL_CONTEXT";
    const blindMd = renderPilotBlindPacketMarkdown(mutatedRun);
    assert.equal(blindMd.includes("SNAPSHOT_FROZEN_MARKER_V534_HISTORICAL_CONTEXT"), true);
    assert.equal(blindMd.includes("已确认长期经历与关系演变"), false);

    const catalog = getPilotCatalog(dir, cfg);
    assert.equal(catalog.scenarios.length, 14);
    assert.equal(catalog.packs.length, 12);
    assert.equal(catalog.cachedRepeatCountsByScenario.R06_S4_LONG_CONTEXT.r1, 1);
    assert.equal(catalog.cachedRepeatCountsByScenario.R06_S4_LONG_CONTEXT.r2, 1);
    assert.equal(catalog.cachedRepeatCountsByScenario.R06_S4_LONG_CONTEXT.r3, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("R06-7: Plan validation & HTTP route hardening reject preset repeat conflicts, whitespace duplicates, and malformed types with HTTP 400 and 0 dispatches", async () => {
  const dir = makeTempDir("nde-r06-plan-hardening-");
  const cfg = makeTestConfig({ maxCallsPerRun: 40, maxBudgetUsd: 10 });
  saveEvalConfig(cfg, dir);

  const mock = makeMockOpenAiFetch();

  try {
    // 1. Fixed presets MUST reject conflicting samplesPerCell (no silent 14->42 expansion, no silent ignoring!)
    const conflict1 = resolveProseEvalPlan({ pack: "pilot_all_14", samplesPerCell: 3 });
    assert.equal(conflict1.valid, false);
    assert.equal(conflict1.cells.length, 0);
    assert.match(conflict1.errors.join(" "), /固定预设包|custom/);

    const conflict2 = resolveProseEvalPlan({ pack: "r06_slice_a_18", samplesPerCell: 1 });
    assert.equal(conflict2.valid, false);
    assert.equal(conflict2.cells.length, 0);
    assert.match(conflict2.errors.join(" "), /固定预设包|custom/);

    const conflict3 = resolveProseEvalPlan({ pack: "r06_slice_b_16", samplesPerCell: 2 });
    assert.equal(conflict3.valid, false);
    assert.equal(conflict3.cells.length, 0);

    // Matching uniform preset samplesPerCell remains accepted without expanding/shrinking
    const match1 = resolveProseEvalPlan({ pack: "pilot_all_14", samplesPerCell: 1 });
    assert.equal(match1.valid, true);
    assert.equal(match1.cells.length, 14);
    const match2 = resolveProseEvalPlan({ pack: "r06_slice_a_18", samplesPerCell: 2 });
    assert.equal(match2.valid, true);
    assert.equal(match2.cells.length, 18);

    // 2. Whitespace-padded duplicates in scenarioIds & arms normalize BEFORE dedupe -> strictly unique cellIds
    const wsDedup = resolveProseEvalPlan({
      pack: "custom",
      scenarioIds: ["R06_S4_LONG_CONTEXT", " R06_S4_LONG_CONTEXT ", "\tR06_S4_LONG_CONTEXT\n"],
      arms: ["C", " C ", "D", "D "],
      samplesPerCell: 2,
    });
    assert.equal(wsDedup.valid, true);
    assert.deepEqual(wsDedup.selectedScenarioIds, ["R06_S4_LONG_CONTEXT"]);
    assert.deepEqual(wsDedup.selectedArms, ["C", "D"]);
    assert.equal(wsDedup.cells.length, 4);
    assert.equal(new Set(wsDedup.cells.map((c) => c.cellId)).size, 4);

    // Whitespace-padded duplicate entries MUST be rejected as duplicate scenario
    const wsDupEntries = resolveProseEvalPlan({
      pack: "custom",
      entries: [
        { scenarioId: "R06_S4_LONG_CONTEXT", arms: ["C"], samplesPerCell: 1 },
        { scenarioId: " R06_S4_LONG_CONTEXT ", arms: ["D"], samplesPerCell: 1 },
      ],
    });
    assert.equal(wsDupEntries.valid, false);
    assert.equal(wsDupEntries.cells.length, 0);
    assert.match(wsDupEntries.errors.join(" "), /重复/);

    // 3. Malformed types MUST reject (NEVER fall back to default 14-unit pilot_all_14!)
    const malformedPayloads: Array<Record<string, unknown>> = [
      { entries: "bad" },
      { entries: {} },
      { pack: "custom", entries: "bad" },
      { scenarioIds: "R06_S4_LONG_CONTEXT", arms: ["C"] },
      { scenarioIds: ["R06_S4_LONG_CONTEXT"], arms: "C" },
      { pack: 123 },
      { pack: "" },
      { pack: null },
      { pack: "pilot_all_14", scenarioIds: ["R06_S4_LONG_CONTEXT"] },
      { pack: "pilot_all_14", entries: [{ scenarioId: "R06_S4_LONG_CONTEXT", arms: ["C"] }] },
    ];

    for (const payload of malformedPayloads) {
      const plan = resolveProseEvalPlan(payload);
      assert.equal(
        plan.valid,
        false,
        `Malformed payload must be rejected (no 14-unit fallback): ${JSON.stringify(payload)}`
      );
      assert.equal(plan.cells.length, 0);

      const runRes = await runV534ProsePilot({
        ...payload,
        rootDir: dir,
        configOverride: cfg,
        fetchImpl: mock.fetchImpl,
      });
      assert.equal(runRes.status, "failed_preflight");
      assert.equal(runRes.metrics.actualHttpDispatches, 0);
    }
    assert.equal(mock.getCount(), 0);

    // 4. Real Express HTTP routes (/api/eval/pilot/preflight & /api/eval/pilot/run) reject invalid payloads with HTTP 400
    const app = await createApp({ rootDir: dir, disableVite: true });
    const server = await new Promise<import("node:http").Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    try {
      const port = (server.address() as AddressInfo).port;
      const baseUrl = `http://127.0.0.1:${port}`;

      const httpBadPayloads: Array<Record<string, unknown>> = [
        { pack: "pilot_all_14", samplesPerCell: 3 },
        { pack: "r06_slice_a_18", samplesPerCell: 1 },
        { entries: "not-an-array" },
        { scenarioIds: "R06_S4_LONG_CONTEXT", arms: ["C"] },
        { pack: 999 },
        { pack: "pilot_all_14", cachePolicy: "invalid_policy" },
      ];

      for (const payload of httpBadPayloads) {
        for (const endpoint of ["/api/eval/pilot/preflight", "/api/eval/pilot/run"]) {
          const resp = await fetch(`${baseUrl}${endpoint}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          });
          assert.equal(
            resp.status,
            400,
            `${endpoint} must return HTTP 400 for ${JSON.stringify(payload)}, got ${resp.status}`
          );
          const json = (await resp.json()) as { ok: boolean; error?: string; preview?: { totalUnits: number } };
          assert.equal(json.ok, false);
          assert.ok(json.error && json.error.length > 0);
          if (json.preview) {
            assert.equal(json.preview.totalUnits, 0);
          }
        }
      }

      // Valid preset & valid custom UI payloads still succeed on /api/eval/pilot/preflight
      for (const goodPayload of [
        { pack: "pilot_all_14" },
        { pack: "r06_slice_a_18" },
        {
          pack: "custom",
          entries: [{ scenarioId: "R06_S4_LONG_CONTEXT", arms: ["A", "C"], samplesPerCell: 2 }],
        },
      ]) {
        const resp = await fetch(`${baseUrl}/api/eval/pilot/preflight`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(goodPayload),
        });
        assert.equal(resp.status, 200, `Valid payload failed: ${JSON.stringify(goodPayload)}`);
        const json = (await resp.json()) as { ok: boolean; preview: { totalUnits: number; blockedByInvalidPlan: boolean } };
        assert.equal(json.ok, true);
        assert.equal(json.preview.blockedByInvalidPlan, false);
        assert.ok(json.preview.totalUnits > 0);
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
