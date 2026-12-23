import {
  ingestChronicleBaseline,
  projectChronicleAtFloor,
  type ProjectedChronicleView,
} from "../../curator/chronicle";
import {
  auditPayloadForSecretLeaks,
  buildChronicleStateInputPayload,
  buildPlayerSafeChronicleInput,
  computeChronicleFingerprint,
  computeProductionStateDigest,
  extractCuratorChatTurns,
  validateAsyncCommitAgainstLiveTimeline,
} from "../../curator/isolation";
import {
  commitOffscreenSimulationProposal,
  deriveOffscreenContextFromSnapshot,
  runDeterministicOffscreenReadinessCheck,
  type OffscreenSimulationProposal,
} from "../../curator/offscreen";
import type {
  HardLedgerStatus,
  WorldClock,
} from "../../nde-v5/types";
import { createDefaultState } from "../../nde-v5/state";
import type {
  AsyncCommitValidation,
  BrainReunionCandidate,
  CharacterPresenceState,
  ChronicleBranchFingerprint,
  CuratorSourceBundle,
  DerivedOffscreenActorEvidence,
  DerivedOffscreenContextReport,
  OffscreenEcologyStore,
  OffscreenSimulationRun,
  ParticipationPolicy,
  ProductionIsolationReceipt,
  WorldChronicleStore,
} from "../../curator/types";

/**
 * Minimal Read-Only Reunion Bridge & Structured Invalidation Layer (V5.4 Build D · P1-E Prototype)
 *
 * Architectural boundaries:
 * - STRICTLY READ-ONLY against `NdeV5State` (zero mutation to production state, zero write-back).
 * - NEVER injects directly into `@D0`, NEVER forces an NPC onstage, NEVER treats candidate
 *   review-status changes as occurred facts.
 * - ZERO natural-language wordlists, regex keyword matching, or floor-count heuristics.
 *   Every readiness, premise, and branch-isolation check uses structured state/fingerprint fields only.
 */

export type PrototypeArtifactSourceTag =
  | "deterministic_curator_code"
  | "deterministic_bridge_adapter"
  | "manual_offscreen_proposal"
  | "simulated_public_prose"
  | "handcrafted_fixture";

export type StructuredAppointmentState =
  | "window_open"
  | "returned_early"
  | "missed_window"
  | "premise_interrupted";

export interface LiveReunionContext {
  /** Structured elapsed in-world days since the departure anchor (NOT guessed from floor count). */
  elapsedDays: number;
  /** Structured current appointment/return state supplied by scenario or future live host state. */
  appointmentState: StructuredAppointmentState;
  /** Optional explicit presence confirmations from Track A Chronicle or scene state (never guessed from floor count). */
  explicitPresenceByActor?: Record<string, CharacterPresenceState>;
  /** Evolution IDs already confirmed to have landed in independent public prose. */
  publiclyLandedEvolutionIds?: string[];
  /** Optional floor where public reunion prose actually landed. */
  publicReunionFloor?: number;
}

/**
 * Structured, wordlist-free premise predicate for a `BrainReunionCandidate`.
 * Evaluated deterministically against live `NdeV5State` clocks/hardLedgers and `LiveReunionContext`.
 */
export type StructuredReunionPremise =
  | {
      id: string;
      kind: "elapsed_days_range";
      label: string;
      minDays?: number;
      maxDays?: number;
    }
  | {
      id: string;
      kind: "clock_state";
      label: string;
      clockId: string;
      allowedStatuses: Array<WorldClock["status"]>;
      minProgress?: number;
      maxProgress?: number;
    }
  | {
      id: string;
      kind: "hard_ledger_status";
      label: string;
      ledgerId: string;
      allowedStatuses: HardLedgerStatus[];
    }
  | {
      id: string;
      kind: "appointment_state";
      label: string;
      allowedStates: StructuredAppointmentState[];
    }
  | {
      id: string;
      kind: "actor_departure_confirmed";
      label: string;
      actorName: string;
    };

export interface ReunionCandidateBinding {
  candidateId: string;
  evolutionId: string;
  actorName: string;
  participationPolicy: ParticipationPolicy;
  /** Full-input branch fingerprint captured when the offscreen candidate was created. */
  sourceFingerprint: ChronicleBranchFingerprint;
  /** Structured premises that MUST hold on the live timeline for this candidate to remain valid. */
  premises: StructuredReunionPremise[];
}

export interface PremiseCheckResult {
  premiseId: string;
  label: string;
  passed: boolean;
  actualSummary: string;
  failureReason?: string;
}

export type ReunionBridgeStatus =
  | "eligible_for_brain_review"
  | "withdrawn_premise_invalidated"
  | "withdrawn_branch_diverged"
  | "resolved_in_public_prose"
  | "dismissed_by_reviewer";

export interface BrainPrivateCandidatePacket {
  sourceTag: "deterministic_bridge_adapter";
  candidateId: string;
  evolutionId: string;
  actorName: string;
  targetFocus: string;
  participationPolicy: ParticipationPolicy;
  /** Original Track B review status (changing this NEVER means the event occurred!). */
  trackBReviewStatus: BrainReunionCandidate["reviewStatus"];
  /** Deterministic bridge verdict computed against live timeline + structured premises. */
  bridgeStatus: ReunionBridgeStatus;
  needsReReview: boolean;
  withdrawalReasons: string[];
  branchValidation: AsyncCommitValidation;
  premiseChecks: PremiseCheckResult[];
  naturalTriggerCondition: string;
  spoilerSafeSurfaceCue: string;
  /** STRICTLY BACKSTAGE-ONLY — physically omitted from `PlayerVisibleReunionView`. */
  backstageContextForBrain: string;
  safetyGuarantees: {
    directToD0: false;
    forcesNpcOnstage: false;
    mutatesProductionState: false;
    reviewStatusChangeMeansOccurred: false;
    promotesToChronicleAutomatically: false;
  };
}

export interface PlayerVisibleReunionView {
  sourceTag: "deterministic_curator_code";
  viewFloor: number;
  maxFloor: number;
  inWorldTimeAnchor: string;
  /** Strictly projected Track A Chronicle view at `viewFloor` — zero backstage leakage. */
  chronicleProjection: ProjectedChronicleView;
  /** Explicit separation: player never receives an offscreen summary bulletin. */
  offscreenBulletinDeliveredToPlayer: false;
  secretLeakAudit: {
    checkedMarkersCount: number;
    leakedMarkers: string[];
    passed: boolean;
  };
}

export interface ReunionBridgeEvaluationResult {
  sourceTag: "deterministic_bridge_adapter";
  evaluatedAtFloor: number;
  chatBindingKey: string;
  productionStateDigestBefore: string;
  productionStateDigestAfter: string;
  productionStateMutated: boolean;
  /** Strictly backstage-only packets for Brain's private review. */
  brainPrivatePackets: BrainPrivateCandidatePacket[];
  /** Strictly player-safe projection at the live observation floor. */
  playerVisibleView: PlayerVisibleReunionView;
}

export type ThreeWayReadinessBucket =
  | "sufficient_for_simulation"
  | "insufficient_materials_abstain"
  | "no_update_needed_quiet_skip";

export interface ThreeWayActorReadinessRow {
  actorName: string;
  bucket: ThreeWayReadinessBucket;
  materialReadiness: DerivedOffscreenActorEvidence["materialReadiness"];
  chroniclePresence: CharacterPresenceState;
  derivedWhereaboutsKnown: boolean;
  hasUnresolvedStakes: boolean;
  rationale: string;
  recommendedAction: "simulate" | "cannot_simulate" | "quiet_skip";
}

export interface ThreeWayReadinessAudit {
  sourceTag: "deterministic_bridge_adapter";
  derivedReport: DerivedOffscreenContextReport;
  deterministicReadinessRun: OffscreenSimulationRun;
  actorMatrix: ThreeWayActorReadinessRow[];
}

export interface PostReunionAuditReport {
  sourceTag: "deterministic_bridge_adapter";
  reunionFloor: number;
  preReunionViewFloor: number;
  earlyViewFloor: number;
  productionStateDigestBefore: string;
  productionStateDigestAfter: string;
  productionStateMutated: boolean;
  /** Confirmed newly visible public events strictly on `reunionFloor` (or > preReunionViewFloor). */
  newlyConfirmedPublicEvents: Array<{
    id: string;
    floor: number;
    title: string;
    summary: string;
    epistemicTier: string;
    provenanceKind: string;
    holders: string[];
  }>;
  /** Rumors verified as `npc_belief` with explicit speaker holders (never promoted to objective fact). */
  attributedRumorEvents: Array<{
    id: string;
    floor: number;
    summary: string;
    holders: string[];
    epistemicTier: string;
  }>;
  /** Verified secret-leak audits across Track A safeInput, store, and all 3 time-point projections. */
  secretAudits: {
    safeInput: string[];
    chronicleStore: string[];
    earlyView: string[];
    preReunionView: string[];
    postReunionView: string[];
    totalLeaks: number;
  };
  /** Verifies anti-backflow: reunion events do NOT leak into pre-reunion or early projections. */
  antiBackflowChecks: {
    reunionEventsInEarlyView: number;
    reunionEventsInPreReunionView: number;
    reunionEventsInPostReunionView: number;
    promiseOpenAtPreReunion: boolean;
    promiseResolvedAtPostReunion: boolean;
  };
  /** Updated bridge packets after reunion prose landed (proving landed candidate transitions to resolved). */
  postReunionBridgeEvaluation: ReunionBridgeEvaluationResult;
}

/**
 * Resolves a character's latest explicit Track A presence state <= `asOfFloor`.
 * Never infers offscreen from floor count.
 */
export function resolveChroniclePresenceAtFloor(
  store: WorldChronicleStore,
  actorName: string,
  asOfFloor: number
): CharacterPresenceState {
  const char = store.characters.find(
    (c) =>
      c.canonicalName === actorName ||
      c.aliases.some((a) => a.revealedAtFloor <= asOfFloor && a.label === actorName)
  );
  if (!char) return "unknown";

  const visibleUpdates = char.presenceHistory
    .filter((p) => p.observedAtFloor <= asOfFloor)
    .sort((a, b) => a.observedAtFloor - b.observedAtFloor);

  if (visibleUpdates.length > 0) {
    return visibleUpdates[visibleUpdates.length - 1].status;
  }
  return "unknown";
}

/**
 * Evaluates 3-way offscreen readiness by combining:
 * 1. Real `deriveOffscreenContextFromSnapshot` + `runDeterministicOffscreenReadinessCheck` (material richness & gaps);
 * 2. Track A confirmed departure presence (without guessing offscreen from floor count);
 * 3. Structured unresolved-stakes / passerby relevance band from dossiers when supplied.
 */
export function evaluateThreeWayOffscreenReadiness(params: {
  source: CuratorSourceBundle;
  chronicleStore: WorldChronicleStore;
  offscreenStore: OffscreenEcologyStore;
  elapsedTimeLabel: string;
  asOfFloor: number;
}): ThreeWayReadinessAudit {
  const { source, chronicleStore, offscreenStore, elapsedTimeLabel, asOfFloor } = params;
  const derivedReport = deriveOffscreenContextFromSnapshot(source);
  const { run: deterministicReadinessRun } = runDeterministicOffscreenReadinessCheck(
    source,
    offscreenStore,
    elapsedTimeLabel
  );

  const dossierByName = new Map((source.demoOffscreenActors || []).map((d) => [d.name, d]));
  const derivedByName = new Map(derivedReport.actors.map((a) => [a.name, a]));

  const allActorNames = Array.from(
    new Set([...derivedByName.keys(), ...dossierByName.keys()])
  );

  const actorMatrix: ThreeWayActorReadinessRow[] = allActorNames.map((actorName) => {
    const derived = derivedByName.get(actorName);
    const dossier = dossierByName.get(actorName);
    const chroniclePresence = resolveChroniclePresenceAtFloor(chronicleStore, actorName, asOfFloor);
    const materialReadiness = derived?.materialReadiness ?? "insufficient_materials";
    const derivedWhereaboutsKnown = derived?.whereaboutsKnown ?? false;
    const hasUnresolvedStakes =
      Boolean(dossier && dossier.unresolvedStakesWithPc.length > 0) ||
      Boolean(derived && (derived.linkedClockTitles.length > 0 || derived.linkedHardLedgerTitles.length > 0));

    // Bucket 1: Background passerby explicitly marked as no unresolved stakes -> quiet_skip
    if (dossier?.playerRelevance === "background_passerby" && !hasUnresolvedStakes) {
      return {
        actorName,
        bucket: "no_update_needed_quiet_skip",
        materialReadiness,
        chroniclePresence,
        derivedWhereaboutsKnown,
        hasUnresolvedStakes: false,
        rationale:
          "无未竟牵连、无绑定活跃时钟或硬底账，属市井过客；主动留白（quiet_skip），不为全体 NPC 逐轮造流水账。",
        recommendedAction: "quiet_skip",
      };
    }

    // Bucket 2: Rich archived materials AND explicit offscreen/departure confirmation -> sufficient
    const hasConfirmedOffscreen =
      chroniclePresence === "explicitly_offscreen" ||
      (dossier !== undefined && dossier.departedAtFloor <= asOfFloor);

    if (materialReadiness === "rich_materials" && hasConfirmedOffscreen) {
      return {
        actorName,
        bucket: "sufficient_for_simulation",
        materialReadiness,
        chroniclePresence,
        derivedWhereaboutsKnown,
        hasUnresolvedStakes,
        rationale:
          `归档材料充分（弧光/关系/事实/时钟或硬底账齐全），且已有明确离场确认（Track A=${chroniclePresence}）；生产状态本身不自带物理在场字段（whereaboutsKnown=${derivedWhereaboutsKnown}），须借已确认离场记录方允许进入场外推演。`,
        recommendedAction: "simulate",
      };
    }

    // Bucket 3: Insufficient materials or unconfirmed whereabouts -> honest abstention
    const gaps = derived?.missingInformation.slice(0, 2).join("；") || "缺少独立动机、资源与明确去向依据";
    return {
      actorName,
      bucket: "insufficient_materials_abstain",
      materialReadiness,
      chroniclePresence,
      derivedWhereaboutsKnown,
      hasUnresolvedStakes,
      rationale: `材料或下落依据不足（materialReadiness=${materialReadiness}，${gaps}）；诚实留白（insufficient_info），禁止凭空编造人物经历。`,
      recommendedAction: "cannot_simulate",
    };
  });

  return {
    sourceTag: "deterministic_bridge_adapter",
    derivedReport,
    deterministicReadinessRun,
    actorMatrix,
  };
}

/**
 * Evaluates a single structured premise against live `NdeV5State`, `WorldChronicleStore`, and `LiveReunionContext`.
 * Strictly zero wordlists!
 */
function evaluateSinglePremise(params: {
  premise: StructuredReunionPremise;
  liveSource: CuratorSourceBundle;
  chronicleStore: WorldChronicleStore;
  liveContext: LiveReunionContext;
  evaluatedAtFloor: number;
}): PremiseCheckResult {
  const { premise, liveSource, chronicleStore, liveContext, evaluatedAtFloor } = params;

  switch (premise.kind) {
    case "elapsed_days_range": {
      const actual = liveContext.elapsedDays;
      const aboveMin = premise.minDays === undefined || actual >= premise.minDays;
      const belowMax = premise.maxDays === undefined || actual <= premise.maxDays;
      const passed = aboveMin && belowMax;
      const rangeDesc = `[${premise.minDays ?? "-∞"}, ${premise.maxDays ?? "+∞"}] 天`;
      return {
        premiseId: premise.id,
        label: premise.label,
        passed,
        actualSummary: `当前流逝 ${actual} 天（要求范围 ${rangeDesc}）`,
        failureReason: passed
          ? undefined
          : `实际流逝 ${actual} 天超出候选前提窗口 ${rangeDesc}，原场外推演前提失效。`,
      };
    }

    case "clock_state": {
      const clock = (liveSource.state.macro.clocks || []).find((c) => c.id === premise.clockId);
      if (!clock) {
        return {
          premiseId: premise.id,
          label: premise.label,
          passed: false,
          actualSummary: `时钟 ${premise.clockId} 不存在`,
          failureReason: `关联客观时钟 ${premise.clockId} 在当前状态中缺失，须撤下重审。`,
        };
      }
      const statusOk = premise.allowedStatuses.includes(clock.status);
      const minOk = premise.minProgress === undefined || clock.progress >= premise.minProgress;
      const maxOk = premise.maxProgress === undefined || clock.progress <= premise.maxProgress;
      const passed = statusOk && minOk && maxOk;
      return {
        premiseId: premise.id,
        label: premise.label,
        passed,
        actualSummary: `${clock.id}=${clock.progress}/${clock.maxSteps}（status=${clock.status}）`,
        failureReason: passed
          ? undefined
          : `时钟 ${clock.id} 当前为 ${clock.progress}/${clock.maxSteps}（${clock.status}），不再满足候选前提（允许状态 ${premise.allowedStatuses.join("/")}，进度 [${premise.minProgress ?? 0}, ${premise.maxProgress ?? clock.maxSteps}]）。`,
      };
    }

    case "hard_ledger_status": {
      const ledger = (liveSource.state.macro.hardLedgers || []).find((h) => h.id === premise.ledgerId);
      if (!ledger) {
        return {
          premiseId: premise.id,
          label: premise.label,
          passed: false,
          actualSummary: `硬底账 ${premise.ledgerId} 不存在`,
          failureReason: `关联硬底账 ${premise.ledgerId} 在当前状态中缺失，须撤下重审。`,
        };
      }
      const passed = premise.allowedStatuses.includes(ledger.status);
      return {
        premiseId: premise.id,
        label: premise.label,
        passed,
        actualSummary: `${ledger.id} status=${ledger.status}`,
        failureReason: passed
          ? undefined
          : `硬底账 ${ledger.id} 已变为 ${ledger.status}（候选仅适用于 ${premise.allowedStatuses.join("/")}）。`,
      };
    }

    case "appointment_state": {
      const passed = premise.allowedStates.includes(liveContext.appointmentState);
      return {
        premiseId: premise.id,
        label: premise.label,
        passed,
        actualSummary: `当前赴约/归来状态=${liveContext.appointmentState}`,
        failureReason: passed
          ? undefined
          : `当前处于 ${liveContext.appointmentState}（候选仅适用于 ${premise.allowedStates.join("/")}），须撤下或切换候选。`,
      };
    }

    case "actor_departure_confirmed": {
      const overridePresence = liveContext.explicitPresenceByActor?.[premise.actorName];
      const chroniclePresence = resolveChroniclePresenceAtFloor(
        chronicleStore,
        premise.actorName,
        evaluatedAtFloor
      );
      const effectivePresence = overridePresence ?? chroniclePresence;
      const passed = effectivePresence === "explicitly_offscreen";
      return {
        premiseId: premise.id,
        label: premise.label,
        passed,
        actualSummary: `${premise.actorName} 当前在场状态=${effectivePresence}`,
        failureReason: passed
          ? undefined
          : `${premise.actorName} 当前并非明确离场状态（实际=${effectivePresence}），不再适用离场重逢候选。`,
      };
    }
  }
}

/**
 * Helper to compute the exact full-input branch fingerprint for a source bundle at a specific anchor floor.
 * Reuses `curator/isolation.ts` directly so branch validation is 100% consistent with Track A.
 */
export function computeSourceAnchorFingerprint(
  source: CuratorSourceBundle,
  anchorFloor?: number
): {
  fingerprint: ChronicleBranchFingerprint;
  stateInputPayload: unknown;
} {
  const turns = extractCuratorChatTurns(source.chat);
  const resolvedAnchor =
    typeof anchorFloor === "number"
      ? anchorFloor
      : turns.length > 0
        ? turns[turns.length - 1].floor
        : 0;
  const safeInput = buildPlayerSafeChronicleInput(source, { asOfFloor: resolvedAnchor });
  const stateInputPayload = buildChronicleStateInputPayload(safeInput);
  const fingerprint = computeChronicleFingerprint({
    chatBindingKey: source.chatBindingKey,
    turns,
    anchorFloor: resolvedAnchor,
    stateInputPayload,
  });
  return { fingerprint, stateInputPayload };
}

/** 校验绘卷自身，不依赖候选是否存在或获准。纯追加时仍可回看已验过的旧楼。 */
function openLiveChronicle(source: CuratorSourceBundle, saved: WorldChronicleStore) {
  const turns = extractCuratorChatTurns(source.chat);
  const lastFloor = turns.at(-1)?.floor ?? 0;
  const validateAnchor = (anchor: ChronicleBranchFingerprint) =>
    validateAsyncCommitAgainstLiveTimeline(anchor, {
      chatBindingKey: source.chatBindingKey,
      turns,
      stateInputPayloadAtAnchor: lastFloor >= anchor.anchorFloor
        ? buildChronicleStateInputPayload(
            buildPlayerSafeChronicleInput(source, { asOfFloor: anchor.anchorFloor })
          )
        : undefined,
    });
  const anchor = saved.anchorFingerprint;
  const matched = Boolean(source.chatBindingKey) &&
    source.chatBindingKey === source.state.chatBindingKey &&
    source.chatBindingKey === saved.chatBindingKey &&
    source.userName === saved.userName && source.charName === saved.charName &&
    saved.latestObservedFloor === anchor.anchorFloor &&
    anchor.stateInputDigest !== "none" && validateAnchor(anchor).ok &&
    // 正文指纹不含这些显示属性，换署名或选项数后也不能沿用旧出处。
    saved.turns.every((t, i) => t.floor === turns[i]?.floor &&
      t.speakerName === turns[i].speakerName && t.swipeCount === turns[i].swipeCount &&
      t.isOpening === turns[i].isOpening);

  function projectAtFloor(requested = lastFloor) {
    const floor = Number.isFinite(requested) ? Math.max(0, Math.min(Math.floor(requested), lastFloor)) : 0;
    const useSaved = matched && floor <= saved.latestObservedFloor;
    // 失配时连公开账也可能带着旧分支的来源。只重读当前聊天，不迁移旧批注、约定或时标。
    const store = useSaved ? saved : ingestChronicleBaseline(
      { ...source, state: createDefaultState(source.chatBindingKey) }, { maxFloor: floor }
    ).store;
    const projection = projectChronicleAtFloor(store, floor);
    if (floor < store.latestObservedFloor) {
      // 通用投影保留了供全局滑块使用的统计、整库分支签名和约定水位。玩家回看只给截至该楼的依据。
      const { branchSig } = computeChronicleFingerprint({
        chatBindingKey: source.chatBindingKey, turns, anchorFloor: floor,
      });
      projection.maxFloor = floor;
      projection.deferredFutureRevealCount = 0;
      projection.events = projection.events.map(e =>
        e.branchSig === anchor.branchSig ? { ...e, branchSig } : e
      );
      projection.promises = projection.promises.map(p => ({
        ...p,
        observedUpToFloor: Math.min(floor, p.observedUpToFloor),
        evidenceQuote: turns.some(t => t.floor === p.madeAtFloor && t.prose.includes(p.evidenceQuote))
          ? p.evidenceQuote : "",
      }));
    }
    const inWorldTimeAnchor = useSaved && floor === lastFloor && floor === source.state.micro.lastSyncedFloor
      ? source.state.micro.inWorldTimeAnchor || "" : "";
    return { projection, inWorldTimeAnchor, store };
  }
  return { validateAnchor, projectAtFloor };
}

/**
 * Builds the strictly separated Read-Only Reunion Bridge outputs:
 * - `brainPrivatePackets`: for Brain's private review ONLY (with deterministic branch + premise validation);
 * - `playerVisibleView`: ONLY what the player can legitimately see at `viewFloor` (zero backstage leakage).
 *
 * Strictly proves zero mutation to `liveSource.state`.
 */
export function buildReunionBridgePacket(params: {
  liveSource: CuratorSourceBundle;
  chronicleStore: WorldChronicleStore;
  offscreenStore: OffscreenEcologyStore;
  bindings: ReunionCandidateBinding[];
  liveContext: LiveReunionContext;
  viewFloor?: number;
  secretMarkers?: string[];
}): ReunionBridgeEvaluationResult {
  const {
    liveSource,
    chronicleStore,
    offscreenStore,
    bindings,
    liveContext,
    secretMarkers = [],
  } = params;

  const digestBefore = computeProductionStateDigest(liveSource.state);
  const live = openLiveChronicle(liveSource, chronicleStore);
  const { projection: chronicleProjection, inWorldTimeAnchor, store } = live.projectAtFloor(params.viewFloor);
  const evaluatedAtFloor = chronicleProjection.viewFloor;

  const landedSet = new Set(liveContext.publiclyLandedEvolutionIds || []);

  const brainPrivatePackets: BrainPrivateCandidatePacket[] = bindings
    .map((binding) => {
      const candidate = offscreenStore.reunionCandidates.find((c) => c.id === binding.candidateId);
      if (!candidate) return null;

      // Step 1: Validate full-input branch fingerprint against live timeline (Fail-Closed!)
      const branchValidation = live.validateAnchor(binding.sourceFingerprint);

      // Step 2: Evaluate all structured premises (zero wordlists!)
      const premiseChecks = binding.premises.map((premise) =>
        evaluateSinglePremise({
          premise,
          liveSource,
          chronicleStore: store,
          liveContext,
          evaluatedAtFloor,
        })
      );

      const failedPremises = premiseChecks.filter((p) => !p.passed);
      const withdrawalReasons: string[] = [];

      let bridgeStatus: ReunionBridgeStatus = "eligible_for_brain_review";
      let needsReReview = false;

      if (!branchValidation.ok) {
        bridgeStatus = "withdrawn_branch_diverged";
        needsReReview = true;
        withdrawalReasons.push(`分支/时间线分叉（${branchValidation.outcome}）：${branchValidation.reason}`);
      } else if (landedSet.has(binding.evolutionId)) {
        bridgeStatus = "resolved_in_public_prose";
        needsReReview = false;
      } else if (candidate.reviewStatus === "dismissed") {
        bridgeStatus = "dismissed_by_reviewer";
        needsReReview = false;
      } else if (failedPremises.length > 0) {
        bridgeStatus = "withdrawn_premise_invalidated";
        needsReReview = true;
        for (const fp of failedPremises) {
          if (fp.failureReason) withdrawalReasons.push(fp.failureReason);
        }
      }

      return {
        sourceTag: "deterministic_bridge_adapter" as const,
        candidateId: candidate.id,
        evolutionId: candidate.evolutionId,
        actorName: binding.actorName,
        targetFocus: candidate.targetFocus,
        participationPolicy: binding.participationPolicy,
        trackBReviewStatus: candidate.reviewStatus,
        bridgeStatus,
        needsReReview,
        withdrawalReasons,
        branchValidation,
        premiseChecks,
        naturalTriggerCondition: candidate.naturalTriggerCondition,
        spoilerSafeSurfaceCue: candidate.spoilerSafeSurfaceCue,
        backstageContextForBrain: candidate.backstageContextForBrain,
        safetyGuarantees: {
          directToD0: false as const,
          forcesNpcOnstage: false as const,
          mutatesProductionState: false as const,
          reviewStatusChangeMeansOccurred: false as const,
          promotesToChronicleAutomatically: false as const,
        },
      };
    })
    .filter((p): p is BrainPrivateCandidatePacket => p !== null);

  // Player-visible surface: STRICTLY projected from Track A Chronicle only!
  const leakedMarkers =
    secretMarkers.length > 0
      ? auditPayloadForSecretLeaks({ chronicleProjection, inWorldTimeAnchor }, secretMarkers)
      : [];

  const digestAfter = computeProductionStateDigest(liveSource.state);

  return {
    sourceTag: "deterministic_bridge_adapter",
    evaluatedAtFloor,
    chatBindingKey: liveSource.chatBindingKey,
    productionStateDigestBefore: digestBefore,
    productionStateDigestAfter: digestAfter,
    productionStateMutated: digestBefore !== digestAfter,
    brainPrivatePackets,
    playerVisibleView: {
      sourceTag: "deterministic_curator_code",
      viewFloor: chronicleProjection.viewFloor,
      maxFloor: chronicleProjection.maxFloor,
      inWorldTimeAnchor,
      chronicleProjection,
      offscreenBulletinDeliveredToPlayer: false,
      secretLeakAudit: {
        checkedMarkersCount: secretMarkers.length,
        leakedMarkers,
        passed: leakedMarkers.length === 0,
      },
    },
  };
}

/**
 * Convenience wrapper around real `commitOffscreenSimulationProposal` that preserves its
 * `ProductionIsolationReceipt` and enforces explicit source labeling.
 */
export function commitLabeledOffscreenProposal(params: {
  source: CuratorSourceBundle;
  offscreenStore: OffscreenEcologyStore;
  proposal: OffscreenSimulationProposal;
}): {
  store: OffscreenEcologyStore;
  run: OffscreenSimulationRun;
  isolationReceipt: ProductionIsolationReceipt;
} {
  const { store, run } = commitOffscreenSimulationProposal(
    params.source,
    params.offscreenStore,
    params.proposal
  );
  return {
    store,
    run,
    isolationReceipt: run.isolationReceipt,
  };
}

/**
 * Stage 4 Post-Reunion Public Settlement & Provenance Audit:
 * Re-ingests an independent post-reunion source bundle (carrying explicitly tagged simulated public prose),
 * verifies point-in-time projections at early / pre-reunion / post-reunion floors, checks bystander rumors
 * stay `npc_belief` with speaker holders, checks 0 backstage secret leaks, and updates bridge status.
 */
export function runPostReunionPublicAudit(params: {
  postReunionSource: CuratorSourceBundle;
  postReunionChronicleStore: WorldChronicleStore;
  offscreenStore: OffscreenEcologyStore;
  bindings: ReunionCandidateBinding[];
  postReunionContext: LiveReunionContext;
  earlyViewFloor: number;
  preReunionViewFloor: number;
  reunionFloor: number;
  trackedPromiseId: string;
  secretMarkers: string[];
}): PostReunionAuditReport {
  const {
    postReunionSource,
    postReunionChronicleStore,
    offscreenStore,
    bindings,
    postReunionContext,
    earlyViewFloor,
    preReunionViewFloor,
    reunionFloor,
    trackedPromiseId,
    secretMarkers,
  } = params;

  const digestBefore = computeProductionStateDigest(postReunionSource.state);

  // Re-run baseline ingestion independently to verify Track A input firewall on the post-reunion source
  const freshSafeInput = buildPlayerSafeChronicleInput(postReunionSource, {
    asOfFloor: reunionFloor,
  });
  const { store: freshBaselineStore } = ingestChronicleBaseline(postReunionSource, {
    maxFloor: reunionFloor,
  });

  const live = openLiveChronicle(postReunionSource, postReunionChronicleStore);
  const earlyView = live.projectAtFloor(earlyViewFloor).projection;
  const preReunionView = live.projectAtFloor(preReunionViewFloor).projection;
  const postReunionView = live.projectAtFloor(reunionFloor).projection;

  const newlyConfirmedPublicEvents = postReunionView.events
    .filter((e) => e.floor > preReunionViewFloor)
    .map((e) => ({
      id: e.id,
      floor: e.floor,
      title: e.title,
      summary: e.summary,
      epistemicTier: e.epistemicTier,
      provenanceKind: e.provenanceKind,
      holders: e.holders,
    }));

  const attributedRumorEvents = postReunionView.events
    .filter((e) => e.epistemicTier === "npc_belief")
    .map((e) => ({
      id: e.id,
      floor: e.floor,
      summary: e.summary,
      holders: e.holders,
      epistemicTier: e.epistemicTier,
    }));

  const safeInputLeaks = auditPayloadForSecretLeaks(freshSafeInput, secretMarkers);
  const storeLeaks = [
    ...auditPayloadForSecretLeaks(freshBaselineStore, secretMarkers),
    ...auditPayloadForSecretLeaks(postReunionChronicleStore, secretMarkers),
  ];
  const earlyLeaks = auditPayloadForSecretLeaks(earlyView, secretMarkers);
  const preLeaks = auditPayloadForSecretLeaks(preReunionView, secretMarkers);
  const postLeaks = auditPayloadForSecretLeaks(postReunionView, secretMarkers);

  const uniqueTotalLeaks = Array.from(
    new Set([...safeInputLeaks, ...storeLeaks, ...earlyLeaks, ...preLeaks, ...postLeaks])
  ).length;

  const promiseAtPre = preReunionView.promises.find((p) => p.id === trackedPromiseId);
  const promiseAtPost = postReunionView.promises.find((p) => p.id === trackedPromiseId);

  const postReunionBridgeEvaluation = buildReunionBridgePacket({
    liveSource: postReunionSource,
    chronicleStore: postReunionChronicleStore,
    offscreenStore,
    bindings,
    liveContext: postReunionContext,
    viewFloor: reunionFloor,
    secretMarkers,
  });

  const digestAfter = computeProductionStateDigest(postReunionSource.state);

  return {
    sourceTag: "deterministic_bridge_adapter",
    reunionFloor,
    preReunionViewFloor,
    earlyViewFloor,
    productionStateDigestBefore: digestBefore,
    productionStateDigestAfter: digestAfter,
    productionStateMutated: digestBefore !== digestAfter,
    newlyConfirmedPublicEvents,
    attributedRumorEvents,
    secretAudits: {
      safeInput: safeInputLeaks,
      chronicleStore: Array.from(new Set(storeLeaks)),
      earlyView: earlyLeaks,
      preReunionView: preLeaks,
      postReunionView: postLeaks,
      totalLeaks: uniqueTotalLeaks,
    },
    antiBackflowChecks: {
      reunionEventsInEarlyView: earlyView.events.filter((e) => e.floor > preReunionViewFloor).length,
      reunionEventsInPreReunionView: preReunionView.events.filter(
        (e) => e.floor > preReunionViewFloor
      ).length,
      reunionEventsInPostReunionView: postReunionView.events.filter(
        (e) => e.floor > preReunionViewFloor
      ).length,
      promiseOpenAtPreReunion: promiseAtPre?.status === "open",
      promiseResolvedAtPostReunion: promiseAtPost?.status === "fulfilled",
    },
    postReunionBridgeEvaluation,
  };
}
