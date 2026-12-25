import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import { REPO_ROOT } from "../composition-playtest/transforms.mjs";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { edit } from "../agency-ten/edit.mjs";
import { buildIntegration } from "../agency-twelve/integration.mjs";
import { twelveSpec, twelveAtlasSpec } from "../agency-twelve/build.mjs";
import { arrange } from "./prompts.mjs";

const thirteen = {
  id: "v5-agency-13",
  versionTag: "5.4.0-agency-draft13",
  scriptId: "nde_v5_agency_playtest_draft13",
  scriptName: "NDE 故事生态 (编排十三稿)",
  shortLabel: "编排十三稿 · 换了办法以后",
  summary: "独立试玩。按玩家亲自接续的事重排后续。场记可对照近轮相关玩家输入，编剧沿用同档素材。无新增模型调用。",
  userTailReplacement: twelveSpec.userTailReplacement,
};
const atlas = {
  ...thirteen, id: thirteen.id + "-atlas", versionTag: thirteen.versionTag + "-atlas",
  scriptId: thirteen.scriptId + "_atlas", scriptName: "NDE 故事生态 (编排十三稿 + 世界绘卷)",
  shortLabel: "编排十三稿 · 世界绘卷",
  summary: "魔杖菜单 → 世界绘卷。本地索引，未开启自动整理。" + thirteen.summary,
};

function runtime() {
  const source = "scripts/agency-thirteen/focus.ts";
  const { outputFiles, metafile } = buildSync({
    absWorkingDir: REPO_ROOT, entryPoints: [source], bundle: true, write: false,
    format: "iife", globalName: "playerFocus", platform: "browser", target: "es2020",
    charset: "utf8", metafile: true,
  });
  if (Object.keys(metafile.inputs).join() !== source) throw Error("聚焦逻辑引入额外运行时依赖");
  return outputFiles[0].text.replace(/\n}\)\(\);\n$/, "\n  })();\n");
}

// Keep the twelve control executable. Replace whole *static* sections of
// its unminified browser code. No searches or substitutions on RP text.
function wire(source) {
  const { block, replace, done } = edit(source);
  const marker = "  function createDefaultFunnelState() {";
  replace(marker, runtime() + "\n" + marker);
  for (const [name, tag] of [["c", "candidate"], ["cv", "converged"]]) {
    const start = tag + " = {\n          focus,";
    replace(start, start + "\n          ...playerFocus.restore(" + name + "),");
  }
  replace("      return { focus, floor, outcome };",
    "      return { focus, floor, outcome, ...playerFocus.restoreRelease(rec) };");
  // Extend the model validator only. Directed and A02 still use their
  // original four-value sanitizer, never a synthetic vote on a ledger.
  replace('new Set(["investing", "observing", "withdrawing", "uninvolved"])',
    'new Set(["investing", "observing", "withdrawing", "uninvolved", "starting"])');
  replace("      let stagedShownIds = [];", '      let reviewedChoice;\n      let stagedShownIds = [];');
  replace("({ systemPrompt, userPrompt } = buildSyncPrompt(hCtx, promptState, {",
    "({ systemPrompt, userPrompt, reviewedChoice } = buildSyncPrompt(hCtx, promptState, {");
  replace("            replyInputFloors: hCtx.replyInputFloors,", "            reviewedChoice,\n            replyInputFloors: hCtx.replyInputFloors,");
  block("      noReplyInput,\n      sparks: next.macro.sparks,", "      sceneShifted: sync.scene_shifted === true,\n      nextStageMode:",
    `      reviewedChoice: options.reviewedChoice,
      replyInputFloors: options.replyInputFloors,
      hasReplyInputText: options.hasReplyInputText,
      choiceStance: sync.player_stance,
`);
  // Directed handles its own authorised sequence first. No card, fact or
  // improv seed is used as a proxy for an ordinary player's current goal.
  block("    const consumedSet = new Set(input.consumedIds.map(", "  function reconcileFunnelOnBrainMerge(",
    "    return playerFocus.advance(cur, input);\n  }\n");

  // Brain is free to make plot. It cannot vote itself into player focus.
  // Keep the existing rejection guard for attempts to force a closed line.
  block('    if (isInit) {\n      if (directive && directive.action === "converge"',
    '    if (cur.mode === "directed" && cur.directed?.status === "active") {\n      return cur;',
    '    if (isInit) return createDefaultFunnelState();\n');
  block('      if (directive.action === "converge" && directive.focus?.trim()) {',
    '    if (cur.mode === "converged" && cur.converged) {\n      const cv = { ...cur.converged };\n      if (!cv.pierceConsumed)',
    '    }\n');
  replace('const closedFocus = cur.converged?.focus || directive.focus?.trim() || cur.candidate?.focus || "";',
    'const closedFocus = cur.converged?.focus || cur.candidate?.focus || "";');
  // A brief absence changes the priority of a lead, not what the player
  // decided. Obsolete cards and stage directions still follow normal expiry.
  const cv = "      const cv = { ...cur.converged };\n      if (!cv.pierceConsumed)";
  replace(cv, `      const cv = { ...cur.converged };
      if (cv.choice) return { ...cur, converged: { ...cv, engagedInCurrentBox: false } };
      if (!cv.pierceConsumed)`);
  const label = "        const focusTag = explicitFocusTag ?";
  replace(label, `        const focusTag = !s.is_safe_exit && funnelLayer && nextFunnel.converged?.choice && !convergeDirectiveRejected
          ? nextFunnel.converged.focus : explicitFocusTag ?`);
  return done();
}

export function deriveThirteen(pkg) {
  const { spec: base } = probeBrowserScript(pkg.content);
  const drawing = base.id === twelveAtlasSpec.id + "-integration";
  if ((!drawing && base.id !== twelveSpec.id + "-integration") || base.scriptId !== pkg.id)
    throw Error("请从十二稿整合副本构建");
  const next = drawing ? atlas : thirteen;
  const js = identify(arrange(wire(pkg.content)), base, next);
  return packCandidate(pkg, next, js);
}

export async function buildThirteen(dir) {
  const files = await buildIntegration(dir);
  function build(file) {
    const pkg = deriveThirteen(JSON.parse(readFileSync(file, "utf8")));
    const name = probeBrowserScript(pkg.content).spec.id;
    return writeArtifact(dirname(file), "NDE-" + name + ".json", JSON.stringify(pkg, null, 2));
  }
  return { ...files, thirteen: build(files.integrated), thirteenAtlas: build(files.integratedAtlas) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  const { thirteen, thirteenAtlas } = await buildThirteen(process.argv[2]);
  console.log(thirteen, thirteenAtlas);
}
