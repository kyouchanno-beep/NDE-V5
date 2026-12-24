import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { tenSpec, tenAtlasSpec, buildTen } from "../agency-ten/build.mjs";
import { arrangeEleventh, eleventhTail } from "./arrangement.mjs";
import { separateRoles } from "./roles.mjs";
import { alignDraftDelivery } from "./delivery.mjs";

export const elevenSpec = {
  id: "v5-agency-11",
  versionTag: "5.4.0-agency-draft11",
  scriptId: "nde_v5_agency_playtest_draft11",
  scriptName: "NDE 故事生态 (编排十一稿)",
  shortLabel: "编排十一稿 · 别人也会想办法",
  summary: "独立试玩。编剧主动找戏，按人物各自的行动重排后续。区分玩家输入和正文合演，续演不再转发整条场记。无新增调用。同档原文（含玩家输入）仍可能随重编请求交给配置的 Brain 服务。",
  userTailReplacement: eleventhTail,
};

export const elevenAtlasSpec = {
  ...elevenSpec,
  id: "v5-agency-11-atlas",
  versionTag: "5.4.0-agency-draft11-atlas",
  scriptId: "nde_v5_agency_playtest_draft11_atlas",
  scriptName: "NDE 故事生态 (编排十一稿 + 世界绘卷)",
  shortLabel: "编排十一稿 · 世界绘卷",
  summary: "魔杖菜单 → 世界绘卷。本地索引，开图不发请求，未开启自动整理。" + elevenSpec.summary,
};

export function deriveEleven(ten) {
  const atlas = ten.id === tenAtlasSpec.scriptId;
  const base = atlas ? tenAtlasSpec : tenSpec;
  const spec = atlas ? elevenAtlasSpec : elevenSpec;
  if (ten.id !== base.scriptId || probeBrowserScript(ten.content).spec.id !== base.id)
    throw Error("请从编排十稿或十稿加绘卷构建");
  const js = alignDraftDelivery(arrangeEleventh(separateRoles(ten.content)));
  return packCandidate(ten, spec, identify(js, base, spec));
}

export async function buildEleven(dir) {
  const files = await buildTen(dir);
  function derive(file) {
    const candidate = deriveEleven(JSON.parse(fs.readFileSync(file, "utf8")));
    const name = probeBrowserScript(candidate.content).spec.id;
    return writeArtifact(path.dirname(file), "NDE-" + name + ".json", JSON.stringify(candidate, null, 2));
  }
  return { ...files, eleven: derive(files.ten), elevenAtlas: derive(files.tenAtlas) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  console.log(await buildEleven(process.argv[2]));
}
