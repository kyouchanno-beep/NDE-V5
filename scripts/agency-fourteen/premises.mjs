import { buildSync } from "esbuild";
import { REPO_ROOT } from "../composition-playtest/transforms.mjs";
import { reviseInstructions } from "../agency-playtest/arrangement.mjs";
import { edit } from "../agency-ten/edit.mjs";

function runtime() {
  const source = "scripts/agency-fourteen/premises.ts";
  const { outputFiles, metafile } = buildSync({
    absWorkingDir: REPO_ROOT, entryPoints: [source], bundle: true, write: false,
    format: "iife", globalName: "premises", platform: "browser", target: "es2020",
    charset: "utf8", metafile: true,
  });
  if (Object.keys(metafile.inputs).join() !== source) throw Error("前提复核引入额外运行时依赖");
  return outputFiles[0].text.replace(/\n}\)\(\);\n$/, "\n  })();\n");
}

function review({ replace }) {
  // Keep one card and one identifier. Only the pick value carries a scope.
  // Host-only versions never go on the wire or into saved state.
  const marker = "  function isSparkPrerequisiteMet(spark, allSparks) {";
  replace(marker, runtime() + "\n" + marker);
  replace('if (target && target.status !== "consumed") {',
    'if (target && (target.status !== "consumed" || target.stanceOnly)) {');
  replace("      let stagedShownIds = [];", "      const offeredPremises = new Map();\n      let stagedShownIds = [];");
  replace("buildSyncPrompt(hCtx, promptState, {", "buildSyncPrompt(hCtx, promptState, {\n          offeredPremises,");
  replace("            reviewedChoice,\n            replyInputFloors: hCtx.replyInputFloors,",
    "            offeredPremises,\n            reviewedChoice,\n            replyInputFloors: hCtx.replyInputFloors,");
  replace("    const activeSparks = eligibleSparksForSync.map((s) => {",
    `    const activeSparks = eligibleSparksForSync.map((s) => {
      options.offeredPremises?.set(s.id, premises.version(s));`);
  replace('        type: isTrace ? "trace(微痕闲棋·仅顺手点染一笔)"',
    '        type: (s.stanceOnly ? "spark(只余公开处境，旧办法已撤)" : isTrace ? "trace(微痕闲棋·仅顺手点染一笔)"');
  replace(' : "spark(台前切口)",\n        trigger_hint:',
    ' : "spark(台前切口)") + premises.hint(s, state.micro.topologyDriftFloor),\n        trigger_hint:');
  replace("      (state.micro.topologyDriftFloor ?? -1) >= 0 || isStaleBoxAwaitingReplan",
    "      state.micro.retiredPremiseFrame || (state.micro.topologyDriftFloor ?? -1) >= 0 || isStaleBoxAwaitingReplan");
  replace('      `   - "play_picks"（正常递牌推进，不唤醒总编剧）：',
    `      "   - d0_pick_ids 通常填原 ID。本轮 scene_shifted 为 true 或卡上提示复核时，逐张核对原案、必要条件与公开立场。仍可照递写 +ID（含微痕及其载体），只写原 ID 暂不投。",
      "     原办法失效，但 stance 整段仍独立成立且眼下值得递，写 ~ID 只递它，永久撤下旧办法和适用时机。若 stance 也夹着过时条件，整张过期。只有 d0_pick_ids 加标记，核销、过期等仍用原 ID。别把待定当作生效。",
      \`   - "play_picks"（正常递牌推进，不唤醒总编剧）：`);
  replace("hasEffectiveIdIn(sanitizedArrays.d0_pick_ids) || Boolean(sanitizedPickId && (!knownSparkIdSet || knownSparkIdSet.has(sanitizedPickId)))",
    `hasEffectiveIdIn(premises.picks(sanitizedArrays.d0_pick_ids ?? (sanitizedPickId ? [sanitizedPickId] : []), knownSparkIdSet ?? new Set()).ids)`);
  // Late ideas are still ordinary candidates. The existing late-review guard
  // rejects them on scene changes; a prefix never overrides that guard.
  replace('    const selected = new Set(answer?.d0_pick_ids ?? [answer?.d0_pick_id]);',
    `    const known = new Set([...live.macro.sparks, ...ideas.sparks].map(s => s.id));
    const selected = new Set(premises.picks(answer?.d0_pick_ids ?? [answer?.d0_pick_id || ""], known).ids);`);
}

function settle({ replace, block }) {
  block("    const expiredSet = new Set(\n      toSafeStringArray(sync.expired_spark_ids)", "    const plantedSet = new Set(toSafeStringArray(sync.planted_seed_ids));",
    `    const knownIds = new Set(state.macro.sparks.map(s => s.id));
    const expiredSet = new Set(premises.picks([
      ...toSafeStringArray(sync.expired_spark_ids), ...toSafeStringArray(sync.expired_ids)
    ], knownIds).ids);
    const leakedSet = new Set(premises.picks(toSafeStringArray(sync.leaked_spark_ids), knownIds).ids);
    const ambiguous = premises.picks([...consumedSet, ...toSafeStringArray(sync.in_progress_spark_ids)], knownIds).reviewed;
    const pickTokens = Array.isArray(sync.d0_pick_ids) ? toSafeStringArray(sync.d0_pick_ids) :
      toSafeStringArray([sync.d0_pick_id]);
    const request = premises.picks(pickTokens, knownIds);
    const rawPickList = request.ids;
    const settledIds = [];
`);
  block("    const rawPickList = Array.isArray(sync.d0_pick_ids)", "    const level = sync.intensity ===", "");
  replace("      filterEligibleSparksByPrerequisites(state.macro.sparks).map((s) => s.id)",
    `      filterEligibleSparksByPrerequisites(state.macro.sparks).filter(s =>
        (!state.micro.staleOnstageDirection || s.sourceType === "trace") &&
        (!options.offeredPremises || options.offeredPremises.get(s.id) === premises.version(s))
      ).map(s => s.id)`);
  replace("      if (leakedSet.has(sp.id)) sp.blockedLeak = true;",
    `      // A Continue can change the scene twice on the same floor.
      if (sync.scene_shifted === true) delete sp.reviewedPremiseAt;
      if (leakedSet.has(sp.id)) sp.blockedLeak = true;
      if (!preTurnEligibleSparkIds.has(sp.id) || sp.blockedLeak) {
        consumedSet.delete(sp.id);
        expiredSet.delete(sp.id);
        inProgressSet.delete(sp.id);
      } else {
        if (ambiguous.has(sp.id)) {
          consumedSet.delete(sp.id);
          inProgressSet.delete(sp.id);
        }
        if (!ambiguous.has(sp.id) && request.residual.has(sp.id) && !expiredSet.has(sp.id)) {
          if (consumedSet.has(sp.id) || !premises.retainStance(sp)) expiredSet.add(sp.id);
          next.micro.retiredPremiseFrame = true;
        }
        if (expiredSet.has(sp.id)) {
          consumedSet.delete(sp.id);
          if (sp.sourceType !== "trace") next.micro.retiredPremiseFrame = true;
        }
        if (sp.stanceOnly && (consumedSet.has(sp.id) || expiredSet.has(sp.id))) sp.characterStance = sp.onstage_spark;
      }`);
  replace('      if (sparkById.sourceType !== "trace" && !preTurnEligibleSparkIds.has(sparkById.id)) {',
    `      if (ambiguous.has(id) || (!request.reviewed.has(id) &&
          premises.needsReview(sparkById, next.micro.topologyDriftFloor))) {
        trimmedPickIds.push(id);
        pushPickDiagnostic("premise_unconfirmed:" + id);
        continue;
      }
      if (!preTurnEligibleSparkIds.has(sparkById.id)) {`);
  replace("      validPickIds.push(id);", `      if (changedScene && request.reviewed.has(id)) sparkById.reviewedPremiseAt = floor;
      validPickIds.push(id);`);
  // Report only accepted outcomes in the delivery audit. The original
  // response, including malformed and conflicting claims, stays in debug.
  replace('        sp.status = "consumed";', '        settledIds.push(sp.id);\n        sp.status = "consumed";');
  replace('    return { state: next, retiredColdIds, trimmedPickIds };',
    '    return { state: next, retiredColdIds, trimmedPickIds, settledIds };');
  replace('              consumedIds: Array.isArray(syncObj.consumed_spark_ids) ? [...syncObj.consumed_spark_ids] : [],\n              expiredIds: Array.isArray(syncObj.expired_spark_ids) ? [...syncObj.expired_spark_ids] : [],',
    '              consumedIds: applied.settledIds,\n              expiredIds: applied.retiredColdIds,');
  // Reset along with the original frame only after a fresh box is supplied.
  replace("      const freshSparks = [];", "      delete next.micro.retiredPremiseFrame;\n      const freshSparks = [];");
}

function hold({ replace, block }) {
  // Invalid / absent picks are not consent to put the highest-ranked old
  // idea on stage. Hold available material without requesting a new call.
  replace("    let suppressedTraceOnlyPick = false;\n", "");
  replace("          suppressedTraceOnlyPick = true;\n", "");
  replace('    if (stageMode === "play_picks" && validPickIds.length === 0) {',
    `    const authorizedBeat = !changedScene && !isStaleBoxPendingReplan && getActiveDirectedBeat(next.macro.funnel);
    if (stageMode === "play_picks" && validPickIds.length === 0 && !authorizedBeat) {`);
  block("    const remainingOrdinaryPlotSparks = remainingPlotSparks.filter(",
    "    next.micro.unreviewedUnlockedSparkIds = remainingPlotSparks.filter(", "");
  block("      } else if (autoFallbackPlotSparks.length > 0 && !isStaleBoxPendingReplan",
    "      } else if (next.micro.unreviewedUnlockedSparkIds.length > 0", "");
  replace("        holdingForUnreviewedUnlock = true;\n      } else {",
    `        holdingForUnreviewedUnlock = true;
      } else if (!isStaleBoxPendingReplan && (remainingPlotSparks.length || rawPickList.length)) {
        stageMode = "live_scene";
      } else {`);
  replace('      next.micro.nextD0Reason = "当前现场互动正活跃，暂不插播无关旧卡";',
    `      next.micro.nextD0Reason = expectsPickList && !validPickIds.length
        ? "未选出已核实的切口，按现场续演"
        : "当前现场互动正活跃，暂不插播无关旧卡";`);
  block("      const softHeldByCooldownWithOrdinary =", '        next.micro.nextD0Reason = "盒内仅余退路或待审切口，冷静期内暂留白待换盒";',
    `      if (canHoldSoftReplanInsideCooldown && remainingPlotSparks.length) {
        next.micro.lastPartnerWakeDecision = "soft";
        next.micro.lastPartnerWakeReason = wakeReasonText;
        next.micro.pendingTopologyChange = false;
        next.micro.topologyChangeReason = "";
        next.micro.nextD0PickIds = [];
        next.micro.nextD0PickId = "";
        next.micro.nextD0Action = "keep_blank";
`);
  replace('盒内仅余退路或待审切口，冷静期内暂留白待换盒', '旧卡未选，冷静期内暂留白待换盒');
  replace("!respectClimaxBlank && !isStaleBoxPendingReplan && autoFallbackPlotSparks.length > 0",
    "!respectClimaxBlank && !isStaleBoxPendingReplan && validPickIds.length > 0");
  replace("        next.micro.nextD0PickIds = [autoFallbackPlotSparks[0].id];\n        next.micro.nextD0PickId = autoFallbackPlotSparks[0].id;",
    "        next.micro.nextD0PickIds = validPickIds;\n        next.micro.nextD0PickId = validPickIds[0];");
  replace("      } else if (!respectClimaxBlank) {", "      } else if (!respectClimaxBlank && !remainingPlotSparks.length) {");
  replace("!snapshotPassed && ((state.micro.turnsSinceBrain || 0) === 0 || isClimaxBlank || decelASuppressedByAssertive)",
    "!snapshotPassed && (state.micro.turnsSinceBrain || 0) === 0");
  replace("selectedCards = selectDefaultFirstTurnSparks(state);",
    "selectedCards = selectDefaultFirstTurnSparks(state).filter(s => s.createdFloor === state.macro.lastBrainFloor);");
}

function delivery({ replace }) {
  replace("        latestUserInput: probe.latestUserText", "        latestUserInput: probe.latestUserText, observedAssistantFloor: probe.latestAssistant?.floor", 2);
  replace("        latestUserInput: opts?.latestUserInput,",
    "        latestUserInput: opts?.latestUserInput,\n        observedAssistantFloor: opts?.observedAssistantFloor,");
  replace("  function compileAdvisoryCompass(state, options = {}) {",
    `  function compileAdvisoryCompass(state, options = {}) {
    const working = premises.pendingView(state, options.observedAssistantFloor,
      Boolean(!options.hasExplicitDirectorNote && getActiveDirectedBeat(state.macro.funnel)));
    const pendingSync = working !== state;
    state = working;`);
  replace('    if (isManualKeepBlank) {\n      suppressionReasons.push("manual_keep_blank");',
    `    if (pendingSync) suppressionReasons.push("awaiting_settlement");
    if (isManualKeepBlank) {
      suppressionReasons.push("manual_keep_blank");`);
  replace("const retireFrame = snapshotPassed || hasMovedPastOpening(state);",
    "const retireFrame = snapshotPassed || state.micro.retiredPremiseFrame || hasMovedPastOpening(state);");
  replace('          if (!isManualPick && state.micro.staleOnstageDirection && found.sourceType !== "trace") {',
    `          if (state.micro.nextD0ReasonCode !== "manual_pick" && premises.needsReview(found, driftFloor)) continue;
          if (!isManualPick && state.micro.staleOnstageDirection && found.sourceType !== "trace") {`);
  replace('        if (sp.inProgress && sp.sourceType !== "trace") {\n          const cleanStance2 = stripNegativeSpoilerBans(sp.characterStance);',
    `        if ((sp.inProgress || sp.stanceOnly) && sp.sourceType !== "trace") {
          const cleanStance2 = stripNegativeSpoilerBans(sp.stanceOnly ? sp.onstage_spark : sp.characterStance);`);
  replace('          const contTag = \`[进行中承接 | 顺势续演或自然收尾]\`;',
    '          const contTag = sp.inProgress ? "[进行中承接 | 顺势续演或自然收尾]" : "[仅余公开处境]";');
  replace("          const contBody = \`依最新正文续演，",
    '          const contBody = !sp.inProgress ? "依实况换个办法或作罢。仍有机会不等于已经约定或办成。" : \`依最新正文续演，');
  replace("      const clean = stripNegativeSpoilerBans(sp.onstage_spark);",
    "      const clean = stripNegativeSpoilerBans(sp.inProgress && !sp.stanceOnly ? sp.characterStance : sp.onstage_spark);");
  replace('          const status = sp.inProgress ? "已起手" : sp.shownCount ? "曾递给正文" : "未递出";',
    `          const status = (sp.stanceOnly ? "原做法已撤，仅余公开处境·" : "") +
            (sp.inProgress ? "已起手" : sp.shownCount ? "曾递给正文" : "未递出");`);
}

export function protectPremises(source) {
  const revised = reviseInstructions(source, [
    ["  4. \`角色当下态度\` 也供场记",
      "  4. \`角色当下态度\` 可能单独递给正文。写谁已经表现出怎样的心意或本事，换种办法仍能一起做什么。只能依赖原办法或一次许可的内容写在引子和适用时机里。只给有公开依据的处境，别暗示秘密或把设想当成约定。"],
    ["   - consumed_spark_ids：",
      "   - consumed_spark_ids：实演已办完才核销。单方能办完就可收束，微痕只认正文确有触碰。切口未递、被跳过或做法作废都不算办成。核销不追加事实或玩家投入。"],
    ["   - expired_spark_ids：",
      "   - expired_spark_ids：前提失效或本人否决的卡退场，与核销、进行中和选择冲突时以退场为准。遇到同一个人不恢复原条件，改了条件也未必错过见面。仍在等时机就留着，不补演跳过的步骤。"],
  ]);
  const editor = edit(revised);
  review(editor);
  settle(editor);
  hold(editor);
  delivery(editor);
  return editor.done();
}
