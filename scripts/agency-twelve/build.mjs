import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { buildEleven, elevenSpec, elevenAtlasSpec } from "../agency-eleven/build.mjs";
import { arrangeTwelfth, twelfthTail } from "./arrangement.mjs";

export const twelveSpec = {
  id: "v5-agency-12",
  versionTag: "5.4.0-agency-draft12",
  scriptId: "nde_v5_agency_playtest_draft12",
  scriptName: "NDE 故事生态 (编排十二稿)",
  shortLabel: "编排十二稿 · 还来得及插手",
  summary: "独立试玩。人物主动想办法，编剧把玩家还能改变的地方交给现场。无新增调用。重编仍可能把同档旧楼原文（含玩家输入）交给配置的 Brain 服务。",
  userTailReplacement: twelfthTail,
};

export const twelveAtlasSpec = {
  ...twelveSpec,
  id: "v5-agency-12-atlas",
  versionTag: "5.4.0-agency-draft12-atlas",
  scriptId: "nde_v5_agency_playtest_draft12_atlas",
  scriptName: "NDE 故事生态 (编排十二稿 + 世界绘卷)",
  shortLabel: "编排十二稿 · 世界绘卷",
  summary: "魔杖菜单 → 世界绘卷。本地索引，开图不发请求，未开启自动整理。" + twelveSpec.summary,
};

export function deriveTwelve(eleven) {
  const atlas = eleven.id === elevenAtlasSpec.scriptId;
  const base = atlas ? elevenAtlasSpec : elevenSpec;
  const spec = atlas ? twelveAtlasSpec : twelveSpec;
  if (eleven.id !== base.scriptId || probeBrowserScript(eleven.content).spec.id !== base.id)
    throw Error("请从编排十一稿或十一稿加绘卷构建");
  return packCandidate(eleven, spec, identify(arrangeTwelfth(eleven.content), base, spec));
}

export async function buildTwelve(dir) {
  const files = await buildEleven(dir);
  function derive(file, spec) {
    const pkg = deriveTwelve(JSON.parse(fs.readFileSync(file, "utf8")));
    return writeArtifact(path.dirname(file), "NDE-" + spec.id + ".json", JSON.stringify(pkg, null, 2));
  }
  return {
    ...files,
    twelve: derive(files.eleven, twelveSpec),
    twelveAtlas: derive(files.elevenAtlas, twelveAtlasSpec),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  console.log(await buildTwelve(process.argv[2]));
}
