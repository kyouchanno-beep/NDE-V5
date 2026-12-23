// Independent Brain experiment. Reuse the third draft's player and relationship
// guidance, parser, handoff, and stage compiler. Edit static authoring text only.
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { reviseInstructions } from "./arrangement.mjs";
import { thirdLines } from "./third.mjs";

export const fourthSpec = {
  id: "v5-agency-4",
  versionTag: "5.4.0-agency-draft4",
  scriptId: "nde_v5_agency_playtest_draft4",
  scriptName: "NDE 故事生态 (编排四稿 · v5-agency-4 + live_scene)",
  shortLabel: "编排四稿 · 一个人办成的事怎样改变别人的打算",
  summary: "独立试玩。Brain 从人物彼此牵动的行动编排一段戏。沿用三稿的台前编译、结算、权限、存档与调用方式。",
  userTailReplacement:
    "请先写这段值得亲历的戏。读完该看得出，人物自己的办法为何能让事情走到这里，到了这里还有什么真由玩家做得不同。若只想好好相处，就把相处写好。再从 ===【导演便签】=== 起落盘，幕后接住真正改变的条件，台前只递眼下用得上的部分：",
};

export const fourthLines = {
  ...thirdLines,
  COMPOSITION_STAGE1_EXPERIENCE_LINE:
    "- 从卡里正起作用的事和玩家真正投入的经历，想远一点。等局面真的变了，能有怎样一场此前还不可能、到那时却特别值得亲历的戏？从那里倒推缺的条件，再凭眼下的人和事正推，看两头在哪儿接得上。跟最顺手的续法比，选此刻就有乐趣、又让人有所期待的过程。相处本身也可以已经足够。",
  COMPOSITION_STAGE1_BIDIRECTIONAL_LINE:
    "- 有人彼此牵动时，挑真正能改变局面的一手往下推。凭各自知道的事和手里的本钱，他这样办，谁原本可行的办法变了？那人有自己的好办法，能反过来让先动手的人也得重算吗？想想玩家没接招时事情凭什么继续或停住，再找玩家仍来得及改变去向的地方。各不相干就让他们各走各的。",
  COMPOSITION_STAGE1_CONCRETE_DRAFT_LINE:
    "- 用自然段写出所选的戏如何发生。若有长线，写到看得出眼下这件事怎样使后来的机会出现、变样或消失。情节有赖他人回应时，把一方最希望得到的配合拿掉试试。若还是照样抵达预定结果，找回真正会因人而异的做法或代价。既定大事可以照常发生。依赖回应的后来只作设想，别交问答、日程或分支树。重编从实演接手，临场好主意也算。分清换了办法、前提已失和事情已了，已拒绝的安排别换皮重来。",
  COMPOSITION_STAGE2_DELIVERY_ITEM1_LINE:
    "  1. 选正文只看近况容易漏掉、玩家现在就碰得到的变化。人物能独自办成的事可以做完。还要看彼此如何应对的，给出眼下能用的具体办法，让玩家赶得上插手。合读所有台前栏，别把后续行程拆散藏在气氛、关系和规则里。",
  COMPOSITION_STAGE2_DELIVERY_ITEM2_LINE:
    "  2. 下次重编读得到 `===【后台底牌与后手】===`，看不到整份草稿。把改变下次做法的来由和条件留在五区。卡中已有结局风险或转段条件，核对哪些已满足，哪些仍可改变。别把计划、猜测或未触发的后果结成事实。私心、情报来路的秘密与未来照应留幕后。",
};

// Work at the point of use. C04 is optional and can be absent right when
// interests first intersect. The draft above also works on an empty ledger.
// No new detector, profile, lens slot or released-script change.
const instructions = [
  ["本次任务【开卷建盘与首幕点火】",
    "本次任务【开卷建盘与首幕点火】：从当前生效的设定与开局实况出发。已有篇章，抓住眼下能改变人或事的关节。没有预排，也主动找出值得经历的方向。让首幕自己就好玩。"],
  ["本次任务【顺势续脉与主动编排】",
    "本次任务【顺势续脉与主动编排】：用近轮实演校正上版设想。就算暂时离开了现场，原来的人凭什么还会继续、改主意或收手？有事实和时间支撑才结算进展。眼前的戏还值得留就别急着换场，事情了结也允许余韵。"],
  ["- `===【当期台前风向与引子】===` 装进",
    "- `===【当期台前风向与引子】===` 是眼下的候场材料。换盒首轮优先递首选，随后由场记据实选用，也会让戏。视野可以越过这一盒。正文能看到递出的原字，哪怕藏在禁令里也会泄露秘密。"],
  ["③【当前中观一幕与选定局面】",
    "③【当前中观一幕与选定局面】：本幕有什么值得亲历，实际走到哪里，什么仍能改变结果或体验。若有人愿意继续，他现在能办什么、还缺什么？写清会使原办法失效的变化。已完成的收住，不排后续日程。"],
  ["先核对眼下世界土壤与设定里",
    "若眼下真有多方牵动，谁需要别人手里的一样东西，而对方为何不能轻易给？把这件事放进他们各自本来就会做的事里，看看玩家能遇上什么意想不到的机会。若并无相求或对立，照实写好初遇。"],
  ["先核对眼下是否真存在多方利益",
    "确有博弈才细推。站在对方知道的那一面，既然也有别的路，为什么肯谈，又能凭什么不答应？若一方改找旁人或先付了代价，谁反而有理由改变条件？让最有分量的得失改变做法。能顺畅合作或互不相扰就让它成立。"],
  ["先判断：眼下的场景变动",
    "这次变化是顺手插曲、改了办法，还是已经另有所往？回看受它牵动的人，消息传到谁、谁还照旧打算？若旧路确已走不通，依着各自的处境改办法或作罢，不靠巧合把玩家送回原路。没转向就接着演，别把一次回应定成长期偏好。"],
  ["场域气压：眼前场面",
    "场域气压：此时此地可感的氛围与松紧。离开此地才能见到的景象另候场，别预告下一站。"],
];

// These belong to template literals shared between Init and Tick. Keep the
// interpolated start/resume distinctions and the original five field names.
export function reviseFourthInstructions(js) {
  let result = reviseInstructions(js, instructions);
  result = replaceExactOnce(result,
    "仍牵动故事的人和事、各自想走到哪里。有共同经历改变今后走向时写清依据（只留成立的方向，允许玩家改道、推迟或拒绝，不替玩家定心愿或结局",
    "更远处还有什么值得牵挂，谁一直在为它做事？保留能改变它的关键条件、已成的代价与关系变化。方向仍开放，不替玩家定心愿或结局（只留确有来由的牵连",
    "agency-4:horizon");
  result = replaceExactOnce(result,
    "；换幕/换卷时写清新舞台的新规矩、新代价与更深难题",
    "；换幕换卷，旧事使新处境有什么不同，玩家日后有机会从哪里发现？没有来路就留在幕后",
    "agency-4:carry-over");
  return replaceExactOnce(result,
    "保留有效热账、物证与在场实况，写清谁从哪得知什么、答应到哪里、实际办到哪一步，以及因此能改变谁的做法",
    "保留有效热账、物证与在场实况。各方从何得知、误信什么，承诺和实绩各到哪里。彼此有关的，写清谁还得靠谁、谁另有出路、什么会让他改变主意。离场的人也只凭自己的消息和条件行事",
    "agency-4:interests");
}
