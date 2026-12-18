import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";

import {
  checkEvalAccessControl,
  EvalQuotaGuard,
  isActualModelKnown,
  resolveUpstreamActualModel,
  validateLiveEvalRequest,
  type LiveEvalRunRequest,
} from "./src/utils/evalServerGuard.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";

const DEFAULT_DEEPSEEK_MODEL = (process.env.NDE_EVAL_DEEPSEEK_MODEL || "deepseek-chat").trim();
const DEFAULT_GEMINI_MODEL = (process.env.NDE_EVAL_GEMINI_MODEL || "gemini-4-hydrogen").trim();

const evalQuotaGuard = new EvalQuotaGuard({
  maxCallsPerMinute: Number(process.env.NDE_EVAL_MAX_CALLS_PER_MIN || 8),
  maxCallsPerHour: Number(process.env.NDE_EVAL_MAX_CALLS_PER_HOUR || 40),
});

async function runDeepSeekLive(req: LiveEvalRunRequest): Promise<{
  requestedModel: string;
  actualModel: string;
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
  const requestedModel = req.model || DEFAULT_DEEPSEEK_MODEL;
  const payload: Record<string, unknown> = {
    model: requestedModel,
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
    model?: string;
    choices?: Array<{ message?: { content?: string } }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
    };
  };
  const actualModel = resolveUpstreamActualModel(data.model);
  const rawText = data.choices?.[0]?.message?.content ?? "";
  return {
    requestedModel,
    actualModel,
    model: actualModel,
    rawText,
    usage: {
      promptTokens: data.usage?.prompt_tokens,
      completionTokens: data.usage?.completion_tokens,
      totalTokens: data.usage?.total_tokens,
    },
  };
}

async function runGeminiLive(req: LiveEvalRunRequest): Promise<{
  requestedModel: string;
  actualModel: string;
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
  const requestedModel = req.model || DEFAULT_GEMINI_MODEL;
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });

  const interaction = await ai.interactions.create({
    model: requestedModel,
    system_instruction: req.systemPrompt,
    input: req.userPrompt,
    store: false,
  });

  const returnedModelRaw = (interaction as { model?: unknown }).model;
  const actualModel = resolveUpstreamActualModel(returnedModelRaw);
  const outputText =
    typeof (interaction as { output_text?: unknown }).output_text === "string"
      ? (interaction as { output_text: string }).output_text
      : "";

  const usageObj = (interaction as { usage?: Record<string, unknown> }).usage;
  return {
    requestedModel,
    actualModel,
    model: actualModel,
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

export async function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "256kb" }));

  app.get("/api/eval/status", (_req: Request, res: Response) => {
    res.json({
      deepseekConfigured: Boolean((process.env.DEEPSEEK_API_KEY || "").trim()),
      geminiConfigured: Boolean((process.env.GEMINI_API_KEY || "").trim()),
      defaultDeepseekModel: DEFAULT_DEEPSEEK_MODEL,
      defaultGeminiModel: DEFAULT_GEMINI_MODEL,
      accessTokenRequired: Boolean((process.env.NDE_EVAL_ACCESS_TOKEN || "").trim()),
      quota: evalQuotaGuard.getStatus(),
    });
  });

  app.post("/api/eval/run", async (req: Request, res: Response) => {
    const access = checkEvalAccessControl(
      {
        origin: typeof req.headers.origin === "string" ? req.headers.origin : undefined,
        host: typeof req.headers.host === "string" ? req.headers.host : undefined,
        forwardedHost:
          typeof req.headers["x-forwarded-host"] === "string"
            ? req.headers["x-forwarded-host"]
            : undefined,
        secFetchSite:
          typeof req.headers["sec-fetch-site"] === "string"
            ? req.headers["sec-fetch-site"]
            : undefined,
        evalToken:
          typeof req.headers["x-eval-token"] === "string"
            ? req.headers["x-eval-token"]
            : undefined,
      },
      process.env.NDE_EVAL_ACCESS_TOKEN
    );
    if (!access.ok) {
      res.status(access.statusCode).json({
        ok: false,
        errorCode: access.errorCode,
        error: access.error,
      });
      return;
    }

    const validated = validateLiveEvalRequest(req.body);
    if (!validated.ok) {
      res.status(400).json({ ok: false, errorCode: "BAD_REQUEST", error: validated.error });
      return;
    }

    // Verify target provider API key exists BEFORE consuming rate/hourly quota
    const keyConfigured =
      validated.value.provider === "deepseek"
        ? Boolean((process.env.DEEPSEEK_API_KEY || "").trim())
        : Boolean((process.env.GEMINI_API_KEY || "").trim());
    if (!keyConfigured) {
      res.status(503).json({
        ok: false,
        provider: validated.value.provider,
        errorCode: "KEY_NOT_CONFIGURED",
        error:
          validated.value.provider === "deepseek"
            ? "服务端尚未配置 DEEPSEEK_API_KEY，请在服务端环境变量或 AI Studio Secrets 中配置后重试。"
            : "服务端尚未配置 GEMINI_API_KEY，请在服务端环境变量或 AI Studio Secrets 中配置后重试。",
        quota: evalQuotaGuard.getStatus(),
      });
      return;
    }

    const quotaCheck = evalQuotaGuard.tryConsume();
    if (!quotaCheck.ok) {
      res.status(quotaCheck.statusCode).json({
        ok: false,
        provider: validated.value.provider,
        errorCode: quotaCheck.errorCode,
        error: quotaCheck.error,
        quota: quotaCheck.status,
      });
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
        requestedModel: result.requestedModel,
        actualModel: result.actualModel,
        actualModelKnown: isActualModelKnown(result.actualModel),
        model: result.model,
        durationMs: Date.now() - startedAt,
        rawText: result.rawText,
        usage: result.usage,
        quota: evalQuotaGuard.getStatus(),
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
        quota: evalQuotaGuard.getStatus(),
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

const isMainModule =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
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
}
