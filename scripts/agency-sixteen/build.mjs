import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { buildFifteen } from "../agency-fifteen/build.mjs";
import { arrange } from "./prompts.mjs";
import { trackDelivery } from "./delivery.mjs";

export function deriveSixteen(pkg) {
  const { spec: base } = probeBrowserScript(pkg.content);
  const atlas = base.id === "v5-agency-15-atlas";
  if ((!atlas && base.id !== "v5-agency-15") || base.scriptId !== pkg.id)
    throw Error("请从编排十五稿独立脚本构建");
  const next = {
    id: "v5-agency-16" + (atlas ? "-atlas" : ""),
    versionTag: "5.4.0-agency-draft16" + (atlas ? "-atlas" : ""),
    scriptId: "nde_v5_agency_playtest_draft16" + (atlas ? "_atlas" : ""),
    scriptName: "NDE 故事生态 (编排十六稿" + (atlas ? " + 世界绘卷" : "") + ")",
    shortLabel: "编排十六稿 · " + (atlas ? "世界绘卷" : "他先办了什么"),
    summary: (atlas ? "魔杖菜单 → 世界绘卷。本地索引，未开启自动整理。" : "") +
      "独立试玩。编剧从你的选择和旁人的打算里安排下一场。相关近轮原文可能随请求发送给配置的场记与编剧服务。无新增模型调用。",
    userTailReplacement: "先写出选中的戏。再从 ===【导演便签】=== 起落盘。首选交出这人自己会办、此刻碰上就有得玩的部分。把只能赶上下一句的应答让给现场，别预定玩家怎么接。",
  };
  const js = identify(trackDelivery(arrange(pkg.content)), base, next);
  return packCandidate(pkg, next, js);
}

export async function buildSixteen(dir) {
  const files = await buildFifteen(dir);
  function build(file) {
    const pkg = deriveSixteen(JSON.parse(readFileSync(file, "utf8")));
    return writeArtifact(dirname(file), "NDE-" + probeBrowserScript(pkg.content).spec.id + ".json", JSON.stringify(pkg, null, 2));
  }
  return { ...files, sixteen: build(files.fifteen), sixteenAtlas: build(files.fifteenAtlas) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  const { sixteen, sixteenAtlas } = await buildSixteen(process.argv[2]);
  console.log(sixteen, sixteenAtlas);
}
