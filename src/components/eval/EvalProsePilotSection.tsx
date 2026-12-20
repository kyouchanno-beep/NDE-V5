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
  type PilotArmId,
  type PilotCachePolicy,
  type PilotCatalog,
  type PilotPackId,
  type PilotPlanEntry,
  type PilotPreflightPreview,
  type PilotRunRecord,
  type PilotScenarioId,
} from "../../utils/evalWorkbenchClient";

interface EvalProsePilotSectionProps {
  theme: PromptStudioTheme;
  accessToken: string;
  onOpenConfig: () => void;
}

const ALL_ARMS: PilotArmId[] = [
  "A",
  "B",
  "C",
  "D",
  "E_q",
  "E_s",
  "F",
  "P0",
  "P0_no_stance",
  "P1",
  "P2",
  "P3",
  "V0",
  "V3",
];

interface CustomScenarioRowState {
  enabled: boolean;
  arms: PilotArmId[];
  samplesPerCell: number;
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

const PRESET_PACK_OPTIONS: Array<{
  id: PilotPackId;
  suite: "R05" | "R06" | "R07" | "R08" | "CUSTOM";
  label: string;
  shortLabel: string;
}> = [
  {
    id: "r08_option3_4",
    suite: "R08",
    label: "R08 方案 3 单句对照 · 4（矿道议价 A + 改道 B × V0/V3）",
    shortLabel: "R08 方案 3 · 4",
  },
  {
    id: "r07_all_21",
    suite: "R07",
    label: "R07 全量 21（@D0 投影风格 Q1/Q2/M/T/G）",
    shortLabel: "R07 全量 21",
  },
  {
    id: "r07_q_pair_8",
    suite: "R07",
    label: "R07 安静配对 Q1+Q2 · 8",
    shortLabel: "R07 Q1+Q2 · 8",
  },
  {
    id: "r07_m_4",
    suite: "R07",
    label: "R07 多人博弈 M · 4",
    shortLabel: "R07 M · 4",
  },
  {
    id: "r07_t_5",
    suite: "R07",
    label: "R07 转向消融 T · 5（含 P0_no_stance）",
    shortLabel: "R07 T · 5",
  },
  {
    id: "r07_g_4",
    suite: "R07",
    label: "R07 人物成长 G · 4",
    shortLabel: "R07 G · 4",
  },
  { id: "pilot_all_14", suite: "R05", label: "R05 全量 14（S1+S2×7臂）", shortLabel: "R05 全量 14" },
  { id: "pilot_s1_7", suite: "R05", label: "R05 仅 S1 · 7", shortLabel: "R05 S1 · 7" },
  { id: "pilot_s2_7", suite: "R05", label: "R05 仅 S2 · 7", shortLabel: "R05 S2 · 7" },
  {
    id: "r06_slice_a_18",
    suite: "R06",
    label: "R06 切片 A · 18（S4×5臂×2 + S2×4臂×2）",
    shortLabel: "R06 切片 A · 18",
  },
  {
    id: "r06_slice_b_16",
    suite: "R06",
    label: "R06 切片 B · 16（S1a/b×4臂×1 + S3×4臂×2）",
    shortLabel: "R06 切片 B · 16",
  },
  {
    id: "r06_slice_c_12",
    suite: "R06",
    label: "R06 切片 C · 12单元（S2/S3 补齐 E_q/E_s×3）",
    shortLabel: "R06 切片 C · 12",
  },
  {
    id: "custom",
    suite: "CUSTOM",
    label: "自定义选场景 / 选臂 / 重复次数",
    shortLabel: "自定义计划",
  },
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

function buildDefaultCustomRows(): Record<PilotScenarioId, CustomScenarioRowState> {
  return {
    PILOT_S1_DAILY: { enabled: false, arms: ["C", "D", "E_q", "F"], samplesPerCell: 1 },
    PILOT_S2_PIVOT: { enabled: false, arms: ["C", "D", "E_q", "F"], samplesPerCell: 1 },
    R06_S1A_BEFORE: { enabled: false, arms: ["C", "D", "E_q", "F"], samplesPerCell: 1 },
    R06_S1B_AFTER: { enabled: false, arms: ["C", "D", "E_q", "F"], samplesPerCell: 1 },
    R06_S2_INTIMACY: { enabled: false, arms: ["C", "D", "E_q", "F"], samplesPerCell: 2 },
    R06_S3_CAUSAL_GROUP: { enabled: false, arms: ["C", "D", "E_q", "F"], samplesPerCell: 2 },
    R06_S4_LONG_CONTEXT: { enabled: false, arms: ["A", "C", "D", "E_q", "F"], samplesPerCell: 2 },
    R07_Q1_QUIET_REST: { enabled: true, arms: ["P0", "P1", "P2", "P3"], samplesPerCell: 1 },
    R07_Q2_ACTIVE_ALBUM: { enabled: true, arms: ["P0", "P1", "P2", "P3"], samplesPerCell: 1 },
    R07_M_MULTI_GAME: { enabled: true, arms: ["P0", "P1", "P2", "P3"], samplesPerCell: 1 },
    R07_T_STANCE_PIVOT: {
      enabled: true,
      arms: ["P0", "P0_no_stance", "P1", "P2", "P3"],
      samplesPerCell: 1,
    },
    R07_G_GROWTH_DAILY: { enabled: true, arms: ["P0", "P1", "P2", "P3"], samplesPerCell: 1 },
    R08_T_CONTINUE: { enabled: true, arms: ["V0", "V3"], samplesPerCell: 1 },
    R08_T_PIVOT: { enabled: true, arms: ["V0", "V3"], samplesPerCell: 1 },
  };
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

  const [selectedPack, setSelectedPack] = useState<PilotPackId>("r08_option3_4");
  const [customRows, setCustomRows] = useState<Record<PilotScenarioId, CustomScenarioRowState>>(
    buildDefaultCustomRows
  );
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

  const [auditSuiteFilter, setAuditSuiteFilter] = useState<"ALL" | "R08" | "R07" | "R06" | "R05">("R08");
  const [expandedScenarioId, setExpandedScenarioId] = useState<string | null>("R08_T_PIVOT");
  const [expandedFullPromptCellId, setExpandedFullPromptCellId] = useState<string | null>(null);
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
      setErrorMsg(err instanceof Error ? err.message : "加载 V5.3.4 正文实验目录失败。");
    } finally {
      setLoading(false);
    }
  }, [accessToken, activeRun]);

  useEffect(() => {
    void loadCatalog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  const customEntries: PilotPlanEntry[] = useMemo(() => {
    if (!catalog) return [];
    const out: PilotPlanEntry[] = [];
    for (const sc of catalog.scenarios) {
      const row = customRows[sc.scenarioId];
      if (!row?.enabled) continue;
      const validArms = ALL_ARMS.filter(
        (arm) => row.arms.includes(arm) && sc.supportedArms.includes(arm)
      );
      out.push({
        scenarioId: sc.scenarioId,
        arms: validArms,
        samplesPerCell: row.samplesPerCell,
      });
    }
    return out;
  }, [catalog, customRows]);

  const customLocalErrors = useMemo(() => {
    if (selectedPack !== "custom") return [];
    if (customEntries.length === 0) {
      return ["自定义模式至少需要勾选一个场景。"];
    }
    const errs: string[] = [];
    for (const entry of customEntries) {
      if (entry.arms.length === 0) {
        const sc = catalog?.scenarios.find((s) => s.scenarioId === entry.scenarioId);
        errs.push(`场景 ${sc?.shortCode || entry.scenarioId} 至少需要勾选一个实验臂。`);
      }
    }
    return errs;
  }, [selectedPack, customEntries, catalog]);

  const callsValidation = validateOptionalMaxCallsInput(perRunMaxCallsInput);
  const usdValidation = validateOptionalMaxBudgetInput(perRunMaxUsdInput);
  const localValidationErrors = [
    ...customLocalErrors,
    ...(callsValidation.error ? [callsValidation.error] : []),
    ...(usdValidation.error ? [usdValidation.error] : []),
  ];

  const currentPreviewKey = JSON.stringify({
    selectedPack,
    entries: selectedPack === "custom" ? customEntries : null,
    cachePolicy,
    expectedModel: expectedModel.trim(),
    confirmReuseBrain,
    maxCalls: callsValidation.value ?? null,
    maxBudgetUsd: usdValidation.value ?? null,
    cachedOkTotal: catalog?.cachedOkTotal ?? 0,
  });

  useEffect(() => {
    if (!catalog) return;
    if (localValidationErrors.length > 0) {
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
        ...(selectedPack === "custom" ? { entries: customEntries } : {}),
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
    catalog,
    accessToken,
    selectedPack,
    customEntries,
    cachePolicy,
    expectedModel,
    confirmReuseBrain,
    callsValidation.value,
    usdValidation.value,
    localValidationErrors.length,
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
    localValidationErrors.length === 0 &&
    !previewError &&
    loadedPreviewKey === currentPreviewKey &&
    planPreview !== null &&
    planPreview.pack === selectedPack;

  const handleLaunchSelectedPack = async () => {
    if (localValidationErrors.length > 0) {
      setErrorMsg(localValidationErrors.join("；"));
      return;
    }
    if (!previewFresh || !planPreview) {
      setErrorMsg("当前执行计划预检尚未同步完成，请等待预检刷新后再启动。");
      return;
    }
    if (planPreview.blockedByInvalidPlan || planPreview.blockedByInvalidBudget) {
      setErrorMsg(
        [...planPreview.invalidPlanErrors, ...planPreview.invalidBudgetErrors].join("；") ||
          "计划或预算参数无效，已拦截。"
      );
      return;
    }
    setLaunching(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await startPilotRun(
        {
          pack: selectedPack,
          ...(selectedPack === "custom" ? { entries: customEntries } : {}),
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
          `已启动正文实验 ${res.run.runId}（${res.run.packLabel}｜调用次数硬上限 ${res.run.maxCalls} 次 / 费用保护 $${res.run.maxBudgetUsd}｜0 Brain / 0 Sync / 0 Judge）。`
        );
      }
      const cat = await fetchPilotCatalog(accessToken);
      setCatalog(cat.catalog);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "启动正文实验失败。");
    } finally {
      setLaunching(false);
    }
  };

  const handleStop = async () => {
    setErrorMsg(null);
    try {
      const res = await stopPilotRun(accessToken);
      setNoticeMsg(res.stopped ? `已发送中止信号：${res.runId}` : "当前没有正在运行的正文实验。");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "中止正文实验失败。");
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

  const toggleCustomScenario = (scenarioId: PilotScenarioId) => {
    setCustomRows((prev) => ({
      ...prev,
      [scenarioId]: { ...prev[scenarioId], enabled: !prev[scenarioId].enabled },
    }));
  };

  const toggleCustomArm = (scenarioId: PilotScenarioId, arm: PilotArmId) => {
    setCustomRows((prev) => {
      const cur = prev[scenarioId];
      const exists = cur.arms.includes(arm);
      const nextArms = exists
        ? cur.arms.filter((a) => a !== arm)
        : ALL_ARMS.filter((a) => a === arm || cur.arms.includes(a));
      return {
        ...prev,
        [scenarioId]: { ...cur, enabled: true, arms: nextArms },
      };
    });
  };

  const setCustomRowSamples = (scenarioId: PilotScenarioId, samplesPerCell: number) => {
    setCustomRows((prev) => ({
      ...prev,
      [scenarioId]: { ...prev[scenarioId], samplesPerCell },
    }));
  };

  const applyCustomRepeatAll = (samplesPerCell: number) => {
    setCustomRows((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(next) as PilotScenarioId[]) {
        next[key] = { ...next[key], samplesPerCell };
      }
      return next;
    });
  };

  const applyCustomPresetTemplate = (kind: "r07_all" | "r06_core" | "r06_eq_es" | "clear") => {
    setCustomRows((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(next) as PilotScenarioId[]) {
        if (kind === "clear") {
          next[key] = { ...next[key], enabled: false };
        } else if (kind === "r07_all") {
          const isR07 = key.startsWith("R07_");
          next[key] = {
            enabled: isR07,
            arms:
              key === "R07_T_STANCE_PIVOT"
                ? ["P0", "P0_no_stance", "P1", "P2", "P3"]
                : ["P0", "P1", "P2", "P3"],
            samplesPerCell: 1,
          };
        } else if (kind === "r06_core") {
          const isR06 = key.startsWith("R06_");
          next[key] = {
            enabled: isR06,
            arms: key === "R06_S4_LONG_CONTEXT" ? ["A", "C", "D", "E_q", "F"] : ["C", "D", "E_q", "F"],
            samplesPerCell: key === "R06_S1A_BEFORE" || key === "R06_S1B_AFTER" ? 1 : 2,
          };
        } else {
          const isTarget = key === "R06_S2_INTIMACY" || key === "R06_S3_CAUSAL_GROUP";
          next[key] = {
            enabled: isTarget,
            arms: ["E_q", "E_s"],
            samplesPerCell: 3,
          };
        }
      }
      return next;
    });
  };

  if (loading && !catalog) {
    return (
      <div className="py-6 text-xs" style={{ color: t.inkMuted }}>
        正在加载 V5.3.4 正文实验（R05 冻结先导 + R06 四类核心验证场景）...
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

  const selectedPackMeta = catalog?.packs.find((p) => p.pack === selectedPack);
  const filteredAuditScenarios = (catalog?.scenarios || []).filter((sc) =>
    auditSuiteFilter === "ALL" ? true : sc.suite === auditSuiteFilter
  );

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
              V5.3.4 正文实验工作台（R07 @D0 投影风格 21 单元 · R06 核心验证 · R05 冻结先导）
            </h3>
            <p className="text-[11px] mt-1 leading-relaxed" style={{ color: t.inkSecondary }}>
              新增 <strong>R07 @D0 投影风格受控实验</strong>（5 场景 = 21 单元：安静配对 Q1/Q2、多人博弈 M、矿道转向与
              characterStance 单变量消融 T、修钟铺人物成长 G；支持按场景分批运行与 1～3 次重复采样，全部 P1/P2/P3
              明确标注为人工受控构造，零预设胜者），并完整保留冻结 R05 与 R06。默认仅调用{" "}
              <strong>Prose</strong> 角色（0 Brain / 0 Sync / 0 Judge），每单元严格单次 HTTP
              守卫、禁止自动重试，预算上限绝不静默抬高。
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
                <span style={{ color: t.inkMuted }}>本地缓存命中（r1；按路径/模型隔离）</span>
                <span style={{ color: t.inkPrimary }}>
                  R07:{" "}
                  {(catalog?.cachedOkByScenario.R07_Q1_QUIET_REST || 0) +
                    (catalog?.cachedOkByScenario.R07_Q2_ACTIVE_ALBUM || 0) +
                    (catalog?.cachedOkByScenario.R07_M_MULTI_GAME || 0) +
                    (catalog?.cachedOkByScenario.R07_T_STANCE_PIVOT || 0) +
                    (catalog?.cachedOkByScenario.R07_G_GROWTH_DAILY || 0)}
                  /21 ｜ R05:{" "}
                  {(catalog?.cachedOkByScenario.PILOT_S1_DAILY || 0) +
                    (catalog?.cachedOkByScenario.PILOT_S2_PIVOT || 0)}
                  /14 ｜ R06:{" "}
                  {(catalog?.cachedOkByScenario.R06_S1A_BEFORE || 0) +
                    (catalog?.cachedOkByScenario.R06_S1B_AFTER || 0) +
                    (catalog?.cachedOkByScenario.R06_S2_INTIMACY || 0) +
                    (catalog?.cachedOkByScenario.R06_S3_CAUSAL_GROUP || 0) +
                    (catalog?.cachedOkByScenario.R06_S4_LONG_CONTEXT || 0)}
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
                      预检执行规划（{planPreview.totalUnits} 单元
                      {previewLoading ? " · 刷新中..." : ""}）
                    </span>
                    <span
                      style={{
                        color:
                          planPreview.expectedSkippedBudgetUnits > 0 ? t.danger : t.inkPrimary,
                      }}
                    >
                      缓存命中 {planPreview.cachedUnits}（不计新增采样）｜ 待发新增{" "}
                      {planPreview.plannedLiveHttpCalls} ｜ 可派发{" "}
                      {planPreview.expectedExecutableLiveCalls} ｜ 预算拦截{" "}
                      {planPreview.expectedSkippedBudgetUnits}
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
                <label
                  className="inline-flex items-center gap-1.5 cursor-pointer"
                  style={{ color: t.inkSecondary }}
                >
                  <input
                    type="radio"
                    name="pilot-cache-policy"
                    checked={cachePolicy === "reuse_cached_ok"}
                    onChange={() => setCachePolicy("reuse_cached_ok")}
                  />
                  复用已成功缓存（断点续跑 / 仅补缺）
                </label>
                <label
                  className="inline-flex items-center gap-1.5 cursor-pointer"
                  style={{ color: t.inkSecondary }}
                >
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
        {planPreview && localValidationErrors.length === 0 && (
          <div
            className="mt-2 px-3 py-1.5 rounded text-[11px] leading-relaxed"
            style={{ backgroundColor: t.surfaceSubtle, color: t.inkSecondary }}
          >
            {planPreview.costProtectionNote}
          </div>
        )}

        {/* Inline Validation / Preflight Error / Budget Warnings */}
        {(localValidationErrors.length > 0 ||
          previewError ||
          (planPreview && planPreview.budgetWarnings.length > 0)) && (
          <div
            className="mt-2 px-3 py-2 border rounded text-[11px] flex flex-col gap-1"
            style={{ borderColor: t.danger, backgroundColor: t.surfaceSubtle, color: t.danger }}
          >
            {localValidationErrors.map((err, idx) => (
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
            {localValidationErrors.length === 0 &&
              planPreview?.budgetWarnings.map((warning, idx) => (
                <div key={`warn-${idx}`} className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{warning}</span>
                </div>
              ))}
          </div>
        )}

        {/* Execution Pack Selector: R05 Legacy + R06 Slices + Custom */}
        <div
          className="mt-2 pt-3 border-t flex flex-col gap-2.5"
          style={{ borderColor: t.hairline }}
        >
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="radiogroup"
            aria-label="选择正文实验执行包或切片"
          >
            <span className="text-[11px] mr-1" style={{ color: t.inkMuted }}>
              执行包 / 切片：
            </span>
            {PRESET_PACK_OPTIONS.map((opt) => {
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

          {/* Selected Preset Description */}
          {selectedPack !== "custom" && selectedPackMeta && (
            <div
              className="px-3 py-1.5 rounded text-[11px] flex flex-wrap items-center justify-between gap-2"
              style={{ backgroundColor: t.surfaceSubtle, color: t.inkSecondary }}
            >
              <span>{selectedPackMeta.description}</span>
              {selectedPackMeta.entries && (
                <span className="font-mono-code text-[10px]" style={{ color: t.inkMuted }}>
                  {selectedPackMeta.entries
                    .map((e) => {
                      const sc = catalog?.scenarios.find((s) => s.scenarioId === e.scenarioId);
                      return `${sc?.shortCode || e.scenarioId}(${e.arms.join("/")}×${e.samplesPerCell})`;
                    })
                    .join(" + ")}
                </span>
              )}
            </div>
          )}

          {/* Custom Per-Scenario × Arm × Repeat Matrix */}
          {selectedPack === "custom" && catalog && (
            <div
              className="p-3 border rounded flex flex-col gap-2.5"
              style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold" style={{ color: t.inkPrimary }}>
                    自定义执行矩阵（支持按场景异构选臂与 1～3 次独立采样）
                  </span>
                  <span style={{ color: t.inkMuted }}>
                    注：R06 场景无冻结 V5.3.3 Arm B 对照，B 列已禁用。
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span style={{ color: t.inkMuted }}>全部重复次数：</span>
                  {[1, 2, 3].map((k) => (
                    <button
                      key={`rep-${k}`}
                      type="button"
                      onClick={() => applyCustomRepeatAll(k)}
                      className="px-2 py-0.5 text-[10px] font-mono-code border rounded cursor-pointer"
                      style={{ borderColor: t.hairline, color: t.inkSecondary }}
                    >
                      ×{k}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => applyCustomPresetTemplate("r07_all")}
                    className="px-2 py-0.5 text-[10px] border rounded cursor-pointer"
                    style={{ borderColor: t.accent, color: t.inkPrimary }}
                  >
                    载入 R07 全量 21
                  </button>
                  <button
                    type="button"
                    onClick={() => applyCustomPresetTemplate("r06_core")}
                    className="px-2 py-0.5 text-[10px] border rounded cursor-pointer"
                    style={{ borderColor: t.hairline, color: t.inkPrimary }}
                  >
                    载入 R06 全部主线
                  </button>
                  <button
                    type="button"
                    onClick={() => applyCustomPresetTemplate("r06_eq_es")}
                    className="px-2 py-0.5 text-[10px] border rounded cursor-pointer"
                    style={{ borderColor: t.hairline, color: t.inkPrimary }}
                  >
                    载入 S2/S3 E_q/E_s×3
                  </button>
                  <button
                    type="button"
                    onClick={() => applyCustomPresetTemplate("clear")}
                    className="px-2 py-0.5 text-[10px] border rounded cursor-pointer"
                    style={{ borderColor: t.hairline, color: t.inkMuted }}
                  >
                    清空
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border rounded" style={{ borderColor: t.hairline }}>
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr style={{ backgroundColor: t.panelBg, color: t.inkMuted }}>
                      <th className="py-1.5 px-2">启用 / 场景</th>
                      {ALL_ARMS.map((arm) => (
                        <th key={arm} className="py-1.5 px-1.5 text-center font-mono-code">
                          {arm}
                        </th>
                      ))}
                      <th className="py-1.5 px-2 text-center">重复</th>
                      <th className="py-1.5 px-2 text-right font-mono-code">小计</th>
                    </tr>
                  </thead>
                  <tbody>
                    {catalog.scenarios.map((sc) => {
                      const row = customRows[sc.scenarioId] || {
                        enabled: false,
                        arms: sc.recommendedArms,
                        samplesPerCell: 1,
                      };
                      const rowUnits = row.enabled ? row.arms.length * row.samplesPerCell : 0;
                      return (
                        <tr
                          key={sc.scenarioId}
                          className="border-t"
                          style={{
                            borderColor: t.hairline,
                            backgroundColor: row.enabled ? t.panelBg : "transparent",
                          }}
                        >
                          <td className="py-1.5 px-2">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={row.enabled}
                                onChange={() => toggleCustomScenario(sc.scenarioId)}
                              />
                              <span className="font-mono-code font-semibold" style={{ color: t.inkPrimary }}>
                                {sc.shortCode}
                              </span>
                              <span
                                className="text-[10px] px-1 border rounded font-mono-code"
                                style={{ borderColor: t.hairline, color: t.inkMuted }}
                              >
                                {sc.suite}
                              </span>
                              <span className="truncate max-w-[210px]" style={{ color: t.inkSecondary }}>
                                {sc.title}
                              </span>
                            </label>
                          </td>
                          {ALL_ARMS.map((arm) => {
                            const supported = sc.supportedArms.includes(arm);
                            const checked = supported && row.arms.includes(arm);
                            return (
                              <td key={`${sc.scenarioId}-${arm}`} className="py-1.5 px-1.5 text-center">
                                <input
                                  type="checkbox"
                                  disabled={!supported}
                                  title={
                                    supported
                                      ? `${sc.shortCode} · Arm ${arm}`
                                      : `${sc.shortCode} 无冻结 V5.3.3 Arm B 对照`
                                  }
                                  checked={checked}
                                  onChange={() => toggleCustomArm(sc.scenarioId, arm)}
                                  className="cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed"
                                />
                              </td>
                            );
                          })}
                          <td className="py-1.5 px-2 text-center">
                            <select
                              aria-label={`${sc.shortCode} 重复采样次数`}
                              value={row.samplesPerCell}
                              onChange={(e) =>
                                setCustomRowSamples(sc.scenarioId, Number(e.target.value))
                              }
                              className="px-1.5 py-0.5 text-[11px] font-mono-code border rounded bg-transparent"
                              style={{ borderColor: t.hairline, color: t.inkPrimary }}
                            >
                              <option value={1}>×1</option>
                              <option value={2}>×2</option>
                              <option value={3}>×3</option>
                            </select>
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono-code" style={{ color: t.inkSecondary }}>
                            {rowUnits}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Launch Action Bar */}
          <div className="flex flex-wrap items-center justify-end gap-2">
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
                localValidationErrors.length > 0 ||
                !previewFresh ||
                Boolean(planPreview?.blockedByInvalidPlan) ||
                Boolean(planPreview?.blockedByInvalidBudget)
              }
              onClick={() => void handleLaunchSelectedPack()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
            >
              <Play className="w-3.5 h-3.5" />
              启动已选计划（
              {PRESET_PACK_OPTIONS.find((o) => o.id === selectedPack)?.shortLabel}
              {planPreview && previewFresh ? ` · 待发 ${planPreview.plannedLiveHttpCalls} 次` : ""}）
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
                成功 {activeRun.metrics.okUnits}/{activeRun.metrics.totalUnits}（新增实测{" "}
                {activeRun.metrics.newIndependentOkUnits ??
                  Math.max(0, activeRun.metrics.okUnits - activeRun.metrics.cacheHits)}{" "}
                / 缓存 {activeRun.metrics.cacheHits}）｜ HTTP{" "}
                {activeRun.metrics.actualHttpDispatches}/{activeRun.maxCalls} ｜ 预算跳过{" "}
                {activeRun.metrics.skippedBudgetUnits} ｜ 异常 {failedOrBadCount} ｜ Brain/Sync/Judge:
                0/0/0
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

          {activeRun.duplicateProseWarnings && activeRun.duplicateProseWarnings.length > 0 && (
            <div
              className="px-3 py-2 border rounded text-[11px] flex flex-col gap-1"
              style={{ borderColor: t.danger, backgroundColor: t.surfaceSubtle, color: t.danger }}
            >
              {activeRun.duplicateProseWarnings.map((w, i) => (
                <div key={`dup-${i}`} className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {activeRun.cells.length > 0 && (
            <div className="overflow-x-auto border rounded" style={{ borderColor: t.hairline }}>
              <table className="w-full text-left border-collapse text-[11px] font-mono-code">
                <thead>
                  <tr style={{ backgroundColor: t.surfaceSubtle, color: t.inkMuted }}>
                    <th className="py-1.5 px-2">Cell</th>
                    <th className="py-1.5 px-2">Arm</th>
                    <th className="py-1.5 px-2">重复</th>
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
                            {cell.duplicateOfCellId ? (
                              <span className="ml-1 text-[10px]" style={{ color: t.danger }}>
                                [重合:{cell.duplicateOfCellId}]
                              </span>
                            ) : null}
                          </td>
                          <td className="py-1.5 px-2" style={{ color: t.inkSecondary }}>
                            {cell.arm}
                          </td>
                          <td className="py-1.5 px-2" style={{ color: t.inkMuted }}>
                            r{cell.sampleIndex ?? 1}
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
                          <tr
                            className="border-t"
                            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                          >
                            <td colSpan={9} className="p-3 font-sans text-xs">
                              {cell.error && (
                                <div className="mb-2 text-[11px]" style={{ color: t.danger }}>
                                  错误：{cell.error}
                                </div>
                              )}
                              <div className="mb-2 text-[11px]" style={{ color: t.inkMuted }}>
                                {cell.armLabel} · 第 {cell.sampleIndex ?? 1} 次采样 · 引导字数{" "}
                                {cell.guidanceChars}
                              </div>
                              <div
                                className="whitespace-pre-wrap leading-relaxed p-2.5 border rounded"
                                style={{
                                  borderColor: t.hairline,
                                  backgroundColor: t.panelBg,
                                  color: t.inkPrimary,
                                }}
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

      {/* Scenarios, Pre-Run Full Request / @D0 Inspection, Diffs & Provenance Audit */}
      {catalog && (
        <div className="flex flex-col gap-3">
          {catalog.r07OfflineSelfAudit && (
            <div
              data-testid="r07-self-audit-banner"
              className="p-3 border rounded-md flex flex-col gap-1.5 text-[11px]"
              style={{
                borderColor: catalog.r07OfflineSelfAudit.ok ? t.hairline : t.danger,
                backgroundColor: t.panelBg,
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong style={{ color: t.inkPrimary }}>
                  R07 0 调用实跑前自检：
                  <span
                    className="ml-1 font-mono-code"
                    style={{ color: catalog.r07OfflineSelfAudit.ok ? t.success : t.danger }}
                  >
                    {catalog.r07OfflineSelfAudit.ok ? "全部通过" : "发现异常"}
                  </span>
                </strong>
                <span className="font-mono-code text-[10px]" style={{ color: t.inkMuted }}>
                  共 {catalog.r07OfflineSelfAudit.totalCells} 单元 · R07 指纹：
                  {catalog.r07OfflineSelfAudit.datasetFingerprint}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-1 font-mono-code text-[10px]">
                {catalog.r07OfflineSelfAudit.checks.map((chk) => (
                  <div
                    key={chk.id}
                    className="px-2 py-1 rounded"
                    style={{
                      backgroundColor: t.surfaceSubtle,
                      color: chk.passed ? t.inkSecondary : t.danger,
                    }}
                  >
                    [{chk.passed ? "PASS" : "FAIL"}] {chk.label}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
              实跑前检查与基线审计（{catalog.r08DatasetFingerprint ? `R08 指纹：${catalog.r08DatasetFingerprint} ｜ ` : ""}R07 指纹：{catalog.r07DatasetFingerprint || "-"} ｜ R05 指纹：
              {catalog.datasetFingerprint}
              {catalog.r06DatasetFingerprint ? ` ｜ R06 指纹：${catalog.r06DatasetFingerprint}` : ""}）
            </div>
            <div className="flex items-center gap-1.5 text-[11px]">
              {(["R08", "R07", "ALL", "R06", "R05"] as const).map((f) => {
                const active = auditSuiteFilter === f;
                return (
                  <button
                    key={f}
                    type="button"
                    data-testid={`prose-audit-filter-${f}`}
                    onClick={() => setAuditSuiteFilter(f)}
                    className="px-2 py-1 border rounded cursor-pointer"
                    style={{
                      borderColor: active ? t.accent : t.hairline,
                      backgroundColor: active ? t.surfaceSubtle : "transparent",
                      color: active ? t.inkPrimary : t.inkSecondary,
                    }}
                  >
                    {f === "ALL"
                      ? `全部 (${catalog.scenarios.length})`
                      : f === "R08"
                        ? "R08 方案 3 (2)"
                        : f === "R07"
                          ? "R07 投影风格 (5)"
                          : f === "R06"
                            ? "R06 场景 (5)"
                            : "R05 冻结 (2)"}
                  </button>
                );
              })}
            </div>
          </div>

          {filteredAuditScenarios.map((sc) => {
            const isOpen = expandedScenarioId === sc.scenarioId;
            const isR06 = sc.suite === "R06";
            const isR07 = sc.suite === "R07";
            const isR08 = sc.suite === "R08";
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
                    <div
                      className="text-xs font-semibold flex flex-wrap items-center gap-1.5"
                      style={{ color: t.inkPrimary }}
                    >
                      <span
                        className="text-[10px] px-1.5 py-0.5 border rounded font-mono-code"
                        style={{
                          borderColor: isR08 || isR07 ? t.accent : t.hairline,
                          color: isR08 || isR07 ? t.accent : t.inkMuted,
                        }}
                      >
                        {sc.suite}
                      </span>
                      <span>
                        {sc.shortCode} · {sc.title}
                      </span>
                    </div>
                    <div className="text-[11px] mt-0.5 font-mono-code" style={{ color: t.inkMuted }}>
                      {isR08 || isR07 ? (
                        <>支持臂：{sc.supportedArms.join("/")}（{sc.supportedArms.length} 单元）</>
                      ) : isR06 ? (
                        <>无 Arm B（未伪造）｜ 支持臂：{sc.supportedArms.join("/")}</>
                      ) : (
                        <>V5.3.3 Arm B: {sc.frozenV533ArmBSha256.slice(0, 12)}…</>
                      )}{" "}
                      ｜ {isR07 ? "P0 生产 @D0" : "WP-A Arm C"}:{" "}
                      {sc.armCSha256 ? `${sc.armCSha256.slice(0, 12)}…` : "-"}
                      {sc.armCMatchesActualWpA ? "（实跑一致）" : ""} ｜ 在场：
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
                      <strong>研究目标与方法边界：</strong>
                      {sc.researchGoal}
                    </div>
                    <div style={{ color: t.inkSecondary }}>
                      <strong>默认测试输入（F{sc.latestPlayerInput.floor}）：</strong>
                      {sc.latestPlayerInput.text}
                    </div>

                    {sc.contextStats && (
                      <div
                        className="p-2.5 border rounded font-mono-code text-[10px] leading-relaxed"
                        style={{
                          borderColor: t.accent,
                          backgroundColor: t.surfaceSubtle,
                          color: t.inkPrimary,
                        }}
                      >
                        <div className="font-sans font-semibold text-[11px] mb-1">
                          R06-S4 多轮原始历史规模与窗口占用统计（Arm A 顶部无人工摘要清单）
                        </div>
                        <div>
                          原始历史对话：{sc.contextStats.rawMessageCount ?? sc.contextStats.rawDialogueTurns} 条消息（约{" "}
                          {sc.contextStats.dialogueExchangeCount ?? Math.floor(sc.contextStats.rawDialogueTurns / 2)} 次双方交互 ·{" "}
                          {sc.contextStats.rawDialogueChars} 字符）｜ 共享 Prompt 总长：
                          {sc.contextStats.sharedPromptChars} 字符 ｜ 估算 Prompt Tokens：≈{" "}
                          {sc.contextStats.estimatedPromptTokens}
                        </div>
                        <div>
                          目标窗口占用率：32k = {sc.contextStats.contextWindowOccupancy.window32kPct}% ｜
                          128k = {sc.contextStats.contextWindowOccupancy.window128kPct}% ｜ 200k ={" "}
                          {sc.contextStats.contextWindowOccupancy.window200kPct}% ｜ 1M ={" "}
                          {sc.contextStats.contextWindowOccupancy.window1mPct}%
                        </div>
                        {sc.contextStats.scaleHonestyNote && (
                          <div className="font-sans mt-1" style={{ color: t.inkPrimary }}>
                            {sc.contextStats.scaleHonestyNote}
                          </div>
                        )}
                        <div className="font-sans mt-1" style={{ color: t.inkSecondary }}>
                          {sc.contextStats.attentionCompetitionNote}
                        </div>
                      </div>
                    )}

                    <div
                      className="p-2 border rounded font-mono-code text-[10px] leading-relaxed"
                      style={{
                        borderColor: t.hairline,
                        backgroundColor: t.surfaceSubtle,
                        color: t.inkSecondary,
                      }}
                    >
                      {!isR06 && !isR07 && (
                        <>
                          <div>
                            冻结产包来源：{sc.frozenV533SourceBundlePath || "NDE-V5.3.3.json"}（SHA-256:{" "}
                            {sc.frozenV533SourceBundleSha256 || "-"}）
                          </div>
                          <div>Arm B（冻结 V5.3.3 实跑）SHA-256：{sc.frozenV533ArmBSha256}</div>
                        </>
                      )}
                      <div>同输入夹具 SHA-256：{sc.baselineFixtureInputSha256 || "-"}</div>
                      <div>
                        {isR07 ? "P0（当前冻结生产引擎实跑）" : "Arm C（当前 WP-A 实跑）"} SHA-256：
                        {sc.armCSha256 || "-"}
                      </div>
                      {sc.r07Metadata && (
                        <div>
                          盲评适用维度：{sc.r07Metadata.applicableRubricDimensions.join("、")} ｜ N/A：
                          {sc.r07Metadata.notApplicableRubricDimensions.join("；")}
                        </div>
                      )}
                    </div>
                    <div style={{ color: t.inkMuted }}>{sc.frozenV533ArmBOriginNote}</div>

                    {/* Full Pre-Run @D0 & Complete Request Preview per Arm */}
                    <div>
                      <div className="font-semibold mb-1.5" style={{ color: t.inkPrimary }}>
                        实跑前各臂 @D0 全文、来源标记、Prompt 哈希与完整请求预览（0 调用）
                      </div>
                      <div className="flex flex-col gap-2">
                        {sc.armPreviews.map((ap) => {
                          const showFull = expandedFullPromptCellId === ap.cellId;
                          return (
                            <div
                              key={ap.cellId}
                              className="p-2.5 border rounded flex flex-col gap-1.5"
                              style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className="font-mono-code font-semibold"
                                    style={{ color: t.inkPrimary }}
                                  >
                                    {ap.arm}
                                  </span>
                                  <span style={{ color: t.inkSecondary }}>{ap.armLabel}</span>
                                  {ap.provenance && (
                                    <span
                                      className="text-[10px] px-1.5 py-0.5 border rounded font-mono-code"
                                      style={{
                                        borderColor:
                                          ap.provenance.originKind === "manual_controlled_construct"
                                            ? t.accent
                                            : t.hairline,
                                        color:
                                          ap.provenance.originKind === "manual_controlled_construct"
                                            ? t.accent
                                            : t.inkMuted,
                                      }}
                                    >
                                      {ap.provenance.originKind}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 font-mono-code text-[10px]">
                                  <span style={{ color: t.inkMuted }}>
                                    @D0 {ap.guidanceChars}字 · hash:{ap.fullPromptHash}
                                  </span>
                                  {ap.userPrompt && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedFullPromptCellId(showFull ? null : ap.cellId)
                                      }
                                      className="underline font-sans cursor-pointer"
                                      style={{ color: t.accent }}
                                    >
                                      {showFull ? "收起完整请求" : "查看完整请求"}
                                    </button>
                                  )}
                                </div>
                              </div>
                              {ap.provenance && (
                                <div className="text-[10px]" style={{ color: t.inkMuted }}>
                                  {ap.provenance.label}：{ap.provenance.note}
                                </div>
                              )}
                              <pre
                                className="p-2 border rounded font-mono-code text-[10px] whitespace-pre-wrap max-h-56 overflow-auto"
                                style={{
                                  borderColor: t.hairline,
                                  backgroundColor: t.panelBg,
                                  color: t.inkPrimary,
                                }}
                              >
                                {ap.guidanceBlock || "（本臂无 <director_guidance> 注入）"}
                              </pre>
                              {showFull && ap.userPrompt && (
                                <pre
                                  className="p-2 border rounded font-mono-code text-[10px] whitespace-pre-wrap max-h-72 overflow-auto"
                                  style={{
                                    borderColor: t.accent,
                                    backgroundColor: t.panelBg,
                                    color: t.inkSecondary,
                                  }}
                                >
                                  {`=== SYSTEM PROMPT ===\n${ap.systemPrompt || ""}\n\n=== USER PROMPT（实际派发原文） ===\n${ap.userPrompt}`}
                                </pre>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <div className="font-semibold mb-1.5" style={{ color: t.inkPrimary }}>
                        变量差异（
                        {isR07
                          ? "P0 → P0_no_stance / P1 / P2 / P3"
                          : isR06
                            ? "A → C 与 C → D / E_q / E_s / F"
                            : "B → C 与 C → D / E_q / E_s / F"}
                        ）
                      </div>
                      <div className="flex flex-col gap-1.5">
                        {sc.armDiffs.map((d) => (
                          <div
                            key={`${d.fromArm}-${d.toArm}`}
                            className="p-2 border rounded"
                            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                          >
                            <span
                              className="font-mono-code font-semibold"
                              style={{ color: t.inkPrimary }}
                            >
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
                              [{p.itemId}] {p.dimension}（{epistemicTierLabel(p.epistemicTier)}）：
                              {p.claimSummary}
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
            历史运行记录 ({catalog.recentRuns.length})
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
                {r.runId} · {r.suite || "R05"} · {r.okUnits}/{r.totalUnits} ({r.status})
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
