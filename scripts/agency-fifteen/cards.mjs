import { edit } from "../agency-ten/edit.mjs";

// Keep the old prefix decoder only at intake. No prefix can authorise
// delivery. A historical partial pick explicitly withdrew the method.
function review({ replace, block }) {
  replace("    retainStance: () => retainStance,\n", "");
  block("  function hint(s, drift) {", "  function pendingView(state, latest, directed) {",
    `  function hint(s, drift) {
    return needsReview(s, drift) ? "（场面已变，核清整张仍适用才选）" : "";
  }
`);
  replace("  function version(s) {\n    return JSON.stringify([\n      s.createdFloor,",
    `  function version(s, state, floor) {
    return JSON.stringify([
      state.chatSessionId, state.chatBindingKey, floor, state.micro.topologyDriftFloor,
      s.reviewedPremiseAt, s.requiresSparkIds, s.funnelLayer, s.focusTag,
      s.createdFloor,`);
  replace("options.offeredPremises?.set(s.id, premises.version(s));",
    "options.offeredPremises?.set(s.id, premises.version(s, state, latest?.floor));");
  replace("options.offeredPremises.get(s.id) === premises.version(s)",
    "options.offeredPremises.get(s.id) === premises.version(s, state, floor)");
  replace('        type: (s.stanceOnly ? "spark(只余公开处境，旧办法已撤)" : isTrace ?',
    '        type: (isTrace ?');
  replace('if (!spark || spark.status !== "available" || spark.blockedLeak) return false;',
    'if (!spark || spark.status !== "available" || spark.blockedLeak || spark.stanceOnly) return false;');
  replace('if (other.status !== "available" || other.blockedLeak) continue;',
    'if (other.status !== "available" || other.blockedLeak || other.stanceOnly) continue;');
  replace('          if (consumedSet.has(sp.id) || !premises.retainStance(sp)) expiredSet.add(sp.id);',
    '          expiredSet.add(sp.id);');
  replace('        if (!ambiguous.has(sp.id) && request.residual.has(sp.id) && !expiredSet.has(sp.id)) {',
    '        if (request.residual.has(sp.id) && !expiredSet.has(sp.id)) {');
  replace('        if (sp.stanceOnly && (consumedSet.has(sp.id) || expiredSet.has(sp.id))) sp.characterStance = sp.onstage_spark;\n', "");
  replace('    const selected = new Set(premises.picks(answer?.d0_pick_ids ?? [answer?.d0_pick_id || ""], known).ids);',
    `    const picks = premises.picks(answer?.d0_pick_ids ?? [answer?.d0_pick_id || ""], known);
    const selected = new Set(picks.ids.filter(id => !picks.residual.has(id)));`);
  // On a change the prompt was built from the *previous* frame. The first
  // matching post-change offer is enough. No turn counter, no forced replan.
  replace(`      if (ambiguous.has(id) || (!request.reviewed.has(id) &&
          premises.needsReview(sparkById, next.micro.topologyDriftFloor))) {`,
    `      const recheck = premises.needsReview(sparkById, next.micro.topologyDriftFloor);
      if (ambiguous.has(id) || (recheck && !(sync.scene_shifted === false &&
          options.offeredPremises?.has(id) && preTurnEligibleSparkIds.has(id)))) {`);
  replace('      if (changedScene && request.reviewed.has(id)) sparkById.reviewedPremiseAt = floor;',
    '      if (recheck) sparkById.reviewedPremiseAt = floor;');
}

function backstage({ replace }) {
  // Tell Brain why material is here without claiming the proposed reaction
  // ever took place. An expired method never goes back to Sync as a new card.
  replace('          const status = (sp.stanceOnly ? "原做法已撤，仅余公开处境·" : "") +',
    `          if (sp.stanceOnly) continue;
          const status = (premises.needsReview(sp, state.micro.topologyDriftFloor) ? "旧前提待核·" : "") +`);
  replace('          handoffRows.push("- [F" + sp.reviewFromFloor + " 旧做法已退场·仅原案] " + sp.characterStance);',
    `          const result = sp.status === "expired" ? "原办法失效" : "原事已核销";
          handoffRows.push("- [F" + sp.reviewFromFloor + " " + result + "·仅原案，非事实] " + sp.characterStance);`);
}

function deliver({ replace, block }) {
  // Never splice the second half of a contract onto a different condition.
  // A suspect trigger invalidates the offer. For an affected opening, at
  // most keep the unmodified prefix through a pre-existing clause boundary.
  // Output can only be a prefix of what the original firewall allowed.
  const at = "  function getEligibleSortedCards(sparks, opts = {}) {";
  replace(at, `  function intactPublicField(value) {
    return stripNegativeSpoilerBans(value) === String(value || "").trim();
  }
  function publicOpening(sp) {
    const src = String(sp.onstage_spark || "").trim();
    const clean = stripNegativeSpoilerBans(src);
    if (!clean || clean === src) return clean;
    if (sp.sourceType === "trace") return "";
    const close = [];
    let end = 0;
    const pairs = { "“": "”", "‘": "’", "「": "」", "『": "』", "（": "）", "(": ")", '"': '"' };
    for (let i = 0; i < src.length; ++i) {
      const ch = src[i];
      if (!close.length && "。；;！!？?，,".includes(ch)) end = i;
      if (clean[i] !== ch) break;
      if (close.at(-1) === ch) close.pop();
      else if (pairs[ch]) close.push(pairs[ch]);
    }
    return clean.slice(0, end).trim();
  }
` + at);
  replace('!s.blockedLeak && s.onstage_spark && stripNegativeSpoilerBans(s.onstage_spark) && (opts.ignorePrerequisites',
    '!s.blockedLeak && !s.stanceOnly && intactPublicField(s.trigger_hint) && publicOpening(s) && (opts.ignorePrerequisites');
  // An in-progress card controls pacing only. Repeating either original
  // field here could turn a suggestion into an agreement or restart a scene.
  block("        if ((sp.inProgress || sp.stanceOnly) && sp.sourceType", "        const cleanStance = stripNegativeSpoilerBans(sp.characterStance);",
    `        if (sp.inProgress && sp.sourceType !== "trace") {
          const row2 = "  " + (i + 1) + ". [进行中承接] 依最新实演续下去或收住，不重复起手。只算各人实际应下的部分。";
          cueLines.push(row2);
          scanCueLines.push(row2);
          return;
        }
`);
  replace("        const cleanStance = stripNegativeSpoilerBans(sp.characterStance);",
    '        const cleanStance = intactPublicField(sp.characterStance) ? stripNegativeSpoilerBans(sp.characterStance) : "";');
  replace("人物与处境（依最新实况取舍）", "人物与处境（依实演取舍，提议不作约定）");
  replace("        const cleanSparkText = stripNegativeSpoilerBans(sp.onstage_spark);",
    `        const cleanSparkText = publicOpening(sp);
        const partial = cleanSparkText !== sp.onstage_spark.trim();`);
  replace("↳ 眼前机会（做法可变）：${cleanSparkText}",
    '↳ 眼前机会${partial ? "（仅作引子，条件以实演为准）" : "（做法可变）"}：${cleanSparkText}');
  replace('      const clean = stripNegativeSpoilerBans(sp.inProgress && !sp.stanceOnly ? sp.characterStance : sp.onstage_spark);',
    '      const clean = sp.inProgress ? "按实演承接" : publicOpening(sp);');
}

export function reviewCards(source) {
  const editor = edit(source);
  review(editor);
  backstage(editor);
  deliver(editor);
  return editor.done();
}
