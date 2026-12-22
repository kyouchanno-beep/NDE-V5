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
const IS_CLOUD_RUNTIME = Boolean(
  process.env.K_SERVICE ||
    process.env.CLOUD_RUN_TIMEOUT_SECONDS ||
    process.env.NDE_WORKBENCH_REMOTE === "true"
);
const BIND_HOST =
  (process.env.HOST || "").trim() ||
  (process.argv.includes("--remote") || IS_CLOUD_RUNTIME ? "0.0.0.0" : "127.0.0.1");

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

type EvalBackendModules = {
  configStore: typeof import("./eval/config-store.ts");
  historyStore: typeof import("./eval/history-store.ts");
  batchEngine: typeof import("./eval/batch-engine.ts");
  singleBrain: typeof import("./eval/single-brain.ts");
  batch0Runner: typeof import("./eval/batch0-runner.ts");
  phase2Exp0: typeof import("./eval/phase2-exp0.ts");
  phase2Exp1Exp2: typeof import("./eval/phase2-exp1-exp2.ts");
  v534ProsePilot: typeof import("./eval/v534-prose-pilot-runner.ts");
  cuProto: typeof import("./eval/character-understanding-proto.ts");
};

let evalBackendPromise: Promise<EvalBackendModules> | null = null;

async function loadEvalBackendModules(): Promise<EvalBackendModules> {
  if (evalBackendPromise) return evalBackendPromise;
  evalBackendPromise = (async () => {
    const importAll = async (): Promise<EvalBackendModules> => {
      const [
        configStore,
        historyStore,
        batchEngine,
        singleBrain,
        batch0Runner,
        phase2Exp0,
        phase2Exp1Exp2,
        v534ProsePilot,
        cuProto,
      ] = await Promise.all([
        import("./eval/config-store.ts"),
        import("./eval/history-store.ts"),
        import("./eval/batch-engine.ts"),
        import("./eval/single-brain.ts"),
        import("./eval/batch0-runner.ts"),
        import("./eval/phase2-exp0.ts"),
        import("./eval/phase2-exp1-exp2.ts"),
        import("./eval/v534-prose-pilot-runner.ts"),
        import("./eval/character-understanding-proto.ts"),
      ]);
      return {
        configStore,
        historyStore,
        batchEngine,
        singleBrain,
        batch0Runner,
        phase2Exp0,
        phase2Exp1Exp2,
        v534ProsePilot,
        cuProto,
      };
    };
    try {
      return await importAll();
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === "ERR_MODULE_NOT_FOUND") {
        // Under plain `node server.ts`, use tsx/esm/api tsImport so extensionless imports in nde-v5/ resolve cleanly
        const tsxApi = await import("tsx/esm/api");
        if (typeof tsxApi.tsImport === "function") {
          const [
            configStore,
            historyStore,
            batchEngine,
            singleBrain,
            batch0Runner,
            phase2Exp0,
            phase2Exp1Exp2,
            v534ProsePilot,
            cuProto,
          ] = await Promise.all([
            tsxApi.tsImport("./eval/config-store.ts", import.meta.url),
            tsxApi.tsImport("./eval/history-store.ts", import.meta.url),
            tsxApi.tsImport("./eval/batch-engine.ts", import.meta.url),
            tsxApi.tsImport("./eval/single-brain.ts", import.meta.url),
            tsxApi.tsImport("./eval/batch0-runner.ts", import.meta.url),
            tsxApi.tsImport("./eval/phase2-exp0.ts", import.meta.url),
            tsxApi.tsImport("./eval/phase2-exp1-exp2.ts", import.meta.url),
            tsxApi.tsImport("./eval/v534-prose-pilot-runner.ts", import.meta.url),
            tsxApi.tsImport("./eval/character-understanding-proto.ts", import.meta.url),
          ]);
          return {
            configStore: configStore as EvalBackendModules["configStore"],
            historyStore: historyStore as EvalBackendModules["historyStore"],
            batchEngine: batchEngine as EvalBackendModules["batchEngine"],
            singleBrain: singleBrain as EvalBackendModules["singleBrain"],
            batch0Runner: batch0Runner as EvalBackendModules["batch0Runner"],
            phase2Exp0: phase2Exp0 as EvalBackendModules["phase2Exp0"],
            phase2Exp1Exp2: phase2Exp1Exp2 as EvalBackendModules["phase2Exp1Exp2"],
            v534ProsePilot: v534ProsePilot as EvalBackendModules["v534ProsePilot"],
            cuProto: cuProto as EvalBackendModules["cuProto"],
          };
        }
      }
      evalBackendPromise = null;
      throw err;
    }
  })();
  return evalBackendPromise;
}

const VALID_ROLES = new Set(["sync", "brain", "prose", "judge"]);
const VALID_PRESETS = new Set(["quick", "full", "retest", "offline_only"]);
const VALID_CACHE_POLICIES = new Set([
  "reuse_all",
  "retest_resample_failed",
  "force_resample",
]);
const SAFE_RUN_ID_RE = /^[A-Za-z0-9_-]{4,80}$/;

function isLocalHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return true;
  const hostOnly = hostHeader.split(":")[0].trim().toLowerCase().replace(/^\[|\]$/g, "");
  return hostOnly === "localhost" || hostOnly === "127.0.0.1" || hostOnly === "::1";
}

function requireEvalAccess(req: Request, res: Response): boolean {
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
    return false;
  }
  return true;
}

export async function createApp(options?: { rootDir?: string; disableVite?: boolean }) {
  const app = express();
  // Keep rootDir undefined by default so config/runs physically isolate outside project root (~/.nde-eval-workbench/<hash>)
  const rootDir = options?.rootDir;
  app.disable("x-powered-by");
  app.use((req: Request, res: Response, next) => {
    let decodedPath = req.path || "/";
    try {
      decodedPath = decodeURIComponent(decodedPath);
    } catch {
      // malformed encoding
    }
    if (/(?:^|\/)(\.eval-local|\.env(?:\.[^/]+)?|\.git)(?:\/|$)/i.test(decodedPath)) {
      res.status(403).json({ ok: false, error: "禁止访问本机敏感配置文件或目录。" });
      return;
    }
    next();
  });
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/eval/status", async (_req: Request, res: Response) => {
    let codeVersion: import("./eval/config-store.ts").WorkbenchCodeVersion | undefined;
    try {
      const { configStore } = await loadEvalBackendModules();
      codeVersion = configStore.getWorkbenchCodeVersion(process.cwd());
    } catch {
      // Non-fatal: status endpoint still responds reliably
    }
    res.json({
      app: "nde-workbench",
      deepseekConfigured: Boolean((process.env.DEEPSEEK_API_KEY || "").trim()),
      geminiConfigured: Boolean((process.env.GEMINI_API_KEY || "").trim()),
      defaultDeepseekModel: DEFAULT_DEEPSEEK_MODEL,
      defaultGeminiModel: DEFAULT_GEMINI_MODEL,
      accessTokenRequired: Boolean((process.env.NDE_EVAL_ACCESS_TOKEN || "").trim()),
      quota: evalQuotaGuard.getStatus(),
      ...(codeVersion ? { codeVersion } : {}),
    });
  });

  app.get("/api/eval/config", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { configStore } = await loadEvalBackendModules();
      const cfg = configStore.loadEvalConfig(rootDir);
      const codeVersion = configStore.getWorkbenchCodeVersion(process.cwd());
      const host =
        (typeof req.headers["x-forwarded-host"] === "string" && req.headers["x-forwarded-host"]) ||
        (typeof req.headers.host === "string" && req.headers.host) ||
        `localhost:${PORT}`;
      res.json({
        ok: true,
        config: configStore.toPublicEvalConfig(cfg, rootDir),
        serverRuntime: {
          isLocalRequest: isLocalHostHeader(host),
          port: PORT,
          host,
          bindHost: BIND_HOST,
          accessTokenRequired: Boolean((process.env.NDE_EVAL_ACCESS_TOKEN || "").trim()),
          codeVersion,
          evalDataDirDisplay: configStore.formatEvalConfigDisplayPath(rootDir),
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取本机评测配置失败。",
      });
    }
  });

  app.put("/api/eval/config", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { configStore } = await loadEvalBackendModules();
      const body =
        req.body && typeof req.body === "object"
          ? (req.body as import("./eval/config-store.ts").EvalWorkbenchConfigPatch)
          : {};
      const saved = configStore.saveEvalConfig(body, rootDir);
      if (!saved.ok) {
        res.status(400).json({ ok: false, error: saved.error });
        return;
      }
      res.json({
        ok: true,
        config: configStore.toPublicEvalConfig(saved.config, rootDir),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "保存本机评测配置失败。",
      });
    }
  });

  const resolveRoleForLiveProbe = (
    configStore: EvalBackendModules["configStore"],
    role: import("./eval/config-store.ts").EvalRoleKey,
    override?: import("./eval/config-store.ts").EvalRolePatch
  ) => {
    const cfg = configStore.loadEvalConfig(rootDir);
    const wantsReuseBrain =
      (role === "prose" || role === "judge") &&
      (typeof override?.reuseBrain === "boolean"
        ? override.reuseBrain
        : role === "prose"
          ? cfg.prose.reuseBrain
          : cfg.judge.reuseBrain);

    const base = wantsReuseBrain
      ? { ...cfg.brain }
      : role === "sync"
        ? { ...cfg.sync }
        : role === "brain"
          ? { ...cfg.brain }
          : role === "prose"
            ? { ...cfg.prose }
            : { ...cfg.judge };

    if (!override || typeof override !== "object") {
      return { cfg, effective: base };
    }
    let nextKey = base.apiKey;
    if (override.clearApiKey === true) {
      nextKey = "";
    } else if (
      typeof override.apiKey === "string" &&
      override.apiKey.trim().length > 0 &&
      override.apiKey !== configStore.KEEP_STORED_KEY_SENTINEL
    ) {
      nextKey = override.apiKey.trim();
    }
    const effective = {
      ...base,
      provider:
        override.provider === "openai" ||
        override.provider === "gemini" ||
        override.provider === "anthropic"
          ? override.provider
          : base.provider,
      baseUrl:
        typeof override.baseUrl === "string" && !wantsReuseBrain
          ? override.baseUrl.trim().replace(/\/+$/, "")
          : base.baseUrl,
      apiKey: wantsReuseBrain ? cfg.brain.apiKey : nextKey,
      model:
        typeof override.model === "string" && !wantsReuseBrain
          ? override.model.trim()
          : base.model,
      temperature:
        typeof override.temperature === "number" && Number.isFinite(override.temperature)
          ? Math.max(0, Math.min(2, override.temperature))
          : base.temperature,
      maxTokens:
        typeof override.maxTokens === "number" && Number.isFinite(override.maxTokens)
          ? Math.max(0, Math.min(200_000, Math.round(override.maxTokens)))
          : base.maxTokens,
      useArmor: typeof override.useArmor === "boolean" ? override.useArmor : base.useArmor,
      allowAuthlessLocal:
        typeof override.allowAuthlessLocal === "boolean" && !wantsReuseBrain
          ? override.allowAuthlessLocal
          : base.allowAuthlessLocal,
      timeoutMs:
        typeof override.timeoutMs === "number" && Number.isFinite(override.timeoutMs)
          ? Math.max(5_000, Math.min(300_000, Math.round(override.timeoutMs)))
          : base.timeoutMs,
    };
    return { cfg, effective };
  };

  app.post("/api/eval/models", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const role = typeof req.body?.role === "string" ? req.body.role : "";
      if (!VALID_ROLES.has(role)) {
        res.status(400).json({ ok: false, models: [], error: "无效的模型职责参数。" });
        return;
      }
      const { configStore } = await loadEvalBackendModules();
      const { effective } = resolveRoleForLiveProbe(
        configStore,
        role as import("./eval/config-store.ts").EvalRoleKey,
        req.body?.override
      );
      const result = await configStore.fetchRoleModelList(effective);
      res.status(result.ok ? 200 : 502).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        models: [],
        error: err instanceof Error ? err.message : "获取模型列表失败。",
      });
    }
  });

  app.post("/api/eval/test-connection", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const role = typeof req.body?.role === "string" ? req.body.role : "";
      if (!VALID_ROLES.has(role)) {
        res.status(400).json({ ok: false, error: "无效的模型职责参数。" });
        return;
      }
      const { configStore } = await loadEvalBackendModules();
      const { effective } = resolveRoleForLiveProbe(
        configStore,
        role as import("./eval/config-store.ts").EvalRoleKey,
        req.body?.override
      );
      const result = await configStore.testRoleModelConnection(effective);
      res.status(result.ok ? 200 : 502).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "测试模型连接失败。",
      });
    }
  });

  app.post("/api/eval/plan", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const preset = typeof req.body?.preset === "string" ? req.body.preset : "quick";
      if (!VALID_PRESETS.has(preset)) {
        res.status(400).json({ ok: false, error: "无效的评测档位参数。" });
        return;
      }
      const { configStore, batchEngine } = await loadEvalBackendModules();
      const cfg = configStore.loadEvalConfig(rootDir);
      const rawCachePolicy =
        typeof req.body?.cachePolicy === "string" && VALID_CACHE_POLICIES.has(req.body.cachePolicy)
          ? (req.body.cachePolicy as import("./eval/history-store.ts").EvalCachePolicy)
          : undefined;
      const plan = batchEngine.estimateBatchPlan(
        {
          preset: preset as import("./eval/batch-engine.ts").EvalRunPreset,
          includeHoldout: Boolean(req.body?.includeHoldout),
          useCache: typeof req.body?.useCache === "boolean" ? req.body.useCache : undefined,
          cachePolicy: rawCachePolicy,
          enableLiteraryJudge: Boolean(req.body?.enableLiteraryJudge),
          retestSourceRunId:
            typeof req.body?.retestSourceRunId === "string"
              ? req.body.retestSourceRunId
              : undefined,
          maxCalls:
            typeof req.body?.maxCalls === "number" ? req.body.maxCalls : undefined,
          maxBudgetUsd:
            typeof req.body?.maxBudgetUsd === "number" ? req.body.maxBudgetUsd : undefined,
          delayMsBetweenCalls:
            typeof req.body?.delayMsBetweenCalls === "number"
              ? req.body.delayMsBetweenCalls
              : undefined,
        },
        cfg,
        rootDir
      );
      // Omit raw task internals in estimate response to keep payload lean
      const { tasks: _tasks, ...estimatePublic } = plan;
      res.json({ ok: true, estimate: estimatePublic });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "计算运行预估失败。",
      });
    }
  });

  app.post("/api/eval/runs/start", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const preset = typeof req.body?.preset === "string" ? req.body.preset : "quick";
      if (!VALID_PRESETS.has(preset)) {
        res.status(400).json({ ok: false, error: "无效的评测档位参数。" });
        return;
      }
      const { batchEngine } = await loadEvalBackendModules();
      const activeIds = batchEngine.getActiveRunIds();
      if (activeIds.length > 0) {
        res.status(409).json({
          ok: false,
          errorCode: "RUN_ALREADY_ACTIVE",
          activeRunId: activeIds[0],
          error: "当前已有正在运行的批量评测，请等待完成或先点击停止。",
        });
        return;
      }
      const rawCachePolicy =
        typeof req.body?.cachePolicy === "string" && VALID_CACHE_POLICIES.has(req.body.cachePolicy)
          ? (req.body.cachePolicy as import("./eval/history-store.ts").EvalCachePolicy)
          : undefined;
      const run = batchEngine.startBatchRunAsync({
        request: {
          preset: preset as import("./eval/batch-engine.ts").EvalRunPreset,
          includeHoldout: Boolean(req.body?.includeHoldout),
          useCache: typeof req.body?.useCache === "boolean" ? req.body.useCache : undefined,
          cachePolicy: rawCachePolicy,
          enableLiteraryJudge: Boolean(req.body?.enableLiteraryJudge),
          retestSourceRunId:
            typeof req.body?.retestSourceRunId === "string"
              ? req.body.retestSourceRunId
              : undefined,
          maxCalls:
            typeof req.body?.maxCalls === "number" ? req.body.maxCalls : undefined,
          maxBudgetUsd:
            typeof req.body?.maxBudgetUsd === "number" ? req.body.maxBudgetUsd : undefined,
          delayMsBetweenCalls:
            typeof req.body?.delayMsBetweenCalls === "number"
              ? req.body.delayMsBetweenCalls
              : undefined,
        },
        rootDir,
        mode: "new",
      });
      res.json({ ok: true, run });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "启动批量评测失败。",
      });
    }
  });

  app.get("/api/eval/runs", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { historyStore, batchEngine } = await loadEvalBackendModules();
      const runs = historyStore.listEvalRuns(rootDir);
      const latestBaseline = runs.find((r) => r.isBaseline);
      res.json({
        ok: true,
        runs,
        activeRunIds: batchEngine.getActiveRunIds(),
        latestBaselineId: latestBaseline?.runId || null,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取历史评测列表失败。",
      });
    }
  });

  app.get("/api/eval/runs/:runId", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的评测编号。" });
      return;
    }
    try {
      const { historyStore, batchEngine } = await loadEvalBackendModules();
      const run =
        batchEngine.getActiveRunSnapshot(runId) ||
        historyStore.loadEvalRunRecord(runId, rootDir);
      if (!run) {
        res.status(404).json({ ok: false, error: "未找到指定的评测记录。" });
        return;
      }
      const prevRun = historyStore.findPreviousRun(run.runId, rootDir);
      const baseRun = historyStore.findLatestBaselineRun(run.runId, rootDir);
      const compareWith =
        typeof req.query.compareWith === "string" && SAFE_RUN_ID_RE.test(req.query.compareWith)
          ? historyStore.loadEvalRunRecord(req.query.compareWith, rootDir)
          : null;

      res.json({
        ok: true,
        run,
        comparisons: {
          previous: prevRun
            ? historyStore.compareEvalRuns(run, prevRun, `上一轮 (${prevRun.runId})`)
            : null,
          baseline: baseRun
            ? historyStore.compareEvalRuns(
                run,
                baseRun,
                baseRun.baselineLabel || `稳定基线 (${baseRun.runId})`
              )
            : null,
          custom:
            compareWith && compareWith.runId !== run.runId
              ? historyStore.compareEvalRuns(
                  run,
                  compareWith,
                  compareWith.isBaseline
                    ? compareWith.baselineLabel || `基线 (${compareWith.runId})`
                    : `历史轮次 (${compareWith.runId})`
                )
              : null,
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取评测详情失败。",
      });
    }
  });

  app.post("/api/eval/runs/:runId/stop", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的评测编号。" });
      return;
    }
    try {
      const { batchEngine } = await loadEvalBackendModules();
      const stopped = batchEngine.stopBatchRun(runId);
      res.json({ ok: true, stopped });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "停止任务失败。",
      });
    }
  });

  const handleContinueRun = async (
    req: Request,
    res: Response,
    mode: "resume" | "retry_failed"
  ) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的评测编号。" });
      return;
    }
    try {
      const { historyStore, batchEngine } = await loadEvalBackendModules();
      const activeIds = batchEngine.getActiveRunIds();
      if (activeIds.length > 0) {
        res.status(409).json({
          ok: false,
          errorCode: "RUN_ALREADY_ACTIVE",
          activeRunId: activeIds[0],
          error: "当前已有正在运行的批量评测，请等待完成或先点击停止。",
        });
        return;
      }
      const existing = historyStore.loadEvalRunRecord(runId, rootDir);
      if (!existing) {
        res.status(404).json({ ok: false, error: "未找到指定的评测记录。" });
        return;
      }
      const rawCachePolicy =
        typeof req.body?.cachePolicy === "string" && VALID_CACHE_POLICIES.has(req.body.cachePolicy)
          ? (req.body.cachePolicy as import("./eval/history-store.ts").EvalCachePolicy)
          : mode === "retry_failed"
            ? "retest_resample_failed"
            : existing.cachePolicy;
      const addCallsBudget =
        typeof req.body?.addCallsBudget === "number" &&
        Number.isFinite(req.body.addCallsBudget) &&
        req.body.addCallsBudget > 0
          ? Math.round(req.body.addCallsBudget)
          : undefined;
      const addUsdBudget =
        typeof req.body?.addUsdBudget === "number" &&
        Number.isFinite(req.body.addUsdBudget) &&
        req.body.addUsdBudget > 0
          ? req.body.addUsdBudget
          : undefined;
      const run = batchEngine.startBatchRunAsync({
        request: {
          preset: existing.preset,
          includeHoldout: existing.includeHoldout,
          useCache: typeof req.body?.useCache === "boolean" ? req.body.useCache : undefined,
          cachePolicy: rawCachePolicy,
          enableLiteraryJudge: existing.enableLiteraryJudge,
          retestSourceRunId: existing.retestSourceRunId,
          maxCalls:
            typeof req.body?.maxCalls === "number" ? req.body.maxCalls : undefined,
          maxBudgetUsd:
            typeof req.body?.maxBudgetUsd === "number" ? req.body.maxBudgetUsd : undefined,
          addCallsBudget,
          addUsdBudget,
          delayMsBetweenCalls: existing.budgetLimits.delayMsBetweenCalls,
        },
        existingRunToContinue: existing,
        mode,
        rootDir,
      });
      res.json({ ok: true, run });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "续跑或重试失败。",
      });
    }
  };

  app.post("/api/eval/runs/:runId/resume", (req: Request, res: Response) =>
    handleContinueRun(req, res, "resume")
  );

  app.post("/api/eval/runs/:runId/retry", (req: Request, res: Response) =>
    handleContinueRun(req, res, "retry_failed")
  );

  app.post("/api/eval/runs/:runId/baseline", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的评测编号。" });
      return;
    }
    try {
      const { historyStore } = await loadEvalBackendModules();
      const isBaseline = req.body?.isBaseline !== false;
      const baselineLabel =
        typeof req.body?.baselineLabel === "string"
          ? req.body.baselineLabel.slice(0, 60)
          : undefined;
      const result = historyStore.pinRunAsBaseline(
        runId,
        { isBaseline, baselineLabel },
        rootDir
      );
      if (!result.ok) {
        res.status(result.notFound ? 404 : 400).json({ ok: false, error: result.error });
        return;
      }
      res.json({ ok: true, run: result.run });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "更新稳定基线失败。",
      });
    }
  });

  app.get("/api/eval/runs/:runId/report", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的评测编号。" });
      return;
    }
    try {
      const kind = req.query.kind === "developer" ? "developer" : "author";
      const { configStore, historyStore, batchEngine } = await loadEvalBackendModules();
      const run =
        batchEngine.getActiveRunSnapshot(runId) ||
        historyStore.loadEvalRunRecord(runId, rootDir);
      if (!run) {
        res.status(404).json({ ok: false, error: "未找到指定的评测记录。" });
        return;
      }
      const cfg = configStore.loadEvalConfig(rootDir);
      const secrets = configStore.collectConfigSecrets(cfg);
      const prevRun = historyStore.findPreviousRun(run.runId, rootDir);
      const baseRun = historyStore.findLatestBaselineRun(run.runId, rootDir);
      const comparisons = {
        previous: prevRun
          ? historyStore.compareEvalRuns(run, prevRun, `上一轮 (${prevRun.runId})`)
          : null,
        baseline: baseRun
          ? historyStore.compareEvalRuns(
              run,
              baseRun,
              baseRun.baselineLabel || `稳定基线 (${baseRun.runId})`
            )
          : null,
      };
      const markdown =
        kind === "developer"
          ? historyStore.renderDeveloperDiagnosticMarkdown(run, comparisons, secrets)
          : historyStore.renderAuthorSummaryMarkdown(run, comparisons, secrets);
      const filename =
        kind === "developer"
          ? `nde-eval-dev-diagnostic-${run.runId}.md`
          : `nde-eval-author-summary-${run.runId}.md`;
      res.json({ ok: true, filename, markdown });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "导出评测报告失败。",
      });
    }
  });

  // -------------------------------------------------------------------------
  // Daily Official Single-Call Brain Simulation & Local Snapshot Store
  // -------------------------------------------------------------------------

  app.get("/api/eval/single-brain/sources", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { singleBrain } = await loadEvalBackendModules();
      const sources = singleBrain.listDailyBrainSources(rootDir);
      res.json({ ok: true, sources });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取单次模拟案例列表失败。",
      });
    }
  });

  app.post("/api/eval/snapshots/import", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { singleBrain } = await loadEvalBackendModules();
      const payload =
        req.body && typeof req.body === "object" && "snapshot" in req.body
          ? (req.body as { snapshot: unknown }).snapshot
          : req.body;
      const imported = singleBrain.importSnapshotJson(payload, rootDir);
      if (!imported.ok) {
        res.status(400).json({ ok: false, error: imported.error });
        return;
      }
      res.json({ ok: true, snapshot: imported.snapshot });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "导入评测快照失败。",
      });
    }
  });

  app.delete("/api/eval/snapshots/:snapshotId", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const snapshotId = String(req.params.snapshotId || "");
    if (!SAFE_RUN_ID_RE.test(snapshotId)) {
      res.status(400).json({ ok: false, error: "无效的快照编号。" });
      return;
    }
    try {
      const { singleBrain } = await loadEvalBackendModules();
      const deleted = singleBrain.deleteImportedSnapshot(snapshotId, rootDir);
      res.json({ ok: true, deleted });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "删除本机快照失败。",
      });
    }
  });

  app.post("/api/eval/single-brain/preview-prompt", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const sourceKind =
        req.body?.sourceKind === "imported_snapshot" ? "imported_snapshot" : "builtin_daily";
      const sourceId = typeof req.body?.sourceId === "string" ? req.body.sourceId.trim() : "";
      if (!sourceId) {
        res.status(400).json({ ok: false, error: "请选择要预览的快照或日常案例。" });
        return;
      }
      const modeOverride =
        req.body?.modeOverride === "init" || req.body?.modeOverride === "tick"
          ? req.body.modeOverride
          : undefined;
      const wakeReasonOverride =
        typeof req.body?.wakeReasonOverride === "string" && req.body.wakeReasonOverride.trim()
          ? req.body.wakeReasonOverride.trim().slice(0, 240)
          : undefined;
      const { singleBrain } = await loadEvalBackendModules();
      const promptVariant = singleBrain.sanitizeSingleBrainPromptVariant(req.body?.promptVariant);
      const result = singleBrain.buildSingleBrainPromptPreview({
        sourceKind,
        sourceId,
        modeOverride,
        wakeReasonOverride,
        promptVariant,
        rootDir,
      });
      if (!result.ok) {
        res.status(400).json({ ok: false, error: result.error });
        return;
      }
      res.json({ ok: true, preview: result.preview });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "预览 Brain Prompt 失败。",
      });
    }
  });

  app.post("/api/eval/single-brain/run", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const sourceKind =
        req.body?.sourceKind === "imported_snapshot" ? "imported_snapshot" : "builtin_daily";
      const sourceId = typeof req.body?.sourceId === "string" ? req.body.sourceId.trim() : "";
      if (!sourceId) {
        res.status(400).json({ ok: false, error: "请选择要模拟的快照或日常案例。" });
        return;
      }
      const modeOverride =
        req.body?.modeOverride === "init" || req.body?.modeOverride === "tick"
          ? req.body.modeOverride
          : undefined;
      const wakeReasonOverride =
        typeof req.body?.wakeReasonOverride === "string" && req.body.wakeReasonOverride.trim()
          ? req.body.wakeReasonOverride.trim().slice(0, 240)
          : undefined;
      const { singleBrain } = await loadEvalBackendModules();
      const promptVariant = singleBrain.sanitizeSingleBrainPromptVariant(req.body?.promptVariant);
      const result = await singleBrain.runSingleBrainSimulation({
        sourceKind,
        sourceId,
        modeOverride,
        wakeReasonOverride,
        promptVariant,
        rootDir,
      });
      if (!result.ok) {
        res.status(400).json({ ok: false, error: result.error });
        return;
      }
      res.json({ ok: true, record: result.record });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "执行单次 Brain 模拟失败。",
      });
    }
  });

  app.get("/api/eval/single-brain/runs", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { singleBrain } = await loadEvalBackendModules();
      const runs = singleBrain.listSingleBrainRuns(rootDir);
      res.json({ ok: true, runs });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取单次模拟历史失败。",
      });
    }
  });

  app.get("/api/eval/single-brain/runs/:runId", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的单次模拟记录编号。" });
      return;
    }
    try {
      const { singleBrain } = await loadEvalBackendModules();
      const record = singleBrain.loadSingleBrainRun(runId, rootDir);
      if (!record) {
        res.status(404).json({ ok: false, error: "未找到指定的单次模拟记录。" });
        return;
      }
      res.json({ ok: true, record });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取单次模拟详情失败。",
      });
    }
  });

  app.post("/api/eval/single-brain/runs/:runId/preview-d0", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的单次模拟记录编号。" });
      return;
    }
    try {
      const { singleBrain } = await loadEvalBackendModules();
      const record = singleBrain.loadSingleBrainRun(runId, rootDir);
      if (!record) {
        res.status(404).json({ ok: false, error: "未找到指定的单次模拟记录。" });
        return;
      }
      if (!record.stateAfter || record.commitStatus !== "committed") {
        res.status(400).json({
          ok: false,
          error: "该次单次 Brain 模拟未成功落盘，无法基于合并状态进行玩家输入 @D0 分支预览。",
        });
        return;
      }
      if (
        req.body?.playerInput !== undefined &&
        req.body?.playerInput !== null &&
        typeof req.body.playerInput !== "string"
      ) {
        res.status(400).json({ ok: false, error: "playerInput 必须为字符串。" });
        return;
      }
      const playerInput = typeof req.body?.playerInput === "string" ? req.body.playerInput : "";
      const preview = singleBrain.previewD0BranchFromMergedState(
        record.stateAfter,
        record.effectiveOptions,
        playerInput,
        playerInput.trim() ? "player_input_branch" : "default_post_merge"
      );
      res.json({ ok: true, preview });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "编译 @D0 玩家分支预览失败。",
      });
    }
  });

  app.post("/api/eval/single-brain/runs/:runId/report", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的单次模拟记录编号。" });
      return;
    }
    try {
      const { configStore, singleBrain } = await loadEvalBackendModules();
      const record = singleBrain.loadSingleBrainRun(runId, rootDir);
      if (!record) {
        res.status(404).json({ ok: false, error: "未找到指定的单次模拟记录。" });
        return;
      }
      const privacyMode =
        req.body?.privacyMode === "full_story" ? "full_story" : "compact_redacted";
      const branchPreviews = Array.isArray(req.body?.branchPreviews)
        ? (req.body.branchPreviews as import("./eval/single-brain.ts").SingleBrainD0Preview[])
        : [];
      const cfg = configStore.loadEvalConfig(rootDir);
      const secrets = configStore.collectConfigSecrets(cfg);
      const markdown = singleBrain.renderSingleBrainReportMarkdown(record, {
        privacyMode,
        branchPreviews,
        knownSecrets: secrets,
      });
      const suffix = privacyMode === "full_story" ? "full" : "compact";
      const filename = `nde-single-brain-${record.runId}-${suffix}.md`;
      res.json({ ok: true, filename, markdown });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "导出单次 Brain 模拟报告失败。",
      });
    }
  });

  // -------------------------------------------------------------------------
  // V5.3.4 Production-Side Character Understanding Minimal Prototype Routes
  // (Route B · Isolated Eval-Only; 0-Call Offline Replay + Strict 1-Call Live)
  // -------------------------------------------------------------------------

  const VALID_CU_SOURCE_KINDS = new Set(["builtin_daily", "imported_snapshot", "r04_real_archive"]);

  app.get("/api/eval/cu-proto/sources", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { cuProto } = await loadEvalBackendModules();
      const sources = cuProto.listCuProtoCatalogSources(rootDir);
      res.json({ ok: true, sources });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "加载人物理解原型数据源失败。",
      });
    }
  });

  app.post("/api/eval/cu-proto/prompt-diff", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const sourceKind = String(req.body?.sourceKind || "");
      const sourceId = String(req.body?.sourceId || "").trim();
      if (!VALID_CU_SOURCE_KINDS.has(sourceKind) || !sourceId) {
        res.status(400).json({ ok: false, error: "无效的 sourceKind 或 sourceId。" });
        return;
      }
      const modeOverride =
        req.body?.modeOverride === "init" || req.body?.modeOverride === "tick"
          ? req.body.modeOverride
          : undefined;
      const wakeReasonOverride =
        typeof req.body?.wakeReasonOverride === "string"
          ? req.body.wakeReasonOverride.slice(0, 240)
          : undefined;
      const { cuProto } = await loadEvalBackendModules();
      const out = cuProto.inspectCuProtoPromptDiff({
        sourceKind: sourceKind as "builtin_daily" | "imported_snapshot" | "r04_real_archive",
        sourceId,
        modeOverride,
        wakeReasonOverride,
        rootDir,
      });
      if (!out.ok) {
        res.status(400).json({ ok: false, error: out.error });
        return;
      }
      res.json(out);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "计算 Prompt 差异失败。",
      });
    }
  });

  app.post("/api/eval/cu-proto/offline-replay", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const sourceKind = String(req.body?.sourceKind || "");
      const sourceId = String(req.body?.sourceId || "").trim();
      if (!VALID_CU_SOURCE_KINDS.has(sourceKind) || !sourceId) {
        res.status(400).json({ ok: false, error: "无效的 sourceKind 或 sourceId。" });
        return;
      }
      const modeOverride =
        req.body?.modeOverride === "init" || req.body?.modeOverride === "tick"
          ? req.body.modeOverride
          : undefined;
      const wakeReasonOverride =
        typeof req.body?.wakeReasonOverride === "string"
          ? req.body.wakeReasonOverride.slice(0, 240)
          : undefined;
      const customRawText =
        typeof req.body?.customRawText === "string" ? req.body.customRawText : undefined;

      const { cuProto } = await loadEvalBackendModules();
      const out = cuProto.runCuProtoOfflineReplay({
        sourceKind: sourceKind as "builtin_daily" | "imported_snapshot" | "r04_real_archive",
        sourceId,
        modeOverride,
        wakeReasonOverride,
        customRawText,
        rootDir,
      });
      if (!out.ok) {
        res.status(400).json({ ok: false, error: out.error });
        return;
      }
      res.json({ ok: true, record: out.record });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "离线原型回放失败。",
      });
    }
  });

  app.post("/api/eval/cu-proto/live-run", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const sourceKind = String(req.body?.sourceKind || "");
      const sourceId = String(req.body?.sourceId || "").trim();
      if (!VALID_CU_SOURCE_KINDS.has(sourceKind) || !sourceId) {
        res.status(400).json({ ok: false, error: "无效的 sourceKind 或 sourceId。" });
        return;
      }
      const modeOverride =
        req.body?.modeOverride === "init" || req.body?.modeOverride === "tick"
          ? req.body.modeOverride
          : undefined;
      const wakeReasonOverride =
        typeof req.body?.wakeReasonOverride === "string"
          ? req.body.wakeReasonOverride.slice(0, 240)
          : undefined;

      const { cuProto } = await loadEvalBackendModules();
      const out = await cuProto.runCuProtoSingleLiveSimulation({
        sourceKind: sourceKind as "builtin_daily" | "imported_snapshot" | "r04_real_archive",
        sourceId,
        modeOverride,
        wakeReasonOverride,
        rootDir,
      });
      if (!out.ok) {
        res.status(400).json({ ok: false, error: out.error });
        return;
      }
      res.json({ ok: true, record: out.record });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "人物理解原型单次模拟失败。",
      });
    }
  });

  app.get("/api/eval/cu-proto/runs", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { cuProto } = await loadEvalBackendModules();
      res.json({ ok: true, runs: cuProto.listCuProtoRuns(rootDir) });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取人物理解原型历史列表失败。",
      });
    }
  });

  app.get("/api/eval/cu-proto/runs/:runId", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的记录编号。" });
      return;
    }
    try {
      const { cuProto } = await loadEvalBackendModules();
      const record = cuProto.loadCuProtoRun(runId, rootDir);
      if (!record) {
        res.status(404).json({ ok: false, error: "未找到指定的原型记录。" });
        return;
      }
      res.json({ ok: true, record });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取原型记录详情失败。",
      });
    }
  });

  app.post("/api/eval/cu-proto/runs/:runId/preview-branch", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的记录编号。" });
      return;
    }
    if (
      req.body?.playerInput !== undefined &&
      req.body?.playerInput !== null &&
      typeof req.body.playerInput !== "string"
    ) {
      res.status(400).json({ ok: false, error: "playerInput 必须为字符串。" });
      return;
    }
    try {
      const { cuProto } = await loadEvalBackendModules();
      const record = cuProto.loadCuProtoRun(runId, rootDir);
      if (!record) {
        res.status(404).json({ ok: false, error: "未找到指定的原型记录。" });
        return;
      }
      const stageOverrideRaw = req.body?.stageModeOverride;
      const stageModeOverride =
        stageOverrideRaw === "auto" ||
        stageOverrideRaw === "climax_blank" ||
        stageOverrideRaw === "decelerate_a" ||
        stageOverrideRaw === "decelerate_c"
          ? stageOverrideRaw
          : undefined;
      const mutedSubjects = Array.isArray(req.body?.mutedSubjects)
        ? req.body.mutedSubjects.filter((s: unknown): s is string => typeof s === "string")
        : undefined;
      const nonSpoilerGuardPolicy =
        req.body?.nonSpoilerGuardPolicy === "ablation_suppress_guard"
          ? "ablation_suppress_guard"
          : "coexist_auditable";
      const out = cuProto.previewCuProtoCustomBranch({
        record,
        branchLabel:
          typeof req.body?.branchLabel === "string" ? req.body.branchLabel.slice(0, 80) : undefined,
        playerInput: typeof req.body?.playerInput === "string" ? req.body.playerInput : "",
        staleOnstageDirection:
          typeof req.body?.staleOnstageDirection === "boolean"
            ? req.body.staleOnstageDirection
            : undefined,
        stageModeOverride,
        playerWithdrawing:
          typeof req.body?.playerWithdrawing === "boolean" ? req.body.playerWithdrawing : undefined,
        mutedSubjects,
        nonSpoilerGuardPolicy,
      });
      if (!out.ok) {
        res.status(400).json({ ok: false, error: out.error });
        return;
      }
      res.json({ ok: true, comparison: out.comparison });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "离线分支对比编译失败。",
      });
    }
  });

  // -------------------------------------------------------------------------
  // Batch 0 Minimal Controlled Experiment Workbench Routes (Isolated)
  // -------------------------------------------------------------------------

  const VALID_BATCH0_PROSE_PACKS = new Set([
    "prose_pivot_12",
    "prose_followup_12",
    "prose_full_24",
  ]);
  const VALID_BATCH0_PLAN_PACKS = new Set([
    "prose_pivot_12",
    "prose_followup_12",
    "prose_full_24",
    "sync_replay",
    "small_pizza_step",
  ]);
  const VALID_BATCH0_CACHE_POLICIES = new Set(["reuse_cached_ok", "force_resample"]);

  app.get("/api/eval/batch0/catalog", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { batch0Runner } = await loadEvalBackendModules();
      const catalog = batch0Runner.getBatch0Catalog(rootDir);
      const runs = batch0Runner.listBatch0Runs(rootDir);
      const activeRunIds = batch0Runner.getActiveBatch0RunIds();
      const pizzaSessions = batch0Runner.listSmallPizzaSessions(rootDir);
      res.json({ ok: true, catalog, runs, activeRunIds, pizzaSessions });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取 Batch 0 实验目录失败。",
      });
    }
  });

  app.get("/api/eval/batch0/baseline", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { batch0Runner } = await loadEvalBackendModules();
      const result = batch0Runner.getBatch0FrozenBaseline();
      res.json({
        ok: true,
        source: result.source,
        filename: `batch0-frozen-baseline-${result.manifest.baselineHash}.json`,
        mimeType: "application/json;charset=utf-8",
        manifest: result.manifest,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "导出 Batch 0 冻结基线失败。",
      });
    }
  });

  app.post("/api/eval/batch0/preflight", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const pack = typeof req.body?.pack === "string" ? req.body.pack : "prose_pivot_12";
      if (!VALID_BATCH0_PLAN_PACKS.has(pack)) {
        res.status(400).json({ ok: false, error: "无效的 Batch 0 实验包参数。" });
        return;
      }
      const cachePolicy =
        typeof req.body?.cachePolicy === "string" &&
        VALID_BATCH0_CACHE_POLICIES.has(req.body.cachePolicy)
          ? (req.body.cachePolicy as import("./eval/batch0-runner.ts").Batch0CachePolicy)
          : "reuse_cached_ok";
      const { batch0Runner } = await loadEvalBackendModules();
      const preview = batch0Runner.previewBatch0Plan({
        pack: pack as import("./eval/batch0-runner.ts").Batch0PlanPackId,
        cachePolicy,
        expectedProseModel:
          typeof req.body?.expectedProseModel === "string"
            ? req.body.expectedProseModel.trim().slice(0, 160)
            : undefined,
        expectedSyncModel:
          typeof req.body?.expectedSyncModel === "string"
            ? req.body.expectedSyncModel.trim().slice(0, 160)
            : undefined,
        confirmReuseBrain: Boolean(req.body?.confirmReuseBrain),
        maxCalls:
          typeof req.body?.maxCalls === "number" && Number.isFinite(req.body.maxCalls)
            ? req.body.maxCalls
            : undefined,
        maxBudgetUsd:
          typeof req.body?.maxBudgetUsd === "number" && Number.isFinite(req.body.maxBudgetUsd)
            ? req.body.maxBudgetUsd
            : undefined,
        onlyCellIds: Array.isArray(req.body?.onlyCellIds)
          ? req.body.onlyCellIds
              .filter((x: unknown): x is string => typeof x === "string")
              .slice(0, 48)
          : undefined,
        chainIds: Array.isArray(req.body?.chainIds)
          ? req.body.chainIds
              .filter((x: unknown): x is string => typeof x === "string")
              .slice(0, 12)
          : undefined,
        rootDir,
      });
      res.json({ ok: true, preview });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "计算 Batch 0 预检失败。",
      });
    }
  });

  app.post("/api/eval/batch0/prose/assemble", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { batch0Runner } = await loadEvalBackendModules();
      const result = batch0Runner.assembleBatch0Full24FromCache({
        blindSeed:
          typeof req.body?.blindSeed === "string"
            ? req.body.blindSeed.trim().slice(0, 32)
            : undefined,
        expectedProseModel:
          typeof req.body?.expectedProseModel === "string"
            ? req.body.expectedProseModel.trim().slice(0, 160)
            : undefined,
        rootDir,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        actualHttpDispatches: 0,
        error: err instanceof Error ? err.message : "纯本地汇总 24 单元盲评包失败。",
      });
    }
  });

  app.post("/api/eval/batch0/prose/run", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const pack = typeof req.body?.pack === "string" ? req.body.pack : "";
      if (!VALID_BATCH0_PROSE_PACKS.has(pack)) {
        res.status(400).json({
          ok: false,
          error: "请显式选择独立的正文对照包（prose_pivot_12 / prose_followup_12 / prose_full_24）。",
        });
        return;
      }
      const cachePolicy =
        typeof req.body?.cachePolicy === "string" &&
        VALID_BATCH0_CACHE_POLICIES.has(req.body.cachePolicy)
          ? (req.body.cachePolicy as import("./eval/batch0-runner.ts").Batch0CachePolicy)
          : "reuse_cached_ok";
      const { batch0Runner } = await loadEvalBackendModules();
      const activeIds = batch0Runner.getActiveBatch0RunIds();
      if (activeIds.length > 0) {
        res.status(409).json({
          ok: false,
          errorCode: "RUN_ALREADY_ACTIVE",
          activeRunId: activeIds[0],
          error: "当前已有正在运行的 Batch 0 实验，请等待完成或先点击停止。",
        });
        return;
      }
      const runParams = {
        pack: pack as import("./eval/batch0-runner.ts").Batch0ProsePackId,
        cachePolicy,
        expectedProseModel:
          typeof req.body?.expectedProseModel === "string"
            ? req.body.expectedProseModel.trim().slice(0, 160)
            : undefined,
        confirmReuseBrain: Boolean(req.body?.confirmReuseBrain),
        maxCalls:
          typeof req.body?.maxCalls === "number" && Number.isFinite(req.body.maxCalls)
            ? req.body.maxCalls
            : undefined,
        maxBudgetUsd:
          typeof req.body?.maxBudgetUsd === "number" && Number.isFinite(req.body.maxBudgetUsd)
            ? req.body.maxBudgetUsd
            : undefined,
        onlyCellIds: Array.isArray(req.body?.onlyCellIds)
          ? req.body.onlyCellIds
              .filter((x: unknown): x is string => typeof x === "string")
              .slice(0, 48)
          : undefined,
        blindSeed:
          typeof req.body?.blindSeed === "string"
            ? req.body.blindSeed.trim().slice(0, 32)
            : undefined,
        rootDir,
      };
      const run =
        req.body?.syncWait === true
          ? await batch0Runner.runBatch0ProseCompare(runParams)
          : batch0Runner.startBatch0ProseRunAsync(runParams);
      res.json({ ok: true, run });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "启动 Batch 0 四组正文对照失败。",
      });
    }
  });

  app.post("/api/eval/batch0/sync/run", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { batch0Runner } = await loadEvalBackendModules();
      const activeIds = batch0Runner.getActiveBatch0RunIds();
      if (activeIds.length > 0) {
        res.status(409).json({
          ok: false,
          errorCode: "RUN_ALREADY_ACTIVE",
          activeRunId: activeIds[0],
          error: "当前已有正在运行的 Batch 0 实验，请等待完成或先点击停止。",
        });
        return;
      }
      const runParams = {
        chainIds: Array.isArray(req.body?.chainIds)
          ? req.body.chainIds
              .filter((x: unknown): x is string => typeof x === "string")
              .slice(0, 12)
          : undefined,
        expectedSyncModel:
          typeof req.body?.expectedSyncModel === "string"
            ? req.body.expectedSyncModel.trim().slice(0, 160)
            : undefined,
        stopOnBrainWakeup: req.body?.stopOnBrainWakeup !== false,
        continueAfterWakeup: Boolean(req.body?.continueAfterWakeup),
        simulateD0Exposure: Boolean(req.body?.simulateD0Exposure),
        maxCalls:
          typeof req.body?.maxCalls === "number" && Number.isFinite(req.body.maxCalls)
            ? req.body.maxCalls
            : undefined,
        maxBudgetUsd:
          typeof req.body?.maxBudgetUsd === "number" && Number.isFinite(req.body.maxBudgetUsd)
            ? req.body.maxBudgetUsd
            : undefined,
        rootDir,
      };
      const run =
        req.body?.syncWait === true
          ? await batch0Runner.runBatch0SyncReplay(runParams)
          : batch0Runner.startBatch0SyncReplayAsync(runParams);
      res.json({ ok: true, run });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "启动 Batch 0 固定正文真 Sync 回放失败。",
      });
    }
  });

  app.get("/api/eval/batch0/runs", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { batch0Runner } = await loadEvalBackendModules();
      res.json({
        ok: true,
        runs: batch0Runner.listBatch0Runs(rootDir),
        activeRunIds: batch0Runner.getActiveBatch0RunIds(),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取 Batch 0 运行列表失败。",
      });
    }
  });

  app.get("/api/eval/batch0/runs/:runId", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的 Batch 0 运行编号。" });
      return;
    }
    try {
      const { batch0Runner } = await loadEvalBackendModules();
      const run = batch0Runner.loadBatch0Run(runId, rootDir);
      if (!run) {
        res.status(404).json({ ok: false, error: "未找到指定的 Batch 0 运行记录。" });
        return;
      }
      res.json({ ok: true, run });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取 Batch 0 运行详情失败。",
      });
    }
  });

  app.post("/api/eval/batch0/runs/:runId/stop", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的 Batch 0 运行编号。" });
      return;
    }
    try {
      const { batch0Runner } = await loadEvalBackendModules();
      const stopped = batch0Runner.stopBatch0Run(runId);
      res.json({ ok: true, stopped });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "停止 Batch 0 实验失败。",
      });
    }
  });

  app.post("/api/eval/batch0/runs/:runId/export", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的 Batch 0 运行编号。" });
      return;
    }
    try {
      const { configStore, batch0Runner } = await loadEvalBackendModules();
      const run = batch0Runner.loadBatch0Run(runId, rootDir);
      if (!run) {
        res.status(404).json({ ok: false, error: "未找到指定的 Batch 0 运行记录。" });
        return;
      }
      const kind = typeof req.body?.kind === "string" ? req.body.kind : "research_report";
      const cfg = configStore.loadEvalConfig(rootDir);
      const secrets = configStore.collectConfigSecrets(cfg);

      if (kind === "blind_packet") {
        const out = batch0Runner.renderBatch0BlindReviewMarkdown(run);
        res.json({
          ok: true,
          filename: out.filename,
          mimeType: "text/markdown;charset=utf-8",
          content: out.markdown,
        });
        return;
      }
      if (kind === "reveal_key") {
        const out = batch0Runner.renderBatch0RevealKeyJson(run);
        res.json({
          ok: true,
          filename: out.filename,
          mimeType: "application/json;charset=utf-8",
          content: out.json,
        });
        return;
      }
      if (kind === "raw_json") {
        const content = configStore.redactSecrets(JSON.stringify(run, null, 2), secrets);
        res.json({
          ok: true,
          filename: `batch0-raw-${run.runId}.json`,
          mimeType: "application/json;charset=utf-8",
          content,
        });
        return;
      }
      const out = batch0Runner.renderBatch0ResearchReportMarkdown(run, secrets);
      res.json({
        ok: true,
        filename: out.filename,
        mimeType: "text/markdown;charset=utf-8",
        content: out.markdown,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : "导出 Batch 0 报告失败。",
      });
    }
  });

  app.get("/api/eval/batch0/pizza/sessions", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { batch0Runner } = await loadEvalBackendModules();
      res.json({ ok: true, sessions: batch0Runner.listSmallPizzaSessions(rootDir) });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取小披萨会话列表失败。",
      });
    }
  });

  app.post("/api/eval/batch0/pizza/sessions", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { batch0Runner } = await loadEvalBackendModules();
      const session = batch0Runner.createSmallPizzaSession(rootDir);
      res.json({ ok: true, session });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "创建妹妹小披萨会话失败。",
      });
    }
  });

  app.get("/api/eval/batch0/pizza/sessions/:sessionId", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const sessionId = String(req.params.sessionId || "");
    if (!SAFE_RUN_ID_RE.test(sessionId)) {
      res.status(400).json({ ok: false, error: "无效的小披萨会话编号。" });
      return;
    }
    try {
      const { batch0Runner } = await loadEvalBackendModules();
      const session = batch0Runner.loadSmallPizzaSession(sessionId, rootDir);
      if (!session) {
        res.status(404).json({ ok: false, error: "未找到指定的妹妹小披萨会话。" });
        return;
      }
      res.json({ ok: true, session });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取妹妹小披萨会话详情失败。",
      });
    }
  });

  app.post("/api/eval/batch0/pizza/sessions/:sessionId/step", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const sessionId = String(req.params.sessionId || "");
    if (!SAFE_RUN_ID_RE.test(sessionId)) {
      res.status(400).json({ ok: false, error: "无效的小披萨会话编号。" });
      return;
    }
    try {
      const playerInput =
        typeof req.body?.playerInput === "string" ? req.body.playerInput.trim().slice(0, 2000) : "";
      if (!playerInput) {
        res.status(400).json({ ok: false, error: "请输入玩家本轮交互内容。" });
        return;
      }
      const { batch0Runner } = await loadEvalBackendModules();
      const result = await batch0Runner.stepSmallPizzaSession({
        sessionId,
        playerInput,
        expectedProseModel:
          typeof req.body?.expectedProseModel === "string"
            ? req.body.expectedProseModel.trim().slice(0, 160)
            : undefined,
        expectedSyncModel:
          typeof req.body?.expectedSyncModel === "string"
            ? req.body.expectedSyncModel.trim().slice(0, 160)
            : undefined,
        confirmReuseBrain: Boolean(req.body?.confirmReuseBrain),
        maxBudgetUsd:
          typeof req.body?.maxBudgetUsd === "number" && Number.isFinite(req.body.maxBudgetUsd)
            ? req.body.maxBudgetUsd
            : undefined,
        allowContinueAfterWakeup: Boolean(req.body?.allowContinueAfterWakeup),
        rootDir,
      });
      if (!result.ok) {
        const status =
          result.errorCode === "SESSION_BUSY" || result.errorCode === "PENDING_SYNC_RETRY"
            ? 409
            : result.errorCode === "NOT_FOUND"
              ? 404
              : 400;
        res.status(status).json({ ok: false, errorCode: result.errorCode, error: result.error });
        return;
      }
      res.json({ ok: true, session: result.session, turn: result.turn });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "执行妹妹小披萨单轮交互失败。",
      });
    }
  });

  app.post(
    "/api/eval/batch0/pizza/sessions/:sessionId/retry-sync",
    async (req: Request, res: Response) => {
      if (!requireEvalAccess(req, res)) return;
      const sessionId = String(req.params.sessionId || "");
      if (!SAFE_RUN_ID_RE.test(sessionId)) {
        res.status(400).json({ ok: false, error: "无效的小披萨会话编号。" });
        return;
      }
      try {
        const { batch0Runner } = await loadEvalBackendModules();
        const result = await batch0Runner.retrySmallPizzaSync({
          sessionId,
          expectedSyncModel:
            typeof req.body?.expectedSyncModel === "string"
              ? req.body.expectedSyncModel.trim().slice(0, 160)
              : undefined,
          maxBudgetUsd:
            typeof req.body?.maxBudgetUsd === "number" && Number.isFinite(req.body.maxBudgetUsd)
              ? req.body.maxBudgetUsd
              : undefined,
          rootDir,
        });
        if (!result.ok) {
          const status =
            result.errorCode === "SESSION_BUSY"
              ? 409
              : result.errorCode === "NOT_FOUND"
                ? 404
                : 400;
          res.status(status).json({ ok: false, errorCode: result.errorCode, error: result.error });
          return;
        }
        res.json({ ok: true, session: result.session, turn: result.turn });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : "重试小披萨本轮 Sync 失败。",
        });
      }
    }
  );

  app.post("/api/eval/batch0/pizza/sessions/:sessionId/export", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const sessionId = String(req.params.sessionId || "");
    if (!SAFE_RUN_ID_RE.test(sessionId)) {
      res.status(400).json({ ok: false, error: "无效的小披萨会话编号。" });
      return;
    }
    try {
      const { configStore, batch0Runner } = await loadEvalBackendModules();
      const session = batch0Runner.loadSmallPizzaSession(sessionId, rootDir);
      if (!session) {
        res.status(404).json({ ok: false, error: "未找到指定的妹妹小披萨会话。" });
        return;
      }
      const cfg = configStore.loadEvalConfig(rootDir);
      const secrets = configStore.collectConfigSecrets(cfg);
      const kind = req.body?.kind === "raw_json" ? "raw_json" : "report_md";
      if (kind === "raw_json") {
        res.json({
          ok: true,
          filename: `batch0-small-pizza-${session.sessionId}.json`,
          mimeType: "application/json;charset=utf-8",
          content: configStore.redactSecrets(JSON.stringify(session, null, 2), secrets),
        });
        return;
      }
      const out = batch0Runner.renderSmallPizzaReportMarkdown(session, secrets);
      res.json({
        ok: true,
        filename: out.filename,
        mimeType: "text/markdown;charset=utf-8",
        content: out.markdown,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "导出妹妹小披萨报告失败。",
      });
    }
  });

  // -------------------------------------------------------------------------
  // Phase 2 Minimal Experiments (Exp 0 Offline / Exp 1 Sync / Exp 2 Brain)
  // -------------------------------------------------------------------------

  app.get("/api/eval/phase2/catalog", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { phase2Exp1Exp2 } = await loadEvalBackendModules();
      const catalog = phase2Exp1Exp2.getPhase2Catalog(rootDir);
      res.json({ ok: true, catalog });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取 Phase 2 实验目录失败。",
      });
    }
  });

  app.post("/api/eval/phase2/exp0/run", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { phase2Exp0 } = await loadEvalBackendModules();
      const report = phase2Exp0.runPhase2Exp0OfflineSuite();
      const md = phase2Exp0.renderPhase2Exp0Markdown(report);
      res.json({
        ok: true,
        report,
        filename: md.filename,
        markdown: md.markdown,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "运行 Exp 0 离线探针套件失败。",
      });
    }
  });

  app.post("/api/eval/phase2/exp1/run", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { phase2Exp1Exp2 } = await loadEvalBackendModules();
      const chainIds = Array.isArray(req.body?.chainIds)
        ? req.body.chainIds
            .filter((x: unknown): x is string => typeof x === "string" && x.trim().length > 0)
            .slice(0, 12)
        : undefined;
      const expectedSyncModel =
        typeof req.body?.expectedSyncModel === "string"
          ? req.body.expectedSyncModel.trim().slice(0, 160)
          : undefined;
      const maxCalls =
        typeof req.body?.maxCalls === "number" && Number.isFinite(req.body.maxCalls)
          ? Math.min(phase2Exp1Exp2.PHASE2_EXP1_HARD_MAX_CALLS, Math.max(1, Math.round(req.body.maxCalls)))
          : undefined;
      const maxBudgetUsd =
        typeof req.body?.maxBudgetUsd === "number" &&
        Number.isFinite(req.body.maxBudgetUsd) &&
        req.body.maxBudgetUsd > 0
          ? req.body.maxBudgetUsd
          : undefined;
      const continueAfterWakeup = Boolean(req.body?.continueAfterWakeup);
      const stopOnBrainWakeup =
        req.body?.stopOnBrainWakeup !== undefined
          ? Boolean(req.body.stopOnBrainWakeup)
          : !continueAfterWakeup;
      const simulateD0Exposure = Boolean(req.body?.simulateD0Exposure);

      const run = await phase2Exp1Exp2.runPhase2Exp1SyncPack({
        chainIds,
        expectedSyncModel,
        maxCalls,
        maxBudgetUsd,
        stopOnBrainWakeup,
        continueAfterWakeup,
        simulateD0Exposure,
        rootDir,
      });
      res.json({ ok: true, run });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : "运行 Exp 1 Sync 诊断包失败。",
      });
    }
  });

  app.post("/api/eval/phase2/exp2/run", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { phase2Exp1Exp2 } = await loadEvalBackendModules();
      const caseIds = Array.isArray(req.body?.caseIds)
        ? req.body.caseIds
            .filter((x: unknown): x is string => typeof x === "string" && x.trim().length > 0)
            .slice(0, 10)
        : undefined;
      const exp1Snapshots = Array.isArray(req.body?.exp1Snapshots)
        ? req.body.exp1Snapshots
            .filter(
              (x: unknown): x is { exp1RunId: string; chainId: string; turnIndex: number } =>
                Boolean(x) &&
                typeof x === "object" &&
                typeof (x as { exp1RunId?: unknown }).exp1RunId === "string" &&
                typeof (x as { chainId?: unknown }).chainId === "string" &&
                typeof (x as { turnIndex?: unknown }).turnIndex === "number"
            )
            .slice(0, 10)
        : undefined;
      const expectedBrainModel =
        typeof req.body?.expectedBrainModel === "string"
          ? req.body.expectedBrainModel.trim().slice(0, 160)
          : undefined;
      const maxCalls =
        typeof req.body?.maxCalls === "number" && Number.isFinite(req.body.maxCalls)
          ? Math.round(req.body.maxCalls)
          : undefined;
      const maxBudgetUsd =
        typeof req.body?.maxBudgetUsd === "number" &&
        Number.isFinite(req.body.maxBudgetUsd) &&
        req.body.maxBudgetUsd > 0
          ? req.body.maxBudgetUsd
          : undefined;

      const run = await phase2Exp1Exp2.runPhase2Exp2BrainCompare({
        caseIds,
        exp1Snapshots,
        expectedBrainModel,
        maxCalls,
        maxBudgetUsd,
        rootDir,
      });
      res.json({ ok: true, run });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : "运行 Exp 2 Brain 定点对照失败。",
      });
    }
  });

  app.get("/api/eval/phase2/runs/:runId", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的 Phase 2 运行编号。" });
      return;
    }
    try {
      const { phase2Exp1Exp2 } = await loadEvalBackendModules();
      const run = phase2Exp1Exp2.loadPhase2Run(runId, rootDir);
      if (!run) {
        res.status(404).json({ ok: false, error: "未找到指定的 Phase 2 运行记录。" });
        return;
      }
      res.json({ ok: true, run });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取 Phase 2 运行详情失败。",
      });
    }
  });

  app.post("/api/eval/phase2/runs/:runId/export", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的 Phase 2 运行编号。" });
      return;
    }
    try {
      const { configStore, phase2Exp1Exp2 } = await loadEvalBackendModules();
      const run = phase2Exp1Exp2.loadPhase2Run(runId, rootDir);
      if (!run) {
        res.status(404).json({ ok: false, error: "未找到指定的 Phase 2 运行记录。" });
        return;
      }
      const cfg = configStore.loadEvalConfig(rootDir);
      const secrets = configStore.collectConfigSecrets(cfg);
      const kind = req.body?.kind === "raw_json" ? "raw_json" : "report_md";
      if (kind === "raw_json") {
        const prefix = run.kind === "phase2_exp1_sync" ? "phase2-exp1-sync" : "phase2-exp2-brain";
        res.json({
          ok: true,
          filename: `${prefix}-${run.runId}.json`,
          mimeType: "application/json;charset=utf-8",
          content: configStore.redactSecrets(JSON.stringify(run, null, 2), secrets),
        });
        return;
      }
      const out =
        run.kind === "phase2_exp1_sync"
          ? phase2Exp1Exp2.renderPhase2Exp1Markdown(run, secrets)
          : phase2Exp1Exp2.renderPhase2Exp2Markdown(run, secrets);
      res.json({
        ok: true,
        filename: out.filename,
        mimeType: "text/markdown;charset=utf-8",
        content: out.markdown,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "导出 Phase 2 报告失败。",
      });
    }
  });

  // -------------------------------------------------------------------------
  // V5.3.4 Minimal Real Prose Pilot Experiment (2 Scenarios x 7 Arms = 14 Calls)
  // -------------------------------------------------------------------------
  let activePilotJob: {
    runId: string;
    abortController: AbortController;
    latest: unknown;
  } | null = null;

  app.get("/api/eval/pilot/catalog", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      const { v534ProsePilot } = await loadEvalBackendModules();
      const catalog = v534ProsePilot.getPilotCatalog(rootDir);
      res.json({
        ok: true,
        catalog,
        activeRunId: activePilotJob?.runId || null,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "加载 V5.3.4 正文先导目录失败。",
      });
    }
  });

  app.post("/api/eval/pilot/preflight", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    try {
      if (
        req.body !== undefined &&
        (typeof req.body !== "object" || req.body === null || Array.isArray(req.body))
      ) {
        res.status(400).json({ ok: false, error: "请求体必须为 JSON 对象。" });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (
        body.cachePolicy !== undefined &&
        body.cachePolicy !== "reuse_cached_ok" &&
        body.cachePolicy !== "force_resample"
      ) {
        res.status(400).json({
          ok: false,
          error: `无效的 cachePolicy 参数：${String(body.cachePolicy)}。`,
        });
        return;
      }
      const { v534ProsePilot } = await loadEvalBackendModules();
      const cachePolicy =
        body.cachePolicy === "force_resample" ? "force_resample" : "reuse_cached_ok";
      const preview = v534ProsePilot.previewPilotPreflight({
        pack: body.pack,
        scenarioIds: body.scenarioIds,
        arms: body.arms,
        samplesPerCell: body.samplesPerCell,
        entries: body.entries,
        cachePolicy,
        expectedModel: typeof body.expectedModel === "string" ? body.expectedModel : undefined,
        confirmReuseBrain: Boolean(body.confirmReuseBrain),
        maxCalls: body.maxCalls,
        maxBudgetUsd: body.maxBudgetUsd,
        rootDir,
      });
      if (preview.blockedByInvalidPlan || preview.blockedByInvalidBudget) {
        const allErrors = [...preview.invalidPlanErrors, ...preview.invalidBudgetErrors];
        res.status(400).json({
          ok: false,
          error: allErrors.join("；"),
          preview,
        });
        return;
      }
      res.json({ ok: true, preview });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : "计算正文实验预检失败。",
      });
    }
  });

  app.post("/api/eval/pilot/run", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    if (activePilotJob) {
      res.status(409).json({
        ok: false,
        error: `已有正文实验正在运行（${activePilotJob.runId}），请等待完成或先点击中止。`,
        activeRunId: activePilotJob.runId,
      });
      return;
    }
    try {
      if (
        req.body !== undefined &&
        (typeof req.body !== "object" || req.body === null || Array.isArray(req.body))
      ) {
        res.status(400).json({ ok: false, error: "请求体必须为 JSON 对象。" });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (
        body.cachePolicy !== undefined &&
        body.cachePolicy !== "reuse_cached_ok" &&
        body.cachePolicy !== "force_resample"
      ) {
        res.status(400).json({
          ok: false,
          error: `无效的 cachePolicy 参数：${String(body.cachePolicy)}。`,
        });
        return;
      }
      const { v534ProsePilot } = await loadEvalBackendModules();
      const cachePolicy =
        body.cachePolicy === "force_resample" ? "force_resample" : "reuse_cached_ok";
      const expectedModel =
        typeof body.expectedModel === "string" ? body.expectedModel.trim() : undefined;
      const confirmReuseBrain = Boolean(body.confirmReuseBrain);
      const blindSeed = typeof body.blindSeed === "string" ? body.blindSeed.trim() : undefined;

      const precheck = v534ProsePilot.previewPilotPreflight({
        pack: body.pack,
        scenarioIds: body.scenarioIds,
        arms: body.arms,
        samplesPerCell: body.samplesPerCell,
        entries: body.entries,
        cachePolicy,
        expectedModel,
        confirmReuseBrain,
        maxCalls: body.maxCalls,
        maxBudgetUsd: body.maxBudgetUsd,
        rootDir,
      });
      if (precheck.blockedByInvalidPlan || precheck.blockedByInvalidBudget) {
        const allErrors = [...precheck.invalidPlanErrors, ...precheck.invalidBudgetErrors];
        res.status(400).json({
          ok: false,
          error: allErrors.join("；"),
        });
        return;
      }

      const budgetCheck = v534ProsePilot.validatePilotBudgetOverrides({
        maxCalls: body.maxCalls,
        maxBudgetUsd: body.maxBudgetUsd,
      });
      const maxCalls = budgetCheck.parsedMaxCalls;
      const maxBudgetUsd = budgetCheck.parsedMaxBudgetUsd;

      const abortController = new AbortController();
      let initialResolved = false;
      let resolveInitial!: (record: unknown) => void;
      const initialPromise = new Promise<unknown>((resolve) => {
        resolveInitial = resolve;
      });

      const jobPromise = v534ProsePilot
        .runV534ProsePilot({
          pack: body.pack,
          scenarioIds: body.scenarioIds,
          arms: body.arms,
          samplesPerCell: body.samplesPerCell,
          entries: body.entries,
          cachePolicy,
          expectedModel,
          confirmReuseBrain,
          blindSeed,
          maxCalls,
          maxBudgetUsd,
          rootDir,
          signal: abortController.signal,
          onUpdate: (rec) => {
            if (!activePilotJob) {
              activePilotJob = { runId: rec.runId, abortController, latest: rec };
            } else {
              activePilotJob.latest = rec;
            }
            if (!initialResolved) {
              initialResolved = true;
              resolveInitial(rec);
            }
          },
        })
        .then((finalRec) => {
          if (!initialResolved) {
            initialResolved = true;
            resolveInitial(finalRec);
          }
          if (activePilotJob && activePilotJob.runId === finalRec.runId) {
            activePilotJob = null;
          }
        })
        .catch(() => {
          if (!initialResolved) {
            initialResolved = true;
            resolveInitial(null);
          }
          activePilotJob = null;
        });

      void jobPromise;
      const started = await initialPromise;
      if (!started) {
        res.status(500).json({ ok: false, error: "启动 V5.3.4 正文先导实验失败。" });
        return;
      }
      res.json({ ok: true, run: started });
    } catch (err) {
      activePilotJob = null;
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : "启动 V5.3.4 正文先导实验失败。",
      });
    }
  });

  app.post("/api/eval/pilot/stop", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    if (!activePilotJob) {
      res.json({ ok: true, stopped: false, message: "当前没有正在运行的先导实验。" });
      return;
    }
    const targetId = activePilotJob.runId;
    activePilotJob.abortController.abort();
    res.json({ ok: true, stopped: true, runId: targetId });
  });

  app.get("/api/eval/pilot/runs/:runId", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的先导实验运行编号。" });
      return;
    }
    try {
      const { v534ProsePilot } = await loadEvalBackendModules();
      if (activePilotJob && activePilotJob.runId === runId && activePilotJob.latest) {
        res.json({ ok: true, run: activePilotJob.latest, active: true });
        return;
      }
      const run = v534ProsePilot.loadPilotRun(runId, rootDir);
      if (!run) {
        res.status(404).json({ ok: false, error: "未找到指定的先导实验运行记录。" });
        return;
      }
      res.json({ ok: true, run, active: false });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "读取先导实验运行详情失败。",
      });
    }
  });

  app.post("/api/eval/pilot/runs/:runId/export", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;
    const runId = String(req.params.runId || "");
    if (!SAFE_RUN_ID_RE.test(runId)) {
      res.status(400).json({ ok: false, error: "无效的先导实验运行编号。" });
      return;
    }
    try {
      const { v534ProsePilot } = await loadEvalBackendModules();
      const run = v534ProsePilot.loadPilotRun(runId, rootDir);
      if (!run) {
        res.status(404).json({ ok: false, error: "未找到指定的先导实验运行记录。" });
        return;
      }
      const rawFmt = String(req.body?.format || "report_md");
      const format =
        rawFmt === "blind_packet_md" ||
        rawFmt === "reveal_key_json" ||
        rawFmt === "raw_json"
          ? rawFmt
          : "report_md";
      const artifact = v534ProsePilot.exportPilotRunArtifact(run, format);
      res.json({ ok: true, ...artifact });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "导出先导实验产物失败。",
      });
    }
  });

  app.post("/api/eval/run", async (req: Request, res: Response) => {
    if (!requireEvalAccess(req, res)) return;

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

  if (options?.disableVite) {
    return app;
  }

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
      app.listen(PORT, BIND_HOST, () => {
        console.log(
          `[nde-workbench] listening on http://${BIND_HOST}:${PORT} (${IS_PROD ? "prod" : "dev"})`
        );
      });
    })
    .catch((err) => {
      console.error("[nde-workbench] failed to start:", err);
      process.exit(1);
    });
}
