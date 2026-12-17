import type {
  DirectedBeat,
  DirectedBeatStatus,
  DirectedSequenceDraft,
  DirectedSequenceState,
  DirectedSequenceStatus,
  FunnelClosedRecord,
  NarrativeFunnelState,
  PlayerStance,
  SyncCheckResult,
  SyncStageMode,
} from "./types";

export const MIN_DIRECTED_BEATS = 2;
export const MAX_DIRECTED_BEATS = 4;
/** Pure buffer safety valve (NOT a narrative ceiling): >2 consecutive mild-detour turns silently pause Directed. */
export const MAX_DIRECTED_DEFER_TURNS = 2;

const VALID_BEAT_STATUSES = new Set<DirectedBeatStatus>([
  "pending",
  "active",
  "completed",
  "skipped_satisfied",
]);
const VALID_SEQ_STATUSES = new Set<DirectedSequenceStatus>([
  "active",
  "paused",
  "completed",
  "aborted",
]);
const VALID_PLAYER_STANCES = new Set<PlayerStance>([
  "investing",
  "observing",
  "withdrawing",
  "uninvolved",
]);

export function sanitizePlayerStance(raw: unknown): PlayerStance | undefined {
  if (typeof raw !== "string") return undefined;
  const norm = raw.trim().toLowerCase() as PlayerStance;
  return VALID_PLAYER_STANCES.has(norm) ? norm : undefined;
}

export function sanitizeDirectedState(raw: unknown): DirectedSequenceState | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === "string" ? obj.title.trim().slice(0, 80) : "";
  const rawBeats = Array.isArray(obj.beats) ? obj.beats : [];
  const beats: DirectedBeat[] = [];
  for (let i = 0; i < rawBeats.length && beats.length < MAX_DIRECTED_BEATS; i++) {
    const b = rawBeats[i] as Record<string, unknown> | null;
    if (!b || typeof b !== "object") continue;
    const goal = typeof b.goal === "string" ? b.goal.trim().slice(0, 160) : "";
    const onstageCue = typeof b.onstageCue === "string" ? b.onstageCue.trim().slice(0, 260) : goal;
    if (!goal && !onstageCue) continue;
    const rawSt = typeof b.status === "string" ? (b.status.trim() as DirectedBeatStatus) : "pending";
    const status: DirectedBeatStatus = VALID_BEAT_STATUSES.has(rawSt) ? rawSt : "pending";
    const id =
      typeof b.id === "string" && b.id.trim()
        ? b.id.trim().slice(0, 32)
        : `BEAT_${beats.length + 1}`;
    beats.push({
      id,
      index: beats.length,
      goal: goal || onstageCue.slice(0, 120),
      onstageCue: onstageCue || goal,
      status,
      ...(typeof b.landedFloor === "number" && Number.isFinite(b.landedFloor)
        ? { landedFloor: Math.max(0, Math.round(b.landedFloor)) }
        : {}),
      ...(typeof b.note === "string" && b.note.trim() ? { note: b.note.trim().slice(0, 140) } : {}),
    });
  }
  if (!title || beats.length < MIN_DIRECTED_BEATS) return null;

  const rawStatus =
    typeof obj.status === "string" ? (obj.status.trim() as DirectedSequenceStatus) : "paused";
  const status: DirectedSequenceStatus = VALID_SEQ_STATUSES.has(rawStatus) ? rawStatus : "paused";
  const currentBeatIndex =
    typeof obj.currentBeatIndex === "number" && Number.isFinite(obj.currentBeatIndex)
      ? Math.max(0, Math.min(beats.length - 1, Math.round(obj.currentBeatIndex)))
      : 0;

  if (status === "active") {
    const cur = beats[currentBeatIndex];
    if (cur && cur.status === "pending") {
      cur.status = "active";
    }
  }

  return {
    id:
      typeof obj.id === "string" && obj.id.trim()
        ? obj.id.trim().slice(0, 48)
        : `DIR_${Date.now().toString(36)}`,
    title,
    beats,
    currentBeatIndex,
    status,
    createdFloor:
      typeof obj.createdFloor === "number" && Number.isFinite(obj.createdFloor)
        ? Math.max(0, Math.round(obj.createdFloor))
        : 0,
    activatedFloor:
      typeof obj.activatedFloor === "number" && Number.isFinite(obj.activatedFloor)
        ? Math.max(0, Math.round(obj.activatedFloor))
        : 0,
    lastUpdatedFloor:
      typeof obj.lastUpdatedFloor === "number" && Number.isFinite(obj.lastUpdatedFloor)
        ? Math.max(0, Math.round(obj.lastUpdatedFloor))
        : 0,
    deferCount:
      typeof obj.deferCount === "number" && Number.isFinite(obj.deferCount)
        ? Math.max(0, Math.round(obj.deferCount))
        : 0,
    ...(typeof obj.lastDeferFloor === "number" && Number.isFinite(obj.lastDeferFloor)
      ? { lastDeferFloor: Math.max(0, Math.round(obj.lastDeferFloor)) }
      : {}),
    ...(typeof obj.lastTransitionFloor === "number" && Number.isFinite(obj.lastTransitionFloor)
      ? { lastTransitionFloor: Math.max(0, Math.round(obj.lastTransitionFloor)) }
      : {}),
    ...(typeof obj.statusReason === "string" && obj.statusReason.trim()
      ? { statusReason: obj.statusReason.trim().slice(0, 140) }
      : {}),
    ...(typeof obj.sourceMessageId === "string" && obj.sourceMessageId.trim()
      ? { sourceMessageId: obj.sourceMessageId.trim().slice(0, 64) }
      : {}),
  };
}

/**
 * Parses an optional `[DIRECTED_SEQ]` 2~4 beat draft from a Writers' Room assistant reply
 * while keeping normal discussion text, `[PROPOSAL]`, and `[SUGGEST_L3]` completely untouched.
 *
 * Supported formats:
 * 1) Multi-line block:
 *    [DIRECTED_SEQ] 序列标题
 *    1. 拍1目标｜台前切口
 *    2. 拍2目标｜台前切口
 *    (optional 3., 4.)
 * 2) Single-line compact format:
 *    [DIRECTED_SEQ] 序列标题 || 拍1目标｜台前切口 || 拍2目标｜台前切口
 */
export function parseDirectedDraftFromWritersRoom(rawText: string): {
  bodyText: string;
  draft: DirectedSequenceDraft | null;
} {
  const lines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
  const keptLines: string[] = [];
  let draft: DirectedSequenceDraft | null = null;

  const parseBeatLine = (raw: string): { goal: string; onstageCue: string } | null => {
    const clean = raw
      .replace(/^\s*(?:[-*•]\s*)?(?:第?\s*[1-4一二三四]\s*拍|[1-4][.)、:：])\s*/i, "")
      .trim();
    if (!clean) return null;
    const parts = clean.split(/\s*[|｜]\s*/).filter(Boolean);
    if (parts.length >= 2) {
      const goal = parts[0].replace(/^(?:目标|节点|阶段)\s*[:：]\s*/, "").trim().slice(0, 160);
      const onstageCue = parts
        .slice(1)
        .join("；")
        .replace(/^(?:台前切口|台前|切口|落点|提示)\s*[:：]\s*/, "")
        .trim()
        .slice(0, 260);
      if (goal || onstageCue) {
        return { goal: goal || onstageCue.slice(0, 120), onstageCue: onstageCue || goal };
      }
    }
    return { goal: clean.slice(0, 160), onstageCue: clean.slice(0, 260) };
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*\[\/DIRECTED_SEQ\]\s*$/i.test(line)) {
      i += 1;
      continue;
    }
    const headerMatch = line.match(/^\s*\[DIRECTED_SEQ\]\s*(.+)$/i);
    if (headerMatch && !draft) {
      const rest = headerMatch[1].trim();
      const inlineChunks = rest.split(/\s*\|\|\s*/).filter(Boolean);
      let title = (inlineChunks[0] || "").replace(/^[\[【(（]|[\]】)）]$/g, "").trim().slice(0, 80);
      const beats: Array<{ goal: string; onstageCue: string }> = [];

      if (inlineChunks.length >= 3) {
        for (const chunk of inlineChunks.slice(1)) {
          if (beats.length >= MAX_DIRECTED_BEATS) break;
          const parsed = parseBeatLine(chunk);
          if (parsed) beats.push(parsed);
        }
        i += 1;
      } else if (/\s*[|｜]\s*1[.)、:：]\s*/.test(rest)) {
        const pipeIdx = rest.search(/\s*[|｜]\s*1[.)、:：]\s*/);
        title = rest.slice(0, pipeIdx).replace(/^[\[【(（]|[\]】)）]$/g, "").trim().slice(0, 80);
        const inlineBody = rest.slice(pipeIdx).replace(/^\s*[|｜]\s*/, "");
        const numberedSegs = inlineBody
          .split(/(?=(?:^|\s)[1-9][.)、:：]\s*)/)
          .map((s) => s.trim())
          .filter(Boolean);
        for (const seg of numberedSegs) {
          if (beats.length >= MAX_DIRECTED_BEATS) break;
          const parsed = parseBeatLine(seg);
          if (parsed) beats.push(parsed);
        }
        i += 1;
      } else {
        i += 1;
        while (i < lines.length) {
          const nextLine = lines[i];
          if (/^\s*\[\/DIRECTED_SEQ\]\s*$/i.test(nextLine)) {
            i += 1;
            break;
          }
          if (/^\s*$/.test(nextLine)) {
            if (beats.length >= MIN_DIRECTED_BEATS) {
              i += 1;
              break;
            }
            i += 1;
            continue;
          }
          if (/^\s*\[(?:PROPOSAL|SUGGEST_L3|DIRECTED_SEQ)\]/i.test(nextLine)) {
            break;
          }
          if (/^\s*(?:[-*•]\s*)?(?:第?\s*[1-9一二三四五]\s*拍|[1-9][.)、:：])\s*/i.test(nextLine)) {
            if (beats.length < MAX_DIRECTED_BEATS) {
              const parsed = parseBeatLine(nextLine);
              if (parsed) beats.push(parsed);
            }
            i += 1;
            continue;
          }
          break;
        }
      }

      if (title && beats.length >= MIN_DIRECTED_BEATS) {
        draft = {
          id: `DIRDRAFT_${Date.now().toString(36)}`,
          title,
          beats: beats.slice(0, MAX_DIRECTED_BEATS),
        };
      }
      continue;
    }

    keptLines.push(line);
    i += 1;
  }

  return {
    bodyText: keptLines.join("\n").trim(),
    draft,
  };
}

function appendClosedFocusRecord(
  prev: FunnelClosedRecord[] | undefined,
  rec: FunnelClosedRecord
): FunnelClosedRecord[] {
  const list = Array.isArray(prev) ? prev.slice() : [];
  const filtered = list.filter(
    (it) => it.focus.trim().toLowerCase() !== rec.focus.trim().toLowerCase()
  );
  filtered.push(rec);
  return filtered.slice(-8);
}

/**
 * Activates a player-confirmed 2~4 beat Directed draft inside the unified NarrativeFunnelState.
 * Yields any active Candidate / Converged natural funnel focus without destroying world facts.
 */
export function activateDirectedSequence(
  prevFunnel: NarrativeFunnelState | undefined,
  draft: DirectedSequenceDraft,
  floorNow: number,
  sourceMessageId?: string
): NarrativeFunnelState {
  const base: NarrativeFunnelState = prevFunnel
    ? {
        mode: prevFunnel.mode,
        candidate: prevFunnel.candidate,
        converged: prevFunnel.converged,
        directed: prevFunnel.directed ?? null,
        recentClosedFocuses: prevFunnel.recentClosedFocuses ? [...prevFunnel.recentClosedFocuses] : [],
      }
    : { mode: "spread", candidate: null, converged: null, directed: null, recentClosedFocuses: [] };

  const cleanBeats = (draft.beats || [])
    .map((b) => ({
      goal: String(b.goal || "").trim().slice(0, 160),
      onstageCue: String(b.onstageCue || b.goal || "").trim().slice(0, 260),
    }))
    .filter((b) => Boolean(b.goal || b.onstageCue))
    .slice(0, MAX_DIRECTED_BEATS);

  if (cleanBeats.length < MIN_DIRECTED_BEATS) {
    return base;
  }

  const beats: DirectedBeat[] = cleanBeats.map((b, idx) => ({
    id: `BEAT_${idx + 1}`,
    index: idx,
    goal: b.goal || b.onstageCue.slice(0, 120),
    onstageCue: b.onstageCue || b.goal,
    status: idx === 0 ? "active" : "pending",
  }));

  const seq: DirectedSequenceState = {
    id: draft.adoptedSequenceId || `DIR_${floorNow}_${Date.now().toString(36).slice(-4)}`,
    title: String(draft.title || "圆桌授权推进序列").trim().slice(0, 80),
    beats,
    currentBeatIndex: 0,
    status: "active",
    createdFloor: Math.max(0, Math.round(floorNow)),
    activatedFloor: Math.max(0, Math.round(floorNow)),
    lastUpdatedFloor: Math.max(0, Math.round(floorNow)),
    deferCount: 0,
    ...(sourceMessageId ? { sourceMessageId } : {}),
  };

  return {
    mode: "directed",
    candidate: null,
    converged: null,
    directed: seq,
    recentClosedFocuses: base.recentClosedFocuses || [],
  };
}

export function getActiveDirectedBeat(
  funnel: NarrativeFunnelState | null | undefined
): { sequence: DirectedSequenceState; beat: DirectedBeat } | null {
  if (!funnel || funnel.mode !== "directed" || !funnel.directed) return null;
  const seq = funnel.directed;
  if (seq.status !== "active") return null;
  const beat = seq.beats[seq.currentBeatIndex];
  if (!beat || beat.status === "completed" || beat.status === "skipped_satisfied") {
    const nextPending = seq.beats.find((b) => b.status === "active" || b.status === "pending");
    if (!nextPending) return null;
    return { sequence: seq, beat: nextPending };
  }
  return { sequence: seq, beat };
}

export function pauseDirectedSequence(
  funnel: NarrativeFunnelState | undefined,
  floorNow: number,
  reason = "玩家手动暂停，已回归自然生态"
): NarrativeFunnelState {
  if (!funnel || !funnel.directed) {
    return funnel || { mode: "spread", candidate: null, converged: null, directed: null, recentClosedFocuses: [] };
  }
  const seq: DirectedSequenceState = {
    ...funnel.directed,
    beats: funnel.directed.beats.map((b) => ({ ...b })),
    status: "paused",
    lastUpdatedFloor: Math.max(0, Math.round(floorNow)),
    statusReason: reason.slice(0, 140),
  };
  return {
    ...funnel,
    mode: "spread",
    directed: seq,
  };
}

export function resumeDirectedSequence(
  funnel: NarrativeFunnelState | undefined,
  floorNow: number,
  beatIndex?: number
): NarrativeFunnelState {
  if (!funnel || !funnel.directed) {
    return funnel || { mode: "spread", candidate: null, converged: null, directed: null, recentClosedFocuses: [] };
  }
  const prev = funnel.directed;
  if (prev.status === "completed" || prev.status === "aborted") {
    return funnel;
  }
  const beats = prev.beats.map((b) => ({ ...b }));
  let targetIdx =
    typeof beatIndex === "number" && Number.isFinite(beatIndex)
      ? Math.max(0, Math.min(beats.length - 1, Math.round(beatIndex)))
      : prev.currentBeatIndex;
  // Never rewind onto an already completed beat; advance to first remaining uncompleted beat
  if (beats[targetIdx]?.status === "completed" || beats[targetIdx]?.status === "skipped_satisfied") {
    const nextIdx = beats.findIndex((b) => b.status === "active" || b.status === "pending");
    if (nextIdx < 0) {
      return {
        ...funnel,
        mode: "spread",
        directed: { ...prev, beats, status: "completed", lastUpdatedFloor: floorNow },
      };
    }
    targetIdx = nextIdx;
  }
  for (let i = 0; i < beats.length; i++) {
    if (i === targetIdx) {
      beats[i].status = "active";
    } else if (beats[i].status === "active") {
      beats[i].status = "pending";
    }
  }
  return {
    ...funnel,
    mode: "directed",
    candidate: null,
    converged: null,
    directed: {
      ...prev,
      beats,
      currentBeatIndex: targetIdx,
      status: "active",
      deferCount: 0,
      lastDeferFloor: undefined,
      lastUpdatedFloor: Math.max(0, Math.round(floorNow)),
      statusReason: undefined,
    },
  };
}

/**
 * Edits ONLY remaining uncompleted beats of a Directed sequence.
 * Completed / skipped_satisfied beats are strictly read-only to honor Anti-Retcon history.
 */
export function editDirectedRemainingBeats(
  funnel: NarrativeFunnelState | undefined,
  updatedRemaining: Array<{ goal: string; onstageCue?: string }>,
  floorNow: number,
  newTitle?: string
): NarrativeFunnelState {
  if (!funnel || !funnel.directed) {
    return funnel || { mode: "spread", candidate: null, converged: null, directed: null, recentClosedFocuses: [] };
  }
  const prev = funnel.directed;
  const lockedDone = prev.beats
    .filter((b) => b.status === "completed" || b.status === "skipped_satisfied")
    .map((b) => ({ ...b }));
  const maxRemaining = Math.max(0, MAX_DIRECTED_BEATS - lockedDone.length);
  const cleanedNew: DirectedBeat[] = (updatedRemaining || [])
    .map((b) => ({
      goal: String(b.goal || "").trim().slice(0, 160),
      onstageCue: String(b.onstageCue || b.goal || "").trim().slice(0, 260),
    }))
    .filter((b) => Boolean(b.goal || b.onstageCue))
    .slice(0, maxRemaining)
    .map((b, offset) => ({
      id: `BEAT_${lockedDone.length + offset + 1}`,
      index: lockedDone.length + offset,
      goal: b.goal || b.onstageCue.slice(0, 120),
      onstageCue: b.onstageCue || b.goal,
      status: offset === 0 && prev.status === "active" ? "active" : "pending",
    }));

  const merged = [...lockedDone, ...cleanedNew].map((b, idx) => ({ ...b, index: idx }));
  if (merged.length < MIN_DIRECTED_BEATS) {
    return funnel;
  }
  const nextIdx =
    cleanedNew.length > 0 ? lockedDone.length : Math.max(0, merged.length - 1);
  const nextStatus: DirectedSequenceStatus =
    cleanedNew.length === 0 ? "completed" : prev.status;

  return {
    ...funnel,
    mode: nextStatus === "active" ? "directed" : "spread",
    directed: {
      ...prev,
      title: newTitle && newTitle.trim() ? newTitle.trim().slice(0, 80) : prev.title,
      beats: merged,
      currentBeatIndex: nextIdx,
      status: nextStatus,
      deferCount: 0,
      lastDeferFloor: undefined,
      lastUpdatedFloor: Math.max(0, Math.round(floorNow)),
    },
  };
}

export function abortDirectedSequence(
  funnel: NarrativeFunnelState | undefined,
  floorNow: number,
  reason = "玩家中止序列，已回归自然生态"
): NarrativeFunnelState {
  if (!funnel || !funnel.directed) {
    return funnel || { mode: "spread", candidate: null, converged: null, directed: null, recentClosedFocuses: [] };
  }
  const seq: DirectedSequenceState = {
    ...funnel.directed,
    beats: funnel.directed.beats.map((b) => ({ ...b })),
    status: "aborted",
    lastUpdatedFloor: Math.max(0, Math.round(floorNow)),
    statusReason: reason.slice(0, 140),
  };
  return {
    ...funnel,
    mode: "spread",
    directed: seq,
    recentClosedFocuses: appendClosedFocusRecord(funnel.recentClosedFocuses, {
      focus: seq.title,
      floor: Math.max(0, Math.round(floorNow)),
      outcome: "aborted",
    }),
  };
}

export interface DirectedSyncContext {
  floorNow: number;
  hasExplicitDirectorNote?: boolean;
  nextStageMode?: SyncStageMode;
  isManualOverride?: boolean;
  playerStance?: PlayerStance;
  sceneShifted?: boolean;
}

/**
 * Deterministic Directed beat progression & autonomous drift governance on Sync.
 * - Omitted `step` (weak model) safely carries over with zero penalty.
 * - Explicit director note / manual pick / decelerate / climax_blank carry over without counting as detour.
 * - Same-floor Continue re-runs are idempotent (never double-advance a second beat on the same floor).
 * - Early breakthrough (`jumped_to`) marks intermediate beats `skipped_satisfied` and never rewinds.
 * - `off_track` / `playerStance === "withdrawing"` / >2 consecutive mild detours silently pause Directed
 *   and return the funnel to `Spread` with zero blocking popups.
 */
export function applyDirectedSyncStep(
  funnel: NarrativeFunnelState,
  step: SyncCheckResult["directed_step"] | undefined,
  ctx: DirectedSyncContext
): { funnel: NarrativeFunnelState; transition: string } {
  if (funnel.mode !== "directed" || !funnel.directed || funnel.directed.status !== "active") {
    return { funnel, transition: "noop" };
  }

  const prev = funnel.directed;
  const beats = prev.beats.map((b) => ({ ...b }));
  const curIdx = Math.max(0, Math.min(beats.length - 1, prev.currentBeatIndex));
  const floor = Math.max(0, Math.round(ctx.floorNow));

  // Idempotency guard for Continue re-verification on the exact same floor:
  // if this floor already transitioned a beat, never double-advance a second beat on the same floor.
  if (prev.lastTransitionFloor === floor) {
    return { funnel, transition: "idempotent_same_floor" };
  }

  // Player explicit withdrawal stance overrides everything -> silent pause into Spread
  if (ctx.playerStance === "withdrawing") {
    return {
      funnel: pauseDirectedSequence(
        funnel,
        floor,
        step?.reason || "玩家已明确抽身/改道，序列自动暂停并回归自然生态"
      ),
      transition: "auto_paused_withdrawing",
    };
  }

  // Player explicit director note, manual card pick, decelerate, or climax_blank:
  // yield this turn cleanly and carry over current beat WITHOUT counting against detour budget.
  if (
    ctx.hasExplicitDirectorNote ||
    ctx.isManualOverride ||
    ctx.nextStageMode === "decelerate" ||
    ctx.nextStageMode === "climax_blank"
  ) {
    return {
      funnel: {
        ...funnel,
        directed: {
          ...prev,
          beats,
          lastUpdatedFloor: floor,
        },
      },
      transition: "yield_carry_over",
    };
  }

  // Weak-model fallback: omitted or malformed `directed_step` -> safe zero-penalty carry-over
  if (!step || typeof step !== "object" || typeof step.action !== "string") {
    return {
      funnel: {
        ...funnel,
        directed: {
          ...prev,
          beats,
          lastUpdatedFloor: floor,
        },
      },
      transition: "weak_model_carry_over",
    };
  }

  const action = step.action.trim().toLowerCase();
  const note = typeof step.reason === "string" ? step.reason.trim().slice(0, 140) : "";

  if (action === "off_track") {
    return {
      funnel: pauseDirectedSequence(
        funnel,
        floor,
        note || "剧情已自然改道，序列已静默暂停并回归自然生态"
      ),
      transition: "auto_paused_off_track",
    };
  }

  if (action === "in_progress") {
    return {
      funnel: {
        ...funnel,
        directed: {
          ...prev,
          beats,
          deferCount: 0,
          lastDeferFloor: undefined,
          lastUpdatedFloor: floor,
        },
      },
      transition: "in_progress",
    };
  }

  if (action === "mild_detour") {
    // Idempotency guard: Continue / repeated Sync on the same floor must NEVER double-count detour turns
    if (prev.lastDeferFloor === floor) {
      return {
        funnel: {
          ...funnel,
          directed: {
            ...prev,
            beats,
            lastUpdatedFloor: floor,
          },
        },
        transition: "idempotent_same_floor_defer",
      };
    }
    const nextDefer = (prev.deferCount || 0) + 1;
    if (nextDefer > MAX_DIRECTED_DEFER_TURNS) {
      return {
        funnel: pauseDirectedSequence(
          funnel,
          floor,
          note || "连续顺延超窗，已静默暂停并回归自然生态"
        ),
        transition: "auto_paused_defer_exhausted",
      };
    }
    return {
      funnel: {
        ...funnel,
        directed: {
          ...prev,
          beats,
          deferCount: nextDefer,
          lastDeferFloor: floor,
          lastUpdatedFloor: floor,
        },
      },
      transition: `mild_detour_${nextDefer}`,
    };
  }

  if (action === "completed") {
    beats[curIdx] = {
      ...beats[curIdx],
      status: "completed",
      landedFloor: floor,
      ...(note ? { note } : {}),
    };
    const nextIdx = beats.findIndex((b, idx) => idx > curIdx && b.status === "pending");
    if (nextIdx < 0) {
      return {
        funnel: {
          ...funnel,
          mode: "spread",
          directed: {
            ...prev,
            beats,
            currentBeatIndex: curIdx,
            status: "completed",
            deferCount: 0,
            lastDeferFloor: undefined,
            lastUpdatedFloor: floor,
            lastTransitionFloor: floor,
            statusReason: note || "全部节拍已自然落地，回归自由生态",
          },
          recentClosedFocuses: appendClosedFocusRecord(funnel.recentClosedFocuses, {
            focus: prev.title,
            floor,
            outcome: "paid_off",
          }),
        },
        transition: "completed_sequence",
      };
    }
    beats[nextIdx] = { ...beats[nextIdx], status: "active" };
    return {
      funnel: {
        ...funnel,
        mode: "directed",
        directed: {
          ...prev,
          beats,
          currentBeatIndex: nextIdx,
          status: "active",
          deferCount: 0,
          lastDeferFloor: undefined,
          lastUpdatedFloor: floor,
          lastTransitionFloor: floor,
        },
      },
      transition: `advanced_to_${nextIdx + 1}`,
    };
  }

  if (action === "jumped_to") {
    // Sync outputs 1-based beat numbers in prompts (`next_beat: 3` -> index 2).
    // If invalid/out-of-range or backward (<= curIdx + 1), ignore safely to prevent weak-model corruption.
    const rawTarget = typeof step.next_beat === "number" && Number.isFinite(step.next_beat)
      ? Math.round(step.next_beat)
      : -1;
    // Allow jumping past the last beat (e.g. rawTarget === beats.length + 1) to signify early whole-sequence completion.
    if (rawTarget === beats.length + 1) {
      for (let i = curIdx; i < beats.length; i++) {
        beats[i] = {
          ...beats[i],
          status: i === curIdx ? "completed" : "skipped_satisfied",
          landedFloor: floor,
          ...(note ? { note } : {}),
        };
      }
      return {
        funnel: {
          ...funnel,
          mode: "spread",
          directed: {
            ...prev,
            beats,
            currentBeatIndex: beats.length - 1,
            status: "completed",
            deferCount: 0,
            lastDeferFloor: undefined,
            lastUpdatedFloor: floor,
            lastTransitionFloor: floor,
            statusReason: note || "玩家提前跨越并收束全部节拍，回归自由生态",
          },
          recentClosedFocuses: appendClosedFocusRecord(funnel.recentClosedFocuses, {
            focus: prev.title,
            floor,
            outcome: "paid_off",
          }),
        },
        transition: "jumped_completed_sequence",
      };
    }

    const targetIdx = rawTarget - 1;
    if (targetIdx <= curIdx || targetIdx >= beats.length) {
      // Invalid or backward index -> safe zero-penalty fallback
      return {
        funnel: {
          ...funnel,
          directed: {
            ...prev,
            beats,
            lastUpdatedFloor: floor,
          },
        },
        transition: "invalid_jump_ignored",
      };
    }

    for (let i = curIdx; i < targetIdx; i++) {
      beats[i] = {
        ...beats[i],
        status: i === curIdx ? "completed" : "skipped_satisfied",
        landedFloor: floor,
        ...(note ? { note } : {}),
      };
    }
    beats[targetIdx] = { ...beats[targetIdx], status: "active" };
    return {
      funnel: {
        ...funnel,
        mode: "directed",
        directed: {
          ...prev,
          beats,
          currentBeatIndex: targetIdx,
          status: "active",
          deferCount: 0,
          lastDeferFloor: undefined,
          lastUpdatedFloor: floor,
          lastTransitionFloor: floor,
        },
      },
      transition: `jumped_to_${targetIdx + 1}`,
    };
  }

  return { funnel, transition: "unknown_action_ignored" };
}

/**
 * Formats compact Sync context ONLY when a Directed sequence is active (0 bytes otherwise).
 * Completed / skipped beats are compressed to single-line goals without repeating old onstage cues;
 * active / pending beats omit redundant cue suffixes when cue equals goal.
 */
export function formatDirectedSyncBrief(funnel: NarrativeFunnelState | null | undefined): string {
  const active = getActiveDirectedBeat(funnel);
  if (!active) return "";
  const { sequence, beat } = active;
  const beatLines = sequence.beats.map((b, idx) => {
    const isDone = b.status === "completed" || b.status === "skipped_satisfied";
    const tag =
      b.status === "completed"
        ? "已完成"
        : b.status === "skipped_satisfied"
          ? "已跨越满足"
          : idx === sequence.currentBeatIndex
            ? "当前拍"
            : "待演";
    if (isDone) {
      return `  ${idx + 1}. [${tag}] ${b.goal}`;
    }
    const cueSuffix =
      b.onstageCue && b.onstageCue.trim() && b.onstageCue.trim() !== b.goal.trim()
        ? `（台前切口：${b.onstageCue}）`
        : "";
    return `  ${idx + 1}. [${tag}] ${b.goal}${cueSuffix}`;
  });
  return [
    `【玩家已确认的圆桌授权序列（Directed · 仅作轻轨道，玩家最新行为绝对优先）】`,
    `序列名：${sequence.title}（当前第 ${beat.index + 1}/${sequence.beats.length} 拍，已顺延 ${sequence.deferCount} 轮）`,
    ...beatLines,
  ].join("\n");
}
