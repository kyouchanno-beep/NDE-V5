import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function parseBetaTag(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--beta") {
      const val = (argv[i + 1] || "").trim();
      if (!val || val.startsWith("-")) {
        throw new Error("Missing version tag after --beta (example: --beta 5.2.5-beta1)");
      }
      return val;
    }
    if (arg.startsWith("--beta=")) {
      const val = arg.slice("--beta=".length).trim();
      if (!val) {
        throw new Error("Missing version tag in --beta=<tag>");
      }
      return val;
    }
  }
  return "";
}

const BETA_TAG = parseBetaTag(process.argv.slice(2));
const IS_BETA = Boolean(BETA_TAG);
if (BETA_TAG.toLowerCase() === "5.4.0-playtest2") {
  throw new Error("playtest2 使用新的引擎与世界绘卷，请运行 npm run build:playtest2");
}
if (IS_BETA && !/^[0-9A-Za-z._-]+$/.test(BETA_TAG)) {
  throw new Error(`Invalid --beta tag "${BETA_TAG}". Allowed chars: 0-9 A-Z a-z . _ -`);
}

const STABLE_VERSION = "5.3.3";
const VERSION = IS_BETA ? BETA_TAG : STABLE_VERSION;
const TARGET_STANDALONE = path.join(rootDir, `NDE-V${VERSION}.json`);
const LEGACY_STANDALONE = path.join(rootDir, "NDE-V5.3.2.json");
const BUNDLE_OUT = path.join(
  __dirname,
  "dist",
  IS_BETA ? "nde-v5.beta.bundle.js" : "nde-v5.bundle.js"
);

const STANDALONE_INFO = IS_BETA
  ? `NDE V${VERSION} 动态故事生态引擎（作者试玩版）：基于 V5.4 草稿构建，包含条件情境透镜、非敌对多方推演与自主留白、简短条件参考关系指引（最新正文优先）、厘清关系基线与 [硬底账] 临时门槛边界，以及可按时间顺序对照玩家输入/实注@D0/正文/Sync/Brain 的诊断导出。⚠️ 试玩前请先在酒馆助手脚本库关闭正式版「NDE 故事生态 (V5.3.3)」开关，再启用本试玩版，避免双开重挂；API 设置与现有聊天存档会自动沿用并兼容旧存档。`
  : `NDE V${VERSION} 动态故事生态引擎（独立通用版）：无需依赖特定预设，可直接导入酒馆助手脚本配合任意预设使用。V5.3.3 圆桌授权推进（Directed）与定性局势硬底账（A02）升级：新增圆桌 2～4 拍显式授权推进序列（采纳/自动翻拍/偏航无痛静默暂停回归自然生态/改写剩余拍/Swipe 与删楼原子回滚）、L0 稀疏门控（普通日常 Spread 回合 0 新增 Sync 字段与 0 额外 @D0 负担）、玩家参与姿态解耦（世界独立运转但不误认 NPC 活动为玩家参与）、以及跨题材定性局势硬底账（Brain 按需立底线与筹码、Sync 异步双栏核验、严格 Anti-Retcon 承接意外成功/灰度成功/创造性绕过、@D0 零剧透行为边界）；完整继承 V5.3.2 稳定基线并支持旧存档无损迁移。`;

async function main() {
  fs.mkdirSync(path.dirname(BUNDLE_OUT), { recursive: true });

  await esbuild.build({
    entryPoints: [path.join(__dirname, "index.ts")],
    outfile: BUNDLE_OUT,
    bundle: true,
    format: "iife",
    target: ["es2020"],
    platform: "browser",
    minify: false,
    charset: "utf8",
    define: {
      __NDE_BUILD_VERSION__: JSON.stringify(VERSION),
    },
    banner: {
      js: IS_BETA
        ? `/* NDE V${VERSION} 动态故事生态引擎（V5.4 作者试玩版） */`
        : `/* NDE V${VERSION} 动态故事生态引擎 */`,
    },
  });

  const bundledJs = fs.readFileSync(BUNDLE_OUT, "utf8");

  const existingPath = IS_BETA
    ? fs.existsSync(TARGET_STANDALONE)
      ? TARGET_STANDALONE
      : ""
    : fs.existsSync(TARGET_STANDALONE)
      ? TARGET_STANDALONE
      : fs.existsSync(LEGACY_STANDALONE)
        ? LEGACY_STANDALONE
        : "";
  const existing = existingPath
    ? JSON.parse(fs.readFileSync(existingPath, "utf8"))
    : { type: "script", data: {}, export_with: { data: true, button: true } };

  const standalone = {
    ...existing,
    type: "script",
    enabled: IS_BETA ? false : true,
    name: IS_BETA ? `NDE 故事生态 (${VERSION} 实测版)` : "NDE 故事生态",
    id: IS_BETA ? "nde_v5_story_ecology_engine_beta" : "nde_v5_story_ecology_engine",
    content: bundledJs,
    info: STANDALONE_INFO,
    button: {
      enabled: true,
      buttons: [{ name: "NDE", visible: true }],
    },
    data: existing.data || {},
    export_with: existing.export_with || { data: true, button: true },
  };
  fs.writeFileSync(TARGET_STANDALONE, JSON.stringify(standalone, null, 2), "utf8");

  console.log(
    `Built ${path.basename(TARGET_STANDALONE)} successfully! Bundle: ${bundledJs.length} bytes (${bundledJs.split("\n").length} lines).`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
