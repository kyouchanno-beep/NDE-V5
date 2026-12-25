import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { buildEighteen } from "../agency-eighteen/build.mjs";
import { projectSources } from "./sources.mjs";
import { prepareNext } from "./schedule.mjs";
import { arrange } from "./prompts.mjs";

export function deriveNineteen(pkg) {
  const { spec: base } = probeBrowserScript(pkg.content);
  const atlas = base.id === "v5-agency-18-atlas";
  if ((!atlas && base.id !== "v5-agency-18") || base.scriptId !== pkg.id)
    throw Error("请从编排十八稿独立脚本构建");
  const next = {
    id: "v5-agency-19" + (atlas ? "-atlas" : ""),
    versionTag: "5.4.0-agency-draft19" + (atlas ? "-atlas" : ""),
    scriptId: "nde_v5_agency_playtest_draft19" + (atlas ? "_atlas" : ""),
    scriptName: "NDE 故事生态 (编排十九稿" + (atlas ? " + 世界绘卷" : "") + ")",
    shortLabel: "编排十九稿 · " + (atlas ? "世界绘卷" : "下回见面"),
    summary: (atlas ? "魔杖菜单 → 世界绘卷。本地索引，未开启自动整理。" : "") +
      "独立试玩。用亲历区分各人的看法，给正在玩的事留出余地，幕后可先备下一场。沿用场记与编剧调用，重编时机和次数可能变化。近轮原文可能发给配置的模型服务。",
    userTailReplacement: "先写选中的戏。人物有自己的办法，玩家能试出什么不同？再从 ===【导演便签】=== 起落盘。把亲自试才有意思的条件交到眼前，时机未到的另候场。",
  };
  const js = identify(arrange(projectSources(prepareNext(pkg.content))), base, next);
  return packCandidate(pkg, next, js);
}

export async function buildNineteen(dir) {
  const files = await buildEighteen(dir);
  function build(file) {
    const pkg = deriveNineteen(JSON.parse(readFileSync(file, "utf8")));
    return writeArtifact(dirname(file), "NDE-" + probeBrowserScript(pkg.content).spec.id + ".json", JSON.stringify(pkg, null, 2));
  }
  return { ...files, nineteen: build(files.eighteen), nineteenAtlas: build(files.eighteenAtlas) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  const { nineteen, nineteenAtlas } = await buildNineteen(process.argv[2]);
  console.log(nineteen, nineteenAtlas);
}
