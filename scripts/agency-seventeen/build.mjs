import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { buildSixteen } from "../agency-sixteen/build.mjs";
import { arrange } from "./prompts.mjs";
import { handoff } from "./handoff.mjs";
import { protectScene } from "./arrival.mjs";

export function deriveSeventeen(pkg) {
  const { spec: base } = probeBrowserScript(pkg.content);
  const atlas = base.id === "v5-agency-16-atlas";
  if ((!atlas && base.id !== "v5-agency-16") || base.scriptId !== pkg.id)
    throw Error("请从编排十六稿独立脚本构建");
  const next = {
    id: "v5-agency-17" + (atlas ? "-atlas" : ""),
    versionTag: "5.4.0-agency-draft17" + (atlas ? "-atlas" : ""),
    scriptId: "nde_v5_agency_playtest_draft17" + (atlas ? "_atlas" : ""),
    scriptName: "NDE 故事生态 (编排十七稿" + (atlas ? " + 世界绘卷" : "") + ")",
    shortLabel: "编排十七稿 · " + (atlas ? "世界绘卷" : "她改了主意以后"),
    summary: (atlas ? "魔杖菜单 → 世界绘卷。本地索引，未开启自动整理。" : "") +
      "独立试玩。让人物各自能办的事有机会上场。场记可在长互动中提议常规重编，时机和次数可能变化。近轮原文可能发给配置的场记与编剧服务。",
    userTailReplacement: "先写选中的戏。再从 ===【导演便签】=== 起落盘。首选让人碰上此刻就值得亲历的事。略过现场已能接完的开头，保住人物自己的好主意，留下玩家能改变的部分。",
  };
  const js = identify(protectScene(handoff(arrange(pkg.content))), base, next);
  return packCandidate(pkg, next, js);
}

export async function buildSeventeen(dir) {
  const files = await buildSixteen(dir);
  function build(file) {
    const pkg = deriveSeventeen(JSON.parse(readFileSync(file, "utf8")));
    return writeArtifact(dirname(file), "NDE-" + probeBrowserScript(pkg.content).spec.id + ".json", JSON.stringify(pkg, null, 2));
  }
  return { ...files, seventeen: build(files.sixteen), seventeenAtlas: build(files.sixteenAtlas) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  const { seventeen, seventeenAtlas } = await buildSeventeen(process.argv[2]);
  console.log(seventeen, seventeenAtlas);
}
