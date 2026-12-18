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

export interface EvalServerRuntimeInfo {
  isLocalRequest: boolean;
  port: number;
  host: string;
  bindHost?: string;
  accessTokenRequired: boolean;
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

export async function runSingleBrainLiveSimulation(
  params: {
    sourceKind: SingleBrainSourceKind;
    sourceId: string;
    modeOverride?: "init" | "tick";
    wakeReasonOverride?: string;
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

