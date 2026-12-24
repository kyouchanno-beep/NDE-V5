import { reviseInstructions } from "../agency-playtest/arrangement.mjs";
import { edit } from "../agency-ten/edit.mjs";

// Browser helpers. Use only turns already selected for this private request.
// The pairing is an index into this transcript, never a grant of permission.
// Keep [F… assistant] intact for trace provenance. Don't rescan the labels.
const sources = String.raw`  function brainSceneTranscript(turns) {
    const inputs = [];
    return turns.map((t) => {
      const header = "[F" + t.floor + " " + t.role + "] ";
      const summary = t.summary ? "摘要:" + t.summary + "\n" : "";
      const excerpt = String(t.proseExcerpt ?? "");
      const partial = t.wasTruncated ? "·节选" : "";
      if (t.role === "user") {
        inputs.push("F" + t.floor + (excerpt.trim() ? partial : "·无可读输入"));
        return header + "【玩家输入" + partial + "】\n" + excerpt;
      }
      const note = inputs.length ? "前接" + inputs.join("、") : "近轮未见本次的新输入";
      inputs.length = 0;
      return header + "【正文实演" + partial + "·" + note + "】\n" + summary + excerpt;
    }).join("\n\n");
  }

  function syncInputSource(ctx) {
    const refs = ctx.replyInputFloors;
    const origin = Array.isArray(refs) ? refs.map(n => "F" + n).join("、") : "";
    const text = Array.isArray(refs) && !refs.length ? "" : String(ctx.latestUserText || "").trim();
    return "【本轮玩家输入】" + (origin ? origin + "\n" : "") +
      (text || "本次未见可用的新输入，不推断新授权或态度。");
  }

`;

const instructions = [
  ["   - fact_line：",
    "   - fact_line：记下影响后来的实际变化。若牵涉玩家的重要决定，先据本轮输入写清本人选了什么或只做了什么，再记正文中谁做了什么。额外代演的决定注明出自合演、本人未表态。已发生的结果照记，先前明确委托仍按原范围有效。跳时、过章、允许合演都不扩大授权。只写相关的事，勿转录场外私语。"],
];

export function separateRoles(source) {
  const { replace, block, done } = edit(reviseInstructions(source, instructions));

  const intro = "  function buildBrainCoreGuidelines(hasPrior) {";
  replace(intro, sources + intro);
  // Only render these headers in Init/Tick. Keep the unlabelled scan text
  // for dormant recall, and all original floor headers for trace checking.
  const oldHeader = "【近轮实演（据此更新现场，追述旧事要区分当时经过与如今的说法）】\n" + "${recentText";
  replace(oldHeader, "【近轮实演 · 重要选择据玩家输入核对，正文记经过，追述分清当时与如今】\n" +
    "${brainSceneTranscript(ctx.recentTurns)", 2);
  block("    const factScope = \"按当前分支的实演", "    const lines = [\n      `1. 事实、授权与素材口径",
    '    const factScope = "按当前分支实演和生效的更正办。玩家名下的重大决定，先看本人输入、明确委托或后来亲自履行支持到哪里。场记、摘要和正文即使一致，也可能同出一次合演。只有代演或材料不全，保留已发生的变化与他人的理解，别据此替玩家继续履约、认定偏好或新增权限。";\n');

  // Put the independent source nearest the first field Sync is about to write.
  // The user may have sent several messages, or none (Continue).
  replace("谁实际做到了哪一步。重大选择区分本人授权与正文代演",
    "重大选择先记玩家本人实际选到哪里，再记实演结果，额外代演注明归属");
  block("      `【本轮玩家输入】${String(ctx.latestUserText", "请仅返回严格合法 JSON：`",
    '      `【本轮正文原文】\\n${latest?.proseExcerpt || "无"}`,\n' +
    '      syncInputSource(ctx),\n' +
    '      `\n据此分清本人选择与正文合演。');
  replace("replyInputFloors: hCtx.replyInputFloors,", `replyInputFloors: hCtx.replyInputFloors,
            hasReplyInputText: Boolean(hCtx.latestUserText?.trim()),`);
  const apply = "  function applySyncResult(state, sync, floor, swipeId = 0, cooldownTurns = 5, options = {}) {";
  replace(apply, apply + `
    // Host information only. A missing field on a legacy replay is unknown.
    const noReplyInput = Array.isArray(options.replyInputFloors) &&
      (!options.replyInputFloors.length || options.hasReplyInputText === false);
    if (noReplyInput) sync = { ...sync, player_stance: "observing" };`);
  replace("      funnel: next.macro.funnel,\n      sparks: next.macro.sparks,",
    "      funnel: next.macro.funnel,\n      noReplyInput,\n      sparks: next.macro.sparks,");
  // Don't infer a vote from the assistant's continuation. Scene changes and
  // real exits still retire spent material. Directed handles existing grants
  // before this branch, and card consumption / ledger updates are unaffected.
  replace("if (!input.isNewFloorAdvance) {",
    "if (!input.isNewFloorAdvance || (input.noReplyInput && !input.sceneShifted && !consumedSafeExit)) {");
  replace("经玩家主动转向安全退回多向铺开", "焦点随局面变化退回多向铺开，转向缘由看实演与本人输入");
  replace("玩家已取道退路离开旧焦点，暂留白承接当前转向", "已离开旧焦点，暂留白承接当前变化");

  // A confirmed event can still include decisions made by the narrator.
  // Keep the full record in the ledger. No second, unattributed copy on a
  // card, including in saves which still have ten's inProgressSummary.
  block("    const normalizedFactEpistemic = sanitizeEpistemicType(sync.fact_epistemic", "    const retiredColdIds = [];", "");
  block("        if (safeSyncFactForProgress && factRelevantToSpark(sp)) {",
    "      } else if (sp.inProgress && sp.status === \"available\" && sp.inProgressSummary",
    "        delete sp.inProgressSummary;\n");
  replace(',\n            sp.inProgress && sp.inProgressSummary && "场记进展：" + sp.inProgressSummary', "");
  replace("        ...s.inProgress && s.inProgressSummary ? { lastProgress: s.inProgressSummary } : {},\n", "");
  block("          const lastSyncedFloor = state.micro.lastSyncedFloor || 0;\n          const isStaleProgressSummary",
    "          const cleanStance2 = stripNegativeSpoilerBans(sp.characterStance);", "");
  block("          const contBody = cleanProgress ?", "`依最新正文续演，不重演起手。", "          const contBody = ");
  // These are the two common surfaces when a decision is still in play.
  replace("让玩家觉察可用的机会，怎么试、肯付什么代价留给他。合演依原有授权。即使转场，承诺、交付或去向也只承接他已决定或交托的部分。",
    "让玩家赶得上能插手的变化。合演依原有授权。转场可照常，牵涉玩家的重大选择只承接他已经决定或交托的部分。");
  replace("合演依原有授权，足以改变彼此处境的选择只承接玩家已做或已交托的部分。",
    "合演依原有授权。过场时照样可以保留未决的事，别替玩家多答应一步。");
  return done();
}
