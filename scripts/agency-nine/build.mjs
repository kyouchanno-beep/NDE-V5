import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { eightSpec, eightAtlasSpec, buildEight } from "../agency-eight/build.mjs";
import { applyHistory } from "./history/transform.mjs";
import { arrangeNinth, ninthTail } from "./arrangement.mjs";

export const nineSpec = {
  id: "v5-agency-9",
  versionTag: "5.4.0-agency-draft9",
  scriptId: "nde_v5_agency_playtest_draft9",
  scriptName: "NDE 故事生态 (编排九稿)",
  shortLabel: "编排九稿 · 让过去参与今天的故事",
  summary: "独立试玩。让旧经历改变人物今天的办法，保留说法的归属，限制编剧勘误。无新增调用。重编仍可能将同一聊天的旧楼原文（含玩家输入）随请求发给配置的 Brain 服务。",
  userTailReplacement: ninthTail,
};

export const nineAtlasSpec = {
  ...nineSpec,
  id: "v5-agency-9-atlas",
  versionTag: "5.4.0-agency-draft9-atlas",
  scriptId: "nde_v5_agency_playtest_draft9_atlas",
  scriptName: "NDE 故事生态 (编排九稿 + 世界绘卷)",
  shortLabel: "编排九稿 · 世界绘卷",
  summary: "魔杖菜单 → 世界绘卷。使用本地索引，开图不发请求，未开启自动整理。" + nineSpec.summary,
};

// One integration point. Each revision can also be checked on the unmodified
// parent. Neither changes the public reader, the selector or the transport.
export function deriveNine(eight) {
  const atlas = eight.id === eightAtlasSpec.scriptId;
  const base = atlas ? eightAtlasSpec : eightSpec;
  const spec = atlas ? nineAtlasSpec : nineSpec;
  if (eight.id !== base.scriptId || probeBrowserScript(eight.content).spec.id !== base.id)
    throw Error("请从独立编排八稿或八稿加绘卷构建");
  const js = arrangeNinth(applyHistory(eight.content));
  return packCandidate(eight, spec, identify(js, base, spec));
}

export async function buildNine(dir) {
  const files = await buildEight(dir);
  function derive(file) {
    const candidate = deriveNine(JSON.parse(fs.readFileSync(file, "utf8")));
    const name = probeBrowserScript(candidate.content).spec.id;
    return writeArtifact(path.dirname(file), "NDE-" + name + ".json", JSON.stringify(candidate, null, 2));
  }
  return { ...files, nine: derive(files.eight), nineAtlas: derive(files.eightAtlas) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  console.log(await buildNine(process.argv[2]));
}
