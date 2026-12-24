import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { sevenSpec, identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { atlasSpec, buildAtlas } from "../world-atlas/build.mjs";
import { REPO_ROOT } from "../composition-playtest/transforms.mjs";
import { arrangeEighth, eighthTail, reviseDelivery } from "./arrangement.mjs";

export const eightSpec = {
  id: "v5-agency-8",
  versionTag: "5.4.0-agency-draft8",
  scriptId: "nde_v5_agency_playtest_draft8",
  scriptName: "NDE 故事生态 (编排八稿)",
  shortLabel: "编排八稿 · 散场以后",
  summary: "独立试玩。先选值得亲历的戏，保留人物自己的好主意和玩家决定的余地。无新增调用。重编仍可能将本聊天的旧楼原文（含玩家输入）随请求发送给配置的 Brain 服务。",
  userTailReplacement: eighthTail,
};

export const eightAtlasSpec = {
  ...eightSpec,
  id: "v5-agency-8-atlas",
  versionTag: "5.4.0-agency-draft8-atlas",
  scriptId: "nde_v5_agency_playtest_draft8_atlas",
  scriptName: "NDE 故事生态 (编排八稿 + 世界绘卷)",
  shortLabel: "编排八稿 · 世界绘卷",
  summary: "魔杖菜单 → 世界绘卷。沿用本地索引，浏览不发请求，未开启自动整理。" + eightSpec.summary,
};

// Apply the same changes to both exact parent builds. The public reader
// experiment below has no imports or execution path inside either script.
export function deriveEight(seven) {
  const base = seven.id === atlasSpec.scriptId ? atlasSpec : sevenSpec;
  const spec = base === atlasSpec ? eightAtlasSpec : eightSpec;
  if (seven.id !== base.scriptId || probeBrowserScript(seven.content).spec.id !== base.id)
    throw Error("请从独立编排七稿或七稿加绘卷构建");
  const js = identify(reviseDelivery(arrangeEighth(seven.content)), base, spec);
  return packCandidate(seven, spec, js);
}

export function publicDemo() {
  const { outputFiles } = buildSync({
    absWorkingDir: REPO_ROOT, entryPoints: ["scripts/curator-public/demo.ts"],
    bundle: true, write: false, platform: "browser", format: "iife", target: "es2020", charset: "utf8",
  });
  const js = outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>世界绘卷 · 露台放映会</title><body><script>${js}</script></body></html>\n`;
}

export async function buildEight(dir) {
  const files = await buildAtlas(dir);
  const out = path.dirname(files.seven);
  const derive = (file) => {
    const pack = deriveEight(JSON.parse(fs.readFileSync(file, "utf8")));
    return writeArtifact(out, "NDE-" + probeBrowserScript(pack.content).spec.id + ".json",
      JSON.stringify(pack, null, 2));
  };
  return {
    ...files,
    eight: derive(files.seven),
    eightAtlas: derive(files.atlas),
    publicDemo: writeArtifact(out, "NDE-world-chronicle.html", publicDemo()),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  console.log(await buildEight(process.argv[2]));
}
