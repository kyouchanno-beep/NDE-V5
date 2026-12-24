// Compile only against static literals from the pinned sixth draft + world five.
// Never inspect a player's words, a model's draft or a character card here.
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { reviseInstructions } from "../agency-playtest/arrangement.mjs";
import { arrangeWorld } from "../curator-world/arrangement.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";

export const seventhTail =
  "先用自然段写出选中的戏，让人从实际经过里读到此刻的乐趣。有后劲的，试写到后来因这次经历才可能有的那一场，交代它还看什么条件。再从 ===【导演便签】=== 起落盘，台前给现在能玩的，幕后留下改变后手的依据。";

// Four existing paragraphs, in reading order: choose the experience, let
// people actually try something, move the point of contact, write the scene.
const stage = {
  COMPOSITION_STAGE1_EXPERIENCE_LINE:
    "- 沿着玩家亲自投入的事和设定里还没用足的可能，想一场值得期待的戏。到那时，谁能做一件今天还做不到的事？从那里倒推欠缺的条件。眼前能不能先让人尝到其中的乐趣，愿意亲自去看它会变成什么样？这段经历本身就好，尽兴、休息或好好作别也足够。",
  COMPOSITION_STAGE1_TIMING_AND_HANDOFF_LINE:
    "- 先拿掉对玩家配合的假定。其他人各凭所知和本事，真想办成什么，会自己办到哪儿？若这改变了另一个人手里的条件，换到他那边，照他的打算和消息，会怎样借力或另想办法？顺着这番应对再看，先动手的人如今还能照原意办吗？彼此无涉就各过各的。",
  COMPOSITION_STAGE1_BIDIRECTIONAL_LINE:
    "- 有得编排时，拿最顺手的续法作底，用同一批人和条件另排一次。换一换谁先办成哪件事、玩家何时看出分别。若亲自到场和事后听说差不多，试着把机会提到结果之前。等人自己生出个念头，还来得及试吗？选更想亲历的写，原来的续法也能胜。已经错过的就从余下的影响接，别倒带。",
  COMPOSITION_STAGE1_CONCRETE_DRAFT_LINE:
    "- 从现场写到这番安排真正有意思的地方。哪怕玩家只随口回应，别人也能拿出自己的好办法，不把出主意的活推给他。若后来指望玩家配合，换掉这种配合试试，谁还会往下做，什么真会变样或落空？只挑影响这段戏的差别写。依赖回应的都作设想，不排分支树，不代玩家作答。",
  COMPOSITION_STAGE2_DELIVERY_ITEM1_LINE:
    "  1. 只读台前各栏，能看出这一次和照常发展有何不同吗？给当场能遇见的行动和看得出分别的条件。留给玩家亲自想、亲自试的那一步，连同要靠它才知道的答案，别抢先写进任何台前栏。已经做的照实接住。",
  COMPOSITION_STAGE2_DELIVERY_ITEM2_LINE:
    "  2. 下次重编读得到五区，读不到这份草稿。若想让后来的好戏接得上，把谁因什么改了做法、还有什么未定分开记。设想再精彩也不能冒充已发生。秘密、消息来路的隐情和将来的照应留幕后。",
};

const instructions = [
  ["本次任务【开卷建盘与首幕点火】",
    "本次任务【开卷建盘与首幕点火】：从已生效的设定和开局实况里找能长出一段好戏的地方。已有篇章，找眼下仍能由人做出差别的地方。没有预排，也由你主动构思。"],
  ["本次任务【顺势续脉与主动编排】",
    "本次任务【顺势续脉与主动编排】：对照上回想让人期待的事，实演让它更近了、变了，还是已经不值得等了？临场想出的办法也算。沿着真正改变的条件，重排受影响的人接下来会做的事。持续投入的值得往深处写。分清换了办法、暂时没碰和真的拒绝。已落空的别换皮重来，正尽兴的不急着换场。"],
  ["- 若乐趣就在相处或一起做事",
    "- 若乐趣就在相处，依这人的品味和两人已有的分寸，他自己想怎样享受这段时间？对方真实的回应里，什么会让他更有兴致、换个玩法或收手？即使关系原地不动，过程也能只属于这两个人。亲近不替人做主，受托有范围。"],
  ["③【当前中观一幕与选定局面】",
    "③【当前中观一幕与选定局面】：这段经历的趣味、实际进展和眼下可以亲自参与的地方。谁的做法已经改变了旁人的余地？哪一步尚在争取，前提变了可以怎样改？已尽兴就结清，别替下一场预支回应。"],
  ["1. 首选引子（写到人物主动做了什么",
    "1. 首选引子（选此刻就能碰到的那一处。递出人物自己拿出的主意及眼前可察觉的变化，或值得亲自探究的现象。让人有机会自己发现怎么用，不代演前因后果）｜适用时机：不可缺少的公开前提，不等玩家先想出办法｜角色当下态度：此人当面愿意做到哪、还能凭什么办。只用换种回应也有用的公开依据。"],
];

export function arrangeSeventh(six) {
  let js = arrangeWorld(six);
  const { lines } = probeBrowserScript(js);
  for (const [id, text] of Object.entries(stage))
    js = replaceExactOnce(js, JSON.stringify(lines[id]), JSON.stringify(text), "seven:" + id);
  js = reviseInstructions(js, instructions);
  // These two fields are shared template literals with Init/Tick interpolation.
  // Keep the protocol, the existing "carry forward" path and all fact controls.
  js = replaceExactOnce(js,
    "哪件远处的事仍值得牵挂，谁在为它做事？哪些条件已经满足，哪些还看后来的行动？留下让人改变做法的经历和实绩。各线只在真有牵连处相接。方向仍开放，不替玩家定心愿或结局（只留确有来由的牵连",
    "值得再去亲历的局面靠什么才能长成？保留使它逐渐成为可能、改变或不再成立的实绩和关系变化。还取决于谁怎样做，留作有条件的设想。各线有来由才相接，不替玩家定心愿或结局（保留有效旧因",
    "seven:horizon");
  return replaceExactOnce(js,
    "彼此有关的，写清谁还得靠谁、谁另有出路、什么会让他改变主意。",
    "若有牵动，记下谁的哪一手改了谁的本钱，他凭什么还肯合作或能另走一条路。未出手的打算标清前提。",
    "seven:actors");
}
