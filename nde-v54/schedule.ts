import type {
  ApiSettings, D0AuditEntry, HarvestedContext, MacroBoard, NarrativeFunnelState, NdeV5State,
  PlotSupply, SparkItem,
} from "./types";
import {
  type BrainWakeupDecision, type BrainWakeupOptions, hasUnappliedDirectiveChange,
  isCooldownReserveHold, isDirectiveFreezeBlank, isLiveSceneContinue,
  isManualBlankReason, isManualPickReason, SLOT_CAPS,
} from "./state";
import { filterEligibleSparksByPrerequisites } from "./funnel";
import { deliveredScene } from "./ledger";
import * as playerFocus from "./focus";
import * as premises from "./premises";

export function arrivedAfterPrompt(sp: SparkItem, macro: MacroBoard, entry?: D0AuditEntry | "") {
  return !!entry && entry.genType === "normal" && Number.isSafeInteger(entry.brainFloorAtSend) &&
    entry.brainFloorAtSend! >= -1 && Number.isSafeInteger(sp.createdFloor) &&
    sp.createdFloor === macro.lastBrainFloor && sp.createdFloor > entry.brainFloorAtSend! &&
    sp.sourceType !== "trace" && !sp.isSafeExit && !sp.stanceOnly && !sp.blockedLeak &&
    sp.shownCount === 0 && !(sp.lastShownFloor! >= 0) &&
    Array.isArray(entry.injectedIds) && !entry.injectedIds.includes(sp.id);
}

export function renewedPlay(state: NdeV5State): SparkItem[] {
  const { micro, macro } = state;
  const floor = micro.lastSyncedFloor;
  if (!(floor > macro.lastBrainFloor) || micro.pendingTopologyChange ||
      isManualPickReason(micro) || isManualBlankReason(micro)) return [];
  const soft = micro.lastPartnerWakeDecision === "soft" && micro.nextD0Action === "keep_blank";
  if (!soft && (micro.nextD0Action !== "pick" || micro.staleOnstageDirection)) return [];
  const available = filterEligibleSparksByPrerequisites(macro.sparks);
  const renewed = (s: SparkItem) => !s.isSafeExit && s.sourceType !== "trace" && s.inProgress &&
    s.inProgressFloor === floor && !premises.needsReview(s, micro.topologyDriftFloor);
  if (soft) return available.filter(renewed);
  const picks = micro.nextD0PickIds?.length ? micro.nextD0PickIds : [micro.nextD0PickId];
  const cards = picks.map(id => available.find(s => s.id === id)).filter(s => s?.sourceType !== "trace");
  return cards.every((s): s is SparkItem => !!s && !!renewed(s)) ? cards : [];
}
// The two inputs may concern a different scene from the one started by
// the prose. Check the first settlement too, using the active swipe.
export function sharedPlay(state: NdeV5State, ctx: HarvestedContext, funnel?: NarrativeFunnelState) {
  const focus = funnel?.mode === "converged" && funnel.converged;
  if (!focus || focus.lastActiveFloor !== state.micro.lastSyncedFloor ||
      !playerFocus.review(funnel, ctx).pair) return [];
  const start = focus.landedL0Floors?.[0];
  const origin = ctx.recentTurns.find(t => t.floor === start && t.role === "assistant");
  if (!origin || origin.wasTruncated || !Number.isSafeInteger(origin.swipeId)) return [];
  const cp = state.checkpoints?.find(c => c.floor === start && c.swipeId === origin.swipeId);
  if (!cp || cp.micro.lastSyncedFloor !== start || cp.macro.lastBrainFloor !== state.macro.lastBrainFloor)
    return [];
  return renewedPlay(state).filter(s => cp.macro.sparks.some(p =>
    p.id === s.id && p.createdFloor === s.createdFloor && p.status === "available" &&
    !p.blockedLeak && p.inProgress && p.inProgressFloor === start)).map(s => s.id);
}

export function plotSupply(macro: MacroBoard): PlotSupply {
  const cards = filterEligibleSparksByPrerequisites(macro.sparks).filter(s => s.sourceType !== "trace");
  return { total: cards.length, ordinary: cards.filter(s => !s.isSafeExit).length };
}

export function newPlaySinceDraft(state: NdeV5State, ctx: HarvestedContext) {
  const { micro, macro } = state;
  const draft = micro.lateReview?.baseFloor;
  const f = macro.funnel;
  const lead = f?.mode === "converged" && f.converged;
  const last = micro.lastSyncedFloor;
  if (draft === undefined || !Number.isSafeInteger(draft) || draft < macro.lastBrainFloor || !lead ||
      lead.lastActiveFloor !== last || ctx.latestAssistantTurn?.floor !== last ||
      !(lead.enteredFloor > draft) || !playerFocus.review(f, ctx).pair) return false;
  // Adjacent pairs slide as a pursuit continues. Look at the pair
  // that formed it, not just the latest two replies on the same line.
  const entry = lead.enteredFloor;
  const t = deliveredScene(ctx.recentTurns, entry);
  const first = entry === last ? lead : t && state.checkpoints?.find(c =>
    c.floor === entry && c.swipeId === t.swipeId && c.micro.lastSyncedFloor === entry
  )?.macro.funnel?.converged;
  if (!t || first?.enteredFloor !== entry || !(first.choice?.origin?.[0]! > draft) ||
      !(lead.choice?.origin?.[0]! > draft)) return false;
  return isLiveSceneContinue(micro) && micro.lastPartnerWakeDecision === "no" &&
    !micro.pendingTopologyChange && !micro.staleOnstageDirection &&
    !ctx.hasExplicitDirectorNote && !hasUnappliedDirectiveChange(state) &&
    !macro.intentionalEmptyBox && !micro.unreviewedUnlockedSparkIds?.length &&
    !plotSupply(macro).ordinary;
}

export function evaluateBrainWakeup(
  state: NdeV5State,
  apiSettings: ApiSettings,
  currentAssistantFloor: number,
  hasNewWorldbookEntries: boolean,
  options: BrainWakeupOptions = {}
): BrainWakeupDecision {
  if (!state.enabled) {
    return { shouldWake: false, kind: "none", reason: "引擎已关闭" };
  }
  if (apiSettings.brainTriggerMode !== "auto") {
    return {
      shouldWake: false,
      kind: "none",
      reason: apiSettings.brainTriggerMode === "paused" ? "后台大脑已暂停" : "当前为仅手动唤醒大脑模式",
    };
  }
  // Turn 0 protection: floor 0 is greeting card; floor 1 is first user msg; floor >= 2 is first AI reply
  if (currentAssistantFloor < 2) {
    return { shouldWake: false, kind: "none", reason: "开场白阶段不自动偷跑大脑（首轮正文落定后自动启动）" };
  }

  if (!state.macro.initialized) {
    // Blank/minimal card cold-start rule: leave first 1~2 turns blank so player + prose establish first brick
    if (options.isBlankOrMinimalCard && (options.assistantTurnCount ?? 1) < 2) {
      return {
        shouldWake: false,
        kind: "none",
        reason: "空白/极简卡前 1~2 轮自然留白，待正文聊出第一块砖后自动开卷（也可随时手动点开卷）",
      };
    }
    return { shouldWake: true, kind: "brain_init", reason: "开局实况已落定，执行宏观开卷编排" };
  }

  // 1) Urgent upheaval & dynamic worldbook stage/route switches ALWAYS pierce the cooldown lock
  if (options.controllerChanged) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: options.controllerChangeReason || "动态世界书阶段/路线词条切换，立即唤醒总编剧同步重编",
    };
  }
  if (state.micro.pendingTopologyChange) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `触发重大拓扑变化：${state.micro.topologyChangeReason || "场景/关系大转折"}`,
    };
  }
  if (state.micro.lastPartnerWakeDecision === "urgent") {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `场记紧急硬换盒（replan_urgent）：${state.micro.lastPartnerWakeReason || "当前局面大跨度转场或陷入复读，立即唤醒总编剧改道"}`,
    };
  }
  if (hasUnappliedDirectiveChange(state) && !options.directiveAutoRetryInBackoff) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: "玩家新钉板尚未被总编剧消化，自动穿盾重编卡盒",
    };
  }
  // 2) Cooldown / fermentation lock directly tied to user-configured brainCooldownTurns (default 5)
  const cooldownTurns = Math.max(2, Math.min(20, Math.round(apiSettings.brainCooldownTurns || 5)));
  const maxLifespan = Math.max(cooldownTurns, SLOT_CAPS.BLUEPRINT_MAX_LIFESPAN);
  const last = state.micro.lateReview;
  const since = state.micro.turnsSinceBrain - (last?.turn ?? NaN);
  const { total: usableTotalSparks, ordinary: usableOrdinarySparks } = plotSupply(state.macro);
  const lowStock = usableOrdinarySparks <= 1;
  const reviewed = last && Number.isSafeInteger(since) && since >= 0 && since < cooldownTurns &&
    !hasNewWorldbookEntries && !state.micro.pendingConvergePierce &&
    !state.micro.staleOnstageDirection && state.micro.lastPartnerWakeDecision === "no" &&
    (!lowStock || usableOrdinarySparks >= last.ordinary && (usableTotalSparks > 0 || !last.total));

  // Only genuine climax/immersion silence (`lastPartnerWakeDecision === "no"`) holds the stage lock;
  // soft replan requests (`"soft"`) and new-directive stale-spark freezes must pass through so
  // empty-ammo, directive-update, or post-cooldown wakeups never deadlock.
  // When user disabled `d0RespectClimaxBlank`, only Sync climax_blank is bypassed; explicit manual empty still holds.
  const isManualKeepBlank = isManualBlankReason(state.micro);
  const isDirectiveFreezeBlankNow =
    (hasUnappliedDirectiveChange(state) && !isManualKeepBlank) ||
    (!isManualKeepBlank && isDirectiveFreezeBlank(state.micro));
  const isCooldownReserveHoldBlank = isCooldownReserveHold(state.micro);
  if (
    state.micro.nextD0Action === "keep_blank" &&
    state.micro.lastPartnerWakeDecision === "no" &&
    !isDirectiveFreezeBlankNow &&
    !isCooldownReserveHoldBlank &&
    !isLiveSceneContinue(state.micro) &&
    (apiSettings.d0RespectClimaxBlank !== false || isManualKeepBlank)
  ) {
    const latestTension =
      state.micro.tensionHistory?.[state.micro.tensionHistory.length - 1]?.level || "";
    if (!reviewed && state.micro.turnsSinceBrain >= maxLifespan && latestTension !== "peak") {
      return {
        shouldWake: true,
        kind: "brain_tick",
        reason: `静默让戏已历 ${state.micro.turnsSinceBrain}/${maxLifespan} 轮且非白热高潮，后台同步最新关系水位与贴身切口`,
      };
    }
    return {
      shouldWake: false,
      kind: "none",
      reason: "当前处于沉浸静默让戏态（climax_blank），暂缓自动换盒以免打断高潮、温存或日常流淌",
    };
  }

  // V5.3.2 One-Shot First-Convergence Cooldown Pierce (never triggers on 1-turn Candidate; respects climax_blank)
  if (state.micro.pendingConvergePierce) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason:
        state.micro.convergePierceReason ||
        "玩家已持续实质投入当前焦点，自然收束纵深并首次穿盾唤醒总编剧",
    };
  }

  if (reviewed) {
    return { shouldWake: false, kind: "none", reason: "场记已核过迟到的新稿，沿用原冷静期，暂不重复补给" };
  }
  const unreviewedReserveCount = (state.micro.unreviewedUnlockedSparkIds || []).filter((id) =>
    state.macro.sparks.some((s) => s.id === id && s.status === "available" && !s.blockedLeak)
  ).length;
  // Only pierce cooldown on empty box when the box actually had cards that were depleted
  // (NOT when Brain explicitly emitted an intentional whitespace box `- 暂无新切口`).
  if (
    usableTotalSparks === 0 &&
    unreviewedReserveCount === 0 &&
    !state.macro.intentionalEmptyBox &&
    state.micro.turnsSinceBrain >= 1
  ) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `卡片盒内剧情切口已全部用尽（已历 ${state.micro.turnsSinceBrain} 轮），唤醒总编剧补给`,
    };
  }

  if (state.micro.turnsSinceBrain < cooldownTurns) {
    return {
      shouldWake: false,
      kind: "none",
      reason: `处于冷静发酵保护期（${state.micro.turnsSinceBrain}/${cooldownTurns} 轮）`,
    };
  }

  // 3) Post-cooldown Partner & reserve triggers (only evaluated once cooldownTurns has elapsed)
  if (state.micro.lastPartnerWakeDecision === "soft") {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `场记常规换盒（replan_now·已满冷静期 ${state.micro.turnsSinceBrain}/${cooldownTurns} 轮）：${state.micro.lastPartnerWakeReason || "本幕推进已熟或余卡不足，唤醒总编剧换新卡"}`,
    };
  }
  if (state.micro.staleOnstageDirection) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `场景/时窗已翻篇且已满冷却期（${state.micro.turnsSinceBrain} 轮），唤醒总编剧同步新场景风向与切口`,
    };
  }
  if (lowStock) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: "可用候选切口余量不足，唤醒总编剧造血",
    };
  }
  if (hasNewWorldbookEntries) {
    return { shouldWake: true, kind: "brain_tick", reason: "检测到新激活的世界书词条，唤醒大脑增量吸收" };
  }

  // 4) Lifespan fallback
  if (state.micro.turnsSinceBrain >= maxLifespan) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `本版沙盘已达保底寿命（${state.micro.turnsSinceBrain}/${maxLifespan} 轮），刷新宏观局势`,
    };
  }

  return { shouldWake: false, kind: "none", reason: "当前戏势自然流动，暂不打扰总编剧" };
}
