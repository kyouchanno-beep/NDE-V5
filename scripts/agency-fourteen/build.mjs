import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import { REPO_ROOT } from "../composition-playtest/transforms.mjs";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { edit } from "../agency-ten/edit.mjs";
import { buildThirteen } from "../agency-thirteen/build.mjs";
import { arrange } from "./prompts.mjs";
import { protectPremises } from "./premises.mjs";

function runtime() {
  const source = "scripts/agency-fourteen/focus.ts";
  const { outputFiles, metafile } = buildSync({
    absWorkingDir: REPO_ROOT, entryPoints: [source], bundle: true, write: false,
    format: "iife", globalName: "playerFocus", platform: "browser", target: "es2020",
    charset: "utf8", metafile: true,
  });
  if (Object.keys(metafile.inputs).some(k => k !== source && k !== "scripts/agency-thirteen/focus.ts"))
    throw Error("玩家选择逻辑引入额外运行时依赖");
  return outputFiles[0].text.replace(/\n}\)\(\);\n$/, "\n  })();\n");
}

function wire(source) {
  const { block, replace, done } = edit(source);
  block("var playerFocus = (() => {", "  function createDefaultFunnelState() {", runtime() + "\n");
  replace("if (VALID_STANCES.has(rawStance)) {",
    "if (playerFocus.isReference(rawStance)) {\n      sanitized.player_stance = rawStance.toUpperCase();\n    } else if (VALID_STANCES.has(rawStance)) {");
  replace("const choice = canAsk ? playerFocus.review(syncFunnel, ctx) : null;",
    "const choice = canAsk ? playerFocus.offer(syncFunnel, ctx, state.chatBindingKey) : null;");
  replace("const reviewedChoice = canAsk ? { target: playerFocus.key(syncFunnel), linked: Boolean(choice.lines) } : undefined;",
    "const reviewedChoice = choice?.ticket;");
  replace("      choiceStance: sync.player_stance,", "      binding: next.chatBindingKey,\n      choiceStance: sync.player_stance,");
  replace('const depthActive = funnelState.mode === "converged" && evidence.floors &&',
    'const depthActive = funnelState.mode === "converged" && evidence.pair &&');
  replace('"起于 " + safe.converged.focus + "，最近接续见 "',
    '"本次对照 " + safe.converged.choice.origin.map(n => "F" + n).join("、") + " → "');
  // Scope retirement to explicit box tags. A player floor is not a
  // narrative title to fuzzy-match against another card or character.
  replace('        "已离开旧焦点，暂留白承接当前变化"', '        "已离开旧焦点，暂留白承接当前变化", true');
  replace('function retireExitedFocusSparks(next, exitedFocus, exitedEntities, blankReason) {',
    'function retireExitedFocusSparks(next, exitedFocus, exitedEntities, blankReason, byTag = false) {');
  replace('if (isSparkBoundToFocus(sp, exitedFocus, exitedEntities)) {',
    'if (byTag ? sp.focusTag === exitedFocus && !sp.isSafeExit && sp.sourceType !== "trace" : isSparkBoundToFocus(sp, exitedFocus, exitedEntities)) {');
  return done();
}

export function deriveFourteen(pkg) {
  const { spec: base } = probeBrowserScript(pkg.content);
  const atlas = base.id === "v5-agency-13-atlas";
  if ((!atlas && base.id !== "v5-agency-13") || base.scriptId !== pkg.id)
    throw Error("请从编排十三稿独立脚本构建");
  const next = {
    id: "v5-agency-14" + (atlas ? "-atlas" : ""),
    versionTag: "5.4.0-agency-draft14" + (atlas ? "-atlas" : ""),
    scriptId: "nde_v5_agency_playtest_draft14" + (atlas ? "_atlas" : ""),
    scriptName: "NDE 故事生态 (编排十四稿" + (atlas ? " + 世界绘卷" : "") + ")",
    shortLabel: "编排十四稿 · " + (atlas ? "世界绘卷" : "这次还想做什么"),
    summary: (atlas ? "魔杖菜单 → 世界绘卷。本地索引，未开启自动整理。" : "") +
      "独立试玩。人物按自己的打算接戏，场记对照本聊天近轮玩家输入，重审旧切口。相关原文可能随请求发送给配置的场记与编剧服务。无新增模型调用。",
    userTailReplacement: "写出选中的戏，让人能看出换了个人、换过一种做法会有什么不同。再从 ===【导演便签】=== 起落盘。首选交出当下值得亲历的部分，兑现已挣来的回报，把仍取决于玩家的事留给现场。",
  };
  const js = identify(protectPremises(arrange(wire(pkg.content))), base, next);
  return packCandidate(pkg, next, js);
}

export async function buildFourteen(dir) {
  const files = await buildThirteen(dir);
  function build(file) {
    const pkg = deriveFourteen(JSON.parse(readFileSync(file, "utf8")));
    return writeArtifact(dirname(file), "NDE-" + probeBrowserScript(pkg.content).spec.id + ".json", JSON.stringify(pkg, null, 2));
  }
  return { ...files, fourteen: build(files.thirteen), fourteenAtlas: build(files.thirteenAtlas) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  const { fourteen, fourteenAtlas } = await buildFourteen(process.argv[2]);
  console.log(fourteen, fourteenAtlas);
}
