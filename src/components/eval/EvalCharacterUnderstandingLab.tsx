import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  GitCompare,
  Play,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import type { PromptStudioTheme } from "../PromptPreviewStudio";
import {
  fetchCuProtoPromptDiff,
  fetchCuProtoRunDetail,
  fetchCuProtoRuns,
  fetchCuProtoSources,
  previewCuProtoCustomBranchApi,
  runCuProtoLiveSingleCallApi,
  runCuProtoOfflineReplayApi,
  type CuProtoCatalogSource,
  type CuProtoD0Comparison,
  type CuProtoNonSpoilerGuardPolicy,
  type CuProtoPromptComparison,
  type CuProtoR04BaselineVerification,
  type CuProtoRunIndexEntry,
  type CuProtoRunRecord,
  type EvalWorkbenchPublicConfig,
} from "../../utils/evalWorkbenchClient";

interface EvalCharacterUnderstandingLabProps {
  theme: PromptStudioTheme;
  config: EvalWorkbenchPublicConfig | null;
  accessToken: string;
}

type LabTabId = "prompt_diff" | "understanding_audit" | "d0_compare" | "branches" | "lifecycle";

const ORIGIN_LABELS: Record<string, string> = {
  exact_r04_baseline: "精确 R04 历史基线（Sys+User 逐字节一致）",
  exact_r04_f100_input_current_sys: "R04 F100 上下文已核对（使用当前系统提示词）",
  reconstructed_experiment: "离线重构实验样本",
  imported_snapshot: "导入快照",
};

const FORMAT_LABELS: Record<string, string> = {
  new_cu_format: "新格式产出 (new_cu_format)",
  legacy_a04_compat: "旧 A04 兼容解析 (legacy_a04_compat)",
  valid_empty: "合法零条输出 (valid_empty)",
  format_malformed: "格式解析失败 (format_malformed)",
};

export function EvalCharacterUnderstandingLab({
  theme: t,
  config,
  accessToken,
}: EvalCharacterUnderstandingLabProps) {
  const [expanded, setExpanded] = useState(false);
  const [sources, setSources] = useState<CuProtoCatalogSource[]>([]);
  const [selectedKey, setSelectedKey] = useState<string>("");
  const [runs, setRuns] = useState<CuProtoRunIndexEntry[]>([]);
  const [activeRecord, setActiveRecord] = useState<CuProtoRunRecord | null>(null);
  const [promptDiffOnly, setPromptDiffOnly] = useState<CuProtoPromptComparison | null>(null);
  const [diffR04Verify, setDiffR04Verify] = useState<CuProtoR04BaselineVerification | null>(null);
  const [activeTab, setActiveTab] = useState<LabTabId>("prompt_diff");
  const [showFullPrompts, setShowFullPrompts] = useState(false);

  // Custom 0-call player branch controls (explicitly separating raw input vs simulated external flags)
  const [customBranchInput, setCustomBranchInput] = useState("");
  const [customStaleDrift, setCustomStaleDrift] = useState(false);
  const [customStageMode, setCustomStageMode] = useState<
    "auto" | "climax_blank" | "decelerate_a" | "decelerate_c"
  >("auto");
  const [customWithdrawing, setCustomWithdrawing] = useState(false);
  const [customMutedSubjects, setCustomMutedSubjects] = useState<string[]>([]);
  const [customGuardPolicy, setCustomGuardPolicy] =
    useState<CuProtoNonSpoilerGuardPolicy>("coexist_auditable");
  const [customBranchResult, setCustomBranchResult] = useState<CuProtoD0Comparison | null>(null);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedSource =
    sources.find((s) => `${s.sourceKind}::${s.sourceId}` === selectedKey) ?? null;
  const brainReady = Boolean(
    config?.brain.model && (config?.brain.hasApiKey || config?.brain.allowAuthlessLocal)
  );

  useEffect(() => {
    if (!expanded) return;
    let alive = true;
    (async () => {
      try {
        const [srcRes, runRes] = await Promise.all([
          fetchCuProtoSources(accessToken),
          fetchCuProtoRuns(accessToken),
        ]);
        if (!alive) return;
        setSources(srcRes.sources || []);
        setRuns(runRes.runs || []);
        if (srcRes.sources?.length) {
          const first = srcRes.sources.find((s) => s.hasOfflineReplay) ?? srcRes.sources[0];
          setSelectedKey((prev) => prev || `${first.sourceKind}::${first.sourceId}`);
        }
      } catch (err) {
        if (alive) setErrorMsg(err instanceof Error ? err.message : "加载原型数据源失败");
      }
    })();
    return () => {
      alive = false;
    };
  }, [expanded, accessToken]);

  useEffect(() => {
    if (!expanded || !selectedSource) return;
    let alive = true;
    (async () => {
      try {
        const res = await fetchCuProtoPromptDiff(
          {
            sourceKind: selectedSource.sourceKind,
            sourceId: selectedSource.sourceId,
          },
          accessToken
        );
        if (alive && res.ok) {
          setPromptDiffOnly(res.promptComparison);
          setDiffR04Verify(res.r04BaselineVerification || null);
        }
      } catch {
        // Ignore background diff refresh errors
      }
    })();
    return () => {
      alive = false;
    };
  }, [expanded, selectedSource?.sourceKind, selectedSource?.sourceId, accessToken]);

  const handleOfflineReplay = async () => {
    if (!selectedSource) return;
    setBusy(true);
    setErrorMsg(null);
    setCustomBranchResult(null);
    setCustomMutedSubjects([]);
    try {
      const res = await runCuProtoOfflineReplayApi(
        {
          sourceKind: selectedSource.sourceKind,
          sourceId: selectedSource.sourceId,
        },
        accessToken
      );
      if (res.ok) {
        setActiveRecord(res.record);
        setPromptDiffOnly(res.record.promptComparison);
        setDiffR04Verify(res.record.r04BaselineVerification || null);
        setActiveTab("d0_compare");
        const listRes = await fetchCuProtoRuns(accessToken);
        setRuns(listRes.runs || []);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "离线零调用回放失败");
    } finally {
      setBusy(false);
    }
  };

  const handleLiveSingleCall = async () => {
    if (!selectedSource) return;
    setBusy(true);
    setErrorMsg(null);
    setCustomBranchResult(null);
    setCustomMutedSubjects([]);
    try {
      const res = await runCuProtoLiveSingleCallApi(
        {
          sourceKind: selectedSource.sourceKind,
          sourceId: selectedSource.sourceId,
        },
        accessToken
      );
      if (res.ok) {
        setActiveRecord(res.record);
        setPromptDiffOnly(res.record.promptComparison);
        setDiffR04Verify(res.record.r04BaselineVerification || null);
        setActiveTab("understanding_audit");
        const listRes = await fetchCuProtoRuns(accessToken);
        setRuns(listRes.runs || []);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "单次实验模拟失败");
    } finally {
      setBusy(false);
    }
  };

  const handleLoadRun = async (runId: string) => {
    setBusy(true);
    setErrorMsg(null);
    setCustomBranchResult(null);
    try {
      const res = await fetchCuProtoRunDetail(runId, accessToken);
      if (res.ok) {
        // A stored run may outlive the source materials in this checkout.
        setSelectedKey(`${res.record.sourceKind}::${res.record.sourceId}`);
        setCustomMutedSubjects([]);
        setActiveRecord(res.record);
        setPromptDiffOnly(res.record.promptComparison);
        setDiffR04Verify(res.record.r04BaselineVerification || null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加载历史记录失败");
    } finally {
      setBusy(false);
    }
  };

  const handleCompileCustomBranch = async () => {
    if (!activeRecord) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await previewCuProtoCustomBranchApi(
        activeRecord.runId,
        {
          branchLabel: "自定义分支（0 调用）",
          playerInput: customBranchInput,
          staleOnstageDirection: customStaleDrift,
          stageModeOverride: customStageMode,
          playerWithdrawing: customWithdrawing,
          mutedSubjects: customMutedSubjects,
          nonSpoilerGuardPolicy: customGuardPolicy,
        },
        accessToken
      );
      if (res.ok) {
        setCustomBranchResult(res.comparison);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "离线分支编译失败");
    } finally {
      setBusy(false);
    }
  };

  const toggleMutedSubject = (subj: string) => {
    setCustomMutedSubjects((prev) =>
      prev.includes(subj) ? prev.filter((s) => s !== subj) : [...prev, subj]
    );
  };

  const currentPromptDiff = activeRecord?.promptComparison || promptDiffOnly;
  const currentR04Verify = activeRecord?.r04BaselineVerification || diffR04Verify;

  return (
    <section
      data-testid="cu-proto-lab-section"
      className="rounded-lg border p-4 sm:p-5 space-y-4"
      style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          data-testid="cu-proto-toggle-btn"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex items-start gap-2 text-left cursor-pointer"
        >
          {expanded ? (
            <ChevronDown className="w-4 h-4 mt-0.5 shrink-0" style={{ color: t.inkMuted }} />
          ) : (
            <ChevronRight className="w-4 h-4 mt-0.5 shrink-0" style={{ color: t.inkMuted }} />
          )}
          <div className="space-y-0.5">
            <h2
              className="text-sm font-semibold flex items-center gap-2"
              style={{ color: t.inkPrimary }}
            >
              <Users className="w-4 h-4" style={{ color: t.accent }} />
              V5.3.4 人物理解生产端最小离线原型（Route B · 可信度修订版）
            </h2>
            <p className="text-xs" style={{ color: t.inkSecondary }}>
              用 BRAIN-02、BRAIN-03 内置样例离线检查 A04 槽位、角色在场依据和 @D0 投影。离线回放不会调用模型。
            </p>
          </div>
        </button>

        <span
          className="text-[11px] font-mono-code px-2 py-0.5 rounded border shrink-0"
          style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkSecondary }}
        >
          Route B · 生产冻结 · 0 实跑默认
        </span>
      </div>

      {expanded && (
        <div className="space-y-4 pt-2 border-t" style={{ borderColor: t.hairline }}>
          {/* Source Selector & Action Bar */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
            <div className="lg:col-span-6 space-y-1">
              <label className="block text-xs font-medium" style={{ color: t.inkSecondary }}>
                选择样例或导入快照。R04 历史回放仅在本地资料齐备时显示。
              </label>
              <select
                data-testid="cu-proto-source-select"
                value={selectedKey}
                disabled={busy}
                onChange={(e) => {
                  setSelectedKey(e.target.value);
                  setActiveRecord(null);
                  setPromptDiffOnly(null);
                  setDiffR04Verify(null);
                  setCustomBranchResult(null);
                  setActiveTab("prompt_diff");
                  setErrorMsg(null);
                }}
                className="w-full px-2.5 py-1.5 rounded border text-xs"
                style={{
                  borderColor: t.hairline,
                  backgroundColor: t.inputBg,
                  color: t.inkPrimary,
                }}
              >
                {selectedKey && !selectedSource && (
                  <option value={selectedKey} disabled>
                    {activeRecord?.sourceId ?? selectedKey} · 本地缺少原件，仅可查看记录
                  </option>
                )}
                {sources.map((s) => (
                  <option
                    key={`${s.sourceKind}::${s.sourceId}`}
                    value={`${s.sourceKind}::${s.sourceId}`}
                  >
                    [
                    {s.originAuthenticity === "exact_r04_baseline"
                      ? "精确历史基线"
                      : s.originAuthenticity === "exact_r04_f100_input_current_sys"
                        ? "F100 上下文已核对"
                        : s.originAuthenticity === "imported_snapshot"
                          ? "导入快照"
                          : "重构样本"}
                    ] {s.sourceId} · {s.title} (F{s.baseFloor})
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-6 flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="cu-proto-offline-replay-btn"
                disabled={busy || !selectedSource || !selectedSource.hasOfflineReplay}
                onClick={handleOfflineReplay}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium cursor-pointer disabled:opacity-50"
                style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
              >
                <Play className="w-3.5 h-3.5" />
                运行 0 费用离线回放与全量核验
              </button>

              <button
                type="button"
                data-testid="cu-proto-live-run-btn"
                disabled={busy || !selectedSource || !brainReady}
                onClick={handleLiveSingleCall}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-medium cursor-pointer disabled:opacity-50"
                style={{ borderColor: t.hairline, backgroundColor: t.panelBg, color: t.inkPrimary }}
                title="当前阶段已暂缓批量 Brain 实测；此按钮仅作作者显式单发 1 次请求保留"
              >
                <Sparkles className="w-3.5 h-3.5" />
                单发 1 次实验 Brain（已暂缓实测）
              </button>
            </div>
          </div>

          {selectedSource && (
            <div
              className="text-xs px-3 py-2 rounded border space-y-1"
              style={{
                borderColor: t.hairline,
                backgroundColor: t.panelBg,
                color: t.inkSecondary,
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  来源定性：
                  <strong style={{ color: t.inkPrimary }}>
                    {ORIGIN_LABELS[selectedSource.originAuthenticity] ||
                      selectedSource.originAuthenticity}
                  </strong>
                </span>
                <span className="font-mono-code shrink-0" style={{ color: t.inkPrimary }}>
                  原版 ~{selectedSource.estProdPromptTokens} tok · Route B 增量{" "}
                  {selectedSource.estExpAddedTokens >= 0 ? "+" : ""}
                  {selectedSource.estExpAddedTokens} tok
                </span>
              </div>
              <p>{selectedSource.offlineReplayNote}</p>
              {selectedSource.sourceKind === "r04_real_archive" && currentR04Verify && (
                <p className="font-mono-code text-[11px]" style={{ color: "#15803d" }}>
                  {currentR04Verify.note}
                </p>
              )}
            </div>
          )}

          {errorMsg && (
            <div
              className="px-3 py-2 rounded border text-xs flex items-center gap-2"
              style={{ borderColor: "#dc2626", backgroundColor: t.panelBg, color: "#dc2626" }}
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Recent Runs Strip */}
          {runs.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span style={{ color: t.inkMuted }}>近期记录：</span>
              {runs.slice(0, 5).map((r) => (
                <button
                  key={r.runId}
                  type="button"
                  onClick={() => handleLoadRun(r.runId)}
                  className="px-2 py-0.5 rounded border font-mono-code cursor-pointer"
                  style={{
                    borderColor: activeRecord?.runId === r.runId ? t.accent : t.hairline,
                    backgroundColor: t.panelBg,
                    color: activeRecord?.runId === r.runId ? t.accent : t.inkSecondary,
                  }}
                >
                  {r.sourceId} · {r.outputFormatClassification} · {r.lifecyclePassed}/
                  {r.lifecycleTotal}
                </button>
              ))}
            </div>
          )}

          {/* Sub-tabs */}
          <div className="flex flex-wrap gap-1.5 border-b pb-2" style={{ borderColor: t.hairline }}>
            {(
              [
                ["prompt_diff", "1. 原版 vs 实验 Prompt 单槽替换与时间线核验"],
                ["understanding_audit", "2. 第四区 vs 产出理解、来源分级与证据审计"],
                ["d0_compare", "3. 生产 @D0 vs 实验 @D0（可审计共存对照）"],
                ["branches", "4. 自然输入 vs 外部状态开关分支测试"],
                ["lifecycle", "5. 槽位/时间线/分层让戏/回滚核验"],
              ] as Array<[LabTabId, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                data-testid={`cu-proto-tab-${id}`}
                onClick={() => setActiveTab(id)}
                className="px-2.5 py-1 rounded text-xs font-medium cursor-pointer border"
                style={{
                  borderColor: activeTab === id ? t.accent : t.hairline,
                  backgroundColor: activeTab === id ? t.accent : t.panelBg,
                  color: activeTab === id ? t.accentTextOnSolid : t.inkPrimary,
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {/* TAB 1: Prompt Diff & Timeline Contamination Audit */}
          {activeTab === "prompt_diff" && currentPromptDiff && (
            <div className="space-y-3" data-testid="cu-proto-panel-prompt-diff">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <GitCompare className="w-3.5 h-3.5" style={{ color: t.accent }} />
                  <span style={{ color: t.inkPrimary }}>
                    System 字符增量：{currentPromptDiff.systemDeltaChars >= 0 ? "+" : ""}
                    {currentPromptDiff.systemDeltaChars} · 净增 ~{currentPromptDiff.estAddedTokens}{" "}
                    tok · 槽位命中：{currentPromptDiff.slotReplacementAudit.matchedCount} · 残留旧契约：
                    {currentPromptDiff.slotReplacementAudit.residualProdContractCount} · fallback：
                    {currentPromptDiff.slotReplacementAudit.fallbackUsed ? "是" : "否"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="px-2 py-0.5 rounded border font-mono-code"
                    style={{
                      borderColor: currentPromptDiff.futureContaminationAudit.passed
                        ? "#16a34a"
                        : "#dc2626",
                      color: currentPromptDiff.futureContaminationAudit.passed
                        ? "#16a34a"
                        : "#dc2626",
                      backgroundColor: t.panelBg,
                    }}
                  >
                    时间线零污染(≤F{currentPromptDiff.futureContaminationAudit.baseFloor})：
                    {currentPromptDiff.futureContaminationAudit.passed ? "通过" : "存在越界"}
                  </span>
                  <span
                    className="px-2 py-0.5 rounded border font-mono-code"
                    style={{
                      borderColor: currentPromptDiff.antiCheatCheck.passed ? "#16a34a" : "#dc2626",
                      color: currentPromptDiff.antiCheatCheck.passed ? "#16a34a" : "#dc2626",
                      backgroundColor: t.panelBg,
                    }}
                  >
                    单槽与防偷看：{currentPromptDiff.antiCheatCheck.passed ? "通过" : "异常"}
                  </span>
                </div>
              </div>

              <div className="text-[11px] space-y-0.5" style={{ color: t.inkSecondary }}>
                {currentPromptDiff.antiCheatCheck.notes.map((n, i) => (
                  <div key={i}>· {n}</div>
                ))}
                {currentPromptDiff.futureContaminationAudit.falsePositiveAuditNote && (
                  <div style={{ color: t.inkMuted }}>
                    · {currentPromptDiff.futureContaminationAudit.falsePositiveAuditNote}
                  </div>
                )}
              </div>

              <div
                className="rounded border p-3 space-y-1.5 font-mono-code text-[11px] overflow-x-auto"
                style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
              >
                {currentPromptDiff.diffItems.map((item, idx) => (
                  <div
                    key={idx}
                    className="whitespace-pre-wrap break-all px-2 py-1 rounded"
                    style={{
                      backgroundColor:
                        item.op === "insert" ? "rgba(22,163,74,0.08)" : "rgba(220,38,38,0.08)",
                      color: item.op === "insert" ? "#15803d" : "#b91c1c",
                    }}
                  >
                    {item.op === "insert" ? "+" : "-"} [{item.target}:L{item.lineNumber}]{" "}
                    {item.text}
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowFullPrompts((v) => !v)}
                className="text-xs underline cursor-pointer"
                style={{ color: t.accent }}
              >
                {showFullPrompts
                  ? "收起完整原版/实验版 Prompt"
                  : "展开查看完整原版生产 Brain Prompt 与实验版 Prompt"}
              </button>

              {showFullPrompts && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-medium" style={{ color: t.inkSecondary }}>
                      原版生产 Brain Prompt（System + User）
                    </div>
                    <pre
                      className="p-2.5 rounded border text-[11px] font-mono-code max-h-72 overflow-auto whitespace-pre-wrap"
                      style={{
                        borderColor: t.hairline,
                        backgroundColor: t.panelBg,
                        color: t.inkPrimary,
                      }}
                    >
                      {`=== SYSTEM ===\n${currentPromptDiff.productionSystemPrompt}\n\n=== USER ===\n${currentPromptDiff.productionUserPrompt}`}
                    </pre>
                  </div>
                  <div className="space-y-1">
                    <div className="text-xs font-medium" style={{ color: t.inkSecondary }}>
                      Route B 实验 Brain Prompt（System + User）
                    </div>
                    <pre
                      className="p-2.5 rounded border text-[11px] font-mono-code max-h-72 overflow-auto whitespace-pre-wrap"
                      style={{
                        borderColor: t.hairline,
                        backgroundColor: t.panelBg,
                        color: t.inkPrimary,
                      }}
                    >
                      {`=== SYSTEM ===\n${currentPromptDiff.experimentalSystemPrompt}\n\n=== USER ===\n${currentPromptDiff.experimentalUserPrompt}`}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Understanding & Provenance & Safety Audit */}
          {activeTab === "understanding_audit" && (
            <div className="space-y-3" data-testid="cu-proto-panel-understanding-audit">
              {!activeRecord ? (
                <p className="text-xs" style={{ color: t.inkMuted }}>
                  请先点击上方「运行 0 费用离线回放与全量核验」或加载历史记录。
                </p>
              ) : (
                <>
                  <div
                    className="rounded border p-2.5 text-xs space-y-1"
                    style={{
                      borderColor: t.hairline,
                      backgroundColor: t.panelBg,
                      color: t.inkSecondary,
                    }}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <span>
                        输出格式定性：
                        <strong style={{ color: t.inkPrimary }}>
                          {FORMAT_LABELS[activeRecord.outputFormatSummary.classification] ||
                            activeRecord.outputFormatSummary.classification}
                        </strong>
                      </span>
                      <span>实际网络请求：{activeRecord.callStats.actualNetworkDispatches} 次</span>
                      <span>后台第四区：{activeRecord.backstageZone4Audit.length} 位人物</span>
                      <span>解析条目：{activeRecord.extractedEntries.length} 条</span>
                    </div>
                    <p>{activeRecord.outputFormatSummary.summary}</p>
                    <p className="text-[11px]" style={{ color: t.inkMuted }}>
                      审计边界说明：禁词未命中不代表内容可公开；存在历史楼层依据文本仅代表格式与楼层号不越界，不代表模型所述事实已完成全量事实真伪核验。
                    </p>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    <div
                      className="rounded border p-3 space-y-2"
                      style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                    >
                      <div className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                        后台底牌第④区（严格 0 字节跨墙，仅幕后推演）
                      </div>
                      {activeRecord.backstageZone4Audit.length === 0 ? (
                        <div className="text-xs" style={{ color: t.inkMuted }}>
                          未检测到第④区条目
                        </div>
                      ) : (
                        activeRecord.backstageZone4Audit.map((z, i) => (
                          <div
                            key={i}
                            className="text-xs p-2 rounded border space-y-0.5"
                            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <strong style={{ color: t.inkPrimary }}>{z.subject}</strong>
                              {z.containsPrivateMarkers && (
                                <span
                                  className="text-[10px] font-mono-code"
                                  style={{ color: "#b45309" }}
                                >
                                  含后台私有秘密/盲区（禁跨墙）
                                </span>
                              )}
                            </div>
                            <p style={{ color: t.inkSecondary }}>{z.rawLine}</p>
                          </div>
                        ))
                      )}
                    </div>

                    <div
                      className="rounded border p-3 space-y-2"
                      style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                    >
                      <div className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                        解析条目、来源分级（Trust Tier）与投影资格审计
                      </div>
                      {activeRecord.extractedEntries.length === 0 ? (
                        <div className="text-xs" style={{ color: t.inkMuted }}>
                          本轮无结构化角色理解条目（0 字节安静跳过）
                        </div>
                      ) : (
                        activeRecord.extractedEntries.map((entry) => {
                          const audit = activeRecord.entryAudits.find(
                            (a) => a.entryId === entry.id
                          );
                          return (
                            <div
                              key={entry.id}
                              className="text-xs p-2 rounded border space-y-1"
                              style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span style={{ color: t.inkPrimary }}>
                                  <strong>{entry.subject}</strong> ·{" "}
                                  <span className="font-mono-code">
                                    {entry.presence}
                                    {entry.presence === "remote"
                                      ? entry.remoteChannelLive
                                        ? "(在联)"
                                        : "(未在联)"
                                      : ""}{" "}
                                    / {entry.entryKind} / F{entry.updatedFloor}
                                  </span>
                                </span>
                                <span
                                  className="text-[10px] font-mono-code"
                                  style={{
                                    color: audit?.projectionEligible ? "#15803d" : "#b45309",
                                  }}
                                >
                                  {audit?.projectionEligible
                                    ? "可投影（格式与楼层已核）"
                                    : `不可投影 (${entry.trustTier})`}
                                </span>
                              </div>
                              <p style={{ color: t.inkPrimary }}>{entry.understanding}</p>
                              <div
                                className="text-[11px] font-mono-code"
                                style={{ color: t.inkMuted }}
                              >
                                来源：{entry.sourceChannel} · 依据状态：{entry.evidenceStatus} ·
                                原文：{entry.evidence || "（空）"}
                              </div>
                              {audit && audit.issues.length > 0 && (
                                <div className="space-y-0.5 pt-1">
                                  {audit.issues.map((iss, j) => (
                                    <div
                                      key={j}
                                      className="text-[11px]"
                                      style={{
                                        color: iss.severity === "block" ? "#dc2626" : "#b45309",
                                      }}
                                    >
                                      [{iss.severity}:{iss.code}] {iss.detail}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 3: Side-by-Side Prod @D0 vs Exp @D0 */}
          {activeTab === "d0_compare" && (
            <div className="space-y-3" data-testid="cu-proto-panel-d0-compare">
              {!activeRecord?.defaultComparison ? (
                <p className="text-xs" style={{ color: t.inkMuted }}>
                  请先运行一次 0 费用离线回放，再对比生产 @D0 与实验 @D0。
                </p>
              ) : (
                <>
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span style={{ color: t.inkSecondary }}>
                        @D0 净字符变化：
                        <strong className="font-mono-code" style={{ color: t.inkPrimary }}>
                          {activeRecord.defaultComparison.d0CharDelta >= 0 ? "+" : ""}
                          {activeRecord.defaultComparison.d0CharDelta} 字（~
                          {activeRecord.defaultComparison.d0EstTokenDelta >= 0 ? "+" : ""}
                          {activeRecord.defaultComparison.d0EstTokenDelta} tok）
                        </strong>{" "}
                        · ⚖️【关系与分寸】策略：
                        <code className="font-mono-code">
                          {activeRecord.defaultComparison.nonSpoilerGuardDisposition}
                        </code>
                      </span>
                      <span
                        className="text-[11px] font-mono-code"
                        style={{
                          color: activeRecord.defaultComparison.experimentalD0SpoilerCheck.passed
                            ? "#15803d"
                            : "#dc2626",
                        }}
                      >
                        {activeRecord.defaultComparison.experimentalD0SpoilerCheck.detail}
                      </span>
                    </div>
                    <p className="text-[11px]" style={{ color: t.inkMuted }}>
                      {activeRecord.defaultComparison.guardPolicyNote}
                    </p>
                    {activeRecord.defaultComparison.concisenessWarning && (
                      <p className="text-[11px]" style={{ color: "#b45309" }}>
                        {activeRecord.defaultComparison.concisenessWarning}
                      </p>
                    )}
                    {activeRecord.defaultComparison.downstreamUsable === false && (
                      <p className="text-[11px] font-medium" style={{ color: "#dc2626" }}>
                        ⚠ 最终整块安全审计未通过（downstreamUsable=false）：已自动撤回实验人物理解块，不作为有效下游 @D0 放行。
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                        现行生产 @D0（完全未改）
                      </div>
                      <pre
                        className="p-2.5 rounded border text-[11px] font-mono-code max-h-80 overflow-auto whitespace-pre-wrap"
                        style={{
                          borderColor: t.hairline,
                          backgroundColor: t.panelBg,
                          color: t.inkPrimary,
                        }}
                      >
                        {activeRecord.defaultComparison.productionD0.d0Text || "（空）"}
                      </pre>
                    </div>
                    <div className="space-y-1">
                      <div className="text-xs font-semibold" style={{ color: t.accent }}>
                        Route B 实验 @D0（可审计共存 · 未核验/未知在场绝不误投）
                      </div>
                      <pre
                        className="p-2.5 rounded border text-[11px] font-mono-code max-h-80 overflow-auto whitespace-pre-wrap"
                        style={{
                          borderColor: t.accent,
                          backgroundColor: t.panelBg,
                          color: t.inkPrimary,
                        }}
                      >
                        {activeRecord.defaultComparison.experimentalD0Text || "（空）"}
                      </pre>
                    </div>
                  </div>

                  <div
                    className="rounded border p-3 space-y-1.5"
                    style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                  >
                    <div className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                      逐条目投影判定（来源分级 + 在场态 + 证据校验）
                    </div>
                    {activeRecord.defaultComparison.decisions.map((d) => (
                      <div key={d.entryId} className="text-xs flex flex-wrap items-center gap-2">
                        <span
                          className="font-mono-code text-[11px] px-1.5 py-0.5 rounded"
                          style={{
                            backgroundColor: d.projected
                              ? "rgba(22,163,74,0.12)"
                              : "rgba(100,116,139,0.12)",
                            color: d.projected ? "#15803d" : t.inkSecondary,
                          }}
                        >
                          {d.projected ? "已投影" : "未投影/拦截"}
                        </span>
                        <strong style={{ color: t.inkPrimary }}>{d.subject}</strong>
                        <span className="font-mono-code text-[11px]" style={{ color: t.inkMuted }}>
                          [{d.presence} · {d.entryKind} · {d.trustTier}]
                        </span>
                        <span style={{ color: t.inkSecondary }}>{d.reasonText}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 4: Natural Input vs External Simulated State Flags */}
          {activeTab === "branches" && (
            <div className="space-y-3" data-testid="cu-proto-panel-branches">
              {!activeRecord ? (
                <p className="text-xs" style={{ color: t.inkMuted }}>
                  请先运行一次 0 费用离线回放，再进行多分支零调用编译。
                </p>
              ) : (
                <>
                  <div
                    className="rounded border p-2.5 text-xs space-y-1"
                    style={{
                      borderColor: t.hairline,
                      backgroundColor: t.panelBg,
                      color: t.inkSecondary,
                    }}
                  >
                    <strong style={{ color: t.inkPrimary }}>
                      传导边界诚实声明（自然输入自动传导 vs 给定外部状态开关）：
                    </strong>
                    <p>
                      (A) 仅对显式括号指令（如 <code>（OOC：...）</code>、<code>[直接推进]</code>
                      ）触发真实生产自动传导；对普通自然语言（如「我现在只问丁」「我转身离开」）<strong>不做</strong>关键词意图猜测或角色点名路由。
                    </p>
                    <p>
                      (B) 下方勾选的 <code>staleOnstageDirection</code>、<code>stageModeOverride</code>
                      、<code>playerWithdrawing</code>、<code>mutedSubjects</code> 属于
                      <strong>「给定已结算模拟状态后的条件门控」</strong>，用于验证门控逻辑本身，不代表自动从自然文本识别。
                    </p>
                  </div>

                  {/* Built-in branch comparisons */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {activeRecord.branchComparisons.map((br, idx) => (
                      <div
                        key={idx}
                        className="rounded border p-3 space-y-2"
                        style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <strong style={{ color: t.inkPrimary }}>{br.branchLabel}</strong>
                          <span
                            className="font-mono-code text-[11px]"
                            style={{ color: t.inkMuted }}
                          >
                            投影 {br.decisions.filter((d) => d.projected).length}/
                            {br.decisions.length} · {br.productionD0.stageMode}
                          </span>
                        </div>
                        <p className="text-xs italic" style={{ color: t.inkSecondary }}>
                          玩家输入：{br.playerInput}
                        </p>
                        <p className="text-[11px]" style={{ color: t.accent }}>
                          {br.inputConductionScope.honestyNote}
                        </p>
                        <div className="text-[11px] space-y-0.5" style={{ color: t.inkSecondary }}>
                          {br.decisions.map((d) => (
                            <div key={d.entryId}>
                              · {d.subject}（{d.entryKind}）：
                              <span style={{ color: d.projected ? "#15803d" : t.inkMuted }}>
                                {d.projected ? "投影入实验块" : d.reasonText}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Interactive 0-call custom branch tester */}
                  <div
                    className="rounded border p-3 space-y-2.5"
                    style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                  >
                    <div className="text-xs font-semibold" style={{ color: t.inkPrimary }}>
                      交互式 0 调用测试（A. 原始玩家文本 / B. 显式外部模拟状态开关）
                    </div>
                    <textarea
                      data-testid="cu-proto-branch-input"
                      rows={2}
                      value={customBranchInput}
                      onChange={(e) => setCustomBranchInput(e.target.value)}
                      placeholder="输入自然语言（不做 NLU 路由）或显式括号指令（如：（OOC：跳过当前议题））"
                      className="w-full px-2.5 py-1.5 rounded border text-xs"
                      style={{
                        borderColor: t.hairline,
                        backgroundColor: t.inputBg,
                        color: t.inkPrimary,
                      }}
                    />
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={customStaleDrift}
                          onChange={(e) => setCustomStaleDrift(e.target.checked)}
                        />
                        <span style={{ color: t.inkSecondary }}>
                          [外部模拟] staleOnstageDirection
                        </span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={customWithdrawing}
                          onChange={(e) => setCustomWithdrawing(e.target.checked)}
                        />
                        <span style={{ color: t.inkSecondary }}>[外部模拟] playerWithdrawing</span>
                      </label>
                      <select
                        value={customStageMode}
                        onChange={(e) =>
                          setCustomStageMode(
                            e.target.value as
                              | "auto"
                              | "climax_blank"
                              | "decelerate_a"
                              | "decelerate_c"
                          )
                        }
                        className="px-2 py-1 rounded border text-xs"
                        style={{
                          borderColor: t.hairline,
                          backgroundColor: t.inputBg,
                          color: t.inkPrimary,
                        }}
                      >
                        <option value="auto">[外部模拟] 默认路由 (auto)</option>
                        <option value="climax_blank">[外部模拟] 留白 (climax_blank)</option>
                        <option value="decelerate_a">[外部模拟] 降速 A (air_aftermath)</option>
                        <option value="decelerate_c">[外部模拟] 降速 C (tabletop_profile)</option>
                      </select>
                      <select
                        data-testid="cu-proto-guard-policy-select"
                        value={customGuardPolicy}
                        onChange={(e) =>
                          setCustomGuardPolicy(e.target.value as CuProtoNonSpoilerGuardPolicy)
                        }
                        className="px-2 py-1 rounded border text-xs"
                        style={{
                          borderColor: t.hairline,
                          backgroundColor: t.inputBg,
                          color: t.inkPrimary,
                        }}
                      >
                        <option value="coexist_auditable">
                          关系与分寸：默认可审计共存（不整段删）
                        </option>
                        <option value="ablation_suppress_guard">
                          关系与分寸：显式消融对照（隐藏原行）
                        </option>
                      </select>
                      {Array.from(new Set(activeRecord.extractedEntries.map((e) => e.subject))).map(
                        (subj) => (
                          <label key={subj} className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={customMutedSubjects.includes(subj)}
                              onChange={() => toggleMutedSubject(subj)}
                            />
                            <span style={{ color: t.inkSecondary }}>[手动暂隐] {subj}</span>
                          </label>
                        )
                      )}
                      <button
                        type="button"
                        data-testid="cu-proto-compile-branch-btn"
                        disabled={busy}
                        onClick={handleCompileCustomBranch}
                        className="px-3 py-1 rounded text-xs font-medium cursor-pointer"
                        style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
                      >
                        0 调用实时编译对比
                      </button>
                    </div>

                    {customBranchResult && (
                      <div className="space-y-2 pt-2">
                        <div className="text-[11px]" style={{ color: t.accent }}>
                          {customBranchResult.inputConductionScope.honestyNote}
                        </div>
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                          <pre
                            className="p-2 rounded border text-[11px] font-mono-code max-h-60 overflow-auto whitespace-pre-wrap"
                            style={{
                              borderColor: t.hairline,
                              backgroundColor: t.surfaceSubtle,
                              color: t.inkPrimary,
                            }}
                          >
                            {`[生产 @D0]\n${customBranchResult.productionD0.d0Text}`}
                          </pre>
                          <pre
                            className="p-2 rounded border text-[11px] font-mono-code max-h-60 overflow-auto whitespace-pre-wrap"
                            style={{
                              borderColor: t.accent,
                              backgroundColor: t.surfaceSubtle,
                              color: t.inkPrimary,
                            }}
                          >
                            {`[Route B 实验 @D0 (${customBranchResult.nonSpoilerGuardDisposition})]\n${customBranchResult.experimentalD0Text}`}
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 5: Lifecycle & Integrity Checks */}
          {activeTab === "lifecycle" && (
            <div className="space-y-2.5" data-testid="cu-proto-panel-lifecycle">
              {!activeRecord ? (
                <p className="text-xs" style={{ color: t.inkMuted }}>
                  请先运行一次 0 费用离线回放，查看 6 项槽位/时间线/分层让戏/回滚兼容自动核验。
                </p>
              ) : (
                activeRecord.lifecycleChecks.map((chk) => (
                  <div
                    key={chk.id}
                    className="rounded border p-3 space-y-1"
                    style={{ borderColor: t.hairline, backgroundColor: t.panelBg }}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className="font-semibold flex items-center gap-1.5"
                        style={{ color: t.inkPrimary }}
                      >
                        {chk.passed ? (
                          <ShieldCheck className="w-3.5 h-3.5" style={{ color: "#15803d" }} />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" style={{ color: "#dc2626" }} />
                        )}
                        {chk.title}
                      </span>
                      <span
                        className="font-mono-code text-[11px]"
                        style={{ color: chk.passed ? "#15803d" : "#dc2626" }}
                      >
                        {chk.passed ? "PASS" : "FAIL"}
                      </span>
                    </div>
                    <p className="text-xs" style={{ color: t.inkSecondary }}>
                      {chk.summary}
                    </p>
                    <div
                      className="text-[11px] font-mono-code space-y-0.5"
                      style={{ color: t.inkMuted }}
                    >
                      {chk.details.map((d, i) => (
                        <div key={i}>
                          <Check className="inline w-3 h-3 mr-1" />
                          {d}
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
