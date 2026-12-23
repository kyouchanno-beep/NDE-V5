// Static edits only. Keep the fourth draft's backcasting, co-creation and
// relationship work. No model-generated text is matched at runtime.
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { reviseInstructions } from "./arrangement.mjs";
import { fourthLines } from "./fourth.mjs";

export const fifthSpec = {
  id: "v5-agency-5",
  versionTag: "5.4.0-agency-draft5",
  scriptId: "nde_v5_agency_playtest_draft5",
  scriptName: "NDE 故事生态 (编排五稿 · v5-agency-5 + live_scene)",
  shortLabel: "编排五稿 · 人物做成的事改变后来",
  summary: "独立试玩。Brain 从已发生的改变编排下一场戏。重编时 Curator 可能把当前聊天的旧楼原文（含玩家输入）随本次请求发送给配置的 Brain 服务。",
  userTailReplacement:
    "请先写这段值得亲历的戏。让我从人物如今的做法看见，先前发生的事究竟改变了什么，玩家此刻还能亲手改变什么。一段自在相处也可以足够。再从 ===【导演便签】=== 起落盘，幕后留住会影响下一步的依据，台前递出眼前能玩的机会：",
};

export const fifthLines = {
  ...fourthLines,
  COMPOSITION_STAGE1_BIDIRECTIONAL_LINE:
    "- 有人彼此牵动时，让各方凭自己的消息和本事尽力办事。假如这一手真办成了，谁现在能做到从前做不到的事，谁的老办法已经行不通？换到受影响的人那边，他现在还办得成什么，值得去办吗？别为凑回原定结果让旁人失常，或把失去的便利原样奉还。顺利合作能让事情变简单，也值得兑现。",
  COMPOSITION_STAGE1_CONCRETE_DRAFT_LINE:
    "- 用自然段写出所选的戏。若有长线，从人物做法的变化中写出后来那场戏怎样成为可能、变样或消失。把玩家的配合拿掉试试，谁仍会自己行动，哪里真要等回应？让玩家赶得上参与，怎么参与还有区别。既定大事可以照旧，别预演玩家的答案。后来有条件才成立的只作设想，不交日程或分支树。",
  COMPOSITION_STAGE2_DELIVERY_ITEM1_LINE:
    "  1. 只给正文看台前这几栏，它还看得出眼前谁能主动做什么、何处仍要看现场吗？把改变做法的公开条件和有趣的机会递出去。人物自己有理由办的事由他发起，别拿玩家尚未想到的主意当开场条件。合读各栏，撤掉预告、替人揭底和代替玩家作出的反应。",
  COMPOSITION_STAGE2_DELIVERY_ITEM2_LINE:
    "  2. 下次重编能读到五区，看不到整份草稿。留下使人改主意的来由、实绩和仍生效的条件。对照原有篇章，哪些条件已经满足？实际选择能使远处的机会提前、推迟、改变或落空。推测、后手与转段风险不作事实。私心、秘密与未来照应只留幕后。",
};

const instructions = [
  ["本次任务【顺势续脉与主动编排】",
    "本次任务【顺势续脉与主动编排】：从实演接手，包括临场的新主意。哪些设想被办成、换了办法、已经错过或明确拒绝？依据各自收到的消息和过去的时间，留下仍然成立的影响，撤下失效安排。正有兴致就留在眼前，事情已了也允许余韵。"],
  ["③【当前中观一幕与选定局面】",
    "③【当前中观一幕与选定局面】：这段戏值得亲历在哪里？写明实演走到哪，眼下谁因此换了什么做法，还有什么来得及改变。该收的事结清，影响仍在的带到下一幕。别排后续日程。"],
  ["确有博弈才细推。",
    "确有博弈才细推。把自己放在对方的位置，凭什么答应、又能靠什么拒绝？他最有把握的一手会让谁不得不重算？若他抢了先，旁人还能凭什么应对，又有哪件事确实来不及了？有本事挣回的就能挣回。能痛快合作或互不相扰时，别硬设阻力。"],
  ["场域气压：此时此地",
    "场域气压：这一场仍适用的气氛与松紧。可被多轮沿用，眼前一刻的时地、动作和预告不放这里。"],
  ["1. 首选引子（从现在能成立",
    "1. 首选引子（选眼下就值得玩的机会。写出人物凭自己的处境会采取的具体办法，或现场足以让人改变打算的变化。到了对方还可以有不同回应的地方，留给现场。无需预写玩家怎样配合、旁人怎样露底）｜适用时机：眼下须成立的公开前提｜角色当下态度：给续演留换个做法仍有用的公开依据。此人当面愿意办到哪、如今手头还能用什么？无人时写处境。无需复述起手。"],
];

export function reviseFifthInstructions(js) {
  let out = reviseInstructions(js, instructions);
  out = replaceExactOnce(out,
    "更远处还有什么值得牵挂，谁一直在为它做事？保留能改变它的关键条件、已成的代价与关系变化。",
    "哪件远处的事仍值得牵挂，谁一直在为它做事？眼下的得失若改变了它，留下后来能用上的具体差别和来由。没有牵连的事各自发展。",
    "agency-5:horizon");
  // Only the ordinary plot-card header (including continuation) uses this
  // literal. Preserve the pressure choice, multi-beat clause and firewall.
  return replaceExactOnce(out,
    '以最新言行和现场为准。条件变了，放下原安排，仍成立的处境可以另有演法。${force}别预定双方互动的结果，别替玩家说话或作主。到需要他决定处停下。',
    '以最新言行和现场为准，前提变了就换做法或放下。${force}已发生的得失仍然算数。各人凭自己的所知与打算行事，尚无来路的答案可以继续未知。别预定结果，别替玩家说话或作主。到需要他决定处停下。',
    "agency-5:public-handoff");
}
