import { callLlmApi, classifyLlmErrorKind, estimateTokens } from "../nde-v5/llm.ts";
import {
  collectConfigSecrets,
  prepareRoleCallProfileAndFetch,
  redactSecrets,
  resolveEffectiveRoleConfig,
  type EvalRoleKey,
  type EvalRoleModelConfig,
  type EvalWorkbenchStoredConfig,
} from "./config-store.ts";
import { isActualModelKnown, resolveUpstreamActualModel } from "../src/utils/evalServerGuard.ts";

export interface RawBodyUsageMetrics {
  promptTokens?: number;
  completionTokens?: number;
  actualModel?: string;
}

export function extractUsageFromRawBody(bodyText: string): RawBodyUsageMetrics {
  try {
    const obj = JSON.parse(bodyText) as Record<string, unknown>;
    const rawModel =
      typeof obj.model === "string" && obj.model.trim()
        ? obj.model.trim()
        : typeof obj.modelVersion === "string" && obj.modelVersion.trim()
          ? obj.modelVersion.trim()
          : undefined;
    const usage = (obj.usage || obj.usageMetadata) as Record<string, unknown> | undefined;
    if (!usage || typeof usage !== "object") {
      return rawModel ? { actualModel: rawModel } : {};
    }
    const promptTokens = Number(
      usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokenCount ?? NaN
    );
    const completionTokens = Number(
      usage.completion_tokens ?? usage.output_tokens ?? usage.candidatesTokenCount ?? NaN
    );
    return {
      ...(Number.isFinite(promptTokens) ? { promptTokens } : {}),
      ...(Number.isFinite(completionTokens) ? { completionTokens } : {}),
      ...(rawModel ? { actualModel: rawModel } : {}),
    };
  } catch {
    return {};
  }
}

export function estimateRoleCostUsd(
  roleCfg: EvalRoleModelConfig,
  promptTokens: number,
  completionTokens: number
): number | null {
  if (roleCfg.inputUsdPer1M === null || roleCfg.outputUsdPer1M === null) {
    return null;
  }
  return (
    (promptTokens / 1_000_000) * roleCfg.inputUsdPer1M +
    (completionTokens / 1_000_000) * roleCfg.outputUsdPer1M
  );
}

const TRUNCATED_FINISH_REASONS = new Set([
  "length",
  "max_tokens",
  "max_output_tokens",
  "token_limit",
  "model_context_window_exceeded",
]);

/**
 * Returns true when upstream finish_reason clearly indicates token-limit truncation
 * (e.g. OpenAI `length`, Anthropic `max_tokens`, Gemini `MAX_TOKENS`).
 */
export function isTruncatedFinishReason(finishReason: string | undefined | null): boolean {
  const norm = String(finishReason || "")
    .trim()
    .toLowerCase();
  if (!norm) return false;
  return TRUNCATED_FINISH_REASONS.has(norm);
}

export type ActualModelConsistencyStatus = "exact" | "alias_compatible" | "mismatch" | "unknown";

export interface ActualModelConsistencyResult {
  status: ActualModelConsistencyStatus;
  requestedNormalized: string;
  actualNormalized: string;
  note?: string;
}

function normalizeModelIdentifier(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^models\//, "")
    .replace(/^(openai|anthropic|google|gemini|deepseek)\//, "");
}

/**
 * Checks whether the upstream-reported actual model is consistent with the requested model.
 * - Exact match (ignoring provider prefix/case) => "exact"
 * - Legitimate dated/snapshot/channel alias (e.g. `gpt-4o` -> `gpt-4o-2024-11-20`,
 *   `claude-sonnet-4` -> `claude-sonnet-4-20250514`, `gemini-2.5-pro` -> `gemini-2.5-pro-001`)
 *   => "alias_compatible" (only when suffix is a pure snapshot/version tag, NOT a different tier like `-mini`/`-flash`/`-lite`)
 * - Different model/tier => "mismatch" (must NOT silently enter strict same-model comparisons)
 * - Missing upstream model => "unknown"
 */
export function checkActualModelConsistency(
  requestedModel: string,
  actualModel: string,
  actualModelKnown: boolean
): ActualModelConsistencyResult {
  const reqNorm = normalizeModelIdentifier(requestedModel);
  const actNorm = normalizeModelIdentifier(actualModel);
  if (!actualModelKnown || !actNorm || actNorm === "unknown") {
    return {
      status: "unknown",
      requestedNormalized: reqNorm,
      actualNormalized: actNorm || "unknown",
      note: "上游响应未返回实际模型标识（actualModel=unknown），无法确认是否严格同模型。",
    };
  }
  if (!reqNorm || reqNorm === actNorm) {
    return {
      status: "exact",
      requestedNormalized: reqNorm,
      actualNormalized: actNorm,
    };
  }
  // Check legitimate dated / numeric version alias suffix (e.g. -20250514, -2024-11-20, -001, -v2, -latest, -preview-05-06, :free)
  if (
    actNorm.startsWith(`${reqNorm}-`) ||
    actNorm.startsWith(`${reqNorm}@`) ||
    actNorm.startsWith(`${reqNorm}:`)
  ) {
    const suffix = actNorm.slice(reqNorm.length + 1);
    const isDifferentTier = /\b(mini|nano|micro|lite|flash|haiku|turbo|pro|opus|sonnet|ultra|small|large|reasoner)\b/i.test(
      suffix
    );
    const looksLikeSnapshotTag =
      /^(?:\d{4}(?:-?\d{2}){1,2}|\d{3,4}|v\d+(?:\.\d+)*|latest|stable|exp|preview(?:-\d{2,4}){0,3}|chat|free)$/.test(
        suffix
      );
    if (!isDifferentTier && looksLikeSnapshotTag) {
      return {
        status: "alias_compatible",
        requestedNormalized: reqNorm,
        actualNormalized: actNorm,
        note: `上游返回兼容版本别名「${actualModel}」（请求「${requestedModel}」）。`,
      };
    }
  }
  return {
    status: "mismatch",
    requestedNormalized: reqNorm,
    actualNormalized: actNorm,
    note: `模型一致性异常：请求模型为「${requestedModel}」，上游实际返回「${actualModel}」，不得静默混入严格同模型对照。`,
  };
}

/**
 * Strictly redacts endpoint URLs for UI display & reports:
 * keeps only scheme + host + pathname (strips credentials, query string, fragments, and known secrets).
 */
export function redactEndpointUrl(rawUrl: string, knownSecrets: string[] = []): string {
  const clean = String(rawUrl || "").trim();
  if (!clean) return "(未配置)";
  try {
    const u = new URL(clean);
    const safePath = u.pathname
      .replace(/\/+$/, "")
      .split("/")
      .map((seg) => {
        if (!seg) return "";
        const redactedRaw = redactSecrets(seg, knownSecrets);
        if (redactedRaw !== seg) return redactedRaw;
        try {
          const decoded = decodeURIComponent(seg);
          const redactedDecoded = redactSecrets(decoded, knownSecrets);
          if (redactedDecoded !== decoded) return redactedDecoded;
        } catch {
          // ignore malformed percent encoding
        }
        return seg;
      })
      .join("/");
    return redactSecrets(`${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${safePath}`, knownSecrets);
  } catch {
    return redactSecrets(clean.split(/[?#]/)[0] || "(地址格式无效)", knownSecrets);
  }
}

export interface RolePreflightSummary {
  role: EvalRoleKey;
  provider: EvalRoleModelConfig["provider"];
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

export function inspectRolePreflight(
  cfg: EvalWorkbenchStoredConfig,
  role: EvalRoleKey,
  options?: {
    expectedModel?: string;
    confirmReuseBrain?: boolean;
    enforceReuseBrainGuard?: boolean;
    fetchImpl?: typeof fetch;
  }
): RolePreflightSummary {
  const knownSecrets = collectConfigSecrets(cfg);
  const eff = resolveEffectiveRoleConfig(cfg, role);
  const reusedBrain =
    role === "prose"
      ? Boolean(cfg.prose.reuseBrain)
      : role === "judge"
        ? Boolean(cfg.judge.reuseBrain)
        : false;
  const prepared = prepareRoleCallProfileAndFetch(eff, options?.fetchImpl || fetch);
  const expectedModel = String(options?.expectedModel || "").trim();
  const effectiveModel = String(eff.model || "").trim();
  const expectedModelMatches = !expectedModel || effectiveModel === expectedModel;
  const expectedModelError = expectedModelMatches
    ? undefined
    : `预期模型校验未通过：角色 ${role} 期望「${expectedModel}」，当前实际解析为「${effectiveModel || "(空)"}」${
        reusedBrain ? "（注意：当前正继承 Brain 配置）" : ""
      }。已在发出请求前拦截，0 次网络请求。`;

  // High-cost channel anti-misuse guard:
  // When prose.reuseBrain=true and expectedModel lock is empty, require explicit confirmReuseBrain=true
  // (or an explicit matching expectedModel lock) before allowing real HTTP execution.
  const enforceGuard = options?.enforceReuseBrainGuard !== false;
  const reuseBrainGuardBlocked = Boolean(
    enforceGuard &&
      role === "prose" &&
      reusedBrain &&
      !options?.confirmReuseBrain &&
      !expectedModel
  );
  const reuseBrainGuardError = reuseBrainGuardBlocked
    ? `高价渠道防误用拦截：当前 prose.reuseBrain = true（实际继承 Brain 模型「${effectiveModel || "(空)"}」）且预期模型锁为空。请先在「模型配置」关闭正文复用 Brain，或勾选高价复用确认 / 填入精确的预期模型锁后再执行（0 次网络请求）。`
    : undefined;

  const pricingConfigured = eff.inputUsdPer1M !== null && eff.outputUsdPer1M !== null;

  return {
    role,
    provider: eff.provider,
    effectiveModel,
    endpointRedacted: redactEndpointUrl(eff.baseUrl, knownSecrets),
    reusedBrain,
    reuseBrainGuardBlocked,
    ...(reuseBrainGuardError ? { reuseBrainGuardError } : {}),
    temperature: eff.temperature,
    maxTokens: eff.maxTokens,
    maxTokensLabel: eff.maxTokens > 0 ? `${eff.maxTokens} tokens` : "0（不限）",
    timeoutMs: eff.timeoutMs,
    useArmor: Boolean(eff.useArmor),
    allowAuthlessLocal: eff.allowAuthlessLocal !== false,
    hasApiKey: Boolean(eff.apiKey && eff.apiKey.trim().length > 0),
    inputUsdPer1M: eff.inputUsdPer1M,
    outputUsdPer1M: eff.outputUsdPer1M,
    pricingConfigured,
    ready: prepared.ok,
    ...(prepared.ok ? {} : { readyError: prepared.error }),
    ...(expectedModel ? { expectedModel } : {}),
    expectedModelMatches,
    ...(expectedModelError ? { expectedModelError } : {}),
  };
}

export interface StrictSingleDispatchParams {
  role: EvalRoleKey;
  roleCfg: EvalRoleModelConfig;
  knownSecrets: string[];
  systemPrompt: string;
  userPrompt: string;
  expectJson: boolean;
  chatSessionId?: string;
  expectedModel?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  guardLabel?: string;
  /** Default true (Batch 0 fails fast on empty text). Set false when caller runs its own downstream payload validation (e.g. Single Brain). */
  failOnEmptyText?: boolean;
}

export interface StrictSingleDispatchResult {
  ok: boolean;
  actualNetworkDispatches: number;
  maxAllowedDispatches: 1;
  blockedAutoRetry: boolean;
  blockedRedirect: boolean;
  blockedPreFlight: boolean;
  redirectStatus: number | null;
  redirectLocation: string;
  httpStatus: number | null;
  durationMs: number;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  modelConsistency: ActualModelConsistencyStatus;
  modelConsistencyNote?: string;
  finishReason: string;
  truncated: boolean;
  armorUsed: boolean;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  costKnown: boolean;
  rawText: string;
  cleanText: string;
  thinking: string;
  parsedJson?: unknown;
  error?: string;
  errorKind?: string;
  aborted: boolean;
}

/**
 * Strict per-unit single HTTP dispatch wrapper shared by Single Brain and Batch 0.
 * Hard invariants:
 * 1. Expected model validation BEFORE hitting the wire (0 dispatches on mismatch).
 * 2. Max 1 actual HTTP dispatch per unit (blocks Armor auto-fallback retries and any 2nd request).
 * 3. `redirect: "manual"` blocks HTTP 301/302/307/308 redirects instead of following silently.
 * 4. Redacts all known secrets from raw/clean/thinking/error/redirect location strings.
 * 5. Explicitly reports finish_reason truncation and upstream actual-model consistency.
 */
export async function executeStrictSingleDispatch(
  params: StrictSingleDispatchParams
): Promise<StrictSingleDispatchResult> {
  const label = params.guardLabel || "单次实验单元";
  const requestedModel = String(params.roleCfg.model || "").trim();
  const expectedModel = String(params.expectedModel || "").trim();
  const estPrompt = estimateTokens(params.systemPrompt + params.userPrompt);

  if (params.signal?.aborted) {
    return {
      ok: false,
      actualNetworkDispatches: 0,
      maxAllowedDispatches: 1,
      blockedAutoRetry: false,
      blockedRedirect: false,
      blockedPreFlight: true,
      redirectStatus: null,
      redirectLocation: "",
      httpStatus: null,
      durationMs: 0,
      requestedModel,
      actualModel: "unknown",
      actualModelKnown: false,
      modelConsistency: "unknown",
      finishReason: "aborted",
      truncated: false,
      armorUsed: false,
      promptTokens: 0,
      completionTokens: 0,
      estCostUsd: 0,
      costKnown: true,
      rawText: "",
      cleanText: "",
      thinking: "",
      error: `${label}已手动取消（0 次网络请求）`,
      errorKind: "aborted",
      aborted: true,
    };
  }

  if (expectedModel && requestedModel !== expectedModel) {
    return {
      ok: false,
      actualNetworkDispatches: 0,
      maxAllowedDispatches: 1,
      blockedAutoRetry: false,
      blockedRedirect: false,
      blockedPreFlight: true,
      redirectStatus: null,
      redirectLocation: "",
      httpStatus: null,
      durationMs: 0,
      requestedModel,
      actualModel: "unknown",
      actualModelKnown: false,
      modelConsistency: "mismatch",
      modelConsistencyNote: `预期模型校验失败：预期「${expectedModel}」，实际配置为「${requestedModel || "(空)"}」。`,
      finishReason: "preflight_blocked",
      truncated: false,
      armorUsed: false,
      promptTokens: 0,
      completionTokens: 0,
      estCostUsd: 0,
      costKnown: true,
      rawText: "",
      cleanText: "",
      thinking: "",
      error: `预期模型校验失败：角色 ${params.role} 预期「${expectedModel}」，实际配置为「${requestedModel || "(空)"}」，已在请求前阻断（0 次网络请求）。`,
      errorKind: "preflight_model_mismatch",
      aborted: false,
    };
  }

  const prepared = prepareRoleCallProfileAndFetch(params.roleCfg, params.fetchImpl || fetch);
  if (!prepared.ok) {
    return {
      ok: false,
      actualNetworkDispatches: 0,
      maxAllowedDispatches: 1,
      blockedAutoRetry: false,
      blockedRedirect: false,
      blockedPreFlight: true,
      redirectStatus: null,
      redirectLocation: "",
      httpStatus: null,
      durationMs: 0,
      requestedModel,
      actualModel: "unknown",
      actualModelKnown: false,
      modelConsistency: "unknown",
      finishReason: "preflight_blocked",
      truncated: false,
      armorUsed: false,
      promptTokens: 0,
      completionTokens: 0,
      estCostUsd: 0,
      costKnown: true,
      rawText: "",
      cleanText: "",
      thinking: "",
      error: redactSecrets(prepared.error, params.knownSecrets),
      errorKind: prepared.errorKind,
      aborted: false,
    };
  }

  let actualDispatches = 0;
  let blockedAutoRetry = false;
  let blockedRedirect = false;
  let redirectStatus: number | null = null;
  let redirectLocation = "";
  let firstAttemptHttpStatus: number | null = null;
  let firstAttemptBodyExcerpt = "";
  let firstAttemptPromptTokens: number | undefined;
  let firstAttemptCompletionTokens: number | undefined;
  let firstAttemptActualModel: string | undefined;

  const callAbort = new AbortController();
  const onExternalAbort = () => callAbort.abort();
  if (params.signal?.aborted) {
    callAbort.abort();
  } else {
    params.signal?.addEventListener("abort", onExternalAbort, { once: true });
  }

  const strictSingleFetch: typeof fetch = async (input, init) => {
    if (params.signal?.aborted) {
      callAbort.abort();
      throw new Error(`AbortError: ${label}已手动取消`);
    }
    if (actualDispatches >= 1) {
      blockedAutoRetry = true;
      callAbort.abort();
      throw new Error(`SINGLE_DISPATCH_GUARD: ${label}严格限制 1 次网络请求，已禁止自动降级重试`);
    }
    actualDispatches += 1;
    const res = await prepared.wrappedFetch(input, {
      ...(init || {}),
      redirect: "manual",
    });
    firstAttemptHttpStatus = res.status;
    if ((res.status >= 300 && res.status < 400) || res.type === "opaqueredirect") {
      blockedRedirect = true;
      redirectStatus = res.status;
      redirectLocation = redactSecrets(res.headers.get("location") || "", params.knownSecrets);
      try {
        await res.body?.cancel();
      } catch {
        // ignore cancel error
      }
      callAbort.abort();
      throw new Error(
        `SINGLE_DISPATCH_REDIRECT_BLOCKED: HTTP ${res.status} 自动重定向已拦截（禁止自动跟随）`
      );
    }
    try {
      const txt = await res.clone().text();
      firstAttemptBodyExcerpt = txt.slice(0, 360);
      const usage = extractUsageFromRawBody(txt);
      if (usage.actualModel) firstAttemptActualModel = usage.actualModel;
      if (usage.promptTokens !== undefined) firstAttemptPromptTokens = usage.promptTokens;
      if (usage.completionTokens !== undefined) firstAttemptCompletionTokens = usage.completionTokens;
    } catch {
      // ignore body read error on clone
    }
    return res;
  };

  const startedAt = Date.now();
  let callRes: Awaited<ReturnType<typeof callLlmApi>>;
  try {
    callRes = await callLlmApi({
      profile: prepared.profile,
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      chatSessionId: params.chatSessionId || `batch0_${params.role}`,
      expectJson: params.expectJson,
      timeoutMs: params.roleCfg.timeoutMs,
      signal: callAbort.signal,
      fetchImpl: strictSingleFetch,
    });
  } finally {
    params.signal?.removeEventListener("abort", onExternalAbort);
  }

  const durationMs = callRes.durationMs || Math.max(0, Date.now() - startedAt);
  const promptTokens = actualDispatches > 0 ? firstAttemptPromptTokens ?? estPrompt : 0;
  const completionTokens =
    actualDispatches > 0
      ? firstAttemptCompletionTokens ?? callRes.estCompletionTokens ?? 0
      : 0;
  const estCostUsd =
    actualDispatches === 0
      ? 0
      : estimateRoleCostUsd(params.roleCfg, promptTokens, completionTokens);
  const costKnown = actualDispatches === 0 || estCostUsd !== null;
  const actualModel = resolveUpstreamActualModel(firstAttemptActualModel);
  const actualModelKnown = isActualModelKnown(actualModel);
  const modelCheck = checkActualModelConsistency(
    expectedModel || requestedModel,
    actualModel,
    actualModelKnown
  );

  let effectiveCallOk = callRes.ok && !blockedAutoRetry && !blockedRedirect && !params.signal?.aborted;
  let effectiveCallError = callRes.error;
  let effectiveCallErrorKind: string | undefined = callRes.errorKind;

  if (params.signal?.aborted) {
    effectiveCallOk = false;
    effectiveCallError = `${label}已手动取消`;
    effectiveCallErrorKind = "aborted";
  } else if (blockedRedirect) {
    effectiveCallOk = false;
    const locNote = redirectLocation ? ` -> ${redirectLocation.slice(0, 160)}` : "";
    effectiveCallError = `HTTP ${redirectStatus ?? "3xx"} 自动重定向已被拦截${locNote}（${label}严格限制 1 次网络请求，禁止自动跟随重定向，请核对接口地址）`;
    effectiveCallErrorKind = "network_error";
  } else if (blockedAutoRetry) {
    effectiveCallOk = false;
    if (firstAttemptHttpStatus !== null && firstAttemptHttpStatus >= 400) {
      effectiveCallError = `HTTP ${firstAttemptHttpStatus}: ${firstAttemptBodyExcerpt}（${label}已禁止自动降级重试，实际网络请求 1 次）`;
      effectiveCallErrorKind =
        firstAttemptHttpStatus === 401 || firstAttemptHttpStatus === 403
          ? "auth_error"
          : firstAttemptHttpStatus === 429
            ? "rate_limit"
            : "api_error";
    } else {
      effectiveCallError = `首次请求返回空正文或工具护甲不兼容错误（${label}已禁止自动降级重试，实际网络请求 1 次）：${firstAttemptBodyExcerpt.slice(0, 180)}`;
      effectiveCallErrorKind = "api_error";
    }
  }

  const rawText = redactSecrets(callRes.rawText || firstAttemptBodyExcerpt || "", params.knownSecrets);
  const cleanText = redactSecrets(callRes.cleanText || "", params.knownSecrets);
  const thinking = redactSecrets(callRes.thinking || "", params.knownSecrets);
  const finishReason = callRes.finishReason || (params.signal?.aborted ? "aborted" : "");
  const truncated = isTruncatedFinishReason(finishReason);

  if (effectiveCallOk && params.failOnEmptyText !== false && !cleanText.trim() && !rawText.trim()) {
    effectiveCallOk = false;
    effectiveCallError = `模型返回空文本（实际网络请求 ${actualDispatches} 次，已禁止自动重试）`;
    effectiveCallErrorKind = "empty_response";
  }

  const resolvedErrorKind = effectiveCallOk
    ? undefined
    : effectiveCallErrorKind ||
      classifyLlmErrorKind({
        finishReason,
        rawText: cleanText || rawText,
        thinking,
        error: effectiveCallError,
        expectJson: params.expectJson,
      }) ||
      "api_error";

  return {
    ok: effectiveCallOk,
    actualNetworkDispatches: actualDispatches,
    maxAllowedDispatches: 1,
    blockedAutoRetry,
    blockedRedirect,
    blockedPreFlight: false,
    redirectStatus,
    redirectLocation,
    httpStatus: firstAttemptHttpStatus,
    durationMs,
    requestedModel,
    actualModel,
    actualModelKnown,
    modelConsistency: modelCheck.status,
    ...(modelCheck.note ? { modelConsistencyNote: modelCheck.note } : {}),
    finishReason,
    truncated,
    armorUsed: Boolean(callRes.armorUsed),
    promptTokens,
    completionTokens,
    estCostUsd,
    costKnown,
    rawText,
    cleanText,
    thinking,
    parsedJson: callRes.parsedJson,
    ...(effectiveCallOk
      ? {}
      : {
          error: redactSecrets(effectiveCallError || "模型调用失败", params.knownSecrets),
          errorKind: resolvedErrorKind,
        }),
    aborted: Boolean(params.signal?.aborted),
  };
}
