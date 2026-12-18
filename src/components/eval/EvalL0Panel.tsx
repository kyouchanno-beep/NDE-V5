import React, { useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { PromptStudioTheme } from "../PromptPreviewStudio";
import type { BrowserL0Record } from "../../utils/evalBrowserEngine";

interface EvalL0PanelProps {
  theme: PromptStudioTheme;
  records: BrowserL0Record[];
  lastRunLabel: string;
  onRerun: () => void;
}

export function EvalL0Panel({
  theme: t,
  records,
  lastRunLabel,
  onRerun,
}: EvalL0PanelProps) {
  const [selectedId, setSelectedId] = useState<string>(records[0]?.id || "L0-01A");
  const [filterKind, setFilterKind] = useState<"all" | "invariant" | "diagnostic_gap">("all");

  const filtered = useMemo(
    () =>
      records.filter((r) =>
        filterKind === "all" ? true : r.severity === filterKind
      ),
    [records, filterKind]
  );

  const selected =
    filtered.find((r) => r.id === selectedId) || filtered[0] || records[0];

  const invCount = records.filter((r) => r.severity === "invariant").length;
  const invPass = records.filter(
    (r) => r.severity === "invariant" && r.outcome.passed
  ).length;
  const gapCount = records.filter((r) => r.severity === "diagnostic_gap").length;

  const statusText = (r: BrowserL0Record) => {
    if (r.severity === "diagnostic_gap") {
      return r.outcome.passed ? "缺口已消除" : "诊断复现";
    }
    return r.outcome.passed ? "通过" : "失败";
  };

  const statusColor = (r: BrowserL0Record) => {
    if (r.severity === "diagnostic_gap") {
      return r.outcome.passed ? t.success : t.accent;
    }
    return r.outcome.passed ? t.success : t.danger;
  };

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)]">
      {/* Left List */}
      <aside
        className="border-b lg:border-b-0 lg:border-r flex flex-col min-h-0"
        style={{ borderColor: t.hairline }}
      >
        <div
          className="px-4 py-3 border-b flex items-center justify-between gap-2"
          style={{ borderColor: t.hairline }}
        >
          <div className="flex items-center gap-1 p-0.5 rounded-md border" style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}>
            {(
              [
                ["all", `全部 ${records.length}`],
                ["invariant", `不变量 ${invPass}/${invCount}`],
                ["diagnostic_gap", `诊断 ${gapCount}`],
              ] as const
            ).map(([k, label]) => {
              const active = filterKind === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFilterKind(k)}
                  className="px-2 py-1 text-[11.5px] rounded transition-colors cursor-pointer whitespace-nowrap"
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
          <button
            type="button"
            onClick={onRerun}
            aria-label="重新运行 L0 工程回放"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0"
            style={{
              borderColor: t.hairline,
              color: t.inkSecondary,
              backgroundColor: t.surfaceSubtle,
            }}
          >
            <RefreshCw className="w-3 h-3" />
            重跑
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: t.hairline }}>
          {filtered.map((item) => {
            const active = selected?.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelectedId(item.id)}
                className="w-full text-left px-4 py-3 transition-colors cursor-pointer block"
                style={{
                  backgroundColor: active ? t.surfaceHover : "transparent",
                  borderColor: t.hairline,
                }}
              >
                <div className="flex items-center justify-between gap-2 text-[11.5px] font-mono-code tabular-nums">
                  <span style={{ color: active ? t.accent : t.inkMuted }}>
                    {item.id} · {item.module}
                  </span>
                  <span style={{ color: statusColor(item), fontWeight: 500 }}>
                    {statusText(item)}
                  </span>
                </div>
                <div
                  className="mt-1 text-[13px] font-medium leading-snug"
                  style={{ color: active ? t.inkPrimary : t.inkSecondary }}
                >
                  {item.title}
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right Detail */}
      <section className="p-5 sm:p-6 overflow-y-auto flex flex-col gap-5 min-w-0">
        {selected ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b" style={{ borderColor: t.hairline }}>
              <div className="flex flex-col gap-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono-code tabular-nums" style={{ color: t.inkMuted }}>
                  <span>{selected.id}</span>
                  <span aria-hidden="true">·</span>
                  <span>{selected.module}</span>
                  <span aria-hidden="true">·</span>
                  <span>{selected.severity === "invariant" ? "硬不变量" : "诊断缺口探针"}</span>
                  <span aria-hidden="true">·</span>
                  <span>上次运行 {lastRunLabel}</span>
                </div>
                <h2 className="text-lg font-semibold leading-snug" style={{ color: t.inkPrimary }}>
                  {selected.title}
                </h2>
                <p className="text-[13px] leading-relaxed max-w-[70ch]" style={{ color: t.inkSecondary }}>
                  {selected.description}
                </p>
              </div>
              <div className="text-right shrink-0">
                <div className="text-xs" style={{ color: t.inkMuted }}>
                  回放判定
                </div>
                <div
                  className="text-base font-semibold mt-0.5"
                  style={{ color: statusColor(selected) }}
                >
                  {statusText(selected)}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="text-xs font-medium" style={{ color: t.inkMuted }}>
                执行摘要
              </div>
              <p className="text-sm leading-relaxed" style={{ color: t.inkPrimary }}>
                {selected.outcome.summary}
              </p>
            </div>

            {selected.outcome.details && (
              <div className="flex flex-col gap-2">
                <div className="text-xs font-medium" style={{ color: t.inkMuted }}>
                  真实生产代码观测数据
                </div>
                <pre
                  className="p-4 rounded-lg border text-xs leading-relaxed font-mono-code whitespace-pre-wrap break-words overflow-x-auto"
                  style={{
                    backgroundColor: t.rawBg,
                    borderColor: t.hairline,
                    color: t.inkSecondary,
                  }}
                >
                  {JSON.stringify(selected.outcome.details, null, 2)}
                </pre>
              </div>
            )}
          </>
        ) : (
          <div className="text-sm" style={{ color: t.inkMuted }}>
            当前筛选条件下无 L0 检验项。
          </div>
        )}
      </section>
    </div>
  );
}
