import { extractCuratorChatTurns } from "../../curator/isolation";
import type { CuratorSourceBundle, OffscreenEcologyStore, WorldChronicleStore } from "../../curator/types";
import { normalizeProseForTimelineGuard } from "../../nde-v5/harvester";
import { computeBranchSig } from "../../nde-v5/ledger";
import type { HarvestedContext } from "../../nde-v5/types";
import { COMPOSITION_CANDIDATE_SPEC, type BrainPromptPairLike } from "../composition-playtest/candidate";
import {
  buildReunionBridgePacket,
  type BrainPrivateCandidatePacket,
  type LiveReunionContext,
  type ReunionCandidateBinding,
} from "../curator-reunion/reunion-bridge";

/** One reviewed proposal about one earlier interaction. The reference carries no story text. */
export interface ReunionReview {
  chronicleStore: WorldChronicleStore;
  offscreenStore: OffscreenEcologyStore;
  binding: ReunionCandidateBinding;
  liveContext: LiveReunionContext;
}

function sameProposal(review: ReunionReview, packet: BrainPrivateCandidatePacket): boolean {
  const { binding, offscreenStore } = review;
  // D joins by candidate ID. Also require the original isolated run, actor and evolution.
  const runs = offscreenStore.runs.filter(r =>
    r.reunionCandidates.some(c => c.id === packet.candidateId)
  );
  if (runs.length !== 1 || runs[0].baseFloor !== binding.sourceFingerprint.anchorFloor ||
      runs[0].runMode === "insufficient_context_abstained" || runs[0].isolationReceipt.productionStateMutated) return false;
  const run = runs[0];
  const original = run.reunionCandidates.find(c => c.id === packet.candidateId);
  const evolution = run.evolutions.find(e => e.id === packet.evolutionId);
  return packet.evolutionId === binding.evolutionId && original?.evolutionId === packet.evolutionId &&
    original.spoilerSafeSurfaceCue === packet.spoilerSafeSurfaceCue &&
    original.naturalTriggerCondition === packet.naturalTriggerCondition &&
    evolution?.runId === run.runId && evolution.actorNames.includes(packet.actorName) &&
    evolution.participationPolicy === packet.participationPolicy &&
    evolution.epistemicTier === "backstage_unrevealed" && !evolution.promotedToChronicle;
}

const heading = "【故人近况草稿 · 仅供 Brain 取舍】";

/**
 * Offline adapter AFTER A's Tick transform. Supply a fresh prompt, its matching harvest
 * and the current source together. Never cache a positive verdict across ticks.
 */
export function withReunion<T extends BrainPromptPairLike>(
  base: T,
  ctx: HarvestedContext,
  liveSource: CuratorSourceBundle,
  review?: ReunionReview
): T {
  if (!review) return base;
  const { binding, offscreenStore, chronicleStore, liveContext } = review;
  const { state, chatBindingKey } = liveSource;
  const floor = ctx.lastFloor;
  const turn = ctx.latestAssistantTurn;
  const candidates = offscreenStore.reunionCandidates.filter(c => c.id === binding.candidateId);
  if (candidates.length !== 1 || candidates[0].reviewStatus !== "approved_for_future_brain" ||
      !chatBindingKey || [ctx, state, chronicleStore, offscreenStore].some(s => s.chatBindingKey !== chatBindingKey) ||
      ctx.charName !== liveSource.charName || ctx.userName !== liveSource.userName ||
      floor !== liveSource.chat.length - 1 || floor !== state.micro.lastSyncedFloor ||
      floor !== chronicleStore.latestObservedFloor || turn?.floor !== floor || ctx.lastIsUser ||
      !ctx.recentTurns.length || !ctx.budgets?.totalChars || !state.enabled || !state.macro.initialized ||
      binding.sourceFingerprint.stateInputDigest === "none" || !binding.premises.length ||
      !Number.isFinite(liveContext.elapsedDays)) return base;

  const tail = "\n" + COMPOSITION_CANDIDATE_SPEC.userTailReplacement;
  if (!base.userPrompt.endsWith(tail) || base.userPrompt.includes(heading) ||
      !base.systemPrompt.includes(COMPOSITION_CANDIDATE_SPEC.systemBlock) ||
      !base.userPrompt.includes(`【当前楼层】F${floor} |`)) return base;

  // Only open the bridge on an explicit reference from this very turn. A name
  // or an outstanding promise alone creates no demand. Related IDs are absent
  // from Curator's public-state fingerprint, so always read the live ledger.
  const branchSig = computeBranchSig({
    chatBindingKey, floor, swipeId: turn.swipeId, proseAnchor: normalizeProseForTimelineGuard(turn.proseExcerpt),
  });
  if (state.micro.lastBranchSig && state.micro.lastBranchSig !== branchSig) return base;
  const linked = state.micro.recentFacts.filter(f =>
    f.floor === floor && f.swipeId === turn.swipeId && f.branchSig === branchSig &&
    f.epistemicType === "fact" && f.certainty === "confirmed" && !f.supersededById &&
    f.relatedIds?.length === 1 && turn.proseExcerpt.includes(f.fact)
  );
  if (!linked.length) return base;

  // Do not accept a caller's old "eligible" packet or a historical viewFloor.
  const current = buildReunionBridgePacket({
    liveSource, chronicleStore, offscreenStore, bindings: [binding], liveContext,
  });
  const packet = current.brainPrivatePackets[0];
  if (current.evaluatedAtFloor !== floor || packet?.bridgeStatus !== "eligible_for_brain_review" ||
      packet.trackBReviewStatus !== "approved_for_future_brain" || !sameProposal(review, packet)) return base;

  // D drops old annotations on a branch, swipe, source or state mismatch. Require
  // the CURRENT projection's open promise and departure, never the saved store alone.
  const view = current.playerVisibleView.chronicleProjection;
  const actor = view.characters.find(c => c.canonicalName === binding.actorName);
  const old = view.promises.find(p => p.parties.includes(binding.actorName));
  if (actor?.presenceStatus !== "explicitly_offscreen" || !old || old.status !== "open" ||
      old.observedUpToFloor !== floor || old.madeAtFloor > binding.sourceFingerprint.anchorFloor ||
      old.epistemicTier !== "pc_known" || !old.parties.includes(ctx.userName) ||
      !old.evidenceQuote.trim() ||
      old.madeAtFloor >= ctx.recentTurns[0].floor || base.userPrompt.includes(old.evidenceQuote)) return base;

  // Track B has no per-promise owner. Never choose between two dealings by
  // matching the actor, the floor or a substring of one combined quotation.
  if (view.promises.some(p => p !== old &&
      (p.parties.includes(binding.actorName) || p.madeAtFloor === old.madeAtFloor))) return base;
  const sources = view.events.filter(e => e.floor === old.madeAtFloor && e.turnRole === "user");
  if (sources.length !== 1) return base;
  const event = sources[0];
  if (event.epistemicTier !== "pc_known" || event.supersededById || !event.evidenceQuote ||
      !old.evidenceQuote.includes(event.evidenceQuote)) return base;
  const turns = new Map(extractCuratorChatTurns(liveSource.chat).map(t => [t.floor, t]));
  const original = turns.get(old.madeAtFloor);
  if (original?.role !== "user" || original.sourceKind !== "chat_prose" ||
      !original.prose.includes(old.evidenceQuote)) return base;
  // If the supplied harvest/preview belongs to another branch, do not splice into it.
  for (const t of ctx.recentTurns) {
    const currentTurn = turns.get(t.floor);
    if (currentTurn?.swipeId !== t.swipeId || currentTurn.role !== t.role ||
        !currentTurn.prose.includes(t.proseExcerpt) || !base.userPrompt.includes(t.proseExcerpt)) return base;
  }

  const relevant = linked.some(f => {
    if (f.relatedIds?.[0] !== event.id) return false;
    const here = view.events.find(e => e.id === f.id && e.floor === floor);
    return here?.provenanceKind === "direct_chat_prose" && here.evidenceQuote === f.fact &&
      here.epistemicTier === "reader_observed";
  });
  if (!relevant || !packet.naturalTriggerCondition.trim() || !packet.spoilerSafeSurfaceCue.trim() ||
      base.userPrompt.includes(packet.spoilerSafeSurfaceCue)) return base;

  // Only the player's verbatim line and the reviewed conditional cue. No audit
  // reasons, targetFocus, backstageContextForBrain, private evolution or raw store.
  const addition = [
    heading,
    `F${old.madeAtFloor} 玩家当时的原话（不代表现在仍同意） ${JSON.stringify(old.evidenceQuote)}`,
    `仅当 ${JSON.stringify(packet.naturalTriggerCondition)}，才考虑给${packet.actorName}留这个可能 ${JSON.stringify(packet.spoilerSafeSurfaceCue)}`,
    "设想未获正文证实，不能记为已发生。只在眼前自然相遇时让玩家自己发现变化，别追述场外经过。玩家拒绝、改道或已有别的办法就舍掉，不安排人追来。",
  ].join("\n");
  const userPrompt = base.userPrompt.slice(0, -tail.length) + "\n" + addition + "\n" + tail;
  if (userPrompt.length > ctx.budgets.totalChars) return base;
  return { ...base, userPrompt };
}
