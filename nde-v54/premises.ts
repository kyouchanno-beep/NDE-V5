import type { SparkItem, NdeV5State } from "./types";

type Card = SparkItem;
type Picks = { ids: string[]; reviewed: Set<string>; residual: Set<string> };

// Temporary, private to a single outgoing Sync request. An edit while Sync
// is in flight can't borrow the verdict on a different version of the card.
export function version(s: Card, state: NdeV5State, floor: number | undefined) {
  return JSON.stringify([
    state.chatSessionId, state.chatBindingKey, floor, state.micro.topologyDriftFloor,
    s.reviewedPremiseAt, s.requiresSparkIds, s.funnelLayer, s.focusTag, s.createdFloor, s.sourceType, s.onstage_spark, s.trigger_hint,
    s.characterStance, s.stanceOnly, s.inProgress, s.isSafeExit]);
}

// Only d0_pick_ids accepts a scope prefix. Keep the actual ID everywhere
// else, including exposure counts, prerequisites, and post-reply settlement.
export function picks(tokens: string[], known: Set<string>): Picks {
  const ids: string[] = [], reviewed = new Set<string>(), residual = new Set<string>();
  for (const token of tokens) {
    const id = token.slice(1);
    const marked = (token[0] === "+" || token[0] === "~") && !known.has(token) && known.has(id);
    if (marked) {
      reviewed.add(id);
      if (token[0] === "~") residual.add(id);
    }
    ids.push(marked ? id : token);
  }
  return { ids, reviewed, residual };
}

export function needsReview(s: Card, drift = -1) {
  return drift >= 0 && (!Number.isSafeInteger(s.reviewedPremiseAt) || s.reviewedPremiseAt! < drift);
}

export function hint(s: Card, drift = -1) {
  return needsReview(s, drift) ? "（场面已变，核清整张仍适用才选）" : "";
}

// A new assistant message can already be visible while the settlement of
// that very message is still in flight. Don't wait or mutate the live box.
export function pendingView(state: NdeV5State, latest: number | undefined, directed: boolean): NdeV5State {
  const { micro, macro } = state;
  if (latest === undefined || latest <= Math.max(micro.lastSyncedFloor, macro.lastBrainFloor) ||
      directed || micro.nextD0ReasonCode === "manual_pick" || micro.nextD0ReasonCode === "manual_keep_blank")
    return state;
  return {
    ...state,
    micro: { ...micro, staleOnstageDirection: true, nextD0Action: "keep_blank",
      nextD0ReasonCode: "live_scene_continue", nextD0PickIds: [], nextD0PickId: "" },
  };
}

// A world change can call for an immediate rewrite while several ideas are
// still unused. Let the same Sync quote their reusable means. Excerpts
// cannot change what was played, settle a fact or become a D0 pick.
export type DraftExcerpts = (s: Card, state: NdeV5State, floor: number, before?: NdeV5State) => string | undefined;

export function canExcerpt(s: Card) {
  return s.status === "available" && !s.inProgress && !s.blockedLeak && !s.stanceOnly &&
    s.sourceType !== "trace" && !s.isSafeExit;
}

// Check the receipt against the live input to *this* settlement. The same
// reply can change both scene-review stamps. Neither is a card edit. Never
// do this rebinding across an await, a different session, or for a D0 pick.
function sameOffer(card: Card, state: NdeV5State, floor: number, ticket?: string, before = state) {
  if (!ticket || !canExcerpt(card) || state.micro.lastSyncedFloor !== floor ||
      state.macro.sparks.filter(x => x.id === card.id).length !== 1) return false;
  if (before === state) return ticket === version(card, state, floor);
  const source = before.macro.sparks.filter(x => x.id === card.id);
  if (before.chatSessionId !== state.chatSessionId || before.chatBindingKey !== state.chatBindingKey ||
      source.length !== 1 || !canExcerpt(source[0]) || ticket !== version(source[0], before, floor)) return false;
  return ticket === version({ ...card, reviewedPremiseAt: source[0].reviewedPremiseAt }, before, floor);
}

// Only called on the newly settled copy, before publishing a checkpoint or
// updating the prompt bridge. A route change is already asking for a fresh
// plan. Don't stage an unopened proposal from the previous route while the
// writer is busy, or revive it on a failed request / NO-OP. Preserve it for
// private review on exactly the same basis as other retired cards.
export function handBackUnopened(state: NdeV5State, offered: ReadonlyMap<string, string>, excerpts?: DraftExcerpts,
    before = state) {
  const { micro, macro } = state;
  if (micro.nextD0ReasonCode === "manual_pick" || micro.nextD0ReasonCode === "manual_keep_blank") return;
  const held = new Set<string>();
  for (const card of macro.sparks) {
    if (card.shownCount !== 0 || card.lastShownFloor != null ||
        !sameOffer(card, state, micro.lastSyncedFloor, offered.get(card.id), before)) continue;
    card.redraft = { idea: excerpts?.(card, state, micro.lastSyncedFloor, before) };
    card.reviewFromFloor = micro.lastSyncedFloor;
    card.status = "expired";
    held.add(card.id);
  }
  if (!held.size || micro.nextD0Action !== "pick") return;
  const picks = micro.nextD0PickIds?.length ? micro.nextD0PickIds : [micro.nextD0PickId];
  if (!picks.some(id => held.has(id))) return;
  const kept = picks.filter(id => !held.has(id));
  micro.nextD0PickIds = kept;
  micro.nextD0PickId = kept[0] || "";
  if (!kept.length) {
    micro.nextD0Action = "auto";
    micro.nextD0ReasonCode = undefined;
    micro.nextD0Reason = "世界书切换，未出场的旧提案交编剧重排";
  }
}

export function draftExcerpts(offered: ReadonlyMap<string, string>, raw: unknown): DraftExcerpts | undefined {
  if (!Array.isArray(raw) || !raw.length) return;
  return (card, state, floor, before) => {
    if (!sameOffer(card, state, floor, offered.get(card.id), before)) return;
    const rows = raw.filter(x => x?.id === card.id);
    if (rows.length !== 1) return;
    const parts: unknown = rows[0].parts;
    if (!Array.isArray(parts) || !parts.length) return;
    let pos = 0;
    for (const part of parts) {
      if (typeof part !== "string" || !part.trim()) return;
      const found = card.onstage_spark.indexOf(part, pos);
      if (found < 0) return;
      pos = found + part.length;
    }
    // Keep omissions visible. In particular, never concatenate quotations
    // to manufacture a new sentence or treat them as proof of an event.
    return "未演办法片段（可能有省略，勿作已知）" + JSON.stringify(parts);
  };
}
