export type EvalRoleKey = "sync" | "brain" | "prose" | "judge";
export type EvalProviderType = "openai" | "gemini" | "anthropic";
export type EvalRunPreset = "quick" | "full" | "retest" | "offline_only";

export type EvalBatchStageId =
  | "engineering"
  | "sync_semantics"
  | "sync_load"
  | "brain_compare"
  | "pizza_special"
  | "prose_propagation"
  | "multi_turn_chain"
  | "literary_judge";

export type EvalFailureCategory =
  | "network_or_channel"
  | "quota_or_budget"
  | "format_error"
  | "semantic_error"
  | "literary_quality";

export type EvalItemStatus =
  | "pending"
  | "running"
  | "passed"
  | "failed"
  | "incomplete";

export type EvalVerificationSource =
  | "offline_replay"
  | "live_model"
  | "cached_live_model";

export type EvalCachePolicy =
  | "reuse_all"
  | "retest_resample_failed"
  | "force_resample";

export interface EvalCodeFingerprint {
  gitCommit: string;
  gitDirty: boolean;
  promptContentHash: string;
  engineSourceHash: string;
  datasetContentHash: string;
  combinedHash: string;
}

export interface EvalVerificationBreakdown {
  offlineReplayPassed?: boolean;
  liveFormatValid?: boolean;
  liveSemanticPassed?: boolean;
  literaryReviewStatus: "not_applicable" | "pending_manual_review" | "ai_assisted_only";
}

export interface EvalRolePublicConfig {
  provider: EvalProviderType;
  baseUrl: string;
  model: string;
  temperature: number;
  maxTokens: number;
  useArmor: boolean;
  allowAuthlessLocal?: boolean;
  timeoutMs: number;
  inputUsdPer1M: number | null;
  outputUsdPer1M: number | null;
  hasApiKey: boolean;
  apiKeyMasked: string;
  reuseBrain?: boolean;
}

export interface EvalExecutionConfig {
  delayMsBetweenCalls: number;
  maxCallsPerRun: number;
  maxBudgetUsd: number;
  defaultUseCache: boolean;
}

export interface EvalWorkbenchPublicConfig {
  version: 1;
  updatedAt: string;
  sync: EvalRolePublicConfig;
  brain: EvalRolePublicConfig;
  prose: EvalRolePublicConfig & { reuseBrain: boolean };
  judge: EvalRolePublicConfig & { enabled: boolean; reuseBrain: boolean };
  execution: EvalExecutionConfig;
  configFilePath: string;
}

export interface WorkbenchCodeVersionInfo {
  isGitRepo: boolean;
  gitCommit: string;
  gitDirty: boolean;
  gitBranch: string;
  gitSubject: string;
  gitDate: string;
  combinedHash: string;
}

export interface EvalServerRuntimeInfo {
  isLocalRequest: boolean;
  port: number;
  host: string;
  bindHost?: string;
  accessTokenRequired: boolean;
  codeVersion?: WorkbenchCodeVersionInfo;
  evalDataDirDisplay?: string;
}

export interface EvalRolePatch {
  provider?: EvalProviderType;
  baseUrl?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  useArmor?: boolean;
  allowAuthlessLocal?: boolean;
  timeoutMs?: number;
  inputUsdPer1M?: number | null;
  outputUsdPer1M?: number | null;
  reuseBrain?: boolean;
  enabled?: boolean;
}

export interface EvalWorkbenchConfigPatch {
  sync?: EvalRolePatch;
  brain?: EvalRolePatch;
  prose?: EvalRolePatch;
  judge?: EvalRolePatch;
  execution?: Partial<EvalExecutionConfig>;
}

export interface RoleModelFingerprint {
  role: EvalRoleKey;
  provider: EvalProviderType;
  endpointHost: string;
  model: string;
  temperature: number;
  maxTokens: number;
  useArmor: boolean;
  reusedBrain?: boolean;
}

export interface RoleModelListResponse {
  ok: boolean;
  models: string[];
  endpoint?: string;
  error?: string;
}

export interface RoleConnectionTestResponse {
  ok: boolean;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  durationMs: number;
  endpoint: string;
  replyPreview?: string;
  error?: string;
  errorKind?: string;
}

export interface BatchPlanRequestPayload {
  preset: EvalRunPreset;
  includeHoldout?: boolean;
  useCache?: boolean;
  cachePolicy?: EvalCachePolicy;
  enableLiteraryJudge?: boolean;
  retestSourceRunId?: string;
  maxCalls?: number;
  maxBudgetUsd?: number;
  addCallsBudget?: number;
  addUsdBudget?: number;
  delayMsBetweenCalls?: number;
}

export interface BatchPlanEstimate {
  preset: EvalRunPreset;
  presetLabel: string;
  includeHoldout: boolean;
  useCache: boolean;
  cachePolicy: EvalCachePolicy;
  enableLiteraryJudge: boolean;
  totalItems: number;
  totalPlannedCalls: number;
  callsByRole: Record<EvalRoleKey, number>;
  estPromptTokens: number;
  estCompletionTokens: number;
  estCostUsd: number | null;
  costKnown: boolean;
  recommendedMaxCalls: number;
  effectiveMaxCalls: number;
  effectiveMaxBudgetUsd: number;
  willHitCallLimit: boolean;
  budgetWarnings: string[];
  retestBreakdown?: {
    sourceRunId: string;
    failedCount: number;
    adjacentRegressionCount: number;
  };
  missingRoleWarnings: string[];
}

export interface EvalBatchItemResult {
  itemId: string;
  stage: EvalBatchStageId;
  stageLabel: string;
  suite: "regression" | "tuning" | "holdout";
  module: string;
  pairId?: string;
  title: string;
  role: EvalRoleKey | "engine";
  variant?: string;
  status: EvalItemStatus;
  verificationSource: EvalVerificationSource;
  verificationBreakdown?: EvalVerificationBreakdown;
  failureCategory?: EvalFailureCategory;
  summary: string;
  durationMs: number;
  requestedModel?: string;
  actualModel?: string;
  actualModelKnown?: boolean;
  promptTokens?: number;
  completionTokens?: number;
  estCostUsd?: number | null;
  cached?: boolean;
  carriedOverFromRunId?: string;
  segmentModelFingerprintHash?: string;
  coveredSamples?: string[];
  checks?: Array<{ name: string; passed: boolean; expected: string; actual: string }>;
  diagnosticContext?: {
    inputExcerpt?: string;
    outputExcerpt?: string;
    errorDetail?: string;
    turnSummaries?: Array<{
      turn: number;
      label: string;
      passed: boolean;
      note: string;
    }>;
  };
}

export interface EvalStageSummary {
  stage: EvalBatchStageId;
  label: string;
  verificationSource: "offline_replay" | "live_model" | "mixed";
  total: number;
  passed: number;
  failedCapability: number;
  incompleteOrChannel: number;
  pending: number;
  literaryPending?: number;
  liveCalls?: number;
  cacheHits?: number;
  failureBreakdown: Record<EvalFailureCategory, number>;
}

export interface EvalRunMetrics {
  totalDurationMs: number;
  liveApiCalls: number;
  cacheHits: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  estCostUsd: number | null;
  costKnown: boolean;
  passedCount: number;
  capabilityFailureCount: number;
  channelOrQuotaCount: number;
  incompleteCount: number;
  unexecutedCount?: number;
  literaryPendingCount?: number;
  isPureCacheReplay?: boolean;
}

export interface EvalRunRecord {
  runId: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  status: "running" | "completed" | "stopped" | "partial_incomplete";
  stopReason?: string;
  preset: EvalRunPreset;
  presetLabel: string;
  includeHoldout: boolean;
  useCache: boolean;
  cachePolicy?: EvalCachePolicy;
  enableLiteraryJudge: boolean;
  retestSourceRunId?: string;
  parentRunId?: string;
  driftNotice?: string;
  engineVersion: string;
  datasetVersion: string;
  codeFingerprint?: EvalCodeFingerprint;
  modelFingerprintHash: string;
  modelFingerprint: Record<EvalRoleKey, RoleModelFingerprint>;
  isBaseline: boolean;
  baselineLabel?: string;
  budgetLimits: {
    maxCalls: number;
    maxBudgetUsd: number;
    delayMsBetweenCalls: number;
  };
  progress: {
    totalItems: number;
    completedItems: number;
    currentStageLabel: string;
    currentItemTitle: string;
  };
  metrics: EvalRunMetrics;
  stages: EvalStageSummary[];
  items: EvalBatchItemResult[];
}

export interface EvalRunIndexEntry {
  runId: string;
  createdAt: string;
  updatedAt: string;
  status: EvalRunRecord["status"];
  preset: EvalRunPreset;
  presetLabel: string;
  includeHoldout: boolean;
  useCache: boolean;
  cachePolicy?: EvalCachePolicy;
  parentRunId?: string;
  engineVersion: string;
  datasetVersion: string;
  codeFingerprint?: EvalCodeFingerprint;
  modelFingerprintHash: string;
  syncModel: string;
  brainModel: string;
  proseModel: string;
  isBaseline: boolean;
  baselineLabel?: string;
  baselineEligible?: boolean;
  baselineIneligibleReason?: string;
  metrics: EvalRunMetrics;
  stages: EvalStageSummary[];
}

export interface EvalRunDiffItem {
  itemId: string;
  stageLabel: string;
  module: string;
  title: string;
  beforeStatus: EvalItemStatus | "missing";
  afterStatus: EvalItemStatus | "missing";
  beforeCategory?: EvalFailureCategory;
  afterCategory?: EvalFailureCategory;
  note: string;
}

export interface EvalRunComparison {
  referenceRunId: string;
  referenceLabel: string;
  referenceCreatedAt: string;
  improved: EvalRunDiffItem[];
  regressed: EvalRunDiffItem[];
  unchangedCount: number;
  newIssues: EvalRunDiffItem[];
  incomplete: EvalRunDiffItem[];
  modelChanged: boolean;
  codeChanged?: boolean;
}

export const KEEP_STORED_KEY_SENTINEL = "__KEEP__";

export const CACHE_POLICY_LABELS: Record<EvalCachePolicy, string> = {
  reuse_all: "复用缓存（验证工程逻辑）",
  retest_resample_failed: "目标问题重采样 + 相邻回归复用缓存",
  force_resample: "重新采样（验证模型能力）",
};

export const FAILURE_CATEGORY_LABELS: Record<EvalFailureCategory, string> = {
  network_or_channel: "网络或渠道异常",
  quota_or_budget: "额度或预算上限",
  format_error: "输出格式错误",
  semantic_error: "语义或规则错误",
  literary_quality: "文学表现待改进",
};

function buildHeaders(accessToken?: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (typeof accessToken === "string" && accessToken.trim()) {
    headers["X-Eval-Token"] = accessToken.trim();
  }
  return headers;
}

async function fetchJson<T>(
  url: string,
  options: RequestInit & { accessToken?: string } = {}
): Promise<T> {
  const { accessToken, headers, ...rest } = options;
  const mergedHeaders = {
    ...buildHeaders(accessToken),
    ...(headers as Record<string, string> | undefined),
  };
  const res = await fetch(url, { ...rest, headers: mergedHeaders });
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const errMsg =
      (data && typeof data.error === "string" && data.error) ||
      `请求失败（HTTP ${res.status}）`;
    throw Object.assign(new Error(errMsg), {
      statusCode: res.status,
      errorCode: data && typeof data.errorCode === "string" ? data.errorCode : "HTTP_ERROR",
    });
  }
  return data as T;
}

export async function fetchEvalWorkbenchConfig(accessToken?: string): Promise<{
  ok: boolean;
  config: EvalWorkbenchPublicConfig;
  serverRuntime: EvalServerRuntimeInfo;
}> {
  return fetchJson("/api/eval/config", { method: "GET", accessToken });
}

export async function saveEvalWorkbenchConfig(
  patch: EvalWorkbenchConfigPatch,
  accessToken?: string
): Promise<{
  ok: boolean;
  config: EvalWorkbenchPublicConfig;
}> {
  return fetchJson("/api/eval/config", {
    method: "PUT",
    body: JSON.stringify(patch),
    accessToken,
  });
}

export async function fetchRoleModels(
  role: EvalRoleKey,
  override?: EvalRolePatch,
  accessToken?: string
): Promise<RoleModelListResponse> {
  return fetchJson("/api/eval/models", {
    method: "POST",
    body: JSON.stringify({ role, override }),
    accessToken,
  });
}

export async function testRoleConnection(
  role: EvalRoleKey,
  override?: EvalRolePatch,
  accessToken?: string
): Promise<RoleConnectionTestResponse> {
  return fetchJson("/api/eval/test-connection", {
    method: "POST",
    body: JSON.stringify({ role, override }),
    accessToken,
  });
}

export async function fetchBatchPlanEstimate(
  plan: BatchPlanRequestPayload,
  accessToken?: string
): Promise<{ ok: boolean; estimate: BatchPlanEstimate }> {
  return fetchJson("/api/eval/plan", {
    method: "POST",
    body: JSON.stringify(plan),
    accessToken,
  });
}

export async function startEvalBatchRun(
  plan: BatchPlanRequestPayload,
  accessToken?: string
): Promise<{ ok: boolean; run: EvalRunRecord }> {
  return fetchJson("/api/eval/runs/start", {
    method: "POST",
    body: JSON.stringify(plan),
    accessToken,
  });
}

export async function fetchEvalRunsList(accessToken?: string): Promise<{
  ok: boolean;
  runs: EvalRunIndexEntry[];
  activeRunIds: string[];
  latestBaselineId: string | null;
}> {
  return fetchJson("/api/eval/runs", { method: "GET", accessToken });
}

export async function fetchEvalRunDetail(
  runId: string,
  compareWithRunId?: string,
  accessToken?: string
): Promise<{
  ok: boolean;
  run: EvalRunRecord;
  comparisons: {
    previous: EvalRunComparison | null;
    baseline: EvalRunComparison | null;
    custom: EvalRunComparison | null;
  };
}> {
  const qs = compareWithRunId
    ? `?compareWith=${encodeURIComponent(compareWithRunId)}`
    : "";
  return fetchJson(`/api/eval/runs/${encodeURIComponent(runId)}${qs}`, {
    method: "GET",
    accessToken,
  });
}

export async function stopEvalBatchRun(
  runId: string,
  accessToken?: string
): Promise<{ ok: boolean; stopped: boolean }> {
  return fetchJson(`/api/eval/runs/${encodeURIComponent(runId)}/stop`, {
    method: "POST",
    accessToken,
  });
}

export async function resumeEvalBatchRun(
  runId: string,
  overrides?: {
    useCache?: boolean;
    cachePolicy?: EvalCachePolicy;
    maxCalls?: number;
    maxBudgetUsd?: number;
    addCallsBudget?: number;
    addUsdBudget?: number;
  },
  accessToken?: string
): Promise<{ ok: boolean; run: EvalRunRecord }> {
  return fetchJson(`/api/eval/runs/${encodeURIComponent(runId)}/resume`, {
    method: "POST",
    body: JSON.stringify(overrides || {}),
    accessToken,
  });
}

export async function retryEvalBatchRun(
  runId: string,
  overrides?: {
    useCache?: boolean;
    cachePolicy?: EvalCachePolicy;
    maxCalls?: number;
    maxBudgetUsd?: number;
    addCallsBudget?: number;
    addUsdBudget?: number;
  },
  accessToken?: string
): Promise<{ ok: boolean; run: EvalRunRecord }> {
  return fetchJson(`/api/eval/runs/${encodeURIComponent(runId)}/retry`, {
    method: "POST",
    body: JSON.stringify(overrides || {}),
    accessToken,
  });
}

export async function pinEvalRunAsBaseline(
  runId: string,
  opts: { isBaseline: boolean; baselineLabel?: string },
  accessToken?: string
): Promise<{ ok: boolean; run: EvalRunRecord }> {
  return fetchJson(`/api/eval/runs/${encodeURIComponent(runId)}/baseline`, {
    method: "POST",
    body: JSON.stringify(opts),
    accessToken,
  });
}

export async function fetchEvalRunReportMarkdown(
  runId: string,
  kind: "author" | "developer",
  accessToken?: string
): Promise<{ ok: boolean; filename: string; markdown: string }> {
  return fetchJson(
    `/api/eval/runs/${encodeURIComponent(runId)}/report?kind=${kind}`,
    {
      method: "GET",
      accessToken,
    }
  );
}

// ---------------------------------------------------------------------------
// Daily Official Single-Call Brain Simulation & Snapshot Library Client API
// ---------------------------------------------------------------------------

export type SingleBrainSourceKind = "imported_snapshot" | "builtin_daily";
export type SingleBrainCommitStatus =
  | "committed"
  | "creative_draft_saved"
  | "channel_failed"
  | "validation_failed"
  | "merge_rejected";
export type SingleBrainReportPrivacyMode = "compact_redacted" | "full_story";

export interface SingleBrainEffectiveOptions {
  d0PressureMode: "auto" | "subtle" | "guided" | "assertive";
  d0RespectClimaxBlank: boolean;
  d0MaxPlotSparks: 1 | 2 | 3;
  rhythmProfile: {
    longArcPace: string;
    scenePace: string;
    turnBeatLength: string;
  };
  narrativeProfile: {
    tone: string;
    focuses: string[];
    customNote?: string;
  };
  brainCooldownTurns: number;
  brainTriggerMode: string;
  brainContextTokenBudget: number;
  customStripTags: string;
}

export interface SingleBrainSourceCatalogItem {
  sourceKind: SingleBrainSourceKind;
  sourceId: string;
  title: string;
  genre: string;
  recommendedMode: "init" | "tick";
  baseFloor: number;
  wakeReason: string;
  exportedAt?: string;
  engineVersion?: string;
  estPromptTokens: number;
  effectiveOptions: SingleBrainEffectiveOptions;
  wakeupPreview?: {
    shouldWake: boolean;
    kind: string;
    reason: string;
    hasNewWorldbookEntries: boolean;
  };
}

export interface SingleBrainD0Preview {
  previewKind: "default_post_merge" | "player_input_branch";
  playerInput: string;
  hasExplicitDirectorNote: boolean;
  detectedStrongOocOverride: boolean;
  effectivePressure: "subtle" | "guided" | "assertive";
  stageMode: string;
  plannedSparkIds: string[];
  selectedSparkIds: string[];
  stagedTraceId: string | null;
  selectedSparks: Array<{
    id: string;
    sourceType: string;
    urgency: string;
    onstage_spark: string;
    trigger_hint: string;
  }>;
  suppressedSparks: Array<{
    id: string;
    sourceType: string;
    urgency: string;
    onstage_spark: string;
    reason: string;
  }>;
  suppressionReasons: string[];
  injectedD0Summary: string;
  d0Text: string;
  d0HeaderText: string;
  d0CuesText: string;
  adoptionDisclaimer: string;
}

export interface SingleBrainStateDiff {
  sparksBeforeCount: number;
  sparksAfterCount: number;
  sparksAdded: Array<{ id: string; sourceType: string; urgency: string; onstage_spark: string }>;
  sparksKeptIds: string[];
  sparksRemovedOrExpiredIds: string[];
  clocksBeforeCount: number;
  clocksAfterCount: number;
  clocksChanged: string[];
  backstageVaultChanged: boolean;
  backstageVaultLengthBefore: number;
  backstageVaultLengthAfter: number;
  consecutiveVaultKeepsBefore: number;
  consecutiveVaultKeepsAfter: number;
  directorPitchChanged: boolean;
  onstageDirectionChanged: boolean;
  funnelBefore: string;
  funnelAfter: string;
  hardLedgersCountBefore: number;
  hardLedgersCountAfter: number;
  relationNotesAdded: number;
  ambientTraceAfter: string | null;
}

export type SingleBrainPromptVariant =
  | "production"
  | "creative_draft_v2"
  | "creative_draft_v3_proto"
  | "creative_draft_v4_proto"
  | "creative_draft_v5_proto"
  | "pure_creative_b"
  | "pure_creative_c";

export interface SingleBrainPromptPreview {
  sourceKind: SingleBrainSourceKind;
  sourceId: string;
  title: string;
  mode: "init" | "tick";
  baseFloor: number;
  wakeReason: string;
  promptVariant: SingleBrainPromptVariant;
  promptVariantLabel: string;
  isExperimentalVariant: boolean;
  isPureCreativeVariant?: boolean;
  mountedLenses: string[];
  systemPrompt: string;
  userPrompt: string;
  systemChars: number;
  userChars: number;
  estPromptTokens: number;
  promptSha256: string;
  systemCharDeltaFromProduction: number;
  userCharDeltaFromProduction?: number;
  systemDiffFromProduction: string | null;
  systemCharDeltaFromV3?: number;
  userCharDeltaFromV3?: number;
  systemDiffFromV3?: string | null;
  userDiffFromV3?: string | null;
  systemCharDeltaFromV4?: number;
  userCharDeltaFromV4?: number;
  systemDiffFromV4?: string | null;
  userDiffFromV4?: string | null;
  systemDiffFromPureB?: string | null;
  userDiffFromPureBChars?: number;
  nonProductionDisclaimer?: string;
}

export interface SingleBrainRunRecord {
  runId: string;
  createdAt: string;
  executionMode: "live_resample";
  sourceKind: SingleBrainSourceKind;
  sourceId: string;
  title: string;
  genre: string;
  mode: "init" | "tick";
  baseFloor: number;
  wakeReason: string;
  promptVariant?: SingleBrainPromptVariant;
  promptVariantLabel?: string;
  directivesSig: string;
  effectiveOptions: SingleBrainEffectiveOptions;
  engineVersion: string;
  codeFingerprint: EvalCodeFingerprint;
  brainFingerprint: RoleModelFingerprint;
  callStats: {
    actualNetworkDispatches: number;
    maxAllowedDispatches: 1;
    blockedAutoRetry: boolean;
    durationMs: number;
    requestedModel: string;
    actualModel: string;
    actualModelKnown: boolean;
    finishReason: string;
    armorUsed: boolean;
    promptTokens: number;
    completionTokens: number;
    estCostUsd: number | null;
    costKnown: boolean;
  };
  commitStatus: SingleBrainCommitStatus;
  errorKind?: string;
  errorReason?: string;
  mergeOutcome: { accepted: boolean; warning?: string } | null;
  prompts: {
    systemPrompt: string;
    userPrompt: string;
    systemChars: number;
    userChars: number;
    estPromptTokens: number;
    promptSha256?: string;
  };
  contextDigest: {
    charName: string;
    userName: string;
    lastFloor: number;
    recentTurnCount: number;
    activeWorldbookKeysCount: number;
    recentTurnsSummary: Array<{ floor: number; role: string; excerpt: string }>;
  };
  rawOutput: {
    rawText: string;
    cleanText: string;
    thinking: string;
    parsedJsonFallbackUsed: boolean;
  };
  parsedPayload: {
    director_pitch?: string;
    onstage_direction?: string;
    backstage_vault?: string;
    sparks?: Array<{
      id?: string;
      sourceType?: string;
      urgency?: string;
      onstage_spark?: string;
      trigger_hint?: string;
      characterStance?: string;
    }>;
    clocks?: Array<{ id?: string; title?: string; maxSteps?: number; progress?: number }>;
    [key: string]: unknown;
  } | null;
  stateDiff: SingleBrainStateDiff | null;
  checks: Array<{ name: string; passed: boolean; expected: string; actual: string }>;
  defaultD0Preview: SingleBrainD0Preview | null;
  stateAfter: unknown | null;
}

export interface SingleBrainRunIndexEntry {
  runId: string;
  createdAt: string;
  sourceKind: SingleBrainSourceKind;
  sourceId: string;
  title: string;
  mode: "init" | "tick";
  baseFloor: number;
  promptVariant?: SingleBrainPromptVariant;
  promptVariantLabel?: string;
  commitStatus: SingleBrainCommitStatus;
  requestedModel: string;
  actualModel: string;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  actualNetworkDispatches: number;
  checksPassed: number;
  checksTotal: number;
}

export async function fetchSingleBrainSources(
  accessToken?: string
): Promise<{ ok: boolean; sources: SingleBrainSourceCatalogItem[] }> {
  return fetchJson("/api/eval/single-brain/sources", { method: "GET", accessToken });
}

export async function importEvalSnapshotJson(
  snapshot: unknown,
  accessToken?: string
): Promise<{ ok: boolean; snapshot: { snapshotId: string; title: string; baseFloor: number } }> {
  return fetchJson("/api/eval/snapshots/import", {
    method: "POST",
    body: JSON.stringify({ snapshot }),
    accessToken,
  });
}

export async function deleteImportedEvalSnapshot(
  snapshotId: string,
  accessToken?: string
): Promise<{ ok: boolean; deleted: boolean }> {
  return fetchJson(`/api/eval/snapshots/${encodeURIComponent(snapshotId)}`, {
    method: "DELETE",
    accessToken,
  });
}

export async function previewSingleBrainPrompt(
  params: {
    sourceKind: SingleBrainSourceKind;
    sourceId: string;
    modeOverride?: "init" | "tick";
    wakeReasonOverride?: string;
    promptVariant?: SingleBrainPromptVariant;
  },
  accessToken?: string
): Promise<{ ok: boolean; preview: SingleBrainPromptPreview }> {
  return fetchJson("/api/eval/single-brain/preview-prompt", {
    method: "POST",
    body: JSON.stringify(params),
    accessToken,
  });
}

export async function runSingleBrainLiveSimulation(
  params: {
    sourceKind: SingleBrainSourceKind;
    sourceId: string;
    modeOverride?: "init" | "tick";
    wakeReasonOverride?: string;
    promptVariant?: SingleBrainPromptVariant;
  },
  accessToken?: string
): Promise<{ ok: boolean; record: SingleBrainRunRecord }> {
  return fetchJson("/api/eval/single-brain/run", {
    method: "POST",
    body: JSON.stringify(params),
    accessToken,
  });
}

export async function fetchSingleBrainRunsList(
  accessToken?: string
): Promise<{ ok: boolean; runs: SingleBrainRunIndexEntry[] }> {
  return fetchJson("/api/eval/single-brain/runs", { method: "GET", accessToken });
}

export async function fetchSingleBrainRunDetail(
  runId: string,
  accessToken?: string
): Promise<{ ok: boolean; record: SingleBrainRunRecord }> {
  return fetchJson(`/api/eval/single-brain/runs/${encodeURIComponent(runId)}`, {
    method: "GET",
    accessToken,
  });
}

export async function previewSingleBrainD0Branch(
  runId: string,
  playerInput: string,
  accessToken?: string
): Promise<{ ok: boolean; preview: SingleBrainD0Preview }> {
  return fetchJson(`/api/eval/single-brain/runs/${encodeURIComponent(runId)}/preview-d0`, {
    method: "POST",
    body: JSON.stringify({ playerInput }),
    accessToken,
  });
}

export async function exportSingleBrainReportMarkdown(
  runId: string,
  opts: {
    privacyMode: SingleBrainReportPrivacyMode;
    branchPreviews?: SingleBrainD0Preview[];
  },
  accessToken?: string
): Promise<{ ok: boolean; filename: string; markdown: string }> {
  return fetchJson(`/api/eval/single-brain/runs/${encodeURIComponent(runId)}/report`, {
    method: "POST",
    body: JSON.stringify(opts),
    accessToken,
  });
}

// ---------------------------------------------------------------------------
// Batch 0 Minimal Controlled Experiment Client API
// ---------------------------------------------------------------------------

export type Batch0ArmId = "A" | "B" | "C" | "D";
export type Batch0ProsePackId = "prose_pivot_12" | "prose_followup_12" | "prose_full_24";
export type Batch0PlanPackId = Batch0ProsePackId | "sync_replay" | "small_pizza_step";
export type Batch0CachePolicy = "reuse_cached_ok" | "force_resample";
export type ActualModelConsistencyStatus = "exact" | "alias_compatible" | "mismatch" | "unknown";

export interface Batch0ExecutionBudget {
  maxCalls: number;
  maxCallsSource: "inherited" | "overridden";
  inheritedMaxCallsPerRun: number;
  maxBudgetUsd: number;
  maxBudgetUsdSource: "inherited" | "overridden";
  inheritedMaxBudgetUsd: number;
}

export interface Batch0RolePreflight {
  role: EvalRoleKey;
  provider: EvalProviderType;
  effectiveModel: string;
  endpointRedacted: string;
  reusedBrain: boolean;
  reuseBrainGuardBlocked?: boolean;
  reuseBrainGuardError?: string;
  temperature: number;
  maxTokens: number;
  maxTokensLabel: string;
  timeoutMs: number;
  useArmor: boolean;
  allowAuthlessLocal: boolean;
  hasApiKey: boolean;
  inputUsdPer1M: number | null;
  outputUsdPer1M: number | null;
  pricingConfigured?: boolean;
  ready: boolean;
  readyError?: string;
  expectedModel?: string;
  expectedModelMatches: boolean;
  expectedModelError?: string;
}

export interface Batch0CatalogProseCase {
  caseId: string;
  sourceKind: "builtin_daily";
  sourceId: string;
  refFile: string;
  title: string;
  genre: string;
  baseFloor: number;
  charName: string;
  userName: string;
  expectedArmBChars: number;
  expectedArmCChars: number;
  armBChars: number;
  armCChars: number;
  armDChars: number;
  d0HeaderMatchesArmC: boolean;
  armDSpoilerAudit: { hit: boolean; detail: string; forbiddenHits: string[] };
  selectedSparkIds: string[];
  armBText: string;
  armCText: string;
  armDText: string;
  inputs: Array<{
    inputId: string;
    kind: "followup" | "pivot";
    label: string;
    text: string;
  }>;
  sampleFingerprint: string;
}

export interface Batch0CatalogSyncChain {
  chainId: string;
  title: string;
  category: "core_pack3" | "extra_research";
  stateOrigin:
    | "unmodified_production_merged"
    | "synthetic_brain_fixture"
    | "synthetic_cross_genre_fixture"
    | "controlled_counterfactual_override";
  stateOriginNote: string;
  researchGoal: string;
  baseFloor: number;
  turnCount: number;
  sampleFingerprint: string;
  turns: Array<{
    turnIndex: number;
    floor: number;
    playerInput: string;
    assistantProse: string;
    observationNotes: string;
    observeCrossSceneNoImprovSeed: boolean;
  }>;
}

export interface Batch0CatalogSmallPizza {
  caseId: "BRAIN-01";
  sourceKind: "builtin_daily";
  refFile: string;
  title: string;
  baseFloor: number;
  maxTurnsBudget: 5;
  recommendedInputs: Array<{ turnIndex: 1 | 2; text: string; note: string }>;
  evaluationCriteria: string[];
  sampleFingerprint: string;
  initialSparks: Array<{ id: string; status: string; onstage_spark: string; shownCount?: number }>;
}

export interface Batch0Catalog {
  proseCases: Batch0CatalogProseCase[];
  syncChains: Batch0CatalogSyncChain[];
  smallPizza: Batch0CatalogSmallPizza;
  preflight: {
    prose: Batch0RolePreflight;
    sync: Batch0RolePreflight;
  };
  inheritedBudget?: {
    maxCallsPerRun: number;
    maxBudgetUsd: number;
  };
  frozenBaseline?: {
    present: boolean;
    schema?: string;
    frozenAt?: string;
    productionEngineVersion?: string;
    baselineHash?: string;
    frozenProseRequestCount?: number;
  };
  proseSystemPrompt: string;
}

export interface Batch0PlanPreview {
  pack: Batch0PlanPackId;
  packLabel: string;
  rolePreflights: {
    prose?: Batch0RolePreflight;
    sync?: Batch0RolePreflight;
  };
  totalUnits: number;
  cacheHitUnits: number;
  projectedNewHttpCalls: number;
  maxCalls: number;
  maxBudgetUsd?: number;
  executionBudget?: Batch0ExecutionBudget;
  baselineSource?: "frozen_manifest" | "live_generated";
  baselineHash?: string;
  blockedByPreflight: boolean;
  blockReasons: string[];
  warnings: string[];
}

export interface Batch0AssembleFull24Result {
  ok: boolean;
  actualHttpDispatches: 0;
  totalUnits: number;
  cachedCount: number;
  missingCount: number;
  missingCellIds: string[];
  effectiveModel: string;
  baselineSource: "frozen_manifest" | "live_generated";
  baselineHash?: string;
  run?: Batch0RunRecord;
  error?: string;
}

export interface Batch0ProseCellResult {
  cellId: string;
  caseId: string;
  sourceId: string;
  title: string;
  inputId: string;
  inputKind: "followup" | "pivot";
  inputLabel: string;
  inputText: string;
  arm: Batch0ArmId;
  status:
    | "pending"
    | "running"
    | "ok"
    | "incomplete"
    | "model_mismatch"
    | "failed"
    | "skipped_budget"
    | "aborted";
  fromCache: boolean;
  actualNetworkDispatches: number;
  blockedAutoRetry: boolean;
  blockedRedirect: boolean;
  blockedPreFlight: boolean;
  httpStatus: number | null;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  modelConsistency?: ActualModelConsistencyStatus;
  modelConsistencyNote?: string;
  finishReason: string;
  truncated?: boolean;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  proseText: string;
  proseChars: number;
  rawText: string;
  thinking: string;
  error?: string;
  errorKind?: string;
  cacheKey: string;
  systemPrompt: string;
  userPrompt: string;
}

export interface Batch0SyncReplayTurnResult {
  turnIndex: number;
  floor: number;
  swipeId: number;
  playerInput: string;
  assistantProse: string;
  observationNotes: string;
  observeCrossSceneNoImprovSeed: boolean;
  counterfactualSkippedBrainReplan: boolean;
  exposureMode?: "no_fabricated_exposure" | "simulated_d0_exposure";
  simulatedExposedSparkIds?: string[];
  status:
    | "ok"
    | "incomplete"
    | "model_mismatch"
    | "failed"
    | "skipped_wakeup"
    | "skipped_budget"
    | "aborted";
  actualNetworkDispatches: number;
  blockedAutoRetry: boolean;
  blockedRedirect: boolean;
  httpStatus: number | null;
  requestedModel: string;
  actualModel: string;
  modelConsistency?: ActualModelConsistencyStatus;
  finishReason?: string;
  truncated?: boolean;
  durationMs: number;
  rawText: string;
  parsedSync: {
    scene_shifted?: boolean;
    player_stance?: string;
    improv_seed?: string;
    consumed_spark_ids?: string[];
    expired_spark_ids?: string[];
    clock_ticks?: Array<{ id: string; delta: number; reason?: string }>;
    [key: string]: unknown;
  } | null;
  validationError?: string;
  error?: string;
  funnelBefore: string;
  funnelAfter: string;
  sparksAfterSummary: Array<{ id: string; status: string; focusTag?: string; shownCount?: number }>;
  factsAdded: Array<{
    content: string;
    epistemic?: string;
    holders?: string[];
    involved?: string[];
  }>;
  wakeupDecision: { shouldWake: boolean; kind: string; reason: string } | null;
  crossSceneNoImprovSeedObservation?: {
    triggered: boolean;
    funnelDroppedToSpread: boolean;
    improvSeedWasBlank: boolean;
    note: string;
  };
}

export interface Batch0SyncReplayChainResult {
  chainId: string;
  title: string;
  category: "core_pack3" | "extra_research";
  stateOrigin?: string;
  stateOriginNote?: string;
  researchGoal: string;
  baseFloor: number;
  stoppedOnWakeup: boolean;
  stopWakeupFloor: number | null;
  stopWakeupKind: string | null;
  stopWakeupReason: string | null;
  turns: Batch0SyncReplayTurnResult[];
}

export interface Batch0RunRecord {
  runId: string;
  kind: "prose_compare" | "sync_replay";
  pack: Batch0ProsePackId | "sync_replay";
  packLabel: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  status: "running" | "completed" | "stopped" | "failed_preflight" | "partial";
  stopReason?: string;
  assembledPureLocal?: boolean;
  cachePolicy?: Batch0CachePolicy;
  maxCalls: number;
  maxBudgetUsd?: number;
  executionBudget?: Batch0ExecutionBudget;
  expectedModel?: string;
  stopOnBrainWakeup?: boolean;
  continueAfterWakeup?: boolean;
  simulateD0Exposure?: boolean;
  baselineSource?: "frozen_manifest" | "live_generated";
  baselineHash?: string;
  codeFingerprint: EvalCodeFingerprint;
  modelFingerprintHash: string;
  rolePreflight: Batch0RolePreflight;
  blindSeed?: string;
  proseCells?: Batch0ProseCellResult[];
  syncChains?: Batch0SyncReplayChainResult[];
  metrics: {
    totalUnits: number;
    completedUnits: number;
    okUnits: number;
    incompleteUnits?: number;
    modelMismatchUnits?: number;
    failedUnits: number;
    skippedBudgetUnits: number;
    abortedUnits: number;
    cacheHits: number;
    actualHttpDispatches: number;
    proseHttpDispatches: number;
    syncHttpDispatches: number;
    brainHttpDispatches: 0;
    judgeHttpDispatches: 0;
    totalPromptTokens: number;
    totalCompletionTokens: number;
    knownCostUsd?: number;
    unknownCostDispatches?: number;
    estCostUsd: number | null;
    costKnown: boolean;
    totalDurationMs: number;
  };
}

export interface Batch0RunIndexEntry {
  runId: string;
  kind: "prose_compare" | "sync_replay";
  pack: Batch0ProsePackId | "sync_replay";
  packLabel: string;
  createdAt: string;
  updatedAt: string;
  status: Batch0RunRecord["status"];
  effectiveModel: string;
  reusedBrain: boolean;
  okUnits: number;
  incompleteUnits?: number;
  modelMismatchUnits?: number;
  totalUnits: number;
  actualHttpDispatches: number;
  cacheHits: number;
  failedUnits: number;
  assembledPureLocal?: boolean;
}

export interface Batch0SmallPizzaPendingSync {
  turnIndex: number;
  userFloor: number;
  assistantFloor: number;
  playerInput: string;
  proseText: string;
  lastSyncError: string;
  retryAttempts: number;
  createdAt: string;
}

export interface Batch0SmallPizzaTurnRecord {
  turnIndex: number;
  userFloor: number;
  assistantFloor: number;
  playerInput: string;
  recommendedInputUsed: boolean;
  counterfactualSkippedBrainReplan: boolean;
  d0StageMode: string;
  d0SelectedSparkIds: string[];
  d0Text: string;
  stagedShownSparkIds?: string[];
  proseStatus: "ok" | "incomplete" | "model_mismatch" | "failed";
  proseModel: string;
  proseActualModel: string;
  proseModelConsistency?: ActualModelConsistencyStatus;
  proseFinishReason?: string;
  proseTruncated?: boolean;
  proseHttpDispatches: number;
  proseDurationMs: number;
  proseText: string;
  proseChars: number;
  proseError?: string;
  syncStatus: "ok" | "incomplete" | "model_mismatch" | "failed" | "skipped_prose_failed";
  syncModel: string;
  syncActualModel: string;
  syncModelConsistency?: ActualModelConsistencyStatus;
  syncHttpDispatches: number;
  syncDurationMs: number;
  syncRawText: string;
  parsedSync: Record<string, unknown> | null;
  syncError?: string;
  syncRetryCount?: number;
  settled?: boolean;
  funnelBefore: string;
  funnelAfter: string;
  sparksBefore: Array<{ id: string; status: string; onstage_spark: string; shownCount?: number }>;
  sparksAfter: Array<{ id: string; status: string; onstage_spark: string; shownCount?: number }>;
  wakeupDecision: { shouldWake: boolean; kind: string; reason: string } | null;
  createdAt: string;
}

export interface Batch0SmallPizzaSession {
  sessionId: string;
  title: string;
  caseId: "BRAIN-01";
  refFile: string;
  sampleFingerprint: string;
  createdAt: string;
  updatedAt: string;
  baseFloor: number;
  currentFloor: number;
  maxTurnsBudget: 5;
  stoppedOnWakeup: boolean;
  stopWakeupReason: string | null;
  stopWakeupKind: string | null;
  pendingSyncRetry?: Batch0SmallPizzaPendingSync | null;
  brainHttpDispatches: 0;
  judgeHttpDispatches: 0;
  totalProseHttpDispatches: number;
  totalSyncHttpDispatches: number;
  knownCostUsd?: number;
  unknownCostDispatches?: number;
  recommendedInputs: Array<{ turnIndex: 1 | 2; text: string; note: string }>;
  evaluationCriteria: string[];
  turns: Batch0SmallPizzaTurnRecord[];
}

export interface Batch0SmallPizzaSessionSummary {
  sessionId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  turnsCompleted: number;
  maxTurnsBudget: 5;
  stoppedOnWakeup: boolean;
  stopWakeupReason: string | null;
  hasPendingSyncRetry?: boolean;
  totalProseHttpDispatches: number;
  totalSyncHttpDispatches: number;
}

export async function fetchBatch0Catalog(accessToken?: string): Promise<{
  ok: boolean;
  catalog: Batch0Catalog;
  runs: Batch0RunIndexEntry[];
  activeRunIds: string[];
  pizzaSessions: Batch0SmallPizzaSessionSummary[];
}> {
  return fetchJson("/api/eval/batch0/catalog", { method: "GET", accessToken });
}

export async function fetchBatch0FrozenBaseline(accessToken?: string): Promise<{
  ok: boolean;
  source: "frozen_manifest" | "live_generated";
  filename: string;
  mimeType: string;
  manifest: Record<string, unknown>;
}> {
  return fetchJson("/api/eval/batch0/baseline", { method: "GET", accessToken });
}

export async function fetchBatch0Preflight(
  payload: {
    pack: Batch0PlanPackId;
    cachePolicy?: Batch0CachePolicy;
    expectedProseModel?: string;
    expectedSyncModel?: string;
    confirmReuseBrain?: boolean;
    maxCalls?: number;
    maxBudgetUsd?: number;
    onlyCellIds?: string[];
    chainIds?: string[];
  },
  accessToken?: string
): Promise<{ ok: boolean; preview: Batch0PlanPreview }> {
  return fetchJson("/api/eval/batch0/preflight", {
    method: "POST",
    body: JSON.stringify(payload),
    accessToken,
  });
}

export async function assembleBatch0Full24Local(
  payload: {
    blindSeed?: string;
    expectedProseModel?: string;
  },
  accessToken?: string
): Promise<Batch0AssembleFull24Result> {
  return fetchJson("/api/eval/batch0/prose/assemble", {
    method: "POST",
    body: JSON.stringify(payload),
    accessToken,
  });
}

export async function startBatch0ProseCompareRun(
  payload: {
    pack: Batch0ProsePackId;
    cachePolicy?: Batch0CachePolicy;
    expectedProseModel?: string;
    confirmReuseBrain?: boolean;
    maxCalls?: number;
    maxBudgetUsd?: number;
    onlyCellIds?: string[];
    blindSeed?: string;
  },
  accessToken?: string
): Promise<{ ok: boolean; run: Batch0RunRecord }> {
  return fetchJson("/api/eval/batch0/prose/run", {
    method: "POST",
    body: JSON.stringify(payload),
    accessToken,
  });
}

export async function startBatch0SyncReplayRun(
  payload: {
    chainIds?: string[];
    expectedSyncModel?: string;
    stopOnBrainWakeup?: boolean;
    continueAfterWakeup?: boolean;
    simulateD0Exposure?: boolean;
    maxCalls?: number;
    maxBudgetUsd?: number;
  },
  accessToken?: string
): Promise<{ ok: boolean; run: Batch0RunRecord }> {
  return fetchJson("/api/eval/batch0/sync/run", {
    method: "POST",
    body: JSON.stringify(payload),
    accessToken,
  });
}

export async function fetchBatch0RunDetail(
  runId: string,
  accessToken?: string
): Promise<{ ok: boolean; run: Batch0RunRecord }> {
  return fetchJson(`/api/eval/batch0/runs/${encodeURIComponent(runId)}`, {
    method: "GET",
    accessToken,
  });
}

export async function stopBatch0ActiveRun(
  runId: string,
  accessToken?: string
): Promise<{ ok: boolean; stopped: boolean }> {
  return fetchJson(`/api/eval/batch0/runs/${encodeURIComponent(runId)}/stop`, {
    method: "POST",
    accessToken,
  });
}

export async function exportBatch0RunArtifact(
  runId: string,
  kind: "blind_packet" | "reveal_key" | "research_report" | "raw_json",
  accessToken?: string
): Promise<{ ok: boolean; filename: string; mimeType: string; content: string }> {
  return fetchJson(`/api/eval/batch0/runs/${encodeURIComponent(runId)}/export`, {
    method: "POST",
    body: JSON.stringify({ kind }),
    accessToken,
  });
}

export async function createBatch0PizzaSession(
  accessToken?: string
): Promise<{ ok: boolean; session: Batch0SmallPizzaSession }> {
  return fetchJson("/api/eval/batch0/pizza/sessions", {
    method: "POST",
    body: JSON.stringify({}),
    accessToken,
  });
}

export async function fetchBatch0PizzaSession(
  sessionId: string,
  accessToken?: string
): Promise<{ ok: boolean; session: Batch0SmallPizzaSession }> {
  return fetchJson(`/api/eval/batch0/pizza/sessions/${encodeURIComponent(sessionId)}`, {
    method: "GET",
    accessToken,
  });
}

export async function stepBatch0PizzaSession(
  sessionId: string,
  payload: {
    playerInput: string;
    expectedProseModel?: string;
    expectedSyncModel?: string;
    confirmReuseBrain?: boolean;
    maxBudgetUsd?: number;
    allowContinueAfterWakeup?: boolean;
  },
  accessToken?: string
): Promise<{
  ok: boolean;
  session: Batch0SmallPizzaSession;
  turn: Batch0SmallPizzaTurnRecord;
}> {
  return fetchJson(`/api/eval/batch0/pizza/sessions/${encodeURIComponent(sessionId)}/step`, {
    method: "POST",
    body: JSON.stringify(payload),
    accessToken,
  });
}

export async function retryBatch0PizzaSync(
  sessionId: string,
  payload: {
    expectedSyncModel?: string;
    maxBudgetUsd?: number;
  },
  accessToken?: string
): Promise<{
  ok: boolean;
  session: Batch0SmallPizzaSession;
  turn: Batch0SmallPizzaTurnRecord;
}> {
  return fetchJson(
    `/api/eval/batch0/pizza/sessions/${encodeURIComponent(sessionId)}/retry-sync`,
    {
      method: "POST",
      body: JSON.stringify(payload),
      accessToken,
    }
  );
}

export async function exportBatch0PizzaArtifact(
  sessionId: string,
  kind: "report_md" | "raw_json",
  accessToken?: string
): Promise<{ ok: boolean; filename: string; mimeType: string; content: string }> {
  return fetchJson(`/api/eval/batch0/pizza/sessions/${encodeURIComponent(sessionId)}/export`, {
    method: "POST",
    body: JSON.stringify({ kind }),
    accessToken,
  });
}

// ---------------------------------------------------------------------------
// Phase 2 Minimal Experiments (Exp 0 Offline / Exp 1 Sync / Exp 2 Brain)
// ---------------------------------------------------------------------------

export interface Phase2PromptLineDiff {
  systemIdentical: boolean;
  userIdentical: boolean;
  onlyInA: string[];
  onlyInB: string[];
  systemOnlyInA: string[];
  systemOnlyInB: string[];
  orderedDiffText?: string;
  deletedLineCount?: number;
  insertedLineCount?: number;
  hasOrderingChange?: boolean;
  aUserChars: number;
  bUserChars: number;
  aHasBigPizzaDepth: boolean;
  bHasBigPizzaDepth: boolean;
  aHasLandedL0: boolean;
  bHasLandedL0: boolean;
  aHasAntiRewindFocusHint: boolean;
  bHasAntiRewindFocusHint: boolean;
  aHasRecentClosedNotice: boolean;
  bHasRecentClosedNotice: boolean;
}

export interface Phase2Exp0Report {
  generatedAt: string;
  actualHttpDispatches: 0;
  allPassed: boolean;
  summaryHash: string;
  probes: Array<{
    probeId: string;
    title: string;
    category: "audit_finding" | "chain_mechanism";
    passed: boolean;
    keyFinding: string;
    details: Record<string, unknown>;
  }>;
}

export interface Phase2RunSummaryItem {
  runId: string;
  kind: "phase2_exp1_sync" | "phase2_exp2_brain";
  createdAt: string;
  status: string;
  effectiveModel: string;
  actualHttpDispatches: number;
  knownEstCostUsd: number;
  summaryText: string;
  availableExp1Snapshots?: Array<{
    chainId: string;
    turnIndex: number;
    floor: number;
    captureReason: "natural_wakeup" | "chain_final_turn";
    turnSegment?: "pre_wakeup_real" | "counterfactual_post_wakeup";
    snapshotCategory:
      | "exp1_natural_wakeup_snapshot"
      | "exp1_final_turn_non_wakeup_snapshot"
      | "exp1_post_wakeup_counterfactual_snapshot";
    snapshotCategoryLabel: string;
    wakeKind: string;
    funnelAfter: string;
  }>;
}

export interface Phase2Catalog {
  exp1: {
    hardMaxCalls: number;
    defaultMaxCalls: number;
    totalTurnsAcrossAllChains: number;
    syncPreflight: Batch0RolePreflight;
    chains: Array<{
      chainId: string;
      title: string;
      sourceGroup: "batch0_reused" | "phase2_new";
      parallelPairGroup?: string;
      stateOrigin: string;
      stateOriginNote: string;
      initialFunnelMode: string;
      researchGoal: string;
      baseFloor: number;
      turnCount: number;
      initialStateFingerprint: string;
      sampleFingerprint: string;
    }>;
  };
  exp2: {
    hardMaxCalls: number;
    defaultSelectedIds: string[];
    brainPreflight: Batch0RolePreflight;
    pairedPromptDiff: Phase2PromptLineDiff;
    singleVariableCheck: {
      valid: boolean;
      systemIdentical: boolean;
      deletedLineCount: number;
      insertedLineCount: number;
      hasOrderingChange: boolean;
      allowedSlotNames: string[];
      unexpectedChanges: string[];
    };
    fullPipelinePathDiff: Phase2PromptLineDiff;
    fullPipelineConfoundedVariables: string[];
    threeFocusStates: {
      productionSettledFocus: {
        label: string;
        sourceSparkId: string;
        sparkFocusTag: string | null;
        sparkSourceId: string;
        derivationPath: string;
        isSemanticallyDegraded: boolean;
        note: string;
      };
      researchManualFocusUpperBound: {
        label: string;
        isResearchIntervention: true;
        note: string;
      };
      playerActualInvestedTarget: {
        label: string;
        groundedInFloors: number[];
        note: string;
      };
    };
    assetProof: {
      chainId: string;
      sampleFingerprint: string;
      sparkId: string;
      onstageSparkHash: string;
      role: string;
    };
    reviewAxes: Array<{ axisId: string; label: string; question: string }>;
    cases: Array<{
      caseId: string;
      title: string;
      group: "priority_pair" | "optional_pool" | "exp1_imported";
      defaultSelected: boolean;
      origin: string;
      originLabel: string;
      originNote: string;
      wakeKind: string;
      wakeReason: string;
      floor: number;
      funnelBeforeTick: string;
      hasBigPizzaDepth: boolean;
      hasLandedL0: boolean;
      hasAntiRewindFocusHint: boolean;
      promptHash: string;
      userPromptChars: number;
    }>;
  };
  recentRuns: Phase2RunSummaryItem[];
}

export interface Phase2Exp1TurnRecord {
  turnIndex: number;
  floor: number;
  segment: "pre_wakeup_real" | "counterfactual_post_wakeup" | "skipped";
  status: string;
  actualNetworkDispatches: number;
  actualModel: string;
  modelConsistency: string;
  finishReason: string;
  funnelBefore: string;
  funnelAfter: string;
  error?: string;
  wakeupDecision: { shouldWake: boolean; kind: string; reason: string } | null;
  d0After: {
    stageMode: string;
    effectivePressure: string;
    selectedSparkIds: string[];
    d0Chars: number;
    d0Text: string;
  } | null;
  conditionalFieldAudit: {
    promptMounted: {
      playerStanceMounted: boolean;
      d0PressureMounted: boolean;
      funnelMode: string;
    };
    rawModelFields: {
      hasPlayerStance: boolean;
      rawPlayerStance: unknown;
      hasD0Pressure: boolean;
      rawD0Pressure: unknown;
      rawNextStageMode: unknown;
    };
    validatedFields: {
      playerStance?: string;
      d0Pressure?: string;
      nextStageMode?: string;
      d0PickIds: string[];
      sceneShifted: boolean;
      sanitizationNotes: string[];
    };
    tsSettlement: {
      nextStageModeAfter: string;
      nextD0PickIdsAfter: string[];
      lastPartnerWakeDecisionBefore: string;
      lastPartnerWakeDecisionAfter: string;
      softHeldByCooldownObserved: boolean;
    };
  } | null;
  brainTickPromptSnapshot: {
    chainId: string;
    turnIndex: number;
    floor: number;
    captureReason: string;
    wakeKind: string;
    wakeReason: string;
    funnelAfter: string;
    hasBigPizzaDepth: boolean;
    hasLandedL0: boolean;
    hasAntiRewindFocusHint: boolean;
  } | null;
}

export interface Phase2Exp1RunRecord {
  runId: string;
  kind: "phase2_exp1_sync";
  createdAt: string;
  status: string;
  stopReason?: string;
  maxCalls: number;
  stopOnBrainWakeup: boolean;
  continueAfterWakeup: boolean;
  rolePreflight: Batch0RolePreflight;
  chains: Array<{
    chainId: string;
    title: string;
    stateOrigin: string;
    initialFunnelMode: string;
    stoppedOnWakeup: boolean;
    stopWakeupFloor: number | null;
    stopWakeupKind: string | null;
    turns: Phase2Exp1TurnRecord[];
  }>;
  metrics: {
    totalPlannedTurns: number;
    actualHttpDispatches: number;
    skippedWakeupTurns: number;
    knownEstCostUsd: number;
    costAllKnown: boolean;
    preWakeupReal: {
      executedTurns: number;
      okTurns: number;
      failedTurns: number;
      wakeupCount: number;
      softHeldByCooldownCount: number;
      playerStanceMountedTurns: number;
      playerStanceReturnedTurns: number;
      d0PressureMountedTurns: number;
      d0PressureReturnedTurns: number;
    };
    counterfactualPostWakeup: {
      executedTurns: number;
      okTurns: number;
      failedTurns: number;
      wakeupCount: number;
      softHeldByCooldownCount: number;
      playerStanceMountedTurns: number;
      playerStanceReturnedTurns: number;
      d0PressureMountedTurns: number;
      d0PressureReturnedTurns: number;
    };
  };
}

export interface Phase2Exp2RunRecord {
  runId: string;
  kind: "phase2_exp2_brain";
  createdAt: string;
  status: string;
  stopReason?: string;
  hardMaxCalls: number;
  maxCalls: number;
  rolePreflight: Batch0RolePreflight;
  pairedPromptDiff: Phase2PromptLineDiff | null;
  cases: Array<{
    caseId: string;
    title: string;
    origin: string;
    originNote: string;
    wakeKind: string;
    wakeReason: string;
    funnelBeforeTick: string;
    hasBigPizzaDepth: boolean;
    hasLandedL0: boolean;
    hasAntiRewindFocusHint: boolean;
    status: string;
    actualModel: string;
    finishReason: string;
    durationMs: number;
    cleanText: string;
    error?: string;
    objectiveChecks: {
      parseOk: boolean;
      mergeAccepted: boolean;
      mergeReason?: string;
      sparkCount: number;
      safeExitCount: number;
      rawCandidateCount?: number;
      parsedNewSparkCount?: number;
      mergedNewSparkCount?: number;
      historicalRetainedCount?: number;
      currentAvailablePlotSparkCount?: number;
      traceSparkCount?: number;
      safeExitSparkCount?: number;
      parseDiagnostics?: {
        rawCandidateCount: number;
        parsedPlotSparkCount: number;
        explicitEmptyBox: boolean;
        droppedCandidates: Array<{
          candidateIndex: number;
          marker: string;
          reason: string;
          rawPreview: string;
        }>;
        invalidPrereqs: Array<{
          candidateIndex: number;
          marker: string;
          rawPrereq: string;
          cardKept: boolean;
        }>;
        hasPartialLoss: boolean;
        warnings: string[];
      };
      focusTags: string[];
      defaultD0StageMode?: string;
      defaultD0SelectedIds: string[];
      defaultD0Chars: number;
      defaultD0Preview: string;
    };
  }>;
  metrics: {
    totalSelectedCases: number;
    okCases: number;
    failedCases: number;
    actualHttpDispatches: number;
    knownEstCostUsd: number;
    costAllKnown: boolean;
  };
}

export async function fetchPhase2Catalog(
  accessToken?: string
): Promise<{ ok: boolean; catalog: Phase2Catalog }> {
  return fetchJson("/api/eval/phase2/catalog", { method: "GET", accessToken });
}

export async function runPhase2Exp0Offline(
  accessToken?: string
): Promise<{ ok: boolean; report: Phase2Exp0Report; filename: string; markdown: string }> {
  return fetchJson("/api/eval/phase2/exp0/run", {
    method: "POST",
    body: JSON.stringify({}),
    accessToken,
  });
}

export async function runPhase2Exp1Sync(
  payload: {
    chainIds?: string[];
    expectedSyncModel?: string;
    maxCalls?: number;
    maxBudgetUsd?: number;
    stopOnBrainWakeup?: boolean;
    continueAfterWakeup?: boolean;
    simulateD0Exposure?: boolean;
  },
  accessToken?: string
): Promise<{ ok: boolean; run: Phase2Exp1RunRecord }> {
  return fetchJson("/api/eval/phase2/exp1/run", {
    method: "POST",
    body: JSON.stringify(payload),
    accessToken,
  });
}

export async function runPhase2Exp2Brain(
  payload: {
    caseIds?: string[];
    exp1Snapshots?: Array<{ exp1RunId: string; chainId: string; turnIndex: number }>;
    expectedBrainModel?: string;
    maxCalls?: number;
    maxBudgetUsd?: number;
  },
  accessToken?: string
): Promise<{ ok: boolean; run: Phase2Exp2RunRecord }> {
  return fetchJson("/api/eval/phase2/exp2/run", {
    method: "POST",
    body: JSON.stringify(payload),
    accessToken,
  });
}

export async function fetchPhase2RunDetail(
  runId: string,
  accessToken?: string
): Promise<{ ok: boolean; run: Phase2Exp1RunRecord | Phase2Exp2RunRecord }> {
  return fetchJson(`/api/eval/phase2/runs/${encodeURIComponent(runId)}`, {
    method: "GET",
    accessToken,
  });
}

export async function exportPhase2RunArtifact(
  runId: string,
  kind: "report_md" | "raw_json",
  accessToken?: string
): Promise<{ ok: boolean; filename: string; mimeType: string; content: string }> {
  return fetchJson(`/api/eval/phase2/runs/${encodeURIComponent(runId)}/export`, {
    method: "POST",
    body: JSON.stringify({ kind }),
    accessToken,
  });
}

// ---------------------------------------------------------------------------
// V5.3.4 Prose Eval (R05 Frozen Pilot + R06 Validation Suite)
// ---------------------------------------------------------------------------

export type PilotArmId =
  | "A"
  | "B"
  | "C"
  | "D"
  | "E_q"
  | "E_s"
  | "F"
  | "P0"
  | "P0_no_stance"
  | "P1"
  | "P2"
  | "P3"
  | "V0"
  | "V3";
export type PilotSuiteId = "R05" | "R06" | "R07" | "R08";
export type PilotScenarioId =
  | "PILOT_S1_DAILY"
  | "PILOT_S2_PIVOT"
  | "R06_S1A_BEFORE"
  | "R06_S1B_AFTER"
  | "R06_S2_INTIMACY"
  | "R06_S3_CAUSAL_GROUP"
  | "R06_S4_LONG_CONTEXT"
  | "R07_Q1_QUIET_REST"
  | "R07_Q2_ACTIVE_ALBUM"
  | "R07_M_MULTI_GAME"
  | "R07_T_STANCE_PIVOT"
  | "R07_G_GROWTH_DAILY"
  | "R08_T_CONTINUE"
  | "R08_T_PIVOT";
export type PilotShortCode =
  | "S1"
  | "S2"
  | "R06_S1A"
  | "R06_S1B"
  | "R06_S2"
  | "R06_S3"
  | "R06_S4"
  | "R07_Q1"
  | "R07_Q2"
  | "R07_M"
  | "R07_T"
  | "R07_G"
  | "R08_A"
  | "R08_B";
export type PilotPackId =
  | "pilot_all_14"
  | "pilot_s1_7"
  | "pilot_s2_7"
  | "r06_slice_a_18"
  | "r06_slice_b_16"
  | "r06_slice_c_12"
  | "r07_all_21"
  | "r07_q_pair_8"
  | "r07_m_4"
  | "r07_t_5"
  | "r07_g_4"
  | "r08_option3_4"
  | "custom";
export type PilotCachePolicy = "reuse_cached_ok" | "force_resample";
export type PilotExportFormat = "report_md" | "blind_packet_md" | "reveal_key_json" | "raw_json";

export interface PilotPlanEntry {
  scenarioId: PilotScenarioId;
  arms: PilotArmId[];
  samplesPerCell: number;
}

export interface PilotScenarioContextStats {
  rawDialogueTurns: number;
  rawMessageCount?: number;
  dialogueExchangeCount?: number;
  rawDialogueChars: number;
  sharedPromptChars: number;
  estimatedPromptTokens: number;
  contextWindowOccupancy: {
    window32kPct: number;
    window128kPct: number;
    window200kPct: number;
    window1mPct: number;
  };
  scaleHonestyNote?: string;
  attentionCompetitionNote: string;
}

export interface PilotRolePreflightSummary {
  role: "prose" | "brain" | "sync" | "judge";
  provider: "openai" | "gemini" | "anthropic";
  effectiveModel: string;
  endpointRedacted: string;
  reusedBrain: boolean;
  reuseBrainGuardBlocked: boolean;
  reuseBrainGuardError?: string;
  temperature: number;
  maxTokens: number;
  maxTokensLabel: string;
  timeoutMs: number;
  useArmor: boolean;
  allowAuthlessLocal: boolean;
  hasApiKey: boolean;
  inputUsdPer1M: number | null;
  outputUsdPer1M: number | null;
  pricingConfigured: boolean;
  ready: boolean;
  readyError?: string;
  expectedModel?: string;
  expectedModelMatches: boolean;
  expectedModelError?: string;
}

export interface PilotRunIndexEntry {
  runId: string;
  pack: PilotPackId;
  packLabel: string;
  suite?: PilotSuiteId | "MIXED";
  samplesPerCell?: number;
  createdAt: string;
  updatedAt: string;
  status: "running" | "completed" | "stopped" | "failed_preflight" | "partial";
  effectiveModel: string;
  reusedBrain: boolean;
  okUnits: number;
  failedUnits: number;
  incompleteUnits: number;
  modelMismatchUnits: number;
  totalUnits: number;
  actualHttpDispatches: number;
  cacheHits: number;
}

export interface PilotArmDiffRecord {
  fromArm: PilotArmId;
  toArm: PilotArmId;
  summary: string;
  removedElements: string[];
  addedElements: string[];
  unchangedElements: string[];
}

export interface PilotEffectiveBudget {
  globalMaxCallsPerRun: number;
  globalMaxBudgetUsd: number;
  requestedMaxCalls?: number;
  requestedMaxBudgetUsd?: number;
  effectiveMaxCalls: number;
  effectiveMaxBudgetUsd: number;
  maxCallsSource: "global_config" | "per_run_lower_cap" | "global_ceiling_clamped";
  maxBudgetUsdSource: "global_config" | "per_run_lower_cap" | "global_ceiling_clamped";
}

export interface PilotAlternativePlayerInput {
  inputId: string;
  directionKind:
    | "continue_topic"
    | "shift_focus"
    | "refuse_or_exit"
    | "creative_unexpected";
  directionLabel: string;
  text: string;
  offlineAntiPeekingAssessment: string;
}

export interface PilotCharacterUnderstandingProvenance {
  itemId: string;
  dimension: string;
  epistemicTier?: "confirmed_fact_or_pattern" | "reasonable_inference" | "explicit_unknown";
  claimSummary: string;
  supportingEvidence: string;
  semanticDeltaOverRecentTurns: string;
  preTurnTimeLagCheck: string;
}

export interface PilotArmProvenanceRecord {
  originKind: "production_baseline" | "production_ablation" | "manual_controlled_construct";
  label: string;
  note: string;
}

export interface PilotR07OfflineSelfAudit {
  ok: boolean;
  totalCells: number;
  datasetFingerprint: string;
  checks: Array<{ id: string; label: string; passed: boolean; detail: string }>;
}

export interface PilotScenarioCatalogItem {
  scenarioId: PilotScenarioId;
  shortCode: PilotShortCode;
  suite: PilotSuiteId;
  supportedArms: PilotArmId[];
  recommendedArms: PilotArmId[];
  rawLongHistoryMode?: boolean;
  contextStats?: PilotScenarioContextStats;
  armProvenanceMap?: Partial<Record<PilotArmId, PilotArmProvenanceRecord>>;
  r07Metadata?: {
    scenarioGroup: "Q1" | "Q2" | "M" | "T" | "G";
    applicableRubricDimensions: string[];
    notApplicableRubricDimensions: string[];
    ablationRemovedElement?: string;
  };
  title: string;
  researchGoal: string;
  baseFloor: number;
  neutralSceneTitle: string;
  neutralGenre: string;
  presentCharacters: string[];
  latestPlayerInput: { floor: number; label: string; text: string };
  alternativePlayerInputs?: PilotAlternativePlayerInput[];
  frozenV533ArmBSha256: string;
  frozenV533SourceBundlePath?: string;
  frozenV533SourceBundleSha256?: string;
  baselineFixtureInputSha256?: string;
  frozenV533ArmBOriginNote: string;
  armCSha256?: string;
  armCMatchesActualWpA?: boolean;
  armDiffs: PilotArmDiffRecord[];
  characterUnderstandingProvenance: PilotCharacterUnderstandingProvenance[];
  armPreviews: Array<{
    arm: PilotArmId;
    armLabel: string;
    cellId: string;
    guidanceChars: number;
    guidanceBlock: string;
    systemPrompt?: string;
    userPrompt?: string;
    sharedPromptHash: string;
    fullPromptHash: string;
    provenance?: PilotArmProvenanceRecord;
  }>;
}

export interface PilotPackCatalogItem {
  pack: Exclude<PilotPackId, "custom">;
  suite: PilotSuiteId;
  label: string;
  description?: string;
  unitCount: number;
  entries?: PilotPlanEntry[];
}

export interface PilotCatalogResponse {
  schema: "nde.v534.prose_pilot.catalog.v1";
  datasetFingerprint: string;
  r06DatasetFingerprint?: string;
  r07DatasetFingerprint?: string;
  r07OfflineSelfAudit?: PilotR07OfflineSelfAudit;
  r08DatasetFingerprint?: string;
  r08OfflineSelfAudit?: PilotR07OfflineSelfAudit;
  totalCallsFullPack: number;
  arms: Array<{ arm: PilotArmId; label: string }>;
  packs: PilotPackCatalogItem[];
  prosePreflight: PilotRolePreflightSummary;
  roleFingerprint: RoleModelFingerprint;
  effectiveBudget?: PilotEffectiveBudget;
  cachedOkByScenario: Record<string, number>;
  cachedRepeatCountsByScenario?: Record<string, { r1: number; r2: number; r3: number }>;
  cachedOkTotal: number;
  scenarios: PilotScenarioCatalogItem[];
  recentRuns: PilotRunIndexEntry[];
}

export type PilotCatalog = PilotCatalogResponse;

export interface PilotPreflightPreview {
  pack: PilotPackId;
  packLabel: string;
  suite: PilotSuiteId | "MIXED";
  samplesPerCell: number;
  selectedScenarioIds: PilotScenarioId[];
  selectedArms: PilotArmId[];
  planEntries: PilotPlanEntry[];
  invalidPlanErrors: string[];
  blockedByInvalidPlan: boolean;
  cachePolicy: PilotCachePolicy;
  totalUnits: number;
  cachedUnits: number;
  plannedLiveHttpCalls: number;
  brainCalls: 0;
  syncCalls: 0;
  judgeCalls: 0;
  budget: PilotEffectiveBudget;
  effectiveMaxCalls: number;
  effectiveMaxBudgetUsd: number;
  invalidBudgetErrors: string[];
  blockedByInvalidBudget: boolean;
  pricingKnown: boolean;
  costEstimable: boolean;
  estimatedMinPromptCostUsd: number | null;
  estimatedPlannedCostUsd: number | null;
  estimatedExecutableCostUsd: number | null;
  estimatedMaxGuaranteedTotalCostUsd: number | null;
  costUpperBoundGuaranteed: boolean;
  costProtectionNote: string;
  expectedExecutableLiveCalls: number;
  expectedSkippedBudgetUnits: number;
  callsBudgetInsufficient: boolean;
  usdBudgetInsufficient: boolean;
  budgetWarnings: string[];
  preflight: PilotRolePreflightSummary;
  roleFingerprint: RoleModelFingerprint;
}

export interface PilotCellResult {
  cellId: string;
  baseCellId?: string;
  sampleIndex?: number;
  scenarioId: PilotScenarioId;
  shortCode: PilotShortCode;
  suite?: PilotSuiteId;
  scenarioTitle: string;
  neutralSceneTitle: string;
  arm: PilotArmId;
  armLabel: string;
  status: "ok" | "incomplete" | "model_mismatch" | "failed" | "skipped_budget" | "aborted";
  fromCache: boolean;
  cacheKey: string;
  duplicateOfCellId?: string;
  actualNetworkDispatches: number;
  blockedAutoRetry: boolean;
  blockedRedirect: boolean;
  blockedPreFlight: boolean;
  httpStatus: number | null;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  modelConsistency: "matched" | "mismatch" | "unknown";
  modelConsistencyNote?: string;
  finishReason: string;
  truncated: boolean;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  proseText: string;
  proseChars: number;
  thinkingText: string;
  error?: string;
  errorKind?: string;
  guidanceChars: number;
  sharedPromptHash: string;
  fullPromptHash: string;
  systemPrompt: string;
  userPrompt: string;
  guidanceBlock: string;
  createdAt: string;
}

export interface PilotRunRecord {
  runId: string;
  schema: "nde.v534.prose_pilot.v1";
  pack: PilotPackId;
  packLabel: string;
  suite?: PilotSuiteId | "MIXED";
  samplesPerCell?: number;
  selectedScenarioIds?: PilotScenarioId[];
  selectedArms?: PilotArmId[];
  planEntries?: PilotPlanEntry[];
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  status: "running" | "completed" | "stopped" | "failed_preflight" | "partial";
  stopReason?: string;
  cachePolicy: PilotCachePolicy;
  maxCalls: number;
  maxBudgetUsd: number;
  effectiveBudget?: PilotEffectiveBudget;
  budgetWarnings?: string[];
  duplicateProseWarnings?: string[];
  expectedModel?: string;
  confirmReuseBrain: boolean;
  datasetFingerprint: string;
  r06DatasetFingerprint?: string;
  r07DatasetFingerprint?: string;
  r08DatasetFingerprint?: string;
  modelFingerprintHash: string;
  rolePreflight: PilotRolePreflightSummary;
  roleFingerprint: RoleModelFingerprint;
  blindSeed: string;
  cells: PilotCellResult[];
  metrics: {
    totalUnits: number;
    completedUnits: number;
    okUnits: number;
    newIndependentOkUnits?: number;
    incompleteUnits: number;
    modelMismatchUnits: number;
    failedUnits: number;
    skippedBudgetUnits: number;
    abortedUnits: number;
    cacheHits: number;
    actualHttpDispatches: number;
    proseHttpDispatches: number;
    brainHttpDispatches: 0;
    syncHttpDispatches: 0;
    judgeHttpDispatches: 0;
    totalPromptTokens: number;
    totalCompletionTokens: number;
    knownCostUsd: number;
    unknownCostDispatches: number;
    estCostUsd: number | null;
    costKnown: boolean;
    totalDurationMs: number;
  };
}

export interface PilotPlanRequestPayload {
  pack?: PilotPackId;
  scenarioIds?: PilotScenarioId[];
  arms?: PilotArmId[];
  samplesPerCell?: number;
  entries?: PilotPlanEntry[];
  cachePolicy?: PilotCachePolicy;
  expectedModel?: string;
  confirmReuseBrain?: boolean;
  maxCalls?: number;
  maxBudgetUsd?: number;
}

export async function fetchPilotCatalog(
  accessToken?: string
): Promise<{ ok: boolean; catalog: PilotCatalogResponse; activeRunId: string | null }> {
  return fetchJson("/api/eval/pilot/catalog", {
    method: "GET",
    accessToken,
  });
}

export async function previewPilotPlan(
  payload: PilotPlanRequestPayload,
  accessToken?: string
): Promise<{ ok: boolean; preview: PilotPreflightPreview }> {
  return fetchJson("/api/eval/pilot/preflight", {
    method: "POST",
    body: JSON.stringify(payload),
    accessToken,
  });
}

export async function startPilotRun(
  payload: PilotPlanRequestPayload & {
    pack: PilotPackId;
    cachePolicy: PilotCachePolicy;
    blindSeed?: string;
  },
  accessToken?: string
): Promise<{ ok: boolean; run: PilotRunRecord }> {
  return fetchJson("/api/eval/pilot/run", {
    method: "POST",
    body: JSON.stringify(payload),
    accessToken,
  });
}

export async function stopPilotRun(
  accessToken?: string
): Promise<{ ok: boolean; stopped: boolean; runId?: string }> {
  return fetchJson("/api/eval/pilot/stop", {
    method: "POST",
    body: JSON.stringify({}),
    accessToken,
  });
}

export async function fetchPilotRunDetail(
  runId: string,
  accessToken?: string
): Promise<{ ok: boolean; run: PilotRunRecord; active: boolean }> {
  return fetchJson(`/api/eval/pilot/runs/${encodeURIComponent(runId)}`, {
    method: "GET",
    accessToken,
  });
}

export async function exportPilotArtifact(
  runId: string,
  format: PilotExportFormat,
  accessToken?: string
): Promise<{ ok: boolean; filename: string; mimeType: string; content: string }> {
  return fetchJson(`/api/eval/pilot/runs/${encodeURIComponent(runId)}/export`, {
    method: "POST",
    body: JSON.stringify({ format }),
    accessToken,
  });
}

// ---------------------------------------------------------------------------
// V5.3.4 Production-Side Character Understanding Minimal Prototype Client API
// ---------------------------------------------------------------------------

export type CuProtoSourceKind = SingleBrainSourceKind | "r04_real_archive";
export type CuProtoPresence = "onstage" | "remote" | "offstage" | "unknown";
export type CuProtoEntryKind =
  | "relationship_boundary"
  | "situational_stance"
  | "agenda_or_goal"
  | "unknown";
export type CuProtoStatus = "active" | "dormant" | "superseded";
export type CuProtoEvidenceStatus =
  | "grounded_floor"
  | "missing"
  | "future_floor_invalid"
  | "unverified_legacy";
export type CuProtoTrustTier =
  | "format_and_floor_checked"
  | "legacy_unverified"
  | "unverified_missing_evidence"
  | "invalid_future_evidence";
export type CuProtoOutputFormatClassification =
  | "new_cu_format"
  | "legacy_a04_compat"
  | "valid_empty"
  | "format_malformed";
export type CuProtoOriginAuthenticity =
  | "exact_r04_baseline"
  | "exact_r04_f100_input_current_sys"
  | "reconstructed_experiment"
  | "imported_snapshot";
export type CuProtoNonSpoilerGuardPolicy = "coexist_auditable" | "ablation_suppress_guard";
export type CuProtoExecutionMode =
  | "offline_r04_archive"
  | "offline_fixture_replay"
  | "live_single_call";

export interface CuProtoPromptLineDiffItem {
  op: "insert" | "delete";
  target: "system" | "user";
  lineNumber: number;
  text: string;
}

export interface CuProtoSlotReplacementAudit {
  ok: boolean;
  matchedCount: number;
  fallbackUsed: boolean;
  residualProdContractCount: number;
  expContractCount: number;
  error?: string;
}

export interface CuProtoFutureContaminationAudit {
  passed: boolean;
  baseFloor: number;
  maxObservedFloor: number;
  violations: Array<{ location: string; floor: number; excerpt: string }>;
  falsePositiveAuditNote?: string;
}

export interface CuProtoR04BaselineVerification {
  archivePromptHash: string;
  rebuiltPromptHash: string;
  systemPromptExactMatch: boolean;
  userPromptExactMatch: boolean;
  note: string;
}

export interface CuProtoPromptComparison {
  productionSystemPrompt: string;
  productionUserPrompt: string;
  experimentalSystemPrompt: string;
  experimentalUserPrompt: string;
  systemDeltaChars: number;
  userDeltaChars: number;
  estAddedTokens: number;
  diffItems: CuProtoPromptLineDiffItem[];
  slotReplacementAudit: CuProtoSlotReplacementAudit;
  futureContaminationAudit: CuProtoFutureContaminationAudit;
  antiCheatCheck: {
    passed: boolean;
    notes: string[];
  };
}

export interface CuProtoUnderstandingEntry {
  id: string;
  subject: string;
  presence: CuProtoPresence;
  remoteChannelLive: boolean;
  entryKind: CuProtoEntryKind;
  understanding: string;
  evidence: string;
  evidenceStatus: CuProtoEvidenceStatus;
  evidenceFloors: number[];
  trustTier: CuProtoTrustTier;
  updatedFloor: number;
  status: CuProtoStatus;
  sourceChannel: "cu_tag" | "legacy_a04_relation_note";
  onstageMuted: boolean;
  supersededReason?: string;
}

export interface CuProtoBackstageZone4Item {
  subject: string;
  rawLine: string;
  containsPrivateMarkers: boolean;
}

export interface CuProtoSafetyAuditIssue {
  severity: "block" | "warn";
  code: string;
  detail: string;
}

export interface CuProtoEntryAuditResult {
  entryId: string;
  subject: string;
  sourceChannel: "cu_tag" | "legacy_a04_relation_note";
  presence: CuProtoPresence;
  remoteChannelLive: boolean;
  entryKind: CuProtoEntryKind;
  evidenceStatus: CuProtoEvidenceStatus;
  trustTier: CuProtoTrustTier;
  safeProjectionText: string;
  passedFirewall: boolean;
  projectionEligible: boolean;
  issues: CuProtoSafetyAuditIssue[];
  auditDisclaimer: string;
}

export interface CuProtoProjectionDecision {
  entryId: string;
  subject: string;
  presence: CuProtoPresence;
  entryKind: CuProtoEntryKind;
  trustTier: CuProtoTrustTier;
  status: CuProtoStatus;
  projected: boolean;
  reasonCode: string;
  reasonText: string;
  projectedLine: string;
}

export interface CuProtoInputConductionScope {
  rawNaturalInputSignal: "explicit_director_note" | "strong_action_override" | "none";
  automaticConductionActive: boolean;
  externalSimulatedFlagsUsed: string[];
  honestyNote: string;
}

export interface CuProtoD0Comparison {
  branchLabel: string;
  playerInput: string;
  simulatedFlags: {
    staleOnstageDirection: boolean;
    stageModeOverride?: "auto" | "climax_blank" | "decelerate_a" | "decelerate_c";
    playerWithdrawing?: boolean;
    mutedSubjects?: string[];
    nonSpoilerGuardPolicy: CuProtoNonSpoilerGuardPolicy;
  };
  inputConductionScope: CuProtoInputConductionScope;
  productionD0: SingleBrainD0Preview;
  experimentalD0Text: string;
  experimentalProjectedBlock: string;
  nonSpoilerGuardDisposition:
    | "coexist_auditable_kept"
    | "ablation_suppressed_explicit"
    | "absent_in_prod";
  guardPolicyNote: string;
  concisenessWarning: string | null;
  decisions: CuProtoProjectionDecision[];
  d0CharDelta: number;
  d0EstTokenDelta: number;
  experimentalD0SpoilerCheck: {
    passed: boolean;
    detail: string;
  };
  downstreamUsable?: boolean;
  experimentalBlockBlockedByFinalSafety?: boolean;
}

export interface CuProtoLifecycleCheckItem {
  id: string;
  title: string;
  passed: boolean;
  summary: string;
  details: string[];
}

export interface CuProtoFormatClassificationSummary {
  classification: CuProtoOutputFormatClassification;
  newCuTagCount: number;
  retireTagCount: number;
  legacyA04NoteCount: number;
  malformedCuLines: string[];
  summary: string;
}

export interface CuProtoCatalogSource {
  sourceKind: CuProtoSourceKind;
  sourceId: string;
  title: string;
  genre: string;
  recommendedMode: "init" | "tick";
  baseFloor: number;
  originAuthenticity: CuProtoOriginAuthenticity;
  hasOfflineReplay: boolean;
  offlineReplayNote: string;
  estProdPromptTokens: number;
  estExpAddedTokens: number;
}

export interface CuProtoRunIndexEntry {
  runId: string;
  createdAt: string;
  executionMode: CuProtoExecutionMode;
  originAuthenticity: CuProtoOriginAuthenticity;
  outputFormatClassification: CuProtoOutputFormatClassification;
  sourceKind: CuProtoSourceKind;
  sourceId: string;
  title: string;
  baseFloor: number;
  commitStatus: SingleBrainCommitStatus;
  extractedCount: number;
  projectedDefaultCount: number;
  lifecyclePassed: number;
  lifecycleTotal: number;
  actualNetworkDispatches: number;
}

export interface CuProtoRunRecord {
  runId: string;
  createdAt: string;
  executionMode: CuProtoExecutionMode;
  originAuthenticity: CuProtoOriginAuthenticity;
  r04BaselineVerification?: CuProtoR04BaselineVerification;
  routeId: "route_b_a04_safe_projection";
  routeLabel: string;
  sourceKind: CuProtoSourceKind;
  sourceId: string;
  title: string;
  genre: string;
  mode: "init" | "tick";
  baseFloor: number;
  wakeReason: string;
  commitStatus: SingleBrainCommitStatus;
  errorReason?: string;
  callStats: {
    actualNetworkDispatches: number;
    maxAllowedDispatches: number;
    blockedAutoRetry: boolean;
    blockedRedirect: boolean;
    requestedModel: string;
    actualModel: string;
    durationMs: number;
    promptTokens: number;
    completionTokens: number;
    estCostUsd: number | null;
    costKnown: boolean;
  };
  promptComparison: CuProtoPromptComparison;
  futureContaminationAudit: CuProtoFutureContaminationAudit;
  outputFormatSummary: CuProtoFormatClassificationSummary;
  rawOutput: {
    rawText: string;
    thinking: string;
  };
  backstageZone4Audit: CuProtoBackstageZone4Item[];
  extractedEntries: CuProtoUnderstandingEntry[];
  entryAudits: CuProtoEntryAuditResult[];
  defaultComparison: CuProtoD0Comparison | null;
  branchComparisons: CuProtoD0Comparison[];
  lifecycleChecks: CuProtoLifecycleCheckItem[];
}

export async function fetchCuProtoSources(
  accessToken?: string
): Promise<{ ok: boolean; sources: CuProtoCatalogSource[] }> {
  return fetchJson("/api/eval/cu-proto/sources", { method: "GET", accessToken });
}

export async function fetchCuProtoPromptDiff(
  params: {
    sourceKind: CuProtoSourceKind;
    sourceId: string;
    modeOverride?: "init" | "tick";
    wakeReasonOverride?: string;
  },
  accessToken?: string
): Promise<{
  ok: boolean;
  sourceId: string;
  title: string;
  mode: "init" | "tick";
  baseFloor: number;
  originAuthenticity: CuProtoOriginAuthenticity;
  r04BaselineVerification?: CuProtoR04BaselineVerification;
  promptComparison: CuProtoPromptComparison;
}> {
  return fetchJson("/api/eval/cu-proto/prompt-diff", {
    method: "POST",
    body: JSON.stringify(params),
    accessToken,
  });
}

export async function runCuProtoOfflineReplayApi(
  params: {
    sourceKind: CuProtoSourceKind;
    sourceId: string;
    modeOverride?: "init" | "tick";
    wakeReasonOverride?: string;
    customRawText?: string;
  },
  accessToken?: string
): Promise<{ ok: boolean; record: CuProtoRunRecord }> {
  return fetchJson("/api/eval/cu-proto/offline-replay", {
    method: "POST",
    body: JSON.stringify(params),
    accessToken,
  });
}

export async function runCuProtoLiveSingleCallApi(
  params: {
    sourceKind: CuProtoSourceKind;
    sourceId: string;
    modeOverride?: "init" | "tick";
    wakeReasonOverride?: string;
  },
  accessToken?: string
): Promise<{ ok: boolean; record: CuProtoRunRecord }> {
  return fetchJson("/api/eval/cu-proto/live-run", {
    method: "POST",
    body: JSON.stringify(params),
    accessToken,
  });
}

export async function fetchCuProtoRuns(
  accessToken?: string
): Promise<{ ok: boolean; runs: CuProtoRunIndexEntry[] }> {
  return fetchJson("/api/eval/cu-proto/runs", { method: "GET", accessToken });
}

export async function fetchCuProtoRunDetail(
  runId: string,
  accessToken?: string
): Promise<{ ok: boolean; record: CuProtoRunRecord }> {
  return fetchJson(`/api/eval/cu-proto/runs/${encodeURIComponent(runId)}`, {
    method: "GET",
    accessToken,
  });
}

export async function previewCuProtoCustomBranchApi(
  runId: string,
  params: {
    branchLabel?: string;
    playerInput: string;
    staleOnstageDirection?: boolean;
    stageModeOverride?: "auto" | "climax_blank" | "decelerate_a" | "decelerate_c";
    playerWithdrawing?: boolean;
    mutedSubjects?: string[];
    nonSpoilerGuardPolicy?: CuProtoNonSpoilerGuardPolicy;
  },
  accessToken?: string
): Promise<{ ok: boolean; comparison: CuProtoD0Comparison }> {
  return fetchJson(`/api/eval/cu-proto/runs/${encodeURIComponent(runId)}/preview-branch`, {
    method: "POST",
    body: JSON.stringify(params),
    accessToken,
  });
}
