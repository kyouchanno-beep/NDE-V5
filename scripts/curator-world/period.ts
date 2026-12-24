import type { LedgerFactRecord, MacroBoard } from "../../nde-v5/types";
import type { State, World } from "./world";
import type { Review } from "./retention";

// The compiler may replace its whole plan on every tick. Only a change in
// the *accepted* arc identifies an occasion to look back. Nothing else from
// the new draft is passed to the independent simulation.
export type Period = { volume: number; end: "aftermath" | "volume" };
export type Survey = Period & { floor: number };

export function confirmed(f: LedgerFactRecord) {
  return !f.supersededById && f.epistemicType === "fact" && f.certainty === "confirmed";
}

export function periodAt(
  source: State,
  committed: MacroBoard,
  floor: number,
  previous?: World,
  attempted?: Survey,
  review?: Review,
): Period | undefined {
  const before = source.macro;
  if (!before.initialized || before.lastBrainFloor < 0 || before.lastBrainFloor >= floor ||
    committed.lastBrainFloor !== floor) return;
  const { volumeNumber: volume, tidalPhase: phase } = before.arcWave;
  const next = committed.arcWave;
  const volumeEnd = next.volumeNumber === volume + 1 && committed.volumeStartFloor === floor;
  const settled = next.volumeNumber === volume && next.tidalPhase === "aftermath" &&
    (phase === "rising" || phase === "peak");
  if (!volumeEnd && !settled) return;

  const last = attempted && attempted.floor >= (previous?.floor ?? -1)
    ? attempted
    : previous?.period && { ...previous.period, floor: previous.floor };
  const start = last?.floor ?? previous?.floor ?? -1;
  const pivot = before.lastBrainFloor;
  const facts = [...(before.dormantFacts ?? []), ...source.micro.recentFacts];
  // Look back across a real interval. A fresh box, a proposal, a changing
  // title, or even a new volume without intervening play creates no interval.
  const earlier = facts.some(f => confirmed(f) && f.floor >= 0 && f.floor <= pivot);
  const later = facts.filter(f => confirmed(f) && f.source === "sync" && f.floor > Math.max(pivot, start) && f.floor <= floor);
  if (!earlier || !later.length) return;
  // A volume title alone does not start a second interval. Revisit a
  // closure only if Sync actually invalidated the previous scene and
  // confirmed new play involving someone with unfinished business.
  // Participation is a reason to check, never proof of knowledge/action.
  if (volumeEnd && phase === "aftermath" && last?.end === "aftermath" && last.volume === volume) {
    const micro = source.micro;
    if (!micro.pendingTopologyChange || !micro.staleOnstageDirection || micro.topologyDriftFloor !== floor) return;
    const involved = new Set(later.filter(f => f.floor === floor).flatMap(f => f.involvedEntities ?? []));
    if (!previous?.entries.some(e => e.kind === "pursuit" && e.endedAt === undefined && involved.has(e.actor)) &&
        !review?.entries.some(e => e.kind === "pursuit" && involved.has(e.actor))) return;
  }
  return { volume, end: volumeEnd ? "volume" : "aftermath" };
}
