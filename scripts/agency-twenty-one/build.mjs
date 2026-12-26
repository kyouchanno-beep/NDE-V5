import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { buildTwenty } from "../agency-twenty/build.mjs";
import { arrange } from "./prompts.mjs";
import { protectPendingBoundary } from "./pending.mjs";

export function deriveTwentyOne(pkg) {
  const { spec: base } = probeBrowserScript(pkg.content);
  const atlas = base.id === "v5-agency-20-atlas";
  if ((!atlas && base.id !== "v5-agency-20") || base.scriptId !== pkg.id)
    throw Error("请从编排二十稿独立脚本构建");
  const next = {
    id: "v5-agency-21" + (atlas ? "-atlas" : ""),
    versionTag: "5.4.0-agency-draft21" + (atlas ? "-atlas" : ""),
    scriptId: "nde_v5_agency_playtest_draft21" + (atlas ? "_atlas" : ""),
    scriptName: "NDE 故事生态 (编排二十一稿" + (atlas ? " + 世界绘卷" : "") + ")",
    shortLabel: "编排二十一稿 · " + (atlas ? "世界绘卷" : "换个地方还想怎么玩"),
    summary: (atlas ? "魔杖菜单 → 世界绘卷。本地索引，未开启自动整理。" : "") +
      "独立试玩。编剧根据你亲自投入的事重新选戏，人物有机会把好点子用在新地方。沿用场记和编剧调用。近轮原文可能发给配置的模型服务。",
    userTailReplacement: base.userTailReplacement,
  };
  const js = protectPendingBoundary(arrange(pkg.content));
  return packCandidate(pkg, next, identify(js, base, next));
}

export async function buildTwentyOne(dir) {
  const files = await buildTwenty(dir);
  function build(file) {
    const pkg = deriveTwentyOne(JSON.parse(readFileSync(file, "utf8")));
    return writeArtifact(dirname(file), "NDE-" + probeBrowserScript(pkg.content).spec.id + ".json", JSON.stringify(pkg, null, 2));
  }
  return { ...files, twentyOne: build(files.twenty), twentyOneAtlas: build(files.twentyAtlas) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  const { twentyOne, twentyOneAtlas } = await buildTwentyOne(process.argv[2]);
  console.log(twentyOne, twentyOneAtlas);
}
