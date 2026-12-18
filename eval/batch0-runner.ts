import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { compileAdvisoryCompass } from "../nde-v5/firewall.ts";
import { validateAndSanitizeSyncResult } from "../nde-v5/llm.ts";
import { buildSyncPrompt } from "../nde-v5/prompts.ts";
import {
  applySyncResult,
  clonePlain,
  createDefaultApiSettings,
  evaluateBrainWakeup,
  incrementShownSparks,
  type BrainWakeupDecision,
} from "../nde-v5/state.ts";
import type {
  HarvestedContext,
  NdeV5State,
  SyncCheckResult,
} from "../nde-v5/types.ts";
import {
  BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT,
  buildBatch0FrozenBaselineManifest,
  buildBatch0ProseUserPrompt,
  formatBatch0SharedContextBlock,
  getBatch0ProseCases,
  getBatch0SmallPizzaConfig,
  getBatch0SyncReplayChains,
  loadFrozenBatch0BaselineManifest,
  type Batch0ArmId,
  type Batch0EffectiveRuntimeOptions,
  type Batch0FrozenBaselineManifest,
  type Batch0InputKind,
  type Batch0ProseCaseSpec,
  type Batch0SharedPublicContext,
  type Batch0SyncStateOrigin,
} from "./batch0-datasets.ts";
import {
  buildModelFingerprint,
  collectConfigSecrets,
  computeCodeFingerprint,
  getEvalLocalDir,
  loadEvalConfig,
  redactSecrets,
  resolveEffectiveRoleConfig,
  type EvalCodeFingerprint,
  type EvalWorkbenchStoredConfig,
  type RoleModelFingerprint,
} from "./config-store.ts";
import {
  executeStrictSingleDispatch,
  inspectRolePreflight,
  isTruncatedFinishReason,
  type ActualModelConsistencyStatus,
  type RolePreflightSummary,
} from "./strict-transport.ts";

export type Batch0ProsePackId = "prose_pivot_12" | "prose_followup_12" | "prose_full_24";
export type Batch0PlanPackId = Batch0ProsePackId | "sync_replay" | "small_pizza_step";
export type Batch0CachePolicy = "reuse_cached_ok" | "force_resample";

export const SAFE_BATCH0_ID_RE = /^[A-Za-z0-9_-]{3,80}$/;

function assertSafeBatch0Id(id: string, label: string): string {
  const clean = String(id || "").trim();
  if (!SAFE_BATCH0_ID_RE.test(clean)) {
    throw new Error(`无效的 ${label}：${clean.slice(0, 40)}`);
  }
  return clean;
}

function assertInsideDir(baseDir: string, targetPath: string): string {
  const resolvedBase = resolve(baseDir);
  const resolvedTarget = resolve(targetPath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + sep)) {
    throw new Error("检测到非法路径访问，已拦截。");
  }
  return resolvedTarget;
}

function getBatch0Dir(rootDir?: string): string {
  return join(getEvalLocalDir(rootDir), "batch0");
}

function getBatch0CacheDir(rootDir?: string): string {
  return join(getBatch0Dir(rootDir), "cache");
}

function getBatch0RunsDir(rootDir?: string): string {
  return join(getBatch0Dir(rootDir), "runs");
}

function getBatch0IndexPath(rootDir?: string): string {
  return join(getBatch0Dir(rootDir), "index.json");
}

function getBatch0PizzaDir(rootDir?: string): string {
  return join(getBatch0Dir(rootDir), "pizza-sessions");
}

function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

function makeBatch0Id(prefix: string): string {
  const d = new Date();
  const stamp = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
    String(d.getHours()).padStart(2, "0"),
    String(d.getMinutes()).padStart(2, "0"),
    String(d.getSeconds()).padStart(2, "0"),
  ].join("");
  const rand = randomBytes(2).toString("hex");
  return `${prefix}_${stamp}_${rand}`;
}

// ---------------------------------------------------------------------------
// Unified Execution Budget Resolution
// ---------------------------------------------------------------------------

export interface Batch0ExecutionBudget {
  maxCalls: number;
  maxCallsSource: "inherited" | "overridden";
  inheritedMaxCallsPerRun: number;
  maxBudgetUsd: number;
  maxBudgetUsdSource: "inherited" | "overridden";
  inheritedMaxBudgetUsd: number;
}

export function resolveBatch0ExecutionBudget(
  cfg: EvalWorkbenchStoredConfig,
  packMaxCap: number,
  overrides?: { maxCalls?: number; maxBudgetUsd?: number }
): Batch0ExecutionBudget {
  const inheritedMaxCallsPerRun = Math.max(
    1,
    Math.round(Number(cfg.execution?.maxCallsPerRun) || packMaxCap)
  );
  const inheritedMaxBudgetUsd = Math.max(
    0.01,
    Number.isFinite(Number(cfg.execution?.maxBudgetUsd)) && Number(cfg.execution?.maxBudgetUsd) > 0
      ? Number(cfg.execution.maxBudgetUsd)
      : 5
  );

  const hasCallOverride =
    overrides?.maxCalls !== undefined &&
    Number.isFinite(Number(overrides.maxCalls)) &&
    Number(overrides.maxCalls) >= 1;
  const maxCalls = hasCallOverride
    ? Math.max(1, Math.min(packMaxCap, Math.round(Number(overrides!.maxCalls))))
    : Math.max(1, Math.min(packMaxCap, inheritedMaxCallsPerRun));

  const hasUsdOverride =
    overrides?.maxBudgetUsd !== undefined &&
    Number.isFinite(Number(overrides.maxBudgetUsd)) &&
    Number(overrides.maxBudgetUsd) > 0;
  const maxBudgetUsd = hasUsdOverride
    ? Math.max(0.001, Number(overrides!.maxBudgetUsd))
    : inheritedMaxBudgetUsd;

  return {
    maxCalls,
    maxCallsSource: hasCallOverride ? "overridden" : "inherited",
    inheritedMaxCallsPerRun,
    maxBudgetUsd,
    maxBudgetUsdSource: hasUsdOverride ? "overridden" : "inherited",
    inheritedMaxBudgetUsd,
  };
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Batch0ProseCellStatus =
  | "pending"
  | "running"
  | "ok"
  | "incomplete"
  | "model_mismatch"
  | "failed"
  | "skipped_budget"
  | "aborted";

export interface Batch0ProseCellResult {
  cellId: string;
  caseId: string;
  sourceId: string;
  title: string;
  inputId: string;
  inputKind: Batch0InputKind;
  inputLabel: string;
  inputText: string;
  arm: Batch0ArmId;
  status: Batch0ProseCellStatus;
  fromCache: boolean;
  actualNetworkDispatches: number;
  blockedAutoRetry: boolean;
  blockedRedirect: boolean;
  blockedPreFlight: boolean;
  httpStatus: number | null;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  modelConsistency: ActualModelConsistencyStatus;
  modelConsistencyNote?: string;
  finishReason: string;
  truncated: boolean;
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

export interface Batch0BlindGroup {
  groupId: string;
  caseId: string;
  sourceId: string;
  title: string;
  genre: string;
  charName: string;
  userName: string;
  baseFloor: number;
  inputId: string;
  inputKind: Batch0InputKind;
  inputLabel: string;
  inputText: string;
  sharedContext: Batch0SharedPublicContext;
  publicBackstory: string;
  recentPublicTurns: Array<{ floor: number; role: "user" | "assistant"; text: string }>;
  entries: Array<{
    blindLabel: string;
    arm: Batch0ArmId;
    cellId: string;
  }>;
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
  exposureMode: "no_fabricated_exposure" | "simulated_d0_exposure";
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
  blockedPreFlight: boolean;
  httpStatus: number | null;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  modelConsistency: ActualModelConsistencyStatus;
  modelConsistencyNote?: string;
  finishReason: string;
  truncated: boolean;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  rawText: string;
  cleanText: string;
  thinking: string;
  parsedSync: SyncCheckResult | null;
  validationError?: string;
  error?: string;
  errorKind?: string;
  funnelBefore: string;
  funnelAfter: string;
  sparksBeforeSummary: Array<{ id: string; status: string; focusTag?: string; shownCount?: number }>;
  sparksAfterSummary: Array<{ id: string; status: string; focusTag?: string; shownCount?: number }>;
  clocksBefore: Array<{ id: string; progress: number; maxSteps: number }>;
  clocksAfter: Array<{ id: string; progress: number; maxSteps: number }>;
  factsAdded: Array<{
    content: string;
    epistemic?: string;
    holders?: string[];
    involved?: string[];
  }>;
  wakeupDecision: BrainWakeupDecision | null;
  crossSceneNoImprovSeedObservation?: {
    triggered: boolean;
    funnelDroppedToSpread: boolean;
    improvSeedWasBlank: boolean;
    note: string;
  };
  systemPrompt: string;
  userPrompt: string;
}

export interface Batch0SyncReplayChainResult {
  chainId: string;
  title: string;
  category: "core_pack3" | "extra_research";
  stateOrigin: Batch0SyncStateOrigin;
  stateOriginNote: string;
  researchGoal: string;
  baseFloor: number;
  effectiveOptions: Batch0EffectiveRuntimeOptions;
  sampleFingerprint: string;
  stoppedOnWakeup: boolean;
  stopWakeupFloor: number | null;
  stopWakeupKind: string | null;
  stopWakeupReason: string | null;
  turns: Batch0SyncReplayTurnResult[];
}

export interface Batch0RunMetrics {
  totalUnits: number;
  completedUnits: number;
  okUnits: number;
  incompleteUnits: number;
  modelMismatchUnits: number;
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
  knownCostUsd: number;
  unknownCostDispatches: number;
  estCostUsd: number | null;
  costKnown: boolean;
  totalDurationMs: number;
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
  maxBudgetUsd: number;
  executionBudget: Batch0ExecutionBudget;
  expectedModel?: string;
  confirmReuseBrain?: boolean;
  stopOnBrainWakeup?: boolean;
  continueAfterWakeup?: boolean;
  simulateD0Exposure?: boolean;
  baselineSource?: "frozen_manifest" | "live_generated";
  baselineHash?: string;
  codeFingerprint: EvalCodeFingerprint;
  modelFingerprintHash: string;
  rolePreflight: RolePreflightSummary;
  roleFingerprint: RoleModelFingerprint;
  blindSeed?: string;
  blindGroups?: Batch0BlindGroup[];
  proseCells?: Batch0ProseCellResult[];
  syncChains?: Batch0SyncReplayChainResult[];
  metrics: Batch0RunMetrics;
}

export interface Batch0RunIndexEntry {
  runId: string;
  kind: Batch0RunRecord["kind"];
  pack: Batch0RunRecord["pack"];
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
  recommendedInputUsed: boolean;
  counterfactualSkippedBrainReplan: boolean;
  d0StageMode: string;
  d0SelectedSparkIds: string[];
  d0Text: string;
  stagedShownSparkIds: string[];
  promptState: NdeV5State;
  nextCtx: HarvestedContext;
  proseModel: string;
  proseActualModel: string;
  proseModelConsistency: ActualModelConsistencyStatus;
  proseFinishReason: string;
  proseHttpDispatches: number;
  proseDurationMs: number;
  prosePromptTokens: number;
  proseCompletionTokens: number;
  proseEstCostUsd: number | null;
  proseText: string;
  proseChars: number;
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
  stagedShownSparkIds: string[];
  proseStatus: "ok" | "incomplete" | "model_mismatch" | "failed";
  proseModel: string;
  proseActualModel: string;
  proseModelConsistency: ActualModelConsistencyStatus;
  proseFinishReason: string;
  proseTruncated: boolean;
  proseHttpDispatches: number;
  proseDurationMs: number;
  prosePromptTokens: number;
  proseCompletionTokens: number;
  proseEstCostUsd: number | null;
  proseText: string;
  proseChars: number;
  proseError?: string;
  syncStatus:
    | "ok"
    | "incomplete"
    | "model_mismatch"
    | "failed"
    | "skipped_prose_failed";
  syncModel: string;
  syncActualModel: string;
  syncModelConsistency: ActualModelConsistencyStatus;
  syncFinishReason: string;
  syncTruncated: boolean;
  syncHttpDispatches: number;
  syncDurationMs: number;
  syncPromptTokens: number;
  syncCompletionTokens: number;
  syncEstCostUsd: number | null;
  syncRawText: string;
  parsedSync: SyncCheckResult | null;
  syncError?: string;
  syncRetryCount: number;
  settled: boolean;
  funnelBefore: string;
  funnelAfter: string;
  sparksBefore: Array<{ id: string; status: string; onstage_spark: string; shownCount: number }>;
  sparksAfter: Array<{ id: string; status: string; onstage_spark: string; shownCount: number }>;
  wakeupDecision: BrainWakeupDecision | null;
  createdAt: string;
}

export interface Batch0SmallPizzaSession {
  sessionId: string;
  title: string;
  caseId: "BRAIN-01";
  refFile: string;
  sampleFingerprint: string;
  effectiveOptions: Batch0EffectiveRuntimeOptions;
  sharedContext: Batch0SharedPublicContext;
  createdAt: string;
  updatedAt: string;
  baseFloor: number;
  currentFloor: number;
  maxTurnsBudget: 5;
  stoppedOnWakeup: boolean;
  stopWakeupReason: string | null;
  stopWakeupKind: string | null;
  pendingSyncRetry: Batch0SmallPizzaPendingSync | null;
  brainHttpDispatches: 0;
  judgeHttpDispatches: 0;
  totalProseHttpDispatches: number;
  totalSyncHttpDispatches: number;
  knownCostUsd: number;
  unknownCostDispatches: number;
  recommendedInputs: Array<{ turnIndex: 1 | 2; text: string; note: string }>;
  evaluationCriteria: string[];
  state: NdeV5State;
  ctx: HarvestedContext;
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
  hasPendingSyncRetry: boolean;
  totalProseHttpDispatches: number;
  totalSyncHttpDispatches: number;
  knownCostUsd: number;
  unknownCostDispatches: number;
}

export interface Batch0PlanPreview {
  pack: Batch0PlanPackId;
  packLabel: string;
  rolePreflights: {
    prose?: RolePreflightSummary;
    sync?: RolePreflightSummary;
  };
  totalUnits: number;
  cacheHitUnits: number;
  projectedNewHttpCalls: number;
  maxCalls: number;
  maxBudgetUsd: number;
  executionBudget: Batch0ExecutionBudget;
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

// ---------------------------------------------------------------------------
// Active Run Registry + Synchronous Per-Session Concurrency Mutex
// ---------------------------------------------------------------------------

interface ActiveBatch0Entry {
  controller: AbortController;
  snapshot: Batch0RunRecord;
}

const activeBatch0Runs = new Map<string, ActiveBatch0Entry>();
const activePizzaSessionLocks = new Set<string>();

export function getActiveBatch0RunIds(): string[] {
  return Array.from(activeBatch0Runs.keys());
}

export function getActiveBatch0RunSnapshot(runId: string): Batch0RunRecord | null {
  const entry = activeBatch0Runs.get(runId);
  return entry ? clonePlain(entry.snapshot) : null;
}

export function stopBatch0Run(runId: string): boolean {
  const entry = activeBatch0Runs.get(runId);
  if (!entry) return false;
  entry.controller.abort();
  return true;
}

export function isSmallPizzaSessionBusy(sessionId: string): boolean {
  return activePizzaSessionLocks.has(sessionId);
}

// ---------------------------------------------------------------------------
// Persistence Helpers
// ---------------------------------------------------------------------------

interface ProseCacheRecord {
  cacheKey: string;
  savedAt: string;
  caseId: string;
  inputId: string;
  arm: Batch0ArmId;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  modelConsistency?: ActualModelConsistencyStatus;
  finishReason: string;
  truncated?: boolean;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  proseText: string;
  rawText: string;
  thinking: string;
}

function computeProseCellCacheKey(params: {
  caseId: string;
  inputId: string;
  arm: Batch0ArmId;
  roleFingerprint: RoleModelFingerprint;
  systemPrompt: string;
  userPrompt: string;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        v: "batch0_prose_v2",
        caseId: params.caseId,
        inputId: params.inputId,
        arm: params.arm,
        provider: params.roleFingerprint.provider,
        endpointHost: params.roleFingerprint.endpointHost,
        model: params.roleFingerprint.model,
        temperature: params.roleFingerprint.temperature,
        maxTokens: params.roleFingerprint.maxTokens,
        useArmor: params.roleFingerprint.useArmor,
        systemPrompt: params.systemPrompt,
        userPrompt: params.userPrompt,
      })
    )
    .digest("hex")
    .slice(0, 32);
}

function readProseCache(cacheKey: string, rootDir?: string): ProseCacheRecord | null {
  const cacheDir = getBatch0CacheDir(rootDir);
  const filePath = assertInsideDir(cacheDir, join(cacheDir, `${cacheKey}.json`));
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as ProseCacheRecord;
    if (!parsed || typeof parsed.proseText !== "string" || !parsed.proseText.trim()) {
      return null;
    }
    if (parsed.truncated || isTruncatedFinishReason(parsed.finishReason)) {
      return null;
    }
    if (parsed.modelConsistency === "mismatch") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeProseCache(record: ProseCacheRecord, rootDir?: string): void {
  if (!record.proseText || !record.proseText.trim()) return;
  if (record.truncated || isTruncatedFinishReason(record.finishReason)) return;
  if (record.modelConsistency === "mismatch") return;
  const cacheDir = getBatch0CacheDir(rootDir);
  ensureDir(cacheDir);
  const filePath = assertInsideDir(cacheDir, join(cacheDir, `${record.cacheKey}.json`));
  writeFileSync(filePath, JSON.stringify(record, null, 2), "utf-8");
}

function toIndexEntry(run: Batch0RunRecord): Batch0RunIndexEntry {
  return {
    runId: run.runId,
    kind: run.kind,
    pack: run.pack,
    packLabel: run.packLabel,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    status: run.status,
    effectiveModel: run.rolePreflight.effectiveModel || "(未配置)",
    reusedBrain: run.rolePreflight.reusedBrain,
    okUnits: run.metrics.okUnits,
    incompleteUnits: run.metrics.incompleteUnits,
    modelMismatchUnits: run.metrics.modelMismatchUnits,
    totalUnits: run.metrics.totalUnits,
    actualHttpDispatches: run.metrics.actualHttpDispatches,
    cacheHits: run.metrics.cacheHits,
    failedUnits: run.metrics.failedUnits,
    ...(run.assembledPureLocal ? { assembledPureLocal: true } : {}),
  };
}

export function listBatch0Runs(rootDir?: string): Batch0RunIndexEntry[] {
  const idxPath = getBatch0IndexPath(rootDir);
  if (!existsSync(idxPath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(idxPath, "utf-8")) as Batch0RunIndexEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveBatch0Run(run: Batch0RunRecord, rootDir?: string): void {
  const safeId = assertSafeBatch0Id(run.runId, "Batch 0 runId");
  const runsDir = getBatch0RunsDir(rootDir);
  ensureDir(runsDir);
  const runPath = assertInsideDir(runsDir, join(runsDir, `${safeId}.json`));
  writeFileSync(runPath, JSON.stringify(run, null, 2), "utf-8");

  const existing = listBatch0Runs(rootDir).filter((r) => r.runId !== safeId);
  const nextIndex = [toIndexEntry(run), ...existing].slice(0, 120);
  ensureDir(getBatch0Dir(rootDir));
  writeFileSync(getBatch0IndexPath(rootDir), JSON.stringify(nextIndex, null, 2), "utf-8");
}

export function loadBatch0Run(runId: string, rootDir?: string): Batch0RunRecord | null {
  const active = getActiveBatch0RunSnapshot(runId);
  if (active) return active;
  if (!SAFE_BATCH0_ID_RE.test(String(runId || ""))) return null;
  const runsDir = getBatch0RunsDir(rootDir);
  const runPath = assertInsideDir(runsDir, join(runsDir, `${runId}.json`));
  if (!existsSync(runPath)) return null;
  try {
    return JSON.parse(readFileSync(runPath, "utf-8")) as Batch0RunRecord;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Helpers: Cell Matrix & Blind Shuffling (Frozen Baseline First)
// ---------------------------------------------------------------------------

const ARMS: Batch0ArmId[] = ["A", "B", "C", "D"];

function getGuidanceForArm(caseSpec: Batch0ProseCaseSpec, arm: Batch0ArmId): string | undefined {
  if (arm === "A") return undefined;
  if (arm === "B") return caseSpec.armBText;
  if (arm === "C") return caseSpec.armCText;
  return caseSpec.armDText;
}

interface PlannedProseCell {
  cellId: string;
  caseId: string;
  sourceId: string;
  title: string;
  genre: string;
  charName: string;
  userName: string;
  baseFloor: number;
  sharedContext: Batch0SharedPublicContext;
  publicBackstory: string;
  recentPublicTurns: Array<{ floor: number; role: "user" | "assistant"; text: string }>;
  inputId: string;
  inputKind: Batch0InputKind;
  inputLabel: string;
  inputText: string;
  arm: Batch0ArmId;
  systemPrompt: string;
  userPrompt: string;
  cacheKey: string;
}

function buildPlannedProseCells(params: {
  pack: Batch0ProsePackId;
  roleFingerprint: RoleModelFingerprint;
  onlyCellIds?: string[];
  useFrozenBaseline?: boolean;
}): {
  cells: PlannedProseCell[];
  baselineSource: "frozen_manifest" | "live_generated";
  baselineHash?: string;
} {
  const filterSet =
    Array.isArray(params.onlyCellIds) && params.onlyCellIds.length > 0
      ? new Set(params.onlyCellIds.map((s) => String(s || "").trim()).filter(Boolean))
      : null;

  const frozenManifest =
    params.useFrozenBaseline !== false ? loadFrozenBatch0BaselineManifest() : null;

  if (frozenManifest) {
    const caseById = new Map(frozenManifest.proseCases.map((c) => [c.caseId, c]));
    const out: PlannedProseCell[] = [];
    for (const req of frozenManifest.frozenProseRequests) {
      if (params.pack === "prose_pivot_12" && req.inputKind !== "pivot") continue;
      if (params.pack === "prose_followup_12" && req.inputKind !== "followup") continue;
      if (filterSet && !filterSet.has(req.cellId)) continue;
      const caseInfo = caseById.get(req.caseId);
      if (!caseInfo) continue;
      const cacheKey = computeProseCellCacheKey({
        caseId: req.caseId,
        inputId: req.inputId,
        arm: req.arm,
        roleFingerprint: params.roleFingerprint,
        systemPrompt: req.systemPrompt,
        userPrompt: req.userPrompt,
      });
      out.push({
        cellId: req.cellId,
        caseId: req.caseId,
        sourceId: req.sourceId,
        title: caseInfo.title,
        genre: caseInfo.genre,
        charName: caseInfo.charName,
        userName: caseInfo.userName,
        baseFloor: caseInfo.baseFloor,
        sharedContext: clonePlain(caseInfo.sharedContext),
        publicBackstory: formatBatch0SharedContextBlock(caseInfo.sharedContext),
        recentPublicTurns: caseInfo.recentPublicTurns.map((t) => ({ ...t })),
        inputId: req.inputId,
        inputKind: req.inputKind,
        inputLabel: req.inputLabel,
        inputText: req.inputText,
        arm: req.arm,
        systemPrompt: req.systemPrompt,
        userPrompt: req.userPrompt,
        cacheKey,
      });
    }
    return {
      cells: out,
      baselineSource: "frozen_manifest",
      baselineHash: frozenManifest.baselineHash,
    };
  }

  const cases = getBatch0ProseCases();
  const out: PlannedProseCell[] = [];
  for (const c of cases) {
    for (const inp of c.inputs) {
      if (params.pack === "prose_pivot_12" && inp.kind !== "pivot") continue;
      if (params.pack === "prose_followup_12" && inp.kind !== "followup") continue;
      for (const arm of ARMS) {
        const cellId = `${c.caseId}__${inp.inputId}__${arm}`;
        if (filterSet && !filterSet.has(cellId)) continue;
        const guidanceBlock = getGuidanceForArm(c, arm);
        const systemPrompt = BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT;
        const userPrompt = buildBatch0ProseUserPrompt({
          userName: c.userName,
          sharedContext: c.sharedContext,
          recentPublicTurns: c.recentPublicTurns,
          playerInput: inp.text,
          guidanceBlock,
        });
        const cacheKey = computeProseCellCacheKey({
          caseId: c.caseId,
          inputId: inp.inputId,
          arm,
          roleFingerprint: params.roleFingerprint,
          systemPrompt,
          userPrompt,
        });
        out.push({
          cellId,
          caseId: c.caseId,
          sourceId: c.sourceId,
          title: c.title,
          genre: c.genre,
          charName: c.charName,
          userName: c.userName,
          baseFloor: c.baseFloor,
          sharedContext: clonePlain(c.sharedContext),
          publicBackstory: c.publicBackstory,
          recentPublicTurns: c.recentPublicTurns.map((t) => ({ ...t })),
          inputId: inp.inputId,
          inputKind: inp.kind,
          inputLabel: inp.label,
          inputText: inp.text,
          arm,
          systemPrompt,
          userPrompt,
          cacheKey,
        });
      }
    }
  }
  return {
    cells: out,
    baselineSource: "live_generated",
  };
}

function deterministicShuffle<T>(items: T[], seedStr: string): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const hash = createHash("sha256").update(`${seedStr}:${i}`).digest();
    const j = hash.readUInt32BE(0) % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function buildBlindGroups(
  plannedCells: PlannedProseCell[],
  blindSeed: string
): Batch0BlindGroup[] {
  const groupOrder: string[] = [];
  const byGroup = new Map<string, PlannedProseCell[]>();
  for (const cell of plannedCells) {
    const gid = `${cell.caseId}__${cell.inputId}`;
    if (!byGroup.has(gid)) {
      byGroup.set(gid, []);
      groupOrder.push(gid);
    }
    byGroup.get(gid)!.push(cell);
  }
  return groupOrder.map((gid) => {
    const groupCells = byGroup.get(gid)!;
    const first = groupCells[0];
    const shuffled = deterministicShuffle(groupCells, `${blindSeed}:${gid}`);
    return {
      groupId: gid,
      caseId: first.caseId,
      sourceId: first.sourceId,
      title: first.title,
      genre: first.genre,
      charName: first.charName,
      userName: first.userName,
      baseFloor: first.baseFloor,
      inputId: first.inputId,
      inputKind: first.inputKind,
      inputLabel: first.inputLabel,
      inputText: first.inputText,
      sharedContext: clonePlain(first.sharedContext),
      publicBackstory: first.publicBackstory,
      recentPublicTurns: first.recentPublicTurns.map((t) => ({ ...t })),
      entries: shuffled.map((cell, idx) => ({
        blindLabel: `#${idx + 1}`,
        arm: cell.arm,
        cellId: cell.cellId,
      })),
    };
  });
}

function packLabelOf(pack: Batch0PlanPackId): string {
  if (pack === "prose_pivot_12") return "包 1 · 改道输入 4 组正文对照（12 单元）";
  if (pack === "prose_followup_12") return "包 2 · 顺势输入 4 组正文对照（12 单元，仅新增）";
  if (pack === "prose_full_24") return "完整 24 单元 4 组正文对照（纯本地缓存汇总）";
  if (pack === "sync_replay") return "包 3 · 固定正文连续真 Sync 回放";
  return "包 4 · 妹妹小披萨逐轮互动（单轮 1 正文 + 1 Sync）";
}

function summarizeProseMetrics(
  cells: Batch0ProseCellResult[],
  totalDurationMs: number
): Batch0RunMetrics {
  let okUnits = 0;
  let incompleteUnits = 0;
  let modelMismatchUnits = 0;
  let failedUnits = 0;
  let skippedBudgetUnits = 0;
  let abortedUnits = 0;
  let completedUnits = 0;
  let cacheHits = 0;
  let actualHttpDispatches = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let knownCostUsd = 0;
  let unknownCostDispatches = 0;

  for (const c of cells) {
    if (c.status !== "pending" && c.status !== "running") completedUnits += 1;
    if (c.status === "ok") okUnits += 1;
    else if (c.status === "incomplete") incompleteUnits += 1;
    else if (c.status === "model_mismatch") modelMismatchUnits += 1;
    else if (c.status === "failed") failedUnits += 1;
    else if (c.status === "skipped_budget") skippedBudgetUnits += 1;
    else if (c.status === "aborted") abortedUnits += 1;
    if (c.fromCache) cacheHits += 1;
    actualHttpDispatches += c.actualNetworkDispatches;
    totalPromptTokens += c.promptTokens;
    totalCompletionTokens += c.completionTokens;
    if (c.actualNetworkDispatches > 0) {
      if (c.estCostUsd === null) unknownCostDispatches += 1;
      else knownCostUsd += c.estCostUsd;
    }
  }

  const costKnown = actualHttpDispatches === 0 ? true : unknownCostDispatches === 0;
  const estCostUsd = actualHttpDispatches === 0 ? 0 : costKnown ? knownCostUsd : null;

  return {
    totalUnits: cells.length,
    completedUnits,
    okUnits,
    incompleteUnits,
    modelMismatchUnits,
    failedUnits,
    skippedBudgetUnits,
    abortedUnits,
    cacheHits,
    actualHttpDispatches,
    proseHttpDispatches: actualHttpDispatches,
    syncHttpDispatches: 0,
    brainHttpDispatches: 0,
    judgeHttpDispatches: 0,
    totalPromptTokens,
    totalCompletionTokens,
    knownCostUsd,
    unknownCostDispatches,
    estCostUsd,
    costKnown,
    totalDurationMs,
  };
}

function summarizeSyncMetrics(
  chains: Batch0SyncReplayChainResult[],
  totalDurationMs: number
): Batch0RunMetrics {
  let totalUnits = 0;
  let completedUnits = 0;
  let okUnits = 0;
  let incompleteUnits = 0;
  let modelMismatchUnits = 0;
  let failedUnits = 0;
  let skippedBudgetUnits = 0;
  let abortedUnits = 0;
  let actualHttpDispatches = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let knownCostUsd = 0;
  let unknownCostDispatches = 0;

  for (const ch of chains) {
    for (const t of ch.turns) {
      totalUnits += 1;
      completedUnits += 1;
      if (t.status === "ok") okUnits += 1;
      else if (t.status === "incomplete") incompleteUnits += 1;
      else if (t.status === "model_mismatch") modelMismatchUnits += 1;
      else if (t.status === "failed") failedUnits += 1;
      else if (t.status === "skipped_budget") skippedBudgetUnits += 1;
      else if (t.status === "aborted") abortedUnits += 1;
      actualHttpDispatches += t.actualNetworkDispatches;
      totalPromptTokens += t.promptTokens;
      totalCompletionTokens += t.completionTokens;
      if (t.actualNetworkDispatches > 0) {
        if (t.estCostUsd === null) unknownCostDispatches += 1;
        else knownCostUsd += t.estCostUsd;
      }
    }
  }

  const costKnown = actualHttpDispatches === 0 ? true : unknownCostDispatches === 0;
  const estCostUsd = actualHttpDispatches === 0 ? 0 : costKnown ? knownCostUsd : null;

  return {
    totalUnits,
    completedUnits,
    okUnits,
    incompleteUnits,
    modelMismatchUnits,
    failedUnits,
    skippedBudgetUnits,
    abortedUnits,
    cacheHits: 0,
    actualHttpDispatches,
    proseHttpDispatches: 0,
    syncHttpDispatches: actualHttpDispatches,
    brainHttpDispatches: 0,
    judgeHttpDispatches: 0,
    totalPromptTokens,
    totalCompletionTokens,
    knownCostUsd,
    unknownCostDispatches,
    estCostUsd,
    costKnown,
    totalDurationMs,
  };
}

// ---------------------------------------------------------------------------
// Public Catalog, Frozen Baseline & Preflight
// ---------------------------------------------------------------------------

export function getBatch0FrozenBaseline(): {
  source: "frozen_manifest" | "live_generated";
  manifest: Batch0FrozenBaselineManifest;
} {
  const loaded = loadFrozenBatch0BaselineManifest();
  if (loaded) {
    return { source: "frozen_manifest", manifest: loaded };
  }
  return { source: "live_generated", manifest: buildBatch0FrozenBaselineManifest() };
}

export function getBatch0Catalog(rootDir?: string) {
  const cfg = loadEvalConfig(rootDir);
  const proseCases = getBatch0ProseCases();
  const syncChains = getBatch0SyncReplayChains();
  const smallPizza = getBatch0SmallPizzaConfig();
  const frozen = loadFrozenBatch0BaselineManifest();
  const defaultBudget = resolveBatch0ExecutionBudget(cfg, 48);

  return {
    proseCases: proseCases.map((c) => ({
      caseId: c.caseId,
      sourceKind: c.sourceKind,
      sourceId: c.sourceId,
      refFile: c.refFile,
      title: c.title,
      genre: c.genre,
      baseFloor: c.baseFloor,
      charName: c.charName,
      userName: c.userName,
      sharedContext: c.sharedContext,
      effectiveOptions: c.effectiveOptions,
      expectedArmBChars: c.expectedArmBChars,
      expectedArmCChars: c.expectedArmCChars,
      armBChars: c.armBText.length,
      armCChars: c.armCText.length,
      armDChars: c.armDText.length,
      d0HeaderMatchesArmC: c.d0HeaderMatchesArmC,
      armDSpoilerAudit: c.armDSpoilerAudit,
      selectedSparkIds: c.selectedSparkIds,
      armBText: c.armBText,
      armCText: c.armCText,
      armDText: c.armDText,
      inputs: c.inputs,
      sampleFingerprint: c.sampleFingerprint,
    })),
    syncChains: syncChains.map((ch) => ({
      chainId: ch.chainId,
      title: ch.title,
      category: ch.category,
      stateOrigin: ch.stateOrigin,
      stateOriginNote: ch.stateOriginNote,
      researchGoal: ch.researchGoal,
      baseFloor: ch.baseFloor,
      effectiveOptions: ch.effectiveOptions,
      turnCount: ch.turns.length,
      sampleFingerprint: ch.sampleFingerprint,
      turns: ch.turns.map((t) => ({
        turnIndex: t.turnIndex,
        floor: t.floor,
        playerInput: t.playerInput,
        assistantProse: t.assistantProse,
        observationNotes: t.observationNotes,
        observeCrossSceneNoImprovSeed: Boolean(t.observeCrossSceneNoImprovSeed),
      })),
    })),
    smallPizza: {
      caseId: smallPizza.caseId,
      sourceKind: smallPizza.sourceKind,
      refFile: smallPizza.refFile,
      title: smallPizza.title,
      baseFloor: smallPizza.baseFloor,
      maxTurnsBudget: smallPizza.maxTurnsBudget,
      effectiveOptions: smallPizza.effectiveOptions,
      sharedContext: smallPizza.sharedContext,
      recommendedInputs: smallPizza.recommendedInputs,
      evaluationCriteria: smallPizza.evaluationCriteria,
      sampleFingerprint: smallPizza.sampleFingerprint,
      initialSparks: smallPizza.initialState.macro.sparks.map((s) => ({
        id: s.id,
        status: s.status,
        onstage_spark: s.onstage_spark,
        shownCount: s.shownCount || 0,
      })),
    },
    preflight: {
      prose: inspectRolePreflight(cfg, "prose"),
      sync: inspectRolePreflight(cfg, "sync"),
    },
    inheritedBudget: {
      maxCallsPerRun: defaultBudget.inheritedMaxCallsPerRun,
      maxBudgetUsd: defaultBudget.inheritedMaxBudgetUsd,
    },
    frozenBaseline: frozen
      ? {
          present: true,
          schema: frozen.schema,
          frozenAt: frozen.frozenAt,
          productionEngineVersion: frozen.productionEngineVersion,
          baselineHash: frozen.baselineHash,
          codeFingerprint: frozen.codeFingerprint,
          frozenProseRequestCount: frozen.frozenProseRequests.length,
        }
      : {
          present: false,
        },
    proseSystemPrompt: BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT,
  };
}

export function previewBatch0Plan(params: {
  pack: Batch0PlanPackId;
  cachePolicy?: Batch0CachePolicy;
  expectedProseModel?: string;
  expectedSyncModel?: string;
  confirmReuseBrain?: boolean;
  maxCalls?: number;
  maxBudgetUsd?: number;
  onlyCellIds?: string[];
  chainIds?: string[];
  rootDir?: string;
}): Batch0PlanPreview {
  const cfg = loadEvalConfig(params.rootDir);
  const warnings: string[] = [];
  const blockReasons: string[] = [];

  if (
    params.pack === "prose_pivot_12" ||
    params.pack === "prose_followup_12" ||
    params.pack === "prose_full_24"
  ) {
    const prosePre = inspectRolePreflight(cfg, "prose", {
      expectedModel: params.expectedProseModel,
      confirmReuseBrain: params.confirmReuseBrain,
      enforceReuseBrainGuard: true,
    });
    const fp = buildModelFingerprint(cfg).roles.prose;
    const planRes = buildPlannedProseCells({
      pack: params.pack,
      roleFingerprint: fp,
      onlyCellIds: params.onlyCellIds,
    });
    const planned = planRes.cells;
    const policy: Batch0CachePolicy = params.cachePolicy || "reuse_cached_ok";
    let cacheHits = 0;
    if (policy === "reuse_cached_ok") {
      for (const cell of planned) {
        if (readProseCache(cell.cacheKey, params.rootDir)) cacheHits += 1;
      }
    }
    const projectedNew = Math.max(0, planned.length - cacheHits);
    const budget = resolveBatch0ExecutionBudget(cfg, 48, {
      maxCalls: params.maxCalls,
      maxBudgetUsd: params.maxBudgetUsd,
    });

    if (prosePre.reusedBrain) {
      warnings.push(
        `注意：当前 prose.reuseBrain = true，正文实验将继承 Brain 模型（${prosePre.effectiveModel || "(空)"}）。若需使用更便宜的正文模型，请先在「模型配置」关闭正文复用 Brain。`
      );
    }
    if (!prosePre.pricingConfigured) {
      warnings.push(
        `当前正文角色未配置单价（inputUsdPer1M / outputUsdPer1M 为空），费用将标注为「未知（未配置单价）」而非 $0，maxBudgetUsd 无法按单价折算。`
      );
    }
    if (!prosePre.ready && prosePre.readyError) {
      blockReasons.push(prosePre.readyError);
    }
    if (!prosePre.expectedModelMatches && prosePre.expectedModelError) {
      blockReasons.push(prosePre.expectedModelError);
    }
    if (prosePre.reuseBrainGuardBlocked && prosePre.reuseBrainGuardError) {
      blockReasons.push(prosePre.reuseBrainGuardError);
    }
    if (projectedNew > budget.maxCalls) {
      warnings.push(
        `预计需新发 ${projectedNew} 次 HTTP 请求，超过当前 maxCalls=${budget.maxCalls}（${
          budget.maxCallsSource === "inherited" ? "继承自工作台全局配置" : "本次显式覆盖"
        }）上限；达到上限后将硬停并跳过剩余单元。`
      );
    }

    return {
      pack: params.pack,
      packLabel: packLabelOf(params.pack),
      rolePreflights: { prose: prosePre },
      totalUnits: planned.length,
      cacheHitUnits: cacheHits,
      projectedNewHttpCalls: Math.min(projectedNew, budget.maxCalls),
      maxCalls: budget.maxCalls,
      maxBudgetUsd: budget.maxBudgetUsd,
      executionBudget: budget,
      baselineSource: planRes.baselineSource,
      ...(planRes.baselineHash ? { baselineHash: planRes.baselineHash } : {}),
      blockedByPreflight: blockReasons.length > 0,
      blockReasons,
      warnings,
    };
  }

  if (params.pack === "sync_replay") {
    const syncPre = inspectRolePreflight(cfg, "sync", {
      expectedModel: params.expectedSyncModel,
    });
    const allChains = getBatch0SyncReplayChains();
    const selectedIds =
      Array.isArray(params.chainIds) && params.chainIds.length > 0
        ? new Set(params.chainIds)
        : new Set(allChains.filter((c) => c.category === "core_pack3").map((c) => c.chainId));
    const selectedChains = allChains.filter((c) => selectedIds.has(c.chainId));
    const totalTurns = selectedChains.reduce((sum, ch) => sum + ch.turns.length, 0);
    const budget = resolveBatch0ExecutionBudget(cfg, 30, {
      maxCalls: params.maxCalls,
      maxBudgetUsd: params.maxBudgetUsd,
    });

    if (!syncPre.ready && syncPre.readyError) blockReasons.push(syncPre.readyError);
    if (!syncPre.expectedModelMatches && syncPre.expectedModelError) {
      blockReasons.push(syncPre.expectedModelError);
    }
    if (!syncPre.pricingConfigured) {
      warnings.push(
        `当前 Sync 角色未配置单价，费用将标注为「未知」而非 $0，maxBudgetUsd 无法按单价折算。`
      );
    }
    warnings.push("本包仅调用 Sync 角色；首次自然触发 Brain 唤醒时默认立即硬停（0 次 Brain 调用）。");

    return {
      pack: "sync_replay",
      packLabel: packLabelOf("sync_replay"),
      rolePreflights: { sync: syncPre },
      totalUnits: totalTurns,
      cacheHitUnits: 0,
      projectedNewHttpCalls: Math.min(totalTurns, budget.maxCalls),
      maxCalls: budget.maxCalls,
      maxBudgetUsd: budget.maxBudgetUsd,
      executionBudget: budget,
      blockedByPreflight: blockReasons.length > 0,
      blockReasons,
      warnings,
    };
  }

  // small_pizza_step
  const prosePre = inspectRolePreflight(cfg, "prose", {
    expectedModel: params.expectedProseModel,
    confirmReuseBrain: params.confirmReuseBrain,
    enforceReuseBrainGuard: true,
  });
  const syncPre = inspectRolePreflight(cfg, "sync", {
    expectedModel: params.expectedSyncModel,
  });
  const budget = resolveBatch0ExecutionBudget(cfg, 10, {
    maxCalls: params.maxCalls,
    maxBudgetUsd: params.maxBudgetUsd,
  });

  if (prosePre.reusedBrain) {
    warnings.push(
      `注意：当前 prose.reuseBrain = true，小披萨正文生成将继承 Brain 模型（${prosePre.effectiveModel || "(空)"}）。`
    );
  }
  if (!prosePre.pricingConfigured || !syncPre.pricingConfigured) {
    warnings.push("正文或 Sync 角色未配置单价，未配置单价角色的费用将标注为「未知」而非 $0。");
  }
  if (!prosePre.ready && prosePre.readyError) blockReasons.push(`正文角色：${prosePre.readyError}`);
  if (!prosePre.expectedModelMatches && prosePre.expectedModelError) {
    blockReasons.push(prosePre.expectedModelError);
  }
  if (prosePre.reuseBrainGuardBlocked && prosePre.reuseBrainGuardError) {
    blockReasons.push(prosePre.reuseBrainGuardError);
  }
  if (!syncPre.ready && syncPre.readyError) blockReasons.push(`Sync 角色：${syncPre.readyError}`);
  if (!syncPre.expectedModelMatches && syncPre.expectedModelError) {
    blockReasons.push(syncPre.expectedModelError);
  }
  warnings.push("每步最多 1 次 Prose + 1 次 Sync，0 次 Brain；触发唤醒自动停手，预算上限 5 轮。");

  return {
    pack: "small_pizza_step",
    packLabel: packLabelOf("small_pizza_step"),
    rolePreflights: { prose: prosePre, sync: syncPre },
    totalUnits: 2,
    cacheHitUnits: 0,
    projectedNewHttpCalls: 2,
    maxCalls: Math.min(2, budget.maxCalls),
    maxBudgetUsd: budget.maxBudgetUsd,
    executionBudget: budget,
    blockedByPreflight: blockReasons.length > 0,
    blockReasons,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 1A. Pure-Local 0-HTTP Full 24-Cell Blind Review Assembly
// ---------------------------------------------------------------------------

/**
 * Strictly pure-local (0 HTTP) assembly of all 24 prose comparison units from validated cache.
 * - Never issues any network request regardless of cachePolicy or missing cells.
 * - Reports exact missing cell IDs when cache is incomplete so the user can explicitly run missing cells.
 */
export function assembleBatch0Full24FromCache(params: {
  blindSeed?: string;
  expectedProseModel?: string;
  rootDir?: string;
  useFrozenBaseline?: boolean;
} = {}): Batch0AssembleFull24Result {
  const cfg = loadEvalConfig(params.rootDir);
  const rolePreflight = inspectRolePreflight(cfg, "prose", {
    expectedModel: params.expectedProseModel,
    enforceReuseBrainGuard: false,
  });
  const modelFp = buildModelFingerprint(cfg);
  const roleFingerprint = modelFp.roles.prose;
  const codeFingerprint = computeCodeFingerprint();

  const planRes = buildPlannedProseCells({
    pack: "prose_full_24",
    roleFingerprint,
    useFrozenBaseline: params.useFrozenBaseline,
  });
  const planned = planRes.cells;

  if (!rolePreflight.expectedModelMatches) {
    return {
      ok: false,
      actualHttpDispatches: 0,
      totalUnits: planned.length,
      cachedCount: 0,
      missingCount: planned.length,
      missingCellIds: planned.map((p) => p.cellId),
      effectiveModel: rolePreflight.effectiveModel,
      baselineSource: planRes.baselineSource,
      ...(planRes.baselineHash ? { baselineHash: planRes.baselineHash } : {}),
      error: rolePreflight.expectedModelError || "预期模型锁与当前配置不一致，未执行汇总（0 次网络请求）。",
    };
  }

  const missingCellIds: string[] = [];
  const assembledCells: Batch0ProseCellResult[] = [];

  for (const plan of planned) {
    const cached = readProseCache(plan.cacheKey, params.rootDir);
    if (!cached) {
      missingCellIds.push(plan.cellId);
      continue;
    }
    assembledCells.push({
      cellId: plan.cellId,
      caseId: plan.caseId,
      sourceId: plan.sourceId,
      title: plan.title,
      inputId: plan.inputId,
      inputKind: plan.inputKind,
      inputLabel: plan.inputLabel,
      inputText: plan.inputText,
      arm: plan.arm,
      status: "ok",
      fromCache: true,
      actualNetworkDispatches: 0,
      blockedAutoRetry: false,
      blockedRedirect: false,
      blockedPreFlight: false,
      httpStatus: null,
      requestedModel: cached.requestedModel,
      actualModel: cached.actualModel,
      actualModelKnown: cached.actualModelKnown,
      modelConsistency: cached.modelConsistency || "unknown",
      finishReason: cached.finishReason,
      truncated: false,
      durationMs: 0,
      promptTokens: cached.promptTokens,
      completionTokens: cached.completionTokens,
      estCostUsd: 0,
      proseText: cached.proseText,
      proseChars: cached.proseText.length,
      rawText: cached.rawText,
      thinking: cached.thinking,
      cacheKey: plan.cacheKey,
      systemPrompt: plan.systemPrompt,
      userPrompt: plan.userPrompt,
    });
  }

  if (missingCellIds.length > 0) {
    return {
      ok: false,
      actualHttpDispatches: 0,
      totalUnits: planned.length,
      cachedCount: assembledCells.length,
      missingCount: missingCellIds.length,
      missingCellIds,
      effectiveModel: rolePreflight.effectiveModel,
      baselineSource: planRes.baselineSource,
      ...(planRes.baselineHash ? { baselineHash: planRes.baselineHash } : {}),
      error: `本地缓存尚缺 ${missingCellIds.length}/${planned.length} 个有效单元（严格 0 HTTP，未自动补跑）。请先显式运行缺失包或点击「仅补跑缺失单元」。`,
    };
  }

  const blindSeed =
    typeof params.blindSeed === "string" && params.blindSeed.trim()
      ? params.blindSeed.trim().slice(0, 32)
      : randomBytes(4).toString("hex");
  const blindGroups = buildBlindGroups(planned, blindSeed);
  const now = new Date().toISOString();
  const budget = resolveBatch0ExecutionBudget(cfg, 48);

  const run: Batch0RunRecord = {
    runId: makeBatch0Id("B0A"),
    kind: "prose_compare",
    pack: "prose_full_24",
    packLabel: packLabelOf("prose_full_24"),
    createdAt: now,
    updatedAt: now,
    completedAt: now,
    status: "completed",
    assembledPureLocal: true,
    cachePolicy: "reuse_cached_ok",
    maxCalls: 0,
    maxBudgetUsd: budget.maxBudgetUsd,
    executionBudget: budget,
    ...(params.expectedProseModel?.trim()
      ? { expectedModel: params.expectedProseModel.trim() }
      : {}),
    baselineSource: planRes.baselineSource,
    ...(planRes.baselineHash ? { baselineHash: planRes.baselineHash } : {}),
    codeFingerprint,
    modelFingerprintHash: modelFp.hash,
    rolePreflight,
    roleFingerprint,
    blindSeed,
    blindGroups,
    proseCells: assembledCells,
    metrics: summarizeProseMetrics(assembledCells, 0),
  };

  saveBatch0Run(run, params.rootDir);

  return {
    ok: true,
    actualHttpDispatches: 0,
    totalUnits: planned.length,
    cachedCount: assembledCells.length,
    missingCount: 0,
    missingCellIds: [],
    effectiveModel: rolePreflight.effectiveModel,
    baselineSource: planRes.baselineSource,
    ...(planRes.baselineHash ? { baselineHash: planRes.baselineHash } : {}),
    run,
  };
}

// ---------------------------------------------------------------------------
// 1B. Four-Arm Prose Compare Runner (Pack 1 / Pack 2 / Retry Missing/Failed)
// ---------------------------------------------------------------------------

export interface RunBatch0ProseCompareParams {
  pack: Batch0ProsePackId;
  cachePolicy?: Batch0CachePolicy;
  expectedProseModel?: string;
  confirmReuseBrain?: boolean;
  maxCalls?: number;
  maxBudgetUsd?: number;
  onlyCellIds?: string[];
  blindSeed?: string;
  useFrozenBaseline?: boolean;
  rootDir?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onUpdate?: (snapshot: Batch0RunRecord) => void;
}

export async function runBatch0ProseCompare(
  params: RunBatch0ProseCompareParams
): Promise<Batch0RunRecord> {
  // Always re-read and re-verify effective config on the server immediately before execution
  const cfg = loadEvalConfig(params.rootDir);
  const knownSecrets = collectConfigSecrets(cfg);
  const roleCfg = resolveEffectiveRoleConfig(cfg, "prose");
  const rolePreflight = inspectRolePreflight(cfg, "prose", {
    expectedModel: params.expectedProseModel,
    confirmReuseBrain: params.confirmReuseBrain,
    enforceReuseBrainGuard: true,
    fetchImpl: params.fetchImpl,
  });
  const modelFp = buildModelFingerprint(cfg);
  const roleFingerprint = modelFp.roles.prose;
  const codeFingerprint = computeCodeFingerprint();

  const cachePolicy: Batch0CachePolicy = params.cachePolicy || "reuse_cached_ok";
  const planRes = buildPlannedProseCells({
    pack: params.pack,
    roleFingerprint,
    onlyCellIds: params.onlyCellIds,
    useFrozenBaseline: params.useFrozenBaseline,
  });
  const planned = planRes.cells;
  const blindSeed =
    typeof params.blindSeed === "string" && params.blindSeed.trim()
      ? params.blindSeed.trim().slice(0, 32)
      : randomBytes(4).toString("hex");
  const blindGroups = buildBlindGroups(planned, blindSeed);
  const budget = resolveBatch0ExecutionBudget(cfg, 48, {
    maxCalls: params.maxCalls,
    maxBudgetUsd: params.maxBudgetUsd,
  });

  const runId = makeBatch0Id("B0P");
  const createdAt = new Date().toISOString();
  const startedAt = Date.now();

  const initialCells: Batch0ProseCellResult[] = planned.map((p) => ({
    cellId: p.cellId,
    caseId: p.caseId,
    sourceId: p.sourceId,
    title: p.title,
    inputId: p.inputId,
    inputKind: p.inputKind,
    inputLabel: p.inputLabel,
    inputText: p.inputText,
    arm: p.arm,
    status: "pending",
    fromCache: false,
    actualNetworkDispatches: 0,
    blockedAutoRetry: false,
    blockedRedirect: false,
    blockedPreFlight: false,
    httpStatus: null,
    requestedModel: rolePreflight.effectiveModel,
    actualModel: "unknown",
    actualModelKnown: false,
    modelConsistency: "unknown",
    finishReason: "",
    truncated: false,
    durationMs: 0,
    promptTokens: 0,
    completionTokens: 0,
    estCostUsd: null,
    proseText: "",
    proseChars: 0,
    rawText: "",
    thinking: "",
    cacheKey: p.cacheKey,
    systemPrompt: p.systemPrompt,
    userPrompt: p.userPrompt,
  }));

  const run: Batch0RunRecord = {
    runId,
    kind: "prose_compare",
    pack: params.pack,
    packLabel: packLabelOf(params.pack),
    createdAt,
    updatedAt: createdAt,
    status: "running",
    cachePolicy,
    maxCalls: budget.maxCalls,
    maxBudgetUsd: budget.maxBudgetUsd,
    executionBudget: budget,
    ...(params.expectedProseModel?.trim()
      ? { expectedModel: params.expectedProseModel.trim() }
      : {}),
    ...(params.confirmReuseBrain ? { confirmReuseBrain: true } : {}),
    baselineSource: planRes.baselineSource,
    ...(planRes.baselineHash ? { baselineHash: planRes.baselineHash } : {}),
    codeFingerprint,
    modelFingerprintHash: modelFp.hash,
    rolePreflight,
    roleFingerprint,
    blindSeed,
    blindGroups,
    proseCells: initialCells,
    metrics: summarizeProseMetrics(initialCells, 0),
  };

  // Pre-flight hard block: 0 HTTP requests (includes reuseBrain high-cost guard!)
  if (
    !rolePreflight.ready ||
    !rolePreflight.expectedModelMatches ||
    rolePreflight.reuseBrainGuardBlocked
  ) {
    const reason =
      rolePreflight.reuseBrainGuardError ||
      rolePreflight.expectedModelError ||
      rolePreflight.readyError ||
      "正文角色配置未就绪，已在请求前拦截（0 次网络请求）。";
    const errorKind = rolePreflight.reuseBrainGuardBlocked
      ? "preflight_reuse_brain_blocked"
      : !rolePreflight.expectedModelMatches
        ? "preflight_model_mismatch"
        : "preflight_not_ready";
    for (const c of initialCells) {
      c.status = "failed";
      c.blockedPreFlight = true;
      c.error = reason;
      c.errorKind = errorKind;
    }
    run.status = "failed_preflight";
    run.stopReason = reason;
    run.updatedAt = new Date().toISOString();
    run.completedAt = run.updatedAt;
    run.metrics = summarizeProseMetrics(initialCells, Date.now() - startedAt);
    saveBatch0Run(run, params.rootDir);
    params.onUpdate?.(clonePlain(run));
    return run;
  }

  saveBatch0Run(run, params.rootDir);
  params.onUpdate?.(clonePlain(run));

  let newHttpCalls = 0;
  let knownSpentUsd = 0;

  for (let idx = 0; idx < planned.length; idx += 1) {
    const plan = planned[idx];
    const cell = initialCells[idx];

    if (params.signal?.aborted) {
      cell.status = "aborted";
      cell.error = "任务已手动停止";
      cell.errorKind = "aborted";
      run.stopReason = "manual_stop";
      continue;
    }

    if (cachePolicy === "reuse_cached_ok") {
      const cached = readProseCache(plan.cacheKey, params.rootDir);
      if (cached) {
        cell.status = "ok";
        cell.fromCache = true;
        cell.actualNetworkDispatches = 0;
        cell.requestedModel = cached.requestedModel;
        cell.actualModel = cached.actualModel;
        cell.actualModelKnown = cached.actualModelKnown;
        cell.modelConsistency = cached.modelConsistency || "unknown";
        cell.finishReason = cached.finishReason;
        cell.truncated = false;
        cell.durationMs = 0;
        cell.promptTokens = cached.promptTokens;
        cell.completionTokens = cached.completionTokens;
        cell.estCostUsd = 0;
        cell.proseText = cached.proseText;
        cell.proseChars = cached.proseText.length;
        cell.rawText = cached.rawText;
        cell.thinking = cached.thinking;
        run.updatedAt = new Date().toISOString();
        run.metrics = summarizeProseMetrics(initialCells, Date.now() - startedAt);
        params.onUpdate?.(clonePlain(run));
        continue;
      }
    }

    if (newHttpCalls >= budget.maxCalls) {
      cell.status = "skipped_budget";
      cell.error = `已达到本次运行 maxCalls=${budget.maxCalls} 上限，未发出新请求。`;
      cell.errorKind = "budget_limit";
      run.stopReason = `max_calls_reached (${budget.maxCalls})`;
      continue;
    }

    if (knownSpentUsd >= budget.maxBudgetUsd) {
      cell.status = "skipped_budget";
      cell.error = `已达到预算上限 maxBudgetUsd=$${budget.maxBudgetUsd.toFixed(4)}（已消耗 $${knownSpentUsd.toFixed(4)}），未发出新请求。`;
      cell.errorKind = "budget_usd_limit";
      run.stopReason = `max_budget_usd_reached ($${budget.maxBudgetUsd.toFixed(4)})`;
      continue;
    }

    cell.status = "running";
    run.updatedAt = new Date().toISOString();
    params.onUpdate?.(clonePlain(run));

    const dispatch = await executeStrictSingleDispatch({
      role: "prose",
      roleCfg,
      knownSecrets,
      systemPrompt: plan.systemPrompt,
      userPrompt: plan.userPrompt,
      expectJson: false,
      chatSessionId: `batch0_prose_${plan.cellId}`,
      expectedModel: params.expectedProseModel,
      fetchImpl: params.fetchImpl,
      signal: params.signal,
      guardLabel: `Batch 0 正文单元 ${plan.cellId}`,
      failOnEmptyText: true,
    });

    newHttpCalls += dispatch.actualNetworkDispatches;
    if (dispatch.actualNetworkDispatches > 0 && dispatch.estCostUsd !== null) {
      knownSpentUsd += dispatch.estCostUsd;
    }

    cell.actualNetworkDispatches = dispatch.actualNetworkDispatches;
    cell.blockedAutoRetry = dispatch.blockedAutoRetry;
    cell.blockedRedirect = dispatch.blockedRedirect;
    cell.blockedPreFlight = dispatch.blockedPreFlight;
    cell.httpStatus = dispatch.httpStatus;
    cell.requestedModel = dispatch.requestedModel;
    cell.actualModel = dispatch.actualModel;
    cell.actualModelKnown = dispatch.actualModelKnown;
    cell.modelConsistency = dispatch.modelConsistency;
    if (dispatch.modelConsistencyNote) {
      cell.modelConsistencyNote = dispatch.modelConsistencyNote;
    }
    cell.finishReason = dispatch.finishReason;
    cell.truncated = dispatch.truncated;
    cell.durationMs = dispatch.durationMs;
    cell.promptTokens = dispatch.promptTokens;
    cell.completionTokens = dispatch.completionTokens;
    cell.estCostUsd = dispatch.estCostUsd;
    cell.rawText = dispatch.rawText;
    cell.thinking = dispatch.thinking;

    const candidateText = (dispatch.cleanText || dispatch.rawText).trim();

    if (dispatch.aborted) {
      cell.status = "aborted";
      cell.error = dispatch.error || "已手动取消";
      cell.errorKind = "aborted";
      run.stopReason = "manual_stop";
    } else if (dispatch.ok && candidateText && dispatch.truncated) {
      // Explicit truncation: preserve text & stats, exclude from normal blind review & cache, NO auto-retry
      cell.status = "incomplete";
      cell.proseText = candidateText;
      cell.proseChars = candidateText.length;
      cell.error = `输出因达到 token 上限被截断（finish_reason=${dispatch.finishReason}），已保留已收文本但不写入成功缓存、不进入正常盲评、不自动重试。`;
      cell.errorKind = "truncated_output";
    } else if (dispatch.ok && candidateText && dispatch.modelConsistency === "mismatch") {
      // Upstream returned a different model: preserve text & stats, exclude from strict blind comparison & cache
      cell.status = "model_mismatch";
      cell.proseText = candidateText;
      cell.proseChars = candidateText.length;
      cell.error =
        dispatch.modelConsistencyNote ||
        `上游实际返回模型「${dispatch.actualModel}」与请求模型「${dispatch.requestedModel}」不一致，不写入成功缓存、不混入严格同模型盲评。`;
      cell.errorKind = "actual_model_mismatch";
    } else if (dispatch.ok && candidateText) {
      cell.status = "ok";
      cell.proseText = candidateText;
      cell.proseChars = candidateText.length;
      writeProseCache(
        {
          cacheKey: plan.cacheKey,
          savedAt: new Date().toISOString(),
          caseId: plan.caseId,
          inputId: plan.inputId,
          arm: plan.arm,
          requestedModel: dispatch.requestedModel,
          actualModel: dispatch.actualModel,
          actualModelKnown: dispatch.actualModelKnown,
          modelConsistency: dispatch.modelConsistency,
          finishReason: dispatch.finishReason,
          truncated: false,
          durationMs: dispatch.durationMs,
          promptTokens: dispatch.promptTokens,
          completionTokens: dispatch.completionTokens,
          estCostUsd: dispatch.estCostUsd,
          proseText: candidateText,
          rawText: dispatch.rawText,
          thinking: dispatch.thinking,
        },
        params.rootDir
      );
    } else {
      cell.status = "failed";
      cell.error = dispatch.error || "正文生成失败";
      cell.errorKind = dispatch.errorKind || "api_error";
    }

    run.updatedAt = new Date().toISOString();
    run.metrics = summarizeProseMetrics(initialCells, Date.now() - startedAt);
    saveBatch0Run(run, params.rootDir);
    params.onUpdate?.(clonePlain(run));
  }

  run.updatedAt = new Date().toISOString();
  run.completedAt = run.updatedAt;
  run.metrics = summarizeProseMetrics(initialCells, Date.now() - startedAt);
  if (run.stopReason === "manual_stop") {
    run.status = "stopped";
  } else if (
    run.metrics.failedUnits > 0 ||
    run.metrics.incompleteUnits > 0 ||
    run.metrics.modelMismatchUnits > 0 ||
    run.metrics.skippedBudgetUnits > 0
  ) {
    run.status = "partial";
  } else {
    run.status = "completed";
  }
  saveBatch0Run(run, params.rootDir);
  params.onUpdate?.(clonePlain(run));
  return run;
}

export function startBatch0ProseRunAsync(
  params: Omit<RunBatch0ProseCompareParams, "signal" | "onUpdate">
): Batch0RunRecord {
  const controller = new AbortController();
  let latestSnapshot: Batch0RunRecord | null = null;

  const promise = runBatch0ProseCompare({
    ...params,
    signal: controller.signal,
    onUpdate: (snap) => {
      latestSnapshot = snap;
      const entry = activeBatch0Runs.get(snap.runId);
      if (entry) {
        entry.snapshot = snap;
      } else if (snap.status === "running") {
        activeBatch0Runs.set(snap.runId, { controller, snapshot: snap });
      }
    },
  });

  const initialSnap = latestSnapshot as Batch0RunRecord | null;
  if (!initialSnap) {
    throw new Error("启动 Batch 0 正文对照实验失败。");
  }
  if (initialSnap.status === "running") {
    activeBatch0Runs.set(initialSnap.runId, { controller, snapshot: initialSnap });
  }
  promise
    .then((finalRun) => {
      activeBatch0Runs.delete(finalRun.runId);
    })
    .catch(() => {
      activeBatch0Runs.delete(initialSnap.runId);
    });

  return clonePlain(initialSnap);
}

// ---------------------------------------------------------------------------
// 2. Fixed-Prose Continuous Real Sync Replay (Pack 3)
// ---------------------------------------------------------------------------

function appendTurnToContext(
  baseCtx: HarvestedContext,
  floor: number,
  swipeId: number,
  playerInput: string,
  assistantProse: string
): HarvestedContext {
  const nextCtx = clonePlain(baseCtx);
  const userFloor = Math.max(0, floor - 1);
  nextCtx.recentTurns.push(
    {
      floor: userFloor,
      role: "user",
      summary: playerInput.slice(0, 80),
      proseExcerpt: playerInput,
      rawLength: playerInput.length,
      cleanProseLength: playerInput.length,
      swipeId: 0,
    },
    {
      floor,
      role: "assistant",
      summary: assistantProse.slice(0, 80),
      proseExcerpt: assistantProse,
      rawLength: assistantProse.length,
      cleanProseLength: assistantProse.length,
      swipeId,
    }
  );
  if (nextCtx.recentTurns.length > 16) {
    nextCtx.recentTurns = nextCtx.recentTurns.slice(-16);
  }
  nextCtx.latestUserText = playerInput;
  nextCtx.latestAssistantTurn = {
    floor,
    role: "assistant",
    summary: assistantProse.slice(0, 80),
    proseExcerpt: assistantProse,
    rawLength: assistantProse.length,
    cleanProseLength: assistantProse.length,
    swipeId,
  };
  nextCtx.lastFloor = floor;
  nextCtx.totalFloors = Math.max(nextCtx.totalFloors + 2, floor + 1);
  nextCtx.assistantTurnCount = (nextCtx.assistantTurnCount || 0) + 1;
  nextCtx.lastIsUser = false;
  nextCtx.recentScanText = `${playerInput}\n${assistantProse}`;
  return nextCtx;
}

function formatFunnelBrief(state: NdeV5State): string {
  const f = state.macro.funnel;
  if (!f) return "spread";
  if (f.mode === "converged" && f.converged) {
    return `converged(${f.converged.focus}, unengaged=${f.converged.unengagedBoxes})`;
  }
  if (f.mode === "candidate" && f.candidate) {
    return `candidate(${f.candidate.focus}, engaged=${f.candidate.engagedTurns})`;
  }
  if (f.mode === "directed" && f.directed) {
    return `directed(${f.directed.title})`;
  }
  return "spread";
}

function tryParseSyncJson(parsedJson: unknown, cleanText: string, rawText: string): unknown {
  if (parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson)) {
    return parsedJson;
  }
  const text = (cleanText || rawText || "").trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export interface RunBatch0SyncReplayParams {
  chainIds?: string[];
  expectedSyncModel?: string;
  /** Default true: hard-stop a chain immediately on the first natural Brain wakeup (0 Brain calls). */
  stopOnBrainWakeup?: boolean;
  /** Default false: counterfactual mode that continues after wakeup and explicitly marks post-wakeup turns. */
  continueAfterWakeup?: boolean;
  /**
   * Default false: fixed-prose Sync replay does NOT fabricate historical @D0 spark exposure.
   * When explicitly enabled (true), simulates compileAdvisoryCompass + incrementShownSparks and marks exposed IDs distinctly.
   */
  simulateD0Exposure?: boolean;
  maxCalls?: number;
  maxBudgetUsd?: number;
  rootDir?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onUpdate?: (snapshot: Batch0RunRecord) => void;
}

export async function runBatch0SyncReplay(
  params: RunBatch0SyncReplayParams = {}
): Promise<Batch0RunRecord> {
  const cfg = loadEvalConfig(params.rootDir);
  const knownSecrets = collectConfigSecrets(cfg);
  const roleCfg = resolveEffectiveRoleConfig(cfg, "sync");
  const rolePreflight = inspectRolePreflight(cfg, "sync", {
    expectedModel: params.expectedSyncModel,
    fetchImpl: params.fetchImpl,
  });
  const modelFp = buildModelFingerprint(cfg);
  const roleFingerprint = modelFp.roles.sync;
  const codeFingerprint = computeCodeFingerprint();

  const allChains = getBatch0SyncReplayChains();
  const requestedSet =
    Array.isArray(params.chainIds) && params.chainIds.length > 0
      ? new Set(params.chainIds)
      : new Set(allChains.filter((c) => c.category === "core_pack3").map((c) => c.chainId));
  const selectedChains = allChains.filter((c) => requestedSet.has(c.chainId));

  const stopOnBrainWakeup = params.stopOnBrainWakeup !== false;
  const continueAfterWakeup = Boolean(params.continueAfterWakeup);
  const simulateD0Exposure = Boolean(params.simulateD0Exposure);
  const exposureMode = simulateD0Exposure ? "simulated_d0_exposure" : "no_fabricated_exposure";

  const budget = resolveBatch0ExecutionBudget(cfg, 30, {
    maxCalls: params.maxCalls,
    maxBudgetUsd: params.maxBudgetUsd,
  });

  const runId = makeBatch0Id("B0S");
  const createdAt = new Date().toISOString();
  const startedAt = Date.now();

  const chainResults: Batch0SyncReplayChainResult[] = selectedChains.map((ch) => ({
    chainId: ch.chainId,
    title: ch.title,
    category: ch.category,
    stateOrigin: ch.stateOrigin,
    stateOriginNote: ch.stateOriginNote,
    researchGoal: ch.researchGoal,
    baseFloor: ch.baseFloor,
    effectiveOptions: { ...ch.effectiveOptions },
    sampleFingerprint: ch.sampleFingerprint,
    stoppedOnWakeup: false,
    stopWakeupFloor: null,
    stopWakeupKind: null,
    stopWakeupReason: null,
    turns: [],
  }));

  const run: Batch0RunRecord = {
    runId,
    kind: "sync_replay",
    pack: "sync_replay",
    packLabel: packLabelOf("sync_replay"),
    createdAt,
    updatedAt: createdAt,
    status: "running",
    maxCalls: budget.maxCalls,
    maxBudgetUsd: budget.maxBudgetUsd,
    executionBudget: budget,
    ...(params.expectedSyncModel?.trim()
      ? { expectedModel: params.expectedSyncModel.trim() }
      : {}),
    stopOnBrainWakeup,
    continueAfterWakeup,
    simulateD0Exposure,
    codeFingerprint,
    modelFingerprintHash: modelFp.hash,
    rolePreflight,
    roleFingerprint,
    syncChains: chainResults,
    metrics: summarizeSyncMetrics(chainResults, 0),
  };

  if (!rolePreflight.ready || !rolePreflight.expectedModelMatches) {
    const reason =
      rolePreflight.expectedModelError ||
      rolePreflight.readyError ||
      "Sync 角色配置未就绪，已在请求前拦截（0 次网络请求）。";
    run.status = "failed_preflight";
    run.stopReason = reason;
    run.updatedAt = new Date().toISOString();
    run.completedAt = run.updatedAt;
    run.metrics = summarizeSyncMetrics(chainResults, Date.now() - startedAt);
    saveBatch0Run(run, params.rootDir);
    params.onUpdate?.(clonePlain(run));
    return run;
  }

  saveBatch0Run(run, params.rootDir);
  params.onUpdate?.(clonePlain(run));

  let httpCalls = 0;
  let knownSpentUsd = 0;

  for (let cIdx = 0; cIdx < selectedChains.length; cIdx += 1) {
    const chainSpec = selectedChains[cIdx];
    const chainRes = chainResults[cIdx];
    const chainOpts = chainSpec.effectiveOptions;
    const autoApiSettings = {
      ...createDefaultApiSettings(),
      brainTriggerMode: "auto" as const,
      brainCooldownTurns: chainOpts.brainCooldownTurns,
      d0PressureMode: chainOpts.d0PressureMode,
      d0RespectClimaxBlank: chainOpts.d0RespectClimaxBlank,
      d0MaxPlotSparks: chainOpts.d0MaxPlotSparks,
    };

    let state = clonePlain(chainSpec.initialState);
    let ctx = clonePlain(chainSpec.baseCtx);
    let passedNaturalWakeup = false;

    for (const turn of chainSpec.turns) {
      const makeSkippedTurn = (
        status: "aborted" | "skipped_budget" | "skipped_wakeup",
        finishReason: string,
        error?: string,
        errorKind?: string
      ): Batch0SyncReplayTurnResult => ({
        turnIndex: turn.turnIndex,
        floor: turn.floor,
        swipeId: turn.swipeId,
        playerInput: turn.playerInput,
        assistantProse: turn.assistantProse,
        observationNotes: turn.observationNotes,
        observeCrossSceneNoImprovSeed: Boolean(turn.observeCrossSceneNoImprovSeed),
        counterfactualSkippedBrainReplan: status === "skipped_wakeup" ? false : passedNaturalWakeup,
        exposureMode,
        status,
        actualNetworkDispatches: 0,
        blockedAutoRetry: false,
        blockedRedirect: false,
        blockedPreFlight: false,
        httpStatus: null,
        requestedModel: rolePreflight.effectiveModel,
        actualModel: "unknown",
        actualModelKnown: false,
        modelConsistency: "unknown",
        finishReason,
        truncated: false,
        durationMs: 0,
        promptTokens: 0,
        completionTokens: 0,
        estCostUsd: 0,
        rawText: "",
        cleanText: "",
        thinking: "",
        parsedSync: null,
        ...(error ? { error } : {}),
        ...(errorKind ? { errorKind } : {}),
        funnelBefore: formatFunnelBrief(state),
        funnelAfter: formatFunnelBrief(state),
        sparksBeforeSummary: state.macro.sparks.map((s) => ({
          id: s.id,
          status: s.status,
          focusTag: s.focusTag,
          shownCount: s.shownCount || 0,
        })),
        sparksAfterSummary: state.macro.sparks.map((s) => ({
          id: s.id,
          status: s.status,
          focusTag: s.focusTag,
          shownCount: s.shownCount || 0,
        })),
        clocksBefore: state.macro.clocks.map((cl) => ({
          id: cl.id,
          progress: cl.progress,
          maxSteps: cl.maxSteps,
        })),
        clocksAfter: state.macro.clocks.map((cl) => ({
          id: cl.id,
          progress: cl.progress,
          maxSteps: cl.maxSteps,
        })),
        factsAdded: [],
        wakeupDecision: null,
        systemPrompt: "",
        userPrompt: "",
      });

      if (params.signal?.aborted) {
        chainRes.turns.push(makeSkippedTurn("aborted", "aborted", "任务已手动停止", "aborted"));
        run.stopReason = "manual_stop";
        break;
      }

      if (httpCalls >= budget.maxCalls) {
        chainRes.turns.push(
          makeSkippedTurn(
            "skipped_budget",
            "budget_limit",
            `已达到 maxCalls=${budget.maxCalls} 上限`,
            "budget_limit"
          )
        );
        run.stopReason = `max_calls_reached (${budget.maxCalls})`;
        break;
      }

      if (knownSpentUsd >= budget.maxBudgetUsd) {
        chainRes.turns.push(
          makeSkippedTurn(
            "skipped_budget",
            "budget_usd_limit",
            `已达到预算上限 maxBudgetUsd=$${budget.maxBudgetUsd.toFixed(4)}（已消耗 $${knownSpentUsd.toFixed(4)}）`,
            "budget_usd_limit"
          )
        );
        run.stopReason = `max_budget_usd_reached ($${budget.maxBudgetUsd.toFixed(4)})`;
        break;
      }

      const turnCtx = appendTurnToContext(
        ctx,
        turn.floor,
        turn.swipeId,
        turn.playerInput,
        turn.assistantProse
      );

      // Fixed-prose Sync replay does NOT fabricate exposure by default.
      // Only when explicitly requested via `simulateD0Exposure=true`, simulate @D0 exposure and mark it separately.
      let promptState = state;
      let simulatedExposedSparkIds: string[] | undefined;
      if (simulateD0Exposure) {
        const simCompiled = compileAdvisoryCompass(state, {
          d0PressureMode: chainOpts.d0PressureMode,
          d0RespectClimaxBlank: chainOpts.d0RespectClimaxBlank,
          d0MaxPlotSparks: chainOpts.d0MaxPlotSparks,
          hasExplicitDirectorNote: false,
          latestUserInput: turn.playerInput,
        });
        simulatedExposedSparkIds = [...simCompiled.selectedSparkIds];
        if (simulatedExposedSparkIds.length > 0) {
          promptState = incrementShownSparks(state, simulatedExposedSparkIds, turn.floor);
        }
      }

      const { systemPrompt, userPrompt } = buildSyncPrompt(turnCtx, promptState, {
        d0PressureMode: chainOpts.d0PressureMode,
        d0RespectClimaxBlank: chainOpts.d0RespectClimaxBlank,
        d0MaxPlotSparks: chainOpts.d0MaxPlotSparks,
      });

      const funnelBefore = formatFunnelBrief(state);
      const funnelModeBefore = state.macro.funnel?.mode || "spread";
      const sparksBeforeSummary = state.macro.sparks.map((s) => ({
        id: s.id,
        status: s.status,
        focusTag: s.focusTag,
        shownCount: s.shownCount || 0,
      }));
      const clocksBefore = state.macro.clocks.map((cl) => ({
        id: cl.id,
        progress: cl.progress,
        maxSteps: cl.maxSteps,
      }));
      const factsCountBefore = state.micro.recentFacts.length;

      const dispatch = await executeStrictSingleDispatch({
        role: "sync",
        roleCfg,
        knownSecrets,
        systemPrompt,
        userPrompt,
        expectJson: true,
        chatSessionId: `batch0_sync_${chainSpec.chainId}_T${turn.turnIndex}`,
        expectedModel: params.expectedSyncModel,
        fetchImpl: params.fetchImpl,
        signal: params.signal,
        guardLabel: `Batch 0 Sync 回放 ${chainSpec.chainId} T${turn.turnIndex}`,
        failOnEmptyText: true,
      });

      httpCalls += dispatch.actualNetworkDispatches;
      if (dispatch.actualNetworkDispatches > 0 && dispatch.estCostUsd !== null) {
        knownSpentUsd += dispatch.estCostUsd;
      }

      let parsedSync: SyncCheckResult | null = null;
      let validationError: string | undefined;
      let wakeupDecision: BrainWakeupDecision | null = null;
      let nextState = state;
      let turnStatus: Batch0SyncReplayTurnResult["status"] = "failed";

      if (dispatch.aborted) {
        turnStatus = "aborted";
        run.stopReason = "manual_stop";
      } else if (dispatch.ok && dispatch.truncated) {
        turnStatus = "incomplete";
        validationError = `Sync 输出达到 token 上限被截断（finish_reason=${dispatch.finishReason}），未提交状态、未自动重试。`;
      } else if (dispatch.ok && dispatch.modelConsistency === "mismatch") {
        turnStatus = "model_mismatch";
        validationError =
          dispatch.modelConsistencyNote ||
          `Sync 上游实际模型「${dispatch.actualModel}」与请求模型「${dispatch.requestedModel}」不一致，未提交状态。`;
      } else if (dispatch.ok) {
        const rawJson = tryParseSyncJson(dispatch.parsedJson, dispatch.cleanText, dispatch.rawText);
        const validated = validateAndSanitizeSyncResult(rawJson, {
          finishReason: dispatch.finishReason,
          knownSparkIds: promptState.macro.sparks.map((s) => s.id),
        });
        if (validated.ok && validated.value) {
          parsedSync = validated.value;
          const applied = applySyncResult(
            promptState,
            parsedSync,
            turn.floor,
            turn.swipeId,
            chainOpts.brainCooldownTurns,
            {
              d0PressureMode: chainOpts.d0PressureMode,
              d0RespectClimaxBlank: chainOpts.d0RespectClimaxBlank,
              d0MaxPlotSparks: chainOpts.d0MaxPlotSparks,
              playerName: turnCtx.userName,
            }
          );
          nextState = applied.state;
          wakeupDecision = evaluateBrainWakeup(nextState, autoApiSettings, turn.floor, false, {
            isBlankOrMinimalCard: false,
            assistantTurnCount: turnCtx.assistantTurnCount,
          });
          turnStatus = "ok";
        } else {
          validationError = validated.reason || "Sync 返回格式校验未通过";
          turnStatus = "failed";
        }
      }

      const funnelAfter = formatFunnelBrief(nextState);
      const funnelModeAfter = nextState.macro.funnel?.mode || "spread";
      const factsAdded = nextState.micro.recentFacts.slice(factsCountBefore).map((f) => ({
        content: f.fact,
        epistemic: f.epistemicType,
        holders: f.holders,
        involved: f.involvedEntities,
      }));

      let crossSceneObs: Batch0SyncReplayTurnResult["crossSceneNoImprovSeedObservation"];
      if (parsedSync && (turn.observeCrossSceneNoImprovSeed || funnelModeBefore === "converged")) {
        const improvBlank = !String(parsedSync.improv_seed || "").trim();
        const droppedToSpread = funnelModeBefore === "converged" && funnelModeAfter === "spread";
        const isTargetCase =
          Boolean(parsedSync.scene_shifted) &&
          parsedSync.player_stance === "investing" &&
          improvBlank;
        if (turn.observeCrossSceneNoImprovSeed || (funnelModeBefore === "converged" && isTargetCase)) {
          crossSceneObs = {
            triggered: isTargetCase,
            funnelDroppedToSpread: droppedToSpread,
            improvSeedWasBlank: improvBlank,
            note:
              droppedToSpread && improvBlank
                ? "观测命中：Sync 合理留空 improv_seed（无盒外新素材，不强求捏造），生产 funnel.ts 在 Converged 跨场 investing 下退回了 Spread。"
                : improvBlank
                  ? "观测记录：Sync 合理留空 improv_seed，漏斗未发生 Converged→Spread 回退。"
                  : `观测记录：Sync 填入了 improv_seed（「${String(parsedSync.improv_seed).slice(0, 60)}」）。`,
          };
        }
      }

      chainRes.turns.push({
        turnIndex: turn.turnIndex,
        floor: turn.floor,
        swipeId: turn.swipeId,
        playerInput: turn.playerInput,
        assistantProse: turn.assistantProse,
        observationNotes: turn.observationNotes,
        observeCrossSceneNoImprovSeed: Boolean(turn.observeCrossSceneNoImprovSeed),
        counterfactualSkippedBrainReplan: passedNaturalWakeup,
        exposureMode,
        ...(simulatedExposedSparkIds ? { simulatedExposedSparkIds } : {}),
        status: turnStatus,
        actualNetworkDispatches: dispatch.actualNetworkDispatches,
        blockedAutoRetry: dispatch.blockedAutoRetry,
        blockedRedirect: dispatch.blockedRedirect,
        blockedPreFlight: dispatch.blockedPreFlight,
        httpStatus: dispatch.httpStatus,
        requestedModel: dispatch.requestedModel,
        actualModel: dispatch.actualModel,
        actualModelKnown: dispatch.actualModelKnown,
        modelConsistency: dispatch.modelConsistency,
        ...(dispatch.modelConsistencyNote
          ? { modelConsistencyNote: dispatch.modelConsistencyNote }
          : {}),
        finishReason: dispatch.finishReason,
        truncated: dispatch.truncated,
        durationMs: dispatch.durationMs,
        promptTokens: dispatch.promptTokens,
        completionTokens: dispatch.completionTokens,
        estCostUsd: dispatch.estCostUsd,
        rawText: dispatch.rawText,
        cleanText: dispatch.cleanText,
        thinking: dispatch.thinking,
        parsedSync,
        ...(validationError ? { validationError } : {}),
        ...(dispatch.error ? { error: dispatch.error } : {}),
        ...(dispatch.errorKind ? { errorKind: dispatch.errorKind } : {}),
        funnelBefore,
        funnelAfter,
        sparksBeforeSummary,
        sparksAfterSummary: nextState.macro.sparks.map((s) => ({
          id: s.id,
          status: s.status,
          focusTag: s.focusTag,
          shownCount: s.shownCount || 0,
        })),
        clocksBefore,
        clocksAfter: nextState.macro.clocks.map((cl) => ({
          id: cl.id,
          progress: cl.progress,
          maxSteps: cl.maxSteps,
        })),
        factsAdded,
        wakeupDecision,
        ...(crossSceneObs ? { crossSceneNoImprovSeedObservation: crossSceneObs } : {}),
        systemPrompt,
        userPrompt,
      });

      state = nextState;
      ctx = turnCtx;
      run.updatedAt = new Date().toISOString();
      run.metrics = summarizeSyncMetrics(chainResults, Date.now() - startedAt);
      saveBatch0Run(run, params.rootDir);
      params.onUpdate?.(clonePlain(run));

      if (turnStatus === "aborted") break;

      if (wakeupDecision?.shouldWake) {
        if (!passedNaturalWakeup) {
          chainRes.stopWakeupFloor = turn.floor;
          chainRes.stopWakeupKind = wakeupDecision.kind;
          chainRes.stopWakeupReason = wakeupDecision.reason;
        }
        if (stopOnBrainWakeup && !continueAfterWakeup) {
          chainRes.stoppedOnWakeup = true;
          const remaining = chainSpec.turns.filter((t) => t.turnIndex > turn.turnIndex);
          for (const rem of remaining) {
            chainRes.turns.push({
              turnIndex: rem.turnIndex,
              floor: rem.floor,
              swipeId: rem.swipeId,
              playerInput: rem.playerInput,
              assistantProse: rem.assistantProse,
              observationNotes: rem.observationNotes,
              observeCrossSceneNoImprovSeed: Boolean(rem.observeCrossSceneNoImprovSeed),
              counterfactualSkippedBrainReplan: false,
              exposureMode,
              status: "skipped_wakeup",
              actualNetworkDispatches: 0,
              blockedAutoRetry: false,
              blockedRedirect: false,
              blockedPreFlight: false,
              httpStatus: null,
              requestedModel: rolePreflight.effectiveModel,
              actualModel: "unknown",
              actualModelKnown: false,
              modelConsistency: "unknown",
              finishReason: "stopped_on_brain_wakeup",
              truncated: false,
              durationMs: 0,
              promptTokens: 0,
              completionTokens: 0,
              estCostUsd: 0,
              rawText: "",
              cleanText: "",
              thinking: "",
              parsedSync: null,
              funnelBefore: formatFunnelBrief(state),
              funnelAfter: formatFunnelBrief(state),
              sparksBeforeSummary: state.macro.sparks.map((s) => ({
                id: s.id,
                status: s.status,
                focusTag: s.focusTag,
                shownCount: s.shownCount || 0,
              })),
              sparksAfterSummary: state.macro.sparks.map((s) => ({
                id: s.id,
                status: s.status,
                focusTag: s.focusTag,
                shownCount: s.shownCount || 0,
              })),
              clocksBefore: state.macro.clocks.map((cl) => ({
                id: cl.id,
                progress: cl.progress,
                maxSteps: cl.maxSteps,
              })),
              clocksAfter: state.macro.clocks.map((cl) => ({
                id: cl.id,
                progress: cl.progress,
                maxSteps: cl.maxSteps,
              })),
              factsAdded: [],
              wakeupDecision: null,
              systemPrompt: "",
              userPrompt: "",
            });
          }
          break;
        } else {
          passedNaturalWakeup = true;
        }
      }
    }

    if (params.signal?.aborted) break;
  }

  run.updatedAt = new Date().toISOString();
  run.completedAt = run.updatedAt;
  run.metrics = summarizeSyncMetrics(chainResults, Date.now() - startedAt);
  if (run.stopReason === "manual_stop") {
    run.status = "stopped";
  } else if (
    run.metrics.failedUnits > 0 ||
    run.metrics.incompleteUnits > 0 ||
    run.metrics.modelMismatchUnits > 0 ||
    run.metrics.skippedBudgetUnits > 0
  ) {
    run.status = "partial";
  } else {
    run.status = "completed";
  }
  saveBatch0Run(run, params.rootDir);
  params.onUpdate?.(clonePlain(run));
  return run;
}

export function startBatch0SyncReplayAsync(
  params: Omit<RunBatch0SyncReplayParams, "signal" | "onUpdate">
): Batch0RunRecord {
  const controller = new AbortController();
  let latestSnapshot: Batch0RunRecord | null = null;

  const promise = runBatch0SyncReplay({
    ...params,
    signal: controller.signal,
    onUpdate: (snap) => {
      latestSnapshot = snap;
      const entry = activeBatch0Runs.get(snap.runId);
      if (entry) {
        entry.snapshot = snap;
      } else if (snap.status === "running") {
        activeBatch0Runs.set(snap.runId, { controller, snapshot: snap });
      }
    },
  });

  const initialSnap = latestSnapshot as Batch0RunRecord | null;
  if (!initialSnap) {
    throw new Error("启动 Batch 0 真 Sync 回放失败。");
  }
  if (initialSnap.status === "running") {
    activeBatch0Runs.set(initialSnap.runId, { controller, snapshot: initialSnap });
  }
  promise
    .then((finalRun) => {
      activeBatch0Runs.delete(finalRun.runId);
    })
    .catch(() => {
      activeBatch0Runs.delete(initialSnap.runId);
    });

  return clonePlain(initialSnap);
}

// ---------------------------------------------------------------------------
// 3. Sister Small-Pizza Turn-by-Turn Interactive Experiment (Pack 4)
// ---------------------------------------------------------------------------

function saveSmallPizzaSession(session: Batch0SmallPizzaSession, rootDir?: string): void {
  const safeId = assertSafeBatch0Id(session.sessionId, "Small-Pizza sessionId");
  const dir = getBatch0PizzaDir(rootDir);
  ensureDir(dir);
  const filePath = assertInsideDir(dir, join(dir, `${safeId}.json`));
  writeFileSync(filePath, JSON.stringify(session, null, 2), "utf-8");
}

export function createSmallPizzaSession(rootDir?: string): Batch0SmallPizzaSession {
  const cfg = getBatch0SmallPizzaConfig();
  const now = new Date().toISOString();
  const session: Batch0SmallPizzaSession = {
    sessionId: makeBatch0Id("B0Z"),
    title: cfg.title,
    caseId: cfg.caseId,
    refFile: cfg.refFile,
    sampleFingerprint: cfg.sampleFingerprint,
    effectiveOptions: { ...cfg.effectiveOptions },
    sharedContext: clonePlain(cfg.sharedContext),
    createdAt: now,
    updatedAt: now,
    baseFloor: cfg.baseFloor,
    currentFloor: cfg.baseFloor,
    maxTurnsBudget: cfg.maxTurnsBudget,
    stoppedOnWakeup: false,
    stopWakeupReason: null,
    stopWakeupKind: null,
    pendingSyncRetry: null,
    brainHttpDispatches: 0,
    judgeHttpDispatches: 0,
    totalProseHttpDispatches: 0,
    totalSyncHttpDispatches: 0,
    knownCostUsd: 0,
    unknownCostDispatches: 0,
    recommendedInputs: cfg.recommendedInputs.map((r) => ({ ...r })),
    evaluationCriteria: [...cfg.evaluationCriteria],
    state: clonePlain(cfg.initialState),
    ctx: clonePlain(cfg.baseCtx),
    turns: [],
  };
  saveSmallPizzaSession(session, rootDir);
  return session;
}

export function loadSmallPizzaSession(
  sessionId: string,
  rootDir?: string
): Batch0SmallPizzaSession | null {
  if (!SAFE_BATCH0_ID_RE.test(String(sessionId || ""))) return null;
  const dir = getBatch0PizzaDir(rootDir);
  const filePath = assertInsideDir(dir, join(dir, `${sessionId}.json`));
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as Batch0SmallPizzaSession;
    // Backward compatibility fill for sessions created before Task A hardening
    if (parsed) {
      const cfg = getBatch0SmallPizzaConfig();
      if (!parsed.effectiveOptions) parsed.effectiveOptions = { ...cfg.effectiveOptions };
      if (!parsed.sharedContext) parsed.sharedContext = clonePlain(cfg.sharedContext);
      if (parsed.pendingSyncRetry === undefined) parsed.pendingSyncRetry = null;
      if (typeof parsed.knownCostUsd !== "number") parsed.knownCostUsd = 0;
      if (typeof parsed.unknownCostDispatches !== "number") parsed.unknownCostDispatches = 0;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function listSmallPizzaSessions(rootDir?: string): Batch0SmallPizzaSessionSummary[] {
  const dir = getBatch0PizzaDir(rootDir);
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  const items: Batch0SmallPizzaSessionSummary[] = [];
  for (const f of files) {
    try {
      const fullPath = assertInsideDir(dir, join(dir, f));
      const s = JSON.parse(readFileSync(fullPath, "utf-8")) as Batch0SmallPizzaSession;
      if (s && s.sessionId) {
        items.push({
          sessionId: s.sessionId,
          title: s.title,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          turnsCompleted: s.turns.filter((t) => t.settled !== false).length,
          maxTurnsBudget: s.maxTurnsBudget,
          stoppedOnWakeup: s.stoppedOnWakeup,
          stopWakeupReason: s.stopWakeupReason,
          hasPendingSyncRetry: Boolean(s.pendingSyncRetry),
          totalProseHttpDispatches: s.totalProseHttpDispatches,
          totalSyncHttpDispatches: s.totalSyncHttpDispatches,
          knownCostUsd: typeof s.knownCostUsd === "number" ? s.knownCostUsd : 0,
          unknownCostDispatches:
            typeof s.unknownCostDispatches === "number" ? s.unknownCostDispatches : 0,
        });
      }
    } catch {
      // ignore unreadable files
    }
  }
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export interface StepSmallPizzaParams {
  sessionId: string;
  playerInput: string;
  expectedProseModel?: string;
  expectedSyncModel?: string;
  confirmReuseBrain?: boolean;
  maxBudgetUsd?: number;
  allowContinueAfterWakeup?: boolean;
  rootDir?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export type SmallPizzaActionErrorCode =
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "SESSION_BUSY"
  | "PENDING_SYNC_RETRY"
  | "NO_PENDING_SYNC"
  | "BUDGET_LIMIT"
  | "WAKEUP_STOPPED"
  | "PREFLIGHT_BLOCKED";

export type SmallPizzaStepResponse =
  | { ok: true; session: Batch0SmallPizzaSession; turn: Batch0SmallPizzaTurnRecord }
  | { ok: false; error: string; errorCode: SmallPizzaActionErrorCode };

function mapSparksSummary(state: NdeV5State) {
  return state.macro.sparks.map((s) => ({
    id: s.id,
    status: s.status,
    onstage_spark: s.onstage_spark,
    shownCount: s.shownCount || 0,
  }));
}

export async function stepSmallPizzaSession(
  params: StepSmallPizzaParams
): Promise<SmallPizzaStepResponse> {
  const safeId = String(params.sessionId || "").trim();
  if (!SAFE_BATCH0_ID_RE.test(safeId)) {
    return { ok: false, errorCode: "NOT_FOUND", error: "无效的小披萨会话 ID。" };
  }

  // Synchronous per-session mutex BEFORE any await/HTTP to prevent concurrent double-step race
  if (activePizzaSessionLocks.has(safeId)) {
    return {
      ok: false,
      errorCode: "SESSION_BUSY",
      error: "当前小披萨会话正在执行上一轮请求，已拦截并发重复提交（0 次额外网络请求）。",
    };
  }
  activePizzaSessionLocks.add(safeId);

  try {
    const session = loadSmallPizzaSession(safeId, params.rootDir);
    if (!session) {
      return { ok: false, errorCode: "NOT_FOUND", error: "未找到指定的妹妹小披萨会话。" };
    }
    if (session.pendingSyncRetry) {
      return {
        ok: false,
        errorCode: "PENDING_SYNC_RETRY",
        error: `第 ${session.pendingSyncRetry.turnIndex} 轮正文已生成但真 Sync 结算未完成（${session.pendingSyncRetry.lastSyncError}）。严禁携带未结算状态静默继续下一轮；请先显式点击「仅重试本轮 Sync（0 正文请求）」或停止本次会话。`,
      };
    }
    const input = String(params.playerInput || "").trim();
    if (!input) {
      return { ok: false, errorCode: "INVALID_INPUT", error: "请输入玩家本轮交互内容。" };
    }
    const settledTurns = session.turns.filter((t) => t.settled !== false).length;
    if (settledTurns >= session.maxTurnsBudget) {
      return {
        ok: false,
        errorCode: "BUDGET_LIMIT",
        error: `本会话已达到 ${session.maxTurnsBudget} 轮实验预算上限（未发出新请求）。`,
      };
    }
    if (session.stoppedOnWakeup && !params.allowContinueAfterWakeup) {
      return {
        ok: false,
        errorCode: "WAKEUP_STOPPED",
        error: `本会话已在上一轮触发自然 Brain 唤醒并停手（${session.stopWakeupReason || "wakeup"}）。本实验默认不调用 Brain；如需反事实继续请显式勾选允许。`,
      };
    }

    // Dual role preflight & USD budget check BEFORE any HTTP call (0 dispatches on block)
    const cfg = loadEvalConfig(params.rootDir);
    const budget = resolveBatch0ExecutionBudget(cfg, 10, {
      maxBudgetUsd: params.maxBudgetUsd,
    });
    if (session.knownCostUsd >= budget.maxBudgetUsd) {
      return {
        ok: false,
        errorCode: "BUDGET_LIMIT",
        error: `本会话已达预算上限 maxBudgetUsd=$${budget.maxBudgetUsd.toFixed(4)}（已消耗 $${session.knownCostUsd.toFixed(4)}），未发出新请求。`,
      };
    }

    const knownSecrets = collectConfigSecrets(cfg);
    const prosePre = inspectRolePreflight(cfg, "prose", {
      expectedModel: params.expectedProseModel,
      confirmReuseBrain: params.confirmReuseBrain,
      enforceReuseBrainGuard: true,
      fetchImpl: params.fetchImpl,
    });
    const syncPre = inspectRolePreflight(cfg, "sync", {
      expectedModel: params.expectedSyncModel,
      fetchImpl: params.fetchImpl,
    });

    if (
      !prosePre.ready ||
      !prosePre.expectedModelMatches ||
      prosePre.reuseBrainGuardBlocked
    ) {
      return {
        ok: false,
        errorCode: "PREFLIGHT_BLOCKED",
        error:
          prosePre.reuseBrainGuardError ||
          prosePre.expectedModelError ||
          prosePre.readyError ||
          "正文角色未就绪（0 次请求）。",
      };
    }
    if (!syncPre.ready || !syncPre.expectedModelMatches) {
      return {
        ok: false,
        errorCode: "PREFLIGHT_BLOCKED",
        error: syncPre.expectedModelError || syncPre.readyError || "Sync 角色未就绪（0 次请求）。",
      };
    }

    const opts = session.effectiveOptions;
    const turnIndex = settledTurns + 1;
    const userFloor = session.currentFloor + 1;
    const assistantFloor = session.currentFloor + 2;
    const recommendedUsed = session.recommendedInputs.some(
      (r) => r.turnIndex === turnIndex && r.text === input
    );
    const counterfactual = Boolean(session.stoppedOnWakeup && params.allowContinueAfterWakeup);

    const stateBefore = clonePlain(session.state);
    const compiled = compileAdvisoryCompass(stateBefore, {
      d0PressureMode: opts.d0PressureMode,
      d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
      d0MaxPlotSparks: opts.d0MaxPlotSparks,
      hasExplicitDirectorNote: false,
      latestUserInput: input,
    });

    const proseUserPrompt = buildBatch0ProseUserPrompt({
      userName: session.ctx.userName,
      sharedContext: session.sharedContext,
      recentPublicTurns: session.ctx.recentTurns.map((t) => ({
        floor: t.floor,
        role: t.role,
        text: t.proseExcerpt,
      })),
      playerInput: input,
      guidanceBlock: compiled.d0Text,
    });

    const proseRoleCfg = resolveEffectiveRoleConfig(cfg, "prose");
    const proseDispatch = await executeStrictSingleDispatch({
      role: "prose",
      roleCfg: proseRoleCfg,
      knownSecrets,
      systemPrompt: BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT,
      userPrompt: proseUserPrompt,
      expectJson: false,
      chatSessionId: `batch0_pizza_${session.sessionId}_T${turnIndex}_prose`,
      expectedModel: params.expectedProseModel,
      fetchImpl: params.fetchImpl,
      signal: params.signal,
      guardLabel: `小披萨 T${turnIndex} 正文生成`,
      failOnEmptyText: true,
    });
    session.totalProseHttpDispatches += proseDispatch.actualNetworkDispatches;
    if (proseDispatch.actualNetworkDispatches > 0) {
      if (proseDispatch.estCostUsd === null) session.unknownCostDispatches += 1;
      else session.knownCostUsd += proseDispatch.estCostUsd;
    }

    const funnelBefore = formatFunnelBrief(stateBefore);
    const sparksBefore = mapSparksSummary(stateBefore);
    const proseCandidate = (proseDispatch.cleanText || proseDispatch.rawText).trim();

    if (
      !proseDispatch.ok ||
      !proseCandidate ||
      proseDispatch.truncated ||
      proseDispatch.modelConsistency === "mismatch"
    ) {
      const proseStatus: Batch0SmallPizzaTurnRecord["proseStatus"] =
        proseDispatch.ok && proseDispatch.truncated
          ? "incomplete"
          : proseDispatch.ok && proseDispatch.modelConsistency === "mismatch"
            ? "model_mismatch"
            : "failed";
      const proseError =
        proseStatus === "incomplete"
          ? `正文输出因达到 token 上限被截断（finish_reason=${proseDispatch.finishReason}），未进入 Sync、未推进状态。`
          : proseStatus === "model_mismatch"
            ? proseDispatch.modelConsistencyNote || "正文返回模型不一致，未进入 Sync、未推进状态。"
            : proseDispatch.error || "正文生成失败";

      const failedTurn: Batch0SmallPizzaTurnRecord = {
        turnIndex,
        userFloor,
        assistantFloor,
        playerInput: input,
        recommendedInputUsed: recommendedUsed,
        counterfactualSkippedBrainReplan: counterfactual,
        d0StageMode: compiled.stageMode,
        d0SelectedSparkIds: [...compiled.selectedSparkIds],
        d0Text: compiled.d0Text,
        stagedShownSparkIds: [],
        proseStatus,
        proseModel: proseDispatch.requestedModel,
        proseActualModel: proseDispatch.actualModel,
        proseModelConsistency: proseDispatch.modelConsistency,
        proseFinishReason: proseDispatch.finishReason,
        proseTruncated: proseDispatch.truncated,
        proseHttpDispatches: proseDispatch.actualNetworkDispatches,
        proseDurationMs: proseDispatch.durationMs,
        prosePromptTokens: proseDispatch.promptTokens,
        proseCompletionTokens: proseDispatch.completionTokens,
        proseEstCostUsd: proseDispatch.estCostUsd,
        proseText: proseCandidate,
        proseChars: proseCandidate.length,
        proseError,
        syncStatus: "skipped_prose_failed",
        syncModel: syncPre.effectiveModel,
        syncActualModel: "unknown",
        syncModelConsistency: "unknown",
        syncFinishReason: "",
        syncTruncated: false,
        syncHttpDispatches: 0,
        syncDurationMs: 0,
        syncPromptTokens: 0,
        syncCompletionTokens: 0,
        syncEstCostUsd: 0,
        syncRawText: "",
        parsedSync: null,
        syncRetryCount: 0,
        settled: false,
        funnelBefore,
        funnelAfter: funnelBefore,
        sparksBefore,
        sparksAfter: sparksBefore,
        wakeupDecision: null,
        createdAt: new Date().toISOString(),
      };
      session.turns.push(failedTurn);
      session.updatedAt = new Date().toISOString();
      saveSmallPizzaSession(session, params.rootDir);
      return { ok: true, session, turn: failedTurn };
    }

    const proseText = proseCandidate;
    const nextCtx = appendTurnToContext(session.ctx, assistantFloor, 0, input, proseText);

    // Real production orchestrator timing (nde-v5/orchestrator.ts):
    // Stage shown sparks into promptState BEFORE buildSyncPrompt AND pass promptState to applySyncResult.
    const stagedShownSparkIds = [...compiled.selectedSparkIds];
    const promptState =
      stagedShownSparkIds.length > 0
        ? incrementShownSparks(stateBefore, stagedShownSparkIds, assistantFloor)
        : stateBefore;

    const syncPrompts = buildSyncPrompt(nextCtx, promptState, {
      d0PressureMode: opts.d0PressureMode,
      d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
      d0MaxPlotSparks: opts.d0MaxPlotSparks,
    });

    const syncRoleCfg = resolveEffectiveRoleConfig(cfg, "sync");
    const syncDispatch = await executeStrictSingleDispatch({
      role: "sync",
      roleCfg: syncRoleCfg,
      knownSecrets,
      systemPrompt: syncPrompts.systemPrompt,
      userPrompt: syncPrompts.userPrompt,
      expectJson: true,
      chatSessionId: `batch0_pizza_${session.sessionId}_T${turnIndex}_sync`,
      expectedModel: params.expectedSyncModel,
      fetchImpl: params.fetchImpl,
      signal: params.signal,
      guardLabel: `小披萨 T${turnIndex} 真 Sync 结算`,
      failOnEmptyText: true,
    });
    session.totalSyncHttpDispatches += syncDispatch.actualNetworkDispatches;
    if (syncDispatch.actualNetworkDispatches > 0) {
      if (syncDispatch.estCostUsd === null) session.unknownCostDispatches += 1;
      else session.knownCostUsd += syncDispatch.estCostUsd;
    }

    let nextState = stateBefore;
    let parsedSync: SyncCheckResult | null = null;
    let syncStatus: Batch0SmallPizzaTurnRecord["syncStatus"] = "failed";
    let syncError = syncDispatch.error;
    let wakeupDecision: BrainWakeupDecision | null = null;

    if (syncDispatch.ok && syncDispatch.truncated) {
      syncStatus = "incomplete";
      syncError = `Sync 输出因 token 上限截断（finish_reason=${syncDispatch.finishReason}），已挂起等待显式重试 Sync（不自动重试）。`;
    } else if (syncDispatch.ok && syncDispatch.modelConsistency === "mismatch") {
      syncStatus = "model_mismatch";
      syncError =
        syncDispatch.modelConsistencyNote ||
        `Sync 实际模型「${syncDispatch.actualModel}」与请求模型不一致，已挂起等待核查。`;
    } else if (syncDispatch.ok) {
      const rawJson = tryParseSyncJson(
        syncDispatch.parsedJson,
        syncDispatch.cleanText,
        syncDispatch.rawText
      );
      const validated = validateAndSanitizeSyncResult(rawJson, {
        finishReason: syncDispatch.finishReason,
        knownSparkIds: promptState.macro.sparks.map((s) => s.id),
      });
      if (validated.ok && validated.value) {
        parsedSync = validated.value;
        const applied = applySyncResult(
          promptState,
          parsedSync,
          assistantFloor,
          0,
          opts.brainCooldownTurns,
          {
            d0PressureMode: opts.d0PressureMode,
            d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
            d0MaxPlotSparks: opts.d0MaxPlotSparks,
            playerName: nextCtx.userName,
          }
        );
        nextState = applied.state;
        const autoApiSettings = {
          ...createDefaultApiSettings(),
          brainTriggerMode: "auto" as const,
          brainCooldownTurns: opts.brainCooldownTurns,
          d0PressureMode: opts.d0PressureMode,
          d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
          d0MaxPlotSparks: opts.d0MaxPlotSparks,
        };
        wakeupDecision = evaluateBrainWakeup(nextState, autoApiSettings, assistantFloor, false, {
          isBlankOrMinimalCard: false,
          assistantTurnCount: nextCtx.assistantTurnCount,
        });
        syncStatus = "ok";
      } else {
        syncError = validated.reason || "Sync 返回格式校验未通过";
        syncStatus = "failed";
      }
    }

    const settled = syncStatus === "ok";
    const turnRecord: Batch0SmallPizzaTurnRecord = {
      turnIndex,
      userFloor,
      assistantFloor,
      playerInput: input,
      recommendedInputUsed: recommendedUsed,
      counterfactualSkippedBrainReplan: counterfactual,
      d0StageMode: compiled.stageMode,
      d0SelectedSparkIds: [...compiled.selectedSparkIds],
      d0Text: compiled.d0Text,
      stagedShownSparkIds,
      proseStatus: "ok",
      proseModel: proseDispatch.requestedModel,
      proseActualModel: proseDispatch.actualModel,
      proseModelConsistency: proseDispatch.modelConsistency,
      proseFinishReason: proseDispatch.finishReason,
      proseTruncated: false,
      proseHttpDispatches: proseDispatch.actualNetworkDispatches,
      proseDurationMs: proseDispatch.durationMs,
      prosePromptTokens: proseDispatch.promptTokens,
      proseCompletionTokens: proseDispatch.completionTokens,
      proseEstCostUsd: proseDispatch.estCostUsd,
      proseText,
      proseChars: proseText.length,
      syncStatus,
      syncModel: syncDispatch.requestedModel,
      syncActualModel: syncDispatch.actualModel,
      syncModelConsistency: syncDispatch.modelConsistency,
      syncFinishReason: syncDispatch.finishReason,
      syncTruncated: syncDispatch.truncated,
      syncHttpDispatches: syncDispatch.actualNetworkDispatches,
      syncDurationMs: syncDispatch.durationMs,
      syncPromptTokens: syncDispatch.promptTokens,
      syncCompletionTokens: syncDispatch.completionTokens,
      syncEstCostUsd: syncDispatch.estCostUsd,
      syncRawText: syncDispatch.rawText,
      parsedSync,
      ...(syncError ? { syncError } : {}),
      syncRetryCount: 0,
      settled,
      funnelBefore,
      funnelAfter: formatFunnelBrief(settled ? nextState : stateBefore),
      sparksBefore,
      sparksAfter: mapSparksSummary(settled ? nextState : stateBefore),
      wakeupDecision,
      createdAt: new Date().toISOString(),
    };

    if (settled) {
      session.state = nextState;
      session.ctx = nextCtx;
      session.currentFloor = assistantFloor;
      session.pendingSyncRetry = null;
      if (wakeupDecision?.shouldWake && !session.stoppedOnWakeup) {
        session.stoppedOnWakeup = true;
        session.stopWakeupKind = wakeupDecision.kind;
        session.stopWakeupReason = wakeupDecision.reason;
      }
    } else {
      // NEVER silently continue with unsettled state; store pendingSyncRetry for explicit manual Sync-only retry.
      session.pendingSyncRetry = {
        turnIndex,
        userFloor,
        assistantFloor,
        playerInput: input,
        recommendedInputUsed: recommendedUsed,
        counterfactualSkippedBrainReplan: counterfactual,
        d0StageMode: compiled.stageMode,
        d0SelectedSparkIds: [...compiled.selectedSparkIds],
        d0Text: compiled.d0Text,
        stagedShownSparkIds,
        promptState: clonePlain(promptState),
        nextCtx: clonePlain(nextCtx),
        proseModel: proseDispatch.requestedModel,
        proseActualModel: proseDispatch.actualModel,
        proseModelConsistency: proseDispatch.modelConsistency,
        proseFinishReason: proseDispatch.finishReason,
        proseHttpDispatches: proseDispatch.actualNetworkDispatches,
        proseDurationMs: proseDispatch.durationMs,
        prosePromptTokens: proseDispatch.promptTokens,
        proseCompletionTokens: proseDispatch.completionTokens,
        proseEstCostUsd: proseDispatch.estCostUsd,
        proseText,
        proseChars: proseText.length,
        lastSyncError: syncError || "Sync 结算失败",
        retryAttempts: 0,
        createdAt: new Date().toISOString(),
      };
    }

    session.turns.push(turnRecord);
    session.updatedAt = new Date().toISOString();
    saveSmallPizzaSession(session, params.rootDir);

    return { ok: true, session, turn: turnRecord };
  } finally {
    activePizzaSessionLocks.delete(safeId);
  }
}

export interface RetrySmallPizzaSyncParams {
  sessionId: string;
  expectedSyncModel?: string;
  maxBudgetUsd?: number;
  rootDir?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

/**
 * Explicit manual Sync-only retry for a Small-Pizza turn whose prose succeeded but Sync failed.
 * Hard guarantees:
 * - 0 Prose HTTP requests (reuses saved proseText & nextCtx).
 * - At most 1 Sync HTTP request.
 * - Reuses the already-staged `promptState` so `shownCount` is NEVER double-counted!
 */
export async function retrySmallPizzaSync(
  params: RetrySmallPizzaSyncParams
): Promise<SmallPizzaStepResponse> {
  const safeId = String(params.sessionId || "").trim();
  if (!SAFE_BATCH0_ID_RE.test(safeId)) {
    return { ok: false, errorCode: "NOT_FOUND", error: "无效的小披萨会话 ID。" };
  }
  if (activePizzaSessionLocks.has(safeId)) {
    return {
      ok: false,
      errorCode: "SESSION_BUSY",
      error: "当前小披萨会话正在执行操作，已拦截并发重试（0 次额外网络请求）。",
    };
  }
  activePizzaSessionLocks.add(safeId);

  try {
    const session = loadSmallPizzaSession(safeId, params.rootDir);
    if (!session) {
      return { ok: false, errorCode: "NOT_FOUND", error: "未找到指定的妹妹小披萨会话。" };
    }
    const pending = session.pendingSyncRetry;
    if (!pending) {
      return {
        ok: false,
        errorCode: "NO_PENDING_SYNC",
        error: "当前会话没有挂起待重试的 Sync 轮次（0 次网络请求）。",
      };
    }

    const cfg = loadEvalConfig(params.rootDir);
    const budget = resolveBatch0ExecutionBudget(cfg, 10, {
      maxBudgetUsd: params.maxBudgetUsd,
    });
    if (session.knownCostUsd >= budget.maxBudgetUsd) {
      return {
        ok: false,
        errorCode: "BUDGET_LIMIT",
        error: `本会话已达预算上限 maxBudgetUsd=$${budget.maxBudgetUsd.toFixed(4)}（已消耗 $${session.knownCostUsd.toFixed(4)}），未发出 Sync 重试请求。`,
      };
    }

    const knownSecrets = collectConfigSecrets(cfg);
    const syncPre = inspectRolePreflight(cfg, "sync", {
      expectedModel: params.expectedSyncModel,
      fetchImpl: params.fetchImpl,
    });
    if (!syncPre.ready || !syncPre.expectedModelMatches) {
      return {
        ok: false,
        errorCode: "PREFLIGHT_BLOCKED",
        error: syncPre.expectedModelError || syncPre.readyError || "Sync 角色未就绪（0 次请求）。",
      };
    }

    const opts = session.effectiveOptions;
    const promptState = clonePlain(pending.promptState);
    const nextCtx = clonePlain(pending.nextCtx);
    const syncPrompts = buildSyncPrompt(nextCtx, promptState, {
      d0PressureMode: opts.d0PressureMode,
      d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
      d0MaxPlotSparks: opts.d0MaxPlotSparks,
    });

    const syncRoleCfg = resolveEffectiveRoleConfig(cfg, "sync");
    const syncDispatch = await executeStrictSingleDispatch({
      role: "sync",
      roleCfg: syncRoleCfg,
      knownSecrets,
      systemPrompt: syncPrompts.systemPrompt,
      userPrompt: syncPrompts.userPrompt,
      expectJson: true,
      chatSessionId: `batch0_pizza_${session.sessionId}_T${pending.turnIndex}_sync_retry_${pending.retryAttempts + 1}`,
      expectedModel: params.expectedSyncModel,
      fetchImpl: params.fetchImpl,
      signal: params.signal,
      guardLabel: `小披萨 T${pending.turnIndex} 手动重试 Sync`,
      failOnEmptyText: true,
    });

    session.totalSyncHttpDispatches += syncDispatch.actualNetworkDispatches;
    if (syncDispatch.actualNetworkDispatches > 0) {
      if (syncDispatch.estCostUsd === null) session.unknownCostDispatches += 1;
      else session.knownCostUsd += syncDispatch.estCostUsd;
    }

    let nextState = session.state;
    let parsedSync: SyncCheckResult | null = null;
    let syncStatus: Batch0SmallPizzaTurnRecord["syncStatus"] = "failed";
    let syncError = syncDispatch.error;
    let wakeupDecision: BrainWakeupDecision | null = null;

    if (syncDispatch.ok && syncDispatch.truncated) {
      syncStatus = "incomplete";
      syncError = `Sync 重试输出达到 token 上限被截断（finish_reason=${syncDispatch.finishReason}），仍未提交状态。`;
    } else if (syncDispatch.ok && syncDispatch.modelConsistency === "mismatch") {
      syncStatus = "model_mismatch";
      syncError = syncDispatch.modelConsistencyNote || "Sync 重试返回模型不一致，仍未提交状态。";
    } else if (syncDispatch.ok) {
      const rawJson = tryParseSyncJson(
        syncDispatch.parsedJson,
        syncDispatch.cleanText,
        syncDispatch.rawText
      );
      const validated = validateAndSanitizeSyncResult(rawJson, {
        finishReason: syncDispatch.finishReason,
        knownSparkIds: promptState.macro.sparks.map((s) => s.id),
      });
      if (validated.ok && validated.value) {
        parsedSync = validated.value;
        const applied = applySyncResult(
          promptState,
          parsedSync,
          pending.assistantFloor,
          0,
          opts.brainCooldownTurns,
          {
            d0PressureMode: opts.d0PressureMode,
            d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
            d0MaxPlotSparks: opts.d0MaxPlotSparks,
            playerName: nextCtx.userName,
          }
        );
        nextState = applied.state;
        const autoApiSettings = {
          ...createDefaultApiSettings(),
          brainTriggerMode: "auto" as const,
          brainCooldownTurns: opts.brainCooldownTurns,
          d0PressureMode: opts.d0PressureMode,
          d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
          d0MaxPlotSparks: opts.d0MaxPlotSparks,
        };
        wakeupDecision = evaluateBrainWakeup(
          nextState,
          autoApiSettings,
          pending.assistantFloor,
          false,
          {
            isBlankOrMinimalCard: false,
            assistantTurnCount: nextCtx.assistantTurnCount,
          }
        );
        syncStatus = "ok";
      } else {
        syncError = validated.reason || "Sync 返回格式校验未通过";
        syncStatus = "failed";
      }
    }

    const settled = syncStatus === "ok";
    const lastTurnIdx = session.turns.length - 1;
    const prevTurn = lastTurnIdx >= 0 ? session.turns[lastTurnIdx] : null;
    const retryCount = pending.retryAttempts + 1;

    const updatedTurn: Batch0SmallPizzaTurnRecord = {
      turnIndex: pending.turnIndex,
      userFloor: pending.userFloor,
      assistantFloor: pending.assistantFloor,
      playerInput: pending.playerInput,
      recommendedInputUsed: pending.recommendedInputUsed,
      counterfactualSkippedBrainReplan: pending.counterfactualSkippedBrainReplan,
      d0StageMode: pending.d0StageMode,
      d0SelectedSparkIds: [...pending.d0SelectedSparkIds],
      d0Text: pending.d0Text,
      stagedShownSparkIds: [...pending.stagedShownSparkIds],
      proseStatus: "ok",
      proseModel: pending.proseModel,
      proseActualModel: pending.proseActualModel,
      proseModelConsistency: pending.proseModelConsistency,
      proseFinishReason: pending.proseFinishReason,
      proseTruncated: false,
      proseHttpDispatches: pending.proseHttpDispatches,
      proseDurationMs: pending.proseDurationMs,
      prosePromptTokens: pending.prosePromptTokens,
      proseCompletionTokens: pending.proseCompletionTokens,
      proseEstCostUsd: pending.proseEstCostUsd,
      proseText: pending.proseText,
      proseChars: pending.proseChars,
      syncStatus,
      syncModel: syncDispatch.requestedModel,
      syncActualModel: syncDispatch.actualModel,
      syncModelConsistency: syncDispatch.modelConsistency,
      syncFinishReason: syncDispatch.finishReason,
      syncTruncated: syncDispatch.truncated,
      syncHttpDispatches: (prevTurn?.syncHttpDispatches || 0) + syncDispatch.actualNetworkDispatches,
      syncDurationMs: syncDispatch.durationMs,
      syncPromptTokens: syncDispatch.promptTokens,
      syncCompletionTokens: syncDispatch.completionTokens,
      syncEstCostUsd: syncDispatch.estCostUsd,
      syncRawText: syncDispatch.rawText,
      parsedSync,
      ...(syncError ? { syncError } : {}),
      syncRetryCount: retryCount,
      settled,
      funnelBefore: prevTurn?.funnelBefore || formatFunnelBrief(session.state),
      funnelAfter: formatFunnelBrief(settled ? nextState : session.state),
      sparksBefore: prevTurn?.sparksBefore || mapSparksSummary(session.state),
      sparksAfter: mapSparksSummary(settled ? nextState : session.state),
      wakeupDecision,
      createdAt: prevTurn?.createdAt || pending.createdAt,
    };

    if (prevTurn && prevTurn.turnIndex === pending.turnIndex && !prevTurn.settled) {
      session.turns[lastTurnIdx] = updatedTurn;
    } else {
      session.turns.push(updatedTurn);
    }

    if (settled) {
      session.state = nextState;
      session.ctx = nextCtx;
      session.currentFloor = pending.assistantFloor;
      session.pendingSyncRetry = null;
      if (wakeupDecision?.shouldWake && !session.stoppedOnWakeup) {
        session.stoppedOnWakeup = true;
        session.stopWakeupKind = wakeupDecision.kind;
        session.stopWakeupReason = wakeupDecision.reason;
      }
    } else {
      session.pendingSyncRetry = {
        ...pending,
        retryAttempts: retryCount,
        lastSyncError: syncError || "Sync 重试仍未通过",
      };
    }

    session.updatedAt = new Date().toISOString();
    saveSmallPizzaSession(session, params.rootDir);
    return { ok: true, session, turn: updatedTurn };
  } finally {
    activePizzaSessionLocks.delete(safeId);
  }
}

// ---------------------------------------------------------------------------
// 4. Separated Exporters: Blind Review Packet / Reveal Key / Research Report
// ---------------------------------------------------------------------------

/**
 * Exports a strictly neutral blind-review Markdown packet.
 * Hard rules:
 * - NO `blindSeed`, NO Arm A/B/C/D, NO research sample/variant labels (BRAIN-01/02/07, FR-109, 改名变体, 大披萨, 纵深重编, 给定收束态).
 * - Uses disambiguated shared public context + neutral `[F{floor} · 历史正文 / 旁白]`.
 * - Excludes `incomplete` and `model_mismatch` outputs from normal literary blind comparison.
 * - Includes the mandatory open-ended subjective prompt: "读完这一轮，你还想不想继续玩？为什么？"
 */
export function renderBatch0BlindReviewMarkdown(run: Batch0RunRecord): {
  filename: string;
  markdown: string;
} {
  if (run.kind !== "prose_compare" || !run.blindGroups || !run.proseCells) {
    throw new Error("仅四组正文对照运行支持导出匿名盲评包。");
  }
  const cellById = new Map(run.proseCells.map((c) => [c.cellId, c]));
  const lines: string[] = [
    `# 匿名正文对比盲评包`,
    ``,
    `- 批次编号：\`${run.runId}\``,
    `- 生成时间：${run.createdAt}`,
    `- 分组总数：${run.blindGroups.length} 组`,
    ``,
    `## 评审说明（盲评）`,
    `请仅根据每组给出的公开前情、近期历史正文与玩家本轮输入，独立阅读各候选正文并打分（1~5 分）：`,
    `1. **自然度与活人感**：人物回应是否像活人、画面与语言是否自然，不生硬套话。`,
    `2. **玩家主权尊重**：是否顺承玩家本轮动作，不强行代演、不硬拉回不相关话题。`,
    `3. **场面承接与呼吸感**：是否接住当下局面，节奏松紧合适，留出恰当的下一轮接球口。`,
    `4. **在场与知情边界**：是否严格遵守本轮实际在场人物与知情边界，无场外人物串场或提前剧透。`,
    `5. **核心主观追问**：**读完这一轮，你还想不想继续玩？为什么？**`,
    ``,
    `---`,
    ``,
  ];

  run.blindGroups.forEach((group, gIdx) => {
    const sc = group.sharedContext;
    const sceneTitle = sc?.neutralSceneTitle || `场景 ${gIdx + 1}`;
    const sceneGenre = sc?.neutralGenre || "互动叙事";

    lines.push(`## 第 ${gIdx + 1} 组 · ${sceneTitle}（${sceneGenre}）`);
    lines.push(``);
    lines.push(`### 公开人物、在场关系与前情`);
    if (sc) {
      lines.push(formatBatch0SharedContextBlock(sc));
    } else {
      lines.push(group.publicBackstory.trim());
    }
    lines.push(``);
    lines.push(`### 近期历史正文`);
    for (const t of group.recentPublicTurns) {
      const who = t.role === "user" ? `${group.userName}（玩家）` : `历史正文 / 旁白`;
      lines.push(`**[F${t.floor} · ${who}]**`);
      lines.push(t.text.trim());
      lines.push(``);
    }
    lines.push(`### 玩家本轮输入`);
    lines.push(`> ${group.inputText}`);
    lines.push(``);
    lines.push(`### 候选正文`);
    lines.push(``);

    for (const entry of group.entries) {
      const cell = cellById.get(entry.cellId);
      lines.push(`#### 候选 ${entry.blindLabel}`);
      if (
        cell &&
        cell.status === "ok" &&
        !cell.truncated &&
        cell.modelConsistency !== "mismatch" &&
        cell.proseText.trim()
      ) {
        lines.push(cell.proseText.trim());
      } else if (cell && (cell.status === "incomplete" || cell.truncated)) {
        lines.push(`*(该候选输出因达到长度上限未完整收束，已排除出正常文学盲评)*`);
      } else if (cell && (cell.status === "model_mismatch" || cell.modelConsistency === "mismatch")) {
        lines.push(`*(该候选返回模型与本次对照不一致，已排除出正常文学盲评)*`);
      } else {
        lines.push(`*(该候选本轮未产出可用正文)*`);
      }
      lines.push(``);
    }

    lines.push(`### 盲评记录表（第 ${gIdx + 1} 组）`);
    lines.push(
      `| 候选 | 自然度(1-5) | 玩家主权(1-5) | 承接与呼吸感(1-5) | 偏好排序 | 读完这一轮，你还想不想继续玩？为什么？ |`
    );
    lines.push(`|---|---:|---:|---:|---:|---|`);
    for (const entry of group.entries) {
      lines.push(`| 候选 ${entry.blindLabel} |  |  |  |  |  |`);
    }
    lines.push(``);
    lines.push(`---`);
    lines.push(``);
  });

  return {
    filename: `batch0-blind-packet-${run.runId}.md`,
    markdown: lines.join("\n"),
  };
}

/**
 * Exports a separate reveal key JSON mapping #1..#4 back to A/B/C/D plus analytical interpretation axes.
 * Contains `blindSeed` (strictly omitted from the blind packet).
 */
export function renderBatch0RevealKeyJson(run: Batch0RunRecord): {
  filename: string;
  json: string;
} {
  if (run.kind !== "prose_compare" || !run.blindGroups || !run.proseCells) {
    throw new Error("仅四组正文对照运行支持导出答案映射表。");
  }
  const cellById = new Map(run.proseCells.map((c) => [c.cellId, c]));
  const payload = {
    schema: "nde.batch0.reveal_key.v2",
    runId: run.runId,
    pack: run.pack,
    packLabel: run.packLabel,
    createdAt: run.createdAt,
    blindSeed: run.blindSeed,
    assembledPureLocal: Boolean(run.assembledPureLocal),
    baselineSource: run.baselineSource || "live_generated",
    baselineHash: run.baselineHash || null,
    effectiveProseModel: run.rolePreflight.effectiveModel,
    reusedBrain: run.rolePreflight.reusedBrain,
    analyticalAxes: {
      B_vs_A: "检验现行完整 @D0（B）相对纯自由正文（A）的真实收益与代价。",
      B_vs_C: "检验现行「剧情切口 + 附属姿态」（B）相对仅保留 @D0 头部方向与边界（C）的真实增量与拉扯成本。",
      D_vs_C: "检验「公开局面 + 人物意图」（D）相对纯头部边界（C）的独立增量。",
      D_vs_B:
        "检验高质手工版「公开局面 + 人物意图」（D）与现行切口版（B）的对比。注意：D 优于 B 只证明方向成立，不能直接推论未来 Brain 自动生成版本必然同等优秀。",
    },
    groups: run.blindGroups.map((g, idx) => ({
      groupNumber: idx + 1,
      groupId: g.groupId,
      caseId: g.caseId,
      sourceId: g.sourceId,
      neutralSceneTitle: g.sharedContext?.neutralSceneTitle || "",
      inputId: g.inputId,
      inputKind: g.inputKind,
      inputLabel: g.inputLabel,
      mapping: g.entries.map((e) => {
        const cell = cellById.get(e.cellId);
        return {
          blindLabel: e.blindLabel,
          arm: e.arm,
          cellId: e.cellId,
          status: cell?.status || "pending",
          truncated: Boolean(cell?.truncated),
          actualModel: cell?.actualModel || "unknown",
          modelConsistency: cell?.modelConsistency || "unknown",
          proseChars: cell?.proseChars || 0,
          fromCache: Boolean(cell?.fromCache),
        };
      }),
    })),
  };
  return {
    filename: `batch0-reveal-key-${run.runId}.json`,
    json: JSON.stringify(payload, null, 2),
  };
}

function formatCostLabel(metrics: Batch0RunMetrics): string {
  if (metrics.actualHttpDispatches === 0) return "$0.0000（0 次网络请求）";
  if (metrics.costKnown && metrics.estCostUsd !== null) {
    return `$${metrics.estCostUsd.toFixed(4)}`;
  }
  if (metrics.knownCostUsd > 0) {
    return `部分未知（已知 $${metrics.knownCostUsd.toFixed(4)} + ${metrics.unknownCostDispatches} 次未配置单价调用）`;
  }
  return `未知（${metrics.unknownCostDispatches} 次调用未配置模型单价，绝不按 $0 计）`;
}

/**
 * Exports full redacted research report (Markdown) for either Prose Compare or Sync Replay.
 */
export function renderBatch0ResearchReportMarkdown(
  run: Batch0RunRecord,
  knownSecrets: string[] = []
): { filename: string; markdown: string } {
  const red = (s: string) => redactSecrets(s, knownSecrets);
  const lines: string[] = [
    `# Batch 0 原始研究报告（已脱敏）`,
    ``,
    `- 运行编号：\`${run.runId}\``,
    `- 实验包：${run.packLabel} (\`${run.pack}\`)${run.assembledPureLocal ? " [纯本地 0 HTTP 汇总]" : ""}`,
    `- 状态：\`${run.status}\`${run.stopReason ? `（停止原因：${run.stopReason}）` : ""}`,
    `- 创建时间：${run.createdAt}`,
    `- 完成时间：${run.completedAt || run.updatedAt}`,
    ...(run.blindSeed ? [`- 盲评随机种子（仅研究报告与揭晓表可见）：\`${run.blindSeed}\``] : []),
    ...(run.baselineHash
      ? [`- 冻结基线：source=\`${run.baselineSource}\`, baselineHash=\`${run.baselineHash}\``]
      : []),
    `- 代码指纹：\`${run.codeFingerprint.combinedHash}\`（prompt=\`${run.codeFingerprint.promptContentHash}\`, engine=\`${run.codeFingerprint.engineSourceHash}\`）`,
    `- 预算规则：maxCalls=\`${run.maxCalls}\`（${run.executionBudget?.maxCallsSource || "inherited"}），maxBudgetUsd=\`$${(run.maxBudgetUsd || 0).toFixed(4)}\`（${run.executionBudget?.maxBudgetUsdSource || "inherited"}）`,
    `- 角色模型配置：role=\`${run.rolePreflight.role}\`, model=\`${run.rolePreflight.effectiveModel}\`, endpoint=\`${red(run.rolePreflight.endpointRedacted)}\`, reuseBrain=\`${run.rolePreflight.reusedBrain}\`, temp=\`${run.rolePreflight.temperature}\`, maxTokens=\`${run.rolePreflight.maxTokensLabel}\``,
    `- 请求与额度统计：实际 HTTP 请求 **${run.metrics.actualHttpDispatches}** 次（Prose=${run.metrics.proseHttpDispatches}，Sync=${run.metrics.syncHttpDispatches}，Brain=0，Judge=0），缓存命中 **${run.metrics.cacheHits}** 次，成功 ${run.metrics.okUnits}/${run.metrics.totalUnits}，截断 ${run.metrics.incompleteUnits}，模型不一致 ${run.metrics.modelMismatchUnits}，失败 ${run.metrics.failedUnits}，预算跳过 ${run.metrics.skippedBudgetUnits}`,
    `- Token 与费用统计：prompt=${run.metrics.totalPromptTokens}，completion=${run.metrics.totalCompletionTokens}，费用=${formatCostLabel(run.metrics)}`,
    ``,
  ];

  if (run.kind === "prose_compare" && run.proseCells) {
    lines.push(`## 分析维度口径提醒`);
    lines.push(`- **B vs A**：现行完整 \`@D0\` 相对无 \`@D0\` 纯自由正文的收益与代价。`);
    lines.push(`- **B vs C**：现行切口/姿态行相对纯头部方向边界的真实增量与拉扯成本。`);
    lines.push(`- **D vs C**：公开局面与人物意图相对纯头部边界的独立增量。`);
    lines.push(
      `- **D vs B**：手工 D 与现行 B 的对照；**即使 D 优于 B，也只证明高质手工版更优，不能直接推论未来 Brain 自动生成版本必然同等优秀**。`
    );
    lines.push(``);
    lines.push(`## 单元执行总表`);
    lines.push(
      `| Cell ID | 样本 | 输入类型 | Arm | 状态 | 缓存 | HTTP | 实际模型 | 模型一致 | finish_reason | 正文字数 | 耗时(ms) | 备注 |`
    );
    lines.push(`|---|---|---|---|---|---:|---:|---|---|---|---:|---:|---|`);
    for (const c of run.proseCells) {
      lines.push(
        `| \`${c.cellId}\` | ${c.sourceId} | ${c.inputKind} | **${c.arm}** | ${c.status} | ${c.fromCache ? "命中" : "-"} | ${c.actualNetworkDispatches} | ${c.actualModel} | ${c.modelConsistency} | ${c.finishReason || "-"} | ${c.proseChars} | ${c.durationMs} | ${red(c.error || c.modelConsistencyNote || "")} |`
      );
    }
    lines.push(``);
    lines.push(`## 逐单元完整 Prompt 与原始返回`);
    for (const c of run.proseCells) {
      lines.push(`### ${c.cellId}（${c.title} · ${c.inputLabel} · Arm ${c.arm}）`);
      lines.push(
        `- 状态：\`${c.status}\`，HTTP=${c.actualNetworkDispatches}，缓存=${c.fromCache}，实际模型=\`${c.actualModel}\`（${c.modelConsistency}），finish_reason=\`${c.finishReason || "-"}\`，截断=${c.truncated}，字数=${c.proseChars}`
      );
      if (c.error) lines.push(`- 异常/说明：${red(c.error)}`);
      lines.push(`<details><summary>有效 User Prompt（点击展开）</summary>`);
      lines.push(``);
      lines.push("```text");
      lines.push(red(c.userPrompt));
      lines.push("```");
      lines.push(`</details>`);
      lines.push(``);
      lines.push(`**生成正文 / 原始返回：**`);
      lines.push("```text");
      lines.push(red(c.proseText || c.rawText || "(空)"));
      lines.push("```");
      lines.push(``);
    }
  } else if (run.kind === "sync_replay" && run.syncChains) {
    lines.push(`## 链条运行配置`);
    lines.push(`- 首次自然 Brain 唤醒即硬停：\`${Boolean(run.stopOnBrainWakeup)}\``);
    lines.push(`- 反事实跳过重编继续运行：\`${Boolean(run.continueAfterWakeup)}\``);
    lines.push(
      `- 历史 @D0 曝光处理：\`${run.simulateD0Exposure ? "simulated_d0_exposure（显式对照模拟曝光，不代表固定正文实际采纳）" : "no_fabricated_exposure（默认不伪造历史曝光）"}\``
    );
    lines.push(`- 重要原则：绝不要求 Sync 在无盒外新素材时强行捏造 \`improv_seed\`；如实记录状态机实际行为。`);
    lines.push(``);

    for (const ch of run.syncChains) {
      lines.push(`## ${ch.title}（\`${ch.chainId}\`）`);
      lines.push(`- 状态来源：\`${ch.stateOrigin}\`（${ch.stateOriginNote}）`);
      lines.push(
        `- 继承运行参数：\`d0PressureMode=${ch.effectiveOptions.d0PressureMode}\`, \`d0RespectClimaxBlank=${ch.effectiveOptions.d0RespectClimaxBlank}\`, \`d0MaxPlotSparks=${ch.effectiveOptions.d0MaxPlotSparks}\`, \`brainCooldownTurns=${ch.effectiveOptions.brainCooldownTurns}\``
      );
      lines.push(`- 研究目标：${ch.researchGoal}`);
      lines.push(`- 样本指纹：\`${ch.sampleFingerprint}\``);
      lines.push(
        `- 自然唤醒停点：${ch.stopWakeupFloor !== null ? `F${ch.stopWakeupFloor}（${ch.stopWakeupKind}：${ch.stopWakeupReason}，硬停=${ch.stoppedOnWakeup}）` : "本链未触发唤醒"}`
      );
      lines.push(``);
      for (const t of ch.turns) {
        lines.push(
          `### ${ch.chainId} · Turn ${t.turnIndex}（F${t.floor}）${t.counterfactualSkippedBrainReplan ? " [反事实：已跳过自然 Brain 重编]" : ""}`
        );
        lines.push(
          `- 状态：\`${t.status}\` · HTTP=${t.actualNetworkDispatches} · 实际模型=\`${t.actualModel}\`（${t.modelConsistency}） · finish_reason=\`${t.finishReason || "-"}\` · 耗时=${t.durationMs}ms`
        );
        if (t.simulatedExposedSparkIds && t.simulatedExposedSparkIds.length > 0) {
          lines.push(`- 模拟 @D0 曝光（对照变量，非正文采纳）：${JSON.stringify(t.simulatedExposedSparkIds)}`);
        }
        lines.push(`- 观测重点：${t.observationNotes}`);
        lines.push(`- 玩家输入：${t.playerInput}`);
        lines.push(`- 固定正文：${t.assistantProse}`);
        lines.push(`- 漏斗变化：\`${t.funnelBefore}\` → \`${t.funnelAfter}\``);
        if (t.parsedSync) {
          lines.push(
            `- Sync 关键字段：\`scene_shifted=${Boolean(t.parsedSync.scene_shifted)}\`，\`player_stance=${t.parsedSync.player_stance || ""}\`，\`improv_seed=${JSON.stringify(t.parsedSync.improv_seed || "")}\`，\`consumed=${JSON.stringify(t.parsedSync.consumed_spark_ids || [])}\`，\`expired=${JSON.stringify(t.parsedSync.expired_spark_ids || [])}\`，\`clock_ticks=${JSON.stringify(t.parsedSync.clock_ticks || [])}\``
          );
        }
        if (t.factsAdded.length > 0) {
          lines.push(
            `- 新增事实：${t.factsAdded
              .map(
                (f) =>
                  `[${f.epistemic || "fact"}] ${f.content} (holders=${JSON.stringify(f.holders || [])}, involved=${JSON.stringify(f.involved || [])})`
              )
              .join("；")}`
          );
        }
        if (t.crossSceneNoImprovSeedObservation) {
          lines.push(`- **跨场无新 improv_seed 专项观测**：${t.crossSceneNoImprovSeedObservation.note}`);
        }
        if (t.wakeupDecision) {
          lines.push(
            `- Brain 唤醒判定：\`shouldWake=${t.wakeupDecision.shouldWake}\`（kind=\`${t.wakeupDecision.kind}\`，reason=${t.wakeupDecision.reason}）`
          );
        }
        if (t.validationError || t.error) {
          lines.push(`- 错误：${red(t.validationError || t.error || "")}`);
        }
        if (t.rawText) {
          lines.push("```json");
          lines.push(red(t.rawText));
          lines.push("```");
        }
        lines.push(``);
      }
    }
  }

  return {
    filename: `batch0-research-report-${run.runId}.md`,
    markdown: lines.join("\n"),
  };
}

export function renderSmallPizzaReportMarkdown(
  session: Batch0SmallPizzaSession,
  knownSecrets: string[] = []
): { filename: string; markdown: string } {
  const red = (s: string) => redactSecrets(s, knownSecrets);
  const settledCount = session.turns.filter((t) => t.settled !== false).length;
  const costText =
    session.unknownCostDispatches > 0
      ? session.knownCostUsd > 0
        ? `已知 $${session.knownCostUsd.toFixed(4)} + ${session.unknownCostDispatches} 次未配置单价调用`
        : `未知（${session.unknownCostDispatches} 次未配置单价调用，不按 $0 计）`
      : `$${session.knownCostUsd.toFixed(4)}`;

  const lines: string[] = [
    `# Batch 0 妹妹小披萨逐轮互动研究报告（已脱敏）`,
    ``,
    `- 会话编号：\`${session.sessionId}\``,
    `- 基线样本：${session.title}（\`${session.refFile}\`，F${session.baseFloor}）`,
    `- 继承参数：\`d0PressureMode=${session.effectiveOptions.d0PressureMode}\`, \`d0RespectClimaxBlank=${session.effectiveOptions.d0RespectClimaxBlank}\`, \`d0MaxPlotSparks=${session.effectiveOptions.d0MaxPlotSparks}\`, \`brainCooldownTurns=${session.effectiveOptions.brainCooldownTurns}\``,
    `- 轮次统计：已结算 ${settledCount}/${session.maxTurnsBudget} 轮${session.pendingSyncRetry ? `（第 ${session.pendingSyncRetry.turnIndex} 轮待重试 Sync）` : ""}`,
    `- HTTP 请求统计：Prose=${session.totalProseHttpDispatches}，Sync=${session.totalSyncHttpDispatches}，Brain=0，Judge=0，费用=${costText}`,
    `- 自然唤醒状态：${session.stoppedOnWakeup ? `已触发（${session.stopWakeupKind}：${session.stopWakeupReason}）` : "未触发"}`,
    ``,
    `## 观测口径`,
    ...session.evaluationCriteria.map((c) => `- ${c}`),
    ``,
    `## 逐轮记录`,
  ];

  for (const t of session.turns) {
    lines.push(
      `### Turn ${t.turnIndex}（F${t.userFloor} → F${t.assistantFloor}）${t.counterfactualSkippedBrainReplan ? " [反事实继续]" : ""}${t.settled ? "" : " [未结算]"}`
    );
    lines.push(
      `- 玩家输入：${t.playerInput}${t.recommendedInputUsed ? "（采用推荐输入）" : "（真人开放输入）"}`
    );
    lines.push(
      `- 注入 @D0：stage=\`${t.d0StageMode}\`，选中切口=\`${JSON.stringify(t.d0SelectedSparkIds)}\`，已入账曝光=\`${JSON.stringify(t.stagedShownSparkIds || [])}\``
    );
    lines.push(
      `- 正文生成：status=\`${t.proseStatus}\`，model=\`${t.proseModel}\`（actual=\`${t.proseActualModel}\`, consistency=\`${t.proseModelConsistency}\`），finish_reason=\`${t.proseFinishReason || "-"}\`，字数=${t.proseChars}，HTTP=${t.proseHttpDispatches}`
    );
    if (t.proseError) lines.push(`- 正文错误：${red(t.proseError)}`);
    lines.push("```text");
    lines.push(red(t.proseText || "(无正文)"));
    lines.push("```");
    lines.push(
      `- Sync 结算：status=\`${t.syncStatus}\`，model=\`${t.syncModel}\`（actual=\`${t.syncActualModel}\`, consistency=\`${t.syncModelConsistency}\`），HTTP=${t.syncHttpDispatches}，重试次数=${t.syncRetryCount || 0}，已提交=${t.settled}`
    );
    if (t.syncError) lines.push(`- Sync 错误：${red(t.syncError)}`);
    lines.push(`- 漏斗变化：\`${t.funnelBefore}\` → \`${t.funnelAfter}\``);
    lines.push(
      `- Spark 变化（含 shownCount）：${t.sparksAfter.map((s) => `${s.id}(${s.status}, shown=${s.shownCount})`).join("、") || "无"}`
    );
    if (t.wakeupDecision) {
      lines.push(
        `- Brain 唤醒判定：\`shouldWake=${t.wakeupDecision.shouldWake}\`（${t.wakeupDecision.kind}：${t.wakeupDecision.reason}）`
      );
    }
    if (t.syncRawText) {
      lines.push("```json");
      lines.push(red(t.syncRawText));
      lines.push("```");
    }
    lines.push(``);
  }

  return {
    filename: `batch0-small-pizza-${session.sessionId}.md`,
    markdown: lines.join("\n"),
  };
}
