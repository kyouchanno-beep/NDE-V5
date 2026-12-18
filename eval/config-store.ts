import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  buildAnthropicEndpoint,
  buildGeminiModelsEndpoint,
  buildOpenAiEndpoint,
  buildOpenAiModelsEndpoint,
  callLlmApi,
} from "../nde-v5/llm.ts";
import { createDefaultApiSettings } from "../nde-v5/state.ts";
import type { ApiProfile } from "../nde-v5/types.ts";
import {
  isActualModelKnown,
  resolveUpstreamActualModel,
} from "../src/utils/evalServerGuard.ts";

export type EvalRoleKey = "sync" | "brain" | "prose" | "judge";

export type EvalProviderType = "openai" | "gemini" | "anthropic";

export interface EvalRoleModelConfig {
  provider: EvalProviderType;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  /** 0 means unlimited (matching NDE production default). */
  maxTokens: number;
  useArmor: boolean;
  timeoutMs: number;
  /** Optional pricing per 1M tokens in USD. Null means unknown (never fabricated). */
  inputUsdPer1M: number | null;
  outputUsdPer1M: number | null;
}

export interface EvalRolePublicConfig extends Omit<EvalRoleModelConfig, "apiKey"> {
  hasApiKey: boolean;
  apiKeyMasked: string;
  /** True when `prose` or `judge` is configured to inherit `brain`. */
  reuseBrain?: boolean;
}

export interface EvalWorkbenchStoredConfig {
  version: 1;
  updatedAt: string;
  sync: EvalRoleModelConfig;
  brain: EvalRoleModelConfig;
  prose: EvalRoleModelConfig & { reuseBrain: boolean };
  judge: EvalRoleModelConfig & { enabled: boolean; reuseBrain: boolean };
  execution: {
    delayMsBetweenCalls: number;
    maxCallsPerRun: number;
    maxBudgetUsd: number;
    defaultUseCache: boolean;
  };
}

export interface EvalWorkbenchPublicConfig {
  version: 1;
  updatedAt: string;
  sync: EvalRolePublicConfig;
  brain: EvalRolePublicConfig;
  prose: EvalRolePublicConfig & { reuseBrain: boolean };
  judge: EvalRolePublicConfig & { enabled: boolean; reuseBrain: boolean };
  execution: EvalWorkbenchStoredConfig["execution"];
  configFilePath: string;
}

export interface EvalRolePatch {
  provider?: EvalProviderType;
  baseUrl?: string;
  /** Omit or pass "__KEEP__" to preserve stored key; set clearApiKey=true to clear. */
  apiKey?: string;
  clearApiKey?: boolean;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  useArmor?: boolean;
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
  execution?: Partial<EvalWorkbenchStoredConfig["execution"]>;
}

export const KEEP_STORED_KEY_SENTINEL = "__KEEP__";

export function getEvalLocalDir(rootDir = process.cwd()): string {
  return join(rootDir, ".eval-local");
}

export function getEvalConfigPath(rootDir = process.cwd()): string {
  return join(getEvalLocalDir(rootDir), "config.json");
}

export function maskSecret(raw: string): string {
  const clean = String(raw || "").trim();
  if (!clean) return "";
  if (clean.length <= 8) return "••••";
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function isLoopbackHostname(hostname: string): boolean {
  const h = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "127.0.0.1" || h === "::1";
}

/**
 * Validates model Base URL to allow local proxies (e.g. aistudio2api on 127.0.0.1/localhost)
 * and HTTPS remote endpoints while blocking cloud metadata SSRF targets and non-HTTP schemes.
 */
export function validateModelBaseUrl(
  rawUrl: string
): { ok: true; normalized: string; isLocal: boolean } | { ok: false; error: string } {
  const clean = String(rawUrl || "").trim();
  if (!clean) {
    return { ok: false, error: "Base URL 不能为空。" };
  }
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    return { ok: false, error: "Base URL 格式不合法，请输入完整地址（例如 http://127.0.0.1:7860/v1 或 https://api.deepseek.com/v1）。" };
  }
  const proto = parsed.protocol.toLowerCase();
  if (proto !== "http:" && proto !== "https:") {
    return { ok: false, error: "仅支持 http://（本机代理）或 https:// 接口地址。" };
  }
  const host = parsed.hostname.toLowerCase();
  // Block link-local / cloud metadata IPs
  if (
    host === "169.254.169.254" ||
    host === "metadata.google.internal" ||
    host === "metadata" ||
    host.startsWith("169.254.")
  ) {
    return { ok: false, error: "禁止访问云元数据或链路本地地址。" };
  }
  const isLocal = isLoopbackHostname(host);
  if (proto === "http:" && !isLocal) {
    return {
      ok: false,
      error: "远程接口必须使用 https://；仅本机代理（localhost / 127.0.0.1）允许使用 http://。",
    };
  }
  return {
    ok: true,
    normalized: clean.replace(/\/+$/, ""),
    isLocal,
  };
}

export function createDefaultEvalConfig(): EvalWorkbenchStoredConfig {
  const envDeepseekKey = (process.env.DEEPSEEK_API_KEY || "").trim();
  const envDeepseekModel = (process.env.NDE_EVAL_DEEPSEEK_MODEL || "deepseek-chat").trim();
  const prodDefaults = createDefaultApiSettings();

  const defaultSync: EvalRoleModelConfig = {
    provider: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    apiKey: envDeepseekKey,
    model: envDeepseekModel,
    temperature: prodDefaults.sync.temperature ?? 0.2,
    maxTokens: prodDefaults.sync.maxTokens ?? 0,
    useArmor: false,
    timeoutMs: 60_000,
    inputUsdPer1M: null,
    outputUsdPer1M: null,
  };

  const defaultBrain: EvalRoleModelConfig = {
    provider: "openai",
    baseUrl: "http://127.0.0.1:7860/v1",
    apiKey: "",
    model: "",
    temperature: prodDefaults.brain.temperature ?? 0.65,
    maxTokens: prodDefaults.brain.maxTokens ?? 0,
    useArmor: false,
    timeoutMs: 120_000,
    inputUsdPer1M: null,
    outputUsdPer1M: null,
  };

  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    sync: defaultSync,
    brain: defaultBrain,
    prose: {
      ...defaultBrain,
      temperature: 0.75,
      reuseBrain: true,
    },
    judge: {
      ...defaultBrain,
      temperature: 0.15,
      enabled: false,
      reuseBrain: true,
    },
    execution: {
      delayMsBetweenCalls: 350,
      maxCallsPerRun: 120,
      maxBudgetUsd: 3.0,
      defaultUseCache: true,
    },
  };
}

function sanitizeNumber(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeNullablePrice(val: unknown, fallback: number | null): number | null {
  if (val === null || val === "") return null;
  if (val === undefined) return fallback;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0 || n > 500) return fallback;
  return n;
}

function sanitizeProvider(val: unknown, fallback: EvalProviderType): EvalProviderType {
  if (val === "openai" || val === "gemini" || val === "anthropic") return val;
  return fallback;
}

function mergeRoleConfig(
  current: EvalRoleModelConfig,
  patch?: EvalRolePatch
): EvalRoleModelConfig {
  if (!patch) return { ...current };
  let nextKey = current.apiKey;
  if (patch.clearApiKey) {
    nextKey = "";
  } else if (typeof patch.apiKey === "string" && patch.apiKey !== KEEP_STORED_KEY_SENTINEL) {
    nextKey = patch.apiKey.trim();
  }
  return {
    provider: sanitizeProvider(patch.provider, current.provider),
    baseUrl:
      typeof patch.baseUrl === "string"
        ? patch.baseUrl.trim().replace(/\/+$/, "")
        : current.baseUrl,
    apiKey: nextKey,
    model: typeof patch.model === "string" ? patch.model.trim() : current.model,
    temperature: sanitizeNumber(patch.temperature, current.temperature, 0, 2),
    maxTokens: Math.round(sanitizeNumber(patch.maxTokens, current.maxTokens, 0, 200_000)),
    useArmor: typeof patch.useArmor === "boolean" ? patch.useArmor : current.useArmor,
    timeoutMs: Math.round(sanitizeNumber(patch.timeoutMs, current.timeoutMs, 5_000, 300_000)),
    inputUsdPer1M: sanitizeNullablePrice(patch.inputUsdPer1M, current.inputUsdPer1M),
    outputUsdPer1M: sanitizeNullablePrice(patch.outputUsdPer1M, current.outputUsdPer1M),
  };
}

export function loadEvalConfig(rootDir = process.cwd()): EvalWorkbenchStoredConfig {
  const defaults = createDefaultEvalConfig();
  const cfgPath = getEvalConfigPath(rootDir);
  if (!existsSync(cfgPath)) return defaults;
  try {
    const raw = JSON.parse(readFileSync(cfgPath, "utf-8")) as Partial<EvalWorkbenchStoredConfig>;
    return {
      version: 1,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : defaults.updatedAt,
      sync: mergeRoleConfig(defaults.sync, raw.sync),
      brain: mergeRoleConfig(defaults.brain, raw.brain),
      prose: {
        ...mergeRoleConfig(defaults.prose, raw.prose),
        reuseBrain:
          typeof raw.prose?.reuseBrain === "boolean" ? raw.prose.reuseBrain : defaults.prose.reuseBrain,
      },
      judge: {
        ...mergeRoleConfig(defaults.judge, raw.judge),
        enabled:
          typeof raw.judge?.enabled === "boolean" ? raw.judge.enabled : defaults.judge.enabled,
        reuseBrain:
          typeof raw.judge?.reuseBrain === "boolean" ? raw.judge.reuseBrain : defaults.judge.reuseBrain,
      },
      execution: {
        delayMsBetweenCalls: Math.round(
          sanitizeNumber(raw.execution?.delayMsBetweenCalls, defaults.execution.delayMsBetweenCalls, 0, 15_000)
        ),
        maxCallsPerRun: Math.round(
          sanitizeNumber(raw.execution?.maxCallsPerRun, defaults.execution.maxCallsPerRun, 1, 1000)
        ),
        maxBudgetUsd: sanitizeNumber(
          raw.execution?.maxBudgetUsd,
          defaults.execution.maxBudgetUsd,
          0.05,
          200
        ),
        defaultUseCache:
          typeof raw.execution?.defaultUseCache === "boolean"
            ? raw.execution.defaultUseCache
            : defaults.execution.defaultUseCache,
      },
    };
  } catch {
    return defaults;
  }
}

export function saveEvalConfig(
  patch: EvalWorkbenchConfigPatch,
  rootDir = process.cwd()
): { ok: true; config: EvalWorkbenchStoredConfig } | { ok: false; error: string } {
  const current = loadEvalConfig(rootDir);
  const next: EvalWorkbenchStoredConfig = {
    version: 1,
    updatedAt: new Date().toISOString(),
    sync: mergeRoleConfig(current.sync, patch.sync),
    brain: mergeRoleConfig(current.brain, patch.brain),
    prose: {
      ...mergeRoleConfig(current.prose, patch.prose),
      reuseBrain:
        typeof patch.prose?.reuseBrain === "boolean"
          ? patch.prose.reuseBrain
          : current.prose.reuseBrain,
    },
    judge: {
      ...mergeRoleConfig(current.judge, patch.judge),
      enabled:
        typeof patch.judge?.enabled === "boolean" ? patch.judge.enabled : current.judge.enabled,
      reuseBrain:
        typeof patch.judge?.reuseBrain === "boolean"
          ? patch.judge.reuseBrain
          : current.judge.reuseBrain,
    },
    execution: {
      delayMsBetweenCalls: Math.round(
        sanitizeNumber(
          patch.execution?.delayMsBetweenCalls,
          current.execution.delayMsBetweenCalls,
          0,
          15_000
        )
      ),
      maxCallsPerRun: Math.round(
        sanitizeNumber(patch.execution?.maxCallsPerRun, current.execution.maxCallsPerRun, 1, 1000)
      ),
      maxBudgetUsd: sanitizeNumber(
        patch.execution?.maxBudgetUsd,
        current.execution.maxBudgetUsd,
        0.05,
        200
      ),
      defaultUseCache:
        typeof patch.execution?.defaultUseCache === "boolean"
          ? patch.execution.defaultUseCache
          : current.execution.defaultUseCache,
    },
  };

  // Validate non-empty Base URLs before persisting
  const rolesToCheck: Array<[string, EvalRoleModelConfig]> = [
    ["Sync", next.sync],
    ["Brain", next.brain],
  ];
  if (!next.prose.reuseBrain) rolesToCheck.push(["正文", next.prose]);
  if (next.judge.enabled && !next.judge.reuseBrain) rolesToCheck.push(["评审", next.judge]);

  for (const [label, roleCfg] of rolesToCheck) {
    if (roleCfg.baseUrl) {
      const check = validateModelBaseUrl(roleCfg.baseUrl);
      if (!check.ok) {
        return { ok: false, error: `${label} 通道地址无效：${check.error}` };
      }
      roleCfg.baseUrl = check.normalized;
    }
  }

  const cfgPath = getEvalConfigPath(rootDir);
  mkdirSync(dirname(cfgPath), { recursive: true });
  writeFileSync(cfgPath, JSON.stringify(next, null, 2), { encoding: "utf-8", mode: 0o600 });
  try {
    chmodSync(cfgPath, 0o600);
  } catch {
    // ignore chmod failures on non-POSIX filesystems
  }
  return { ok: true, config: next };
}

export function resolveEffectiveRoleConfig(
  cfg: EvalWorkbenchStoredConfig,
  role: EvalRoleKey
): EvalRoleModelConfig {
  if (role === "sync") return { ...cfg.sync };
  if (role === "brain") return { ...cfg.brain };
  if (role === "prose") {
    return cfg.prose.reuseBrain
      ? {
          ...cfg.brain,
          temperature: cfg.prose.temperature,
        }
      : { ...cfg.prose };
  }
  return cfg.judge.reuseBrain
    ? {
        ...cfg.brain,
        temperature: cfg.judge.temperature,
      }
    : { ...cfg.judge };
}

function toPublicRole(cfg: EvalRoleModelConfig): EvalRolePublicConfig {
  return {
    provider: cfg.provider,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    temperature: cfg.temperature,
    maxTokens: cfg.maxTokens,
    useArmor: cfg.useArmor,
    timeoutMs: cfg.timeoutMs,
    inputUsdPer1M: cfg.inputUsdPer1M,
    outputUsdPer1M: cfg.outputUsdPer1M,
    hasApiKey: Boolean(cfg.apiKey && cfg.apiKey.trim().length > 0),
    apiKeyMasked: maskSecret(cfg.apiKey),
  };
}

export function toPublicEvalConfig(
  cfg: EvalWorkbenchStoredConfig,
  rootDir = process.cwd()
): EvalWorkbenchPublicConfig {
  return {
    version: 1,
    updatedAt: cfg.updatedAt,
    sync: toPublicRole(cfg.sync),
    brain: toPublicRole(cfg.brain),
    prose: { ...toPublicRole(cfg.prose), reuseBrain: cfg.prose.reuseBrain },
    judge: {
      ...toPublicRole(cfg.judge),
      enabled: cfg.judge.enabled,
      reuseBrain: cfg.judge.reuseBrain,
    },
    execution: { ...cfg.execution },
    configFilePath: ".eval-local/config.json",
  };
}

export function collectConfigSecrets(cfg: EvalWorkbenchStoredConfig): string[] {
  const secrets = [
    cfg.sync.apiKey,
    cfg.brain.apiKey,
    cfg.prose.apiKey,
    cfg.judge.apiKey,
    process.env.DEEPSEEK_API_KEY || "",
    process.env.GEMINI_API_KEY || "",
    process.env.NDE_EVAL_API_KEY || "",
    process.env.NDE_EVAL_ACCESS_TOKEN || "",
  ]
    .map((s) => String(s || "").trim())
    .filter((s) => s.length >= 6);
  return Array.from(new Set(secrets));
}

/**
 * Redacts all known API keys and common bearer/key token patterns before any text is
 * persisted to reports, logs, or exported diagnostic bundles.
 */
export function redactSecrets(text: string, knownSecrets: string[] = []): string {
  let out = String(text || "");
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join("[REDACTED_KEY]");
    }
  }
  out = out.replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{10,}\b/gi, "$1[REDACTED_TOKEN]");
  out = out.replace(/\b(sk-[A-Za-z0-9_-]{12,})\b/g, "[REDACTED_SK]");
  out = out.replace(/\b(AIza[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_GKEY]");
  out = out.replace(/([?&]key=)[^&\s"']+/gi, "$1[REDACTED_KEY]");
  return out;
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

export function buildModelFingerprint(cfg: EvalWorkbenchStoredConfig): {
  hash: string;
  roles: Record<EvalRoleKey, RoleModelFingerprint>;
} {
  const hostOf = (raw: string): string => {
    try {
      const u = new URL(raw);
      return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
    } catch {
      return raw || "(unset)";
    }
  };
  const makeRole = (role: EvalRoleKey): RoleModelFingerprint => {
    const eff = resolveEffectiveRoleConfig(cfg, role);
    return {
      role,
      provider: eff.provider,
      endpointHost: hostOf(eff.baseUrl),
      model: eff.model || "(unset)",
      temperature: eff.temperature,
      maxTokens: eff.maxTokens,
      useArmor: eff.useArmor,
      ...(role === "prose" ? { reusedBrain: cfg.prose.reuseBrain } : {}),
      ...(role === "judge" ? { reusedBrain: cfg.judge.reuseBrain } : {}),
    };
  };
  const roles: Record<EvalRoleKey, RoleModelFingerprint> = {
    sync: makeRole("sync"),
    brain: makeRole("brain"),
    prose: makeRole("prose"),
    judge: makeRole("judge"),
  };
  const hash = createHash("sha256").update(JSON.stringify(roles)).digest("hex").slice(0, 12);
  return { hash, roles };
}

export function toProductionApiProfile(roleCfg: EvalRoleModelConfig): ApiProfile {
  const baseDefaults = createDefaultApiSettings().brain;
  return {
    ...baseDefaults,
    provider: roleCfg.provider,
    baseUrl: roleCfg.baseUrl,
    apiKey: roleCfg.apiKey,
    model: roleCfg.model,
    temperature: roleCfg.temperature,
    maxTokens: roleCfg.maxTokens,
    proxyMode: "direct",
    antiRefusalMode: roleCfg.useArmor ? "tool_armor" : "off",
  };
}

export async function fetchRoleModelList(
  roleCfg: EvalRoleModelConfig,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; models: string[]; endpoint?: string; error?: string }> {
  const urlCheck = validateModelBaseUrl(roleCfg.baseUrl);
  if (!urlCheck.ok) {
    return { ok: false, models: [], error: urlCheck.error };
  }
  const normalizedBase = urlCheck.normalized;

  if (roleCfg.provider === "anthropic") {
    return {
      ok: true,
      models: [
        "claude-sonnet-4-20250514",
        "claude-3-7-sonnet-20250219",
        "claude-3-5-haiku-20241022",
      ],
      endpoint: buildAnthropicEndpoint(normalizedBase),
    };
  }

  const endpoint =
    roleCfg.provider === "gemini"
      ? buildGeminiModelsEndpoint(normalizedBase, roleCfg.apiKey)
      : buildOpenAiModelsEndpoint(normalizedBase);

  const headers: Record<string, string> = { Accept: "application/json" };
  if (roleCfg.provider === "openai" && roleCfg.apiKey) {
    headers.Authorization = `Bearer ${roleCfg.apiKey}`;
  }

  try {
    const res = await fetchImpl(endpoint, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(Math.min(roleCfg.timeoutMs || 20_000, 20_000)),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return {
        ok: false,
        models: [],
        endpoint: redactSecrets(endpoint, [roleCfg.apiKey]),
        error: `获取模型列表失败（HTTP ${res.status}）：${redactSecrets(errText.slice(0, 180), [roleCfg.apiKey])}`,
      };
    }
    const data = (await res.json()) as {
      data?: Array<{ id?: string }>;
      models?: Array<{ id?: string; name?: string }>;
    };
    const rawList: string[] = [];
    if (Array.isArray(data?.data)) {
      for (const item of data.data) {
        if (typeof item?.id === "string" && item.id.trim()) rawList.push(item.id.trim());
      }
    }
    if (Array.isArray(data?.models)) {
      for (const item of data.models) {
        const name = item?.id || item?.name || "";
        if (typeof name === "string" && name.trim()) {
          rawList.push(name.trim().replace(/^models\//, ""));
        }
      }
    }
    const models = Array.from(new Set(rawList)).sort((a, b) => a.localeCompare(b));
    return {
      ok: true,
      models,
      endpoint: redactSecrets(endpoint, [roleCfg.apiKey]),
    };
  } catch (err) {
    return {
      ok: false,
      models: [],
      endpoint: redactSecrets(endpoint, [roleCfg.apiKey]),
      error: `无法连接模型列表接口：${redactSecrets(err instanceof Error ? err.message : String(err), [roleCfg.apiKey])}`,
    };
  }
}

export async function testRoleModelConnection(
  roleCfg: EvalRoleModelConfig,
  fetchImpl: typeof fetch = fetch
): Promise<{
  ok: boolean;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  durationMs: number;
  endpoint: string;
  replyPreview?: string;
  error?: string;
  errorKind?: string;
}> {
  const urlCheck = validateModelBaseUrl(roleCfg.baseUrl);
  if (!urlCheck.ok) {
    return {
      ok: false,
      requestedModel: roleCfg.model,
      actualModel: "unknown",
      actualModelKnown: false,
      durationMs: 0,
      endpoint: roleCfg.baseUrl,
      error: urlCheck.error,
    };
  }
  if (!roleCfg.model.trim()) {
    return {
      ok: false,
      requestedModel: "",
      actualModel: "unknown",
      actualModelKnown: false,
      durationMs: 0,
      endpoint: urlCheck.normalized,
      error: "请先填写或拉取并选择一个模型 ID。",
    };
  }

  let capturedActualModel = "";
  const spyFetch: typeof fetch = async (input, init) => {
    const res = await fetchImpl(input, init);
    try {
      const txt = await res.clone().text();
      const parsed = JSON.parse(txt) as { model?: unknown; modelVersion?: unknown };
      if (typeof parsed?.model === "string" && parsed.model.trim()) {
        capturedActualModel = parsed.model.trim();
      } else if (typeof parsed?.modelVersion === "string" && parsed.modelVersion.trim()) {
        capturedActualModel = parsed.modelVersion.trim();
      }
    } catch {
      // ignore body peek failures
    }
    return res;
  };

  const profile = toProductionApiProfile({
    ...roleCfg,
    baseUrl: urlCheck.normalized,
    maxTokens: roleCfg.maxTokens > 0 ? Math.min(roleCfg.maxTokens, 256) : 128,
  });

  const startedAt = Date.now();
  const callRes = await callLlmApi({
    profile,
    systemPrompt: "你是连接连通性检测助手。请仅回复 JSON：{\"pong\":true}",
    userPrompt: "ping",
    expectJson: true,
    timeoutMs: Math.min(roleCfg.timeoutMs || 30_000, 30_000),
    fetchImpl: spyFetch,
  });

  const actualModel = resolveUpstreamActualModel(capturedActualModel);
  const endpoint =
    roleCfg.provider === "openai"
      ? buildOpenAiEndpoint(urlCheck.normalized)
      : roleCfg.provider === "anthropic"
        ? buildAnthropicEndpoint(urlCheck.normalized)
        : urlCheck.normalized;

  return {
    ok: callRes.ok,
    requestedModel: roleCfg.model,
    actualModel,
    actualModelKnown: isActualModelKnown(actualModel),
    durationMs: callRes.durationMs || Date.now() - startedAt,
    endpoint: redactSecrets(endpoint, [roleCfg.apiKey]),
    replyPreview: callRes.ok ? callRes.cleanText.slice(0, 120) : undefined,
    error: callRes.ok ? undefined : redactSecrets(callRes.error || "连接失败", [roleCfg.apiKey]),
    errorKind: callRes.errorKind,
  };
}
