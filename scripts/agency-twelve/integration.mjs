import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { buildTwelve, twelveSpec, twelveAtlasSpec } from "./build.mjs";

// Keep the two original playtest files reproducible and independently usable.
export function integrateTwelve(pack) {
  const atlas = pack.id === twelveAtlasSpec.scriptId;
  const base = atlas ? twelveAtlasSpec : twelveSpec;
  if (pack.id !== base.scriptId) throw Error("请从编排十二稿构建整合副本");
  const spec = {
    ...base,
    id: base.id + "-integration",
    versionTag: base.versionTag + "-integration",
    scriptId: base.scriptId + "_integration",
    scriptName: base.scriptName + " · 整合核对",
    shortLabel: base.shortLabel + " · 整合核对",
    summary: "圆桌推进在分区注入时也保留本拍的授权边界。" + base.summary,
  };

  // Unsplit prompts use cueLines. Split prompts inject headerLines (no scan)
  // and scanCueLines instead. Neither the beat nor the rule should appear twice.
  const block = [
    "      cueLines.push(beatTitle, beatRow, beatGuard);",
    "      scanCueLines.push(beatTitle, beatRow);",
  ].join("\n");
  const content = replaceExactOnce(pack.content, block,
    block + "\n      headerLines.push(beatGuard);", "directed:scoped-header");
  return packCandidate(pack, spec, identify(content, base, spec));
}

export async function buildIntegration(dir) {
  const files = await buildTwelve(dir);
  const write = file => {
    const pack = integrateTwelve(JSON.parse(readFileSync(file, "utf8")));
    const name = basename(file, ".json") + "-integration.json";
    return writeArtifact(dirname(file), name, JSON.stringify(pack, null, 2));
  };
  return { ...files, integrated: write(files.twelve), integratedAtlas: write(files.twelveAtlas) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  const { integrated, integratedAtlas } = await buildIntegration(process.argv[2]);
  console.log(integrated, integratedAtlas);
}
