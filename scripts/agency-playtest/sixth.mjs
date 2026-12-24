// A draft is assembled before any user data exists. All anchors below belong
// to the fixed library, never to a player's message or an author's output.
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { reviseInstructions } from "./arrangement.mjs";
import { fifthLines } from "./fifth.mjs";

export const sixthSpec = {
  id: "v5-agency-6",
  versionTag: "5.4.0-agency-draft6",
  scriptId: "nde_v5_agency_playtest_draft6",
  scriptName: "NDE 故事生态 (编排六稿 · v5-agency-6 + live_scene)",
  shortLabel: "编排六稿 · 有了这段经历，下一次怎样一起做事",
  summary: "独立试玩。编剧从人物做过的事里找下一场值得亲历的戏。世界绘卷在本地只读翻阅。重编时 Curator 可能把当前聊天的旧楼原文（含玩家输入）随请求发送给配置的 Brain 服务。",
  userTailReplacement:
    "先写所选的戏。读到这里，即使玩家没帮着编，他能碰上什么自己会想试试、想等个结果或愿意多待一会儿的事？有过这段经历，往后有什么不同？再从 ===【导演便签】=== 起落盘，给正文当下就能用的好主意，没演到的结果留在幕后作设想：",
};

export const sixthLines = {
  ...fifthLines,
  COMPOSITION_STAGE1_EXPERIENCE_LINE:
    "- 顺着正起作用的设定和玩家亲自投入的事想远一点。等局面变了，会有怎样一场今天还不可能、到那时却特别值得亲历的戏？从那里倒推缺的条件，再凭眼前的人和事正推。两头接得上，今天这件事本身又有什么好玩？若听人讲完就和亲自来一趟差不多，换个做法再选。安静相处也能让人舍不得走。",
  COMPOSITION_STAGE1_TIMING_AND_HANDOFF_LINE:
    "- 让人物自己出主意。眼前的人和事在他手里能有怎样的妙用？凭他的兴致和本事想个具体做法。换到参与者这边，哪一刻会让人自己冒出个念头，眼下恰好有办法去试？别指定玩家该想什么。哪怕他只随口应声，旁人也能办完自己做得了主的事，或自行收手。受托有范围，亲近不替人做主。",
  COMPOSITION_STAGE1_CONCRETE_DRAFT_LINE:
    "- 用自然段写出选中的戏。若一段经历值得带往后面，挑后来一件本就有人想办的事试试：抽掉这段经历，他办起来有何不同，旁人又会怎么接？让差别发生在做事当中。事情可以就此了结，别硬留尾巴。玩家不配合也能办成的照常办，真取决于回应的留作可能。不交日程、分支树或玩家的答案。",
  COMPOSITION_STAGE2_DELIVERY_ITEM1_LINE:
    "  1. 只看台前各栏，正文能接到那个让人想参与的主意吗？把人物自己会发起的事和眼前能用的条件递出去。让人赶得上自己发现、决定怎么用。合读后拿掉替人选好的应对和靠它才成立的后文。已经发生的照实保留。",
  COMPOSITION_STAGE2_DELIVERY_ITEM2_LINE:
    "  2. 下次重编能读到五区，看不到草稿。对照实演，分清事情办到哪、各人怎样理解、以后还有哪些可能。各区据同一进展落笔，别把刚想好的收场写成另一栏的现状。私心、秘密、未来照应留幕后。",
};

// Relationship context survives even when no opening is selected. Keep it
// usable on quiet turns as well as during a change of activity.
const instructions = [
  ["本次任务【顺势续脉与主动编排】",
    "本次任务【顺势续脉与主动编排】：用实演重看上版底牌。让临场好主意也有后来。谁说过什么，谁真做到了哪一步？别拿上次盼着发生的事补全中间。按时间和消息更新各人的做法。换办法能继续的留住，已拒绝或错过的安排撤下。正有兴致就留在当下，尽兴了也可以散场。"],
  ["③【当前中观一幕与选定局面】",
    "③【当前中观一幕与选定局面】：实演到哪，眼前还值得亲历什么？写清人已着手的事和玩家还来得及改变的部分。换幕时带走会使下件事做法不同的来由，无关就收住。"],
  ["关系与分寸：一句话正向锚定核心角色开局",
    "关系与分寸：用开局已公开的相处方式、称谓和边界定分寸。初遇就按初遇来。隐情留幕后，临时条件归当期切口或 [硬底账]。"],
  ["关系与分寸：一句话正向锚定核心角色跨场",
    "关系与分寸：跨场仍可用的公开相处依据。彼此已经能怎样相待，什么边界仍有效？有变化写最能说明分寸的共同经历，别替一句表态断定整段关系。隐情留幕后，临时条件归当期切口或 [硬底账]。"],
  ["1. 首选引子（选眼下就值得玩的机会",
    "1. 首选引子（把眼前的趣味交到现场。人物凭什么主动、用什么办法，或现场多了什么可利用的变化？具体到人一来就能参与。发现要靠亲自试的，给试得出来的条件，留住不同用法。无需替各方演完来回）｜适用时机：真正不可缺的公开前提，别等玩家先想出这个主意｜角色当下态度：换种做法仍有用的公开依据，此人当面愿意做到哪、手头有什么。无人时写处境，不预填反应。"],
];

export function reviseSixthInstructions(js) {
  let out = reviseInstructions(js, instructions);
  out = replaceExactOnce(out,
    "哪件远处的事仍值得牵挂，谁一直在为它做事？眼下的得失若改变了它，留下后来能用上的具体差别和来由。没有牵连的事各自发展。",
    "哪件远处的事仍值得牵挂，谁在为它做事？哪些条件已经满足，哪些还看后来的行动？留下让人改变做法的经历和实绩。各线只在真有牵连处相接。",
    "agency-6:horizon");
  // Only ordinary cards. Keep the pressure setting, no-card paths, Directed
  // and the distinction between an opening and an in-progress exchange.
  return replaceExactOnce(out,
    '以最新言行和现场为准，前提变了就换做法或放下。${force}已发生的得失仍然算数。各人凭自己的所知与打算行事，尚无来路的答案可以继续未知。别预定结果，别替玩家说话或作主。到需要他决定处停下。',
    '先接玩家当下的言行。前提变了就换做法或放下。${force}已发生的得失算数。各人凭所知行事，尚无来路的答案可以继续未知。人物能自己办成的尽可办成。若乐趣在玩家怎么用眼前的机会，让他来得及亲自试。别预定结果，别替玩家说话或作主。',
    "agency-6:ordinary-card");
}
