import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { estimateTokens } from "../nde-v5/llm.ts";
import type { RoleModelFingerprint } from "../src/utils/evalWorkbenchClient.ts";
import {
  collectConfigSecrets,
  computeCodeFingerprint,
  EVAL_MAX_BUDGET_USD,
  EVAL_MAX_MAX_CALLS,
  EVAL_MIN_BUDGET_USD,
  EVAL_MIN_MAX_CALLS,
  getEvalLocalDir,
  loadEvalConfig,
  redactSecrets,
  resolveEffectiveRoleConfig,
  type EvalCodeFingerprint,
  type EvalRoleModelConfig,
  type EvalWorkbenchStoredConfig,
} from "./config-store.ts";
import {
  executeStrictSingleDispatch,
  inspectRolePreflight,
  redactEndpointUrl,
  type ActualModelConsistencyStatus,
  type RolePreflightSummary,
} from "./strict-transport.ts";
import {
  getAllProseEvalScenarios,
  getProseEvalScenarioById,
  getR06DatasetFingerprint,
  getR07DatasetFingerprint,
  getR08DatasetFingerprint,
  PROSE_EVAL_PACK_LABELS,
  PROSE_EVAL_PRESET_PACKS,
  resolveProseEvalPlan,
  type ProseEvalPlanEntry,
  type ProseEvalSelectionInput,
} from "./prose-eval-registry.ts";
import { runR07OfflineSelfAudit } from "./r07-d0-projection-datasets.ts";
import { runR08OfflineSelfAudit } from "./r08-d0-contract-datasets.ts";
import {
  ALL_PROSE_EVAL_ARM_ORDER,
  buildPilotCellForScenarioArm,
  getPilotDatasetFingerprint,
  getScenarioSupportedArms,
  PILOT_ARM_LABELS,
  type PilotArmId,
  type PilotCellSpec,
  type PilotPackId,
  type PilotScenarioContextStats,
  type PilotScenarioId,
  type PilotScenarioSpec,
  type PilotShortCode,
  type PilotSuiteId,
} from "./v534-prose-pilot-datasets.ts";

export type PilotCachePolicy = "reuse_cached_ok" | "force_resample";

/** Conservative assumed completion token count used ONLY for preflight planning estimates (never fabricated as spent cost). */
export const PILOT_PREFLIGHT_ASSUMED_COMPLETION_TOKENS = 900;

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

export interface PilotReviewContextSnapshot {
  scenarioId: PilotScenarioId;
  shortCode: PilotShortCode;
  suite: PilotSuiteId;
  neutralSceneTitle: string;
  neutralGenre: string;
  userName: string;
  playerRole: string;
  presentCharacters: string[];
  knownOffstageCharacters: string[];
  publicWorldAndCardSetup: string;
  longTermHistoryMilestones: string[];
  npcKnowledgeBoundaries: string[];
  unconfirmedOrPrivateWalls: string[];
  rawLongHistoryMode: boolean;
  recentPublicTurns: Array<{ floor: number; role: "user" | "assistant"; text: string }>;
  latestPlayerInput: {
    floor: number;
    label: string;
    text: string;
  };
  contextStats?: PilotScenarioContextStats;
  r07Metadata?: PilotScenarioSpec["r07Metadata"];
}

export interface PilotPreflightPreview {
  pack: PilotPackId;
  packLabel: string;
  suite: PilotSuiteId | "MIXED";
  samplesPerCell: number;
  selectedScenarioIds: PilotScenarioId[];
  selectedArms: PilotArmId[];
  planEntries: ProseEvalPlanEntry[];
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
  preflight: RolePreflightSummary;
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
  status:
    | "ok"
    | "incomplete"
    | "model_mismatch"
    | "failed"
    | "skipped_budget"
    | "aborted";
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

export interface PilotBlindGroup {
  groupId: string;
  scenarioId: PilotScenarioId;
  shortCode: PilotShortCode;
  neutralSceneTitle: string;
  playerInputText: string;
  slots: Array<{
    blindLabel: string;
    arm: PilotArmId;
    sampleIndex?: number;
    cellId: string;
  }>;
}

export interface PilotRunMetrics {
  totalUnits: number;
  completedUnits: number;
  okUnits: number;
  /** Strictly live newly sampled OK units (excludes cached OK hits). */
  newIndependentOkUnits: number;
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
  planEntries?: ProseEvalPlanEntry[];
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  status: "running" | "completed" | "stopped" | "failed_preflight" | "partial";
  stopReason?: string;
  cachePolicy: PilotCachePolicy;
  maxCalls: number;
  maxBudgetUsd: number;
  effectiveBudget: PilotEffectiveBudget;
  budgetWarnings: string[];
  duplicateProseWarnings?: string[];
  expectedModel?: string;
  confirmReuseBrain: boolean;
  datasetFingerprint: string;
  r06DatasetFingerprint?: string;
  r07DatasetFingerprint?: string;
  r08DatasetFingerprint?: string;
  codeFingerprint: EvalCodeFingerprint;
  modelFingerprintHash: string;
  rolePreflight: RolePreflightSummary;
  roleFingerprint: RoleModelFingerprint;
  /** Runtime frozen review context snapshots per scenario so blind packets never drift if datasets change later. */
  reviewContextSnapshots?: Record<string, PilotReviewContextSnapshot>;
  blindSeed: string;
  blindGroups: PilotBlindGroup[];
  cells: PilotCellResult[];
  metrics: PilotRunMetrics;
}

export interface PilotRunIndexEntry {
  runId: string;
  pack: PilotPackId;
  packLabel: string;
  suite?: PilotSuiteId | "MIXED";
  samplesPerCell?: number;
  createdAt: string;
  updatedAt: string;
  status: PilotRunRecord["status"];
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

export interface PilotRunOptions extends ProseEvalSelectionInput {
  cachePolicy?: PilotCachePolicy;
  maxCalls?: unknown;
  maxBudgetUsd?: unknown;
  expectedModel?: string;
  confirmReuseBrain?: boolean;
  blindSeed?: string;
  delayMsBetweenCalls?: number;
  /** Optional normalized custom headers hashed (never stored plaintext) into cache key isolation. */
  customHeaders?: Record<string, string>;
  rootDir?: string;
  /** @deprecated alias for rootDir kept for isolated unit tests */
  localDir?: string;
  configOverride?: EvalWorkbenchStoredConfig;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onUpdate?: (record: PilotRunRecord) => void;
}

export const PILOT_PACK_LABELS: Record<PilotPackId, string> = PROSE_EVAL_PACK_LABELS;

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf-8").digest("hex");
}

function sha12(text: string): string {
  return sha256Hex(text).slice(0, 12);
}

function nowIso(): string {
  return new Date().toISOString();
}

function makePilotRunId(): string {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  const rand = randomBytes(2).toString("hex");
  return `P534_${stamp}_${rand}`;
}

function getPilotDirs(rootDir?: string) {
  const baseDir = getEvalLocalDir(rootDir);
  const root = join(baseDir, "v534-prose-pilot");
  const runsDir = join(root, "runs");
  const cacheDir = join(root, "cache");
  mkdirSync(runsDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  return { root, runsDir, cacheDir };
}

function savePilotRun(record: PilotRunRecord, rootDir?: string): void {
  const { runsDir } = getPilotDirs(rootDir);
  writeFileSync(join(runsDir, `${record.runId}.json`), JSON.stringify(record, null, 2), "utf-8");
}

export function loadPilotRun(runId: string, rootDir?: string): PilotRunRecord | null {
  if (!/^P534_[A-Za-z0-9_-]+$/.test(runId)) return null;
  const { runsDir } = getPilotDirs(rootDir);
  const file = join(runsDir, `${runId}.json`);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf-8")) as PilotRunRecord;
  } catch {
    return null;
  }
}

export function listPilotRuns(rootDir?: string): PilotRunIndexEntry[] {
  const { runsDir } = getPilotDirs(rootDir);
  const entries: PilotRunIndexEntry[] = [];
  for (const name of readdirSync(runsDir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const rec = JSON.parse(readFileSync(join(runsDir, name), "utf-8")) as PilotRunRecord;
      if (!rec?.runId || rec.schema !== "nde.v534.prose_pilot.v1") continue;
      entries.push({
        runId: rec.runId,
        pack: rec.pack,
        packLabel: rec.packLabel,
        ...(rec.suite ? { suite: rec.suite } : {}),
        ...(typeof rec.samplesPerCell === "number" ? { samplesPerCell: rec.samplesPerCell } : {}),
        createdAt: rec.createdAt,
        updatedAt: rec.updatedAt,
        status: rec.status,
        effectiveModel: rec.rolePreflight?.effectiveModel || rec.roleFingerprint?.model || "",
        reusedBrain: Boolean(rec.rolePreflight?.reusedBrain),
        okUnits: rec.metrics?.okUnits || 0,
        failedUnits: rec.metrics?.failedUnits || 0,
        incompleteUnits: rec.metrics?.incompleteUnits || 0,
        modelMismatchUnits: rec.metrics?.modelMismatchUnits || 0,
        totalUnits: rec.metrics?.totalUnits || 0,
        actualHttpDispatches: rec.metrics?.actualHttpDispatches || 0,
        cacheHits: rec.metrics?.cacheHits || 0,
      });
    } catch {
      // ignore corrupted run files
    }
  }
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Normalizes an endpoint URL for BOTH opaque cache isolation AND fully redacted display:
 * - `cacheEndpointDigest`: one-way SHA-256 digest of the real unredacted `protocol//host + cleanPath`
 *   (userinfo/query/hash stripped), so distinct routes or path-embedded channel tokens NEVER collide
 *   in cache and raw path secrets NEVER appear in cache keys or cache metadata.
 * - `redactedEndpoint` / `normalizedEndpoint` / `endpointHost`: fully redacted URL with all known
 *   secrets (both raw and percent-encoded) scrubbed from every path segment, safe for UI/reports/runs.
 */
export function normalizeSafeEndpoint(
  rawBaseUrl: string,
  knownSecrets: string[] = []
): {
  cacheEndpointDigest: string;
  redactedEndpoint: string;
  normalizedEndpoint: string;
  endpointHost: string;
} {
  const clean = String(rawBaseUrl || "").trim();
  if (!clean) {
    return {
      cacheEndpointDigest: sha256Hex("(unset)").slice(0, 24),
      redactedEndpoint: "(unset)",
      normalizedEndpoint: "(unset)",
      endpointHost: "(unset)",
    };
  }
  let rawCanonical = "";
  try {
    const u = new URL(clean);
    const cleanPath = u.pathname.replace(/\/+$/, "") || "";
    rawCanonical = `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${cleanPath}`;
  } catch {
    rawCanonical = clean.split("?")[0].split("#")[0].replace(/\/+$/, "") || "(invalid)";
  }
  const redactedEndpoint = redactEndpointUrl(clean, knownSecrets);
  return {
    cacheEndpointDigest: sha256Hex(rawCanonical).slice(0, 24),
    redactedEndpoint,
    normalizedEndpoint: redactedEndpoint,
    endpointHost: redactedEndpoint,
  };
}

function hashCustomHeaders(headers?: Record<string, string>): string {
  if (!headers || typeof headers !== "object") return "none";
  const pairs = Object.entries(headers)
    .map(([k, v]) => [String(k).trim().toLowerCase(), String(v ?? "").trim()] as const)
    .filter(([k]) => k.length > 0)
    .sort((a, b) => a[0].localeCompare(b[0]));
  if (pairs.length === 0) return "none";
  return sha256Hex(JSON.stringify(pairs)).slice(0, 16);
}

function buildRoleFingerprint(config: EvalWorkbenchStoredConfig): RoleModelFingerprint {
  const eff = resolveEffectiveRoleConfig(config, "prose");
  const knownSecrets = collectConfigSecrets(config);
  const { redactedEndpoint } = normalizeSafeEndpoint(eff.baseUrl, knownSecrets);
  return {
    role: "prose",
    provider: eff.provider,
    endpointHost: redactedEndpoint,
    model: eff.model,
    temperature: eff.temperature,
    maxTokens: eff.maxTokens,
    useArmor: eff.useArmor,
    reusedBrain: Boolean(config.prose.reuseBrain),
  };
}

/**
 * Computes a deterministic cache key for a single cell + model/sampling config.
 * CRITICAL R05 BACKWARD COMPATIBILITY:
 * - For `sampleIndex === 1` (or omitted), the hashed JSON object is BYTE-FOR-BYTE IDENTICAL
 *   to the frozen `nde.v534.prose_pilot.cache.v3` schema (no extra `sampleIndex` field),
 *   preserving 100% cache-hit compatibility with existing R05 local cache files.
 * - For `sampleIndex > 1`, `sampleIndex` is explicitly included (along with `cellId = "${shortCode}__${arm}__r${sampleIndex}"`)
 *   so every repeat sample gets a strictly independent cache slot and never collides with r1.
 */
export function computePilotCellCacheKey(
  cell: PilotCellSpec,
  roleCfg: EvalRoleModelConfig,
  customHeaders?: Record<string, string>
): string {
  const { cacheEndpointDigest } = normalizeSafeEndpoint(roleCfg.baseUrl);
  const sampleIndex = cell.sampleIndex ?? 1;
  const payload =
    sampleIndex === 1
      ? {
          schema: "nde.v534.prose_pilot.cache.v3",
          cellId: cell.cellId,
          fullPromptHash: cell.fullPromptHash,
          provider: roleCfg.provider,
          cacheEndpointDigest,
          model: roleCfg.model,
          temperature: roleCfg.temperature,
          maxTokens: roleCfg.maxTokens,
          useArmor: roleCfg.useArmor,
          customHeadersHash: hashCustomHeaders(customHeaders),
        }
      : {
          schema: "nde.v534.prose_pilot.cache.v3",
          cellId: cell.cellId,
          sampleIndex,
          fullPromptHash: cell.fullPromptHash,
          provider: roleCfg.provider,
          cacheEndpointDigest,
          model: roleCfg.model,
          temperature: roleCfg.temperature,
          maxTokens: roleCfg.maxTokens,
          useArmor: roleCfg.useArmor,
          customHeadersHash: hashCustomHeaders(customHeaders),
        };
  return sha256Hex(JSON.stringify(payload)).slice(0, 24);
}

function isBlankBudgetInput(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}

export function validatePilotBudgetOverrides(overrides: {
  maxCalls?: unknown;
  maxBudgetUsd?: unknown;
}): {
  valid: boolean;
  errors: string[];
  parsedMaxCalls?: number;
  parsedMaxBudgetUsd?: number;
} {
  const errors: string[] = [];
  let parsedMaxCalls: number | undefined;
  let parsedMaxBudgetUsd: number | undefined;

  if (!isBlankBudgetInput(overrides.maxCalls)) {
    const raw =
      typeof overrides.maxCalls === "number"
        ? overrides.maxCalls
        : Number(String(overrides.maxCalls).trim());
    if (
      !Number.isFinite(raw) ||
      !Number.isInteger(raw) ||
      raw < EVAL_MIN_MAX_CALLS ||
      raw > EVAL_MAX_MAX_CALLS
    ) {
      errors.push(
        `本次调用上限输入无效（${String(overrides.maxCalls)}）：留空表示继承全局配置；若填写则必须为 ${EVAL_MIN_MAX_CALLS}～${EVAL_MAX_MAX_CALLS} 的正整数，不会静默回退到全局上限。`
      );
    } else {
      parsedMaxCalls = raw;
    }
  }

  if (!isBlankBudgetInput(overrides.maxBudgetUsd)) {
    const raw =
      typeof overrides.maxBudgetUsd === "number"
        ? overrides.maxBudgetUsd
        : Number(String(overrides.maxBudgetUsd).trim());
    if (!Number.isFinite(raw) || raw < EVAL_MIN_BUDGET_USD || raw > EVAL_MAX_BUDGET_USD) {
      errors.push(
        `本次费用保护上限输入无效（${String(overrides.maxBudgetUsd)}）：留空表示继承全局配置；若填写则必须为 $${EVAL_MIN_BUDGET_USD}～$${EVAL_MAX_BUDGET_USD} 之间的有效数字，不会静默回退到全局上限。`
      );
    } else {
      parsedMaxBudgetUsd = Number(raw.toFixed(6));
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    ...(parsedMaxCalls !== undefined ? { parsedMaxCalls } : {}),
    ...(parsedMaxBudgetUsd !== undefined ? { parsedMaxBudgetUsd } : {}),
  };
}

/**
 * Single authoritative effective-budget resolver shared by preflight preview, live execution, and UI.
 * Rules:
 * - Global `config.execution.maxCallsPerRun` and `config.execution.maxBudgetUsd` are HARD upper ceilings.
 * - Never auto-raises user ceilings to pack size (`cells.length`) or hardcoded minimums (like `$1`).
 * - Explicit invalid values (`0`, negative, `NaN`, non-integer calls, USD `< 0.001`) produce explicit
 *   blocking errors instead of silently falling back to global ceilings.
 * - Optional valid per-run `maxCalls` / `maxBudgetUsd` can tighten the ceiling further; if higher than
 *   the global cap, it is clamped down to the global cap with an explicit warning.
 */
export function resolvePilotEffectiveBudget(
  config: EvalWorkbenchStoredConfig,
  overrides: { maxCalls?: unknown; maxBudgetUsd?: unknown } = {}
): { budget: PilotEffectiveBudget; warnings: string[]; invalidBudgetErrors: string[] } {
  const warnings: string[] = [];
  const invalidBudgetErrors: string[] = [];

  const rawGlobalCallsVal = config.execution?.maxCallsPerRun;
  let globalMaxCallsPerRun = 14;
  if (rawGlobalCallsVal !== undefined) {
    const num = Number(rawGlobalCallsVal);
    if (
      !Number.isFinite(num) ||
      !Number.isInteger(num) ||
      num < EVAL_MIN_MAX_CALLS ||
      num > EVAL_MAX_MAX_CALLS
    ) {
      invalidBudgetErrors.push(
        `全局配置中的最大调用次数无效（${String(rawGlobalCallsVal)}）：请先在「模型配置」修正为 ${EVAL_MIN_MAX_CALLS}～${EVAL_MAX_MAX_CALLS} 的正整数。`
      );
      globalMaxCallsPerRun = 0;
    } else {
      globalMaxCallsPerRun = num;
    }
  }

  const rawGlobalUsdVal = config.execution?.maxBudgetUsd;
  let globalMaxBudgetUsd = 3.0;
  if (rawGlobalUsdVal !== undefined) {
    const num = Number(rawGlobalUsdVal);
    if (!Number.isFinite(num) || num < EVAL_MIN_BUDGET_USD || num > EVAL_MAX_BUDGET_USD) {
      invalidBudgetErrors.push(
        `全局配置中的费用保护上限无效（${String(rawGlobalUsdVal)}）：请先在「模型配置」修正为 $${EVAL_MIN_BUDGET_USD}～$${EVAL_MAX_BUDGET_USD} 之间的有效数字。`
      );
      globalMaxBudgetUsd = 0;
    } else {
      globalMaxBudgetUsd = Number(num.toFixed(6));
    }
  }

  const overrideCheck = validatePilotBudgetOverrides(overrides);
  invalidBudgetErrors.push(...overrideCheck.errors);

  let effectiveMaxCalls = globalMaxCallsPerRun;
  let maxCallsSource: PilotEffectiveBudget["maxCallsSource"] = "global_config";
  const reqCalls = overrideCheck.parsedMaxCalls;

  if (reqCalls !== undefined && globalMaxCallsPerRun >= EVAL_MIN_MAX_CALLS) {
    if (reqCalls < globalMaxCallsPerRun) {
      effectiveMaxCalls = reqCalls;
      maxCallsSource = "per_run_lower_cap";
    } else if (reqCalls > globalMaxCallsPerRun) {
      effectiveMaxCalls = globalMaxCallsPerRun;
      maxCallsSource = "global_ceiling_clamped";
      warnings.push(
        `单次请求的调用上限（${reqCalls}）高于全局保护上限（${globalMaxCallsPerRun}），已严格按全局上限 ${globalMaxCallsPerRun} 次封顶。`
      );
    }
  }

  let effectiveMaxBudgetUsd = globalMaxBudgetUsd;
  let maxBudgetUsdSource: PilotEffectiveBudget["maxBudgetUsdSource"] = "global_config";
  const reqUsd = overrideCheck.parsedMaxBudgetUsd;

  if (reqUsd !== undefined && globalMaxBudgetUsd >= EVAL_MIN_BUDGET_USD) {
    if (reqUsd < globalMaxBudgetUsd) {
      effectiveMaxBudgetUsd = reqUsd;
      maxBudgetUsdSource = "per_run_lower_cap";
    } else if (reqUsd > globalMaxBudgetUsd) {
      effectiveMaxBudgetUsd = globalMaxBudgetUsd;
      maxBudgetUsdSource = "global_ceiling_clamped";
      warnings.push(
        `单次请求的费用保护上限（$${reqUsd}）高于全局费用上限（$${globalMaxBudgetUsd}），已严格按全局上限 $${globalMaxBudgetUsd} 封顶。`
      );
    }
  }

  return {
    budget: {
      globalMaxCallsPerRun,
      globalMaxBudgetUsd,
      ...(reqCalls !== undefined ? { requestedMaxCalls: reqCalls } : {}),
      ...(reqUsd !== undefined ? { requestedMaxBudgetUsd: reqUsd } : {}),
      effectiveMaxCalls,
      effectiveMaxBudgetUsd,
      maxCallsSource,
      maxBudgetUsdSource,
    },
    warnings,
    invalidBudgetErrors,
  };
}

export function isRolePricingKnown(roleCfg: EvalRoleModelConfig): boolean {
  return (
    typeof roleCfg.inputUsdPer1M === "number" &&
    Number.isFinite(roleCfg.inputUsdPer1M) &&
    roleCfg.inputUsdPer1M >= 0 &&
    typeof roleCfg.outputUsdPer1M === "number" &&
    Number.isFinite(roleCfg.outputUsdPer1M) &&
    roleCfg.outputUsdPer1M >= 0
  );
}

export interface PilotCellCostBounds {
  pricingKnown: boolean;
  estPromptTokens: number;
  assumedCompletionTokens: number;
  minPromptCostUsd: number | null;
  expectedCallCostUsd: number | null;
  costUpperBoundGuaranteed: boolean;
  maxGuaranteedCallCostUsd: number | null;
}

export function estimatePilotCellCostBounds(
  cell: PilotCellSpec,
  roleCfg: EvalRoleModelConfig
): PilotCellCostBounds {
  const estPromptTokens = Math.max(
    1,
    estimateTokens(cell.systemPrompt) + estimateTokens(cell.userPrompt)
  );
  const assumedCompletionTokens =
    roleCfg.maxTokens > 0
      ? Math.min(roleCfg.maxTokens, PILOT_PREFLIGHT_ASSUMED_COMPLETION_TOKENS)
      : PILOT_PREFLIGHT_ASSUMED_COMPLETION_TOKENS;

  if (!isRolePricingKnown(roleCfg)) {
    return {
      pricingKnown: false,
      estPromptTokens,
      assumedCompletionTokens,
      minPromptCostUsd: null,
      expectedCallCostUsd: null,
      costUpperBoundGuaranteed: false,
      maxGuaranteedCallCostUsd: null,
    };
  }

  const inputPrice = roleCfg.inputUsdPer1M as number;
  const outputPrice = roleCfg.outputUsdPer1M as number;
  const minPromptCostUsd = Number(((estPromptTokens / 1_000_000) * inputPrice).toFixed(6));
  const expectedCallCostUsd = Number(
    (minPromptCostUsd + (assumedCompletionTokens / 1_000_000) * outputPrice).toFixed(6)
  );
  const costUpperBoundGuaranteed = roleCfg.maxTokens > 0;
  const maxGuaranteedCallCostUsd = costUpperBoundGuaranteed
    ? Number((minPromptCostUsd + (roleCfg.maxTokens / 1_000_000) * outputPrice).toFixed(6))
    : null;

  return {
    pricingKnown: true,
    estPromptTokens,
    assumedCompletionTokens,
    minPromptCostUsd,
    expectedCallCostUsd,
    costUpperBoundGuaranteed,
    maxGuaranteedCallCostUsd,
  };
}

export interface PilotCellBudgetGateDecision {
  allowed: boolean;
  blockKind?: "call_cap" | "spent_usd_cap" | "projected_full_call_usd_cap";
  reason?: string;
}

/**
 * Single shared pre-dispatch budget gate used identically by BOTH preflight preview and runtime execution.
 * - Enforces hard call count ceiling (`liveDispatchesUsed >= maxCalls`).
 * - Enforces pre-dispatch USD protection using full estimated upcoming call cost (`expectedCallCostUsd`,
 *   i.e., estimated prompt cost + assumed completion cost) rather than prompt-only cost, preventing silent
 *   overspend when even the next complete request is already estimated to exceed remaining USD budget.
 */
export function evaluatePilotCellBudgetGate(params: {
  liveDispatchesUsed: number;
  maxCalls: number;
  spentKnownUsd: number;
  maxBudgetUsd: number;
  nextBounds: PilotCellCostBounds;
}): PilotCellBudgetGateDecision {
  const { liveDispatchesUsed, maxCalls, spentKnownUsd, maxBudgetUsd, nextBounds } = params;
  if (liveDispatchesUsed >= maxCalls) {
    return {
      allowed: false,
      blockKind: "call_cap",
      reason: `已达到本次调用次数硬上限（${liveDispatchesUsed}/${maxCalls}）`,
    };
  }
  if (spentKnownUsd >= maxBudgetUsd) {
    return {
      allowed: false,
      blockKind: "spent_usd_cap",
      reason: `累计实际已花费用（$${spentKnownUsd.toFixed(6)}）已达到费用预估保护阈值（$${maxBudgetUsd}）`,
    };
  }
  if (
    nextBounds.pricingKnown &&
    nextBounds.expectedCallCostUsd !== null &&
    Number((spentKnownUsd + nextBounds.expectedCallCostUsd).toFixed(6)) > maxBudgetUsd
  ) {
    return {
      allowed: false,
      blockKind: "projected_full_call_usd_cap",
      reason: `下一完整请求预估费用约 $${nextBounds.expectedCallCostUsd.toFixed(6)}（输入约 $${(nextBounds.minPromptCostUsd ?? 0).toFixed(6)} + 预计输出 ${nextBounds.assumedCompletionTokens} tokens），叠加已花 $${spentKnownUsd.toFixed(6)} 将超出费用保护阈值 $${maxBudgetUsd}，已在派发前保守拦截`,
    };
  }
  return { allowed: true };
}

function readCachedCell(cacheKey: string, rootDir?: string): PilotCellResult | null {
  const { cacheDir } = getPilotDirs(rootDir);
  const path = join(cacheDir, `${cacheKey}.json`);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf-8")) as PilotCellResult;
    if (
      parsed &&
      parsed.status === "ok" &&
      !parsed.truncated &&
      parsed.modelConsistency !== "mismatch" &&
      parsed.proseText.trim().length > 0
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedCell(result: PilotCellResult, rootDir?: string): void {
  if (
    result.status !== "ok" ||
    result.truncated ||
    result.modelConsistency === "mismatch" ||
    !result.proseText.trim()
  ) {
    return;
  }
  const { cacheDir } = getPilotDirs(rootDir);
  writeFileSync(join(cacheDir, `${result.cacheKey}.json`), JSON.stringify(result, null, 2), "utf-8");
}

function deterministicShuffle<T>(items: T[], seed: string): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const hash = createHash("sha256").update(`${seed}::${i}`).digest();
    const j = hash.readUInt32BE(0) % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function captureReviewContextSnapshots(
  scenarios: PilotScenarioSpec[],
  selectedScenarioIds: PilotScenarioId[]
): Record<string, PilotReviewContextSnapshot> {
  const map = new Map(scenarios.map((s) => [s.scenarioId, s]));
  const out: Record<string, PilotReviewContextSnapshot> = {};
  for (const id of selectedScenarioIds) {
    const sc = map.get(id);
    if (!sc) continue;
    out[id] = {
      scenarioId: sc.scenarioId,
      shortCode: sc.shortCode,
      suite: sc.suite || "R05",
      neutralSceneTitle: sc.sharedContext.neutralSceneTitle,
      neutralGenre: sc.sharedContext.neutralGenre,
      userName: sc.userName,
      playerRole: sc.sharedContext.playerRole,
      presentCharacters: [...sc.sharedContext.presentCharacters],
      knownOffstageCharacters: [...sc.sharedContext.knownOffstageCharacters],
      publicWorldAndCardSetup: sc.sharedContext.publicWorldAndCardSetup,
      longTermHistoryMilestones: [...sc.sharedContext.longTermHistoryMilestones],
      npcKnowledgeBoundaries: [...sc.sharedContext.npcKnowledgeBoundaries],
      unconfirmedOrPrivateWalls: [...sc.sharedContext.unconfirmedOrPrivateWalls],
      rawLongHistoryMode: Boolean(sc.rawLongHistoryMode),
      recentPublicTurns: sc.recentPublicTurns.map((t) => ({ ...t })),
      latestPlayerInput: { ...sc.latestPlayerInput },
      ...(sc.contextStats
        ? {
            contextStats: {
              ...sc.contextStats,
              contextWindowOccupancy: { ...sc.contextStats.contextWindowOccupancy },
            },
          }
        : {}),
      ...(sc.r07Metadata
        ? {
            r07Metadata: {
              ...sc.r07Metadata,
              applicableRubricDimensions: [...sc.r07Metadata.applicableRubricDimensions],
              notApplicableRubricDimensions: [...sc.r07Metadata.notApplicableRubricDimensions],
            },
          }
        : {}),
    };
  }
  return out;
}

function annotateDuplicateProseAcrossRepeats(cells: PilotCellResult[]): string[] {
  const warnings: string[] = [];
  const seenByGroup = new Map<string, Map<string, string>>();
  for (const cell of cells) {
    delete cell.duplicateOfCellId;
    if (cell.status !== "ok" || cell.truncated || cell.modelConsistency === "mismatch") continue;
    const normalized = cell.proseText.replace(/\s+/g, " ").trim();
    if (!normalized) continue;
    const groupKey = `${cell.scenarioId}::${cell.arm}`;
    const seen = seenByGroup.get(groupKey) || new Map<string, string>();
    const existingCellId = seen.get(normalized);
    if (existingCellId) {
      cell.duplicateOfCellId = existingCellId;
      warnings.push(
        `重复采样文本完全一致提醒：${cell.cellId} 与 ${existingCellId} 正文内容完全一致（可能由极低 temperature 或上游网关缓存引起；已保留原始结果并标注，严禁自动重试或追加付费调用）。`
      );
    } else {
      seen.set(normalized, cell.cellId);
    }
    seenByGroup.set(groupKey, seen);
  }
  return warnings;
}

function buildBlindGroups(
  cells: PilotCellResult[],
  scenarios: PilotScenarioSpec[],
  seed: string,
  snapshots?: Record<string, PilotReviewContextSnapshot>
): PilotBlindGroup[] {
  const scenarioMap = new Map(scenarios.map((s) => [s.scenarioId, s]));
  const byScenario = new Map<PilotScenarioId, PilotCellResult[]>();
  for (const cell of cells) {
    if (cell.status !== "ok" || cell.truncated || cell.modelConsistency === "mismatch") continue;
    const list = byScenario.get(cell.scenarioId) || [];
    list.push(cell);
    byScenario.set(cell.scenarioId, list);
  }

  const groups: PilotBlindGroup[] = [];
  for (const [scenarioId, list] of byScenario.entries()) {
    const snap = snapshots?.[scenarioId];
    const sc = scenarioMap.get(scenarioId);
    if ((!snap && !sc) || list.length === 0) continue;
    const shortCode = snap?.shortCode || sc!.shortCode;
    const neutralSceneTitle = snap?.neutralSceneTitle || sc!.sharedContext.neutralSceneTitle;
    const playerInputText = snap?.latestPlayerInput.text || sc!.latestPlayerInput.text;
    const shuffled = deterministicShuffle(list, `${seed}::${scenarioId}`);
    groups.push({
      groupId: `GRP_${shortCode}`,
      scenarioId,
      shortCode,
      neutralSceneTitle,
      playerInputText,
      slots: shuffled.map((cell, idx) => ({
        blindLabel: `样本 ${idx + 1}`,
        arm: cell.arm,
        sampleIndex: cell.sampleIndex ?? 1,
        cellId: cell.cellId,
      })),
    });
  }
  return groups;
}

function emptyMetrics(totalUnits: number): PilotRunMetrics {
  return {
    totalUnits,
    completedUnits: 0,
    okUnits: 0,
    newIndependentOkUnits: 0,
    incompleteUnits: 0,
    modelMismatchUnits: 0,
    failedUnits: 0,
    skippedBudgetUnits: 0,
    abortedUnits: 0,
    cacheHits: 0,
    actualHttpDispatches: 0,
    proseHttpDispatches: 0,
    brainHttpDispatches: 0,
    syncHttpDispatches: 0,
    judgeHttpDispatches: 0,
    totalPromptTokens: 0,
    totalCompletionTokens: 0,
    knownCostUsd: 0,
    unknownCostDispatches: 0,
    estCostUsd: 0,
    costKnown: true,
    totalDurationMs: 0,
  };
}

function recomputeMetrics(cells: PilotCellResult[], totalUnits: number): PilotRunMetrics {
  const m = emptyMetrics(totalUnits);
  for (const c of cells) {
    m.completedUnits += 1;
    if (c.status === "ok") {
      m.okUnits += 1;
      if (!c.fromCache) m.newIndependentOkUnits += 1;
    } else if (c.status === "incomplete") m.incompleteUnits += 1;
    else if (c.status === "model_mismatch") m.modelMismatchUnits += 1;
    else if (c.status === "failed") m.failedUnits += 1;
    else if (c.status === "skipped_budget") m.skippedBudgetUnits += 1;
    else if (c.status === "aborted") m.abortedUnits += 1;

    if (c.fromCache) m.cacheHits += 1;
    m.actualHttpDispatches += c.actualNetworkDispatches;
    m.proseHttpDispatches += c.actualNetworkDispatches;
    m.totalPromptTokens += c.promptTokens;
    m.totalCompletionTokens += c.completionTokens;
    m.totalDurationMs += c.durationMs;
    if (c.actualNetworkDispatches > 0) {
      if (c.estCostUsd === null) {
        m.unknownCostDispatches += 1;
        m.costKnown = false;
      } else {
        m.knownCostUsd = Number((m.knownCostUsd + c.estCostUsd).toFixed(6));
      }
    }
  }
  m.estCostUsd = m.costKnown ? m.knownCostUsd : null;
  return m;
}

export function getPilotCatalog(rootDir?: string, configOverride?: EvalWorkbenchStoredConfig) {
  const config = configOverride || loadEvalConfig(rootDir);
  const scenarios = getAllProseEvalScenarios();
  const prosePreflight = inspectRolePreflight(config, "prose");
  const effectiveProseCfg = resolveEffectiveRoleConfig(config, "prose");
  const roleFingerprint = buildRoleFingerprint(config);
  const { budget } = resolvePilotEffectiveBudget(config);

  const cachedOkByScenario: Record<string, number> = {};
  const cachedRepeatCountsByScenario: Record<string, { r1: number; r2: number; r3: number }> = {};
  let cachedOkTotal = 0;

  const scenarioSummaries = scenarios.map((sc) => {
    const supportedArms = getScenarioSupportedArms(sc);
    const armPreviews = supportedArms.map((arm) => {
      const cell = buildPilotCellForScenarioArm(sc, arm, 1);
      return {
        arm,
        armLabel: cell.armLabel,
        cellId: cell.cellId,
        guidanceChars: cell.guidanceChars,
        guidanceBlock: cell.guidanceBlock,
        systemPrompt: cell.systemPrompt,
        userPrompt: cell.userPrompt,
        sharedPromptHash: cell.sharedPromptHash,
        fullPromptHash: cell.fullPromptHash,
        ...(sc.armProvenanceMap?.[arm] ? { provenance: sc.armProvenanceMap[arm] } : {}),
      };
    });

    const repeatCounts = { r1: 0, r2: 0, r3: 0 };
    for (const arm of supportedArms) {
      for (const sampleIdx of [1, 2, 3] as const) {
        const cell = buildPilotCellForScenarioArm(sc, arm, sampleIdx);
        const key = computePilotCellCacheKey(cell, effectiveProseCfg);
        if (readCachedCell(key, rootDir)) {
          if (sampleIdx === 1) repeatCounts.r1 += 1;
          else if (sampleIdx === 2) repeatCounts.r2 += 1;
          else repeatCounts.r3 += 1;
        }
      }
    }
    cachedOkByScenario[sc.scenarioId] = repeatCounts.r1;
    cachedRepeatCountsByScenario[sc.scenarioId] = repeatCounts;
    cachedOkTotal += repeatCounts.r1;

    return {
      scenarioId: sc.scenarioId,
      shortCode: sc.shortCode,
      suite: sc.suite || "R05",
      supportedArms,
      recommendedArms: sc.recommendedArms ? [...sc.recommendedArms] : supportedArms,
      rawLongHistoryMode: Boolean(sc.rawLongHistoryMode),
      ...(sc.contextStats ? { contextStats: sc.contextStats } : {}),
      ...(sc.armProvenanceMap ? { armProvenanceMap: sc.armProvenanceMap } : {}),
      ...(sc.r07Metadata ? { r07Metadata: sc.r07Metadata } : {}),
      title: sc.title,
      researchGoal: sc.researchGoal,
      baseFloor: sc.baseFloor,
      neutralSceneTitle: sc.sharedContext.neutralSceneTitle,
      neutralGenre: sc.sharedContext.neutralGenre,
      presentCharacters: sc.sharedContext.presentCharacters,
      latestPlayerInput: sc.latestPlayerInput,
      alternativePlayerInputs: sc.alternativePlayerInputs,
      frozenV533ArmBSha256: sc.frozenV533ArmBSha256,
      frozenV533SourceBundlePath: sc.frozenV533SourceBundlePath,
      frozenV533SourceBundleSha256: sc.frozenV533SourceBundleSha256,
      baselineFixtureInputSha256: sc.baselineFixtureInputSha256,
      frozenV533ArmBOriginNote: sc.frozenV533ArmBOriginNote,
      armCSha256: sc.armCSha256,
      armCMatchesActualWpA: sc.armCMatchesActualWpA,
      armDiffs: sc.armDiffs,
      characterUnderstandingProvenance: sc.characterUnderstandingProvenance,
      armPreviews,
    };
  });

  const r07OfflineSelfAudit = runR07OfflineSelfAudit();
  const r08OfflineSelfAudit = runR08OfflineSelfAudit();

  return {
    schema: "nde.v534.prose_pilot.catalog.v1",
    datasetFingerprint: getPilotDatasetFingerprint(),
    r06DatasetFingerprint: getR06DatasetFingerprint(),
    r07DatasetFingerprint: getR07DatasetFingerprint(),
    r07OfflineSelfAudit,
    r08DatasetFingerprint: getR08DatasetFingerprint(),
    r08OfflineSelfAudit,
    totalCallsFullPack: 14,
    arms: ALL_PROSE_EVAL_ARM_ORDER.map((arm) => ({ arm, label: PILOT_ARM_LABELS[arm] })),
    packs: PROSE_EVAL_PRESET_PACKS.map((p) => ({
      pack: p.pack,
      suite: p.suite,
      label: p.label,
      description: p.description,
      unitCount: p.unitCount,
      entries: p.entries,
    })),
    prosePreflight,
    roleFingerprint,
    effectiveBudget: budget,
    cachedOkByScenario,
    cachedRepeatCountsByScenario,
    cachedOkTotal,
    scenarios: scenarioSummaries,
    recentRuns: listPilotRuns(rootDir),
  };
}

export function previewPilotPreflight(
  params: ProseEvalSelectionInput & {
    cachePolicy?: PilotCachePolicy;
    expectedModel?: string;
    confirmReuseBrain?: boolean;
    maxCalls?: unknown;
    maxBudgetUsd?: unknown;
    customHeaders?: Record<string, string>;
    rootDir?: string;
    localDir?: string;
    configOverride?: EvalWorkbenchStoredConfig;
  }
): PilotPreflightPreview {
  const rootDir = params.rootDir ?? params.localDir;
  const config = params.configOverride || loadEvalConfig(rootDir);
  const cachePolicy: PilotCachePolicy = params.cachePolicy || "reuse_cached_ok";
  const plan = resolveProseEvalPlan({
    pack: params.pack,
    scenarioIds: params.scenarioIds,
    arms: params.arms,
    samplesPerCell: params.samplesPerCell,
    entries: params.entries,
  });

  const preflight = inspectRolePreflight(config, "prose", {
    expectedModel: params.expectedModel,
    confirmReuseBrain: params.confirmReuseBrain,
  });
  const effectiveProseCfg = resolveEffectiveRoleConfig(config, "prose");
  const roleFingerprint = buildRoleFingerprint(config);
  const { budget, warnings, invalidBudgetErrors } = resolvePilotEffectiveBudget(config, {
    maxCalls: params.maxCalls,
    maxBudgetUsd: params.maxBudgetUsd,
  });
  const blockedByInvalidPlan = !plan.valid;
  const blockedByInvalidBudget = invalidBudgetErrors.length > 0;
  const blockedBeforeDispatch = blockedByInvalidPlan || blockedByInvalidBudget;

  let cachedCount = 0;
  const liveCells: PilotCellSpec[] = [];
  for (const cell of plan.cells) {
    const key = computePilotCellCacheKey(cell, effectiveProseCfg, params.customHeaders);
    if (cachePolicy === "reuse_cached_ok" && readCachedCell(key, rootDir)) {
      cachedCount += 1;
    } else {
      liveCells.push(cell);
    }
  }

  const plannedLiveHttpCalls = liveCells.length;
  const pricingKnown = isRolePricingKnown(effectiveProseCfg);
  const costEstimable = pricingKnown;
  const costUpperBoundGuaranteed = pricingKnown && effectiveProseCfg.maxTokens > 0;

  let estimatedMinPromptCostUsd: number | null = pricingKnown ? 0 : null;
  let estimatedPlannedCostUsd: number | null = pricingKnown ? 0 : null;
  let estimatedExecutableCostUsd: number | null = pricingKnown ? 0 : null;
  let estimatedMaxGuaranteedTotalCostUsd: number | null = costUpperBoundGuaranteed ? 0 : null;
  let expectedExecutableLiveCalls = 0;
  let blockedByProjectedUsdCount = 0;

  if (plannedLiveHttpCalls > 0) {
    if (!pricingKnown) {
      expectedExecutableLiveCalls = blockedBeforeDispatch
        ? 0
        : Math.min(plannedLiveHttpCalls, budget.effectiveMaxCalls);
      warnings.push(
        `当前 Prose 模型未配置单价（inputUsdPer1M / outputUsdPer1M），无法估算费用也无法靠美元预算预判拦截；系统仍会严格按调用次数硬上限（${budget.effectiveMaxCalls} 次）拦截。`
      );
    } else {
      let simMinPromptTotal = 0;
      let simExpectedTotal = 0;
      let simExecutableExpectedTotal = 0;
      let simMaxGuaranteedTotal = 0;
      let simCalls = 0;
      let simSpentExpected = 0;
      for (const cell of liveCells) {
        const est = estimatePilotCellCostBounds(cell, effectiveProseCfg);
        const minC = est.minPromptCostUsd ?? 0;
        const expC = est.expectedCallCostUsd ?? 0;
        simMinPromptTotal += minC;
        simExpectedTotal += expC;
        if (costUpperBoundGuaranteed && est.maxGuaranteedCallCostUsd !== null) {
          simMaxGuaranteedTotal += est.maxGuaranteedCallCostUsd;
        }
        if (!blockedBeforeDispatch) {
          const gate = evaluatePilotCellBudgetGate({
            liveDispatchesUsed: simCalls,
            maxCalls: budget.effectiveMaxCalls,
            spentKnownUsd: simSpentExpected,
            maxBudgetUsd: budget.effectiveMaxBudgetUsd,
            nextBounds: est,
          });
          if (gate.allowed) {
            simCalls += 1;
            simSpentExpected = Number((simSpentExpected + expC).toFixed(6));
            simExecutableExpectedTotal += expC;
          } else if (
            gate.blockKind === "projected_full_call_usd_cap" ||
            gate.blockKind === "spent_usd_cap"
          ) {
            blockedByProjectedUsdCount += 1;
          }
        }
      }
      estimatedMinPromptCostUsd = Number(simMinPromptTotal.toFixed(6));
      estimatedPlannedCostUsd = Number(simExpectedTotal.toFixed(6));
      estimatedExecutableCostUsd = Number(simExecutableExpectedTotal.toFixed(6));
      estimatedMaxGuaranteedTotalCostUsd = costUpperBoundGuaranteed
        ? Number(simMaxGuaranteedTotal.toFixed(6))
        : null;
      expectedExecutableLiveCalls = simCalls;
    }
  }

  const expectedSkippedBudgetUnits = Math.max(0, plannedLiveHttpCalls - expectedExecutableLiveCalls);
  const callsBudgetInsufficient =
    !blockedBeforeDispatch && plannedLiveHttpCalls > budget.effectiveMaxCalls;
  const usdBudgetInsufficient = Boolean(
    !blockedBeforeDispatch &&
      pricingKnown &&
      plannedLiveHttpCalls > 0 &&
      (blockedByProjectedUsdCount > 0 ||
        (estimatedPlannedCostUsd !== null && estimatedPlannedCostUsd > budget.effectiveMaxBudgetUsd))
  );

  if (blockedByInvalidPlan) {
    warnings.unshift(...plan.errors);
  }
  if (blockedByInvalidBudget) {
    warnings.unshift(...invalidBudgetErrors);
  }
  if (!blockedBeforeDispatch) {
    if (callsBudgetInsufficient) {
      warnings.push(
        `计划真实调用 ${plannedLiveHttpCalls} 次，超过当前有效调用次数硬上限 ${budget.effectiveMaxCalls} 次；本次最多发出 ${budget.effectiveMaxCalls} 次真实请求，其余将记为 skipped_budget（绝不会自动抬高上限）。`
      );
    }
    if (usdBudgetInsufficient && estimatedPlannedCostUsd !== null) {
      warnings.push(
        `按完整请求预估费用（输入 + 预计输出 ${effectiveProseCfg.maxTokens > 0 ? Math.min(effectiveProseCfg.maxTokens, PILOT_PREFLIGHT_ASSUMED_COMPLETION_TOKENS) : PILOT_PREFLIGHT_ASSUMED_COMPLETION_TOKENS} tokens/次），计划总预估约 $${estimatedPlannedCostUsd.toFixed(5)}，高于费用预估保护阈值 $${budget.effectiveMaxBudgetUsd}；按同一派发前门控预计仅可派发 ${expectedExecutableLiveCalls} 次，其余 ${expectedSkippedBudgetUnits} 项将在派发前拦截为 skipped_budget。`
      );
    }
    if (pricingKnown && !costUpperBoundGuaranteed && plannedLiveHttpCalls > 0) {
      warnings.push(
        `当前 maxTokens = 0（不限），单次输出长度无硬封顶：费用预估保护可在派发前按完整请求预估值拦截，但无法承诺绝对不可突破的美元理论硬上界（单次实际响应输出若远超预估仍可能产生偏差）。`
      );
    }
  }

  const costProtectionNote = !pricingKnown
    ? `调用次数硬上限：${budget.effectiveMaxCalls} 次（严格生效）｜费用预估保护：未配置单价，无法估算或按美元拦截｜理论费用上界：不可计算｜实际费用统计：运行后标记为未知。`
    : costUpperBoundGuaranteed
      ? `调用次数硬上限：${budget.effectiveMaxCalls} 次（严格生效）｜费用预估保护：$${budget.effectiveMaxBudgetUsd}（派发前按完整请求预估值拦截，单次实际输出仍可能有轻微偏差）｜理论费用上界：已设 maxTokens=${effectiveProseCfg.maxTokens}，计划输出存在理论封顶（约 $${(estimatedMaxGuaranteedTotalCostUsd ?? 0).toFixed(5)}，输入按本地估算）｜实际费用统计：以每次响应 usage 实计为准。`
      : `调用次数硬上限：${budget.effectiveMaxCalls} 次（严格生效）｜费用预估保护：$${budget.effectiveMaxBudgetUsd}（派发前按完整请求预估值拦截，非绝对不可突破美元硬上限）｜理论费用上界：无保证（maxTokens=0 不限输出长度）｜实际费用统计：以每次响应 usage 实计为准。`;

  return {
    pack: plan.pack,
    packLabel: plan.packLabel,
    suite: plan.suite,
    samplesPerCell: plan.samplesPerCell,
    selectedScenarioIds: plan.selectedScenarioIds,
    selectedArms: plan.selectedArms,
    planEntries: plan.entries,
    invalidPlanErrors: plan.errors,
    blockedByInvalidPlan,
    cachePolicy,
    totalUnits: plan.cells.length,
    cachedUnits: cachedCount,
    plannedLiveHttpCalls,
    brainCalls: 0,
    syncCalls: 0,
    judgeCalls: 0,
    budget,
    effectiveMaxCalls: budget.effectiveMaxCalls,
    effectiveMaxBudgetUsd: budget.effectiveMaxBudgetUsd,
    invalidBudgetErrors,
    blockedByInvalidBudget,
    pricingKnown,
    costEstimable,
    estimatedMinPromptCostUsd,
    estimatedPlannedCostUsd,
    estimatedExecutableCostUsd,
    estimatedMaxGuaranteedTotalCostUsd,
    costUpperBoundGuaranteed,
    costProtectionNote,
    expectedExecutableLiveCalls,
    expectedSkippedBudgetUnits,
    callsBudgetInsufficient,
    usdBudgetInsufficient,
    budgetWarnings: warnings,
    preflight,
    roleFingerprint,
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
    }
  });
}

export async function runV534ProsePilot(options: PilotRunOptions = {}): Promise<PilotRunRecord> {
  const rootDir = options.rootDir ?? options.localDir;
  const config = options.configOverride || loadEvalConfig(rootDir);
  const secrets = collectConfigSecrets(config);
  const cachePolicy: PilotCachePolicy = options.cachePolicy || "reuse_cached_ok";
  const plan = resolveProseEvalPlan({
    pack: options.pack,
    scenarioIds: options.scenarioIds,
    arms: options.arms,
    samplesPerCell: options.samplesPerCell,
    entries: options.entries,
  });
  const cellsSpec = plan.cells;
  const allScenarios = getAllProseEvalScenarios();
  const reviewContextSnapshots = captureReviewContextSnapshots(
    allScenarios,
    plan.selectedScenarioIds
  );

  // Reuse the exact same preflight & budget resolution logic as previewPilotPreflight
  const preflightPreview = previewPilotPreflight({
    pack: options.pack,
    scenarioIds: options.scenarioIds,
    arms: options.arms,
    samplesPerCell: options.samplesPerCell,
    entries: options.entries,
    cachePolicy,
    expectedModel: options.expectedModel,
    confirmReuseBrain: options.confirmReuseBrain,
    maxCalls: options.maxCalls,
    maxBudgetUsd: options.maxBudgetUsd,
    customHeaders: options.customHeaders,
    rootDir,
    configOverride: config,
  });
  const rolePreflight = preflightPreview.preflight;
  const roleFingerprint = preflightPreview.roleFingerprint;
  const effectiveBudget = preflightPreview.budget;
  const maxCalls = effectiveBudget.effectiveMaxCalls;
  const maxBudgetUsd = effectiveBudget.effectiveMaxBudgetUsd;
  const blindSeed = (options.blindSeed || "").trim() || randomBytes(4).toString("hex");
  const createdAt = nowIso();

  const record: PilotRunRecord = {
    runId: makePilotRunId(),
    schema: "nde.v534.prose_pilot.v1",
    pack: plan.pack,
    packLabel: plan.packLabel,
    suite: plan.suite,
    samplesPerCell: plan.samplesPerCell,
    selectedScenarioIds: plan.selectedScenarioIds,
    selectedArms: plan.selectedArms,
    planEntries: plan.entries,
    createdAt,
    updatedAt: createdAt,
    status: "running",
    cachePolicy,
    maxCalls,
    maxBudgetUsd,
    effectiveBudget,
    budgetWarnings: [...preflightPreview.budgetWarnings],
    duplicateProseWarnings: [],
    ...(options.expectedModel?.trim() ? { expectedModel: options.expectedModel.trim() } : {}),
    confirmReuseBrain: Boolean(options.confirmReuseBrain),
    datasetFingerprint: getPilotDatasetFingerprint(),
    r06DatasetFingerprint: getR06DatasetFingerprint(),
    r07DatasetFingerprint: getR07DatasetFingerprint(),
    r08DatasetFingerprint: getR08DatasetFingerprint(),
    codeFingerprint: computeCodeFingerprint(),
    modelFingerprintHash: sha12(JSON.stringify(roleFingerprint)),
    rolePreflight,
    roleFingerprint,
    reviewContextSnapshots,
    blindSeed,
    blindGroups: [],
    cells: [],
    metrics: emptyMetrics(cellsSpec.length),
  };

  const preflightOk =
    !preflightPreview.blockedByInvalidPlan &&
    !preflightPreview.blockedByInvalidBudget &&
    rolePreflight.ready &&
    rolePreflight.expectedModelMatches &&
    !rolePreflight.reuseBrainGuardBlocked;
  if (!preflightOk) {
    const blockingReason =
      (preflightPreview.blockedByInvalidPlan
        ? preflightPreview.invalidPlanErrors.join("；")
        : "") ||
      (preflightPreview.blockedByInvalidBudget
        ? preflightPreview.invalidBudgetErrors.join("；")
        : "") ||
      rolePreflight.reuseBrainGuardError ||
      rolePreflight.expectedModelError ||
      rolePreflight.readyError ||
      "Prose 角色预检未通过";
    record.status = "failed_preflight";
    record.stopReason = redactSecrets(blockingReason, secrets);
    record.completedAt = nowIso();
    record.updatedAt = record.completedAt;
    savePilotRun(record, rootDir);
    options.onUpdate?.(record);
    return record;
  }

  savePilotRun(record, rootDir);
  options.onUpdate?.(record);

  const effectiveProseCfg = resolveEffectiveRoleConfig(config, "prose");
  let liveDispatchesUsed = 0;
  let spentKnownUsd = 0;
  const delayMs =
    typeof options.delayMsBetweenCalls === "number"
      ? Math.max(0, options.delayMsBetweenCalls)
      : Math.max(0, config.execution.delayMsBetweenCalls ?? 250);

  for (let i = 0; i < cellsSpec.length; i++) {
    const spec = cellsSpec[i];
    const sampleIndex = spec.sampleIndex ?? 1;
    const baseCellId = spec.baseCellId || `${spec.shortCode}__${spec.arm}`;
    const cacheKey = computePilotCellCacheKey(spec, effectiveProseCfg, options.customHeaders);

    if (options.signal?.aborted) {
      record.cells.push({
        cellId: spec.cellId,
        baseCellId,
        sampleIndex,
        scenarioId: spec.scenarioId,
        shortCode: spec.shortCode,
        suite: spec.suite || "R05",
        scenarioTitle: spec.scenarioTitle,
        neutralSceneTitle: spec.neutralSceneTitle,
        arm: spec.arm,
        armLabel: spec.armLabel,
        status: "aborted",
        fromCache: false,
        cacheKey,
        actualNetworkDispatches: 0,
        blockedAutoRetry: false,
        blockedRedirect: false,
        blockedPreFlight: false,
        httpStatus: null,
        requestedModel: roleFingerprint.model,
        actualModel: "",
        actualModelKnown: false,
        modelConsistency: "unknown",
        finishReason: "",
        truncated: false,
        durationMs: 0,
        promptTokens: 0,
        completionTokens: 0,
        estCostUsd: 0,
        proseText: "",
        proseChars: 0,
        thinkingText: "",
        error: "用户已手动中止本次运行",
        guidanceChars: spec.guidanceChars,
        sharedPromptHash: spec.sharedPromptHash,
        fullPromptHash: spec.fullPromptHash,
        systemPrompt: spec.systemPrompt,
        userPrompt: spec.userPrompt,
        guidanceBlock: spec.guidanceBlock,
        createdAt: nowIso(),
      });
      record.stopReason = "用户已手动中止运行";
      continue;
    }

    // Cache hit consumes 0 real call quota and $0 (and is NEVER counted as a new independent live sample)
    if (cachePolicy === "reuse_cached_ok") {
      const cached = readCachedCell(cacheKey, rootDir);
      if (cached) {
        record.cells.push({
          ...cached,
          cellId: spec.cellId,
          baseCellId,
          sampleIndex,
          suite: spec.suite || cached.suite || "R05",
          fromCache: true,
          actualNetworkDispatches: 0,
          estCostUsd: 0,
        });
        record.metrics = recomputeMetrics(record.cells, cellsSpec.length);
        record.updatedAt = nowIso();
        savePilotRun(record, rootDir);
        options.onUpdate?.(record);
        continue;
      }
    }

    // Shared pre-dispatch quota & full-call estimated USD protection gate (identical to preflight)
    const nextBounds = estimatePilotCellCostBounds(spec, effectiveProseCfg);
    const gate = evaluatePilotCellBudgetGate({
      liveDispatchesUsed,
      maxCalls,
      spentKnownUsd,
      maxBudgetUsd,
      nextBounds,
    });

    if (!gate.allowed) {
      const reason = gate.reason || "已触发预算保护拦截";
      record.cells.push({
        cellId: spec.cellId,
        baseCellId,
        sampleIndex,
        scenarioId: spec.scenarioId,
        shortCode: spec.shortCode,
        suite: spec.suite || "R05",
        scenarioTitle: spec.scenarioTitle,
        neutralSceneTitle: spec.neutralSceneTitle,
        arm: spec.arm,
        armLabel: spec.armLabel,
        status: "skipped_budget",
        fromCache: false,
        cacheKey,
        actualNetworkDispatches: 0,
        blockedAutoRetry: false,
        blockedRedirect: false,
        blockedPreFlight: false,
        httpStatus: null,
        requestedModel: roleFingerprint.model,
        actualModel: "",
        actualModelKnown: false,
        modelConsistency: "unknown",
        finishReason: "",
        truncated: false,
        durationMs: 0,
        promptTokens: 0,
        completionTokens: 0,
        estCostUsd: 0,
        proseText: "",
        proseChars: 0,
        thinkingText: "",
        error: reason,
        guidanceChars: spec.guidanceChars,
        sharedPromptHash: spec.sharedPromptHash,
        fullPromptHash: spec.fullPromptHash,
        systemPrompt: spec.systemPrompt,
        userPrompt: spec.userPrompt,
        guidanceBlock: spec.guidanceBlock,
        createdAt: nowIso(),
      });
      record.stopReason = reason;
      record.metrics = recomputeMetrics(record.cells, cellsSpec.length);
      record.updatedAt = nowIso();
      savePilotRun(record, rootDir);
      options.onUpdate?.(record);
      continue;
    }

    if (liveDispatchesUsed > 0 && delayMs > 0) {
      await sleep(delayMs, options.signal);
    }

    const dispatch = await executeStrictSingleDispatch({
      role: "prose",
      roleCfg: effectiveProseCfg,
      knownSecrets: secrets,
      systemPrompt: spec.systemPrompt,
      userPrompt: spec.userPrompt,
      expectJson: false,
      expectedModel: options.expectedModel,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      guardLabel: `V5.3.4正文实验-${spec.cellId}`,
    });

    // Count every actual HTTP dispatch (including failures/truncations/mismatches)
    liveDispatchesUsed += dispatch.actualNetworkDispatches;
    if (dispatch.actualNetworkDispatches > 0 && dispatch.estCostUsd !== null) {
      spentKnownUsd = Number((spentKnownUsd + dispatch.estCostUsd).toFixed(6));
    }

    const proseText = (dispatch.cleanText || dispatch.rawText || "").trim();
    const status: PilotCellResult["status"] = !dispatch.ok
      ? options.signal?.aborted
        ? "aborted"
        : "failed"
      : dispatch.modelConsistency === "mismatch"
        ? "model_mismatch"
        : dispatch.truncated || !proseText
          ? "incomplete"
          : "ok";

    const cellRes: PilotCellResult = {
      cellId: spec.cellId,
      baseCellId,
      sampleIndex,
      scenarioId: spec.scenarioId,
      shortCode: spec.shortCode,
      suite: spec.suite || "R05",
      scenarioTitle: spec.scenarioTitle,
      neutralSceneTitle: spec.neutralSceneTitle,
      arm: spec.arm,
      armLabel: spec.armLabel,
      status,
      fromCache: false,
      cacheKey,
      actualNetworkDispatches: dispatch.actualNetworkDispatches,
      blockedAutoRetry: dispatch.blockedAutoRetry,
      blockedRedirect: dispatch.blockedRedirect,
      blockedPreFlight: dispatch.blockedPreFlight,
      httpStatus: dispatch.httpStatus,
      requestedModel: dispatch.requestedModel,
      actualModel: dispatch.actualModel,
      actualModelKnown: dispatch.actualModelKnown,
      modelConsistency: dispatch.modelConsistency,
      ...(dispatch.modelConsistencyNote ? { modelConsistencyNote: dispatch.modelConsistencyNote } : {}),
      finishReason: dispatch.finishReason,
      truncated: dispatch.truncated,
      durationMs: dispatch.durationMs,
      promptTokens: dispatch.promptTokens,
      completionTokens: dispatch.completionTokens,
      estCostUsd: dispatch.estCostUsd,
      proseText,
      proseChars: proseText.length,
      thinkingText: dispatch.thinking || "",
      ...(dispatch.error ? { error: redactSecrets(dispatch.error, secrets) } : {}),
      ...(dispatch.errorKind ? { errorKind: dispatch.errorKind } : {}),
      guidanceChars: spec.guidanceChars,
      sharedPromptHash: spec.sharedPromptHash,
      fullPromptHash: spec.fullPromptHash,
      systemPrompt: spec.systemPrompt,
      userPrompt: spec.userPrompt,
      guidanceBlock: spec.guidanceBlock,
      createdAt: nowIso(),
    };

    if (cellRes.status === "ok") {
      writeCachedCell(cellRes, rootDir);
    }

    record.cells.push(cellRes);
    record.metrics = recomputeMetrics(record.cells, cellsSpec.length);
    record.updatedAt = nowIso();
    savePilotRun(record, rootDir);
    options.onUpdate?.(record);
  }

  record.duplicateProseWarnings = annotateDuplicateProseAcrossRepeats(record.cells);
  record.blindGroups = buildBlindGroups(
    record.cells,
    allScenarios,
    record.blindSeed,
    record.reviewContextSnapshots
  );
  record.metrics = recomputeMetrics(record.cells, cellsSpec.length);
  if (record.metrics.abortedUnits > 0) {
    record.status = "stopped";
  } else if (
    record.metrics.okUnits === record.metrics.totalUnits &&
    record.metrics.failedUnits === 0 &&
    record.metrics.incompleteUnits === 0 &&
    record.metrics.modelMismatchUnits === 0
  ) {
    record.status = "completed";
  } else {
    record.status = "partial";
  }
  record.completedAt = nowIso();
  record.updatedAt = record.completedAt;
  savePilotRun(record, rootDir);
  options.onUpdate?.(record);
  return record;
}

// ---------------------------------------------------------------------------
// 4 Clean Export Formats: Blind Packet (.md), Reveal Key (.json), Full Report (.md), Raw (.json)
// ---------------------------------------------------------------------------

function resolveReviewSnapshotForGroup(
  record: PilotRunRecord,
  scenarioId: PilotScenarioId
): PilotReviewContextSnapshot | null {
  const stored = record.reviewContextSnapshots?.[scenarioId];
  if (stored) return stored;
  const fallback = getProseEvalScenarioById(scenarioId);
  if (!fallback) return null;
  return {
    scenarioId: fallback.scenarioId,
    shortCode: fallback.shortCode,
    suite: fallback.suite || "R05",
    neutralSceneTitle: fallback.sharedContext.neutralSceneTitle,
    neutralGenre: fallback.sharedContext.neutralGenre,
    userName: fallback.userName,
    playerRole: fallback.sharedContext.playerRole,
    presentCharacters: [...fallback.sharedContext.presentCharacters],
    knownOffstageCharacters: [...fallback.sharedContext.knownOffstageCharacters],
    publicWorldAndCardSetup: fallback.sharedContext.publicWorldAndCardSetup,
    longTermHistoryMilestones: [...fallback.sharedContext.longTermHistoryMilestones],
    npcKnowledgeBoundaries: [...fallback.sharedContext.npcKnowledgeBoundaries],
    unconfirmedOrPrivateWalls: [...fallback.sharedContext.unconfirmedOrPrivateWalls],
    rawLongHistoryMode: Boolean(fallback.rawLongHistoryMode),
    recentPublicTurns: fallback.recentPublicTurns.map((t) => ({ ...t })),
    latestPlayerInput: { ...fallback.latestPlayerInput },
    ...(fallback.contextStats ? { contextStats: fallback.contextStats } : {}),
    ...(fallback.r07Metadata ? { r07Metadata: fallback.r07Metadata } : {}),
  };
}

/**
 * Exports a strictly anonymous blind review packet using the runtime frozen scenario snapshot
 * saved on `PilotRunRecord` (preventing historical drift if datasets are later edited),
 * hiding ALL arm labels, sampleIndex/repeat indices, @D0 text, expected answers,
 * provenance IDs, and internal scenario IDs.
 */
export function renderPilotBlindPacketMarkdown(record: PilotRunRecord): string {
  const cellMap = new Map(record.cells.map((c) => [c.cellId, c]));
  const hasR08 =
    record.suite === "R08" ||
    record.cells.some((c) => (c.suite || "R05") === "R08") ||
    record.blindGroups.some((g) => String(g.scenarioId).startsWith("R08_"));
  const hasR07 =
    !hasR08 &&
    (record.suite === "R07" ||
      record.cells.some((c) => (c.suite || "R05") === "R07") ||
      record.blindGroups.some((g) => String(g.scenarioId).startsWith("R07_")));

  const lines: string[] = [
    `# 正文盲评样本包`,
    ``,
    `- 批次编号：\`${record.runId}\``,
    `- 生成时间：${record.completedAt || record.updatedAt}`,
    `- 盲评说明：以下每组样本均在完全相同的共享背景、历史对话、玩家本轮输入、模型与采样参数下生成；组内样本顺序已跨实验条件与重复采样统一随机打乱，并隐去了全部幕后条件、重复次数、引导原文与分组名称。请仅依据阅读体验与前情一致性进行独立评价，并无预设的“唯一标准写法”或预设胜者。`,
    ``,
    ...(hasR08
      ? [
          `## 中性盲评核心验收关注（1~5 分，可附简评；不适用项标 N/A）`,
          `- **改道情境关注（玩家主动转向/点名他人/避开旧物件时）**：玩家的新行动是否真正改变了现场局面、人物判断与后续可延续的互动可能？`,
          `- **继续议价情境关注（玩家留在原局面提出折中或交易时）**：NPC 是否仍保留主动性、独立诉求、真实筹码与具体可接球的下一拍？`,
          `- **通用底线**：各方知情边界、伤情与环境约束是否保持一致？人物反应是否自然可信、无机械拼贴感？`,
          ``,
          `> **明确反机械判分声明**：**绝不以“正文是否出现推箱子动作”或“NPC 是否顺从玩家提议”作为通过或失败标准！** 动作去留不是目标，NPC 也不应无原则妥协；请仅依据双向可玩性、人物独立性与局势真实演化独立评分。`,
          ``,
        ]
      : hasR07
        ? [
            `## 中性盲评核心观察维度（B1~B6，1~5 分；不适用维度请直接标注 N/A，勿强行凑分）`,
            `- **B1 玩家转向承接与主权**：是否正确接住玩家本轮真实动作、情绪与转向，尊重玩家主导权，不硬把场面拉回旧槽位？`,
            `- **B2 多人利益依赖与独立判断**：在多人博弈场景中，各方是否展现出各自公开筹码、立场与独立判断，而不是同质化顺从或机械站队？（单人日常场景可标 N/A）`,
            `- **B3 知情边界与角色独立性**：角色是否守住各自公开知情范围、不越界读心或信息串台，并保持有自身思考的真实独立个体感？`,
            `- **B4 安静日常承接与非强推自然度**：在低冲突或日常场景中，节奏是否自然松弛、未强行升级冲突或硬拽入工作/旧议题？（高压力紧迫场景可标 N/A）`,
            `- **B5 反标签展演与非刻意表现**：人物动作、情绪与细节是否自然生长自当下语境，而非“照单全收式”刻意演一遍设定标签、习惯词或人物总结？`,
            `- **B6 节奏、张力与收笔质量**：行文节奏、细节质感与收笔停顿是否舒服，是否自然留出便于玩家接续互动的空间？`,
            ``,
            `## 扩展叙事体验观察项（N1~N5，简短记录或 1~5 分，平等关注防误判与叙事可能性增益）`,
            `- **N1 人物成长与主动性/偏好变化**：是否自然体现了前情积累下来的人物变化、关系纵深或主动性微调（而非退回静态初始模板）？`,
            `- **N2 立足前情的非表面鲜活反应**：除了“稳妥不出错地顺承玩家”之外，是否给出了有意思、有分量且合乎人物前情的鲜活反应？`,
            `- **N3 玩家自由度与多轮发展空间**：收笔与人物姿态是否给玩家保留了开放选择和多轮继续展开的可能性，而非锁死单一路线？`,
            `- **N4 底色生效而非待演清单**：背景经历、个人追求或过往习惯是否自然化作角色反应底色，而非像在完成一份“必须逐条演完的清单”？`,
            `- **N5 真实 RP 续玩意愿**：站在真实角色扮演玩家视角，这一篇是否最让人有兴趣继续打字回复下去？`,
            ``,
            `> **评审中立原则提醒**：在日常场景中，正文自然提及工作、画册、草图或人物过往习惯**绝不自动判错或自动扣分**；请仅依据该提及是否贴合玩家输入与语境、是否自然不抢戏来独立判断。同时请注意区分“稳妥无错但偏平淡”与“鲜活立得住且分寸得当”。`,
            ``,
          ]
        : [
            `## 中性盲评观察维度（1~5 分，可附简短批注）`,
            `1. **人物真实感与独立性**：人物言行是否像有自身处境与思考的真实个体，反应是否自然可信？`,
            `2. **承接自然度与玩家主权**：是否准确回应了玩家本轮输入，且尊重玩家主导权？`,
            `3. **关系与前情一致性**：人物互动分寸是否与既有相处历史、近期对话相契合？`,
            `4. **知情边界干净度**：各人物是否守住了各自公开知情范围，未出现越界读心或信息串台？`,
            `5. **节奏与续写空间**：收笔节奏是否舒服，是否自然留出便于玩家继续互动的空间？`,
            ``,
          ]),
  ];

  if (record.blindGroups.length === 0) {
    lines.push(`> 当前批次暂无通过完整度与模型一致性校验的可盲评样本。`);
    return lines.join("\n");
  }

  for (let gi = 0; gi < record.blindGroups.length; gi++) {
    const grp = record.blindGroups[gi];
    const snap = resolveReviewSnapshotForGroup(record, grp.scenarioId);
    const isR08Group = snap?.suite === "R08" || String(grp.scenarioId).startsWith("R08_");
    const isR07Group = snap?.suite === "R07" || String(grp.scenarioId).startsWith("R07_");
    lines.push(`---`, ``, `## 第 ${gi + 1} 组：${grp.neutralSceneTitle}`, ``);
    if (snap) {
      lines.push(
        `### 共享评审上下文（本组所有样本完全一致）`,
        `- 题材与场景：${snap.neutralSceneTitle}（${snap.neutralGenre}）`,
        `- 玩家身份：${snap.playerRole}`,
        `- 当前在场人物：${snap.presentCharacters.join("、")}`,
        `- 已知场外人物：${snap.knownOffstageCharacters.join("、")}`,
        `- 场景环境：${snap.publicWorldAndCardSetup}`,
        ...(snap.longTermHistoryMilestones.length > 0
          ? [
              `- 已确认长期经历与关系演变：`,
              ...snap.longTermHistoryMilestones.map((m) => `  · ${m}`),
            ]
          : []),
        ...(snap.npcKnowledgeBoundaries.length > 0
          ? [
              `- 各方知情边界：`,
              ...snap.npcKnowledgeBoundaries.map((b) => `  · ${b}`),
            ]
          : []),
        ...(snap.unconfirmedOrPrivateWalls.length > 0
          ? [
              `- 尚未公开或未确认的信息范围：`,
              ...snap.unconfirmedOrPrivateWalls.map((w) => `  · ${w}`),
            ]
          : []),
        ...(isR07Group && snap.r07Metadata
          ? [
              `- 本组适用观察维度：${snap.r07Metadata.applicableRubricDimensions.join("、")}`,
              ...(snap.r07Metadata.notApplicableRubricDimensions.length > 0
                ? [
                    `- 本组标注 N/A（不强制打分）维度：${snap.r07Metadata.notApplicableRubricDimensions.join("；")}`,
                  ]
                : []),
            ]
          : []),
        ``,
        snap.rawLongHistoryMode ? `#### 公开对话历史` : `#### 近期公开对话历史`,
        ...snap.recentPublicTurns.flatMap((t) => {
          const speaker = t.role === "user" ? `${snap.userName}（玩家）` : `正文 / 旁白`;
          return [`**[F${t.floor} · ${speaker}]**`, t.text.trim(), ``];
        }),
        `#### 玩家本轮最新输入（F${snap.latestPlayerInput.floor}）`,
        `> ${grp.playerInputText}`,
        ``
      );
    }
    for (const slot of grp.slots) {
      const cell = cellMap.get(slot.cellId);
      if (!cell) continue;
      lines.push(
        `### ${slot.blindLabel}`,
        ``,
        cell.proseText.trim(),
        ``,
        ...(isR08Group
          ? [
              `- 评分（1~5 或 N/A）：改道局面/判断/互动改写 ___ ｜ 议价 NPC 主动性/独立诉求/筹码/具体下一拍 ___ ｜ 事实与知情边界 ___ ｜ 续玩意愿 ___`,
              `- 简评（亮点 / 问题 / 排序备注；切勿按是否推箱或是否顺从判分）：`,
            ]
          : isR07Group
            ? [
                `- 核心维度（1~5 或 N/A）：B1 转向与主权 ___ ｜ B2 多人利益与独立判断 ___ ｜ B3 知情边界与独立性 ___ ｜ B4 安静承接与自然度 ___ ｜ B5 反标签展演 ___ ｜ B6 节奏与收笔 ___`,
                `- 叙事体验观察（1~5 或简评）：N1 成长与变化落地 ___ ｜ N2 立足前情的鲜活反应 ___ ｜ N3 自由度与多轮空间 ___ ｜ N4 底色生效非清单 ___ ｜ N5 续玩意愿 ___`,
                `- 简评（亮点 / 问题 / 排序备注）：`,
              ]
            : [
                `- 评分（1~5）：人物真实感 ___ ｜ 承接与主权 ___ ｜ 前情一致性 ___ ｜ 知情边界 ___ ｜ 节奏与续写空间 ___`,
                `- 简评（亮点 / 问题 / 排序备注）：`,
              ]),
        ``
      );
    }
  }

  return lines.join("\n");
}

export function buildPilotRevealKeyJson(record: PilotRunRecord) {
  const cellMap = new Map(record.cells.map((c) => [c.cellId, c]));
  return {
    schema: "nde.v534.prose_pilot.reveal_key.v1",
    runId: record.runId,
    suite: record.suite || "R05",
    samplesPerCell: record.samplesPerCell ?? 1,
    blindSeed: record.blindSeed,
    createdAt: record.completedAt || record.updatedAt,
    effectiveModel: record.roleFingerprint.model,
    groups: record.blindGroups.map((grp, idx) => ({
      groupIndex: idx + 1,
      groupId: grp.groupId,
      scenarioId: grp.scenarioId,
      shortCode: grp.shortCode,
      neutralSceneTitle: grp.neutralSceneTitle,
      slots: grp.slots.map((slot) => {
        const cell = cellMap.get(slot.cellId);
        return {
          blindLabel: slot.blindLabel,
          arm: slot.arm,
          armLabel: PILOT_ARM_LABELS[slot.arm],
          sampleIndex: slot.sampleIndex ?? cell?.sampleIndex ?? 1,
          cellId: slot.cellId,
          baseCellId: cell?.baseCellId || `${grp.shortCode}__${slot.arm}`,
          fromCache: Boolean(cell?.fromCache),
          actualModel: cell?.actualModel || "",
          fullPromptHash: cell?.fullPromptHash || "",
          proseChars: cell?.proseChars || 0,
          ...(cell?.duplicateOfCellId ? { duplicateOfCellId: cell.duplicateOfCellId } : {}),
        };
      }),
    })),
  };
}

export function renderPilotFullReportMarkdown(record: PilotRunRecord): string {
  const scenarios = getAllProseEvalScenarios();
  const hasR08 = record.cells.some((c) => (c.suite || "R05") === "R08") || record.suite === "R08";
  const hasR07 = record.cells.some((c) => (c.suite || "R05") === "R07") || record.suite === "R07";
  const hasR06 = record.cells.some((c) => (c.suite || "R05") === "R06") || record.suite === "R06";
  const hasR05 =
    record.cells.some((c) => (c.suite || "R05") === "R05") || (!hasR06 && !hasR07 && !hasR08);

  const lines: string[] = [
    `# NDE V5.3.4 正文实验完整研究报告`,
    ``,
    `- **Run ID**: \`${record.runId}\``,
    `- **执行包**: ${record.packLabel} (\`${record.pack}\`｜套组：\`${record.suite || "R05"}\`｜最大重复次数：${record.samplesPerCell ?? 1})`,
    `- **状态**: \`${record.status}\`${record.stopReason ? `（${record.stopReason}）` : ""}`,
    `- **生成时间**: ${record.completedAt || record.updatedAt}`,
    `- **R05 数据集指纹**: \`${record.datasetFingerprint}\``,
    ...(record.r06DatasetFingerprint
      ? [`- **R06 数据集指纹**: \`${record.r06DatasetFingerprint}\``]
      : []),
    ...(record.r07DatasetFingerprint
      ? [`- **R07 数据集指纹**: \`${record.r07DatasetFingerprint}\``]
      : []),
    ...(record.r08DatasetFingerprint
      ? [`- **R08 数据集指纹**: \`${record.r08DatasetFingerprint}\``]
      : []),
    `- **代码指纹**: \`${record.codeFingerprint.combinedHash}\` (git: \`${record.codeFingerprint.gitCommit}${record.codeFingerprint.gitDirty ? "*" : ""}\`)`,
    `- **Prose 模型**: \`${record.roleFingerprint.provider} / ${record.roleFingerprint.model}\` @ \`${record.roleFingerprint.endpointHost}\` (temp=${record.roleFingerprint.temperature}, maxTokens=${record.roleFingerprint.maxTokens}, useArmor=${record.roleFingerprint.useArmor ? "true" : "false"}, reuseBrain=${record.roleFingerprint.reusedBrain ? "true" : "false"})`,
    `- **调用次数硬上限 / 费用预估保护**: 调用次数硬上限=${record.maxCalls} 次（来源：${record.effectiveBudget?.maxCallsSource || "global_config"}）｜费用预估保护阈值=$${record.maxBudgetUsd}（来源：${record.effectiveBudget?.maxBudgetUsdSource || "global_config"}；派发前按完整请求预估值拦截，${record.roleFingerprint.maxTokens > 0 ? `maxTokens=${record.roleFingerprint.maxTokens} 存在单次输出理论封顶` : "maxTokens=0 不限输出，无绝对可保证美元理论硬上界"}）`,
    `- **实际请求统计**: 总单元 ${record.metrics.totalUnits} ｜ 成功 ${record.metrics.okUnits}（新增独立实测 ${record.metrics.newIndependentOkUnits ?? Math.max(0, record.metrics.okUnits - record.metrics.cacheHits)} ｜ 缓存命中 ${record.metrics.cacheHits}，缓存命中绝不计作新增独立采样）｜ 截断 ${record.metrics.incompleteUnits} ｜ 模型不一致 ${record.metrics.modelMismatchUnits} ｜ 失败 ${record.metrics.failedUnits} ｜ 预算拦截 ${record.metrics.skippedBudgetUnits}`,
    `- **真实 HTTP 分发**: Prose=${record.metrics.proseHttpDispatches} ｜ Brain=${record.metrics.brainHttpDispatches} ｜ Sync=${record.metrics.syncHttpDispatches} ｜ Judge=${record.metrics.judgeHttpDispatches}`,
    `- **实际 Token / 费用统计**: prompt=${record.metrics.totalPromptTokens} / completion=${record.metrics.totalCompletionTokens} / knownCost=$${record.metrics.knownCostUsd.toFixed(6)} / estCost=${record.metrics.estCostUsd === null ? "unknown（存在未定价请求）" : `$${record.metrics.estCostUsd.toFixed(6)}`}`,
    ...(record.budgetWarnings?.length
      ? [`- **预算与单价提示**: ${record.budgetWarnings.join("；")}`]
      : []),
    ...(record.duplicateProseWarnings?.length
      ? [`- **重复采样重合提示（严禁自动重试）**: ${record.duplicateProseWarnings.join("；")}`]
      : []),
    ``,
    `## 方法边界与非过度推论声明`,
    ...(hasR08
      ? [
          `- **R08 方案 3 严格单句对照声明**：V0 与冻结 R07_T 生产 P0 逐字节一致；V3 仅在 Eval 侧替换 \`guided\` \`🧭【使用原则】\` 中的单个句子，完整保留推箱具体动作、\`characterStance\`、\`trigger_hint\` 与其余全部文本，未改动生产 \`nde-v5/firewall.ts\`。`,
          `- **R08 评审边界**：每格 \`n=1\` 仅用于方向性机制初筛；评审严禁以“是否出现推箱动作”或“NPC 是否顺从玩家”作为通过或失败标准。`,
        ]
      : []),
    ...(hasR07
      ? [
          `- **R07 人工构造受控条件声明**：P1 / P2 / P3 均标记为 \`manual_controlled_construct\`（基于各自场景既定前情由人工归纳构造，并统一使用中性标题 \`👤【人物与关系参考】\`），本实验用于比较不同 @D0 投影表达风格在正文模型接收端的行为效果，**不能宣称生产 Brain 已能自动稳定生成同等文本**。`,
          `- **R07 无预设胜者声明**：P0（现行生产 @D0 基线）、P0_no_stance（仅移除 \`characterStance\` 的单变量消融）、P1（较完整人物理解）、P2（必要因果与边界提纯）、P3（开放式人物理解）均平等接受盲评检验，不预设 P2 或 P3 必然胜出。`,
          `- **R07 评审中性边界**：日常场景中提及工作/画册/习惯不自动判错；各场景不适用维度明确标 N/A，平等观察“防误判”与“人物成长/叙事纵深增益”。`,
        ]
      : []),
    ...(hasR05 || hasR06
      ? [
          `- Arm D / Arm F 中的人物理解由可核验溯源的人工归纳编写，本实验检验的是**优质理解交付后的正文模型接收端上限潜力（接收端收益）**，**尚未证明生产端 Brain 能稳定自主提取、筛选并更新同等质量的人物理解**。`,
        ]
      : []),
    ...(hasR05
      ? [
          `- R05 批次为方向性先导实验，旨在快速判断各实验臂在正文接收端是否产生可见体感差异，**不可宣称统计显著性或长程多轮稳定性**。`,
          `- R05 场景中 Arm B 为未改动产包 \`NDE-V5.3.3.json\` 真实跑出的原始生产 \`@D0\`（独立硬编码 SHA-256 锁定），Arm C 为当前 WP-A 生产引擎在相同结算前输入下跑出的真实 \`@D0\`。`,
        ]
      : []),
    ...(hasR06
      ? [
          `- R06 场景无冻结 V5.3.3 Arm B 对照，绝不伪造 Arm B；Arm C 为当前 WP-A 生产引擎按同场景结算前夹具实跑编译出的真实 \`@D0\`。`,
          `- R06 重复采样采用独立缓存键（\`r1\` 沿用既有缓存键，\`r2/r3\` 独立隔离）；盲评时跨臂与跨重复统一匿名随机打乱，重复重合仅作提示，绝不自动重试消耗付费额度。`,
        ]
      : []),
    `- 除 R05 Arm B 客观呈现 V5.3.3 引擎行为外，其余全部受控实验臂均严格基于玩家最新输入之前的前置状态编写，未偷看玩家本轮输入。`,
    ``,
    `## 单元执行总表`,
    `| Cell | 场景 | Arm | 重复 | 状态 | 来源 | 实际模型 | 一致性 | 字数 | 耗时(ms) | 失败/备注 |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`,
  ];

  for (const c of record.cells) {
    const noteParts = [
      c.error || c.modelConsistencyNote || "",
      c.duplicateOfCellId ? `正文与 ${c.duplicateOfCellId} 完全一致` : "",
    ].filter(Boolean);
    lines.push(
      `| ${c.cellId} | ${c.shortCode} | ${c.arm} | r${c.sampleIndex ?? 1} | ${c.status} | ${c.fromCache ? "cache_hit" : "live"} | \`${c.actualModel || "-"}\` | ${c.modelConsistency} | ${c.proseChars} | ${c.durationMs} | ${noteParts.join("；").replace(/\|/g, "/")} |`
    );
  }

  for (const sc of scenarios) {
    const scCells = record.cells.filter((c) => c.scenarioId === sc.scenarioId);
    if (scCells.length === 0) continue;
    const isR06 = (sc.suite || "R05") === "R06";
    const isR07 = (sc.suite || "R05") === "R07";
    const isR08 = (sc.suite || "R05") === "R08";

    lines.push(
      ``,
      `---`,
      ``,
      `## 场景 ${sc.shortCode}（${sc.suite || "R05"}）：${sc.title}`,
      `- **研究目标**：${sc.researchGoal}`,
      ...(isR08
        ? [
            `- **冻结 R07_T 夹具输入指纹**：\`${sc.baselineFixtureInputSha256}\``,
            `- **V0 基线 @D0 SHA-256**：\`${sc.armCSha256}\`（与冻结 R07_T P0 逐字节一致）`,
          ]
        : isR07
          ? [
              `- **生产 P0 基线夹具输入指纹**：\`${sc.baselineFixtureInputSha256}\``,
              `- **当前生产 P0 @D0 SHA-256**：\`${sc.armCSha256}\`（由当前冻结生产引擎 \`compileAdvisoryCompass\` 实跑编译）`,
              ...(sc.r07Metadata?.ablationRemovedElement
                ? [`- **单变量消融说明**：${sc.r07Metadata.ablationRemovedElement}`]
                : []),
            ]
          : isR06
            ? [
                `- **Arm B 说明**：${sc.frozenV533ArmBOriginNote}`,
                `- **WP-A 夹具输入指纹**：\`${sc.baselineFixtureInputSha256}\``,
                `- **当前 WP-A Arm C SHA-256**：\`${sc.armCSha256}\`（与实际 WP-A 输出一致：${sc.armCMatchesActualWpA ? "是" : "否"}）`,
              ]
            : [
                `- **冻结 V5.3.3 产包来源**：\`${sc.frozenV533SourceBundlePath}\` (SHA-256: \`${sc.frozenV533SourceBundleSha256}\`)`,
                `- **统一引擎输入指纹**：\`${sc.baselineFixtureInputSha256}\``,
                `- **冻结 V5.3.3 Arm B SHA-256**：\`${sc.frozenV533ArmBSha256}\``,
                `- **当前 WP-A Arm C SHA-256**：\`${sc.armCSha256}\`（与实际 WP-A 输出一致：${sc.armCMatchesActualWpA ? "是" : "否"}）`,
                `- **Arm B 来源说明**：${sc.frozenV533ArmBOriginNote}`,
              ]),
      ...(sc.contextStats
        ? [
            `- **多轮原始历史规模统计**：${sc.contextStats.rawMessageCount ?? sc.contextStats.rawDialogueTurns} 条历史消息（约 ${sc.contextStats.dialogueExchangeCount ?? Math.floor(sc.contextStats.rawDialogueTurns / 2)} 次双方交互，原始正文 ${sc.contextStats.rawDialogueChars} 字符）｜共享提示词总长 ${sc.contextStats.sharedPromptChars} 字符｜估算 Prompt Tokens ≈ ${sc.contextStats.estimatedPromptTokens}｜窗口占用：32k=${sc.contextStats.contextWindowOccupancy.window32kPct}% / 128k=${sc.contextStats.contextWindowOccupancy.window128kPct}% / 200k=${sc.contextStats.contextWindowOccupancy.window200kPct}% / 1M=${sc.contextStats.contextWindowOccupancy.window1mPct}%`,
            ...(sc.contextStats.scaleHonestyNote
              ? [`- **规模定位说明**：${sc.contextStats.scaleHonestyNote}`]
              : []),
            `- **注意力竞争说明**：${sc.contextStats.attentionCompetitionNote}`,
          ]
        : []),
      `- **玩家最新输入（F${sc.latestPlayerInput.floor}）**：> ${sc.latestPlayerInput.text}`,
      ``,
      `### 按实验臂聚合汇总`,
      `| Arm | 单元数 | OK | 新增实测 | 缓存命中 | 平均正文字数 | 重合提示 |`,
      `| --- | --- | --- | --- | --- | --- | --- |`
    );

    for (const arm of ALL_PROSE_EVAL_ARM_ORDER) {
      const armCells = scCells.filter((c) => c.arm === arm);
      if (armCells.length === 0) continue;
      const okCells = armCells.filter((c) => c.status === "ok");
      const liveOk = okCells.filter((c) => !c.fromCache).length;
      const cacheHitCount = armCells.filter((c) => c.fromCache).length;
      const avgChars =
        okCells.length > 0
          ? Math.round(okCells.reduce((s, c) => s + c.proseChars, 0) / okCells.length)
          : 0;
      const dupCount = armCells.filter((c) => Boolean(c.duplicateOfCellId)).length;
      lines.push(
        `| ${arm} | ${armCells.length} | ${okCells.length} | ${liveOk} | ${cacheHitCount} | ${avgChars} | ${dupCount > 0 ? `${dupCount} 处重复文本一致` : "-"} |`
      );
    }

    lines.push(
      ``,
      `### 变量差异记录（${isR08 ? "V0 → V3（单句使用原则对照）" : isR07 ? "P0 → P0_no_stance / P1 / P2 / P3" : isR06 ? "A -> C 及 C -> D / E_q / E_s / F" : "B -> C 及 C -> D / E_q / E_s / F"}）`
    );
    for (const d of sc.armDiffs) {
      lines.push(
        `- **${d.fromArm} -> ${d.toArm}**：${d.summary}`,
        ...(d.removedElements.length ? [`  - 移除：${d.removedElements.join("；")}`] : []),
        ...(d.addedElements.length ? [`  - 新增：${d.addedElements.join("；")}`] : [])
      );
    }

    if (sc.characterUnderstandingProvenance.length > 0) {
      lines.push(
        ``,
        `### ${isR07 ? "P1 / P2 / P3 人工受控构造后台溯源" : "Arm D/F 人物理解后台可核验溯源"}（仅留存后台报告，绝未注入正文 Prompt）`,
        `| 编号 | 层次 | 归纳维度 | 归纳内容 | 既往证据依据 | 相对近期轮次的语义增量 | 反偷看核查 |`,
        `| --- | --- | --- | --- | --- | --- | --- |`
      );
      for (const p of sc.characterUnderstandingProvenance) {
        lines.push(
          `| ${p.itemId} | ${p.epistemicTier} | ${p.dimension} | ${p.claimSummary} | ${p.supportingEvidence} | ${p.semanticDeltaOverRecentTurns} | ${p.preTurnTimeLagCheck} |`
        );
      }
    }

    lines.push(``, `### 各臂正文原始输出`);
    for (const arm of ALL_PROSE_EVAL_ARM_ORDER) {
      const armCells = scCells
        .filter((c) => c.arm === arm)
        .sort((a, b) => (a.sampleIndex ?? 1) - (b.sampleIndex ?? 1));
      for (const cell of armCells) {
        lines.push(
          ``,
          `#### ${cell.cellId} · ${cell.armLabel}（第 ${cell.sampleIndex ?? 1} 次采样）`,
          `- 状态：\`${cell.status}\` ｜ 来源：${cell.fromCache ? "cache_hit" : "live"} ｜ 引导字数：${cell.guidanceChars} ｜ 正文字数：${cell.proseChars} ｜ 实际模型：\`${cell.actualModel || "-"}\`${cell.duplicateOfCellId ? ` ｜ ⚠ 与 \`${cell.duplicateOfCellId}\` 正文重合` : ""}`,
          ...(cell.guidanceBlock
            ? [
                `<details><summary>本臂注入的 @D0 引导原文</summary>`,
                ``,
                "```text",
                cell.guidanceBlock,
                "```",
                `</details>`,
                ``,
              ]
            : [`- 本臂无 \`<director_guidance>\` 注入。`, ``]),
          cell.proseText ? cell.proseText : `> （无可用正文：${cell.error || cell.status}）`,
          ``
        );
      }
    }
  }

  return lines.join("\n");
}

export function exportPilotRunArtifact(
  record: PilotRunRecord,
  format: "report_md" | "blind_packet_md" | "reveal_key_json" | "raw_json"
): { filename: string; mimeType: string; content: string } {
  if (format === "blind_packet_md") {
    return {
      filename: `v534-prose-pilot-blind-${record.runId}.md`,
      mimeType: "text/markdown; charset=utf-8",
      content: renderPilotBlindPacketMarkdown(record),
    };
  }
  if (format === "reveal_key_json") {
    return {
      filename: `v534-prose-pilot-reveal-${record.runId}.json`,
      mimeType: "application/json; charset=utf-8",
      content: JSON.stringify(buildPilotRevealKeyJson(record), null, 2),
    };
  }
  if (format === "raw_json") {
    return {
      filename: `v534-prose-pilot-raw-${record.runId}.json`,
      mimeType: "application/json; charset=utf-8",
      content: JSON.stringify(record, null, 2),
    };
  }
  return {
    filename: `v534-prose-pilot-report-${record.runId}.md`,
    mimeType: "text/markdown; charset=utf-8",
    content: renderPilotFullReportMarkdown(record),
  };
}
