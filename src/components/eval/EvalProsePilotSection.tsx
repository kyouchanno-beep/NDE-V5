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

function epistemicTierLabel(tier?: string): string {
  if (tier === "confirmed_fact_or_pattern") return "已确认事实/模式";
  if (tier === "reasonable_inference") return "合理倾向推测";
  if (tier === "explicit_unknown") return "明确仍未明之处";
  return "已溯源";
}

const PILOT_PACK_OPTIONS: Array<{ id: PilotPackId; label: string; shortLabel: string }> = [
  { id: "pilot_all_14", label: "全量 14 次（S1 + S2）", shortLabel: "全量 14 次" },
  { id: "pilot_s1_7", label: "仅 S1 · 7 次（日常积累）", shortLabel: "仅 S1 · 7 次" },
  { id: "pilot_s2_7", label: "仅 S2 · 7 次（多人转向）", shortLabel: "仅 S2 · 7 次" },
];

function validateOptionalMaxCallsInput(raw: string): {
  valid: boolean;
  value?: number;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, value: undefined };
  const n = Number(trimmed);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 1000) {
    return {
      valid: false,
      error: `本次调用上限输入无效（${trimmed}）：留空继承全局配置；若填写须为 1～1000 的正整数（不会静默回退到全局上限）。`,
    };
  }
  return { valid: true, value: n };
}

function validateOptionalMaxBudgetInput(raw: string): {
  valid: boolean;
  value?: number;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, value: undefined };
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0.001 || n > 200) {
    return {
      valid: false,
      error: `本次费用保护上限输入无效（${trimmed}）：留空继承全局配置；若填写须为 $0.001～$200 之间的有效数字（不会静默回退到全局上限）。`,
    };
  }
  return { valid: true, value: Number(n.toFixed(6)) };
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

  const [selectedPack, setSelectedPack] = useState<PilotPackId>("pilot_all_14");
  const [cachePolicy, setCachePolicy] = useState<PilotCachePolicy>("reuse_cached_ok");
  const [expectedModel, setExpectedModel] = useState("");
  const [confirmReuseBrain, setConfirmReuseBrain] = useState(false);
  const [blindSeed, setBlindSeed] = useState("");
  const [perRunMaxCallsInput, setPerRunMaxCallsInput] = useState("");
  const [perRunMaxUsdInput, setPerRunMaxUsdInput] = useState("");
  const [planPreview, setPlanPreview] = useState<PilotPreflightPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [loadedPreviewKey, setLoadedPreviewKey] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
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

  const callsValidation = validateOptionalMaxCallsInput(perRunMaxCallsInput);
  const usdValidation = validateOptionalMaxBudgetInput(perRunMaxUsdInput);
  const localBudgetErrors = [
    ...(callsValidation.error ? [callsValidation.error] : []),
    ...(usdValidation.error ? [usdValidation.error] : []),
  ];
  const currentPreviewKey = JSON.stringify({
    selectedPack,
    cachePolicy,
    expectedModel: expectedModel.trim(),
    confirmReuseBrain,
    maxCalls: callsValidation.value ?? null,
    maxBudgetUsd: usdValidation.value ?? null,
    cachedOkTotal: catalog?.cachedOkTotal ?? 0,
  });

  useEffect(() => {
    if (localBudgetErrors.length > 0) {
      setPreviewLoading(false);
      setLoadedPreviewKey(null);
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    void previewPilotPlan(
      {
        pack: selectedPack,
        cachePolicy,
        expectedModel: expectedModel.trim() || undefined,
        confirmReuseBrain,
        maxCalls: callsValidation.value,
        maxBudgetUsd: usdValidation.value,
      },
      accessToken
    )
      .then((res) => {
        if (!cancelled) {
          setPlanPreview(res.preview);
          setLoadedPreviewKey(currentPreviewKey);
          setPreviewLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadedPreviewKey(null);
          setPreviewLoading(false);
          setPreviewError(err instanceof Error ? err.message : "刷新预检失败，请稍后重试。");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    accessToken,
    selectedPack,
    cachePolicy,
    expectedModel,
    confirmReuseBrain,
    callsValidation.value,
    usdValidation.value,
    localBudgetErrors.length,
    currentPreviewKey,
  ]);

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

  const previewFresh =
    !previewLoading &&
    localBudgetErrors.length === 0 &&
    !previewError &&
    loadedPreviewKey === currentPreviewKey &&
    planPreview !== null &&
    planPreview.pack === selectedPack;

  const handleLaunchSelectedPack = async () => {
    if (localBudgetErrors.length > 0) {
      setErrorMsg(localBudgetErrors.join("；"));
      return;
    }
    if (!previewFresh || !planPreview) {
      setErrorMsg("当前执行包预检尚未同步完成，请等待预检刷新后再启动。");
      return;
    }
    if (planPreview.blockedByInvalidBudget) {
      setErrorMsg(planPreview.invalidBudgetErrors.join("；") || "预算参数无效，已拦截。");
      return;
    }
    setLaunching(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await startPilotRun(
        {
          pack: selectedPack,
          cachePolicy,
          expectedModel: expectedModel.trim() || undefined,
          confirmReuseBrain,
          blindSeed: blindSeed.trim() || undefined,
          maxCalls: callsValidation.value,
          maxBudgetUsd: usdValidation.value,
        },
        accessToken
      );
      setActiveRun(res.run);
      if (res.run.status === "failed_preflight") {
        setErrorMsg(res.run.stopReason || "预检拦截（0 次网络请求）。");
      } else {
        setNoticeMsg(
          `已启动先导实验 ${res.run.runId}（仅调用 Prose，调用次数硬上限 ${res.run.maxCalls} 次 / 费用预估保护阈值 $${res.run.maxBudgetUsd}，0 Brain / 0 Sync / 0 Judge）。`
        );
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
              对比 A（无 NDE）/ B（冻结 V5.3.3 原产包实跑 @D0）/ C（当前 WP-A 实跑 @D0）/
              D（C+可溯源人物理解）/ E_q（C+提问式思考支持）/ E_s（C+语义等价陈述式）/ F（C+人物理解+提问式）。
              默认仅调用 <strong>Prose</strong> 角色（0 Brain / 0 Sync / 0 Judge），每单元严格单次 HTTP 守卫、禁止自动重试，预算上限绝不静默抬高。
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

        {/* Preflight, Budget & Lock Row */}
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
                <span style={{ color: t.inkMuted }}>本地缓存命中（按当前路径/模型隔离）</span>
                <span style={{ color: t.inkPrimary }}>
                  S1: {catalog?.cachedOkByScenario.PILOT_S1_DAILY || 0}/7 ｜ S2:{" "}
                  {catalog?.cachedOkByScenario.PILOT_S2_PIVOT || 0}/7
                </span>
              </div>
              {planPreview && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span style={{ color: t.inkMuted }}>调用次数硬上限（绝不抬高）</span>
                    <span style={{ color: t.inkPrimary }}>
                      {planPreview.effectiveMaxCalls} 次（全局 {planPreview.budget.globalMaxCallsPerRun}）
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span style={{ color: t.inkMuted }}>费用预估保护阈值（派发前）</span>
                    <span style={{ color: t.inkPrimary }}>
                      ${planPreview.effectiveMaxBudgetUsd}（全局 ${planPreview.budget.globalMaxBudgetUsd}）
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span style={{ color: t.inkMuted }}>
                      预检执行规划（{planPreview.packLabel}
                      {previewLoading ? " · 刷新中..." : ""}）
                    </span>
                    <span
                      style={{
                        color:
                          planPreview.expectedSkippedBudgetUnits > 0 ? t.danger : t.inkPrimary,
                      }}
                    >
                      待发 {planPreview.plannedLiveHttpCalls} ｜ 预计可派发 {planPreview.expectedExecutableLiveCalls} ｜
                      预算拦截 {planPreview.expectedSkippedBudgetUnits}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span style={{ color: t.inkMuted }}>预估费用 / 理论输出上界</span>
                    <span style={{ color: planPreview.pricingKnown ? t.inkSecondary : t.danger }}>
                      {planPreview.pricingKnown
                        ? `计划预估 $${(planPreview.estimatedPlannedCostUsd ?? 0).toFixed(5)}（输入 $${(
                            planPreview.estimatedMinPromptCostUsd ?? 0
                          ).toFixed(5)}）· ${
                            planPreview.costUpperBoundGuaranteed
                              ? `理论上界约 $${(planPreview.estimatedMaxGuaranteedTotalCostUsd ?? 0).toFixed(5)}`
                              : "无保证理论上界（maxTokens=0）"
                          }`
                        : "单价未配置（无法估算美元，仍按次数硬上限保护）"}
                    </span>
                  </div>
                </>
              )}
              {preflight.reusedBrain && (
                <label
                  className="inline-flex items-center gap-1.5 mt-1 cursor-pointer font-sans"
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

              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center gap-1.5" style={{ color: t.inkMuted }}>
                  <span className="whitespace-nowrap">本轮次数收紧</span>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    step={1}
                    value={perRunMaxCallsInput}
                    onChange={(e) => setPerRunMaxCallsInput(e.target.value)}
                    placeholder={`全局 ${catalog?.effectiveBudget?.globalMaxCallsPerRun ?? "-"}`}
                    className="w-full min-w-0 px-2 py-1 text-[11px] font-mono-code border rounded bg-transparent"
                    style={{ borderColor: t.hairline, color: t.inkPrimary }}
                  />
                </label>
                <label className="flex items-center gap-1.5" style={{ color: t.inkMuted }}>
                  <span className="whitespace-nowrap">本轮美元收紧</span>
                  <input
                    type="number"
                    min={0.001}
                    max={200}
                    step={0.01}
                    value={perRunMaxUsdInput}
                    onChange={(e) => setPerRunMaxUsdInput(e.target.value)}
                    placeholder={`全局 $${catalog?.effectiveBudget?.globalMaxBudgetUsd ?? "-"}`}
                    className="w-full min-w-0 px-2 py-1 text-[11px] font-mono-code border rounded bg-transparent"
                    style={{ borderColor: t.hairline, color: t.inkPrimary }}
                  />
                </label>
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

        {/* Honest 4-tier Protection Note */}
        {planPreview && localBudgetErrors.length === 0 && (
          <div
            className="mt-2 px-3 py-1.5 rounded text-[11px] leading-relaxed"
            style={{ backgroundColor: t.surfaceSubtle, color: t.inkSecondary }}
          >
            {planPreview.costProtectionNote}
          </div>
        )}

        {/* Inline Validation / Preflight Error / Budget Warnings */}
        {(localBudgetErrors.length > 0 ||
          previewError ||
          (planPreview && planPreview.budgetWarnings.length > 0)) && (
          <div
            className="mt-2 px-3 py-2 border rounded text-[11px] flex flex-col gap-1"
            style={{ borderColor: t.danger, backgroundColor: t.surfaceSubtle, color: t.danger }}
          >
            {localBudgetErrors.map((err, idx) => (
              <div key={`local-${idx}`} className="flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{err}</span>
              </div>
            ))}
            {previewError && (
              <div className="flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{previewError}</span>
              </div>
            )}
            {localBudgetErrors.length === 0 &&
              planPreview?.budgetWarnings.map((warning, idx) => (
                <div key={`warn-${idx}`} className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{warning}</span>
                </div>
              ))}
          </div>
        )}

        {/* Explicit Non-Hover Pack Selector + Single Launch Action */}
        <div
          className="mt-2 pt-3 border-t flex flex-wrap items-center justify-between gap-3"
          style={{ borderColor: t.hairline }}
        >
          <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="选择先导实验执行包">
            <span className="text-[11px] mr-1" style={{ color: t.inkMuted }}>
              执行包：
            </span>
            {PILOT_PACK_OPTIONS.map((opt) => {
              const active = selectedPack === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={launching || isRunning}
                  onClick={() => setSelectedPack(opt.id)}
                  className="px-2.5 py-1.5 text-[11px] border rounded cursor-pointer disabled:opacity-50"
                  style={{
                    borderColor: active ? t.accent : t.hairline,
                    backgroundColor: active ? t.surfaceSubtle : "transparent",
                    color: active ? t.inkPrimary : t.inkSecondary,
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {previewLoading && (
              <span className="text-[11px]" style={{ color: t.inkMuted }}>
                正在刷新预检...
              </span>
            )}
            <button
              type="button"
              disabled={
                launching ||
                isRunning ||
                localBudgetErrors.length > 0 ||
                !previewFresh ||
                Boolean(planPreview?.blockedByInvalidBudget)
              }
              onClick={() => void handleLaunchSelectedPack()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
            >
              <Play className="w-3.5 h-3.5" />
              启动已选执行包（{PILOT_PACK_OPTIONS.find((o) => o.id === selectedPack)?.shortLabel}）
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
                {activeRun.metrics.actualHttpDispatches}/{activeRun.maxCalls} ｜ 缓存{" "}
                {activeRun.metrics.cacheHits} ｜ 预算跳过 {activeRun.metrics.skippedBudgetUnits} ｜ 异常{" "}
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

      {/* Frozen Scenarios, Real Arm B/C Provenance, Diffs, Anti-Peeking & Backstage Provenance Audit */}
      {catalog && (
        <div className="flex flex-col gap-3">
          <div className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
            冻结实验样本与真实基线复现审计（数据集指纹：{catalog.datasetFingerprint}）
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
                    <div className="text-[11px] mt-0.5 font-mono-code" style={{ color: t.inkMuted }}>
                      V5.3.3 Arm B: {sc.frozenV533ArmBSha256.slice(0, 12)}… ｜ WP-A Arm C:{" "}
                      {sc.armCSha256 ? `${sc.armCSha256.slice(0, 12)}…` : "-"}
                      {sc.armCMatchesActualWpA ? "（逐字节一致）" : ""} ｜ 在场：{sc.presentCharacters.join("、")}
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
                      <strong>默认测试输入（F{sc.latestPlayerInput.floor}）：</strong>
                      {sc.latestPlayerInput.text}
                    </div>
                    <div
                      className="p-2 border rounded font-mono-code text-[10px] leading-relaxed"
                      style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkSecondary }}
                    >
                      <div>
                        冻结产包来源：{sc.frozenV533SourceBundlePath || "NDE-V5.3.3.json"}（SHA-256:{" "}
                        {sc.frozenV533SourceBundleSha256 || "-"}）
                      </div>
                      <div>同输入夹具 SHA-256：{sc.baselineFixtureInputSha256 || "-"}</div>
                      <div>Arm B（冻结 V5.3.3 实跑）SHA-256：{sc.frozenV533ArmBSha256}</div>
                      <div>Arm C（当前 WP-A 实跑）SHA-256：{sc.armCSha256 || "-"}</div>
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
                              [{p.itemId}] {p.dimension}（{epistemicTierLabel(p.epistemicTier)}）：{p.claimSummary}
                            </div>
                            <div className="mt-0.5" style={{ color: t.inkSecondary }}>
                              证据：{p.supportingEvidence} ｜ 语义增量：{p.semanticDeltaOverRecentTurns}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {sc.alternativePlayerInputs && sc.alternativePlayerInputs.length > 0 && (
                      <div>
                        <div className="font-semibold mb-1.5" style={{ color: t.inkPrimary }}>
                          离线防偷看多输入稳健性复核（4 组替代玩家方向，均复用同一份本轮前引导，0 次模型调用）
                        </div>
                        <div className="flex flex-col gap-1.5">
                          {sc.alternativePlayerInputs.map((alt) => (
                            <div
                              key={alt.inputId}
                              className="p-2 border rounded"
                              style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                            >
                              <div className="font-medium" style={{ color: t.inkPrimary }}>
                                [{alt.inputId}] {alt.directionLabel}
                              </div>
                              <div className="mt-0.5" style={{ color: t.inkSecondary }}>
                                替代输入：{alt.text}
                              </div>
                              <div className="mt-0.5" style={{ color: t.inkMuted }}>
                                防偷看评估：{alt.offlineAntiPeekingAssessment}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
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
