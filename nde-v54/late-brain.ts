import { filterEligibleSparksByPrerequisites } from "./funnel";
import { computeDirectivesSig, hasUnappliedDirectiveChange } from "./state";
import * as premises from "./premises";
import type { PlotSupply, NdeV5State, SparkItem, SyncCheckResult } from "./types";

// This is a one-shot input to an ordinary Sync, never a second saved board.
// Engine identity invalidates it on chat switch, rewind, or a newer Brain run.
export interface LateIdeas {
  supply?: PlotSupply;
  baseFloor: number;
  directivesSig: string;
  session: string;
  sparks: SparkItem[];
}

export function collectLateIdeas(
  live: NdeV5State, draft: NdeV5State, baseFloor: number, directivesSig: string
): LateIdeas | undefined {
  const known = new Set(live.macro.sparks.map(s => s.id.toLowerCase()));
  const sparks = filterEligibleSparksByPrerequisites(draft.macro.sparks).filter(s =>
    s.sourceType !== "trace" && !known.has(s.id.toLowerCase())
  );
  const ideas = { baseFloor, directivesSig, session: live.chatSessionId, sparks };
  return sparks.length && canReview(live, ideas) ? ideas : undefined;
}

export function canReview(live: NdeV5State, ideas: LateIdeas): boolean {
  return live.enabled && live.chatSessionId === ideas.session &&
    (live.micro.topologyDriftFloor ?? -1) <= ideas.baseFloor &&
    live.macro.lastBrainFloor <= ideas.baseFloor &&
    live.macro.funnel?.mode !== "directed" &&
    !hasUnappliedDirectiveChange(live) &&
    computeDirectivesSig(live.directives) === ideas.directivesSig;
}

// With no answer this is only the prompt projection. With an answer rebuild
// against the current state, never against the state captured before the HTTP call.
export function reviewLateIdeas(
  live: NdeV5State, ideas?: LateIdeas, answer?: SyncCheckResult
): NdeV5State {
  if (!ideas || !canReview(live, ideas)) return live;
  if (answer && (answer.scene_shifted || answer.next_stage_mode !== "play_picks")) return live;
  const known = new Set([...live.macro.sparks, ...ideas.sparks].map(s => s.id));
  const picks = premises.picks(answer?.d0_pick_ids ?? [answer?.d0_pick_id || ""], known);
  const selected = new Set(picks.ids.filter(id => !picks.residual.has(id)));
  const excluded = new Set([
    ...live.macro.sparks.map(s => s.id),
    ...answer?.consumed_spark_ids ?? [], ...answer?.consumed_ids ?? [],
    ...answer?.expired_spark_ids ?? [], ...answer?.expired_ids ?? [],
    ...answer?.leaked_spark_ids ?? [],
  ].map(id => id.toLowerCase()));
  const add = ideas.sparks.filter(s => !excluded.has(s.id.toLowerCase()) &&
    (!answer || selected.has(s.id)));
  if (!add.length) return live;

  const macro = { ...live.macro };
  const micro = { ...live.micro };
  if (micro.staleOnstageDirection) {
    // Opening review of a withdrawn box must not revive its other cards or
    // previously muted stage direction and offstage ledgers.
    macro.sparks = macro.sparks.filter(s => s.status !== "available" || s.sourceType === "trace");
    macro.onstageDirection = "";
    macro.pacingNote = "";
    macro.hardLedgers = macro.hardLedgers?.map(l =>
      l.lastUpdatedFloor < (micro.topologyDriftFloor ?? -1) ? { ...l, onstageMuted: true } : l
    );
    micro.staleOnstageDirection = false;
  }
  const eligible = filterEligibleSparksByPrerequisites([...macro.sparks, ...add]);
  const approved = add.filter(s => eligible.includes(s));
  if (!approved.length) return live;
  macro.sparks = [...macro.sparks, ...approved];
  macro.intentionalEmptyBox = false;
  return { ...live, macro, micro };
}
