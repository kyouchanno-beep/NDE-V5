import type { LedgerFactRecord, MacroBoard } from "../../nde-v5/types";
import type { State, World } from "./world";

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
  // An aftermath followed by the next volume can be the same ending.
  if (volumeEnd && phase === "aftermath" && last?.end === "aftermath" && last.volume === volume) return;
  const start = last?.floor ?? previous?.floor ?? -1;
  const pivot = before.lastBrainFloor;
  const facts = [...(before.dormantFacts ?? []), ...source.micro.recentFacts];
  // Look back across a real interval. A fresh box, a proposal, a changing
  // title, or even a new volume without intervening play creates no interval.
  const earlier = facts.some(f => confirmed(f) && f.floor >= 0 && f.floor <= pivot);
  const later = facts.some(f => confirmed(f) && f.source === "sync" && f.floor > Math.max(pivot, start) && f.floor <= floor);
  if (earlier && later) return { volume, end: volumeEnd ? "volume" : "aftermath" };
}
