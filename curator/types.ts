import type {
  EpistemicType,
  FactCertainty,
  NdeV5State,
  RelationBoundaryNote,
} from "../nde-v5/types";
import type { RawChatMessage } from "../nde-v5/harvester";

/**
 * 5-tier epistemic separation for NDE V5.4 Curator & World Chronicle:
 * 1) reader_observed      — Content already read by the player in chat prose.
 * 2) pc_known             — Information explicitly held/known/experienced by the player character.
 * 3) npc_belief           — Subjective judgment, misreading, or rumor held by an NPC (never promoted to fact).
 * 4) backstage_unrevealed — Backstage established facts/secrets/offscreen states not yet revealed in prose
 *                           (physically excluded from player-side Chronicle inputs).
 * 5) planned_unoccurred   — Unlanded future sparks, plans, or hypothetical trajectories
 *                           (never written as occurred history).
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
    description: "玩家已在聊天正文中亲眼读到的既成经过与公开细节。",
  },
  pc_known: {
    label: "角色已知",
    shortLabel: "角色已知",
    playerAllowed: true,
    description: "主角本人亲历、确认掌握或直接立下的约定与证据。",
  },
  npc_belief: {
    label: "他人主观判断",
    shortLabel: "主观认知",
    playerAllowed: true,
    description: "特定人物在正文流露的看法、猜疑或误读，不等同于客观真相。",
  },
  backstage_unrevealed: {
    label: "幕后未揭事实",
    shortLabel: "幕后未揭",
    playerAllowed: false,
    description: "仅存于幕后暗库、秘密裁决或场外推演的未披露事实，玩家侧输入物理隔离。",
  },
  planned_unoccurred: {
    label: "未发生计划",
    shortLabel: "未发计划",
    playerAllowed: false,
    description: "尚未落地的切口、预告与未来设想，严禁作为历史写入绘卷。",
  },
};

export interface ChronicleBranchFingerprint {
  chatBindingKey: string;
  anchorFloor: number;
  swipeId: number;
  branchSig: string;
  proseDigest: string;
}

export type AsyncCommitOutcome =
  | "accepted_exact"
  | "accepted_cold_hot_merge"
  | "rejected_binding_mismatch"
  | "rejected_floor_rollback"
  | "rejected_swipe_mismatch"
  | "rejected_prose_diverged";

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
  prose: string;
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
  /** Optional explicit secret strings used ONLY by offline safety audits to prove zero leakage. */
  auditSecretMarkers?: string[];
  /** Optional curated offscreen actor dossiers for Track B isolated simulation draft. */
  offscreenActors?: OffscreenActorDossier[];
}

/**
 * Physically sanitized Track A input passed to player-side Chronicle extraction & prompt builder.
 * Contains ZERO backstageVault, secret_truth, backstageVerdict, future sparks, or next-beat plans.
 */
export interface PlayerSafeChronicleInput {
  channel: "player_chronicle_safe";
  chatBindingKey: string;
  userName: string;
  charName: string;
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
    fact: string;
    epistemicTier: PlayerVisibleEpistemicTier;
    originalEpistemicType: EpistemicType;
    certainty: FactCertainty;
    involvedEntities: string[];
    holders: string[];
    evidence: string;
    relatedIds: string[];
    supersededById?: string;
  }>;
  milestones: Array<{
    id: string;
    volume: number;
    floor: number;
    inscription: string;
  }>;
  relationNotes: RelationBoundaryNote[];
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
  /** Counts of items physically stripped at the input firewall (for transparent audit only, never content). */
  strippedBackstageStats: {
    backstageVaultChars: number;
    brainNotesChars: number;
    seedSecretsStripped: number;
    clockSecretsStripped: number;
    hardLedgerVerdictsStripped: number;
    unlandedSparksStripped: number;
    unoccurredPlansStripped: number;
  };
}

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
  involvedEntities: string[];
  holders: string[];
  evidenceQuote: string;
  sourceKind: "fact_ledger" | "milestone" | "planted_trace" | "curated_delta" | "hot_tail_prose";
  supersededById?: string;
  correctionNote?: string;
}

export interface ChronicleCharacterIdentity {
  label: string;
  revealedAtFloor: number;
  evidenceFloor: number;
}

export interface ChronicleRelationshipShift {
  id: string;
  floor: number;
  revealedAtFloor: number;
  summary: string;
  evidenceQuote?: string;
  status: "active" | "superseded";
}

export interface ChronicleCharacterRecord {
  id: string;
  canonicalName: string;
  aliases: ChronicleCharacterIdentity[];
  firstSeenFloor: number;
  lastSeenFloor: number;
  presenceStatus: "active_onstage" | "departed_offscreen" | "referenced_only";
  publicRoles: ChronicleCharacterIdentity[];
  notableTraits: Array<{ trait: string; revealedAtFloor: number }>;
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
  status: PromiseStatus;
  resolvedAtFloor?: number;
  summary: string;
  evidenceQuote: string;
  epistemicTier: PlayerVisibleEpistemicTier;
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
}

export interface ChronicleUserOverrides {
  /** alias -> canonicalName overrides chosen manually by player */
  mergedAliases: Record<string, string>;
  hiddenEventIds: string[];
  bookmarkedEventIds: string[];
  factCorrections: Record<string, { correctedSummary: string; note: string; updatedAt: number }>;
}

export interface ChronicleCurationAudit {
  id: string;
  timestamp: number;
  mode: "baseline_l0" | "incremental_curate" | "stale_reject_check";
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
  schemaVersion: "curator_chronicle_v1";
  chatBindingKey: string;
  storyTitle: string;
  userName: string;
  charName: string;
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
  strippedBackstageStats: PlayerSafeChronicleInput["strippedBackstageStats"];
  curationLog: ChronicleCurationAudit[];
}

export interface ChronicleCurationPatch {
  patchId: string;
  anchorFingerprint: ChronicleBranchFingerprint;
  coveredUpToFloor: number;
  newEvents?: ChronicleEventRecord[];
  characterUpdates?: Array<{
    canonicalName: string;
    aliases?: ChronicleCharacterIdentity[];
    publicRoles?: ChronicleCharacterIdentity[];
    notableTraits?: Array<{ trait: string; revealedAtFloor: number }>;
    presenceStatus?: ChronicleCharacterRecord["presenceStatus"];
    relationshipShifts?: ChronicleRelationshipShift[];
  }>;
  promises?: ChroniclePromiseRecord[];
  causalLinks?: ChronicleCausalLink[];
  factSupersessions?: Array<{
    targetEventId: string;
    supersededById: string;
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
  /** Actor's own goals independent of the player. */
  ownGoals: string[];
  capabilities: string[];
  knownInfo: string[];
  blindSpots: string[];
  resources: string[];
  relationships: string[];
  /** Concrete unfinished stakes/promises/tensions involving the player (empty for unrelated passerby). */
  unresolvedStakesWithPc: string[];
  playerRelevance: OffscreenRelevanceBand;
  currentTrajectory: string;
  /** Optional linked world clock ID in backstage state (read-only). */
  linkedClockId?: string;
}

export type OffscreenAttentionAction = "simulate" | "light_check" | "quiet_skip";

export interface OffscreenAttentionDecision {
  actorId: string;
  actorName: string;
  action: OffscreenAttentionAction;
  priorityScore: number;
  rationale: string;
  signals: {
    hasUnresolvedStake: boolean;
    hasActiveClock: boolean;
    elapsedDaysFactor: number;
    autonomyAgencyFactor: number;
  };
}

/**
 * Policy governing how an offscreen development balances NPC autonomy with player agency:
 * - preserve_entry     : Advances the NPC's own effort up to a hinge point so the player can still participate on reunion.
 * - discoverable_shift : Genuine offscreen life change that the player discovers naturally via signs/rumors/reunion.
 * - irreversible_cost  : Genuine missed-window cost (world does not freeze), leaving aftermath & new ground instead of stealing climax.
 * - quiet_skip         : Deliberately skipped — avoids fabricating mundane filler history.
 */
export type ParticipationPolicy =
  | "preserve_entry"
  | "discoverable_shift"
  | "irreversible_cost"
  | "quiet_skip";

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
  /** Strictly false in v1 isolated draft — never auto-promoted into player Chronicle. */
  promotedToChronicle: false;
}

export interface BrainReunionCandidate {
  id: string;
  evolutionId: string;
  targetFocus: string;
  naturalTriggerCondition: string;
  spoilerSafeSurfaceCue: string;
  backstageContextForBrain: string;
  reviewStatus: "quarantined_draft" | "approved_for_future_brain" | "dismissed";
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
  elapsedDays: number;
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
  actors: OffscreenActorDossier[];
}

export interface OffscreenSimulationRun {
  runId: string;
  timestamp: number;
  baseFloor: number;
  elapsedDays: number;
  elapsedTimeLabel: string;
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
  schemaVersion: "curator_offscreen_v1";
  chatBindingKey: string;
  actors: OffscreenActorDossier[];
  runs: OffscreenSimulationRun[];
  reunionCandidates: BrainReunionCandidate[];
}
