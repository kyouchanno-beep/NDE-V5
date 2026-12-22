import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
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
  /** Explicitly allows blank API key ONLY for loopback OpenAI-compatible proxies (e.g. local aistudio2api). */
  allowAuthlessLocal?: boolean;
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
  allowAuthlessLocal?: boolean;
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
export const LOCAL_AUTHLESS_SENTINEL = "__NDE_LOCAL_AUTHLESS_PROXY__";
export const EVAL_MIN_MAX_CALLS = 1;
export const EVAL_MAX_MAX_CALLS = 1000;
export const EVAL_MIN_BUDGET_USD = 0.001;
export const EVAL_MAX_BUDGET_USD = 200;

/**
 * Resolves the private data directory for Eval configs, cache, and run history.
 * - When an explicit `rootDir` is supplied (e.g. isolated unit tests), uses `<rootDir>/.eval-local`.
 * - When `NDE_EVAL_DATA_DIR` is configured, uses that directory directly.
 * - Otherwise, physically isolates secrets OUTSIDE the project/Vite web root under `~/.nde-eval-workbench/<projectHash>`.
 */
export function getEvalLocalDir(rootDir?: string): string {
  if (rootDir) {
    return join(rootDir, ".eval-local");
  }
  const envDir = (process.env.NDE_EVAL_DATA_DIR || "").trim();
  if (envDir) {
    return resolve(envDir);
  }
  const projectHash = createHash("sha256")
    .update(resolve(process.cwd()))
    .digest("hex")
    .slice(0, 12);
  const isolatedDir = join(os.homedir(), ".nde-eval-workbench", projectHash);

  // One-time transparent migration from legacy ./.eval-local/config.json if present
  const legacyCfg = join(process.cwd(), ".eval-local", "config.json");
  const targetCfg = join(isolatedDir, "config.json");
  if (existsSync(legacyCfg) && !existsSync(targetCfg)) {
    try {
      mkdirSync(isolatedDir, { recursive: true });
      const raw = readFileSync(legacyCfg, "utf-8");
      writeFileSync(targetCfg, raw, { encoding: "utf-8", mode: 0o600 });
      try {
        chmodSync(targetCfg, 0o600);
      } catch {
        // ignore chmod failures on Windows
      }
    } catch {
      // fallback safely without failing startup
    }
  }
  return isolatedDir;
}

export function getEvalConfigPath(rootDir?: string): string {
  return join(getEvalLocalDir(rootDir), "config.json");
}

export function formatEvalConfigDisplayPath(rootDir?: string): string {
  if (rootDir) return ".eval-local/config.json";
  const cfgPath = getEvalConfigPath();
  const home = os.homedir();
  if (home && cfgPath.startsWith(home)) {
    return `~${cfgPath.slice(home.length).replace(/\\/g, "/")}`;
  }
  return cfgPath;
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
    allowAuthlessLocal: false,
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
    allowAuthlessLocal: true,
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
    allowAuthlessLocal:
      typeof patch.allowAuthlessLocal === "boolean"
        ? patch.allowAuthlessLocal
        : current.allowAuthlessLocal ?? true,
  };
}

export function loadEvalConfig(rootDir?: string): EvalWorkbenchStoredConfig {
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
          0.001,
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
  rootDir?: string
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
      maxCallsPerRun: current.execution.maxCallsPerRun,
      maxBudgetUsd: current.execution.maxBudgetUsd,
      defaultUseCache:
        typeof patch.execution?.defaultUseCache === "boolean"
          ? patch.execution.defaultUseCache
          : current.execution.defaultUseCache,
    },
  };

  // Strictly validate explicit execution budget patches instead of silently clamping invalid 0 / negative values
  if (patch.execution && "maxCallsPerRun" in patch.execution && patch.execution.maxCallsPerRun !== undefined) {
    const rawCalls = Number(patch.execution.maxCallsPerRun);
    if (
      !Number.isFinite(rawCalls) ||
      !Number.isInteger(rawCalls) ||
      rawCalls < EVAL_MIN_MAX_CALLS ||
      rawCalls > EVAL_MAX_MAX_CALLS
    ) {
      return {
        ok: false,
        error: `单次最大调用次数无效：必须为 ${EVAL_MIN_MAX_CALLS}～${EVAL_MAX_MAX_CALLS} 之间的整数（收到：${String(patch.execution.maxCallsPerRun)}）。`,
      };
    }
    next.execution.maxCallsPerRun = rawCalls;
  }

  if (patch.execution && "maxBudgetUsd" in patch.execution && patch.execution.maxBudgetUsd !== undefined) {
    const rawUsd = Number(patch.execution.maxBudgetUsd);
    if (!Number.isFinite(rawUsd) || rawUsd < EVAL_MIN_BUDGET_USD || rawUsd > EVAL_MAX_BUDGET_USD) {
      return {
        ok: false,
        error: `单次费用保护上限无效：必须为 $${EVAL_MIN_BUDGET_USD}～$${EVAL_MAX_BUDGET_USD} 之间的有效数字（收到：${String(patch.execution.maxBudgetUsd)}）。`,
      };
    }
    next.execution.maxBudgetUsd = Number(rawUsd.toFixed(6));
  }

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
    allowAuthlessLocal: cfg.allowAuthlessLocal ?? true,
    hasApiKey: Boolean(cfg.apiKey && cfg.apiKey.trim().length > 0),
    apiKeyMasked: maskSecret(cfg.apiKey),
  };
}

export function toPublicEvalConfig(
  cfg: EvalWorkbenchStoredConfig,
  rootDir?: string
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
    configFilePath: formatEvalConfigDisplayPath(rootDir),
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

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Redacts all known API keys (including percent-encoded forms in URL paths) and common
 * bearer/key token patterns before any text is persisted to reports, logs, or exported artifacts.
 */
export function redactSecrets(text: string, knownSecrets: string[] = []): string {
  let out = String(text || "");
  for (const secret of knownSecrets) {
    if (!secret || secret.length < 6) continue;
    out = out.split(secret).join("[REDACTED_KEY]");
    const encoded = encodeURIComponent(secret);
    if (encoded && encoded !== secret) {
      out = out.replace(new RegExp(escapeRegExp(encoded), "gi"), "[REDACTED_KEY]");
    }
    try {
      const decoded = decodeURIComponent(secret);
      if (decoded && decoded.length >= 6 && decoded !== secret) {
        out = out.split(decoded).join("[REDACTED_KEY]");
      }
    } catch {
      // ignore malformed percent sequences in secret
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
  const knownSecrets = collectConfigSecrets(cfg);
  const hostOf = (raw: string): string => {
    try {
      const u = new URL(raw);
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
            // keep segment as-is if not valid URI encoding
          }
          return seg;
        })
        .join("/");
      return redactSecrets(`${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${safePath}`, knownSecrets);
    } catch {
      return redactSecrets((raw || "(unset)").split(/[?#]/)[0], knownSecrets);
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

/**
 * Prepares a production ApiProfile + fetch wrapper for Eval model calls.
 * - Remote endpoints MUST provide a real API key (strictly rejected before any network call).
 * - Loopback OpenAI-compatible proxies (127.0.0.1 / localhost / ::1) with `allowAuthlessLocal !== false`
 *   and blank API key pass a synthetic sentinel through `callLlmApi` and strip `Authorization` on the wire,
 *   so local authless `aistudio2api` works cleanly without relaxing remote auth or altering production NDE logic.
 */
export function prepareRoleCallProfileAndFetch(
  roleCfg: EvalRoleModelConfig,
  fetchImpl: typeof fetch = fetch
):
  | {
      ok: true;
      normalizedBaseUrl: string;
      isLocal: boolean;
      usingAuthlessLocal: boolean;
      profile: ApiProfile;
      wrappedFetch: typeof fetch;
    }
  | {
      ok: false;
      errorKind: "auth_error" | "network_error";
      error: string;
    } {
  const urlCheck = validateModelBaseUrl(roleCfg.baseUrl);
  if (!urlCheck.ok) {
    return { ok: false, errorKind: "network_error", error: urlCheck.error };
  }
  if (!roleCfg.model.trim()) {
    return {
      ok: false,
      errorKind: "network_error",
      error: "尚未填写模型 ID，请先在「模型配置」中拉取或填入模型名称。",
    };
  }
  const hasKey = Boolean(roleCfg.apiKey && roleCfg.apiKey.trim().length > 0);
  if (!hasKey) {
    if (!urlCheck.isLocal) {
      return {
        ok: false,
        errorKind: "auth_error",
        error: "远程模型接口未填写 API Key（仅本机 127.0.0.1 / localhost 代理支持无鉴权模式）。",
      };
    }
    if (roleCfg.provider !== "openai") {
      return {
        ok: false,
        errorKind: "auth_error",
        error: "本机无鉴权模式仅支持 OpenAI 兼容协议，请填写 API Key 或切换为 OpenAI 兼容协议。",
      };
    }
    if (roleCfg.allowAuthlessLocal === false) {
      return {
        ok: false,
        errorKind: "auth_error",
        error: "本机接口未填写 API Key 且未开启「允许本机无鉴权代理」。",
      };
    }
    const profile = toProductionApiProfile({
      ...roleCfg,
      baseUrl: urlCheck.normalized,
      apiKey: LOCAL_AUTHLESS_SENTINEL,
    });
    const wrappedFetch: typeof fetch = async (input, init) => {
      if (init && init.headers) {
        const nextHeaders = new Headers(init.headers);
        const auth = nextHeaders.get("authorization") || "";
        if (auth.includes(LOCAL_AUTHLESS_SENTINEL)) {
          nextHeaders.delete("authorization");
        }
        return fetchImpl(input, { ...init, headers: nextHeaders });
      }
      return fetchImpl(input, init);
    };
    return {
      ok: true,
      normalizedBaseUrl: urlCheck.normalized,
      isLocal: true,
      usingAuthlessLocal: true,
      profile,
      wrappedFetch,
    };
  }

  return {
    ok: true,
    normalizedBaseUrl: urlCheck.normalized,
    isLocal: urlCheck.isLocal,
    usingAuthlessLocal: false,
    profile: toProductionApiProfile({ ...roleCfg, baseUrl: urlCheck.normalized }),
    wrappedFetch: fetchImpl,
  };
}

export interface EvalCodeFingerprint {
  gitCommit: string;
  gitDirty: boolean;
  promptContentHash: string;
  engineSourceHash: string;
  datasetContentHash: string;
  combinedHash: string;
}

function hashFilesRelative(repoDir: string, relPaths: string[]): string {
  const h = createHash("sha256");
  for (const rel of relPaths) {
    const abs = join(repoDir, rel);
    h.update(`FILE:${rel}\n`);
    if (existsSync(abs)) {
      try {
        h.update(readFileSync(abs));
      } catch {
        h.update("<unreadable>");
      }
    } else {
      h.update("<missing>");
    }
    h.update("\n");
  }
  return h.digest("hex").slice(0, 12);
}

/**
 * Computes verifiable code & dataset fingerprints (Git commit when available + real SHA-256 hashes of
 * production prompts, engine core files, and eval datasets) so history diffs never rely on static strings alone.
 */
export function computeCodeFingerprint(repoDir = process.cwd()): EvalCodeFingerprint {
  let gitCommit = "no-git";
  let gitDirty = false;
  try {
    gitCommit = execFileSync("git", ["rev-parse", "--short=10", "HEAD"], {
      cwd: repoDir,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    }).trim();
    const porcelain = execFileSync("git", ["status", "--porcelain"], {
      cwd: repoDir,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    }).trim();
    gitDirty = porcelain.length > 0;
  } catch {
    // Non-git environment (e.g. exported tarball or sandbox container)
  }

  const promptContentHash = hashFilesRelative(repoDir, ["nde-v5/prompts.ts"]);
  const engineSourceHash = hashFilesRelative(repoDir, [
    "nde-v5/state.ts",
    "nde-v5/firewall.ts",
    "nde-v5/funnel.ts",
    "nde-v5/harvester.ts",
    "nde-v5/llm.ts",
    "nde-v5/a02.ts",
  ]);
  const datasetContentHash = hashFilesRelative(repoDir, [
    "eval/datasets/l0-replay.ts",
    "eval/datasets/l1-sync-pairs.ts",
    "eval/datasets/l1-brain-snapshots.ts",
    "eval/datasets/fn-funnel-scenarios.ts",
    "eval/datasets/holdout.ts",
    "eval/datasets/multi-turn-chains.ts",
  ]);
  const combinedHash = createHash("sha256")
    .update(`${gitCommit}:${gitDirty}:${promptContentHash}:${engineSourceHash}:${datasetContentHash}`)
    .digest("hex")
    .slice(0, 12);

  return {
    gitCommit,
    gitDirty,
    promptContentHash,
    engineSourceHash,
    datasetContentHash,
    combinedHash,
  };
}

export interface WorkbenchCodeVersion {
  isGitRepo: boolean;
  gitCommit: string;
  gitDirty: boolean;
  gitBranch: string;
  gitSubject: string;
  gitDate: string;
  combinedHash: string;
}

/**
 * Returns lightweight running code version metadata (git short hash, branch, commit subject/date,
 * dirty flag, and code fingerprint hash) for workbench status display and launcher single-instance checks.
 */
export function getWorkbenchCodeVersion(repoDir = process.cwd()): WorkbenchCodeVersion {
  const fp = computeCodeFingerprint(repoDir);
  const isGitRepo = fp.gitCommit !== "no-git";
  let gitBranch = "";
  let gitSubject = "";
  let gitDate = "";

  if (isGitRepo) {
    try {
      gitBranch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
        cwd: repoDir,
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 2000,
      }).trim();
    } catch {
      // ignore
    }
    try {
      const meta = execFileSync("git", ["log", "-1", "--format=%s%x1f%cs"], {
        cwd: repoDir,
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 2000,
      }).trim();
      const [subj = "", dt = ""] = meta.split("\x1f");
      gitSubject = subj.trim();
      gitDate = dt.trim();
    } catch {
      // ignore
    }
  }

  return {
    isGitRepo,
    gitCommit: fp.gitCommit,
    gitDirty: fp.gitDirty,
    gitBranch,
    gitSubject,
    gitDate,
    combinedHash: fp.combinedHash,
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
  const prepared = prepareRoleCallProfileAndFetch(
    {
      ...roleCfg,
      maxTokens: roleCfg.maxTokens > 0 ? Math.min(roleCfg.maxTokens, 256) : 128,
    },
    fetchImpl
  );
  if (!prepared.ok) {
    return {
      ok: false,
      requestedModel: roleCfg.model,
      actualModel: "unknown",
      actualModelKnown: false,
      durationMs: 0,
      endpoint: roleCfg.baseUrl,
      error: prepared.error,
      errorKind: prepared.errorKind,
    };
  }

  let capturedActualModel = "";
  const spyFetch: typeof fetch = async (input, init) => {
    const res = await prepared.wrappedFetch(input, init);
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

  const startedAt = Date.now();
  const callRes = await callLlmApi({
    profile: prepared.profile,
    systemPrompt: "你是连接连通性检测助手。请仅回复 JSON：{\"pong\":true}",
    userPrompt: "ping",
    expectJson: true,
    timeoutMs: Math.min(roleCfg.timeoutMs || 30_000, 30_000),
    fetchImpl: spyFetch,
  });

  const actualModel = resolveUpstreamActualModel(capturedActualModel);
  const endpoint =
    roleCfg.provider === "openai"
      ? buildOpenAiEndpoint(prepared.normalizedBaseUrl)
      : roleCfg.provider === "anthropic"
        ? buildAnthropicEndpoint(prepared.normalizedBaseUrl)
        : prepared.normalizedBaseUrl;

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
