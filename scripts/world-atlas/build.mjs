import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import { buildSeven, identify, packCandidate, sevenSpec, writeArtifact } from "../agency-seven/build.mjs";
import { REPO_ROOT, replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { curatorRuntime } from "../curator-live/install.mjs";

export const atlasSpec = {
  ...sevenSpec,
  id: "v5-agency-7-atlas",
  versionTag: "5.4.0-agency-draft7-atlas",
  scriptId: "nde_v5_agency_playtest_draft7_atlas",
  scriptName: "NDE 故事生态 (编排七稿 + 世界绘卷)",
  shortLabel: "编排七稿 · 世界绘卷",
  summary: "魔杖菜单 → 世界绘卷。按称呼串读已见片段，索引随聊天保存。浏览不调用模型。" + sevenSpec.summary,
};

export function deriveAtlas(seven) {
  if (seven.id !== sevenSpec.scriptId) throw Error("请从独立编排七稿构建");
  let js = identify(seven.content, sevenSpec, atlasSpec);
  const patch = (key, a, b) => { js = replaceExactOnce(js, a, b, "atlas:" + key); };
  // Re-bundle the same reader with an opt-in local UI. Do not ship a second
  // copy of the cleaner, a second store, or the demonstration material.
  const options = { six: true, scroll: true };
  patch("bundle", curatorRuntime(js, options), curatorRuntime(js, { ...options, atlas: true }));
  // Snapshot older visible references before the first new Sync can rotate
  // them out. This runs after reconciliation, without scheduling a save.
  const load = "this.state = reconciled.state;";
  patch("load", load, load + "\n      curatorLiveSix.recordAtlas(this);");
  const sync = "this.state = saveFloorCheckpoint(applied.state, latest.floor, latest.swipeId);";
  patch("sync", sync, sync + "\n        curatorLiveSix.recordAtlas(this, latest.floor);");
  const accepted = "if (outcome.accepted) {";
  patch("corrections", accepted, accepted + "\n        curatorLiveSix.recordAtlas(this);");

  const watch = "const check = () => {\n      try {\n        if (mount.isConnected && dialog.open &&";
  patch("watch", watch, `const openedAtlas = ui.orch.state.worldAtlas;
    const openedSession = ui.orch.state.chatSessionId;
    ${watch} openedSession === ui.orch.state.chatSessionId && openedAtlas === ui.orch.state.worldAtlas &&`);
  patch("show", "if (book) bindReader(doc, dialog, book, check);",
    "if (book) curatorLiveSix.showAtlas(dialog, book, check, ui.orch);");
  return packCandidate(seven, atlasSpec, js);
}

// A standalone local sample, built from a separate browser entry. No remote
// dependencies and no storage permissions, accounts, telemetry or API keys.
export function demoHtml() {
  const { outputFiles } = buildSync({
    absWorkingDir: REPO_ROOT, entryPoints: ["scripts/world-atlas/demo.ts"],
    write: false, bundle: true, platform: "browser", format: "iife", target: "es2020", charset: "utf8",
  });
  const js = outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>世界绘卷 · 海湾电台</title><body><script>${js}</script></body></html>\n`;
}

export async function buildAtlas(dir) {
  const files = await buildSeven(dir);
  const atlas = deriveAtlas(JSON.parse(fs.readFileSync(files.seven, "utf8")));
  const out = path.dirname(files.seven);
  return {
    ...files,
    atlas: writeArtifact(out, "NDE-v5-agency-7-atlas.json", JSON.stringify(atlas, null, 2)),
    demo: writeArtifact(out, "NDE-world-atlas.html", demoHtml()),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  console.log(await buildAtlas(process.argv[2]));
}
