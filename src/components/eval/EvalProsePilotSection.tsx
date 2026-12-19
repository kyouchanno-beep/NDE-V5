import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Lock,
  Play,
  RefreshCw,
  Square,
} from "lucide-react";
import type { PromptStudioTheme } from "../PromptPreviewStudio";
import {
  exportPilotArtifact,
  fetchPilotCatalog,
  fetchPilotRunDetail,
  previewPilotPlan,
  startPilotRun,
  stopPilotRun,
  type PilotCachePolicy,
  type PilotCatalog,
  type PilotPackId,
  type PilotPreflightPreview,
  type PilotRunRecord,
} from "../../utils/evalWorkbenchClient";

interface EvalProsePilotSectionProps {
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

function statusTone(status: string, t: PromptStudioTheme): string {
  if (status === "ok" || status === "completed") return t.success;
  if (
    status === "failed" ||
    status === "failed_preflight" ||
    status === "incomplete" ||
    status === "model_mismatch"
  ) {
    return t.danger;
  }
  if (status === "running") return t.accent;
  return t.inkMuted;
}

export function EvalProsePilotSection({
  theme: t,
  accessToken,
  onOpenConfig,
}: EvalProsePilotSectionProps) {
  const [catalog, setCatalog] = useState<PilotCatalog | null>(null);
  const [activeRun, setActiveRun] = useState<PilotRunRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [cachePolicy, setCachePolicy] = useState<PilotCachePolicy>("reuse_cached_ok");
  const [expectedModel, setExpectedModel] = useState("");
  const [confirmReuseBrain, setConfirmReuseBrain] = useState(false);
  const [blindSeed, setBlindSeed] = useState("");
  const [planPreview, setPlanPreview] = useState<PilotPreflightPreview | null>(null);
  const [expandedScenarioId, setExpandedScenarioId] = useState<string | null>("PILOT_S1_DAILY");
  const [expandedCellId, setExpandedCellId] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchPilotCatalog(accessToken);
      setCatalog(res.catalog);
      if (res.activeRunId) {
        const detail = await fetchPilotRunDetail(res.activeRunId, accessToken);
        setActiveRun(detail.run);
      } else if (res.catalog.recentRuns.length > 0 && !activeRun) {
        const latest = await fetchPilotRunDetail(res.catalog.recentRuns[0].runId, accessToken);
        setActiveRun(latest.run);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加载 V5.3.4 正文先导实验目录失败。");
    } finally {
      setLoading(false);
    }
  }, [accessToken, activeRun]);

  useEffect(() => {
    void loadCatalog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  useEffect(() => {
    let cancelled = false;
    void previewPilotPlan(
      {
        pack: "pilot_all_14",
        cachePolicy,
        expectedModel: expectedModel.trim() || undefined,
        confirmReuseBrain,
      },
      accessToken
    )
      .then((res) => {
        if (!cancelled) setPlanPreview(res.preview);
      })
      .catch(() => {
        // ignore transient preview error
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, cachePolicy, expectedModel, confirmReuseBrain, catalog?.cachedOkTotal]);

  useEffect(() => {
    if (!activeRun || activeRun.status !== "running") return;
    const timer = window.setInterval(() => {
      void fetchPilotRunDetail(activeRun.runId, accessToken)
        .then((res) => {
          setActiveRun(res.run);
          if (res.run.status !== "running") {
            void fetchPilotCatalog(accessToken).then((cat) => setCatalog(cat.catalog));
          }
        })
        .catch(() => {
          // ignore poll glitch
        });
    }, 1500);
    return () => window.clearInterval(timer);
  }, [activeRun, accessToken]);

  const handleLaunch = async (pack: PilotPackId) => {
    setLaunching(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await startPilotRun(
        {
          pack,
          cachePolicy,
          expectedModel: expectedModel.trim() || undefined,
          confirmReuseBrain,
          blindSeed: blindSeed.trim() || undefined,
        },
        accessToken
      );
      setActiveRun(res.run);
      if (res.run.status === "failed_preflight") {
        setErrorMsg(res.run.stopReason || "预检拦截（0 次网络请求）。");
      } else {
        setNoticeMsg(`已启动先导实验 ${res.run.runId}（仅调用 Prose，0 Brain / 0 Sync / 0 Judge）。`);
      }
      const cat = await fetchPilotCatalog(accessToken);
      setCatalog(cat.catalog);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "启动先导实验失败。");
    } finally {
      setLaunching(false);
    }
  };

  const handleStop = async () => {
    setErrorMsg(null);
    try {
      const res = await stopPilotRun(accessToken);
      setNoticeMsg(res.stopped ? `已发送中止信号：${res.runId}` : "当前没有正在运行的先导实验。");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "中止先导实验失败。");
    }
  };

  const handleExport = async (
    format: "report_md" | "blind_packet_md" | "reveal_key_json" | "raw_json"
  ) => {
    if (!activeRun) return;
    setErrorMsg(null);
    try {
      const out = await exportPilotArtifact(activeRun.runId, format, accessToken);
      triggerDownload(out.filename, out.mimeType, out.content);
      setNoticeMsg(`已导出：${out.filename}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "导出失败。");
    }
  };

  if (loading && !catalog) {
    return (
      <div className="py-6 text-xs" style={{ color: t.inkMuted }}>
        正在加载 V5.3.4 正文先导实验（2 场景 × 7 臂 = 14 次）...
      </div>
    );
  }

  const preflight = catalog?.prosePreflight;
  const isRunning = activeRun?.status === "running";
  const failedOrBadCount = activeRun
    ? activeRun.metrics.failedUnits +
      activeRun.metrics.incompleteUnits +
      activeRun.metrics.modelMismatchUnits
    : 0;

  return (
    <div className="flex flex-col gap-5">
      {/* Intro & Guardrail Banner */}
      <div
        className="p-4 border rounded-md flex flex-col gap-2"
        style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
              V5.3.4 最小正文先导实验（2 全新场景 × 7 臂 = 14 次 Prose 调用）
            </h3>
            <p className="text-[11px] mt-1 leading-relaxed" style={{ color: t.inkSecondary }}>
              对比 A（无 NDE）/ B（冻结 V5.3.3 原生产 @D0）/ C（清理后干净 @D0）/ D（C+高语义增量人物理解）/
              E_q（C+提问式思考支持）/ E_s（C+语义等价陈述式）/ F（C+人物理解+提问式）。
              默认仅调用 <strong>Prose</strong> 角色（0 Brain / 0 Sync / 0 Judge），每单元严格单次 HTTP 守卫、禁止自动重试。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadCatalog()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] border rounded cursor-pointer"
              style={{ borderColor: t.hairline, color: t.inkSecondary }}
            >
              <RefreshCw className="w-3 h-3" />
              刷新状态
            </button>
            <button
              type="button"
              onClick={onOpenConfig}
              className="px-2.5 py-1.5 text-[11px] border rounded cursor-pointer"
              style={{ borderColor: t.hairline, color: t.inkSecondary }}
            >
              模型配置
            </button>
          </div>
        </div>

        {/* Preflight & Lock Row */}
        {preflight && (
          <div
            className="mt-2 pt-3 border-t grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px]"
            style={{ borderColor: t.hairline }}
          >
            <div className="flex flex-col gap-1.5 font-mono-code">
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: t.inkMuted }}>Prose 实际模型</span>
                <span style={{ color: preflight.ready ? t.inkPrimary : t.danger }}>
                  {preflight.effectiveModel || "(未配置)"} · {preflight.provider}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: t.inkMuted }}>脱敏端点 / 采样</span>
                <span className="truncate" style={{ color: t.inkSecondary }}>
                  {preflight.endpointRedacted} · T={preflight.temperature}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: t.inkMuted }}>本地已缓存成功单元</span>
                <span style={{ color: t.inkPrimary }}>
                  S1: {catalog?.cachedOkByScenario.PILOT_S1_DAILY || 0}/7 ｜ S2:{" "}
                  {catalog?.cachedOkByScenario.PILOT_S2_PIVOT || 0}/7 ｜ 预计全量真实请求:{" "}
                  {planPreview ? planPreview.plannedLiveHttpCalls : "-"}
                </span>
              </div>
              {preflight.reusedBrain && (
                <label
                  className="inline-flex items-center gap-1.5 mt-1 cursor-pointer"
                  style={{ color: t.danger }}
                >
                  <input
                    type="checkbox"
                    checked={confirmReuseBrain}
                    onChange={(e) => setConfirmReuseBrain(e.target.checked)}
                  />
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  当前 prose.reuseBrain=true，确认允许复用 Brain 渠道执行（否则 0 请求拦截）
                </label>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="pilot-expected-model"
                  className="text-[11px] whitespace-nowrap inline-flex items-center gap-1"
                  style={{ color: t.inkMuted }}
                >
                  <Lock className="w-3 h-3" />
                  预期模型锁
                </label>
                <input
                  id="pilot-expected-model"
                  type="text"
                  value={expectedModel}
                  onChange={(e) => setExpectedModel(e.target.value)}
                  placeholder="留空不锁，填写后不一致 0 请求拦截"
                  className="flex-1 min-w-0 px-2 py-1 text-[11px] font-mono-code border rounded bg-transparent"
                  style={{ borderColor: t.hairline, color: t.inkPrimary }}
                />
                {preflight.effectiveModel && (
                  <button
                    type="button"
                    onClick={() => setExpectedModel(preflight.effectiveModel)}
                    className="px-2 py-1 text-[11px] border rounded cursor-pointer whitespace-nowrap"
                    style={{ borderColor: t.hairline, color: t.inkSecondary }}
                  >
                    锁定当前
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 cursor-pointer" style={{ color: t.inkSecondary }}>
                  <input
                    type="radio"
                    name="pilot-cache-policy"
                    checked={cachePolicy === "reuse_cached_ok"}
                    onChange={() => setCachePolicy("reuse_cached_ok")}
                  />
                  复用已成功缓存（仅补跑缺失/失败单元）
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer" style={{ color: t.inkSecondary }}>
                  <input
                    type="radio"
                    name="pilot-cache-policy"
                    checked={cachePolicy === "force_resample"}
                    onChange={() => setCachePolicy("force_resample")}
                  />
                  强制全部重采
                </label>
                <input
                  type="text"
                  value={blindSeed}
                  onChange={(e) => setBlindSeed(e.target.value)}
                  placeholder="盲评种子（可选）"
                  className="w-32 px-2 py-1 text-[11px] font-mono-code border rounded bg-transparent"
                  style={{ borderColor: t.hairline, color: t.inkPrimary }}
                />
              </div>
            </div>
          </div>
        )}

        {/* Launch Buttons */}
        <div className="mt-2 pt-3 border-t flex flex-wrap items-center gap-2" style={{ borderColor: t.hairline }}>
          <button
            type="button"
            disabled={launching || isRunning}
            onClick={() => void handleLaunch("pilot_all_14")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
          >
            <Play className="w-3.5 h-3.5" />
            一键运行全量 14 次（S1 + S2）
          </button>
          <button
            type="button"
            disabled={launching || isRunning}
            onClick={() => void handleLaunch("pilot_s1_7")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border rounded cursor-pointer disabled:opacity-50"
            style={{ borderColor: t.hairline, color: t.inkPrimary }}
          >
            <Play className="w-3 h-3" />
            仅运行 S1 · 7 次（日常积累）
          </button>
          <button
            type="button"
            disabled={launching || isRunning}
            onClick={() => void handleLaunch("pilot_s2_7")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border rounded cursor-pointer disabled:opacity-50"
            style={{ borderColor: t.hairline, color: t.inkPrimary }}
          >
            <Play className="w-3 h-3" />
            仅运行 S2 · 7 次（多人转向）
          </button>
          {isRunning && (
            <button
              type="button"
              onClick={() => void handleStop()}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs border rounded cursor-pointer"
              style={{ borderColor: t.danger, color: t.danger }}
            >
              <Square className="w-3 h-3" />
              中止运行
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div
          className="px-3 py-2 text-xs border rounded"
          style={{ borderColor: t.danger, color: t.danger, backgroundColor: t.surfaceSubtle }}
        >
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

      {/* Active Run Results & 4 Exports */}
      {activeRun && (
        <div
          className="p-4 border rounded-md flex flex-col gap-3"
          style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <strong className="font-mono-code" style={{ color: t.inkPrimary }}>
                {activeRun.runId}
              </strong>
              <span style={{ color: statusTone(activeRun.status, t) }}>
                [{activeRun.status}]
              </span>
              <span className="text-[11px] font-mono-code" style={{ color: t.inkSecondary }}>
                成功 {activeRun.metrics.okUnits}/{activeRun.metrics.totalUnits} ｜ HTTP{" "}
                {activeRun.metrics.actualHttpDispatches} ｜ 缓存 {activeRun.metrics.cacheHits} ｜ 异常{" "}
                {failedOrBadCount} ｜ Brain/Sync/Judge: 0/0/0
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleExport("report_md")}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border rounded cursor-pointer"
                style={{ borderColor: t.hairline, color: t.inkPrimary }}
              >
                <Download className="w-3 h-3" />
                完整研究报告 (.md)
              </button>
              <button
                type="button"
                onClick={() => void handleExport("blind_packet_md")}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border rounded cursor-pointer"
                style={{ borderColor: t.hairline, color: t.inkPrimary }}
              >
                <Download className="w-3 h-3" />
                匿名盲评包 (.md)
              </button>
              <button
                type="button"
                onClick={() => void handleExport("reveal_key_json")}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border rounded cursor-pointer"
                style={{ borderColor: t.hairline, color: t.inkSecondary }}
              >
                <Download className="w-3 h-3" />
                独立揭盲映射 (.json)
              </button>
              <button
                type="button"
                onClick={() => void handleExport("raw_json")}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border rounded cursor-pointer"
                style={{ borderColor: t.hairline, color: t.inkSecondary }}
              >
                <Download className="w-3 h-3" />
                原始 JSON
              </button>
            </div>
          </div>

          {activeRun.stopReason && (
            <div className="text-[11px]" style={{ color: t.danger }}>
              中止/拦截说明：{activeRun.stopReason}
            </div>
          )}

          {activeRun.cells.length > 0 && (
            <div className="overflow-x-auto border rounded" style={{ borderColor: t.hairline }}>
              <table className="w-full text-left border-collapse text-[11px] font-mono-code">
                <thead>
                  <tr style={{ backgroundColor: t.surfaceSubtle, color: t.inkMuted }}>
                    <th className="py-1.5 px-2">Cell</th>
                    <th className="py-1.5 px-2">Arm</th>
                    <th className="py-1.5 px-2">状态</th>
                    <th className="py-1.5 px-2">来源</th>
                    <th className="py-1.5 px-2">实际模型</th>
                    <th className="py-1.5 px-2">字数</th>
                    <th className="py-1.5 px-2">耗时</th>
                    <th className="py-1.5 px-2">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {activeRun.cells.map((cell) => {
                    const expanded = expandedCellId === cell.cellId;
                    return (
                      <React.Fragment key={cell.cellId}>
                        <tr className="border-t" style={{ borderColor: t.hairline }}>
                          <td className="py-1.5 px-2" style={{ color: t.inkPrimary }}>
                            {cell.cellId}
                          </td>
                          <td className="py-1.5 px-2" style={{ color: t.inkSecondary }}>
                            {cell.arm}
                          </td>
                          <td className="py-1.5 px-2" style={{ color: statusTone(cell.status, t) }}>
                            {cell.status}
                          </td>
                          <td className="py-1.5 px-2" style={{ color: t.inkMuted }}>
                            {cell.fromCache ? "cache" : `http:${cell.actualNetworkDispatches}`}
                          </td>
                          <td className="py-1.5 px-2" style={{ color: t.inkSecondary }}>
                            {cell.actualModel || "-"} ({cell.modelConsistency})
                          </td>
                          <td className="py-1.5 px-2" style={{ color: t.inkPrimary }}>
                            {cell.proseChars}
                          </td>
                          <td className="py-1.5 px-2" style={{ color: t.inkMuted }}>
                            {cell.durationMs}ms
                          </td>
                          <td className="py-1.5 px-2">
                            <button
                              type="button"
                              onClick={() => setExpandedCellId(expanded ? null : cell.cellId)}
                              className="underline font-sans cursor-pointer"
                              style={{ color: t.accent }}
                            >
                              {expanded ? "收起" : "查看"}
                            </button>
                          </td>
                        </tr>
                        {expanded && (
                          <tr className="border-t" style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}>
                            <td colSpan={8} className="p-3 font-sans text-xs">
                              {cell.error && (
                                <div className="mb-2 text-[11px]" style={{ color: t.danger }}>
                                  错误：{cell.error}
                                </div>
                              )}
                              <div className="mb-2 text-[11px]" style={{ color: t.inkMuted }}>
                                {cell.armLabel} · 引导字数 {cell.guidanceChars}
                              </div>
                              <div
                                className="whitespace-pre-wrap leading-relaxed p-2.5 border rounded"
                                style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkPrimary }}
                              >
                                {cell.proseText || "（无正文输出）"}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Frozen Scenarios, B->C/C->D/E/F Diffs & Backstage Provenance Audit */}
      {catalog && (
        <div className="flex flex-col gap-3">
          <div className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
            冻结实验样本与变量差异审计（数据集指纹：{catalog.datasetFingerprint}）
          </div>
          {catalog.scenarios.map((sc) => {
            const isOpen = expandedScenarioId === sc.scenarioId;
            return (
              <div
                key={sc.scenarioId}
                className="border rounded-md"
                style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
              >
                <button
                  type="button"
                  onClick={() => setExpandedScenarioId(isOpen ? null : sc.scenarioId)}
                  className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <div>
                    <div className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                      {sc.shortCode} · {sc.title}
                    </div>
                    <div className="text-[11px] mt-0.5" style={{ color: t.inkMuted }}>
                      冻结 V5.3.3 Arm B SHA-256: <span className="font-mono-code">{sc.frozenV533ArmBSha256.slice(0, 16)}…</span> ｜ 在场：
                      {sc.presentCharacters.join("、")}
                    </div>
                  </div>
                  {isOpen ? (
                    <ChevronDown className="w-4 h-4 shrink-0" style={{ color: t.inkMuted }} />
                  ) : (
                    <ChevronRight className="w-4 h-4 shrink-0" style={{ color: t.inkMuted }} />
                  )}
                </button>
                {isOpen && (
                  <div
                    className="px-4 pb-4 pt-2 border-t flex flex-col gap-3 text-[11px]"
                    style={{ borderColor: t.hairline }}
                  >
                    <div style={{ color: t.inkSecondary }}>
                      <strong>玩家最新输入（F{sc.latestPlayerInput.floor}）：</strong>
                      {sc.latestPlayerInput.text}
                    </div>
                    <div style={{ color: t.inkMuted }}>{sc.frozenV533ArmBOriginNote}</div>

                    <div>
                      <div className="font-semibold mb-1.5" style={{ color: t.inkPrimary }}>
                        变量差异（B → C 与 C → D / E_q / E_s / F）
                      </div>
                      <div className="flex flex-col gap-1.5">
                        {sc.armDiffs.map((d) => (
                          <div
                            key={`${d.fromArm}-${d.toArm}`}
                            className="p-2 border rounded"
                            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                          >
                            <span className="font-mono-code font-semibold" style={{ color: t.inkPrimary }}>
                              {d.fromArm} → {d.toArm}：
                            </span>
                            <span style={{ color: t.inkSecondary }}>{d.summary}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="font-semibold mb-1.5" style={{ color: t.inkPrimary }}>
                        Arm D / F 人物理解后台溯源（仅留存后台，绝不注入正文 Prompt）
                      </div>
                      <div className="flex flex-col gap-1.5">
                        {sc.characterUnderstandingProvenance.map((p) => (
                          <div
                            key={p.itemId}
                            className="p-2 border rounded"
                            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                          >
                            <div className="font-medium" style={{ color: t.inkPrimary }}>
                              [{p.itemId}] {p.dimension}：{p.claimSummary}
                            </div>
                            <div className="mt-0.5" style={{ color: t.inkSecondary }}>
                              证据：{p.supportingEvidence} ｜ 语义增量：{p.semanticDeltaOverRecentTurns}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Recent Runs List */}
      {catalog && catalog.recentRuns.length > 0 && (
        <div
          className="p-4 border rounded-md flex flex-col gap-2"
          style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
        >
          <div className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
            历史先导运行记录 ({catalog.recentRuns.length})
          </div>
          <div className="flex flex-wrap gap-2">
            {catalog.recentRuns.slice(0, 8).map((r) => (
              <button
                key={r.runId}
                type="button"
                onClick={() => {
                  void fetchPilotRunDetail(r.runId, accessToken).then((res) => setActiveRun(res.run));
                }}
                className="px-2.5 py-1.5 text-[11px] font-mono-code border rounded cursor-pointer"
                style={{
                  borderColor: activeRun?.runId === r.runId ? t.accent : t.hairline,
                  color: t.inkPrimary,
                }}
              >
                {r.runId} · {r.okUnits}/{r.totalUnits} ({r.status})
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
