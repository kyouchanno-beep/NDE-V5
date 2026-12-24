import { edit } from "./edit.mjs";

// Preserve the complete public material through parser, commit, Sync and
// handoff. None of these transformations decides what a story is about.
function preserveScenes({ replace, whole, block }) {
  for (const [field, len, n] of [
    ["sparkText", "1e3"], ["s.onstage_spark.trim()", "1e3"],
    ["`${currentSpark.onstage_spark} ${trimmed}`", "1e3"],
    ["stanceSub[1].trim()", 800], ["sm[1].trim()", 800], ["s.character_stance.trim()", 800],
    ["hintSub[1].trim()", 240], ["hm[1].trim()", 240], ['(s.trigger_hint || "气氛自然契合时").trim()', 240],
    ["Array.from(new Set(resolvedRequires))", 4], ["Array.from(new Set(requiresSparkIds))", 4, 2],
    ["directionLines.join(\" \").trim()", "1e3"], ["payload.onstage_direction.trim()", "1e3"],
    ["gVal", "1e3", 2], ["grVal", 400, 2],
    ["`${worldGravity} ${cleanGravityLine}`", 400], ["cleanGravityLine", 400],
    ["`${nonSpoilerGuard} ${cleanGuardLine}`", "1e3"], ["cleanGuardLine", "1e3"],
    ["String(payload.pacing_note).trim()", 400, 2], ["payload.pacing_note.trim()", 400],
    ["(pacingNote || onstageDirection)", 400], ["payload.director_pitch.trim()", 400],
    ['(next.macro.pacingNote || next.macro.onstageDirection || next.macro.arcWave.volumeTitle || "")', 400],
    ["stripMdWrap(mm[1])", 600, 2], ["stripMdWrap(cm[1])", 240, 2],
    ['freeParts.join("｜").trim()', 600], ["`${parsedAmbientTrace.motif} ${cleanLine}`", 600],
    ["cleanLine", 600], ["cleanedTraceMotif", 600],
    ["payload.ambient_trace.motif.trim()", 600], ["tr.motif.trim()", 600],
    ['String(payload.ambient_trace.carrier || "当前场景自然契合时").trim()', 240],
    ['String(tr.carrier || "当前场景自然契合时").trim()', 240],
  ]) whole(field, len, n);
  replace("(directorPitch || onstageDirection.slice(0, 120)).slice(0, 400)", "directorPitch || onstageDirection");

  // No quota for composing this box. No promoting every candidate to D0.
  block("    MAX_THREADS: 3,", "    MAX_AVAILABLE_TRACE_SPARKS: 1,", "");
  replace("    MAX_AVAILABLE_SPARKS: 7,\n    MAX_COLD_MILESTONES: 36,\n", "");
  replace("    MAX_IMPROV_SEEDS: 10,\n", "");
  replace("list.slice(-SLOT_CAPS.MAX_IMPROV_SEEDS)", "list");
  replace("it.digestedAtFloor === state.macro.lastBrainFloor).slice(-6).map", "it.digestedAtFloor === state.macro.lastBrainFloor).map");
  block("    next.threads = [...activeThreads, ...dormantThreads].slice(",
    "    const rank = { ready: 3, brewing: 2, casual: 1 };",
    `    next.threads = [...activeThreads, ...dormantThreads];
    next.seeds = next.seeds.filter((s) => s.stage !== "retired" && s.stage !== "anchored");
    next.clocks = next.clocks.filter(c => c.status === "ticking" || c.status === "ready" || c.status === "dormant");
`);
  block("    const availablePlots = allAvailablePlots.slice(", "    const availableTraces = next.sparks.filter(",
    "    const availablePlots = allAvailablePlots;\n");
  block("    for (const s of overflowedAvailablePlots) {", "    next.sparks = [\n      ...available,", "");
  // Keep a trace out of the immediate repeat. After that, trust the
  // current circumstances, not the number of times it went unused.
  block("    /** Floor delta after a trace lands", "  };\n  function createDefaultApiSettings()", "");
  block("    const lastTraceLanded = typeof next.micro.lastTraceLandedFloor", "    const isStaleBoxPendingReplan =", "");
  block("    const lastTraceLanded = typeof state.micro.lastTraceLandedFloor", "    const isStaleBoxAwaitingReplan =", "");
  replace("(sparkById.shownCount || 0) >= 2 || sparkById.lastShownFloor === floor || traceInLandedCooldown", "sparkById.lastShownFloor === floor");
  block("      const traceJustShownOrMaxed =", "      return {\n        id: s.id,\n        type: isTrace ?",
    '      const cooldownMsg = isTrace && s.lastShownFloor === latest?.floor ? "刚递过的微痕只核对是否落地，别紧接着再推。" : "";\n');
  replace('(activeTrace.shownCount || 0) >= 2 ? "已达登台上限" : ', "");
  replace("；单盒受引擎容量保护最多收纳 6 条", "");
  replace("30~60字不含底牌的具体表象", "不含底牌的具体表象", 2);
}

// Scene change invalidates a snapshot, not every opportunity in the box.
// Preserve staleOnstageDirection for an actual box withdrawal / failed
// replan. Never re-expose that box by turning a later pick into an override.
function transition({ replace }) {
  replace("    if (sync.scene_shifted === true) {\n      next.micro.staleOnstageDirection = true;",
    "    if (sync.scene_shifted === true) {");
  replace("    const isStaleBoxPendingReplan = Boolean(next.micro.staleOnstageDirection);",
    `    const isStaleBoxPendingReplan = Boolean(next.micro.staleOnstageDirection);
    const changedScene = (next.micro.topologyDriftFloor ?? -1) >= 0;`);
  // A reply scoped to a new scene may keep a matching card or leave it
  // alone, but a malformed pick must not replay the previous scene.
  replace("    const autoFallbackPlotSparks = remainingOrdinaryPlotSparks.filter(",
    "    const autoFallbackPlotSparks = changedScene ? [] : remainingOrdinaryPlotSparks.filter(");
  replace("!isUrgentReplan && !sync.scene_shifted && !isStaleBoxPendingReplan && next.micro.turnsSinceBrain",
    "!isUrgentReplan && !changedScene && !isStaleBoxPendingReplan && next.micro.turnsSinceBrain");
  // The free-text frame belongs to the original staging. When the entire
  // group actually shown has closed and another opportunity takes its place,
  // retire the frame for this delivery only. This is not a scene change:
  // it cannot invalidate independent ledgers, a pending plan or the clock.
  replace("  function compileAdvisoryCompass(state, options = {}) {",
    `  function hasMovedPastOpening(state) {
    if (state.micro.nextD0Action !== "pick") return false;
    const ordinary = state.macro.sparks.filter(sp => sp.sourceType !== "trace" && !sp.isSafeExit);
    const ids = new Set(state.micro.nextD0PickIds?.length ? state.micro.nextD0PickIds : [state.micro.nextD0PickId]);
    // Taking a quiet way out can leave the opening behind too.
    if (!state.macro.sparks.some(sp => sp.sourceType !== "trace" && sp.status === "available" &&
        !sp.blockedLeak && ids.has(sp.id))) return false;
    let closedAt = -1;
    for (const sp of ordinary) {
      if ((sp.status === "consumed" || sp.status === "expired") &&
          sp.lastShownFloor > state.macro.lastBrainFloor) closedAt = Math.max(closedAt, sp.lastShownFloor);
    }
    return closedAt >= 0 && !ordinary.some(sp => sp.status === "available" &&
      (sp.lastShownFloor === closedAt || (sp.inProgress && sp.lastShownFloor < closedAt)));
  }
  function compileAdvisoryCompass(state, options = {}) {`);
  replace("    const safeGuard = stripNegativeSpoilerBans(arcWave.nonSpoilerGuard);",
    `    const snapshotPassed = (state.micro.topologyDriftFloor ?? -1) >= 0 || state.micro.staleOnstageDirection;
    const retireFrame = snapshotPassed || hasMovedPastOpening(state);
    const safeGuard = retireFrame ? "" : stripNegativeSpoilerBans(arcWave.nonSpoilerGuard);`);
  replace("const stageEligibleLedgers = state.micro.staleOnstageDirection ?", "const stageEligibleLedgers = snapshotPassed ?");
  replace("} else if (!state.micro.staleOnstageDirection && ((state.micro.turnsSinceBrain",
    "} else if (!snapshotPassed && ((state.micro.turnsSinceBrain");
  replace("const safeGravity = stripNegativeSpoilerBans(arcWave.worldGravity);",
    'const safeGravity = retireFrame ? "" : stripNegativeSpoilerBans(arcWave.worldGravity);');
  replace("    if (!isKeepBlank) {\n      const tideDesc =",
    "    if (!isKeepBlank && !retireFrame) {\n      const tideDesc =");
  replace("if (!isKeepBlank && state.micro.staleOnstageDirection) {", "if (!isKeepBlank && snapshotPassed) {");
  replace('      `【当前无剧透风向】${state.macro.directorPitch || state.macro.onstageDirection || "尚未设定"}`,',
    `      (state.micro.topologyDriftFloor ?? -1) >= 0 || isStaleBoxAwaitingReplan
        ? "【旧风向已撤】只按本轮实况判断人物还有哪些机会。"
        : "【上次编排的场面·仅供核对是否已过时】" + (state.macro.onstageDirection || state.macro.directorPitch || "尚未设定"),`);
  // Without a replacement, including an explicit NO-OP, old time/place
  // cannot silently become current again.
  replace('      next.micro.topologyDriftFloor = -1;\n      next.micro.topologyDriftReason = "";',
    '      // A no-op did not supply a fresh scene.');
  replace('      next.micro.staleOnstageDirection = false;\n      next.macro.arcWave.nonSpoilerGuard = "";',
    `      next.micro.staleOnstageDirection = false;
      next.macro.onstageDirection = "";
      next.macro.pacingNote = "";
      next.macro.directorPitch = "";
      next.macro.arcWave.nonSpoilerGuard = "";`);
  replace("      next.micro.staleOnstageDirection = prevStaleOnstage;",
    `      next.micro.staleOnstageDirection = prevStaleOnstage;
      next.micro.topologyDriftFloor = driftFloor;
      next.micro.topologyDriftReason = currentState.micro.topologyDriftReason;`);
}

function handoff({ replace, block }) {
  // Sync chooses from already eligible, public cards only. Make the
  // existing stance available for that decision, including on continuation.
  replace("        text: s.onstage_spark,\n        ...isTrace",
    `        text: s.onstage_spark,
        ...!isTrace && s.characterStance ? { stance: s.characterStance } : {},
        ...isTrace`);
  // Preserve just the original record through the next review, never
  // re-open it. Hard vetoes, quarantines and retired focus are not sources.
  replace('      sp.engagement = "neutral";\n      sp.engagedTurns = 0;',
    `      sp.engagement = "neutral";
      sp.engagedTurns = 0;
      if (leakedSet.has(sp.id)) sp.blockedLeak = true;
      if (sp.status === "available" && sp.sourceType !== "trace" && !sp.isSafeExit &&
          !sp.blockedLeak && sp.characterStance?.trim() && preTurnEligibleSparkIds.has(sp.id) &&
          sync.player_stance !== "withdrawing" && !hasUnappliedDirectiveChange(next) &&
          (consumedSet.has(sp.id) || expiredSet.has(sp.id))) sp.reviewFromFloor = floor;`);
  replace("      if (leakedSet.has(sp.id)) {\n        sp.blockedLeak = true;\n      }\n", "");
  replace("      ...retainedUnmetTombstones\n    ];", `      ...retainedUnmetTombstones
    ];
    const kept = new Set(next.sparks.map(s => s.id));
    for (const sp of macro.sparks) {
      if (Number.isSafeInteger(sp.reviewFromFloor) && !kept.has(sp.id) &&
          !sp.blockedLeak && (sp.status === "consumed" || sp.status === "expired")) {
        next.sparks.push({ ...sp });
        kept.add(sp.id);
      }
    }`);
  // Build-time replacement of the old four shortlists, their token-match
  // scoring, and per-field prefix cuts. Every row can be budgeted as a unit.
  block("    const regularAvailableSparks = (state.macro.sparks || []).filter(",
    "    const funnelHandoffLine = funnelState.mode ===",
    `    const handoffRows = [];
    if (!isRejectedReplan && !directiveChangePending) {
      for (const sp of state.macro.sparks || []) {
        if (sp.sourceType === "trace" || sp.blockedLeak) continue;
        if (sp.status === "available") {
          const status = sp.inProgress ? "已起手" : sp.shownCount ? "曾递给正文" : "未递出";
          const row = [sp.onstage_spark, sp.trigger_hint && "前提：" + sp.trigger_hint,
            sp.characterStance && "公开立场：" + sp.characterStance,
            sp.inProgress && sp.inProgressSummary && "场记进展：" + sp.inProgressSummary];
          handoffRows.push("- [原案·" + status + "] " + row.filter(Boolean).join("｜"));
        } else if (Number.isSafeInteger(sp.reviewFromFloor) && sp.characterStance &&
                   (sp.status === "consumed" || sp.status === "expired")) {
          handoffRows.push("- [F" + sp.reviewFromFloor + " 旧做法已退场·仅原案] " + sp.characterStance);
        }
      }
    }
    const sparkFeedbackBlocks = handoffRows.map(row => row.replace(/[\\r\\n]+/g, " ")).join("\\n");
`);
  replace("⑥ 上盒切口状态与未落地候场简目：",
    "⑥ 上盒构思，非实绩。递过、核销或过期都不证明发生或拒绝。旧做法不重推，对照实演判断谁还有自己的理由、换了什么办法。已拒绝、已办完或失去前提就放下。");
  // Forget attachments only when a current authoring pass commits. A
  // failed / stale reply cannot discharge a review. Do not carry a rejected
  // draft into the following pass through consumed prerequisite records.
  replace("    const existingConsumed = next.macro.sparks.filter(",
    "    for (const sp of next.macro.sparks) delete sp.reviewFromFloor;\n    const existingConsumed = next.macro.sparks.filter(");
  replace('    next.macro.sparks = next.macro.sparks.filter((s) => s.status === "consumed");',
    '    next.macro.sparks = next.macro.sparks.filter((s) => s.status === "consumed");\n    for (const sp of next.macro.sparks) delete sp.reviewFromFloor;');
}

export function carryScenes(source) {
  const ops = edit(source);
  preserveScenes(ops);
  transition(ops);
  handoff(ops);
  return ops.done();
}
