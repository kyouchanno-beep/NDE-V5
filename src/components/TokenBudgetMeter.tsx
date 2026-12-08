import React, { useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  DRAFT_CONTEXT_SAMPLES,
  type SegmentKey,
  type TokenScenarioId,
  analyzeContextBudget,
  formatTokenCount,
} from "../utils/tokenBudget";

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
    </div>
  );
};
