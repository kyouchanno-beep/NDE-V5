import { edit } from "../agency-ten/edit.mjs";

// A late draft covers what was available when it was written. Its review
// is not a new plan for players who have since taken up a different pursuit.
export function prepareNext(source) {
  const { replace, done } = edit(source);
  const marker = "  function plotSupply(macro) {";
  replace(marker, `  function newPlaySinceDraft(state, ctx) {
    const { micro, macro } = state;
    const draft = micro.lateReview?.baseFloor;
    const f = macro.funnel;
    const lead = f?.mode === "converged" && f.converged;
    const last = micro.lastSyncedFloor;
    if (!Number.isSafeInteger(draft) || draft < macro.lastBrainFloor || !lead ||
        lead.lastActiveFloor !== last || ctx.latestAssistantTurn?.floor !== last ||
        !(lead.enteredFloor > draft) || !playerFocus.review(f, ctx).pair) return false;
    // Adjacent pairs slide as a pursuit continues. Look at the pair
    // that formed it, not just the latest two replies on the same line.
    const entry = lead.enteredFloor;
    const t = deliveredScene(ctx.recentTurns, entry);
    const first = entry === last ? lead : t && state.checkpoints?.find(c =>
      c.floor === entry && c.swipeId === t.swipeId && c.micro.lastSyncedFloor === entry
    )?.macro.funnel?.converged;
    if (!t || first?.enteredFloor !== entry || !(first.choice?.origin?.[0] > draft) ||
        !(lead.choice?.origin?.[0] > draft)) return false;
    return isLiveSceneContinue(micro) && micro.lastPartnerWakeDecision === "no" &&
      !micro.pendingTopologyChange && !micro.staleOnstageDirection &&
      !ctx.hasExplicitDirectorNote && !hasUnappliedDirectiveChange(state) &&
      !macro.intentionalEmptyBox && !micro.unreviewedUnlockedSparkIds?.length &&
      !plotSupply(macro).ordinary;
  }
${marker}`);
  replace("micro.lateReview = { turn: micro.turnsSinceBrain, ...review.supply };",
    "micro.lateReview = { turn: micro.turnsSinceBrain, ...review.supply, baseFloor: review.baseFloor };");
  // Only withdraw a duplicate-suppression receipt on a newly settled
  // choice. Keep the normal trigger, cooldown, concurrency, and opt-outs.
  const save = "        this.state = saveFloorCheckpoint(applied.state, latest.floor, latest.swipeId);";
  replace(save, `        if (!manual && isNewAssistantFloor && this.apiSettings.brainTriggerMode === "auto" &&
            !wakeupOpts.controllerChanged && !hasNewWb && newPlaySinceDraft(settled, hCtx)) {
          delete micro.lateReview;
          prepareAhead = true;
        }
${save}`);
  // A timely passive refill must not overrule Sync's live_scene. A late
  // answer still gets the existing recheck, never an automatic merge.
  replace('this.state.micro.lastPartnerWakeDecision === "soft" && !hCtx.hasExplicitDirectorNote &&',
    `(this.state.micro.lastPartnerWakeDecision === "soft" ||
           this.state.micro.lastPartnerWakeDecision === "no" && isLiveSceneContinue(this.state.micro)) &&
          !hCtx.hasExplicitDirectorNote &&`);
  return done();
}
