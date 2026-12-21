import type {
  EpistemicType,
  FactCertainty,
  NdeV5State,
  RelationBoundaryNote,
} from "../nde-v5/types";
import type { RawChatMessage } from "../nde-v5/harvester";

/**
 * 5-tier epistemic separation for NDE V5.4 Curator & World Chronicle:
 * 1) reader_observed      — Content already read by the player in chat prose (including cutaway/third-person prose PC didn't witness).
 * 2) pc_known             — Information explicitly held/known/experienced by the player character AND grounded in public prose.
 * 3) npc_belief           — Subjective judgment, misreading, or rumor publicly expressed by an NPC in prose (never promoted to objective fact).
 * 4) backstage_unrevealed — Backstage established facts/secrets, unexpressed private NPC knowledge, or offscreen states (physically excluded from Track A).
 * 5) planned_unoccurred   — Unlanded future sparks, plans, or hypothetical trajectories (never written as occurred history).
 */
export type CuratorEpistemicTier =
  | "reader_observed"
  | "pc_known"
  | "npc_belief"
  | "backstage_unrevealed"
  | "planned_unoccurred";

/** Only these three tiers are ever allowed inside player-side World Chronicle views. */
export type PlayerVisibleEpistemicTier = "reader_observed" | "pc_known" | "npc_belief";

export const EPISTEMIC_TIER_META: Record<
  CuratorEpistemicTier,
  {
    label: string;
    shortLabel: string;
    playerAllowed: boolean;
    description: string;
  }
> = {
  reader_observed: {
    label: "正文已读",
    shortLabel: "正文已读",
    playerAllowed: true,
    description: "玩家已在聊天正文中亲眼读到的公开经过或旁观视角内容（即便主角本人未必知情）。",
  },
  pc_known: {
    label: "角色已知",
    shortLabel: "角色已知",
    playerAllowed: true,
    description: "主角本人亲历、确认掌握或直接参与，且有明确公开原文出处的既定信息。",
  },
  npc_belief: {
    label: "他人主观判断",
    shortLabel: "主观认知",
    playerAllowed: true,
    description: "特定人物在正文公开流露的看法、猜疑或误读，不等同于客观真相。",
  },
  backstage_unrevealed: {
    label: "幕后未揭事实",
    shortLabel: "幕后未揭",
    playerAllowed: false,
    description: "仅存于幕后暗库、秘密裁决、未在正文揭示的私下事实或场外推演，玩家侧输入物理隔离。",
  },
  planned_unoccurred: {
    label: "未发生计划",
    shortLabel: "未发计划",
    playerAllowed: false,
    description: "尚未落地的切口、预告与未来设想，严禁作为历史写入绘卷。",
  },
};

/**
 * Explicit source provenance for every piece of text entering Track A.
 * Strictly separates verbatim public chat prose from historical summaries and backend metadata.
 */
export type PublicProvenanceKind =
  | "direct_chat_prose"
  | "prose_excerpt_only"
  | "historical_summary_only"
  | "backend_milestone"
  | "backend_trace_echo"
  | "backend_trace_payoff";

export type WithheldFactReason =
  | "planned_unoccurred"
  | "npc_only_no_public_prose_grounding"
  | "npc_belief_unexpressed_in_prose"
  | "unverified_backend_ledger_no_prose"
  | "backend_semantics_unverified_prose_only_emitted";

export interface WithheldFactAuditEntry {
  id: string;
  floor: number;
  reason: WithheldFactReason;
}

/**
 * Explicit character presence state — NEVER inferred from floor count (e.g. 4/6 floors unseen)
 * and NEVER assuming name mention equals physical presence onstage!
 */
export type CharacterPresenceState =
  | "explicitly_onstage"
  | "explicitly_offscreen"
  | "recently_mentioned"
  | "unknown";

export const CHARACTER_PRESENCE_META: Record<
  CharacterPresenceState,
  { label: string; description: string }
> = {
  explicitly_onstage: {
    label: "明确在场",
    description: "有明确在场证据或场景声明表明人物当前就在现场。",
  },
  explicitly_offscreen: {
    label: "明确离场",
    description: "有明确告别、转移或分道证据表明人物已离开当前场景。",
  },
  recently_mentioned: {
    label: "最近提及（在场未确认）",
    description: "近期正文或记录提到过该人物，但仅凭姓名出现无法断定人就在现场。",
  },
  unknown: {
    label: "在场未知",
    description: "现有记录缺少可靠的在场、离场或当前下落依据。",
  },
};

/**
 * Full-input branch fingerprint guarding async Curator jobs against:
 * - chat/branch switching (`chatBindingKey`)
 * - floor deletion / rollback (`anchorFloor`)
 * - Swipe / reroll (`swipeId`, `branchSig`)
 * - tail prose rewrites & Continue growth on anchor floor (`fullProseDigest`, `anchorFloorProseLength`)
 * - ledger state revisions up to `anchorFloor` (`stateInputDigest` — fail-closed when missing!)
 */
export interface ChronicleBranchFingerprint {
  chatBindingKey: string;
  anchorFloor: number;
  swipeId: number;
  branchSig: string;
  /** Full dual-hash over ALL turns <= anchorFloor (entire prose + summary + sourceKind, never truncated). */
  fullProseDigest: string;
  /** Exact cleaned prose length at anchorFloor (explicitly catches Continue growth on anchorFloor). */
  anchorFloorProseLength: number;
  /** Digest over structured public ledger inputs <= anchorFloor (mandatory when non-"none"). */
  stateInputDigest: string;
}

export type AsyncCommitOutcome =
  | "accepted_exact"
  | "accepted_cold_hot_merge"
  | "rejected_binding_mismatch"
  | "rejected_floor_rollback"
  | "rejected_swipe_mismatch"
  | "rejected_anchor_continued"
  | "rejected_prose_diverged"
  | "rejected_state_input_missing"
  | "rejected_state_input_diverged"
  | "rejected_historical_watermark_regressed";

export interface AsyncCommitValidation {
  ok: boolean;
  outcome: AsyncCommitOutcome;
  reason: string;
  coldBoundaryFloor: number;
  preservedHotFloors: number[];
}

export interface CuratorChatTurn {
  floor: number;
  role: "user" | "assistant";
  swipeId: number;
  /** Strictly separates actual public chat prose from summary-only historical records. */
  sourceKind: "chat_prose" | "historical_summary_only";
  /** Cleaned verbatim public chat prose (empty string when sourceKind === "historical_summary_only"). */
  prose: string;
  /** Optional summary text extracted from <summary> tags or snapshot historicalSummaries. */
  summary?: string;
}

export interface CuratorSourceBundle {
  scenarioId: string;
  title: string;
  subtitle: string;
  genreLabel: string;
  userName: string;
  charName: string;
  chatBindingKey: string;
  state: NdeV5State;
  chat: RawChatMessage[];
  /** Explicit flag indicating whether this bundle is a built-in demo fixture or an imported real snapshot. */
  sourceOrigin: "builtin_demo" | "imported_snapshot";
  /** Optional explicit secret strings used ONLY by offline safety audits to prove zero leakage. */
  auditSecretMarkers?: string[];
  /** Optional demo-only scripted offscreen actor dossiers (only for built-in demo fixtures, never fabricated for real snapshots). */
  demoOffscreenActors?: OffscreenActorDossier[];
}

/**
 * Physically sanitized, time-bounded (`<= asOfFloor`), provenance-verified Track A input.
 * Contains ZERO backstageVault, secret_truth, backstageVerdict, future sparks, future payoffs,
 * unverified backend commentary, ungrounded NPC-only facts, or next-beat plans.
 */
export interface PlayerSafeChronicleInput {
  channel: "player_chronicle_safe";
  chatBindingKey: string;
  userName: string;
  charName: string;
  asOfFloor: number;
  fingerprint: ChronicleBranchFingerprint;
  volumeNumber: number;
  volumeTitle: string;
  inWorldTimeAnchor: string;
  turns: CuratorChatTurn[];
  publicFacts: Array<{
    id: string;
    floor: number;
    swipeId: number;
    branchSig: string;
    /** Strictly verified public text (verbatim chat_prose excerpt; NEVER unverified backend commentary!). */
    fact: string;
    epistemicTier: PlayerVisibleEpistemicTier;
    originalEpistemicType: EpistemicType;
    certainty: FactCertainty;
    provenanceKind: "direct_chat_prose" | "prose_excerpt_only";
    /** Only entities & holders verified against <= floor public prose (or PC). */
    involvedEntities: string[];
    holders: string[];
    /** Exact verbatim excerpt from chat_prose at <= floor. */
    evidence: string;
    relatedIds: string[];
    supersededById?: string;
    supersededAtFloor?: number;
  }>;
  milestones: Array<{
    id: string;
    volume: number;
    floor: number;
    inscription: string;
  }>;
  relationNotes: Array<
    RelationBoundaryNote & {
      /** Floor where a newer note superseded this one (if superseded <= asOfFloor). */
      supersededAtFloor?: number;
    }
  >;
  /** Strictly time-bounded landed traces: payoffFloor & payoffNote are stripped if payoffFloor > asOfFloor. */
  landedTraces: Array<{
    id: string;
    focus: string;
    echo: string;
    floor: number;
    swipeId: number;
    status: "planted" | "echoed" | "paid_off" | "retired";
    payoffFloor?: number;
    payoffNote?: string;
    relatedFactIds: string[];
  }>;
  /** Non-sensitive audit metadata for backend facts withheld or stripped down to verified prose only. */
  withheldFactsAudit: WithheldFactAuditEntry[];
  /** Counts of items physically stripped at the input firewall (never raw secret text). */
  strippedBackstageStats: {
    backstageVaultChars: number;
    brainNotesChars: number;
    seedSecretsStripped: number;
    clockSecretsStripped: number;
    hardLedgerVerdictsStripped: number;
    unlandedSparksStripped: number;
    unoccurredPlansStripped: number;
    ungroundedFactsWithheld: number;
    backendSemanticsStrippedToProse: number;
    futurePayoffsWithheld: number;
  };
}

export type RecordProvenanceOrigin =
  | "deterministic_l0"
  | "curator_model_proposal"
  | "offline_demo_mock";

export interface ChronicleEventRecord {
  id: string;
  floor: number;
  swipeId: number;
  branchSig: string;
  /** Earliest floor at which the player could know/read this record (guards time-replay). */
  revealedAtFloor: number;
  volumeNumber: number;
  inWorldTime?: string;
  title: string;
  summary: string;
  epistemicTier: PlayerVisibleEpistemicTier;
  certainty: FactCertainty;
  provenanceKind: PublicProvenanceKind;
  involvedEntities: string[];
  holders: string[];
  /** Strictly verified verbatim prose excerpt; empty string if none (never fabricated). */
  evidenceQuote: string;
  sourceKind:
    | "fact_ledger"
    | "milestone"
    | "planted_trace"
    | "trace_payoff"
    | "historical_summary"
    | "curated_delta"
    | "hot_tail_prose";
  origin: RecordProvenanceOrigin;
  supersededById?: string;
  /** Floor where supersession/clarification actually occurred (guards time-replay). */
  supersededAtFloor?: number;
  correctionNote?: string;
}

export interface ChronicleCharacterIdentity {
  label: string;
  revealedAtFloor: number;
  evidenceFloor: number;
  origin: RecordProvenanceOrigin;
}

export interface ChronicleRelationshipShift {
  id: string;
  floor: number;
  revealedAtFloor: number;
  summary: string;
  evidenceQuote?: string;
  status: "active" | "superseded";
  supersededAtFloor?: number;
  origin: RecordProvenanceOrigin;
}

export interface ChronicleCharacterPresenceUpdate {
  status: CharacterPresenceState;
  observedAtFloor: number;
  evidenceNote?: string;
  origin: RecordProvenanceOrigin;
}

export interface ChronicleCharacterRecord {
  id: string;
  canonicalName: string;
  aliases: ChronicleCharacterIdentity[];
  firstSeenFloor: number;
  /** Latest floor where this character was mentioned/recorded (NOT a claim of physical onstage presence). */
  lastMentionedFloor: number;
  /** Explicit presence state (NEVER inferred from floor-count gaps or bare name mentions). */
  presenceStatus: CharacterPresenceState;
  presenceHistory: ChronicleCharacterPresenceUpdate[];
  publicRoles: ChronicleCharacterIdentity[];
  notableTraits: Array<{ trait: string; revealedAtFloor: number; origin: RecordProvenanceOrigin }>;
  /** Strictly qualitative natural-language boundary & relationship shifts (zero numeric meters). */
  relationshipArc: ChronicleRelationshipShift[];
  relatedEventIds: string[];
}

export type PromiseStatus = "open" | "fulfilled" | "broken" | "expired" | "ambiguous";

export interface ChroniclePromiseRecord {
  id: string;
  title: string;
  parties: string[];
  madeAtFloor: number;
  revealedAtFloor: number;
  /** Highest floor up to which this promise's status has been observed (prevents older jobs from regressing newer status!). */
  observedUpToFloor: number;
  status: PromiseStatus;
  resolvedAtFloor?: number;
  resolvedSummary?: string;
  summary: string;
  evidenceQuote: string;
  epistemicTier: PlayerVisibleEpistemicTier;
  /** Promises are semantic judgments — must come from a Curator model proposal or clearly marked demo mock, never keyword regex. */
  origin: "curator_model_proposal" | "offline_demo_mock";
}

export type CausalLinkKind = "confirmed_solid" | "echo_dashed";

export interface ChronicleCausalLink {
  id: string;
  fromEventId: string;
  toEventId: string;
  kind: CausalLinkKind;
  rationale: string;
  evidenceFloor: number;
  revealedAtFloor: number;
  origin: RecordProvenanceOrigin;
}

export interface ChronicleAliasMergeOverride {
  targetName: string;
  /** Earliest floor at which this alias merge is allowed to take effect (prevents future true names backflowing into earlier views!). */
  effectiveAtFloor: number;
  updatedAt: number;
}

export interface ChronicleUserOverrides {
  /** alias -> { targetName, effectiveAtFloor, updatedAt } */
  mergedAliases: Record<string, ChronicleAliasMergeOverride>;
  hiddenEventIds: string[];
  bookmarkedEventIds: string[];
  factCorrections: Record<
    string,
    { correctedSummary: string; note: string; effectiveAtFloor: number; updatedAt: number }
  >;
}

export interface ChronicleCurationAudit {
  id: string;
  timestamp: number;
  mode: "baseline_l0" | "incremental_curate" | "offline_demo_mock" | "stale_reject_check";
  anchorFloor: number;
  liveMaxFloor: number;
  outcome: AsyncCommitOutcome;
  reason: string;
  addedEvents: number;
  addedPromises: number;
  addedCausalLinks: number;
  preservedHotFloors: number[];
}

export interface WorldChronicleStore {
  schemaVersion: "curator_chronicle_v3";
  chatBindingKey: string;
  storyTitle: string;
  userName: string;
  charName: string;
  /** Highest floor covered by deterministic L0 baseline ingestion. */
  lastBaselineFloor: number;
  /** Highest floor covered by a committed semantic curation patch (-1 if only L0 baseline). Prevents historical jobs from regressing newer progress! */
  lastSemanticCuratedFloor: number;
  /** Backwards-readable alias equal to Math.max(lastBaselineFloor, lastSemanticCuratedFloor). */
  lastCuratedFloor: number;
  latestObservedFloor: number;
  anchorFingerprint: ChronicleBranchFingerprint;
  inWorldTimeAnchor: string;
  turns: CuratorChatTurn[];
  events: ChronicleEventRecord[];
  characters: ChronicleCharacterRecord[];
  promises: ChroniclePromiseRecord[];
  causalLinks: ChronicleCausalLink[];
  userOverrides: ChronicleUserOverrides;
  withheldFactsAudit: WithheldFactAuditEntry[];
  strippedBackstageStats: PlayerSafeChronicleInput["strippedBackstageStats"];
  curationLog: ChronicleCurationAudit[];
}

export interface ChronicleCurationPatch {
  patchId: string;
  origin: "curator_model_proposal" | "offline_demo_mock";
  anchorFingerprint: ChronicleBranchFingerprint;
  coveredUpToFloor: number;
  newEvents?: ChronicleEventRecord[];
  characterUpdates?: Array<{
    canonicalName: string;
    aliases?: ChronicleCharacterIdentity[];
    publicRoles?: ChronicleCharacterIdentity[];
    notableTraits?: Array<{ trait: string; revealedAtFloor: number; origin: RecordProvenanceOrigin }>;
    presenceUpdate?: ChronicleCharacterPresenceUpdate;
    relationshipShifts?: ChronicleRelationshipShift[];
  }>;
  promises?: ChroniclePromiseRecord[];
  causalLinks?: ChronicleCausalLink[];
  factSupersessions?: Array<{
    targetEventId: string;
    supersededById: string;
    supersededAtFloor: number;
    correctionNote: string;
  }>;
}

/* =========================================================================
 * Track B — Isolated Backstage Offscreen Ecology & World Simulation Draft
 * (NEVER writes back to production recentFacts, MacroBoard, Brain, Sync, or @D0)
 * ========================================================================= */

export type OffscreenRelevanceBand =
  | "high_unresolved"
  | "moderate_living"
  | "background_passerby";

export interface OffscreenActorDossier {
  id: string;
  name: string;
  departedAtFloor: number;
  lastKnownLocation: string;
  ownGoals: string[];
  capabilities: string[];
  knownInfo: string[];
  blindSpots: string[];
  resources: string[];
  relationships: string[];
  unresolvedStakesWithPc: string[];
  playerRelevance: OffscreenRelevanceBand;
  currentTrajectory: string;
  linkedClockId?: string;
}

/**
 * Evidence-grounded offscreen actor summary derived strictly from real production state & chat.
 * Strictly separates TWO orthogonal dimensions:
 * 1) Archived material richness (`materialReadiness`: arc/relation/fact/clock evidence)
 * 2) Current physical presence & whereabouts (`presenceAssessment`, `whereaboutsKnown`)
 * NEVER infers offscreen status from floor-count gaps or assumes name mention = onstage!
 */
export interface DerivedOffscreenActorEvidence {
  id: string;
  name: string;
  firstMentionedFloor: number;
  lastMentionedFloor: number;
  floorsSinceLastMention: number;
  /** Explicit presence assessment — NEVER guessed via "4 floors unseen = offscreen" or "name appears = onstage". */
  presenceAssessment: CharacterPresenceState;
  presenceRationale: string;
  /** Explicitly separates whether actual current whereabouts/departure is confirmed vs. unknown. */
  whereaboutsKnown: boolean;
  evidencedArcNotes: string[];
  evidencedRelationNotes: string[];
  evidencedFactSummaries: string[];
  linkedClockTitles: string[];
  linkedHardLedgerTitles: string[];
  missingInformation: string[];
  /** Strictly measures richness of archived character materials (independent of whereaboutsKnown). */
  materialReadiness: "rich_materials" | "partial_materials" | "insufficient_materials";
}

export interface DerivedOffscreenContextReport {
  baseFloor: number;
  inWorldTimeAnchor: string;
  overallReadiness: "materials_ready_whereabouts_pending" | "grounded_ready" | "partial_gaps" | "insufficient_cannot_simulate";
  summaryReason: string;
  actors: DerivedOffscreenActorEvidence[];
  activeClocksCount: number;
  activeHardLedgersCount: number;
  globalMissingInformation: string[];
}

export type OffscreenAttentionAction = "simulate" | "light_check" | "quiet_skip" | "cannot_simulate";

export interface OffscreenAttentionDecision {
  actorId: string;
  actorName: string;
  action: OffscreenAttentionAction;
  rationale: string;
  origin: "deterministic_readiness_check" | "offline_demo_mock";
}

export type ParticipationPolicy =
  | "preserve_entry"
  | "discoverable_shift"
  | "irreversible_cost"
  | "quiet_skip"
  | "insufficient_info";

export const PARTICIPATION_POLICY_META: Record<
  ParticipationPolicy,
  { label: string; summary: string }
> = {
  preserve_entry: {
    label: "保留参与入口",
    summary: "人物沿自身目标推进至关键前夜，重逢时玩家仍有真实的介入、协作或交锋空间。",
  },
  discoverable_shift: {
    label: "可自然发现的变化",
    summary: "离开期间对方过着自己的人生并发生了真实变化，再见时可从言行、口碑与线索中自然察觉。",
  },
  irreversible_cost: {
    label: "错过窗口的真实代价",
    summary: "客观期限或他人抉择已造成不可逆后果，但不替主角代演核心对手戏，留出善后与新局。",
  },
  quiet_skip: {
    label: "安静略过（不造流水账）",
    summary: "与当前故事无实质未竟纠葛，无需消耗推演注意力，也不编造无意义日常。",
  },
  insufficient_info: {
    label: "依据不足（暂不推演）",
    summary: "现有存档缺少该人物的独立动机、明确下落或时间流逝依据，诚实留白而非凭空编造。",
  },
};

export interface OffscreenEvolutionItem {
  id: string;
  runId: string;
  actorIds: string[];
  actorNames: string[];
  title: string;
  elapsedTimeLabel: string;
  derivedFrom: {
    goals: string[];
    resources: string[];
    information: string[];
    elapsedTime: string;
  };
  offscreenChange: string;
  participationPolicy: ParticipationPolicy;
  futurePlayerEntryHook: string;
  discoverableCues: string[];
  epistemicTier: "backstage_unrevealed";
  promotedToChronicle: false;
  origin: "curator_model_proposal" | "offline_demo_mock" | "deterministic_abstention";
}

export interface BrainReunionCandidate {
  id: string;
  evolutionId: string;
  targetFocus: string;
  naturalTriggerCondition: string;
  spoilerSafeSurfaceCue: string;
  backstageContextForBrain: string;
  reviewStatus: "quarantined_draft" | "approved_for_future_brain" | "dismissed";
  origin: "curator_model_proposal" | "offline_demo_mock";
}

export interface ProductionIsolationReceipt {
  runId: string;
  checkedAt: number;
  productionStateDigestBefore: string;
  productionStateDigestAfter: string;
  productionStateMutated: boolean;
  writtenProductionFields: string[];
}

export interface BackstageOffscreenInput {
  channel: "backstage_isolated_only";
  chatBindingKey: string;
  baseFloor: number;
  inWorldTimeAnchor: string;
  elapsedTimeLabel: string;
  backstageVaultSummary: string;
  activeClocks: Array<{
    id: string;
    title: string;
    progress: number;
    maxSteps: number;
    status: string;
    onstageSign: string;
    secretConsequence: string;
  }>;
  hardLedgersSummary: Array<{
    id: string;
    title: string;
    parties: string[];
    status: string;
    backstageVerdict: string;
  }>;
  /** Evidence-grounded actor summaries extracted directly from production state & chat. */
  derivedEvidence: DerivedOffscreenContextReport;
  /** Optional demo-only supplementary actor dossiers (empty for real imported snapshots). */
  demoActorDossiers: OffscreenActorDossier[];
}

export interface OffscreenSimulationRun {
  runId: string;
  timestamp: number;
  baseFloor: number;
  elapsedTimeLabel: string;
  runMode: "offline_demo_mock" | "model_proposal_validated" | "insufficient_context_abstained";
  attentionPlan: OffscreenAttentionDecision[];
  evolutions: OffscreenEvolutionItem[];
  reunionCandidates: BrainReunionCandidate[];
  isolationReceipt: ProductionIsolationReceipt;
  promptPreview: {
    systemPrompt: string;
    userPrompt: string;
  };
}

export interface OffscreenEcologyStore {
  schemaVersion: "curator_offscreen_v3";
  chatBindingKey: string;
  derivedEvidence: DerivedOffscreenContextReport;
  demoActors: OffscreenActorDossier[];
  runs: OffscreenSimulationRun[];
  reunionCandidates: BrainReunionCandidate[];
}
