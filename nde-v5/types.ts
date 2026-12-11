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

export type D0ActionMode = "auto" | "keep_blank" | "pick";

export type SparkEngagement = "load_bearing" | "neutral" | "cold";

export type IsolationAxis = "spatial" | "timeline";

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
  /** Optional comma-separated custom prose wrapper tag names (e.g. "story, content"). */
  customProseTags?: string;
  /** Optional comma-separated extra tag names to strip from prose (e.g. "statusbar, mem"). */
  customStripTags?: string;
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

export interface WorldClock {
  id: string;
  title: string;
  progress: number;
  maxSteps: number;
  onstage_sign: string;
  trigger_hint: string;
  secret_consequence: string;
  status: "ticking" | "ready" | "resolved";
}

export interface SparkItem {
  id: string;
  sourceType: "thread" | "seed" | "clock" | "arc" | "daily";
  sourceId: string;
  urgency: SparkUrgency;
  onstage_spark: string;
  trigger_hint: string;
  /** Optional in-scene character attitude/motivation pointer (What, never acting instructions How). */
  characterStance?: string;
  /** Load-bearing wall (player engaged) vs neutral vs cold (scrap metal). */
  engagement?: SparkEngagement;
  /** Consecutive turns player actively pushed on this spark/direction (requires >=2 for real bite). */
  engagedTurns?: number;
  /** Suspended by Partner because an unintended backstage leak was spotted (never rewritten). */
  blockedLeak?: boolean;
  shownCount: number;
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

export interface PlantedTraceRecord {
  id: string;
  focus: string;
  /** Original planned motif. */
  motif: string;
  /** Concrete 20~60 char imagery confirmed written in actual prose by Sync (prevents retcon hallucinations). */
  echo: string;
  floor: number;
  swipeId: number;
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
  pacingNote: string;
  /** Spoiler-free 1-sentence Director's Pitch shown to player by default. */
  directorPitch: string;
  /** Current onstage field pressure / atmosphere (verbatim from Brain, spoiler-free). */
  onstageDirection: string;
  /** Isolated backstage vault (spatial secrets OR timeline next-beat twists; NEVER enters @D0). */
  backstageVault: string;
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
}

export interface MicroLedger {
  lastSyncedFloor: number;
  lastSummaryFloor: number;
  turnsSinceBrain: number;
  inWorldTimeAnchor: string;
  mvuSnapshot: string;
  tensionHistory: TensionSample[];
  recentFacts: Array<{ floor: number; fact: string }>;
  pendingTopologyChange: boolean;
  topologyChangeReason: string;
  activatedWorldbookKeys: string[];
  /** Partner's latest floor report handed up to the Brain. */
  partnerFieldNote: string;
  /** Floor where `partnerFieldNote` was last updated (prevents stale notes from sticking across many turns). */
  partnerFieldNoteFloor?: number;
  /** True when Sync detected a time/location shift past the current Brain `onstageDirection`. */
  staleOnstageDirection?: boolean;
  /** Live improvised details spotted in recent prose (potential future boomerangs). */
  improvSeeds: ImprovSeedItem[];
  /** Consecutive turns where prose repeated actions/dialogue with zero state shift (never judges by player msg length!). */
  proseLoopStreak: number;
  /** Consecutive turns where player actively pushed a new/off-plan direction (requires >=2 for real bite/drift). */
  topicShiftStreak: number;
  lastPartnerWakeDecision: PartnerWakeSignal;
  lastPartnerWakeReason: string;
  /** Partner's @D0 routing for the next turn: keep blank, pick exact spark ID(s), or auto. */
  nextD0Action: D0ActionMode;
  nextD0PickId: string;
  nextD0PickIds?: string[];
  nextD0Reason: string;
  /** Deterministic render signature of active EJS worldbook controllers (pierces cooldown on stage/route switch). */
  lastControllerRenderSig?: string;
  /** Sorted active dynamic worldbook titles from the latest controller evaluation. */
  lastControllerTitles?: string[];
  /** Compact digit-normalized skeleton of rendered dynamic controllers for inline branch similarity checks. */
  lastControllerSkeleton?: string;
  /** Names of external memory bridges detected on the latest Brain harvest (for diagnostics). */
  externalMemorySources?: string[];
  /** Floor where an ambient trace was last confirmed landed/promoted in prose (for cooldown gating). */
  lastTraceLandedFloor?: number;
  /** True when Sync confirmed the pending ambient trace fits the current scene and code valves allow staging next turn. */
  ambientTraceReady?: boolean;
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
  estPromptTokens: number;
  estCompletionTokens: number;
  systemPromptPreview: string;
  userPromptPreview: string;
  rawResponsePreview: string;
  thinkingPreview?: string;
  parsedSummary?: string;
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
  timestamp: number;
}

export interface NdeV5State {
  version: "5.0";
  enabled: boolean;
  chatBindingKey: string;
  chatSessionId: string;
  updatedAt?: number;
  macro: MacroBoard;
  micro: MicroLedger;
  directives: PlayerDirective[];
  checkpoints: FloorCheckpoint[];
  writersRoom: WritersRoomMessage[];
  usage: UsageStats;
  debugLogs: DebugRunRecord[];
}

export interface HarvestedTurn {
  floor: number;
  role: "user" | "assistant";
  summary: string;
  proseExcerpt: string;
  rawLength: number;
  swipeId: number;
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
  /** True when already covered by built-in DEFAULT_STRIP_TAGS. */
  isBuiltinStripped: boolean;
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

export interface SyncCheckResult {
  consumed_spark_ids: string[];
  /** Sparks the player actively engaged with (load-bearing walls). */
  engaged_spark_ids?: string[];
  /** Sparks whose time/location/premise window has clearly passed (retires even unshown reserves or stale engaged walls). */
  expired_spark_ids?: string[];
  /** Sparks explicitly ignored/passed over after exposure (scrap metal). */
  cold_spark_ids?: string[];
  /** Optional legacy leak-suspension array (kept for backward compatibility). */
  leaked_spark_ids?: string[];
  planted_seed_ids?: string[];
  echoed_seed_ids?: string[];
  anchored_seed_ids?: string[];
  clock_ticks?: Array<{ id: string; delta: number }>;
  intensity: TensionLevel;
  in_world_time?: string;
  fact_line: string;
  /** Fresh improvised detail/object/lie/NPC spotted in recent prose worth turning into a future hook. */
  improv_seed?: string;
  /** True ONLY when recent assistant prose repeated gestures/dialogue with zero state movement. */
  prose_stagnant?: boolean;
  /** True when player actively pushed into a new branch/direction not covered by current plan. */
  player_shift_active?: boolean;
  /** True when time/location jumped clearly past the current onstageDirection premise. */
  scene_shifted?: boolean;
  /** Optional legacy topology boolean (now unified into wake_brain === "urgent"). */
  major_topology_change?: boolean;
  topology_reason?: string;
  wake_brain?: PartnerWakeSignal;
  wake_reason?: string;
  brief_for_brain?: string;
  d0_action?: D0ActionMode;
  d0_pick_id?: string;
  d0_pick_ids?: string[];
  d0_reason?: string;
  /** Lightweight ambient-trace lifecycle signal: hold / fit / landed / engaged. */
  trace_signal?: AmbientTraceSignal;
  /** Concrete 20~50 char imagery actually written into prose when trace_signal === "landed" or "engaged". */
  trace_echo?: string;
}

export interface BrainUpdatePayload {
  noop?: boolean;
  noop_reason?: string;
  director_pitch?: string;
  onstage_direction?: string;
  backstage_vault?: string;
  brain_notes?: string;
  isolation_axis?: IsolationAxis;
  genre_dna?: Partial<GenreDNA>;
  arc_wave?: Partial<ArcWave>;
  /** True ONLY when the Brain explicitly declares a new volume/act (`新卷：...`), never on casual title edits. */
  advance_volume?: boolean;
  pacing_note?: string;
  new_milestones?: Array<{ inscription: string }>;
  threads?: StoryThread[];
  character_arcs?: CharacterArc[];
  seeds?: ForeshadowSeed[];
  clocks?: WorldClock[];
  sparks?: Array<{
    id?: string;
    /** Optional existing load-bearing spark ID that this deepened spark replaces in-place (`[续写:SP_X_Y]`). */
    continues_spark_id?: string;
    sourceType?: SparkItem["sourceType"];
    sourceId?: string;
    urgency?: SparkUrgency;
    onstage_spark: string;
    trigger_hint: string;
    character_stance?: string;
  }>;
  /** Optional portable ambient trace candidate parsed from `[微痕]` in onstage output. */
  ambient_trace?: {
    focus: string;
    motif: string;
    carrier: string;
  } | null;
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
  dockMode: "qr" | "edge" | "native";
  edgeSide: "right" | "left";
  edgeTop: number;
  panelLeft: number | null;
  panelTop: number | null;
  panelOpen: boolean;
  activeTab: "play" | "board" | "writers" | "lab";
  theme?: UiThemeId;
  d0ViewMode?: "readable" | "raw";
  settingsSection?: "appearance" | "models" | "cadence" | "telemetry";
}
