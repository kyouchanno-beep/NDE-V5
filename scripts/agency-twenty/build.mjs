import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { buildNineteen } from "../agency-nineteen/build.mjs";
import { frameHandoff } from "./handoff.mjs";
import { arrange } from "./prompts.mjs";

export function deriveTwenty(pkg) {
  const { spec: base } = probeBrowserScript(pkg.content);
  const atlas = base.id === "v5-agency-19-atlas";
  if ((!atlas && base.id !== "v5-agency-19") || base.scriptId !== pkg.id)
    throw Error("请从编排十九稿独立脚本构建");
  const next = {
    id: "v5-agency-20" + (atlas ? "-atlas" : ""),
    versionTag: "5.4.0-agency-draft20" + (atlas ? "-atlas" : ""),
    scriptId: "nde_v5_agency_playtest_draft20" + (atlas ? "_atlas" : ""),
    scriptName: "NDE 故事生态 (编排二十稿" + (atlas ? " + 世界绘卷" : "") + ")",
    shortLabel: "编排二十稿 · " + (atlas ? "世界绘卷" : "这件事他拿来做什么"),
    summary: (atlas ? "魔杖菜单 → 世界绘卷。本地索引，未开启自动整理。" : "") +
      "独立试玩。让同一件事在不同人手里有不同的用处。人物能主动出招，条件留给当下去谈。沿用场记和编剧调用。近轮原文可能发给配置的模型服务。",
    userTailReplacement: "先写选中的戏。这个人凭已经发生的事，能做出什么让玩家想参与的事？再从 ===【导演便签】=== 起落盘。给出机会和条件，按实演分清谁做主到哪一步。",
  };
  const js = identify(arrange(frameHandoff(pkg.content)), base, next);
  return packCandidate(pkg, next, js);
}

export async function buildTwenty(dir) {
  const files = await buildNineteen(dir);
  function build(file) {
    const pkg = deriveTwenty(JSON.parse(readFileSync(file, "utf8")));
    return writeArtifact(dirname(file), "NDE-" + probeBrowserScript(pkg.content).spec.id + ".json", JSON.stringify(pkg, null, 2));
  }
  return { ...files, twenty: build(files.nineteen), twentyAtlas: build(files.nineteenAtlas) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  const { twenty, twentyAtlas } = await buildTwenty(process.argv[2]);
  console.log(twenty, twentyAtlas);
}
