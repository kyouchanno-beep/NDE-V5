import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";

const DEFAULT_DEEPSEEK_MODEL = "deepseek-chat";
const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";
const MODEL_NAME_PATTERN = /^[a-zA-Z0-9._-]{2,64}$/;
const MAX_PROMPT_CHARS = 60_000;

interface LiveEvalRunRequest {
  provider: "deepseek" | "gemini";
  systemPrompt: string;
  userPrompt: string;
  model?: string;
  expectJson?: boolean;
}

function validateLiveEvalRequest(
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
      return { ok: false, error: "model 参数格式不合法。" };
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

async function runDeepSeekLive(req: LiveEvalRunRequest): Promise<{
  model: string;
  rawText: string;
  usage: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
}> {
  const apiKey = (process.env.DEEPSEEK_API_KEY || "").trim();
  if (!apiKey) {
    throw Object.assign(
      new Error("服务端尚未配置 DEEPSEEK_API_KEY，请在 AI Studio 的 Settings → Secrets 中添加后重试。"),
      { statusCode: 503, errorCode: "KEY_NOT_CONFIGURED" }
    );
  }
  const model = req.model || DEFAULT_DEEPSEEK_MODEL;
  const payload: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: req.systemPrompt },
      { role: "user", content: req.userPrompt },
    ],
    temperature: req.expectJson ? 0.1 : 0.7,
    stream: false,
  };
  if (req.expectJson) {
    payload.response_format = { type: "json_object" };
  }

  const response = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(45_000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw Object.assign(
      new Error(`DeepSeek 接口返回 HTTP ${response.status}：${errText.slice(0, 220)}`),
      { statusCode: 502, errorCode: "UPSTREAM_ERROR" }
    );
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
    };
  };
  const rawText = data.choices?.[0]?.message?.content ?? "";
  return {
    model,
    rawText,
    usage: {
      promptTokens: data.usage?.prompt_tokens,
      completionTokens: data.usage?.completion_tokens,
      totalTokens: data.usage?.total_tokens,
    },
  };
}

async function runGeminiLive(req: LiveEvalRunRequest): Promise<{
  model: string;
  rawText: string;
  usage: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
}> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw Object.assign(
      new Error("服务端尚未配置 GEMINI_API_KEY，请在 AI Studio 的 Settings → Secrets 中添加后重试。"),
      { statusCode: 503, errorCode: "KEY_NOT_CONFIGURED" }
    );
  }
  const model = req.model || DEFAULT_GEMINI_MODEL;
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });

  const interaction = await ai.interactions.create({
    model,
    system_instruction: req.systemPrompt,
    input: req.userPrompt,
    store: false,
  });

  const outputText =
    typeof (interaction as { output_text?: unknown }).output_text === "string"
      ? (interaction as { output_text: string }).output_text
      : "";

  const usageObj = (interaction as { usage?: Record<string, unknown> }).usage;
  return {
    model,
    rawText: outputText,
    usage: {
      promptTokens:
        typeof usageObj?.total_input_tokens === "number"
          ? usageObj.total_input_tokens
          : undefined,
      completionTokens:
        typeof usageObj?.total_output_tokens === "number"
          ? usageObj.total_output_tokens
          : undefined,
      totalTokens:
        typeof usageObj?.total_tokens === "number" ? usageObj.total_tokens : undefined,
    },
  };
}

async function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "256kb" }));

  app.get("/api/eval/status", (_req: Request, res: Response) => {
    res.json({
      deepseekConfigured: Boolean((process.env.DEEPSEEK_API_KEY || "").trim()),
      geminiConfigured: Boolean((process.env.GEMINI_API_KEY || "").trim()),
      defaultDeepseekModel: DEFAULT_DEEPSEEK_MODEL,
      defaultGeminiModel: DEFAULT_GEMINI_MODEL,
    });
  });

  app.post("/api/eval/run", async (req: Request, res: Response) => {
    const validated = validateLiveEvalRequest(req.body);
    if (!validated.ok) {
      res.status(400).json({ ok: false, errorCode: "BAD_REQUEST", error: validated.error });
      return;
    }

    const startedAt = Date.now();
    try {
      const result =
        validated.value.provider === "deepseek"
          ? await runDeepSeekLive(validated.value)
          : await runGeminiLive(validated.value);
      res.json({
        ok: true,
        provider: validated.value.provider,
        model: result.model,
        durationMs: Date.now() - startedAt,
        rawText: result.rawText,
        usage: result.usage,
      });
    } catch (err) {
      const e = err as { statusCode?: number; errorCode?: string; message?: string };
      const status = typeof e.statusCode === "number" ? e.statusCode : 500;
      res.status(status).json({
        ok: false,
        provider: validated.value.provider,
        durationMs: Date.now() - startedAt,
        errorCode: e.errorCode || "INTERNAL_ERROR",
        error: e.message || "服务端调用模型失败。",
      });
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  return app;
}

createApp()
  .then((app) => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`[nde-workbench] listening on http://0.0.0.0:${PORT} (${IS_PROD ? "prod" : "dev"})`);
    });
  })
  .catch((err) => {
    console.error("[nde-workbench] failed to start:", err);
    process.exit(1);
  });
