import React, { useMemo, useState } from "react";
import { Check, Copy, Play, Search, X } from "lucide-react";
import type { PromptStudioTheme } from "../PromptPreviewStudio";
import {
  buildDemoSyncSampleJson,
  gradePastedSyncJson,
  type BrowserLoadCaseView,
  type BrowserSyncCaseView,
  type ManualSyncGradeResult,
} from "../../utils/evalBrowserEngine";
import { runLiveEvalViaServer } from "../../utils/evalServerClient";
import type { SyncSemanticExpectation } from "../../../eval/types";

interface EvalSyncAndLoadPanelProps {
  theme: PromptStudioTheme;
  mode: "sync" | "load";
  syncCases: BrowserSyncCaseView[];
  loadCases: BrowserLoadCaseView[];
  manualGrades: Record<string, ManualSyncGradeResult>;
  onSaveGrade: (caseId: string, result: ManualSyncGradeResult) => void;
}

export function EvalSyncAndLoadPanel({
  theme: t,
  mode,
  syncCases,
  loadCases,
  manualGrades,
  onSaveGrade,
}: EvalSyncAndLoadPanelProps) {
  const [search, setSearch] = useState("");
  const [moduleFilter, setModuleFilter] = useState("all");
  const [selectedId, setSelectedId] = useState<string>(
    mode === "sync" ? syncCases[0]?.evalCase.id || "SYNC-P01A" : loadCases[0]?.evalCase.id || "LOAD-A"
  );
  const [promptTab, setPromptTab] = useState<"user" | "system" | "grader">("user");
  const [pastedByCase, setPastedByCase] = useState<Record<string, string>>({});
  const [copiedTag, setCopiedTag] = useState<string | null>(null);
  const [liveRunning, setLiveRunning] = useState(false);
  const [liveNotice, setLiveNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const modules = useMemo(() => {
    const set = new Set<string>();
    syncCases.forEach((c) => set.add(c.evalCase.module));
    return ["all", ...Array.from(set)];
  }, [syncCases]);

  const filteredSync = useMemo(() => {
    const q = search.trim().toLowerCase();
    return syncCases.filter((item) => {
      if (moduleFilter !== "all" && item.evalCase.module !== moduleFilter) return false;
      if (!q) return true;
      return (
        item.evalCase.id.toLowerCase().includes(q) ||
        item.evalCase.title.toLowerCase().includes(q) ||
        item.evalCase.module.toLowerCase().includes(q) ||
        item.evalCase.pairId.toLowerCase().includes(q)
      );
    });
  }, [syncCases, moduleFilter, search]);

  const activeSync =
    filteredSync.find((x) => x.evalCase.id === selectedId) || filteredSync[0] || syncCases[0];
  const activeLoad =
    loadCases.find((x) => x.evalCase.id === selectedId) || loadCases[0];

  const currentItem = mode === "sync" ? activeSync : activeLoad;
  const currentId = currentItem?.evalCase.id || "";
  const currentExpected: SyncSemanticExpectation | null = currentItem
    ? currentItem.evalCase.expected
    : null;

  // Counterpart pair in Sync mode
  const pairMate = useMemo(() => {
    if (mode !== "sync" || !activeSync) return null;
    return (
      syncCases.find(
        (x) =>
          x.evalCase.pairId === activeSync.evalCase.pairId &&
          x.evalCase.id !== activeSync.evalCase.id
      ) || null
    );
  }, [mode, activeSync, syncCases]);

  const copyText = async (tag: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTag(tag);
      window.setTimeout(() => setCopiedTag((c) => (c === tag ? null : c)), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const pastedText = pastedByCase[currentId] || "";
  const currentGrade = manualGrades[currentId] || null;

  const handleGrade = (overrideText?: string) => {
    if (!currentExpected || !currentId) return;
    const targetText = overrideText !== undefined ? overrideText : pastedText;
    const res = gradePastedSyncJson(targetText, currentExpected);
    onSaveGrade(currentId, res);
  };

  const handleRunLiveSync = async () => {
    if (!currentItem || !currentExpected || !currentId || liveRunning) return;
    setLiveRunning(true);
    setLiveNotice(null);
    setPromptTab("grader");
    try {
      const resp = await runLiveEvalViaServer({
        provider: "deepseek",
        systemPrompt: currentItem.systemPrompt,
        userPrompt: currentItem.userPrompt,
        expectJson: true,
      });
      if (!resp.ok) {
        setLiveNotice({
          ok: false,
          text: resp.error || "服务端 DeepSeek 调用失败。",
        });
        return;
      }
      const raw = resp.rawText || "";
      setPastedByCase((prev) => ({ ...prev, [currentId]: raw }));
      handleGrade(raw);
      setLiveNotice({
        ok: true,
        text: `服务端 DeepSeek (${resp.model}) 实测完成，耗时 ${resp.durationMs ?? 0}ms，已自动判卷。`,
      });
    } finally {
      setLiveRunning(false);
    }
  };

  const maxLoadSys = Math.max(...loadCases.map((x) => x.systemChars), 1);

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)]">
      {/* Left Case List / Load Curve */}
      <aside
        className="border-b lg:border-b-0 lg:border-r flex flex-col min-h-0"
        style={{ borderColor: t.hairline }}
      >
        {mode === "sync" ? (
          <>
            <div className="p-3 border-b flex flex-col gap-2" style={{ borderColor: t.hairline }}>
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
                  style={{ color: t.inkMuted }}
                />
                <input
                  type="text"
                  aria-label="搜索 Sync 评测用例"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索编号、对照组或关键词…"
                  className="w-full pl-8 pr-7 py-1.5 text-xs rounded-md border outline-none"
                  style={{
                    backgroundColor: t.inputBg,
                    borderColor: t.hairline,
                    color: t.inkPrimary,
                  }}
                />
                {search && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setSearch("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                    style={{ color: t.inkMuted }}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="sync-module-select" className="text-[11.5px] shrink-0" style={{ color: t.inkMuted }}>
                  模块
                </label>
                <select
                  id="sync-module-select"
                  value={moduleFilter}
                  onChange={(e) => setModuleFilter(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-1 text-xs rounded-md border outline-none"
                  style={{
                    backgroundColor: t.inputBg,
                    borderColor: t.hairline,
                    color: t.inkPrimary,
                  }}
                >
                  {modules.map((m) => (
                    <option key={m} value={m}>
                      {m === "all" ? `全部模块 (${syncCases.length})` : m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: t.hairline }}>
              {filteredSync.length === 0 ? (
                <div className="p-5 text-xs" style={{ color: t.inkMuted }}>
                  没有匹配的 Sync 用例。
                </div>
              ) : (
                filteredSync.map((item) => {
                  const id = item.evalCase.id;
                  const active = currentId === id;
                  const g = manualGrades[id];
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSelectedId(id)}
                      className="w-full text-left px-4 py-2.5 transition-colors cursor-pointer block"
                      style={{
                        backgroundColor: active ? t.surfaceHover : "transparent",
                        borderColor: t.hairline,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono-code tabular-nums">
                        <span className="min-w-0 truncate" style={{ color: active ? t.accent : t.inkMuted }}>
                          {id} · {item.evalCase.pairId}
                          {item.evalCase.isHoldout ? " · Holdout" : ""}
                        </span>
                        <span className="shrink-0 whitespace-nowrap" style={{ color: t.inkMuted }}>
                          {g
                            ? g.semanticPassed
                              ? "已判·通过"
                              : g.formatValid
                                ? "已判·语义错"
                                : "已判·格式错"
                            : `${item.systemChars}c / ${item.jsonTopLevelFieldCount}f`}
                        </span>
                      </div>
                      <div
                        className="mt-0.5 text-[12.5px] font-medium leading-snug"
                        style={{ color: active ? t.inkPrimary : t.inkSecondary }}
                      >
                        {item.evalCase.title}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: t.hairline }}>
            <div className="px-4 py-3 text-xs" style={{ color: t.inkMuted }}>
              同一核心判断（玩家明确退出），观察 A→F 负载上升及 3 项注意力干扰探针下的 Prompt 与字段膨胀。
            </div>
            {loadCases.map((item) => {
              const id = item.evalCase.id;
              const active = currentId === id;
              const ratio = Math.round((item.systemChars / maxLoadSys) * 100);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSelectedId(id)}
                  className="w-full text-left px-4 py-3 transition-colors cursor-pointer block"
                  style={{
                    backgroundColor: active ? t.surfaceHover : "transparent",
                    borderColor: t.hairline,
                  }}
                >
                  <div className="flex items-center justify-between gap-2 text-[11.5px] font-mono-code tabular-nums">
                    <span
                      className="min-w-0 truncate"
                      style={{ color: active ? t.accent : t.inkPrimary, fontWeight: 500 }}
                    >
                      {id} · {item.evalCase.tierLabel}
                    </span>
                    <span className="shrink-0 whitespace-nowrap" style={{ color: t.inkMuted }}>
                      {item.systemChars}c · {item.jsonTopLevelFieldCount} 字段
                    </span>
                  </div>
                  <div className="mt-1 text-xs truncate" style={{ color: t.inkSecondary }}>
                    {item.evalCase.title}
                  </div>
                  <div
                    className="mt-2 h-1.5 w-full rounded-sm overflow-hidden"
                    style={{ backgroundColor: t.surfaceSubtle }}
                  >
                    <div
                      className="h-full"
                      style={{
                        width: `${ratio}%`,
                        backgroundColor: active ? t.accent : t.inkMuted,
                        opacity: active ? 1 : 0.45,
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </aside>

      {/* Right Detail & Grader */}
      <section className="p-5 sm:p-6 overflow-y-auto flex flex-col gap-5 min-w-0">
        {currentItem && currentExpected && (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b" style={{ borderColor: t.hairline }}>
              <div className="flex flex-col gap-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono-code tabular-nums" style={{ color: t.inkMuted }}>
                  <span>{currentId}</span>
                  <span aria-hidden="true">·</span>
                  <span>{currentItem.evalCase.module}</span>
                  <span aria-hidden="true">·</span>
                  <span>sys {currentItem.systemChars} 字</span>
                  <span aria-hidden="true">·</span>
                  <span>user {currentItem.userChars} 字</span>
                  <span aria-hidden="true">·</span>
                  <span>JSON 顶层 {currentItem.jsonTopLevelFieldCount} 字段</span>
                </div>
                <h2 className="text-lg font-semibold leading-snug" style={{ color: t.inkPrimary }}>
                  {currentItem.evalCase.title}
                </h2>
                <p className="text-[13px] leading-relaxed" style={{ color: t.inkSecondary }}>
                  判定依据：{currentExpected.rationale}
                </p>
              </div>

              {pairMate && (
                <button
                  type="button"
                  onClick={() => setSelectedId(pairMate.evalCase.id)}
                  className="px-3 py-1.5 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  style={{
                    borderColor: t.hairline,
                    backgroundColor: t.surfaceSubtle,
                    color: t.accent,
                  }}
                >
                  切到对照组 {pairMate.evalCase.id}
                </button>
              )}
            </div>

            {/* Sub-tabs: User Prompt / System Prompt / Interactive Grader */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                className="flex items-center gap-1 p-0.5 rounded-md border"
                style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
              >
                {(
                  [
                    ["user", "User Prompt（含快照正文）"],
                    ["system", "System Prompt（契约）"],
                    ["grader", "手动粘贴 JSON 判卷"],
                  ] as const
                ).map(([tabId, label]) => {
                  const active = promptTab === tabId;
                  return (
                    <button
                      key={tabId}
                      type="button"
                      onClick={() => setPromptTab(tabId)}
                      className="px-3 py-1.5 text-xs rounded transition-colors cursor-pointer whitespace-nowrap"
                      style={{
                        backgroundColor: active ? t.panelBg : "transparent",
                        color: active ? t.inkPrimary : t.inkMuted,
                        fontWeight: active ? 500 : 400,
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={liveRunning}
                  onClick={handleRunLiveSync}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                  style={{
                    backgroundColor: t.accent,
                    color: t.accentTextOnSolid,
                  }}
                >
                  <Play className="w-3.5 h-3.5" />
                  {liveRunning ? "DeepSeek 调用中…" : "服务端 DeepSeek 实测并判卷"}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      "both",
                      `=== SYSTEM PROMPT ===\n${currentItem.systemPrompt}\n\n=== USER PROMPT ===\n${currentItem.userPrompt}`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap"
                  style={{
                    borderColor: t.hairline,
                    color: t.inkSecondary,
                    backgroundColor: t.surfaceSubtle,
                  }}
                >
                  {copiedTag === "both" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedTag === "both" ? "已复制完整提示词" : "复制完整 Prompt 去模型实测"}
                </button>
              </div>
            </div>

            {liveNotice && (
              <div
                className="px-3.5 py-2.5 rounded-md border text-xs leading-relaxed"
                style={{
                  borderColor: liveNotice.ok ? t.hairline : t.danger,
                  backgroundColor: t.surfaceSubtle,
                  color: liveNotice.ok ? t.success : t.danger,
                }}
              >
                {liveNotice.text}
              </div>
            )}

            {promptTab === "user" && (
              <pre
                className="p-4 rounded-lg border text-xs leading-relaxed font-mono-code whitespace-pre-wrap break-words overflow-x-auto"
                style={{
                  backgroundColor: t.rawBg,
                  borderColor: t.hairline,
                  color: t.inkSecondary,
                }}
              >
                {currentItem.userPrompt}
              </pre>
            )}

            {promptTab === "system" && (
              <pre
                className="p-4 rounded-lg border text-xs leading-relaxed font-mono-code whitespace-pre-wrap break-words overflow-x-auto"
                style={{
                  backgroundColor: t.rawBg,
                  borderColor: t.hairline,
                  color: t.inkSecondary,
                }}
              >
                {currentItem.systemPrompt}
              </pre>
            )}

            {promptTab === "grader" && (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs" style={{ color: t.inkSecondary }}>
                    将任意模型（如 DS V4.1 Flash）返回的 Sync JSON 粘贴至下方，系统将用真实生产校验器分开判定格式与语义：
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const demo = buildDemoSyncSampleJson(currentExpected, "pass");
                        setPastedByCase((prev) => ({ ...prev, [currentId]: demo }));
                        handleGrade(demo);
                      }}
                      className="px-2.5 py-1 text-xs rounded-md border cursor-pointer whitespace-nowrap"
                      style={{
                        borderColor: t.hairline,
                        color: t.inkSecondary,
                        backgroundColor: t.surfaceSubtle,
                      }}
                    >
                      载入通过样例
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const demo = buildDemoSyncSampleJson(currentExpected, "semantic_fail");
                        setPastedByCase((prev) => ({ ...prev, [currentId]: demo }));
                        handleGrade(demo);
                      }}
                      className="px-2.5 py-1 text-xs rounded-md border cursor-pointer whitespace-nowrap"
                      style={{
                        borderColor: t.hairline,
                        color: t.inkSecondary,
                        backgroundColor: t.surfaceSubtle,
                      }}
                    >
                      载入反例测试（格式对但语义错）
                    </button>
                  </div>
                </div>

                <textarea
                  aria-label="粘贴模型返回的 Sync JSON"
                  rows={9}
                  value={pastedText}
                  onChange={(e) =>
                    setPastedByCase((prev) => ({ ...prev, [currentId]: e.target.value }))
                  }
                  placeholder='粘贴模型输出的 JSON（支持直接贴 ```json 代码块），然后点击「立即判卷」…'
                  className="w-full p-3.5 rounded-lg border text-xs font-mono-code leading-relaxed outline-none resize-y"
                  style={{
                    backgroundColor: t.inputBg,
                    borderColor: t.hairline,
                    color: t.inkPrimary,
                  }}
                />

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleGrade()}
                    className="px-4 py-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
                    style={{
                      backgroundColor: t.accent,
                      color: t.accentTextOnSolid,
                    }}
                  >
                    立即判卷
                  </button>
                  {pastedText && (
                    <button
                      type="button"
                      onClick={() =>
                        setPastedByCase((prev) => ({ ...prev, [currentId]: "" }))
                      }
                      className="px-3 py-2 text-xs rounded-md border cursor-pointer whitespace-nowrap"
                      style={{ borderColor: t.hairline, color: t.inkMuted }}
                    >
                      清空输入
                    </button>
                  )}
                </div>

                {currentGrade && (
                  <div
                    className="pt-4 border-t flex flex-col gap-3"
                    style={{ borderColor: t.hairline }}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="pb-2 border-b" style={{ borderColor: t.hairline }}>
                        <div className="text-xs" style={{ color: t.inkMuted }}>
                          格式有效性（Format Validity）
                        </div>
                        <div
                          className="text-sm font-semibold mt-1"
                          style={{
                            color: currentGrade.formatValid ? t.success : t.danger,
                          }}
                        >
                          {currentGrade.formatValid
                            ? "通过（合法 JSON 且通过生产校验）"
                            : `未通过：${currentGrade.formatReason || "结构不合法"}`}
                        </div>
                      </div>
                      <div className="pb-2 border-b" style={{ borderColor: t.hairline }}>
                        <div className="text-xs" style={{ color: t.inkMuted }}>
                          语义准确性（Semantic Accuracy）
                        </div>
                        <div
                          className="text-sm font-semibold mt-1"
                          style={{
                            color: currentGrade.semanticPassed ? t.success : t.danger,
                          }}
                        >
                          {currentGrade.formatValid
                            ? currentGrade.semanticPassed
                              ? "通过（全部反事实语义断言命中）"
                              : "未通过（存在关键语义误判）"
                            : "因格式未通过而跳过语义计分"}
                        </div>
                      </div>
                    </div>

                    {currentGrade.semanticChecks.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr
                              className="border-b"
                              style={{ borderColor: t.hairline, color: t.inkMuted }}
                            >
                              <th className="py-2 pr-3 font-medium">校验字段</th>
                              <th className="py-2 pr-3 font-medium">期望语义</th>
                              <th className="py-2 pr-3 font-medium">模型输出</th>
                              <th className="py-2 font-medium text-right">结果</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y" style={{ borderColor: t.hairline }}>
                            {currentGrade.semanticChecks.map((chk) => (
                              <tr key={chk.name} style={{ borderColor: t.hairline }}>
                                <td className="py-2 pr-3 font-mono-code" style={{ color: t.inkPrimary }}>
                                  {chk.name}
                                </td>
                                <td className="py-2 pr-3 font-mono-code" style={{ color: t.inkSecondary }}>
                                  {chk.expected}
                                </td>
                                <td className="py-2 pr-3 font-mono-code" style={{ color: t.inkSecondary }}>
                                  {chk.actual}
                                </td>
                                <td
                                  className="py-2 text-right font-medium"
                                  style={{ color: chk.passed ? t.success : t.danger }}
                                >
                                  {chk.passed ? "通过" : "误判"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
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
