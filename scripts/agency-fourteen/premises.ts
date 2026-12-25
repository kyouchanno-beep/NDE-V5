import type { SparkItem, NdeV5State } from "../../nde-v5/types";

type Card = SparkItem & { stanceOnly?: boolean; reviewedPremiseAt?: number };
type Picks = { ids: string[]; reviewed: Set<string>; residual: Set<string> };

// Temporary, private to a single outgoing Sync request. An edit while Sync
// is in flight can't borrow the verdict on a different version of the card.
export function version(s: Card) {
  return JSON.stringify([s.createdFloor, s.sourceType, s.onstage_spark, s.trigger_hint,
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

export function needsReview(s: Card, drift: number) {
  return drift >= 0 && (!Number.isSafeInteger(s.reviewedPremiseAt) || s.reviewedPremiseAt! < drift);
}

export function hint(s: Card, drift: number) {
  if (!needsReview(s, drift)) return "";
  return " 照递选 +" + s.id +
    (s.sourceType !== "trace" && s.characterStance?.trim() ? "，撤原办法仅递 stance 选 ~" + s.id : "");
}

// Mutate the settlement copy only. An expired method must not unlock a
// dependent proposal even if the remaining, independent opportunity plays out.
export function retainStance(s: Card) {
  if (s.stanceOnly) return true;
  if (s.sourceType === "trace" || !s.characterStance?.trim()) return false;
  s.onstage_spark = s.characterStance;
  delete s.characterStance;
  s.trigger_hint = "";
  s.stanceOnly = true;
  return true;
}

// A new assistant message can already be visible while the settlement of
// that very message is still in flight. Don't wait or mutate the live box.
export function pendingView(state: NdeV5State, latest: number | undefined, directed: boolean) {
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
