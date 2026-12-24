// Compile against the pinned seventh draft. None of these operations run
// on a live prompt, the player's words, or generated material.
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { reviseInstructions } from "../agency-playtest/arrangement.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";

export const eighthTail =
  "请用自然段写出选中的戏。让我从经过里看见，玩家不帮着编也会遇到什么值得亲历的事。若有后劲，试写到后来因此才不同的那一场，点明它还差什么。再从 ===【导演便签】=== 起落盘，把此刻就能玩到的部分递给正文。";

// The choice of experience precedes choreography. Keep the causal exchange
// from seven, but let it change which scene deserves the player's time.
const stage = {
  COMPOSITION_STAGE1_EXPERIENCE_LINE:
    "- 先选值得花这段时间的事。照常走到下个节点，省略中间这段，会舍不得哪一刻？沿着玩家亲自追过的事、人物自己的兴致或设定里没用足的可能，拿同一批材料另想一种过法。比较亲历时的滋味再挑，行程无须填满。眼下已经动人就让它继续，尽兴了可以散场。",
  COMPOSITION_STAGE1_TIMING_AND_HANDOFF_LINE:
    "- 把玩家的配合拿掉，各人凭自己知道的那一部分和手里的本事，最想办的事能办到哪儿？同一件事到了另一个人手里，对他有什么别的用处？若他真照自己的打算做了，先动手的人还能照旧吗？让真实的依赖和牵制改变做法。各忙各的也成立。",
  COMPOSITION_STAGE1_BIDIRECTIONAL_LINE:
    "- 有长线时，把眼光放到后来最想亲历的一场。它要靠今天谁做成什么、留下什么才能发生？从那里倒推，再用眼下真实的条件顺推。好事若只活在将来，换一换谁先动、何时让人看出分别，让今天先有值得投入的经历。事情可以当场了结。",
  COMPOSITION_STAGE1_CONCRETE_DRAFT_LINE:
    "- 用自然段写出选中的戏。哪怕玩家只随口应一声，别人也有自己的好主意。写到玩家自己能发现、享受或动手试的地方。再往后试写，倘若玩家另有办法，谁会换个主意，哪份乐趣会变样或落空？只写有分量的差别，依赖回应的标明前提。不代玩家作答，不列分支树。",
  COMPOSITION_STAGE2_DELIVERY_ITEM1_LINE:
    "  1. 从草稿有意思的地方往回找，把人物能自己做的事和玩家动手前就能察觉的依据一起递出。凡是还要玩家做出选择才成立的反应、答案与后果，连同替他想好的办法，从全部台前栏撤下。已决定或授权办的事照实推进。",
  COMPOSITION_STAGE2_DELIVERY_ITEM2_LINE:
    "  2. 下次重编能读到五区，读不到这份草稿。把依赖回应的好点子连同成立条件留给后来，写清谁已有理由改主意。临场换了做法就重新判断，别为了用上点子补造经过。未揭的秘密和未来照应只留幕后。",
};

const edits = [
  ["本次任务【开卷建盘与首幕点火】",
    "本次任务【开卷建盘与首幕点火】：从已经生效的设定和开场里选一件让人此刻就想参与的事。已有篇章，先想玩家亲历它和读完梗概会有什么不同。没有预排，也由你主动构思。"],
  ["本次任务【顺势续脉与主动编排】",
    "本次任务【顺势续脉与主动编排】：从实际经过里重新选戏。上回值得期待的事，谁真为它做了什么？临场冒出的新主意可能更好。让持续投入有纵深，把已发生的改变交到真正受影响的人手里。换了办法不等于拒绝，暂时没碰可以让路，已落空的别换皮重来。"],
  ["- 若乐趣就在相处，依这人",
    "- 若乐趣就在相处，哪怕没有下一次见面的安排，这个人今天自己想怎样过？依他的品味和两人一路形成的分寸，他会怎么让对方也有份？对方哪一点回应会让他改变玩法或收手？坦率、亲近或安静相伴都可以尽兴，受托有范围，亲近不替人做主。"],
  ["  2. 人物稳定特征与跨场关系基线",
    "  2. `关系与分寸` 在没有切口时也会递出。只留已公开的相处依据、称谓、许可与保留。`[权限与分寸]` 记已成立的权限。把临时策略、玩家可选的做法和触发后才有的让步留在幕后。"],
  ["  4. 普通切口续演会撤下",
    "  4. `角色当下态度` 会留到续演，写换种回应也成立的公开立场与分寸。对方要怎样才会松口归④区。正文自定当场的言行。"],
  ["③【当前中观一幕与选定局面】",
    "③【当前中观一幕与选定局面】：留下这段经历本身的乐趣、已经演到的地方、仍可参与之处。有待回应的妙处按条件留作设想，标明什么改变会让它失效。尽兴就结清。"],
  ["关系与分寸：用开局已公开",
    "关系与分寸：用开局已经公开的称谓、相处方式和边界定分寸。初遇照初遇写。此栏不列玩家的行动方案。"],
  ["关系与分寸：跨场仍可用",
    "关系与分寸：换个场合仍成立的公开相处依据。用共同经历说明实际改变，保留仍有效的边界，不替一句表态断定整段关系，不列玩家的行动方案。"],
  ["1. 首选引子（选此刻就能",
    "1. 首选引子（给人物自己想出的具体办法或可探究的现象，带上能看出分别的公开条件。只写无需预设玩家下一步便能成立的部分）｜适用时机：不可少的公开前提，别等玩家先想到办法｜角色当下态度：当面已表现的立场和分寸，换种回应仍能用。"],
];

export function arrangeEighth(seven) {
  const { lines } = probeBrowserScript(seven);
  let js = seven;
  for (const [id, text] of Object.entries(stage))
    js = replaceExactOnce(js, JSON.stringify(lines[id]), JSON.stringify(text), "eight:" + id);
  js = reviseInstructions(js, edits);
  const patch = (name, from, to) => { js = replaceExactOnce(js, from, to, "eight:" + name); };
  patch("horizon",
    "值得再去亲历的局面靠什么才能长成？保留使它逐渐成为可能、改变或不再成立的实绩和关系变化。还取决于谁怎样做，留作有条件的设想。",
    "保留让人愿意再来一趟的来由、已经改变的条件与关系。长线写到有望因此发生的那场戏及其未定前提，区分盼望、约定和实绩。");
  patch("chapter",
    "换幕换卷，旧事使新处境有什么不同，玩家日后有机会从哪里发现？没有来路就留在幕后",
    "换幕换卷，保留旧事使新处境不同的依据和日后可察觉之处，没有来路就留在幕后");
  // Same input and focus state. The label is a search hint: it can describe
  // a future use of an incidental detail rather than the player's objective.
  patch("focus", "⑦ 自然收束焦点（大披萨纵深模式）：当前聚焦「",
    "⑦ 自然收束焦点（大披萨纵深模式）：题名可能含设想，请凭玩家本人言行核对这次真正投入的事。原题「");
  patch("seeds", "③ 本阶段攒下的正文即兴新苗头：",
    "③ 正文即兴新苗头（核对实演，后续设想不作实绩或玩家意愿）：");
  return js;
}

export function reviseDelivery(source) {
  // This row goes both to prose and to lore scanning. No internal identifiers,
  // candidate titles or editorial material may stand in for a missing fact.
  let js = replaceExactOnce(source,
    '          const topicLabel = stripNegativeSpoilerBans(sp.focusTag || sp.sourceId || "当前交互");\n',
    "", "eight:no-private-fallback");
  js = replaceExactOnce(js, '「${topicLabel}」依最新正文续演', '依最新正文续演', "eight:continue");
  // Ordinary co-acting follows the host. Don't grant extra authority over
  // consequential decisions, or freeze all action until the player responds.
  return replaceExactOnce(js,
    "请结合玩家最新输入与近轮上下文直接承接当下局面，允许人物按自身处境主动行动、把事办完或回应眼前变化，把选择与决定权留给玩家。",
    "按玩家最新言行接住现场，各人凭所知办自己的事。合演依原有授权，足以改变彼此处境的选择只承接玩家已做或已交托的部分。",
    "eight:live-scene");
}
