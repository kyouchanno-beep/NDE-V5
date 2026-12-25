import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { buildFourteen } from "../agency-fourteen/build.mjs";
import { keepChoice } from "./focus.mjs";
import { arrange } from "./prompts.mjs";
import { reviewCards } from "./cards.mjs";

export function deriveFifteen(pkg) {
  const { spec: base } = probeBrowserScript(pkg.content);
  const atlas = base.id === "v5-agency-14-atlas";
  if ((!atlas && base.id !== "v5-agency-14") || base.scriptId !== pkg.id)
    throw Error("请从编排十四稿独立脚本构建");
  const next = {
    id: "v5-agency-15" + (atlas ? "-atlas" : ""),
    versionTag: "5.4.0-agency-draft15" + (atlas ? "-atlas" : ""),
    scriptId: "nde_v5_agency_playtest_draft15" + (atlas ? "_atlas" : ""),
    scriptName: "NDE 故事生态 (编排十五稿" + (atlas ? " + 世界绘卷" : "") + ")",
    shortLabel: "编排十五稿 · " + (atlas ? "世界绘卷" : "事情过去以后"),
    summary: (atlas ? "魔杖菜单 → 世界绘卷。本地索引，未开启自动整理。" : "") +
      "独立试玩。翻篇后可接续玩家选择，旧做法失效后由编剧重看人物的打算。相关近轮原文可能随请求发送给配置的场记与编剧服务。无新增模型调用。",
    userTailReplacement: "写出选中的戏，让人看见这个人自己的办法。再从 ===【导演便签】=== 起落盘。首选交出当下值得亲历的部分，兑现已挣来的回报，仍取决于玩家的事留给现场。",
  };
  const js = identify(reviewCards(arrange(keepChoice(pkg.content))), base, next);
  return packCandidate(pkg, next, js);
}

export async function buildFifteen(dir) {
  const files = await buildFourteen(dir);
  function build(file) {
    const pkg = deriveFifteen(JSON.parse(readFileSync(file, "utf8")));
    return writeArtifact(dirname(file), "NDE-" + probeBrowserScript(pkg.content).spec.id + ".json", JSON.stringify(pkg, null, 2));
  }
  return { ...files, fifteen: build(files.fourteen), fifteenAtlas: build(files.fourteenAtlas) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  const { fifteen, fifteenAtlas } = await buildFifteen(process.argv[2]);
  console.log(fifteen, fifteenAtlas);
}
