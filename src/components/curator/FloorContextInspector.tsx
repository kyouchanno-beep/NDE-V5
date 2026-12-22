import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Lock,
  Trash2,
  X,
} from "lucide-react";
import {
  CHRONICLE_ATTRIBUTION_META,
  type ChronicleAttributionKind,
  type ChronicleAttributionNote,
  type ChronicleEventRecord,
  type CuratorChatTurn,
} from "../../../curator/types";
import { analyzeTurnAttributionStructure } from "../../../curator/tavern-jsonl";
import type { CuratorThemeTokens } from "./types";

interface FloorContextInspectorProps {
  theme: CuratorThemeTokens;
  turn: CuratorChatTurn;
  visibleTurns: CuratorChatTurn[];
  hasFutureTurnsAfterView: boolean;
  effectiveViewFloor: number;
  userName: string;
  searchQuery: string;
  linkedEvent?: (ChronicleEventRecord & { attributionNote?: ChronicleAttributionNote }) | null;
  onJumpToFloor: (floor: number) => void;
  onClose: () => void;
  onSaveAttribution: (
    eventId: string,
    params: { kind: ChronicleAttributionKind; speakerOrParties: string; note: string }
  ) => void;
  onRemoveAttribution: (eventId: string) => void;
}

const ATTRIBUTION_KINDS: ChronicleAttributionKind[] = [
  "player_input",
  "npc_proposal",
  "inner_thought",
  "spoken_aloud",
  "mutual_agreement",
  "assistant_narrated_pc",
  "uncertain",
];

function renderHighlightedText(text: string, query: string, accentSoft: string, inkPrimary: string) {
  const cleanQuery = query.trim();
  if (!cleanQuery) return text;
  const lowerText = text.toLowerCase();
  const lowerQuery = cleanQuery.toLowerCase();
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  let keyIdx = 0;

  while (cursor < text.length) {
    const idx = lowerText.indexOf(lowerQuery, cursor);
    if (idx < 0) {
      nodes.push(text.slice(cursor));
      break;
    }
    if (idx > cursor) {
      nodes.push(text.slice(cursor, idx));
    }
    nodes.push(
      <mark
        key={`hl_${keyIdx++}`}
        className="rounded px-0.5"
        style={{ backgroundColor: accentSoft, color: inkPrimary }}
      >
        {text.slice(idx, idx + cleanQuery.length)}
      </mark>
    );
    cursor = idx + cleanQuery.length;
  }
  return nodes;
}

function makeShortSnippet(turn: CuratorChatTurn, maxLen = 74): string {
  const raw =
    turn.sourceKind === "historical_summary_only" ? turn.summary || "" : turn.prose || "";
  const compact = raw.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen)}…`;
}

export function FloorContextInspector({
  theme: t,
  turn,
  visibleTurns,
  hasFutureTurnsAfterView,
  effectiveViewFloor,
  userName,
  searchQuery,
  linkedEvent,
  onJumpToFloor,
  onClose,
  onSaveAttribution,
  onRemoveAttribution,
}: FloorContextInspectorProps) {
  const structure = useMemo(
    () => analyzeTurnAttributionStructure(turn, userName),
    [turn, userName]
  );

  const sortedVisible = useMemo(
    () => [...visibleTurns].sort((a, b) => a.floor - b.floor),
    [visibleTurns]
  );

  const currentIdx = sortedVisible.findIndex((item) => item.floor === turn.floor);
  const prevTurn = currentIdx > 0 ? sortedVisible[currentIdx - 1] : null;
  const nextTurn =
    currentIdx >= 0 && currentIdx + 1 < sortedVisible.length
      ? sortedVisible[currentIdx + 1]
      : null;

  const existingAttr = linkedEvent?.attributionNote;
  const defaultKind: ChronicleAttributionKind =
    existingAttr?.kind ?? (turn.role === "user" ? "player_input" : "uncertain");

  const [kindDraft, setKindDraft] = useState<ChronicleAttributionKind>(defaultKind);
  const [partiesDraft, setPartiesDraft] = useState<string>(existingAttr?.speakerOrParties || "");
  const [noteDraft, setNoteDraft] = useState<string>(existingAttr?.note || "");

  useEffect(() => {
    setKindDraft(existingAttr?.kind ?? (turn.role === "user" ? "player_input" : "uncertain"));
    setPartiesDraft(existingAttr?.speakerOrParties || "");
    setNoteDraft(existingAttr?.note || "");
  }, [turn.floor, linkedEvent?.id, existingAttr?.kind, existingAttr?.speakerOrParties, existingAttr?.note]);

  const handleSubmitAttribution = (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkedEvent) return;
    onSaveAttribution(linkedEvent.id, {
      kind: kindDraft,
      speakerOrParties: partiesDraft,
      note: noteDraft,
    });
  };

  const displayBody =
    turn.sourceKind === "historical_summary_only"
      ? turn.summary || "（该楼层仅存摘要记录，无原始正文）"
      : turn.prose;

  return (
    <aside
      aria-label="原楼溯源与上下文核对"
      className="lg:col-span-5 rounded-lg border p-4 sm:p-5 flex flex-col gap-4 lg:sticky lg:top-6"
      style={{ backgroundColor: t.panelBg, borderColor: t.panelBorder }}
    >
      {/* Header: Floor, Swipe, Origin Badge */}
      <div
        className="flex items-start justify-between gap-2 border-b pb-3"
        style={{ borderColor: t.hairline }}
      >
        <div className="min-w-0">
          <div className="font-mono-code text-xs flex flex-wrap items-center gap-x-2 gap-y-1">
            <span style={{ color: t.accent }}>
              F{String(turn.floor).padStart(2, "0")} · S{turn.swipeId}
            </span>
            {turn.swipeCount && turn.swipeCount > 1 && (
              <span style={{ color: t.inkMuted }}>
                （共 {turn.swipeCount} 稿，已隔离其余 {turn.swipeCount - 1} 份未选稿）
              </span>
            )}
          </div>
          <div className="text-xs font-medium mt-1" style={{ color: t.inkPrimary }}>
            {structure.originBadge}
          </div>
          {turn.hadInternalBlocksStripped && (
            <div className="text-[11px] mt-1" style={{ color: t.inkMuted }}>
              已按作用域规则隔离本楼内部块、未识别自定义外壳或隐藏注释。
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭正文溯源"
          className="p-1 rounded cursor-pointer shrink-0"
          style={{ color: t.inkMuted }}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Gap / Truncation Notice if any */}
      {turn.gapNotice && (
        <div
          className="rounded-md border px-3 py-2 text-xs flex items-start gap-2"
          style={{
            borderColor: t.hairline,
            backgroundColor: t.surfaceSubtle,
            color: t.danger,
          }}
        >
          <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <span>{turn.gapNotice}</span>
        </div>
      )}

      {/* Provenance & Ghostwriting Warning */}
      <div
        className="rounded-md border px-3 py-2 text-[11.5px] leading-relaxed"
        style={{
          borderColor: t.hairline,
          backgroundColor: t.surfaceSubtle,
          color: t.inkSecondary,
        }}
      >
        {structure.attributionGuidance}
      </div>

      {/* Full Cleaned Verbatim Floor Text */}
      <div className="flex flex-col gap-1.5">
        <div
          className="text-[11px] uppercase tracking-wider font-medium"
          style={{ color: t.inkMuted }}
        >
          {turn.sourceKind === "historical_summary_only" ? "历史摘要文本" : "原楼清理后正文"}
        </div>
        <div
          className="font-editorial text-sm leading-loose whitespace-pre-wrap max-h-72 overflow-y-auto pr-1"
          style={{ color: t.inkPrimary }}
        >
          {renderHighlightedText(displayBody, searchQuery, t.accentSoft, t.inkPrimary)}
        </div>
      </div>

      {/* Independently Extracted Floor Summary (shown separately when prose also exists) */}
      {turn.sourceKind === "chat_prose" && turn.summary && (
        <div
          className="rounded-md border px-3 py-2 flex flex-col gap-1 text-xs"
          style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
        >
          <div className="text-[11px] font-medium" style={{ color: t.inkMuted }}>
            本楼独立提取的摘要（非正文原句）
          </div>
          <div className="leading-relaxed whitespace-pre-wrap" style={{ color: t.inkSecondary }}>
            {renderHighlightedText(turn.summary, searchQuery, t.accentSoft, t.inkPrimary)}
          </div>
        </div>
      )}

      {/* Purely Structural Breakdown (Quotes vs Unquoted Narration) for Assistant Floors */}
      {turn.sourceKind === "chat_prose" &&
        turn.role === "assistant" &&
        (structure.quotedUnits.length > 0 || structure.unquotedUnits.length > 0) && (
          <details
            className="rounded-md border px-3 py-2 text-xs"
            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
          >
            <summary
              className="cursor-pointer font-medium"
              style={{ color: t.inkPrimary }}
            >
              句段结构对照（引号台词 {structure.quotedUnits.length} · 无引号叙述{" "}
              {structure.unquotedUnits.length}）
            </summary>
            <div className="mt-2.5 flex flex-col gap-2.5">
              {structure.quotedUnits.length > 0 && (
                <div className="flex flex-col gap-1">
                  <div className="text-[11px] font-medium" style={{ color: t.accent }}>
                    含引号台词段（以语境核对说话人与是否同意）
                  </div>
                  <ul className="flex flex-col gap-1 list-disc pl-4" style={{ color: t.inkSecondary }}>
                    {structure.quotedUnits.map((u, idx) => (
                      <li key={`q_${idx}`} className="leading-relaxed">
                        {u}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {structure.unquotedUnits.length > 0 && (
                <div className="flex flex-col gap-1">
                  <div className="text-[11px] font-medium" style={{ color: t.inkMuted }}>
                    无引号叙述 / 心理 / 动作段（不自动视为已说出口或已同意）
                  </div>
                  <ul className="flex flex-col gap-1 list-disc pl-4" style={{ color: t.inkSecondary }}>
                    {structure.unquotedUnits.map((u, idx) => (
                      <li key={`u_${idx}`} className="leading-relaxed">
                        {u}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </details>
        )}

      {/* Adjacent Context Strip (Strictly <= effectiveViewFloor!) */}
      <div
        className="flex flex-col gap-2 border-t pt-3"
        style={{ borderColor: t.hairline }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium" style={{ color: t.inkPrimary }}>
            前后楼上下文核对（≤ F{effectiveViewFloor}）
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!prevTurn}
              onClick={() => prevTurn && onJumpToFloor(prevTurn.floor)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ borderColor: t.hairline, color: t.inkPrimary }}
            >
              <ArrowLeft className="w-3 h-3" />
              上一楼
            </button>
            <button
              type="button"
              disabled={!nextTurn}
              onClick={() => nextTurn && onJumpToFloor(nextTurn.floor)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ borderColor: t.hairline, color: t.inkPrimary }}
            >
              下一楼
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>

        {prevTurn && (
          <button
            type="button"
            onClick={() => onJumpToFloor(prevTurn.floor)}
            className="text-left rounded-md border px-3 py-2 text-xs cursor-pointer transition-colors"
            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
          >
            <div className="font-mono-code text-[11px]" style={{ color: t.accent }}>
              前文 · F{String(prevTurn.floor).padStart(2, "0")} ·{" "}
              {prevTurn.sourceKind === "historical_summary_only"
                ? "仅历史摘要"
                : prevTurn.role === "user"
                  ? "玩家输入"
                  : prevTurn.isOpening || prevTurn.floor === 0
                    ? "开场 · 助手楼"
                    : "助手楼"}
            </div>
            <div className="mt-0.5 leading-relaxed" style={{ color: t.inkSecondary }}>
              {makeShortSnippet(prevTurn)}
            </div>
          </button>
        )}

        {nextTurn ? (
          <button
            type="button"
            onClick={() => onJumpToFloor(nextTurn.floor)}
            className="text-left rounded-md border px-3 py-2 text-xs cursor-pointer transition-colors"
            style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
          >
            <div className="font-mono-code text-[11px]" style={{ color: t.accent }}>
              后文 · F{String(nextTurn.floor).padStart(2, "0")} ·{" "}
              {nextTurn.sourceKind === "historical_summary_only"
                ? "仅历史摘要"
                : nextTurn.role === "user"
                  ? "玩家输入"
                  : nextTurn.isOpening || nextTurn.floor === 0
                    ? "开场 · 助手楼"
                    : "助手楼"}
            </div>
            <div className="mt-0.5 leading-relaxed" style={{ color: t.inkSecondary }}>
              {makeShortSnippet(nextTurn)}
            </div>
          </button>
        ) : hasFutureTurnsAfterView ? (
          <div
            className="rounded-md border px-3 py-2 text-xs flex items-center gap-2"
            style={{
              borderColor: t.hairline,
              backgroundColor: t.surfaceSubtle,
              color: t.inkMuted,
            }}
          >
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>
              F{effectiveViewFloor} 之后仍有后续楼层，已按当前回放时点封存，不提前揭底。
            </span>
          </div>
        ) : null}
      </div>

      {/* Non-Destructive Time-Bounded Attribution & Agreement Verification Form */}
      {linkedEvent && (
        <form
          onSubmit={handleSubmitAttribution}
          className="border-t pt-3 flex flex-col gap-2.5 text-xs"
          style={{ borderColor: t.hairline }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium" style={{ color: t.inkPrimary }}>
              核对归属 / 当时是谁答应的（自 F{effectiveViewFloor} 起生效）
            </span>
            {existingAttr && (
              <button
                type="button"
                onClick={() => onRemoveAttribution(linkedEvent.id)}
                className="inline-flex items-center gap-1 text-[11px] cursor-pointer"
                style={{ color: t.inkMuted }}
              >
                <Trash2 className="w-3 h-3" />
                清除
              </button>
            )}
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[11px]" style={{ color: t.inkMuted }}>
              归属状态（不确定的保持「归属不明」）
            </span>
            <select
              aria-label="核对归属状态"
              value={kindDraft}
              onChange={(e) => setKindDraft(e.target.value as ChronicleAttributionKind)}
              className="px-2.5 py-1.5 rounded-md border text-xs cursor-pointer"
              style={{
                backgroundColor: t.inputBg,
                borderColor: t.hairline,
                color: t.inkPrimary,
              }}
            >
              {ATTRIBUTION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {CHRONICLE_ATTRIBUTION_META[k].label}
                </option>
              ))}
            </select>
          </label>

          <input
            type="text"
            value={partiesDraft}
            onChange={(e) => setPartiesDraft(e.target.value)}
            placeholder="涉及方（例：陈砚提议 / 玩家尚未答应）"
            aria-label="归属涉及方"
            className="px-2.5 py-1.5 rounded-md border text-xs focus:outline-none"
            style={{
              backgroundColor: t.inputBg,
              borderColor: t.hairline,
              color: t.inkPrimary,
            }}
          />

          <input
            type="text"
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder="核对笔记（例：仅心里想过未出口；见 F05 玩家才正式答应）"
            aria-label="归属核对笔记"
            className="px-2.5 py-1.5 rounded-md border text-xs focus:outline-none"
            style={{
              backgroundColor: t.inputBg,
              borderColor: t.hairline,
              color: t.inkPrimary,
            }}
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px]" style={{ color: t.inkMuted }}>
              仅写入本地绘卷视图，不改原档也不写回引擎。
            </span>
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer shrink-0"
              style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
            >
              <Check className="w-3.5 h-3.5" />
              保存归属核对
            </button>
          </div>
        </form>
      )}
    </aside>
  );
}
