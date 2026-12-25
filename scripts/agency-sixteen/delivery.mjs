import { edit } from "../agency-ten/edit.mjs";

// Capture the plan in use when D0 is assembled, including a replacement of
// the provisional request. This is an ordering witness, not an HTTP receipt.
export function trackDelivery(source) {
  const { replace, done } = edit(source);
  replace("          injectedIds: [...selectedSparkIds],",
    `          injectedIds: [...selectedSparkIds],
          brainFloorAtSend: this.state.macro.lastBrainFloor,`);

  // auditForReply also supports historical catch-up by floor. Only the
  // matching active normal generation can invalidate a newer relation here.
  replace("            offeredPremises,\n            reviewedChoice,",
    `            offeredPremises,
            reviewedChoice,
            replyAuditId: isNewAssistantFloor && auditId && auditId === this.activeGenerationAuditId
              ? auditId : undefined,`);
  const fn = "  function applySyncResult(state, sync, floor, swipeId = 0, cooldownTurns = 5, options = {}) {";
  replace(fn,
    `  function arrivedAfterPrompt(sp, macro, entry) {
    return entry?.genType === "normal" && Number.isSafeInteger(entry.brainFloorAtSend) &&
      entry.brainFloorAtSend >= -1 && Number.isSafeInteger(sp.createdFloor) &&
      sp.createdFloor === macro.lastBrainFloor && sp.createdFloor > entry.brainFloorAtSend &&
      sp.sourceType !== "trace" && !sp.isSafeExit && !sp.stanceOnly && !sp.blockedLeak &&
      sp.shownCount === 0 && !(sp.lastShownFloor >= 0) &&
      Array.isArray(entry.injectedIds) && !entry.injectedIds.includes(sp.id);
  }
${fn}
    const sent = options.replyAuditId && state.d0AuditTrail?.find(e =>
      e.generationId === options.replyAuditId && !e.syncOutcome && (e.floor === floor || e.floor === floor - 1));`);
  // The eligibility and ambiguity checks in applySyncResult come first.
  // A free-text relation cannot safely be split into "still true" clauses.
  // Clear it at the source so the next Tick cannot re-import it as current.
  replace('        settledIds.push(sp.id);\n        sp.status = "consumed";',
    `        settledIds.push(sp.id);
        if (arrivedAfterPrompt(sp, next.macro, sent)) next.macro.arcWave.nonSpoilerGuard = "";
        sp.status = "consumed";`);

  // Link only the settled card on the corresponding floor. Missing evidence
  // (including older saves) is never upgraded to proof of a late delivery.
  replace('          const result = sp.status === "expired" ? "原办法失效" : "原事已核销";',
    `          const outcome = state.d0AuditTrail?.find(e => e.floor === sp.reviewFromFloor &&
            e.syncOutcome?.ok && e.syncOutcome.floor === e.floor && e.syncOutcome.consumedIds?.includes(sp.id));
          const result = sp.status === "expired" ? "原办法失效"
            : arrivedAfterPrompt(sp, state.macro, outcome) ? "核销时本卡尚未递过·编排晚于该轮提示"
            : sp.shownCount ? "有投递记录·已核销" : "已核销·未见投递记录";`);
  return done();
}
