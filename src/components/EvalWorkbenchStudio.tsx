import React, { useEffect, useMemo, useState } from "react";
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
import { EvalL0Panel } from "./eval/EvalL0Panel";
import { EvalSyncAndLoadPanel } from "./eval/EvalSyncAndLoadPanel";
import { EvalBrainAndL2Panel } from "./eval/EvalBrainAndL2Panel";
import { EvalCliHelperPanel } from "./eval/EvalCliHelperPanel";
import { EvalPizzaFunnelPanel } from "./eval/EvalPizzaFunnelPanel";

type EvalTabId = "l0" | "fn-pizza" | "l1-sync" | "l1-load" | "l1-brain" | "l2" | "cli";

interface EvalWorkbenchStudioProps {
  theme: PromptStudioTheme;
}

const EVAL_TABS: Array<{ id: EvalTabId; label: string }> = [
  { id: "l0", label: "L0 工程回放" },
  { id: "fn-pizza", label: "漏斗与披萨 (FN-01~15)" },
  { id: "l1-sync", label: "L1-Sync 语义" },
  { id: "l1-load", label: "L1-Load 负载" },
  { id: "l1-brain", label: "L1-Brain 方案与盲评" },
  { id: "l2", label: "L2 跨层传导" },
  { id: "cli", label: "使用指南与 CLI" },
];

export function EvalWorkbenchStudio({ theme: t }: EvalWorkbenchStudioProps) {
  const [activeTab, setActiveTab] = useState<EvalTabId>("l0");
  const [includeHoldout, setIncludeHoldout] = useState(false);
  const [l0Records, setL0Records] = useState<BrowserL0Record[]>(() => runBrowserL0Checks());
  const [l0RunTime, setL0RunTime] = useState<string>(() =>
    new Date().toLocaleTimeString("zh-CN", { hour12: false })
  );
  const [manualSyncGrades, setManualSyncGrades] = useState<
    Record<string, ManualSyncGradeResult>
  >({});
  const [exportedFlag, setExportedFlag] = useState(false);
  const [serverStatus, setServerStatus] = useState<EvalServerStatus | null>(null);

  const refreshServerStatus = () => {
    void fetchEvalServerStatus().then(setServerStatus);
  };

  useEffect(() => {
    refreshServerStatus();
  }, []);

  const fnScenarios = useMemo(() => runBrowserFnScenarios(), []);
  const preVsCurrentDiff = useMemo(() => getBrowserPreVsCurrentDiff(), []);
  const syncCases = useMemo(
    () => buildBrowserSyncCases(includeHoldout),
    [includeHoldout]
  );
  const loadCases = useMemo(() => buildBrowserLoadCases(), []);
  const brainCases = useMemo(
    () => buildBrowserBrainCases(includeHoldout),
    [includeHoldout]
  );
  const l2Audits = useMemo(() => runBrowserL2Audits(), []);

  const l0Inv = l0Records.filter((x) => x.severity === "invariant");
  const l0InvPass = l0Inv.filter((x) => x.outcome.passed).length;
  const l0Gaps = l0Records.filter(
    (x) => x.severity === "diagnostic_gap" && !x.outcome.passed
  ).length;
  const fnPass = fnScenarios.filter((x) => x.replay.passed).length;
  const l2Pass = l2Audits.filter((x) => x.record.passed).length;

  const gradedValues = Object.values(manualSyncGrades);
  const gradedFmtPass = gradedValues.filter((g) => g.formatValid).length;
  const gradedSemPass = gradedValues.filter((g) => g.semanticPassed).length;

  const handleRerunL0 = () => {
    setL0Records(runBrowserL0Checks());
    setL0RunTime(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
  };

  const handleSaveGrade = (caseId: string, result: ManualSyncGradeResult) => {
    setManualSyncGrades((prev) => ({ ...prev, [caseId]: result }));
  };

  const handleExportReport = () => {
    const md = exportBrowserMarkdownReport({
      l0: l0Records,
      syncCases,
      loadCases,
      brainCases,
      l2Audits,
      manualSyncGrades,
      includeHoldout,
    });
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nde-eval-report-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setExportedFlag(true);
    window.setTimeout(() => setExportedFlag(false), 1800);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0" style={{ backgroundColor: t.panelBg }}>
      {/* Sub-header: concise metrics strip + primary actions (zero pill clutter) */}
      <div
        className="px-4 sm:px-6 py-3 border-b flex flex-wrap items-center justify-between gap-4"
        style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono-code tabular-nums">
          <span className="font-sans font-semibold text-[13px]" style={{ color: t.inkPrimary }}>
            离线评测台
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
            <strong style={{ color: fnPass === fnScenarios.length ? t.success : t.danger }}>
              {fnPass}/{fnScenarios.length}
            </strong>
          </span>
          <span aria-hidden="true" style={{ color: t.inkMuted }}>
            ·
          </span>
          <span style={{ color: t.inkSecondary }}>
            L2 传导 <strong style={{ color: t.success }}>{l2Pass}/{l2Audits.length}</strong>
          </span>
          {gradedValues.length > 0 && (
            <>
              <span aria-hidden="true" style={{ color: t.inkMuted }}>
                ·
              </span>
              <span style={{ color: t.inkSecondary }}>
                手动判卷 格式 {gradedFmtPass}/{gradedValues.length} / 语义 {gradedSemPass}/{gradedValues.length}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <label
            className="inline-flex items-center gap-1.5 text-xs cursor-pointer whitespace-nowrap"
            style={{ color: t.inkSecondary }}
          >
            <input
              type="checkbox"
              checked={includeHoldout}
              onChange={(e) => setIncludeHoldout(e.target.checked)}
            />
            包含 Holdout ({includeHoldout ? "已开启" : "已隔离"})
          </label>

          <button
            type="button"
            onClick={handleExportReport}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap"
            style={{
              backgroundColor: t.accent,
              color: t.accentTextOnSolid,
            }}
          >
            {exportedFlag ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
            {exportedFlag ? "已导出报告" : "导出 Markdown 报告"}
          </button>
        </div>
      </div>

      {/* Eval Layer Navigation Bar */}
      <nav
        aria-label="评测层级导航"
        className="px-4 sm:px-6 border-b flex items-center gap-5 overflow-x-auto"
        style={{ borderColor: t.hairline }}
      >
        {EVAL_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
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

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-h-0">
        {activeTab === "l0" && (
          <EvalL0Panel
            theme={t}
            records={l0Records}
            lastRunLabel={l0RunTime}
            onRerun={handleRerunL0}
          />
        )}
        {activeTab === "fn-pizza" && (
          <EvalPizzaFunnelPanel
            theme={t}
            scenarios={fnScenarios}
            diff={preVsCurrentDiff}
            serverStatus={serverStatus}
            onRefreshServerStatus={refreshServerStatus}
          />
        )}
        {activeTab === "l1-sync" && (
          <EvalSyncAndLoadPanel
            theme={t}
            mode="sync"
            syncCases={syncCases}
            loadCases={loadCases}
            manualGrades={manualSyncGrades}
            onSaveGrade={handleSaveGrade}
          />
        )}
        {activeTab === "l1-load" && (
          <EvalSyncAndLoadPanel
            theme={t}
            mode="load"
            syncCases={syncCases}
            loadCases={loadCases}
            manualGrades={manualSyncGrades}
            onSaveGrade={handleSaveGrade}
          />
        )}
        {activeTab === "l1-brain" && (
          <EvalBrainAndL2Panel
            theme={t}
            mode="brain"
            brainCases={brainCases}
            l2Audits={l2Audits}
          />
        )}
        {activeTab === "l2" && (
          <EvalBrainAndL2Panel
            theme={t}
            mode="l2"
            brainCases={brainCases}
            l2Audits={l2Audits}
          />
        )}
        {activeTab === "cli" && <EvalCliHelperPanel theme={t} />}
      </div>
    </div>
  );
}
