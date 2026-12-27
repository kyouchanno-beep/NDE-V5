import type {
  D0PressureLevel, D0PressureMode, DecelerateLens, MacroBoard, NdeV5State, PlantedTraceRecord,
  SparkItem, SyncCheckResult, TensionMood,
} from "./types";
import { sanitizePlayerStance, getActiveDirectedBeat } from "../nde-v5/directed";
import { applySyncA02Updates, reconcileA02StagePresence } from "./a02";
import { advanceFunnelOnSync, filterEligibleSparksByPrerequisites, isSparkPrerequisiteMet } from "./funnel";
import {
  applyIdempotentClockTicks, computeBranchSig, computeClockTickKey, sanitizeEpistemicType,
  sanitizeStringList, selectLocalAvoidanceAnchors, syncRecordScope, upsertLedgerFact,
} from "./ledger";
import {
  buildTraceProseProvenance, clonePlain, enforceSlotCaps, hasUnappliedDirectiveChange, isManualBlankReason,
  isManualPickReason, retireExitedFocusSparks, sanitizeD0MaxPlotSparks, SLOT_CAPS,
} from "./state";
import type { Ticket } from "./focus";
import { arrivedAfterPrompt } from "./schedule";
import * as premises from "./premises";

const SPARK_URGENCY_WEIGHT: Record<SparkItem["urgency"], number> = {
  ready: 3,
  brewing: 2,
  casual: 1,
};

// Also used to read pre-marker saves. Only a group actually shown and
// closed counts. A later group still playing cannot reopen the first one.
export function hasSettledOpening(macro: MacroBoard) {
  const ordinary = macro.sparks.filter(sp => sp.sourceType !== "trace" && !sp.isSafeExit);
  let closedAt = Infinity;
  for (const sp of ordinary) {
    if (sp.status !== "consumed" && sp.status !== "expired") continue;
    const shown = sp.lastShownFloor;
    if (shown == null || !Number.isSafeInteger(shown) || shown < 0) continue;
    // reviewFromFloor survives a NO-OP but is removed on an actual new plan.
    if (shown > macro.lastBrainFloor || Number.isSafeInteger(sp.reviewFromFloor))
      closedAt = Math.min(closedAt, shown);
  }
  return Number.isFinite(closedAt) && !ordinary.some(sp => sp.status === "available" &&
    (sp.lastShownFloor === closedAt || (sp.inProgress && sp.lastShownFloor! < closedAt)));
}

export function applySyncResult(
  state: NdeV5State,
  sync: SyncCheckResult,
  floor: number,
  swipeId = 0,
  cooldownTurns = 5,
  options: {
    offeredPremises?: Map<string, string>;
    reviewedChoice?: Ticket;
    replyInputFloors?: number[];
    hasReplyInputText?: boolean;
    replyAuditId?: string;
    d0PressureMode?: D0PressureMode;
    d0RespectClimaxBlank?: boolean;
    d0MaxPlotSparks?: 1 | 2 | 3;
    branchSig?: string;
    /** P1-3: Strict allowlist of missed assistant floors actually inspected in this Sync call, with their own provenance. */
    allowedCatchupFloors?: Array<{
      floor: number;
      swipeId?: number;
      branchSig?: string;
      prose?: string;
      wasTruncated?: boolean;
    }>;
    /** V2 trace provenance: raw assistant prose of current settlement floor (optional; never semantically judged by TS). */
    floorProse?: string;
    /** V2 trace provenance: true if current floor prose was already truncated by harvester before Sync. */
    floorProseTruncated?: boolean;
    /** V2 trace provenance: missed assistant floors outside the catchup window whose prose could not be captured. */
    uncoveredMissedFloors?: number[];
    /** V5.3.3 true when the user turn had an explicit <<<...>>> director note (Directed yields gracefully). */
    hasExplicitDirectorNote?: boolean;
    /** V5.3.3 player's real character name (excluded from A02 auxiliary party name matching). */
    playerName?: string;
  } = {}
): { state: NdeV5State; retiredColdIds: string[]; trimmedPickIds: string[]; settledIds: string[] } {
  const sent = options.replyAuditId ? state.d0AuditTrail?.find(e =>
    e.generationId === options.replyAuditId && !e.syncOutcome && (e.floor === floor || e.floor === floor - 1)
  ) : undefined;
  const noReplyInput = Array.isArray(options.replyInputFloors) &&
    (!options.replyInputFloors.length || options.hasReplyInputText === false);
  if (noReplyInput) sync = { ...sync, player_stance: "observing" };

  const next = clonePlain(state);
  const effectiveCooldown = Math.max(2, Math.min(20, Math.round(cooldownTurns || 5)));
  const isSameFloorRerun = floor >= 0 && floor === state.micro.lastSyncedFloor;
  const effectiveBranchSig =
    typeof options.branchSig === "string" && options.branchSig.trim()
      ? options.branchSig.trim().slice(0, 48)
      : computeBranchSig({ chatBindingKey: next.chatBindingKey, floor, swipeId });
  const toSafeStringArray = (val: unknown): string[] =>
    Array.isArray(val)
      ? val.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
      : [];
  const consumedSet = new Set(
    toSafeStringArray(sync.consumed_spark_ids).length > 0
      ? toSafeStringArray(sync.consumed_spark_ids)
      : toSafeStringArray(sync.consumed_ids)
  );
  // Read historical +/- picks for compatibility. A prefix cannot authorise
  // a pick, consume a card, or transfer an unreviewed premise to a new scene.
  const knownIds = new Set(state.macro.sparks.map(s => s.id));
  const expiredSet = new Set(premises.picks([
    ...toSafeStringArray(sync.expired_spark_ids), ...toSafeStringArray(sync.expired_ids)
  ], knownIds).ids);
  const leakedSet = new Set(premises.picks(toSafeStringArray(sync.leaked_spark_ids), knownIds).ids);
  const ambiguous = premises.picks([...consumedSet, ...toSafeStringArray(sync.in_progress_spark_ids)], knownIds).reviewed;
  const pickTokens = Array.isArray(sync.d0_pick_ids) ? toSafeStringArray(sync.d0_pick_ids)
    : toSafeStringArray([sync.d0_pick_id]);
  const request = premises.picks(pickTokens, knownIds);
  const rawPickList = request.ids;
  const settledIds: string[] = [];
  const plantedSet = new Set(toSafeStringArray(sync.planted_seed_ids));
  const echoedSet = new Set(toSafeStringArray(sync.echoed_seed_ids));
  const anchoredSet = new Set(toSafeStringArray(sync.anchored_seed_ids));

  // Capture which sparks were ALREADY prerequisite-eligible before this turn's consumption
  // so TS never blindly auto-picks a newly unlocked dependent spark (e.g. L2) that Sync never saw or reviewed.
  const preTurnEligibleSparkIds = new Set(
    filterEligibleSparksByPrerequisites(state.macro.sparks).filter(s =>
      (!state.micro.staleOnstageDirection || s.sourceType === "trace") &&
      (!options.offeredPremises || options.offeredPremises.get(s.id) === premises.version(s, state, floor))
    ).map(s => s.id)
  );
  const inProgressSet = new Set(toSafeStringArray(sync.in_progress_spark_ids));
  const retiredColdIds: string[] = [];
  const newlyArchivedTraceRecords: PlantedTraceRecord[] = [];
  const traceProvenance = buildTraceProseProvenance({
    floor,
    swipeId,
    branchSig: effectiveBranchSig,
    floorProse: options.floorProse,
    floorProseTruncated: options.floorProseTruncated,
    allowedCatchupFloors: options.allowedCatchupFloors,
    uncoveredMissedFloors: options.uncoveredMissedFloors,
  });

  // 1. Unified card-box reconciliation: consumed (archiving trace provenance into plantedTraces), expired, or in-progress
  for (const sp of next.macro.sparks) {
    sp.engagement = "neutral";
    sp.engagedTurns = 0;
    // A Continue may shift premises twice on the same floor.
    if (sync.scene_shifted === true) delete sp.reviewedPremiseAt;
    if (leakedSet.has(sp.id)) sp.blockedLeak = true;
    if (!preTurnEligibleSparkIds.has(sp.id) || sp.blockedLeak) {
      consumedSet.delete(sp.id);
      expiredSet.delete(sp.id);
      inProgressSet.delete(sp.id);
    } else {
      if (ambiguous.has(sp.id)) {
        consumedSet.delete(sp.id);
        inProgressSet.delete(sp.id);
      }
      if (request.residual.has(sp.id) && !expiredSet.has(sp.id)) {
        expiredSet.add(sp.id);
        next.micro.retiredPremiseFrame = true;
      }
      if (expiredSet.has(sp.id)) {
        consumedSet.delete(sp.id);
        if (sp.sourceType !== "trace") next.micro.retiredPremiseFrame = true;
      }
    }
    // Keep only a reference to the stance for the next private Tick.
    if (sp.status === "available" && sp.sourceType !== "trace" && !sp.isSafeExit &&
        !sp.blockedLeak && sp.characterStance?.trim() && preTurnEligibleSparkIds.has(sp.id) &&
        sync.player_stance !== "withdrawing" && !hasUnappliedDirectiveChange(next) &&
        (consumedSet.has(sp.id) || expiredSet.has(sp.id))) sp.reviewFromFloor = floor;
    if (consumedSet.has(sp.id) && sp.status === "available") {
      settledIds.push(sp.id);
      if (arrivedAfterPrompt(sp, next.macro, sent)) next.macro.arcWave.nonSpoilerGuard = "";
      sp.status = "consumed";
      delete sp.inProgress;
      delete sp.inProgressFloor;
      delete sp.inProgressSummary;
      if (sp.sourceType === "trace") {
        if (!Array.isArray(next.macro.plantedTraces)) next.macro.plantedTraces = [];
        const alreadyLogged = next.macro.plantedTraces.some((p) => p.id === sp.id && p.floor === floor);
        if (!alreadyLogged) {
          const rec: PlantedTraceRecord = {
            id: sp.id,
            focus: sp.sourceId || "暗线埋点",
            // Keep original planned motif strictly for backstage/diagnostic traceability (NEVER copied into echo or fed back as prose fact).
            motif: sp.onstage_spark,
            echo: "",
            floor,
            swipeId,
            status: "planted",
            provenanceVersion: 2,
            branchSig: effectiveBranchSig,
            provenanceStatus: traceProvenance.provenanceStatus,
            sourceFloors: traceProvenance.sourceFloors,
            ...(traceProvenance.uncoveredFloors.length > 0
              ? { uncoveredFloors: traceProvenance.uncoveredFloors }
              : {}),
            ...(traceProvenance.proseRefs.length > 0
              ? { proseRefs: clonePlain(traceProvenance.proseRefs) }
              : {}),
          };
          next.macro.plantedTraces.push(rec);
          newlyArchivedTraceRecords.push(rec);
        }
        next.micro.lastTraceLandedFloor = floor;
      }
      continue;
    }
    if (expiredSet.has(sp.id) && sp.status === "available") {
      sp.status = "expired";
      sp.engagement = "cold";
      delete sp.inProgress;
      delete sp.inProgressFloor;
      delete sp.inProgressSummary;
      retiredColdIds.push(sp.id);
      continue;
    }
    if (inProgressSet.has(sp.id) && sp.status === "available" && sp.sourceType !== "trace") {
      sp.inProgress = true;
      sp.inProgressFloor = floor;
      delete sp.inProgressSummary;
    } else if (
      sp.inProgress &&
      sp.status === "available" &&
      sp.inProgressSummary &&
      floor > (sp.inProgressFloor || 0)
    ) {
      // Spark stayed inProgress from an earlier floor without a verified update on this newer floor:
      // clear stale summary so @D0 uses the neutral continuation cue instead of replaying old progress.
      delete sp.inProgressSummary;
    }
  }

  // Remember closure before the box is compacted or any late cards are
  // mixed in. This flag affects neither the other opportunities nor A02.
  if (next.macro.arcWave.nonSpoilerGuard && hasSettledOpening(next.macro))
    next.micro.retiredRelationGuard = true;

  // 2. @legacy V5.0 seed 4-state lifecycle (no-op when macro.seeds is empty in V5.1+)
  for (const seed of next.macro.seeds) {
    if (anchoredSet.has(seed.id)) {
      seed.stage = "anchored";
      next.macro.coldMilestones.push({
        id: `MS_${floor}_${seed.id}`,
        volume: next.macro.arcWave.volumeNumber,
        floor,
        inscription: `[锚点] ${seed.onstage_spark}`,
      });
    } else if (echoedSet.has(seed.id) && (seed.stage === "planted" || seed.stage === "latent")) {
      seed.stage = "brewing";
      seed.lastEchoFloor = floor;
      if (seed.plantedFloor === null) seed.plantedFloor = floor;
    } else if (plantedSet.has(seed.id) && seed.stage === "latent") {
      seed.stage = "planted";
      seed.plantedFloor = floor;
    }
  }

  // 3. A03 Idempotent Situation Clocks (Write-Scope ACL + Continue-safe binding:floor:swipe lock + deadline/skip/anchor guards)
  const tickKey = computeClockTickKey(next.chatBindingKey, floor, swipeId);
  const clockOutcome = applyIdempotentClockTicks(
    Array.isArray(next.macro.clocks) ? next.macro.clocks : [],
    sync.clock_ticks,
    tickKey,
    next.micro.clockTickedKeys,
    floor,
    {
      swipeId,
      inWorldTimeAnchor:
        typeof sync.in_world_time === "string" && sync.in_world_time.trim()
          ? sync.in_world_time.trim()
          : next.micro.inWorldTimeAnchor,
      chatBindingKey: next.chatBindingKey,
    }
  );
  next.macro.clocks = clockOutcome.clocks;
  next.micro.clockTickedKeys = clockOutcome.clockTickedKeys;

  // 4. Micro ledger & Partner floor observations
  const prevTurnCountedFloor =
    typeof state.micro.lastTurnCountedFloor === "number"
      ? state.micro.lastTurnCountedFloor
      : state.micro.lastSyncedFloor;
  const isNewFloorAdvance = !isSameFloorRerun && floor > prevTurnCountedFloor;
  next.micro.lastSyncedFloor = floor;
  next.micro.lastBranchSig = effectiveBranchSig;
  next.micro.activeSwipeFloor = floor;
  next.micro.activeSwipeId = swipeId;
  delete next.micro.unverifiedSwipeFloor;
  if (isNewFloorAdvance) {
    next.micro.turnsSinceBrain += 1;
    // Advance Session-Scoped avoidance anchor TTL on genuinely new assistant turns
    const ttlStep = selectLocalAvoidanceAnchors(next.sessionMeta, floor, 1);
    next.sessionMeta = ttlStep.sessionMeta;
  }
  next.micro.lastTurnCountedFloor = Math.max(prevTurnCountedFloor, floor);
  if (typeof sync.in_world_time === "string" && sync.in_world_time.trim()) {
    next.micro.inWorldTimeAnchor = sync.in_world_time.trim();
  }
  // Multi-floor catch-up facts (P1-3: strictly validated against inspected missed assistant floors + bound to each source floor's own provenance)
  const allowedCatchupMap = new Map<number, { floor: number; swipeId: number; branchSig: string }>();
  if (Array.isArray(options.allowedCatchupFloors)) {
    for (const meta of options.allowedCatchupFloors) {
      if (
        !meta ||
        typeof meta.floor !== "number" ||
        !Number.isFinite(meta.floor) ||
        meta.floor < 0 ||
        meta.floor >= floor
      ) {
        continue;
      }
      const fNum = Math.round(meta.floor);
      const sNum =
        typeof meta.swipeId === "number" && Number.isFinite(meta.swipeId) && meta.swipeId >= 0
          ? Math.round(meta.swipeId)
          : 0;
      const bSig =
        typeof meta.branchSig === "string" && meta.branchSig.trim()
          ? meta.branchSig.trim().slice(0, 48)
          : computeBranchSig({ chatBindingKey: next.chatBindingKey, floor: fNum, swipeId: sNum });
      allowedCatchupMap.set(fNum, { floor: fNum, swipeId: sNum, branchSig: bSig });
    }
  }
  if (Array.isArray(sync.recovered_facts) && sync.recovered_facts.length > 0 && allowedCatchupMap.size > 0) {
    for (const rf of sync.recovered_facts) {
      if (!rf || typeof rf.fact !== "string" || !rf.fact.trim()) continue;
      if (typeof rf.floor !== "number" || !Number.isFinite(rf.floor)) continue;
      const srcMeta = allowedCatchupMap.get(Math.round(rf.floor));
      if (!srcMeta) continue;
      next.micro.recentFacts = upsertLedgerFact(
        next.micro.recentFacts,
        {
          floor: srcMeta.floor,
          swipeId: srcMeta.swipeId,
          fact: rf.fact.trim(),
          epistemicType: sanitizeEpistemicType(rf.epistemic_type, "fact"),
          ...syncRecordScope(rf.epistemic_type, rf.certainty, rf.holders, rf.involved),
          ...(typeof rf.evidence === "string" && rf.evidence.trim()
            ? { evidence: rf.evidence.trim() }
            : {}),
          branchSig: srcMeta.branchSig,
          source: "catchup",
        },
        { replaceSameFloorSync: false, maxItems: SLOT_CAPS.MAX_RECENT_FACTS }
      );
    }
  }
  const scope = syncRecordScope(sync.fact_epistemic, sync.fact_certainty, sync.fact_holders, sync.fact_involved);
  const brief = sync.brief_for_brain;
  if (typeof brief === "string" && [sync.fact_line, sync.improv_seed].some(
    value => typeof value === "string" && brief.trim() === value.trim()
  )) sync = { ...sync, brief_for_brain: "" };
  if (typeof sync.fact_line === "string" && sync.fact_line.trim()) {
    next.micro.recentFacts = upsertLedgerFact(
      next.micro.recentFacts,
      {
        floor,
        swipeId,
        branchSig: effectiveBranchSig,
        fact: sync.fact_line.trim(),
        replyInputFloors: options.replyInputFloors,
        epistemicType: sanitizeEpistemicType(sync.fact_epistemic, "fact"),
        ...scope,
        ...(typeof sync.fact_evidence === "string" && sync.fact_evidence.trim()
          ? { evidence: sync.fact_evidence.trim() }
          : {}),
        source: "sync",
      },
      { replaceSameFloorSync: isSameFloorRerun, maxItems: SLOT_CAPS.MAX_RECENT_FACTS }
    );
  }
  if (newlyArchivedTraceRecords.length > 0) {
    const sourceFloorSet = new Set(traceProvenance.sourceFloors);
    const linkedIds = Array.from(
      new Set(
        (next.micro.recentFacts || [])
          .filter(
            (f) =>
              Boolean(f.id) &&
              sourceFloorSet.has(f.floor) &&
              (f.source === "sync" || f.source === "catchup")
          )
          .map((f) => String(f.id))
      )
    );
    if (linkedIds.length > 0) {
      for (const rec of newlyArchivedTraceRecords) {
        rec.relatedFactIds = [...linkedIds];
      }
    }
  }
  if (isSameFloorRerun) {
    next.micro.improvSeeds = (next.micro.improvSeeds || []).filter(item => item.floor !== floor);
    if (next.micro.partnerFieldNoteFloor === floor) {
      next.micro.partnerFieldNote = "";
      next.micro.partnerFieldNoteFloor = -1;
    }
  }
  if (typeof sync.improv_seed === "string" && sync.improv_seed.trim()) {
    const list = next.micro.improvSeeds || [];
    list.push({ floor, detail: sync.improv_seed.trim() });
    next.micro.improvSeeds = list;
  }

  if (typeof sync.brief_for_brain === "string" && sync.brief_for_brain.trim()) {
    next.micro.partnerFieldNote = sync.brief_for_brain.trim();
    next.micro.partnerFieldNoteFloor = floor;
  }

  if (sync.scene_shifted === true) {
    next.micro.topologyDriftFloor = floor;
    const safeBrief = typeof sync.brief_for_brain === "string" ? sync.brief_for_brain.trim() : "";
    const safeFact = scope.certainty === "confirmed" && sync.fact_epistemic === "fact" &&
      typeof sync.fact_line === "string" ? sync.fact_line.trim() : "";
    next.micro.topologyDriftReason = (safeBrief || safeFact || "场景或局势已翻篇");
  }

  const level = sync.intensity === "peak" || sync.intensity === "friction" ? sync.intensity : "calm";
  const rawMood = typeof sync.tension_mood === "string" ? sync.tension_mood.trim().toLowerCase() : "";
  const tensionMood: TensionMood | undefined =
    rawMood === "conflict" || rawMood === "intimate" || rawMood === "aftermath" || rawMood === "neutral"
      ? rawMood
      : undefined;
  const lastTension = next.micro.tensionHistory[next.micro.tensionHistory.length - 1];
  if (isSameFloorRerun && lastTension && lastTension.floor === floor) {
    lastTension.level = level;
    if (tensionMood) lastTension.mood = tensionMood;
    else delete lastTension.mood;
  } else {
    next.micro.tensionHistory.push(tensionMood ? { floor, level, mood: tensionMood } : { floor, level });
  }
  if (next.micro.tensionHistory.length > SLOT_CAPS.MAX_TENSION_HISTORY) {
    next.micro.tensionHistory = next.micro.tensionHistory.slice(-SLOT_CAPS.MAX_TENSION_HISTORY);
  }

  next.macro.ambientTrace = null;
  next.macro = enforceSlotCaps(next.macro);

  // Scene drift withdraws the frame, not all opportunities. A rejected or
  // wholly obsolete box is withdrawn until replanned.
  const changedScene = (next.micro.topologyDriftFloor ?? -1) >= 0;
  const isStaleBoxPendingReplan = Boolean(next.micro.staleOnstageDirection);

  const maxPlotPicks = sanitizeD0MaxPlotSparks(options.d0MaxPlotSparks);
  const validPickIds: string[] = [];
  const trimmedPickIds: string[] = [];
  const pickFilterDiagnostics: string[] = [];
  const pushPickDiagnostic = (reason: string) => {
    if (reason && !pickFilterDiagnostics.includes(reason)) {
      pickFilterDiagnostics.push(reason);
    }
  };
  let pickedPlotCount = 0;
  let pickedTraceCount = 0;
  for (const id of rawPickList) {
    const sparkById = next.macro.sparks.find((sp) => sp.id === id);
    if (!sparkById || sparkById.status !== "available" || sparkById.blockedLeak) {
      pushPickDiagnostic(`invalid_or_unavailable_id:${id}`);
      continue;
    }
    if (validPickIds.includes(id)) continue;
    if (!isSparkPrerequisiteMet(sparkById, next.macro.sparks)) {
      pushPickDiagnostic(`prerequisite_blocked:${id}`);
      continue;
    }
    // P2 Unified Prerequisite Review Gate: reject newly unlocked dependent sparks that only became eligible
    // AFTER this turn's consumption (Sync never saw them in this turn's prompt), keeping nextD0PickIds
    // and unreviewedUnlockedSparkIds strictly consistent.
    const recheck = premises.needsReview(sparkById, next.micro.topologyDriftFloor);
    if (ambiguous.has(id) || (recheck && !(sync.scene_shifted === false &&
        options.offeredPremises?.has(id) && preTurnEligibleSparkIds.has(id)))) {
      trimmedPickIds.push(id);
      pushPickDiagnostic("premise_unconfirmed:" + id);
      continue;
    }
    if (!preTurnEligibleSparkIds.has(sparkById.id)) {
      trimmedPickIds.push(id);
      pushPickDiagnostic(`unreviewed_unlocked_filtered:${id}`);
      continue;
    }
    if (sparkById.sourceType === "trace") {
      if (sparkById.lastShownFloor === floor) {
        pushPickDiagnostic(`trace_cooldown_or_cap_filtered:${id}`);
        continue;
      }
      if (pickedTraceCount >= 1) {
        trimmedPickIds.push(id);
        pushPickDiagnostic(`trace_cooldown_or_cap_filtered:${id}`);
        continue;
      }
      pickedTraceCount += 1;
    } else {
      if (isStaleBoxPendingReplan) {
        trimmedPickIds.push(id);
        pushPickDiagnostic(`stale_box_filtered:${id}`);
        continue;
      }
      // Respect user-configurable single-turn plot spark cap (default 1, configurable 1/2/3 + optional 1 trace)
      if (pickedPlotCount >= maxPlotPicks) {
        trimmedPickIds.push(id);
        continue;
      }
      pickedPlotCount += 1;
    }
    if (recheck) sparkById.reviewedPremiseAt = floor;
    validPickIds.push(id);
  }
  next.micro.lastTrimmedPickIds = trimmedPickIds;

  const remainingPlotSparks = filterEligibleSparksByPrerequisites(next.macro.sparks)
    .filter((sp) => sp.sourceType !== "trace")
    .sort(
      (a, b) =>
        (SPARK_URGENCY_WEIGHT[b.urgency] || 2) - (SPARK_URGENCY_WEIGHT[a.urgency] || 2) ||
        (a.shownCount || 0) - (b.shownCount || 0)
    );
  next.micro.unreviewedUnlockedSparkIds = remainingPlotSparks
    .filter((sp) => !preTurnEligibleSparkIds.has(sp.id))
    .map((sp) => sp.id);
  const pressureMode: D0PressureMode = options.d0PressureMode || "auto";
  const respectClimaxBlank = options.d0RespectClimaxBlank !== false;
  const rawPressure = typeof sync.d0_pressure === "string" ? sync.d0_pressure.trim() : "";
  const normalizedSyncPressure: D0PressureLevel =
    rawPressure === "guided" || rawPressure === "assertive" ? rawPressure : "subtle";
  const normalizedSyncPressureReason =
    rawPressure === "subtle" || rawPressure === "guided" || rawPressure === "assertive"
      ? String(sync.d0_pressure_reason || "").trim().slice(0, 40)
      : "";

  const rawMode = typeof sync.next_stage_mode === "string" ? sync.next_stage_mode.trim() : "";
  const briefText = typeof sync.brief_for_brain === "string" ? sync.brief_for_brain.trim() : "";
  const isUrgentReplan =
    rawMode === "replan_urgent" || (!rawMode && sync.wake_brain === "urgent");
  let stageMode: "play_picks" | "live_scene" | "decelerate" | "climax_blank" | "replan_now" | "" =
    rawMode === "play_picks" || rawMode === "live_scene" || rawMode === "decelerate" || rawMode === "climax_blank"
      ? rawMode
      : rawMode === "replan_now" || rawMode === "replan_urgent"
        ? "replan_now"
        : "";

  const rawPickFieldMissing =
    !Array.isArray(sync.d0_pick_ids) &&
    !(typeof sync.d0_pick_id === "string" && sync.d0_pick_id.trim().length > 0);
  const expectsPickList =
    rawMode === "play_picks" || (!rawMode && !sync.wake_brain);
  if (rawPickList.length === 0 && expectsPickList) {
    pushPickDiagnostic("raw_empty");
    if (rawPickFieldMissing) {
      pushPickDiagnostic("missing_pick_field");
    }
  }

  if (!stageMode) {
    if (sync.wake_brain === "urgent" || sync.wake_brain === "soft" || sync.wake_brain === true) {
      stageMode = "replan_now";
    } else if (validPickIds.length === 0) {
      stageMode = level === "peak" ? "climax_blank" : "replan_now";
    } else {
      stageMode = "play_picks";
    }
  }

  // Only fall back from soft replan_now to play_picks when Sync selected a real ordinary (non-trace, non-safe-exit)
  // plot spark and did not signal a scene shift, stale pending replan, or explicit urgent replan.
  const hasOrdinaryPlotPick = validPickIds.some((id) => {
    const sp = next.macro.sparks.find((s) => s.id === id);
    return Boolean(sp && sp.sourceType !== "trace" && !sp.isSafeExit);
  });
  if (
    stageMode === "replan_now" &&
    !isUrgentReplan &&
    hasOrdinaryPlotPick &&
    !sync.scene_shifted &&
    !isStaleBoxPendingReplan
  ) {
    stageMode = "play_picks";
  }

  // Record traceable empty-pick diagnostics whenever Sync's pick list resolved to zero valid IDs
  // (or had explicitly filtered IDs before fallback), preserving ALL mixed causes without discarding them.
  next.micro.lastEmptyPickDiagnostics =
    validPickIds.length === 0 && (expectsPickList || pickFilterDiagnostics.length > 0)
      ? [...pickFilterDiagnostics]
      : [];

  let holdingForUnreviewedUnlock = false;
  // An invalid or empty pick never authorises an automatic substitute.
  const authorizedBeat = !changedScene && !isStaleBoxPendingReplan && getActiveDirectedBeat(next.macro.funnel);
  if (stageMode === "play_picks" && validPickIds.length === 0 && !authorizedBeat) {
    if (level === "peak" && respectClimaxBlank) {
      stageMode = "climax_blank";
    } else if (
      next.micro.unreviewedUnlockedSparkIds.length > 0 &&
      !isStaleBoxPendingReplan &&
      !sync.scene_shifted
    ) {
      // Fresh box still holds newly unlocked dependent spark(s) awaiting next-turn Sync review:
      // keep this turn blank without poisoning the box as stale (`staleOnstageDirection`) or waking Brain.
      holdingForUnreviewedUnlock = true;
    } else if (!isStaleBoxPendingReplan && (remainingPlotSparks.length || rawPickList.length)) {
      stageMode = "live_scene";
    } else {
      stageMode = "replan_now";
    }
  }

  const pickedPlotSparks = validPickIds
    .map((id) => next.macro.sparks.find((s) => s.id === id))
    .filter((s): s is SparkItem => Boolean(s && s.sourceType !== "trace"));
  const isSafeExitOnlyPick =
    pickedPlotSparks.length > 0 && pickedPlotSparks.every((s) => Boolean(s.isSafeExit));
  const isMixedSafeExitAutoPick =
    !isSafeExitOnlyPick && pickedPlotSparks.some((s) => Boolean(s.isSafeExit));

  if (pressureMode === "auto") {
    if (stageMode === "play_picks" && !holdingForUnreviewedUnlock) {
      if (isSafeExitOnlyPick) {
        // V5.3.4: Safe-exit cards explicitly selected by Sync must never receive auto guided/assertive push.
        next.micro.lastD0Pressure = "subtle";
        next.micro.lastD0PressureReason =
          normalizedSyncPressure === "subtle" && normalizedSyncPressureReason
            ? normalizedSyncPressureReason
            : "退路卡自动降档轻托";
      } else {
        // In mixed auto picks (`[ordinary, safeExit]`), ordinary advancing card retains its legitimate pressure;
        // firewall.ts independently demotes the accompanying safe-exit card to optional low-pressure framing.
        next.micro.lastD0Pressure = normalizedSyncPressure;
        next.micro.lastD0PressureReason =
          isMixedSafeExitAutoPick && normalizedSyncPressure !== "subtle" && !normalizedSyncPressureReason
            ? "主推进保持原档，同轮退路卡单卡轻托"
            : normalizedSyncPressureReason;
      }
    } else {
      next.micro.lastD0Pressure = "subtle";
      next.micro.lastD0PressureReason = "";
    }
  } else {
    next.micro.lastD0Pressure = "subtle";
    next.micro.lastD0PressureReason = "";
  }

  next.micro.nextDecelerateLens = undefined;
  next.micro.nextNonEventAnchor = "";
  next.micro.nextDecelerateReason = "";
  next.micro.nextD0Reason = "";
  next.micro.nextD0ReasonCode = undefined;

  if (stageMode === "replan_now") {
    const safeWakeReason = typeof sync.wake_reason === "string" ? sync.wake_reason.trim() : "";
    const wakeReasonText = (
      briefText ||
      safeWakeReason ||
      "当前卡片盒已无合适切口或局势翻篇，唤醒总编剧换盒"
    );
    const canHoldSoftReplanInsideCooldown =
      !isUrgentReplan &&
      !changedScene &&
      !isStaleBoxPendingReplan &&
      next.micro.turnsSinceBrain < effectiveCooldown;
    if (canHoldSoftReplanInsideCooldown && remainingPlotSparks.length) {
      next.micro.lastPartnerWakeDecision = "soft";
      next.micro.lastPartnerWakeReason = wakeReasonText;
      next.micro.pendingTopologyChange = false;
      next.micro.topologyChangeReason = "";
      next.micro.nextD0PickIds = [];
      next.micro.nextD0PickId = "";
      next.micro.nextD0Action = "keep_blank";
      next.micro.nextD0Reason = "旧卡未选，冷静期内暂留白待换盒";
      next.micro.nextD0ReasonCode = "cooldown_reserve_hold";
    } else {
      const prevWakeWasUrgent = state.micro.lastPartnerWakeDecision === "urgent";
      next.micro.lastPartnerWakeDecision = isUrgentReplan || prevWakeWasUrgent ? "urgent" : "soft";
      next.micro.lastPartnerWakeReason =
        wakeReasonText || state.micro.lastPartnerWakeReason || "当前卡片盒已失效，待总编剧换盒";
      next.micro.staleOnstageDirection = true;
      if (sync.scene_shifted === true || isUrgentReplan) {
        next.micro.pendingTopologyChange = true;
        next.micro.topologyChangeReason = wakeReasonText;
        next.micro.topologyDriftFloor = floor;
        next.micro.topologyDriftReason = wakeReasonText;
      }
      next.micro.nextD0PickIds = [];
      next.micro.nextD0PickId = "";
      next.micro.nextD0Action = "keep_blank";
    }
  } else if (stageMode === "decelerate") {
    const rawLens = typeof sync.decelerate_lens === "string" ? sync.decelerate_lens.trim().toLowerCase() : "";
    const normalizedLens: DecelerateLens =
      rawLens === "inward_trace" || rawLens === "tabletop_profile" ? rawLens : "air_aftermath";
    const cleanAnchor =
      typeof sync.non_event_anchor === "string" ? sync.non_event_anchor.trim() : "";
    const cleanDecelReason = (
      normalizedSyncPressureReason ||
      briefText ||
      ""
    ).slice(0, 80);
    if (!isStaleBoxPendingReplan) {
      next.micro.lastPartnerWakeDecision = "no";
      next.micro.lastPartnerWakeReason = "";
      next.micro.pendingTopologyChange = false;
      next.micro.topologyChangeReason = "";
    } else if (next.micro.lastPartnerWakeDecision === "no") {
      next.micro.lastPartnerWakeDecision = "soft";
      next.micro.lastPartnerWakeReason =
        next.micro.lastPartnerWakeReason || next.micro.topologyDriftReason || "旧卡盒待总编剧重编";
    }
    next.micro.nextD0PickIds = [];
    next.micro.nextD0PickId = "";
    next.micro.nextD0Action = "decelerate";
    next.micro.nextDecelerateLens = normalizedLens;
    next.micro.nextNonEventAnchor = cleanAnchor;
    next.micro.nextDecelerateReason = cleanDecelReason;
  } else if (stageMode === "live_scene") {
    if (!isStaleBoxPendingReplan) {
      next.micro.lastPartnerWakeDecision = "no";
      next.micro.lastPartnerWakeReason = "";
      next.micro.pendingTopologyChange = false;
      next.micro.topologyChangeReason = "";
    } else if (next.micro.lastPartnerWakeDecision === "no") {
      next.micro.lastPartnerWakeDecision = "soft";
      next.micro.lastPartnerWakeReason =
        next.micro.lastPartnerWakeReason || next.micro.topologyDriftReason || "旧卡盒待总编剧重编";
    }
    next.micro.nextD0PickIds = [];
    next.micro.nextD0PickId = "";
    next.micro.nextD0Action = "keep_blank";
    next.micro.nextD0Reason = expectsPickList && !validPickIds.length
      ? "未选出已核实的切口，按现场续演"
      : "当前现场互动正活跃，暂不插播无关旧卡";
    next.micro.nextD0ReasonCode = "live_scene_continue";
  } else if (stageMode === "climax_blank") {
    if (!respectClimaxBlank && !isStaleBoxPendingReplan && validPickIds.length > 0) {
      next.micro.lastPartnerWakeDecision = "no";
      next.micro.lastPartnerWakeReason = "";
      next.micro.pendingTopologyChange = false;
      next.micro.topologyChangeReason = "";
      next.micro.nextD0PickIds = validPickIds;
      next.micro.nextD0PickId = validPickIds[0];
      next.micro.nextD0Action = "pick";
      if (pressureMode === "auto") {
        next.micro.lastD0Pressure = "subtle";
        next.micro.lastD0PressureReason =
          normalizedSyncPressure === "subtle" && normalizedSyncPressureReason
            ? normalizedSyncPressureReason
            : "高潮/温存期降档轻托";
      }
    } else if (!respectClimaxBlank && !remainingPlotSparks.length) {
      // User disabled climax silence yielding AND no ordinary plot sparks remain: hand off to Brain replenishment
      next.micro.lastPartnerWakeDecision =
        state.micro.lastPartnerWakeDecision === "urgent" ? "urgent" : "soft";
      next.micro.lastPartnerWakeReason =
        briefText ||
        next.micro.lastPartnerWakeReason ||
        "高潮/温存让戏已关闭且盒内无可用切口，唤醒总编剧补卡";
      if (!isStaleBoxPendingReplan) {
        next.micro.pendingTopologyChange = false;
        next.micro.topologyChangeReason = "";
      }
      next.micro.nextD0PickIds = [];
      next.micro.nextD0PickId = "";
      next.micro.nextD0Action = "keep_blank";
    } else {
      if (!isStaleBoxPendingReplan) {
        next.micro.lastPartnerWakeDecision = "no";
        next.micro.lastPartnerWakeReason = "";
        next.micro.pendingTopologyChange = false;
        next.micro.topologyChangeReason = "";
      } else if (next.micro.lastPartnerWakeDecision === "no") {
        next.micro.lastPartnerWakeDecision = "soft";
        next.micro.lastPartnerWakeReason =
          next.micro.lastPartnerWakeReason || next.micro.topologyDriftReason || "旧卡盒待总编剧重编";
      }
      next.micro.nextD0PickIds = [];
      next.micro.nextD0PickId = "";
      next.micro.nextD0Action = "keep_blank";
    }
  } else if (holdingForUnreviewedUnlock) {
    next.micro.lastPartnerWakeDecision = "no";
    next.micro.lastPartnerWakeReason = "";
    next.micro.pendingTopologyChange = false;
    next.micro.topologyChangeReason = "";
    next.micro.nextD0PickIds = [];
    next.micro.nextD0PickId = "";
    next.micro.nextD0Action = "keep_blank";
    next.micro.nextD0Reason = "新解锁切口待下轮场记核验，本轮暂留白";
    next.micro.nextD0ReasonCode = "unreviewed_unlock_hold";
  } else {
    if (!isStaleBoxPendingReplan) {
      next.micro.lastPartnerWakeDecision = "no";
      next.micro.lastPartnerWakeReason = "";
      next.micro.pendingTopologyChange = false;
      next.micro.topologyChangeReason = "";
    } else if (next.micro.lastPartnerWakeDecision === "no") {
      // Stale box still awaiting Brain replan (only valid trace sparks can reach this branch):
      // keep pending replan signals intact so Brain still refreshes the obsolete box.
      next.micro.lastPartnerWakeDecision = "soft";
      next.micro.lastPartnerWakeReason =
        next.micro.lastPartnerWakeReason || next.micro.topologyDriftReason || "旧卡盒待总编剧重编";
    }
    next.micro.nextD0PickIds = validPickIds.slice(0, maxPlotPicks + 1);
    next.micro.nextD0PickId = next.micro.nextD0PickIds[0] || "";
    next.micro.nextD0Action = "pick";
  }

  // Directive-freeze persistence: while new/edited directives have not yet been digested
  // by Brain (appliedDirectivesSig mismatch), Sync still records facts/consumptions/expirations
  // cleanly, but MUST keep old sparks frozen so conflicting pre-directive cards cannot resurrect.
  if (hasUnappliedDirectiveChange(next)) {
    next.micro.nextD0Action = "keep_blank";
    next.micro.nextD0PickIds = [];
    next.micro.nextD0PickId = "";
    next.micro.nextDecelerateLens = undefined;
    next.micro.nextNonEventAnchor = "";
    next.micro.nextDecelerateReason = "";
    next.micro.nextD0Reason = "新钉板方向待重编，暂缓旧切口";
    next.micro.nextD0ReasonCode = "directive_freeze";
  }

  // V5.3.2/V5.3.3 Unified Narrative Funnel (Spread / Candidate / Converged / Directed + sparse player_stance)
  const wasManualPickOrBlank =
    isManualPickReason(state.micro) || isManualBlankReason(state.micro);
  const funnelOutcome = advanceFunnelOnSync({
    funnel: next.macro.funnel,
    reviewedChoice: options.reviewedChoice,
    replyInputFloors: options.replyInputFloors,
    hasReplyInputText: options.hasReplyInputText,
    binding: next.chatBindingKey,
    choiceStance: sync.player_stance,
    sceneShifted: sync.scene_shifted === true,
    nextStageMode: stageMode || rawMode || "play_picks",
    floor,
    isNewFloorAdvance,
    playerStance: sanitizePlayerStance(sync.player_stance),
    directedStep: sync.directed_step,
    hasExplicitDirectorNote: options.hasExplicitDirectorNote,
    isManualOverride: wasManualPickOrBlank,
  });
  next.macro.funnel = funnelOutcome.funnel;
  if (funnelOutcome.convergePierceTriggered) {
    next.micro.pendingConvergePierce = true;
    next.micro.convergePierceReason = funnelOutcome.convergePierceReason;
  } else if (funnelOutcome.softExitTriggered) {
    next.micro.pendingConvergePierce = false;
    next.micro.convergePierceReason = "";
    retireExitedFocusSparks(
      next,
      funnelOutcome.exitedFocus || "",
      funnelOutcome.exitedEntities || [],
      "已离开旧焦点，暂留白承接当前变化", true
    );
  } else if (next.macro.funnel.mode !== "converged" && next.micro.pendingConvergePierce) {
    next.micro.pendingConvergePierce = false;
    next.micro.convergePierceReason = "";
  }

  // V5.3.3 L0 Sparse A02 Two-Column Adjudication + Onstage Camera Presence Reconciliation
  let explicitOnstageA02Ids: string[] = [];
  let explicitOffstageA02Ids: string[] = [];
  let implicitConfrontationA02Ids: string[] = [];
  if (Array.isArray(sync.a02_updates) && sync.a02_updates.length > 0) {
    const a02Res = applySyncA02Updates(next.macro.hardLedgers, sync.a02_updates, floor);
    next.macro.hardLedgers = a02Res.ledgers;
    explicitOnstageA02Ids = a02Res.explicitOnstageIds;
    explicitOffstageA02Ids = a02Res.explicitOffstageIds;
    implicitConfrontationA02Ids = a02Res.implicitConfrontationIds;
  }
  if (Array.isArray(next.macro.hardLedgers) && next.macro.hardLedgers.length > 0) {
    next.macro.hardLedgers = reconcileA02StagePresence(next.macro.hardLedgers, {
      sceneShifted: sync.scene_shifted === true,
      playerStance: sanitizePlayerStance(sync.player_stance),
      factEpistemic: scope.certainty === "confirmed" ? sync.fact_epistemic : "hypothesis",
      explicitOnstageIds: explicitOnstageA02Ids,
      explicitOffstageIds: explicitOffstageA02Ids,
      implicitConfrontationIds: implicitConfrontationA02Ids,
      factLine: typeof sync.fact_line === "string" ? sync.fact_line : "",
      factInvolved: sanitizeStringList(sync.fact_involved),
      playerName: options.playerName,
      floorNow: floor,
    });
  }

  return { state: next, retiredColdIds, trimmedPickIds, settledIds };
}
