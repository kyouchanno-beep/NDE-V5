import { timingSafeEqual } from "node:crypto";

export const MODEL_NAME_PATTERN = /^[a-zA-Z0-9._:/-]{2,80}$/;
export const MAX_PROMPT_CHARS = 60_000;
export const UNKNOWN_ACTUAL_MODEL = "unknown";

export function resolveUpstreamActualModel(rawModel: unknown): string {
  return typeof rawModel === "string" && rawModel.trim().length > 0
    ? rawModel.trim()
    : UNKNOWN_ACTUAL_MODEL;
}

export function isActualModelKnown(actualModel: string | undefined | null): boolean {
  if (typeof actualModel !== "string") return false;
  const trimmed = actualModel.trim().toLowerCase();
  return trimmed.length > 0 && trimmed !== UNKNOWN_ACTUAL_MODEL;
}

export interface LiveEvalRunRequest {
  provider: "deepseek" | "gemini";
  systemPrompt: string;
  userPrompt: string;
  model?: string;
  expectJson?: boolean;
}

export function validateLiveEvalRequest(
  body: unknown
): { ok: true; value: LiveEvalRunRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "请求体必须为 JSON 对象。" };
  }
  const obj = body as Record<string, unknown>;
  const provider = obj.provider;
  if (provider !== "deepseek" && provider !== "gemini") {
    return { ok: false, error: "provider 仅允许 'deepseek' 或 'gemini'。" };
  }
  if (typeof obj.systemPrompt !== "string" || obj.systemPrompt.trim().length === 0) {
    return { ok: false, error: "systemPrompt 必须为非空字符串。" };
  }
  if (typeof obj.userPrompt !== "string" || obj.userPrompt.trim().length === 0) {
    return { ok: false, error: "userPrompt 必须为非空字符串。" };
  }
  if (
    obj.systemPrompt.length > MAX_PROMPT_CHARS ||
    obj.userPrompt.length > MAX_PROMPT_CHARS
  ) {
    return { ok: false, error: `单段提示词长度不得超过 ${MAX_PROMPT_CHARS} 字符。` };
  }
  let model: string | undefined;
  if (obj.model !== undefined && obj.model !== "") {
    if (typeof obj.model !== "string" || !MODEL_NAME_PATTERN.test(obj.model.trim())) {
      return { ok: false, error: "model 参数格式不合法（仅允许字母、数字及 . _ : / -）。" };
    }
    model = obj.model.trim();
  }
  const expectJson = typeof obj.expectJson === "boolean" ? obj.expectJson : false;
  return {
    ok: true,
    value: {
      provider,
      systemPrompt: obj.systemPrompt,
      userPrompt: obj.userPrompt,
      model,
      expectJson,
    },
  };
}

function normalizeHost(raw: string): string {
  const first = raw.split(",")[0]?.trim().toLowerCase() || "";
  return first.replace(/:(80|443)$/, "");
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export interface EvalAccessHeaders {
  origin?: string;
  host?: string;
  forwardedHost?: string;
  secFetchSite?: string;
  evalToken?: string;
}

export function checkEvalAccessControl(
  headers: EvalAccessHeaders,
  expectedToken?: string
): { ok: true } | { ok: false; statusCode: number; errorCode: string; error: string } {
  const secFetch = (headers.secFetchSite || "").trim().toLowerCase();
  if (secFetch === "cross-site") {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "CROSS_ORIGIN_FORBIDDEN",
      error: "拒绝跨站调用 /api/eval/run（仅允许同源工作台触发）。",
    };
  }

  const origin = (headers.origin || "").trim();
  if (origin) {
    let originHost = "";
    try {
      originHost = normalizeHost(new URL(origin).host);
    } catch {
      return {
        ok: false,
        statusCode: 403,
        errorCode: "INVALID_ORIGIN",
        error: "Origin 请求头不合法，拒绝调用。",
      };
    }
    const allowedHosts = new Set<string>();
    if (headers.host) allowedHosts.add(normalizeHost(headers.host));
    if (headers.forwardedHost) allowedHosts.add(normalizeHost(headers.forwardedHost));
    if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
      return {
        ok: false,
        statusCode: 403,
        errorCode: "CROSS_ORIGIN_FORBIDDEN",
        error: "拒绝非同源请求调用实时评测代理。",
      };
    }
  }

  const cleanExpected = (expectedToken || "").trim();
  if (cleanExpected) {
    const provided = (headers.evalToken || "").trim();
    if (!provided || !constantTimeEquals(provided, cleanExpected)) {
      return {
        ok: false,
        statusCode: 401,
        errorCode: "EVAL_TOKEN_REQUIRED",
        error: "服务端已启用 NDE_EVAL_ACCESS_TOKEN 保护，缺少或未通过访问令牌校验。",
      };
    }
  }

  return { ok: true };
}

export interface EvalQuotaStatus {
  callsUsedLastMinute: number;
  maxCallsPerMinute: number;
  callsUsedLastHour: number;
  maxCallsPerHour: number;
}

export class EvalQuotaGuard {
  private timestamps: number[] = [];
  private readonly maxPerMin: number;
  private readonly maxPerHour: number;
  private readonly nowFn: () => number;

  constructor(opts?: {
    maxCallsPerMinute?: number;
    maxCallsPerHour?: number;
    nowFn?: () => number;
  }) {
    this.maxPerMin = Math.max(1, Math.min(120, Math.round(opts?.maxCallsPerMinute ?? 8)));
    this.maxPerHour = Math.max(
      this.maxPerMin,
      Math.min(1000, Math.round(opts?.maxCallsPerHour ?? 40))
    );
    this.nowFn = opts?.nowFn ?? (() => Date.now());
  }

  private prune(now: number): void {
    const hourCutoff = now - 60 * 60 * 1000;
    this.timestamps = this.timestamps.filter((t) => t > hourCutoff);
  }

  getStatus(): EvalQuotaStatus {
    const now = this.nowFn();
    this.prune(now);
    const minCutoff = now - 60 * 1000;
    const callsUsedLastMinute = this.timestamps.filter((t) => t > minCutoff).length;
    return {
      callsUsedLastMinute,
      maxCallsPerMinute: this.maxPerMin,
      callsUsedLastHour: this.timestamps.length,
      maxCallsPerHour: this.maxPerHour,
    };
  }

  tryConsume():
    | { ok: true; status: EvalQuotaStatus }
    | { ok: false; statusCode: number; errorCode: string; error: string; status: EvalQuotaStatus } {
    const now = this.nowFn();
    this.prune(now);
    const minCutoff = now - 60 * 1000;
    const usedMin = this.timestamps.filter((t) => t > minCutoff).length;
    if (usedMin >= this.maxPerMin) {
      return {
        ok: false,
        statusCode: 429,
        errorCode: "RATE_LIMITED",
        error: `已达到每分钟调用上限（${this.maxPerMin} 次/分钟），请稍候再试。`,
        status: this.getStatus(),
      };
    }
    if (this.timestamps.length >= this.maxPerHour) {
      return {
        ok: false,
        statusCode: 429,
        errorCode: "QUOTA_EXCEEDED",
        error: `已达到本小时累计调用上限（${this.maxPerHour} 次/小时），防止意外费用失控。`,
        status: this.getStatus(),
      };
    }
    this.timestamps.push(now);
    return { ok: true, status: this.getStatus() };
  }
}
