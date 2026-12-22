import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Eye,
  FileJson,
  History,
  Play,
  Send,
  Trash2,
  Upload,
} from "lucide-react";
import type { PromptStudioTheme } from "../PromptPreviewStudio";
import {
  deleteImportedEvalSnapshot,
  exportSingleBrainReportMarkdown,
  fetchSingleBrainRunDetail,
  fetchSingleBrainRunsList,
  fetchSingleBrainSources,
  importEvalSnapshotJson,
  previewSingleBrainD0Branch,
  previewSingleBrainPrompt,
  runSingleBrainLiveSimulation,
  type EvalWorkbenchPublicConfig,
  type SingleBrainCommitStatus,
  type SingleBrainD0Preview,
  type SingleBrainPromptPreview,
  type SingleBrainPromptVariant,
  type SingleBrainReportPrivacyMode,
  type SingleBrainRunIndexEntry,
  type SingleBrainRunRecord,
  type SingleBrainSourceCatalogItem,
} from "../../utils/evalWorkbenchClient";

const SINGLE_BRAIN_VARIANT_META: Record<
  SingleBrainPromptVariant,
  {
    label: string;
    shortTag: string;
    preflightDesc: string;
    isExperimental: boolean;
    isPureCreative?: boolean;
  }
> = {
  production: {
    label: "生产基线（默认）",
    shortTag: "生产",
    preflightDesc: "生产基线（原样生产 Prompt）",
    isExperimental: false,
  },
  creative_draft_v2: {
    label: "实验候选 v2（Build A 互动创作二版）",
    shortTag: "候选v2",
    preflightDesc: "实验候选 v2（仅隔离替换 System step2，不改生产与 C04）",
    isExperimental: true,
  },
  creative_draft_v3_proto: {
    label: "实验原型 v3（creative_draft_v3_proto · 试演修订流程）",
    shortTag: "原型v3",
    preflightDesc: "实验原型 v3（隔离替换 System step2+step3：实景试演/真鉴赏/六类分层，不改落盘协议与 C04）",
    isExperimental: true,
  },
  creative_draft_v4_proto: {
    label: "实验原型 v4（creative_draft_v4_proto · 创作优先草稿 + 忠实分层工程交付）",
    shortTag: "原型v4",
    preflightDesc: "实验原型 v4（单次调用先交可独立审阅创作草稿，再忠实分层完成三段工程落盘，故事材料与 C04 0 改动）",
    isExperimental: true,
  },
  creative_draft_v5_proto: {
    label: "实验原型 v5（creative_draft_v5_proto · 体验判断与收束取舍 + 高保真工程转译）",
    shortTag: "原型v5",
    preflightDesc: "实验原型 v5（单次调用强化体验意图、演/缓/跳/收节奏、四层事实边界与草稿精华高保真转译，保留 v4 完整可对照）",
    isExperimental: true,
  },
  pure_creative_b: {
    label: "纯创作 B 组（基础纯创作 · 仅 Eval 隔离对照）",
    shortTag: "纯创作B",
    preflightDesc: "纯创作 B 组（卸载生产工程维护与三段协议 · 不代表生产运行）",
    isExperimental: true,
    isPureCreative: true,
  },
  pure_creative_c: {
    label: "纯创作 C 组（引导纯创作 · 与 B 组同题对照）",
    shortTag: "纯创作C",
    preflightDesc: "纯创作 C 组（同 B 组材料 + V3 创作方法引导 · 不代表生产运行）",
    isExperimental: true,
    isPureCreative: true,
  },
};

function getVariantMeta(variant?: SingleBrainPromptVariant) {
  if (variant && variant in SINGLE_BRAIN_VARIANT_META) {
    return SINGLE_BRAIN_VARIANT_META[variant];
  }
  return SINGLE_BRAIN_VARIANT_META.production;
}

interface EvalSingleBrainPanelProps {
  theme: PromptStudioTheme;
  config: EvalWorkbenchPublicConfig | null;
  accessToken: string;
}

type DetailTabId = "analysis" | "d0_branches" | "raw_output" | "prompts";

const COMMIT_STATUS_META: Record<
  SingleBrainCommitStatus,
  { label: string; tone: "success" | "danger" | "warn" }
> = {
  committed: { label: "已提交并合并落盘", tone: "success" },
  creative_draft_saved: { label: "纯创作草稿已保存（隔离模式 · 非生产落盘）", tone: "success" },
  channel_failed: { label: "模型通道失败（未落盘）", tone: "danger" },
  validation_failed: { label: "解析/提交校验失败（未落盘）", tone: "danger" },
  merge_rejected: { label: "合并阶段拒绝（未落盘）", tone: "warn" },
};

const QUICK_BRANCH_PRESETS: Array<{ label: string; text: string }> = [
  {
    label: "普通自然承接",
    text: "我顺着对方的话停下脚步，低头打量手里的物件，暂时没有急着表态。",
  },
  {
    label: "绕开原载体/转谈他处",
    text: "我没有顺着那件东西往下追问，反而收起话题，打量屋里别处，顺口问起对方手头正在忙的活计。",
  },
  {
    label: "起身暂离/换场",
    text: "我点点头把东西收好，表示今天先聊到这里，起身准备推门离开去别处再看看。",
  },
  {
    label: "附带导演小纸条",
    text: "我先收起疑虑坐回桌边喝茶。\n（OOC：本轮先慢下来写日常相处，不要急着触发外部冲突）",
  },
  {
    label: "OOC 直接推进",
    text: "[直接推进] 我不再寒暄，直接追问那件事背后的真正牵头人是谁。",
  },
];

const CLIENT_COMMIT_HEADER_RE =
  /(?:^|\n)\s*(?:={2,}|#{1,4})?\s*[【\[]?\s*(导演便签|一句话风向|后台底牌与后手|后台底牌与远期走向|后台底牌|幕后底牌|当期台前风向与引子|当期台前风向|台前风向与引子|台前活切口|台前引子)\s*[】\]]?\s*(?:={2,})?\s*(?=\n|$)/;

function splitVisibleOutputForDisplay(rawText: string, cleanText: string, thinking: string): {
  creativeDraft: string;
  draftSourceLabel: string;
  engineeringDelivery: string;
} {
  const primary = String(cleanText || rawText || "").trim();
  const cleanThinking = String(thinking || "").trim();
  const m = CLIENT_COMMIT_HEADER_RE.exec(primary);
  if (m && typeof m.index === "number") {
    const pre = primary.slice(0, m.index).trim();
    const post = primary.slice(m.index).trim();
    if (pre) {
      return {
        creativeDraft: pre,
        draftSourceLabel: "分隔符前原文（不进 @D0）",
        engineeringDelivery: post,
      };
    }
    if (cleanThinking) {
      return {
        creativeDraft: cleanThinking,
        draftSourceLabel: "思考链回落（不进 @D0）",
        engineeringDelivery: post,
      };
    }
    return {
      creativeDraft: "",
      draftSourceLabel: "无",
      engineeringDelivery: post,
    };
  }
  return {
    creativeDraft: primary || cleanThinking,
    draftSourceLabel: primary ? "未检出三段分隔符" : cleanThinking ? "思考链回落" : "无",
    engineeringDelivery: "",
  };
}

function triggerMarkdownDownload(filename: string, content: string) {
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

export function EvalSingleBrainPanel({
  theme: t,
  config,
  accessToken,
}: EvalSingleBrainPanelProps) {
  const [sources, setSources] = useState<SingleBrainSourceCatalogItem[]>([]);
  const [selectedKey, setSelectedKey] = useState<string>("");
  const [promptVariant, setPromptVariant] = useState<SingleBrainPromptVariant>("production");
  const [modeOverride, setModeOverride] = useState<"auto" | "init" | "tick">("auto");
  const [wakeReasonOverride, setWakeReasonOverride] = useState<string>("");

  const [promptPreviewOpen, setPromptPreviewOpen] = useState(false);
  const [promptPreview, setPromptPreview] = useState<SingleBrainPromptPreview | null>(null);
  const [promptPreviewLoading, setPromptPreviewLoading] = useState(false);

  const [historyList, setHistoryList] = useState<SingleBrainRunIndexEntry[]>([]);
  const [activeRecord, setActiveRecord] = useState<SingleBrainRunRecord | null>(null);
  const [viewOrigin, setViewOrigin] = useState<"live_resample" | "loaded_history" | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTabId>("analysis");

  const [isRunning, setIsRunning] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Snapshot paste/import UI
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteJsonText, setPasteJsonText] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Zero-call player input @D0 branch preview
  const [branchInput, setBranchInput] = useState("");
  const [branchLoading, setBranchLoading] = useState(false);
  const [branchPreviews, setBranchPreviews] = useState<SingleBrainD0Preview[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadCatalogAndHistory = useCallback(async () => {
    try {
      const [srcRes, histRes] = await Promise.all([
        fetchSingleBrainSources(accessToken),
        fetchSingleBrainRunsList(accessToken),
      ]);
      setSources(srcRes.sources);
      setHistoryList(histRes.runs);
      setSelectedKey((prev) => {
        if (prev && srcRes.sources.some((s) => `${s.sourceKind}:${s.sourceId}` === prev)) {
          return prev;
        }
        const first = srcRes.sources[0];
        return first ? `${first.sourceKind}:${first.sourceId}` : "";
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加载单次 Brain 模拟列表失败。");
    }
  }, [accessToken]);

  useEffect(() => {
    void loadCatalogAndHistory();
  }, [loadCatalogAndHistory]);

  const selectedSource =
    sources.find((s) => `${s.sourceKind}:${s.sourceId}` === selectedKey) || null;
  const importedSources = sources.filter((s) => s.sourceKind === "imported_snapshot");
  const dailyBuiltinSources = sources.filter((s) => s.sourceKind === "builtin_daily");
  const brainReady = Boolean(config?.brain.baseUrl && config?.brain.model);

  useEffect(() => {
    if (!promptPreviewOpen || !selectedSource) return;
    let cancelled = false;
    setPromptPreviewLoading(true);
    void previewSingleBrainPrompt(
      {
        sourceKind: selectedSource.sourceKind,
        sourceId: selectedSource.sourceId,
        modeOverride: modeOverride === "auto" ? undefined : modeOverride,
        wakeReasonOverride: wakeReasonOverride.trim() || undefined,
        promptVariant,
      },
      accessToken
    )
      .then((res) => {
        if (!cancelled) setPromptPreview(res.preview);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "加载 Prompt 预览失败。");
        }
      })
      .finally(() => {
        if (!cancelled) setPromptPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [promptPreviewOpen, selectedSource, modeOverride, wakeReasonOverride, promptVariant, accessToken]);

  const handleImportText = async (rawText: string) => {
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const parsed = JSON.parse(rawText);
      const res = await importEvalSnapshotJson(parsed, accessToken);
      setPasteOpen(false);
      setPasteJsonText("");
      const floorTag = `F${res.snapshot.baseFloor}`;
      const labelWithFloor = res.snapshot.title.includes(floorTag)
        ? res.snapshot.title
        : `${res.snapshot.title}（${floorTag}）`;
      setNoticeMsg(`已导入真实 RP 快照：${labelWithFloor}`);
      await loadCatalogAndHistory();
      setSelectedKey(`imported_snapshot:${res.snapshot.snapshotId}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "导入快照失败，请检查 JSON 格式。");
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      await handleImportText(text);
    } catch {
      setErrorMsg("读取本地快照文件失败。");
    }
  };

  const handleDeleteSelectedSnapshot = async () => {
    if (!selectedSource || selectedSource.sourceKind !== "imported_snapshot") return;
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await deleteImportedEvalSnapshot(selectedSource.sourceId, accessToken);
      setNoticeMsg(`已删除本机快照 ${selectedSource.sourceId}`);
      await loadCatalogAndHistory();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "删除快照失败。");
    }
  };

  const handleRunLiveSingleBrain = async () => {
    if (!selectedSource || isRunning) return;
    setIsRunning(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await runSingleBrainLiveSimulation(
        {
          sourceKind: selectedSource.sourceKind,
          sourceId: selectedSource.sourceId,
          modeOverride: modeOverride === "auto" ? undefined : modeOverride,
          wakeReasonOverride: wakeReasonOverride.trim() || undefined,
          promptVariant,
        },
        accessToken
      );
      setActiveRecord(res.record);
      setViewOrigin("live_resample");
      setBranchPreviews([]);
      setActiveTab("analysis");
      const usedLabel =
        res.record.promptVariantLabel || getVariantMeta(res.record.promptVariant).label;
      setNoticeMsg(
        `已完成 1 次真实 Brain 采样（${res.record.runId} · ${usedLabel}，实际网络请求 ${res.record.callStats.actualNetworkDispatches}/1 次）。`
      );
      const histRes = await fetchSingleBrainRunsList(accessToken);
      setHistoryList(histRes.runs);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "执行单次 Brain 模拟失败。");
    } finally {
      setIsRunning(false);
    }
  };

  const handleLoadHistoryRecord = async (runId: string) => {
    if (!runId) return;
    setIsLoadingHistory(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetchSingleBrainRunDetail(runId, accessToken);
      setActiveRecord(res.record);
      setViewOrigin("loaded_history");
      setBranchPreviews([]);
      setActiveTab("analysis");
      setNoticeMsg(`已读取历史记录 ${res.record.runId}（0 次网络请求，未重新采样）。`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "读取历史单次记录失败。");
    } finally {
      setIsLoadingHistory(false);
    }
  };

  const handleCompileBranchPreview = async (inputOverride?: string) => {
    if (!activeRecord || activeRecord.commitStatus !== "committed" || branchLoading) return;
    const text = (inputOverride !== undefined ? inputOverride : branchInput).trim();
    if (!text) {
      setErrorMsg("请先输入下一轮玩家输入文本，再执行零调用 @D0 分支编译。");
      return;
    }
    setBranchLoading(true);
    setErrorMsg(null);
    try {
      const res = await previewSingleBrainD0Branch(activeRecord.runId, text, accessToken);
      setBranchPreviews((prev) => [res.preview, ...prev].slice(0, 8));
      setNoticeMsg("已基于同一份合盘状态完成 0 调用 @D0 分支重编译。");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "编译玩家输入 @D0 分支失败。");
    } finally {
      setBranchLoading(false);
    }
  };

  const handleExportReport = async (
    privacyMode: SingleBrainReportPrivacyMode,
    action: "copy" | "download"
  ) => {
    if (!activeRecord) return;
    setErrorMsg(null);
    try {
      const res = await exportSingleBrainReportMarkdown(
        activeRecord.runId,
        { privacyMode, branchPreviews },
        accessToken
      );
      if (action === "copy") {
        await navigator.clipboard.writeText(res.markdown);
        const key = `${privacyMode}:copy`;
        setCopiedKey(key);
        window.setTimeout(() => setCopiedKey(null), 1800);
      } else {
        triggerMarkdownDownload(res.filename, res.markdown);
        setNoticeMsg(
          privacyMode === "full_story"
            ? `已导出完整剧情版分析报告 ${res.filename}（API Key 已脱敏）。`
            : `已导出精简外发版分析报告 ${res.filename}（已脱敏密钥并精简剧情正文）。`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "导出单次分析报告失败。");
    }
  };

  const statusMeta = activeRecord ? COMMIT_STATUS_META[activeRecord.commitStatus] : null;
  const statusColor =
    statusMeta?.tone === "success"
      ? t.success
      : statusMeta?.tone === "danger"
        ? t.danger
        : t.accent;

  return (
    <section
      className="rounded-lg border p-4 sm:p-5 space-y-4"
      style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold" style={{ color: t.inkPrimary }}>
            日常高频 · 正式 Brain 单次模拟（1 次真实调用，多维分析）
          </h2>
          <p className="text-xs mt-0.5" style={{ color: t.inkSecondary }}>
            完整复用生产版 Init/Tick 上下文、Prompt、解析、提交校验、合并与 @D0 编译；严格限制 1 次网络请求，禁止自动重试、正文或评审调用。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => void handleFileChange(e)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md border cursor-pointer"
            style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkPrimary }}
          >
            <Upload className="w-3.5 h-3.5" />
            导入 RP 快照 (.json)
          </button>
          <button
            type="button"
            onClick={() => setPasteOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md border cursor-pointer"
            style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkSecondary }}
          >
            <FileJson className="w-3.5 h-3.5" />
            {pasteOpen ? "收起粘贴框" : "粘贴快照 JSON"}
          </button>
        </div>
      </div>

      {/* Optional Paste Snapshot Drawer */}
      {pasteOpen && (
        <div
          className="rounded-md border p-3 space-y-2"
          style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
        >
          <label className="block text-xs font-medium" style={{ color: t.inkPrimary }}>
            粘贴从 NDE 诊断面板导出的 <code className="font-mono-code">NdeEvalSnapshotV1</code> JSON
          </label>
          <textarea
            rows={4}
            value={pasteJsonText}
            onChange={(e) => setPasteJsonText(e.target.value)}
            placeholder='{"schemaVersion": 1, "kind": "nde_eval_brain_snapshot", ...}'
            className="w-full px-2.5 py-2 rounded border text-xs font-mono-code"
            style={{ borderColor: t.hairline, backgroundColor: t.inputBg, color: t.inkPrimary }}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px]" style={{ color: t.inkMuted }}>
              导入时仅保留白名单字段并保存在本机隔离目录，不写入仓库。
            </span>
            <button
              type="button"
              onClick={() => void handleImportText(pasteJsonText)}
              disabled={!pasteJsonText.trim()}
              className="px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer disabled:opacity-45"
              style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
            >
              校验并导入本机快照
            </button>
          </div>
        </div>
      )}

      {/* Source, Variant & Mode Selection Grid */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-5 space-y-1">
          <label
            htmlFor="single-brain-source-select"
            className="block text-xs font-medium"
            style={{ color: t.inkPrimary }}
          >
            选择剧情节点（真实 RP 快照或日常内置案例，Holdout 已隔离）
          </label>
          <div className="flex items-center gap-1.5">
            <select
              id="single-brain-source-select"
              value={selectedKey}
              onChange={(e) => {
                setSelectedKey(e.target.value);
                setModeOverride("auto");
                setWakeReasonOverride("");
              }}
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md border text-xs"
              style={{ borderColor: t.hairline, backgroundColor: t.inputBg, color: t.inkPrimary }}
            >
              {importedSources.length > 0 && (
                <optgroup label={`本机导入的真实 RP 快照 (${importedSources.length})`}>
                  {importedSources.map((s) => (
                    <option key={`imp-${s.sourceId}`} value={`${s.sourceKind}:${s.sourceId}`}>
                      [快照] {s.title.includes(`F${s.baseFloor}`) ? s.title : `${s.title} · F${s.baseFloor}`}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label={`日常内置 Brain 案例 (${dailyBuiltinSources.length} · 不含 Holdout)`}>
                {dailyBuiltinSources.map((s) => (
                  <option key={`bi-${s.sourceId}`} value={`${s.sourceKind}:${s.sourceId}`}>
                    {s.title} · F{s.baseFloor}
                  </option>
                ))}
              </optgroup>
            </select>
            {selectedSource?.sourceKind === "imported_snapshot" && (
              <button
                type="button"
                onClick={() => void handleDeleteSelectedSnapshot()}
                aria-label="删除当前选中的本机快照"
                title="删除当前选中的本机快照"
                className="p-1.5 rounded-md border cursor-pointer shrink-0"
                style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkMuted }}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="md:col-span-4 space-y-1">
          <label
            htmlFor="single-brain-variant-select"
            className="block text-xs font-medium"
            style={{ color: t.inkPrimary }}
          >
            Prompt 版本（默认生产基线）
          </label>
          <select
            id="single-brain-variant-select"
            value={promptVariant}
            onChange={(e) => setPromptVariant(e.target.value as SingleBrainPromptVariant)}
            className="w-full px-2.5 py-1.5 rounded-md border text-xs"
            style={{
              borderColor: getVariantMeta(promptVariant).isExperimental ? t.accent : t.hairline,
              backgroundColor: t.inputBg,
              color: t.inkPrimary,
            }}
          >
            <option value="production">{SINGLE_BRAIN_VARIANT_META.production.label}</option>
            <option value="creative_draft_v2">
              {SINGLE_BRAIN_VARIANT_META.creative_draft_v2.label}
            </option>
            <option value="creative_draft_v3_proto">
              {SINGLE_BRAIN_VARIANT_META.creative_draft_v3_proto.label}
            </option>
            <option value="creative_draft_v4_proto">
              {SINGLE_BRAIN_VARIANT_META.creative_draft_v4_proto.label}
            </option>
            <option value="creative_draft_v5_proto">
              {SINGLE_BRAIN_VARIANT_META.creative_draft_v5_proto.label}
            </option>
            <option value="pure_creative_b">
              {SINGLE_BRAIN_VARIANT_META.pure_creative_b.label}
            </option>
            <option value="pure_creative_c">
              {SINGLE_BRAIN_VARIANT_META.pure_creative_c.label}
            </option>
          </select>
        </div>

        <div className="md:col-span-3 space-y-1">
          <label
            htmlFor="single-brain-mode-select"
            className="block text-xs font-medium"
            style={{ color: t.inkPrimary }}
          >
            推演模式
          </label>
          <select
            id="single-brain-mode-select"
            value={modeOverride}
            onChange={(e) => setModeOverride(e.target.value as "auto" | "init" | "tick")}
            className="w-full px-2.5 py-1.5 rounded-md border text-xs"
            style={{ borderColor: t.hairline, backgroundColor: t.inputBg, color: t.inkPrimary }}
          >
            <option value="auto">
              默认 ({selectedSource?.recommendedMode === "init" ? "开卷 Init" : "续脉 Tick"})
            </option>
            <option value="init">强制开卷 (Init)</option>
            <option value="tick">强制续脉 (Tick)</option>
          </select>
        </div>

        <div className="md:col-span-12 space-y-1">
          <label
            htmlFor="single-brain-wake-reason"
            className="block text-xs font-medium"
            style={{ color: t.inkPrimary }}
          >
            唤醒原因（留空沿用节点默认）
          </label>
          <input
            id="single-brain-wake-reason"
            type="text"
            value={wakeReasonOverride}
            onChange={(e) => setWakeReasonOverride(e.target.value)}
            placeholder={selectedSource?.wakeReason || "离线评测快照回放"}
            className="w-full px-2.5 py-1.5 rounded-md border text-xs"
            style={{ borderColor: t.hairline, backgroundColor: t.inputBg, color: t.inkPrimary }}
          />
        </div>
      </div>

      {/* Pre-flight Summary + 0-Call Exact Prompt Preview */}
      {selectedSource && (
        <div
          className="px-3.5 py-2.5 rounded-md border text-xs space-y-2"
          style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-code tabular-nums"
              style={{ color: t.inkSecondary }}
            >
              <span className="font-sans font-medium" style={{ color: t.inkPrimary }}>
                单次运行预检
              </span>
              <span aria-hidden="true">·</span>
              <span
                className="font-sans font-medium"
                style={{
                  color: getVariantMeta(promptVariant).isExperimental ? t.accent : t.inkPrimary,
                }}
              >
                {getVariantMeta(promptVariant).preflightDesc}
              </span>
              <span aria-hidden="true">·</span>
              <span>严格 1 次 Brain 网络请求（禁自动重试/降级/评审）</span>
              <span aria-hidden="true">·</span>
              <span>基准楼层 F{selectedSource.baseFloor}</span>
              <span aria-hidden="true">·</span>
              <span>
                预计输入约{" "}
                {Math.max(
                  1,
                  Math.round(
                    ((promptPreview &&
                      promptPreview.sourceId === selectedSource.sourceId &&
                      promptPreview.promptVariant === promptVariant
                      ? promptPreview.estPromptTokens
                      : selectedSource.estPromptTokens) /
                      100)
                  ) / 10
                )}
                k tok
              </span>
              <span aria-hidden="true">·</span>
              <span>
                D0 推力={selectedSource.effectiveOptions.d0PressureMode} / 主切口上限=
                {selectedSource.effectiveOptions.d0MaxPlotSparks}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setPromptPreviewOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] rounded border cursor-pointer shrink-0"
              style={{
                borderColor: promptPreviewOpen ? t.accent : t.hairline,
                backgroundColor: t.surfaceSubtle,
                color: t.inkPrimary,
              }}
            >
              <Eye className="w-3.5 h-3.5" />
              {promptPreviewOpen ? "收起即将发送的 Prompt" : "预览即将发送的完整 Prompt（0 请求）"}
            </button>
          </div>

          {selectedSource.wakeupPreview && (
            <div className="text-[11px]" style={{ color: t.inkMuted }}>
              导出时唤醒判断：{selectedSource.wakeupPreview.shouldWake ? "应唤醒" : "暂不自动唤醒"}（
              {selectedSource.wakeupPreview.kind}）— {selectedSource.wakeupPreview.reason}
            </div>
          )}
          {!brainReady && (
            <div className="text-[11px]" style={{ color: t.accent }}>
              尚未配置 Brain 模型（请点击上方「去配置模型」填写 Base URL 与模型 ID）。
            </div>
          )}

          {promptPreviewOpen && (
            <div
              className="mt-2 pt-2.5 border-t space-y-2.5"
              style={{ borderColor: t.hairline }}
            >
              {promptPreviewLoading || !promptPreview ? (
                <div className="text-[11px]" style={{ color: t.inkMuted }}>
                  正在本地组装与实际发送逐字节一致的 Prompt 预览…
                </div>
              ) : (
                <>
                  <div
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-code"
                    style={{ color: t.inkSecondary }}
                  >
                    <span>版本={promptPreview.promptVariant}</span>
                    <span>·</span>
                    <span>SHA256={promptPreview.promptSha256}</span>
                    <span>·</span>
                    <span>
                      System={promptPreview.systemChars}字
                      {promptPreview.systemCharDeltaFromProduction !== 0
                        ? ` (${promptPreview.systemCharDeltaFromProduction > 0 ? "+" : ""}${promptPreview.systemCharDeltaFromProduction} vs 生产)`
                        : " (与生产一致)"}
                    </span>
                    <span>·</span>
                    <span>
                      User={promptPreview.userChars}字
                      {typeof promptPreview.userCharDeltaFromProduction === "number" &&
                      promptPreview.userCharDeltaFromProduction !== 0
                        ? ` (${promptPreview.userCharDeltaFromProduction > 0 ? "+" : ""}${promptPreview.userCharDeltaFromProduction} vs 生产)`
                        : ""}
                    </span>
                    <span>·</span>
                    <span>估算 {promptPreview.estPromptTokens} tok</span>
                    {!promptPreview.isPureCreativeVariant && (
                      <>
                        <span>·</span>
                        <span>
                          挂载透镜={promptPreview.mountedLenses.join("、") || "无"}
                        </span>
                      </>
                    )}
                  </div>
                  {promptPreview.nonProductionDisclaimer && (
                    <div
                      className="rounded border px-2.5 py-1.5 text-[11px]"
                      style={{
                        borderColor: t.accent,
                        backgroundColor: t.surfaceSubtle,
                        color: t.inkPrimary,
                      }}
                    >
                      {promptPreview.nonProductionDisclaimer}
                    </div>
                  )}
                  <div className="text-[11px]" style={{ color: t.inkMuted }}>
                    此预览与「运行 1 次真实 Brain 模拟」共用同一后端组装函数，确保预览与实际发送内容逐字节一致。
                  </div>

                  {promptPreview.systemDiffFromPureB && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium" style={{ color: t.accent }}>
                        C 组相对 B 组的 System Diff（User Prompt 逐字节差异：{promptPreview.userDiffFromPureBChars ?? 0} 字）
                      </div>
                      <pre
                        className="p-2.5 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-56"
                        style={{
                          borderColor: t.hairline,
                          backgroundColor: t.surfaceSubtle,
                          color: t.inkPrimary,
                        }}
                      >
                        {promptPreview.systemDiffFromPureB}
                      </pre>
                    </div>
                  )}

                  {promptPreview.systemDiffFromV3 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium" style={{ color: t.accent }}>
                        V4 相对 V3 的 System Diff（
                        {typeof promptPreview.systemCharDeltaFromV3 === "number"
                          ? `${promptPreview.systemCharDeltaFromV3 > 0 ? "+" : ""}${promptPreview.systemCharDeltaFromV3} 字`
                          : "结构对照"}
                        ；故事材料与 C04 透镜 0 改动）
                      </div>
                      <pre
                        className="p-2.5 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-56"
                        style={{
                          borderColor: t.hairline,
                          backgroundColor: t.surfaceSubtle,
                          color: t.inkPrimary,
                        }}
                      >
                        {promptPreview.systemDiffFromV3}
                      </pre>
                    </div>
                  )}

                  {promptPreview.userDiffFromV3 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium" style={{ color: t.accent }}>
                        V4 相对 V3 的 User Prompt 末尾交接行 Diff（正文/事实/底牌/透镜逐字节一致）
                      </div>
                      <pre
                        className="p-2.5 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-36"
                        style={{
                          borderColor: t.hairline,
                          backgroundColor: t.surfaceSubtle,
                          color: t.inkPrimary,
                        }}
                      >
                        {promptPreview.userDiffFromV3}
                      </pre>
                    </div>
                  )}

                  {promptPreview.systemDiffFromV4 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium" style={{ color: t.accent }}>
                        V5 相对 V4 的 System Diff（
                        {typeof promptPreview.systemCharDeltaFromV4 === "number"
                          ? `${promptPreview.systemCharDeltaFromV4 > 0 ? "+" : ""}${promptPreview.systemCharDeltaFromV4} 字`
                          : "结构对照"}
                        ；故事材料与 C04 透镜 0 改动）
                      </div>
                      <pre
                        className="p-2.5 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-56"
                        style={{
                          borderColor: t.hairline,
                          backgroundColor: t.surfaceSubtle,
                          color: t.inkPrimary,
                        }}
                      >
                        {promptPreview.systemDiffFromV4}
                      </pre>
                    </div>
                  )}

                  {promptPreview.userDiffFromV4 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium" style={{ color: t.accent }}>
                        V5 相对 V4 的 User Prompt 末尾交接行 Diff（正文/事实/底牌/透镜逐字节一致）
                      </div>
                      <pre
                        className="p-2.5 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-36"
                        style={{
                          borderColor: t.hairline,
                          backgroundColor: t.surfaceSubtle,
                          color: t.inkPrimary,
                        }}
                      >
                        {promptPreview.userDiffFromV4}
                      </pre>
                    </div>
                  )}

                  {promptPreview.systemDiffFromProduction && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium" style={{ color: t.accent }}>
                        {promptPreview.promptVariant === "creative_draft_v5_proto"
                          ? "V5 相对生产基线的 System Diff（三段分隔符与落盘语法 100% 兼容）"
                          : promptPreview.promptVariant === "creative_draft_v4_proto"
                            ? "V4 相对生产基线的 System Diff（三段分隔符与落盘语法 100% 兼容）"
                            : "相对生产基线的 System Diff（User Prompt 与 C04 透镜 0 改动）"}
                      </div>
                      <pre
                        className="p-2.5 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-56"
                        style={{
                          borderColor: t.hairline,
                          backgroundColor: t.surfaceSubtle,
                          color: t.inkPrimary,
                        }}
                      >
                        {promptPreview.systemDiffFromProduction}
                      </pre>
                    </div>
                  )}

                  <div className="space-y-1">
                    <div className="text-[11px] font-medium" style={{ color: t.inkPrimary }}>
                      即将发送的完整 System Prompt（{promptPreview.systemChars} 字）
                    </div>
                    <pre
                      className="p-2.5 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-56"
                      style={{
                        borderColor: t.hairline,
                        backgroundColor: t.surfaceSubtle,
                        color: t.inkSecondary,
                      }}
                    >
                      {promptPreview.systemPrompt}
                    </pre>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-medium" style={{ color: t.inkPrimary }}>
                      即将发送的完整 User Prompt（{promptPreview.userChars} 字）
                    </div>
                    <pre
                      className="p-2.5 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-64"
                      style={{
                        borderColor: t.hairline,
                        backgroundColor: t.surfaceSubtle,
                        color: t.inkPrimary,
                      }}
                    >
                      {promptPreview.userPrompt}
                    </pre>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Primary Action Row: Explicitly separates Live Resample vs Read History */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={isRunning || !selectedSource || !brainReady}
            onClick={() => void handleRunLiveSingleBrain()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md cursor-pointer disabled:opacity-45"
            style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
          >
            <Play className="w-3.5 h-3.5" />
            {isRunning ? "正在执行 1 次真实 Brain 模拟…" : "运行 1 次真实 Brain 模拟（重新采样）"}
          </button>
          <span className="text-[11px]" style={{ color: t.inkMuted }}>
            每次点击都会发起 1 次真实模型请求，不读旧缓存
          </span>
        </div>

        <div className="flex items-center gap-2">
          <History className="w-3.5 h-3.5 shrink-0" style={{ color: t.inkMuted }} />
          <label htmlFor="single-brain-history-select" className="sr-only">
            读取历史单次模拟记录（0 次请求）
          </label>
          <select
            id="single-brain-history-select"
            disabled={isLoadingHistory || historyList.length === 0}
            value={activeRecord?.runId || ""}
            onChange={(e) => {
              if (e.target.value) void handleLoadHistoryRecord(e.target.value);
            }}
            className="px-2.5 py-1.5 rounded-md border text-xs max-w-[280px]"
            style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkPrimary }}
          >
            <option value="">
              {historyList.length === 0
                ? "暂无历史单次记录"
                : `读取历史单次记录（0 请求 · 共 ${historyList.length} 条）`}
            </option>
            {historyList.map((h) => (
              <option key={h.runId} value={h.runId}>
                [
                {h.commitStatus === "committed"
                  ? "落盘"
                  : h.commitStatus === "creative_draft_saved"
                    ? "纯创作"
                    : "未落盘"}{" "}
                · {getVariantMeta(h.promptVariant).shortTag}] {h.title.slice(0, 20)} ·{" "}
                {h.requestedModel} · {h.createdAt.slice(5, 16).replace("T", " ")}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Notices & Errors */}
      {(errorMsg || noticeMsg) && (
        <div
          className="px-3.5 py-2 rounded-md border text-xs flex items-center gap-2"
          style={{
            borderColor: errorMsg ? t.danger : t.hairline,
            backgroundColor: t.panelBg,
            color: errorMsg ? t.danger : t.inkPrimary,
          }}
        >
          {errorMsg && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
          <span>{errorMsg || noticeMsg}</span>
        </div>
      )}

      {/* Multi-Dimensional Single-Run Result Workspace */}
      {activeRecord && statusMeta && (
        <div
          className="rounded-lg border p-4 space-y-4"
          style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
        >
          {/* Result Header + Export Controls */}
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b" style={{ borderColor: t.hairline }}>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                <span className="font-semibold text-sm" style={{ color: t.inkPrimary }}>
                  {activeRecord.title}
                </span>
                <span className="font-medium" style={{ color: statusColor }}>
                  {statusMeta.label}
                </span>
                <span
                  className="text-[11px] font-mono-code px-1.5 py-0.5 rounded border"
                  style={{
                    borderColor: getVariantMeta(activeRecord.promptVariant).isExperimental
                      ? t.accent
                      : t.hairline,
                    color: getVariantMeta(activeRecord.promptVariant).isExperimental
                      ? t.accent
                      : t.inkSecondary,
                  }}
                >
                  版本：
                  {activeRecord.promptVariantLabel ||
                    getVariantMeta(activeRecord.promptVariant).label}
                </span>
                <span
                  className="text-[11px] font-mono-code px-1.5 py-0.5 rounded border"
                  style={{ borderColor: t.hairline, color: t.inkSecondary }}
                >
                  {viewOrigin === "loaded_history"
                    ? "来源：读取历史记录（0 请求）"
                    : "来源：实时重新采样（1 请求）"}
                </span>
              </div>
              <div
                className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-code tabular-nums"
                style={{ color: t.inkSecondary }}
              >
                <span>编号 {activeRecord.runId}</span>
                <span>·</span>
                <span>
                  网络派发 {activeRecord.callStats.actualNetworkDispatches}/
                  {activeRecord.callStats.maxAllowedDispatches}
                  {activeRecord.callStats.blockedAutoRetry ? "（已拦截降级重试）" : ""}
                </span>
                <span>·</span>
                <span>
                  模型 {activeRecord.callStats.requestedModel}
                  {activeRecord.callStats.actualModelKnown &&
                  activeRecord.callStats.actualModel !== activeRecord.callStats.requestedModel
                    ? ` → ${activeRecord.callStats.actualModel}`
                    : ""}
                </span>
                <span>·</span>
                <span>{activeRecord.callStats.durationMs}ms</span>
                <span>·</span>
                <span>
                  {activeRecord.callStats.promptTokens}→{activeRecord.callStats.completionTokens} tok
                </span>
                <span>·</span>
                <span>
                  费用{" "}
                  {activeRecord.callStats.costKnown && activeRecord.callStats.estCostUsd !== null
                    ? `$${activeRecord.callStats.estCostUsd.toFixed(5)}`
                    : "未知"}
                </span>
                {activeRecord.callStats.finishReason && (
                  <>
                    <span>·</span>
                    <span>finish={activeRecord.callStats.finishReason}</span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleExportReport("compact_redacted", "copy")}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded border cursor-pointer"
                style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkPrimary }}
                title="默认外发版：无剧情结构报告，仅保留结构统计与诊断指标，不含剧情/底牌/玩家输入/原始回复"
              >
                {copiedKey === "compact_redacted:copy" ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedKey === "compact_redacted:copy" ? "已复制无剧情结构版" : "复制无剧情结构版"}
              </button>
              <button
                type="button"
                onClick={() => void handleExportReport("compact_redacted", "download")}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded border cursor-pointer"
                style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkPrimary }}
                title="默认外发版：无剧情结构报告（不含任何剧情正文与密钥）"
              >
                <Download className="w-3.5 h-3.5" />
                下载无剧情结构版 (.md)
              </button>
              <button
                type="button"
                onClick={() => void handleExportReport("full_story", "download")}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded border cursor-pointer"
                style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkSecondary }}
                title="完整研究版：包含完整剧情上下文、底牌、切口、@D0、Prompt 与原始输出，仍自动脱敏所有 API Key"
              >
                <Download className="w-3.5 h-3.5" />
                完整研究版 (.md)
              </button>
            </div>
          </div>

          {/* Analysis Sub-Tabs */}
          <div className="flex flex-wrap items-center gap-5 border-b" style={{ borderColor: t.hairline }}>
            {(
              [
                { id: "analysis", label: `多维分析与状态变化 (${activeRecord.checks.filter((c) => c.passed).length}/${activeRecord.checks.length})` },
                {
                  id: "d0_branches",
                  label: `@D0 传导与玩家输入分支${branchPreviews.length > 0 ? ` (+${branchPreviews.length})` : ""}`,
                },
                { id: "raw_output", label: "完整可见输出" },
                { id: "prompts", label: "实际发送的 Prompt" },
              ] as Array<{ id: DetailTabId; label: string }>
            ).map((tab) => {
              const isAct = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className="relative pb-2 text-xs font-medium cursor-pointer"
                  style={{ color: isAct ? t.inkPrimary : t.inkMuted }}
                >
                  {tab.label}
                  {isAct && (
                    <span
                      className="absolute left-0 right-0 bottom-0 h-[1.5px]"
                      style={{ backgroundColor: t.accent }}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Tab 1: Checks + State Diff + Parsed Artifacts (or Pure Creative Draft / Failure Scene) */}
          {activeTab === "analysis" && (
            <div className="space-y-4">
              {getVariantMeta(activeRecord.promptVariant).isPureCreative && (
                <div
                  className="rounded-md border p-3 text-xs space-y-1"
                  style={{ borderColor: t.accent, backgroundColor: t.surfaceSubtle }}
                >
                  <div className="font-semibold" style={{ color: t.accent }}>
                    纯创作隔离对照实验（不代表生产运行表现）
                  </div>
                  <div style={{ color: t.inkSecondary }}>
                    本次运行已卸载生产五区台账维护、时钟/硬底账语法与三段式落盘协议，不经过生产解析器或状态合并，未写入任何生产状态。
                  </div>
                </div>
              )}

              {activeRecord.commitStatus !== "committed" &&
                activeRecord.commitStatus !== "creative_draft_saved" && (
                  <div
                    className="rounded-md border p-3 text-xs space-y-1"
                    style={{ borderColor: t.danger, backgroundColor: t.surfaceSubtle }}
                  >
                    <div className="font-semibold" style={{ color: t.danger }}>
                      本次调用未成功落盘（已完整保留失败现场，未生成虚假合盘或 @D0）
                    </div>
                    <div style={{ color: t.inkSecondary }}>
                      错误类别：<code className="font-mono-code">{activeRecord.errorKind || "unknown"}</code> ·{" "}
                      {activeRecord.errorReason || "未知原因"}
                    </div>
                  </div>
                )}

              {activeRecord.commitStatus === "creative_draft_saved" && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                    纯创作交付草稿（供主创审阅 · {(activeRecord.rawOutput.cleanText || activeRecord.rawOutput.rawText || "").length} 字）
                  </h4>
                  <pre
                    className="p-3 rounded border text-xs font-sans whitespace-pre-wrap overflow-x-auto max-h-[480px] leading-relaxed"
                    style={{
                      borderColor: t.hairline,
                      backgroundColor: t.surfaceSubtle,
                      color: t.inkPrimary,
                    }}
                  >
                    {activeRecord.rawOutput.cleanText || activeRecord.rawOutput.rawText || "（空）"}
                  </pre>
                </div>
              )}

              {/* Deterministic Checks */}
              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                  确定性检查清单
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {activeRecord.checks.map((c, idx) => (
                    <div
                      key={idx}
                      className="rounded border px-3 py-2 text-xs space-y-0.5"
                      style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium" style={{ color: t.inkPrimary }}>
                          {c.name}
                        </span>
                        <span
                          className="font-mono-code text-[11px]"
                          style={{ color: c.passed ? t.success : t.danger }}
                        >
                          {c.passed ? "通过" : "未通过"}
                        </span>
                      </div>
                      <div className="text-[11px]" style={{ color: t.inkSecondary }}>
                        {c.actual}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* State Diff */}
              {activeRecord.stateDiff && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                    合并落盘差异（Before → After）
                  </h4>
                  <div
                    className="rounded border p-3 text-xs grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                    style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkSecondary }}
                  >
                    <div>
                      <span className="font-medium" style={{ color: t.inkPrimary }}>有效切口：</span>
                      {activeRecord.stateDiff.sparksBeforeCount} → {activeRecord.stateDiff.sparksAfterCount}
                      （新增 {activeRecord.stateDiff.sparksAdded.length} / 保留{" "}
                      {activeRecord.stateDiff.sparksKeptIds.length} / 淘汰或退场{" "}
                      {activeRecord.stateDiff.sparksRemovedOrExpiredIds.length}）
                    </div>
                    <div>
                      <span className="font-medium" style={{ color: t.inkPrimary }}>后台底牌：</span>
                      {activeRecord.stateDiff.backstageVaultChanged ? "已更新" : "沿用旧底牌"}（
                      {activeRecord.stateDiff.backstageVaultLengthBefore} →{" "}
                      {activeRecord.stateDiff.backstageVaultLengthAfter} 字，连续沿用{" "}
                      {activeRecord.stateDiff.consecutiveVaultKeepsAfter} 盒）
                    </div>
                    <div>
                      <span className="font-medium" style={{ color: t.inkPrimary }}>漏斗状态：</span>
                      {activeRecord.stateDiff.funnelBefore} → {activeRecord.stateDiff.funnelAfter}
                    </div>
                    <div>
                      <span className="font-medium" style={{ color: t.inkPrimary }}>时钟 / 硬底账 / 微痕：</span>
                      时钟 {activeRecord.stateDiff.clocksBeforeCount}→{activeRecord.stateDiff.clocksAfterCount} ·
                      硬底账 {activeRecord.stateDiff.hardLedgersCountBefore}→
                      {activeRecord.stateDiff.hardLedgersCountAfter} · 微痕：
                      {activeRecord.stateDiff.ambientTraceAfter || "无"}
                    </div>
                  </div>
                </div>
              )}

              {/* Stage 1 Creative Draft (Link 1) for non-pure-creative runs */}
              {!getVariantMeta(activeRecord.promptVariant).isPureCreative &&
                (() => {
                  const split = splitVisibleOutputForDisplay(
                    activeRecord.rawOutput.rawText,
                    activeRecord.rawOutput.cleanText,
                    activeRecord.rawOutput.thinking
                  );
                  if (!split.creativeDraft) return null;
                  return (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                          环节 1：可独立审阅的创作草稿 / 落盘前手记（{split.creativeDraft.length} 字 · {split.draftSourceLabel}）
                        </h4>
                      </div>
                      <pre
                        className="p-3 rounded border text-xs font-sans whitespace-pre-wrap overflow-x-auto max-h-80 leading-relaxed"
                        style={{
                          borderColor: t.hairline,
                          backgroundColor: t.surfaceSubtle,
                          color: t.inkPrimary,
                        }}
                      >
                        {split.creativeDraft}
                      </pre>
                    </div>
                  );
                })()}

              {/* Parsed Structured Output + Layer Duty Breakdown (Link 3) */}
              {activeRecord.parsedPayload && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                    环节 3：解析后的导演产出与各层职责落位（排查跨栏重复强化）
                  </h4>
                  <div
                    className="rounded border p-3 text-xs space-y-2"
                    style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                  >
                    <div>
                      <span className="font-medium" style={{ color: t.inkPrimary }}>导演便签：</span>
                      <span style={{ color: t.inkSecondary }}>
                        {activeRecord.parsedPayload.director_pitch || "（无）"}
                      </span>
                    </div>
                    <div>
                      <span className="font-medium" style={{ color: t.inkPrimary }}>当期台前风向（场域气压）：</span>
                      <span style={{ color: t.inkSecondary }}>
                        {activeRecord.parsedPayload.onstage_direction || "（无）"}
                      </span>
                    </div>
                    {(() => {
                      const macro = (activeRecord.stateAfter as {
                        macro?: {
                          arcWave?: {
                            worldGravity?: string;
                            nonSpoilerGuard?: string;
                          };
                          relationNotes?: Array<{ target?: string; note?: string }>;
                          hardLedgers?: Array<{
                            id: string;
                            title: string;
                            status: string;
                            onstageMuted?: boolean;
                            onstageBoundary?: string;
                          }>;
                        };
                      } | null)?.macro;
                      const payloadArcWave = (activeRecord.parsedPayload as {
                        arc_wave?: {
                          worldGravity?: string;
                          nonSpoilerGuard?: string;
                        };
                      }).arc_wave;
                      const worldGravity =
                        macro?.arcWave?.worldGravity ?? payloadArcWave?.worldGravity ?? "";
                      const relationGuard =
                        macro?.arcWave?.nonSpoilerGuard ?? payloadArcWave?.nonSpoilerGuard ?? "";
                      const activeLedgers = (macro?.hardLedgers || []).filter(
                        (l) => l.status === "active"
                      );
                      return (
                        <div
                          className="rounded border p-2.5 space-y-1.5"
                          style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                        >
                          <div className="text-[11px] font-medium" style={{ color: t.accent }}>
                            四层职责对照（长期规则 / 跨场关系基线 / 临时策略硬底账 / 眼前切口姿态）
                          </div>
                          <div>
                            <span className="font-medium" style={{ color: t.inkPrimary }}>① 世界重力：</span>
                            <span style={{ color: t.inkSecondary }}>{worldGravity || "（空）"}</span>
                          </div>
                          <div>
                            <span className="font-medium" style={{ color: t.inkPrimary }}>② 关系与分寸：</span>
                            <span style={{ color: t.inkSecondary }}>{relationGuard || "（空）"}</span>
                          </div>
                          <div>
                            <span className="font-medium" style={{ color: t.inkPrimary }}>
                              ③ 活跃硬底账（{activeLedgers.length}）：
                            </span>
                            {activeLedgers.length === 0 ? (
                              <span style={{ color: t.inkMuted }}>（无）</span>
                            ) : (
                              <ul className="mt-1 space-y-1 pl-2">
                                {activeLedgers.map((l) => (
                                  <li key={l.id} style={{ color: t.inkSecondary }}>
                                    [{l.id}｜{l.title}｜{l.onstageMuted ? "暂隐" : "在场"}] 台前边界：
                                    {l.onstageBoundary || "（无）"}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                    <div className="space-y-1">
                      <div className="font-medium" style={{ color: t.inkPrimary }}>
                        ④ 切口卡片与角色当下态度（{(activeRecord.parsedPayload.sparks || []).length} 张）：
                      </div>
                      {(activeRecord.parsedPayload.sparks || []).length === 0 ? (
                        <div style={{ color: t.inkMuted }}>（无切口）</div>
                      ) : (
                        <ul className="space-y-1.5 pl-1">
                          {(activeRecord.parsedPayload.sparks || []).map((sp, i) => {
                            const stance =
                              (sp as { character_stance?: string; characterStance?: string })
                                .character_stance || sp.characterStance;
                            return (
                              <li
                                key={i}
                                className="rounded border px-2.5 py-1.5"
                                style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                              >
                                <div className="font-mono-code text-[11px]" style={{ color: t.inkMuted }}>
                                  [{sp.id || `SP_${i + 1}`} · {sp.sourceType || "plot"} ·{" "}
                                  {sp.urgency || "casual"}]
                                  {sp.trigger_hint ? ` 适用时机：${sp.trigger_hint}` : ""}
                                </div>
                                <div className="mt-0.5" style={{ color: t.inkPrimary }}>
                                  {sp.onstage_spark}
                                </div>
                                {stance && (
                                  <div className="mt-1 text-[11px]" style={{ color: t.inkSecondary }}>
                                    <span className="font-medium">角色当下态度：</span>
                                    {stance}
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                    {activeRecord.parsedPayload.backstage_vault && (
                      <div className="space-y-1">
                        <div className="font-medium" style={{ color: t.inkPrimary }}>
                          后台底牌与后手（物理隔离，不进 @D0）：
                        </div>
                        <pre
                          className="p-2.5 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-56"
                          style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkSecondary }}
                        >
                          {activeRecord.parsedPayload.backstage_vault}
                        </pre>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Default @D0 Preview + Zero-Call Player Input Branch Preview */}
          {activeTab === "d0_branches" && (
            <div className="space-y-4">
              {activeRecord.commitStatus !== "committed" || !activeRecord.defaultD0Preview ? (
                <div
                  className="rounded-md border p-3 text-xs"
                  style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkSecondary }}
                >
                  {activeRecord.commitStatus === "creative_draft_saved" ||
                  getVariantMeta(activeRecord.promptVariant).isPureCreative
                    ? "本次为纯创作隔离对照实验（B/C 组），刻意卸载了三段协议落盘与生产状态合并，因此不编译 @D0 或玩家输入分支；请在「多维分析」或「完整可见输出」中审阅创作草稿。"
                    : "本次单次 Brain 模拟未成功合并落盘，因此无法编译默认 @D0 或进行玩家输入分支预览。"}
                </div>
              ) : (
                <>
                  {/* Default Post-Merge @D0 Preview */}
                  <D0PreviewCard
                    theme={t}
                    title="一、默认合盘后 @D0 预览（未代入下一轮玩家输入）"
                    preview={activeRecord.defaultD0Preview}
                  />

                  {/* Zero-Extra-Call Player Input Branch Tester */}
                  <div
                    className="rounded-md border p-3.5 space-y-3"
                    style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                  >
                    <div>
                      <h4 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                        二、玩家输入分支 @D0 预览（0 次额外模型调用 · 基于同一份合盘克隆状态）
                      </h4>
                      <p className="text-[11px] mt-0.5" style={{ color: t.inkSecondary }}>
                        复用生产 <code className="font-mono-code">detectExplicitDirectorNote</code> 与{" "}
                        <code className="font-mono-code">compileAdvisoryCompass</code>{" "}
                        即时重编译，验证不同玩家输入下的选中切口、抑制与让路行为。
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {QUICK_BRANCH_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            setBranchInput(preset.text);
                            void handleCompileBranchPreview(preset.text);
                          }}
                          className="px-2.5 py-1 text-[11px] rounded border cursor-pointer"
                          style={{
                            borderColor: t.hairline,
                            backgroundColor: t.panelBg,
                            color: t.inkSecondary,
                          }}
                        >
                          试算：{preset.label}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-2">
                      <label htmlFor="d0-branch-player-input" className="sr-only">
                        假设下一轮玩家输入
                      </label>
                      <textarea
                        id="d0-branch-player-input"
                        rows={3}
                        value={branchInput}
                        onChange={(e) => setBranchInput(e.target.value)}
                        placeholder="输入假设的下一轮玩家对话、行动或 OOC 小纸条，点击右侧按钮 0 费用重编译 @D0…"
                        className="w-full px-2.5 py-2 rounded border text-xs"
                        style={{
                          borderColor: t.hairline,
                          backgroundColor: t.inputBg,
                          color: t.inkPrimary,
                        }}
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px]" style={{ color: t.inkMuted }}>
                          仅重新编译 @D0 防火墙注入稿，不触发任何模型调用，也不等同于正文模型已采纳。
                        </span>
                        <button
                          type="button"
                          disabled={branchLoading || !branchInput.trim()}
                          onClick={() => void handleCompileBranchPreview()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer disabled:opacity-45"
                          style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
                        >
                          <Send className="w-3.5 h-3.5" />
                          {branchLoading ? "编译中…" : "重新编译 @D0（0 费用）"}
                        </button>
                      </div>
                    </div>

                    {branchPreviews.length > 0 && (
                      <div className="space-y-3 pt-2 border-t" style={{ borderColor: t.hairline }}>
                        {branchPreviews.map((bp, idx) => (
                          <D0PreviewCard
                            key={`${idx}-${bp.playerInput.slice(0, 16)}`}
                            theme={t}
                            title={`玩家输入分支 #${branchPreviews.length - idx}`}
                            preview={bp}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Tab 3: Full Visible Model Output (Cleanly split Link 1 + Link 2 for traceability) */}
          {activeTab === "raw_output" && (
            <div className="space-y-3">
              {activeRecord.rawOutput.thinking && (
                <div className="space-y-1">
                  <h4 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                    模型思考链（Thinking · {activeRecord.rawOutput.thinking.length} 字）
                  </h4>
                  <pre
                    className="p-3 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-72"
                    style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkSecondary }}
                  >
                    {activeRecord.rawOutput.thinking}
                  </pre>
                </div>
              )}
              {!getVariantMeta(activeRecord.promptVariant).isPureCreative ? (
                (() => {
                  const split = splitVisibleOutputForDisplay(
                    activeRecord.rawOutput.rawText,
                    activeRecord.rawOutput.cleanText,
                    activeRecord.rawOutput.thinking
                  );
                  return (
                    <>
                      <div className="space-y-1">
                        <h4 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                          环节 1：可独立审阅的创作草稿 / 落盘前手记（{split.creativeDraft.length} 字 · {split.draftSourceLabel}）
                        </h4>
                        <pre
                          className="p-3 rounded border text-xs font-sans whitespace-pre-wrap overflow-x-auto max-h-96 leading-relaxed"
                          style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkPrimary }}
                        >
                          {split.creativeDraft || "（空）"}
                        </pre>
                      </div>
                      <div className="space-y-1">
                        <h4 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                          环节 2：实际生产工程交付原文（三段自然分隔符 · {split.engineeringDelivery.length} 字）
                        </h4>
                        <pre
                          className="p-3 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-96"
                          style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkPrimary }}
                        >
                          {split.engineeringDelivery || "（未检出三段分隔符内容）"}
                        </pre>
                      </div>
                    </>
                  );
                })()
              ) : (
                <div className="space-y-1">
                  <h4 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                    完整可见返回（供主创审阅的纯创作草稿原文）
                  </h4>
                  <pre
                    className="p-3 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-96"
                    style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkPrimary }}
                  >
                    {activeRecord.rawOutput.rawText || activeRecord.rawOutput.cleanText || "（空返回）"}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* Tab 4: Actual Sent Prompts */}
          {activeTab === "prompts" && (
            <div className="space-y-3">
              <div
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 rounded border text-[11px] font-mono-code"
                style={{
                  borderColor: t.hairline,
                  backgroundColor: t.surfaceSubtle,
                  color: t.inkSecondary,
                }}
              >
                <span>
                  实际采用版本=
                  {activeRecord.promptVariant || "production"}（
                  {activeRecord.promptVariantLabel ||
                    getVariantMeta(activeRecord.promptVariant).label}
                  ）
                </span>
                {activeRecord.prompts.promptSha256 && (
                  <>
                    <span>·</span>
                    <span>Prompt 指纹 SHA256={activeRecord.prompts.promptSha256}</span>
                  </>
                )}
              </div>
              <div className="space-y-1">
                <h4 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                  System Prompt（{activeRecord.prompts.systemChars} 字）
                </h4>
                <pre
                  className="p-3 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-64"
                  style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkSecondary }}
                >
                  {activeRecord.prompts.systemPrompt}
                </pre>
              </div>
              <div className="space-y-1">
                <h4 className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                  User Prompt（{activeRecord.prompts.userChars} 字）
                </h4>
                <pre
                  className="p-3 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-80"
                  style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkPrimary }}
                >
                  {activeRecord.prompts.userPrompt}
                </pre>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function D0PreviewCard({
  theme: t,
  title,
  preview,
}: {
  theme: PromptStudioTheme;
  title: string;
  preview: SingleBrainD0Preview;
}) {
  return (
    <div
      className="rounded-md border p-3 space-y-2.5 text-xs"
      style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold" style={{ color: t.inkPrimary }}>
          {title}
        </span>
        <span className="text-[11px] font-mono-code" style={{ color: t.inkMuted }}>
          {preview.previewKind === "player_input_branch" ? "代入玩家输入预览" : "默认合盘预览"}
        </span>
      </div>

      {preview.previewKind === "player_input_branch" && (
        <div
          className="px-2.5 py-1.5 rounded border text-[11px]"
          style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkPrimary }}
        >
          <span className="font-medium">代入输入：</span>
          {preview.playerInput}
        </div>
      )}

      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-code"
        style={{ color: t.inkSecondary }}
      >
        <span>stageMode={preview.stageMode}</span>
        <span>·</span>
        <span>有效推力={preview.effectivePressure}</span>
        <span>·</span>
        <span>显式导演指令={preview.hasExplicitDirectorNote ? "是（已降档让路）" : "否"}</span>
        <span>·</span>
        <span>OOC 推进覆盖={preview.detectedStrongOocOverride ? "是" : "否"}</span>
        <span>·</span>
        <span>入选切口={preview.selectedSparkIds.join("、") || "无"}</span>
      </div>

      {preview.suppressionReasons.length > 0 && (
        <div className="text-[11px]" style={{ color: t.accent }}>
          让路/抑制标记：{preview.suppressionReasons.join("、")}
        </div>
      )}

      {preview.suppressedSparks.length > 0 && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium" style={{ color: t.inkSecondary }}>
            本轮未入选 / 被抑制的可用切口（{preview.suppressedSparks.length}）：
          </div>
          <ul className="space-y-1 text-[11px]" style={{ color: t.inkMuted }}>
            {preview.suppressedSparks.map((s) => (
              <li key={s.id}>
                <code className="font-mono-code">{s.id}</code>：{s.reason} — {s.onstage_spark.slice(0, 60)}
                {s.onstage_spark.length > 60 ? "…" : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="font-medium" style={{ color: t.inkPrimary }}>
            实际编译出的 @D0 注入原文
          </span>
          <span style={{ color: t.inkMuted }}>{preview.adoptionDisclaimer}</span>
        </div>
        <pre
          className="p-2.5 rounded border text-[11px] font-mono-code whitespace-pre-wrap overflow-x-auto max-h-60"
          style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle, color: t.inkPrimary }}
        >
          {preview.d0Text || "（本轮留白，无 @D0 注入文本）"}
        </pre>
      </div>
    </div>
  );
}
