import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Lock,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Square,
} from "lucide-react";
import type { PromptStudioTheme } from "../PromptPreviewStudio";
import {
  assembleBatch0Full24Local,
  createBatch0PizzaSession,
  exportBatch0PizzaArtifact,
  exportBatch0RunArtifact,
  fetchBatch0Catalog,
  fetchBatch0FrozenBaseline,
  fetchBatch0PizzaSession,
  fetchBatch0Preflight,
  fetchBatch0RunDetail,
  retryBatch0PizzaSync,
  startBatch0ProseCompareRun,
  startBatch0SyncReplayRun,
  stepBatch0PizzaSession,
  stopBatch0ActiveRun,
  type Batch0CachePolicy,
  type Batch0Catalog,
  type Batch0PlanPreview,
  type Batch0ProsePackId,
  type Batch0RolePreflight,
  type Batch0RunIndexEntry,
  type Batch0RunRecord,
  type Batch0SmallPizzaSession,
  type Batch0SmallPizzaSessionSummary,
} from "../../utils/evalWorkbenchClient";
import { EvalPhase2Section } from "./EvalPhase2Section";
import { EvalProsePilotSection } from "./EvalProsePilotSection";

type Batch0SubTab = "pilot" | "prose" | "sync" | "pizza" | "phase2" | "history";

interface EvalBatch0PanelProps {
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

function statusColor(status: string, t: PromptStudioTheme): string {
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

export function EvalBatch0Panel({
  theme: t,
  accessToken,
  onOpenConfig,
}: EvalBatch0PanelProps) {
  const [subTab, setSubTab] = useState<Batch0SubTab>("prose");
  const [catalog, setCatalog] = useState<Batch0Catalog | null>(null);
  const [runs, setRuns] = useState<Batch0RunIndexEntry[]>([]);
  const [activeRun, setActiveRun] = useState<Batch0RunRecord | null>(null);
  const [pizzaSessions, setPizzaSessions] = useState<Batch0SmallPizzaSessionSummary[]>([]);
  const [activePizza, setActivePizza] = useState<Batch0SmallPizzaSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Preflight locks & pack controls
  const [expectedProseModel, setExpectedProseModel] = useState("");
  const [expectedSyncModel, setExpectedSyncModel] = useState("");
  const [confirmReuseBrain, setConfirmReuseBrain] = useState(false);
  const [proseCachePolicy, setProseCachePolicy] = useState<Batch0CachePolicy>("reuse_cached_ok");
  const [proseMaxCallsOverride, setProseMaxCallsOverride] = useState<string>("");
  const [maxBudgetUsdOverride, setMaxBudgetUsdOverride] = useState<string>("");
  const [blindSeed, setBlindSeed] = useState("");
  const [pivotPreview, setPivotPreview] = useState<Batch0PlanPreview | null>(null);
  const [followupPreview, setFollowupPreview] = useState<Batch0PlanPreview | null>(null);
  const [assembleMissingIds, setAssembleMissingIds] = useState<string[]>([]);
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(null);
  const [expandedCellId, setExpandedCellId] = useState<string | null>(null);

  // Sync replay controls
  const [selectedChainIds, setSelectedChainIds] = useState<string[]>([
    "SYNC-R1",
    "SYNC-R2",
    "SYNC-R3",
    "SYNC-R4",
  ]);
  const [stopOnWakeup, setStopOnWakeup] = useState(true);
  const [continueAfterWakeup, setContinueAfterWakeup] = useState(false);
  const [simulateD0Exposure, setSimulateD0Exposure] = useState(false);
  const [syncMaxCallsOverride, setSyncMaxCallsOverride] = useState<string>("");
  const [syncPreview, setSyncPreview] = useState<Batch0PlanPreview | null>(null);

  // Small pizza controls
  const [pizzaInput, setPizzaInput] = useState("");
  const [pizzaAllowCounterfactual, setPizzaAllowCounterfactual] = useState(false);
  const [pizzaStepping, setPizzaStepping] = useState(false);

  const parsedProseMaxCalls = useMemo(() => {
    const n = Number(proseMaxCallsOverride);
    return proseMaxCallsOverride.trim() !== "" && Number.isFinite(n) && n >= 1
      ? Math.min(48, Math.round(n))
      : undefined;
  }, [proseMaxCallsOverride]);

  const parsedSyncMaxCalls = useMemo(() => {
    const n = Number(syncMaxCallsOverride);
    return syncMaxCallsOverride.trim() !== "" && Number.isFinite(n) && n >= 1
      ? Math.min(30, Math.round(n))
      : undefined;
  }, [syncMaxCallsOverride]);

  const parsedMaxBudgetUsd = useMemo(() => {
    const n = Number(maxBudgetUsdOverride);
    return maxBudgetUsdOverride.trim() !== "" && Number.isFinite(n) && n > 0 ? n : undefined;
  }, [maxBudgetUsdOverride]);

  const loadCatalogAndLists = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchBatch0Catalog(accessToken);
      setCatalog(res.catalog);
      setRuns(res.runs);
      setPizzaSessions(res.pizzaSessions);
      setErrorMsg(null);
      if (res.activeRunIds.length > 0) {
        const detail = await fetchBatch0RunDetail(res.activeRunIds[0], accessToken);
        setActiveRun(detail.run);
      } else if (res.runs.length > 0 && !activeRun) {
        const detail = await fetchBatch0RunDetail(res.runs[0].runId, accessToken);
        setActiveRun(detail.run);
      }
      if (res.pizzaSessions.length > 0 && !activePizza) {
        const p = await fetchBatch0PizzaSession(res.pizzaSessions[0].sessionId, accessToken);
        setActivePizza(p.session);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加载 Batch 0 实验数据失败。");
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void loadCatalogAndLists();
  }, [loadCatalogAndLists]);

  const refreshPreviews = useCallback(async () => {
    try {
      const [p1, p2, p3] = await Promise.all([
        fetchBatch0Preflight(
          {
            pack: "prose_pivot_12",
            cachePolicy: proseCachePolicy,
            expectedProseModel,
            confirmReuseBrain,
            maxCalls: parsedProseMaxCalls,
            maxBudgetUsd: parsedMaxBudgetUsd,
          },
          accessToken
        ),
        fetchBatch0Preflight(
          {
            pack: "prose_followup_12",
            cachePolicy: proseCachePolicy,
            expectedProseModel,
            confirmReuseBrain,
            maxCalls: parsedProseMaxCalls,
            maxBudgetUsd: parsedMaxBudgetUsd,
          },
          accessToken
        ),
        fetchBatch0Preflight(
          {
            pack: "sync_replay",
            chainIds: selectedChainIds,
            expectedSyncModel,
            maxCalls: parsedSyncMaxCalls,
            maxBudgetUsd: parsedMaxBudgetUsd,
          },
          accessToken
        ),
      ]);
      setPivotPreview(p1.preview);
      setFollowupPreview(p2.preview);
      setSyncPreview(p3.preview);
    } catch {
      // keep previous preview on transient error
    }
  }, [
    accessToken,
    proseCachePolicy,
    expectedProseModel,
    confirmReuseBrain,
    parsedProseMaxCalls,
    parsedMaxBudgetUsd,
    selectedChainIds,
    expectedSyncModel,
    parsedSyncMaxCalls,
  ]);

  useEffect(() => {
    if (catalog) {
      void refreshPreviews();
    }
  }, [catalog, refreshPreviews]);

  // Poll active running Batch 0 task
  useEffect(() => {
    if (!activeRun || activeRun.status !== "running") return;
    let cancelled = false;
    const runId = activeRun.runId;
    const timer = window.setInterval(() => {
      fetchBatch0RunDetail(runId, accessToken)
        .then((res) => {
          if (cancelled) return;
          setActiveRun(res.run);
          if (res.run.status !== "running") {
            void loadCatalogAndLists();
          }
        })
        .catch(() => {
          // ignore transient polling error
        });
    }, 650);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeRun?.runId, activeRun?.status, accessToken, loadCatalogAndLists]);

  const handleStartProsePack = async (
    pack: Batch0ProsePackId,
    onlyCellIds?: string[],
    cachePolicyOverride?: Batch0CachePolicy
  ) => {
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await startBatch0ProseCompareRun(
        {
          pack,
          cachePolicy: cachePolicyOverride || (onlyCellIds ? "force_resample" : proseCachePolicy),
          expectedProseModel: expectedProseModel.trim() || undefined,
          confirmReuseBrain,
          maxCalls: parsedProseMaxCalls,
          maxBudgetUsd: parsedMaxBudgetUsd,
          onlyCellIds,
          blindSeed: blindSeed.trim() || undefined,
        },
        accessToken
      );
      setActiveRun(res.run);
      setSubTab("prose");
      setAssembleMissingIds([]);
      if (res.run.status === "failed_preflight") {
        setErrorMsg(res.run.stopReason || "预检拦截：未发出任何网络请求。");
      } else {
        setNoticeMsg(`已启动 ${res.run.packLabel}（${res.run.runId}）。`);
      }
      void refreshPreviews();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "启动四组正文对照失败。");
    }
  };

  const handleAssembleFull24PureLocal = async () => {
    setErrorMsg(null);
    setNoticeMsg(null);
    setAssembleMissingIds([]);
    try {
      const res = await assembleBatch0Full24Local(
        {
          blindSeed: blindSeed.trim() || undefined,
          expectedProseModel: expectedProseModel.trim() || undefined,
        },
        accessToken
      );
      if (!res.ok) {
        setAssembleMissingIds(res.missingCellIds || []);
        setErrorMsg(
          res.error ||
            `缓存尚缺 ${res.missingCount}/${res.totalUnits} 单元（纯本地 0 HTTP，未自动补跑）。`
        );
        return;
      }
      if (res.run) {
        setActiveRun(res.run);
        setSubTab("prose");
        setNoticeMsg(
          `纯本地 0 HTTP 汇总完成：${res.run.runId}（24/24 命中有效缓存，可直接导出匿名盲评包）。`
        );
        void loadCatalogAndLists();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "纯本地汇总 24 单元失败。");
    }
  };

  const handleExportFrozenBaseline = async () => {
    setErrorMsg(null);
    try {
      const res = await fetchBatch0FrozenBaseline(accessToken);
      triggerDownload(res.filename, res.mimeType, JSON.stringify(res.manifest, null, 2));
      setNoticeMsg(`已导出${res.source === "frozen_manifest" ? "冻结" : "现场生成的"}基线 ${res.filename}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "导出基线失败。");
    }
  };

  const handleStartSyncReplay = async () => {
    setErrorMsg(null);
    setNoticeMsg(null);
    if (selectedChainIds.length === 0) {
      setErrorMsg("请至少选择一条 Sync 回放链。");
      return;
    }
    try {
      const res = await startBatch0SyncReplayRun(
        {
          chainIds: selectedChainIds,
          expectedSyncModel: expectedSyncModel.trim() || undefined,
          stopOnBrainWakeup: stopOnWakeup,
          continueAfterWakeup: !stopOnWakeup && continueAfterWakeup,
          simulateD0Exposure,
          maxCalls: parsedSyncMaxCalls,
          maxBudgetUsd: parsedMaxBudgetUsd,
        },
        accessToken
      );
      setActiveRun(res.run);
      setSubTab("sync");
      if (res.run.status === "failed_preflight") {
        setErrorMsg(res.run.stopReason || "预检拦截：未发出任何网络请求。");
      } else {
        setNoticeMsg(`已启动固定正文真 Sync 回放（${res.run.runId}）。`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "启动真 Sync 回放失败。");
    }
  };

  const handleStopRun = async () => {
    if (!activeRun) return;
    try {
      await stopBatch0ActiveRun(activeRun.runId, accessToken);
      setNoticeMsg(`已发送停止指令（${activeRun.runId}）。`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "停止任务失败。");
    }
  };

  const handleExportRun = async (
    runId: string,
    kind: "blind_packet" | "reveal_key" | "research_report" | "raw_json"
  ) => {
    setErrorMsg(null);
    try {
      const out = await exportBatch0RunArtifact(runId, kind, accessToken);
      triggerDownload(out.filename, out.mimeType, out.content);
      setNoticeMsg(`已导出：${out.filename}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "导出失败。");
    }
  };

  const handleCreatePizza = async () => {
    setErrorMsg(null);
    try {
      const res = await createBatch0PizzaSession(accessToken);
      setActivePizza(res.session);
      setPizzaAllowCounterfactual(false);
      setNoticeMsg(`已创建小披萨会话 ${res.session.sessionId}（起点 F${res.session.baseFloor}）。`);
      void loadCatalogAndLists();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "创建会话失败。");
    }
  };

  const handleStepPizza = async () => {
    if (!activePizza) return;
    const text = pizzaInput.trim();
    if (!text) {
      setErrorMsg("请输入玩家本轮交互内容。");
      return;
    }
    setPizzaStepping(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await stepBatch0PizzaSession(
        activePizza.sessionId,
        {
          playerInput: text,
          expectedProseModel: expectedProseModel.trim() || undefined,
          expectedSyncModel: expectedSyncModel.trim() || undefined,
          confirmReuseBrain,
          maxBudgetUsd: parsedMaxBudgetUsd,
          allowContinueAfterWakeup: pizzaAllowCounterfactual,
        },
        accessToken
      );
      setActivePizza(res.session);
      setPizzaInput("");
      setNoticeMsg(
        `Turn ${res.turn.turnIndex} 完成：正文 ${res.turn.proseStatus}（HTTP ${res.turn.proseHttpDispatches}），Sync ${res.turn.syncStatus}（HTTP ${res.turn.syncHttpDispatches}）。`
      );
      void loadCatalogAndLists();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "执行小披萨单轮失败。");
    } finally {
      setPizzaStepping(false);
    }
  };

  const handleRetryPizzaSync = async () => {
    if (!activePizza) return;
    setPizzaStepping(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await retryBatch0PizzaSync(
        activePizza.sessionId,
        {
          expectedSyncModel: expectedSyncModel.trim() || undefined,
          maxBudgetUsd: parsedMaxBudgetUsd,
        },
        accessToken
      );
      setActivePizza(res.session);
      setNoticeMsg(
        `Turn ${res.turn.turnIndex} Sync 重试完成（0 正文请求）：Sync=${res.turn.syncStatus}，已提交=${String(res.turn.settled)}。`
      );
      void loadCatalogAndLists();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "重试小披萨本轮 Sync 失败。");
    } finally {
      setPizzaStepping(false);
    }
  };

  const handleExportPizza = async (kind: "report_md" | "raw_json") => {
    if (!activePizza) return;
    setErrorMsg(null);
    try {
      const out = await exportBatch0PizzaArtifact(activePizza.sessionId, kind, accessToken);
      triggerDownload(out.filename, out.mimeType, out.content);
      setNoticeMsg(`已导出：${out.filename}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "导出小披萨报告失败。");
    }
  };

  const failedProseCellIds = useMemo(() => {
    if (!activeRun || activeRun.kind !== "prose_compare" || !activeRun.proseCells) return [];
    return activeRun.proseCells
      .filter(
        (c) =>
          c.status === "failed" ||
          c.status === "incomplete" ||
          c.status === "model_mismatch" ||
          c.status === "aborted"
      )
      .map((c) => c.cellId);
  }, [activeRun]);

  const renderRoleCard = (
    title: string,
    info: Batch0RolePreflight | undefined,
    expectedValue: string,
    onExpectedChange: (v: string) => void,
    inputId: string
  ) => {
    if (!info) return null;
    const mismatch =
      Boolean(expectedValue.trim()) && expectedValue.trim() !== info.effectiveModel;
    return (
      <div
        className="p-3 border rounded-md flex flex-col gap-2"
        style={{
          borderColor: mismatch || info.reusedBrain ? t.danger : t.hairline,
          backgroundColor: t.panelBg,
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
            {title}
          </div>
          <span
            className="text-[11px] font-mono-code"
            style={{ color: info.ready && !mismatch ? t.success : t.danger }}
          >
            {mismatch ? "模型名不匹配（将拦截）" : info.ready ? "通道就绪" : "未就绪"}
          </span>
        </div>

        <div
          className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono-code tabular-nums"
          style={{ color: t.inkSecondary }}
        >
          <div>
            角色：<strong style={{ color: t.inkPrimary }}>{info.role}</strong>
          </div>
          <div>
            继承 Brain：
            <strong style={{ color: info.reusedBrain ? t.danger : t.success }}>
              {info.reusedBrain ? "是（prose.reuseBrain=true）" : "否（独立通道）"}
            </strong>
          </div>
          <div className="col-span-2 truncate" title={info.effectiveModel || "(空)"}>
            实际模型：<strong style={{ color: t.inkPrimary }}>{info.effectiveModel || "(未配置)"}</strong>
          </div>
          <div className="col-span-2 truncate" title={info.endpointRedacted}>
            脱敏端点：{info.endpointRedacted}
          </div>
          <div>温度：{info.temperature}</div>
          <div>工程上限：{info.maxTokensLabel}</div>
        </div>

        {info.reusedBrain && (
          <div
            className="text-[11px] px-2 py-1.5 border rounded flex flex-col gap-1.5"
            style={{
              borderColor: t.danger,
              backgroundColor: t.surfaceSubtle,
              color: t.danger,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                高价渠道防误用：当前正复用 Brain 渠道，预期模型锁为空时服务端将 0 请求拦截。
              </span>
              <button
                type="button"
                onClick={onOpenConfig}
                className="underline font-medium shrink-0 cursor-pointer"
              >
                去修改
              </button>
            </div>
            {info.role === "prose" && (
              <label
                className="inline-flex items-center gap-1.5 cursor-pointer"
                style={{ color: t.inkPrimary }}
              >
                <input
                  type="checkbox"
                  checked={confirmReuseBrain}
                  onChange={(e) => setConfirmReuseBrain(e.target.checked)}
                />
                我已确认本次正文实验确实允许复用高价 Brain 模型（或改填下方精确预期模型锁）
              </label>
            )}
          </div>
        )}

        {info.pricingConfigured === false && (
          <div className="text-[11px]" style={{ color: t.inkMuted }}>
            单价未配置：本次费用将如实标注为「未知」而非 $0。
          </div>
        )}

        {!info.ready && info.readyError && (
          <div className="text-[11px]" style={{ color: t.danger }}>
            {info.readyError}
          </div>
        )}

        <div className="flex items-center gap-2 pt-1 border-t" style={{ borderColor: t.hairline }}>
          <label
            htmlFor={inputId}
            className="text-[11px] whitespace-nowrap shrink-0 inline-flex items-center gap-1"
            style={{ color: t.inkMuted }}
          >
            <Lock className="w-3 h-3" />
            预期模型锁
          </label>
          <input
            id={inputId}
            type="text"
            value={expectedValue}
            onChange={(e) => onExpectedChange(e.target.value)}
            placeholder="留空不锁，填写后不一致将 0 请求拦截"
            className="flex-1 min-w-0 px-2 py-1 text-[11px] font-mono-code border rounded bg-transparent"
            style={{ borderColor: t.hairline, color: t.inkPrimary }}
          />
          {info.effectiveModel && (
            <button
              type="button"
              onClick={() => onExpectedChange(info.effectiveModel)}
              className="px-2 py-1 text-[11px] border rounded cursor-pointer whitespace-nowrap"
              style={{ borderColor: t.hairline, color: t.inkSecondary }}
            >
              锁定当前
            </button>
          )}
        </div>
      </div>
    );
  };

  if (loading && !catalog) {
    return (
      <div className="p-6 text-xs" style={{ color: t.inkMuted }}>
        正在加载 Batch 0 样本与角色预检...
      </div>
    );
  }

  const nextPizzaTurnIndex = (activePizza?.turns.length || 0) + 1;

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 flex flex-col gap-5">
      {/* Header + Strict Quota Guard */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold" style={{ color: t.inkPrimary }}>
            Batch 0 最小对照实验台（独立于旧批跑 · 0 Brain / 0 Judge）
          </h2>
          {catalog?.syncChains.some((chain) => chain.stateOrigin === "synthetic_brain_fixture") && (
            <p className="text-xs mt-1" style={{ color: t.inkSecondary }}>
              当前使用手写 Brain 样例。R01、R02 沿用案例编号，结果仅供工程对照。
            </p>
          )}
          <p className="text-xs mt-0.5" style={{ color: t.inkMuted }}>
            严格复用单次网络请求守卫：每实验单元最多 1 次 HTTP 请求，禁止自动重试、护甲降级重发与 3xx 自动重定向。正文系统提示不设字数上限。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExportFrozenBaseline()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border rounded cursor-pointer"
            style={{ borderColor: t.hairline, color: t.inkSecondary }}
          >
            <Download className="w-3.5 h-3.5" />
            {catalog?.frozenBaseline?.present ? "导出冻结基线" : "生成并导出基线"} (.json)
          </button>
          <button
            type="button"
            onClick={() => {
              void loadCatalogAndLists();
              void refreshPreviews();
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border rounded cursor-pointer"
            style={{ borderColor: t.hairline, color: t.inkSecondary }}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            刷新角色预检
          </button>
        </div>
      </div>

      {/* Resolved Role Preflight Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {renderRoleCard(
          "正文生成通道（Prose · 用于包 1/2/4）",
          catalog?.preflight.prose,
          expectedProseModel,
          setExpectedProseModel,
          "batch0-expected-prose"
        )}
        {renderRoleCard(
          "真实场记通道（Sync · 用于包 3/4）",
          catalog?.preflight.sync,
          expectedSyncModel,
          setExpectedSyncModel,
          "batch0-expected-sync"
        )}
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

      {/* Sub Navigation */}
      <nav
        aria-label="Batch 0 实验分区"
        className="border-b flex items-center gap-6 overflow-x-auto"
        style={{ borderColor: t.hairline }}
      >
        {(
          [
            { id: "pilot", label: "V5.3.4 正文先导 (14次)" },
            { id: "prose", label: "四组正文对照（包1 / 包2）" },
            { id: "sync", label: "固定正文真 Sync 回放（包3）" },
            { id: "pizza", label: "妹妹小披萨逐轮互动（包4）" },
            { id: "phase2", label: "Phase 2 · Exp 0/1/2" },
            { id: "history", label: `运行历史 (${runs.length})` },
          ] as Array<{ id: Batch0SubTab; label: string }>
        ).map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className="relative py-2 text-xs font-medium whitespace-nowrap cursor-pointer"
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

      {/* SUBTAB 1: FOUR-ARM PROSE COMPARE */}
      {subTab === "prose" && catalog && (
        <div className="flex flex-col gap-4">
          {/* Frozen Dataset Verification Table */}
          <div
            className="border rounded-md overflow-hidden"
            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
          >
            <div
              className="px-3 py-2 border-b flex items-center justify-between text-xs"
              style={{ borderColor: t.hairline }}
            >
              <span className="font-medium" style={{ color: t.inkPrimary }}>
                样本核验（builtin_daily · Arm C 直接复用生产 d0HeaderText · Arm D 单一固定版无剧透）
              </span>
              <span className="font-mono-code text-[11px]" style={{ color: t.inkMuted }}>
                3 案例 × 2 自然输入 × 4 臂（A/B/C/D）= 24 单元
              </span>
            </div>
            <div className="divide-y" style={{ borderColor: t.hairline }}>
              {catalog.proseCases.map((c) => {
                const expanded = expandedCaseId === c.caseId;
                const bOk = c.armBChars === c.expectedArmBChars;
                const cOk = c.armCChars === c.expectedArmCChars && c.d0HeaderMatchesArmC;
                return (
                  <div key={c.caseId} className="p-3 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setExpandedCaseId(expanded ? null : c.caseId)}
                        className="inline-flex items-center gap-1.5 font-medium cursor-pointer"
                        style={{ color: t.inkPrimary }}
                      >
                        {expanded ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                        <span className="font-mono-code">{c.caseId}</span>
                        <span>{c.title}</span>
                      </button>
                      <div
                        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-code tabular-nums"
                        style={{ color: t.inkSecondary }}
                      >
                        <span>
                          Arm B:{" "}
                          <strong style={{ color: bOk ? t.success : t.danger }}>
                            {c.armBChars}
                          </strong>{" "}
                          字
                        </span>
                        <span>
                          Arm C (d0Header):{" "}
                          <strong style={{ color: cOk ? t.success : t.danger }}>
                            {c.armCChars}
                          </strong>{" "}
                          字
                        </span>
                        <span>Arm D: {c.armDChars} 字</span>
                        <span style={{ color: c.armDSpoilerAudit.hit ? t.danger : t.success }}>
                          D 防剧透：{c.armDSpoilerAudit.hit ? "命中警报" : "通过"}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                      {c.inputs.map((inp) => (
                        <div
                          key={inp.inputId}
                          className="px-2.5 py-1.5 border rounded"
                          style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                        >
                          <div className="font-mono-code" style={{ color: t.inkMuted }}>
                            {inp.inputId} · {inp.kind === "pivot" ? "包 1 改道" : "包 2 顺势"}（{inp.label}）
                          </div>
                          <div className="mt-0.5" style={{ color: t.inkPrimary }}>
                            「{inp.text}」
                          </div>
                        </div>
                      ))}
                    </div>

                    {expanded && (
                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-2 pt-1 text-[11px]">
                        <div>
                          <div className="font-medium mb-1" style={{ color: t.inkSecondary }}>
                            Arm B · 现行完整 @D0 ({c.armBChars} 字)
                          </div>
                          <pre
                            className="p-2 border rounded whitespace-pre-wrap font-mono-code max-h-56 overflow-y-auto"
                            style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkPrimary }}
                          >
                            {c.armBText}
                          </pre>
                        </div>
                        <div>
                          <div className="font-medium mb-1" style={{ color: t.inkSecondary }}>
                            Arm C · 生产 d0HeaderText ({c.armCChars} 字)
                          </div>
                          <pre
                            className="p-2 border rounded whitespace-pre-wrap font-mono-code max-h-56 overflow-y-auto"
                            style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkPrimary }}
                          >
                            {c.armCText}
                          </pre>
                        </div>
                        <div>
                          <div className="font-medium mb-1" style={{ color: t.inkSecondary }}>
                            Arm D · 头部 + 公开局面与意图 ({c.armDChars} 字)
                          </div>
                          <pre
                            className="p-2 border rounded whitespace-pre-wrap font-mono-code max-h-56 overflow-y-auto"
                            style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkPrimary }}
                          >
                            {c.armDText}
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Execution Pack Controls (Strict Separation: Pack 1 vs Pack 2, NO one-click-all) */}
          <div
            className="p-3.5 border rounded-md flex flex-col gap-3"
            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
          >
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-1.5" style={{ color: t.inkSecondary }}>
                缓存策略
                <select
                  value={proseCachePolicy}
                  onChange={(e) => setProseCachePolicy(e.target.value as Batch0CachePolicy)}
                  className="px-2 py-1 border rounded text-xs bg-transparent"
                  style={{ borderColor: t.hairline, color: t.inkPrimary }}
                >
                  <option value="reuse_cached_ok">复用已缓存成功单元（推荐）</option>
                  <option value="force_resample">强制重采样当前所选包</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5" style={{ color: t.inkSecondary }}>
                maxCalls（默认继承 {catalog.inheritedBudget?.maxCallsPerRun ?? 24}）
                <input
                  type="number"
                  min={1}
                  max={48}
                  value={proseMaxCallsOverride}
                  onChange={(e) => setProseMaxCallsOverride(e.target.value)}
                  placeholder={String(catalog.inheritedBudget?.maxCallsPerRun ?? 24)}
                  className="w-16 px-2 py-1 border rounded font-mono-code text-xs bg-transparent"
                  style={{ borderColor: t.hairline, color: t.inkPrimary }}
                />
              </label>

              <label className="inline-flex items-center gap-1.5" style={{ color: t.inkSecondary }}>
                maxBudgetUsd（默认继承 ${catalog.inheritedBudget?.maxBudgetUsd ?? 5}）
                <input
                  type="number"
                  min={0.001}
                  max={200}
                  step={0.01}
                  value={maxBudgetUsdOverride}
                  onChange={(e) => setMaxBudgetUsdOverride(e.target.value)}
                  placeholder={String(catalog.inheritedBudget?.maxBudgetUsd ?? 5)}
                  className="w-16 px-2 py-1 border rounded font-mono-code text-xs bg-transparent"
                  style={{ borderColor: t.hairline, color: t.inkPrimary }}
                />
              </label>

              <label className="inline-flex items-center gap-1.5" style={{ color: t.inkSecondary }}>
                盲评种子（仅揭晓表）
                <input
                  type="text"
                  value={blindSeed}
                  onChange={(e) => setBlindSeed(e.target.value)}
                  placeholder="留空随机"
                  className="w-24 px-2 py-1 border rounded font-mono-code text-xs bg-transparent"
                  style={{ borderColor: t.hairline, color: t.inkPrimary }}
                />
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div
                className="p-3 border rounded flex flex-col gap-2"
                style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
              >
                <div className="font-medium" style={{ color: t.inkPrimary }}>
                  包 1 · 改道输入 4 组正文对照（12 单元）
                </div>
                <div className="text-[11px] font-mono-code tabular-nums" style={{ color: t.inkSecondary }}>
                  总单元 {pivotPreview?.totalUnits ?? 12} · 缓存命中 {pivotPreview?.cacheHitUnits ?? 0} · 预计新发 HTTP{" "}
                  <strong style={{ color: t.accent }}>{pivotPreview?.projectedNewHttpCalls ?? 12}</strong> 次
                </div>
                <button
                  type="button"
                  disabled={activeRun?.status === "running"}
                  onClick={() => void handleStartProsePack("prose_pivot_12")}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
                >
                  <Play className="w-3.5 h-3.5" />
                  运行包 1（改道 12 单元）
                </button>
              </div>

              <div
                className="p-3 border rounded flex flex-col gap-2"
                style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
              >
                <div className="font-medium" style={{ color: t.inkPrimary }}>
                  包 2 · 顺势输入 4 组正文对照（仅跑新增 12 单元）
                </div>
                <div className="text-[11px] font-mono-code tabular-nums" style={{ color: t.inkSecondary }}>
                  总单元 {followupPreview?.totalUnits ?? 12} · 缓存命中 {followupPreview?.cacheHitUnits ?? 0} · 预计新发 HTTP{" "}
                  <strong style={{ color: t.accent }}>{followupPreview?.projectedNewHttpCalls ?? 12}</strong> 次（绝不重跑包 1）
                </div>
                <button
                  type="button"
                  disabled={activeRun?.status === "running"}
                  onClick={() => void handleStartProsePack("prose_followup_12")}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded cursor-pointer disabled:opacity-50"
                  style={{ borderColor: t.accent, color: t.accent }}
                >
                  <Play className="w-3.5 h-3.5" />
                  运行包 2（顺势 12 单元）
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1 border-t" style={{ borderColor: t.hairline }}>
              <button
                type="button"
                disabled={activeRun?.status === "running"}
                onClick={() => void handleAssembleFull24PureLocal()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border rounded cursor-pointer disabled:opacity-50"
                style={{ borderColor: t.hairline, color: t.inkPrimary }}
              >
                汇总 24 单元盲评包（纯本地 0 HTTP）
              </button>

              {assembleMissingIds.length > 0 && (
                <button
                  type="button"
                  disabled={activeRun?.status === "running"}
                  onClick={() =>
                    void handleStartProsePack(
                      "prose_full_24",
                      assembleMissingIds,
                      "reuse_cached_ok"
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border rounded cursor-pointer"
                  style={{ borderColor: t.accent, color: t.accent }}
                >
                  <Play className="w-3.5 h-3.5" />
                  仅补跑缺失单元 ({assembleMissingIds.length})
                </button>
              )}

              {failedProseCellIds.length > 0 && activeRun?.kind === "prose_compare" && (
                <button
                  type="button"
                  disabled={activeRun.status === "running"}
                  onClick={() =>
                    void handleStartProsePack(
                      activeRun.pack as Batch0ProsePackId,
                      failedProseCellIds,
                      "force_resample"
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border rounded cursor-pointer"
                  style={{ borderColor: t.danger, color: t.danger }}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  仅重跑异常/截断单元 ({failedProseCellIds.length})
                </button>
              )}

              {activeRun?.status === "running" && (
                <button
                  type="button"
                  onClick={() => void handleStopRun()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded cursor-pointer"
                  style={{ borderColor: t.danger, color: t.danger }}
                >
                  <Square className="w-3.5 h-3.5" />
                  立即停止
                </button>
              )}
            </div>
          </div>

          {/* Active Prose Run Results & Separated Exports */}
          {activeRun && activeRun.kind === "prose_compare" && activeRun.proseCells && (
            <div
              className="border rounded-md overflow-hidden"
              style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
            >
              <div
                className="px-3 py-2.5 border-b flex flex-wrap items-center justify-between gap-2"
                style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
              >
                <div className="text-xs font-mono-code tabular-nums flex flex-wrap items-center gap-x-3 gap-y-1">
                  <strong style={{ color: t.inkPrimary }}>{activeRun.runId}</strong>
                  <span style={{ color: statusColor(activeRun.status, t) }}>
                    {activeRun.status}
                  </span>
                  <span style={{ color: t.inkSecondary }}>
                    成功 {activeRun.metrics.okUnits}/{activeRun.metrics.totalUnits}
                  </span>
                  <span style={{ color: t.inkSecondary }}>
                    HTTP {activeRun.metrics.actualHttpDispatches} · 缓存 {activeRun.metrics.cacheHits} · Brain 0
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleExportRun(activeRun.runId, "blind_packet")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer"
                    style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
                  >
                    <Download className="w-3 h-3" />
                    匿名盲评包 (.md)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportRun(activeRun.runId, "reveal_key")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border rounded cursor-pointer"
                    style={{ borderColor: t.hairline, color: t.inkPrimary }}
                  >
                    <Download className="w-3 h-3" />
                    答案映射 (.json)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportRun(activeRun.runId, "research_report")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border rounded cursor-pointer"
                    style={{ borderColor: t.hairline, color: t.inkSecondary }}
                  >
                    <Download className="w-3 h-3" />
                    完整研究报告 (.md)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportRun(activeRun.runId, "raw_json")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border rounded cursor-pointer"
                    style={{ borderColor: t.hairline, color: t.inkSecondary }}
                  >
                    <Download className="w-3 h-3" />
                    原始数据 (.json)
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr
                      className="border-b text-[11px]"
                      style={{ borderColor: t.hairline, color: t.inkMuted }}
                    >
                      <th className="py-2 px-3">单元</th>
                      <th className="py-2 px-2">Arm</th>
                      <th className="py-2 px-2">状态</th>
                      <th className="py-2 px-2">来源</th>
                      <th className="py-2 px-2">HTTP</th>
                      <th className="py-2 px-2">字数</th>
                      <th className="py-2 px-3">备注</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y font-mono-code tabular-nums" style={{ borderColor: t.hairline }}>
                    {activeRun.proseCells.map((cell) => {
                      const open = expandedCellId === cell.cellId;
                      return (
                        <React.Fragment key={cell.cellId}>
                          <tr
                            className="cursor-pointer"
                            onClick={() => setExpandedCellId(open ? null : cell.cellId)}
                          >
                            <td className="py-2 px-3" style={{ color: t.inkPrimary }}>
                              {cell.sourceId} · {cell.inputLabel}
                            </td>
                            <td className="py-2 px-2 font-semibold" style={{ color: t.inkPrimary }}>
                              {cell.arm}
                            </td>
                            <td className="py-2 px-2" style={{ color: statusColor(cell.status, t) }}>
                              {cell.status}
                            </td>
                            <td className="py-2 px-2" style={{ color: t.inkSecondary }}>
                              {cell.fromCache ? "缓存" : "实发"}
                            </td>
                            <td className="py-2 px-2" style={{ color: t.inkSecondary }}>
                              {cell.actualNetworkDispatches}
                            </td>
                            <td className="py-2 px-2" style={{ color: t.inkSecondary }}>
                              {cell.proseChars}
                            </td>
                            <td className="py-2 px-3 font-sans text-[11px]" style={{ color: cell.error ? t.danger : t.inkMuted }}>
                              {cell.error || cell.finishReason || "-"}
                            </td>
                          </tr>
                          {open && (
                            <tr>
                              <td
                                colSpan={7}
                                className="p-3 font-sans text-xs"
                                style={{ backgroundColor: t.surfaceSubtle, color: t.inkPrimary }}
                              >
                                <div className="whitespace-pre-wrap leading-relaxed">
                                  {cell.proseText || cell.error || "(空)"}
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
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2: FIXED-PROSE CONTINUOUS REAL SYNC REPLAY (PACK 3) */}
      {subTab === "sync" && catalog && (
        <div className="flex flex-col gap-4">
          <div
            className="p-3.5 border rounded-md flex flex-col gap-3"
            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
          >
            <div className="text-xs font-medium" style={{ color: t.inkPrimary }}>
              选择回放链（固定正文连续调用真实 Sync，绝不要求 Sync 捏造 improv_seed，0 Brain 调用）
            </div>

            <div className="flex flex-col gap-2">
              {catalog.syncChains.map((ch) => {
                const checked = selectedChainIds.includes(ch.chainId);
                return (
                  <label
                    key={ch.chainId}
                    className="p-2.5 border rounded flex items-start gap-2.5 cursor-pointer"
                    style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setSelectedChainIds((prev) =>
                          e.target.checked
                            ? Array.from(new Set([...prev, ch.chainId]))
                            : prev.filter((id) => id !== ch.chainId)
                        );
                      }}
                      className="mt-0.5"
                    />
                    <div className="flex-1 min-w-0 text-xs">
                      <div className="font-medium flex flex-wrap items-center gap-2" style={{ color: t.inkPrimary }}>
                        <span>{ch.title}</span>
                        <span className="font-mono-code text-[11px]" style={{ color: t.inkMuted }}>
                          ({ch.turnCount} 轮 · {ch.category === "core_pack3" ? "核心包 3" : "专项研究"} ·{" "}
                          {{
                            unmodified_production_merged: "历史回包合并",
                            synthetic_brain_fixture: "手写样例",
                            controlled_counterfactual_override: "反事实控制变量",
                            synthetic_cross_genre_fixture: "跨题材合成",
                          }[ch.stateOrigin]}
                          )
                        </span>
                      </div>
                      <div className="text-[11px] mt-0.5" style={{ color: t.inkSecondary }}>
                        {ch.researchGoal}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs pt-2 border-t" style={{ borderColor: t.hairline }}>
              <label className="inline-flex items-center gap-1.5 cursor-pointer" style={{ color: t.inkPrimary }}>
                <input
                  type="checkbox"
                  checked={stopOnWakeup}
                  onChange={(e) => {
                    setStopOnWakeup(e.target.checked);
                    if (e.target.checked) setContinueAfterWakeup(false);
                  }}
                />
                首次自然触发 Brain 唤醒即硬停（默认推荐 · 0 Brain）
              </label>

              {!stopOnWakeup && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer" style={{ color: t.danger }}>
                  <input
                    type="checkbox"
                    checked={continueAfterWakeup}
                    onChange={(e) => setContinueAfterWakeup(e.target.checked)}
                  />
                  反事实继续（后续轮次显式标记「跳过自然 Brain 重编」）
                </label>
              )}

              <label className="inline-flex items-center gap-1.5 cursor-pointer" style={{ color: t.inkSecondary }}>
                <input
                  type="checkbox"
                  checked={simulateD0Exposure}
                  onChange={(e) => setSimulateD0Exposure(e.target.checked)}
                />
                显式对照：模拟 @D0 曝光（默认关闭，不伪造历史曝光）
              </label>

              <label className="inline-flex items-center gap-1.5" style={{ color: t.inkSecondary }}>
                maxCalls（默认继承）
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={syncMaxCallsOverride}
                  onChange={(e) => setSyncMaxCallsOverride(e.target.value)}
                  placeholder={String(catalog.inheritedBudget?.maxCallsPerRun ?? 24)}
                  className="w-16 px-2 py-1 border rounded font-mono-code text-xs bg-transparent"
                  style={{ borderColor: t.hairline, color: t.inkPrimary }}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-mono-code tabular-nums" style={{ color: t.inkSecondary }}>
                已选 {selectedChainIds.length} 链 · 总轮次 {syncPreview?.totalUnits ?? 0} · 预计最多 HTTP{" "}
                <strong style={{ color: t.accent }}>{syncPreview?.projectedNewHttpCalls ?? 0}</strong> 次（Sync）· Brain 0 次
              </div>
              <div className="flex items-center gap-2">
                {activeRun?.status === "running" && (
                  <button
                    type="button"
                    onClick={() => void handleStopRun()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border rounded cursor-pointer"
                    style={{ borderColor: t.danger, color: t.danger }}
                  >
                    <Square className="w-3.5 h-3.5" />
                    停止
                  </button>
                )}
                <button
                  type="button"
                  disabled={activeRun?.status === "running"}
                  onClick={() => void handleStartSyncReplay()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
                >
                  <Play className="w-3.5 h-3.5" />
                  运行包 3 · 真 Sync 回放
                </button>
              </div>
            </div>
          </div>

          {activeRun && activeRun.kind === "sync_replay" && activeRun.syncChains && (
            <div className="flex flex-col gap-3">
              <div
                className="px-3 py-2 border rounded flex flex-wrap items-center justify-between gap-2 text-xs"
                style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
              >
                <div className="font-mono-code tabular-nums flex flex-wrap items-center gap-3">
                  <strong style={{ color: t.inkPrimary }}>{activeRun.runId}</strong>
                  <span style={{ color: statusColor(activeRun.status, t) }}>{activeRun.status}</span>
                  <span style={{ color: t.inkSecondary }}>
                    Sync HTTP {activeRun.metrics.syncHttpDispatches} · Brain 0
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleExportRun(activeRun.runId, "research_report")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer"
                    style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
                  >
                    <Download className="w-3 h-3" />
                    导出研究报告 (.md)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportRun(activeRun.runId, "raw_json")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border rounded cursor-pointer"
                    style={{ borderColor: t.hairline, color: t.inkSecondary }}
                  >
                    <Download className="w-3 h-3" />
                    原始 JSON
                  </button>
                </div>
              </div>

              {activeRun.syncChains.map((ch) => (
                <div
                  key={ch.chainId}
                  className="border rounded-md overflow-hidden"
                  style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                >
                  <div
                    className="px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
                    style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                  >
                    <strong style={{ color: t.inkPrimary }}>{ch.title}</strong>
                    <span className="font-mono-code text-[11px]" style={{ color: ch.stoppedOnWakeup ? t.accent : t.inkMuted }}>
                      {ch.stopWakeupFloor !== null
                        ? `自然唤醒 F${ch.stopWakeupFloor}（${ch.stopWakeupKind}）${ch.stoppedOnWakeup ? " · 已硬停" : ""}`
                        : "未触发唤醒"}
                    </span>
                  </div>
                  <div className="divide-y" style={{ borderColor: t.hairline }}>
                    {ch.turns.map((turn) => (
                      <div key={turn.turnIndex} className="p-3 text-xs flex flex-col gap-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono-code text-[11px]">
                          <span style={{ color: t.inkPrimary }}>
                            T{turn.turnIndex} · F{turn.floor}
                            {turn.counterfactualSkippedBrainReplan && " [反事实：跳过自然 Brain 重编]"}
                          </span>
                          <span style={{ color: statusColor(turn.status, t) }}>
                            {turn.status} · HTTP {turn.actualNetworkDispatches}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono-code" style={{ color: t.inkSecondary }}>
                          漏斗：{turn.funnelBefore} → <strong style={{ color: t.inkPrimary }}>{turn.funnelAfter}</strong>
                          {turn.parsedSync && (
                            <>
                              {" · "}scene_shifted={String(Boolean(turn.parsedSync.scene_shifted))}
                              {" · "}stance={String(turn.parsedSync.player_stance || "")}
                              {" · "}improv_seed={JSON.stringify(turn.parsedSync.improv_seed || "")}
                            </>
                          )}
                        </div>
                        {turn.crossSceneNoImprovSeedObservation && (
                          <div
                            className="text-[11px] px-2 py-1 border rounded"
                            style={{ borderColor: t.accent, color: t.inkPrimary, backgroundColor: t.surfaceSubtle }}
                          >
                            {turn.crossSceneNoImprovSeedObservation.note}
                          </div>
                        )}
                        {turn.wakeupDecision && (
                          <div
                            className="text-[11px] font-mono-code"
                            style={{ color: turn.wakeupDecision.shouldWake ? t.accent : t.inkMuted }}
                          >
                            Wakeup: shouldWake={String(turn.wakeupDecision.shouldWake)} ({turn.wakeupDecision.kind}) — {turn.wakeupDecision.reason}
                          </div>
                        )}
                        {(turn.validationError || turn.error) && (
                          <div className="text-[11px]" style={{ color: t.danger }}>
                            {turn.validationError || turn.error}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 3: SISTER SMALL-PIZZA INTERACTIVE EXPERIMENT (PACK 4) */}
      {subTab === "pizza" && catalog && (
        <div className="flex flex-col gap-4">
          <div
            className="p-3.5 border rounded-md flex flex-col gap-2.5"
            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                  {catalog.smallPizza.title}
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: t.inkMuted }}>
                  每轮严格 1 次正文生成 + 1 次真 Sync 结算，0 Brain；预算上限 5 轮，触发唤醒即停手。
                </div>
              </div>
              <div className="flex items-center gap-2">
                {pizzaSessions.length > 0 && (
                  <select
                    aria-label="选择小披萨会话"
                    value={activePizza?.sessionId || ""}
                    onChange={(e) => {
                      const id = e.target.value;
                      if (id) {
                        void fetchBatch0PizzaSession(id, accessToken).then((r) =>
                          setActivePizza(r.session)
                        );
                      }
                    }}
                    className="px-2 py-1 text-xs font-mono-code border rounded bg-transparent"
                    style={{ borderColor: t.hairline, color: t.inkPrimary }}
                  >
                    {pizzaSessions.map((s) => (
                      <option key={s.sessionId} value={s.sessionId}>
                        {s.sessionId} ({s.turnsCompleted}/{s.maxTurnsBudget} 轮)
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => void handleCreatePizza()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer"
                  style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  新建 F386 会话
                </button>
              </div>
            </div>

            <ul className="text-[11px] list-disc pl-4 space-y-0.5" style={{ color: t.inkSecondary }}>
              {catalog.smallPizza.evaluationCriteria.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </div>

          {activePizza ? (
            <div className="flex flex-col gap-3">
              <div
                className="px-3 py-2 border rounded flex flex-wrap items-center justify-between gap-2 text-xs font-mono-code tabular-nums"
                style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
              >
                <div className="flex flex-wrap items-center gap-3">
                  <strong style={{ color: t.inkPrimary }}>{activePizza.sessionId}</strong>
                  <span style={{ color: t.inkSecondary }}>
                    轮次 {activePizza.turns.length}/{activePizza.maxTurnsBudget}
                  </span>
                  <span style={{ color: t.inkSecondary }}>
                    当前楼层 F{activePizza.currentFloor}
                  </span>
                  <span style={{ color: t.inkSecondary }}>
                    Prose {activePizza.totalProseHttpDispatches} · Sync {activePizza.totalSyncHttpDispatches} · Brain 0
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleExportPizza("report_md")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border rounded cursor-pointer"
                    style={{ borderColor: t.hairline, color: t.inkPrimary }}
                  >
                    <Download className="w-3 h-3" />
                    导出报告 (.md)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportPizza("raw_json")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border rounded cursor-pointer"
                    style={{ borderColor: t.hairline, color: t.inkSecondary }}
                  >
                    <Download className="w-3 h-3" />
                    原始 JSON
                  </button>
                </div>
              </div>

              {activePizza.stoppedOnWakeup && (
                <div
                  className="p-3 border rounded text-xs flex flex-wrap items-center justify-between gap-2"
                  style={{ borderColor: t.accent, backgroundColor: t.surfaceSubtle, color: t.inkPrimary }}
                >
                  <div>
                    自然 Brain 唤醒已触发（{activePizza.stopWakeupKind}：{activePizza.stopWakeupReason}）。按实验纪律已停手（0 Brain 调用）。
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pizzaAllowCounterfactual}
                      onChange={(e) => setPizzaAllowCounterfactual(e.target.checked)}
                    />
                    允许反事实继续（跳过 Brain 重编）
                  </label>
                </div>
              )}

              {activePizza.pendingSyncRetry && (
                <div
                  className="p-3 border rounded text-xs flex flex-wrap items-center justify-between gap-2"
                  style={{ borderColor: t.danger, backgroundColor: t.surfaceSubtle, color: t.danger }}
                >
                  <div>
                    Turn {activePizza.pendingSyncRetry.turnIndex} 正文已保留，但真 Sync 结算失败（
                    {activePizza.pendingSyncRetry.lastSyncError}）。禁止携带未结算状态进入下一轮；请显式重试本轮 Sync 或停止会话。
                  </div>
                  <button
                    type="button"
                    disabled={pizzaStepping}
                    onClick={() => void handleRetryPizzaSync()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer disabled:opacity-50"
                    style={{ backgroundColor: t.danger, color: t.accentTextOnSolid }}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    仅重试本轮 Sync（0 正文请求）
                  </button>
                </div>
              )}

              {/* Turn Input Box */}
              {activePizza.turns.filter((x) => x.settled !== false).length < activePizza.maxTurnsBudget && (
                <div
                  className="p-3 border rounded-md flex flex-col gap-2"
                  style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium" style={{ color: t.inkPrimary }}>
                      第 {nextPizzaTurnIndex} 轮玩家输入
                      {nextPizzaTurnIndex >= 3 ? "（开放接话 · 依据上轮真实正文自然回应）" : ""}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activePizza.recommendedInputs
                        .filter((r) => r.turnIndex === nextPizzaTurnIndex)
                        .map((rec) => (
                          <button
                            key={rec.turnIndex}
                            type="button"
                            onClick={() => setPizzaInput(rec.text)}
                            className="px-2 py-1 text-[11px] border rounded cursor-pointer"
                            style={{ borderColor: t.accent, color: t.accent }}
                          >
                            填入推荐 T{rec.turnIndex}：「{rec.text}」
                          </button>
                        ))}
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    value={pizzaInput}
                    onChange={(e) => setPizzaInput(e.target.value)}
                    placeholder="输入你作为哥哥沈舟本轮的动作或对话..."
                    className="w-full p-2 text-xs border rounded bg-transparent resize-y"
                    style={{ borderColor: t.hairline, color: t.inkPrimary }}
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={
                        pizzaStepping ||
                        Boolean(activePizza.pendingSyncRetry) ||
                        (activePizza.stoppedOnWakeup && !pizzaAllowCounterfactual)
                      }
                      onClick={() => void handleStepPizza()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer disabled:opacity-50"
                      style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
                    >
                      <Play className="w-3.5 h-3.5" />
                      {pizzaStepping ? "正在执行（1 正文 + 1 Sync）..." : "发送本轮（1 正文 + 1 Sync）"}
                    </button>
                  </div>
                </div>
              )}

              {/* Turn Transcript */}
              <div className="flex flex-col gap-3">
                {activePizza.turns.map((turn) => (
                  <div
                    key={turn.turnIndex}
                    className="p-3 border rounded-md flex flex-col gap-2 text-xs"
                    style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono-code text-[11px]">
                      <strong style={{ color: t.inkPrimary }}>
                        Turn {turn.turnIndex} · F{turn.userFloor} → F{turn.assistantFloor}
                      </strong>
                      <span style={{ color: t.inkSecondary }}>
                        @D0[{turn.d0StageMode}] {turn.d0SelectedSparkIds.join(",") || "无卡"} · 漏斗{" "}
                        {turn.funnelBefore} → {turn.funnelAfter}
                      </span>
                    </div>
                    <div
                      className="px-2.5 py-1.5 border rounded"
                      style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkPrimary }}
                    >
                      <strong>玩家：</strong>
                      {turn.playerInput}
                    </div>
                    <div className="whitespace-pre-wrap leading-relaxed" style={{ color: t.inkPrimary }}>
                      {turn.proseText || turn.proseError || "(无正文)"}
                    </div>
                    <div className="text-[11px] font-mono-code" style={{ color: t.inkMuted }}>
                      切口：{turn.sparksAfter.map((s) => `${s.id}:${s.status}`).join(" | ") || "(无)"}
                      {turn.wakeupDecision && (
                        <>
                          {" · "}Wakeup={String(turn.wakeupDecision.shouldWake)} ({turn.wakeupDecision.reason})
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div
              className="p-6 border rounded text-center text-xs"
              style={{ borderColor: t.hairline, color: t.inkMuted }}
            >
              点击右上角「新建 F386 会话」开始妹妹小披萨逐轮互动实验（仅在你点击发送时消耗 1 次正文 + 1 次 Sync）。
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 4: HISTORY */}
      {subTab === "history" && (
        <div
          className="border rounded-md overflow-hidden"
          style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
        >
          {runs.length === 0 ? (
            <div className="p-6 text-center text-xs" style={{ color: t.inkMuted }}>
              暂无 Batch 0 运行记录。
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr
                  className="border-b text-[11px]"
                  style={{ borderColor: t.hairline, color: t.inkMuted }}
                >
                  <th className="py-2 px-3">编号</th>
                  <th className="py-2 px-2">实验包</th>
                  <th className="py-2 px-2">模型</th>
                  <th className="py-2 px-2">状态</th>
                  <th className="py-2 px-2">成功/总数</th>
                  <th className="py-2 px-2">HTTP / 缓存</th>
                  <th className="py-2 px-3">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y font-mono-code tabular-nums" style={{ borderColor: t.hairline }}>
                {runs.map((r) => (
                  <tr key={r.runId}>
                    <td className="py-2 px-3" style={{ color: t.inkPrimary }}>
                      {r.runId}
                    </td>
                    <td className="py-2 px-2 font-sans" style={{ color: t.inkSecondary }}>
                      {r.packLabel}
                    </td>
                    <td className="py-2 px-2" style={{ color: t.inkSecondary }}>
                      {r.effectiveModel}
                    </td>
                    <td className="py-2 px-2" style={{ color: statusColor(r.status, t) }}>
                      {r.status}
                    </td>
                    <td className="py-2 px-2" style={{ color: t.inkSecondary }}>
                      {r.okUnits}/{r.totalUnits}
                    </td>
                    <td className="py-2 px-2" style={{ color: t.inkSecondary }}>
                      {r.actualHttpDispatches} / {r.cacheHits}
                    </td>
                    <td className="py-2 px-3">
                      <button
                        type="button"
                        onClick={() => {
                          void fetchBatch0RunDetail(r.runId, accessToken).then((res) => {
                            setActiveRun(res.run);
                            setSubTab(res.run.kind === "sync_replay" ? "sync" : "prose");
                          });
                        }}
                        className="underline font-sans cursor-pointer"
                        style={{ color: t.accent }}
                      >
                        查看
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      {/* SUBTAB 5: PHASE 2 (EXP 0 / EXP 1 / EXP 2) */}
      {subTab === "phase2" && (
        <EvalPhase2Section
          theme={t}
          accessToken={accessToken}
          onOpenConfig={onOpenConfig}
        />
      )}
      {/* SUBTAB 6: V5.3.4 MINIMAL PROSE PILOT (2 SCENARIOS x 7 ARMS = 14 CALLS) */}
      {subTab === "pilot" && (
        <EvalProsePilotSection
          theme={t}
          accessToken={accessToken}
          onOpenConfig={onOpenConfig}
        />
      )}
    </div>
  );
}
