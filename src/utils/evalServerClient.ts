export interface EvalQuotaStatus {
  callsUsedLastMinute: number;
  maxCallsPerMinute: number;
  callsUsedLastHour: number;
  maxCallsPerHour: number;
}

export interface EvalServerStatus {
  deepseekConfigured: boolean;
  geminiConfigured: boolean;
  defaultDeepseekModel: string;
  defaultGeminiModel: string;
  accessTokenRequired?: boolean;
  quota?: EvalQuotaStatus;
  reachable: boolean;
}

export interface LiveEvalRunResponse {
  ok: boolean;
  provider?: "deepseek" | "gemini";
  requestedModel?: string;
  actualModel?: string;
  actualModelKnown?: boolean;
  model?: string;
  durationMs?: number;
  rawText?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
  quota?: EvalQuotaStatus;
  errorCode?: string;
  error?: string;
}

export async function fetchEvalServerStatus(): Promise<EvalServerStatus> {
  try {
    const res = await fetch("/api/eval/status");
    if (!res.ok) {
      return {
        deepseekConfigured: false,
        geminiConfigured: false,
        defaultDeepseekModel: "deepseek-chat",
        defaultGeminiModel: "gemini-4-hydrogen",
        reachable: false,
      };
    }
    const data = (await res.json()) as Omit<EvalServerStatus, "reachable">;
    return {
      deepseekConfigured: Boolean(data.deepseekConfigured),
      geminiConfigured: Boolean(data.geminiConfigured),
      defaultDeepseekModel: data.defaultDeepseekModel || "deepseek-chat",
      defaultGeminiModel: data.defaultGeminiModel || "gemini-4-hydrogen",
      accessTokenRequired: Boolean(data.accessTokenRequired),
      quota: data.quota,
      reachable: true,
    };
  } catch {
    return {
      deepseekConfigured: false,
      geminiConfigured: false,
      defaultDeepseekModel: "deepseek-chat",
      defaultGeminiModel: "gemini-4-hydrogen",
      reachable: false,
    };
  }
}

export async function runLiveEvalViaServer(params: {
  provider: "deepseek" | "gemini";
  systemPrompt: string;
  userPrompt: string;
  expectJson?: boolean;
  model?: string;
  accessToken?: string;
}): Promise<LiveEvalRunResponse> {
  try {
    const { accessToken, ...payload } = params;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (typeof accessToken === "string" && accessToken.trim().length > 0) {
      headers["X-Eval-Token"] = accessToken.trim();
    }
    const res = await fetch("/api/eval/run", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => null)) as LiveEvalRunResponse | null;
    if (!data) {
      return {
        ok: false,
        errorCode: "INVALID_RESPONSE",
        error: `服务端返回非 JSON 响应（HTTP ${res.status}）。`,
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      errorCode: "NETWORK_ERROR",
      error: err instanceof Error ? err.message : "无法连接本地评测服务端。",
    };
  }
}
