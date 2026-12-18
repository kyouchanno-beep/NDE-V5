import React, { useMemo, useState } from "react";
import { Check, Copy, Eye, Shuffle } from "lucide-react";
import type { PromptStudioTheme } from "../PromptPreviewStudio";
import {
  BLIND_DIMENSIONS,
  BRAIN_VARIANT_META,
  buildDemoBrainBlindOutputs,
  createBlindShuffleSession,
  type BlindSampleItem,
  type BrowserBrainCaseView,
  type BrowserL2AuditView,
} from "../../utils/evalBrowserEngine";
import type { BrainCotVariantId } from "../../../eval/types";

interface EvalBrainAndL2PanelProps {
  theme: PromptStudioTheme;
  mode: "brain" | "l2";
  brainCases: BrowserBrainCaseView[];
  l2Audits: BrowserL2AuditView[];
}

const VARIANT_IDS: BrainCotVariantId[] = [
  "A_full_notes",
  "B_compact_decisions",
  "C_direct_contract",
];

export function EvalBrainAndL2Panel({
  theme: t,
  mode,
  brainCases,
  l2Audits,
}: EvalBrainAndL2PanelProps) {
  const [selectedBrainId, setSelectedBrainId] = useState<string>(
    brainCases[0]?.evalCase.id || "BRAIN-01"
  );
  const [selectedL2Id, setSelectedL2Id] = useState<string>(
    l2Audits[0]?.record.caseId || "L2-01"
  );
  const [brainSubTab, setBrainSubTab] = useState<"prompts" | "blind">("prompts");
  const [activeVariant, setActiveVariant] = useState<BrainCotVariantId>("A_full_notes");
  const [promptLayer, setPromptLayer] = useState<"system" | "user">("system");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Blind review state per case
  const [blindInputs, setBlindInputs] = useState<
    Record<string, Partial<Record<BrainCotVariantId, string>>>
  >({});
  const [blindSessions, setBlindSessions] = useState<Record<string, BlindSampleItem[]>>({});
  const [blindRevealed, setBlindRevealed] = useState<Record<string, boolean>>({});
  const [blindScores, setBlindScores] = useState<
    Record<string, Record<string, Record<string, number>>>
  >({});

  const activeBrain =
    brainCases.find((x) => x.evalCase.id === selectedBrainId) || brainCases[0];
  const activeL2 =
    l2Audits.find((x) => x.record.caseId === selectedL2Id) || l2Audits[0];

  const copyPrompt = async (tag: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(tag);
      window.setTimeout(() => setCopiedId((c) => (c === tag ? null : c)), 1800);
    } catch {
      // ignore
    }
  };

  const currentBrainId = activeBrain?.evalCase.id || "";
  const currentInputs = blindInputs[currentBrainId] || {};
  const currentSamples = blindSessions[currentBrainId] || [];
  const isRevealed = Boolean(blindRevealed[currentBrainId]);
  const caseScoreMap = blindScores[currentBrainId] || {};

  const setSampleDimScore = (blindLabel: string, dimKey: string, val: number) => {
    setBlindScores((prev) => ({
      ...prev,
      [currentBrainId]: {
        ...(prev[currentBrainId] || {}),
        [blindLabel]: {
          ...((prev[currentBrainId] || {})[blindLabel] || {}),
          [dimKey]: val,
        },
      },
    }));
  };

  const startShuffle = (overrideInputs?: Partial<Record<BrainCotVariantId, string>>) => {
    if (!activeBrain) return;
    const src = overrideInputs || currentInputs;
    const seed = `ui-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const session = createBlindShuffleSession(activeBrain.evalCase, src, seed);
    setBlindSessions((prev) => ({ ...prev, [currentBrainId]: session }));
    setBlindRevealed((prev) => ({ ...prev, [currentBrainId]: false }));
  };

  const sampleAvg = (blindLabel: string): string => {
    const scores = Object.values(caseScoreMap[blindLabel] || {});
    if (scores.length === 0) return "未打分";
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    return `${avg.toFixed(2)} / 5.00`;
  };

  const l2StageLabel: Record<string, string> = useMemo(
    () => ({
      source: "1. 源素材",
      brain_prompt: "2. Brain 输入",
      state_parse: "3. 状态解析",
      sync_prompt: "4. Sync 场记",
      d0_compile: "5. @D0 防火墙编译",
      prose: "6. 正文落地",
    }),
    []
  );

  if (mode === "l2") {
    return (
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)]">
        <aside
          className="border-b lg:border-b-0 lg:border-r flex flex-col min-h-0"
          style={{ borderColor: t.hairline }}
        >
          <div className="px-4 py-3 border-b text-xs" style={{ borderColor: t.hairline, color: t.inkMuted }}>
            追踪具体细节跨层传递，并确保「温存让戏 / 玩家改道」不强插切口时计为通过。
          </div>
          <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: t.hairline }}>
            {l2Audits.map((item) => {
              const active = activeL2?.record.caseId === item.record.caseId;
              return (
                <button
                  key={item.record.caseId}
                  type="button"
                  onClick={() => setSelectedL2Id(item.record.caseId)}
                  className="w-full text-left px-4 py-3 transition-colors cursor-pointer block"
                  style={{
                    backgroundColor: active ? t.surfaceHover : "transparent",
                    borderColor: t.hairline,
                  }}
                >
                  <div className="flex items-center justify-between gap-2 text-[11.5px] font-mono-code tabular-nums">
                    <span style={{ color: active ? t.accent : t.inkMuted }}>
                      {item.record.caseId} · {item.record.module}
                    </span>
                    <span style={{ color: item.record.passed ? t.success : t.danger, fontWeight: 500 }}>
                      {item.record.passed ? "通过" : "失败"}
                    </span>
                  </div>
                  <div className="mt-1 text-[13px] font-medium" style={{ color: active ? t.inkPrimary : t.inkSecondary }}>
                    {item.record.title}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        <section className="p-5 sm:p-6 overflow-y-auto flex flex-col gap-5 min-w-0">
          {activeL2 && (
            <>
              <div className="pb-4 border-b flex flex-wrap items-start justify-between gap-4" style={{ borderColor: t.hairline }}>
                <div className="flex flex-col gap-1.5">
                  <div className="text-xs font-mono-code tabular-nums" style={{ color: t.inkMuted }}>
                    {activeL2.record.caseId} · stageMode={activeL2.stageMode} ·{" "}
                    {activeL2.allowReasonableYield ? "允许合理让戏（不递卡计通过）" : "具象保真传导"}
                  </div>
                  <h2 className="text-lg font-semibold" style={{ color: t.inkPrimary }}>
                    {activeL2.record.title}
                  </h2>
                  <p className="text-[13px]" style={{ color: t.inkSecondary }}>
                    玩家本轮输入：{activeL2.playerNextInput}
                  </p>
                </div>
                <div
                  className="text-sm font-semibold"
                  style={{ color: activeL2.record.passed ? t.success : t.danger }}
                >
                  {activeL2.record.passed ? "全链路通过" : "存在断层"}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b" style={{ borderColor: t.hairline, color: t.inkMuted }}>
                      <th className="py-2 pr-3 font-medium whitespace-nowrap">传导层级</th>
                      <th className="py-2 pr-3 font-medium whitespace-nowrap">状态</th>
                      <th className="py-2 font-medium">实时观测摘要</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: t.hairline }}>
                    {activeL2.record.layers.map((layer) => (
                      <tr key={layer.stage} style={{ borderColor: t.hairline }}>
                        <td className="py-2.5 pr-3 font-medium whitespace-nowrap" style={{ color: t.inkPrimary }}>
                          {l2StageLabel[layer.stage] || layer.stage}
                        </td>
                        <td
                          className="py-2.5 pr-3 font-mono-code whitespace-nowrap"
                          style={{
                            color:
                              layer.status === "pass"
                                ? t.success
                                : layer.status === "fail"
                                  ? t.danger
                                  : t.inkMuted,
                          }}
                        >
                          {layer.status === "pass"
                            ? "PASS"
                            : layer.status === "fail"
                              ? "FAIL"
                              : "离线跳过"}
                        </td>
                        <td className="py-2.5 leading-relaxed" style={{ color: t.inkSecondary }}>
                          {layer.note}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-col gap-2">
                <div className="text-xs font-medium" style={{ color: t.inkMuted }}>
                  真实编译输出（@D0 防火墙文本）
                </div>
                <pre
                  className="p-4 rounded-lg border text-xs leading-relaxed font-mono-code whitespace-pre-wrap break-words overflow-x-auto"
                  style={{
                    backgroundColor: t.rawBg,
                    borderColor: t.hairline,
                    color: t.inkSecondary,
                  }}
                >
                  {activeL2.d0Text}
                </pre>
              </div>
            </>
          )}
        </section>
      </div>
    );
  }

  // Brain Mode
  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)]">
      <aside
        className="border-b lg:border-b-0 lg:border-r flex flex-col min-h-0"
        style={{ borderColor: t.hairline }}
      >
        <div className="px-4 py-3 border-b text-xs" style={{ borderColor: t.hairline, color: t.inkMuted }}>
          独立测试 Brain 的 A / B / C 手记方案（严格隔离在 eval/，绝不改动正式提示词）。
        </div>
        <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: t.hairline }}>
          {brainCases.map((item) => {
            const active = activeBrain?.evalCase.id === item.evalCase.id;
            return (
              <button
                key={item.evalCase.id}
                type="button"
                onClick={() => setSelectedBrainId(item.evalCase.id)}
                className="w-full text-left px-4 py-3 transition-colors cursor-pointer block"
                style={{
                  backgroundColor: active ? t.surfaceHover : "transparent",
                  borderColor: t.hairline,
                }}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono-code tabular-nums">
                  <span style={{ color: active ? t.accent : t.inkMuted }}>
                    {item.evalCase.id} · {item.evalCase.mode.toUpperCase()}
                    {item.evalCase.isHoldout ? " · Holdout" : ""}
                  </span>
                  <span style={{ color: t.inkMuted }}>{item.evalCase.snapshot.genre}</span>
                </div>
                <div className="mt-1 text-[13px] font-medium leading-snug" style={{ color: active ? t.inkPrimary : t.inkSecondary }}>
                  {item.evalCase.title}
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      <section className="p-5 sm:p-6 overflow-y-auto flex flex-col gap-5 min-w-0">
        {activeBrain && (
          <>
            <div className="pb-4 border-b flex flex-wrap items-start justify-between gap-4" style={{ borderColor: t.hairline }}>
              <div className="flex flex-col gap-1.5 min-w-0">
                <div className="text-xs font-mono-code tabular-nums" style={{ color: t.inkMuted }}>
                  {activeBrain.evalCase.id} · {activeBrain.evalCase.snapshot.genre} ·{" "}
                  {activeBrain.evalCase.mode === "init" ? "开卷 Init" : "续脉 Tick"}
                </div>
                <h2 className="text-lg font-semibold leading-snug" style={{ color: t.inkPrimary }}>
                  {activeBrain.evalCase.title}
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: t.inkMuted }}>
                  防模板边界（仅评委可见，不喂给模型）：{activeBrain.evalCase.rubric.antiTemplateNote}
                </p>
              </div>

              <div
                className="flex items-center gap-1 p-0.5 rounded-md border shrink-0"
                style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
              >
                <button
                  type="button"
                  onClick={() => setBrainSubTab("prompts")}
                  className="px-3 py-1.5 text-xs rounded cursor-pointer whitespace-nowrap"
                  style={{
                    backgroundColor: brainSubTab === "prompts" ? t.panelBg : "transparent",
                    color: brainSubTab === "prompts" ? t.inkPrimary : t.inkMuted,
                    fontWeight: brainSubTab === "prompts" ? 500 : 400,
                  }}
                >
                  A/B/C 方案对照
                </button>
                <button
                  type="button"
                  onClick={() => setBrainSubTab("blind")}
                  className="px-3 py-1.5 text-xs rounded cursor-pointer whitespace-nowrap"
                  style={{
                    backgroundColor: brainSubTab === "blind" ? t.panelBg : "transparent",
                    color: brainSubTab === "blind" ? t.inkPrimary : t.inkMuted,
                    fontWeight: brainSubTab === "blind" ? 500 : 400,
                  }}
                >
                  匿名盲评工作台
                </button>
              </div>
            </div>

            {brainSubTab === "prompts" ? (
              <>
                {/* Variant Comparison Strip */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {VARIANT_IDS.map((vid) => {
                    const v = activeBrain.variants[vid];
                    const selected = activeVariant === vid;
                    return (
                      <button
                        key={vid}
                        type="button"
                        onClick={() => setActiveVariant(vid)}
                        className="text-left p-3.5 rounded-lg border transition-colors cursor-pointer"
                        style={{
                          borderColor: selected ? t.accent : t.hairline,
                          backgroundColor: selected ? t.surfaceHover : t.surfaceSubtle,
                        }}
                      >
                        <div className="text-xs font-semibold" style={{ color: selected ? t.accent : t.inkPrimary }}>
                          {BRAIN_VARIANT_META[vid].label}
                        </div>
                        <div className="mt-1.5 text-sm font-mono-code tabular-nums" style={{ color: t.inkPrimary }}>
                          sys {v.systemChars} 字
                          {v.deltaFromA !== 0 && (
                            <span className="ml-2 text-xs" style={{ color: t.success }}>
                              ({v.deltaFromA} 字)
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[11.5px] leading-snug" style={{ color: t.inkMuted }}>
                          {v.shortDesc}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Prompt layer switcher & copy */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setPromptLayer("system")}
                      className="cursor-pointer pb-0.5"
                      style={{
                        color: promptLayer === "system" ? t.inkPrimary : t.inkMuted,
                        borderBottom: promptLayer === "system" ? `1.5px solid ${t.accent}` : "1.5px solid transparent",
                      }}
                    >
                      System Prompt ({activeBrain.variants[activeVariant].systemChars} 字)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPromptLayer("user")}
                      className="cursor-pointer pb-0.5"
                      style={{
                        color: promptLayer === "user" ? t.inkPrimary : t.inkMuted,
                        borderBottom: promptLayer === "user" ? `1.5px solid ${t.accent}` : "1.5px solid transparent",
                      }}
                    >
                      User Prompt ({activeBrain.variants[activeVariant].userChars} 字)
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const v = activeBrain.variants[activeVariant];
                      copyPrompt(
                        activeVariant,
                        `=== SYSTEM PROMPT ===\n${v.systemPrompt}\n\n=== USER PROMPT ===\n${v.userPrompt}`
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md border cursor-pointer whitespace-nowrap"
                    style={{ borderColor: t.hairline, color: t.inkSecondary, backgroundColor: t.surfaceSubtle }}
                  >
                    {copiedId === activeVariant ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedId === activeVariant ? "已复制该方案 Prompt" : "复制当前方案 Prompt"}
                  </button>
                </div>

                <pre
                  className="p-4 rounded-lg border text-xs leading-relaxed font-mono-code whitespace-pre-wrap break-words overflow-x-auto max-h-[420px]"
                  style={{
                    backgroundColor: t.rawBg,
                    borderColor: t.hairline,
                    color: t.inkSecondary,
                  }}
                >
                  {promptLayer === "system"
                    ? activeBrain.variants[activeVariant].systemPrompt
                    : activeBrain.variants[activeVariant].userPrompt}
                </pre>

                {/* Rubric Reference */}
                <div className="pt-3 border-t flex flex-col gap-2" style={{ borderColor: t.hairline }}>
                  <div className="text-xs font-medium" style={{ color: t.inkMuted }}>
                    6 维评分焦点（严格隔离于输入快照，仅用于人工盲评参考）
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
                    {BLIND_DIMENSIONS.map((d) => (
                      <div key={d.key} className="flex flex-col gap-0.5">
                        <span className="font-medium" style={{ color: t.inkPrimary }}>
                          {d.label}
                        </span>
                        <span style={{ color: t.inkSecondary }}>
                          {activeBrain.evalCase.rubric.sixDimensions[d.key]}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              /* Interactive Anonymous Blind Review Workbench */
              <div className="flex flex-col gap-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs leading-relaxed" style={{ color: t.inkSecondary }}>
                    分别粘贴模型跑完方案 A / B / C 后的原始输出，点击「打乱进入盲评」后将隐去方案名与思考手记，仅展示最终导演便签与切口供 6 维盲评打分。
                  </p>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const demo = buildDemoBrainBlindOutputs(activeBrain.evalCase);
                        setBlindInputs((prev) => ({ ...prev, [currentBrainId]: demo }));
                        startShuffle(demo);
                      }}
                      className="px-3 py-1.5 text-xs rounded-md border cursor-pointer whitespace-nowrap"
                      style={{
                        borderColor: t.hairline,
                        backgroundColor: t.surfaceSubtle,
                        color: t.inkSecondary,
                      }}
                    >
                      载入盲评演示样本
                    </button>
                    <button
                      type="button"
                      onClick={() => startShuffle()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
                      style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                      打乱进入盲评
                    </button>
                  </div>
                </div>

                {/* Paste boxes: hidden during active unrevealed blind review to guarantee true blindness */}
                {currentSamples.length > 0 && !isRevealed ? (
                  <div
                    className="px-3.5 py-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-xs"
                    style={{
                      borderColor: t.hairline,
                      backgroundColor: t.surfaceSubtle,
                      color: t.inkSecondary,
                    }}
                  >
                    <span>
                      原始 A / B / C 粘贴内容已自动折叠隔离，确保评分过程严格匿名（点击「揭晓答案」后恢复显示）。
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setBlindSessions((prev) => {
                          const next = { ...prev };
                          delete next[currentBrainId];
                          return next;
                        })
                      }
                      className="px-2.5 py-1 rounded border cursor-pointer whitespace-nowrap shrink-0"
                      style={{
                        borderColor: t.hairline,
                        backgroundColor: t.panelBg,
                        color: t.inkSecondary,
                      }}
                    >
                      退出盲评并编辑输入
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {VARIANT_IDS.map((vid) => (
                      <div key={vid} className="flex flex-col gap-1.5">
                        <label
                          htmlFor={`blind-input-${vid}`}
                          className="text-xs font-medium"
                          style={{ color: t.inkSecondary }}
                        >
                          {BRAIN_VARIANT_META[vid].label}
                        </label>
                        <textarea
                          id={`blind-input-${vid}`}
                          rows={4}
                          value={currentInputs[vid] || ""}
                          onChange={(e) =>
                            setBlindInputs((prev) => ({
                              ...prev,
                              [currentBrainId]: {
                                ...(prev[currentBrainId] || {}),
                                [vid]: e.target.value,
                              },
                            }))
                          }
                          placeholder="粘贴该方案的 Brain 输出文本…"
                          className="w-full p-2.5 rounded-lg border text-xs font-mono-code outline-none resize-y"
                          style={{
                            backgroundColor: t.inputBg,
                            borderColor: t.hairline,
                            color: t.inkPrimary,
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}

                {/* Shuffled Blind Cards */}
                {currentSamples.length > 0 && (
                  <div className="pt-4 border-t flex flex-col gap-4" style={{ borderColor: t.hairline }}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-semibold" style={{ color: t.inkPrimary }}>
                        {isRevealed ? "盲评结果已揭晓" : "匿名盲评区（方案名与手记已隐藏）"}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setBlindRevealed((prev) => ({
                            ...prev,
                            [currentBrainId]: !isRevealed,
                          }))
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap"
                        style={{
                          borderColor: t.accent,
                          color: t.accent,
                          backgroundColor: t.accentSoft,
                        }}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {isRevealed ? "重新隐藏方案名" : "揭晓答案"}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-4">
                      {currentSamples.map((sample) => (
                        <div
                          key={sample.blindLabel}
                          className="p-4 rounded-lg border flex flex-col gap-3"
                          style={{
                            borderColor: t.hairline,
                            backgroundColor: t.surfaceSubtle,
                          }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: t.hairline }}>
                            <div className="text-sm font-semibold" style={{ color: t.inkPrimary }}>
                              {sample.blindLabel}
                              {isRevealed && (
                                <span className="ml-2 text-xs font-mono-code" style={{ color: t.accent }}>
                                  → {BRAIN_VARIANT_META[sample.variant].label}
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-mono-code tabular-nums flex items-center gap-2" style={{ color: t.inkMuted }}>
                              <span style={{ color: sample.formatValid ? t.success : t.danger }}>
                                格式：{sample.formatValid ? "通过" : "失败"}
                              </span>
                              <span>·</span>
                              <span style={{ color: sample.leakFree ? t.success : t.danger }}>
                                零泄密：{sample.leakFree ? "通过" : `泄漏(${sample.leakedTerms.join(",")})`}
                              </span>
                              <span>·</span>
                              <span style={{ color: t.inkPrimary }}>均分：{sampleAvg(sample.blindLabel)}</span>
                            </div>
                          </div>

                          {sample.error ? (
                            <p className="text-xs" style={{ color: t.danger }}>
                              解析失败：{sample.error}
                            </p>
                          ) : (
                            <div className="flex flex-col gap-1.5 text-xs leading-relaxed" style={{ color: t.inkSecondary }}>
                              <div>
                                <span style={{ color: t.inkMuted }}>导演定调：</span>
                                <span style={{ color: t.inkPrimary }}>{sample.directorPitch || "（空）"}</span>
                              </div>
                              <div>
                                <span style={{ color: t.inkMuted }}>台前定场：</span>
                                {sample.onstageDirection || "（空）"}
                              </div>
                              <div>
                                <span style={{ color: t.inkMuted }}>切口列表（{sample.sparks.length} 枚）：</span>
                                <ul className="mt-1 space-y-1 pl-4 list-disc">
                                  {sample.sparks.map((sp) => (
                                    <li key={sp.id}>
                                      <span style={{ color: t.inkPrimary }}>{sp.text}</span>
                                      <span style={{ color: t.inkMuted }}>
                                        {" "}
                                        （时机：{sp.trigger || "—"} · 姿态：{sp.stance || "—"}）
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </div>
                          )}

                          {/* 6-Dimension 1-5 Scoring Controls */}
                          <div className="pt-2 border-t grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5" style={{ borderColor: t.hairline }}>
                            {BLIND_DIMENSIONS.map((dim) => {
                              const currentVal = (caseScoreMap[sample.blindLabel] || {})[dim.key] || 0;
                              return (
                                <div key={dim.key} className="flex items-center justify-between gap-2 text-xs">
                                  <span style={{ color: t.inkSecondary }}>{dim.label}</span>
                                  <div className="flex items-center gap-1">
                                    {[1, 2, 3, 4, 5].map((n) => (
                                      <button
                                        key={n}
                                        type="button"
                                        aria-label={`${sample.blindLabel} ${dim.label} ${n}分`}
                                        onClick={() => setSampleDimScore(sample.blindLabel, dim.key, n)}
                                        className="w-6 h-6 rounded text-[11px] font-mono-code tabular-nums transition-colors cursor-pointer"
                                        style={{
                                          backgroundColor:
                                            currentVal === n ? t.accent : t.panelBg,
                                          color:
                                            currentVal === n ? t.accentTextOnSolid : t.inkMuted,
                                        }}
                                      >
                                        {n}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
