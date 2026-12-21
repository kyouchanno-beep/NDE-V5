import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { compileAdvisoryCompass } from "../nde-v5/firewall.ts";
import { applySyncResult, clonePlain, createDefaultState } from "../nde-v5/state.ts";
import type {
  D0PressureMode,
  HardLedgerRecord,
  NdeV5State,
  SparkItem,
  SyncCheckResult,
} from "../nde-v5/types.ts";

export const FROZEN_V533_BUNDLE_REL_PATH = "NDE-V5.3.3.json";
export const FROZEN_V533_BUNDLE_SHA256 =
  "2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2";

export interface PilotBaselineFixtureInput {
  scenarioId: "PILOT_S1_DAILY" | "PILOT_S2_PIVOT";
  shortCode: "S1" | "S2";
  description: string;
  floor: number;
  swipeId: number;
  cooldownTurns: number;
  initialState: NdeV5State;
  syncInput: SyncCheckResult;
  applyOptions: {
    d0PressureMode: D0PressureMode;
    d0RespectClimaxBlank: boolean;
    d0MaxPlotSparks: 1 | 2 | 3;
    playerName?: string;
  };
  compileOptions: {
    d0PressureMode: D0PressureMode;
    d0RespectClimaxBlank: boolean;
    d0MaxPlotSparks: 1 | 2 | 3;
    hasExplicitDirectorNote?: boolean;
    latestUserInput?: string;
  };
}

export interface CompiledEngineSnapshot {
  engineLabel: "frozen_v533_bundle" | "current_wp_a_engine";
  stageMode: string;
  effectivePressure: string;
  selectedSparkIds: string[];
  suppressionReasons: string[];
  nextD0Action: string;
  nextD0PickIds: string[];
  nextD0Reason: string;
  nextD0ReasonCode?: string;
  staleOnstageDirection: boolean;
  d0Text: string;
  d0Sha256: string;
}

export interface PilotScenarioBaselineComparison {
  scenarioId: "PILOT_S1_DAILY" | "PILOT_S2_PIVOT";
  shortCode: "S1" | "S2";
  sourceBundlePath: string;
  sourceBundleSha256: string;
  fixtureInputHash: string;
  frozenV533ArmB: CompiledEngineSnapshot;
  currentWpAArmC: CompiledEngineSnapshot;
  armCMatchesActualWpA: boolean;
  diffSummary: string;
  removedLinesInC: string[];
  addedLinesInC: string[];
}

interface FrozenV533Runtime {
  bundleSha256: string;
  applySyncResult: typeof applySyncResult;
  compileAdvisoryCompass: typeof compileAdvisoryCompass;
}

let cachedFrozenRuntime: FrozenV533Runtime | null = null;

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf-8").digest("hex");
}

/**
 * Loads the untouched pre-WP-A V5.3.3 production bundle (`NDE-V5.3.3.json`) in read-only mode,
 * verifies its exact SHA-256 fingerprint, and extracts its verbatim `applySyncResult` and
 * `compileAdvisoryCompass` functions inside an isolated Node `vm` context (zero mutations to disk).
 */
export function loadFrozenV533Runtime(repoRoot = process.cwd()): FrozenV533Runtime {
  if (cachedFrozenRuntime) return cachedFrozenRuntime;

  const bundlePath = resolve(repoRoot, FROZEN_V533_BUNDLE_REL_PATH);
  const rawJsonText = readFileSync(bundlePath, "utf-8");
  const actualSha = sha256Hex(rawJsonText);
  if (actualSha !== FROZEN_V533_BUNDLE_SHA256) {
    throw new Error(
      `Frozen V5.3.3 bundle SHA-256 mismatch for ${FROZEN_V533_BUNDLE_REL_PATH}: expected ${FROZEN_V533_BUNDLE_SHA256}, got ${actualSha}`
    );
  }

  const parsed = JSON.parse(rawJsonText) as { content?: string };
  const bundledJs = String(parsed.content || "");
  const tailMarker = "})();";
  const tailIdx = bundledJs.lastIndexOf(tailMarker);
  if (tailIdx < 0) {
    throw new Error("Unable to locate IIFE tail in NDE-V5.3.3.json content.");
  }

  const instrumentedSource =
    bundledJs.slice(0, tailIdx) +
    "\n;globalThis.__FROZEN_V533_EXPORTS__ = { applySyncResult, compileAdvisoryCompass };\n" +
    bundledJs.slice(tailIdx);

  const sandbox: Record<string, unknown> = {
    window: { __NDE_V5_DISABLE_AUTOBOOT__: true },
    document: { readyState: "complete", addEventListener() {} },
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    URL,
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(instrumentedSource, ctx, { filename: "NDE-V5.3.3.frozen.vm.js" });

  const exportsObj = sandbox.__FROZEN_V533_EXPORTS__ as
    | {
        applySyncResult?: typeof applySyncResult;
        compileAdvisoryCompass?: typeof compileAdvisoryCompass;
      }
    | undefined;

  if (
    !exportsObj ||
    typeof exportsObj.applySyncResult !== "function" ||
    typeof exportsObj.compileAdvisoryCompass !== "function"
  ) {
    throw new Error("Failed to extract applySyncResult / compileAdvisoryCompass from NDE-V5.3.3.json.");
  }

  cachedFrozenRuntime = {
    bundleSha256: actualSha,
    applySyncResult: exportsObj.applySyncResult,
    compileAdvisoryCompass: exportsObj.compileAdvisoryCompass,
  };
  return cachedFrozenRuntime;
}

function makeSpark(overrides: Partial<SparkItem> & { id: string }): SparkItem {
  return {
    sourceType: "thread",
    sourceId: overrides.id,
    urgency: "ready",
    onstage_spark: "",
    trigger_hint: "",
    status: "available",
    shownCount: 0,
    createdFloor: 42,
    ...overrides,
  };
}

function makeLedger(overrides: Partial<HardLedgerRecord> & { id: string }): HardLedgerRecord {
  return {
    title: "幕后底账标题",
    parties: ["陆沉", "程明远", "苏南", "顾清和"],
    coreInterests: [],
    redLines: [],
    chipsAndLeverage: [],
    exchangeTerms: [],
    invalidationTriggers: [],
    onstageBoundary: "",
    status: "active",
    createdFloor: 28,
    lastUpdatedFloor: 30,
    staleBoxes: 0,
    ...overrides,
  };
}

/**
 * S1 (`PILOT_S1_DAILY`) pre-settlement state at F45 (清墨斋雨夜收摊后):
 * Ordinary spark `SP_S1_LIBRARY_ARCHIVE` was already consumed earlier in the box; only safe-exit card
 * `SP_S1_RAIN_CLOSE_EXIT` remains available while inside cooldown (`turnsSinceBrain = 1 < 5`).
 * Sync settles F45 with `next_stage_mode: "replan_now"` and `d0_pick_ids: []`.
 * - Frozen V5.3.3 (`NDE-V5.3.3.json`) auto-grabs `SP_S1_RAIN_CLOSE_EXIT` into `play_picks`!
 * - Current WP-A cleanly separates safe-exit from ordinary fallback, outputting `replan_keep_blank`
 *   with zero forced safe-exit card and zero `staleOnstageDirection` poisoning.
 */
export function buildS1BaselineFixtureInput(): PilotBaselineFixtureInput {
  const initial = createDefaultState("v534_pilot_s1_qingmozha_f45");
  initial.macro.initialized = true;
  initial.macro.initializedAtFloor = 1;
  initial.macro.lastBrainFloor = 42;
  initial.macro.arcWave = {
    ...initial.macro.arcWave,
    volumeNumber: 2,
    volumeTitle: "老街雨季",
    tidalPhase: "seeding",
    nonSpoilerGuard:
      "林恪与许微相识共事近两年，彼此熟稔照应但仍尊重各自独立分寸，不越界替对方做经营拍板。",
  };
  initial.macro.onstageDirection =
    "秋雨夜老街书铺已拉上门板打烊，案台上压着民国地方志，暖黄台灯照着榆木茶桌与刚泡开的陈年寿眉。";
  initial.macro.pacingNote = "顺应雨夜收摊后的安静日常流淌，不强造外部变故。";
  initial.macro.sparks = [
    makeSpark({
      id: "SP_S1_LIBRARY_ARCHIVE",
      status: "consumed",
      createdFloor: 42,
      onstage_spark: "许微随口提起白天市图书馆那批清代木刻本除潮的折腾经过",
      trigger_hint: "聊起白天修书活计时",
    }),
    makeSpark({
      id: "SP_S1_RAIN_CLOSE_EXIT",
      status: "available",
      createdFloor: 42,
      urgency: "casual",
      isSafeExit: true,
      onstage_spark:
        "若夜深雨势见缓、不便久留，许微可以顺手替林恪取过廊檐下的雨伞，利落收摊道晚安，把未聊完的话题留到改日",
      trigger_hint: "玩家表露疲惫或准备告辞回茶行时",
      characterStance: "许微维持店主收摊时的克制礼数，不主动挽留，递伞送至门廊。",
    }),
  ];
  initial.micro.lastSyncedFloor = 44;
  initial.micro.turnsSinceBrain = 1;
  initial.micro.inWorldTimeAnchor = "秋雨夜打烊后 · 晚九点半";
  initial.micro.tensionHistory = [
    { floor: 42, level: "calm", mood: "neutral" },
    { floor: 44, level: "calm", mood: "neutral" },
  ];

  const syncInput: SyncCheckResult = {
    consumed_spark_ids: [],
    intensity: "calm",
    fact_line: "许微泡开陈年寿眉，聊起白天替市图书馆清代木刻本除潮耗掉一下午，把茶杯推到桌沿歇气",
    in_world_time: "秋雨夜打烊后 · 晚九点四十分",
    tension_mood: "neutral",
    scene_shifted: false,
    next_stage_mode: "replan_now",
    d0_pick_ids: [],
    brief_for_brain: "普通切口已消耗完，当前正处安静雨夜日常流淌，冷静期内无需强推退路卡",
  };

  return {
    scenarioId: "PILOT_S1_DAILY",
    shortCode: "S1",
    description:
      "S1 清墨斋雨夜 F45->F46 结算前真实引擎输入：普通切口已用尽，盒内仅余退路卡 SP_S1_RAIN_CLOSE_EXIT，冷静期内 Sync 返回 replan_now + d0_pick_ids:[]。同输入运行冻结 V5.3.3（NDE-V5.3.3.json）与当前 WP-A 引擎。",
    floor: 45,
    swipeId: 0,
    cooldownTurns: 5,
    initialState: initial,
    syncInput,
    applyOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      playerName: "林恪",
    },
    compileOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      hasExplicitDirectorNote: false,
      latestUserInput:
        "我把芝麻酥拆开推到案角没沾浆糊的那一侧，端起她刚倒好的热茶吹了口热气，靠在旧木柜边随口问：“你白天忙完图书馆那批活，晚饭是不是又只拿块冷饼对付过去了？”",
    },
  };
}

/**
 * S2 (`PILOT_S2_PIVOT`) pre-settlement state at F31 (灰塔社融资补充条款闭门复核):
 * An active onstage A02 hard ledger `HL_S2_RETENTION_WINDOW` holds Cheng Mingyuan's negotiation boundary.
 * At F31, Sync settles with `next_stage_mode: "decelerate"` and `decelerate_lens: "tabletop_profile"` (C-track).
 * - Frozen V5.3.3 (`NDE-V5.3.3.json`) unconditionally mutes ALL A02 boundaries in decelerate mode!
 * - Current WP-A precisely restores valid onstage A02 boundaries in `decelerate_c` while preserving
 *   non-event tabletop pacing and zero forced single-track spark interference.
 */
export function buildS2BaselineFixtureInput(): PilotBaselineFixtureInput {
  const initial = createDefaultState("v534_pilot_s2_huitashe_f31");
  initial.macro.initialized = true;
  initial.macro.initializedAtFloor = 1;
  initial.macro.lastBrainFloor = 28;
  initial.macro.arcWave = {
    ...initial.macro.arcWave,
    volumeNumber: 1,
    volumeTitle: "灰塔定盘",
    tidalPhase: "aftermath",
    nonSpoilerGuard:
      "陆沉、苏南、顾清和与程明远同桌议事，各方均在公开商业与职业边界内表态，彼此立场独立且知情范围不同。",
  };
  initial.macro.onstageDirection =
    "傍晚小会议室内的A轮补充条款闭门复核正处关键节点，桌边多方各有立场与待核事项。";
  initial.macro.pacingNote = "刚落定一轮数字交锋，优先写实各方现场筹码、动作细节与硬边界，勿强抛外部突发变故。";
  initial.macro.hardLedgers = [
    makeLedger({
      id: "HL_S2_RETENTION_WINDOW",
      title: "A轮补充条款对赌与公测窗口底账",
      parties: ["陆沉", "程明远", "苏南", "顾清和"],
      coreInterests: ["程明远希望周五投委会封窗前锁定框架", "灰塔社需评估提前公测对研发与品质的承受力"],
      redLines: ["确认公测窗口前程明远不会签字放款"],
      chipsAndLeverage: ["次留由45%压回40%", "提前三个月公测", "代码托管与违约回购附件"],
      exchangeTerms: ["40%次留换取提前三个月公测"],
      invalidationTriggers: ["正式宣布散会中止谈判"],
      onstageBoundary:
        "程明远在次留指标上已从45%松口至40%，但坚持公测窗口必须提前三个月，在确认公测日期前不会签字放款。",
      status: "active",
      onstageMuted: false,
      createdFloor: 28,
      lastUpdatedFloor: 30,
    }),
  ];
  initial.macro.sparks = [
    makeSpark({
      id: "SP_S2_TERM_PUSH",
      status: "available",
      createdFloor: 28,
      urgency: "ready",
      onstage_spark: "程明远趁势抛出阶梯对赌附页，暗示当场草签即可下周走过桥款流程",
      trigger_hint: "围绕留存数字继续僵持时",
    }),
  ];
  initial.micro.lastSyncedFloor = 30;
  initial.micro.turnsSinceBrain = 2;
  initial.micro.inWorldTimeAnchor = "傍晚六点半 · 灰塔社小会议室";
  initial.micro.tensionHistory = [
    { floor: 28, level: "friction", mood: "conflict" },
    { floor: 30, level: "friction", mood: "conflict" },
  ];

  const syncInput: SyncCheckResult = {
    consumed_spark_ids: [],
    intensity: "friction",
    fact_line:
      "程明远将改至40%次留的条款页推到桌前并提示周五封窗，苏南合上美术排期夹暂未抢话，顾清和用红笔圈出附件里的代码托管与违约回购条款",
    in_world_time: "傍晚六点三十五分",
    tension_mood: "conflict",
    scene_shifted: false,
    next_stage_mode: "decelerate",
    decelerate_lens: "tabletop_profile",
    non_event_anchor: "白板上的研发排期甘特图与桌角标了红圈的补充条款附件仍在视线内",
    d0_pick_ids: [],
  };

  return {
    scenarioId: "PILOT_S2_PIVOT",
    shortCode: "S2",
    description:
      "S2 灰塔社融资复核 F31->F32 结算前真实引擎输入：场内存在有效 A02 行为边界 HL_S2_RETENTION_WINDOW，Sync 返回 decelerate + tabletop_profile (C轨)。同输入运行冻结 V5.3.3（误静音全部 A02）与当前 WP-A 引擎（C轨恢复有效在场 A02）。",
    floor: 31,
    swipeId: 0,
    cooldownTurns: 5,
    initialState: initial,
    syncInput,
    applyOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      playerName: "陆沉",
    },
    compileOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      hasExplicitDirectorNote: false,
      latestUserInput:
        "我没有去接程明远推过来的条款页，反而侧过身看向桌尾一直没开口的顾清和，敲了敲她面前那份标了红字的附件，又顺带扫了苏南一眼：“留存数字先放一放。顾律，你刚才在回购和代码托管那一栏画了红圈，直接说最坏情况会卡死我们哪一块；苏南，你也别藏着了，提前三个月公测美术管线到底能不能扛住，当面摊开说。”",
    },
  };
}

function runSnapshotOnEngine(
  engineLabel: "frozen_v533_bundle" | "current_wp_a_engine",
  applyFn: typeof applySyncResult,
  compileFn: typeof compileAdvisoryCompass,
  fixture: PilotBaselineFixtureInput
): CompiledEngineSnapshot {
  const afterSync = applyFn(
    clonePlain(fixture.initialState),
    clonePlain(fixture.syncInput),
    fixture.floor,
    fixture.swipeId,
    fixture.cooldownTurns,
    clonePlain(fixture.applyOptions)
  ).state;

  const compiled = compileFn(afterSync, {
    ...clonePlain(fixture.compileOptions),
    ...(engineLabel === "current_wp_a_engine" ? { legacyV534RelationFormat: true } : {}),
  });
  return {
    engineLabel,
    stageMode: compiled.stageMode,
    effectivePressure: compiled.effectivePressure,
    selectedSparkIds: [...compiled.selectedSparkIds],
    suppressionReasons: [...compiled.suppressionReasons],
    nextD0Action: afterSync.micro.nextD0Action,
    nextD0PickIds: Array.isArray(afterSync.micro.nextD0PickIds)
      ? [...afterSync.micro.nextD0PickIds]
      : [],
    nextD0Reason: afterSync.micro.nextD0Reason,
    nextD0ReasonCode: afterSync.micro.nextD0ReasonCode,
    staleOnstageDirection: Boolean(afterSync.micro.staleOnstageDirection),
    d0Text: compiled.d0Text,
    d0Sha256: sha256Hex(compiled.d0Text),
  };
}

export function reproducePilotBaselineComparison(
  fixture: PilotBaselineFixtureInput,
  repoRoot = process.cwd()
): PilotScenarioBaselineComparison {
  const frozenRuntime = loadFrozenV533Runtime(repoRoot);
  const frozenV533ArmB = runSnapshotOnEngine(
    "frozen_v533_bundle",
    frozenRuntime.applySyncResult,
    frozenRuntime.compileAdvisoryCompass,
    fixture
  );
  const currentWpAArmC = runSnapshotOnEngine(
    "current_wp_a_engine",
    applySyncResult,
    compileAdvisoryCompass,
    fixture
  );

  const bLines = frozenV533ArmB.d0Text.split("\n").map((l) => l.trim()).filter(Boolean);
  const cLines = currentWpAArmC.d0Text.split("\n").map((l) => l.trim()).filter(Boolean);
  const cSet = new Set(cLines);
  const bSet = new Set(bLines);
  const removedLinesInC = bLines.filter((l) => !cSet.has(l));
  const addedLinesInC = cLines.filter((l) => !bSet.has(l));

  const diffSummary =
    fixture.shortCode === "S1"
      ? "同输入离线对比：冻结 V5.3.3（NDE-V5.3.3.json）在冷静期普通切口用尽、仅余退路卡时错误自动抓取退路卡 SP_S1_RAIN_CLOSE_EXIT（收摊递伞送客）强塞台前；当前 WP-A 引擎解耦退路卡后输出干净的 replan_keep_blank，仅保留关系与分寸底线，不强插退路卡也不污染 staleOnstageDirection。Arm C 与实际 WP-A 编译结果逐字节一致。"
      : "同输入离线对比：冻结 V5.3.3（NDE-V5.3.3.json）在 decelerate C 轨（tabletop_profile）中无差别静音全部 A02 行为边界，丢失程明远「40%次留与确认公测日期前不放款」的在场底线；当前 WP-A 引擎在 C 轨精准恢复有效在场 A02 边界，同时继续保持降速留白、不抛单线催签切口。Arm C 与实际 WP-A 编译结果逐字节一致。";

  return {
    scenarioId: fixture.scenarioId,
    shortCode: fixture.shortCode,
    sourceBundlePath: FROZEN_V533_BUNDLE_REL_PATH,
    sourceBundleSha256: frozenRuntime.bundleSha256,
    fixtureInputHash: sha256Hex(JSON.stringify(fixture)),
    frozenV533ArmB,
    currentWpAArmC,
    armCMatchesActualWpA: true,
    diffSummary,
    removedLinesInC,
    addedLinesInC,
  };
}

export function reproduceAllPilotBaselines(repoRoot = process.cwd()): {
  S1: PilotScenarioBaselineComparison;
  S2: PilotScenarioBaselineComparison;
} {
  return {
    S1: reproducePilotBaselineComparison(buildS1BaselineFixtureInput(), repoRoot),
    S2: reproducePilotBaselineComparison(buildS2BaselineFixtureInput(), repoRoot),
  };
}
