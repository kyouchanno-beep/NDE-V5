export type ApiProvider = "openai" | "anthropic" | "gemini" | "st_fallback";

export type ProxyTransportMode = "auto" | "proxy" | "direct";

export type AntiRefusalMode = "tool_armor" | "off";

export type BrainTriggerMode = "auto" | "manual" | "paused";

export type TidalPhase = "seeding" | "rising" | "peak" | "aftermath";

export type TensionLevel = "calm" | "friction" | "peak";

export type SparkUrgency = "casual" | "brewing" | "ready";

export type SeedStage = "latent" | "planted" | "brewing" | "anchored" | "retired";

export type DramaCeiling = "cozy" | "moderate" | "high_stakes";

export type PartnerWakeSignal = "no" | "soft" | "urgent";

export type D0ActionMode = "auto" | "keep_blank" | "pick" | "decelerate";

export type DecelerateLens = "air_aftermath" | "inward_trace" | "tabletop_profile";

export type TensionMood = "conflict" | "intimate" | "aftermath" | "neutral";

export type LongArcPace = "slow_burn" | "balanced" | "brisk";
export type ScenePace = "linger" | "balanced" | "crisp";
export type TurnBeatLength = "leave_space" | "standard" | "full_beat";

export interface RhythmProfile {
  /** Overall multi-volume story progression pace. Default "balanced". */
  longArcPace: LongArcPace;
  /** Pacing inside the current scene/exchange. Default "balanced". */
  scenePace: ScenePace;
  /** Where each single assistant turn should stop and hand control back to the player. Default "standard". */
  turnBeatLength: TurnBeatLength;
}

export type D0PressureLevel = "subtle" | "guided" | "assertive";

export type D0PressureMode = D0PressureLevel | "auto";

export type SparkEngagement = "load_bearing" | "neutral" | "cold";

export type IsolationAxis = "spatial" | "timeline";

export type NarrativeToneId =
  | "auto"
  | "light_humor"
  | "slow_healing"
  | "grounded_deep"
  | "dark_pressure";

export type NarrativeFocusId =
  | "intimacy"
  | "social_depth"
  | "scheme_tactics"
  | "mystery_loop";

export interface NarrativeProfile {
  /** Single-select story tone flavor. Default "auto" (zero injection). "dark_pressure" requires explicit user opt-in. */
  tone: NarrativeToneId;
  /** Optional multi-select narrative focus booster modules. Default [] (zero injection). */
  focuses: NarrativeFocusId[];
  /** Optional user custom flavor note (<= 300 chars), independent from plot pinboard directives. */
  customNote?: string;
}

export interface ApiProfile {
  provider: ApiProvider;
  proxyMode?: ProxyTransportMode;
  antiRefusalMode?: AntiRefusalMode;
  baseUrl: string;
  apiKey: string;
  model: string;
  customHeaders: string;
  temperature: number;
  maxTokens: number;
}

export interface ApiSettings {
  brain: ApiProfile;
  sync: ApiProfile;
  brainTriggerMode: BrainTriggerMode;
  brainCooldownTurns: number;
  maxCallsPerMinute: number;
  brainContextTokenBudget: number;
  /** Prompt injection depth in chat stream (default 0 = @D0, configurable 0/1/2 for preset compatibility). */
  injectDepth?: 0 | 1 | 2;
  /** Prompt injection role (default "system", switchable to "user" for strict alternating proxies). */
  injectRole?: "system" | "user";
  /** @D0 pressure level (fixed subtle/guided/assertive or dynamic auto decided by Sync). Default "subtle". */
  d0PressureMode?: D0PressureMode;
  /** Maximum plot sparks Sync may co-stage in a single same-beat turn (excluding optional 1 trace). Default 1. */
  d0MaxPlotSparks?: 1 | 2 | 3;
  /** Decoupled 3-dimension user rhythm preferences (long-arc x scene x single-turn beat length). */
  rhythmProfile?: RhythmProfile;
  /** Whether high-tension/warmth climax_blank mutes @D0 plot sparks across all 4 pressure modes. Default true. */
  d0RespectClimaxBlank?: boolean;
  /** Whether active @D0 stage cues (isolated from policy boilerplate) trigger SillyTavern worldbook keyword scan. Default true. */
  d0WorldbookScan?: boolean;
  /** Global default L3 narrative tone & focus booster profile (overridable per chat). */
  defaultNarrativeProfile?: NarrativeProfile;
  /** Optional comma-separated custom prose wrapper tag names (e.g. "story, content"). */
  customProseTags?: string;
  /** Optional comma-separated extra tag names to strip from prose (e.g. "statusbar, mem"). */
  customStripTags?: string;
  /** Global per-book blacklist of worldbook names excluded from NDE harvesting (does not affect main chat). */
  ignoredWorldbooks?: string[];
  /** Auto-probe read-only external memory bridges (ST-BaiBai-Book / ACU / native Summarize) for Brain & Writers' Room (default true). */
  externalMemoryBridge?: boolean;
  /** Last modified epoch ms for newest-wins cross-device sync between localStorage and server settings.json. */
  updatedAt?: number;
}

export interface GenreDNA {
  primaryAxis: string;
  secondaryAxis: string;
  dramaCeiling: DramaCeiling;
  toneGuardrail: string;
  loreRichness: "sparse" | "medium" | "dense";
}

export interface ArcWave {
  volumeNumber: number;
  volumeTitle: string;
  dramaticQuestion: string;
  tidalPhase: TidalPhase;
  readinessNotes: string;
  nextHorizonHint: string;
  nonSpoilerGuard: string;
  /** Optional public world-rule & progression gravity guardrail (empty for pure slice-of-life/romance). */
  worldGravity?: string;
}

export interface StoryThread {
  id: string;
  axis: "A" | "B";
  title: string;
  status: "active" | "dormant" | "resolved";
  summary: string;
  nextShift: string;
}

export interface CharacterArc {
  id: string;
  name: string;
  armor: string;
  fracture: string;
  shiftEvidence: string;
  nextCatalyst: string;
}

export interface ForeshadowSeed {
  id: string;
  stage: SeedStage;
  onstage_spark: string;
  trigger_hint: string;
  secret_truth: string;
  plantedFloor: number | null;
  lastEchoFloor: number | null;
}

export type EpistemicType = "fact" | "belief" | "hypothesis" | "plan";

export type FactCertainty = "confirmed" | "uncertain";

export type VaultOp = "keep" | "replace";

/**
 * Forward-compatible event/fact ledger record (V5.3.1):
 * - Preserves `{ floor, fact }` baseline for 100% backward compatibility with V5.0–V5.3.0 saves.
 * - Explicitly separates `involvedEntities` (characters/factions/items in the event) from
 *   `holders` (epistemic knowers/believers) so future V5.3.2 & physically-isolated World Chronicle
 *   can reuse clean source anchors (`id`, `floor`, `swipeId`, `branchSig`, `epistemicType`, `relatedIds`).
 */
export interface LedgerFactRecord {
  /** Unique deterministic or minted event ID (e.g. `EV_F12_1`). */
  id?: string;
  floor: number;
  swipeId?: number;
  branchSig?: string;
  fact: string;
  /** Strict 4-way epistemic typing: objective fact vs subjective belief vs unconfirmed hypothesis vs unexecuted plan. */
  epistemicType?: EpistemicType;
  /** Anti-distortion certainty flag: "uncertain" items are surfaced to Brain for single-point audit. */
  certainty?: FactCertainty;
  /** Characters/factions/items involved in the event (distinct from epistemic holders). */
  involvedEntities?: string[];
  /** Characters/factions who hold/know this fact, belief, hypothesis, or plan. */
  holders?: string[];
  /** Concise prose evidence anchor (never verbose copies). */
  evidence?: string;
  /** Cross-event reference IDs for causal linkage & isolated World Chronicle reuse. */
  relatedIds?: string[];
  source?: "sync" | "catchup" | "brain" | "legacy";
  /** Floor where this fact was archived into the lossless dormant vault. */
  archivedAtFloor?: number;
  /** Optional ID of a later record that superseded/corrected this entry. */
  supersededById?: string;
}

/**
 * A04 Non-Offsetting Behavioral & Permission Note (strictly non-numeric, observable boundaries:
 * keys, titles, seating distance, taboos, routines).
 */
export interface RelationBoundaryNote {
  id: string;
  subject: string;
  note: string;
  floor: number;
  status: "active" | "superseded";
}

export type WorldClockKind = "objective_deadline" | "event_pressure";

export type WorldClockProgressSource =
  | "init"
  | "sync"
  | "catchup"
  | "brain_calibration";

export interface WorldClock {
  id: string;
  title: string;
  progress: number;
  maxSteps: number;
  onstage_sign: string;
  trigger_hint: string;
  secret_consequence: string;
  /** V5.3.1 adds "dormant" so inactive regional/branch clocks coexist without deletion. */
  status: "ticking" | "ready" | "dormant" | "resolved";
  /** Optional spillover hint when progress fills (non-railroading background shift, never forcing player choice). */
  spilloverHint?: string;
  /** Explicit distinction between objective time-bound deadline clocks vs event/pressure escalation clocks. */
  clockKind?: WorldClockKind;
  lastTickedFloor?: number;
  lastTickedSwipeId?: number;
  lastTickReason?: string;
  /** Story-time or event evidence anchor already absorbed into current progress (prevents double-counting). */
  lastCountedAnchor?: string;
  /** Provenance of the most recent authoritative progress commit. */
  lastProgressSource?: WorldClockProgressSource;
  /** Excess steps beyond `maxSteps` when a large time skip overflows the clock. */
  overflowSteps?: number;
  /** Floor where the clock reached `ready` (critical/overflow threshold). */
  readyFloor?: number;
  /** Floor where the clock was settled (`resolved`). */
  resolvedFloor?: number;
  /** Concise note when a clock is paused/downgraded to `dormant`. */
  dormantReason?: string;
  /** Audit metadata for the latest justified Brain calibration (never set by normal replan echo). */
  lastCalibrationFloor?: number;
  lastCalibrationReason?: string;
}

export interface SessionAvoidanceAnchor {
  id: string;
  floor: number;
  branchSig?: string;
  reason: string;
  summary?: string;
  confidence: "strong" | "medium";
  createdAt: number;
  ttlTurns: number;
  turnsElapsed: number;
}

/**
 * Session-Scoped metadata (immune to Timeline-Scoped `rollbackToFloor`):
 * captures 3-tier negative feedback (single swipe filtered as noise) and lightweight input cadence telemetry.
 */
export interface SessionMeta {
  swipeStreak?: {
    floor: number;
    count: number;
    lastSwipeId: number;
    updatedAt: number;
  };
  lastDeletedFloor?: number;
  lastDeletedAt?: number;
  lastDeletedSummary?: string;
  avoidanceAnchors: SessionAvoidanceAnchor[];
  /** Rolling last-12 player input char lengths (zero-LLM telemetry for future rhythm adaptation). */
  recentUserInputLengths?: number[];
}

export type FunnelMode = "spread" | "candidate" | "converged" | "directed";

export type FunnelLayer = "L1" | "L2" | "L3";

export type ConditionalOperatorId =
  | "A03_AFTERMATH_PAYOFF"
  | "A04_SCAR_BOUNDARY"
  | "A06_GROUP_ECHO"
  | "A09_CONVERGE_DEPTH"
  | "C01_OPENING_SPARK"
  | "C02_REJECTED_BREAKOUT"
  | "C03_DAILY_TEXTURE"
  | "C04_MULTIPARTY_STAKES"
  | "C05_PIVOT_REFRAME";

export interface FunnelCandidateState {
  focus: string;
  entities: string[];
  originFloor: number;
  lastActiveFloor: number;
  engagedTurns: number;
  evidenceExcerpts: string[];
  sourceSparkIds: string[];
  /** True when seeded or reinforced by a structured plot spark or improv_seed (required to pierce Brain cooldown). */
  hasStructuredHook?: boolean;
}

export interface FunnelFocusState {
  focus: string;
  entities: string[];
  enteredFloor: number;
  lastActiveFloor: number;
  /** Anti-rewind L0 anchor: concrete beats from the turns that triggered convergence. */
  landedL0Summary: string;
  landedL0Floors: number[];
  /** Consecutive Brain boxes without player engagement on this focus (>= 2 triggers painless abortion). */
  unengagedBoxes: number;
  /** Tracks whether the player engaged this focus during the current Brain box. */
  engagedInCurrentBox: boolean;
  /** True once the one-shot first-convergence cooldown-pierce Brain wake has been handled. */
  pierceConsumed: boolean;
}

export interface FunnelClosedRecord {
  focus: string;
  floor: number;
  outcome: "paid_off" | "aborted" | "pivoted";
}

export type PlayerStance = "investing" | "observing" | "withdrawing" | "uninvolved";

export type DirectedBeatStatus = "pending" | "active" | "completed" | "skipped_satisfied";

export interface DirectedBeat {
  id: string;
  index: number;
  goal: string;
  onstageCue: string;
  status: DirectedBeatStatus;
  landedFloor?: number;
  note?: string;
}

export type DirectedSequenceStatus = "active" | "paused" | "completed" | "aborted";

export interface DirectedSequenceState {
  id: string;
  title: string;
  beats: DirectedBeat[];
  currentBeatIndex: number;
  status: DirectedSequenceStatus;
  createdFloor: number;
  activatedFloor: number;
  lastUpdatedFloor: number;
  /** Consecutive mild-detour turns on the current beat (>2 auto-pauses cleanly into Spread). */
  deferCount: number;
  /** Last floor where Sync already transitioned a beat (prevents double-advancing on Continue). */
  lastTransitionFloor?: number;
  /** Last floor where Sync counted a mild_detour (prevents same-floor Continue multi-counting). */
  lastDeferFloor?: number;
  /** Lightweight reason displayed on the panel status strip when paused/completed/aborted. */
  statusReason?: string;
  /** Writers' Room message ID that originated this sequence. */
  sourceMessageId?: string;
}

export interface DirectedSequenceDraft {
  id: string;
  title: string;
  beats: Array<{ goal: string; onstageCue: string }>;
  adopted?: boolean;
  adoptedSequenceId?: string;
}

export type HardLedgerStatus = "active" | "resolved" | "invalidated" | "dormant";

export interface HardLedgerRecord {
  id: string;
  title: string;
  /** Associated characters / factions / forces. */
  parties: string[];
  /** Qualitative core interests & overt goals (never generic numeric tables). */
  coreInterests: string[];
  /** Qualitative red lines, taboos & concerns. */
  redLines: string[];
  /** Concrete chips, leverage, or information asymmetries held by parties. */
  chipsAndLeverage: string[];
  /** Qualitative acceptable exchange terms or concession conditions. */
  exchangeTerms: string[];
  /** Situational triggers that invalidate or retire this ledger. */
  invalidationTriggers: string[];
  /** Tier B camera-visible, zero-spoiler behavioral boundary for @D0 (never leaks secrets). */
  onstageBoundary: string;
  /** Backstage-only adjudication rationale (0-byte across @D0 firewall). */
  backstageVerdict?: string;
  /** True when backstage ledger remains active, but current scene/camera has left its participants (pauses @D0 injection until re-encounter). */
  onstageMuted?: boolean;
  status: HardLedgerStatus;
  createdFloor: number;
  lastUpdatedFloor: number;
  /** Consecutive Brain boxes without activity (auto-demotes to dormant to avoid zombie sparse tax). */
  staleBoxes: number;
}

export type A02VerdictOutcome =
  | "unchanged"
  | "blocked"
  | "gray_success"
  | "breakthrough"
  | "creative_bypass"
  | "invalidated"
  | "npc_pivot";

export interface NarrativeFunnelState {
  mode: FunnelMode;
  candidate: FunnelCandidateState | null;
  converged: FunnelFocusState | null;
  /** V5.3.3 unified Directed authorized 2~4 beat sequence (Timeline-Scoped). */
  directed?: DirectedSequenceState | null;
  recentClosedFocuses?: FunnelClosedRecord[];
}

export interface SparkItem {
  id: string;
  sourceType: "thread" | "seed" | "clock" | "arc" | "daily" | "trace";
  sourceId: string;
  urgency: SparkUrgency;
  onstage_spark: string;
  trigger_hint: string;
  /** Optional in-scene character attitude/motivation pointer (What, never acting instructions How). */
  characterStance?: string;
  /** V5.3.2 backend-only convergence layer (NEVER rendered into @D0). */
  funnelLayer?: FunnelLayer;
  /** V5.3.2 backend-only prerequisite spark IDs that must be consumed before this spark unlocks. */
  requiresSparkIds?: string[];
  /** V5.3.2 backend-only focus label linking a spark to a convergence topic/entity. */
  focusTag?: string;
  /** V5.3.2 low-gravity safe exit / breather spark inside a Converged box enabling painless player pivot. */
  isSafeExit?: boolean;
  /** @legacy V5.2.1 load-bearing state (kept neutral in V5.2.2+ unified card-box architecture). */
  engagement?: SparkEngagement;
  /** @legacy V5.2.1 engaged turns counter (kept 0 in V5.2.2+). */
  engagedTurns?: number;
  /** Suspended by Partner because an unintended backstage leak was spotted (never rewritten). */
  blockedLeak?: boolean;
  shownCount: number;
  /** Last assistant floor where this card was injected into @D0 (used for 1-turn trace restage cooldown). */
  lastShownFloor?: number;
  /** V5.3.3+ P1: true when Sync confirms prose has opened/initiated this regular spark mid-interaction (not yet settled). */
  inProgress?: boolean;
  /** Floor where this spark was last marked in-progress by Sync. */
  inProgressFloor?: number;
  /** Latest public progress summary captured when this spark was marked in-progress (safe for @D0 continuation). */
  inProgressSummary?: string;
  status: "available" | "consumed" | "cold" | "expired";
  createdFloor: number;
}

export interface ColdMilestone {
  id: string;
  volume: number;
  floor: number;
  inscription: string;
}

export interface RejectedDraftRecord {
  summary: string;
  reason: string;
  floor: number;
  timestamp: number;
}

export interface ImprovSeedItem {
  floor: number;
  detail: string;
  digested?: boolean;
  digestedAtFloor?: number;
}

export type AmbientTraceStatus = "pending" | "staged" | "landed" | "promoted";
export type AmbientTraceSignal = "hold" | "fit" | "landed" | "engaged";

export interface AmbientTraceCandidate {
  id: string;
  /** Focus label grouping multi-angle buildup (e.g. an offscreen figure, distant current, or onstage character's hidden facet). */
  focus: string;
  /** Portable concrete motif/surface detail (zero backstage spoilers, anti-spoiling if inspected early). */
  motif: string;
  /** Required scene carrier (e.g. "需外人/市井/书信接口" or "只要某角色在场即可"). */
  carrier: string;
  createdFloor: number;
  status: AmbientTraceStatus;
  /** Turns held waiting for a fitting scene (handed back to Brain so it can pivot if player stays indoors). */
  heldTurns: number;
  /** Total times staged into @D0 (strictly 1-shot per staging, capped to avoid nagging). */
  stagedCount: number;
  /** Last floor where this trace was staged into @D0 (-1 if never staged). */
  lastStagedFloor: number;
}

/**
 * Deterministic provenance state of attached settlement prose for a consumed trace card (V2 minimal model):
 * - TypeScript ONLY tracks source, floor, swipe, version, consumption status, and rollback integrity.
 * - TypeScript NEVER makes open-domain natural-language truth or semantic equivalence verdicts.
 */
export type PlantedTraceProvenanceStatus =
  | "prose_attached"
  | "prose_partial_gap"
  | "prose_unavailable";

/** Deterministic bounded raw prose reference captured from an assistant floor covered by Sync settlement. */
export interface TraceProseSourceRef {
  floor: number;
  swipeId: number;
  branchSig?: string;
  /** Raw floor prose snapshot (structural head/tail truncation only; never rewritten or judged by TS). */
  excerpt: string;
  /** True when the source floor prose exceeded the structural snapshot cap and had its middle omitted. */
  truncated?: boolean;
}

export interface PlantedTraceRecord {
  id: string;
  focus: string;
  /** Original planned motif (retained strictly for backstage/diagnostic/UI traceability; NEVER fed to Brain/Writers Room as prose fact in v2). */
  motif: string;
  /**
   * Legacy pre-v2 field (previously copied planned motif directly).
   * For provenanceVersion === 2 records, kept empty "" because consumption does NOT certify prose realization.
   * For legacy saves (provenanceVersion === undefined), preserved as-is for continuity.
   */
  echo: string;
  floor: number;
  swipeId: number;
  /** V5.3.2 foreshadowing lifecycle status (defaults to "planted" for legacy records). */
  status?: "planted" | "echoed" | "paid_off" | "retired";
  /** Floor where this planted trace was naturally paid off / recycled (Brain legislative - [伏笔回收]). */
  payoffFloor?: number;
  /** Concise note of how this trace paid off in prose. */
  payoffNote?: string;
  /** Optional linked ledger fact IDs for causal traceability (reused by v2 to link settlement Sync/catchup facts). */
  relatedFactIds?: string[];
  /** V2 provenance schema marker (absent/undefined on legacy pre-v2 saves). */
  provenanceVersion?: 2;
  /** Branch signature at Sync consumption time for deterministic swipe/branch audit. */
  branchSig?: string;
  /** Deterministic availability status of raw prose source snapshot(s) (NOT a semantic truth verdict). */
  provenanceStatus?: PlantedTraceProvenanceStatus;
  /** Exact assistant floor(s) covered by the Sync settlement that consumed this trace (e.g. [104] or catchup [104, 106]). */
  sourceFloors?: number[];
  /** Missed assistant floor(s) outside the harvest window during catchup settlement (when provenanceStatus === "prose_partial_gap"). */
  uncoveredFloors?: number[];
  /** Deterministic raw prose source snapshot(s) from covered settlement floor(s) for downstream LLM self-verification. */
  proseRefs?: TraceProseSourceRef[];
}

export interface MacroBoard {
  initialized: boolean;
  initializedAtFloor: number;
  lastBrainFloor: number;
  genreDNA: GenreDNA;
  arcWave: ArcWave;
  coldMilestones: ColdMilestone[];
  threads: StoryThread[];
  characterArcs: CharacterArc[];
  seeds: ForeshadowSeed[];
  clocks: WorldClock[];
  sparks: SparkItem[];
  /** True when Brain explicitly emitted an empty spark box (e.g. `- 暂无新切口`) so cooldown is respected instead of immediately piercing as "ammo depleted". */
  intentionalEmptyBox?: boolean;
  pacingNote: string;
  /** Spoiler-free 1-sentence Director's Pitch shown to player by default. */
  directorPitch: string;
  /** Current onstage field pressure / atmosphere (verbatim from Brain, spoiler-free). */
  onstageDirection: string;
  /** Isolated backstage vault (spatial secrets OR timeline next-beat twists; NEVER enters @D0). */
  backstageVault: string;
  /** Deduplicated vault hash reference used inside compacted FloorCheckpoint snapshots. */
  backstageVaultRef?: string;
  /** Brain's full lossless freeform screenwriter notebook (for player inspection & self-review). */
  latestBrainNotes: string;
  /** Isolation mode: spatial (surface vs truth) or timeline (this beat vs next twist). */
  isolationAxis: IsolationAxis;
  /** 1-line rejected draft blacklist summaries (prevents both anchoring inertia & amnesia repeats). */
  rejectedDrafts: RejectedDraftRecord[];
  /** True right after a player rejects a draft until the next non-noop Brain run merges, even if earlier backstageVault was preserved. */
  pendingRejectedReplan?: boolean;
  /** Sorted signature of enabled player directives that were active during the latest Brain run. */
  appliedDirectivesSig?: string;
  /** Optional portable ambient trace candidate for subtle buildup (physically separated from sparks pool). */
  ambientTrace?: AmbientTraceCandidate | null;
  /** Confirmed traces actually landed in prose (grouped by focus, rolled back cleanly on swipe/delete). */
  plantedTraces?: PlantedTraceRecord[];
  /** Floor where the current volume began (enforces opening/new-volume anchor grace before ambient traces fire). */
  volumeStartFloor?: number;
  /** V5.3.1 Review Valve counter: consecutive `{ op: "keep" }` Brain ticks without full skeleton review/rewrite. */
  consecutiveVaultKeeps?: number;
  /** V5.3.1 Lossless cold vault of archived long-term facts, promises, scars, and offstage records (never FIFO-evicted). */
  dormantFacts?: LedgerFactRecord[];
  /** V5.3.1 A04 non-offsetting observable behavioral & permission boundary notes (non-numeric). */
  relationNotes?: RelationBoundaryNote[];
  /** V5.3.2/V5.3.3 unified narrative funnel state (Spread -> Candidate -> Converged / Directed). */
  funnel?: NarrativeFunnelState;
  /** V5.3.3 A02 qualitative hard ledgers for high-stakes open-conspiracy/negotiation mechanics (0~2 active). */
  hardLedgers?: HardLedgerRecord[];
}

export interface PlayerDirective {
  id: string;
  text: string;
  enabled: boolean;
  createdAt: number;
}

export interface TensionSample {
  floor: number;
  level: TensionLevel;
  /** Distinguishes confrontational deadlock from intimate warmth or post-event aftermath. */
  mood?: TensionMood;
}

export type D0ReasonCode =
  | "manual_keep_blank"
  | "manual_pick"
  | "manual_resume_auto"
  | "directive_freeze"
  | "cooldown_reserve_hold"
  | "unreviewed_unlock_hold"
  | "focus_exit_blank"
  | "directed_adopt";

export interface MicroLedger {
  lastSyncedFloor: number;
  lastSummaryFloor: number;
  turnsSinceBrain: number;
  inWorldTimeAnchor: string;
  mvuSnapshot: string;
  tensionHistory: TensionSample[];
  recentFacts: LedgerFactRecord[];
  pendingTopologyChange: boolean;
  topologyChangeReason: string;
  /** Latest assistant floor where Sync detected a topology drift (prevents older in-flight Brain drafts from overwriting a drift). */
  topologyDriftFloor?: number;
  topologyDriftReason?: string;
  activatedWorldbookKeys: string[];
  /** Partner's latest floor report handed up to the Brain. */
  partnerFieldNote: string;
  /** Floor where `partnerFieldNote` was last updated (prevents stale notes from sticking across many turns). */
  partnerFieldNoteFloor?: number;
  /** True when Sync detected a time/location shift past the current Brain `onstageDirection`. */
  staleOnstageDirection?: boolean;
  /** Live improvised details spotted in recent prose (potential future boomerangs). */
  improvSeeds: ImprovSeedItem[];
  lastPartnerWakeDecision: PartnerWakeSignal;
  lastPartnerWakeReason: string;
  /** Partner's @D0 routing for the next turn: keep blank, pick exact spark ID(s), decelerate, or auto. */
  nextD0Action: D0ActionMode;
  nextD0PickId: string;
  nextD0PickIds?: string[];
  nextD0Reason: string;
  /** V5.3.4 structured internal reason code for nextD0Action (eliminates Chinese display-text state checks while preserving legacy save fallback). */
  nextD0ReasonCode?: D0ReasonCode;
  /** Active lens when nextD0Action === "decelerate" (A: air/aftermath, B: inward/old-trace, C: tabletop/side-profile). */
  nextDecelerateLens?: DecelerateLens;
  /** Optional elastic non-event ambient anchor for decelerate turns (never mechanical boilerplate). */
  nextNonEventAnchor?: string;
  /** Short UI/diagnostic reason for decelerate selection (never injected into @D0). */
  nextDecelerateReason?: string;
  /** Latest dynamic @D0 pressure level chosen by Sync when d0PressureMode === "auto". */
  lastD0Pressure?: D0PressureLevel;
  /** Short UI/diagnostic-only reason for lastD0Pressure (never injected into @D0). */
  lastD0PressureReason?: string;
  /** Deterministic render signature of active EJS worldbook controllers (pierces cooldown on stage/route switch). */
  lastControllerRenderSig?: string;
  /** Sorted active dynamic worldbook titles from the latest controller evaluation. */
  lastControllerTitles?: string[];
  /** Compact digit-normalized skeleton of rendered dynamic controllers for inline branch similarity checks. */
  lastControllerSkeleton?: string;
  /** Names of external memory bridges detected on the latest Brain harvest (for diagnostics). */
  externalMemorySources?: string[];
  /** Floor where a trace card was last confirmed landed in prose (for 4-floor cooldown gating). */
  lastTraceLandedFloor?: number;
  /** Non-empty when Sync picked more cards than single-turn cap and extra IDs were trimmed transparently. */
  lastTrimmedPickIds?: string[];
  /** Assistant floors whose prose was actually included in a catch-up Sync card/trace reconciliation pass. */
  missedSyncFloors?: number[];
  /** Older missed assistant floors beyond Sync's catch-up excerpt window that were NOT sent to Sync. */
  unrecoveredMissedFloors?: number[];
  /** Highest assistant floor already counted toward turnsSinceBrain (prevents double counting on fail -> retry). */
  lastTurnCountedFloor?: number;
  /** V5.3.1 A03 idempotency lock: `${floor}:${swipeId}:${branchSig}` -> clock IDs already ticked on that turn. */
  clockTickedKeys?: Record<string, string[]>;
  /** Latest computed timeline branch signature for branch-safe ledger anchoring. */
  lastBranchSig?: string;
  /** Floor anchored to the active state's latest committed Swipe identity (preserved in slim backups). */
  activeSwipeFloor?: number;
  /** Swipe ID of `activeSwipeFloor` for the active state (preserved in slim backups; disambiguates slim active state vs older checkpoints). */
  activeSwipeId?: number;
  /** Set when a legacy slim backup without Swipe provenance won over older chatMetadata checkpoints; prevents subsequent loads/self-checks from mistaking older checkpoints for active state identity until next verified Sync/Brain/rollback. */
  unverifiedSwipeFloor?: number;
  /** V5.3.2 one-shot cooldown-piercing Brain wake granted on first Candidate -> Converged promotion. */
  pendingConvergePierce?: boolean;
  /** Human-readable reason for the pending convergence pierce wake. */
  convergePierceReason?: string;
  /** V5.3.3+ P1-3: Spark IDs newly unlocked by this turn's consumption that Sync has not yet reviewed (excluded from TS auto-fallback until next Sync). */
  unreviewedUnlockedSparkIds?: string[];
  /** V5.3.4: Traceable empty-pick diagnostics preserving all filtering/omission causes when Sync's play_picks resolves to zero valid cards. */
  lastEmptyPickDiagnostics?: string[];
}

export interface FloorCheckpoint {
  floor: number;
  swipeId: number;
  savedAt: number;
  macro: MacroBoard;
  micro: MicroLedger;
}

export interface UsageStats {
  brainCalls: number;
  syncCalls: number;
  writersRoomCalls: number;
  estimatedPromptTokens: number;
  estimatedCompletionTokens: number;
  recentCallTimestamps: number[];
}

export type LlmErrorKind =
  | "safety_refusal"
  | "network_error"
  | "timeout"
  | "rate_limit"
  | "auth_error"
  | "truncated_output"
  | "armor_stripped"
  | "api_error"
  | "parse_failed";

export interface DebugRunRecord {
  id: string;
  kind: "brain_init" | "brain_tick" | "sync" | "writers_room";
  timestamp: number;
  floor: number;
  provider: ApiProvider;
  model: string;
  durationMs: number;
  ok: boolean;
  error?: string;
  errorKind?: LlmErrorKind;
  finishReason?: string;
  estPromptTokens: number;
  estCompletionTokens: number;
  systemPromptPreview: string;
  userPromptPreview: string;
  rawResponsePreview: string;
  thinkingPreview?: string;
  parsedSummary?: string;
}

export interface D0AuditEntry {
  /** Unique generation attempt ID minted on GENERATION_STARTED (distinguishes retries/swipes on same floor). */
  generationId: string;
  /** Target assistant floor for this generation attempt (updated to exact floor when Sync links back). */
  floor: number;
  /** SillyTavern generation trigger type ("normal" | "swipe" | "regenerate" | "continue" | etc.). */
  genType: string;
  timestamp: number;
  /** Active stage routing mode at injection time. */
  stageMode: string;
  /** Effective @D0 pressure actually injected ("subtle" | "guided" | "assertive"). */
  effectivePressure: D0PressureLevel;
  /** Whether explicit <<<...>>> director note was detected on user input at GENERATION_STARTED. */
  hasExplicitDirectorNote: boolean;
  /** Card IDs planned by Sync / manual picker BEFORE @D0 firewall filtering. */
  plannedIds: string[];
  /** Card IDs ACTUALLY rendered & injected into @D0 AFTER firewall filtering. */
  injectedIds: string[];
  /** Structured reasons when planned cues, pressure, or header were suppressed or altered. */
  suppressionReasons: string[];
  /** Whether cues were split into scannable green-light worldbook prompt (`should_scan: true`). */
  scopedWorldbookScan: boolean;
  /** Concise 1-line summary of the @D0 payload actually injected into the main model. */
  injectedD0Summary: string;
  /** Optional trimmed player input excerpt at GENERATION_STARTED for chronological playtest tracing. */
  userInputExcerpt?: string;
  /** Optional actual injected @D0 excerpt at GENERATION_STARTED (bounded for storage safety). */
  d0TextExcerpt?: string;
  /** Back-linked outcome recorded once Sync completes (or fails) for this floor. */
  syncOutcome?: {
    ok: boolean;
    floor: number;
    swipeId: number;
    consumedIds: string[];
    expiredIds: string[];
    nextStageMode?: string;
    factLine?: string;
    proseExcerpt?: string;
    errorKind?: LlmErrorKind;
    error?: string;
  };
}

export interface WritersRoomMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  proposals?: Array<{
    id: string;
    text: string;
    adopted?: boolean;
    /** ID of the directive created when this proposal was adopted (removed when un-adopted). */
    adoptedDirectiveId?: string;
    /** Exact IDs of prior directives that were disabled when this proposal was adopted (re-enabled when un-adopted). */
    disabledDirectiveIds?: string[];
    /** Optional 1-based indices of currently enabled directives that adopting this proposal supersedes. */
    replacesDirectiveIndices?: number[];
    /** Exact directive IDs captured when the Writers' Room reply arrived (prevents index drift). */
    replacesDirectiveIds?: string[];
  }>;
  /** Optional on-demand L3 module suggestions (1-click apply to current chat only). */
  l3Suggestions?: Array<{
    kind: "tone" | "focus";
    id: NarrativeToneId | NarrativeFocusId;
    label: string;
    applied?: boolean;
  }>;
  /** V5.3.3 optional 2~4 beat Directed sequence draft proposed by Writers' Room (unconfirmed until player adopts). */
  directedDraft?: DirectedSequenceDraft;
  timestamp: number;
}

export interface NdeV5State {
  version: "5.0";
  /** Additive schema revision (e.g. 531 for V5.3.1) while keeping `version: "5.0"` for safe rollback & compatibility. */
  schemaRevision?: number;
  enabled: boolean;
  chatBindingKey: string;
  chatSessionId: string;
  updatedAt?: number;
  macro: MacroBoard;
  micro: MicroLedger;
  directives: PlayerDirective[];
  /** Optional per-chat override for L3 narrative tone & focus boosters (null/undefined = inherit global default). */
  narrativeProfileOverride?: NarrativeProfile | null;
  /** Optional per-chat override for 3D rhythm preferences (null/undefined = inherit global default). */
  rhythmProfileOverride?: RhythmProfile | null;
  /** Optional per-chat override for @D0 director initiative / pressure mode (null/undefined = inherit global default). */
  d0PressureModeOverride?: D0PressureMode | null;
  checkpoints: FloorCheckpoint[];
  /** Deduplicated backstageVault pool referenced by FloorCheckpoint macro.backstageVaultRef. */
  cpVaults?: Record<string, string>;
  /** V5.3.1 Session-Scoped negative feedback & telemetry (immune to Timeline-Scoped rollbackToFloor). */
  sessionMeta?: SessionMeta;
  writersRoom: WritersRoomMessage[];
  usage: UsageStats;
  debugLogs: DebugRunRecord[];
  /** V5.3.0 lightweight per-turn @D0 injection & Sync outcome audit trail (newest first). */
  d0AuditTrail?: D0AuditEntry[];
}

export interface HarvestedTurn {
  floor: number;
  role: "user" | "assistant";
  summary: string;
  proseExcerpt: string;
  rawLength: number;
  /** Normalized length of cleaned prose BEFORE per-turn truncation (used for Continue growth detection). */
  cleanProseLength?: number;
  swipeId: number;
  /** True when the turn's cleaned prose exceeded per-turn budget and was trimmed via fallback excerpt. */
  wasTruncated?: boolean;
}

export interface WorldbookEntryLike {
  name?: string;
  comment?: string;
  content?: string;
  enabled?: boolean;
  disable?: boolean;
  strategy?: { type?: string; keys?: string[] };
  keys?: string[];
  key?: string[];
  constant?: boolean;
  recursion?: { prevent_incoming?: boolean; prevent_outgoing?: boolean };
  excludeRecursion?: boolean;
  preventRecursion?: boolean;
  __ndeBookSource?: "char" | "extra" | "chat" | "global";
  __ndeDynamicController?: boolean;
}

export interface HarvestBudgetAllocation {
  totalChars: number;
  charBioChars: number;
  worldbookChars: number;
  mvuChars: number;
  historicalSummariesChars: number;
  recentTurnLimit: number;
  assistantProseChars: number;
  userProseChars: number;
}

export interface DetectedChatTag {
  /** Custom XML/HTML tag name as first detected in chat messages (e.g. "battle_judge", "recall", "supplement"). */
  tag: string;
  /** Number of tag blocks detected across scanned chat messages. */
  count: number;
  /** Total character volume occupied by this tag across scanned messages. */
  totalChars: number;
  /** Estimated token volume (~totalChars / 1.45). */
  estTokens: number;
  /** Roles ("user" | "assistant") in whose messages this tag appeared. */
  roles: Array<"user" | "assistant">;
  /** Short 1-line preview of inner content so user can identify what the tag contains. */
  samplePreview: string;
  /** True when automatically covered by built-in list, root-word heuristic, content fingerprint, or outside an active prose tag. */
  isBuiltinStripped: boolean;
  /** Reason this tag was auto-stripped (omitted for unstripped custom tags). */
  autoStrippedReason?: "builtin" | "root_match" | "content_fingerprint" | "outside_prose_tag";
}

export interface ReadContentPreviewTurn {
  floor: number;
  role: "user" | "assistant";
  rawLength: number;
  cleanProseLength: number;
  readLength: number;
  wasTruncated: boolean;
  readText: string;
  rawText: string;
  rawTrimmed?: boolean;
  filteredLabels: string[];
  isApiErrorPlaceholder?: boolean;
}

export interface ReadContentPreviewSnapshot {
  generatedAt: number;
  budgetTokens: number;
  recentTurns: ReadContentPreviewTurn[];
  worldbookEntries: Array<{
    title: string;
    source: string;
    chars: number;
    preview: string;
  }>;
  worldbookTotalCount: number;
  externalMemorySummary: string;
  externalMemoryChars: number;
}

export interface ContextTokenSnapshot {
  chatBindingKey: string;
  budgetTokens: number;
  measuredAtFloor: number;
  measuredAt: number;
  worldbookChars: number;
  worldbookActiveCount: number;
  worldbookCatalogCount: number;
  worldbookOverflowCount: number;
  storyChars: number;
  recentTurnsCount: number;
  storyDemotedFloors: number;
  memoryChars: number;
  memorySources: string[];
  charCardChars: number;
  frameworkChars: number;
  detectedTags?: DetectedChatTag[];
  /** Number of recent assistant turns that exceeded per-turn prose budget and got cropped. */
  truncatedTurnCount?: number;
  /** Exact floor numbers of recent assistant turns that got cropped. */
  truncatedFloors?: number[];
}

export type WorldbookSourceKind = "char" | "extra" | "chat" | "global";

export interface DetectedWorldbookInfo {
  name: string;
  source: WorldbookSourceKind;
  entryCount: number;
  enabledCount: number;
  estTokens: number;
  measured: boolean;
}

export interface HarvestedContext {
  chatId: string;
  charName: string;
  charHash: string;
  userName: string;
  chatBindingKey: string;
  totalFloors: number;
  lastFloor: number;
  lastIsUser: boolean;
  latestUserText: string;
  hasExplicitDirectorNote: boolean;
  isBypassMode: boolean;
  charCardBio: string;
  activeWorldbookLore: string;
  /** Pure static char/chat constant (blue-light) worldbook lore placed in the KV-cacheable prefix zone. */
  staticWorldbookLore?: string;
  /** Volatile green-light / EJS-controller / recursive / vault-recalled worldbook lore placed in the dynamic zone. */
  dynamicWorldbookLore?: string;
  activeWorldbookKeys: string[];
  /** Compact catalog (title + trigger keys) of remaining valid unactivated worldbook entries. */
  worldbookCatalogText?: string;
  worldbookCatalogCount?: number;
  /** Active titles dynamically pulled/rendered by read-only EJS worldbook controllers. */
  controllerActiveTitles?: string[];
  /** Deterministic render signature of active EJS worldbook controllers (empty when no EJS controllers exist). */
  controllerRenderSig?: string;
  /** Compact digit-normalized skeleton of active dynamic controller output (for anti-jitter inline branch detection). */
  controllerRenderSkeleton?: string;
  /** Read-only external memory providers detected for Brain & Writers' Room (e.g. 柏宝书, MemoGraph, 龙血玄黄(ACU)). */
  externalMemorySources?: string[];
  /** Multi-layer earlier chronicle pulled from external memory bridge (strictly prior to recent prose window). */
  externalMemoryChronicle?: string;
  /** Compact structured factual ledger & NPC awareness snapshot from external memory bridge. */
  externalMemoryLedger?: string;
  /** True when externalMemoryChronicle reliably covers early floors so redundant `<summary>` lines are skipped. */
  externalMemoryReplacesSummaries?: boolean;
  /** Exclusive upper floor boundary covered by externalMemoryChronicle (floors `< externalMemoryBeforeFloor`). */
  externalMemoryBeforeFloor?: number;
  rawWorldbookEntries?: WorldbookEntryLike[];
  recentScanText?: string;
  /** Description + scenario slice scanned for char/chat green-light worldbook entries (excludes personality adjectives). */
  charBioWorldbookScanText?: string;
  budgets?: HarvestBudgetAllocation;
  /** Measured breakdown of harvested context chars/tokens for the settings token occupancy meter. */
  tokenSnapshot?: ContextTokenSnapshot;
  /** Auto-detected custom XML block tags present in recent chat messages. */
  detectedTags?: DetectedChatTag[];
  mvuSnapshot: string;
  /** Chat floor index where MVU variables were harvested (null when from chatMetadata/local fallback). */
  mvuSourceFloor?: number | null;
  historicalSummaries: Array<{ floor: number; summary: string }>;
  recentTurns: HarvestedTurn[];
  latestAssistantTurn: HarvestedTurn | null;
  /** Total non-system assistant messages in chat (used for blank-card 1~2 turn breathing room). */
  assistantTurnCount: number;
  /** True when card has no bio and negligible worldbook lore (blank/minimal card cold start). */
  isBlankOrMinimalCard: boolean;
}

export type SyncStageMode =
  | "play_picks"
  | "decelerate"
  | "climax_blank"
  | "replan_now"
  | "replan_urgent";

export interface SyncCheckResult {
  consumed_spark_ids: string[];
  /** Optional short alias tolerated from weaker Sync models. */
  consumed_ids?: string[];
  /** V5.3.3+ P1 conditional sparse field: regular sparks opened in prose and currently mid-interaction (not yet settled). */
  in_progress_spark_ids?: string[];
  /** Sparks whose time/location/premise window has clearly passed (retires even unshown reserves). */
  expired_spark_ids?: string[];
  /** Optional short alias tolerated from weaker Sync models. */
  expired_ids?: string[];
  /** Optional legacy leak-suspension array (kept for backward compatibility). */
  leaked_spark_ids?: string[];
  planted_seed_ids?: string[];
  echoed_seed_ids?: string[];
  anchored_seed_ids?: string[];
  clock_ticks?: Array<{
    id: string;
    delta: number;
    reason?: string;
    /** Concise story-time or event anchor newly absorbed by this tick (deduplicated against lastCountedAnchor). */
    elapsed_anchor?: string;
    /** Explicit Sync signal that no actual in-world time elapsed (blocks objective_deadline clocks). */
    no_time_elapsed?: boolean;
    /** True when this tick catches up across missed turns/floors. */
    is_catchup?: boolean;
    /** Optional missed floor numbers covered by a catch-up tick (prevents double-counting already-ticked floors). */
    covered_floors?: number[];
  }>;
  intensity: TensionLevel;
  /** Optional mood distinguishing conflict deadlock vs intimate warmth or aftermath. */
  tension_mood?: TensionMood;
  in_world_time?: string;
  fact_line: string;
  /** V5.3.1 optional epistemic classification for fact_line (defaults to "fact"). */
  fact_epistemic?: EpistemicType;
  /** V5.3.1 optional certainty flag ("uncertain" triggers Brain single-point audit). */
  fact_certainty?: FactCertainty;
  /** V5.3.1 optional characters/factions/items involved in fact_line. */
  fact_involved?: string[];
  /** V5.3.1 optional epistemic holders/knowers when belief/hypothesis/plan (or private fact). */
  fact_holders?: string[];
  /** V5.3.1 optional concise evidence quote from prose. */
  fact_evidence?: string;
  /** V5.3.1 on-demand multi-floor catch-up facts (only activated when missed assistant floors exist). */
  recovered_facts?: Array<{
    floor: number;
    fact: string;
    epistemic_type?: EpistemicType;
    certainty?: FactCertainty;
    involved?: string[];
    holders?: string[];
    evidence?: string;
  }>;
  /** Fresh improvised detail/object/lie/NPC spotted in recent prose worth turning into a future hook. */
  improv_seed?: string;
  /** True when time/location jumped clearly past the current onstageDirection premise. */
  scene_shifted?: boolean;
  /** Mutually exclusive next-turn stage routing & wakeup mode. */
  next_stage_mode?: SyncStageMode;
  /** Sub-track lens when next_stage_mode === "decelerate". */
  decelerate_lens?: DecelerateLens;
  /** Optional elastic non-event sensory/tabletop anchor when next_stage_mode === "decelerate". */
  non_event_anchor?: string;
  /** Optional legacy wake_brain field tolerated from older prompts/tests. */
  wake_brain?: PartnerWakeSignal | boolean;
  wake_reason?: string;
  brief_for_brain?: string;
  d0_pick_id?: string;
  d0_pick_ids?: string[];
  /** Dynamic @D0 pressure level chosen by Sync when d0PressureMode === "auto". */
  d0_pressure?: D0PressureLevel;
  /** Concise reason for UI hover & diagnostic log only (never injected into @D0). */
  d0_pressure_reason?: string;
  /** V5.3.3 L0 sparse-gated semantic player stance (only requested when an active focus or A02 ledger exists). */
  player_stance?: PlayerStance;
  /** V5.3.3 L0 sparse-gated Directed beat evaluation (only requested when Directed sequence is active). */
  directed_step?: {
    action: "in_progress" | "completed" | "jumped_to" | "mild_detour" | "off_track";
    next_beat?: number;
    reason?: string;
  };
  /** V5.3.3 L0 sparse-gated A02 two-column adjudication updates (only requested when activeHardLedgers > 0). */
  a02_updates?: Array<{
    id: string;
    outcome?: A02VerdictOutcome;
    status?: HardLedgerStatus;
    backstage_verdict: string;
    onstage_boundary?: string;
    onstage_present?: boolean;
    chips_note?: string;
    redline_note?: string;
  }>;
}

export interface BrainUpdatePayload {
  noop?: boolean;
  noop_reason?: string;
  director_pitch?: string;
  onstage_direction?: string;
  backstage_vault?: string;
  /** V5.3.1 elastic strategic skeleton operation: "keep" preserves byte-identical vault; "replace" writes new vault. */
  vault_op?: VaultOp;
  /** V5.3.1 Review Valve confirmation: true when Brain explicitly confirmed keep after reviewing (`[沿用并已复核]`). */
  vault_reviewed?: boolean;
  brain_notes?: string;
  isolation_axis?: IsolationAxis;
  genre_dna?: Partial<GenreDNA>;
  arc_wave?: Partial<ArcWave>;
  /** True ONLY when the Brain explicitly declares a new volume/act (`新卷：...`), never on casual title edits. */
  advance_volume?: boolean;
  pacing_note?: string;
  new_milestones?: Array<{ inscription: string }>;
  /** V5.3.1 facts explicitly archived by Brain into the lossless dormantFacts vault. */
  archived_facts?: Array<{
    floor?: number;
    fact: string;
    epistemicType?: EpistemicType;
    certainty?: FactCertainty;
    involvedEntities?: string[];
    holders?: string[];
    relatedIds?: string[];
    evidence?: string;
  }>;
  /** V5.3.1+ Brain legislative updates for A03 non-railroading situation clocks. */
  clock_updates?: Array<{
    id?: string;
    title: string;
    progress?: number;
    maxSteps?: number;
    status?: WorldClock["status"];
    clockKind?: WorldClockKind;
    onstage_sign?: string;
    trigger_hint?: string;
    secret_consequence?: string;
    spilloverHint?: string;
    /** Explicit justified calibration target progress (only way Brain may modify an existing clock's progress). */
    calibrationProgress?: number;
    /** Required non-empty justification for explicit Brain calibration. */
    calibrationReason?: string;
    /** Optional story-time/event anchor absorbed by an explicit calibration. */
    calibrationAnchor?: string;
    /** Optional reason when Brain sets a clock dormant. */
    dormantReason?: string;
  }>;
  /** V5.3.1 Brain legislative updates for A04 observable behavioral/permission boundary notes (non-numeric). */
  relation_notes?: Array<{
    subject: string;
    note: string;
  }>;
  /** V5.3.1 Brain single-point corrections for Sync-flagged uncertain/distorted facts. */
  fact_corrections?: Array<{
    id?: string;
    floor?: number;
    fact: string;
    epistemicType?: EpistemicType;
    certainty?: FactCertainty;
    involvedEntities?: string[];
    holders?: string[];
  }>;
  threads?: StoryThread[];
  character_arcs?: CharacterArc[];
  seeds?: ForeshadowSeed[];
  clocks?: WorldClock[];
  sparks?: Array<{
    id?: string;
    sourceType?: SparkItem["sourceType"];
    sourceId?: string;
    urgency?: SparkUrgency;
    onstage_spark: string;
    trigger_hint: string;
    character_stance?: string;
    funnel_layer?: FunnelLayer;
    requires_spark_ids?: string[];
    focus_tag?: string;
    is_safe_exit?: boolean;
  }>;
  /** V5.3.2 Brain legislative foreshadowing payoff / recycling records (`- [伏笔回收]`). */
  trace_payoffs?: Array<{
    id?: string;
    focus?: string;
    note: string;
  }>;
  /** V5.3.2 optional Brain funnel transition directive (`- [聚焦状态]`). */
  funnel_directive?: {
    action: "keep" | "converge" | "spread" | "abort";
    focus?: string;
    reason?: string;
  };
  /** Optional portable ambient trace candidate parsed from `[微痕]` in onstage output. */
  ambient_trace?: {
    focus: string;
    motif: string;
    carrier: string;
  } | null;
  /** V5.3.3 Brain on-demand legislative updates for A02 qualitative hard ledgers (0 entries on ordinary RP). */
  hard_ledger_updates?: Array<{
    id?: string;
    op?: "upsert" | "retire" | "invalidate";
    title?: string;
    parties?: string[];
    core_interests?: string[];
    red_lines?: string[];
    chips_and_leverage?: string[];
    exchange_terms?: string[];
    invalidation_triggers?: string[];
    onstage_boundary?: string;
    onstage_present?: boolean;
    reason?: string;
  }>;
  /** Structural parse-integrity diagnostics for onstage plot spark candidates (visible in audit/eval; never triggers auto-retry). */
  parse_diagnostics?: BrainSparkParseDiagnostics;
}

export type BrainDroppedSparkReason =
  | "empty_body_after_metadata"
  | "unparseable_prereq_expression";

export interface BrainDroppedSparkCandidate {
  /** 1-based ordinal among valid plot-spark candidates inside ===【当期台前风向与引子】===. */
  candidateIndex: number;
  /** Original bullet/number marker from the onstage section (e.g. "3.", "-"). */
  marker: string;
  reason: BrainDroppedSparkReason;
  /** Truncated raw line preview for audit diagnosis. */
  rawPreview: string;
  /** Any prerequisite tokens extracted before the candidate was dropped. */
  parsedPrereqs?: string[];
  /** Raw unparseable prerequisite text when prerequisite grammar failed. */
  invalidPrereqRaw?: string;
}

export interface BrainInvalidPrereqNotice {
  candidateIndex: number;
  marker: string;
  rawPrereq: string;
  cardKept: boolean;
}

export interface BrainSparkParseDiagnostics {
  /** Valid plot-spark candidates recognized inside ===【当期台前风向与引子】=== (excludes director notes, backstage numbering, [微痕], continuations, and explicit empty sentinels). */
  rawCandidateCount: number;
  /** Plot sparks successfully parsed into `payload.sparks`. */
  parsedPlotSparkCount: number;
  /** True when the onstage section explicitly declared an empty spark box (e.g. "暂无新切口"). */
  explicitEmptyBox: boolean;
  /** Candidates dropped during parsing with explicit reasons. */
  droppedCandidates: BrainDroppedSparkCandidate[];
  /** Prerequisite expressions that failed strict grammar validation. */
  invalidPrereqs: BrainInvalidPrereqNotice[];
  /** True when at least one valid plot-spark candidate was dropped or had an unparseable prerequisite expression. */
  hasPartialLoss: boolean;
  /** Human-readable diagnostic warnings for audit logs & eval reports. */
  warnings: string[];
}

export interface BridgePayload {
  version: "5.0";
  enabled: boolean;
  chatBindingKey: string;
  d0: string;
  updatedAt: number;
}

export type UiThemeId = "obsidian" | "velvet" | "slate" | "parchment";

export interface UiConfig {
  dockMode: "qr" | "edge" | "native" | "wand";
  edgeSide: "right" | "left";
  edgeTop: number;
  panelLeft: number | null;
  panelTop: number | null;
  panelOpen: boolean;
  activeTab: "play" | "board" | "atlas" | "writers" | "lab";
  theme?: UiThemeId;
  d0ViewMode?: "readable" | "raw";
  sparkInlineEdit?: boolean;
  settingsSection?: "appearance" | "models" | "cadence" | "telemetry";
}
