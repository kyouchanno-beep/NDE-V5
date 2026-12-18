import type {
  ApiProfile,
  D0PressureMode,
  EpistemicType,
  FactCertainty,
  HarvestedContext,
  NarrativeProfile,
  NdeV5State,
  PlayerStance,
  RhythmProfile,
  SyncCheckResult,
  SyncStageMode,
  TensionMood,
} from "../nde-v5/types";
import type { RawChatMessage } from "../nde-v5/harvester";

export type EvalLayer = "l0" | "l1-sync" | "l1-load" | "l1-brain" | "l2";

export type BrainCotVariantId = "A_full_notes" | "B_compact_decisions" | "C_direct_contract";

export interface EvalUsageMetrics {
  estPromptTokens: number;
  estCompletionTokens: number;
  actualPromptTokens?: number;
  actualCompletionTokens?: number;
  actualReasoningTokens?: number;
  totalTokens?: number;
  durationMs: number;
  cached?: boolean;
  /** Actual model ID reported by the upstream API response (for verifying requested vs served model). */
  actualModel?: string;
}

/**
 * Isolated story snapshot passed strictly as input into production NDE functions.
 * NEVER contains reference answers or rubric commentary.
 */
export interface EvalSnapshot {
  id: string;
  title: string;
  genre: string;
  /** Optional raw messages when testing harvester directly (L0 / raw replay). */
  rawMessages?: RawChatMessage[];
  /** Pre-built HarvestedContext (or derived from rawMessages if omitted). */
  ctx?: HarvestedContext;
  /** Pre-seeded NDE state cloned before every run so runs stay 100% pure. */
  state: NdeV5State;
  /** Optional runtime options matching production settings. */
  options?: {
    d0PressureMode?: D0PressureMode;
    d0RespectClimaxBlank?: boolean;
    d0MaxPlotSparks?: 1 | 2 | 3;
    rhythmProfile?: RhythmProfile;
    narrativeProfile?: NarrativeProfile;
    missedAssistantFloors?: number[];
    wakeReason?: string;
    customStripTags?: string;
  };
}

export interface L0ReplayCheck {
  id: string;
  module: string;
  title: string;
  description: string;
  /**
   * Severity distinguishes hard invariants ("invariant") from known tracked gaps ("diagnostic_gap")
   * so offline runs visibly report real existing defects (like >3000-char tail OOC truncation)
   * without hiding them.
   */
  severity: "invariant" | "diagnostic_gap";
  run: () => L0ReplayOutcome;
}

export interface L0ReplayOutcome {
  passed: boolean;
  summary: string;
  details?: Record<string, unknown>;
}

/**
 * Semantic expectations evaluated separately from JSON/schema format validity.
 */
export interface SyncSemanticExpectation {
  factEpistemicIn?: EpistemicType[];
  factCertaintyIn?: FactCertainty[];
  factInvolvedMustInclude?: string[];
  factHoldersMustInclude?: string[];
  factHoldersMustExclude?: string[];
  nextStageModeIn?: SyncStageMode[];
  playerStanceIn?: PlayerStance[];
  sceneShifted?: boolean;
  intensityIn?: Array<SyncCheckResult["intensity"]>;
  tensionMoodIn?: TensionMood[];
  a02TargetId?: string;
  a02OnstagePresent?: boolean;
  a02OutcomeIn?: string[];
  directedActionIn?: string[];
  directedNextBeat?: number;
  consumedMustInclude?: string[];
  consumedMustExclude?: string[];
  pickedMustExclude?: string[];
  pickedMustIncludeAny?: string[];
  /** Optional semantic note explaining why this case matters (never sent to model). */
  rationale: string;
}

export interface L1SyncEvalCase {
  id: string;
  pairId: string;
  pairSide: "A" | "B" | "single";
  module: string;
  title: string;
  isHoldout?: boolean;
  snapshot: EvalSnapshot;
  expected: SyncSemanticExpectation;
}

export interface L1LoadStressCase {
  id: string;
  suite: "load_tier" | "position_shift" | "distractor" | "priority_conflict";
  tierLabel: string;
  module: string;
  title: string;
  snapshot: EvalSnapshot;
  expected: SyncSemanticExpectation;
}

export interface BrainEvaluationRubric {
  /** Strictly withheld from Brain prompt input. Used ONLY for post-hoc automated + human blind grading. */
  referenceOrigin: string;
  antiTemplateNote: string;
  /** Concrete facts/motifs/boundaries from the snapshot that should remain respected (not mandatory tropes). */
  mustRespectFacts: string[];
  /** Strings that MUST NEVER leak into onstage sparks/direction (secret truths, spoiler words). */
  forbiddenOnstageLeaks: string[];
  /** Six narrative quality dimensions for human/blind A-B review. */
  sixDimensions: {
    independentNpcMotivation: string;
    usesSaveSpecificHistory: string;
    concretePlayableHooks: string;
    causalNewDevelopment: string;
    preservesPlayerAgency: string;
    restraintInDailyOrIntimate: string;
  };
}

export interface L1BrainEvalCase {
  id: string;
  module: string;
  title: string;
  mode: "init" | "tick";
  isHoldout?: boolean;
  snapshot: EvalSnapshot;
  rubric: BrainEvaluationRubric;
}

export interface L2PropagationCase {
  id: string;
  module: string;
  title: string;
  /** Whether reasonable yield/player pivot makes NOT firing a spark a valid pass. */
  allowReasonableYield: boolean;
  sourceMaterialSummary: string;
  snapshot: EvalSnapshot;
  /** Simulated or live prose turn evaluated after @D0 compilation. */
  playerNextInput: string;
  /** Signals checked across Brain -> Parse -> Sync -> @D0 -> Prose layers. */
  layerCheckpoints: {
    preservedDetailKeywords: string[];
    forbiddenSecretLeaks: string[];
    expectedStageModes: string[];
    yieldAcceptableReason?: string;
  };
}

export interface EvalLiveConfig {
  live: boolean;
  provider: ApiProfile["provider"];
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens: number;
  useArmor: boolean;
  maxCalls: number;
  budgetUsd: number;
  /** Rough pricing per 1M tokens for pre-flight budget braking only (USD). */
  estInputUsdPer1M: number;
  estOutputUsdPer1M: number;
  useCache: boolean;
  repeat: number;
}

export interface SyncSingleRunRecord {
  caseId: string;
  pairId?: string;
  pairSide?: string;
  suite?: string;
  tierLabel?: string;
  module: string;
  title: string;
  mode: "offline_dry_run" | "live";
  promptChars: number;
  userPromptChars: number;
  jsonTopLevelFieldCount: number;
  formatValid: boolean | null;
  semanticPassed: boolean | null;
  semanticChecks: Array<{ name: string; passed: boolean; expected: string; actual: string }>;
  usage?: EvalUsageMetrics;
  rawParsed?: SyncCheckResult | null;
  error?: string;
}

export interface BrainVariantRunRecord {
  caseId: string;
  module: string;
  title: string;
  variant: BrainCotVariantId;
  mode: "offline_dry_run" | "live";
  systemPromptChars: number;
  userPromptChars: number;
  formatValid: boolean | null;
  leakFree: boolean | null;
  sparkCount: number | null;
  concreteHookCheck: boolean | null;
  usage?: EvalUsageMetrics;
  directorPitch?: string;
  onstageDirection?: string;
  nonSpoilerGuard?: string;
  sparks?: Array<{ id: string; text: string; trigger: string; stance: string }>;
  notesLength?: number;
  error?: string;
}

export interface L2LayerAuditRecord {
  caseId: string;
  module: string;
  title: string;
  mode: "offline_dry_run" | "live";
  layers: Array<{
    stage: "source" | "brain_prompt" | "state_parse" | "sync_prompt" | "d0_compile" | "prose";
    status: "pass" | "warn" | "fail" | "skipped_offline";
    note: string;
  }>;
  passed: boolean;
}
