import * as base from "../nde-v5/state";
import { clonePlain } from "../nde-v5/state";
import { isSparkBoundToFocus } from "./funnel";
import type { FloorCheckpoint, MacroBoard, MicroLedger, NdeV5State, SparkItem } from "./types";

export {
  clonePlain, buildTraceProseProvenance, formatPlantedTraceProvenanceBadge,
  computeDirectivesSig, createDefaultApiSettings, createDefaultUiConfig,
  createDefaultNarrativeProfile, createDefaultRhythmProfile,
  deriveChatSessionId, formatNarrativeProfileSummary, formatRhythmProfileSummary,
  hasActiveNarrativeModules, hasCustomRhythmProfile, isCompatibleLegacyBindingKey,
  isDirectiveFreezeBlankReason, matchesBindingKeyOrLegacy, normalizeVolumeTitle,
  sanitizeD0MaxPlotSparks, sanitizeD0PressureMode, sanitizeNarrativeProfile, sanitizeRhythmProfile,
  DECELERATE_LENS_LABELS, DECELERATE_LENS_PLAY_LABELS, LONG_ARC_PACE_LABELS,
  NARRATIVE_FOCUS_LABELS, NARRATIVE_TONE_LABELS, SCENE_PACE_LABELS, TURN_BEAT_LENGTH_LABELS,
  type ActiveSwipeMismatchInfo, type ActiveSwipeIdentitySource, type BrainWakeupDecision,
  type BrainWakeupOptions,
} from "../nde-v5/state";
export { sanitizeHardLedgers } from "./a02";

declare const __NDE_BUILD_VERSION__: string | undefined;
export const NDE_DISPLAY_VERSION =
  typeof __NDE_BUILD_VERSION__ === "string" && __NDE_BUILD_VERSION__.trim()
    ? __NDE_BUILD_VERSION__.trim()
    : "5.4.0";

// Reuse the checkpoint, profile, manual controls and usage helpers. They
// either leave the new code opaque or compare against their own enum value.
// No legacy state machine, parser or wakeup decision runs through this gate.
export const createDefaultState: (key?: string) => NdeV5State = base.createDefaultState;
export const createDefaultMicroLedger: () => MicroLedger = base.createDefaultMicroLedger;
export const createDefaultMacroBoard: () => MacroBoard = base.createDefaultMacroBoard;
type Rest<F> = F extends (head: infer _H, ...args: infer A) => unknown ? A : never;
type Update<F> = (state: NdeV5State, ...args: Rest<F>) => NdeV5State;
export const adoptDirectedDraftState = base.adoptDirectedDraftState as Update<typeof base.adoptDirectedDraftState>;
export const pauseDirectedState = base.pauseDirectedState as Update<typeof base.pauseDirectedState>;
export const abortDirectedState = base.abortDirectedState as Update<typeof base.abortDirectedState>;
export const editDirectedBeatsState = base.editDirectedBeatsState as Update<typeof base.editDirectedBeatsState>;
export const resumeDirectedState = base.resumeDirectedState as Update<typeof base.resumeDirectedState>;
export const saveFloorCheckpoint = base.saveFloorCheckpoint as Update<typeof base.saveFloorCheckpoint>;
export const buildSlimBackupState = base.buildSlimBackupState as Update<typeof base.buildSlimBackupState>;
export const incrementShownSparks = base.incrementShownSparks as Update<typeof base.incrementShownSparks>;
export const recordApiUsage = base.recordApiUsage as Update<typeof base.recordApiUsage>;
export const checkCircuitBreaker = base.checkCircuitBreaker as (
  state: NdeV5State, ...args: Rest<typeof base.checkCircuitBreaker>
) => ReturnType<typeof base.checkCircuitBreaker>;
export const hasUnappliedDirectiveChange = base.hasUnappliedDirectiveChange as (
  state: NdeV5State | null | undefined, ...args: Rest<typeof base.hasUnappliedDirectiveChange>
) => ReturnType<typeof base.hasUnappliedDirectiveChange>;
const detectSavedSwipeMismatch = base.detectActiveSwipeMismatch as (
  state: Pick<NdeV5State, "macro" | "micro" | "checkpoints">, ...args: Rest<typeof base.detectActiveSwipeMismatch>
) => ReturnType<typeof base.detectActiveSwipeMismatch>;
export const detectActiveSwipeMismatch: typeof detectSavedSwipeMismatch = (state, last, swipe, floor, options) => {
  // A hidden, settled reply owns its swipe ID. For the earlier visible
  // reply, let the existing detector use that floor's ledger or checkpoint.
  if (floor !== undefined && floor < state.micro.lastSyncedFloor && state.micro.lastSyncedFloor <= last) {
    state = { ...state, micro: { ...state.micro, activeSwipeFloor: undefined } };
  }
  return detectSavedSwipeMismatch(state, last, swipe, floor, options);
};
export const selectBestLoadedStateCandidate = base.selectBestLoadedStateCandidate as (params: {
  metaCand: Partial<NdeV5State> | null | undefined;
  extCand: Partial<NdeV5State> | null | undefined;
  localCand: Partial<NdeV5State> | null | undefined;
  bindingKey: string;
  legacyBindingKeys?: string[];
}) => Partial<NdeV5State> | null;

type D0ReasonFields = Pick<MicroLedger, "nextD0Action" | "nextD0Reason" | "nextD0ReasonCode">;
export const isManualBlankReason = base.isManualBlankReason as (micro: D0ReasonFields) => boolean;
export const isManualPickReason = base.isManualPickReason as (micro: D0ReasonFields) => boolean;
export const isDirectiveFreezeBlank = base.isDirectiveFreezeBlank as (micro: D0ReasonFields) => boolean;
export const isCooldownReserveHold = base.isCooldownReserveHold as (micro: D0ReasonFields) => boolean;
export const isUnreviewedUnlockHold = base.isUnreviewedUnlockHold as (micro: D0ReasonFields) => boolean;

export function isLiveSceneContinue(micro?: D0ReasonFields | null): boolean {
  return micro?.nextD0Action === "keep_blank" && micro.nextD0ReasonCode === "live_scene_continue";
}

// Keep operational buffers bounded. An arbitrary maximum on a plan, clock
// or available plot would drop independently valid story material.
export const SLOT_CAPS = {
  MAX_AVAILABLE_TRACE_SPARKS: 1,
  MAX_TENSION_HISTORY: 8,
  MAX_RECENT_FACTS: 48,
  MAX_CHECKPOINTS: 20,
  MAX_DEBUG_LOGS: 16,
  MAX_D0_AUDIT_ENTRIES: 32,
  MAX_WRITERS_MESSAGES: 24,
  MAX_REJECTED_DRAFTS: 6,
  BLUEPRINT_MAX_LIFESPAN: 12,
  MAX_PLANTED_TRACES: 32,
} as const;

export function enforceSlotCaps(macro: MacroBoard): MacroBoard {
  const next = clonePlain(macro);

  const activeThreads = next.threads.filter((t) => t.status === "active");
  const dormantThreads = next.threads.filter((t) => t.status === "dormant");
  next.threads = [...activeThreads, ...dormantThreads];
  next.seeds = next.seeds.filter((s) => s.stage !== "retired" && s.stage !== "anchored");
  next.clocks = next.clocks.filter(c => c.status === "ticking" || c.status === "ready" || c.status === "dormant");

  const rank: Record<SparkItem["urgency"], number> = { ready: 3, brewing: 2, casual: 1 };
  const availablePlots = next.sparks
    .filter((s) => s.status === "available" && s.sourceType !== "trace")
    .sort((a, b) => rank[b.urgency] - rank[a.urgency] || b.createdFloor - a.createdFloor);
  const availableTraces = next.sparks
    .filter((s) => s.status === "available" && s.sourceType === "trace")
    .sort((a, b) => b.createdFloor - a.createdFloor)
    .slice(0, SLOT_CAPS.MAX_AVAILABLE_TRACE_SPARKS);
  const available = [...availablePlots, ...availableTraces];
  const availableIdLower = new Set(
    available.map((s) => s.id.trim().toLowerCase()).filter(Boolean)
  );

  // Collect explicit prerequisite IDs referenced by surviving available sparks so expiring,
  // cooling, or slot-cap-evicting an unconsumed prerequisite never deletes its unmet record
  // and silently falsely unlocks a dependent spark.
  const referencedReqIds = new Set<string>();
  for (const s of available) {
    if (!Array.isArray(s.requiresSparkIds)) continue;
    const selfId = s.id.trim().toLowerCase();
    for (const reqId of s.requiresSparkIds) {
      const cleanReq = String(reqId || "").trim().toLowerCase();
      if (cleanReq && cleanReq !== selfId) {
        referencedReqIds.add(cleanReq);
      }
    }
  }

  const expiredTraces = next.sparks
    .filter((s) => s.sourceType === "trace" && s.status === "expired")
    .slice(-1);
  const expiredTraceIdLower = new Set(
    expiredTraces.map((s) => s.id.trim().toLowerCase()).filter(Boolean)
  );

  const allConsumed = next.sparks
    .filter((s) => s.status === "consumed")
    .sort((a, b) => (b.createdFloor || 0) - (a.createdFloor || 0));
  const consumedRecent = allConsumed.slice(0, 6);
  const consumedIdLower = new Set(
    consumedRecent.map((s) => s.id.trim().toLowerCase()).filter(Boolean)
  );
  const referencedExtraConsumed = allConsumed.slice(6).filter((s) => {
    const low = s.id.trim().toLowerCase();
    return Boolean(low && referencedReqIds.has(low) && !consumedIdLower.has(low) && !availableIdLower.has(low));
  });
  for (const s of referencedExtraConsumed) {
    const low = s.id.trim().toLowerCase();
    if (low) consumedIdLower.add(low);
  }

  // Retain unmet prerequisite tombstones (`expired` or `cold`)
  // strictly for IDs still referenced by surviving available sparks (garbage-collected once unreferenced).
  const retainedUnmetTombstones: SparkItem[] = [];
  const seenIds = new Set<string>([
    ...availableIdLower,
    ...expiredTraceIdLower,
    ...consumedIdLower,
  ]);
  for (const s of next.sparks) {
    if (s.status !== "expired" && s.status !== "cold") continue;
    const low = s.id.trim().toLowerCase();
    if (!low || !referencedReqIds.has(low) || seenIds.has(low)) continue;
    seenIds.add(low);
    retainedUnmetTombstones.push(s);
  }
  next.sparks = [
    ...available,
    ...expiredTraces,
    ...consumedRecent,
    ...referencedExtraConsumed,
    ...retainedUnmetTombstones,
  ];

  // Carry retired but reviewable stances to Brain, never back to D0.
  const kept = new Set(next.sparks.map(s => s.id));
  for (const sp of macro.sparks) {
    if (Number.isSafeInteger(sp.reviewFromFloor) && !kept.has(sp.id) &&
        !sp.blockedLeak && (sp.status === "consumed" || sp.status === "expired")) {
      next.sparks.push({ ...sp });
      kept.add(sp.id);
    }
  }
  return next;
}

export function retireExitedFocusSparks(
  next: NdeV5State,
  exitedFocus: string,
  exitedEntities: string[],
  blankReason: string,
  byTag = false
): void {
  const retiredFocusIds = new Set<string>();
  for (const sp of next.macro.sparks) {
    if (sp.status !== "available") continue;
    if (byTag ? sp.focusTag === exitedFocus && !sp.isSafeExit && sp.sourceType !== "trace" : isSparkBoundToFocus(sp, exitedFocus, exitedEntities)) {
      sp.status = "expired";
      retiredFocusIds.add(sp.id);
    }
  }
  if (retiredFocusIds.size > 0 && Array.isArray(next.micro.nextD0PickIds)) {
    const keptPicks = next.micro.nextD0PickIds.filter((id) => !retiredFocusIds.has(id));
    next.micro.nextD0PickIds = keptPicks;
    next.micro.nextD0PickId = keptPicks[0] || "";
    if (next.micro.nextD0Action === "pick" && keptPicks.length === 0) {
      next.micro.nextD0Action = "keep_blank";
      next.micro.nextD0Reason = blankReason;
      next.micro.nextD0ReasonCode = "focus_exit_blank";
    }
  }
}

export { applySyncResult } from "./settlement";
export { evaluateBrainWakeup } from "./schedule";

export function resolveCheckpointVault(state: NdeV5State, cp: FloorCheckpoint | undefined): string {
  if (typeof cp?.macro?.backstageVault === "string" && cp.macro.backstageVault.length > 0) {
    return cp.macro.backstageVault;
  }
  const ref = cp?.macro?.backstageVaultRef;
  if (typeof ref === "string" && ref && state?.cpVaults && typeof state.cpVaults[ref] === "string") {
    return state.cpVaults[ref];
  }
  return "";
}

export { mergeBrainPayload, recordRejectedDraft, type MergeBrainOutcome } from "./plans";
export { rollbackToFloor, reconcileLoadedChatState, type ReconcileLoadedResult } from "./persistence";
export { buildDiagnosticReportMarkdown } from "./report";

type Profile<F> = (state?: Partial<NdeV5State> | null, ...args: Rest<F>) => F extends (...args: never[]) => infer R ? R : never;
export const resolveEffectiveNarrativeProfile = base.resolveEffectiveNarrativeProfile as Profile<typeof base.resolveEffectiveNarrativeProfile>;
export const resolveEffectiveRhythmProfile = base.resolveEffectiveRhythmProfile as Profile<typeof base.resolveEffectiveRhythmProfile>;
export const resolveEffectiveD0PressureMode = base.resolveEffectiveD0PressureMode as Profile<typeof base.resolveEffectiveD0PressureMode>;
