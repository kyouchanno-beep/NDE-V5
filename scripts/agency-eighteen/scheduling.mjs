import { edit } from "../agency-ten/edit.mjs";

// Install at build time in the two independent browser scripts. Reuse the
// existing recheck and floor identity. A forecast is not a withdrawal.
export function scheduling(source) {
  const { replace, block, done } = edit(source);
  replace("      ongoingIds.length\n        ? \"上回仍在续演",
    "      ongoingIds.length && options.offerPreparation !== false\n        ? \"上回仍在续演");
  replace("          offeredPremises,\n          d0PressureMode:",
    '          offeredPremises,\n          offerPreparation: !manual && this.apiSettings.brainTriggerMode === "auto" && !controllerChanged && !hasNewWb,\n          d0PressureMode:');

  // Make this decision before saving the checkpoint, including when no
  // request will run. Never restore a stale box, expired card or old pick.
  const save = "        this.state = saveFloorCheckpoint(applied.state, latest.floor, latest.swipeId);";
  replace("      let reviewedChoice;\n      const offeredPremises",
    "      let reviewedChoice, prepareAhead = false;\n      const offeredPremises");
  block("        const prepareAhead = !manual", "        void this.runBrain(wake.kind, false, wake.reason, prepareAhead", "");
  replace(save, `        const settled = applied.state;
        const micro = settled.micro;
        prepareAhead = !manual && isNewAssistantFloor && reviewedChoice?.ongoingIds?.length &&
          !wakeupOpts.controllerChanged && !hasNewWb && !this.state.micro.staleOnstageDirection &&
          !this.state.micro.pendingTopologyChange && !hasUnappliedDirectiveChange(settled) &&
          syncObj.next_stage_mode === "replan_now" && syncObj.scene_shifted === false &&
          micro.lastPartnerWakeDecision === "soft" && !micro.pendingTopologyChange &&
          sharedPlay(settled, hCtx, settled.macro.funnel).some(id => reviewedChoice.ongoingIds.includes(id));
        if (prepareAhead) {
          micro.staleOnstageDirection = false;
          micro.nextD0ReasonCode = "live_scene_continue";
          micro.nextD0Reason = "现场仍在续演，其他机会按原条件候场";
          if (this.apiSettings.brainTriggerMode !== "auto") {
            micro.lastPartnerWakeDecision = "no";
            micro.lastPartnerWakeReason = "";
          }
        }
        // The answer may report a shift AND choose to continue the scene.
        // Count what was available to that request, never admit a card
        // just because Sync saw it. Later shifts invalidate this receipt.
        if (syncObj.scene_shifted || wakeupOpts.controllerChanged || hasNewWb) delete micro.lateReview;
        if (review?.supply && isNewAssistantFloor && !wakeupOpts.controllerChanged && !hasNewWb &&
            !micro.staleOnstageDirection && micro.lastPartnerWakeDecision === "no" &&
            canReview(this.state, review) && settled.macro.funnel?.mode !== "directed") {
          micro.lateReview = { turn: micro.turnsSinceBrain, ...review.supply };
        }
${save}`);

  // Keep the foreground in live_scene while a soft preparation is
  // pending. An obsolete or urgent plan still suppresses its direction.
  const blank = '    const isReplanKeepBlank = rawKeepBlank && !isManualKeepBlank && !isDirectiveFreezeBlankNow && state.micro.lastPartnerWakeDecision !== "no";';
  replace(blank, `    const preparing = state.micro.lastPartnerWakeDecision === "soft" &&
      !state.micro.staleOnstageDirection && !state.micro.pendingTopologyChange && isLiveSceneContinue(state.micro);
    const isReplanKeepBlank = rawKeepBlank && !isManualKeepBlank && !isDirectiveFreezeBlankNow &&
      !preparing && state.micro.lastPartnerWakeDecision !== "no";`);

  // Only a valid late plan offered to a successful Sync can pay for a
  // passive refresh. Remember supply at origin, not the projected union.
  // Reuse the user's cooldown, not the lifespan of a fully accepted plan.
  const evaluate = "  function evaluateBrainWakeup(state, apiSettings, currentAssistantFloor, hasNewWorldbookEntries, options = {}) {";
  replace(evaluate, `  function plotSupply(macro) {
    const cards = filterEligibleSparksByPrerequisites(macro.sparks).filter(s => s.sourceType !== "trace");
    return { total: cards.length, ordinary: cards.filter(s => !s.isSafeExit).length };
  }
${evaluate}`);
  const capture = "      const isAutoDirectiveReplan = !manual && hasUnappliedDirectiveChange(this.state);";
  replace(capture, capture + '\n      const supply = kind === "brain_tick" ? plotSupply(this.state.macro) : undefined;');
  const late = "          this.lateIdeas = collectLateIdeas(this.state, outcome.state, baseFloor, directivesSigSnapshot);";
  replace(late, late + "\n          if (this.lateIdeas) this.lateIdeas.supply = supply;");
  // A full merge (including an accepted NO-OP) owns the normal clock again.
  replace("      next.micro.turnsSinceBrain = 0;\n      next.micro.lastTurnCountedFloor",
    "      delete next.micro.lateReview;\n      next.micro.turnsSinceBrain = 0;\n      next.micro.lastTurnCountedFloor");
  const reset = "    next.micro.turnsSinceBrain = directivesChangedMidFlight ?";
  replace(reset, "    delete next.micro.lateReview;\n" + reset);

  // Do not delay a newly depleted box, a request from Sync, a directive,
  // a change of scene/world book or a genuine focus wake.
  const max = "    const maxLifespan = Math.max(cooldownTurns, SLOT_CAPS.BLUEPRINT_MAX_LIFESPAN);";
  replace(max, max + `
    const last = state.micro.lateReview;
    const since = state.micro.turnsSinceBrain - last?.turn;
    const { total: usableTotalSparks, ordinary: usableOrdinarySparks } = plotSupply(state.macro);
    const lowStock = usableOrdinarySparks <= 1;
    const reviewed = last && Number.isSafeInteger(since) && since >= 0 && since < cooldownTurns &&
      !hasNewWorldbookEntries && !state.micro.pendingConvergePierce &&
      !state.micro.staleOnstageDirection && state.micro.lastPartnerWakeDecision === "no" &&
      (!lowStock || usableOrdinarySparks >= last.ordinary && (usableTotalSparks > 0 || !last.total));`);
  replace(`    const availableSparks = filterEligibleSparksByPrerequisites(state.macro.sparks).filter(
      (s) => s.sourceType !== "trace"
    );
    const usableTotalSparks = availableSparks.length;
    const usableOrdinarySparks = availableSparks.filter((s) => !s.isSafeExit).length;`,
    `    if (reviewed) {
      return { shouldWake: false, kind: "none", reason: "场记已核过迟到的新稿，沿用原冷静期，暂不重复补给" };
    }`);
  replace('if (state.micro.turnsSinceBrain >= maxLifespan && latestTension !== "peak")',
    'if (!reviewed && state.micro.turnsSinceBrain >= maxLifespan && latestTension !== "peak")');
  replace('    if (usableOrdinarySparks <= 1) {', '    if (lowStock) {');
  return done();
}
