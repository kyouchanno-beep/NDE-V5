import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { buildSeventeen } from "../agency-seventeen/build.mjs";
import { scheduling } from "./scheduling.mjs";
import { scope } from "./scope.mjs";
import { arrange } from "./prompts.mjs";

export function deriveEighteen(pkg) {
  const { spec: base } = probeBrowserScript(pkg.content);
  const atlas = base.id === "v5-agency-17-atlas";
  if ((!atlas && base.id !== "v5-agency-17") || base.scriptId !== pkg.id)
    throw Error("请从编排十七稿独立脚本构建");
  const next = {
    id: "v5-agency-18" + (atlas ? "-atlas" : ""),
    versionTag: "5.4.0-agency-draft18" + (atlas ? "-atlas" : ""),
    scriptId: "nde_v5_agency_playtest_draft18" + (atlas ? "_atlas" : ""),
    scriptName: "NDE 故事生态 (编排十八稿" + (atlas ? " + 世界绘卷" : "") + ")",
    shortLabel: "编排十八稿 · " + (atlas ? "世界绘卷" : "这回换她出主意"),
    summary: (atlas ? "魔杖菜单 → 世界绘卷。本地索引，未开启自动整理。" : "") +
      "独立试玩。人物从相处中想出自己的办法，把值得亲自试的部分留给你。沿用场记与编剧调用，重编时机和次数可能变化。近轮原文可能发给配置的模型服务。",
    userTailReplacement: "先写选中的戏。让人碰上人物自己的办法，想亲自试一手，也能走开。再从 ===【导演便签】=== 起落盘。把让这件事好玩的条件一起递到眼前，别替玩家用掉它。",
  };
  const js = identify(arrange(scope(scheduling(pkg.content))), base, next);
  return packCandidate(pkg, next, js);
}

export async function buildEighteen(dir) {
  const files = await buildSeventeen(dir);
  function build(file) {
    const pkg = deriveEighteen(JSON.parse(readFileSync(file, "utf8")));
    return writeArtifact(dirname(file), "NDE-" + probeBrowserScript(pkg.content).spec.id + ".json", JSON.stringify(pkg, null, 2));
  }
  return { ...files, eighteen: build(files.seventeen), eighteenAtlas: build(files.seventeenAtlas) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  const { eighteen, eighteenAtlas } = await buildEighteen(process.argv[2]);
  console.log(eighteen, eighteenAtlas);
}
