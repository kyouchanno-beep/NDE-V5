import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { reviseInstructions } from "../agency-playtest/arrangement.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";

export const twelfthTail =
  "先写出选中的戏，写到能体会这人这样做的妙处。再从 ===【导演便签】=== 起落盘。首选交出当下值得亲历的部分，给足已经挣来的回报，保住玩家还来得及改变的事。";

// Keep eleven's discovery, initiative and relationship briefs. The last part
// of the manuscript is where the author can still change *what* happens.
const stage = {
  COMPOSITION_STAGE1_BIDIRECTIONAL_LINE:
    "- 从最想亲历的那一刻倒推，再顺着各人所知所求试走。若省掉过程直接看结果，玩家会错过什么，或正好得偿所愿？让机会从各人本来就要办的事里长出来。若全靠巧合把答案送到眼前，换成玩家能凭已有经历、本事或关系亲自发现的门道。已经挣来的回报，尽管兑现。",
  COMPOSITION_STAGE1_CONCRETE_DRAFT_LINE:
    "- 草稿直接写戏，写到人物出手后处境真有不同。若留有参与的乐趣，试让玩家比设想中更早出手，谁会因此换个办法，原来哪段可以整个作废？把区别写进戏里。玩家旁观或走开，各人也能自行办完、变卦或放下。旧事若起了作用，写出今天因此才有的不同。别替玩家接招，不列分支树或自评。",
  COMPOSITION_STAGE2_DELIVERY_ITEM1_LINE:
    "  1. 从实演走到的地方重新写。把人物此刻能使出的具体办法和使它奏效或受阻的公开条件一道递出。若乐趣在亲自试，把代办的经过换成玩家此刻还用得上的机会。让人看得出从哪里着手，不列玩家的行动菜单。",
  COMPOSITION_STAGE2_DELIVERY_ITEM2_LINE:
    "  2. 若看点就在人物自己办成的事，条件已足就给到结果。受托的事按原范围自行办，成败看实情。别为等玩家而拖住人物。实演已走在前面，照新处境另想。秘密与尚取决于回应的后手只留幕后，未选方向可自行演化或放下。",
};

// Use the existing three sections. No verdict, extra field or story-text
// filter: a visible action may itself be the whole point of a scene.
const instructions = [
  ["【第二阶段：高保真、各司其职的工程交付",
    "【第二阶段 · 分清眼下可演的事与有条件的后手】"],
  ["第一阶段草稿写定后，立刻从",
    "从 `===【导演便签】===` 开始依次交付下列三段。勿用代码块包裹，第三段结束后勿附额外文字。"],
  ["- 合读所有台前栏位。",
    "- 候场时还不知道玩家下一句。保住首选单独递出就有的乐趣，别把草稿试走的一路缩写成剧情梗概。合读各栏，撤掉重复和预排的回应。"],
  ["  4. `角色当下态度` 也供场记",
    "  4. `角色当下态度` 也供场记和续演参考。只取有公开依据、换种做法仍会影响此人取舍的关切、本事或分寸。别指定下一步反应，也别暗示藏了什么。"],
  ["③【当前中观一幕与选定局面】",
    "③【当前中观一幕与选定局面】：记清实演真正走到的地方和仍值得亲历的事。把尚能改变的部分连同所需条件留作后手，别当实绩。已尽兴可收束。"],
  ["1. 首选引子（此人自己想出的做法",
    "1. 首选引子（写出人物自己的办法和由此生出的机会。过程值得参与，交出此刻可借力的实情。看点就在办成，写到结果。别预排接招、台词动作串或玩家去留）｜适用时机：必要的公开前提｜角色当下态度：换个做法仍有用的公开关切或分寸。"],
];

// Match only the pinned browser source at build time. These literals cover
// the shared Init/Tick template and the Brain-only tool arm of all providers.
export function arrangeTwelfth(source) {
  const { lines } = probeBrowserScript(source);
  let js = reviseInstructions(source, instructions);
  function swap(label, before, after) {
    js = replaceExactOnce(js, before, after, "twelve:" + label);
  }
  for (const [id, text] of Object.entries(stage))
    swap(id, JSON.stringify(lines[id]), JSON.stringify(text));

  swap("scope", "只露眼前一拍，载体可替换，不写死连续剧步骤",
    "按眼下成立的条件交付，载体可换，不写死连续步骤");
  swap("history", "哪件实事让日后的相处或处境有了不同可能？",
    "记下使日后相处或处境有不同可能的实事。");
  swap("basis", "各人正过怎样的生活，凭什么知道或误信什么，",
    "写清各人的生活、知情或误信的来路，以及");
  swap("conditions", '实演改变了哪些相处分寸、意愿或筹码" : "眼下能办到哪里、彼此是什么分寸"}？若有人相互牵动，写明谁做的事让谁改了主意，事情因此多了什么走法。各自离场后凭什么还会行动，何种变化会让人放下？',
    '实演已改变的相处分寸、意愿或筹码" : "各人的能力和相处分寸"}。若有人相互牵动，记明谁的行动让谁多了机会或不得不变招。写清离场后继续行动的理由与作罢条件。');

  swap("goal", "写出选中的场面和人物出手后的变化。再在 result 从 ===【导演便签】=== 起交付三段落盘内容，勿重复草稿",
    "写出人物的主意如何改变当下。再在 result 从 ===【导演便签】=== 起交付三段，把仍有变数的后续留在底牌，勿重复草稿");
  swap("result", "首选留住当下能玩的部分，未公开的后手留在底牌。",
    "首选交出使这场戏好玩的具体行动与公开条件。可兑现的给足，取决于回应的走法留在幕后。");
  return js;
}
