import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { identify, packCandidate, writeArtifact } from "../agency-seven/build.mjs";
import { buildTwentyOne } from "../agency-twenty-one/build.mjs";
import { REPO_ROOT, replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { curatorRuntime } from "../curator-live/install.mjs";

function reader() {
  const { outputFiles, metafile } = buildSync({
    absWorkingDir: REPO_ROOT, entryPoints: ["scripts/atlas-ui/view.ts"], write: false, bundle: true,
    format: "iife", globalName: "atlasReader", platform: "browser", target: "es2020", charset: "utf8", metafile: true,
  });
  const allowed = new Set(["scripts/atlas-ui/view.ts", "scripts/atlas-ui/style.ts",
    "scripts/world-atlas/view.ts", "scripts/world-atlas/view-style.ts"]);
  for (const input of Object.keys(metafile.inputs))
    if (!allowed.has(input)) throw Error("绘卷视图意外依赖 " + input);
  return outputFiles[0].text.replace(/\n\}\)\(\);\n$/, "\n  })();\n");
}

export function deriveAtlasUI(pkg) {
  const { spec: base } = probeBrowserScript(pkg.content);
  if (base.id !== "v5-agency-21-atlas" || pkg.id !== base.scriptId)
    throw Error("需要编排二十一稿绘卷包");
  const next = { ...base,
    id: base.id + "-ui", versionTag: base.versionTag + "-ui", scriptId: base.scriptId + "_ui",
    scriptName: "NDE 故事生态 (编排二十一稿 + 绘卷新界面)",
    shortLabel: "编排二十一稿 · 绘卷新界面",
    summary: "魔杖菜单 → 世界绘卷。按称呼与时间看已读片段，浏览不调用模型。独立界面试玩。沿用编排二十一稿，近轮原文可能发给配置的模型服务。",
  };
  // Replace only the presentation in the compiled reader. Preserve its
  // selected branch, visible range, data projection and modal teardown.
  const original = curatorRuntime(pkg.content, { six: true, scroll: true, atlas: true });
  const slice = (start, end) => {
    const i = original.indexOf(start), j = original.indexOf(end);
    if (i < 0 || j <= i || original.lastIndexOf(start) !== i || original.lastIndexOf(end) !== j)
      throw Error("绘卷视图锚点变化 " + start);
    return original.slice(i, j);
  };
  let js = pkg.content;
  function patch(label, before, after) {
    js = replaceExactOnce(js, before, after, "atlas-ui:" + label);
  }
  patch("view", slice("var atlasStyle =", "function recordAtlas("), "");
  patch("book", slice("var bookIcon =", "function readingFloor("), reader() + "var bookIcon = folioSvg(18);\n");
  patch("style", '<style>${scrollStyle}</style>', '<style>${scrollStyle}${atlasReader.style}</style>');
  patch("header", '${bookIcon}世界绘卷</h2>', '${bookIcon}NDE 世界绘卷</h2>');
  patch("close", 'autofocus>×</button></header>', 'autofocus>${iconClose()}</button></header>');
  patch("theme", '"menu-bg",\n        "ink",',
    '"bg", "shadow", "sheen", "hairline", "hover", "muted", "menu-bg",\n        "ink",');
  patch("mount", slice("function showAtlas(dialog, book, check, o)", "var curatorLiveSix = {"),
    "function showAtlas(dialog, book, check, o) {\n" +
    "  atlasReader.mount(dialog, projectAtlas(o, book, o.state.worldAtlas), check);\n}\n");
  return packCandidate(pkg, next, identify(js, base, next));
}

export async function buildAtlasUI(dir) {
  const files = await buildTwentyOne(dir);
  const pkg = deriveAtlasUI(JSON.parse(fs.readFileSync(files.twentyOneAtlas, "utf8")));
  return writeArtifact(path.dirname(files.twentyOneAtlas), "NDE-v5-agency-21-atlas-ui.json", JSON.stringify(pkg, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("请指定仓库外输出目录");
  console.log(await buildAtlasUI(process.argv[2]));
}
