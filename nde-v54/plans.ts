import type { BrainUpdatePayload, MacroBoard, NdeV5State, SparkItem, TidalPhase } from "./types";
import { mergeBrainHardLedgers } from "./a02";
import { hasSettledOpening } from "./settlement";
import { applyTracePayoffs, doesFocusMatch, reconcileFunnelOnBrainMerge, sanitizeFunnelLayer } from "./funnel";
import { correctReviewedFacts, rememberInscription, type CorrectionResolver } from "./history";
import {
  appendDormantFacts, mergeBrainClocksDetailed, mergeBrainRelationNotes, sanitizeEpistemicType,
  sanitizeFactCertainty, sanitizeStringList,
} from "./ledger";
import {
  clonePlain, computeDirectivesSig, enforceSlotCaps, normalizeVolumeTitle, resolveCheckpointVault,
  retireExitedFocusSparks, SLOT_CAPS,
} from "./state";

export interface MergeBrainOutcome {
  accepted: boolean;
  reason: string;
  state: NdeV5State;
}

/**
 * Concurrency Baseline Drift Guard:
 * Rejects stale Brain outputs ONLY when a floor-stamped scene/topology drift occurred
 * strictly AFTER baseFloor (prevents sticky-boolean self-interception).
 */
export function mergeBrainPayload(
  currentState: NdeV5State,
  payload: BrainUpdatePayload,
  baseFloor: number,
  isInit: boolean,
  appliedDirectivesSig?: string,
  resolveCorrection?: CorrectionResolver
): MergeBrainOutcome {
  const driftFloor =
    typeof currentState.micro.topologyDriftFloor === "number"
      ? currentState.micro.topologyDriftFloor
      : -1;
  if (!isInit && driftFloor > baseFloor) {
    const driftReason =
      currentState.micro.topologyDriftReason ||
      currentState.micro.topologyChangeReason ||
      "场景/局势已发生重大转折";
    return {
      accepted: false,
      reason: `基线漂移拦截：大脑基于第 ${baseFloor} 楼推演，期间第 ${driftFloor} 楼已发生重大转折（${driftReason}），已丢弃过期规划避免语义撕裂。`,
      state: currentState,
    };
  }

  const next = clonePlain(currentState);
  // Capture legacy saves before even a NO-OP can advance lastBrainFloor.
  if (next.macro.arcWave.nonSpoilerGuard && hasSettledOpening(next.macro))
    next.micro.retiredRelationGuard = true;
  const floorNow = Math.max(baseFloor, next.micro.lastSyncedFloor);
  const prevAppliedSig =
    typeof currentState.macro.appliedDirectivesSig === "string"
      ? currentState.macro.appliedDirectivesSig
      : "";
  const snapshotSig =
    typeof appliedDirectivesSig === "string"
      ? appliedDirectivesSig
      : computeDirectivesSig(next.directives);
  const liveSigNow = computeDirectivesSig(next.directives);
  const isDirectiveReplanRun = !isInit && snapshotSig !== prevAppliedSig;
  const directivesChangedMidFlight = liveSigNow !== snapshotSig;
  const hadExistingAvailableSparks = (currentState.macro.sparks || []).some(
    (s) => s.status === "available" && !s.blockedLeak
  );

  // NO-OP right respected cleanly — EXCEPT when unapplied directives are waiting to be digested:
  // never confirm appliedDirectivesSig or unfreeze conflicting old sparks on a NO-OP!
  if (payload.noop && !isInit) {
    if (isDirectiveReplanRun || directivesChangedMidFlight) {
      next.macro.lastBrainFloor = floorNow;
      next.macro.appliedDirectivesSig = prevAppliedSig;
      if (payload.pacing_note) next.macro.pacingNote = String(payload.pacing_note).trim();
      if (payload.brain_notes) next.macro.latestBrainNotes = String(payload.brain_notes).trim();
      if (payload.arc_wave) {
        next.macro.arcWave = { ...next.macro.arcWave, ...sanitizeArcWavePatch(payload.arc_wave) };
      }
      next.micro.turnsSinceBrain = Math.max(1, currentState.micro.turnsSinceBrain || 1);
      next.micro.nextD0Action = "keep_blank";
      next.micro.nextD0PickId = "";
      next.micro.nextD0PickIds = [];
      next.micro.nextD0Reason = "新钉板方向待重编，暂缓旧切口";
      next.micro.nextD0ReasonCode = "directive_freeze";
      next.micro.nextDecelerateLens = undefined;
      next.micro.nextNonEventAnchor = "";
      next.micro.nextDecelerateReason = "";
      return {
        accepted: false,
        reason: "新钉板待重编期间总编剧返回 NO-OP，未确认生效并已继续冻结旧切口防冲突复活",
        state: next,
      };
    }

    next.macro.lastBrainFloor = floorNow;
    next.macro.appliedDirectivesSig = snapshotSig;
    delete next.micro.lateReview;
    next.micro.turnsSinceBrain = 0;
    next.micro.lastTurnCountedFloor = Math.max(
      floorNow,
      typeof next.micro.lastTurnCountedFloor === "number" ? next.micro.lastTurnCountedFloor : -1
    );
    next.micro.pendingTopologyChange = false;
    next.micro.topologyChangeReason = "";
    // A no-op did not supply a fresh scene.
    next.micro.lastPartnerWakeDecision = "no";
    next.micro.lastPartnerWakeReason = "";
    next.micro.partnerFieldNote = "";
    next.micro.partnerFieldNoteFloor = -1;
    next.micro.nextD0Action = "auto";
    next.micro.nextD0PickId = "";
    next.micro.nextD0PickIds = [];
    next.micro.nextD0Reason = "";
    next.micro.nextD0ReasonCode = undefined;
    next.micro.nextDecelerateLens = undefined;
    next.micro.nextNonEventAnchor = "";
    next.micro.nextDecelerateReason = "";
    next.micro.lastD0Pressure = "subtle";
    next.micro.lastD0PressureReason = "";
    next.micro.lastEmptyPickDiagnostics = [];
    if (payload.pacing_note) next.macro.pacingNote = String(payload.pacing_note).trim();
    if (payload.brain_notes) next.macro.latestBrainNotes = String(payload.brain_notes).trim();
    if (payload.arc_wave) {
      next.macro.arcWave = { ...next.macro.arcWave, ...sanitizeArcWavePatch(payload.arc_wave) };
    }
    return {
      accepted: true,
      reason: `大脑行使留白权（NO-OP）：${payload.noop_reason || "当前节奏良好，不强造新事件"}`,
      state: next,
    };
  }

  const brainDisposedSparks = Array.isArray(payload.sparks);
  const incompleteDirectiveReplan =
    isDirectiveReplanRun && !brainDisposedSparks && hadExistingAvailableSparks;

  // Atomic rejection: if a directive replan failed to review/replace the spark box,
  // abort BEFORE mutating any existing macro planning fields (backstageVault, nonSpoilerGuard,
  // onstageDirection, threads, seeds, clocks, etc.), keeping only the freeze & diagnostic note.
  if (incompleteDirectiveReplan) {
    next.macro.lastBrainFloor = floorNow;
    next.macro.appliedDirectivesSig = prevAppliedSig;
    if (typeof payload.brain_notes === "string" && payload.brain_notes.trim()) {
      next.macro.latestBrainNotes = payload.brain_notes.trim();
    }
    next.micro.turnsSinceBrain = Math.max(1, currentState.micro.turnsSinceBrain || 1);
    next.micro.nextD0Action = "keep_blank";
    next.micro.nextD0PickId = "";
    next.micro.nextD0PickIds = [];
    next.micro.nextD0Reason = "新钉板方向待重编，暂缓旧切口";
    next.micro.nextD0ReasonCode = "directive_freeze";
    next.micro.nextDecelerateLens = undefined;
    next.micro.nextNonEventAnchor = "";
    next.micro.nextDecelerateReason = "";
    return {
      accepted: false,
      reason: "新钉板重编未返回重审后的切口卡盒，已保留原有宏观规划并继续冻结旧切口防冲突复活",
      state: next,
    };
  }

  if (isInit) {
    next.macro.initialized = true;
    next.macro.initializedAtFloor = floorNow;
    next.macro.volumeStartFloor = floorNow;
  }

  next.macro.lastBrainFloor = floorNow;
  next.macro.appliedDirectivesSig = snapshotSig;
  delete next.micro.lateReview;
  next.micro.turnsSinceBrain = directivesChangedMidFlight
    ? Math.max(1, currentState.micro.turnsSinceBrain || 1)
    : 0;
  next.micro.lastTurnCountedFloor = Math.max(
    floorNow,
    typeof next.micro.lastTurnCountedFloor === "number" ? next.micro.lastTurnCountedFloor : -1
  );
  next.micro.pendingTopologyChange = false;
  next.micro.topologyChangeReason = "";
  next.micro.topologyDriftFloor = -1;
  next.micro.topologyDriftReason = "";
  next.micro.lastPartnerWakeDecision = "no";
  next.micro.lastPartnerWakeReason = "";
  next.micro.partnerFieldNote = "";
  next.micro.partnerFieldNoteFloor = -1;
  if (directivesChangedMidFlight) {
    next.micro.nextD0Action = "keep_blank";
    next.micro.nextD0PickId = "";
    next.micro.nextD0PickIds = [];
    next.micro.nextD0Reason = "新钉板方向待重编，暂缓旧切口";
    next.micro.nextD0ReasonCode = "directive_freeze";
  } else {
    next.micro.nextD0Action = "auto";
    next.micro.nextD0PickId = "";
    next.micro.nextD0PickIds = [];
    next.micro.nextD0Reason = "";
    next.micro.nextD0ReasonCode = undefined;
  }
  next.micro.nextDecelerateLens = undefined;
  next.micro.nextNonEventAnchor = "";
  next.micro.nextDecelerateReason = "";
  next.micro.lastD0Pressure = "subtle";
  next.micro.lastD0PressureReason = "";
  next.micro.unreviewedUnlockedSparkIds = [];
  next.micro.lastEmptyPickDiagnostics = [];

  for (const sp of next.macro.sparks) {
    delete sp.reviewFromFloor;
    delete sp.redraft;
  }
  const existingConsumed = next.macro.sparks.filter((s) => s.status === "consumed");
  const consumedLower = new Set(
    existingConsumed.map((s) => s.id.trim().toLowerCase()).filter(Boolean)
  );
  const usedIds = new Set<string>(next.macro.sparks.map((s) => s.id).filter(Boolean));

  // Unify focus adjudication BEFORE merging onstage framing or minting sparks so a rejected
  // old-focus reactivation NEVER leaks rejected-focus onstage pressure/posture/guardrails or
  // untagged depth cards into Sync / @D0 while still allowing backstage world state to evolve.
  const prevFunnel = next.macro.funnel;
  const prevConverged = prevFunnel?.mode === "converged" ? prevFunnel.converged : null;
  const nextFunnel = reconcileFunnelOnBrainMerge(
    prevFunnel,
    payload.funnel_directive,
    floorNow,
    isInit,
    {
      recentFacts: next.micro.recentFacts,
      consumedSparks: existingConsumed,
    }
  );
  next.macro.funnel = nextFunnel;

  const requestedConvergeFocus =
    !isInit && payload.funnel_directive?.action === "converge"
      ? (payload.funnel_directive.focus || "").trim()
      : "";
  const convergeDirectiveAccepted = Boolean(
    requestedConvergeFocus &&
      nextFunnel.mode === "converged" &&
      nextFunnel.converged &&
      doesFocusMatch(
        nextFunnel.converged.focus,
        nextFunnel.converged.entities || [],
        requestedConvergeFocus,
        nextFunnel.converged.landedL0Summary ? [nextFunnel.converged.landedL0Summary] : []
      )
  );
  const convergeDirectiveRejected = Boolean(requestedConvergeFocus) && !convergeDirectiveAccepted;

  const keepNonRejectedPrevOnstage = (prevText: string): string => {
    const clean = String(prevText || "").trim();
    if (!clean) return "";
    if (requestedConvergeFocus && doesFocusMatch(requestedConvergeFocus, [], clean, [])) {
      return "";
    }
    return clean;
  };

  next.macro.pendingRejectedReplan = false;
  const prevVolumeTitle = normalizeVolumeTitle(next.macro.arcWave.volumeTitle || "");
  const prevVolumeNumber = next.macro.arcWave.volumeNumber || 1;
  const prevDirectorPitch = (next.macro.directorPitch || "").trim();
  const prevOnstageDirection = (next.macro.onstageDirection || "").trim();
  const prevPacingNote = (next.macro.pacingNote || "").trim();
  const prevNonSpoilerGuard = (next.macro.arcWave.nonSpoilerGuard || "").trim();
  const prevWorldGravity = (next.macro.arcWave.worldGravity || "").trim();
  const prevStaleOnstage = Boolean(next.micro.staleOnstageDirection);

  if (convergeDirectiveRejected) {
    // Keep existing onstage presentation (if unrelated to the rejected focus) and preserve
    // staleOnstageDirection so rejected-focus atmosphere/posture never overrides the live scene.
    next.macro.directorPitch = keepNonRejectedPrevOnstage(prevDirectorPitch);
    next.macro.onstageDirection = keepNonRejectedPrevOnstage(prevOnstageDirection);
    next.macro.pacingNote = keepNonRejectedPrevOnstage(prevPacingNote);
    next.macro.arcWave.nonSpoilerGuard = keepNonRejectedPrevOnstage(prevNonSpoilerGuard);
    next.macro.arcWave.worldGravity = keepNonRejectedPrevOnstage(prevWorldGravity);
    next.micro.staleOnstageDirection = prevStaleOnstage;
    next.micro.topologyDriftFloor = driftFloor;
    next.micro.topologyDriftReason = currentState.micro.topologyDriftReason;
  } else {
    next.micro.staleOnstageDirection = false;
    next.macro.onstageDirection = "";
    next.macro.pacingNote = "";
    next.macro.directorPitch = "";
    next.macro.arcWave.nonSpoilerGuard = "";
    next.macro.arcWave.worldGravity = "";
    if (typeof payload.director_pitch === "string" && payload.director_pitch.trim()) {
      next.macro.directorPitch = payload.director_pitch.trim();
    }
    if (typeof payload.onstage_direction === "string" && payload.onstage_direction.trim()) {
      next.macro.onstageDirection = payload.onstage_direction.trim();
    }
  }
  const hasExistingVault = Boolean(String(next.macro.backstageVault || "").trim());
  if (payload.vault_op === "keep" && !isInit && hasExistingVault) {
    // Byte-identical preservation for KV-cache prefix stability; update 3-box Review Valve counter
    next.macro.consecutiveVaultKeeps = payload.vault_reviewed
      ? 0
      : (typeof next.macro.consecutiveVaultKeeps === "number" ? next.macro.consecutiveVaultKeeps : 0) + 1;
  } else if (typeof payload.backstage_vault === "string" && payload.backstage_vault.trim()) {
    next.macro.backstageVault = payload.backstage_vault.trim();
    next.macro.consecutiveVaultKeeps = 0;
  }
  if (typeof payload.brain_notes === "string" && payload.brain_notes.trim()) {
    next.macro.latestBrainNotes = payload.brain_notes.trim();
  }
  if (payload.isolation_axis === "spatial" || payload.isolation_axis === "timeline") {
    next.macro.isolationAxis = payload.isolation_axis;
  }

  if (payload.genre_dna) {
    next.macro.genreDNA = { ...next.macro.genreDNA, ...payload.genre_dna };
  }
  if (payload.arc_wave && !convergeDirectiveRejected) {
    const patch = sanitizeArcWavePatch(payload.arc_wave);
    const nextTitle = typeof patch.volumeTitle === "string" ? patch.volumeTitle.trim() : "";
    // Only advance volumeNumber & auto-inscribe a chapter milestone when the Brain EXPLICITLY
    // signals a new volume (`新卷：...`) AND we are transitioning from a non-rejected completed volume!
    const hasExplicitNewVolume =
      !isInit &&
      payload.advance_volume === true &&
      Boolean(prevVolumeTitle) &&
      Boolean(prevDirectorPitch) &&
      Boolean(nextTitle) &&
      nextTitle !== prevVolumeTitle &&
      typeof patch.volumeNumber !== "number";
    next.macro.arcWave = { ...next.macro.arcWave, ...patch };
    if (hasExplicitNewVolume) {
      next.macro.arcWave.volumeNumber = prevVolumeNumber + 1;
      next.macro.volumeStartFloor = floorNow;
      if (!currentState.macro.pendingRejectedReplan) {
        rememberInscription(next.macro, "PITCH", prevVolumeNumber, floorNow, `《${prevVolumeTitle}》${prevDirectorPitch}`);
      }
    }
  }

  // A new box may repeat the old guard verbatim. It can offer its own first
  // card, but only a replacement guard starts a new relationship snapshot.
  const guard = (next.macro.arcWave.nonSpoilerGuard || "").trim();
  if (isInit || !guard || guard !== prevNonSpoilerGuard) delete next.micro.retiredRelationGuard;
  else if (prevStaleOnstage || driftFloor >= 0 || next.micro.retiredPremiseFrame)
    next.micro.retiredRelationGuard = true;

  if (!isInit && Array.isArray(next.micro.improvSeeds)) {
    next.micro.improvSeeds = next.micro.improvSeeds
      .filter((it) => !it.digested || (it.digestedAtFloor ?? -1) >= floorNow)
      .map((it) => (it.floor <= floorNow ? { ...it, digested: true, digestedAtFloor: floorNow } : it));
  }

  if (!convergeDirectiveRejected && typeof payload.pacing_note === "string" && payload.pacing_note.trim()) {
    next.macro.pacingNote = payload.pacing_note.trim();
  }

  if (!isInit && Array.isArray(payload.new_milestones)) {
    for (const m of payload.new_milestones) {
      if (m && typeof m.inscription === "string" && m.inscription.trim()) {
        rememberInscription(next.macro, "BRAIN", next.macro.arcWave.volumeNumber, floorNow, m.inscription.trim());
      }
    }
  }

  if (Array.isArray(payload.threads)) {
    next.macro.threads = payload.threads.filter((t) => t && t.id && t.title);
  }
  if (Array.isArray(payload.character_arcs)) {
    next.macro.characterArcs = payload.character_arcs.filter((c) => c && c.name);
  }
  if (Array.isArray(payload.seeds)) {
    // Preserve already-confirmed planted/brewing floors from micro sync
    const existingById = new Map(next.macro.seeds.map((s) => [s.id, s]));
    next.macro.seeds = payload.seeds
      .filter((s) => s && s.id && s.onstage_spark)
      .map((s) => {
        const prev = existingById.get(s.id);
        return {
          ...s,
          plantedFloor: prev?.plantedFloor ?? s.plantedFloor ?? null,
          lastEchoFloor: prev?.lastEchoFloor ?? s.lastEchoFloor ?? null,
        };
      });
  }
  if (Array.isArray(payload.clocks) && payload.clocks.length > 0) {
    const validLegacyClocks = payload.clocks.filter((c) => c && c.id && c.title);
    if (validLegacyClocks.length > 0) {
      next.macro.clocks = mergeBrainClocksDetailed(
        next.macro.clocks,
        validLegacyClocks,
        floorNow
      ).clocks;
    }
  }
  if (Array.isArray(payload.clock_updates) && payload.clock_updates.length > 0) {
    next.macro.clocks = mergeBrainClocksDetailed(
      next.macro.clocks,
      payload.clock_updates,
      floorNow
    ).clocks;
  }
  if (Array.isArray(payload.relation_notes) && payload.relation_notes.length > 0) {
    next.macro.relationNotes = mergeBrainRelationNotes(
      next.macro.relationNotes,
      payload.relation_notes,
      floorNow
    );
  }
  if (Array.isArray(payload.archived_facts) && payload.archived_facts.length > 0) {
    const incomingDormant = payload.archived_facts
      .filter((af) => af && typeof af.fact === "string" && af.fact.trim())
      .map((af) => ({
        id: "",
        floor:
          typeof af.floor === "number" && Number.isFinite(af.floor) && af.floor >= 0
            ? Math.round(af.floor)
            : floorNow,
        fact: af.fact.trim(),
        epistemicType: sanitizeEpistemicType(af.epistemicType, "fact"),
        certainty: sanitizeFactCertainty(af.certainty, "confirmed"),
        ...(af.involvedEntities && af.involvedEntities.length > 0
          ? { involvedEntities: sanitizeStringList(af.involvedEntities) }
          : {}),
        ...(af.holders && af.holders.length > 0
          ? { holders: sanitizeStringList(af.holders) }
          : {}),
        ...(af.relatedIds && af.relatedIds.length > 0
          ? { relatedIds: sanitizeStringList(af.relatedIds, 6, 48) }
          : {}),
        ...(typeof af.evidence === "string" && af.evidence.trim()
          ? { evidence: af.evidence.trim() }
          : {}),
        source: "brain" as const,
        archivedAtFloor: floorNow,
      }));
    next.macro.dormantFacts = appendDormantFacts(next.macro.dormantFacts, incomingDormant);
  }
  if (!isInit) correctReviewedFacts(next, baseFloor, payload.fact_corrections, resolveCorrection);

  if (Array.isArray(payload.trace_payoffs) && payload.trace_payoffs.length > 0) {
    next.macro.plantedTraces = applyTracePayoffs(
      next.macro.plantedTraces,
      payload.trace_payoffs,
      floorNow
    );
  }

  // V5.3.3 Brain on-demand legislation for A02 qualitative hard ledgers (also tracks staleBoxes for auto-dormant)
  if (
    (Array.isArray(payload.hard_ledger_updates) && payload.hard_ledger_updates.length > 0) ||
    (Array.isArray(next.macro.hardLedgers) && next.macro.hardLedgers.length > 0)
  ) {
    next.macro.hardLedgers = mergeBrainHardLedgers(
      next.macro.hardLedgers,
      payload.hard_ledger_updates,
      floorNow,
      convergeDirectiveRejected
        ? {
            rejectedFocus: requestedConvergeFocus,
            focusMatcher: (f, t) => doesFocusMatch(f, [], t, []),
          }
        : undefined
    );
  }

  if (Array.isArray(payload.sparks)) {
    delete next.micro.retiredPremiseFrame;
    const freshSparks: SparkItem[] = [];
    const indexToMintedId = new Map<number, string>();
    const layerToMintedId = new Map<string, string>();
    for (let idx = 0; idx < payload.sparks.length; idx++) {
      const s = payload.sparks[idx];
      if (!s || typeof s.onstage_spark !== "string" || !s.onstage_spark.trim()) continue;
      let id = typeof s.id === "string" ? s.id.trim() : "";
      if (id && consumedLower.has(id.toLowerCase())) {
        continue; // Anti-resurrection: never resurrect an already-consumed spark ID
      }
      if (!id) {
        id = `SP_${floorNow}_${idx + 1}`;
        let rev = 2;
        while (usedIds.has(id) || consumedLower.has(id.toLowerCase())) {
          id = `SP_${floorNow}r${rev++}_${idx + 1}`;
        }
      }
      usedIds.add(id);
      indexToMintedId.set(idx + 1, id);

      const funnelLayer = sanitizeFunnelLayer(s.funnel_layer);
      if (funnelLayer && !layerToMintedId.has(funnelLayer)) {
        layerToMintedId.set(funnelLayer, id);
      }
      const resolvedRequires: string[] = [];
      if (Array.isArray(s.requires_spark_ids)) {
        for (const rawReq of s.requires_spark_ids) {
          const tok = String(rawReq || "").trim();
          if (!tok) continue;
          const idxM = tok.match(/^#?(\d+)$/);
          if (idxM) {
            const mapped = indexToMintedId.get(Number(idxM[1]));
            if (mapped && mapped !== id) resolvedRequires.push(mapped);
            continue;
          }
          const layerTok = sanitizeFunnelLayer(tok);
          if (layerTok) {
            const mapped = layerToMintedId.get(layerTok);
            if (mapped && mapped !== id) resolvedRequires.push(mapped);
            continue;
          }
          if (tok !== id) resolvedRequires.push(tok);
        }
      }
      const explicitFocusTag =
        typeof s.focus_tag === "string" && s.focus_tag.trim()
          ? s.focus_tag.trim().slice(0, 48)
          : "";
      const focusTag = !s.is_safe_exit && funnelLayer && nextFunnel.converged?.choice && !convergeDirectiveRejected
        ? nextFunnel.converged.focus : explicitFocusTag
        ? explicitFocusTag
        : !s.is_safe_exit && funnelLayer
          ? convergeDirectiveRejected
            ? requestedConvergeFocus.slice(0, 48)
            : nextFunnel.converged?.focus
              ? nextFunnel.converged.focus.slice(0, 48)
              : undefined
          : undefined;

      freshSparks.push({
        id,
        sourceType: s.sourceType || "thread",
        sourceId: s.sourceId || "",
        urgency: s.urgency === "ready" ? "ready" : "brewing",
        onstage_spark: s.onstage_spark.trim(),
        trigger_hint: (s.trigger_hint || "气氛自然契合时").trim(),
        ...(s.character_stance?.trim()
          ? { characterStance: s.character_stance.trim() }
          : {}),
        ...(funnelLayer ? { funnelLayer } : {}),
        ...(resolvedRequires.length > 0
          ? { requiresSparkIds: Array.from(new Set(resolvedRequires)) }
          : {}),
        ...(focusTag ? { focusTag } : {}),
        ...(s.is_safe_exit ? { isSafeExit: true } : {}),
        engagement: "neutral",
        engagedTurns: 0,
        shownCount: 0,
        status: "available",
        createdFloor: floorNow,
      });
    }
    const prevSparksSnapshot = next.macro.sparks.slice();
    const freshIdsLower = new Set(
      freshSparks.map((s) => s.id.trim().toLowerCase()).filter(Boolean)
    );
    const freshReferencedReqIds = new Set<string>();
    for (const s of freshSparks) {
      if (!Array.isArray(s.requiresSparkIds)) continue;
      const selfId = s.id.trim().toLowerCase();
      for (const reqId of s.requiresSparkIds) {
        const cleanReq = String(reqId || "").trim().toLowerCase();
        if (cleanReq && cleanReq !== selfId) {
          freshReferencedReqIds.add(cleanReq);
        }
      }
    }

    const baseRetainedConsumed =
      freshSparks.length > 0
        ? existingConsumed
            .filter((s) => (s.createdFloor || 0) >= floorNow - 24)
            .sort((a, b) => (b.createdFloor || 0) - (a.createdFloor || 0))
            .slice(0, 6)
        : existingConsumed
            .slice()
            .sort((a, b) => (b.createdFloor || 0) - (a.createdFloor || 0))
            .slice(0, 6);
    const retainedConsumedIds = new Set(
      baseRetainedConsumed.map((s) => s.id.trim().toLowerCase()).filter(Boolean)
    );
    const extraReferencedConsumed = existingConsumed.filter((s) => {
      const low = s.id.trim().toLowerCase();
      return Boolean(
        low &&
          freshReferencedReqIds.has(low) &&
          !retainedConsumedIds.has(low) &&
          !freshIdsLower.has(low)
      );
    });
    const retainedConsumed = [...baseRetainedConsumed, ...extraReferencedConsumed];
    for (const s of extraReferencedConsumed) {
      const low = s.id.trim().toLowerCase();
      if (low) retainedConsumedIds.add(low);
    }

    // If any newly minted spark explicitly references an unconsumed prerequisite from the
    // previous box (expired, cold, or unconsumed available dropped during replan), carry over
    // a non-available tombstone so cross-box references never falsely unlock.
    const retainedCrossBoxUnmet: SparkItem[] = [];
    const crossBoxSeen = new Set<string>([...freshIdsLower, ...retainedConsumedIds]);
    for (const prev of prevSparksSnapshot) {
      if (prev.status === "consumed") continue;
      const low = prev.id.trim().toLowerCase();
      if (!low || !freshReferencedReqIds.has(low) || crossBoxSeen.has(low) || consumedLower.has(low)) {
        continue;
      }
      crossBoxSeen.add(low);
      retainedCrossBoxUnmet.push({
        ...prev,
        status: prev.status === "cold" ? "cold" : "expired",
        inProgress: false,
        inProgressFloor: undefined,
        inProgressSummary: undefined,
      });
    }

    next.macro.sparks = [...freshSparks, ...retainedConsumed, ...retainedCrossBoxUnmet];
    next.macro.intentionalEmptyBox =
      freshSparks.length === 0 && !convergeDirectiveRejected && !directivesChangedMidFlight;
  }

  // P1-3: Apply exited-focus spark cleanup on Brain cold-abort/exit AND on rejected
  // ungrounded self-reactivation (whether in `spread`, unrelated `candidate`, or another
  // active `converged` focus) so stale depth cards never leak into @D0 or Sync pools.
  if (prevConverged && nextFunnel.mode === "spread") {
    retireExitedFocusSparks(
      next,
      prevConverged.focus,
      prevConverged.entities || [],
      "旧焦点已自动放手退出收束，暂留白承接铺开节奏"
    );
  } else if (convergeDirectiveRejected) {
    retireExitedFocusSparks(
      next,
      requestedConvergeFocus,
      [],
      "已拦截无新玩家投入证据的旧焦点重启，保持当前节奏"
    );
  }
  next.micro.pendingConvergePierce = false;
  next.micro.convergePierceReason = "";

  if (payload.ambient_trace === null) {
    next.macro.sparks = next.macro.sparks.filter(
      (s) => !(s.sourceType === "trace" && s.status === "available")
    );
  } else if (
    payload.ambient_trace &&
    typeof payload.ambient_trace.motif === "string" &&
    payload.ambient_trace.motif.trim() &&
    !(
      convergeDirectiveRejected &&
      doesFocusMatch(
        requestedConvergeFocus,
        [],
        `${payload.ambient_trace.focus || ""} ${payload.ambient_trace.motif}`,
        []
      )
    )
  ) {
    next.macro.sparks = next.macro.sparks.filter(
      (s) => !(s.sourceType === "trace" && s.status === "available")
    );
    let traceId = `TR_${floorNow}_1`;
    let rev = 2;
    while (usedIds.has(traceId) || consumedLower.has(traceId.toLowerCase())) {
      traceId = `TR_${floorNow}r${rev++}_1`;
    }
    usedIds.add(traceId);
    next.macro.sparks.push({
      id: traceId,
      sourceType: "trace",
      sourceId: String(payload.ambient_trace.focus || "暗线埋点").trim().slice(0, 48),
      urgency: "brewing",
      onstage_spark: payload.ambient_trace.motif.trim(),
      trigger_hint: String(payload.ambient_trace.carrier || "当前场景自然契合时").trim(),
      engagement: "neutral",
      engagedTurns: 0,
      shownCount: 0,
      status: "available",
      createdFloor: floorNow,
    });
  }
  next.macro.ambientTrace = null;

  // Ensure directorPitch always has a clean spoiler-free fallback for UI Pitch Card
  if (!next.macro.directorPitch) {
    next.macro.directorPitch = (
      next.macro.pacingNote ||
      next.macro.onstageDirection ||
      next.macro.arcWave.volumeTitle ||
      ""
    );
  }

  // Record a baseline tension sample from tidalPhase on brain_init / brain_tick when this floor
  // hasn't been sampled by Partner Sync yet (so opening init & single-model mode never leave the tension curve blank).
  if (floorNow >= 0) {
    const history = Array.isArray(next.micro.tensionHistory) ? next.micro.tensionHistory : [];
    const lastEntry = history[history.length - 1];
    if (!lastEntry || lastEntry.floor !== floorNow) {
      const phase = next.macro.arcWave.tidalPhase;
      const level = phase === "peak" ? "peak" : phase === "rising" ? "friction" : "calm";
      history.push({ floor: floorNow, level });
      next.micro.tensionHistory = history.slice(-SLOT_CAPS.MAX_TENSION_HISTORY);
    }
  }

  next.macro = enforceSlotCaps(next.macro);
  return {
    accepted: true,
    reason: isInit
      ? directivesChangedMidFlight
        ? "开卷编排已完成（推演期间检测到新钉板变更，已暂缓旧切口待下轮重编）"
        : "开卷编排已完成并建立导演便签与生态板"
      : directivesChangedMidFlight
        ? "宏观编排已落盘（推演期间检测到新钉板变更，已保持旧切口冻结待下轮重编）"
        : "宏观动态重编已安全合入生态板",
    state: next,
  };
}

/**
 * Records a player rejection into a 1-line blacklist summary (prevents amnesia repeats)
 * and strips the rejected full draft prose (breaks LLM anchoring inertia),
 * while strictly preserving load-bearing walls (`load_bearing` sparks & active threads).
 */
export function recordRejectedDraft(
  state: NdeV5State,
  reason: string,
  floor: number
): NdeV5State {
  const next = clonePlain(state);
  const cleanReason = String(reason || "方向不对味，另辟蹊径").trim().slice(0, 160);
  const vol = (next.macro.arcWave.volumeTitle || "").trim();
  const pitch = (next.macro.directorPitch || "").trim();
  const pitchLine = vol && pitch && !pitch.includes(vol) ? `《${vol}》${pitch}` : pitch || vol;
  const summaryParts = [
    pitchLine,
    !pitchLine
      ? next.macro.sparks
          .filter((s) => s.status === "available" && s.sourceType !== "trace")
          .slice(0, 2)
          .map((s) => s.onstage_spark.slice(0, 32))
          .join(" / ")
      : "",
  ].filter(Boolean);
  const summary = (summaryParts.join(" — ") || "上一版编排草案").slice(0, 150);

  const existing = Array.isArray(next.macro.rejectedDrafts) ? next.macro.rejectedDrafts : [];
  existing.push({
    summary,
    reason: cleanReason,
    floor,
    timestamp: Date.now(),
  });
  next.macro.rejectedDrafts = existing.slice(-SLOT_CAPS.MAX_REJECTED_DRAFTS);
  next.macro.pendingRejectedReplan = true;

  // Break anchoring inertia: strip the rejected draft prose while preserving prior long-range backstageVault
  const priorVaultCp = [...(next.checkpoints || [])]
    .reverse()
    .find(
      (cp) =>
        cp.floor < next.macro.lastBrainFloor &&
        resolveCheckpointVault(next, cp).trim().length > 0
    );
  next.macro.latestBrainNotes = "";
  next.macro.backstageVault = priorVaultCp ? resolveCheckpointVault(next, priorVaultCp) : "";
  next.macro.onstageDirection = "";
  next.macro.directorPitch = "";
  if (priorVaultCp?.macro?.arcWave) {
    next.macro.arcWave = {
      ...next.macro.arcWave,
      volumeTitle: priorVaultCp.macro.arcWave.volumeTitle,
      volumeNumber: priorVaultCp.macro.arcWave.volumeNumber,
      nonSpoilerGuard: priorVaultCp.macro.arcWave.nonSpoilerGuard || "",
      worldGravity: priorVaultCp.macro.arcWave.worldGravity || "",
    };
  } else {
    next.macro.arcWave = {
      ...next.macro.arcWave,
      volumeTitle: "",
      nonSpoilerGuard: "",
      worldGravity: "",
    };
  }
  next.macro.sparks = next.macro.sparks.filter((s) => s.status === "consumed");
  for (const sp of next.macro.sparks) delete sp.reviewFromFloor;
  next.macro.ambientTrace = null;

  return next;
}

function sanitizeArcWavePatch(patch: Partial<MacroBoard["arcWave"]>): Partial<MacroBoard["arcWave"]> {
  const validPhases: TidalPhase[] = ["seeding", "rising", "peak", "aftermath"];
  const out: Partial<MacroBoard["arcWave"]> = { ...patch };
  if (out.tidalPhase && !validPhases.includes(out.tidalPhase)) {
    delete out.tidalPhase;
  }
  if (typeof out.volumeTitle === "string") {
    out.volumeTitle = normalizeVolumeTitle(out.volumeTitle);
  }
  return out;
}
