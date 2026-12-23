// Build-time copy only. No analysis of player text, dialogue, names or gestures.
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";

export const arrangementSpec = {
  id: "v5-agency-2",
  versionTag: "5.4.0-agency-draft2",
  scriptId: "nde_v5_agency_playtest_draft2",
  scriptName: "NDE 故事生态 (人物自主性二稿 · v5-agency-2 + live_scene)",
  shortLabel: "人物自主性二稿 · 各人先有自己的做法",
  summary: "独立试玩。调整 Brain 创作、台前取舍与普通切口呈现。沿用原有选卡、结算、权限、存档与调用方式。",
  userTailReplacement:
    "请先交一份能看出互动乐趣的剧情草稿。用各人具体的做法和玩家能亲历的变化写出来，给没定的事留出不同结果。再从 ===【导演便签】=== 起落盘，台前交接眼下用得上的公开条件和机会，后手留在幕后：",
};

export const arrangementLines = {
  COMPOSITION_STAGE1_EXPERIENCE_LINE:
    "- 把眼前这段戏当成一次值得亲历的遭遇来构思。顺着玩家正在享受或惦记的事，选出这段最想让他自己发现、试出或慢慢体会的东西。眼前再寻常的小事，换成这个人来办，有没有更想参与的做法？若只听一句结果就和亲身经历差不多，值得展开的过程在哪里？无需展开的利落带过。平静相处本身也能让人舍不得走。",
  COMPOSITION_STAGE1_TIMING_AND_HANDOFF_LINE:
    "- 先看人物自己有理由、有能力做的事。即使玩家只随口应一声，凭这人所知、所求和惯常的办法，他会把事情办到哪儿？他有权做的可以主动做到，有理由等候、拒绝或收手也照实写。受托只在授权内，关系亲近不互相代决。留给玩家的是他能改变的部分，别代他认下经历、心意或承诺。",
  COMPOSITION_STAGE1_BIDIRECTIONAL_LINE:
    "- 从体验倒推出场与得知的次序，也从已经发生的选择往前推。看谁因此多了一个办法、少了一条路，或对眼前的人有了新的看法。消息只传到有来路的人那里。若另一个人也受影响，把变化交给他，让他的做法又能改变眼前局面。各忙各的更自然就分开，玩家离开后也能从重逢时的差别发现后来。",
  COMPOSITION_STAGE1_CONCRETE_DRAFT_LINE:
    "- 把选中的戏写成自然段，写出人物怎样动手、玩家在什么时候能察觉和插手。若乐趣恰在结果未定，换个做法或没办成，下一步还有什么不同？若想来想去都一样，看看是不是先定了结局才补理由。保住能让区别成立的条件。人能改变心意，缘由要从经历里来。玩家若先做了、改道或拒绝，按已成事实重排，旧机会可以变样或消失。不交检查表、分支树或替人演完的对白脚本。",
  COMPOSITION_STAGE2_DELIVERY_ITEM1_LINE:
    "  1. 从草稿里挑正文仅凭眼前几句话不易想到、拿到便能换个演法的公开材料。把角色可自行采取的具体办法写成机会，把换了做法仍有用的公开立场、见闻或分寸交给 `角色当下态度`。另一时机才成立的事另候场。人物可以把自己的事做完，真正要看双方怎么做才知道的结果留在现场。",
  COMPOSITION_STAGE2_DELIVERY_ITEM2_LINE:
    "  2. 在 `===【后台底牌与后手】===` 的原有五区分开已发生、各人推测与条件性后手。④区保留谁从哪得知什么、答应到哪里、已经办到哪一步、什么变化会让打算作废。私心、未公开来历、可能的揭示与后续去留留在幕后。若公开前提尚缺，宁可只递眼下看得见的部分。",
};

// These are the fixed authoring instructions in A and its final output template.
// Change the actual destination fields as well as the creative brief. Patching
// only the brief leaves a later request for scripted reactions in the format.
const instructions = [
  ["- 守住草稿里最有价值的创作内核",
    "- 从草稿分流到下列位置。合读所有台前栏位，删去重复提示和替后续预定的表演。保留人物独有的办法、消息来路与真正有分量的约束。"],
  ["  4. 眼前可演切口与当下姿态",
    "  4. `当期切口` 写人物正在争取的具体机会，`适用时机` 写这件事所需的公开前提。态度会在续演中再次被参考，留能继续起作用的依据。表情、台词和情绪落点由现场生长，已有外显事实照实保留。"],
  ["场域气压：一句话无剧透",
    "场域气压：眼前场面可感的气氛与节奏松紧，随既有风味自然变化。别预告接下来要经过的场面或必须达到的心情。"],
  ["世界重力：（可选，纯日常/情感本",
    "世界重力：（可选，无需时留空）跨场仍有效的公开规则、阻力与代价。眼前位置、临时打算与尚待决定的去向不要固化在这里。"],
  ["世界重力：（可选，沿用上期",
    "世界重力：（可选，无需时留空撤下）跨场仍有效的公开规则、阻力与代价。沿用前先复核，眼前位置、临时打算与尚待决定的去向不要固化在这里。"],
  ["1. 首选引子（写成",
    "1. 首选引子（当下值得亲历的具体开端或变化。写到仍可参与、改道或不理会的地方。写清人物能自己做的事，保留已约定的条件和双方尚能改变的部分，不预演玩家回应或依回应才成立的下一幕。聚焦时从玩家实际做法生出的新局面往下写）｜适用时机：此事仍能成立的公开条件与时机｜角色当下态度：此人已经表现出来的主张、能动用的条件或相处分寸。限有公开依据、换个做法仍可参考的部分，隐藏意图留④区。无人时只写当下处境。"],
  ["2. 其余独立活切口（按局面",
    "2. 其余独立活切口（按需要续编号，沿用首条分工。铺开期平行独立。纵深聚焦时可横向展开，有真实先后依赖才标 [L1]/[L2]/[L3] 和 `[前置：L1]`，需要时用 [退路]。每条只在自己的条件下成立，不排必经顺序）｜适用时机：...｜角色当下态度：..."],
];

// Only touch standalone static string literals in the *built library*. Never
// run this on a request. Preserve the exact parser separators and field names.
export function reviseInstructions(js, edits = instructions) {
  for (const [start, value] of edits) {
    const prefix = '"' + start;
    const index = js.indexOf(prefix);
    if (index < 0 || js.lastIndexOf(prefix) !== index) throw new Error("编剧模板锚点漂移 " + start);
    // These fixed lines have no embedded ASCII quotes. Reject drift
    // (including escapes) instead of editing only part of a literal.
    const original = js.slice(index, js.indexOf('"', index + 1) + 1);
    if (JSON.stringify(JSON.parse(original)) !== original) throw new Error("模板格式变更 " + start);
    js = replaceExactOnce(js, original, JSON.stringify(value), start);
  }
  return js;
}

// Build a replacement header for ordinary plot cards only. Directed owns
// its own beat. Clock, trace and live-scene turns without a card keep A.
const stageHeader = [
  "if (selectedSparks.length) {",
  '  const force = protocolPressure === "assertive"',
  '    ? "前提仍在，让世界或人物主动办到眼下能办的一步。"',
  '    : protocolPressure === "guided"',
  '      ? "顺着玩家眼下的兴致，优先让合适的机会有实质进展。"',
  '      : "仅在贴合眼下互动时借用，尽可不用，别让外事打断相处。";',
  '  lines.push(`🧭【使用原则】以最新言行和现场为准。条件变了，放下原安排，仍成立的处境可以另有演法。${force}别预定双方互动的结果，别替玩家说话或作主。到需要他决定处停下。幕后提示勿照抄或回显。${multiBeatClause}`);',
  "} else if (hasStageCues) {",
].join("\n");

// Reorder only the public row, downstream of the unchanged eligibility,
// spoiler scrub and pressure controls. Both scan and display use this row.
export function reviseStageRows(js) {
  const changes = [
    ["if (hasStageCues) {", stageHeader],
    ["↳ 角色局内姿态指向：", "↳ 人物与处境（依最新实况取舍）："],
    ["${tag} ${cleanSparkText}${demoteNote}${stancePart}",
      "${tag}${demoteNote}${stancePart}\n     ↳ 眼前机会（做法可变）：${cleanSparkText}"],
    ["原切口行为分寸参考（以最新正文与已确认进展为最高依据，已翻篇的起手情绪或一次性动作请直接顺最新进展更新）",
      "先前分寸（仅取仍成立的部分，反应随现场变化）"],
    ["沿前文已展开互动继续推进一步（最新公开进展：${cleanProgress}）；只演眼前一拍，若双方已告一段落可直接顺势收束让戏，勿倒带重演开场起手。",
      "最新公开进展：${cleanProgress}。从这里接，按最新言行让人物办自己的事，留住玩家还能改变的部分。已结束就收住。"],
    ["沿前文已起手的「${topicLabel}」互动继续顺势推进一步或自然收尾；只演眼前一拍，勿倒带重演开场起手。",
      "「${topicLabel}」依最新正文续演，不重演起手。人物可自行办完，涉及玩家的选择由玩家决定。已结束就收住。"],
  ];
  for (const [from, to] of changes) js = replaceExactOnce(js, from, to, "agency-2:stage");
  return js;
}
