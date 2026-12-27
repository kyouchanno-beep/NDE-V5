import type { D0PressureMode, FloorCheckpoint, MacroBoard, NdeV5State } from "./types";
import {
  clonePlain, computeDirectivesSig, createDefaultState, createDefaultMacroBoard, createDefaultMicroLedger,
  deriveChatSessionId, detectActiveSwipeMismatch, isCompatibleLegacyBindingKey, normalizeVolumeTitle,
  resolveCheckpointVault, sanitizeNarrativeProfile, sanitizeRhythmProfile, saveFloorCheckpoint,
} from "./state";
import {
  computeBranchSig, computeClockTickKey, createDefaultSessionMeta, migrateV531StateFields, pruneClockTickedKeysAboveFloor,
  rebindClockTickedKeys,
} from "./ledger";
import { migrateV532StateFields, migrateV533StateFields } from "./funnel";

// A checkpoint belongs to the floor it can actually restore. Both the
// load and rollback paths must run the same migrations for the active
// swipe, including choice origins, scope and reviewed continuity.
function fitsCheckpoint(
  state: Pick<NdeV5State, "micro" | "macro">,
  floor: number
): boolean {
  return (state.micro?.lastSyncedFloor ?? -1) <= floor &&
    (state.macro?.lastBrainFloor ?? -1) <= floor &&
    (state.macro?.initializedAtFloor ?? -1) <= floor;
}

function gcCheckpointVaults(state: NdeV5State): void {
  const cps = Array.isArray(state?.checkpoints) ? state.checkpoints : [];
  const oldPool = state?.cpVaults && typeof state.cpVaults === "object" ? state.cpVaults : {};
  const nextPool: Record<string, string> = {};
  for (const cp of cps) {
    const ref = cp?.macro?.backstageVaultRef;
    if (typeof ref === "string" && ref && typeof oldPool[ref] === "string") {
      nextPool[ref] = oldPool[ref];
    }
  }
  state.cpVaults = nextPool;
}

// ST 1.20.1 has already spliced swipes, but mes may still show the deleted
// edition. Resolve the survivor on the old timeline before reusing any ID.
export function deleteTailSwipe(
  state: NdeV5State, floor: number, removed: number, selected: number, rejecting: boolean
) {
  const old = selected < removed ? selected : selected + 1;
  const samePage = state.micro.activeSwipeFloor === floor && state.micro.activeSwipeId === old &&
    state.micro.unverifiedSwipeFloor !== floor && fitsCheckpoint(state, floor);
  const hasPoint = state.checkpoints.some(cp => cp.floor === floor && fitsCheckpoint(cp, floor));
  // Preserve live Continue state. A replan that is being aborted has a
  // temporarily stripped board, so restore its committed snapshot instead.
  const next = samePage && !(rejecting && old !== selected) ? clonePlain(state) :
    rollbackToFloor(state, hasPoint ? floor : floor - 1, old, floor).state;
  const chatBindingKey = state.chatBindingKey;

  function shift({ macro, micro }: Pick<NdeV5State, "macro" | "micro">, from: number) {
    if (from <= removed) return;
    const to = from - 1;
    // Keep the actual settlement's prose suffix, even during Continue.
    // An unrecognized signature must never acquire fresh evidence here.
    const prior = computeBranchSig({ chatBindingKey, floor, swipeId: from });
    const after = computeBranchSig({ chatBindingKey, floor, swipeId: to });
    const moveSignature = (sig?: string) => typeof sig === "string" && (sig === prior || sig.startsWith(prior + "_"))
      ? after + sig.slice(prior.length) : sig;
    function move(ref: { floor: number; swipeId?: number; branchSig?: string }) {
      if (ref.floor !== floor || ref.swipeId !== from) return;
      ref.swipeId = to;
      if (ref.branchSig) ref.branchSig = moveSignature(ref.branchSig);
    }
    if (micro.activeSwipeFloor === floor && micro.activeSwipeId === from) micro.activeSwipeId = to;
    if (micro.lastSyncedFloor === floor) micro.lastBranchSig = moveSignature(micro.lastBranchSig);
    micro.recentFacts?.forEach(move);
    macro.dormantFacts?.forEach(move);
    for (const trace of macro.plantedTraces ?? []) {
      move(trace);
      trace.proseRefs?.forEach(move);
    }
    for (const clock of macro.clocks ?? []) {
      if (clock.lastTickedFloor === floor && clock.lastTickedSwipeId === from) clock.lastTickedSwipeId = to;
    }
    const keys = micro.clockTickedKeys;
    const key = computeClockTickKey(chatBindingKey, floor, from);
    if (keys?.[key]) {
      keys[computeClockTickKey(chatBindingKey, floor, to)] = keys[key];
      delete keys[key];
    }
  }

  shift(next, old);
  next.checkpoints = next.checkpoints.filter(cp => cp.floor !== floor || cp.swipeId !== removed);
  for (const cp of next.checkpoints) {
    if (cp.floor !== floor || cp.swipeId <= removed) continue;
    shift(cp, cp.swipeId);
    cp.swipeId--;
  }
  gcCheckpointVaults(next);
  return { state: next, movedFrom: samePage ? old : undefined };
}

export function rollbackToFloor(
  state: NdeV5State,
  maxValidFloor: number,
  preferredSwipeId?: number,
  preferredSwipeFloor?: number
): { state: NdeV5State; rolledBack: boolean; restoredFloor: number } {
  const next = clonePlain(state);
  // Dual-Timeline Preservation: Session-Scoped feedback metadata MUST survive Timeline-Scoped rollback.
  const preservedSessionMeta = state.sessionMeta
    ? clonePlain(state.sessionMeta)
    : createDefaultSessionMeta();
  const prevLiveNotes = typeof state.macro?.latestBrainNotes === "string" ? state.macro.latestBrainNotes : "";
  const prevLastBrainFloor = state.macro?.lastBrainFloor;
  const prevBackstageVault = typeof state.macro?.backstageVault === "string" ? state.macro.backstageVault : "";
  const rawCheckpoints = Array.isArray(next.checkpoints) ? next.checkpoints : [];
  const valid = rawCheckpoints.filter((c) => c.floor <= maxValidFloor && fitsCheckpoint(c, c.floor));
  const prunedFutureCps = valid.length !== rawCheckpoints.length;
  if (maxValidFloor >= 0) {
    next.debugLogs = (next.debugLogs || []).filter(
      (lg) => typeof lg.floor !== "number" || lg.floor <= maxValidFloor
    );
    next.d0AuditTrail = (next.d0AuditTrail || []).filter(
      (entry) => typeof entry.floor !== "number" || entry.floor <= maxValidFloor
    );
  }
  const maxRecordedFloor = Math.max(
    next.macro.initializedAtFloor,
    next.macro.lastBrainFloor,
    next.micro.lastSyncedFloor
  );
  if (!valid.length) {
    // If deleted/branched back before any valid checkpoint and recorded state is ahead, reset cleanly
    if (
      (next.macro.initialized && maxRecordedFloor > maxValidFloor) ||
      next.micro.lastSyncedFloor > maxValidFloor
    ) {
      next.macro = createDefaultMacroBoard();
      next.micro = createDefaultMicroLedger();
      next.sessionMeta = preservedSessionMeta;
      next.checkpoints = [];
      next.cpVaults = {};
      return { state: next, rolledBack: true, restoredFloor: -1 };
    }
    if (prunedFutureCps) {
      next.micro.clockTickedKeys = pruneClockTickedKeysAboveFloor(
        next.micro.clockTickedKeys,
        maxValidFloor
      );
      next.sessionMeta = preservedSessionMeta;
      next.checkpoints = [];
      next.cpVaults = {};
      return { state: next, rolledBack: true, restoredFloor: next.micro.lastSyncedFloor };
    }
    next.micro.clockTickedKeys = pruneClockTickedKeysAboveFloor(
      next.micro.clockTickedKeys,
      maxValidFloor
    );
    next.sessionMeta = preservedSessionMeta;
    return { state: next, rolledBack: false, restoredFloor: next.micro.lastSyncedFloor };
  }

  let target: FloorCheckpoint | undefined;
  let keptCheckpoints = valid;
  const matchFloor = typeof preferredSwipeFloor === "number" ? preferredSwipeFloor : maxValidFloor;
  if (typeof preferredSwipeId === "number") {
    const hasMatchFloorCp = valid.some((c) => c.floor === matchFloor);
    if (hasMatchFloorCp) {
      target = valid
        .slice()
        .reverse()
        .find((c) => c.floor === matchFloor && c.swipeId === preferredSwipeId);
      if (target) {
        const maxSameSavedAt = valid.reduce(
          (mx, c) => (c.floor === matchFloor ? Math.max(mx, c.savedAt || 0) : mx),
          0
        );
        target.savedAt = Math.max(Date.now(), maxSameSavedAt + 1);
        keptCheckpoints = valid
          .slice()
          .sort((a, b) => a.floor - b.floor || (a.savedAt || 0) - (b.savedAt || 0));
      } else {
        // Swiped to a brand-new swipeId on matchFloor: NEVER reuse the discarded swipe's checkpoint!
        // Roll back cleanly to the latest checkpoint from a strictly earlier floor (< matchFloor),
        // while keeping existing swipe checkpoints on matchFloor so swiping back restores them instantly.
        const earlier = valid.filter((c) => c.floor < matchFloor);
        if (earlier.length > 0) {
          target = earlier[earlier.length - 1];
          keptCheckpoints = valid;
        } else {
          next.macro = createDefaultMacroBoard();
          next.micro = createDefaultMicroLedger();
          next.sessionMeta = preservedSessionMeta;
          next.checkpoints = valid;
          gcCheckpointVaults(next);
          return { state: next, rolledBack: true, restoredFloor: -1 };
        }
      }
    }
  }
  if (!target) {
    target = valid[valid.length - 1];
  }

  const restoredMacro: MacroBoard = {
    ...createDefaultMacroBoard(),
    ...clonePlain(target.macro),
  };
  restoredMacro.backstageVault = resolveCheckpointVault(next, target);
  delete restoredMacro.backstageVaultRef;
  // Full notes are deliberately absent from checkpoints. Two different
  // drafts at the same floor may share a vault but have different directions.
  // Rewinding across later turns can also reach an unambiguous shared
  // ancestor. A sibling at the draft floor makes that inference unsafe.
  const { floor: restoredFloor, swipeId: restoredSwipe } = target;
  const activeFloor = state.micro.activeSwipeFloor;
  const sameEdition = activeFloor === restoredFloor
    ? state.micro.activeSwipeId === restoredSwipe
    : typeof activeFloor === "number" && activeFloor > restoredFloor &&
      !valid.some(cp => cp.floor === restoredFloor && cp.swipeId !== restoredSwipe);
  if (
    !restoredMacro.latestBrainNotes &&
    prevLiveNotes &&
    restoredMacro.lastBrainFloor === prevLastBrainFloor &&
    (restoredMacro.lastBrainFloor !== restoredFloor ||
      (sameEdition && restoredMacro.backstageVault === prevBackstageVault))
  ) {
    restoredMacro.latestBrainNotes = prevLiveNotes;
  }
  if (restoredMacro.arcWave && typeof restoredMacro.arcWave.volumeTitle === "string") {
    restoredMacro.arcWave = {
      ...restoredMacro.arcWave,
      volumeTitle: normalizeVolumeTitle(restoredMacro.arcWave.volumeTitle),
    };
  }
  migrateLegacyAmbientTrace(restoredMacro);
  if (Array.isArray(restoredMacro.plantedTraces)) {
    restoredMacro.plantedTraces = restoredMacro.plantedTraces.filter((p) => {
      if (!p || typeof p.floor !== "number" || p.floor > maxValidFloor) return false;
      if (typeof preferredSwipeId === "number" && p.floor === matchFloor && p.swipeId !== preferredSwipeId) {
        return false;
      }
      if (Array.isArray(p.sourceFloors) && p.sourceFloors.some((sf) => sf > maxValidFloor)) {
        return false;
      }
      if (Array.isArray(p.proseRefs)) {
        for (const ref of p.proseRefs) {
          if (!ref || typeof ref.floor !== "number" || ref.floor > maxValidFloor) return false;
          if (typeof preferredSwipeId === "number" && ref.floor === matchFloor && ref.swipeId !== preferredSwipeId) {
            return false;
          }
        }
      }
      return true;
    });
  }
  next.macro = restoredMacro;
  next.micro = {
    ...createDefaultMicroLedger(),
    ...clonePlain(target.micro),
  };
  next.sessionMeta = preservedSessionMeta;
  next.checkpoints = keptCheckpoints;

  // Ensure restoring a legacy V5.2.7/V5.2.8/V5.3.2 checkpoint never regresses schema fields or recentFacts format
  let healed = migrateV531StateFields(next).state;
  healed = migrateV532StateFields(healed).state;
  healed = migrateV533StateFields(healed).state;
  healed.micro.clockTickedKeys = pruneClockTickedKeysAboveFloor(
    healed.micro.clockTickedKeys,
    Math.min(maxValidFloor, target.floor)
  );
  healed.micro.activeSwipeFloor = target.floor;
  healed.micro.activeSwipeId = typeof target.swipeId === "number" ? target.swipeId : 0;
  delete healed.micro.unverifiedSwipeFloor;
  healed.sessionMeta = preservedSessionMeta;
  healed.checkpoints = keptCheckpoints;
  gcCheckpointVaults(healed);
  return { state: healed, rolledBack: true, restoredFloor: target.floor };
}

function migrateLegacyAmbientTrace(macro: MacroBoard): void {
  if (
    macro.ambientTrace &&
    (macro.ambientTrace.status === "pending" || macro.ambientTrace.status === "staged") &&
    typeof macro.ambientTrace.motif === "string" &&
    macro.ambientTrace.motif.trim()
  ) {
    const tr = macro.ambientTrace;
    if (!Array.isArray(macro.sparks)) macro.sparks = [];
    if (
      !macro.sparks.some(
        (s) => s.id === tr.id || (s.sourceType === "trace" && s.status === "available")
      )
    ) {
      macro.sparks.push({
        id: tr.id || `TR_${Math.max(0, macro.lastBrainFloor || 0)}_1`,
        sourceType: "trace",
        sourceId: String(tr.focus || "暗线埋点").trim().slice(0, 48),
        urgency: "brewing",
        onstage_spark: tr.motif.trim(),
        trigger_hint: String(tr.carrier || "当前场景自然契合时").trim(),
        engagement: "neutral",
        engagedTurns: 0,
        shownCount: tr.stagedCount || 0,
        status: "available",
        createdFloor: tr.createdFloor ?? Math.max(0, macro.lastBrainFloor || 0),
      });
    }
    macro.ambientTrace = null;
  }
}

export interface ReconcileLoadedResult {
  state: NdeV5State;
  branchDetected: boolean;
  truncated: boolean;
  swipeReconciled?: boolean;
  needsPersist: boolean;
  notice: string;
}

/**
 * Reconciles `chatMetadata.nde_v5_story_ecology` when loading a chat or branch.
 * - Detects SillyTavern/TauriTavern branches (which copy parent chatMetadata verbatim):
 *   mints a fresh branch-specific chatSessionId, strips parent debugLogs & usage,
 *   and rolls back (or resets) macro/micro when the branch has fewer floors than the parent.
 * - Auto-heals inherited parent chatSessionId and future-floor debugLogs even on already-saved branches.
 */
export function reconcileLoadedChatState(
  raw: Partial<NdeV5State> | null | undefined,
  bindingKey: string,
  currentLastFloor: number,
  preferredSwipeId?: number,
  preferredSwipeFloor?: number,
  legacyBindingKeys?: string[],
  options?: { preserveSameChatPrefixWhenNoAvatar?: boolean; checkpointsFromOlderMeta?: boolean; verifiedSettlement?: boolean }
): ReconcileLoadedResult {
  const def = createDefaultState(bindingKey);
  if (!raw || typeof raw !== "object" || raw.version !== "5.0") {
    return {
      state: def,
      branchDetected: false,
      truncated: false,
      needsPersist: false,
      notice: "",
    };
  }

  const rawBinding = typeof raw.chatBindingKey === "string" ? raw.chatBindingKey.trim() : "";
  const isRealChat = Boolean(bindingKey && !bindingKey.startsWith("default_chat::"));
  const expectedSessionId = isRealChat ? deriveChatSessionId(bindingKey) : def.chatSessionId;
  const rawSessionId = typeof raw.chatSessionId === "string" ? raw.chatSessionId.trim() : "";
  const isLegacyKeyMigration = isCompatibleLegacyBindingKey(
    rawBinding,
    bindingKey,
    legacyBindingKeys
  );
  // Transient 1v1 fallback guard: if host characters/avatar context wasn't ready yet,
  // `bindingKey` temporarily degrades to `${chatId}::${hash(charName)}`. Never treat an
  // existing avatar-anchored key with the same `${chatId}::` prefix inside chatMetadata as a
  // branch fork (which would wipe writersRoom/debugLogs/usage and downgrade the saved key).
  const targetSepIdx = bindingKey.indexOf("::");
  const targetChatPrefix =
    !bindingKey.startsWith("group:") && targetSepIdx > 0
      ? bindingKey.slice(0, targetSepIdx + 2)
      : "";
  const isTransientNoAvatarMatch = Boolean(
    options?.preserveSameChatPrefixWhenNoAvatar &&
      rawBinding &&
      rawBinding !== bindingKey &&
      !isLegacyKeyMigration &&
      targetChatPrefix &&
      !rawBinding.startsWith("group:") &&
      rawBinding.startsWith(targetChatPrefix)
  );
  const branchDetected = Boolean(
    rawBinding && rawBinding !== bindingKey && !isLegacyKeyMigration && !isTransientNoAvatarMatch
  );

  const rawMacro = { ...def.macro, ...(raw.macro || {}) };
  if (rawMacro.arcWave && typeof rawMacro.arcWave.volumeTitle === "string") {
    rawMacro.arcWave = {
      ...rawMacro.arcWave,
      volumeTitle: normalizeVolumeTitle(rawMacro.arcWave.volumeTitle),
    };
  }
  if (typeof raw.macro?.appliedDirectivesSig !== "string") {
    rawMacro.appliedDirectivesSig = rawMacro.initialized
      ? computeDirectivesSig(raw.directives)
      : "";
  }
  // Migrate legacy V5.2.1 ambientTrace into unified sparks card box
  migrateLegacyAmbientTrace(rawMacro);
  const rawMicro = { ...def.micro, ...(raw.micro || {}) };
  const rawMaxFloor = Math.max(
    rawMacro.initializedAtFloor ?? -1,
    rawMacro.lastBrainFloor ?? -1,
    rawMicro.lastSyncedFloor ?? -1
  );
  const hasFutureFloor = currentLastFloor >= 0 && rawMaxFloor > currentLastFloor;

  const sanitizedOverride =
    raw.narrativeProfileOverride && typeof raw.narrativeProfileOverride === "object"
      ? sanitizeNarrativeProfile(raw.narrativeProfileOverride, { allowDarkPressure: true })
      : null;
  const sanitizedRhythmOverride =
    raw.rhythmProfileOverride && typeof raw.rhythmProfileOverride === "object"
      ? sanitizeRhythmProfile(raw.rhythmProfileOverride)
      : null;
  const sanitizedPressureOverride: D0PressureMode | null =
    raw.d0PressureModeOverride === "subtle" ||
    raw.d0PressureModeOverride === "guided" ||
    raw.d0PressureModeOverride === "assertive" ||
    raw.d0PressureModeOverride === "auto"
      ? raw.d0PressureModeOverride
      : null;

  if (branchDetected) {
    let forked: NdeV5State = {
      ...def,
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
      chatBindingKey: bindingKey,
      chatSessionId: expectedSessionId,
      directives: Array.isArray(raw.directives) ? clonePlain(raw.directives) : [],
      narrativeProfileOverride: sanitizedOverride,
      rhythmProfileOverride: sanitizedRhythmOverride,
      d0PressureModeOverride: sanitizedPressureOverride,
      // Parent chat's debugLogs, d0AuditTrail, usage, writersRoom, and Session feedback belong to the parent chat
      sessionMeta: createDefaultSessionMeta(),
      debugLogs: [],
      d0AuditTrail: [],
      writersRoom: [],
      usage: def.usage,
      checkpoints: Array.isArray(raw.checkpoints)
        ? clonePlain(raw.checkpoints)
            .filter(
              (c) => c && typeof c.floor === "number" && fitsCheckpoint(c, c.floor) &&
                (currentLastFloor < 0 || c.floor <= currentLastFloor)
            )
            .map((cp) => ({
              ...cp,
              micro: {
                ...cp.micro,
                clockTickedKeys: rebindClockTickedKeys(
                  cp.micro?.clockTickedKeys,
                  rawBinding,
                  bindingKey,
                  cp.floor
                ),
              },
            }))
        : [],
      cpVaults: raw.cpVaults && typeof raw.cpVaults === "object" ? clonePlain(raw.cpVaults) : {},
      macro: clonePlain(rawMacro),
      micro: {
        ...clonePlain(rawMicro),
        clockTickedKeys: rebindClockTickedKeys(
          rawMicro.clockTickedKeys,
          rawBinding,
          bindingKey,
          currentLastFloor
        ),
      },
    };
    forked = migrateV531StateFields(forked).state;
    forked = migrateV532StateFields(forked).state;
    forked = migrateV533StateFields(forked).state;
    gcCheckpointVaults(forked);

    if (hasFutureFloor) {
      const rb = rollbackToFloor(forked, currentLastFloor, preferredSwipeId, preferredSwipeFloor);
      return {
        state: rb.state,
        branchDetected: true,
        truncated: true,
        needsPersist: true,
        notice:
          rb.restoredFloor >= 0
            ? `🌿 检测到新分支（F${currentLastFloor}），已隔离会话并回滚至 F${rb.restoredFloor} 快照`
            : `🌿 检测到新分支（F${currentLastFloor}），已自动隔离会话并重置超前状态`,
      };
    }

    const branchSwipeMismatch = detectActiveSwipeMismatch(
      forked,
      currentLastFloor,
      preferredSwipeId,
      preferredSwipeFloor,
      { checkpointsFromOlderMeta: options?.checkpointsFromOlderMeta }
    );
    if (branchSwipeMismatch.mismatch) {
      const rbMaxFloor =
        branchSwipeMismatch.reason === "different_swipe" && !branchSwipeMismatch.hasMatchFloorCheckpoint
          ? branchSwipeMismatch.matchFloor - 1
          : branchSwipeMismatch.matchFloor;
      const rb = rollbackToFloor(
        forked,
        rbMaxFloor,
        preferredSwipeId,
        branchSwipeMismatch.matchFloor
      );
      return {
        state: rb.state,
        branchDetected: true,
        truncated: false,
        swipeReconciled: true,
        needsPersist: true,
        notice:
          rb.restoredFloor >= 0
            ? `🌿 检测到新分支（F${branchSwipeMismatch.matchFloor} Swipe #${(preferredSwipeId ?? 0) + 1}），已隔离会话并同步至 F${rb.restoredFloor} 快照`
            : `🌿 检测到新分支（F${branchSwipeMismatch.matchFloor} Swipe #${(preferredSwipeId ?? 0) + 1}），已自动隔离会话并清理旧 Swipe 状态`,
      };
    }

    return {
      state: forked,
      branchDetected: true,
      truncated: false,
      needsPersist: true,
      notice: `🌿 检测到新分支会话，已分配独立后缀 -${forked.chatSessionId} 并隔离日志`,
    };
  }

  // Same chat binding key (or seamless legacy migration / transient no-avatar match) — merge cleanly and self-heal
  const effectiveBindingKey = isTransientNoAvatarMatch ? rawBinding : bindingKey;
  const effectiveExpectedSessionId = isTransientNoAvatarMatch
    ? deriveChatSessionId(rawBinding)
    : expectedSessionId;
  let needsPersist = !rawBinding || !rawSessionId || isLegacyKeyMigration;
  let sessionId = rawSessionId || effectiveExpectedSessionId;
  if (isRealChat && sessionId !== effectiveExpectedSessionId) {
    sessionId = effectiveExpectedSessionId;
    needsPersist = true;
  }

  const rawLogs = Array.isArray(raw.debugLogs) ? clonePlain(raw.debugLogs) : [];
  const filteredLogs =
    currentLastFloor >= 0
      ? rawLogs.filter((lg) => typeof lg.floor !== "number" || lg.floor <= currentLastFloor)
      : rawLogs;
  if (filteredLogs.length !== rawLogs.length) {
    needsPersist = true;
  }

  const rawAudit = Array.isArray(raw.d0AuditTrail) ? clonePlain(raw.d0AuditTrail) : [];
  const filteredAudit =
    currentLastFloor >= 0
      ? rawAudit.filter((entry) => typeof entry.floor !== "number" || entry.floor <= currentLastFloor)
      : rawAudit;
  if (filteredAudit.length !== rawAudit.length) {
    needsPersist = true;
  }

  let merged: NdeV5State = {
    ...def,
    ...raw,
    chatBindingKey: effectiveBindingKey,
    chatSessionId: sessionId,
    narrativeProfileOverride: sanitizedOverride,
    rhythmProfileOverride: sanitizedRhythmOverride,
    d0PressureModeOverride: sanitizedPressureOverride,
    cpVaults: raw.cpVaults && typeof raw.cpVaults === "object" ? clonePlain(raw.cpVaults) : {},
    macro: rawMacro,
    micro: rawMicro,
    usage: { ...def.usage, ...(raw.usage || {}) },
    debugLogs: filteredLogs,
    d0AuditTrail: filteredAudit,
  };
  if (Array.isArray(merged.checkpoints)) {
    const valid = merged.checkpoints.filter((c) => c && fitsCheckpoint(c, c.floor));
    if (valid.length !== merged.checkpoints.length) {
      merged.checkpoints = valid;
      needsPersist = true;
      gcCheckpointVaults(merged);
    }
  }
  const migratedOutcome = migrateV531StateFields(merged);
  merged = migratedOutcome.state;
  const migrated532 = migrateV532StateFields(merged);
  merged = migrated532.state;
  const migrated533 = migrateV533StateFields(merged);
  merged = migrated533.state;
  if (migratedOutcome.migrated || migrated532.migrated || migrated533.migrated) {
    needsPersist = true;
  }

  if (hasFutureFloor) {
    const rb = rollbackToFloor(merged, currentLastFloor, preferredSwipeId, preferredSwipeFloor);
    merged = rb.state;
    return {
      state: merged,
      branchDetected: false,
      truncated: true,
      needsPersist: true,
      notice:
        rb.restoredFloor >= 0
          ? `⏪ 检测到楼层回退至 F${currentLastFloor}，已自动回滚至 F${rb.restoredFloor} 快照`
          : `⏪ 检测到楼层回退至 F${currentLastFloor}，已自动重置超前状态`,
    };
  }

  // A successful local Continue can be several saves ahead of the
  // checkpoint attached by the host. Verify against that actual page,
  // even when another turn has arrived but has not been settled yet.
  const settled = merged.micro.settledPage;
  if (options?.verifiedSettlement && settled && typeof merged.micro.activeSwipeId === "number" &&
      merged.micro.activeSwipeFloor === settled.floor && fitsCheckpoint(merged, settled.floor)) {
    merged = saveFloorCheckpoint(merged, settled.floor, merged.micro.activeSwipeId);
    needsPersist = true;
  }

  const swipeMismatch = detectActiveSwipeMismatch(
    merged,
    currentLastFloor,
    preferredSwipeId,
    preferredSwipeFloor,
    { checkpointsFromOlderMeta: options?.checkpointsFromOlderMeta }
  );
  if (swipeMismatch.mismatch) {
    const rbMaxFloor =
      swipeMismatch.reason === "different_swipe" && !swipeMismatch.hasMatchFloorCheckpoint
        ? swipeMismatch.matchFloor - 1
        : swipeMismatch.matchFloor;
    const rb = rollbackToFloor(
      merged,
      rbMaxFloor,
      preferredSwipeId,
      swipeMismatch.matchFloor
    );
    merged = rb.state;
    return {
      state: merged,
      branchDetected: false,
      truncated: false,
      swipeReconciled: true,
      needsPersist: true,
      notice:
        rb.restoredFloor === swipeMismatch.matchFloor
          ? `🔄 检测到 F${swipeMismatch.matchFloor} 切换至 Swipe #${(preferredSwipeId ?? 0) + 1}，已自动恢复对应快照`
          : rb.restoredFloor >= 0
            ? `🔄 检测到 F${swipeMismatch.matchFloor} 切换至未记录的 Swipe #${(preferredSwipeId ?? 0) + 1}，已安全回退至 F${rb.restoredFloor} 快照`
            : `🔄 检测到 F${swipeMismatch.matchFloor} 切换至未记录的 Swipe #${(preferredSwipeId ?? 0) + 1}，已清理旧 Swipe 状态`,
    };
  }

  // When a newer slim backup won over older chatMetadata AND matches the live Swipe on matchFloor,
  // heal its missing target checkpoint while preserving all historical Swipe checkpoints from chatMetadata.
  if (
    options?.checkpointsFromOlderMeta &&
    typeof preferredSwipeId === "number" &&
    swipeMismatch.matchFloor >= 0 &&
    swipeMismatch.recordedSwipeId === preferredSwipeId &&
    !swipeMismatch.hasTargetCheckpoint
  ) {
    const mergedMaxFloor = Math.max(
      merged.macro.initializedAtFloor ?? -1,
      merged.macro.lastBrainFloor ?? -1,
      merged.micro.lastSyncedFloor ?? -1
    );
    if (mergedMaxFloor === swipeMismatch.matchFloor) {
      merged = saveFloorCheckpoint(merged, swipeMismatch.matchFloor, preferredSwipeId);
      needsPersist = true;
    } else if (mergedMaxFloor > swipeMismatch.matchFloor && mergedMaxFloor <= currentLastFloor) {
      merged.micro.activeSwipeFloor = mergedMaxFloor;
      merged.micro.activeSwipeId = preferredSwipeId;
      delete merged.micro.unverifiedSwipeFloor;
      needsPersist = true;
    }
  } else if (
    options?.checkpointsFromOlderMeta &&
    swipeMismatch.matchFloor >= 0 &&
    swipeMismatch.identitySource === "none"
  ) {
    // Legacy V5.2.7/V5.2.8 slim backup without Swipe provenance won over older chatMetadata:
    // persist `unverifiedSwipeFloor` so subsequent reloads and ensureActiveChatSynced() never
    // mistake the older grafted checkpoints for the active state's own Swipe identity!
    const mergedMaxFloor = Math.max(
      merged.macro.initializedAtFloor ?? -1,
      merged.macro.lastBrainFloor ?? -1,
      merged.micro.lastSyncedFloor ?? -1
    );
    if (mergedMaxFloor >= swipeMismatch.matchFloor) {
      merged.micro.unverifiedSwipeFloor = Math.max(
        merged.micro.unverifiedSwipeFloor ?? -1,
        swipeMismatch.matchFloor
      );
      needsPersist = true;
    }
  }

  return {
    state: merged,
    branchDetected: false,
    truncated: false,
    needsPersist,
    notice: "",
  };
}
