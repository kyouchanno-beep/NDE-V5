// Compile against the unminified eighth draft. Only static instructions and
// section labels are edited. No search/replace ever runs on the story itself.
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { reviseInstructions } from "../agency-playtest/arrangement.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";

export const ninthTail =
  "用自然段写出选中的戏，让人看见此刻有什么值得亲历。若往事有用，让它改变今天的做法。若另有后劲，试写到那一场，留下未定条件。再从 ===【导演便签】=== 起落盘，台前递足眼下的乐趣，回应留给当事人。";

const stage = {
  COMPOSITION_STAGE1_EXPERIENCE_LINE:
    "- 先选戏。顺着玩家惦记的事、人物自己的兴致和设定里没用足的可能，用同一批人和条件另想一种过法。匆匆带过，哪一刻最让人舍不得？有过往可用时，谁因那段经历多了个旁人想不到的办法，或再也不肯照旧？试着拿掉那段往事，今天这场戏会差在哪儿？比较亲历的滋味再选。初遇也能精彩，眼下已动人就别用旧事打岔。",
  COMPOSITION_STAGE1_TIMING_AND_HANDOFF_LINE:
    "- 即使玩家只随口一应，各人凭自己的见闻、本事和处境，想办的事能自己办到哪儿？把留下的影响交给真受影响的人。同一件事，别人拿来有什么不同的用处？顺着他这番行动再看，先动手的人还能照旧吗？让相互依赖和牵制改变办法。彼此无涉也各有生活。",
  COMPOSITION_STAGE1_BIDIRECTIONAL_LINE:
    "- 有长线时，从后来最想亲历的一场倒推它还差什么，再按眼下实情顺推。谁先动，玩家何时看出不同，自己有了主意还来得及试吗？把值得参与的机会放到它被人办完之前。若乐趣恰在别人独力办成后的惊喜，就让它发生。尽兴了可以散场。",
  COMPOSITION_STAGE1_CONCRETE_DRAFT_LINE:
    "- 把选中的经历写到妙处，让人从经过看出为什么偏偏是这些人、此刻能有这番乐趣。若还要等玩家接手，试写到回应后的差别。换个办法或放手，谁会接着做、改主意或收手？只写有分量的可能和成立条件，不代玩家作答，不列分支树。",
  COMPOSITION_STAGE2_DELIVERY_ITEM1_LINE:
    "  1. 从草稿最有意思的地方倒着看，正文缺哪份公开来由就会照常演过去？把它和人物能自己做到的事交在一起，让玩家有机会自己看出门道。替他想好的解法、须他参与才见分晓的结果，从所有台前栏撤下。无需等他回应才成立的妙处可以给足，已授权的事照办。",
  COMPOSITION_STAGE2_DELIVERY_ITEM2_LINE:
    "  2. 下次重编看得见五区，看不见这份草稿。让后来的人能接着做事，留下谁因何有了不同的余地、现在还凭什么成立。解释有分歧，分别记下当时实绩与各方说法，别为圆场补写前史。未揭的秘密和有条件的后手只留幕后。",
};

const edits = [
  ["本次任务【开卷建盘与首幕点火】",
    "本次任务【开卷建盘与首幕点火】：从已生效的角色卡、世界书和开场出发。已有篇章，先挑最想亲历的部分，看看谁今天有条件先动。没有预排也主动拿出好戏，不必给初遇补交情。"],
  ["本次任务【顺势续脉与主动编排】",
    "本次任务【顺势续脉与主动编排】：从实演重新选戏。上回惦记的事，谁真为它做了什么？临场的新主意也能长成主线。持续投入就让人玩到原先玩不到的地方，换办法仍可继续，暂时没碰可以让路，真正拒绝或落空的别换皮重来。"],
  ["本次任务【开卷改道重编】",
    "本次任务【开卷改道重编】：玩家打回了开卷草案。按废案禁区和退回原因另起炉灶，守住开场已有的事实和权限。"],
  ["本次任务【中盘改道重编】",
    "本次任务【中盘改道重编】：上一版草案已被打回并剥离。看清退回原因与废案禁区，保留实演和更早底牌中仍成立的影响，另想一段值得亲自经历的事。"],
  ["- 若乐趣就在相处，哪怕",
    "- 若乐趣就在相处，依这人的品味和彼此现在的分寸，他今天想怎样享受这段时间，让对方也有份？共同经历若改变了两人的玩法，就让变化发生在互动里。回应可以让人更有兴致、换个做法或收手。自在相伴也能尽兴，亲近和旧许可都不替今天作主。"],
  ["3. 严守事实、原创历史与知情边界",
    "3. 把有来路的意外留给故事"],
  ["- 清楚分界以下层面",
    "- 人物可以真心弄错，照他的见闻让他行动，别让其他人凭空知情。新证据能改变旧事的解释，保住当时实际发生的部分。只有互相抵触的转述时，先沿能成立的影响往下写，存疑处留给有条件核实的人，不必硬造谜团。敢为世界与人物创造兼容已有事实的旧因和幕后真相，未揭的按各人获知渠道展开。不把新构思冒充前文证据，不替玩家倒填经历或动机。"],
  ["- 从草稿分流到下列位置",
    "- 合读所有台前栏位。留下使眼前不同的条件和行动，拿掉重复说明和替人排好的后续。"],
  ["  4. `角色当下态度` 会留到续演",
    "  4. `角色当下态度` 会留到续演。只交代换种回应仍有用的公开依据。谁凭什么会松口，留在④区。现场自行决定言行，别预排动作和台词。"],
  ["当前主调：一句话无剧透",
    "当前主调：用不剧透的简短预告写这一段的看点，未发生的别写成结果。"],
  ["永久锚点：（近几轮正文",
    "永久锚点：（有新落定的实质影响才写。记清当时谁做成什么，涉及说法只记谁作此表示与实际后果，存疑解释、预告和未定后手不入碑）"],
  ["（仅你自己下次可见。原五区",
    "（仅你自己下次可见。原五区仍准确够用、只换台前或更新独立台账，首行写 `[沿用]`，复核阀亮且核实无误写 `[沿用并已复核]`。沿用会原样保留整份旧底牌。旧判断失据、条件变了或旧稿不足以接续时，完整更新五区，保住仍有效的人名、物件、数字、承诺、时间线与认知差异。）"],
  ["③【当前中观一幕与选定局面】",
    "③【当前中观一幕与选定局面】：眼下这场为什么值得亲历，已经演到哪里，仍能亲身参与什么。留下改变玩法的来由，分开实演和待回应的设想，尽兴就结清。"],
  ["关系与分寸：换个场合仍成立",
    "关系与分寸：只写换场仍适用的公开相处依据、实际改变与边界。旧事若仍有用，交代它使谁如今怎样相处。单方说法和临时做法不外推。"],
  ["1. 首选引子（给人物自己想出的",
    "1. 首选引子（这人自己的好主意或值得探究的现象，带上此时看得出差别的公开条件。按现在就成立的部分写，不替玩家接招）｜适用时机：必要的公开前提，别等玩家先想到办法｜角色当下态度：当面已表现的立场和分寸，回应变了仍能用。"],
];

// Init, Tick and the old-world delivery budget check reconstruct this same
// heading. Relabel all three together without matching any live chat content.
const oldHeading = "【近轮真实正文（最高事实基准）】";
const newHeading = "【近轮实演（据此更新现场，追述旧事要区分当时经过与如今的说法）】";

function relabel(js, before, after, count) {
  const parts = js.split(before);
  if (parts.length !== count + 1) throw Error("九稿资料区锚点漂移 " + before);
  return parts.join(after);
}

// Shared formatters also serve the writers' room. Give only Brain the new
// scope, keeping identity, budget, source labels and raw data unchanged.
function sourceLabels(js) {
  const start = js.indexOf("  function _prod_buildBrainInitPrompt(");
  const end = js.indexOf("  function buildSyncPrompt(");
  if (start < 0 || end <= start) throw Error("九稿编剧资料区边界漂移");
  let brain = js.slice(start, end);
  for (const name of ["formatMvuPromptSection", "formatExternalMemoryLedgerSection"]) {
    brain = relabel(brain, name + "(ctx)", name + "(ctx, true)", 2);
  }
  js = js.slice(0, start) + brain + js.slice(end);
  for (const [name, old, next, count] of [
    ["formatMvuPromptSection", "时间/地点/境界/好感等冲突项一律以近轮真实正文为准",
      "现状按后来实演的变化更新，追述不改写当时经过", 2],
    ["formatExternalMemoryLedgerSection", "仅供把握既定事实与角色已知/未知信息边界，与正文冲突时以正文为准",
      "按记录时点核对实绩和知情范围，留意此后真正发生的变化", 1],
  ]) {
    js = replaceExactOnce(js, "function " + name + "(ctx) {",
      "function " + name + "(ctx, forBrain = false) {", name);
    js = relabel(js, old, '${forBrain ? "' + next + '" : "' + old + '"}', count);
  }
  return relabel(js, oldHeading, newHeading, 3);
}

export function arrangeNinth(source) {
  const { lines } = probeBrowserScript(source);
  let js = source;
  const patch = (key, from, to) => {
    js = replaceExactOnce(js, from, to, "nine:" + key);
  };
  for (const [id, text] of Object.entries(stage))
    patch(id, JSON.stringify(lines[id]), JSON.stringify(text));
  js = reviseInstructions(js, edits);

  // Replacing the ranking at its source avoids a second, contradictory rule.
  const ranking = "近轮已演出正文 > 玩家钉板/打回意见 > 角色卡与当前生效世界书 > 外部事实台账/编年史";
  patch("scope", 'const priorityChain = hasPrior ? "' + ranking + ' > 上期底牌与旧构思" : "' + ranking + '";',
    'const factScope = "按当前分支的实演与已生效的明确更正办。近轮新行动和结果更新现状，后来对过去的说法先归给说话人。对照当时的依据和后来变化，分清发生过、如今还有效、谁知道。摘要和碑文也可能有误。" + (hasPrior ? "旧底牌与预案须按实演重审。" : "");');
  patch("basis", '${priorityChain}（冲突以正文为准）。', '${factScope}');
  patch("no-ledger", "本阶段暂无场记流水，请直接以近轮正文为准", "本阶段暂无场记流水，近轮实演可核对眼前进展");
  patch("horizon", "保留让人愿意再来一趟的来由、已经改变的条件与关系。长线写到有望因此发生的那场戏及其未定前提，区分盼望、约定和实绩。",
    "哪件实事让日后的相处或处境有了不同可能？保留仍起作用的依据、后来变化和真正值得期待的场面，写明未定前提，区分盼望、约定和实绩。");
  patch("actors", "各方从何得知、误信什么，承诺和实绩各到哪里。",
    "各方凭什么知道、误信什么，实际做到了哪里。新说法或改口注明是谁的，未核实的解释别冒充旧事定论。");
  return sourceLabels(js);
}
