import { edit } from "../agency-ten/edit.mjs";

// The same scene can remain playable after its opening has been used up.
// A reminder by itself is neither a new opportunity nor evidence of interest.
export function handoff(source) {
  const { replace, done } = edit(source);
  const marker = '  function isLiveSceneContinue(micro) {';
  replace(marker, `  function renewedPlay(state) {
    const { micro, macro } = state;
    const floor = micro.lastSyncedFloor;
    if (!(floor > macro.lastBrainFloor) || micro.pendingTopologyChange ||
        isManualPickReason(micro) || isManualBlankReason(micro)) return [];
    const soft = micro.lastPartnerWakeDecision === "soft" && micro.nextD0Action === "keep_blank";
    if (!soft && (micro.nextD0Action !== "pick" || micro.staleOnstageDirection)) return [];
    const available = filterEligibleSparksByPrerequisites(macro.sparks);
    const renewed = s => !s.isSafeExit && s.sourceType !== "trace" && s.inProgress &&
      s.inProgressFloor === floor && !premises.needsReview(s, micro.topologyDriftFloor);
    if (soft) return available.filter(renewed);
    const picks = micro.nextD0PickIds?.length ? micro.nextD0PickIds : [micro.nextD0PickId];
    const cards = picks.map(id => available.find(s => s.id === id)).filter(s => s?.sourceType !== "trace");
    return cards.every(s => s && renewed(s)) ? cards : [];
  }
  // The two inputs may concern a different scene from the one started by
  // the prose. Check the first settlement too, using the active swipe.
  function sharedPlay(state, ctx, funnel) {
    const focus = funnel.mode === "converged" && funnel.converged;
    if (!focus || focus.lastActiveFloor !== state.micro.lastSyncedFloor ||
        !playerFocus.review(funnel, ctx).pair) return [];
    const start = focus.landedL0Floors?.[0];
    const origin = ctx.recentTurns.find(t => t.floor === start && t.role === "assistant");
    if (!origin || origin.wasTruncated || !Number.isSafeInteger(origin.swipeId)) return [];
    const cp = state.checkpoints?.find(c => c.floor === start && c.swipeId === origin.swipeId);
    if (!cp || cp.micro.lastSyncedFloor !== start || cp.macro.lastBrainFloor !== state.macro.lastBrainFloor)
      return [];
    return renewedPlay(state).filter(s => cp.macro.sparks.some(p =>
      p.id === s.id && p.createdFloor === s.createdFloor && p.status === "available" &&
      !p.blockedLeak && p.inProgress && p.inProgressFloor === start)).map(s => s.id);
  }
` + marker);

  // This is a suggestion to Sync, never an activation. Keep the normal
  // replan_now wire contract, cooldown, manual controls and rejection path.
  const sparse = "    const needsPlayerStance = canAsk || hasActiveDirected || hasActiveHardLedgers;";
  replace(sparse, sparse + `
    const ongoingIds = choice?.active && latest && !_allMissedFloors.length &&
        state.micro.nextD0Action === "pick" && !state.macro.pendingRejectedReplan && !hasUnappliedDirectiveChange(state) &&
        !isStaleBoxAwaitingReplan && latest.floor > state.micro.lastSyncedFloor && !latest.wasTruncated
        ? sharedPlay(state, ctx, syncFunnel) : [];
    if (ongoingIds.length) choice.ticket.ongoingIds = ongoingIds;`);
  replace("      JSON.stringify(activeSparks),\n      recentFactsBrief ?",
    `      JSON.stringify(activeSparks),
      ongoingIds.length
        ? "上回仍在续演。先核对玩家追的是否就是这件事。本轮若因本人参与，人物已经改变后面的打算，眼前无需递新卡，旧安排又接不住这个变化，可趁现场能自己演时选 replan_now。简报只说谁因何改了什么。仅仅玩得投入或另有约定，照常接戏。"
        : "",
      recentFactsBrief ?`);

  // A Tick can also arrive for other reasons. Do not tell the writer the
  // two choices refer to the card, or that its proposal actually happened.
  replace('    const sceneHandoff = freeToPlan && isLiveSceneContinue(state.micro) &&\n      ctx.latestAssistantTurn?.floor === state.micro.lastSyncedFloor',
    `    const currentScene = freeToPlan && !ctx.hasExplicitDirectorNote &&
      ctx.latestAssistantTurn?.floor === state.micro.lastSyncedFloor;
    const sceneHandoff = currentScene && renewedPlay(state).length
      ? "【现场仍在进行】核对眼前这件事和玩家在追的是否相同。凭当事人实际见到的变化，他自己会为下一次做什么，让玩家有兴趣再来，或这回就能试出不同？保留别处仍有来由的机会，不抢现场应答，不押注结果。若并未改变就照常。"
      : currentScene && isLiveSceneContinue(state.micro)`);
  replace("核销只防重演，不能证明投递或采纳。按实际发生的事重看各人的打算，过时的开头和已被拒绝的事放下。",
    "核销只防重演，不证明投递或采纳。起手不等于整件事照办。对照最新原话和实演，旧做法失效或遭拒就放下。仍有人能独立办的事，按他现在的条件重新取舍。");
  return done();
}
