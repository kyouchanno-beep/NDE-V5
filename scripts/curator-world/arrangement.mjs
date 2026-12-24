// Compile against the fixed draft-six library, before a chat is loaded.
// No matching against model text, player input or the contents of a card.
import { reviseInstructions } from "../agency-playtest/arrangement.mjs";
import { sixthLines } from "../agency-playtest/sixth.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";

const stage = {
  COMPOSITION_STAGE1_BIDIRECTIONAL_LINE:
    "- 若别人的事牵动了这里，站到受影响的人那边。依他所知和他自己的本事、牵挂，他会怎样用眼前的条件？设想他已经动了手，玩家到场会发现原来的哪种做法不再合适，或有什么值得亲自一试的新机会？从中挑值得经历的来编。没发生的事保留为设想。不必人人相连，也尽可顺利办成。",
  COMPOSITION_STAGE1_CONCRETE_DRAFT_LINE:
    "- 用自然段写出选中的戏。抽掉这段经历，后来谁的做法会不同？从那里回看眼前，先替人物想出值得玩家接手的好主意。若趣味在亲手尝试，幕后想通它为何真能奏效，再换个做法试试。哪部分得靠自己的眼力、心意或取舍才有意思？把这部分留给玩家。人物自己能办到的尽管办完。不交攻略或分支树。",
  COMPOSITION_STAGE2_DELIVERY_ITEM1_LINE:
    "  1. 把玩家尚未做的那一手从所有台前栏里拿掉，连同假设他这样做才看见的答案。眼下还剩什么让人想试？把趣味落实到旁人主动办的事、可察觉的差别或当下可用的条件。想过的解法留在草稿，别用建议、示范或备选清单把它递回去。已经选择的照实承接。",
  COMPOSITION_STAGE2_DELIVERY_ITEM2_LINE:
    "  2. 下次重编读得到五区。谁做过什么、谁据此换了办法、还有谁蒙在鼓里，留下会改变后手的部分。若眼下遇不上，就留在幕后。别把猜想或刚想好的收场写成现状。用到台前时，只递当场能发现的变化，秘密和未揭的关联留在幕后。",
};

const instructions = [
  ["  1. 长期客观规则（",
    "  1. `世界重力` 跨轮沿用，只写长期有效的公开规则与成本。此刻谁手里还有什么、还剩多久、下一步怎么用都不放这里。"],
  ["  4. 普通切口续演时",
    "  4. 普通切口续演会撤下开头和时机。能让同一个人换个办法仍像他自己的公开分寸留在 `角色当下态度`。临场言行由正文演。"],
  ["世界重力：（可选，无需时留空撤下）",
    "世界重力：（可留空撤下）换过场、用过一次仍成立的公开规则和代价。会被下一步改变的现况交给现场。"],
  ["世界重力：（可选，无需时留空）",
    "世界重力：（可留空）换过场、用过一次仍成立的公开规则和代价。会被下一步改变的现况交给现场。"],
  ["1. 首选引子（把眼前的趣味交到现场",
    "1. 首选引子（写到人物主动做了什么、现场因此有何可感的变化。无人时也可以是值得探究的现象。具体到足以接手，只给玩家动手前可知的部分，换种回应也能成立）｜适用时机：不可缺的公开前提，别预填玩家的应对｜角色当下态度：此人已经表现出来的立场、意愿和分寸。别借此交代他藏着的打算。"],
];

export function arrangeWorld(js) {
  for (const [key, text] of Object.entries(stage)) {
    js = replaceExactOnce(js, JSON.stringify(sixthLines[key]), JSON.stringify(text), "world:stage:" + key);
  }
  js = reviseInstructions(js, instructions);
  const revise = (key, from, to) => {
    js = replaceExactOnce(js, from, to, "world:stage:" + key);
  };
  revise("vault",
    "与离线动向（保留真实矛盾与动态变化，不贴静态标签）；保留有效热账、物证与在场实况。",
    "与离场后的动向。按各人实际拥有的时间、消息和能力推演；未决的场外进展只留前提和可能影响，不借原创旧因提前结案。保留改变当下选择的实绩、物证与在场实况。");
  // The header reaches the writer, never the lore scan. Leave Directed, plain
  // no-card replies, pressure selection and multi-beat policy intact.
  revise("handoff",
    '先接玩家当下的言行。前提变了就换做法或放下。${force}已发生的得失算数。各人凭所知行事，尚无来路的答案可以继续未知。人物能自己办成的尽可办成。若乐趣在玩家怎么用眼前的机会，让他来得及亲自试。别预定结果，别替玩家说话或作主。',
    '先接玩家当下的言行。前提变了就换做法或放下。${force}各人凭所知办自己的事。让玩家觉察可用的机会，怎么试、肯付什么代价留给他。只落实他已经做出或授权的选择，别把可能的做法当成指令。');
  revise("gravity",
    'lines.push(`⛰️【规则与成长重力】${safeGravity}`);',
    'const carried = state.micro.lastSyncedFloor > state.macro.lastBrainFloor || state.micro.staleOnstageDirection;\n      lines.push(`⛰️【规则与成长重力】${carried ? "（沿用背景，当前余量与进展以最新实况为准）" : ""}${safeGravity}`);');
  return js;
}
