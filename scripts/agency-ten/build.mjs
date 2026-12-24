import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { nineSpec, nineAtlasSpec, buildNine } from "../agency-nine/build.mjs";
import { keepRecords } from "./records.mjs";
import { keepClockUnits } from "./clocks.mjs";
import { keepStakes } from "./stakes.mjs";
import { carryScenes } from "./scenes.mjs";
import { arrangeTenth, tenthTail } from "./arrangement.mjs";

export const tenSpec = {
  id: "v5-agency-10",
  versionTag: "5.4.0-agency-draft10",
  scriptId: "nde_v5_agency_playtest_draft10",
  scriptName: "NDE 故事生态 (编排十稿)",
  shortLabel: "编排十稿 · 换了场合，人还有自己的打算",
  summary: "独立试玩。按实演更新处境，换场可接适用的机会，保留完整记录并区分合演与授权。无新增调用。同档旧楼原文（含玩家输入）仍可能随重编请求交给配置的 Brain 服务。",
  userTailReplacement: tenthTail,
};

export const tenAtlasSpec = {
  ...tenSpec,
  id: "v5-agency-10-atlas",
  versionTag: "5.4.0-agency-draft10-atlas",
  scriptId: "nde_v5_agency_playtest_draft10_atlas",
  scriptName: "NDE 故事生态 (编排十稿 + 世界绘卷)",
  shortLabel: "编排十稿 · 世界绘卷",
  summary: "魔杖菜单 → 世界绘卷。使用本地索引，开图不发请求，未开启自动整理。" + tenSpec.summary,
};

export function deriveTen(nine) {
  const atlas = nine.id === nineAtlasSpec.scriptId;
  const base = atlas ? nineAtlasSpec : nineSpec;
  const spec = atlas ? tenAtlasSpec : tenSpec;
  if (nine.id !== base.scriptId || probeBrowserScript(nine.content).spec.id !== base.id)
    throw Error("请从编排九稿或九稿加绘卷构建");
  const js = arrangeTenth(carryScenes(keepStakes(keepClockUnits(keepRecords(nine.content)))));
  return packCandidate(nine, spec, identify(js, base, spec));
}

export async function buildTen(dir) {
  const files = await buildNine(dir);
  function derive(file) {
    const candidate = deriveTen(JSON.parse(fs.readFileSync(file, "utf8")));
    const name = probeBrowserScript(candidate.content).spec.id;
    return writeArtifact(path.dirname(file), "NDE-" + name + ".json", JSON.stringify(candidate, null, 2));
  }
  return { ...files, ten: derive(files.nine), tenAtlas: derive(files.nineAtlas) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  console.log(await buildTen(process.argv[2]));
}
