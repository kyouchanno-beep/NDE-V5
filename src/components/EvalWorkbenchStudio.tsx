import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Download } from "lucide-react";
import type { PromptStudioTheme } from "./PromptPreviewStudio";
import {
  buildBrowserBrainCases,
  buildBrowserLoadCases,
  buildBrowserSyncCases,
  exportBrowserMarkdownReport,
  getBrowserPreVsCurrentDiff,
  runBrowserFnScenarios,
  runBrowserL0Checks,
  runBrowserL2Audits,
  type BrowserL0Record,
  type ManualSyncGradeResult,
} from "../utils/evalBrowserEngine";
import {
  fetchEvalServerStatus,
  type EvalServerStatus,
} from "../utils/evalServerClient";
import {
  fetchEvalRunDetail,
  fetchEvalRunsList,
  fetchEvalWorkbenchConfig,
  resumeEvalBatchRun,
  retryEvalBatchRun,
  startEvalBatchRun,
  stopEvalBatchRun,
  type BatchPlanRequestPayload,
  type EvalRunComparison,
  type EvalRunIndexEntry,
  type EvalRunRecord,
  type EvalServerRuntimeInfo,
  type EvalWorkbenchPublicConfig,
} from "../utils/evalWorkbenchClient";
import { EvalHomePanel } from "./eval/EvalHomePanel";
import { EvalModelConfigPanel } from "./eval/EvalModelConfigPanel";
import { EvalHistoryComparePanel } from "./eval/EvalHistoryComparePanel";
import { EvalL0Panel } from "./eval/EvalL0Panel";
import { EvalSyncAndLoadPanel } from "./eval/EvalSyncAndLoadPanel";
import { EvalBrainAndL2Panel } from "./eval/EvalBrainAndL2Panel";
import { EvalCliHelperPanel } from "./eval/EvalCliHelperPanel";
import { EvalPizzaFunnelPanel } from "./eval/EvalPizzaFunnelPanel";
import { EvalBatch0Panel } from "./eval/EvalBatch0Panel";

type PrimaryViewId = "home" | "batch0" | "models" | "history" | "advanced";
type AdvancedTabId = "l0" | "fn-pizza" | "l1-sync" | "l1-load" | "l1-brain" | "l2" | "cli";

interface EvalWorkbenchStudioProps {
  theme: PromptStudioTheme;
}

const PRIMARY_VIEWS: Array<{ id: PrimaryViewId; label: string }> = [
  { id: "home", label: "一键评测" },
  { id: "batch0", label: "Batch 0 实验" },
  { id: "models", label: "模型配置" },
  { id: "history", label: "历史与对比" },
  { id: "advanced", label: "高级调试" },
];

const ADVANCED_TABS: Array<{ id: AdvancedTabId; label: string }> = [
  { id: "l0", label: "L0 工程回放" },
  { id: "fn-pizza", label: "漏斗与披萨 (FN-01~15)" },
  { id: "l1-sync", label: "L1-Sync 语义" },
  { id: "l1-load", label: "L1-Load 负载" },
  { id: "l1-brain", label: "L1-Brain 方案与盲评" },
  { id: "l2", label: "L2 跨层传导" },
  { id: "cli", label: "使用指南与 CLI" },
];

export function EvalWorkbenchStudio({ theme: t }: EvalWorkbenchStudioProps) {
  const [primaryView, setPrimaryView] = useState<PrimaryViewId>("home");
  const [accessToken, setAccessToken] = useState("");

  // Author-first workbench state
  const [config, setConfig] = useState<EvalWorkbenchPublicConfig | null>(null);
  const [serverRuntime, setServerRuntime] = useState<EvalServerRuntimeInfo | null>(null);
  const [runs, setRuns] = useState<EvalRunIndexEntry[]>([]);
  const [currentRun, setCurrentRun] = useState<EvalRunRecord | null>(null);
  const [comparisons, setComparisons] = useState<{
    previous: EvalRunComparison | null;
    baseline: EvalRunComparison | null;
  }>({ previous: null, baseline: null });
  const [selectedHistoryRunId, setSelectedHistoryRunId] = useState<string | null>(null);
  const [workbenchError, setWorkbenchError] = useState<string | null>(null);

  // Preserved 7-tab advanced debug state
  const [activeAdvancedTab, setActiveAdvancedTab] = useState<AdvancedTabId>("l0");
  const [includeHoldoutAdv, setIncludeHoldoutAdv] = useState(false);
  const [l0Records, setL0Records] = useState<BrowserL0Record[]>(() => runBrowserL0Checks());
  const [l0RunTime, setL0RunTime] = useState<string>(() =>
    new Date().toLocaleTimeString("zh-CN", { hour12: false })
  );
  const [manualSyncGrades, setManualSyncGrades] = useState<
    Record<string, ManualSyncGradeResult>
  >({});
  const [exportedFlag, setExportedFlag] = useState(false);
  const [serverStatus, setServerStatus] = useState<EvalServerStatus | null>(null);

  const refreshServerStatus = useCallback(() => {
    void fetchEvalServerStatus().then(setServerStatus);
  }, []);

  const refreshConfigAndRuns = useCallback(async () => {
    try {
      const [cfgRes, runsRes] = await Promise.all([
        fetchEvalWorkbenchConfig(accessToken),
        fetchEvalRunsList(accessToken),
      ]);
      setConfig(cfgRes.config);
      setServerRuntime(cfgRes.serverRuntime);
      setRuns(runsRes.runs);
      setWorkbenchError(null);

      const targetRunId = runsRes.activeRunIds[0] || runsRes.runs[0]?.runId || null;
      if (targetRunId) {
        const detail = await fetchEvalRunDetail(targetRunId, undefined, accessToken);
        setCurrentRun(detail.run);
        setComparisons({
          previous: detail.comparisons.previous,
          baseline: detail.comparisons.baseline,
        });
        setSelectedHistoryRunId((prev) => prev || targetRunId);
      }
    } catch (err) {
      setWorkbenchError(err instanceof Error ? err.message : "连接本地评测服务失败。");
    }
  }, [accessToken]);

  useEffect(() => {
    refreshServerStatus();
    void refreshConfigAndRuns();
  }, [refreshServerStatus, refreshConfigAndRuns]);

  // Poll live progress while a run is actively executing
  useEffect(() => {
    if (!currentRun || currentRun.status !== "running") return;
    let cancelled = false;
    const runId = currentRun.runId;
    const timer = window.setInterval(() => {
      fetchEvalRunDetail(runId, undefined, accessToken)
        .then((res) => {
          if (cancelled) return;
          setCurrentRun(res.run);
          setComparisons({
            previous: res.comparisons.previous,
            baseline: res.comparisons.baseline,
          });
          if (res.run.status !== "running") {
            void fetchEvalRunsList(accessToken).then((listRes) => {
              if (!cancelled) setRuns(listRes.runs);
            });
          }
        })
        .catch(() => {
          // Ignore transient polling hiccup
        });
    }, 750);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [currentRun?.runId, currentRun?.status, accessToken]);

  const handleStartPreset = async (params: BatchPlanRequestPayload) => {
    setWorkbenchError(null);
    try {
      const res = await startEvalBatchRun(params, accessToken);
      setCurrentRun(res.run);
      setSelectedHistoryRunId(res.run.runId);
      setComparisons({ previous: null, baseline: null });
      setPrimaryView("home");
      // Fetch fresh list & detail shortly after start
      const listRes = await fetchEvalRunsList(accessToken);
      setRuns(listRes.runs);
    } catch (err) {
      setWorkbenchError(err instanceof Error ? err.message : "启动评测失败。");
    }
  };

  const handleStopRun = async (runId: string) => {
    setWorkbenchError(null);
    try {
      await stopEvalBatchRun(runId, accessToken);
    } catch (err) {
      setWorkbenchError(err instanceof Error ? err.message : "停止评测失败。");
    }
  };

  const handleResumeRun = async (
    runId: string,
    opts?: { addCallsBudget?: number; addUsdBudget?: number }
  ) => {
    setWorkbenchError(null);
    try {
      const res = await resumeEvalBatchRun(runId, opts, accessToken);
      setCurrentRun(res.run);
      setSelectedHistoryRunId(res.run.runId);
      setPrimaryView("home");
    } catch (err) {
      setWorkbenchError(err instanceof Error ? err.message : "断点续跑失败。");
    }
  };

  const handleRetryRun = async (
    runId: string,
    opts?: { addCallsBudget?: number; addUsdBudget?: number }
  ) => {
    setWorkbenchError(null);
    try {
      const res = await retryEvalBatchRun(
        runId,
        { cachePolicy: "retest_resample_failed", ...opts },
        accessToken
      );
      setCurrentRun(res.run);
      setSelectedHistoryRunId(res.run.runId);
      setPrimaryView("home");
    } catch (err) {
      setWorkbenchError(err instanceof Error ? err.message : "重试失败项失败。");
    }
  };

  const handleStartRetestFromRun = (sourceRunId: string) => {
    void handleStartPreset({
      preset: "retest",
      retestSourceRunId: sourceRunId,
      cachePolicy: "retest_resample_failed",
      includeHoldout: false,
      enableLiteraryJudge: false,
    });
  };

  const handleBaselineUpdated = (updated: EvalRunRecord) => {
    setCurrentRun(updated);
    void fetchEvalRunsList(accessToken).then((res) => setRuns(res.runs));
  };

  // Lazy-computed advanced tab datasets (only when user opens Advanced Debugging)
  const fnScenarios = useMemo(
    () => (primaryView === "advanced" ? runBrowserFnScenarios() : []),
    [primaryView]
  );
  const preVsCurrentDiff = useMemo(
    () => (primaryView === "advanced" ? getBrowserPreVsCurrentDiff() : null),
    [primaryView]
  );
  const syncCases = useMemo(
    () => (primaryView === "advanced" ? buildBrowserSyncCases(includeHoldoutAdv) : []),
    [primaryView, includeHoldoutAdv]
  );
  const loadCases = useMemo(
    () => (primaryView === "advanced" ? buildBrowserLoadCases() : []),
    [primaryView]
  );
  const brainCases = useMemo(
    () => (primaryView === "advanced" ? buildBrowserBrainCases(includeHoldoutAdv) : []),
    [primaryView, includeHoldoutAdv]
  );
  const l2Audits = useMemo(
    () => (primaryView === "advanced" ? runBrowserL2Audits() : []),
    [primaryView]
  );

  const l0Inv = l0Records.filter((x) => x.severity === "invariant");
  const l0InvPass = l0Inv.filter((x) => x.outcome.passed).length;
  const l0Gaps = l0Records.filter(
    (x) => x.severity === "diagnostic_gap" && !x.outcome.passed
  ).length;
  const fnPass = fnScenarios.filter((x) => x.replay.passed).length;
  const l2Pass = l2Audits.filter((x) => x.record.passed).length;

  const handleRerunL0 = () => {
    setL0Records(runBrowserL0Checks());
    setL0RunTime(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
  };

  const handleSaveGrade = (caseId: string, result: ManualSyncGradeResult) => {
    setManualSyncGrades((prev) => ({ ...prev, [caseId]: result }));
  };

  const handleExportAdvancedReport = () => {
    const md = exportBrowserMarkdownReport({
      l0: l0Records,
      syncCases,
      loadCases,
      brainCases,
      l2Audits,
      manualSyncGrades,
      includeHoldout: includeHoldoutAdv,
    });
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nde-eval-advanced-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setExportedFlag(true);
    window.setTimeout(() => setExportedFlag(false), 1800);
  };

  const latestBaseline = runs.find((r) => r.isBaseline);

  return (
    <div className="flex-1 flex flex-col min-h-0" style={{ backgroundColor: t.panelBg }}>
      {/* Converged Author-First Workspace Navigation */}
      <div
        className="px-4 sm:px-6 border-b flex flex-wrap items-center justify-between gap-4"
        style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
      >
        <nav aria-label="评测工作台主导航" className="flex items-center gap-6 overflow-x-auto">
          {PRIMARY_VIEWS.map((view) => {
            const active = primaryView === view.id;
            return (
              <button
                key={view.id}
                type="button"
                onClick={() => setPrimaryView(view.id)}
                aria-current={active ? "page" : undefined}
                className="relative py-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                style={{ color: active ? t.inkPrimary : t.inkMuted }}
              >
                {view.label}
                {view.id === "history" && runs.length > 0 && (
                  <span className="ml-1 font-mono-code text-[11px]" style={{ color: t.inkMuted }}>
                    ({runs.length})
                  </span>
                )}
                {active && (
                  <span
                    className="absolute left-0 right-0 bottom-0 h-[1.5px]"
                    style={{ backgroundColor: t.accent }}
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div
          className="hidden md:flex items-center gap-x-3 text-[11px] font-mono-code tabular-nums"
          style={{ color: t.inkMuted }}
        >
          {serverRuntime?.codeVersion && (
            <span
              title={
                serverRuntime.codeVersion.isGitRepo
                  ? [
                      `提交：${serverRuntime.codeVersion.gitCommit}${serverRuntime.codeVersion.gitBranch ? ` (${serverRuntime.codeVersion.gitBranch})` : ""}${serverRuntime.codeVersion.gitDirty ? " · 有本地未提交修改" : ""}`,
                      serverRuntime.codeVersion.gitSubject
                        ? `说明：${serverRuntime.codeVersion.gitSubject}`
                        : "",
                      serverRuntime.codeVersion.gitDate
                        ? `日期：${serverRuntime.codeVersion.gitDate}`
                        : "",
                      `代码指纹：${serverRuntime.codeVersion.combinedHash}`,
                      serverRuntime.evalDataDirDisplay
                        ? `本地配置：${serverRuntime.evalDataDirDisplay}`
                        : "",
                    ]
                      .filter(Boolean)
                      .join("\n")
                  : [
                      "当前为非 Git 目录（如 ZIP 解压版）",
                      `代码指纹：${serverRuntime.codeVersion.combinedHash}`,
                      serverRuntime.evalDataDirDisplay
                        ? `本地配置：${serverRuntime.evalDataDirDisplay}`
                        : "",
                    ]
                      .filter(Boolean)
                      .join("\n")
              }
              data-testid="workbench-code-version"
            >
              {serverRuntime.codeVersion.isGitRepo
                ? `版本 ${serverRuntime.codeVersion.gitCommit.slice(0, 7)}${serverRuntime.codeVersion.gitDirty ? "*" : ""}`
                : `指纹 ${serverRuntime.codeVersion.combinedHash.slice(0, 8)}`}
            </span>
          )}
          {serverRuntime?.codeVersion && <span aria-hidden="true">·</span>}
          {latestBaseline ? (
            <span>
              当前基线：{latestBaseline.baselineLabel || latestBaseline.runId}
            </span>
          ) : (
            <span>尚未封存稳定基线</span>
          )}
          {currentRun?.status === "running" && (
            <>
              <span aria-hidden="true">·</span>
              <span style={{ color: t.accent }}>
                评测运行中 {currentRun.progress.completedItems}/{currentRun.progress.totalItems}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-h-0">
        {primaryView === "home" && (
          <EvalHomePanel
            theme={t}
            config={config}
            serverRuntime={serverRuntime}
            accessToken={accessToken}
            onAccessTokenChange={setAccessToken}
            runs={runs}
            currentRun={currentRun}
            comparisons={comparisons}
            errorMessage={workbenchError}
            onStartPreset={handleStartPreset}
            onStopRun={handleStopRun}
            onResumeRun={handleResumeRun}
            onRetryRun={handleRetryRun}
            onOpenConfig={() => setPrimaryView("models")}
            onOpenHistory={() => setPrimaryView("history")}
            onBaselineUpdated={handleBaselineUpdated}
          />
        )}

        {primaryView === "batch0" && (
          <EvalBatch0Panel
            theme={t}
            accessToken={accessToken}
            onOpenConfig={() => setPrimaryView("models")}
          />
        )}

        {primaryView === "models" && (
          <EvalModelConfigPanel
            theme={t}
            config={config}
            serverRuntime={serverRuntime}
            accessToken={accessToken}
            onConfigSaved={(next) => {
              setConfig(next);
            }}
          />
        )}

        {primaryView === "history" && (
          <EvalHistoryComparePanel
            theme={t}
            runs={runs}
            selectedRunId={selectedHistoryRunId}
            accessToken={accessToken}
            onSelectRun={setSelectedHistoryRunId}
            onRefreshRuns={() => {
              void fetchEvalRunsList(accessToken).then((res) => setRuns(res.runs));
            }}
            onResumeRun={handleResumeRun}
            onRetryRun={handleRetryRun}
            onStartRetestFromRun={handleStartRetestFromRun}
          />
        )}

        {primaryView === "advanced" && (
          <div className="flex-1 flex flex-col min-h-0">
            {/* Preserved Specialist Sub-Header */}
            <div
              className="px-4 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-4"
              style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono-code tabular-nums">
                <span className="font-sans font-semibold" style={{ color: t.inkPrimary }}>
                  高级单题调试区
                </span>
                <span aria-hidden="true" style={{ color: t.inkMuted }}>
                  ·
                </span>
                <span style={{ color: t.inkSecondary }}>
                  L0 不变量{" "}
                  <strong style={{ color: l0InvPass === l0Inv.length ? t.success : t.danger }}>
                    {l0InvPass}/{l0Inv.length}
                  </strong>
                </span>
                <span aria-hidden="true" style={{ color: t.inkMuted }}>
                  ·
                </span>
                <span style={{ color: t.inkSecondary }}>
                  诊断缺口 <strong style={{ color: t.accent }}>{l0Gaps}</strong>
                </span>
                <span aria-hidden="true" style={{ color: t.inkMuted }}>
                  ·
                </span>
                <span style={{ color: t.inkSecondary }}>
                  FN 连续结算{" "}
                  <strong
                    style={{ color: fnPass === fnScenarios.length ? t.success : t.danger }}
                  >
                    {fnPass}/{fnScenarios.length}
                  </strong>
                </span>
                <span aria-hidden="true" style={{ color: t.inkMuted }}>
                  ·
                </span>
                <span style={{ color: t.inkSecondary }}>
                  L2 传导 <strong style={{ color: t.success }}>{l2Pass}/{l2Audits.length}</strong>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <label
                  className="inline-flex items-center gap-1.5 text-xs cursor-pointer whitespace-nowrap"
                  style={{ color: t.inkSecondary }}
                >
                  <input
                    type="checkbox"
                    checked={includeHoldoutAdv}
                    onChange={(e) => setIncludeHoldoutAdv(e.target.checked)}
                  />
                  包含 Holdout ({includeHoldoutAdv ? "已开启" : "已隔离"})
                </label>

                <button
                  type="button"
                  onClick={handleExportAdvancedReport}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  style={{
                    backgroundColor: t.accent,
                    color: t.accentTextOnSolid,
                  }}
                >
                  {exportedFlag ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {exportedFlag ? "已导出单题报告" : "导出单题 Markdown"}
                </button>
              </div>
            </div>

            {/* Preserved 7 Specialist Tabs */}
            <nav
              aria-label="高级评测层级导航"
              className="px-4 sm:px-6 border-b flex items-center gap-5 overflow-x-auto"
              style={{ borderColor: t.hairline }}
            >
              {ADVANCED_TABS.map((tab) => {
                const active = activeAdvancedTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveAdvancedTab(tab.id)}
                    aria-current={active ? "page" : undefined}
                    className="relative py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    style={{ color: active ? t.inkPrimary : t.inkMuted }}
                  >
                    {tab.label}
                    {active && (
                      <span
                        className="absolute left-0 right-0 bottom-0 h-[1.5px]"
                        style={{ backgroundColor: t.accent }}
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="flex-1 flex flex-col min-h-0">
              {activeAdvancedTab === "l0" && (
                <EvalL0Panel
                  theme={t}
                  records={l0Records}
                  lastRunLabel={l0RunTime}
                  onRerun={handleRerunL0}
                />
              )}
              {activeAdvancedTab === "fn-pizza" && preVsCurrentDiff && (
                <EvalPizzaFunnelPanel
                  theme={t}
                  scenarios={fnScenarios}
                  diff={preVsCurrentDiff}
                  serverStatus={serverStatus}
                  onRefreshServerStatus={refreshServerStatus}
                />
              )}
              {activeAdvancedTab === "l1-sync" && (
                <EvalSyncAndLoadPanel
                  theme={t}
                  mode="sync"
                  syncCases={syncCases}
                  loadCases={loadCases}
                  manualGrades={manualSyncGrades}
                  onSaveGrade={handleSaveGrade}
                />
              )}
              {activeAdvancedTab === "l1-load" && (
                <EvalSyncAndLoadPanel
                  theme={t}
                  mode="load"
                  syncCases={syncCases}
                  loadCases={loadCases}
                  manualGrades={manualSyncGrades}
                  onSaveGrade={handleSaveGrade}
                />
              )}
              {activeAdvancedTab === "l1-brain" && (
                <EvalBrainAndL2Panel
                  theme={t}
                  mode="brain"
                  brainCases={brainCases}
                  l2Audits={l2Audits}
                />
              )}
              {activeAdvancedTab === "l2" && (
                <EvalBrainAndL2Panel
                  theme={t}
                  mode="l2"
                  brainCases={brainCases}
                  l2Audits={l2Audits}
                />
              )}
              {activeAdvancedTab === "cli" && <EvalCliHelperPanel theme={t} />}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
