import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Eye, RefreshCw } from "lucide-react";
import {
  DRAFT_CONTEXT_SAMPLES,
  type SegmentKey,
  type TokenScenarioId,
  analyzeContextBudget,
  formatTokenCount,
} from "../utils/tokenBudget";
import { buildReadContentPreview, type RawChatMessage } from "../../nde-v5/harvester";

const DEMO_PREVIEW_CHAT: RawChatMessage[] = [
  {
    is_user: true,
    mes: "我接过那盏热茶，指腹无意摩挲到杯沿缺口，抬头看向沈知微。",
  },
  {
    is_user: false,
    mes: [
      "<rainchain>思考：先用细节稳住雨夜气氛，不提前剧透盐引真相。</rainchain>",
      "<game>",
      "她把茶放到了桌面上，转身轻轻推开了那扇窗。檐外细雨斜打在青石板上，带来一阵微凉的茶香与潮气。",
      "</game>",
      "<selection>1. 顺着缺口问起旧年茶具来历\n2. 沉默喝茶，观察她袖口是否沾了新灰</selection>",
    ].join("\n"),
  },
  {
    is_user: false,
    mes: [
      "窗外更鼓轻响，她垂眸拨了拨灯芯，语声平缓得像在聊寻常天气。",
      "<status>好感: 62 | 警惕: 41 | 场景: 青霜茶庄二楼</status>",
      "<selection>继续追问库房印泥匣</selection>",
    ].join("\n"),
  },
];

export interface MeterThemeTokens {
  isLight: boolean;
  panelBg: string;
  surfaceSubtle: string;
  surfaceHover: string;
  hairline: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  accent: string;
  accentSoft: string;
  danger: string;
  success: string;
}

interface TokenBudgetMeterProps {
  budgetTokens: number;
  theme: MeterThemeTokens;
  isMobile?: boolean;
  onQuickApplyBudget?: (tokens: number) => void;
}

const SEGMENT_PALETTE_DARK: Record<SegmentKey, string> = {
  worldbook: "", // dynamically bound to theme.accent
  story: "#6F8CA6",
  memory: "#7DA48E",
  charCard: "#B89572",
  framework: "rgba(240, 240, 244, 0.30)",
};

const SEGMENT_PALETTE_LIGHT: Record<SegmentKey, string> = {
  worldbook: "", // dynamically bound to theme.accent
  story: "#4E6A82",
  memory: "#47735D",
  charCard: "#9B7349",
  framework: "rgba(28, 25, 23, 0.28)",
};

function getSegmentColor(key: SegmentKey, theme: MeterThemeTokens): string {
  if (key === "worldbook") return theme.accent;
  return theme.isLight ? SEGMENT_PALETTE_LIGHT[key] : SEGMENT_PALETTE_DARK[key];
}

export const TokenBudgetMeter: React.FC<TokenBudgetMeterProps> = ({
  budgetTokens,
  theme: t,
  isMobile = false,
  onQuickApplyBudget,
}) => {
  const [scenario, setScenario] = useState<TokenScenarioId>("normal");
  const [hoveredKey, setHoveredKey] = useState<SegmentKey | null>(null);
  const [pinnedKey, setPinnedKey] = useState<SegmentKey | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewTab, setPreviewTab] = useState<"turns" | "worldbook" | "memory">("turns");
  const [expandedFloor, setExpandedFloor] = useState<number>(2);
  const [floorModes, setFloorModes] = useState<Record<number, "read" | "raw">>({});
  const [stripSelection, setStripSelection] = useState(false);

  const previewTurns = useMemo(
    () =>
      previewOpen
        ? buildReadContentPreview(DEMO_PREVIEW_CHAT, {
            customStripTags: stripSelection ? ["selection"] : [],
            contextTokenBudget: budgetTokens,
            maxTurns: 6,
          })
        : [],
    [previewOpen, stripSelection, budgetTokens]
  );

  const sample = DRAFT_CONTEXT_SAMPLES[scenario];
  const analysis = analyzeContextBudget(budgetTokens, sample);
  const activeKey = hoveredKey ?? pinnedKey;
  const activeSeg = activeKey
    ? analysis.segments.find((s) => s.key === activeKey) ?? null
    : null;

  const trackBg = t.isLight
    ? "rgba(28, 25, 23, 0.08)"
    : "rgba(255, 255, 255, 0.07)";

  const triggerMeasure = () => {
    setMeasuring(true);
    window.setTimeout(() => {
      if (scenario === "empty") {
        setScenario("normal");
      }
      setMeasuring(false);
    }, 180);
  };

  const suggestedUpgrade =
    budgetTokens < 100_000 ? 100_000 : budgetTokens < 200_000 ? 200_000 : null;

  return (
    <div
      className="mt-3 rounded-xl border px-3.5 py-3 transition-colors duration-150"
      style={{
        backgroundColor: t.surfaceSubtle,
        borderColor: t.hairline,
      }}
      data-testid="token-budget-meter"
    >
      {/* Top summary + subtle scenario switcher & re-measure */}
      <div
        className={`flex ${
          isMobile ? "flex-col gap-2" : "items-center justify-between gap-3"
        }`}
      >
        <div className="flex items-baseline gap-2 flex-wrap min-w-0">
          {analysis.status === "empty" ? (
            <span className="text-[11.5px] font-medium" style={{ color: t.inkSecondary }}>
              尚未测算当前对话占用
            </span>
          ) : (
            <>
              <span className="text-[11.5px]" style={{ color: t.inkMuted }}>
                预计占用
              </span>
              <span
                className="text-[12.5px] font-mono tabular-nums font-medium"
                style={{ color: t.inkPrimary }}
              >
                ~{formatTokenCount(analysis.usedTokens)}
              </span>
              <span
                className="text-[11px] font-mono tabular-nums"
                style={{ color: t.inkMuted }}
              >
                / {formatTokenCount(analysis.budgetTokens)}
              </span>
              <span aria-hidden="true" style={{ color: t.hairline }}>
                ·
              </span>
              <span
                className="text-[11px] font-mono tabular-nums font-medium"
                style={{
                  color:
                    analysis.status === "overflow"
                      ? t.danger
                      : analysis.status === "tight"
                        ? t.accent
                        : t.inkSecondary,
                }}
              >
                {analysis.usagePct}%
                {analysis.status === "overflow"
                  ? " · 有截断"
                  : analysis.status === "tight"
                    ? " · 偏满"
                    : ""}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            className="flex items-center gap-0.5 p-0.5 rounded-md border"
            style={{
              backgroundColor: t.panelBg,
              borderColor: t.hairline,
            }}
            role="group"
            aria-label="草案场景切换"
          >
            {(
              [
                ["normal", "常规"],
                ["heavy", "厚卡"],
                ["empty", "未测"],
              ] as [TokenScenarioId, string][]
            ).map(([id, label]) => {
              const isCurrent = scenario === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setScenario(id);
                    setPinnedKey(null);
                  }}
                  className="px-2 py-0.5 rounded text-[10.5px] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
                  style={{
                    backgroundColor: isCurrent ? t.surfaceHover : "transparent",
                    color: isCurrent ? t.inkPrimary : t.inkMuted,
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={triggerMeasure}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            style={{
              backgroundColor: "transparent",
              borderColor: t.hairline,
              color: t.inkSecondary,
            }}
            aria-label={analysis.status === "empty" ? "测算当前对话" : "重新测算占用"}
          >
            <RefreshCw
              className={`w-3 h-3 ${measuring ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>{analysis.status === "empty" ? "测算当前对话" : "重测"}</span>
          </button>
        </div>
      </div>

      {/* Segmented occupancy track */}
      <div
        className="mt-2.5 h-[8px] w-full rounded-full overflow-hidden flex items-stretch gap-[2px]"
        style={{ backgroundColor: trackBg }}
        role="img"
        aria-label={
          analysis.status === "empty"
            ? "尚未测算上下文占用"
            : `上下文预计占用 ${analysis.usagePct}%，约 ${formatTokenCount(analysis.usedTokens)} / ${formatTokenCount(analysis.budgetTokens)}`
        }
      >
        {analysis.segments.map((seg) => {
          const widthPct = Math.max(seg.shareOfBudgetPct, 1.2);
          const dimmed = activeKey !== null && activeKey !== seg.key;
          return (
            <button
              key={seg.key}
              type="button"
              onMouseEnter={() => setHoveredKey(seg.key)}
              onMouseLeave={() => setHoveredKey(null)}
              onFocus={() => setHoveredKey(seg.key)}
              onBlur={() => setHoveredKey(null)}
              onClick={() =>
                setPinnedKey((cur) => (cur === seg.key ? null : seg.key))
              }
              style={{
                width: `${widthPct}%`,
                backgroundColor: getSegmentColor(seg.key, t),
                opacity: dimmed ? 0.28 : 1,
              }}
              className="h-full border-0 p-0 transition-opacity duration-150 cursor-pointer first:rounded-l-full last:rounded-r-full focus-visible:outline-none"
              aria-label={`${seg.label} 约 ${formatTokenCount(seg.tokens)} tokens`}
              title={`${seg.label} · 约 ${formatTokenCount(seg.tokens)} (${seg.detail})`}
            />
          );
        })}
      </div>

      {/* Legend or empty-state guidance */}
      {analysis.status === "empty" ? (
        <div
          className="mt-2.5 text-[11px] leading-relaxed"
          style={{ color: t.inkMuted }}
        >
          总编剧首次推演后会自动记录实测分项；点右上角「测算当前对话」可按当前世界书与正文立即估算，零写入、不消耗 API。
        </div>
      ) : (
        <>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
            {analysis.segments.map((seg) => {
              const isSelected = activeKey === seg.key;
              const dimmed = activeKey !== null && !isSelected;
              return (
                <button
                  key={seg.key}
                  type="button"
                  onMouseEnter={() => setHoveredKey(seg.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={() =>
                    setPinnedKey((cur) => (cur === seg.key ? null : seg.key))
                  }
                  className="inline-flex items-center gap-1.5 text-[11px] bg-transparent border-0 p-0 transition-opacity duration-150 cursor-pointer whitespace-nowrap"
                  style={{ opacity: dimmed ? 0.42 : 1 }}
                >
                  <span
                    className="w-2 h-2 rounded-[2px] shrink-0"
                    style={{ backgroundColor: getSegmentColor(seg.key, t) }}
                    aria-hidden="true"
                  />
                  <span
                    style={{
                      color: isSelected ? t.inkPrimary : t.inkSecondary,
                    }}
                  >
                    {seg.label}
                  </span>
                  <span
                    className="font-mono tabular-nums"
                    style={{ color: t.inkMuted }}
                  >
                    {formatTokenCount(seg.tokens)}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Detail / Advisory single-line footer */}
          <div
            className="mt-2 pt-2 border-t flex items-center justify-between gap-2 flex-wrap text-[11px] leading-relaxed"
            style={{ borderColor: t.hairline }}
          >
            {activeSeg ? (
              <div className="min-w-0" style={{ color: t.inkSecondary }}>
                <span className="font-medium" style={{ color: t.inkPrimary }}>
                  {activeSeg.label}
                </span>
                <span className="mx-1.5" style={{ color: t.inkMuted }}>
                  ·
                </span>
                <span className="font-mono tabular-nums">
                  约 {formatTokenCount(activeSeg.tokens)}（占预算{" "}
                  {Math.max(1, Math.round(activeSeg.shareOfBudgetPct))}%）
                </span>
                <span className="mx-1.5" style={{ color: t.inkMuted }}>
                  ·
                </span>
                <span style={{ color: t.inkMuted }}>{activeSeg.detail}</span>
              </div>
            ) : analysis.advisoryText ? (
              <>
                <div
                  className="min-w-0"
                  style={{
                    color:
                      analysis.status === "overflow" ? t.danger : t.accent,
                  }}
                >
                  <span className="font-medium">
                    {analysis.status === "overflow" ? "触及上限：" : "余量提醒："}
                  </span>
                  {analysis.advisoryText}
                </div>
                {analysis.status === "overflow" &&
                  suggestedUpgrade &&
                  onQuickApplyBudget && (
                    <button
                      type="button"
                      onClick={() => onQuickApplyBudget(suggestedUpgrade)}
                      className="text-[11px] font-medium underline underline-offset-4 bg-transparent border-0 p-0 whitespace-nowrap shrink-0 cursor-pointer"
                      style={{ color: t.inkPrimary }}
                    >
                      切到 {formatTokenCount(suggestedUpgrade)}
                    </button>
                  )}
              </>
            ) : (
              <div className="min-w-0" style={{ color: t.inkMuted }}>
                基于 F{sample.measuredAtFloor} 最近收割估算（约 1.45 字 ≈ 1 tok）· 世界书余量会自动流回近轮正文
              </div>
            )}
          </div>
        </>
      )}

      {/* Collapsible '查看 NDE 读取的内容' preview drawer */}
      <div
        className="mt-2.5 pt-2 border-t border-dashed"
        style={{ borderColor: t.hairline }}
      >
        <button
          type="button"
          onClick={() => setPreviewOpen((v) => !v)}
          aria-expanded={previewOpen}
          className="w-full flex items-center justify-between gap-2 py-0.5 text-[11.5px] font-medium bg-transparent border-0 cursor-pointer"
          style={{ color: t.inkSecondary }}
        >
          <span className="flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5 opacity-80" />
            <span>查看 NDE 读取的内容</span>
          </span>
          <span className="flex items-center gap-1 text-[11px]" style={{ color: t.inkMuted }}>
            <span>{previewOpen ? "收起" : "展开"}</span>
            {previewOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </span>
        </button>

        {previewOpen && (
          <div
            className="mt-2.5 rounded-lg border p-2.5"
            style={{ backgroundColor: t.panelBg, borderColor: t.hairline }}
            data-testid="read-content-preview"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
              <div
                className="inline-flex items-center gap-0.5 p-0.5 rounded-md border"
                style={{ backgroundColor: t.surfaceSubtle, borderColor: t.hairline }}
                role="tablist"
                aria-label="NDE 读取内容分类"
              >
                {(
                  [
                    ["turns", `近轮正文 (${previewTurns.length})`],
                    ["worldbook", "世界书 (2)"],
                    ["memory", "外部记忆"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={previewTab === id}
                    onClick={() => setPreviewTab(id)}
                    className="px-2 py-0.5 rounded text-[11px] border-0 cursor-pointer transition-colors"
                    style={{
                      backgroundColor: previewTab === id ? t.surfaceHover : "transparent",
                      color: previewTab === id ? t.inkPrimary : t.inkMuted,
                      fontWeight: previewTab === id ? 500 : 400,
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setStripSelection((v) => !v)}
                className="text-[11px] px-2 py-0.5 rounded border cursor-pointer"
                style={{
                  borderColor: stripSelection ? t.accent : t.hairline,
                  backgroundColor: stripSelection ? t.accentSoft : "transparent",
                  color: stripSelection ? t.inkPrimary : t.inkMuted,
                }}
              >
                {stripSelection ? "✓ 已排除 <selection>" : "+ 试排除 <selection>"}
              </button>
            </div>

            {previewTab === "turns" ? (
              <div className="space-y-1.5">
                <p className="text-[10.5px] leading-relaxed" style={{ color: t.inkMuted }}>
                  纯文本展示 NDE 实际读取结果（不渲染预设 HTML）；最终发往场记与总编剧时还会按各自预算拼装。
                </p>
                {previewTurns.map((turn) => {
                  const isOpen = expandedFloor === turn.floor;
                  const mode = floorModes[turn.floor] || "read";
                  return (
                    <div
                      key={turn.floor}
                      className="rounded-lg border overflow-hidden"
                      style={{ backgroundColor: t.surfaceSubtle, borderColor: t.hairline }}
                    >
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setExpandedFloor(isOpen ? -1 : turn.floor)}
                        className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left bg-transparent border-0 cursor-pointer"
                      >
                        <span className="text-[11.5px] font-medium" style={{ color: t.inkPrimary }}>
                          F{turn.floor} · {turn.role === "user" ? "玩家输入" : "角色回复"}
                        </span>
                        <span className="text-[10.5px] font-mono tabular-nums" style={{ color: t.inkMuted }}>
                          原始 {turn.rawLength} 字 → 读取 {turn.readLength} 字 {isOpen ? "▾" : "›"}
                        </span>
                      </button>
                      {isOpen && (
                        <div className="px-2.5 pb-2.5 pt-1.5 border-t" style={{ borderColor: t.hairline }}>
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <div
                              className="inline-flex items-center gap-0.5 p-0.5 rounded-md border"
                              style={{ backgroundColor: t.panelBg, borderColor: t.hairline }}
                            >
                              <button
                                type="button"
                                onClick={() => setFloorModes((prev) => ({ ...prev, [turn.floor]: "read" }))}
                                className="px-2 py-0.5 rounded text-[10.5px] border-0 cursor-pointer"
                                style={{
                                  backgroundColor: mode === "read" ? t.surfaceHover : "transparent",
                                  color: mode === "read" ? t.inkPrimary : t.inkMuted,
                                }}
                              >
                                读取结果
                              </button>
                              <button
                                type="button"
                                onClick={() => setFloorModes((prev) => ({ ...prev, [turn.floor]: "raw" }))}
                                className="px-2 py-0.5 rounded text-[10.5px] border-0 cursor-pointer"
                                style={{
                                  backgroundColor: mode === "raw" ? t.surfaceHover : "transparent",
                                  color: mode === "raw" ? t.inkPrimary : t.inkMuted,
                                }}
                              >
                                原始消息
                              </button>
                            </div>
                          </div>
                          <pre
                            className="m-0 p-2 rounded border font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words max-h-40 overflow-y-auto"
                            style={{
                              backgroundColor: t.panelBg,
                              borderColor: t.hairline,
                              color: t.inkSecondary,
                            }}
                          >
                            {mode === "raw" ? turn.rawText : turn.readText || "（清洗后为空）"}
                          </pre>
                          <div className="mt-1.5 text-[10.5px]" style={{ color: t.inkMuted }}>
                            {turn.filteredLabels.length > 0
                              ? `已过滤：${turn.filteredLabels.join(" · ")}`
                              : "未触发额外标签剥离"}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : previewTab === "worldbook" ? (
              <div className="space-y-1.5 text-[11px]" style={{ color: t.inkSecondary }}>
                <p className="text-[10.5px]" style={{ color: t.inkMuted }}>
                  只读展示最近一次缓存的已激活世界书条目摘要（不触发实时重扫）。
                </p>
                <div className="p-2 rounded border" style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}>
                  <div className="font-medium" style={{ color: t.inkPrimary }}>青霜茶庄 · 账房旧规</div>
                  <div className="text-[10.5px] mt-0.5" style={{ color: t.inkMuted }}>江南盐引旧案核心地标，库房印泥匣封存于后院枯井……</div>
                </div>
              </div>
            ) : (
              <div className="text-[11px] leading-relaxed" style={{ color: t.inkMuted }}>
                仅读取最近一次测算/推演缓存的外部记忆摘要（零额外扫描）。
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
