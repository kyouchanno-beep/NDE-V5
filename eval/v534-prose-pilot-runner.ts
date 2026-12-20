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
  buildPilotCells,
  getPilotDatasetFingerprint,
  getPilotScenarios,
  PILOT_ARM_LABELS,
  PILOT_ARM_ORDER,
  type PilotArmId,
  type PilotCellSpec,
  type PilotPackId,
  type PilotScenarioId,
  type PilotScenarioSpec,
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

export interface PilotPreflightPreview {
  pack: PilotPackId;
  packLabel: string;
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
  scenarioId: PilotScenarioId;
  shortCode: "S1" | "S2";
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
  shortCode: "S1" | "S2";
  neutralSceneTitle: string;
  playerInputText: string;
  slots: Array<{
    blindLabel: string;
    arm: PilotArmId;
    cellId: string;
  }>;
}

export interface PilotRunMetrics {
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
  expectedModel?: string;
  confirmReuseBrain: boolean;
  datasetFingerprint: string;
  codeFingerprint: EvalCodeFingerprint;
  modelFingerprintHash: string;
  rolePreflight: RolePreflightSummary;
  roleFingerprint: RoleModelFingerprint;
  blindSeed: string;
  blindGroups: PilotBlindGroup[];
  cells: PilotCellResult[];
  metrics: PilotRunMetrics;
}

export interface PilotRunIndexEntry {
  runId: string;
  pack: PilotPackId;
  packLabel: string;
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

export interface PilotRunOptions {
  pack?: PilotPackId;
  cachePolicy?: PilotCachePolicy;
  maxCalls?: number;
  maxBudgetUsd?: number;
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

export const PILOT_PACK_LABELS: Record<PilotPackId, string> = {
  pilot_all_14: "全量先导 14 次（S1 × 7 臂 + S2 × 7 臂）",
  pilot_s1_7: "单场景 S1 · 7 次（长期关系日常 × 7 臂）",
  pilot_s2_7: "单场景 S2 · 7 次（多人局面转向 × 7 臂）",
};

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

export function computePilotCellCacheKey(
  cell: PilotCellSpec,
  roleCfg: EvalRoleModelConfig,
  customHeaders?: Record<string, string>
): string {
  const { cacheEndpointDigest } = normalizeSafeEndpoint(roleCfg.baseUrl);
  return sha256Hex(
    JSON.stringify({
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
    })
  ).slice(0, 24);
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

function buildBlindGroups(
  cells: PilotCellResult[],
  scenarios: PilotScenarioSpec[],
  seed: string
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
    const sc = scenarioMap.get(scenarioId);
    if (!sc || list.length === 0) continue;
    const shuffled = deterministicShuffle(list, `${seed}::${scenarioId}`);
    groups.push({
      groupId: `GRP_${sc.shortCode}`,
      scenarioId,
      shortCode: sc.shortCode,
      neutralSceneTitle: sc.sharedContext.neutralSceneTitle,
      playerInputText: sc.latestPlayerInput.text,
      slots: shuffled.map((cell, idx) => ({
        blindLabel: `样本 ${idx + 1}`,
        arm: cell.arm,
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
    if (c.status === "ok") m.okUnits += 1;
    else if (c.status === "incomplete") m.incompleteUnits += 1;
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
  const scenarios = getPilotScenarios();
  const cells = buildPilotCells("pilot_all_14");
  const prosePreflight = inspectRolePreflight(config, "prose");
  const effectiveProseCfg = resolveEffectiveRoleConfig(config, "prose");
  const roleFingerprint = buildRoleFingerprint(config);
  const { budget } = resolvePilotEffectiveBudget(config);

  const cachedOkByScenario: Record<PilotScenarioId, number> = {
    PILOT_S1_DAILY: 0,
    PILOT_S2_PIVOT: 0,
  };
  for (const cell of cells) {
    const key = computePilotCellCacheKey(cell, effectiveProseCfg);
    if (readCachedCell(key, rootDir)) {
      cachedOkByScenario[cell.scenarioId] += 1;
    }
  }

  return {
    schema: "nde.v534.prose_pilot.catalog.v1",
    datasetFingerprint: getPilotDatasetFingerprint(),
    totalCallsFullPack: cells.length,
    arms: PILOT_ARM_ORDER.map((arm) => ({ arm, label: PILOT_ARM_LABELS[arm] })),
    packs: (["pilot_all_14", "pilot_s1_7", "pilot_s2_7"] as PilotPackId[]).map((pack) => ({
      pack,
      label: PILOT_PACK_LABELS[pack],
      unitCount: pack === "pilot_all_14" ? 14 : 7,
    })),
    prosePreflight,
    roleFingerprint,
    effectiveBudget: budget,
    cachedOkByScenario,
    cachedOkTotal: cachedOkByScenario.PILOT_S1_DAILY + cachedOkByScenario.PILOT_S2_PIVOT,
    scenarios: scenarios.map((sc) => ({
      scenarioId: sc.scenarioId,
      shortCode: sc.shortCode,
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
      armPreviews: PILOT_ARM_ORDER.map((arm) => {
        const cell = cells.find((c) => c.scenarioId === sc.scenarioId && c.arm === arm)!;
        return {
          arm,
          armLabel: cell.armLabel,
          cellId: cell.cellId,
          guidanceChars: cell.guidanceChars,
          guidanceBlock: cell.guidanceBlock,
          sharedPromptHash: cell.sharedPromptHash,
          fullPromptHash: cell.fullPromptHash,
        };
      }),
    })),
    recentRuns: listPilotRuns(rootDir),
  };
}

export function previewPilotPreflight(params: {
  pack?: PilotPackId;
  cachePolicy?: PilotCachePolicy;
  expectedModel?: string;
  confirmReuseBrain?: boolean;
  maxCalls?: number;
  maxBudgetUsd?: number;
  customHeaders?: Record<string, string>;
  rootDir?: string;
  localDir?: string;
  configOverride?: EvalWorkbenchStoredConfig;
}): PilotPreflightPreview {
  const rootDir = params.rootDir ?? params.localDir;
  const config = params.configOverride || loadEvalConfig(rootDir);
  const pack: PilotPackId = params.pack || "pilot_all_14";
  const cachePolicy: PilotCachePolicy = params.cachePolicy || "reuse_cached_ok";
  const preflight = inspectRolePreflight(config, "prose", {
    expectedModel: params.expectedModel,
    confirmReuseBrain: params.confirmReuseBrain,
  });
  const effectiveProseCfg = resolveEffectiveRoleConfig(config, "prose");
  const roleFingerprint = buildRoleFingerprint(config);
  const cells = buildPilotCells(pack);
  const { budget, warnings, invalidBudgetErrors } = resolvePilotEffectiveBudget(config, {
    maxCalls: params.maxCalls,
    maxBudgetUsd: params.maxBudgetUsd,
  });
  const blockedByInvalidBudget = invalidBudgetErrors.length > 0;

  let cachedCount = 0;
  const liveCells: PilotCellSpec[] = [];
  for (const cell of cells) {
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
      expectedExecutableLiveCalls = blockedByInvalidBudget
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
        if (!blockedByInvalidBudget) {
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
          } else if (gate.blockKind === "projected_full_call_usd_cap" || gate.blockKind === "spent_usd_cap") {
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
  const callsBudgetInsufficient = !blockedByInvalidBudget && plannedLiveHttpCalls > budget.effectiveMaxCalls;
  const usdBudgetInsufficient = Boolean(
    !blockedByInvalidBudget &&
      pricingKnown &&
      plannedLiveHttpCalls > 0 &&
      (blockedByProjectedUsdCount > 0 ||
        (estimatedPlannedCostUsd !== null && estimatedPlannedCostUsd > budget.effectiveMaxBudgetUsd))
  );

  if (blockedByInvalidBudget) {
    warnings.unshift(...invalidBudgetErrors);
  } else {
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
    pack,
    packLabel: PILOT_PACK_LABELS[pack],
    cachePolicy,
    totalUnits: cells.length,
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
  const pack: PilotPackId = options.pack || "pilot_all_14";
  const cachePolicy: PilotCachePolicy = options.cachePolicy || "reuse_cached_ok";
  const cellsSpec = buildPilotCells(pack);
  const scenarios = getPilotScenarios();

  // Reuse the exact same preflight & budget resolution logic as previewPilotPreflight
  const preflightPreview = previewPilotPreflight({
    pack,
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
    pack,
    packLabel: PILOT_PACK_LABELS[pack],
    createdAt,
    updatedAt: createdAt,
    status: "running",
    cachePolicy,
    maxCalls,
    maxBudgetUsd,
    effectiveBudget,
    budgetWarnings: [...preflightPreview.budgetWarnings],
    ...(options.expectedModel?.trim() ? { expectedModel: options.expectedModel.trim() } : {}),
    confirmReuseBrain: Boolean(options.confirmReuseBrain),
    datasetFingerprint: getPilotDatasetFingerprint(),
    codeFingerprint: computeCodeFingerprint(),
    modelFingerprintHash: sha12(JSON.stringify(roleFingerprint)),
    rolePreflight,
    roleFingerprint,
    blindSeed,
    blindGroups: [],
    cells: [],
    metrics: emptyMetrics(cellsSpec.length),
  };

  const preflightOk =
    !preflightPreview.blockedByInvalidBudget &&
    rolePreflight.ready &&
    rolePreflight.expectedModelMatches &&
    !rolePreflight.reuseBrainGuardBlocked;
  if (!preflightOk) {
    const blockingReason =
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
    const cacheKey = computePilotCellCacheKey(spec, effectiveProseCfg, options.customHeaders);

    if (options.signal?.aborted) {
      record.cells.push({
        cellId: spec.cellId,
        scenarioId: spec.scenarioId,
        shortCode: spec.shortCode,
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

    // Cache hit consumes 0 real call quota and $0
    if (cachePolicy === "reuse_cached_ok") {
      const cached = readCachedCell(cacheKey, rootDir);
      if (cached) {
        record.cells.push({
          ...cached,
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
        scenarioId: spec.scenarioId,
        shortCode: spec.shortCode,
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
      guardLabel: `V5.3.4先导-${spec.cellId}`,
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
      scenarioId: spec.scenarioId,
      shortCode: spec.shortCode,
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

  record.blindGroups = buildBlindGroups(record.cells, scenarios, record.blindSeed);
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

/**
 * Exports a strictly anonymous blind review packet with COMPLETE consistent review context
 * (shared setup, long-term milestones, recent public dialogue, knowledge boundaries, latest input)
 * and neutral non-leading review prompts, while hiding ALL arm labels, @D0 text, expected answers,
 * provenance IDs, and internal scenario IDs.
 */
export function renderPilotBlindPacketMarkdown(record: PilotRunRecord): string {
  const scenarios = new Map(getPilotScenarios().map((s) => [s.scenarioId, s]));
  const cellMap = new Map(record.cells.map((c) => [c.cellId, c]));

  const lines: string[] = [
    `# 正文盲评样本包`,
    ``,
    `- 批次编号：\`${record.runId}\``,
    `- 生成时间：${record.completedAt || record.updatedAt}`,
    `- 盲评说明：以下每组样本均在完全相同的共享背景、历史对话、玩家本轮输入、模型与采样参数下生成；组内样本顺序已随机打乱，并隐去了全部幕后条件、引导原文与分组名称。请仅依据阅读体验与前情一致性进行独立评价，并无预设的“唯一标准写法”。`,
    ``,
    `## 中性盲评观察维度（1~5 分，可附简短批注）`,
    `1. **人物真实感与独立性**：人物言行是否像有自身处境与思考的真实个体，反应是否自然可信？`,
    `2. **承接自然度与玩家主权**：是否准确回应了玩家本轮输入，且尊重玩家主导权？`,
    `3. **关系与前情一致性**：人物互动分寸是否与既有相处历史、近期对话相契合？`,
    `4. **知情边界干净度**：各人物是否守住了各自公开知情范围，未出现越界读心或信息串台？`,
    `5. **节奏与续写空间**：收笔节奏是否舒服，是否自然留出便于玩家继续互动的空间？`,
    ``,
  ];

  if (record.blindGroups.length === 0) {
    lines.push(`> 当前批次暂无通过完整度与模型一致性校验的可盲评样本。`);
    return lines.join("\n");
  }

  for (let gi = 0; gi < record.blindGroups.length; gi++) {
    const grp = record.blindGroups[gi];
    const sc = scenarios.get(grp.scenarioId);
    lines.push(`---`, ``, `## 第 ${gi + 1} 组：${grp.neutralSceneTitle}`, ``);
    if (sc) {
      lines.push(
        `### 共享评审上下文（本组所有样本完全一致）`,
        `- 题材与场景：${sc.sharedContext.neutralSceneTitle}（${sc.sharedContext.neutralGenre}）`,
        `- 玩家身份：${sc.sharedContext.playerRole}`,
        `- 当前在场人物：${sc.sharedContext.presentCharacters.join("、")}`,
        `- 已知场外人物：${sc.sharedContext.knownOffstageCharacters.join("、")}`,
        `- 场景环境：${sc.sharedContext.publicWorldAndCardSetup}`,
        `- 已确认长期经历与关系演变：`,
        ...sc.sharedContext.longTermHistoryMilestones.map((m) => `  · ${m}`),
        `- 各方知情边界：`,
        ...sc.sharedContext.npcKnowledgeBoundaries.map((b) => `  · ${b}`),
        ...(sc.sharedContext.unconfirmedOrPrivateWalls.length > 0
          ? [
              `- 尚未公开或未确认的信息范围：`,
              ...sc.sharedContext.unconfirmedOrPrivateWalls.map((w) => `  · ${w}`),
            ]
          : []),
        ``,
        `#### 近期公开对话历史`,
        ...sc.recentPublicTurns.flatMap((t) => {
          const speaker = t.role === "user" ? `${sc.userName}（玩家）` : `正文 / 旁白`;
          return [`**[F${t.floor} · ${speaker}]**`, t.text.trim(), ``];
        }),
        `#### 玩家本轮最新输入（F${sc.latestPlayerInput.floor}）`,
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
        `- 评分（1~5）：人物真实感 ___ ｜ 承接与主权 ___ ｜ 前情一致性 ___ ｜ 知情边界 ___ ｜ 节奏与续写空间 ___`,
        `- 简评（亮点 / 问题 / 排序备注）：`,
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
          cellId: slot.cellId,
          actualModel: cell?.actualModel || "",
          proseChars: cell?.proseChars || 0,
        };
      }),
    })),
  };
}

export function renderPilotFullReportMarkdown(record: PilotRunRecord): string {
  const scenarios = getPilotScenarios();
  const cellMap = new Map(record.cells.map((c) => [c.cellId, c]));

  const lines: string[] = [
    `# NDE V5.3.4 正文先导实验完整研究报告`,
    ``,
    `- **Run ID**: \`${record.runId}\``,
    `- **执行包**: ${record.packLabel} (\`${record.pack}\`)`,
    `- **状态**: \`${record.status}\`${record.stopReason ? `（${record.stopReason}）` : ""}`,
    `- **生成时间**: ${record.completedAt || record.updatedAt}`,
    `- **数据集指纹**: \`${record.datasetFingerprint}\``,
    `- **代码指纹**: \`${record.codeFingerprint.combinedHash}\` (git: \`${record.codeFingerprint.gitCommit}${record.codeFingerprint.gitDirty ? "*" : ""}\`)`,
    `- **Prose 模型**: \`${record.roleFingerprint.provider} / ${record.roleFingerprint.model}\` @ \`${record.roleFingerprint.endpointHost}\` (temp=${record.roleFingerprint.temperature}, maxTokens=${record.roleFingerprint.maxTokens}, useArmor=${record.roleFingerprint.useArmor ? "true" : "false"}, reuseBrain=${record.roleFingerprint.reusedBrain ? "true" : "false"})`,
    `- **调用次数硬上限 / 费用预估保护**: 调用次数硬上限=${record.maxCalls} 次（来源：${record.effectiveBudget?.maxCallsSource || "global_config"}）｜费用预估保护阈值=$${record.maxBudgetUsd}（来源：${record.effectiveBudget?.maxBudgetUsdSource || "global_config"}；派发前按完整请求预估值拦截，${record.roleFingerprint.maxTokens > 0 ? `maxTokens=${record.roleFingerprint.maxTokens} 存在单次输出理论封顶` : "maxTokens=0 不限输出，无绝对可保证美元理论硬上界"}）`,
    `- **实际请求统计**: 总单元 ${record.metrics.totalUnits} ｜ 成功 ${record.metrics.okUnits} ｜ 截断 ${record.metrics.incompleteUnits} ｜ 模型不一致 ${record.metrics.modelMismatchUnits} ｜ 失败 ${record.metrics.failedUnits} ｜ 预算拦截 ${record.metrics.skippedBudgetUnits} ｜ 缓存命中 ${record.metrics.cacheHits}`,
    `- **真实 HTTP 分发**: Prose=${record.metrics.proseHttpDispatches} ｜ Brain=${record.metrics.brainHttpDispatches} ｜ Sync=${record.metrics.syncHttpDispatches} ｜ Judge=${record.metrics.judgeHttpDispatches}`,
    `- **实际 Token / 费用统计**: prompt=${record.metrics.totalPromptTokens} / completion=${record.metrics.totalCompletionTokens} / knownCost=$${record.metrics.knownCostUsd.toFixed(6)} / estCost=${record.metrics.estCostUsd === null ? "unknown（存在未定价请求）" : `$${record.metrics.estCostUsd.toFixed(6)}`}`,
    ...(record.budgetWarnings?.length
      ? [`- **预算与单价提示**: ${record.budgetWarnings.join("；")}`]
      : []),
    ``,
    `## 方法边界与非过度推论声明`,
    `- 本批次为 **14 次（或单场景 7 次）方向性先导实验**，旨在快速判断“冻结 V5.3.3（B） / 当前 WP-A（C） / 可溯源人物理解（D） / 开放提问式参照（E_q） / 等价陈述式参照（E_s） / 组合（F）”在正文接收端是否产生可见体感差异，**不可宣称统计显著性或长程多轮稳定性**。`,
    `- Arm D / Arm F 中的人物理解由手工基于前情归纳编写，本先导实验检验的是**正文模型接收端上限潜力**，**尚未证明生产 Brain 能稳定自动生成同等质量的人物理解**。`,
    `- Arm B 为未改动产包 \`NDE-V5.3.3.json\` 真实跑出的原始生产 \`@D0\`（独立硬编码 SHA-256 锁定），Arm C 为当前 WP-A 生产引擎在相同结算前输入下跑出的真实 \`@D0\`。`,
    `- 除 Arm B 客观呈现 V5.3.3 引擎行为外，Arm C / D / E_q / E_s / F 均严格基于玩家最新输入之前的前置状态编写，未偷看玩家本轮输入。`,
    ``,
    `## 单元执行总表`,
    `| Cell | 场景 | Arm | 状态 | 缓存 | 实际模型 | 一致性 | 字数 | 耗时(ms) | 失败/备注 |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`,
  ];

  for (const c of record.cells) {
    lines.push(
      `| ${c.cellId} | ${c.shortCode} | ${c.arm} | ${c.status} | ${c.fromCache ? "hit" : "live"} | \`${c.actualModel || "-"}\` | ${c.modelConsistency} | ${c.proseChars} | ${c.durationMs} | ${(c.error || c.modelConsistencyNote || "").replace(/\|/g, "/")} |`
    );
  }

  for (const sc of scenarios) {
    const scCells = record.cells.filter((c) => c.scenarioId === sc.scenarioId);
    if (scCells.length === 0) continue;

    lines.push(
      ``,
      `---`,
      ``,
      `## 场景 ${sc.shortCode}：${sc.title}`,
      `- **研究目标**：${sc.researchGoal}`,
      `- **冻结 V5.3.3 产包来源**：\`${sc.frozenV533SourceBundlePath}\` (SHA-256: \`${sc.frozenV533SourceBundleSha256}\`)`,
      `- **统一引擎输入指纹**：\`${sc.baselineFixtureInputSha256}\``,
      `- **冻结 V5.3.3 Arm B SHA-256**：\`${sc.frozenV533ArmBSha256}\``,
      `- **当前 WP-A Arm C SHA-256**：\`${sc.armCSha256}\`（与实际 WP-A 输出一致：${sc.armCMatchesActualWpA ? "是" : "否"}）`,
      `- **Arm B 来源说明**：${sc.frozenV533ArmBOriginNote}`,
      `- **玩家最新输入（F${sc.latestPlayerInput.floor}）**：> ${sc.latestPlayerInput.text}`,
      ``,
      `### 变量差异记录（B -> C 及 C -> D / E_q / E_s / F）`
    );
    for (const d of sc.armDiffs) {
      lines.push(
        `- **${d.fromArm} -> ${d.toArm}**：${d.summary}`,
        ...(d.removedElements.length ? [`  - 移除：${d.removedElements.join("；")}`] : []),
        ...(d.addedElements.length ? [`  - 新增：${d.addedElements.join("；")}`] : [])
      );
    }

    lines.push(
      ``,
      `### Arm D/F 人物理解后台可核验溯源（仅留存后台报告，绝未注入正文 Prompt）`,
      `| 编号 | 层次 | 归纳维度 | 归纳内容 | 既往证据依据 | 相对近期轮次的语义增量 | 反偷看核查 |`,
      `| --- | --- | --- | --- | --- | --- | --- |`
    );
    for (const p of sc.characterUnderstandingProvenance) {
      lines.push(
        `| ${p.itemId} | ${p.epistemicTier} | ${p.dimension} | ${p.claimSummary} | ${p.supportingEvidence} | ${p.semanticDeltaOverRecentTurns} | ${p.preTurnTimeLagCheck} |`
      );
    }

    lines.push(``, `### 各臂正文原始输出`);
    for (const arm of PILOT_ARM_ORDER) {
      const cell = cellMap.get(`${sc.shortCode}__${arm}`);
      if (!cell) continue;
      lines.push(
        ``,
        `#### ${cell.cellId} · ${cell.armLabel}`,
        `- 状态：\`${cell.status}\` ｜ 引导字数：${cell.guidanceChars} ｜ 正文字数：${cell.proseChars} ｜ 实际模型：\`${cell.actualModel || "-"}\``,
        ...(cell.guidanceBlock
          ? [`<details><summary>本臂注入的 @D0 引导原文</summary>`, ``, "```text", cell.guidanceBlock, "```", `</details>`, ``]
          : [`- 本臂无 \`<director_guidance>\` 注入。`, ``]),
        cell.proseText ? cell.proseText : `> （无可用正文：${cell.error || cell.status}）`,
        ``
      );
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
