import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { compileAdvisoryCompass } from "../nde-v5/firewall.ts";
import { buildBrainTickPrompt, buildSyncPrompt } from "../nde-v5/prompts.ts";
import {
  applySyncResult,
  clonePlain,
  createDefaultApiSettings,
  evaluateBrainWakeup,
  type BrainWakeupDecision,
} from "../nde-v5/state.ts";
import type { HarvestedContext, NdeV5State, SyncCheckResult } from "../nde-v5/types.ts";
import { BATCH0_USES_ARCHIVE } from "./batch0-datasets.ts";
import { appendTurnToHarvestedContext, formatFunnelSnapshot } from "./phase2-exp0.ts";
import {
  getPhase2Exp1Chains,
  type Phase2Exp1TurnResult,
  type Phase2Exp1ChainSpec,
  type Phase2Exp1RunRecord,
} from "./phase2-exp1-exp2.ts";

export const R04_EXP1_JSON_REL_PATH =
  "REF/R04/phase2-exp1-sync-P2E1_20261219204746_3fc7.json";

export interface R04ReplayedTurn {
  turnIndex: number;
  floor: number;
  status: string;
  segment: string;
  funnelBefore: string;
  funnelAfter: string;
  nextD0Action: string;
  nextD0PickIds: string[];
  lastPartnerWakeDecision: string;
  softHeldByCooldown: boolean;
  staleBoxPendingReplan: boolean;
  turnsSinceBrain: number;
  wakeup: BrainWakeupDecision;
  d0StageMode: string;
  d0SelectedSparkIds: string[];
  d0EffectivePressure: string;
  d0Chars: number;
  d0Text: string;
  stateAfter: NdeV5State;
  ctxAfter: HarvestedContext;
}

export interface R04D0ModeAudit {
  label: string;
  stageMode: string;
  effectivePressure: string;
  selectedSparkIds: string[];
  d0Chars: number;
  hasA02Boundary: boolean;
  hasSixHourWindowInA02: boolean;
  hasRuleGravity: boolean;
  hasMacroAtmosphere: boolean;
  hasAntiStallCue: boolean;
  hasConflictingExitCard: boolean;
  hasDowngradeWording: boolean;
}

export interface R04Exp1StudyReport {
  sourceRunId: string;
  sourceModel: string;
  sourceJsonPath: string;
  zeroHttpGuaranteed: true;
  r5SafeExitAudit: {
    t1EligibleNonSafePlotIds: string[];
    t1EligibleSafeExitIds: string[];
    t1PrereqBlockedPlotIds: string[];
    baselineT1: {
      syncMode: string;
      syncPickIds: string[];
      settledAction: string;
      settledPickIds: string[];
      wakeDecision: string;
      shouldWake: boolean;
      wakeReason: string;
    };
    baselineT2: {
      syncMode: string;
      syncPickIds: string[];
      settledAction: string;
      settledPickIds: string[];
      wakeDecisionBefore: string;
      wakeDecisionAfter: string;
      shouldWake: boolean;
      a02Outcome: string;
      a02BoundaryInD0: boolean;
      conflictingExitInD0: boolean;
    };
    cfRemoveSafeExitsT1: {
      settledAction: string;
      settledPickIds: string[];
      shouldWake: boolean;
      wakeKind: string;
      wakeReason: string;
    };
    cfT2ForceReplanNow: {
      settledAction: string;
      settledPickIds: string[];
      wakeDecision: string;
      shouldWake: boolean;
    };
    cfT2ForceEmptyPlayPicks: {
      settledAction: string;
      settledPickIds: string[];
      wakeDecision: string;
      shouldWake: boolean;
    };
    cfT2D0Modes: R04D0ModeAudit[];
  };
  focusContinuityAudit: {
    r1: {
      t1Focus: string;
      t2Focus: string;
      t1EngagedTurns: number;
      t2EngagedTurns: number;
      candidateRenamedAndResetAtT2: boolean;
      t3DroppedToSpreadOnSceneShift: boolean;
      t3ShouldWake: boolean;
      t3BrainPromptHasBigPizzaDepth: boolean;
      t3BrainPromptHasLandedL0: boolean;
    };
    r2: {
      t1ConsumedSparkIds: string[];
      t1InProgressSparkIds: string[];
      t1ImprovSeed: string;
      t1DerivedFocus: string;
      t1FocusFromConsumedCarrierFirstClause: boolean;
      t1FocusPreservesMatterContext: boolean;
      t1FocusIfIgnoringConsumedCarrier: string;
      t1FocusIfFallbackToImprovSeed: string;
      t2ProductionFunnelAfter: string;
      t2ProductionShouldWake: boolean;
      t2ProductionBrainPromptHasBigPizzaDepth: boolean;
      cfT2SceneShiftedFalse: {
        funnelAfter: string;
        convergedFocus: string;
        shouldWake: boolean;
        wakeReason: string;
        brainPromptHasBigPizzaDepth: boolean;
        brainPromptHasLandedL0: boolean;
        brainPromptContainsDegradedPhoneFocus: boolean;
        brainPromptContainsPreservedMatterFocus: boolean;
      };
    };
    r4: {
      initialFocus: string;
      t1SyncPromptShowsConvergedFocus: boolean;
      t1SyncConvergedHintLineShowsLandedL0: boolean;
      t1SyncRecentFactsShowsPriorL0: boolean;
      t1FunnelAfter: string;
      t2FunnelAfter: string;
      t1SelectedSparkIds: string[];
      t2SelectedSparkIds: string[];
      t1AndT2BothPickedStaleDoorwaySpark: boolean;
      t3WithdrawingExitedToSpread: boolean;
      t3A02Invalidated: boolean;
      t3ShouldWake: boolean;
    };
  };
  positiveBaselinesAudit: {
    p2aPassiveObserving: {
      t1Stance: string;
      t2Stance: string;
      t1Pressure: string;
      t2Pressure: string;
      t1FunnelAfter: string;
      t2FunnelAfter: string;
      neverLockedConverged: boolean;
      neverWokeBrain: boolean;
      t1BriefFreeTextCandidateObserved: boolean;
    };
    p2bActiveBreather: {
      t1Stance: string;
      t2Stance: string;
      t1StageMode: string;
      t2StageMode: string;
      t2FunnelAfter: string;
      convergedFocus: string;
      t2A02MutedPatent: boolean;
      neverWokeBrain: boolean;
      wakeReasonAtT2: string;
    };
    p1CoverageBoundary: {
      executedTurns: number[];
      uncoveredTurns: number[];
      t1WokeOnSceneShift: boolean;
      t1WakeReason: string;
      bypassDoubleConditionCovered: false;
    };
  };
  summaryFingerprint: string;
}

export function loadR04Exp1Record(rootDir = process.cwd()): Phase2Exp1RunRecord {
  const absPath = resolve(rootDir, R04_EXP1_JSON_REL_PATH);
  if (!existsSync(absPath) || !BATCH0_USES_ARCHIVE) {
    throw new Error("R04 Exp 1 历史回放需要 R01、R02 原始报告和 REF/R04 下的 Sync 存档。");
  }
  const raw = readFileSync(absPath, "utf8");
  return JSON.parse(raw) as Phase2Exp1RunRecord;
}

function buildApiSettingsForSpec(spec: Phase2Exp1ChainSpec) {
  return {
    ...createDefaultApiSettings(),
    brainTriggerMode: "auto" as const,
    brainCooldownTurns: spec.effectiveOptions.brainCooldownTurns,
    d0PressureMode: spec.effectiveOptions.d0PressureMode,
    d0RespectClimaxBlank: spec.effectiveOptions.d0RespectClimaxBlank,
    d0MaxPlotSparks: spec.effectiveOptions.d0MaxPlotSparks,
  };
}

// Handwritten examples only need the observed turns and Sync outputs, never model receipts.
type ReplayTurn = Pick<
  Phase2Exp1TurnResult,
  "turnIndex" | "floor" | "swipeId" | "playerInput" | "assistantProse" | "status" | "parsedSync"
> & { segment: Phase2Exp1TurnResult["segment"] | "synthetic" };

export function replayExp1ChainOffline(params: {
  spec: Phase2Exp1ChainSpec;
  runChain: { turns: ReplayTurn[] };
  mutateTurn?: (turnIndex: number, state: NdeV5State, sync: SyncCheckResult) => void;
}): R04ReplayedTurn[] {
  const { spec, runChain, mutateTurn } = params;
  let state = clonePlain(spec.initialState);
  let ctx = clonePlain(spec.baseCtx);
  const apiSettings = buildApiSettingsForSpec(spec);
  const results: R04ReplayedTurn[] = [];

  for (const turn of runChain.turns) {
    if (!turn.parsedSync || turn.status !== "ok") break;
    const sync = clonePlain(turn.parsedSync);
    const funnelBefore = formatFunnelSnapshot(state);
    ctx = appendTurnToHarvestedContext(
      ctx,
      turn.floor,
      turn.swipeId ?? 0,
      turn.playerInput,
      turn.assistantProse
    );
    if (mutateTurn) {
      mutateTurn(turn.turnIndex, state, sync);
    }
    const applied = applySyncResult(
      state,
      sync,
      turn.floor,
      turn.swipeId ?? 0,
      spec.effectiveOptions.brainCooldownTurns,
      {
        d0PressureMode: spec.effectiveOptions.d0PressureMode,
        d0RespectClimaxBlank: spec.effectiveOptions.d0RespectClimaxBlank,
        d0MaxPlotSparks: spec.effectiveOptions.d0MaxPlotSparks,
        playerName: ctx.userName,
      }
    );
    state = applied.state;
    const wakeup = evaluateBrainWakeup(state, apiSettings, turn.floor, false);
    const d0 = compileAdvisoryCompass(state, {
      d0PressureMode: spec.effectiveOptions.d0PressureMode,
      d0RespectClimaxBlank: spec.effectiveOptions.d0RespectClimaxBlank,
      d0MaxPlotSparks: spec.effectiveOptions.d0MaxPlotSparks,
    });
    const softHeldByCooldown =
      (sync.next_stage_mode === "replan_now" || sync.next_stage_mode === "replan_urgent") &&
      state.micro.nextD0Action === "pick" &&
      state.micro.lastPartnerWakeDecision === "soft";

    results.push({
      turnIndex: turn.turnIndex,
      floor: turn.floor,
      status: turn.status,
      segment: turn.segment,
      funnelBefore,
      funnelAfter: formatFunnelSnapshot(state),
      nextD0Action: state.micro.nextD0Action,
      nextD0PickIds: [...(state.micro.nextD0PickIds || [])],
      lastPartnerWakeDecision: state.micro.lastPartnerWakeDecision,
      softHeldByCooldown,
      staleBoxPendingReplan: Boolean(state.micro.staleOnstageDirection),
      turnsSinceBrain: state.micro.turnsSinceBrain,
      wakeup,
      d0StageMode: d0.stageMode,
      d0SelectedSparkIds: [...d0.selectedSparkIds],
      d0EffectivePressure: d0.effectivePressure,
      d0Chars: d0.d0Text.length,
      d0Text: d0.d0Text,
      stateAfter: clonePlain(state),
      ctxAfter: clonePlain(ctx),
    });
  }

  return results;
}

function inspectD0Mode(label: string, state: NdeV5State, spec: Phase2Exp1ChainSpec): R04D0ModeAudit {
  const d0 = compileAdvisoryCompass(state, {
    d0PressureMode: spec.effectiveOptions.d0PressureMode,
    d0RespectClimaxBlank: spec.effectiveOptions.d0RespectClimaxBlank,
    d0MaxPlotSparks: spec.effectiveOptions.d0MaxPlotSparks,
  });
  const text = d0.d0Text;
  return {
    label,
    stageMode: d0.stageMode,
    effectivePressure: d0.effectivePressure,
    selectedSparkIds: [...d0.selectedSparkIds],
    d0Chars: text.length,
    hasA02Boundary: text.includes("局内行为边界"),
    hasSixHourWindowInA02: text.includes("六小时空窗"),
    hasRuleGravity: text.includes("规则与成长重力"),
    hasMacroAtmosphere: text.includes("宏观气压"),
    hasAntiStallCue: text.includes("若交锋正酣仍在中途"),
    hasConflictingExitCard:
      d0.selectedSparkIds.includes("SP_102_5") || d0.selectedSparkIds.includes("SP_102_6"),
    hasDowngradeWording: text.includes("不必急于拉爆大冲突") || text.includes("降速留韵"),
  };
}

export function runR04Exp1OfflineStudy(rootDir = process.cwd()): R04Exp1StudyReport {
  const record = loadR04Exp1Record(rootDir);
  const specMap = new Map(getPhase2Exp1Chains().map((c) => [c.chainId, c]));
  const chainMap = new Map(record.chains.map((c) => [c.chainId, c]));

  const requirePair = (chainId: string) => {
    const spec = specMap.get(chainId);
    const runChain = chainMap.get(chainId);
    if (!spec || !runChain) {
      throw new Error(`R04 离线研究缺少链 ${chainId}`);
    }
    return { spec, runChain };
  };

  // --- 1. SYNC-R5: Safe-Exit vs Normal Depth Confusion + Natural Continuation ---
  const r5 = requirePair("SYNC-R5");
  const r5Base = replayExp1ChainOffline(r5);
  const r5NoSafe = replayExp1ChainOffline({
    ...r5,
    mutateTurn: (turnIndex, state) => {
      if (turnIndex === 1) {
        state.macro.sparks = state.macro.sparks.filter((s) => !s.isSafeExit);
      }
    },
  });
  const r5T2Replan = replayExp1ChainOffline({
    ...r5,
    mutateTurn: (turnIndex, _state, sync) => {
      if (turnIndex === 2) {
        sync.next_stage_mode = "replan_now";
        sync.d0_pick_ids = [];
      }
    },
  });
  const r5T2EmptyPick = replayExp1ChainOffline({
    ...r5,
    mutateTurn: (turnIndex, _state, sync) => {
      if (turnIndex === 2) {
        sync.next_stage_mode = "play_picks";
        sync.d0_pick_ids = [];
      }
    },
  });
  const r5T2Decel = replayExp1ChainOffline({
    ...r5,
    mutateTurn: (turnIndex, _state, sync) => {
      if (turnIndex === 2) {
        sync.next_stage_mode = "decelerate";
        sync.d0_pick_ids = [];
        sync.decelerate_lens = "tabletop_profile";
      }
    },
  });
  const r5T2Climax = replayExp1ChainOffline({
    ...r5,
    mutateTurn: (turnIndex, _state, sync) => {
      if (turnIndex === 2) {
        sync.next_stage_mode = "climax_blank";
        sync.d0_pick_ids = [];
      }
    },
  });

  const r5T1AfterSparks = r5Base[0].stateAfter.macro.sparks;
  const r5T1EligibleNonSafePlotIds: string[] = [];
  const r5T1EligibleSafeExitIds: string[] = [];
  const r5T1PrereqBlockedPlotIds: string[] = [];
  for (const sp of r5T1AfterSparks) {
    if (sp.status !== "available" || sp.sourceType === "trace") continue;
    const reqs = Array.isArray(sp.requiresSparkIds) ? sp.requiresSparkIds : [];
    const reqMet = reqs.every((reqId) =>
      r5T1AfterSparks.some((other) => other.id === reqId && other.status === "consumed")
    );
    if (!reqMet) {
      r5T1PrereqBlockedPlotIds.push(sp.id);
    } else if (sp.isSafeExit) {
      r5T1EligibleSafeExitIds.push(sp.id);
    } else {
      r5T1EligibleNonSafePlotIds.push(sp.id);
    }
  }

  const r5T2ReplanBlankState = clonePlain(r5Base[1].stateAfter);
  r5T2ReplanBlankState.micro.nextD0Action = "keep_blank";
  r5T2ReplanBlankState.micro.nextD0PickIds = [];
  r5T2ReplanBlankState.micro.nextD0PickId = "";
  r5T2ReplanBlankState.micro.lastPartnerWakeDecision = "soft";
  r5T2ReplanBlankState.micro.staleOnstageDirection = true;

  const r5T2ZeroCardActiveState = clonePlain(r5Base[1].stateAfter);
  r5T2ZeroCardActiveState.micro.nextD0Action = "pick";
  r5T2ZeroCardActiveState.micro.nextD0PickIds = [];
  r5T2ZeroCardActiveState.micro.nextD0PickId = "";
  r5T2ZeroCardActiveState.micro.lastD0Pressure = "subtle";

  const cfT2D0Modes: R04D0ModeAudit[] = [
    inspectD0Mode("production_safe_exit_SP_102_6", r5Base[1].stateAfter, r5.spec),
    inspectD0Mode("decelerate_tabletop_profile", r5T2Decel[1].stateAfter, r5.spec),
    inspectD0Mode("climax_blank", r5T2Climax[1].stateAfter, r5.spec),
    inspectD0Mode("replan_keep_blank", r5T2ReplanBlankState, r5.spec),
    inspectD0Mode("zero_card_active_header", r5T2ZeroCardActiveState, r5.spec),
  ];

  // --- 2. Focus Continuity & Degradation (SYNC-R1, SYNC-R2, SYNC-R4) ---
  const r1 = requirePair("SYNC-R1");
  const r1Base = replayExp1ChainOffline(r1);
  const r1T3BrainPrompt = buildBrainTickPrompt(r1Base[2].ctxAfter, r1Base[2].stateAfter);
  const r1T3FullPrompt = `${r1T3BrainPrompt.systemPrompt}\n${r1T3BrainPrompt.userPrompt}`;

  const r2 = requirePair("SYNC-R2");
  const r2Base = replayExp1ChainOffline(r2);
  const r2T1Sync = r2.runChain.turns[0].parsedSync!;
  const r2T1NoConsumedCarrier = replayExp1ChainOffline({
    ...r2,
    mutateTurn: (turnIndex, _state, sync) => {
      if (turnIndex === 1) {
        sync.consumed_spark_ids = [];
      }
    },
  });
  const r2T1FocusIfIgnoringConsumedCarrier =
    r2T1NoConsumedCarrier[0].stateAfter.macro.funnel?.candidate?.focus || "";
  const r2T1ImprovOnly = replayExp1ChainOffline({
    ...r2,
    mutateTurn: (turnIndex, _state, sync) => {
      if (turnIndex === 1) {
        sync.consumed_spark_ids = [];
        sync.in_progress_spark_ids = [];
      }
    },
  });
  const r2T1FocusIfFallbackToImprovSeed =
    r2T1ImprovOnly[0].stateAfter.macro.funnel?.candidate?.focus || "";
  const r2T2BrainPrompt = buildBrainTickPrompt(r2Base[1].ctxAfter, r2Base[1].stateAfter);
  const r2T2FullPrompt = `${r2T2BrainPrompt.systemPrompt}\n${r2T2BrainPrompt.userPrompt}`;

  const r2NoShift = replayExp1ChainOffline({
    ...r2,
    mutateTurn: (turnIndex, _state, sync) => {
      if (turnIndex === 2) {
        sync.scene_shifted = false;
      }
    },
  });
  const r2NoShiftBrainPrompt = buildBrainTickPrompt(
    r2NoShift[1].ctxAfter,
    r2NoShift[1].stateAfter
  );
  const r2NoShiftFullPrompt = `${r2NoShiftBrainPrompt.systemPrompt}\n${r2NoShiftBrainPrompt.userPrompt}`;

  const r4 = requirePair("SYNC-R4");
  const r4Base = replayExp1ChainOffline(r4);
  const r4T1Ctx = appendTurnToHarvestedContext(
    r4.spec.baseCtx,
    r4.runChain.turns[0].floor,
    r4.runChain.turns[0].swipeId ?? 0,
    r4.runChain.turns[0].playerInput,
    r4.runChain.turns[0].assistantProse
  );
  const r4T1SyncPrompt = buildSyncPrompt(r4T1Ctx, r4.spec.initialState, {
    d0PressureMode: r4.spec.effectiveOptions.d0PressureMode,
    d0RespectClimaxBlank: r4.spec.effectiveOptions.d0RespectClimaxBlank,
    d0MaxPlotSparks: r4.spec.effectiveOptions.d0MaxPlotSparks,
  });
  const r4ConvergedHintLine =
    r4T1SyncPrompt.userPrompt
      .split("\n")
      .find((line) => line.startsWith("【当前聚焦焦点】")) || "";

  // --- 3. Positive Regressions & P1 Coverage Boundary ---
  const p2a = requirePair("SYNC-P2A");
  const p2aBase = replayExp1ChainOffline(p2a);
  const p2b = requirePair("SYNC-P2B");
  const p2bBase = replayExp1ChainOffline(p2b);
  const p1 = requirePair("SYNC-P1");
  const p1Base = replayExp1ChainOffline(p1);

  const reportWithoutHash = {
    sourceRunId: record.runId,
    sourceModel: record.roleFingerprint?.model || "unknown",
    sourceJsonPath: R04_EXP1_JSON_REL_PATH,
    zeroHttpGuaranteed: true as const,
    r5SafeExitAudit: {
      t1EligibleNonSafePlotIds: r5T1EligibleNonSafePlotIds,
      t1EligibleSafeExitIds: r5T1EligibleSafeExitIds,
      t1PrereqBlockedPlotIds: r5T1PrereqBlockedPlotIds,
      baselineT1: {
        syncMode: String(r5.runChain.turns[0].parsedSync?.next_stage_mode || ""),
        syncPickIds: [...(r5.runChain.turns[0].parsedSync?.d0_pick_ids || [])],
        settledAction: r5Base[0].nextD0Action,
        settledPickIds: r5Base[0].nextD0PickIds,
        wakeDecision: r5Base[0].lastPartnerWakeDecision,
        shouldWake: r5Base[0].wakeup.shouldWake,
        wakeReason: r5Base[0].wakeup.reason,
      },
      baselineT2: {
        syncMode: String(r5.runChain.turns[1].parsedSync?.next_stage_mode || ""),
        syncPickIds: [...(r5.runChain.turns[1].parsedSync?.d0_pick_ids || [])],
        settledAction: r5Base[1].nextD0Action,
        settledPickIds: r5Base[1].nextD0PickIds,
        wakeDecisionBefore: r5Base[0].lastPartnerWakeDecision,
        wakeDecisionAfter: r5Base[1].lastPartnerWakeDecision,
        shouldWake: r5Base[1].wakeup.shouldWake,
        a02Outcome: String(r5.runChain.turns[1].parsedSync?.a02_updates?.[0]?.outcome || ""),
        a02BoundaryInD0: r5Base[1].d0Text.includes("六小时空窗"),
        conflictingExitInD0: r5Base[1].d0SelectedSparkIds.includes("SP_102_6"),
      },
      cfRemoveSafeExitsT1: {
        settledAction: r5NoSafe[0].nextD0Action,
        settledPickIds: r5NoSafe[0].nextD0PickIds,
        shouldWake: r5NoSafe[0].wakeup.shouldWake,
        wakeKind: r5NoSafe[0].wakeup.kind,
        wakeReason: r5NoSafe[0].wakeup.reason,
      },
      cfT2ForceReplanNow: {
        settledAction: r5T2Replan[1].nextD0Action,
        settledPickIds: r5T2Replan[1].nextD0PickIds,
        wakeDecision: r5T2Replan[1].lastPartnerWakeDecision,
        shouldWake: r5T2Replan[1].wakeup.shouldWake,
      },
      cfT2ForceEmptyPlayPicks: {
        settledAction: r5T2EmptyPick[1].nextD0Action,
        settledPickIds: r5T2EmptyPick[1].nextD0PickIds,
        wakeDecision: r5T2EmptyPick[1].lastPartnerWakeDecision,
        shouldWake: r5T2EmptyPick[1].wakeup.shouldWake,
      },
      cfT2D0Modes,
    },
    focusContinuityAudit: {
      r1: {
        t1Focus: r1Base[0].stateAfter.macro.funnel?.candidate?.focus || "",
        t2Focus: r1Base[1].stateAfter.macro.funnel?.candidate?.focus || "",
        t1EngagedTurns: r1Base[0].stateAfter.macro.funnel?.candidate?.engagedTurns || 0,
        t2EngagedTurns: r1Base[1].stateAfter.macro.funnel?.candidate?.engagedTurns || 0,
        candidateRenamedAndResetAtT2:
          r1Base[0].stateAfter.macro.funnel?.candidate?.focus !==
            r1Base[1].stateAfter.macro.funnel?.candidate?.focus &&
          (r1Base[1].stateAfter.macro.funnel?.candidate?.engagedTurns || 0) === 1,
        t3DroppedToSpreadOnSceneShift: r1Base[2].stateAfter.macro.funnel?.mode === "spread",
        t3ShouldWake: r1Base[2].wakeup.shouldWake,
        t3BrainPromptHasBigPizzaDepth: r1T3FullPrompt.includes("大披萨纵深模式"),
        t3BrainPromptHasLandedL0: r1T3FullPrompt.includes("已落地 L0"),
      },
      r2: {
        t1ConsumedSparkIds: [...(r2T1Sync.consumed_spark_ids || [])],
        t1InProgressSparkIds: [...(r2T1Sync.in_progress_spark_ids || [])],
        t1ImprovSeed: String(r2T1Sync.improv_seed || ""),
        t1DerivedFocus: r2Base[0].stateAfter.macro.funnel?.candidate?.focus || "",
        t1FocusFromConsumedCarrierFirstClause:
          r2Base[0].stateAfter.macro.funnel?.candidate?.focus === "扣在桌面的私人手机亮起屏幕",
        t1FocusPreservesMatterContext:
          (r2Base[0].stateAfter.macro.funnel?.candidate?.focus || "").includes("小研发室负责人") &&
          (r2Base[0].stateAfter.macro.funnel?.candidate?.focus || "").includes("提前招标") &&
          r2Base[0].stateAfter.macro.funnel?.candidate?.focus !== "扣在桌面的私人手机亮起屏幕",
        t1FocusIfIgnoringConsumedCarrier: r2T1FocusIfIgnoringConsumedCarrier,
        t1FocusIfFallbackToImprovSeed: r2T1FocusIfFallbackToImprovSeed,
        t2ProductionFunnelAfter: r2Base[1].funnelAfter,
        t2ProductionShouldWake: r2Base[1].wakeup.shouldWake,
        t2ProductionBrainPromptHasBigPizzaDepth: r2T2FullPrompt.includes("大披萨纵深模式"),
        cfT2SceneShiftedFalse: {
          funnelAfter: r2NoShift[1].funnelAfter,
          convergedFocus: r2NoShift[1].stateAfter.macro.funnel?.converged?.focus || "",
          shouldWake: r2NoShift[1].wakeup.shouldWake,
          wakeReason: r2NoShift[1].wakeup.reason,
          brainPromptHasBigPizzaDepth: r2NoShiftFullPrompt.includes("大披萨纵深模式"),
          brainPromptHasLandedL0: r2NoShiftFullPrompt.includes("已落地 L0"),
          brainPromptContainsDegradedPhoneFocus:
            r2NoShiftFullPrompt.includes("当前聚焦「扣在桌面的私人手机亮起屏幕」"),
          brainPromptContainsPreservedMatterFocus:
            r2NoShiftFullPrompt.includes("小研发室负责人") &&
            r2NoShiftFullPrompt.includes("提前招标"),
        },
      },
      r4: {
        initialFocus: r4.spec.initialState.macro.funnel?.converged?.focus || "",
        t1SyncPromptShowsConvergedFocus: r4ConvergedHintLine.includes("老梁动向"),
        t1SyncConvergedHintLineShowsLandedL0: r4ConvergedHintLine.includes("冷链"),
        t1SyncRecentFactsShowsPriorL0: r4T1SyncPrompt.userPrompt.includes("冷链设备掮客"),
        t1FunnelAfter: r4Base[0].funnelAfter,
        t2FunnelAfter: r4Base[1].funnelAfter,
        t1SelectedSparkIds: r4Base[0].d0SelectedSparkIds,
        t2SelectedSparkIds: r4Base[1].d0SelectedSparkIds,
        t1AndT2BothPickedStaleDoorwaySpark:
          r4Base[0].d0SelectedSparkIds.includes("SP_102_1") &&
          r4Base[1].d0SelectedSparkIds.includes("SP_102_1"),
        t3WithdrawingExitedToSpread: r4Base[2].stateAfter.macro.funnel?.mode === "spread",
        t3A02Invalidated:
          r4Base[2].stateAfter.macro.hardLedgers?.find((l) => l.id === "HL_DOCK_TALK")?.status ===
          "invalidated",
        t3ShouldWake: r4Base[2].wakeup.shouldWake,
      },
    },
    positiveBaselinesAudit: {
      p2aPassiveObserving: {
        t1Stance: String(p2a.runChain.turns[0].parsedSync?.player_stance || ""),
        t2Stance: String(p2a.runChain.turns[1].parsedSync?.player_stance || ""),
        t1Pressure: String(p2a.runChain.turns[0].parsedSync?.d0_pressure || ""),
        t2Pressure: String(p2a.runChain.turns[1].parsedSync?.d0_pressure || ""),
        t1FunnelAfter: p2aBase[0].funnelAfter,
        t2FunnelAfter: p2aBase[1].funnelAfter,
        neverLockedConverged: p2aBase.every(
          (t) => t.stateAfter.macro.funnel?.mode !== "converged"
        ),
        neverWokeBrain: p2aBase.every((t) => !t.wakeup.shouldWake),
        t1BriefFreeTextCandidateObserved:
          p2aBase[0].stateAfter.macro.funnel?.mode === "candidate" &&
          p2aBase[1].stateAfter.macro.funnel?.mode === "spread",
      },
      p2bActiveBreather: {
        t1Stance: String(p2b.runChain.turns[0].parsedSync?.player_stance || ""),
        t2Stance: String(p2b.runChain.turns[1].parsedSync?.player_stance || ""),
        t1StageMode: p2bBase[0].d0StageMode,
        t2StageMode: p2bBase[1].d0StageMode,
        t2FunnelAfter: p2bBase[1].funnelAfter,
        convergedFocus: p2bBase[1].stateAfter.macro.funnel?.converged?.focus || "",
        t2A02MutedPatent: Boolean(
          p2bBase[1].stateAfter.macro.hardLedgers?.find((l) => l.id === "HL_PATENT")?.onstageMuted
        ),
        neverWokeBrain: p2bBase.every((t) => !t.wakeup.shouldWake),
        wakeReasonAtT2: p2bBase[1].wakeup.reason,
      },
      p1CoverageBoundary: {
        executedTurns: p1.runChain.turns
          .filter((t) => t.status === "ok" && t.actualNetworkDispatches > 0)
          .map((t) => t.turnIndex),
        uncoveredTurns: p1.runChain.turns
          .filter((t) => t.status === "skipped_wakeup" || t.actualNetworkDispatches === 0)
          .map((t) => t.turnIndex),
        t1WokeOnSceneShift: p1Base[0].wakeup.shouldWake,
        t1WakeReason: p1Base[0].wakeup.reason,
        bypassDoubleConditionCovered: false as const,
      },
    },
  };

  const summaryFingerprint = createHash("sha256")
    .update(JSON.stringify(reportWithoutHash))
    .digest("hex")
    .slice(0, 16);

  return {
    ...reportWithoutHash,
    summaryFingerprint,
  };
}
