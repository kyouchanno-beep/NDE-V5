import { reviseInstructions } from "../agency-playtest/arrangement.mjs";
import { edit } from "../agency-ten/edit.mjs";

// Replace the creative brief AND where its decisions land. These are
// anchored edits of literals at build time, never queries over story text.
export function arrange(source) {
  const revised = reviseInstructions(source, [
    ["- 从玩家这边看，这段时间",
      "- 从玩家这边挑一场值得期待的戏。这会儿最想亲身尝到的乐趣，正文顺着眼前的事就能给吗？能，就把编排的心力用在需要提前想才长得出来的地方。缺的正是当场的好主意，就从这里起手。"],
    ["- 哪个人眼下最有自己的主意？",
      "- 回到人各自的生活。玩家这一手改变了谁办事的条件，或让谁对彼此有了不同的想法？也看看不在场的人。凭他实际知道或误信的事，他会为了自己想要的东西，先办到哪一步？从他的本事和脾气里找个旁人未必想得到的办法，顺理成章时也能照旧或收手。没有消息来路的人照自己的处境办。"],
    ["- 若乐趣就在相处，各自喜欢其中哪一段？",
      "- 若乐趣就在相处，各自喜欢其中哪一段？换了玩法，这个人还想留下什么，肯怎样让对方知道？能直说也能在喜欢的过程里多待。要听到回应才会生出的趣味留给现场。今天可以想要不同的东西，旧许可不替今天作主。"],
    ["- 从值得亲历的那一刻倒推。",
      "- 把这人的办法放到受它影响的人手里。对方也有自己的打算和分寸，原先能做的事会有什么不同？从玩家最想插手或舍不得错过的那一刻往回排，让他赶得上。若答案本身就动人，痛快兑现。只关乎两个人的相处，也能从同一件事里玩出不同滋味。"],
    ["- 草稿直接写戏，",
      "- 草稿直接写选中的戏。试着略过正文自己会接完的那段，玩家即便换个办法，还能撞见这个人带来的什么变化，亲手做些什么？写到能看出其中的趣味，不预演玩家接招。若只在原来那一刻才好，就让它在那里尽兴结束。不交分支树或自评。"],
    ["③【当前中观一幕与选定局面】",
      "③【当前中观一幕与选定局面】：留下这段戏值得期待的地方。谁已经做了什么，改变了谁的办法？谁还想自己做什么，何时才有机会让玩家碰上并改变走向？实绩与有条件的打算分开。现场换了路，从仍有来由的部分接，别线可各自发展或收束。"],
    ["- 候场时还不知道玩家下一句。",
      "- 首选可能很快上场，也可能等到眼前这来回过后才递出。把草稿里最有意思、眼下条件已具备的办法交出来。依赖未定答复的部分留作有条件的后手，别靠重演开头才能用。合读各栏去重。"],
    ["  1. 首选给出人物自己的办法",
      "  1. 让玩家碰得着人物自己的行动和由此带来的机会。即使只递这一条，也能看出他怎么做改变了局面。做得到的可直接办到，尚在交手的给彼此留变招的余地。别把准备写成实绩。"],
    ["  2. `关系与分寸` 在风向仍有效时",
      "  2. `关系与分寸` 可能独立沿用。只留公开相处中已形成的习惯、称谓、许可与保留。`[权限与分寸]` 记已成立的权限。仍待查明的事、眼前安排与临时态度留给实演。"],
    ["关系与分寸：只写换场仍有效",
      "关系与分寸：只留公开经历已改变的相处方式和仍有效的边界。能被下一次照面改写的现场判断不留在这里。"],
    ["关系与分寸：用开局已经公开",
      "关系与分寸：只留已有公开根据、能跨场沿用的相处方式和边界。刚见面无需推断关系。"],
    ["1. 首选引子（这个人的办法",
      "1. 首选引子（人物能先办的事，玩家碰上时能亲历的乐趣或已挣来的结果。给出具体办法，不替玩家答应，不指定演法）｜适用时机：必需的公开条件｜角色当下态度：已有公开依据、换了做法仍有用的关切或分寸。"],
    ["新档不必等几十轮才出彩",
      "如果玩家只是来认识这里的人，碰上谁正在认真做自己的事，就会有想和他一起试试、或另出主意的兴致？从开局实况里找个能马上参与、又容得下意外做法的相遇。已经有滋味就顺着它，不催添事。"],
    ["若玩家当初没这样做，下一场",
      "对照两次本人选择。旁人实际看到多少，他把这件事看成了什么？换一种做法，还会这样影响他今天的决定吗？沿玩家依然在意、又能亲手改变的地方深编。事情照常发生，分量也可能已经不同。没有联系不续，尽兴就收。"],
    ["   - fact_line：只记影响后来的变化。",
      "   - fact_line：只记影响后来的变化。分清谁提议、谁应下、办到哪。本人原话决定到哪一步，谁在执行时自己加了什么，分清各自主语。正文代决注明合演、本人未表态。旧委托按原范围有效，跳时、过章、合演都不扩大授权。勿转录场外私语。"],
    ["   - 同轮有行动也有判断，",
      "   - 同轮有行动也有判断，分清谁亲历、听谁说、怎么想。fact_holders 只列确知所记内容的人，在场未必听到，代传未必知情。各知一部分就在句内各归其主。追述旧事先记谁这样说，未证实不补成玩家经历。"],
  ]);
  const { replace, done } = edit(revised);
  replace("上盒构思，非实绩。对照正文看谁还在意什么。办完的事和失效的做法到此为止。若这个人仍有独立的缘由和机会，换到今天的处境，他自己会做出什么不同的事？尊重拒绝，别换皮再推。",
    "上盒构思，非实绩。核销只防重演，不能证明投递或采纳。按实际发生的事重看各人的打算，过时的开头和已被拒绝的事放下。");
  replace("确有接续，沿它重排值得亲历的下一场，兼顾别人的打算。",
    "确有接续，优先编排这份投入改变了谁接下来的做法。");

  // Point to the two already validated user turns in place. No second copy
  // of the message and no markings on the assistant's interpretation of it.
  replace("  function brainSceneTranscript(turns) {", "  function brainSceneTranscript(turns, focusInputs) {");
  replace('        return header + "【玩家输入" + partial + "】\\n" + excerpt;',
    `        const tag = focusInputs?.has(t.floor) ? "·场记建议对照" : "";
        return header + "【玩家输入" + partial + tag + "】\\n" + excerpt;`);
  replace('    const funnelHandoffLine = playerFocus.prior(funnelState, state.macro.lastBrainFloor);',
    `    const funnelHandoffLine = playerFocus.prior(funnelState, state.macro.lastBrainFloor);
    const freeToPlan = !isRejectedReplan && !directiveChangePending && funnelState.mode !== "directed";
    const choice = freeToPlan && depthActive && funnelState.converged.choice;
    const focusInputs = choice ? new Set([...choice.origin, ...choice.latest]) : undefined;
    const sceneHandoff = freeToPlan && isLiveSceneContinue(state.micro) &&
      ctx.latestAssistantTurn?.floor === state.micro.lastSyncedFloor
      ? "【现场正在续演】场记把眼前这段留给了正文。暂时拿掉它最顺手的下文，谁现在就有理由去做一件会改变下次相遇的事？可以就在场做。别押注未定结果，不必为此打断好戏。"
      : "";`);
  replace('${brainSceneTranscript(ctx.recentTurns)}`', '${brainSceneTranscript(ctx.recentTurns, focusInputs)}`');
  replace('[choiceLine, tailConditionalOperatorsSection].filter(Boolean)',
    '[choiceLine, tailConditionalOperatorsSection, sceneHandoff].filter(Boolean)');
  return done();
}
