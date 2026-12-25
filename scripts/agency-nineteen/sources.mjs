import { edit } from "../agency-ten/edit.mjs";

// A claim made in prose, a player input and a Sync
// interpretation are three different things, even when the names agree.
export function projectSources(source) {
  const { replace, block, done } = edit(source);
  const format = "  function formatLedgerFactLine(rec, shownTurns) {";
  replace(format, `  function deliveredScene(turns, floor) {
    if (!Array.isArray(turns)) return;
    const matches = turns.filter(t => t.floor === floor);
    const t = matches[0];
    if (matches.length === 1 && t.role === "assistant" && !t.wasTruncated &&
        Number.isSafeInteger(t.swipeId) && t.proseExcerpt?.trim()) return t;
  }
  function sceneIdeas(seeds, turns, records) {
    const refs = new Set();
    const lines = [];
    for (const seed of seeds) {
      const t = deliveredScene(turns, seed.floor);
      const detail = typeof seed.detail === "string" ? seed.detail.trim() : "";
      if (!detail) continue;
      const tag = "F" + seed.floor;
      if (t) {
        // An excerpt points to something worth another look, not proof
        // that what was said is true, public, or a choice by the user.
        if (t.proseExcerpt.includes(detail)) lines.push("- [" + tag + " 正文摘引] " + JSON.stringify(detail));
        else refs.add(tag);
      } else {
        const reported = records.filter(r => r.floor === seed.floor && !r.supersededById);
        if (reported.length) refs.add(tag);
        else lines.push("- [" + tag + " 仅场记构想·未经核实] " + JSON.stringify(detail));
      }
    }
    if (refs.size) lines.push("场记建议回看 " + [...refs].join("、") + "，据实演与原有消息来路取舍。");
    return lines.join("\\n");
  }
${format}`);
  block("    const original = reported && pending && rec.epistemicType", "    const typeTag = rec.epistemicType",
    `    const turn = reported && rec.epistemicType === "fact" && deliveredScene(shownTurns, rec.floor);
    if (turn && Number.isSafeInteger(rec.swipeId) && rec.swipeId !== turn.swipeId)
      return "- [F" + rec.floor + " 已切换版本，勿沿用原记录]";
    const original = turn && turn.swipeId === rec.swipeId;
    if (original && !pending) {
      const refs = rec.replyInputFloors?.map(n => "F" + n).join("、");
      return "- [F" + rec.floor + " 据正文" + (refs ? "，本人选择只据玩家输入 " + refs : "，不推定本人选择") + "]";
    }
    const assertion = original ? "按本楼实演核对经过和消息来路，不据摘要判定知情范围。" : rec.fact;
`);
  // No change to state, branch selection or history correction rights.
  replace("const involvedTag = rec.involvedEntities &&", "const involvedTag = !original && rec.involvedEntities &&");
  replace('`（知情/持有者：${rec.holders.join("、")}）`',
    '`（${reported && rec.epistemicType === "fact" ? "场记所记知情范围·需核消息来路" : "知情/持有者"}：${rec.holders.join("、")}）`');
  // Keep a digest when the actual scene isn't present. A second retelling
  // of the same floor must not bypass uncertainty or a later correction.
  replace(').map((it) => `- [F${it.floor}] ${it.detail}`).join("\\n");', ');');
  replace("    const improvText = (state.micro.improvSeeds || []).filter((it)",
    "    const availableIdeas = (state.micro.improvSeeds || []).filter((it)");
  replace("    const earliestRecentFloor = ctx.recentTurns.length > 0",
    "    const improvText = sceneIdeas(availableIdeas, ctx.recentTurns, brainTimelineRecords(state));\n    const earliestRecentFloor = ctx.recentTurns.length > 0");
  replace('const improvText = (state.micro.improvSeeds || []).filter((seed) => !seed.digested).slice(-6).map((seed) => `- [F${seed.floor}] ${seed.detail}`).join("\\n");',
    'const improvText = sceneIdeas((state.micro.improvSeeds || []).filter(seed => !seed.digested).slice(-6), recentProseTurns, state.micro.recentFacts.slice(-8));');
  replace('state.micro.recentFacts.slice(-8).map((f) => formatLedgerFactLine(f))',
    'state.micro.recentFacts.slice(-8).map((f) => formatLedgerFactLine(f, recentProseTurns))');
  replace('if (scope.certainty !== "confirmed" && typeof sync.brief_for_brain === "string" &&\n        typeof sync.fact_line === "string" && sync.brief_for_brain.trim() === sync.fact_line.trim())',
    'if (typeof sync.brief_for_brain === "string" && [sync.fact_line, sync.improv_seed].some(\n        value => typeof value === "string" && sync.brief_for_brain.trim() === value.trim()))');
  // Also guard saves made before this candidate.
  const note = "    const noteFloor = state.micro.partnerFieldNoteFloor;";
  replace(note, `${note}
    const value = state.micro.partnerFieldNote.trim();
    if (state.micro.recentFacts.some(r => r.floor === noteFloor && r.fact === value) ||
        state.micro.improvSeeds?.some(i => i.floor === noteFloor && i.detail === value)) return false;`);
  replace("搭档实况：", "场记调度建议·经过另核：");
  replace("【搭档最新场记】", "【场记建议·经过另核】");
  replace("【近期即兴苗头】", "【近期即兴苗头·选戏参考，不据此认定事实】");
  // Re-running with an empty answer for these optional slots should
  // remove a suggestion left by a previous read of this same floor.
  const seedStart = '    if (typeof sync.improv_seed === "string" && sync.improv_seed.trim()) {';
  replace(seedStart, `    if (isSameFloorRerun) {
      next.micro.improvSeeds = (next.micro.improvSeeds || []).filter(item => item.floor !== floor);
      if (next.micro.partnerFieldNoteFloor === floor) {
        next.micro.partnerFieldNote = "";
        next.micro.partnerFieldNoteFloor = -1;
      }
    }
${seedStart}`);
  replace(`      const list = (Array.isArray(next.micro.improvSeeds) ? next.micro.improvSeeds : []).filter(
        (item) => !isSameFloorRerun || item.floor !== floor
      );`, "      const list = next.micro.improvSeeds || [];");
  return done();
}
