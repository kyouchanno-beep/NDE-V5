import React, { useMemo, useState } from "react";
import { Check, Copy, Search, X } from "lucide-react";
import {
  buildLivePromptCatalog,
  computeLineDiff,
  searchAcrossPrompts,
  type D0ScenarioId,
  type PromptEntryId,
  type PromptEntrySnapshot,
} from "../utils/promptInspector";

export interface PromptStudioTheme {
  id: string;
  isLight: boolean;
  outerBg: string;
  panelBg: string;
  surfaceSubtle: string;
  surfaceHover: string;
  hairline: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  accent: string;
  accentSoft: string;
  accentTextOnSolid: string;
  danger: string;
  success: string;
  inputBg: string;
  rawBg: string;
}

interface PromptPreviewStudioProps {
  theme: PromptStudioTheme;
}

type LayerTab = "system" | "user";
type ViewMode = "sections" | "raw" | "diff";
type DiffPairId =
  | "init_vs_tick"
  | "tick_vs_replan"
  | "prod_vs_vnext4"
  | "vnext4_init_vs_tick"
  | "vnext4_tick_vs_replan";

const DIFF_PAIRS: Array<{
  id: DiffPairId;
  label: string;
  leftId: PromptEntryId;
  rightId: PromptEntryId;
}> = [
  { id: "init_vs_tick", label: "V5.3.3 开卷 vs 续脉", leftId: "brain_init", rightId: "brain_tick" },
  { id: "tick_vs_replan", label: "V5.3.3 续脉 vs 中盘打回", leftId: "brain_tick", rightId: "brain_replan" },
  { id: "prod_vs_vnext4", label: "V5.3.3 开卷 vs 开卷打回", leftId: "brain_init", rightId: "brain_init_replan" },
  {
    id: "vnext4_init_vs_tick",
    label: "V5.3.3 vs 实验沙盒",
    leftId: "brain_tick",
    rightId: "exp_vnext4_tick",
  },
  {
    id: "vnext4_tick_vs_replan",
    label: "沙盒 续脉 vs 中盘打回",
    leftId: "exp_vnext4_tick",
    rightId: "exp_vnext4_replan",
  },
];

const BRAIN_DIFF_IDS = new Set<PromptEntryId>([
  "brain_tick",
  "brain_init",
  "brain_init_replan",
  "brain_replan",
  "exp_vnext4_tick",
  "exp_vnext4_init",
  "exp_vnext4_init_replan",
  "exp_vnext4_replan",
]);

const D0_SCENARIOS: Array<{ id: D0ScenarioId; label: string }> = [
  { id: "normal_picks", label: "正常递牌" },
  { id: "with_trace", label: "附带微痕" },
  { id: "decelerate", label: "降速留韵" },
  { id: "keep_blank", label: "高潮让戏" },
  { id: "breathing_dip", label: "连续高压喘息" },
  { id: "explicit_note", label: "玩家显式指令" },
  { id: "directed_beat", label: "圆桌推进节拍" },
  { id: "a02_boundary", label: "硬底账行为边界" },
];

const QUICK_SEARCH_TERMS = ["严禁", "绝不", "切口", "底牌", "微痕", "钉板", "亲密"];

function renderHighlightedText(
  text: string,
  query: string,
  accentSoft: string,
  inkPrimary: string
): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  if (parts.length <= 1) return text;
  return parts.map((part, idx) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark
        key={idx}
        className="rounded-sm px-0.5 font-medium"
        style={{ backgroundColor: accentSoft, color: inkPrimary }}
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export function PromptPreviewStudio({ theme: t }: PromptPreviewStudioProps) {
  const [selectedId, setSelectedId] = useState<PromptEntryId>("brain_tick");
  const [layer, setLayer] = useState<LayerTab>("system");
  const [viewMode, setViewMode] = useState<ViewMode>("sections");
  const [d0Scenario, setD0Scenario] = useState<D0ScenarioId>("normal_picks");
  const [searchQuery, setSearchQuery] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [diffPair, setDiffPair] = useState<DiffPairId>("init_vs_tick");
  const [onlyDiffChanges, setOnlyDiffChanges] = useState(true);

  const catalog = useMemo(() => buildLivePromptCatalog(d0Scenario), [d0Scenario]);
  const activeEntry: PromptEntrySnapshot =
    catalog.find((item) => item.id === selectedId) ?? catalog[0];

  const searchSummary = useMemo(
    () => searchAcrossPrompts(catalog, searchQuery),
    [catalog, searchQuery]
  );
  const searchHitMap = useMemo(() => {
    const map = new Map<PromptEntryId, { systemHits: number; userHits: number; totalHits: number }>();
    for (const row of searchSummary) {
      map.set(row.entryId, row);
    }
    return map;
  }, [searchSummary]);

  const activeText = layer === "system" ? activeEntry.systemPrompt : activeEntry.userPrompt;
  const activeMetrics = layer === "system" ? activeEntry.systemMetrics : activeEntry.userMetrics;
  const activeSections = layer === "system" ? activeEntry.systemSections : activeEntry.userSections;
  const activeHits = searchHitMap.get(activeEntry.id);

  const productionCatalog = useMemo(
    () => catalog.filter((item) => item.group === "production"),
    [catalog]
  );
  const experimentalCatalog = useMemo(
    () => catalog.filter((item) => item.group === "experimental"),
    [catalog]
  );

  const totalProductionChars = useMemo(
    () => productionCatalog.reduce((sum, item) => sum + item.systemMetrics.chars, 0),
    [productionCatalog]
  );

  const diffData = useMemo(() => {
    const pair = DIFF_PAIRS.find((p) => p.id === diffPair) ?? DIFF_PAIRS[0];
    const left = catalog.find((c) => c.id === pair.leftId)!;
    const right = catalog.find((c) => c.id === pair.rightId)!;
    const lines = computeLineDiff(left.systemPrompt, right.systemPrompt);
    const added = lines.filter((l) => l.kind === "added").length;
    const removed = lines.filter((l) => l.kind === "removed").length;
    return {
      leftTitle: left.shortTitle,
      rightTitle: right.shortTitle,
      lines: onlyDiffChanges ? lines.filter((l) => l.kind !== "same") : lines,
      totalLines: lines.length,
      added,
      removed,
    };
  }, [catalog, diffPair, onlyDiffChanges]);

  const handleCopy = async (textToCopy: string, key: string) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(textToCopy);
      } else {
        const ta = document.createElement("textarea");
        ta.value = textToCopy;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur));
      }, 1800);
    } catch {
      setCopiedKey(null);
    }
  };

  const scrollToSection = (sectionId: string) => {
    const el = document.getElementById(`prompt-${sectionId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const isD0 = activeEntry.id === "d0_compass";

  return (
    <div className="flex-1 w-full max-w-[1440px] mx-auto flex flex-col lg:flex-row min-h-0">
      {/* Left Navigation Sidebar (Desktop) + Compact Horizontal Strip (Mobile) */}
      <aside
        aria-label="Prompt 列表"
        className="w-full lg:w-[276px] shrink-0 border-b lg:border-b-0 lg:border-r flex flex-col"
        style={{
          backgroundColor: t.panelBg,
          borderColor: t.hairline,
        }}
      >
        {/* Cross-Prompt Search */}
        <div className="p-4 border-b flex flex-col gap-3" style={{ borderColor: t.hairline }}>
          <div className="relative flex items-center">
            <Search
              className="w-3.5 h-3.5 absolute left-3 pointer-events-none"
              style={{ color: t.inkMuted }}
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="全文检索 Prompt 关键词"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="跨 Prompt 检索（如 严禁 / 切口）"
              className="w-full pl-8 pr-8 py-2 rounded-lg text-xs border outline-none transition-colors"
              style={{
                backgroundColor: t.inputBg,
                borderColor: searchQuery.trim() ? t.accent : t.hairline,
                color: t.inkPrimary,
              }}
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="清除搜索"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 p-1 rounded cursor-pointer transition-opacity hover:opacity-80"
                style={{ color: t.inkMuted }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px]">
            <span style={{ color: t.inkMuted }}>快查</span>
            {QUICK_SEARCH_TERMS.map((term) => {
              const active = searchQuery.trim() === term;
              return (
                <button
                  key={term}
                  type="button"
                  onClick={() => setSearchQuery(active ? "" : term)}
                  className="cursor-pointer transition-colors whitespace-nowrap underline-offset-4 hover:underline"
                  style={{
                    color: active ? t.accent : t.inkSecondary,
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  {term}
                </button>
              );
            })}
          </div>
        </div>

        {/* Prompt Entry List: Production V5.3.2 + Experimental Preview-Only Sandbox */}
        <nav
          aria-label="全部提示词模块"
          className="flex lg:flex-col overflow-x-auto lg:overflow-x-visible lg:overflow-y-auto p-2 lg:p-3 gap-1"
        >
          <div
            className="hidden lg:flex items-center justify-between px-3 pt-0.5 pb-1.5 text-[11px] font-medium tracking-wide"
            style={{ color: t.inkMuted }}
          >
            <span>线上运行版 · V5.3.3</span>
            <span className="font-mono-code tabular-nums">{productionCatalog.length}</span>
          </div>
          {productionCatalog.map((item) => {
            const active = item.id === activeEntry.id;
            const hitInfo = searchHitMap.get(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSelectedId(item.id);
                  if (viewMode === "diff" && !BRAIN_DIFF_IDS.has(item.id)) {
                    setViewMode("sections");
                  }
                }}
                aria-current={active ? "page" : undefined}
                className="text-left px-3 py-2.5 rounded-lg transition-colors cursor-pointer shrink-0 lg:shrink flex flex-col gap-1 min-w-[168px] lg:min-w-0"
                style={{
                  backgroundColor: active ? t.accentSoft : "transparent",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-[13px] font-medium truncate"
                    style={{ color: active ? t.inkPrimary : t.inkSecondary }}
                  >
                    {item.shortTitle}
                  </span>
                  {hitInfo && hitInfo.totalHits > 0 && (
                    <span
                      className="text-[11px] font-mono-code tabular-nums shrink-0 font-medium"
                      style={{ color: t.accent }}
                    >
                      {hitInfo.totalHits} 处
                    </span>
                  )}
                </div>

                <div
                  className="text-[11.5px] font-mono-code tabular-nums flex items-center gap-1.5 whitespace-nowrap"
                  style={{ color: t.inkMuted }}
                >
                  <span>{item.systemMetrics.chars.toLocaleString()} 字</span>
                  <span aria-hidden="true">·</span>
                  <span>~{item.systemMetrics.estTokens.toLocaleString()} tok</span>
                </div>
              </button>
            );
          })}

          {experimentalCatalog.length > 0 && (
            <>
              <div
                className="hidden lg:flex items-center justify-between px-3 pt-4 pb-1.5 mt-2 border-t text-[11px] font-medium tracking-wide"
                style={{ borderColor: t.hairline, color: t.accent }}
              >
                <span>实验草案区 · 仅预览</span>
                <span className="font-mono-code tabular-nums">{experimentalCatalog.length}</span>
              </div>
              {experimentalCatalog.map((item) => {
                const active = item.id === activeEntry.id;
                const hitInfo = searchHitMap.get(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(item.id);
                    }}
                    aria-current={active ? "page" : undefined}
                    className="text-left px-3 py-2.5 rounded-lg transition-colors cursor-pointer shrink-0 lg:shrink flex flex-col gap-1 min-w-[168px] lg:min-w-0"
                    style={{
                      backgroundColor: active ? t.accentSoft : "transparent",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-[13px] font-medium truncate"
                        style={{ color: active ? t.inkPrimary : t.inkSecondary }}
                      >
                        {item.shortTitle}
                      </span>
                      {hitInfo && hitInfo.totalHits > 0 && (
                        <span
                          className="text-[11px] font-mono-code tabular-nums shrink-0 font-medium"
                          style={{ color: t.accent }}
                        >
                          {hitInfo.totalHits} 处
                        </span>
                      )}
                    </div>

                    <div
                      className="text-[11.5px] font-mono-code tabular-nums flex items-center gap-1.5 whitespace-nowrap"
                      style={{ color: t.inkMuted }}
                    >
                      <span>{item.systemMetrics.chars.toLocaleString()} 字</span>
                      <span aria-hidden="true">·</span>
                      <span>~{item.systemMetrics.estTokens.toLocaleString()} tok</span>
                    </div>
                  </button>
                );
              })}
            </>
          )}
        </nav>

        {/* Quiet Sidebar Summary */}
        <div
          className="hidden lg:flex flex-col gap-1.5 p-4 mt-auto border-t text-[11.5px]"
          style={{ borderColor: t.hairline, color: t.inkMuted }}
        >
          <div className="flex items-center justify-between">
            <span>线上运行模板</span>
            <span className="font-mono-code tabular-nums" style={{ color: t.inkSecondary }}>
              {productionCatalog.length} 套 + {experimentalCatalog.length} 草案
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>线上 System 总字</span>
            <span className="font-mono-code tabular-nums" style={{ color: t.inkSecondary }}>
              {totalProductionChars.toLocaleString()} 字
            </span>
          </div>
          <p className="leading-relaxed pt-1">
            线上 {productionCatalog.length} 套直连 <span className="font-mono-code">nde-v5/prompts.ts</span> 与{" "}
            <span className="font-mono-code">firewall.ts</span>；实验沙盒仅存预览工坊，不打入{" "}
            <span className="font-mono-code">NDE-V5.3.3.json</span>。
          </p>
        </div>
      </aside>

      {/* Main Editorial Reading Viewport */}
      <section className="flex-1 min-w-0 flex flex-col">
        {/* Prompt Header & Toolbar */}
        <div
          className="px-5 sm:px-9 py-6 border-b flex flex-col gap-4"
          style={{ borderColor: t.hairline }}
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex flex-col gap-2 min-w-0">
              <div
                className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs"
                style={{ color: t.inkMuted }}
              >
                <span style={{ color: t.accent, fontWeight: 500 }}>{activeEntry.stageLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-code">{activeEntry.sourceFile}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-code">{activeEntry.functionName}</span>
              </div>

              <h1
                className="font-editorial text-[22px] sm:text-[26px] font-medium tracking-[0.02em] leading-snug"
                style={{ color: t.inkPrimary }}
              >
                {activeEntry.title}
              </h1>

              <p className="text-[13px] leading-relaxed max-w-[74ch]" style={{ color: t.inkSecondary }}>
                {activeEntry.roleBoundary}
              </p>

              <div
                className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono-code tabular-nums pt-0.5"
                style={{ color: t.inkMuted }}
              >
                <span>触发：{activeEntry.triggerSummary}</span>
              </div>

              {activeEntry.experimentalNote && (
                <div
                  className="mt-1 px-3 py-2 rounded-lg border text-xs leading-relaxed max-w-[74ch]"
                  style={{
                    backgroundColor: t.accentSoft,
                    borderColor: t.hairline,
                    color: t.inkPrimary,
                  }}
                >
                  {activeEntry.experimentalNote}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleCopy(activeText, `${activeEntry.id}_${layer}`)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                style={{
                  backgroundColor: t.accent,
                  color: t.accentTextOnSolid,
                }}
              >
                {copiedKey === `${activeEntry.id}_${layer}` ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    已复制
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    复制当前原文
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Controls Row: Layer Switch + View Mode Switch + Live Metrics */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-3">
              {/* System vs User Layer Segmented Control */}
              <div
                role="tablist"
                aria-label="Prompt 层级切换"
                className="inline-flex items-center gap-1 p-1 rounded-lg border"
                style={{ backgroundColor: t.surfaceSubtle, borderColor: t.hairline }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={layer === "system"}
                  onClick={() => setLayer("system")}
                  className="px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
                  style={{
                    backgroundColor: layer === "system" ? t.panelBg : "transparent",
                    color: layer === "system" ? t.inkPrimary : t.inkMuted,
                  }}
                >
                  <span>{isD0 ? "注入文本 (@D0)" : "System Prompt"}</span>
                  {searchQuery.trim() && activeHits && activeHits.systemHits > 0 && (
                    <span className="font-mono-code tabular-nums text-[11px]" style={{ color: t.accent }}>
                      {activeHits.systemHits}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={layer === "user"}
                  onClick={() => {
                    setLayer("user");
                    if (viewMode === "diff") setViewMode("sections");
                  }}
                  className="px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
                  style={{
                    backgroundColor: layer === "user" ? t.panelBg : "transparent",
                    color: layer === "user" ? t.inkPrimary : t.inkMuted,
                  }}
                >
                  <span>{isD0 ? "防剧透边界说明" : "User Prompt 样例"}</span>
                  {searchQuery.trim() && activeHits && activeHits.userHits > 0 && (
                    <span className="font-mono-code tabular-nums text-[11px]" style={{ color: t.accent }}>
                      {activeHits.userHits}
                    </span>
                  )}
                </button>
              </div>

              {/* View Mode Segmented Control */}
              <div
                role="tablist"
                aria-label="阅读模式"
                className="inline-flex items-center gap-1 p-1 rounded-lg border"
                style={{ backgroundColor: t.surfaceSubtle, borderColor: t.hairline }}
              >
                {(
                  [
                    ["sections", "分块精读"],
                    ["raw", "纯原文"],
                    ["diff", "版本对比"],
                  ] as Array<[ViewMode, string]>
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={viewMode === mode}
                    onClick={() => {
                      setViewMode(mode);
                      if (mode === "diff") {
                        setLayer("system");
                        if (!BRAIN_DIFF_IDS.has(activeEntry.id)) {
                          setSelectedId("brain_tick");
                        } else if (activeEntry.group === "experimental") {
                          setDiffPair("prod_vs_vnext4");
                        }
                      }
                    }}
                    className="px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    style={{
                      backgroundColor: viewMode === mode ? t.panelBg : "transparent",
                      color: viewMode === mode ? t.inkPrimary : t.inkMuted,
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Quiet Unboxed Inline Metrics */}
            <div
              className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono-code tabular-nums"
              style={{ color: t.inkMuted }}
            >
              <span style={{ color: t.inkPrimary, fontWeight: 500 }}>
                {activeMetrics.chars.toLocaleString()} 字
              </span>
              <span aria-hidden="true">·</span>
              <span>~{activeMetrics.estTokens.toLocaleString()} tok</span>
              <span aria-hidden="true">·</span>
              <span>{activeMetrics.lines} 行</span>
              {searchQuery.trim() && activeHits && (
                <>
                  <span aria-hidden="true">·</span>
                  <span style={{ color: t.accent }}>
                    命中 {layer === "system" ? activeHits.systemHits : activeHits.userHits} 处
                  </span>
                </>
              )}
            </div>
          </div>

          {/* @D0 Interactive Scenario Bar */}
          {isD0 && viewMode !== "diff" && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-xs" style={{ color: t.inkMuted }}>
                模拟场景：
              </span>
              <div
                className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg border"
                style={{ backgroundColor: t.surfaceSubtle, borderColor: t.hairline }}
              >
                {D0_SCENARIOS.map((sc) => {
                  const active = d0Scenario === sc.id;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => setD0Scenario(sc.id)}
                      className="px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      style={{
                        backgroundColor: active ? t.panelBg : "transparent",
                        color: active ? t.inkPrimary : t.inkMuted,
                      }}
                    >
                      {sc.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Reading Canvas Body */}
        <div className="flex-1 px-5 sm:px-9 py-7 overflow-y-auto">
          {viewMode === "sections" && (
            <div className="max-w-[820px] flex flex-col gap-8">
              {/* Structural Weight Overview — Shows exact char share per section */}
              {activeSections.length > 1 && (
                <div className="pb-6 border-b flex flex-col gap-3" style={{ borderColor: t.hairline }}>
                  <div className="flex items-center justify-between text-xs" style={{ color: t.inkMuted }}>
                    <span>结构篇幅分布（点击段落可快速跳转）</span>
                    <span className="font-mono-code tabular-nums">共 {activeSections.length} 段</span>
                  </div>

                  {/* Subtle Proportional Bar */}
                  <div
                    className="w-full h-1.5 rounded-full overflow-hidden flex gap-0.5"
                    style={{ backgroundColor: t.surfaceSubtle }}
                    aria-hidden="true"
                  >
                    {activeSections.map((sec, i) => {
                      const pct = activeMetrics.chars > 0 ? (sec.chars / activeMetrics.chars) * 100 : 0;
                      const barOpacity =
                        sec.kind === "guideline"
                          ? 0.85
                          : sec.kind === "thinking"
                            ? 0.55
                            : sec.kind === "protocol"
                              ? 0.35
                              : 0.22;
                      return (
                        <div
                          key={sec.id}
                          style={{
                            width: `${Math.max(2, pct)}%`,
                            backgroundColor: t.accent,
                            opacity: barOpacity,
                          }}
                          title={`${sec.heading} (${sec.chars} 字)`}
                          data-idx={i}
                        />
                      );
                    })}
                  </div>

                  {/* Clickable Section Jump Index */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 pt-1">
                    {activeSections.map((sec, idx) => {
                      const pct =
                        activeMetrics.chars > 0
                          ? Math.round((sec.chars / activeMetrics.chars) * 100)
                          : 0;
                      return (
                        <button
                          key={sec.id}
                          type="button"
                          onClick={() => scrollToSection(sec.id)}
                          className="flex items-center justify-between gap-3 py-1 text-left text-xs transition-colors cursor-pointer group"
                          style={{ color: t.inkSecondary }}
                        >
                          <span className="truncate group-hover:underline underline-offset-4">
                            {String(idx + 1).padStart(2, "0")}. {sec.heading}
                          </span>
                          <span
                            className="font-mono-code tabular-nums shrink-0 text-[11.5px]"
                            style={{ color: t.inkMuted }}
                          >
                            {sec.chars} 字 ({pct}%)
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Section-by-Section Editorial Prose Blocks */}
              <div className="flex flex-col divide-y" style={{ borderColor: t.hairline }}>
                {activeSections.map((sec, idx) => {
                  const pct =
                    activeMetrics.chars > 0
                      ? Math.round((sec.chars / activeMetrics.chars) * 100)
                      : 0;
                  const paragraphs = (sec.body || sec.rawText)
                    .split("\n")
                    .map((line) => line.trim())
                    .filter(Boolean);

                  return (
                    <article
                      key={sec.id}
                      id={`prompt-${sec.id}`}
                      className="py-6 first:pt-0 flex flex-col gap-3.5"
                      style={{ borderColor: t.hairline }}
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h2
                          className="text-[14.5px] font-semibold tracking-[0.01em]"
                          style={{ color: t.inkPrimary }}
                        >
                          <span
                            className="font-mono-code tabular-nums mr-2 text-xs font-normal"
                            style={{ color: t.accent }}
                          >
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          {sec.heading}
                        </h2>
                        <div
                          className="flex items-center gap-2 text-[11.5px] font-mono-code tabular-nums"
                          style={{ color: t.inkMuted }}
                        >
                          <span>{sec.chars} 字</span>
                          <span aria-hidden="true">·</span>
                          <span>~{sec.estTokens} tok</span>
                          <span aria-hidden="true">·</span>
                          <span>占比 {pct}%</span>
                        </div>
                      </div>

                      <div className="flex flex-col gap-3">
                        {paragraphs.map((para, pIdx) => (
                          <p
                            key={pIdx}
                            className="text-[14.5px] leading-[1.9] tracking-[0.01em] whitespace-pre-wrap break-words"
                            style={{ color: t.inkSecondary }}
                          >
                            {renderHighlightedText(para, searchQuery, t.accentSoft, t.inkPrimary)}
                          </p>
                        ))}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {viewMode === "raw" && (
            <div className="max-w-[980px] flex flex-col gap-3">
              <div className="flex items-center justify-between text-xs" style={{ color: t.inkMuted }}>
                <span>100% 逐字原文（直接发给模型的真实字符串）</span>
                <span className="font-mono-code tabular-nums">
                  {activeMetrics.lines} 行 · {activeMetrics.chars.toLocaleString()} 字
                </span>
              </div>
              <div
                className="rounded-xl border overflow-x-auto"
                style={{ backgroundColor: t.rawBg, borderColor: t.hairline }}
              >
                <div className="p-4 sm:p-5 font-mono-code text-[12.5px] leading-[1.85]">
                  {activeText.split("\n").map((line, i) => (
                    <div key={i} className="grid grid-cols-[36px_minmax(0,1fr)] gap-3">
                      <span
                        className="select-none text-right tabular-nums text-[11px] pt-0.5"
                        style={{ color: t.inkMuted, opacity: 0.65 }}
                      >
                        {i + 1}
                      </span>
                      <span
                        className="whitespace-pre-wrap break-words"
                        style={{ color: t.inkSecondary }}
                      >
                        {line ? (
                          renderHighlightedText(line, searchQuery, t.accentSoft, t.inkPrimary)
                        ) : (
                          "\u00A0"
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {viewMode === "diff" && (
            <div className="max-w-[980px] flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg border"
                    style={{ backgroundColor: t.surfaceSubtle, borderColor: t.hairline }}
                  >
                    {DIFF_PAIRS.map((pair) => (
                      <button
                        key={pair.id}
                        type="button"
                        onClick={() => setDiffPair(pair.id)}
                        className="px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                        style={{
                          backgroundColor: diffPair === pair.id ? t.panelBg : "transparent",
                          color: diffPair === pair.id ? t.inkPrimary : t.inkMuted,
                        }}
                      >
                        {pair.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setOnlyDiffChanges((v) => !v)}
                    className="px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                    style={{
                      backgroundColor: onlyDiffChanges ? t.accentSoft : "transparent",
                      borderColor: onlyDiffChanges ? t.accent : t.hairline,
                      color: onlyDiffChanges ? t.inkPrimary : t.inkMuted,
                    }}
                  >
                    {onlyDiffChanges ? "仅看差异行" : "显示全部行"}
                  </button>
                </div>

                <div
                  className="flex items-center gap-2.5 text-xs font-mono-code tabular-nums"
                  style={{ color: t.inkMuted }}
                >
                  <span>
                    {diffData.leftTitle} → {diffData.rightTitle}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span style={{ color: t.danger }}>−{diffData.removed} 行</span>
                  <span style={{ color: t.success }}>+{diffData.added} 行</span>
                </div>
              </div>

              <div
                className="rounded-xl border overflow-x-auto"
                style={{ backgroundColor: t.rawBg, borderColor: t.hairline }}
              >
                <div className="p-4 sm:p-5 font-mono-code text-[12.5px] leading-[1.85] flex flex-col gap-1">
                  {diffData.lines.map((row, idx) => {
                    const rowBg =
                      row.kind === "added"
                        ? t.isLight
                          ? "rgba(47, 107, 72, 0.08)"
                          : "rgba(134, 184, 168, 0.1)"
                        : row.kind === "removed"
                          ? t.isLight
                            ? "rgba(185, 56, 41, 0.07)"
                            : "rgba(217, 122, 118, 0.1)"
                          : "transparent";
                    const marker = row.kind === "added" ? "+" : row.kind === "removed" ? "−" : " ";
                    const markerColor =
                      row.kind === "added"
                        ? t.success
                        : row.kind === "removed"
                          ? t.danger
                          : t.inkMuted;

                    return (
                      <div
                        key={idx}
                        className="grid grid-cols-[20px_minmax(0,1fr)] gap-2 px-2 py-0.5 rounded"
                        style={{ backgroundColor: rowBg }}
                      >
                        <span
                          className="select-none font-semibold text-center"
                          style={{ color: markerColor }}
                        >
                          {marker}
                        </span>
                        <span
                          className="whitespace-pre-wrap break-words"
                          style={{
                            color: row.kind === "same" ? t.inkMuted : t.inkPrimary,
                          }}
                        >
                          {row.text || "\u00A0"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
