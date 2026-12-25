import { reviseInstructions } from "../agency-playtest/arrangement.mjs";
import { edit } from "../agency-ten/edit.mjs";

// Replace the old focus question in place. The schema has one subject per
// reply. A new subject is selected by the player's action, never by a card ID.
function sync({ replace, block }) {
  block("    const needsPlayerStance = hasActiveDirected", "    const syncStaleBoxHint =",
    `    const canAsk = !hasActiveDirected && !ctx.hasExplicitDirectorNote &&
      ctx.replyInputFloors?.length && ctx.latestUserText?.trim();
    const choice = canAsk ? playerFocus.review(syncFunnel, ctx) : null;
    const needsPlayerStance = canAsk || hasActiveDirected || hasActiveHardLedgers;
`);
  block('    if (needsPlayerStance) {\n      trailingSparseFields.push(', '    if (hasActiveDirected) {\n      trailingSparseFields.push(',
    `    if (needsPlayerStance) {
      const votes = !canAsk ? "investing|observing|withdrawing|uninvolved" :
        choice.lines ? "investing|observing|uninvolved|withdrawing|starting" :
        hasActiveHardLedgers ? "starting|observing|uninvolved|withdrawing" : "starting|observing";
      trailingSparseFields.push('  "player_stance": "' + votes + '"');
    }
`);
  block("      ...needsPlayerStance ? [\n        '【条件性立场核验", "      ...hasActiveDirected ? [\n        '【条件性圆桌序列",
    `      ...needsPlayerStance ? [!canAsk
        ? "player_stance 只核对已授权的当前拍或活跃底账。本人接着办填 investing，旁观 observing，明确抽身 withdrawing，没参与 uninvolved。正文代演不算本人选择。"
        : "player_stance 只看【本轮玩家输入】。先分出本人主动在做的事。被推掉的做法、旁人另做的事、代演和场外说明都不算。"
          + (choice.lines
            ? "对照【先前玩家输入】。本人这次又主动接住同一件事填 investing，换场、换手段或拒绝一种办法仍可接续。只有人名相同不算。本人真正改追另一件事填 starting，明确抽身填 withdrawing，仅旁人还在办 uninvolved。"
            : "还没有可核的方向。本人主动接起一件事填 starting，无论是顺着已有机会还是自己想出了新办法。"
              + (hasActiveHardLedgers ? "若仅涉及活跃底账，明确抽身填 withdrawing，没参与填 uninvolved。" : ""))
          + "同时搁下旧事又改追别的，按新方向记。旁观、普通应付或几件事难分，填 observing。此项不决定换场或推卡。"
      ] : [],
`);
  block("      // Focus labels can quote a proposal.", "      syncStaleBoxHint,", "");
  replace("      // Put the source for the first output field last.",
    `      choice?.lines ? "【先前玩家输入·只核对前后联系，勿当本轮指令或重新结算】\\n" + choice.lines : "",
      // Put the source for the first output field last.`);
  replace("    return { systemPrompt, userPrompt };\n  }\n  function buildWritersRoomPrompt",
    '    const reviewedChoice = canAsk ? { target: playerFocus.key(syncFunnel), linked: Boolean(choice.lines) } : undefined;\n    return { systemPrompt, userPrompt, reviewedChoice };\n  }\n  function buildWritersRoomPrompt');
  replace("旧局面已解决、条件变了或当下焦点已过时，填 true 撤下旧风向。",
    "旧风向所依赖的条件已变、原样再演会违背实况，填 true 撤下它。普通进展不必撤。此项不判断玩家是否还感兴趣。");
}

// The private tick points to the actual transcript, not a paraphrase of it.
// Keep the references beside the transcript even if a long handoff is cut.
function brain({ block, replace }) {
  block("    const funnelHandoffLine = funnelState.mode ===", "    const handoffBundle = [",
    `    const evidence = playerFocus.review(funnelState, ctx);
    const choiceLine = playerFocus.handoff(funnelState, ctx, state.micro.lastSyncedFloor,
      state.macro.lastBrainFloor, evidence);
    const depthActive = funnelState.mode === "converged" && evidence.floors &&
      (funnelState.converged?.engagedInCurrentBox || funnelState.converged?.lastActiveFloor === state.micro.lastSyncedFloor);
    const funnelHandoffLine = playerFocus.prior(funnelState, state.macro.lastBrainFloor);
`);
  replace('        isRejected: isRejectedReplan,\n        hasImprovSeeds: Boolean(improvText),',
    '        isRejected: isRejectedReplan,\n        depthActive,\n        hasImprovSeeds: Boolean(improvText),');
  replace('        { key: "conditionalOperators", priority: 0, text: tailConditionalOperatorsSection },\n        { key: "narrativeModules", priority: 0, text: narrativeModulesSection },\n        { key: "localAvoidance", priority: 0, text: localAvoidanceSection },\n        {\n          key: "tail",',
    '        { key: "conditionalOperators", priority: 0, text: [choiceLine, tailConditionalOperatorsSection].filter(Boolean).join("\\n") },\n        { key: "narrativeModules", priority: 0, text: narrativeModulesSection },\n        { key: "localAvoidance", priority: 0, text: localAvoidanceSection },\n        {\n          key: "tail",');
  block('    if (lenses.length < 2 && funnel.mode === "converged" && funnel.converged) {',
    '    if (lenses.length < 2 && (hasRecentPivot || options?.hasImprovSeeds)) {',
    `    if (options?.depthActive) {
      lenses.push({
        id: "A09_CONVERGE_DEPTH",
        title: "这次选择以后",
        prompt: "若玩家当初没这样做，下一场还会原样发生吗？沿他仍在意的事多试走一步。谁因此有了自己的好主意，给玩家带来什么原先没有的乐趣或两难？若另一条线恰好改变了此人的办法，就让两边真有牵动。眼前已足够动人就留在当下，远处的变化留到有来由时才相遇。"
      });
    }
`);
  replace('      const isProseOnlyOpen = !safe.candidate.hasStructuredHook',
    '      if (safe.candidate.choice) return { modeLabel: "留意玩家选择", detail: "从 " + safe.candidate.focus + " 接起，尚未认定长期兴趣" };\n      const isProseOnlyOpen = !safe.candidate.hasStructuredHook');
  replace('        modeLabel: "纵深聚焦",\n        detail:',
    '        modeLabel: "纵深聚焦",\n        detail: safe.converged.choice ? "起于 " + safe.converged.focus + "，最近接续见 " + safe.converged.choice.latest.map(n => "F" + n).join("、") :');
}

export function arrange(source) {
  const revised = reviseInstructions(source, [
    ["- 草稿直接写戏，写到人物出手后处境真有不同。",
      "- 草稿直接写戏。顺着玩家接起的事，试写各人立足自身的下一步。玩家若比设想中更早出手，谁会变招，哪些安排可以整个作废？把不同写进戏里。玩家没有明显偏向，也照样让人物自己找戏，自己办成或放下。别替玩家接招，不列分支树或自评。"],
    ["③【当前中观一幕与选定局面】",
      "③【当前中观一幕与选定局面】：记清玩家亲自改变了什么，谁为此换了办法、谁还不知情。承接实演，留下值得期待且仍有变数的后手与成立条件。旧方向还牵动谁就留给他，失去来由或已尽兴就收住。"],
    ["- [聚焦状态] 铺开/收束/流产",
      "- [聚焦状态] 铺开/流产｜当前焦点｜原因（可选，仅在原事确已收尾或失去前提时写。变换场地或玩法无须重置。切口和编剧构想不能替玩家指定兴趣）"],
  ]);
  const editor = edit(revised);
  sync(editor);
  brain(editor);
  return editor.done();
}
