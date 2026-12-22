import type {
  FactCertainty,
  NdeV5State,
  RelationBoundaryNote,
} from "../nde-v5/types";
import type { RawChatMessage } from "../nde-v5/harvester";

/**
 * Unified 7-class source authority taxonomy for NDE V5.4 Curator:
 * Separates first-hand player-visible sources from backend indexes, judgments, plans, and proposals.
 */
export type SourceAuthorityClass =
  | "player_input_prose"
  | "public_story_prose"
  | "historical_summary"
  | "backend_ledger_record"
  | "backend_design_and_judgment"
  | "unexecuted_plan"
  | "model_proposal";

export const SOURCE_AUTHORITY_META: Record<
  SourceAuthorityClass,
  { label: string; directPlayerVisible: boolean; description: string }
> = {
  player_input_prose: {
    label: "玩家亲历输入",
    directPlayerVisible: true,
    description: "玩家本人在聊天中发出的原文（第一手亲历证据，可直接归为角色已知）。",
  },
  public_story_prose: {
    label: "公开故事正文",
    directPlayerVisible: true,
    description: "清理思维链与内部标签后的正文叙述（第一手读者已读证据，含旁观切镜）。",
  },
  historical_summary: {
    label: "历史压缩摘要",
    directPlayerVisible: true,
    description: "快照中缺失原文楼层的压缩摘要，必须显式标注非正文原句，不得为后台记录背书。",
  },
  backend_ledger_record: {
    label: "后台事实账索引",
    directPlayerVisible: false,
    description: "Sync/Brain 写入的事实账记录，仅可用于定位同楼层公开正文，不得未经核验继承正文外语义或知情者。",
  },
  backend_design_and_judgment: {
    label: "后台判断与设计记录",
    directPlayerVisible: false,
    description: "关系备注、里程碑、微痕原卡、人物弧光与时钟等后台设计/判断，默认仅供 Track B 或原文定位，严禁未经核实直出绘卷。",
  },
  unexecuted_plan: {
    label: "未执行方案与切口",
    directPlayerVisible: false,
    description: "尚未落地的切口、未来计划与预演方向，严禁写入历史绘卷。",
  },
  model_proposal: {
    label: "史官语义整理提案",
    directPlayerVisible: true,
    description: "仅基于已核验公开正文产出的语义归类、约定、关系变化与因果提案，须经分支指纹与单调水位校验。",
  },
};

/**
 * 5-tier epistemic separation for NDE V5.4 Curator & World Chronicle:
 * 1) reader_observed      — Content already read by the player in chat prose (including cutaway/third-person prose PC didn't witness).
 * 2) pc_known             — Information explicitly experienced/written by PC (player input prose or verified semantic curation).
 * 3) npc_belief           — Subjective judgment, misreading, or rumor publicly expressed by an NPC in prose (never promoted to objective fact).
 * 4) backstage_unrevealed — Backstage established facts/secrets, backend judgments, unexpressed NPC knowledge, or offscreen states (physically excluded from Track A).
 * 5) planned_unoccurred   — Unlanded future sparks, plans, or unlanded design card details (never written as occurred history).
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
    description: "主角本人亲历、亲口发出或经公开正文核验由主角直接掌握的既定信息。",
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
    description: "仅存于幕后暗库、后台关系判断、设计原卡未落地细节或场外推演，玩家侧输入物理隔离。",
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
 * Notice: NO backend-only provenance (`backend_milestone`, `backend_trace_echo`, `backend_trace_payoff`)
 * is permitted to bypass directly into player-visible Chronicle text!
 */
export type PublicProvenanceKind =
  | "direct_chat_prose"
  | "prose_excerpt_only"
  | "historical_summary_only";

export type BackendSourceChannel =
  | "fact_ledger"
  | "relation_note"
  | "milestone"
  | "planted_trace"
  | "trace_payoff";

export type WithheldFactReason =
  | "planned_unoccurred"
  | "npc_only_no_public_prose_grounding"
  | "npc_belief_unexpressed_in_prose"
  | "unverified_backend_ledger_no_prose"
  | "backend_semantics_unverified_prose_only_emitted"
  | "backend_judgment_no_public_prose_grounding"
  | "backend_milestone_no_public_prose_grounding"
  | "trace_design_no_public_prose_grounding"
  | "trace_design_partially_landed_prose_only";

export interface WithheldFactAuditEntry {
  id: string;
  floor: number;
  sourceChannel: BackendSourceChannel;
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
  /** Digest over structured public inputs <= anchorFloor (mandatory when non-"none"). */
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

export type TavernImportGapKind =
  | "malformed_json"
  | "system_line"
  | "empty_message"
  | "swipe_out_of_bounds"
  | "internal_block_only"
  | "unrecognized_wrapper"
  | "truncated_prose_tag"
  | "structured_payload_only";

export interface TavernImportGap {
  floor: number;
  lineNumber: number;
  kind: TavernImportGapKind;
  reason: string;
}

export interface TavernImportReport {
  fileName: string;
  totalLines: number;
  hasHeaderMetadata: boolean;
  hasNdeMetadata: boolean;
  totalMessageSlots: number;
  proseTurnCount: number;
  userTurnCount: number;
  assistantTurnCount: number;
  summaryOnlyCount: number;
  systemLineCount: number;
  malformedLineCount: number;
  discardedSwipeCount: number;
  variableFloorsStripped: number;
  hiddenReasoningFloorsStripped: number;
  internalBlockFloorsStripped: number;
  gaps: TavernImportGap[];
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
  /** True when this turn is the opening greeting message (F0 assistant). */
  isOpening?: boolean;
  /** Optional speaker name from JSONL message `name` field (never from backstage metadata). */
  speakerName?: string;
  /** Total swipe count on this floor if known (non-selected swipes are physically discarded). */
  swipeCount?: number;
  /** True when preset CoT/options/comments/widgets were stripped from this floor. */
  hadInternalBlocksStripped?: boolean;
  /** Optional non-sensitive gap/truncation notice for this floor. */
  gapNotice?: string;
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
  /** Explicit flag indicating whether this bundle is a built-in demo fixture, an imported snapshot, or a local SillyTavern JSONL chat. */
  sourceOrigin: "builtin_demo" | "imported_snapshot" | "imported_tavern_jsonl";
  /** Optional import diagnostics & gap summary for local SillyTavern JSONL imports. */
  importReport?: TavernImportReport;
  /** Optional explicit secret strings used ONLY by offline safety audits to prove zero leakage. */
  auditSecretMarkers?: string[];
  /** Optional demo-only scripted offscreen actor dossiers (only for built-in demo fixtures, never fabricated for real snapshots). */
  demoOffscreenActors?: OffscreenActorDossier[];
}

/**
 * Physically sanitized, time-bounded (`<= asOfFloor`), unified-provenance Track A input.
 *
 * ALL backend channels (`recentFacts`, `dormantFacts`, `relationNotes`, `coldMilestones`,
 * `plantedTraces.echo`, `plantedTraces.payoffNote`) pass through the SAME public-prose gate:
 * - Zero unverified backend commentary, judgments, or partial-landing design card details;
 * - Zero automatic inheritance of backend `epistemicType`, `holders`, or unverified entity-as-character promotions!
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
  /**
   * Confirmed human character names ONLY (`charName` + `characterArcs[].name`) that
   * literally appeared in `<= asOfFloor` `chat_prose`.
   * Shops, items, places, organizations, or unrevealed names are NEVER included here!
   */
  confirmedPublicCharacters: string[];
  /**
   * Prose-verified records anchored by ledger pointers.
   * Epistemic tier & holders come STRICTLY from the matched `chat_prose` turn role
   * (`user` -> `pc_known` + `[userName]`; `assistant` -> `reader_observed` + `[]`),
   * NEVER inherited blindly from unverified backend metadata!
   */
  publicFacts: Array<{
    id: string;
    floor: number;
    swipeId: number;
    branchSig: string;
    /** Strictly verified verbatim chat_prose text (NEVER unverified backend commentary!). */
    fact: string;
    epistemicTier: PlayerVisibleEpistemicTier;
    certainty: FactCertainty;
    provenanceKind: "direct_chat_prose" | "prose_excerpt_only";
    /** Only confirmed public characters appearing verbatim in this prose excerpt (plus PC if user turn). */
    involvedEntities: string[];
    /** Strictly provenance-derived holders (`[userName]` for user prose, `[]` for assistant prose). */
    holders: string[];
    /** Exact verbatim excerpt from chat_prose at <= floor. */
    evidence: string;
    relatedIds: string[];
    supersededById?: string;
    supersededAtFloor?: number;
  }>;
  /** ONLY milestones verified against <= floor chat_prose (unverified Brain wording stripped/withheld). */
  milestones: Array<{
    id: string;
    volume: number;
    floor: number;
    inscription: string;
    provenanceKind: "direct_chat_prose" | "prose_excerpt_only";
    evidenceQuote: string;
  }>;
  /** ONLY relation notes verified verbatim in <= floor chat_prose (unverified Brain judgments withheld!). */
  relationNotes: Array<
    RelationBoundaryNote & {
      provenanceKind: "direct_chat_prose";
      supersededAtFloor?: number;
    }
  >;
  /**
   * ONLY planted traces verified against <= floor chat_prose:
   * - `echo` is STRICTLY the verified verbatim chat_prose excerpt (NEVER unlanded design card text!);
   * - `payoffNote` is STRICTLY the verified verbatim payoffFloor chat_prose excerpt (and stripped if > asOfFloor);
   * - `focus` is preserved ONLY as an unclassified topic label if it appears in <= floor prose, NEVER promoted to a Character!
   */
  landedTraces: Array<{
    id: string;
    focus: string;
    echo: string;
    floor: number;
    swipeId: number;
    status: "planted" | "echoed" | "paid_off" | "retired";
    provenanceKind: "direct_chat_prose" | "prose_excerpt_only";
    payoffFloor?: number;
    payoffNote?: string;
    payoffProvenanceKind?: "direct_chat_prose" | "prose_excerpt_only";
    relatedFactIds: string[];
  }>;
  /** Non-sensitive audit metadata across ALL backend channels withheld or stripped down to prose only. */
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
    backendRelationNotesWithheld: number;
    backendMilestonesWithheld: number;
    backendTracesWithheld: number;
    traceDesignsStrippedToProse: number;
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
  /** Original chat turn role when known (`user` = player input, `assistant` = model narration/dialogue/PC ghostwriting). */
  turnRole?: "user" | "assistant";
  /** True when originating from F0 opening greeting. */
  isOpening?: boolean;
  /** Optional display speaker name from the source floor. */
  speakerName?: string;
  /** Total swipe count on source floor when > 1 (non-active swipes are discarded). */
  swipeCount?: number;
  involvedEntities: string[];
  holders: string[];
  /** Strictly verified verbatim prose excerpt; empty string if none (never fabricated). */
  evidenceQuote: string;
  sourceKind:
    | "direct_prose_turn"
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
  /** Latest floor where this character was mentioned in public prose (NOT a claim of physical onstage presence). */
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

/**
 * Player-verified attribution categories for checking old promises, proposals, thoughts,
 * spoken statements, mutual agreements, and assistant-narrated PC actions.
 * Stored strictly as time-bounded non-destructive user overrides (NEVER guessed by regex!).
 */
export type ChronicleAttributionKind =
  | "player_input"
  | "npc_proposal"
  | "inner_thought"
  | "spoken_aloud"
  | "mutual_agreement"
  | "assistant_narrated_pc"
  | "uncertain";

export const CHRONICLE_ATTRIBUTION_META: Record<
  ChronicleAttributionKind,
  { label: string; shortLabel: string; description: string }
> = {
  player_input: {
    label: "玩家本人输入",
    shortLabel: "玩家输入",
    description: "确认来自玩家消息楼层的本人表态、承诺或决定。",
  },
  npc_proposal: {
    label: "仅 NPC 提议（尚未同意）",
    shortLabel: "NPC 提议",
    description: "对方在正文中提出方案、条件或邀约，此时尚未看到双方落锤。",
  },
  inner_thought: {
    label: "人物心里想过（未说出口）",
    shortLabel: "心里想过",
    description: "仅出现在内心独白或旁白心理描写中，并未实际向对方说出口。",
  },
  spoken_aloud: {
    label: "实际说出口（单方表态）",
    shortLabel: "已说出口",
    description: "人物在场实际说出的话语或表态，但不自动等于双方已达成一致。",
  },
  mutual_agreement: {
    label: "双方已明确同意",
    shortLabel: "双方已同意",
    description: "对照前后楼层确认双方均已明确应允或敲定该约定。",
  },
  assistant_narrated_pc: {
    label: "助手楼代写主控行为",
    shortLabel: "助手代写主控",
    description: "主控的动作、点头或回应由助手正文代写，溯源归属助手楼而非玩家本人输入。",
  },
  uncertain: {
    label: "归属不明（保留原文不确定性）",
    shortLabel: "归属待定",
    description: "原文语境尚不足以断定由谁答应或是否成立，保留原文与不确定性。",
  },
};

export interface ChronicleAttributionNote {
  kind: ChronicleAttributionKind;
  /** Optional speaker or agreeing parties noted by player (e.g. "陈砚提议 / 林深未答"). */
  speakerOrParties: string;
  /** Optional verification memo. */
  note: string;
  /** Earliest floor at which this attribution check is valid (guards time-replay!). */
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
  /** eventId -> time-bounded player attribution / agreement verification note. */
  attributionNotes?: Record<string, ChronicleAttributionNote>;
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

export interface ChronicleProseSearchHit {
  floor: number;
  swipeId: number;
  role: "user" | "assistant";
  isOpening?: boolean;
  speakerName?: string;
  swipeCount?: number;
  epistemicTier: "pc_known" | "reader_observed";
  /** Intact contextual excerpt centered around the first match in cleaned `chat_prose`. */
  matchedExcerpt: string;
  /** 0-based character offset of the first match in `turn.prose`. */
  matchStartOffset: number;
  /** Total case-insensitive occurrences of the search query in this floor's cleaned prose. */
  matchCount: number;
  /** True when this floor already carries indexed NDE records (`fact_ledger`/`milestone`/`planted_trace`). */
  hasIndexedFactsOnFloor: boolean;
  /** True when at least one visible event card on this floor already matched the query. */
  coveredByVisibleEventMatch: boolean;
}

export interface WorldChronicleStore {
  schemaVersion: "curator_chronicle_v4";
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
  importReport?: TavernImportReport;
  curationLog: ChronicleCurationAudit[];
}

export interface ChronicleEventSemanticAnnotation {
  targetEventId: string;
  epistemicTier: PlayerVisibleEpistemicTier;
  holders?: string[];
  title?: string;
  summary?: string;
  annotatedAtFloor: number;
  origin: "curator_model_proposal" | "offline_demo_mock";
}

export interface ChronicleCurationPatch {
  patchId: string;
  origin: "curator_model_proposal" | "offline_demo_mock";
  anchorFingerprint: ChronicleBranchFingerprint;
  coveredUpToFloor: number;
  newEvents?: ChronicleEventRecord[];
  /** Explicit semantic tier / holder / summary refinements from Curator model (or demo mock) reading ONLY public prose. */
  eventAnnotations?: ChronicleEventSemanticAnnotation[];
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
