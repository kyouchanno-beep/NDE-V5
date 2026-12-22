import React, { useMemo, useState } from "react";
import {
  Bookmark,
  BookOpen,
  Check,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  GitBranch,
  History,
  Link2,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import {
  CHARACTER_PRESENCE_META,
  CHRONICLE_ATTRIBUTION_META,
  EPISTEMIC_TIER_META,
  type ChronicleAttributionKind,
  type ChronicleEventRecord,
  type CuratorSourceBundle,
  type PlayerSafeChronicleInput,
  type PlayerVisibleEpistemicTier,
  type WorldChronicleStore,
} from "../../../curator/types";
import {
  auditPayloadForSecretLeaks,
  buildChronicleStateInputPayload,
  buildPlayerSafeChronicleInput,
  extractCuratorChatTurns,
} from "../../../curator/isolation";
import {
  buildPlayerChroniclePrompt,
  compactChronicleStore,
  correctChronicleEventOverride,
  measureChronicleFootprint,
  mergeCharacterAliasOverride,
  projectChronicleAtFloor,
  removeChronicleAttributionOverride,
  setChronicleAttributionOverride,
  toggleBookmarkChronicleEvent,
  toggleHideChronicleEvent,
} from "../../../curator/chronicle";
import { runOfflineDemoChronicleCuration } from "../../../curator/demo-simulator";
import { FloorContextInspector } from "./FloorContextInspector";
import type { CuratorThemeTokens } from "./types";

type ChronicleTab = "timeline" | "characters" | "promises";
type EpistemicFilter = "all_visible" | PlayerVisibleEpistemicTier;

interface WorldChroniclePaneProps {
  theme: CuratorThemeTokens;
  scenario: CuratorSourceBundle;
  store: WorldChronicleStore;
  safeInput: PlayerSafeChronicleInput;
  onUpdateStore: (next: WorldChronicleStore) => void;
}

const PROMISE_STATUS_TEXT: Record<string, string> = {
  open: "未竟 · 尚待兑现",
  fulfilled: "已兑现",
  broken: "已违约",
  expired: "窗口已过",
  ambiguous: "去向未明",
};

function renderSearchHighlightedText(
  text: string,
  query: string,
  accentSoft: string,
  inkPrimary: string
) {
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
        key={`sh_${keyIdx++}`}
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

export function WorldChroniclePane({
  theme: t,
  scenario,
  store,
  safeInput,
  onUpdateStore,
}: WorldChroniclePaneProps) {
  const [subTab, setSubTab] = useState<ChronicleTab>("timeline");
  const [viewFloor, setViewFloor] = useState<number>(store.latestObservedFloor);
  const [epistemicFilter, setEpistemicFilter] = useState<EpistemicFilter>("all_visible");
  const [searchQuery, setSearchQuery] = useState("");
  const [onlyBookmarked, setOnlyBookmarked] = useState(false);
  const [showHidden, setShowHidden] = useState(false);

  // Source prose inspection modal/drawer state
  const [inspectedFloor, setInspectedFloor] = useState<number | null>(null);

  // Inline fact correction editor
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editSummaryDraft, setEditSummaryDraft] = useState("");
  const [editNoteDraft, setEditNoteDraft] = useState("");

  // Character alias merge form
  const [mergeSource, setMergeSource] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");

  // Input-side permission & concurrency inspection drawer
  const [showAuditDrawer, setShowAuditDrawer] = useState(false);
  const [lastFeedback, setLastFeedback] = useState<string>("");

  // Sync slider max when scenario changes
  const maxFloor = Math.max(1, store.latestObservedFloor);
  const effectiveViewFloor = Math.min(viewFloor, maxFloor);

  const projected = useMemo(
    () =>
      projectChronicleAtFloor(store, effectiveViewFloor, {
        epistemicFilter,
        includeHidden: showHidden,
        searchQuery,
        onlyBookmarked,
      }),
    [store, effectiveViewFloor, epistemicFilter, showHidden, searchQuery, onlyBookmarked]
  );

  // Time-bounded safe input & Track A prompt strictly synchronized to effectiveViewFloor
  const viewSafeInput = useMemo(
    () => buildPlayerSafeChronicleInput(scenario, { asOfFloor: effectiveViewFloor }),
    [scenario, effectiveViewFloor]
  );

  const promptPreview = useMemo(
    () => buildPlayerChroniclePrompt(viewSafeInput, store),
    [viewSafeInput, store]
  );

  const secretLeakCheck = useMemo(() => {
    const markers = scenario.auditSecretMarkers || [];
    const inputLeaks = auditPayloadForSecretLeaks(safeInput, markers);
    const viewInputLeaks = auditPayloadForSecretLeaks(viewSafeInput, markers);
    const promptLeaks = auditPayloadForSecretLeaks(promptPreview, markers);
    const viewLeaks = auditPayloadForSecretLeaks(projected, markers);
    return {
      markerCount: markers.length,
      totalLeaks:
        inputLeaks.length + viewInputLeaks.length + promptLeaks.length + viewLeaks.length,
    };
  }, [scenario.auditSecretMarkers, safeInput, viewSafeInput, promptPreview, projected]);

  const footprint = useMemo(() => measureChronicleFootprint(store), [store]);

  const extraProseHits = useMemo(
    () => projected.proseSearchHits.filter((h) => !h.coveredByVisibleEventMatch),
    [projected.proseSearchHits]
  );

  const hiddenFloorSet = useMemo(() => {
    const hiddenIds = new Set(store.userOverrides.hiddenEventIds);
    const byFloor = new Map<number, ChronicleEventRecord[]>();
    for (const ev of store.events) {
      if (ev.floor > effectiveViewFloor || ev.revealedAtFloor > effectiveViewFloor) continue;
      const arr = byFloor.get(ev.floor);
      if (arr) arr.push(ev);
      else byFloor.set(ev.floor, [ev]);
    }
    const floors = new Set<number>();
    for (const [floor, evs] of byFloor.entries()) {
      if (evs.length > 0 && evs.every((ev) => hiddenIds.has(ev.id))) {
        floors.add(floor);
      }
    }
    return floors;
  }, [store.events, store.userOverrides.hiddenEventIds, effectiveViewFloor]);

  const turnByFloor = useMemo(() => {
    const map = new Map<number, WorldChronicleStore["turns"][number]>();
    for (const tr of store.turns) {
      if (tr.floor <= effectiveViewFloor) map.set(tr.floor, tr);
    }
    return map;
  }, [store.turns, effectiveViewFloor]);

  const visibleTurnsUpToView = useMemo(
    () =>
      store.turns.filter(
        (tr) => tr.floor <= effectiveViewFloor && (showHidden || !hiddenFloorSet.has(tr.floor))
      ),
    [store.turns, effectiveViewFloor, showHidden, hiddenFloorSet]
  );

  const hasFutureTurnsAfterView = useMemo(
    () => store.turns.some((tr) => tr.floor > effectiveViewFloor),
    [store.turns, effectiveViewFloor]
  );

  const inspectedTurn = useMemo(() => {
    if (inspectedFloor === null) return null;
    if (inspectedFloor > effectiveViewFloor) return null;
    return visibleTurnsUpToView.find((tr) => tr.floor === inspectedFloor) || null;
  }, [inspectedFloor, visibleTurnsUpToView, effectiveViewFloor]);

  const inspectedFloorEvent = useMemo(() => {
    if (inspectedFloor === null || inspectedFloor > effectiveViewFloor) return null;
    return projected.events.find((ev) => ev.floor === inspectedFloor) || null;
  }, [inspectedFloor, effectiveViewFloor, projected.events]);

  const handleSaveAttribution = (
    eventId: string,
    params: { kind: ChronicleAttributionKind; speakerOrParties: string; note: string }
  ) => {
    onUpdateStore(
      setChronicleAttributionOverride(store, eventId, {
        ...params,
        effectiveAtFloor: effectiveViewFloor,
      })
    );
    setLastFeedback(
      `已保存归属核对「${CHRONICLE_ATTRIBUTION_META[params.kind].label}」（自 F${effectiveViewFloor} 起生效，回退至更早楼层时不提前揭底）。`
    );
  };

  const handleRemoveAttribution = (eventId: string) => {
    onUpdateStore(removeChronicleAttributionOverride(store, eventId));
    setLastFeedback("已清除该条归属核对标注。");
  };

  const runIncrementalCuration = () => {
    if (scenario.sourceOrigin !== "builtin_demo") {
      setLastFeedback(
        "当前为真实导入快照：确定性 L0 基线已严格按公开正文出处投影，不再使用关键词正则或未核验后台语义；语义整理需等待后续授权模型接入。"
      );
      return;
    }
    const res = runOfflineDemoChronicleCuration(scenario, store, {
      jobAnchorFloor: effectiveViewFloor,
    });
    const compacted = compactChronicleStore(res.store);
    onUpdateStore(compacted);
    if (res.validation.outcome === "rejected_historical_watermark_regressed") {
      setLastFeedback(
        `【历史水位保护已生效】F${effectiveViewFloor} 低于已整理水位 F${store.lastSemanticCuratedFloor}：主绘卷后续进展完整保留，未被历史整理覆盖。`
      );
    } else {
      setLastFeedback(
        `【离线演示模拟提案（非真实模型推理）】锚定 F${effectiveViewFloor} · ${res.validation.reason}`
      );
    }
  };

  const runConcurrencySimulation = (
    mode:
      | "continue_hot_merge"
      | "anchor_continue_reject"
      | "tail_rewrite_reject"
      | "swipe_reject"
      | "rollback_reject"
      | "fork_reject"
  ) => {
    const baseTurns = extractCuratorChatTurns(scenario.chat);
    const maxBaseFloor = baseTurns.length > 0 ? baseTurns[baseTurns.length - 1].floor : maxFloor;
    const anchorFloor = maxBaseFloor;
    const anchorSafeInput = buildPlayerSafeChronicleInput(scenario, { asOfFloor: anchorFloor });
    const anchorStatePayload = buildChronicleStateInputPayload(anchorSafeInput);

    if (mode === "continue_hot_merge") {
      const nextF1 = maxBaseFloor + 1;
      const nextF2 = maxBaseFloor + 2;
      const extended = [
        ...baseTurns,
        {
          floor: nextF1,
          role: "user" as const,
          swipeId: 0,
          sourceKind: "chat_prose" as const,
          prose: "我在旅途间隙取出旧物细看，思索回去后先找谁核对。",
        },
        {
          floor: nextF2,
          role: "assistant" as const,
          swipeId: 0,
          sourceKind: "chat_prose" as const,
          prose: "窗外天色微明，旧物边缘露出此前未留意的一行细小日期刻痕。",
        },
      ];
      const res = runOfflineDemoChronicleCuration(scenario, store, {
        jobAnchorFloor: anchorFloor,
        simulatedLiveTimeline: {
          chatBindingKey: scenario.chatBindingKey,
          turns: extended,
          stateInputPayloadAtAnchor: anchorStatePayload,
        },
      });
      onUpdateStore(res.store);
      setViewFloor(res.store.latestObservedFloor);
      setLastFeedback(res.validation.reason);
      return;
    }

    if (mode === "anchor_continue_reject") {
      const continued = baseTurns.map((tr) =>
        tr.floor === anchorFloor
          ? {
              ...tr,
              prose: `${tr.prose}\n（玩家在同一楼层点了 Continue 续写：她最终摇头收回了先前的话。）`,
            }
          : tr
      );
      const res = runOfflineDemoChronicleCuration(scenario, store, {
        jobAnchorFloor: anchorFloor,
        simulatedLiveTimeline: {
          chatBindingKey: scenario.chatBindingKey,
          turns: continued,
          stateInputPayloadAtAnchor: anchorStatePayload,
        },
      });
      onUpdateStore(res.store);
      setLastFeedback(res.validation.reason);
      return;
    }

    if (mode === "tail_rewrite_reject") {
      const targetTurn = baseTurns.find((tr) => tr.floor <= anchorFloor && tr.prose.length >= 20) || baseTurns[0];
      const rewritten = baseTurns.map((tr) =>
        targetTurn && tr.floor === targetTurn.floor
          ? {
              ...tr,
              prose: `${tr.prose.slice(0, Math.max(0, tr.prose.length - 4))}【尾句已改写为拒绝】`,
            }
          : tr
      );
      const res = runOfflineDemoChronicleCuration(scenario, store, {
        jobAnchorFloor: anchorFloor,
        simulatedLiveTimeline: {
          chatBindingKey: scenario.chatBindingKey,
          turns: rewritten,
          stateInputPayloadAtAnchor: anchorStatePayload,
        },
      });
      onUpdateStore(res.store);
      setLastFeedback(res.validation.reason);
      return;
    }

    if (mode === "swipe_reject") {
      const swiped = baseTurns.map((tr) =>
        tr.floor === anchorFloor
          ? {
              ...tr,
              swipeId: tr.swipeId + 1,
              prose: "【平行 Swipe 分支】该楼层已切换重生成版本，原锚点内容不再成立。",
            }
          : tr
      );
      const res = runOfflineDemoChronicleCuration(scenario, store, {
        jobAnchorFloor: anchorFloor,
        simulatedLiveTimeline: {
          chatBindingKey: scenario.chatBindingKey,
          turns: swiped,
          stateInputPayloadAtAnchor: anchorStatePayload,
        },
      });
      onUpdateStore(res.store);
      setLastFeedback(res.validation.reason);
      return;
    }

    if (mode === "rollback_reject") {
      const truncated = baseTurns.filter((tr) => tr.floor <= Math.max(0, anchorFloor - 6));
      const res = runOfflineDemoChronicleCuration(scenario, store, {
        jobAnchorFloor: anchorFloor,
        simulatedLiveTimeline: {
          chatBindingKey: scenario.chatBindingKey,
          turns: truncated,
          stateInputPayloadAtAnchor: anchorStatePayload,
        },
      });
      onUpdateStore(res.store);
      setLastFeedback(res.validation.reason);
      return;
    }

    const res = runOfflineDemoChronicleCuration(scenario, store, {
      jobAnchorFloor: anchorFloor,
      simulatedLiveTimeline: {
        chatBindingKey: `${scenario.chatBindingKey}::fork_branch_b`,
        turns: baseTurns,
        stateInputPayloadAtAnchor: anchorStatePayload,
      },
    });
    onUpdateStore(res.store);
    setLastFeedback(res.validation.reason);
  };

  const openEditEvent = (ev: ChronicleEventRecord) => {
    setEditingEventId(ev.id);
    const existingCorr = store.userOverrides.factCorrections[ev.id];
    setEditSummaryDraft(existingCorr?.correctedSummary || ev.summary);
    setEditNoteDraft(existingCorr?.note || "");
  };

  const saveEditEvent = (eventId: string) => {
    if (!editSummaryDraft.trim()) return;
    onUpdateStore(
      correctChronicleEventOverride(
        store,
        eventId,
        editSummaryDraft,
        editNoteDraft,
        effectiveViewFloor
      )
    );
    setEditingEventId(null);
    setLastFeedback(`已保存绘卷勘误（生效楼层 F${effectiveViewFloor}，仅作用于绘卷视图，未改动生产事实账）。`);
  };

  const handleAliasMerge = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mergeSource.trim() || !mergeTarget.trim() || mergeSource.trim() === mergeTarget.trim()) {
      return;
    }
    onUpdateStore(mergeCharacterAliasOverride(store, mergeSource, mergeTarget, effectiveViewFloor));
    setLastFeedback(
      `已将别名「${mergeSource.trim()}」归并到「${mergeTarget.trim()}」（非破坏性映射，自 F${effectiveViewFloor} 起生效，不向更早楼层倒灌）。`
    );
    setMergeSource("");
    setMergeTarget("");
  };

  const eventById = useMemo(() => {
    const map = new Map<string, ChronicleEventRecord>();
    for (const ev of store.events) map.set(ev.id, ev);
    return map;
  }, [store.events]);

  return (
    <div className="flex flex-col gap-6">
      {/* Editorial Header + Time-Replay Scrubber */}
      <section
        className="border-b pb-5 flex flex-col gap-4"
        style={{ borderColor: t.hairline }}
      >
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="min-w-0">
            <div
              className="text-[11px] uppercase tracking-[0.14em] font-mono-code mb-1.5"
              style={{ color: t.inkMuted }}
            >
              TRACK A · PLAYER ARCHIVE · {store.anchorFingerprint.branchSig}
            </div>
            <h2
              className="font-editorial text-2xl sm:text-3xl font-medium tracking-tight"
              style={{ color: t.inkPrimary }}
            >
              《{store.storyTitle}》世界绘卷
            </h2>
            <p className="text-[13px] mt-1 leading-relaxed" style={{ color: t.inkSecondary }}>
              仅收录玩家已亲眼读到的正文与公开事实账 · 物理排除幕后暗库、秘密真相与未发生计划
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={runIncrementalCuration}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium cursor-pointer transition-opacity hover:opacity-90 whitespace-nowrap shrink-0"
              style={{
                backgroundColor: t.accent,
                color: t.accentTextOnSolid,
              }}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {scenario.sourceOrigin === "builtin_demo"
                ? `演示模拟梳理（Mock · F${effectiveViewFloor}）`
                : "L0 确定性基线（待模型）"}
            </button>
            <button
              type="button"
              onClick={() => setShowAuditDrawer((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border cursor-pointer whitespace-nowrap shrink-0"
              style={{
                borderColor: t.hairline,
                backgroundColor: showAuditDrawer ? t.surfaceHover : "transparent",
                color: t.inkPrimary,
              }}
            >
              <ShieldCheck className="w-3.5 h-3.5" style={{ color: t.success }} />
              权限与分支审计
            </button>
          </div>
        </div>

        {/* Local Tavern JSONL Import Diagnostics & Gap Notice */}
        {store.importReport && (
          <div
            className="rounded-lg border px-4 py-2.5 text-xs flex flex-col gap-2"
            style={{ backgroundColor: t.panelBg, borderColor: t.hairline }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1" style={{ color: t.inkSecondary }}>
                <span className="font-medium" style={{ color: t.inkPrimary }}>
                  本地酒馆存档已就绪（浏览器本地只读）
                </span>
                <span style={{ color: t.inkMuted }}>·</span>
                <span>
                  正文 {store.importReport.proseTurnCount} 楼（玩家 {store.importReport.userTurnCount} / 助手{" "}
                  {store.importReport.assistantTurnCount}）
                </span>
                {store.importReport.summaryOnlyCount > 0 && (
                  <>
                    <span style={{ color: t.inkMuted }}>·</span>
                    <span>仅摘要 {store.importReport.summaryOnlyCount} 楼</span>
                  </>
                )}
                {store.importReport.discardedSwipeCount > 0 && (
                  <>
                    <span style={{ color: t.inkMuted }}>·</span>
                    <span>已隔离未选旧 Swipe {store.importReport.discardedSwipeCount} 份</span>
                  </>
                )}
                {store.importReport.internalBlockFloorsStripped > 0 && (
                  <>
                    <span style={{ color: t.inkMuted }}>·</span>
                    <span>剥离内部块/菜单 {store.importReport.internalBlockFloorsStripped} 楼</span>
                  </>
                )}
                {(store.importReport.variableFloorsStripped > 0 ||
                  store.importReport.hiddenReasoningFloorsStripped > 0) && (
                  <>
                    <span style={{ color: t.inkMuted }}>·</span>
                    <span>
                      隔离变量/隐藏推理{" "}
                      {store.importReport.variableFloorsStripped +
                        store.importReport.hiddenReasoningFloorsStripped}{" "}
                      处
                    </span>
                  </>
                )}
              </div>
              <span className="font-mono-code text-[11px]" style={{ color: t.inkMuted }}>
                {store.importReport.hasNdeMetadata ? "含 NDE 元数据（幕后已隔离）" : "纯聊天无 NDE 元数据"}
              </span>
            </div>

            {store.importReport.gaps.length > 0 && (
              <details className="text-[11.5px]">
                <summary className="cursor-pointer font-medium" style={{ color: t.accent }}>
                  查看 {store.importReport.gaps.length} 处跳行/系统行/缺口提示（未把未确认内部文本回退为正文）
                </summary>
                <ul className="mt-1.5 flex flex-col gap-1 list-disc pl-4" style={{ color: t.inkMuted }}>
                  {store.importReport.gaps.map((gap, idx) => (
                    <li key={`gap_${gap.lineNumber}_${idx}`}>{gap.reason}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        {/* Time-Replay Floor Scrubber */}
        <div
          className="rounded-lg border px-4 py-3 flex flex-col gap-2.5"
          style={{ backgroundColor: t.surfaceSubtle, borderColor: t.hairline }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <History className="w-3.5 h-3.5" style={{ color: t.accent }} />
              <label
                htmlFor="chronicle-floor-slider"
                className="font-medium"
                style={{ color: t.inkPrimary }}
              >
                时间线防剧透回放
              </label>
              <span className="font-mono-code" style={{ color: t.accent }}>
                F0 — F{effectiveViewFloor}
              </span>
              <span style={{ color: t.inkMuted }}>/ 最高 F{maxFloor}</span>
            </div>
            <div className="text-xs" style={{ color: t.inkMuted }}>
              {projected.deferredFutureRevealCount > 0 ? (
                <span>
                  已按 <span className="font-mono-code">revealedAtFloor</span> 封存{" "}
                  <strong style={{ color: t.inkPrimary }}>
                    {projected.deferredFutureRevealCount}
                  </strong>{" "}
                  条更晚楼层才揭示的内容（防止后期身份与真相倒灌）
                </span>
              ) : (
                <span>
                  当前展示至最新楼层 · 锚点时间：{store.inWorldTimeAnchor || "未标注"}
                </span>
              )}
            </div>
          </div>
          <input
            id="chronicle-floor-slider"
            type="range"
            min={0}
            max={maxFloor}
            value={effectiveViewFloor}
            onChange={(e) => {
              setViewFloor(Number(e.target.value));
              setLastFeedback("");
            }}
            className="w-full cursor-pointer accent-current"
            style={{ color: t.accent }}
            aria-label="时间线防剧透回放楼层"
          />
        </div>

        {/* Feedback Banner after manual curation or concurrency drill */}
        {lastFeedback && (
          <div
            className="rounded-md border px-3.5 py-2.5 text-xs flex items-start justify-between gap-3"
            style={{
              borderColor: t.hairline,
              backgroundColor: t.panelBg,
              color: t.inkSecondary,
            }}
          >
            <span>{lastFeedback}</span>
            <button
              type="button"
              onClick={() => setLastFeedback("")}
              aria-label="关闭提示"
              className="cursor-pointer shrink-0"
              style={{ color: t.inkMuted }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </section>

      {/* Expandable Permission Firewall & Concurrency Guard Audit Drawer */}
      {showAuditDrawer && (
        <section
          className="rounded-lg border p-4 sm:p-5 flex flex-col gap-4"
          style={{ backgroundColor: t.panelBg, borderColor: t.panelBorder }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: t.hairline }}>
            <div>
              <h3 className="text-sm font-medium" style={{ color: t.inkPrimary }}>
                输入侧零剧透防火墙 · 分支并发演练 · 存储治理
              </h3>
              <p className="text-xs mt-0.5" style={{ color: t.inkMuted }}>
                幕后秘密在进入任何整理逻辑与 Prompt 之前已被物理剔除，不依赖模型输出审查。
              </p>
            </div>
            <div className="text-xs font-mono-code" style={{ color: secretLeakCheck.totalLeaks === 0 ? t.success : t.danger }}>
              敏感词核验：{secretLeakCheck.markerCount} 项秘密 · 泄漏 {secretLeakCheck.totalLeaks} 处
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="flex flex-col gap-1.5 border-t pt-2.5" style={{ borderColor: t.hairline }}>
              <span className="font-medium" style={{ color: t.inkPrimary }}>
                输入侧已物理剥离统计
              </span>
              <span style={{ color: t.inkSecondary }}>
                幕后暗库：{store.strippedBackstageStats.backstageVaultChars} 字 · 编剧手记：{store.strippedBackstageStats.brainNotesChars} 字
              </span>
              <span style={{ color: t.inkSecondary }}>
                伏笔真相：{store.strippedBackstageStats.seedSecretsStripped} · 时钟后果：{store.strippedBackstageStats.clockSecretsStripped} · 硬底账裁决：{store.strippedBackstageStats.hardLedgerVerdictsStripped}
              </span>
              <span style={{ color: t.inkSecondary }}>
                未落切口：{viewSafeInput.strippedBackstageStats.unlandedSparksStripped} · 未发计划：{viewSafeInput.strippedBackstageStats.unoccurredPlansStripped}
              </span>
              <span style={{ color: t.inkSecondary }}>
                保守暂存无正文依据：{viewSafeInput.strippedBackstageStats.ungroundedFactsWithheld} · 后台语义降级原文：{viewSafeInput.strippedBackstageStats.backendSemanticsStrippedToProse} · 剥离更晚回响：{viewSafeInput.strippedBackstageStats.futurePayoffsWithheld}
              </span>
              <span style={{ color: t.inkSecondary }}>
                后台关系备注暂存：{viewSafeInput.strippedBackstageStats.backendRelationNotesWithheld} · 里程碑/微痕剥离：{viewSafeInput.strippedBackstageStats.backendMilestonesWithheld + viewSafeInput.strippedBackstageStats.backendTracesWithheld + viewSafeInput.strippedBackstageStats.traceDesignsStrippedToProse}
              </span>
            </div>

            <div className="flex flex-col gap-1.5 border-t pt-2.5" style={{ borderColor: t.hairline }}>
              <span className="font-medium" style={{ color: t.inkPrimary }}>
                独立绘卷存储占用（零侵入 FloorCheckpoint）
              </span>
              <span className="font-mono-code" style={{ color: t.inkSecondary }}>
                {(footprint.totalBytes / 1024).toFixed(1)} KB · {footprint.eventsCount} 事件 · {footprint.charactersCount} 人物 · {footprint.causalLinksCount} 因果边
              </span>
              <span style={{ color: t.inkMuted }}>
                全文指纹：{viewSafeInput.fingerprint.fullProseDigest} · 状态输入哈希：{viewSafeInput.fingerprint.stateInputDigest}
              </span>
            </div>

            <div className="flex flex-col gap-2 border-t pt-2.5" style={{ borderColor: t.hairline }}>
              <span className="font-medium" style={{ color: t.inkPrimary }}>
                异步并发 / Continue / 尾部改写 / Swipe 防错演练
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => runConcurrencySimulation("continue_hot_merge")}
                  className="px-2.5 py-1 rounded border text-[11px] cursor-pointer whitespace-nowrap"
                  style={{ borderColor: t.hairline, color: t.inkPrimary, backgroundColor: t.surfaceSubtle }}
                >
                  纯追加 +2 楼（冷热合入）
                </button>
                <button
                  type="button"
                  onClick={() => runConcurrencySimulation("anchor_continue_reject")}
                  className="px-2.5 py-1 rounded border text-[11px] cursor-pointer whitespace-nowrap"
                  style={{ borderColor: t.hairline, color: t.inkPrimary, backgroundColor: t.surfaceSubtle }}
                >
                  Continue 续写锚点（拦截）
                </button>
                <button
                  type="button"
                  onClick={() => runConcurrencySimulation("tail_rewrite_reject")}
                  className="px-2.5 py-1 rounded border text-[11px] cursor-pointer whitespace-nowrap"
                  style={{ borderColor: t.hairline, color: t.inkPrimary, backgroundColor: t.surfaceSubtle }}
                >
                  旧楼尾部改写（拦截）
                </button>
                <button
                  type="button"
                  onClick={() => runConcurrencySimulation("swipe_reject")}
                  className="px-2.5 py-1 rounded border text-[11px] cursor-pointer whitespace-nowrap"
                  style={{ borderColor: t.hairline, color: t.inkPrimary, backgroundColor: t.surfaceSubtle }}
                >
                  中途 Swipe（拦截）
                </button>
                <button
                  type="button"
                  onClick={() => runConcurrencySimulation("rollback_reject")}
                  className="px-2.5 py-1 rounded border text-[11px] cursor-pointer whitespace-nowrap"
                  style={{ borderColor: t.hairline, color: t.inkPrimary, backgroundColor: t.surfaceSubtle }}
                >
                  删楼回滚（拦截）
                </button>
                <button
                  type="button"
                  onClick={() => runConcurrencySimulation("fork_reject")}
                  className="px-2.5 py-1 rounded border text-[11px] cursor-pointer whitespace-nowrap"
                  style={{ borderColor: t.hairline, color: t.inkPrimary, backgroundColor: t.surfaceSubtle }}
                >
                  切换分支（拦截）
                </button>
              </div>
            </div>
          </div>

          {/* Audit Log */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium" style={{ color: t.inkPrimary }}>
              近期提交与拦截记录（{store.curationLog.length}）
            </span>
            <div className="flex flex-col divide-y text-xs" style={{ borderColor: t.hairline }}>
              {store.curationLog.slice(0, 4).map((log) => (
                <div key={log.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span style={{ color: t.inkSecondary }}>{log.reason}</span>
                  <span
                    className="font-mono-code text-[11px] shrink-0"
                    style={{
                      color: log.outcome.startsWith("accepted") ? t.success : t.danger,
                    }}
                  >
                    {log.outcome} · F{log.anchorFloor}→F{log.liveMaxFloor}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Track A Prompt Preview */}
          <details className="text-xs">
            <summary
              className="cursor-pointer font-medium inline-flex items-center gap-1.5"
              style={{ color: t.accent }}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              展开检视 Track A 玩家侧 Prompt 输入（严格截至 F{effectiveViewFloor} · 0 幕后信息）
            </summary>
            <div className="mt-2.5 grid grid-cols-1 lg:grid-cols-2 gap-3">
              <pre
                className="p-3 rounded-md border overflow-x-auto whitespace-pre-wrap font-mono-code text-[11px] leading-relaxed max-h-60"
                style={{
                  backgroundColor: t.rawBg,
                  borderColor: t.hairline,
                  color: t.inkSecondary,
                }}
              >
                {promptPreview.systemPrompt}
              </pre>
              <pre
                className="p-3 rounded-md border overflow-x-auto whitespace-pre-wrap font-mono-code text-[11px] leading-relaxed max-h-60"
                style={{
                  backgroundColor: t.rawBg,
                  borderColor: t.hairline,
                  color: t.inkSecondary,
                }}
              >
                {promptPreview.userPrompt}
              </pre>
            </div>
          </details>
        </section>
      )}

      {/* Sub-view Navigation + Epistemic Filter Bar */}
      <div
        className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-3"
        style={{ borderColor: t.hairline }}
      >
        <nav aria-label="绘卷分栏" className="flex items-center gap-6 overflow-x-auto">
          {(
            [
              ["timeline", "岁月长河", projected.events.length + extraProseHits.length, BookOpen],
              ["characters", "人物档案", projected.characters.length, Users],
              [
                "promises",
                "约定与因果",
                projected.promises.length +
                  projected.causalLinks.length +
                  projected.verifiedAttributions.length,
                Link2,
              ],
            ] as const
          ).map(([id, label, count, Icon]) => {
            const active = subTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className="relative pb-2.5 inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                style={{ color: active ? t.inkPrimary : t.inkMuted }}
              >
                <Icon className="w-4 h-4" style={{ color: active ? t.accent : t.inkMuted }} />
                <span>{label}</span>
                <span className="font-mono-code text-xs" style={{ color: t.inkMuted }}>
                  {count}
                </span>
                {active && (
                  <span
                    className="absolute left-0 right-0 -bottom-[13px] h-[2px]"
                    style={{ backgroundColor: t.accent }}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Epistemic Filter & Search */}
        {subTab === "timeline" && (
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <div className="relative basis-full sm:basis-auto">
              <Search
                className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: t.inkMuted }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="检索人物、事件或原楼正文"
                aria-label="检索绘卷事件"
                className="pl-8 pr-3 py-1.5 rounded-md border text-xs w-full sm:w-48 focus:outline-none"
                style={{
                  backgroundColor: t.inputBg,
                  borderColor: t.hairline,
                  color: t.inkPrimary,
                }}
              />
            </div>

            <select
              aria-label="认知视角筛选"
              value={epistemicFilter}
              onChange={(e) => setEpistemicFilter(e.target.value as EpistemicFilter)}
              className="px-2.5 py-1.5 rounded-md border text-xs cursor-pointer"
              style={{
                backgroundColor: t.inputBg,
                borderColor: t.hairline,
                color: t.inkPrimary,
              }}
            >
              <option value="all_visible">视角：全部玩家可见（3 层）</option>
              <option value="reader_observed">仅看：正文已读</option>
              <option value="pc_known">仅看：角色已知</option>
              <option value="npc_belief">仅看：他人主观判断</option>
            </select>

            <button
              type="button"
              onClick={() => setOnlyBookmarked((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-xs cursor-pointer whitespace-nowrap"
              style={{
                borderColor: onlyBookmarked ? t.accent : t.hairline,
                color: onlyBookmarked ? t.accent : t.inkSecondary,
              }}
            >
              <Bookmark className="w-3.5 h-3.5" />
              收藏
            </button>

            {projected.hiddenCount > 0 && (
              <button
                type="button"
                onClick={() => setShowHidden((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-xs cursor-pointer whitespace-nowrap"
                style={{
                  borderColor: t.hairline,
                  color: t.inkMuted,
                }}
              >
                {showHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                隐藏项({projected.hiddenCount})
              </button>
            )}
          </div>
        )}
      </div>

      {/* Main Content Area: 2-column Asymmetric Layout on Desktop when Source Prose Drawer is Open */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className={inspectedTurn ? "lg:col-span-7 flex flex-col gap-4" : "lg:col-span-12 flex flex-col gap-4"}>
          {/* SUB-VIEW 1: TIMELINE */}
          {subTab === "timeline" && (
            <div className="flex flex-col gap-4">
              {extraProseHits.length > 0 && (
                <section
                  aria-label="原楼可见正文检索命中"
                  className="rounded-lg border p-3.5 sm:p-4 flex flex-col gap-3"
                  style={{ backgroundColor: t.surfaceSubtle, borderColor: t.hairline }}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-2" style={{ borderColor: t.hairline }}>
                    <div className="text-xs font-medium" style={{ color: t.inkPrimary }}>
                      原楼可见正文命中（{extraProseHits.length} 楼 · 仅作原文定位，非自动证实事实）
                    </div>
                    <span className="text-[11px]" style={{ color: t.inkMuted }}>
                      仅检索 ≤ F{effectiveViewFloor} 清理后公开正文，不含内部块、未选稿或幕后字段
                    </span>
                  </div>
                  <div className="flex flex-col divide-y" style={{ borderColor: t.hairline }}>
                    {extraProseHits.map((hit) => {
                      const hitRoleLabel =
                        hit.role === "user"
                          ? hit.speakerName
                            ? `玩家输入 · ${hit.speakerName}`
                            : "玩家输入"
                          : hit.isOpening
                            ? hit.speakerName
                              ? `开场 · 助手楼（署名：${hit.speakerName}）`
                              : "开场 · 助手楼"
                            : hit.speakerName
                              ? `助手楼（署名：${hit.speakerName}）`
                              : "助手楼";
                      return (
                        <article
                          key={`prose_hit_F${hit.floor}`}
                          className="py-3 first:pt-0.5 last:pb-0.5 flex flex-col gap-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono-code">
                              <button
                                type="button"
                                onClick={() => setInspectedFloor(hit.floor)}
                                className="font-medium underline underline-offset-4 cursor-pointer"
                                style={{ color: t.accent }}
                                title="打开原楼核对上下文与高亮匹配位置"
                              >
                                F{String(hit.floor).padStart(2, "0")}
                              </button>
                              <span style={{ color: t.inkMuted }}>·</span>
                              <span
                                className="font-sans font-medium"
                                style={{
                                  color: hit.role === "user" ? t.accent : t.inkSecondary,
                                }}
                              >
                                {hitRoleLabel}
                              </span>
                              {hit.swipeCount && hit.swipeCount > 1 && (
                                <>
                                  <span style={{ color: t.inkMuted }}>·</span>
                                  <span style={{ color: t.inkMuted }}>
                                    S{hit.swipeId}/{hit.swipeCount}稿
                                  </span>
                                </>
                              )}
                              <span style={{ color: t.inkMuted }}>·</span>
                              <span className="font-sans" style={{ color: t.inkMuted }}>
                                原楼正文命中（非已证实事实）
                              </span>
                              {hit.hasIndexedFactsOnFloor && (
                                <>
                                  <span style={{ color: t.inkMuted }}>·</span>
                                  <span className="font-sans" style={{ color: t.inkMuted }}>
                                    同楼另有 NDE 摘录
                                  </span>
                                </>
                              )}
                              <span style={{ color: t.inkMuted }}>·</span>
                              <span className="font-sans" style={{ color: t.inkMuted }}>
                                匹配 {hit.matchCount} 处（第 {hit.matchStartOffset + 1} 字起）
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setInspectedFloor(hit.floor)}
                              className="text-xs font-medium cursor-pointer hover:underline shrink-0"
                              style={{ color: t.accent }}
                            >
                              核对原楼上下文
                            </button>
                          </div>
                          <p
                            className="font-editorial text-sm leading-relaxed max-w-prose"
                            style={{ color: t.inkPrimary }}
                          >
                            {renderSearchHighlightedText(
                              hit.matchedExcerpt,
                              searchQuery,
                              t.accentSoft,
                              t.inkPrimary
                            )}
                          </p>
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}

              <div className="flex flex-col divide-y" style={{ borderColor: t.hairline }}>
                {projected.events.length === 0 && extraProseHits.length === 0 ? (
                  <div className="py-12 text-center text-sm" style={{ color: t.inkMuted }}>
                    当前楼层范围与筛选条件下暂无绘卷记录。可向右拖动回放滑块或放宽认知视角筛选。
                  </div>
                ) : (
                  projected.events.map((ev) => {
                    const tierMeta = EPISTEMIC_TIER_META[ev.epistemicTier];
                    const supersededTarget = ev.supersededById ? eventById.get(ev.supersededById) : null;
                    const isEditing = editingEventId === ev.id;
                    const floorTurn = turnByFloor.get(ev.floor);
                    const effectiveSpeaker = ev.speakerName || floorTurn?.speakerName;
                    const roleLabel =
                      ev.provenanceKind === "historical_summary_only"
                        ? null
                        : ev.turnRole === "user"
                          ? effectiveSpeaker
                            ? `玩家输入 · ${effectiveSpeaker}`
                            : "玩家输入"
                          : ev.isOpening
                            ? effectiveSpeaker
                              ? `开场 · 助手楼（署名：${effectiveSpeaker}）`
                              : "开场 · 助手楼"
                            : ev.turnRole === "assistant"
                              ? effectiveSpeaker
                                ? `助手楼（署名：${effectiveSpeaker}）`
                                : "助手楼"
                              : null;

                    return (
                      <article
                        key={ev.id}
                        className="py-4 first:pt-1 flex flex-col gap-2"
                        style={{ opacity: ev.isHidden ? 0.52 : 1 }}
                      >
                        {/* Unboxed Archival Metadata Row (Zero Pills) */}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono-code">
                            <button
                              type="button"
                              onClick={() => setInspectedFloor(ev.floor)}
                              className="font-medium underline underline-offset-4 cursor-pointer"
                              style={{ color: t.accent }}
                              title="核对该楼层原始正文与前后上下文"
                            >
                              F{String(ev.floor).padStart(2, "0")}
                            </button>
                            {roleLabel && (
                              <>
                                <span style={{ color: t.inkMuted }}>·</span>
                                <span
                                  className="font-sans font-medium"
                                  style={{
                                    color: ev.turnRole === "user" ? t.accent : t.inkSecondary,
                                  }}
                                >
                                  {roleLabel}
                                </span>
                              </>
                            )}
                          {ev.swipeCount && ev.swipeCount > 1 && (
                            <>
                              <span style={{ color: t.inkMuted }}>·</span>
                              <span style={{ color: t.inkMuted }}>
                                S{ev.swipeId}/{ev.swipeCount}稿
                              </span>
                            </>
                          )}
                          <span style={{ color: t.inkMuted }}>·</span>
                          <span
                            className="font-sans font-medium"
                            style={{
                              color:
                                ev.epistemicTier === "npc_belief"
                                  ? t.danger
                                  : ev.epistemicTier === "pc_known"
                                    ? t.accent
                                    : t.inkSecondary,
                            }}
                          >
                            {tierMeta.label}
                          </span>
                          {ev.holders.length > 0 && ev.epistemicTier === "npc_belief" && (
                            <>
                              <span style={{ color: t.inkMuted }}>·</span>
                              <span className="font-sans" style={{ color: t.inkSecondary }}>
                                观点持有者：{ev.holders.join("、")}
                              </span>
                            </>
                          )}
                          {ev.provenanceKind === "historical_summary_only" && (
                            <>
                              <span style={{ color: t.inkMuted }}>·</span>
                              <span className="font-sans" style={{ color: t.inkMuted }}>
                                仅历史摘要
                              </span>
                            </>
                          )}
                          {ev.provenanceKind === "prose_excerpt_only" && (
                            <>
                              <span style={{ color: t.inkMuted }}>·</span>
                              <span className="font-sans" style={{ color: t.inkMuted }}>
                                核验原文节选
                              </span>
                            </>
                          )}
                          {ev.involvedEntities.length > 0 && (
                            <>
                              <span style={{ color: t.inkMuted }}>·</span>
                              <span className="font-sans" style={{ color: t.inkMuted }}>
                                {ev.involvedEntities.join(" / ")}
                              </span>
                            </>
                          )}
                        </div>

                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setInspectedFloor(ev.floor)}
                            className="text-xs cursor-pointer hover:underline"
                            style={{ color: t.inkMuted }}
                          >
                            核对原楼
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditEvent(ev)}
                            aria-label={`勘误 ${ev.title}`}
                            className="cursor-pointer"
                            style={{ color: t.inkMuted }}
                            title="非破坏性勘误"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onUpdateStore(toggleBookmarkChronicleEvent(store, ev.id))}
                            aria-label={ev.isBookmarked ? "取消收藏" : "收藏此节"}
                            className="cursor-pointer"
                            style={{ color: ev.isBookmarked ? t.accent : t.inkMuted }}
                          >
                            <Bookmark className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onUpdateStore(toggleHideChronicleEvent(store, ev.id))}
                            aria-label={ev.isHidden ? "恢复显示" : "隐藏枝节"}
                            className="cursor-pointer"
                            style={{ color: t.inkMuted }}
                            title={ev.isHidden ? "恢复显示" : "折叠隐藏此条枝节"}
                          >
                            {ev.isHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>

                      <h3
                        className="font-editorial text-base sm:text-[17px] font-medium leading-snug"
                        style={{ color: t.inkPrimary }}
                      >
                        {ev.title}
                      </h3>

                      {isEditing ? (
                        <div
                          className="rounded-md border p-3 flex flex-col gap-2"
                          style={{ borderColor: t.hairline, backgroundColor: t.surfaceSubtle }}
                        >
                          <textarea
                            rows={2}
                            value={editSummaryDraft}
                            onChange={(e) => setEditSummaryDraft(e.target.value)}
                            aria-label="勘误正文摘要"
                            className="w-full rounded border px-2.5 py-1.5 text-xs focus:outline-none"
                            style={{
                              backgroundColor: t.inputBg,
                              borderColor: t.hairline,
                              color: t.inkPrimary,
                            }}
                          />
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={editNoteDraft}
                              onChange={(e) => setEditNoteDraft(e.target.value)}
                              placeholder="勘误备注（例如：补充地点或人称）"
                              aria-label="勘误备注"
                              className="flex-1 min-w-[160px] rounded border px-2.5 py-1 text-xs focus:outline-none"
                              style={{
                                backgroundColor: t.inputBg,
                                borderColor: t.hairline,
                                color: t.inkPrimary,
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => saveEditEvent(ev.id)}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded text-xs font-medium cursor-pointer"
                              style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
                            >
                              <Check className="w-3.5 h-3.5" />
                              保存勘误
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingEventId(null)}
                              className="px-2.5 py-1 rounded border text-xs cursor-pointer"
                              style={{ borderColor: t.hairline, color: t.inkMuted }}
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p
                          className="text-sm leading-relaxed max-w-prose"
                          style={{
                            color: t.inkSecondary,
                            textDecoration: ev.supersededById ? "line-through" : "none",
                          }}
                        >
                          {ev.userCorrection?.correctedSummary || ev.summary}
                        </p>
                      )}

                      {ev.userCorrection && !isEditing && (
                        <div className="text-xs" style={{ color: t.accent }}>
                          玩家勘误注：{ev.userCorrection.note}
                        </div>
                      )}

                      {ev.attributionNote && (
                        <div className="text-xs flex flex-wrap items-center gap-x-2 gap-y-0.5" style={{ color: t.accent }}>
                          <span className="font-medium">
                            归属核对：{CHRONICLE_ATTRIBUTION_META[ev.attributionNote.kind].label}
                          </span>
                          {ev.attributionNote.speakerOrParties && (
                            <span style={{ color: t.inkSecondary }}>
                              · {ev.attributionNote.speakerOrParties}
                            </span>
                          )}
                          {ev.attributionNote.note && (
                            <span style={{ color: t.inkMuted }}>
                              （{ev.attributionNote.note}）
                            </span>
                          )}
                          <span className="font-mono-code text-[11px]" style={{ color: t.inkMuted }}>
                            [F{ev.attributionNote.effectiveAtFloor} 确认]
                          </span>
                        </div>
                      )}

                      {ev.supersededById && (
                        <div className="text-xs" style={{ color: t.inkMuted }}>
                          后续澄清：{ev.correctionNote || `已被 F${supersededTarget?.floor ?? "?"} 的确认事实更新`}
                        </div>
                      )}

                      {ev.evidenceQuote &&
                        ev.evidenceQuote.trim() !==
                          (ev.userCorrection?.correctedSummary || ev.summary).trim() && (
                          <blockquote
                            className="text-xs font-editorial italic pt-1.5 border-t max-w-prose"
                            style={{ borderColor: t.hairline, color: t.inkMuted }}
                          >
                            「{ev.evidenceQuote}」
                          </blockquote>
                        )}

                      {ev.provenanceKind !== "historical_summary_only" &&
                        floorTurn?.sourceKind === "chat_prose" &&
                        floorTurn.summary && (
                          <div
                            className="text-xs pt-1.5 border-t max-w-prose"
                            style={{ borderColor: t.hairline, color: t.inkMuted }}
                          >
                            本楼独立摘要（非正文原句）：{floorTurn.summary}
                          </div>
                        )}
                    </article>
                  );
                })
              )}
              </div>
            </div>
          )}

          {/* SUB-VIEW 2: CHARACTERS (Qualitative A04 Arcs, ZERO numeric bars) */}
          {subTab === "characters" && (
            <div className="flex flex-col gap-5">
              {/* Non-destructive Alias Merge Utility */}
              <form
                onSubmit={handleAliasMerge}
                className="rounded-lg border px-4 py-3 flex flex-wrap items-center gap-2.5 text-xs"
                style={{ backgroundColor: t.surfaceSubtle, borderColor: t.hairline }}
              >
                <span className="font-medium" style={{ color: t.inkPrimary }}>
                  人物别名手动归并：
                </span>
                <input
                  type="text"
                  value={mergeSource}
                  onChange={(e) => setMergeSource(e.target.value)}
                  placeholder="旧称呼/重复名（如：沈砚）"
                  aria-label="待合并旧称呼"
                  className="px-2.5 py-1 rounded border text-xs w-40"
                  style={{ backgroundColor: t.inputBg, borderColor: t.hairline, color: t.inkPrimary }}
                />
                <span style={{ color: t.inkMuted }}>归并至</span>
                <input
                  type="text"
                  value={mergeTarget}
                  onChange={(e) => setMergeTarget(e.target.value)}
                  placeholder="主档案名（如：林砚）"
                  aria-label="目标主档案名"
                  className="px-2.5 py-1 rounded border text-xs w-36"
                  style={{ backgroundColor: t.inputBg, borderColor: t.hairline, color: t.inkPrimary }}
                />
                <button
                  type="submit"
                  className="px-3 py-1 rounded text-xs font-medium cursor-pointer"
                  style={{ backgroundColor: t.accent, color: t.accentTextOnSolid }}
                >
                  应用归并
                </button>
              </form>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {projected.characters.map((ch) => (
                  <article
                    key={ch.id}
                    className="rounded-lg border p-4 sm:p-5 flex flex-col gap-3"
                    style={{ backgroundColor: t.panelBg, borderColor: t.panelBorder }}
                  >
                    <div className="flex items-baseline justify-between gap-2 border-b pb-2.5" style={{ borderColor: t.hairline }}>
                      <h3
                        className="font-editorial text-xl font-medium"
                        style={{ color: t.inkPrimary }}
                      >
                        {ch.canonicalName}
                      </h3>
                      <span className="font-mono-code text-xs" style={{ color: t.inkMuted }}>
                        初见 F{ch.firstSeenFloor} · 最近提及 F{ch.lastMentionedFloor}
                      </span>
                    </div>

                    <div className="text-xs flex flex-wrap items-center gap-x-2 gap-y-1" style={{ color: t.inkSecondary }}>
                      <span>状态：{CHARACTER_PRESENCE_META[ch.presenceStatus].label}</span>
                      {ch.aliases.length > 0 && (
                        <>
                          <span style={{ color: t.inkMuted }}>·</span>
                          <span style={{ color: t.accent }}>
                            {ch.aliases.map((a) => `${a.label}(F${a.revealedAtFloor})`).join(" / ")}
                          </span>
                        </>
                      )}
                    </div>

                    {ch.publicRoles.length > 0 && (
                      <div className="text-xs" style={{ color: t.inkSecondary }}>
                        已揭示身份：{ch.publicRoles.map((r) => r.label).join("；")}
                      </div>
                    )}

                    {/* Qualitative Relationship Arc (Strict A04 Non-Numeric Discipline) */}
                    <div className="flex flex-col gap-2 pt-1">
                      <div
                        className="text-[11px] uppercase tracking-wider font-medium"
                        style={{ color: t.inkMuted }}
                      >
                        自然语言关系演变（无数值刻度）
                      </div>
                      {ch.relationshipArc.length === 0 ? (
                        <p className="text-xs" style={{ color: t.inkMuted }}>
                          当前楼层前暂无经公开正文提炼的关系变动（L0 基线不直出后台关系备注）。
                        </p>
                      ) : (
                        <ol className="flex flex-col gap-2">
                          {ch.relationshipArc.map((shift) => (
                            <li
                              key={shift.id}
                              className="text-xs leading-relaxed border-t pt-2 first:border-t-0 first:pt-0"
                              style={{ borderColor: t.hairline, color: t.inkSecondary }}
                            >
                              <button
                                type="button"
                                onClick={() => setInspectedFloor(shift.floor)}
                                className="font-mono-code mr-2 underline underline-offset-2 cursor-pointer"
                                style={{ color: t.accent }}
                              >
                                F{String(shift.floor).padStart(2, "0")}
                              </button>
                              <span style={{ opacity: shift.status === "superseded" ? 0.68 : 1 }}>
                                {shift.summary}
                              </span>
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}

          {/* SUB-VIEW 3: PROMISES, VERIFIED ATTRIBUTIONS & CAUSAL LINKS */}
          {subTab === "promises" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Promises & Verified Old-Promise Attributions */}
              <div className="flex flex-col gap-5">
                <div className="flex flex-col gap-3">
                  <h3
                    className="font-editorial text-lg font-medium border-b pb-2"
                    style={{ color: t.inkPrimary, borderColor: t.hairline }}
                  >
                    已核对归属与旧约线索（{projected.verifiedAttributions.length}）
                  </h3>
                  {projected.verifiedAttributions.length === 0 ? (
                    <p className="text-xs py-2 leading-relaxed" style={{ color: t.inkMuted }}>
                      当前楼层前暂无手动核对标注。可在「岁月长河」中搜索旧约并点开「核对原楼」，对照前后楼标明是谁提议、是否说出口或是否双方已同意。
                    </p>
                  ) : (
                    <div className="flex flex-col divide-y" style={{ borderColor: t.hairline }}>
                      {projected.verifiedAttributions.map((item) => (
                        <div key={item.eventId} className="py-3 first:pt-1 flex flex-col gap-1">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() => setInspectedFloor(item.floor)}
                              className="font-mono-code underline underline-offset-2 cursor-pointer"
                              style={{ color: t.accent }}
                            >
                              F{String(item.floor).padStart(2, "0")} ·{" "}
                              {item.turnRole === "user" ? "玩家输入" : "助手楼"}
                            </button>
                            <span className="font-medium" style={{ color: t.inkPrimary }}>
                              {CHRONICLE_ATTRIBUTION_META[item.note.kind].label}
                            </span>
                          </div>
                          <div className="font-editorial text-sm" style={{ color: t.inkPrimary }}>
                            {item.eventTitle}
                          </div>
                          {(item.note.speakerOrParties || item.note.note) && (
                            <p className="text-xs leading-relaxed" style={{ color: t.inkSecondary }}>
                              {[item.note.speakerOrParties, item.note.note].filter(Boolean).join(" · ")}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-3">
                  <h3
                    className="font-editorial text-lg font-medium border-b pb-2"
                    style={{ color: t.inkPrimary, borderColor: t.hairline }}
                  >
                    约定与未竟事项（{projected.promises.length}）
                  </h3>
                  {projected.promises.length === 0 ? (
                    <p className="text-xs py-2" style={{ color: t.inkMuted }}>
                      当前楼层前尚未记录自动归纳的约定（确定性 L0 不靠关键词正则猜测约定，避免把单方提议误报为双方已同意）。
                    </p>
                  ) : (
                    <div className="flex flex-col divide-y" style={{ borderColor: t.hairline }}>
                      {projected.promises.map((prm) => (
                        <div key={prm.id} className="py-3.5 first:pt-1 flex flex-col gap-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-mono-code" style={{ color: t.accent }}>
                              <button
                                type="button"
                                onClick={() => setInspectedFloor(prm.madeAtFloor)}
                                className="underline underline-offset-2 cursor-pointer"
                              >
                                F{String(prm.madeAtFloor).padStart(2, "0")}
                              </button>
                              {" · "}
                              {prm.parties.join(" / ")}
                            </span>
                            <span
                              className="font-medium"
                              style={{
                                color:
                                  prm.status === "fulfilled"
                                    ? t.success
                                    : prm.status === "expired" || prm.status === "broken"
                                      ? t.danger
                                      : t.inkPrimary,
                              }}
                            >
                              {PROMISE_STATUS_TEXT[prm.status] || prm.status}
                            </span>
                          </div>
                          <div className="font-editorial text-sm font-medium" style={{ color: t.inkPrimary }}>
                            {prm.title}
                          </div>
                          <p className="text-xs leading-relaxed" style={{ color: t.inkSecondary }}>
                            {prm.summary}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Causal Links (Solid Confirmed vs Dashed Echo) */}
              <div className="flex flex-col gap-3">
                <h3
                  className="font-editorial text-lg font-medium border-b pb-2"
                  style={{ color: t.inkPrimary, borderColor: t.hairline }}
                >
                  必要因果溯源（{projected.causalLinks.length}）
                </h3>
                {projected.causalLinks.length === 0 ? (
                  <p className="text-xs py-4" style={{ color: t.inkMuted }}>
                    当前楼层前暂无已落地的源账因果连线（确定性层不靠人物共现强行拼凑因果）。
                  </p>
                ) : (
                  <div className="flex flex-col gap-3">
                    {projected.causalLinks.map((edge) => {
                      const fromEv = eventById.get(edge.fromEventId);
                      const toEv = eventById.get(edge.toEventId);
                      const isSolid = edge.kind === "confirmed_solid";
                      return (
                        <div
                          key={edge.id}
                          className="rounded-lg border p-3.5 flex flex-col gap-2"
                          style={{ backgroundColor: t.panelBg, borderColor: t.panelBorder }}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: isSolid ? t.accent : t.inkSecondary }}>
                              <GitBranch className="w-3.5 h-3.5" />
                              {isSolid ? "实线 · 已确认因果" : "虚线 · 回响 / 主观关联"}
                            </span>
                            <span className="font-mono-code" style={{ color: t.inkMuted }}>
                              依据 F{edge.evidenceFloor}
                            </span>
                          </div>
                          <div className="flex flex-col gap-1.5 text-xs">
                            <div className="flex items-baseline gap-2">
                              <button
                                type="button"
                                onClick={() => fromEv && setInspectedFloor(fromEv.floor)}
                                className="font-mono-code shrink-0 underline cursor-pointer"
                                style={{ color: t.accent }}
                              >
                                F{String(fromEv?.floor ?? 0).padStart(2, "0")}
                              </button>
                              <span style={{ color: t.inkPrimary }}>{fromEv?.title || edge.fromEventId}</span>
                            </div>
                            <div className="pl-2 py-0.5">
                              <svg width="160" height="10" viewBox="0 0 160 10" aria-hidden="true">
                                <line
                                  x1="0"
                                  y1="5"
                                  x2="152"
                                  y2="5"
                                  stroke={isSolid ? t.accent : t.inkMuted}
                                  strokeWidth="1.4"
                                  strokeDasharray={isSolid ? undefined : "4 3"}
                                />
                                <polygon points="152,2 160,5 152,8" fill={isSolid ? t.accent : t.inkMuted} />
                              </svg>
                            </div>
                            <div className="flex items-baseline gap-2">
                              <button
                                type="button"
                                onClick={() => toEv && setInspectedFloor(toEv.floor)}
                                className="font-mono-code shrink-0 underline cursor-pointer"
                                style={{ color: t.accent }}
                              >
                                F{String(toEv?.floor ?? 0).padStart(2, "0")}
                              </button>
                              <span style={{ color: t.inkPrimary }}>{toEv?.title || edge.toEventId}</span>
                            </div>
                          </div>
                          <p className="text-xs leading-relaxed pt-1 border-t" style={{ borderColor: t.hairline, color: t.inkSecondary }}>
                            {edge.rationale}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Source Prose & Context Verification Margin Panel */}
        {inspectedTurn && (
          <FloorContextInspector
            theme={t}
            turn={inspectedTurn}
            visibleTurns={visibleTurnsUpToView}
            hasFutureTurnsAfterView={hasFutureTurnsAfterView}
            effectiveViewFloor={effectiveViewFloor}
            userName={store.userName}
            searchQuery={searchQuery}
            linkedEvent={inspectedFloorEvent}
            onJumpToFloor={(f) => setInspectedFloor(f)}
            onClose={() => setInspectedFloor(null)}
            onSaveAttribution={handleSaveAttribution}
            onRemoveAttribution={handleRemoveAttribution}
          />
        )}
      </div>
    </div>
  );
}
