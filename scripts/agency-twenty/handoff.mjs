import { edit } from "../agency-ten/edit.mjs";

// A player message *before* the latest scene can justify an existing
// commitment. It cannot be evidence of a subsequent reply to that scene.
// Use only the order in the supplied transcript. Never infer a pending
// question or a decision from dialogue, punctuation or the host preset.
export function frameHandoff(source) {
  const { replace, done } = edit(source);
  const transcript = "  function brainSceneTranscript(turns, focusInputs) {";
  replace(transcript, `  function sceneBoundary(ctx) {
    const last = ctx.recentTurns?.at(-1);
    if (ctx.lastIsUser || last?.role !== "assistant" || last.floor !== ctx.lastFloor ||
        !Number.isSafeInteger(last.floor) || last.floor < 0 || !last.proseExcerpt?.trim()) return "";
    const before = ctx.recentTurns.at(-2);
    const source = before?.role === "user" && before.floor >= 0 &&
      before.floor === last.floor - 1 && before.proseExcerpt?.trim()
      ? "F" + before.floor + " 的玩家输入在这段正文之前，不能当作对其中新情况的事后答复。"
      : "此后未见新的玩家输入。";
    return "【实演止于 F" + last.floor + (last.wasTruncated ? "·节选，缺处勿猜" : "") +
      "】" + source + "已发生的照认，先前已定或交托的按最新实况办。";
  }
${transcript}`);
  const tail = '          key: "tail",\n          priority: 0,\n          text: `\n请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘：`';
  replace(tail, tail.replace('请先写', '${sceneBoundary(ctx)}\\n请先写'), 2);

  // Distinguish a proposed opportunity from evidence. The cue rows are
  // shared with worldbook scanning and must stay byte-identical. Put
  // context in the non-scanning header in both bridge modes.
  replace('    const multiBeatClause = selectedSparks.length >= 2 ? "（多切口仅限同节拍顺势串联，严禁替玩家越过中途决策节点）" : "";',
    '    const multiBeatClause = selectedSparks.length >= 2 ? "（同一拍能自然相连才合用，有先后依赖的等前提成立）" : "";');
  replace('  lines.push(`🧭【使用原则】先接玩家当下的言行。先前步骤已过就跳过。各人有理由就换个办法，没必要就放下。${force}各人凭所知拿自己的主意。若乐趣在玩家亲自试的那一步，让他赶得上。合演依原有授权，重大选择只承接本人已决定或交托的部分。幕后提示勿照抄或回显。${multiBeatClause}`);',
    `  const carriedOpportunity = selectedSparks.some(sp => !sp.inProgress &&
    Number.isSafeInteger(sp.createdFloor) && sp.createdFloor >= 0 && sp.createdFloor < state.micro.lastSyncedFloor);
  const timing = carriedOpportunity
    ? "这里有先前的构思。开场已过就跳过，仍有用的条件可换个做法接上。前提不在就放下。"
    : "机会依现场取舍，做法可变。";
  lines.push(\`🧭【使用原则】先接玩家当下的言行。\${force}\${timing}各人凭所知行事。NPC 能自己办成的尽可兑现，提议本身不算双方已谈妥。幕后提示勿照抄或回显。\${multiBeatClause}\`);`);
  return done();
}
