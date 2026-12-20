import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Play,
  RotateCcw,
  Settings,
  Square,
  Wrench,
} from "lucide-react";
import { EvalSingleBrainPanel } from "./EvalSingleBrainPanel";
import { EvalCharacterUnderstandingLab } from "./EvalCharacterUnderstandingLab";
import type { PromptStudioTheme } from "../PromptPreviewStudio";
import {
  CACHE_POLICY_LABELS,
  FAILURE_CATEGORY_LABELS,
  fetchBatchPlanEstimate,
  fetchEvalRunReportMarkdown,
  pinEvalRunAsBaseline,
  type BatchPlanEstimate,
  type BatchPlanRequestPayload,
  type EvalBatchItemResult,
  type EvalCachePolicy,
  type EvalRunComparison,
  type EvalRunIndexEntry,
  type EvalRunPreset,
  type EvalRunRecord,
  type EvalServerRuntimeInfo,
  type EvalWorkbenchPublicConfig,
} from "../../utils/evalWorkbenchClient";

interface EvalHomePanelProps {
  theme: PromptStudioTheme;
  config: EvalWorkbenchPublicConfig | null;
  serverRuntime: EvalServerRuntimeInfo | null;
  accessToken: string;
  onAccessTokenChange: (val: string) => void;
  runs: EvalRunIndexEntry[];
  currentRun: EvalRunRecord | null;
  comparisons: {
    previous: EvalRunComparison | null;
    baseline: EvalRunComparison | null;
  };
  errorMessage: string | null;
  onStartPreset: (params: BatchPlanRequestPayload) => void;
  onStopRun: (runId: string) => void;
  onResumeRun: (runId: string, opts?: { addCallsBudget?: number; addUsdBudget?: number }) => void;
  onRetryRun: (runId: string, opts?: { addCallsBudget?: number; addUsdBudget?: number }) => void;
  onOpenConfig: () => void;
  onOpenHistory: () => void;
  onBaselineUpdated: (run: EvalRunRecord) => void;
}

function downloadMarkdown(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function isChannelCategory(cat?: EvalBatchItemResult["failureCategory"]): boolean {
  return cat === "network_or_channel" || cat === "quota_or_budget";
}

function getBaselineEligibility(run: EvalRunRecord): { eligible: boolean; reason?: string } {
  if (run.status !== "completed") {
    return { eligible: false, reason: "仅完整完成的轮次可设为稳定基线。" };
  }
  if ((run.metrics.incompleteCount || 0) > 0 || (run.metrics.unexecutedCount || 0) > 0) {
    return { eligible: false, reason: "存在未执行或未完成项，禁止设为稳定基线。" };
  }
  if ((run.metrics.channelOrQuotaCount || 0) > 0) {
    return { eligible: false, reason: "存在渠道或预算异常项，禁止设为稳定基线。" };
  }
  if (run.metrics.isPureCacheReplay) {
    return { eligible: false, reason: "纯缓存回放（0 次真实新增采样）不可设为稳定基线。" };
  }
  return { eligible: true };
}

export function EvalHomePanel({
  theme: t,
  config,
  serverRuntime,
  accessToken,
  onAccessTokenChange,
  runs,
  currentRun,
  comparisons,
  errorMessage,
  onStartPreset,
  onStopRun,
  onResumeRun,
  onRetryRun,
  onOpenConfig,
  onOpenHistory,
  onBaselineUpdated,
}: EvalHomePanelProps) {
  const [selectedPreset, setSelectedPreset] = useState<EvalRunPreset>("quick");
  const [includeHoldout, setIncludeHoldout] = useState(false);
  const [regularCacheMode, setRegularCacheMode] = useState<"reuse_all" | "force_resample">("reuse_all");
  const [enableLiteraryJudge, setEnableLiteraryJudge] = useState(false);
  const [customMaxCalls, setCustomMaxCalls] = useState<string>("");
  const [customMaxBudget, setCustomMaxBudget] = useState<string>("");
  const [estimate, setEstimate] = useState<BatchPlanEstimate | null>(null);
  const [copiedFlag, setCopiedFlag] = useState<"dev" | "author" | null>(null);
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [batchSuiteExpanded, setBatchSuiteExpanded] = useState(false);

  useEffect(() => {
    if (config) {
      setRegularCacheMode(config.execution.defaultUseCache ? "reuse_all" : "force_resample");
    }
  }, [config]);

  useEffect(() => {
    if (currentRun?.status === "running") {
      setBatchSuiteExpanded(true);
    }
  }, [currentRun?.status]);

  const latestIssueRun = runs.find(
    (r) => r.metrics.capabilityFailureCount > 0 || r.metrics.incompleteCount > 0
  );

  const resolveEffectiveCachePolicy = (preset: EvalRunPreset): EvalCachePolicy =>
    preset === "retest" ? "retest_resample_failed" : regularCacheMode;

  // Refresh pre-flight estimate whenever preset or options change
  useEffect(() => {
    let cancelled = false;
    const maxCallsNum =
      customMaxCalls.trim() !== "" && Number(customMaxCalls) > 0
        ? Math.round(Number(customMaxCalls))
        : undefined;
    const maxBudgetNum =
      customMaxBudget.trim() !== "" && Number(customMaxBudget) > 0
        ? Number(customMaxBudget)
        : undefined;
    const effectivePolicy =
      selectedPreset === "retest" ? "retest_resample_failed" : regularCacheMode;

    fetchBatchPlanEstimate(
      {
        preset: selectedPreset,
        includeHoldout,
        cachePolicy: effectivePolicy,
        enableLiteraryJudge,
        retestSourceRunId: selectedPreset === "retest" ? latestIssueRun?.runId : undefined,
        maxCalls: maxCallsNum,
        maxBudgetUsd: maxBudgetNum,
      },
      accessToken
    )
      .then((res) => {
        if (!cancelled) setEstimate(res.estimate);
      })
      .catch(() => {
        if (!cancelled) setEstimate(null);
      });

    return () => {
      cancelled = true;
    };
  }, [
    selectedPreset,
    includeHoldout,
    regularCacheMode,
    enableLiteraryJudge,
    latestIssueRun?.runId,
    customMaxCalls,
    customMaxBudget,
    accessToken,
    config?.updatedAt,
  ]);

  const isRunning = currentRun?.status === "running";
  const progressPct =
    currentRun && currentRun.progress.totalItems > 0
      ? Math.round((currentRun.progress.completedItems / currentRun.progress.totalItems) * 100)
      : 0;

  const triggerRun = (preset: EvalRunPreset) => {
    setSelectedPreset(preset);
    const maxCallsNum =
      customMaxCalls.trim() !== "" && Number(customMaxCalls) > 0
        ? Math.round(Number(customMaxCalls))
        : undefined;
    const maxBudgetNum =
      customMaxBudget.trim() !== "" && Number(customMaxBudget) > 0
        ? Number(customMaxBudget)
        : undefined;
    onStartPreset({
      preset,
      includeHoldout,
      cachePolicy: resolveEffectiveCachePolicy(preset),
      enableLiteraryJudge,
      retestSourceRunId: preset === "retest" ? latestIssueRun?.runId : undefined,
      maxCalls: maxCallsNum,
      maxBudgetUsd: maxBudgetNum,
    });
  };

  const handleReportAction = async (
    kind: "author" | "developer",
    mode: "copy" | "download"
  ) => {
    if (!currentRun) return;
    try {
      const res = await fetchEvalRunReportMarkdown(currentRun.runId, kind, accessToken);
      if (mode === "copy") {
        await navigator.clipboard.writeText(res.markdown);
        setCopiedFlag(kind === "developer" ? "dev" : "author");
        window.setTimeout(() => setCopiedFlag(null), 1800);
      } else {
        downloadMarkdown(res.filename, res.markdown);
      }
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : "导出报告失败");
    }
  };

  const handlePinBaseline = async () => {
    if (!currentRun) return;
    try {
      const nextPin = !currentRun.isBaseline;
      const res = await pinEvalRunAsBaseline(
        currentRun.runId,
        {
          isBaseline: nextPin,
          baselineLabel: nextPin
            ? `稳定基线 (${currentRun.createdAt.slice(0, 10)})`
            : undefined,
        },
        accessToken
      );
      onBaselineUpdated(res.run);
      setStatusNotice(
        nextPin ? `已将本轮 (${currentRun.runId}) 封存为稳定基线` : "已取消本轮基线标记"
      );
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : "设置基线失败");
    }
  };

  const capabilityFailures =
    currentRun?.items.filter((i) => i.status === "failed" && !isChannelCategory(i.failureCategory)) ||
    [];
  const channelIssues =
    currentRun?.items.filter(
      (i) => i.status === "incomplete" || isChannelCategory(i.failureCategory)
    ) || [];

  const syncReady = Boolean(config?.sync.baseUrl && config?.sync.model);
  const brainReady = Boolean(config?.brain.baseUrl && config?.brain.model);
  const proseModelLabel = config?.prose.reuseBrain
    ? `复用 Brain (${config.brain.model || "未设"})`
    : config?.prose.model || "未设";
  const baselineCheck = currentRun ? getBaselineEligibility(currentRun) : { eligible: false };
  const stoppedByCallLimit = Boolean(
    currentRun &&
      currentRun.status === "partial_incomplete" &&
      ((currentRun.stopReason && currentRun.stopReason.includes("调用上限")) ||
        (currentRun.stopReason?.includes("预算") &&
          currentRun.metrics.liveApiCalls >= currentRun.budgetLimits.maxCalls))
  );
  const stoppedByUsdLimit = Boolean(
    currentRun &&
      currentRun.status === "partial_incomplete" &&
      ((currentRun.stopReason && currentRun.stopReason.includes("费用上限")) ||
        (currentRun.stopReason?.includes("预算") &&
          typeof currentRun.metrics.estCostUsd === "number" &&
          currentRun.metrics.estCostUsd >= currentRun.budgetLimits.maxBudgetUsd))
  );

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* 1. Model Connection Status Strip (Zero static pill clutter) */}
        <section
          className="rounded-lg border px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="font-semibold" style={{ color: t.inkPrimary }}>
              当前模型连接
            </span>
            <span aria-hidden="true" style={{ color: t.inkMuted }}>
              ·
            </span>
            <span className="font-mono-code" style={{ color: syncReady ? t.inkSecondary : t.accent }}>
              Sync: {config?.sync.model || "未配置"}
            </span>
            <span aria-hidden="true" style={{ color: t.inkMuted }}>
              ·
            </span>
            <span
              className="font-mono-code"
              style={{ color: brainReady ? t.inkSecondary : t.accent }}
            >
              Brain: {config?.brain.model || "未配置"}
            </span>
            <span aria-hidden="true" style={{ color: t.inkMuted }}>
              ·
            </span>
            <span className="font-mono-code" style={{ color: t.inkSecondary }}>
              正文: {proseModelLabel}
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenConfig}
            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs rounded border cursor-pointer shrink-0"
            style={{
              borderColor: !syncReady || !brainReady ? t.accent : t.hairline,
              backgroundColor: t.panelBg,
              color: !syncReady || !brainReady ? t.accent : t.inkPrimary,
            }}
          >
            <Settings className="w-3.5 h-3.5" />
            {!syncReady || !brainReady ? "去配置模型" : "修改模型配置"}
          </button>
        </section>

        {/* Contextual Local Launch Hint if viewed from non-localhost cloud preview */}
        {serverRuntime && !serverRuntime.isLocalRequest && (
          <div
            className="px-4 py-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2"
            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkSecondary }}
          >
            <span>
              使用本机 <code className="font-mono-code">aistudio2api</code> 时，请在本机项目目录运行{" "}
              <code className="font-mono-code" style={{ color: t.inkPrimary }}>
                npm run workbench
              </code>{" "}
              并打开{" "}
              <code className="font-mono-code" style={{ color: t.inkPrimary }}>
                http://127.0.0.1:3000
              </code>
              ，无需将本机代理暴露公网。
            </span>
          </div>
        )}

        {/* Optional Access Token Prompt if server enforces NDE_EVAL_ACCESS_TOKEN */}
        {serverRuntime?.accessTokenRequired && (
          <div
            className="px-4 py-2.5 rounded-lg border text-xs flex flex-wrap items-center gap-3"
            style={{ borderColor: t.accent, backgroundColor: t.surfaceSubtle }}
          >
            <span style={{ color: t.inkPrimary }}>服务端已开启访问令牌保护：</span>
            <input
              type="password"
              value={accessToken}
              onChange={(e) => onAccessTokenChange(e.target.value)}
              placeholder="输入 NDE_EVAL_ACCESS_TOKEN（仅保存在当前页面内存）"
              className="flex-1 min-w-[220px] px-2.5 py-1 rounded border text-xs font-mono-code"
              style={{ borderColor: t.hairline, backgroundColor: t.inputBg, color: t.inkPrimary }}
            />
          </div>
        )}

        {/* 2. Daily Tier — Official Single-Call Brain Simulation */}
        <EvalSingleBrainPanel theme={t} config={config} accessToken={accessToken} />

        {/* 2b. V5.3.4 Production-Side Character Understanding Minimal Offline Prototype (Route B) */}
        <EvalCharacterUnderstandingLab theme={t} config={config} accessToken={accessToken} />

        {/* 3. Daily Tier — Zero-Cost Offline Engineering Replay */}
        <section
          className="rounded-lg border px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
        >
          <div className="space-y-0.5">
            <h2 className="text-sm font-semibold" style={{ color: t.inkPrimary }}>
              日常高频 · 纯本地工程复检（0 费用）
            </h2>
            <p className="text-xs" style={{ color: t.inkSecondary }}>
              不调用任何模型，秒级验证 L0 工程不变量、FN 漏斗/披萨结算与跨层防火墙回归。
            </p>
          </div>
          <button
            type="button"
            disabled={isRunning}
            onClick={() => triggerRun("offline_only")}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border cursor-pointer disabled:opacity-50 shrink-0"
            style={{
              borderColor: t.hairline,
              backgroundColor: t.panelBg,
              color: t.inkPrimary,
            }}
          >
            <Wrench className="w-3.5 h-3.5" />
            运行纯本地工程复检（0 费用）
          </button>
        </section>

        {/* 4. Specialized Research & Milestone Acceptance Tier (Batch / CoT / Load / Holdout) */}
        <section
          className="rounded-lg border p-4 sm:p-5 space-y-4"
          style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setBatchSuiteExpanded((v) => !v)}
              aria-expanded={batchSuiteExpanded}
              className="flex items-start gap-2 text-left cursor-pointer"
            >
              {batchSuiteExpanded ? (
                <ChevronDown className="w-4 h-4 mt-0.5 shrink-0" style={{ color: t.inkMuted }} />
              ) : (
                <ChevronRight className="w-4 h-4 mt-0.5 shrink-0" style={{ color: t.inkMuted }} />
              )}
              <div>
                <h2 className="text-sm font-semibold" style={{ color: t.inkPrimary }}>
                  专项研究与阶段验收（批量评测 / CoT 对照 / 负载压力 / 独立 Holdout 验收集）
                </h2>
                <p className="text-xs mt-0.5" style={{ color: t.inkSecondary }}>
                  用于版本里程碑验收与专项对照实验；日常调优请优先使用上方单次 Brain 模拟与离线工程复检，避免频繁消耗旗舰模型额度。
                </p>
              </div>
            </button>
            <div className="flex items-center gap-3 shrink-0">
              {runs.length > 0 && (
                <button
                  type="button"
                  onClick={onOpenHistory}
                  className="text-xs underline cursor-pointer"
                  style={{ color: t.inkSecondary }}
                >
                  查看全部 {runs.length} 次批量历史
                </button>
              )}
              <button
                type="button"
                onClick={() => setBatchSuiteExpanded((v) => !v)}
                className="px-2.5 py-1 text-xs rounded border cursor-pointer"
                style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkSecondary }}
              >
                {batchSuiteExpanded ? "收起批量验收区" : "展开批量验收区"}
              </button>
            </div>
          </div>

          {batchSuiteExpanded && (
            <div className="space-y-4 pt-2 border-t" style={{ borderColor: t.hairline }}>
              {/* Batch Preset Buttons Row */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => triggerRun("quick")}
                  onMouseEnter={() => !isRunning && setSelectedPreset("quick")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border cursor-pointer disabled:opacity-50"
                  style={{
                    borderColor: selectedPreset === "quick" ? t.accent : t.hairline,
                    backgroundColor: t.panelBg,
                    color: t.inkPrimary,
                  }}
                >
                  <Play className="w-3.5 h-3.5" />
                  快速检查
                </button>

                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => triggerRun("full")}
                  onMouseEnter={() => !isRunning && setSelectedPreset("full")}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
                >
                  <Play className="w-3.5 h-3.5" />
                  一键完整验收
                </button>

                <button
                  type="button"
                  disabled={isRunning || !latestIssueRun}
                  onClick={() => triggerRun("retest")}
                  onMouseEnter={() => !isRunning && latestIssueRun && setSelectedPreset("retest")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border cursor-pointer disabled:opacity-45"
                  style={{
                    borderColor: selectedPreset === "retest" ? t.accent : t.hairline,
                    backgroundColor: t.panelBg,
                    color: t.inkPrimary,
                  }}
                  title={
                    latestIssueRun
                      ? `复测 ${latestIssueRun.runId} 的失败项并自动带出相邻回归用例`
                      : "暂无历史失败或异常项"
                  }
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  复测上轮问题
                  {latestIssueRun
                    ? ` (${latestIssueRun.metrics.capabilityFailureCount + latestIssueRun.metrics.incompleteCount})`
                    : ""}
                </button>
              </div>

          {/* Options & Guardrails Row */}
          <div
            className="pt-3 border-t flex flex-wrap items-center gap-x-5 gap-y-2 text-xs"
            style={{ borderColor: t.hairline, color: t.inkSecondary }}
          >
            <label className="inline-flex items-center gap-1.5">
              <span>常规采样策略</span>
              <select
                value={regularCacheMode}
                onChange={(e) =>
                  setRegularCacheMode(e.target.value as "reuse_all" | "force_resample")
                }
                className="px-2 py-0.5 rounded border text-xs"
                style={{ borderColor: t.hairline, backgroundColor: t.inputBg, color: t.inkPrimary }}
              >
                <option value="reuse_all">{CACHE_POLICY_LABELS.reuse_all}</option>
                <option value="force_resample">{CACHE_POLICY_LABELS.force_resample}</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeHoldout}
                onChange={(e) => setIncludeHoldout(e.target.checked)}
              />
              包含隐藏验收集 Holdout（{includeHoldout ? "已开启" : "默认隔离"}）
            </label>

            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={enableLiteraryJudge}
                onChange={(e) => setEnableLiteraryJudge(e.target.checked)}
              />
              附带匿名文学辅助评审
            </label>

            <div className="flex items-center gap-2 ml-auto font-mono-code text-[11px]">
              <span>调用上限</span>
              <input
                type="number"
                min="1"
                max="1000"
                value={customMaxCalls}
                onChange={(e) => setCustomMaxCalls(e.target.value)}
                placeholder={config ? String(config.execution.maxCallsPerRun) : "120"}
                className="w-16 px-2 py-0.5 rounded border text-right tabular-nums"
                style={{ borderColor: t.hairline, backgroundColor: t.inputBg, color: t.inkPrimary }}
              />
              <span>费用上限 $</span>
              <input
                type="number"
                step="0.01"
                min="0.001"
                max="200"
                value={customMaxBudget}
                onChange={(e) => setCustomMaxBudget(e.target.value)}
                placeholder={config ? String(config.execution.maxBudgetUsd) : "3"}
                className="w-14 px-2 py-0.5 rounded border text-right tabular-nums"
                style={{ borderColor: t.hairline, backgroundColor: t.inputBg, color: t.inkPrimary }}
              />
            </div>
          </div>

          {/* Pre-flight Estimate Readout */}
          {estimate && (
            <div
              className="px-3.5 py-2.5 rounded-md border text-xs space-y-1.5"
              style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
            >
              <div
                className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-code tabular-nums"
                style={{ color: t.inkSecondary }}
              >
                <span className="font-sans font-medium" style={{ color: t.inkPrimary }}>
                  运行前预估（{estimate.presetLabel}）
                </span>
                <span aria-hidden="true">·</span>
                <span>共 {estimate.totalItems} 项</span>
                <span aria-hidden="true">·</span>
                <span>
                  计划调用 {estimate.totalPlannedCalls} 次 / 授权上限 {estimate.effectiveMaxCalls} 次
                  （Sync {estimate.callsByRole.sync} / Brain {estimate.callsByRole.brain} / 正文{" "}
                  {estimate.callsByRole.prose}
                  {estimate.callsByRole.judge > 0 ? ` / 评审 ${estimate.callsByRole.judge}` : ""}）
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  约 {Math.round((estimate.estPromptTokens + estimate.estCompletionTokens) / 1000)}k
                  Tokens
                </span>
                <span aria-hidden="true">·</span>
                <span style={{ color: estimate.costKnown ? t.inkPrimary : t.inkMuted }}>
                  预计费用：
                  {estimate.totalPlannedCalls === 0
                    ? "$0.00（纯本地工程复检）"
                    : estimate.costKnown && estimate.estCostUsd !== null
                      ? `约 $${estimate.estCostUsd.toFixed(4)}`
                      : "费用未知"}
                </span>
              </div>

              <div className="text-[11px]" style={{ color: t.inkMuted }}>
                采样策略：{CACHE_POLICY_LABELS[estimate.cachePolicy]}
                {estimate.preset === "retest"
                  ? "（复测默认强制重采样目标问题项，相邻回归项可复用缓存）"
                  : ""}
              </div>

              {estimate.retestBreakdown && (
                <div className="text-[11px]" style={{ color: t.inkSecondary }}>
                  基于上轮 <code className="font-mono-code">{estimate.retestBreakdown.sourceRunId}</code>
                  ：将重新采样 {estimate.retestBreakdown.failedCount} 项问题，并带出{" "}
                  {estimate.retestBreakdown.adjacentRegressionCount} 项同模块/对照组相邻回归用例。
                </div>
              )}

              {estimate.budgetWarnings && estimate.budgetWarnings.length > 0 && (
                <div className="space-y-0.5 text-[11px]" style={{ color: t.danger }}>
                  {estimate.budgetWarnings.map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                </div>
              )}

              {estimate.missingRoleWarnings.length > 0 && (
                <div className="text-[11px]" style={{ color: t.accent }}>
                  {estimate.missingRoleWarnings.join("；")}
                </div>
              )}
            </div>
          )}
            </div>
          )}
        </section>

        {(errorMessage || statusNotice) && (
          <div
            className="px-4 py-2.5 rounded-lg border text-xs"
            style={{
              borderColor: errorMessage ? t.danger : t.hairline,
              backgroundColor: t.surfaceSubtle,
              color: errorMessage ? t.danger : t.inkPrimary,
            }}
          >
            {errorMessage || statusNotice}
          </div>
        )}

        {/* 3. Live Run Progress & Controls */}
        {currentRun && (
          <section
            className="rounded-lg border p-4 sm:p-5 space-y-4"
            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <h3 className="text-sm font-semibold" style={{ color: t.inkPrimary }}>
                    {isRunning ? "正在执行：" : "当前评测结论："}
                    {currentRun.presetLabel}
                  </h3>
                  <span className="text-xs font-mono-code" style={{ color: t.inkMuted }}>
                    {currentRun.runId}
                  </span>
                  {currentRun.isBaseline && (
                    <span className="text-xs font-medium" style={{ color: t.accent }}>
                      ★ {currentRun.baselineLabel || "稳定基线"}
                    </span>
                  )}
                </div>

                <div
                  className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono-code tabular-nums"
                  style={{ color: t.inkSecondary }}
                >
                  <span>
                    进度 {currentRun.progress.completedItems}/{currentRun.progress.totalItems}（
                    {progressPct}%）
                  </span>
                  <span>·</span>
                  <span>
                    真实新增采样 {currentRun.metrics.liveApiCalls} 次 / 缓存复用{" "}
                    {currentRun.metrics.cacheHits} 次
                  </span>
                  {(currentRun.metrics.unexecutedCount || 0) > 0 && (
                    <>
                      <span>·</span>
                      <span style={{ color: t.danger }}>
                        未执行 {currentRun.metrics.unexecutedCount} 项
                      </span>
                    </>
                  )}
                  {(currentRun.metrics.literaryPendingCount || 0) > 0 && (
                    <>
                      <span>·</span>
                      <span style={{ color: t.accent }}>
                        文学待人工评审 {currentRun.metrics.literaryPendingCount} 项
                      </span>
                    </>
                  )}
                  <span>·</span>
                  <span>耗时 {(currentRun.metrics.totalDurationMs / 1000).toFixed(1)}s</span>
                  <span>·</span>
                  <span>
                    费用：
                    {currentRun.metrics.liveApiCalls === 0
                      ? "$0（零新增调用）"
                      : currentRun.metrics.costKnown && currentRun.metrics.estCostUsd !== null
                        ? `约 $${currentRun.metrics.estCostUsd.toFixed(4)}`
                        : "费用未知"}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isRunning ? (
                  <button
                    type="button"
                    onClick={() => onStopRun(currentRun.runId)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border cursor-pointer"
                    style={{ borderColor: t.danger, backgroundColor: t.panelBg, color: t.danger }}
                  >
                    <Square className="w-3.5 h-3.5" />
                    停止评测
                  </button>
                ) : (
                  <>
                    {currentRun.status !== "completed" && (
                      <>
                        {stoppedByCallLimit && (
                          <button
                            type="button"
                            onClick={() => onResumeRun(currentRun.runId, { addCallsBudget: 20 })}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border cursor-pointer"
                            style={{
                              borderColor: t.accent,
                              backgroundColor: t.panelBg,
                              color: t.accent,
                            }}
                          >
                            <Play className="w-3.5 h-3.5" />
                            追加 +20 次调用预算并续跑
                          </button>
                        )}
                        {stoppedByUsdLimit && (
                          <button
                            type="button"
                            onClick={() => onResumeRun(currentRun.runId, { addUsdBudget: 1 })}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border cursor-pointer"
                            style={{
                              borderColor: t.accent,
                              backgroundColor: t.panelBg,
                              color: t.accent,
                            }}
                          >
                            <Play className="w-3.5 h-3.5" />
                            追加 +$1.00 费用预算并续跑
                          </button>
                        )}
                        {!stoppedByCallLimit && !stoppedByUsdLimit && (
                          <button
                            type="button"
                            onClick={() => onResumeRun(currentRun.runId)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border cursor-pointer"
                            style={{
                              borderColor: t.accent,
                              backgroundColor: t.panelBg,
                              color: t.accent,
                            }}
                          >
                            <Play className="w-3.5 h-3.5" />
                            断点续跑
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onRetryRun(currentRun.runId)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border cursor-pointer"
                          style={{
                            borderColor: t.hairline,
                            backgroundColor: t.panelBg,
                            color: t.inkPrimary,
                          }}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          重试失败/异常项
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      disabled={!currentRun.isBaseline && !baselineCheck.eligible}
                      onClick={handlePinBaseline}
                      title={!currentRun.isBaseline ? baselineCheck.reason : undefined}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      style={{
                        borderColor: currentRun.isBaseline ? t.accent : t.hairline,
                        backgroundColor: t.panelBg,
                        color: currentRun.isBaseline ? t.accent : t.inkPrimary,
                      }}
                    >
                      <Bookmark className="w-3.5 h-3.5" />
                      {currentRun.isBaseline ? "已设基线" : "设为稳定基线"}
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Linear Progress Bar */}
            <div className="space-y-1">
              <div
                className="w-full h-1.5 rounded-full overflow-hidden"
                style={{ backgroundColor: t.hairline }}
              >
                <div
                  className="h-full transition-all duration-200"
                  style={{
                    width: `${progressPct}%`,
                    backgroundColor:
                      currentRun.status === "partial_incomplete" || currentRun.status === "stopped"
                        ? t.danger
                        : t.accent,
                  }}
                />
              </div>
              {isRunning && currentRun.progress.currentItemTitle && (
                <div className="text-[11px] font-mono-code truncate" style={{ color: t.inkMuted }}>
                  {currentRun.progress.currentStageLabel} · {currentRun.progress.currentItemTitle}
                </div>
              )}
              {!isRunning && currentRun.stopReason && (
                <div className="text-xs flex items-center gap-1.5" style={{ color: t.danger }}>
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{currentRun.stopReason}</span>
                </div>
              )}
              {!isRunning && currentRun.metrics.isPureCacheReplay && (
                <div
                  className="mt-1 px-3 py-2 rounded border text-xs flex items-center gap-2"
                  style={{
                    borderColor: t.accent,
                    backgroundColor: t.panelBg,
                    color: t.accent,
                  }}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    本轮为纯缓存回放（真实新增采样 0 次，缓存复用 {currentRun.metrics.cacheHits} 次），仅用于验证工程逻辑，不可视为新一轮模型能力验证，也不可设为稳定基线。
                  </span>
                </div>
              )}
              {!isRunning && currentRun.driftNotice && (
                <div
                  className="mt-1 px-3 py-2 rounded border text-xs"
                  style={{
                    borderColor: t.hairline,
                    backgroundColor: t.panelBg,
                    color: t.inkSecondary,
                  }}
                >
                  续跑溯源：{currentRun.driftNotice}
                </div>
              )}
            </div>

            {/* Automatic Diff Strip against Previous Run & Pinned Baseline */}
            {!isRunning && (comparisons.baseline || comparisons.previous) && (
              <div
                className="px-3.5 py-2.5 rounded-md border text-xs space-y-1 font-mono-code tabular-nums"
                style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
              >
                {comparisons.baseline && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    <span className="font-sans font-medium" style={{ color: t.inkPrimary }}>
                      对比稳定基线（{comparisons.baseline.referenceLabel}）
                    </span>
                    <span style={{ color: t.success }}>
                      改善 {comparisons.baseline.improved.length}
                    </span>
                    <span
                      style={{
                        color:
                          comparisons.baseline.regressed.length > 0 ? t.danger : t.inkSecondary,
                      }}
                    >
                      退步 {comparisons.baseline.regressed.length}
                    </span>
                    <span style={{ color: t.inkSecondary }}>
                      新增 {comparisons.baseline.newIssues.length}
                    </span>
                    <span style={{ color: t.inkMuted }}>
                      未完成 {comparisons.baseline.incomplete.length}
                    </span>
                    {comparisons.baseline.modelChanged && (
                      <span style={{ color: t.accent }}>（模型或参数有变化）</span>
                    )}
                  </div>
                )}
                {comparisons.previous &&
                  comparisons.previous.referenceRunId !== comparisons.baseline?.referenceRunId && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span className="font-sans font-medium" style={{ color: t.inkSecondary }}>
                        对比上一轮（{comparisons.previous.referenceRunId}）
                      </span>
                      <span style={{ color: t.success }}>
                        改善 {comparisons.previous.improved.length}
                      </span>
                      <span
                        style={{
                          color:
                            comparisons.previous.regressed.length > 0 ? t.danger : t.inkSecondary,
                        }}
                      >
                        退步 {comparisons.previous.regressed.length}
                      </span>
                      <span style={{ color: t.inkSecondary }}>
                        新增 {comparisons.previous.newIssues.length}
                      </span>
                      <span style={{ color: t.inkMuted }}>
                        未完成 {comparisons.previous.incomplete.length}
                      </span>
                    </div>
                  )}
              </div>
            )}

            {/* Per-Dimension Stage Summary Table */}
            <div className="overflow-x-auto rounded-md border" style={{ borderColor: t.hairline }}>
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr
                    className="border-b text-left"
                    style={{
                      borderColor: t.hairline,
                      backgroundColor: t.panelBg,
                      color: t.inkMuted,
                    }}
                  >
                    <th className="py-2 px-3 font-medium">评测维度</th>
                    <th className="py-2 px-3 font-medium">验证来源</th>
                    <th className="py-2 px-3 font-medium text-right">规则/语义通过</th>
                    <th className="py-2 px-3 font-medium text-right">能力待改进</th>
                    <th className="py-2 px-3 font-medium text-right">文学待评审</th>
                    <th className="py-2 px-3 font-medium text-right">渠道 / 未执行</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: t.hairline }}>
                  {currentRun.stages.map((st) => (
                    <tr
                      key={st.stage}
                      style={{ backgroundColor: t.panelBg, borderColor: t.hairline }}
                    >
                      <td className="py-2 px-3 font-medium" style={{ color: t.inkPrimary }}>
                        {st.label}
                      </td>
                      <td className="py-2 px-3" style={{ color: t.inkSecondary }}>
                        {st.verificationSource === "offline_replay"
                          ? "本地工程回放（零模型）"
                          : st.verificationSource === "live_model"
                            ? "真实模型验证"
                            : "工程 + 真模型"}
                      </td>
                      <td
                        className="py-2 px-3 text-right font-mono-code tabular-nums"
                        style={{
                          color:
                            st.passed === st.total && st.total > 0 ? t.success : t.inkPrimary,
                        }}
                      >
                        {st.passed}/{st.total}
                      </td>
                      <td
                        className="py-2 px-3 text-right font-mono-code tabular-nums"
                        style={{
                          color: st.failedCapability > 0 ? t.danger : t.inkMuted,
                        }}
                      >
                        {st.failedCapability}
                      </td>
                      <td
                        className="py-2 px-3 text-right font-mono-code tabular-nums"
                        style={{
                          color: (st.literaryPending || 0) > 0 ? t.accent : t.inkMuted,
                        }}
                      >
                        {st.literaryPending || 0}
                      </td>
                      <td
                        className="py-2 px-3 text-right font-mono-code tabular-nums"
                        style={{
                          color:
                            st.incompleteOrChannel + st.pending > 0 ? t.accent : t.inkMuted,
                        }}
                      >
                        {st.incompleteOrChannel + st.pending}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Report Export Actions */}
            {!isRunning && (
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => handleReportAction("developer", "copy")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer"
                  style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
                >
                  {copiedFlag === "dev" ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedFlag === "dev"
                    ? "已复制脱敏诊断报告"
                    : "复制脱敏诊断报告（交给开发模型修复）"}
                </button>

                <button
                  type="button"
                  onClick={() => handleReportAction("developer", "download")}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs rounded-md border cursor-pointer"
                  style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkPrimary }}
                >
                  <Download className="w-3.5 h-3.5" />
                  下载诊断报告 (.md)
                </button>

                <button
                  type="button"
                  onClick={() => handleReportAction("author", "download")}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs rounded-md border cursor-pointer"
                  style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkPrimary }}
                >
                  <Download className="w-3.5 h-3.5" />
                  导出中文摘要 (.md)
                </button>
              </div>
            )}

            {/* Isolated Capability Failures vs Channel/Budget Anomalies */}
            {capabilityFailures.length > 0 && (
              <div className="space-y-2 pt-2 border-t" style={{ borderColor: t.hairline }}>
                <div className="text-xs font-semibold" style={{ color: t.danger }}>
                  能力待改进项（共 {capabilityFailures.length} 项）
                </div>
                <div className="space-y-1.5">
                  {capabilityFailures.map((item) => {
                    const open = expandedItemId === item.itemId;
                    return (
                      <div
                        key={item.itemId}
                        className="rounded border px-3 py-2 text-xs"
                        style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedItemId(open ? null : item.itemId)}
                          className="w-full text-left flex flex-wrap items-center justify-between gap-2 cursor-pointer"
                        >
                          <div>
                            <span className="font-mono-code mr-2" style={{ color: t.danger }}>
                              {item.itemId}
                            </span>
                            <span className="font-medium" style={{ color: t.inkPrimary }}>
                              {item.title}
                            </span>
                          </div>
                          <span className="text-[11px]" style={{ color: t.inkMuted }}>
                            {item.failureCategory
                              ? FAILURE_CATEGORY_LABELS[item.failureCategory]
                              : "能力未通过"}{" "}
                            · {open ? "收起" : "展开细节"}
                          </span>
                        </button>
                        <div className="mt-1" style={{ color: t.inkSecondary }}>
                          {item.summary}
                        </div>
                        {open && (
                          <div
                            className="mt-2 pt-2 border-t space-y-1.5 font-mono-code text-[11px]"
                            style={{ borderColor: t.hairline, color: t.inkSecondary }}
                          >
                            {item.checks
                              ?.filter((c) => !c.passed)
                              .map((ch, idx) => (
                                <div key={idx}>
                                  断言 {ch.name}：期望 {ch.expected}，实际 {ch.actual}
                                </div>
                              ))}
                            {item.diagnosticContext?.turnSummaries && (
                              <div className="space-y-0.5">
                                {item.diagnosticContext.turnSummaries.map((ts) => (
                                  <div key={ts.turn}>
                                    Turn {ts.turn} ({ts.label}) [{ts.passed ? "PASS" : "FAIL"}]:{" "}
                                    {ts.note}
                                  </div>
                                ))}
                              </div>
                            )}
                            {item.diagnosticContext?.outputExcerpt && (
                              <pre
                                className="p-2 rounded overflow-x-auto whitespace-pre-wrap"
                                style={{ backgroundColor: t.rawBg, color: t.inkPrimary }}
                              >
                                {item.diagnosticContext.outputExcerpt.slice(0, 500)}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {channelIssues.length > 0 && (
              <div className="space-y-2 pt-2 border-t" style={{ borderColor: t.hairline }}>
                <div className="text-xs font-semibold" style={{ color: t.accent }}>
                  渠道 / 额度异常及未完成项（共 {channelIssues.length} 项 · 已与能力评分严格隔离）
                </div>
                <div className="space-y-1.5">
                  {channelIssues.slice(0, 12).map((item) => (
                    <div
                      key={item.itemId}
                      className="rounded border px-3 py-2 text-xs"
                      style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono-code mr-2" style={{ color: t.accent }}>
                            {item.itemId}
                          </span>
                          <span style={{ color: t.inkPrimary }}>{item.title}</span>
                        </div>
                        <span className="text-[11px]" style={{ color: t.inkMuted }}>
                          {item.failureCategory
                            ? FAILURE_CATEGORY_LABELS[item.failureCategory]
                            : "未完成"}
                        </span>
                      </div>
                      <div className="mt-0.5" style={{ color: t.inkSecondary }}>
                        {item.summary}
                      </div>
                    </div>
                  ))}
                  {channelIssues.length > 12 && (
                    <div className="text-[11px]" style={{ color: t.inkMuted }}>
                      其余 {channelIssues.length - 12} 项未完成记录见导出报告。
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
