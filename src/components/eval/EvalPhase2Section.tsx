import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Lock,
  Play,
  RefreshCw,
} from "lucide-react";
import type { PromptStudioTheme } from "../PromptPreviewStudio";
import {
  exportPhase2RunArtifact,
  fetchPhase2Catalog,
  fetchPhase2RunDetail,
  runPhase2Exp0Offline,
  runPhase2Exp1Sync,
  runPhase2Exp2Brain,
  type Phase2Catalog,
  type Phase2Exp0Report,
  type Phase2Exp1RunRecord,
  type Phase2Exp2RunRecord,
} from "../../utils/evalWorkbenchClient";

interface EvalPhase2SectionProps {
  theme: PromptStudioTheme;
  accessToken: string;
  onOpenConfig: () => void;
}

function triggerDownload(filename: string, mimeType: string, content: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function EvalPhase2Section({
  theme: t,
  accessToken,
  onOpenConfig,
}: EvalPhase2SectionProps) {
  const [catalog, setCatalog] = useState<Phase2Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Exp 0 state (0 HTTP)
  const [exp0Running, setExp0Running] = useState(false);
  const [exp0Report, setExp0Report] = useState<Phase2Exp0Report | null>(null);
  const [exp0Markdown, setExp0Markdown] = useState<{ filename: string; markdown: string } | null>(
    null
  );
  const [expandedProbeId, setExpandedProbeId] = useState<string | null>(null);

  // Exp 1 state (<= 20 Sync, 0 Brain, 0 Prose)
  const [selectedChains, setSelectedChains] = useState<string[]>([
    "SYNC-R1",
    "SYNC-R2",
    "SYNC-R4",
    "SYNC-R5",
    "SYNC-P1",
    "SYNC-P2A",
    "SYNC-P2B",
  ]);
  const [expectedSyncModel, setExpectedSyncModel] = useState("");
  const [exp1MaxCalls, setExp1MaxCalls] = useState("18");
  const [exp1ContinueAfterWakeup, setExp1ContinueAfterWakeup] = useState(false);
  const [exp1SimulateD0, setExp1SimulateD0] = useState(false);
  const [exp1Running, setExp1Running] = useState(false);
  const [activeExp1Run, setActiveExp1Run] = useState<Phase2Exp1RunRecord | null>(null);

  // Exp 2 state (Hard Cap <= 4 Brain, 0 Sync, 0 Prose)
  const [selectedExp2Cases, setSelectedExp2Cases] = useState<string[]>(["EXP2-P1A", "EXP2-P1B"]);
  const [selectedExp1Snaps, setSelectedExp1Snaps] = useState<
    Array<{ exp1RunId: string; chainId: string; turnIndex: number }>
  >([]);
  const [expectedBrainModel, setExpectedBrainModel] = useState("");
  const [showPromptDiff, setShowPromptDiff] = useState(false);
  const [exp2Running, setExp2Running] = useState(false);
  const [activeExp2Run, setActiveExp2Run] = useState<Phase2Exp2RunRecord | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchPhase2Catalog(accessToken);
      setCatalog(res.catalog);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加载 Phase 2 实验目录失败。");
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const handleRunExp0 = async () => {
    setExp0Running(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await runPhase2Exp0Offline(accessToken);
      setExp0Report(res.report);
      setExp0Markdown({ filename: res.filename, markdown: res.markdown });
      setNoticeMsg(
        `Exp 0 离线套件完成（0 HTTP）：${res.report.probes.filter((p) => p.passed).length}/${res.report.probes.length} 通过，指纹 ${res.report.summaryHash}。`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "运行 Exp 0 离线探针失败。");
    } finally {
      setExp0Running(false);
    }
  };

  const exp1PlannedTurns = useMemo(() => {
    if (!catalog) return 0;
    const set = new Set(selectedChains);
    return catalog.exp1.chains
      .filter((c) => set.has(c.chainId))
      .reduce((acc, c) => acc + c.turnCount, 0);
  }, [catalog, selectedChains]);

  const handleToggleChain = (chainId: string) => {
    setSelectedChains((prev) =>
      prev.includes(chainId) ? prev.filter((id) => id !== chainId) : [...prev, chainId]
    );
  };

  const handleRunExp1 = async () => {
    if (selectedChains.length === 0) {
      setErrorMsg("请至少选择 1 条 Exp 1 诊断链。");
      return;
    }
    setExp1Running(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const parsedMax = Number(exp1MaxCalls);
      const res = await runPhase2Exp1Sync(
        {
          chainIds: selectedChains,
          expectedSyncModel: expectedSyncModel.trim() || undefined,
          maxCalls: Number.isFinite(parsedMax) && parsedMax >= 1 ? Math.min(20, Math.round(parsedMax)) : 18,
          stopOnBrainWakeup: !exp1ContinueAfterWakeup,
          continueAfterWakeup: exp1ContinueAfterWakeup,
          simulateD0Exposure: exp1SimulateD0,
        },
        accessToken
      );
      setActiveExp1Run(res.run);
      setNoticeMsg(
        `Exp 1 完成（${res.run.runId}）：状态=${res.run.status}，实际 HTTP=${res.run.metrics.actualHttpDispatches}，唤醒前真实 ${res.run.metrics.preWakeupReal.okTurns}/${res.run.metrics.preWakeupReal.executedTurns}。`
      );
      void loadCatalog();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "执行 Exp 1 Sync 诊断包失败。");
    } finally {
      setExp1Running(false);
    }
  };

  const totalExp2Selected = selectedExp2Cases.length + selectedExp1Snaps.length;

  const handleToggleExp2Case = (caseId: string) => {
    setSelectedExp2Cases((prev) => {
      if (prev.includes(caseId)) return prev.filter((id) => id !== caseId);
      if (prev.length + selectedExp1Snaps.length >= 4) return prev;
      return [...prev, caseId];
    });
  };

  const handleToggleExp1Snap = (exp1RunId: string, chainId: string, turnIndex: number) => {
    setSelectedExp1Snaps((prev) => {
      const exists = prev.some(
        (s) => s.exp1RunId === exp1RunId && s.chainId === chainId && s.turnIndex === turnIndex
      );
      if (exists) {
        return prev.filter(
          (s) => !(s.exp1RunId === exp1RunId && s.chainId === chainId && s.turnIndex === turnIndex)
        );
      }
      if (selectedExp2Cases.length + prev.length >= 4) return prev;
      return [...prev, { exp1RunId, chainId, turnIndex }];
    });
  };

  const handleRunExp2 = async () => {
    if (totalExp2Selected === 0 || totalExp2Selected > 4) {
      setErrorMsg("Exp 2 严格要求选择 1～4 项（硬上限 <= 4 次 Brain 调用）。");
      return;
    }
    setExp2Running(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await runPhase2Exp2Brain(
        {
          caseIds: selectedExp2Cases,
          exp1Snapshots: selectedExp1Snaps.length > 0 ? selectedExp1Snaps : undefined,
          expectedBrainModel: expectedBrainModel.trim() || undefined,
          maxCalls: totalExp2Selected,
        },
        accessToken
      );
      setActiveExp2Run(res.run);
      setNoticeMsg(
        `Exp 2 完成（${res.run.runId}）：状态=${res.run.status}，实际 HTTP=${res.run.metrics.actualHttpDispatches}/${res.run.hardMaxCalls}，成功 ${res.run.metrics.okCases}/${res.run.metrics.totalSelectedCases}。`
      );
      void loadCatalog();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "执行 Exp 2 定点 Brain 对照失败。");
    } finally {
      setExp2Running(false);
    }
  };

  const handleExportRun = async (runId: string, kind: "report_md" | "raw_json") => {
    setErrorMsg(null);
    try {
      const out = await exportPhase2RunArtifact(runId, kind, accessToken);
      triggerDownload(out.filename, out.mimeType, out.content);
      setNoticeMsg(`已导出：${out.filename}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "导出 Phase 2 报告失败。");
    }
  };

  const handleLoadSavedRun = async (runId: string) => {
    setErrorMsg(null);
    try {
      const res = await fetchPhase2RunDetail(runId, accessToken);
      if (res.run.kind === "phase2_exp1_sync") {
        setActiveExp1Run(res.run);
      } else {
        setActiveExp2Run(res.run);
      }
      setNoticeMsg(`已加载历史记录：${runId}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "读取 Phase 2 历史记录失败。");
    }
  };

  const availableExp1Snaps = useMemo(() => {
    if (!catalog) return [];
    const list: Array<{
      exp1RunId: string;
      chainId: string;
      turnIndex: number;
      floor: number;
      captureReason: string;
      snapshotCategory: string;
      snapshotCategoryLabel: string;
      wakeKind: string;
      funnelAfter: string;
    }> = [];
    for (const r of catalog.recentRuns) {
      if (r.kind === "phase2_exp1_sync" && r.availableExp1Snapshots) {
        for (const s of r.availableExp1Snapshots) {
          list.push({ exp1RunId: r.runId, ...s });
        }
      }
    }
    return list.slice(0, 12);
  }, [catalog]);

  if (loading && !catalog) {
    return (
      <div className="p-4 text-xs" style={{ color: t.inkMuted }}>
        正在加载 Phase 2（Exp 0 / Exp 1 / Exp 2）实验清单...
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5" data-testid="phase2-experiment-section">
      {/* Header notice */}
      <div
        className="p-3 border rounded-md flex flex-wrap items-center justify-between gap-2"
        style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
      >
        <div className="text-xs leading-relaxed" style={{ color: t.inkSecondary }}>
          <span className="font-semibold" style={{ color: t.inkPrimary }}>
            Phase 2 极简诊断工具（零生产修改 · 严格单次派发守卫）
          </span>
          ：Exp 0 严格 0 HTTP；Exp 1 仅调 Sync（硬上限 &le; 20 次，0 Brain / 0 Prose）；Exp 2 仅调
          Brain（硬上限 &le; 4 次，0 Sync / 0 Prose）。不自行触发任何付费调用，均需手动点击运行。
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadCatalog()}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border rounded cursor-pointer"
            style={{ borderColor: t.hairline, color: t.inkSecondary }}
          >
            <RefreshCw className="w-3 h-3" />
            刷新目录
          </button>
          <button
            type="button"
            onClick={onOpenConfig}
            className="px-2.5 py-1 text-xs border rounded cursor-pointer"
            style={{ borderColor: t.hairline, color: t.inkSecondary }}
          >
            模型配置
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          className="px-3 py-2 text-xs border rounded flex items-center gap-1.5"
          style={{ borderColor: t.danger, color: t.danger, backgroundColor: t.surfaceSubtle }}
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div
          className="px-3 py-2 text-xs border rounded flex items-center gap-1.5"
          style={{ borderColor: t.hairline, color: t.inkPrimary, backgroundColor: t.surfaceSubtle }}
        >
          <Check className="w-3.5 h-3.5 shrink-0" style={{ color: t.success }} />
          {noticeMsg}
        </div>
      )}

      {/* ================================================================= */}
      {/* SECTION 1: EXP 0 OFFLINE PROBES (0 HTTP)                          */}
      {/* ================================================================= */}
      <section
        className="border rounded-md overflow-hidden"
        style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
      >
        <div
          className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2"
          style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
        >
          <div>
            <h3 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
              Exp 0 · 确定性离线探针套件（8 项探针 · 严格 0 HTTP）
            </h3>
            <p className="text-[11px] mt-0.5" style={{ color: t.inkMuted }}>
              直接调用现行生产函数复现 2 项独立审计发现（跨场同目标 Prompt 纵深折损与单变量对照、常规
              replan_now 跨轮覆盖）、5 项全链路机制探针与 1 项生产焦点语义退化追踪（EXP0-08）。
            </p>
          </div>
          <div className="flex items-center gap-2">
            {exp0Markdown && (
              <button
                type="button"
                onClick={() =>
                  triggerDownload(
                    exp0Markdown.filename,
                    "text/markdown;charset=utf-8",
                    exp0Markdown.markdown
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border rounded cursor-pointer"
                style={{ borderColor: t.hairline, color: t.inkSecondary }}
              >
                <Download className="w-3.5 h-3.5" />
                导出 Exp 0 (.md)
              </button>
            )}
            <button
              type="button"
              disabled={exp0Running}
              onClick={() => void handleRunExp0()}
              data-testid="phase2-run-exp0-btn"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer"
              style={{
                backgroundColor: t.accent,
                color: t.accentTextOnSolid,
                opacity: exp0Running ? 0.6 : 1,
              }}
            >
              <Play className="w-3.5 h-3.5" />
              {exp0Running ? "运行中..." : "运行 Exp 0（0 HTTP）"}
            </button>
          </div>
        </div>

        {exp0Report ? (
          <div className="p-3 flex flex-col gap-2" data-testid="phase2-exp0-results">
            <div
              className="text-[11px] font-mono-code flex flex-wrap items-center gap-4"
              style={{ color: t.inkMuted }}
            >
              <span>HTTP 请求: 0</span>
              <span>
                全部通过:{" "}
                <strong style={{ color: exp0Report.allPassed ? t.success : t.danger }}>
                  {String(exp0Report.allPassed)}
                </strong>
              </span>
              <span>摘要指纹: {exp0Report.summaryHash}</span>
            </div>
            <div className="divide-y border rounded" style={{ borderColor: t.hairline }}>
              {exp0Report.probes.map((p) => {
                const expanded = expandedProbeId === p.probeId;
                return (
                  <div key={p.probeId} className="p-2.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setExpandedProbeId(expanded ? null : p.probeId)}
                      className="w-full text-left flex items-start justify-between gap-2 cursor-pointer"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        {expanded ? (
                          <ChevronDown className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium" style={{ color: t.inkPrimary }}>
                            <span className="font-mono-code mr-1.5">{p.probeId}</span>
                            {p.title}
                          </div>
                          <div className="text-[11px] mt-0.5" style={{ color: t.inkSecondary }}>
                            {p.keyFinding}
                          </div>
                        </div>
                      </div>
                      <span
                        className="font-mono-code text-[11px] shrink-0"
                        style={{ color: p.passed ? t.success : t.danger }}
                      >
                        {p.passed ? "PASS" : "FAIL"}
                      </span>
                    </button>
                    {expanded && (
                      <pre
                        className="mt-2 p-2 text-[11px] font-mono-code rounded overflow-x-auto max-h-60 overflow-y-auto"
                        style={{ backgroundColor: t.surfaceSubtle, color: t.inkSecondary }}
                      >
                        {JSON.stringify(p.details, null, 2)}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="p-3 text-xs" style={{ color: t.inkMuted }}>
            点击「运行 Exp 0（0 HTTP）」立即在本地执行 8 项离线探针，并查看实际 `buildBrainTickPrompt`
            差异、生产焦点语义退化追踪（EXP0-08）与五层审计细节。
          </div>
        )}
      </section>

      {/* ================================================================= */}
      {/* SECTION 2: EXP 1 REAL SYNC DIAGNOSTIC PACK (<= 20 SYNC, 0 BRAIN)  */}
      {/* ================================================================= */}
      {catalog && (
        <section
          className="border rounded-md overflow-hidden"
          style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
        >
          <div
            className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2"
            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
          >
            <div>
              <h3 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                Exp 1 · 真实 Sync 诊断包（7 链共 {catalog.exp1.totalTurnsAcrossAllChains} 轮 · 硬上限{" "}
                &le; {catalog.exp1.hardMaxCalls} 次 Sync · 0 Brain / 0 Prose）
              </h3>
              <p className="text-[11px] mt-0.5" style={{ color: t.inkMuted }}>
                当前 Sync 通道：
                <span className="font-mono-code">
                  {catalog.exp1.syncPreflight.effectiveModel || "(未配置)"}
                </span>{" "}
                ({catalog.exp1.syncPreflight.ready ? "就绪" : "未就绪"}) · 默认首次自然唤醒即硬停，严禁将唤醒后反事实续跑与唤醒前真实链混算。
              </p>
            </div>
            <button
              type="button"
              disabled={exp1Running || selectedChains.length === 0}
              onClick={() => void handleRunExp1()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer"
              style={{
                backgroundColor: t.accent,
                color: t.accentTextOnSolid,
                opacity: exp1Running || selectedChains.length === 0 ? 0.55 : 1,
              }}
            >
              <Play className="w-3.5 h-3.5" />
              {exp1Running
                ? "执行 Sync 诊断中..."
                : `执行 Exp 1（已选 ${selectedChains.length} 链 / 最多 ${Math.min(
                    Number(exp1MaxCalls) || 18,
                    exp1PlannedTurns
                  )} 次 Sync）`}
            </button>
          </div>

          <div className="p-3 flex flex-col gap-3">
            {/* Chain selection grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {catalog.exp1.chains.map((ch) => {
                const checked = selectedChains.includes(ch.chainId);
                return (
                  <label
                    key={ch.chainId}
                    className="p-2.5 border rounded flex items-start gap-2 cursor-pointer text-xs"
                    style={{
                      borderColor: checked ? t.accent : t.hairline,
                      backgroundColor: checked ? t.surfaceSubtle : "transparent",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleChain(ch.chainId)}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-code font-medium" style={{ color: t.inkPrimary }}>
                          {ch.chainId}
                        </span>
                        <span className="font-mono-code text-[11px]" style={{ color: t.inkMuted }}>
                          {ch.turnCount} 轮 · 初始 {ch.initialFunnelMode}
                        </span>
                      </div>
                      <div className="text-[11px] mt-0.5" style={{ color: t.inkSecondary }}>
                        {ch.title}
                      </div>
                      <div className="text-[10px] font-mono-code mt-0.5" style={{ color: t.inkMuted }}>
                        来源: {ch.stateOrigin}
                        {ch.parallelPairGroup ? ` · 同初始态平行组 (${ch.initialStateFingerprint.slice(0, 8)})` : ""}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            {/* Exp 1 controls */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs pt-2 border-t" style={{ borderColor: t.hairline }}>
              <div className="flex items-center gap-1.5">
                <Lock className="w-3 h-3 shrink-0" style={{ color: t.inkMuted }} />
                <input
                  type="text"
                  value={expectedSyncModel}
                  onChange={(e) => setExpectedSyncModel(e.target.value)}
                  placeholder="预期 Sync 模型锁（建议锁定）"
                  className="flex-1 min-w-0 px-2 py-1 text-[11px] font-mono-code border rounded bg-transparent"
                  style={{ borderColor: t.hairline, color: t.inkPrimary }}
                />
                {catalog.exp1.syncPreflight.effectiveModel && (
                  <button
                    type="button"
                    onClick={() => setExpectedSyncModel(catalog.exp1.syncPreflight.effectiveModel)}
                    className="px-2 py-1 text-[11px] border rounded cursor-pointer whitespace-nowrap"
                    style={{ borderColor: t.hairline, color: t.inkSecondary }}
                  >
                    锁定当前
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <span style={{ color: t.inkMuted }}>maxCalls (1–20):</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={exp1MaxCalls}
                  onChange={(e) => setExp1MaxCalls(e.target.value)}
                  className="w-16 px-2 py-1 text-[11px] font-mono-code border rounded bg-transparent"
                  style={{ borderColor: t.hairline, color: t.inkPrimary }}
                />
              </div>

              <div className="flex flex-col gap-1 text-[11px]" style={{ color: t.inkSecondary }}>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exp1ContinueAfterWakeup}
                    onChange={(e) => setExp1ContinueAfterWakeup(e.target.checked)}
                  />
                  唤醒后继续反事实续跑（独立标注，绝不混入唤醒前口径）
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exp1SimulateD0}
                    onChange={(e) => setExp1SimulateD0(e.target.checked)}
                  />
                  模拟 @D0 曝光（默认关闭，不伪造历史曝光）
                </label>
              </div>
            </div>

            {/* Active Exp 1 Run Summary */}
            {activeExp1Run && (
              <div className="border rounded p-3 flex flex-col gap-2 text-xs" style={{ borderColor: t.hairline }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono-code" style={{ color: t.inkPrimary }}>
                    {activeExp1Run.runId} · status={activeExp1Run.status} · HTTP=
                    {activeExp1Run.metrics.actualHttpDispatches}/{activeExp1Run.maxCalls}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleExportRun(activeExp1Run.runId, "report_md")}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border rounded cursor-pointer"
                      style={{ borderColor: t.hairline, color: t.inkSecondary }}
                    >
                      <Download className="w-3 h-3" />
                      导出报告 (.md)
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportRun(activeExp1Run.runId, "raw_json")}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border rounded cursor-pointer"
                      style={{ borderColor: t.hairline, color: t.inkSecondary }}
                    >
                      <Download className="w-3 h-3" />
                      脱敏 JSON
                    </button>
                  </div>
                </div>
                {activeExp1Run.stopReason && (
                  <div className="text-[11px]" style={{ color: t.danger }}>
                    停止/拦截原因：{activeExp1Run.stopReason}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono-code">
                  <div className="p-2 rounded" style={{ backgroundColor: t.surfaceSubtle }}>
                    <div className="font-semibold" style={{ color: t.inkPrimary }}>
                      唤醒前真实链 (pre_wakeup_real)
                    </div>
                    <div style={{ color: t.inkSecondary }}>
                      执行 {activeExp1Run.metrics.preWakeupReal.executedTurns} · 通过{" "}
                      {activeExp1Run.metrics.preWakeupReal.okTurns} · 唤醒{" "}
                      {activeExp1Run.metrics.preWakeupReal.wakeupCount} · 冷却压软重编{" "}
                      {activeExp1Run.metrics.preWakeupReal.softHeldByCooldownCount}
                    </div>
                    <div style={{ color: t.inkMuted }}>
                      player_stance 挂载/返回:{" "}
                      {activeExp1Run.metrics.preWakeupReal.playerStanceMountedTurns}/
                      {activeExp1Run.metrics.preWakeupReal.playerStanceReturnedTurns} | d0_pressure:{" "}
                      {activeExp1Run.metrics.preWakeupReal.d0PressureMountedTurns}/
                      {activeExp1Run.metrics.preWakeupReal.d0PressureReturnedTurns}
                    </div>
                  </div>
                  <div className="p-2 rounded" style={{ backgroundColor: t.surfaceSubtle }}>
                    <div className="font-semibold" style={{ color: t.inkPrimary }}>
                      唤醒后反事实续跑 (counterfactual_post_wakeup)
                    </div>
                    <div style={{ color: t.inkSecondary }}>
                      执行 {activeExp1Run.metrics.counterfactualPostWakeup.executedTurns} · 通过{" "}
                      {activeExp1Run.metrics.counterfactualPostWakeup.okTurns} · 唤醒{" "}
                      {activeExp1Run.metrics.counterfactualPostWakeup.wakeupCount}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* ================================================================= */}
      {/* SECTION 3: EXP 2 TARGETED BRAIN COMPARISON (HARD CAP <= 4)        */}
      {/* ================================================================= */}
      {catalog && (
        <section
          className="border rounded-md overflow-hidden"
          style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
        >
          <div
            className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2"
            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
          >
            <div>
              <h3 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                Exp 2 · 定点 Brain 成对对照实验（硬上限 &le; {catalog.exp2.hardMaxCalls} 次 Brain ·
                0 Sync / 0 Prose）
              </h3>
              <p className="text-[11px] mt-0.5" style={{ color: t.inkMuted }}>
                当前 Brain 通道：
                <span className="font-mono-code">
                  {catalog.exp2.brainPreflight.effectiveModel || "(未配置)"}
                </span>{" "}
                ({catalog.exp2.brainPreflight.ready ? "就绪" : "未就绪"}) · 冻结样本{" "}
                <span className="font-mono-code">
                  {catalog.exp2.assetProof.chainId}/{catalog.exp2.assetProof.sparkId}
                </span>{" "}
                · 优先主配对为 EXP2-P1A（真实跨场基底）vs EXP2-P1B（单变量人工研究干预 / 能力上限对照，非生产漏斗证据）。
              </p>
            </div>
            <button
              type="button"
              disabled={exp2Running || totalExp2Selected === 0 || totalExp2Selected > 4}
              onClick={() => void handleRunExp2()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer"
              style={{
                backgroundColor: t.accent,
                color: t.accentTextOnSolid,
                opacity: exp2Running || totalExp2Selected === 0 || totalExp2Selected > 4 ? 0.55 : 1,
              }}
            >
              <Play className="w-3.5 h-3.5" />
              {exp2Running
                ? "执行 Brain 对照中..."
                : `执行 Exp 2（已选 ${totalExp2Selected} / 4 次 Brain）`}
            </button>
          </div>

          <div className="p-3 flex flex-col gap-3">
            {/* P1A vs P1B Precomputed Single-Variable Ordered Prompt Diff (0 HTTP) */}
            <div className="border rounded" style={{ borderColor: t.hairline }}>
              <button
                type="button"
                onClick={() => setShowPromptDiff((v) => !v)}
                data-testid="phase2-toggle-prompt-diff"
                className="w-full px-3 py-2 flex items-center justify-between text-xs cursor-pointer"
                style={{ backgroundColor: t.surfaceSubtle, color: t.inkPrimary }}
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  {showPromptDiff ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                  预计算有序 Prompt Diff：EXP2-P1A（真实跨场基底）vs EXP2-P1B（单变量人工干预）
                </span>
                <span className="font-mono-code text-[11px]" style={{ color: t.inkMuted }}>
                  单变量校验={catalog.exp2.singleVariableCheck.valid ? "PASS" : "FAIL"} · 删改=
                  {catalog.exp2.pairedPromptDiff.deletedLineCount ?? 0}行 · 新增=
                  {catalog.exp2.pairedPromptDiff.insertedLineCount ?? 0}行 · 重排=
                  {String(Boolean(catalog.exp2.pairedPromptDiff.hasOrderingChange))}
                </span>
              </button>
              {showPromptDiff && (
                <div
                  className="p-3 text-[11px] font-mono-code flex flex-col gap-2 border-t"
                  style={{ borderColor: t.hairline }}
                  data-testid="phase2-prompt-diff-panel"
                >
                  <div className="p-2 rounded leading-relaxed" style={{ backgroundColor: t.surfaceSubtle, color: t.inkSecondary }}>
                    <div>
                      1) 真实生产结算焦点（未覆盖）：「{catalog.exp2.threeFocusStates.productionSettledFocus.label}」（来源 {catalog.exp2.threeFocusStates.productionSettledFocus.sourceSparkId}）
                    </div>
                    <div>
                      2) 研究侧人工语义上限对照（非生产证据）：「{catalog.exp2.threeFocusStates.researchManualFocusUpperBound.label}」
                    </div>
                    <div>
                      3) 玩家实际投入目标：{catalog.exp2.threeFocusStates.playerActualInvestedTarget.label}
                    </div>
                  </div>
                  <div style={{ color: t.inkSecondary }}>
                    System一致={String(catalog.exp2.pairedPromptDiff.systemIdentical)} | A=
                    {catalog.exp2.pairedPromptDiff.aUserChars}字 / B=
                    {catalog.exp2.pairedPromptDiff.bUserChars}字 | 大披萨纵深: A=
                    {String(catalog.exp2.pairedPromptDiff.aHasBigPizzaDepth)} / B=
                    {String(catalog.exp2.pairedPromptDiff.bHasBigPizzaDepth)}
                  </div>
                  <div>
                    <div className="font-semibold mb-1" style={{ color: t.success }}>
                      单变量主配对有序 Diff（EXP2-P1A vs EXP2-P1B，仅允许干预区新增）：
                    </div>
                    <pre
                      className="p-2 rounded overflow-x-auto whitespace-pre-wrap"
                      style={{ backgroundColor: t.surfaceSubtle, color: t.inkSecondary }}
                    >
                      {catalog.exp2.pairedPromptDiff.orderedDiffText || "(无)"}
                    </pre>
                  </div>
                  <div>
                    <div className="font-semibold mb-1" style={{ color: t.danger }}>
                      对照参考：完整生产调度路径（EXP2-P1A vs EXP2-P1-PATH-CF，含{" "}
                      {catalog.exp2.fullPipelineConfoundedVariables.length} 类综合混杂变量，删改=
                      {catalog.exp2.fullPipelinePathDiff.deletedLineCount ?? 0}行，重排=
                      {String(Boolean(catalog.exp2.fullPipelinePathDiff.hasOrderingChange))}）：
                    </div>
                    <pre
                      className="p-2 rounded overflow-x-auto whitespace-pre-wrap max-h-48 overflow-y-auto"
                      style={{ backgroundColor: t.surfaceSubtle, color: t.inkMuted }}
                    >
                      {catalog.exp2.fullPipelinePathDiff.orderedDiffText || "(无)"}
                    </pre>
                  </div>
                </div>
              )}
            </div>

            {/* Case selection list */}
            <div className="flex flex-col gap-2">
              {catalog.exp2.cases.map((c) => {
                const checked = selectedExp2Cases.includes(c.caseId);
                const disabled = !checked && totalExp2Selected >= 4;
                return (
                  <label
                    key={c.caseId}
                    className="p-2.5 border rounded flex items-start gap-2 text-xs"
                    style={{
                      borderColor: checked ? t.accent : t.hairline,
                      backgroundColor: checked ? t.surfaceSubtle : "transparent",
                      opacity: disabled ? 0.5 : 1,
                      cursor: disabled ? "not-allowed" : "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => handleToggleExp2Case(c.caseId)}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono-code font-medium" style={{ color: t.inkPrimary }}>
                          {c.caseId} · {c.title}
                        </span>
                        <span className="font-mono-code text-[11px]" style={{ color: t.inkMuted }}>
                          {c.originLabel || c.origin} · 大披萨纵深={String(c.hasBigPizzaDepth)}
                        </span>
                      </div>
                      <div className="text-[11px] mt-0.5" style={{ color: t.inkSecondary }}>
                        {c.originNote}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            {/* Optional Import from saved Exp 1 Snapshots (Strictly 3-Way Classified) */}
            {availableExp1Snaps.length > 0 && (
              <div className="pt-2 border-t flex flex-col gap-1.5" style={{ borderColor: t.hairline }}>
                <div className="text-[11px] font-medium" style={{ color: t.inkPrimary }}>
                  或按需导入已保存的 Exp 1 快照（严格区分：自然唤醒点 / 未唤醒末轮条件测试 / 唤醒后反事实；仍计入总硬上限 &le; 4 次 Brain）：
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                  {availableExp1Snaps.map((s) => {
                    const checked = selectedExp1Snaps.some(
                      (x) =>
                        x.exp1RunId === s.exp1RunId &&
                        x.chainId === s.chainId &&
                        x.turnIndex === s.turnIndex
                    );
                    const disabled = !checked && totalExp2Selected >= 4;
                    return (
                      <label
                        key={`${s.exp1RunId}_${s.chainId}_${s.turnIndex}`}
                        className="px-2 py-1.5 border rounded flex items-center gap-2 text-[11px] font-mono-code"
                        style={{
                          borderColor: checked ? t.accent : t.hairline,
                          opacity: disabled ? 0.5 : 1,
                          cursor: disabled ? "not-allowed" : "pointer",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => handleToggleExp1Snap(s.exp1RunId, s.chainId, s.turnIndex)}
                        />
                        <span className="truncate">
                          [{s.snapshotCategoryLabel}] {s.exp1RunId} · {s.chainId} T{s.turnIndex} (F
                          {s.floor}, {s.wakeKind})
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Brain model lock */}
            <div className="flex items-center gap-2 pt-2 border-t text-xs" style={{ borderColor: t.hairline }}>
              <Lock className="w-3 h-3 shrink-0" style={{ color: t.inkMuted }} />
              <input
                type="text"
                value={expectedBrainModel}
                onChange={(e) => setExpectedBrainModel(e.target.value)}
                placeholder="预期 Brain 模型锁（建议锁定以防误调）"
                className="flex-1 min-w-0 px-2 py-1 text-[11px] font-mono-code border rounded bg-transparent"
                style={{ borderColor: t.hairline, color: t.inkPrimary }}
              />
              {catalog.exp2.brainPreflight.effectiveModel && (
                <button
                  type="button"
                  onClick={() => setExpectedBrainModel(catalog.exp2.brainPreflight.effectiveModel)}
                  className="px-2 py-1 text-[11px] border rounded cursor-pointer whitespace-nowrap"
                  style={{ borderColor: t.hairline, color: t.inkSecondary }}
                >
                  锁定当前
                </button>
              )}
            </div>

            {/* Active Exp 2 Run Summary */}
            {activeExp2Run && (
              <div className="border rounded p-3 flex flex-col gap-2 text-xs" style={{ borderColor: t.hairline }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono-code" style={{ color: t.inkPrimary }}>
                    {activeExp2Run.runId} · status={activeExp2Run.status} · HTTP=
                    {activeExp2Run.metrics.actualHttpDispatches}/{activeExp2Run.hardMaxCalls}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleExportRun(activeExp2Run.runId, "report_md")}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border rounded cursor-pointer"
                      style={{ borderColor: t.hairline, color: t.inkSecondary }}
                    >
                      <Download className="w-3 h-3" />
                      导出对照报告 (.md)
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportRun(activeExp2Run.runId, "raw_json")}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border rounded cursor-pointer"
                      style={{ borderColor: t.hairline, color: t.inkSecondary }}
                    >
                      <Download className="w-3 h-3" />
                      脱敏 JSON
                    </button>
                  </div>
                </div>
                {activeExp2Run.stopReason && (
                  <div className="text-[11px]" style={{ color: t.danger }}>
                    停止/拦截原因：{activeExp2Run.stopReason}
                  </div>
                )}
                {activeExp2Run.cases.map((c) => (
                  <div
                    key={c.caseId}
                    className="p-2 border rounded text-[11px] flex flex-col gap-1"
                    style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                  >
                    <div className="font-mono-code flex items-center justify-between gap-2">
                      <span style={{ color: t.inkPrimary }}>
                        {c.caseId} ({c.origin}) · status={c.status}
                      </span>
                      <span style={{ color: t.inkMuted }}>
                        parse={String(c.objectiveChecks.parseOk)} · merge=
                        {String(c.objectiveChecks.mergeAccepted)} · sparks=
                        {c.objectiveChecks.sparkCount} (safe_exit={c.objectiveChecks.safeExitCount})
                      </span>
                    </div>
                    {c.error && <div style={{ color: t.danger }}>{c.error}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Recent Phase 2 Runs */}
      {catalog && catalog.recentRuns.length > 0 && (
        <section
          className="border rounded-md overflow-hidden"
          style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
        >
          <div
            className="px-3 py-2 border-b text-xs font-medium"
            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkPrimary }}
          >
            Phase 2 本机运行记录 ({catalog.recentRuns.length})
          </div>
          <div className="divide-y text-xs" style={{ borderColor: t.hairline }}>
            {catalog.recentRuns.slice(0, 10).map((r) => (
              <div
                key={r.runId}
                className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 font-mono-code text-[11px]"
              >
                <div className="min-w-0">
                  <span style={{ color: t.inkPrimary }}>{r.runId}</span>
                  <span className="ml-2" style={{ color: t.inkMuted }}>
                    [{r.kind}] {r.effectiveModel} · {r.summaryText}
                  </span>
                </div>
                <div className="flex items-center gap-2 font-sans">
                  <button
                    type="button"
                    onClick={() => void handleLoadSavedRun(r.runId)}
                    className="underline cursor-pointer"
                    style={{ color: t.accent }}
                  >
                    载入
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportRun(r.runId, "report_md")}
                    className="underline cursor-pointer"
                    style={{ color: t.inkSecondary }}
                  >
                    MD
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportRun(r.runId, "raw_json")}
                    className="underline cursor-pointer"
                    style={{ color: t.inkSecondary }}
                  >
                    JSON
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
