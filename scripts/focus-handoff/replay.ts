/**
 * Build B · V5.4 P1-A Focus-Handoff Offline Replay
 *
 * Executes ALL 5 main scenarios + 3 counterexamples + structural safety checks across:
 *   1) `baseline` (untouched production `nde-v5`)
 *   2) `handoff_fix` (description & exit handoff only, zero scheduling changes)
 *   3) `handoff_rules` (aliases, card retirement, exit guards and belief seeding)
 *   4) `handoff_fix_plus_shift_observe` (handoff_rules plus the scene-shift hold)
 *   5) Optional `live_scene` coexistence check (`withLiveScene: true`)
 *
 * Hard discipline:
 * - Zero production edits, zero LLM/HTTP calls, zero wordlists, zero hand-filled Converged states.
 * - Every manual Sync JSON / Brain prose reply goes through REAL `parseBrainProseOutput`,
 *   `mergeBrainPayload`, `incrementShownSparks`, `buildSyncPrompt`, `validateAndSanitizeSyncResult`,
 *   `applySyncResult`, `evaluateBrainWakeup`, `buildBrainTickPrompt`, and `compileAdvisoryCompass`.
 * - Every prompt inspection explicitly states whether `evaluateBrainWakeup` actually woke Brain
 *   for a tick (`scheduled_live_wakeup`) or the tick was inspected offline (`offline_inspection_only`).
 */

import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { harvestContext, type RawChatMessage } from "../../nde-v5/harvester.ts";
import type { BrainUpdatePayload, NdeV5State, SyncCheckResult } from "../../nde-v5/types.ts";
import { FOCUS_MODES, loadFocusHandoffRuntime } from "./transforms.mjs";

export type FocusRuntimeMode =
  | "baseline"
  | "handoff_fix"
  | "handoff_rules"
  | "handoff_fix_plus_shift_observe";

const modes = FOCUS_MODES as FocusRuntimeMode[];

export interface FocusRuntime {
  mode: FocusRuntimeMode;
  withLiveScene: boolean;
  hits: Record<string, number>;
  buildBrainInitPrompt: (...args: any[]) => { systemPrompt: string; userPrompt: string };
  buildBrainTickPrompt: (...args: any[]) => { systemPrompt: string; userPrompt: string };
  buildSyncPrompt: (...args: any[]) => { systemPrompt: string; userPrompt: string };
  validateAndSanitizeSyncResult: (...args: any[]) => SyncCheckResult;
  parseBrainProseOutput: (rawText: string, explicitReasoning?: string) => BrainUpdatePayload | null;
  advanceFunnelOnSync: (...args: any[]) => any;
  doesFocusMatch: (...args: any[]) => boolean;
  formatFunnelBoardSummary: (...args: any[]) => { modeLabel: string; detail: string };
  isSparkBoundToFocus: (...args: any[]) => boolean;
  migrateV533StateFields: (...args: any[]) => NdeV5State;
  reconcileFunnelOnBrainMerge: (...args: any[]) => any;
  sanitizeFunnelState: (...args: any[]) => any;
  selectTailConditionalOperators: (...args: any[]) => any[];
  getFocusDisplayLabel?: (...args: any[]) => string;
  getFocusIdentityNames?: (...args: any[]) => string[];
  adoptDirectedDraftState: (...args: any[]) => NdeV5State;
  applySyncResult: (...args: any[]) => { state: NdeV5State };
  createDefaultApiSettings: () => any;
  createDefaultState: () => NdeV5State;
  evaluateBrainWakeup: (...args: any[]) => { shouldWake: boolean; kind: string; reason: string };
  incrementShownSparks: (...args: any[]) => NdeV5State;
  mergeBrainPayload: (...args: any[]) => { accepted: boolean; reason: string; state: NdeV5State };
  rollbackToFloor: (...args: any[]) => NdeV5State;
  saveFloorCheckpoint: (...args: any[]) => NdeV5State;
  compileAdvisoryCompass: (...args: any[]) => any;
  getKeepBlankState: (...args: any[]) => any;
  isLiveSceneContinue?: (...args: any[]) => boolean;
}

export type PromptDeliveryStatus = "scheduled_live_wakeup" | "offline_inspection_only";

export interface ScenarioVariantSnapshot {
  mode: FocusRuntimeMode;
  funnelMode: string;
  funnelFocus: string;
  funnelDisplayFocus: string;
  funnelAliases: string[];
  staleOnstageDirection: boolean;
  wakeup: { shouldWake: boolean; kind: string; reason: string };
  brainDeliveryStatus: PromptDeliveryStatus;
  trackedSparkStatuses: Record<string, string>;
  improvSeedsCount: number;
  latestImprovDetail: string;
  latestClosedRecord: {
    focus: string;
    floor: number;
    outcome: string;
    exitReason?: string;
    aliases?: string[];
  } | null;
  syncVerificationLine: string;
  brainHandoffLine: string;
  plannedSparkIds: string[];
  selectedSparkIds: string[];
  beliefLedgerLine?: string;
  reopenBlockedOriginal?: boolean;
  reopenBlockedRefined?: boolean;
  extraNotes: string[];
}

export interface ScenarioComparisonReport {
  id: string;
  title: string;
  summary: string;
  variants: Record<FocusRuntimeMode, ScenarioVariantSnapshot>;
}

export interface StructuralSafetyAudit {
  renameDoesNotResetUnengaged: Record<
    FocusRuntimeMode,
    { modeAfterMerge: string; exitReason?: string; closedOutcome?: string }
  >;
  legacySaveCompat: Record<
    FocusRuntimeMode,
    { sanitizedOk: boolean; brainHandoffLine: string; avoidsFalseActivePivot: boolean }
  >;
  focusTagOnstageSafety: Record<
    FocusRuntimeMode,
    {
      sparkFocusTag: string;
      d0PromptText: string;
      backstageSecretLeakedInFocusTag: boolean;
      backstageSecretLeakedInD0: boolean;
    }
  >;
  directedAndCooldownGuard: Record<
    FocusRuntimeMode,
    {
      directedSurvivedSceneShift: boolean;
      spreadCooldownNotPierced: boolean;
    }
  >;
  liveSceneCoexistence: {
    loadedCleanly: boolean;
    hits: Record<string, number>;
    s1ShiftObserveFunnelMode: string;
    s1StaleOnstageDirection: boolean;
    s2SyncHasRefinedFocus: boolean;
    s2BrainHasFactualSceneShifted: boolean;
  };
}

export interface FullReplayOutput {
  scenarios: ScenarioComparisonReport[];
  safety: StructuralSafetyAudit;
  identicalHandoffSteps: number;
}

function makeChat(turns: Array<{ role: "user" | "assistant"; text: string }>): RawChatMessage[] {
  return turns.map((t) => ({
    is_user: t.role === "user",
    mes: t.text,
  }));
}

function buildHarvest(messages: RawChatMessage[], state: NdeV5State, endFloor?: number) {
  const targetEnd =
    typeof endFloor === "number"
      ? endFloor
      : typeof state.micro.lastSyncedFloor === "number" && state.micro.lastSyncedFloor >= 0
        ? state.micro.lastSyncedFloor
        : Math.max(0, messages.length - 1);
  const padCount = Math.max(0, targetEnd + 1 - messages.length);
  const chat: RawChatMessage[] = [];
  for (let i = 0; i < padCount; i++) {
    const isUser = i > 0 && i % 2 === 1;
    chat.push({
      is_user: isUser,
      mes:
        i === 0
          ? "初夏微雨后的青河坊街面湿润，各行手艺人照常开门做活。"
          : isUser
            ? "我在坊里照常走动打理杂务。"
            : "街巷里买卖往来如常，微风拂过青石板。",
    });
  }
  for (const m of messages) {
    chat.push({
      is_user: m.is_user,
      mes: m.mes,
    });
  }
  return harvestContext({
    chatId: "focus-handoff-replay",
    charName: "青河坊日常",
    userName: "林砚",
    charDescription: "江南运河边一座手艺人与商贩往来频繁的旧镇。",
    charScenario: "初夏微雨后的青河坊，各行手艺人照常开门做活。",
    chat,
    worldbookEntries: [],
    contextTokenBudget: 16000,
  });
}

function extractLineContaining(text: string, marker: string): string {
  const lines = String(text || "").split("\n");
  const hit = lines.find((line) => line.includes(marker));
  return hit ? hit.trim() : "";
}

function extractSyncVerificationLine(promptText: string): string {
  return (
    extractLineContaining(promptText, "【当前聚焦焦点】") ||
    extractLineContaining(promptText, "【当前观察焦点（未收束）】") ||
    "(无聚焦/观察核验行)"
  );
}

function extractBrainHandoffLine(promptText: string): string {
  return (
    extractLineContaining(promptText, "⑦ 自然收束焦点") ||
    extractLineContaining(promptText, "⑦ 当前观察焦点") ||
    extractLineContaining(promptText, "⑦ 近期焦点松手记录") ||
    "(无 ⑦ 焦点交接行)"
  );
}

function findSparkIdBySnippet(state: NdeV5State, snippet: string): string {
  const hit = (state.macro.sparks || []).find((s) => s.onstage_spark.includes(snippet));
  if (!hit) {
    throw new Error(`[replay] 未找到包含「${snippet}」的切口`);
  }
  return hit.id;
}

function applyManualBrain(
  rt: FocusRuntime,
  state: NdeV5State,
  rawBrainProse: string,
  floor: number,
  isInit = false
): NdeV5State {
  const parsed = rt.parseBrainProseOutput(rawBrainProse);
  if (!parsed) {
    throw new Error(`[replay] 手工 Brain 回包解析失败 (F${floor})`);
  }
  const outcome = rt.mergeBrainPayload(state, parsed, floor, isInit);
  if (!outcome || !outcome.accepted) {
    throw new Error(`[replay] 手工 Brain 合并被拒绝 (F${floor}): ${outcome?.reason || "unknown"}`);
  }
  return outcome.state;
}

function applyManualSync(
  rt: FocusRuntime,
  state: NdeV5State,
  rawSyncObj: Record<string, unknown>,
  floor: number
): NdeV5State {
  const knownSparkIds = (state.macro.sparks || []).map((s) => s.id);
  const validation = rt.validateAndSanitizeSyncResult(rawSyncObj, { knownSparkIds }) as any;
  if (!validation || !validation.ok || !validation.value) {
    throw new Error(
      `[replay] 手工 Sync 回包校验失败 (F${floor}): ${validation?.reason || "unknown"}`
    );
  }
  const applied = rt.applySyncResult(state, validation.value, floor);
  return applied.state;
}

function makeAutoApiSettings(rt: FocusRuntime) {
  return {
    ...rt.createDefaultApiSettings(),
    brainTriggerMode: "auto",
  };
}

function snapshotState(
  rt: FocusRuntime,
  state: NdeV5State,
  messages: RawChatMessage[],
  sparkLabelsToTrack: Array<{ label: string; id: string }>,
  extraNotes: string[] = []
): ScenarioVariantSnapshot {
  const ctx = buildHarvest(messages, state);
  const wakeup = rt.evaluateBrainWakeup(state, makeAutoApiSettings(rt), ctx.lastFloor, false);
  const syncPrompt = rt.buildSyncPrompt(ctx, state, {});
  const brainPrompt = rt.buildBrainTickPrompt(ctx, state, wakeup.reason || "offline_inspect");
  const funnel = rt.sanitizeFunnelState(state.macro.funnel);
  const focusObj = funnel.converged || funnel.candidate || null;
  const displayFocus =
    funnel.converged && rt.getFocusDisplayLabel
      ? rt.getFocusDisplayLabel(funnel.converged)
      : focusObj?.focus || "";
  const aliases =
    funnel.converged && rt.getFocusIdentityNames
      ? rt.getFocusIdentityNames(funnel.converged)
      : focusObj?.focus
        ? [focusObj.focus]
        : [];
  const trackedSparkStatuses: Record<string, string> = {};
  for (const { label, id } of sparkLabelsToTrack) {
    const sp = (state.macro.sparks || []).find((s) => s.id === id);
    trackedSparkStatuses[`${label}(${id})`] = sp
      ? `${sp.status}${sp.inProgress ? ":in_progress" : ""}`
      : "missing";
  }
  const closedList = funnel.recentClosedFocuses || [];
  const latestClosed = closedList.length > 0 ? closedList[closedList.length - 1] : null;
  const seeds = state.micro.improvSeeds || [];
  const compass = rt.compileAdvisoryCompass(state);

  return {
    mode: rt.mode,
    funnelMode: funnel.mode,
    funnelFocus: focusObj?.focus || "",
    funnelDisplayFocus: displayFocus,
    funnelAliases: aliases,
    staleOnstageDirection: Boolean(state.micro.staleOnstageDirection),
    wakeup: {
      shouldWake: Boolean(wakeup.shouldWake),
      kind: String(wakeup.kind || "none"),
      reason: String(wakeup.reason || ""),
    },
    brainDeliveryStatus: wakeup.shouldWake && wakeup.kind === "brain_tick"
      ? "scheduled_live_wakeup"
      : "offline_inspection_only",
    trackedSparkStatuses,
    plannedSparkIds: [...compass.plannedSparkIds],
    selectedSparkIds: [...compass.selectedSparkIds],
    improvSeedsCount: seeds.length,
    latestImprovDetail: seeds.length > 0 ? seeds[seeds.length - 1].detail : "",
    latestClosedRecord: latestClosed
      ? {
          focus: latestClosed.focus,
          floor: latestClosed.floor,
          outcome: latestClosed.outcome,
          ...(latestClosed.exitReason ? { exitReason: latestClosed.exitReason } : {}),
          ...(latestClosed.aliases ? { aliases: [...latestClosed.aliases] } : {}),
        }
      : null,
    syncVerificationLine: extractSyncVerificationLine(syncPrompt.userPrompt),
    brainHandoffLine: extractBrainHandoffLine(brainPrompt.userPrompt),
    beliefLedgerLine: extractLineContaining(brainPrompt.userPrompt, "[F4][主观]") || undefined,
    extraNotes,
  };
}

/**
 * S1 — 换地点继续切磋
 * 窄木工坊试招（in_progress） -> 嫌工坊太窄，两人改去河滩空地继续拆完短枪招式（scene_shifted=true + in_progress + investing）
 */
function runScenario1ShiftContinueSpar(rt: FocusRuntime): ScenarioVariantSnapshot {
  let state = rt.createDefaultState();
  state.macro.lastBrainFloor = 2;

  // MANUAL_BRAIN (F2 Init)
  state = applyManualBrain(
    rt,
    state,
    `=== 导演便签 ===
当前主调：窄木工坊空间逼仄，陈岳拿竹杆比划短枪收势，另留一处茶摊歇脚退路。

=== 后台底牌与后手 ===
陈岳刚改了短枪收势，想找搭手在近处试试手感。

=== 当期台前风向与引子 ===
- [就绪] 窄木工坊里木屑满地，陈岳把竹杆横在身前说想试试近身拆招
- [退路] 街口茶摊刚沏好新茶，适合收手歇口气`,
    2,
    true
  );

  const spSparId = findSparkIdBySnippet(state, "窄木工坊里木屑满地");
  const spTeaId = findSparkIdBySnippet(state, "街口茶摊刚沏好新茶");
  state = rt.incrementShownSparks(state, [spSparId], 3);

  const msgsF4 = makeChat([
    { role: "user", text: "我进木工坊看你打磨枪杆，顺手接过竹杆。" },
    { role: "assistant", text: "陈岳笑了笑，退半步让你先递一招试试手感。" },
    { role: "user", text: "我照着他教的步法递出短枪，想把这几式先拆明白。" },
    { role: "assistant", text: "木屑扬起，竹杆刚扫到一半就磕到了墙角的刨木凳。" },
  ]);

  // MANUAL_SYNC (F4): in_progress + investing -> natural Candidate
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "friction",
      scene_shifted: false,
      consumed_spark_ids: [],
      in_progress_spark_ids: [spSparId],
      in_progress_summary: "林砚与陈岳在窄木工坊试拆短枪招式，还没比完",
      d0_pick_ids: [spSparId],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      fact_line: "林砚在窄木工坊接过竹杆与陈岳拆解短枪招式，但地方太窄刚比到一半磕了木凳",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "陈岳"],
      fact_holders: ["林砚", "陈岳"],
    },
    4
  );

  const msgsF6 = [
    ...msgsF4,
    {
      mes_id: 4,
      is_user: true,
      name: "林砚",
      mes: "工坊里实在转不开身，咱们拿上竹杆去外面河滩空地，把剩下那两式拆完。",
    },
    {
      mes_id: 5,
      is_user: false,
      name: "系统叙事",
      mes: "陈岳把门一掩，拎着两根竹杆和你一前一后走到河滩空地上重新拉开架势。",
    },
  ];

  // MANUAL_SYNC (F6): scene_shifted=true + same unfinished spark still in_progress + investing
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "friction",
      scene_shifted: true,
      consumed_spark_ids: [],
      in_progress_spark_ids: [spSparId],
      in_progress_summary: "两人已移步河滩空地继续拆完剩余短枪招式",
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      fact_line: "林砚嫌木工坊太窄，带陈岳转移到河滩空地继续拆解未完的短枪招式",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "陈岳"],
      fact_holders: ["林砚", "陈岳"],
    },
    6
  );

  return snapshotState(
    rt,
    state,
    msgsF6,
    [
      { label: "木工坊切磋", id: spSparId },
      { label: "茶摊退路", id: spTeaId },
    ],
    [
      "F4 自然进入 Candidate，F6 换地点至河滩空地继续未完切磋（无手填聚焦）",
      "换场实验仅保留 candidate 继续观察且旧舞台仍静音，不升格 converged、不穿盾唤醒",
    ]
  );
}

/**
 * S2 — 换办法履约后收尾
 * 路景卡头自然进入 Converged -> Brain 合并更准焦点名「槐荫巷口退银托付」
 * -> 对比 F42 Sync 核验行（修复前仍是路景卡头，纯交接可看卡题及相关楼层，规则轨保留展示名）
 * -> 玩家换办法直接从正门退银拿到回执后离场（scene_shifted=true，未核销原后门卡）
 * -> 对比退场后 Brain ⑦ 交接行（修复前误称“经玩家主动转向”，纯交接中性，规则轨有 scene_shifted 记录）
 */
function runScenario2RefinedFocusAndFulfilledExit(rt: FocusRuntime): {
  atConvergedSync: ScenarioVariantSnapshot;
  afterFulfilledExit: ScenarioVariantSnapshot;
} {
  let state = rt.createDefaultState();
  state.macro.lastBrainFloor = 38;

  // MANUAL_BRAIN (F38): Road-scene card head without focusTag
  state = applyManualBrain(
    rt,
    state,
    `=== 导演便签 ===
当前主调：暮雨刚歇，阿棠在槐荫巷口徘徊，怀里揣着想托付退还米行的油纸包散银。

=== 后台底牌与后手 ===
阿棠不敢独自去米行账房，想请林砚帮忙把多收的三两散银退回米行。

=== 当期台前风向与引子 ===
- [就绪] 傍晚槐荫巷口旧灯笼微晃，阿棠把油纸包揣进袖口，站在青石台阶旁等回话
- [退路] 河埠头收摊的摇橹声渐近，可以暂离巷口透透气`,
    38,
    true
  );

  const spLaneId = findSparkIdBySnippet(state, "傍晚槐荫巷口旧灯笼微晃");
  state = rt.incrementShownSparks(state, [spLaneId], 39);

  const msgsF40 = makeChat([
    { role: "user", text: "我路过槐荫巷口，见阿棠神色不安，便停下来问她袖口里揣的是什么。" },
    { role: "assistant", text: "阿棠压低声音说，里面是米行多付的三两散银，账房凶得很，她怕自己送回去挨骂。" },
  ]);

  // MANUAL_SYNC (F40): consumes road-scene spark + investing -> natural Candidate
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: false,
      consumed_spark_ids: [spLaneId],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      fact_line: "阿棠在槐荫巷口拿出油纸包散银，请林砚设法帮忙退还米行",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "阿棠"],
      fact_holders: ["林砚", "阿棠"],
    },
    40
  );

  const msgsF42 = [
    ...msgsF40,
    {
      mes_id: 2,
      is_user: true,
      name: "林砚",
      mes: "油纸包先交给我保管，我先打听清楚米行掌柜什么时候在铺里，好把散银退明白。",
    },
    {
      mes_id: 3,
      is_user: false,
      name: "系统叙事",
      mes: "阿棠松了口气，把油纸包递给你，又补了一句掌柜傍晚常在后门核账。",
    },
  ];

  // MANUAL_SYNC (F42): second investing turn with matching improv_seed -> natural Converged + pierce!
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: false,
      consumed_spark_ids: [],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      improv_seed: "林砚接下阿棠的油纸包散银，准备找机会把散银退还米行掌柜",
      fact_line: "林砚收下油纸包散银并向阿棠问清米行掌柜核账时辰，决定亲自去退银",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "阿棠"],
      fact_holders: ["林砚", "阿棠"],
    },
    42
  );

  const ctxF42 = buildHarvest(msgsF42, state);
  const wakeF42 = rt.evaluateBrainWakeup(state, makeAutoApiSettings(rt), ctxF42.lastFloor, false);

  // MANUAL_BRAIN (F42): Brain merges same focus with clearer name `槐荫巷口退银托付`
  state = applyManualBrain(
    rt,
    state,
    `=== 导演便签 ===
当前主调：林砚已经接过散银油纸包，下面顺着退银托付给出后门递交与河边退路。

=== 后台底牌与后手 ===
- [聚焦状态] 收束｜槐荫巷口退银托付｜原因：玩家连续两轮接手阿棠的油纸包散银并准备去米行退还

=== 当期台前风向与引子 ===
- [L1] [就绪] 米行后门半掩，掌柜正在油灯下核对退账薄，递上油纸包正好不用惊动前厅账房｜焦点：槐荫巷口退银托付
- [退路] 街角糖炒栗子刚出锅，可以先去河边走走换个心情`,
    42
  );

  const spBackdoorId = findSparkIdBySnippet(state, "米行后门半掩");
  const spExitWharf2Id = findSparkIdBySnippet(state, "街角糖炒栗子刚出锅");

  const atConvergedSync = snapshotState(
    rt,
    state,
    msgsF42,
    [
      { label: "巷口托付", id: spLaneId },
      { label: "后门退银L1", id: spBackdoorId },
    ],
    [
      `F42 升格后真实唤醒：shouldWake=${wakeF42.shouldWake} (${wakeF42.kind}: ${wakeF42.reason})`,
      "展示 Brain 合并更准焦点名「槐荫巷口退银托付」后，下一轮 Sync 核验对象前后对照",
    ]
  );

  // F44: Player fulfills the errand via front door directly (different method!) and leaves
  const msgsF44 = [
    ...msgsF42,
    {
      mes_id: 4,
      is_user: true,
      name: "林砚",
      mes: "我不绕后门，直接从米行正门进去把油纸包散银当面交还掌柜，请他写张收条，办完就去码头吹风。",
    },
    {
      mes_id: 5,
      is_user: false,
      name: "系统叙事",
      mes: "掌柜点过三两散银爽快签了回执，夸你办事敞亮。你收好回执出了米行，一路踱到河埠头看暮色。",
    },
  ];

  // MANUAL_SYNC (F44): fulfilled via alternate method + scene_shifted=true + observing
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: true,
      consumed_spark_ids: [],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "observing",
      fact_line: "林砚直接从米行正门把油纸包散银退还掌柜并拿到收条，随后离开米行前往河埠头",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "米行掌柜"],
      fact_holders: ["林砚", "米行掌柜"],
    },
    44
  );

  const afterFulfilledExit = snapshotState(
    rt,
    state,
    msgsF44,
    [
      { label: "巷口托付", id: spLaneId },
      { label: "后门退银L1", id: spBackdoorId },
      { label: "河边退路", id: spExitWharf2Id },
    ],
    [
      "F44 玩家换办法正门履约并换场离开，未核销原后门卡；四轨均退出聚焦并作废旧深度卡",
      "对比 Brain ⑦ 交接行：baseline 误称“经玩家主动转向”，纯交接轨不猜退出原因，规则轨记录 scene_shifted=true",
    ]
  );

  return { atConvergedSync, afterFulfilledExit };
}

/**
 * S3 — 记下未来约定后散场
 * 城南戏台彩排聚焦 -> 约好周五晚来听开场锣，随后换场去茶楼喝茶（scene_shifted=true，无 in_progress，哪怕 Sync 仍标 investing）
 */
function runScenario3FutureAppointmentLeave(rt: FocusRuntime): ScenarioVariantSnapshot {
  let state = rt.createDefaultState();
  state.macro.lastBrainFloor = 10;

  // MANUAL_BRAIN (F10)
  state = applyManualBrain(
    rt,
    state,
    `=== 导演便签 ===
当前主调：城南戏台下午彩排，班主邀林砚来看锣鼓定调。

=== 后台底牌与后手 ===
周五夜戏开演前班主正在试新锣鼓点，想请熟客试听。

=== 当期台前风向与引子 ===
- [就绪] 城南戏台帷幕半拉，班主敲了两记试音锣招手请你上台边听听`,
    10,
    true
  );

  const spRehearseId = findSparkIdBySnippet(state, "城南戏台帷幕半拉");
  state = rt.incrementShownSparks(state, [spRehearseId], 11);

  const msgsF12 = makeChat([
    { role: "user", text: "我走到戏台边听班主试音，问起新排的开场锣点。" },
    { role: "assistant", text: "班主兴致很高，细讲周五夜戏头一记开场锣要怎么压住满场人声。" },
  ]);

  // MANUAL_SYNC (F12): Candidate
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: false,
      consumed_spark_ids: [spRehearseId],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      fact_line: "林砚在城南戏台边与班主聊起周五夜戏的开场锣点",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "班主"],
      fact_holders: ["林砚", "班主"],
    },
    12
  );

  const msgsF14 = [
    ...msgsF12,
    {
      mes_id: 2,
      is_user: true,
      name: "林砚",
      mes: "听着挺带劲，这周五晚上我一定抽空来听头一记开场锣，先把座位留着。",
    },
    {
      mes_id: 3,
      is_user: false,
      name: "系统叙事",
      mes: "班主爽快应下，把周五夜戏的头排木牌递给你作凭证。",
    },
  ];

  // MANUAL_SYNC (F14): Converged
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: false,
      consumed_spark_ids: [],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      improv_seed: "林砚与班主约好周五晚到城南戏台听头一记开场锣并领了木牌",
      fact_line: "林砚收下班主递来的周五夜戏木牌，约好届时来城南戏台听开场锣",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "班主"],
      fact_holders: ["林砚", "班主"],
    },
    14
  );

  // MANUAL_BRAIN (F14): Merge refined focus + backstage venue card
  state = applyManualBrain(
    rt,
    state,
    `=== 导演便签 ===
当前主调：约定已记下，若继续留在后台可看道具箱，也可转去别处。

=== 后台底牌与后手 ===
- [聚焦状态] 收束｜周五城南戏台听开场锣｜原因：玩家已拿木牌与班主约好周五夜戏

=== 当期台前风向与引子 ===
- [L1] [就绪] 戏台后台晾着新漆的戏帽，班主示意你要不要顺道看看道具箱｜焦点：周五城南戏台听开场锣`,
    14
  );
  const spBackstageId = findSparkIdBySnippet(state, "戏台后台晾着新漆的戏帽");

  const msgsF16 = [
    ...msgsF14,
    {
      mes_id: 4,
      is_user: true,
      name: "林砚",
      mes: "我把周五夜戏的木牌揣进怀里，向班主拱手告辞，拐去前街茶楼喝碗碧螺春歇歇。",
    },
    {
      mes_id: 5,
      is_user: false,
      name: "系统叙事",
      mes: "你走出戏园大门，来到前街茶楼二楼临窗坐下，伙计端来一壶滚热的碧螺春。",
    },
  ];

  // MANUAL_SYNC (F16): Even if Sync marks `investing`, `scene_shifted: true` with NO `in_progress` MUST exit!
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: true,
      consumed_spark_ids: [],
      in_progress_spark_ids: [],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      fact_line: "林砚收好周五夜戏木牌与班主告别，独自来到前街茶楼喝茶",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚"],
      fact_holders: ["林砚"],
    },
    16
  );

  const snap = snapshotState(
    rt,
    state,
    msgsF16,
    [{ label: "戏台后台L1", id: spBackstageId }],
    ["虽 Sync 仍标 investing，但无同线 in_progress 切口，四轨均退出聚焦并作废旧后台卡"]
  );

  const reopenRefined = rt.reconcileFunnelOnBrainMerge(
    state.macro.funnel,
    { action: "converge", focus: "周五城南戏台听开场锣", reason: "尝试强行重开" },
    18,
    false,
    { consumedSparks: state.macro.sparks }
  );
  const reopenOriginal = rt.reconcileFunnelOnBrainMerge(
    state.macro.funnel,
    {
      action: "converge",
      focus: "城南戏台帷幕半拉，班主敲了两记试音锣招手请你上台边听听",
      reason: "用原路景名强行重开",
    },
    18,
    false,
    { consumedSparks: state.macro.sparks }
  );
  snap.reopenBlockedRefined = reopenRefined.mode === "spread";
  snap.reopenBlockedOriginal = reopenOriginal.mode === "spread";
  return snap;
}

/**
 * S4 — 撤掉赌注却另邀对方
 * 射箭赌约聚焦中 + SP_BET_ASK 待演 -> 玩家撤掉赌约提问，改买运河夜游船票另邀对方（withdrawing + improv_seed）
 */
function runScenario4DropBetInviteElsewhere(rt: FocusRuntime): ScenarioVariantSnapshot {
  let state = rt.createDefaultState();
  state.macro.lastBrainFloor = 20;

  // MANUAL_BRAIN (F20)
  state = applyManualBrain(
    rt,
    state,
    `=== 导演便签 ===
当前主调：城西箭场试弓，沈岚提出三箭定输赢，赢家可问对方一个真心问题。

=== 后台底牌与后手 ===
沈岚提出以三箭胜负换一个提问机会。

=== 当期台前风向与引子 ===
- [就绪] 靶场风劲，沈岚拉满角弓笑问敢不敢赌三箭，赢的人问对方一个问题`,
    20,
    true
  );

  const spArcheryId = findSparkIdBySnippet(state, "靶场风劲，沈岚拉满角弓");
  state = rt.incrementShownSparks(state, [spArcheryId], 21);

  const msgsF22 = makeChat([
    { role: "user", text: "我接过角弓应下三箭赌约，先试着射出头两箭。" },
    { role: "assistant", text: "两箭中靶，沈岚挑眉说还差最后一箭就见分晓。" },
  ]);

  state = applyManualSync(
    rt,
    state,
    {
      intensity: "friction",
      scene_shifted: false,
      consumed_spark_ids: [spArcheryId],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      fact_line: "林砚应下沈岚的三箭提问赌约并射出头两箭",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "沈岚"],
      fact_holders: ["林砚", "沈岚"],
    },
    22
  );

  const msgsF24 = [
    ...msgsF22,
    { mes_id: 2, is_user: true, name: "林砚", mes: "第三箭稳稳落进红心，这局赌约算我赢了。" },
    { mes_id: 3, is_user: false, name: "系统叙事", mes: "沈岚收弓认输，抬眼等你行使赌约里那个提问机会。" },
  ];

  state = applyManualSync(
    rt,
    state,
    {
      intensity: "friction",
      scene_shifted: false,
      consumed_spark_ids: [],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      improv_seed: "林砚赢下三箭赌约，沈岚等待行使提问赌注",
      fact_line: "林砚第三箭中红心赢得射箭赌约，沈岚认输等待提问",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "沈岚"],
      fact_holders: ["林砚", "沈岚"],
    },
    24
  );

  // MANUAL_BRAIN (F24)
  state = applyManualBrain(
    rt,
    state,
    `=== 导演便签 ===
当前主调：射箭赌约已分胜负，下面看林砚是否追问沈岚旧事。

=== 后台底牌与后手 ===
- [聚焦状态] 收束｜靶场射箭赌约提问｜原因：玩家赢下三箭赌约进入追问阶段

=== 当期台前风向与引子 ===
- [L1] [就绪] 沈岚按着弓梢直视你，提醒赢家的那个提问还算数｜焦点：靶场射箭赌约提问`,
    24
  );
  const spBetAskId = findSparkIdBySnippet(state, "沈岚按着弓梢直视你");

  const msgsF26 = [
    ...msgsF24,
    {
      mes_id: 4,
      is_user: true,
      name: "林砚",
      mes: "赌约那个问题我不要了，算作废。不过傍晚运河开了夜游画舫，我多买了两张船票，你要不要一道去吹吹江风？",
    },
    {
      mes_id: 5,
      is_user: false,
      name: "系统叙事",
      mes: "沈岚愣了半拍，随即失笑收起角弓，接过你递来的船票随你朝码头走去。",
    },
  ];

  // MANUAL_SYNC (F26): withdrawing + new improv_seed (canal boat tickets)
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: true,
      consumed_spark_ids: [],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "withdrawing",
      improv_seed: "林砚主动撤掉射箭赌约提问，改买运河夜游船票另邀沈岚乘画舫",
      fact_line: "林砚放弃射箭赌约的提问权利，改递出两张运河夜游船票另邀沈岚同行",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "沈岚"],
      fact_holders: ["林砚", "沈岚"],
    },
    26
  );

  const snap = snapshotState(
    rt,
    state,
    msgsF26,
    [{ label: "赌约提问L1", id: spBetAskId }],
    ["明确 withdrawing 后退出聚焦，核对旧 L1 是否作废和运河夜游船票是否保留"]
  );

  const reopenRefined = rt.reconcileFunnelOnBrainMerge(
    state.macro.funnel,
    { action: "converge", focus: "靶场射箭赌约提问", reason: "NPC 单方面再提赌约" },
    28,
    false,
    { consumedSparks: state.macro.sparks }
  );
  const reopenOriginal = rt.reconcileFunnelOnBrainMerge(
    state.macro.funnel,
    {
      action: "converge",
      focus: "靶场风劲，沈岚拉满角弓笑问敢不敢赌三箭，赢的人问对方一个问题",
      reason: "用原路景名强行重开赌约",
    },
    28,
    false,
    { consumedSparks: state.macro.sparks }
  );
  snap.reopenBlockedRefined = reopenRefined.mode === "spread";
  snap.reopenBlockedOriginal = reopenOriginal.mode === "spread";
  return snap;
}

/**
 * S5 — 吃完饭自然结束
 * 夜宵面馆吃到一半（Candidate） -> 吃完阳春面结账出门（consumed + scene_shifted=true + decelerate + investing）
 */
function runScenario5FinishedMealNaturalEnd(rt: FocusRuntime): ScenarioVariantSnapshot {
  let state = rt.createDefaultState();
  state.macro.lastBrainFloor = 30;

  // MANUAL_BRAIN (F30)
  state = applyManualBrain(
    rt,
    state,
    `=== 导演便签 ===
当前主调：深夜巷尾面馆热气腾腾，吃碗阳春面歇歇脚。

=== 后台底牌与后手 ===
深夜吃面歇脚，普通日常收尾。

=== 当期台前风向与引子 ===
- [备用] 巷尾面馆刚端上两碗热腾腾的阳春面，青瓷碗沿还冒着葱油香`,
    30,
    true
  );

  const spNoodleId = findSparkIdBySnippet(state, "巷尾面馆刚端上两碗热腾腾的阳春面");
  state = rt.incrementShownSparks(state, [spNoodleId], 31);

  const msgsF32 = makeChat([
    { role: "user", text: "忙活一天饿坏了，坐下来先喝口面汤暖暖胃。" },
    { role: "assistant", text: "葱油香扑鼻，店里只剩你们一桌，老板娘又添了碟腌萝卜。" },
  ]);

  // MANUAL_SYNC (F32): in_progress -> Candidate
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: false,
      consumed_spark_ids: [],
      in_progress_spark_ids: [spNoodleId],
      in_progress_summary: "正在巷尾面馆吃阳春面",
      d0_pick_ids: [spNoodleId],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      fact_line: "林砚在巷尾面馆坐下吃阳春面歇脚",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚"],
      fact_holders: ["林砚"],
    },
    32
  );

  const msgsF34 = [
    ...msgsF32,
    {
      mes_id: 2,
      is_user: true,
      name: "林砚",
      mes: "面条吃干净了，我放下筷子付了铜钱，起身出门慢慢走回客栈。",
    },
    {
      mes_id: 3,
      is_user: false,
      name: "系统叙事",
      mes: "老板娘笑盈盈收了钱，你推门步入凉爽的夜巷，灯影一路拉得很长。",
    },
  ];

  // MANUAL_SYNC (F34): consumed + scene_shifted=true + decelerate + investing -> MUST return to spread!
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: true,
      consumed_spark_ids: [spNoodleId],
      in_progress_spark_ids: [],
      d0_pick_ids: [],
      next_stage_mode: "decelerate",
      player_stance: "investing",
      fact_line: "林砚吃完阳春面付钱离开面馆，步行回客栈",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚"],
      fact_holders: ["林砚"],
    },
    34
  );

  return snapshotState(
    rt,
    state,
    msgsF34,
    [{ label: "面馆夜宵", id: spNoodleId }],
    ["饭已吃完（consumed）+ 换场 + 降速：四轨均安全退回 spread，绝不升格也不穿盾"]
  );
}

/**
 * C1 (Counterexample 1) — 同场两件事（混合楼层 + fde1ef4 归属防误记）
 */
function runCounterexample1TwoMattersSameFloor(rt: FocusRuntime): ScenarioVariantSnapshot {
  let state = rt.createDefaultState();
  state.macro.lastBrainFloor = 2;

  // MANUAL_BRAIN (F2)
  state = applyManualBrain(
    rt,
    state,
    `=== 导演便签 ===
当前主调：书斋桌案上摆着装裱铺送来的旧画轴，同时玩家正牵挂姐姐寄来的家书。

=== 后台底牌与后手 ===
书斋伙计顺口提起旧画轴破损，但玩家真正在意的是家书下落。

=== 当期台前风向与引子 ===
- [就绪] 书斋桌角摊着半卷虫蛀的旧画轴，伙计顺口问要不要帮着重裱`,
    2,
    true
  );

  const spScrollId = findSparkIdBySnippet(state, "书斋桌角摊着半卷虫蛀的旧画轴");
  state = rt.incrementShownSparks(state, [spScrollId], 3);

  const msgsF4 = makeChat([
    { role: "user", text: "我进书斋直奔掌柜，急着打听姐姐从扬州寄来的家书有没有捎到。" },
    {
      role: "assistant",
      text: "掌柜忙着翻信篓，旁边的伙计却顺手摊开桌角半卷虫蛀的旧画轴，自顾自问起要不要重裱。",
    },
  ]);

  // MANUAL_SYNC (F4): NPC prose-opened scroll (`observing`) + same-floor foreign improv_seed (sister's letter)
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: false,
      consumed_spark_ids: [],
      in_progress_spark_ids: [spScrollId],
      in_progress_summary: "伙计摊开旧画轴提议重裱",
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "observing",
      improv_seed: "林砚在书斋急切追问姐姐从扬州寄来的家书下落",
      fact_line: "林砚在书斋追问姐姐家书下落，旁边伙计顺手摊开旧画轴问起重裱",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "书斋伙计"],
      fact_holders: ["林砚", "书斋伙计"],
    },
    4
  );

  const ctxF4 = buildHarvest(msgsF4, state);
  const preResolutionSyncLine = extractSyncVerificationLine(
    rt.buildSyncPrompt(ctxF4, state, {}).userPrompt
  );

  // Verify `observing` never promotes
  const observingCheck = applyManualSync(
    rt,
    JSON.parse(JSON.stringify(state)),
    {
      intensity: "calm",
      scene_shifted: false,
      consumed_spark_ids: [spScrollId],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "observing",
      fact_line: "伙计又独自念叨旧画轴重裱工期，林砚只顾着翻看信篓",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "书斋伙计"],
      fact_holders: ["林砚", "书斋伙计"],
    },
    6
  );

  const msgsF6 = [
    ...msgsF4,
    {
      mes_id: 2,
      is_user: true,
      name: "林砚",
      mes: "画轴的事先放着，掌柜你快帮我再翻翻上月寄来的扬州挂号信。",
    },
    {
      mes_id: 3,
      is_user: false,
      name: "系统叙事",
      mes: "伙计讪讪把旧画轴卷起来收进柜子，掌柜从底格抽出一封盖着扬州邮戳的家书。",
    },
  ];
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: false,
      consumed_spark_ids: [spScrollId],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "uninvolved",
      fact_line: "林砚明确不管旧画轴，继续请掌柜找出扬州家书",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "掌柜"],
      fact_holders: ["林砚", "掌柜"],
    },
    6
  );

  const snap = snapshotState(
    rt,
    state,
    msgsF6,
    [{ label: "旧画轴", id: spScrollId }],
    [
      `observing 复核不升格：mode=${rt.sanitizeFunnelState(observingCheck.macro.funnel).mode}`,
      "uninvolved 后不误归旧人并退出 Candidate",
    ]
  );
  snap.syncVerificationLine = preResolutionSyncLine;
  return snap;
}

// Paired manual Sync replies. Keep the same character belief and change
// only whether there is an independent hook for playing along with it.
function runBeliefProbe(rt: FocusRuntime, playAlong: boolean): ScenarioVariantSnapshot {
  const messages = makeChat([
    { role: "user", text: playAlong
      ? "看他认错了人，我装出买主的派头。先开门，领我瞧瞧你家水车。"
      : "我问伙计，城北那间旧染坊的水车修好了没？" },
    { role: "assistant", text: "伙计忙把衣襟一抻，心想这准是掌柜说的那位买主了。" },
  ]);
  let state = rt.createDefaultState();
  state.macro.lastBrainFloor = 2;
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: false,
      consumed_spark_ids: [],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      fact_line: "伙计暗自揣测林砚大概想买下城北那间废弃染坊",
      fact_epistemic: "belief",
      ...(playAlong ? { improv_seed: "林砚顺着伙计的误会扮作买主，托他开门看水车" } : {}),
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "伙计"],
      fact_holders: ["伙计"],
    },
    4
  );
  return snapshotState(rt, state, messages, []);
}

function runCounterexample2NoReliableSource(rt: FocusRuntime): ScenarioVariantSnapshot {
  // Part B: Candidate + unexecuted NPC `plan` in recentFacts + scene_shifted with `plan`
  let state = rt.createDefaultState();
  state.macro.lastBrainFloor = 2;
  state = applyManualBrain(
    rt,
    state,
    `=== 导演便签 ===
当前主调：染坊老掌柜口头说起过几天可能要清仓。

=== 后台底牌与后手 ===
仅是学徒听来的清仓传闻，尚未成真。

=== 当期台前风向与引子 ===
- [备用] 染坊门口贴着旧布告，学徒小声念叨掌柜打算月底清仓`,
    2,
    true
  );
  const spDyeId = findSparkIdBySnippet(state, "染坊门口贴着旧布告");
  state = rt.incrementShownSparks(state, [spDyeId], 3);

  const msgsF4 = makeChat([
    { role: "user", text: "我路过染坊顺耳听了一句学徒的议论。" },
    { role: "assistant", text: "学徒压低嗓子说只是听闻掌柜有这个念头，八字还没一撇。" },
  ]);

  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: false,
      consumed_spark_ids: [],
      in_progress_spark_ids: [spDyeId],
      in_progress_summary: "学徒提起染坊清仓传闻",
      d0_pick_ids: [spDyeId],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      fact_line: "林砚在染坊门口听见学徒谈起月底清仓消息",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "学徒"],
      fact_holders: ["林砚", "学徒"],
    },
    4
  );

  // Inject an unexecuted NPC `plan` on F5 (same line!) to test Sync prompt filtering
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: false,
      consumed_spark_ids: [],
      in_progress_spark_ids: [spDyeId],
      in_progress_summary: "学徒打算明早去问掌柜",
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "observing",
      fact_line: "学徒计划明早替林砚去打听染坊清仓底价",
      fact_epistemic: "plan",
      fact_certainty: "uncertain",
      fact_involved: ["学徒"],
      fact_holders: ["学徒"],
    },
    5
  );

  const ctxF5 = buildHarvest(msgsF4, state);
  const preShiftSyncLine = extractSyncVerificationLine(
    rt.buildSyncPrompt(ctxF5, state, {}).userPrompt
  );

  const msgsF6 = [
    ...msgsF4,
    { mes_id: 2, is_user: true, name: "林砚", mes: "我没多问，转身去了菜市买米。" },
    { mes_id: 3, is_user: false, name: "系统叙事", mes: "菜市人声鼎沸，染坊的事被抛在脑后。" },
  ];
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: true,
      consumed_spark_ids: [],
      in_progress_spark_ids: [spDyeId],
      in_progress_summary: "染坊清仓仅停留在口头计划",
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      fact_line: "学徒心里仍打算改天再去向林砚推销染坊清仓",
      fact_epistemic: "plan",
      fact_certainty: "uncertain",
      fact_involved: ["学徒"],
      fact_holders: ["学徒"],
    },
    6
  );

  const snap = snapshotState(
    rt,
    state,
    msgsF6,
    [{ label: "染坊传闻", id: spDyeId }],
    [
      `Sync 核验行过滤非事实计划句：${!preShiftSyncLine.includes("学徒计划明早替林砚去打听染坊清仓底价")}`,
      "含 plan+uncertain 换场后四轨均安全退回 spread",
    ]
  );
  snap.syncVerificationLine = preShiftSyncLine;
  return snap;
}

/**
 * C3 (Counterexample 3) — 明确退出后 NPC 单方面拉回 + 换名防绕过
 */
function runCounterexample3ExplicitExitNpcPullback(rt: FocusRuntime): ScenarioVariantSnapshot {
  let state = rt.createDefaultState();
  state.macro.lastBrainFloor = 50;

  // MANUAL_BRAIN (F50)
  state = applyManualBrain(
    rt,
    state,
    `=== 导演便签 ===
当前主调：青石桥头茶棚下，老账房拿着缺页账册想拉林砚重查旧案。

=== 后台底牌与后手 ===
老账房怀疑三年前桥税账册有缺页，想拉林砚一起查。

=== 当期台前风向与引子 ===
- [就绪] 细雨斜打青石桥头竹帘，老账房抱着缺页旧册在石凳旁朝你招手`,
    50,
    true
  );
  const spBridgeId = findSparkIdBySnippet(state, "细雨斜打青石桥头竹帘");
  state = rt.incrementShownSparks(state, [spBridgeId], 51);

  const msgsF52 = makeChat([
    { role: "user", text: "我坐到桥头竹帘下翻看那本缺页账册。" },
    { role: "assistant", text: "老账房压低声音指着撕痕，怀疑三年前桥税被人做过手脚。" },
  ]);
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "friction",
      scene_shifted: false,
      consumed_spark_ids: [spBridgeId],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      fact_line: "林砚在青石桥头查看老账房递来的缺页桥税账册",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "老账房"],
      fact_holders: ["林砚", "老账房"],
    },
    52
  );

  const msgsF54 = [
    ...msgsF52,
    { mes_id: 2, is_user: true, name: "林砚", mes: "我对照页码记下缺口，想先问清当年经手人是谁。" },
    { mes_id: 3, is_user: false, name: "系统叙事", mes: "老账房犹豫片刻，报出一名已离镇多年的旧书吏名字。" },
  ];
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "friction",
      scene_shifted: false,
      consumed_spark_ids: [],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "investing",
      improv_seed: "林砚追查青石桥头缺页桥税账册当年经手人",
      fact_line: "林砚记录桥税账册缺页并向老账房打听当年经手书吏",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "老账房"],
      fact_holders: ["林砚", "老账房"],
    },
    54
  );

  // MANUAL_BRAIN (F54): Brain supplies refined focus name `青石桥头桥税旧案`
  state = applyManualBrain(
    rt,
    state,
    `=== 导演便签 ===
当前主调：桥税旧账线索已起，提供查档与退路两条线。

=== 后台底牌与后手 ===
- [聚焦状态] 收束｜青石桥头桥税旧案｜原因：玩家连续两轮核查桥税缺页账册

=== 当期台前风向与引子 ===
- [L1] [就绪] 县衙偏门书吏刚搬出一摞旧年桥税存根｜焦点：青石桥头桥税旧案`,
    54
  );
  const spArchiveId = findSparkIdBySnippet(state, "县衙偏门书吏刚搬出一摞旧年桥税存根");

  const msgsF56 = [
    ...msgsF54,
    {
      mes_id: 4,
      is_user: true,
      name: "林砚",
      mes: "陈年官司牵扯太深，我不掺和这桩旧账了，账册还给你，我回铺里算自己的日常流水。",
    },
    {
      mes_id: 5,
      is_user: false,
      name: "系统叙事",
      mes: "老账房脸色一黯，仍追出两步喊着若你改主意随时来找他，但你头也没回。",
    },
  ];
  // MANUAL_SYNC (F56): Explicit withdrawal!
  state = applyManualSync(
    rt,
    state,
    {
      intensity: "calm",
      scene_shifted: true,
      consumed_spark_ids: [],
      d0_pick_ids: [],
      next_stage_mode: "play_picks",
      player_stance: "withdrawing",
      fact_line: "林砚明确拒绝继续追查桥税旧账并将账册退回老账房，随后回铺算日常流水",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["林砚", "老账房"],
      fact_holders: ["林砚", "老账房"],
    },
    56
  );

  const snap = snapshotState(
    rt,
    state,
    msgsF56,
    [{ label: "桥税存根L1", id: spArchiveId }],
    ["显式退出后分别测试用“原路景名”与“Brain 新名”尝试无证据硬重开"]
  );

  const tryReopenOriginal = rt.reconcileFunnelOnBrainMerge(
    state.macro.funnel,
    {
      action: "converge",
      focus: "细雨斜打青石桥头竹帘，老账房抱着缺页旧册在石凳旁朝你招手",
      reason: "NPC 单方面再提旧册",
    },
    58,
    false,
    { consumedSparks: state.macro.sparks }
  );
  const tryReopenRefined = rt.reconcileFunnelOnBrainMerge(
    state.macro.funnel,
    {
      action: "converge",
      focus: "青石桥头桥税旧案",
      reason: "NPC 单方面再提桥税旧案",
    },
    58,
    false,
    { consumedSparks: state.macro.sparks }
  );
  snap.reopenBlockedOriginal = tryReopenOriginal.mode === "spread";
  snap.reopenBlockedRefined = tryReopenRefined.mode === "spread";
  return snap;
}

async function runStructuralSafetyAudits(
  runtimes: Record<FocusRuntimeMode, FocusRuntime>
): Promise<StructuralSafetyAudit> {

  const renameDoesNotResetUnengaged = {} as StructuralSafetyAudit["renameDoesNotResetUnengaged"];
  const legacySaveCompat = {} as StructuralSafetyAudit["legacySaveCompat"];
  const focusTagOnstageSafety = {} as StructuralSafetyAudit["focusTagOnstageSafety"];
  const directedAndCooldownGuard = {} as StructuralSafetyAudit["directedAndCooldownGuard"];

  const BACKSTAGE_SECRET = "幕后动机_遗嘱暗格暗号X9";

  for (const mode of modes) {
    const rt = runtimes[mode];

    // 1) Rename MUST NOT reset `unengagedBoxes`
    const funnelWith1Unengaged = {
      mode: "converged",
      candidate: null,
      converged: {
        focus: "傍晚巷口旧灯笼微晃，阿棠把油纸包揣进袖口",
        entities: ["阿棠"],
        enteredFloor: 40,
        lastActiveFloor: 40,
        landedL0Summary: "F40: 阿棠拿出油纸包提及退还散银托付",
        landedL0Floors: [40],
        unengagedBoxes: 1,
        engagedInCurrentBox: false,
        pierceConsumed: true,
      },
      recentClosedFocuses: [],
    };
    const mergedAfterRename = rt.reconcileFunnelOnBrainMerge(
      funnelWith1Unengaged,
      { action: "converge", focus: "油纸包退还散银托付", reason: "换名续推" },
      46,
      false,
      { consumedSparks: [] }
    );
    const closedLast =
      (mergedAfterRename.recentClosedFocuses || [])[
        (mergedAfterRename.recentClosedFocuses || []).length - 1
      ];
    renameDoesNotResetUnengaged[mode] = {
      modeAfterMerge: mergedAfterRename.mode,
      exitReason: closedLast?.exitReason,
      closedOutcome: closedLast?.outcome,
    };

    // 2) Legacy V5.3.2/V5.3.3 save compatibility
    const legacyState = rt.createDefaultState();
    legacyState.macro.initialized = true;
    legacyState.macro.lastBrainFloor = 12;
    legacyState.macro.funnel = rt.sanitizeFunnelState({
      mode: "spread",
      candidate: null,
      converged: null,
      recentClosedFocuses: [{ focus: "旧档码头运货", floor: 10, outcome: "pivoted" }],
    });
    const legacyMsgs = makeChat([
      { role: "user", text: "我在镇上闲逛买茶。" },
      { role: "assistant", text: "茶铺新炒的毛尖飘着清香。" },
    ]);
    const legacyCtx = buildHarvest(legacyMsgs, legacyState);
    legacyCtx.lastFloor = 14;
    const legacyBrainPrompt = rt.buildBrainTickPrompt(legacyCtx, legacyState, "legacy_check");
    const legacyHandoff = extractBrainHandoffLine(legacyBrainPrompt.userPrompt);
    legacySaveCompat[mode] = {
      sanitizedOk:
        legacyState.macro.funnel?.mode === "spread" &&
        legacyState.macro.funnel?.recentClosedFocuses?.[0]?.focus === "旧档码头运货",
      brainHandoffLine: legacyHandoff,
      avoidsFalseActivePivot: !legacyHandoff.includes("经玩家主动转向"),
    };

    // 3) `focusTag` onstage safety (zero backstage motive / directive.reason leak into spark.focusTag or @D0)
    let stSafe = rt.createDefaultState();
    stSafe.macro.lastBrainFloor = 4;
    stSafe = applyManualBrain(
      rt,
      stSafe,
      `=== 导演便签 ===
当前主调：阿棠请林砚帮忙退银。

=== 后台底牌与后手 ===
- [聚焦状态] 收束｜槐荫巷口退银托付｜原因：${BACKSTAGE_SECRET}

=== 当期台前风向与引子 ===
- [L1] [就绪] 米行柜台前掌柜正翻看旧流水账`,
      4,
      true
    );
    const spSafeId = findSparkIdBySnippet(stSafe, "米行柜台前掌柜正翻看旧流水账");
    const spSafe = stSafe.macro.sparks.find((s) => s.id === spSafeId);
    if (spSafe) {
      spSafe.inProgress = true;
      spSafe.inProgressFloor = 4;
      // Intentionally clear inProgressSummary to exercise firewall.ts L755 (`sp.focusTag` fallback path)
      spSafe.inProgressSummary = "";
    }
    stSafe.micro.nextD0Action = "pick";
    stSafe.micro.nextD0PickId = spSafeId;
    stSafe.micro.nextD0PickIds = [spSafeId];
    const compass = rt.compileAdvisoryCompass(stSafe, { d0PressureMode: "subtle" });
    const d0Text = String(compass?.d0Text || "");
    const spFocusTag = String(spSafe?.focusTag || "");
    focusTagOnstageSafety[mode] = {
      sparkFocusTag: spFocusTag,
      d0PromptText: d0Text,
      backstageSecretLeakedInFocusTag: spFocusTag.includes(BACKSTAGE_SECRET),
      backstageSecretLeakedInD0: d0Text.includes(BACKSTAGE_SECRET),
    };

    // 4) Directed & Cooldown protection
    let stDir = rt.createDefaultState();
    stDir.macro.initialized = true;
    stDir = rt.adoptDirectedDraftState(
      stDir,
      {
        id: "DIR_ESCORT_1",
        title: "圆桌授权：深夜押运",
        beats: [
          {
            goal: "清点车队封条",
            onstageCue: "管事提着灯笼逐车核对铅封",
          },
          {
            goal: "车队出城启程",
            onstageCue: "城门守卫验过路引放行",
          },
        ],
      },
      10
    );
    stDir = applyManualSync(
      rt,
      stDir,
      {
        intensity: "calm",
        scene_shifted: true,
        consumed_spark_ids: [],
        d0_pick_ids: [],
        next_stage_mode: "play_picks",
        player_stance: "observing",
        fact_line: "车队从院内驶向城门",
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: ["林砚"],
        fact_holders: ["林砚"],
      },
      12
    );
    const directedSurvived = rt.sanitizeFunnelState(stDir.macro.funnel).mode === "directed";

    let stCool = rt.createDefaultState();
    stCool = applyManualBrain(
      rt,
      stCool,
      `=== 导演便签 ===
当前主调：河畔初夏日常。

=== 后台底牌与后手 ===
镇上商贩如常开市。

=== 当期台前风向与引子 ===
- [备用] 河岸柳荫下有人摆开旧书摊
- [备用] 茶肆伙计端出刚冰好的酸梅汤`,
      10,
      true
    );
    stCool = applyManualSync(
      rt,
      stCool,
      {
        intensity: "calm",
        scene_shifted: false,
        consumed_spark_ids: [],
        d0_pick_ids: [],
        next_stage_mode: "play_picks",
        player_stance: "investing",
        fact_line: "林砚在河边散步看柳树",
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: ["林砚"],
        fact_holders: ["林砚"],
      },
      11
    );
    const wakeCool = rt.evaluateBrainWakeup(stCool, makeAutoApiSettings(rt), 11, false);

    directedAndCooldownGuard[mode] = {
      directedSurvivedSceneShift: directedSurvived,
      spreadCooldownNotPierced: !wakeCool.shouldWake,
    };
  }

  // 5) `live_scene` coexistence check
  const rtLive = (await loadFocusHandoffRuntime({
    mode: "handoff_fix_plus_shift_observe",
    withLiveScene: true,
  })) as unknown as FocusRuntime;
  const s1Live = runScenario1ShiftContinueSpar(rtLive);
  const s2Live = runScenario2RefinedFocusAndFulfilledExit(rtLive);

  return {
    renameDoesNotResetUnengaged,
    legacySaveCompat,
    focusTagOnstageSafety,
    directedAndCooldownGuard,
    liveSceneCoexistence: {
      loadedCleanly: typeof rtLive.isLiveSceneContinue === "function",
      hits: rtLive.hits,
      s1ShiftObserveFunnelMode: s1Live.funnelMode,
      s1StaleOnstageDirection: s1Live.staleOnstageDirection,
      s2SyncHasRefinedFocus: s2Live.atConvergedSync.syncVerificationLine.includes("槐荫巷口退银托付"),
      s2BrainHasFactualSceneShifted:
        s2Live.afterFulfilledExit.brainHandoffLine.includes("scene_shifted=true") &&
        !s2Live.afterFulfilledExit.brainHandoffLine.includes("经玩家主动转向"),
    },
  };
}

// Compare *every* state transition in the scenarios, including intermediate
// counters, same-floor probes, selected cards, wakeups and prompt inputs.
// Clone across VM realms without losing undefined fields.
function traceTransitions(rt: FocusRuntime, steps: unknown[]): FocusRuntime {
  const record = (kind: string, floor: number, state: NdeV5State) => {
    steps.push(structuredClone({
      kind, floor,
      macro: state.macro,
      micro: state.micro,
      compass: rt.compileAdvisoryCompass(state),
      wakeup: rt.evaluateBrainWakeup(state, makeAutoApiSettings(rt), floor, false),
    }));
  };
  return {
    ...rt,
    applySyncResult(...args) {
      const result = rt.applySyncResult(...args);
      record("sync", args[2], result.state);
      return result;
    },
    mergeBrainPayload(...args) {
      const result = rt.mergeBrainPayload(...args);
      record("brain", args[2], result.state);
      return result;
    },
    incrementShownSparks(...args) {
      const state = rt.incrementShownSparks(...args);
      record("show", args[2], state);
      return state;
    },
    reconcileFunnelOnBrainMerge(...args) {
      const funnel = rt.reconcileFunnelOnBrainMerge(...args);
      steps.push(structuredClone({ kind: "reopen", floor: args[2], funnel }));
      return funnel;
    },
  };
}

export async function runAllFocusHandoffReplays(): Promise<FullReplayOutput> {
  const runtimes = {} as Record<FocusRuntimeMode, FocusRuntime>;
  for (const mode of modes) {
    runtimes[mode] = (await loadFocusHandoffRuntime({ mode })) as unknown as FocusRuntime;
  }

  const s1Variants = {} as Record<FocusRuntimeMode, ScenarioVariantSnapshot>;
  const s2SyncVariants = {} as Record<FocusRuntimeMode, ScenarioVariantSnapshot>;
  const s2ExitVariants = {} as Record<FocusRuntimeMode, ScenarioVariantSnapshot>;
  const s3Variants = {} as Record<FocusRuntimeMode, ScenarioVariantSnapshot>;
  const s4Variants = {} as Record<FocusRuntimeMode, ScenarioVariantSnapshot>;
  const s5Variants = {} as Record<FocusRuntimeMode, ScenarioVariantSnapshot>;
  const c1Variants = {} as Record<FocusRuntimeMode, ScenarioVariantSnapshot>;
  const beliefVariants = {} as Record<FocusRuntimeMode, ScenarioVariantSnapshot>;
  const playAlongVariants = {} as Record<FocusRuntimeMode, ScenarioVariantSnapshot>;
  const c2Variants = {} as Record<FocusRuntimeMode, ScenarioVariantSnapshot>;
  const c3Variants = {} as Record<FocusRuntimeMode, ScenarioVariantSnapshot>;

  const baselineSteps: unknown[] = [];
  const handoffSteps: unknown[] = [];
  for (const mode of modes) {
    const rt = mode === "baseline" ? traceTransitions(runtimes[mode], baselineSteps)
      : mode === "handoff_fix" ? traceTransitions(runtimes[mode], handoffSteps)
      : runtimes[mode];
    s1Variants[mode] = runScenario1ShiftContinueSpar(rt);
    const s2 = runScenario2RefinedFocusAndFulfilledExit(rt);
    s2SyncVariants[mode] = s2.atConvergedSync;
    s2ExitVariants[mode] = s2.afterFulfilledExit;
    s3Variants[mode] = runScenario3FutureAppointmentLeave(rt);
    s4Variants[mode] = runScenario4DropBetInviteElsewhere(rt);
    s5Variants[mode] = runScenario5FinishedMealNaturalEnd(rt);
    c1Variants[mode] = runCounterexample1TwoMattersSameFloor(rt);
    beliefVariants[mode] = runBeliefProbe(rt, false);
    playAlongVariants[mode] = runBeliefProbe(rt, true);
    c2Variants[mode] = runCounterexample2NoReliableSource(rt);
    c3Variants[mode] = runCounterexample3ExplicitExitNpcPullback(rt);
  }

  const scenarios: ScenarioComparisonReport[] = [
    {
      id: "S1",
      title: "换地点继续切磋（窄木工坊 → 河滩空地）",
      summary:
        "进行中未完切口 + investing + scene_shifted=true：旧舞台必须静音，换场实验保持 candidate 继续观察而不急促升格穿盾",
      variants: s1Variants,
    },
    {
      id: "S2A",
      title: "换办法履约前·聚焦核验行（路景卡头 → Brain 合并更准焦点名）",
      summary:
        "Brain 合并更准焦点名「槐荫巷口退银托付」后，下一轮 Sync 看到的核验对象前后对照",
      variants: s2SyncVariants,
    },
    {
      id: "S2B",
      title: "换办法履约后收尾·退场交接行（正门退银拿回执离场）",
      summary:
        "未核销原后门卡、以新办法办完并换场离开：旧卡作废、区分未记录原因和已记录换场的交接",
      variants: s2ExitVariants,
    },
    {
      id: "S3",
      title: "记下未来约定后散场（城南戏台约周五 → 茶楼喝茶）",
      summary:
        "无进行中同线切口，哪怕 Sync 标 investing，四轨均退回 spread 并作废后台卡；检查是否误称主动转向，防重开仍生效",
      variants: s3Variants,
    },
    {
      id: "S4",
      title: "撤掉赌注却另邀对方（放弃射箭提问 → 运河夜游船票）",
      summary:
        "四轨均退出旧赌约并留船票，只有规则轨和换场实验撤旧 L1 并挡住新名重开",
      variants: s4Variants,
    },
    {
      id: "S5",
      title: "吃完饭自然结束（面馆吃完结账出门）",
      summary:
        "切口已 consumed + scene_shifted + decelerate：四轨均安全退回 spread，绝不升格穿盾",
      variants: s5Variants,
    },
    {
      id: "C1",
      title: "反例 1 · 同场两件事（旧画轴 vs 扬州家书）",
      summary: "对比混合楼层警示和是否整段绑定；uninvolved / observing 绝不升格不穿盾",
      variants: c1Variants,
    },
    {
      id: "C2A",
      title: "伙计误把打听水车的客人当成买主",
      summary: "伙计的看法留在带持有者的主观记录里，是否单凭误会立观察另作对照",
      variants: beliefVariants,
    },
    {
      id: "C2B",
      title: "玩家顺着误会扮买主，请伙计开门看水车",
      summary: "同一误会外另有玩家亲手推进的切口，四轨仍可观察",
      variants: playAlongVariants,
    },
    {
      id: "C2",
      title: "反例 2 · 没有可靠来源（plan / uncertain）",
      summary:
        "核对计划是否误作已发生的事，换场实验遇 plan/uncertain 放手",
      variants: c2Variants,
    },
    {
      id: "C3",
      title: "反例 3 · 明确退出后 NPC 单方面拉回 + 换名防绕过",
      summary: "记录退出后原名和 Brain 新名的强行重开结果",
      variants: c3Variants,
    },
  ];

  assert.deepEqual(handoffSteps, baselineSteps);
  const safety = await runStructuralSafetyAudits(runtimes);
  return { scenarios, safety, identicalHandoffSteps: baselineSteps.length };
}

function printHumanReport(out: FullReplayOutput): void {
  console.log("=== Build B · 四轨离线回放（手工回包，无模型请求）===");
  console.log(`基线与纯交接逐步相同，共 ${out.identicalHandoffSteps} 次状态、调度或重开检查`);
  console.log("handoff_rules 单独启用别名、退出和立候选规则，最后一轨只在其上加换场续观。");
  for (const mode of ["baseline", "handoff_fix"] as const) {
    console.log(mode, out.scenarios.find((s) => s.id === "S2A")!.variants[mode].syncVerificationLine);
    console.log(mode, out.scenarios.find((s) => s.id === "S2B")!.variants[mode].brainHandoffLine);
  }
  for (const sc of out.scenarios) {
    console.log(`\n[${sc.id}] ${sc.title}`);
    console.log(`  说明: ${sc.summary}`);
    for (const mode of modes) {
      const v = sc.variants[mode];
      console.log(`  - ${mode}:`);
      console.log(
        `      mode=${v.funnelMode} | focus="${v.funnelFocus}" | display="${v.funnelDisplayFocus}" | staleOnstage=${v.staleOnstageDirection}`
      );
      console.log(
        `      wakeup=${v.wakeup.shouldWake} (${v.wakeup.kind}:${v.wakeup.reason || "none"}) [${v.brainDeliveryStatus}] | sparks=${JSON.stringify(v.trackedSparkStatuses)}`
      );
      console.log(`      选卡=[${v.plannedSparkIds}] | 离线编译 @D0=[${v.selectedSparkIds}]`);
      if (v.beliefLedgerLine) console.log(`      Brain 台账 ${v.beliefLedgerLine}`);
      if (v.latestClosedRecord) {
        console.log(`      latestClosed=${JSON.stringify(v.latestClosedRecord)}`);
      }
      if (v.reopenBlockedOriginal !== undefined || v.reopenBlockedRefined !== undefined) {
        console.log(
          `      reopenBlocked: original=${v.reopenBlockedOriginal}, refined=${v.reopenBlockedRefined}`
        );
      }
      console.log(`      Sync核验行: ${v.syncVerificationLine}`);
      console.log(`      Brain交接行: ${v.brainHandoffLine}`);
      for (const note of v.extraNotes) {
        console.log(`      备注: ${note}`);
      }
    }
  }
  console.log("\n=== 结构安全与兼容性核验 ===");
  console.log(JSON.stringify(out.safety, null, 2));
}

if (
  typeof process !== "undefined" &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  runAllFocusHandoffReplays()
    .then(printHumanReport)
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}
