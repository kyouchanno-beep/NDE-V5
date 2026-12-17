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
if (IS_BETA && !/^[0-9A-Za-z._-]+$/.test(BETA_TAG)) {
  throw new Error(`Invalid --beta tag "${BETA_TAG}". Allowed chars: 0-9 A-Z a-z . _ -`);
}

const STABLE_VERSION = "5.3.1";
const VERSION = IS_BETA ? BETA_TAG : STABLE_VERSION;
const TARGET_STANDALONE = path.join(rootDir, `NDE-V${VERSION}.json`);
const LEGACY_STANDALONE = path.join(rootDir, "NDE-V5.3.0.json");
const BUNDLE_OUT = path.join(
  __dirname,
  "dist",
  IS_BETA ? "nde-v5.beta.bundle.js" : "nde-v5.bundle.js"
);

const STANDALONE_INFO = IS_BETA
  ? `NDE V${VERSION} 动态故事生态引擎（实测版）：内置底牌增量减负、五段 KV-Cache 布局、四类认知轻量账本、无损休眠事实库、幂等态势时钟与双时间线防污染持久化。⚠️ 实测前请先在酒馆助手脚本库关闭正式版「NDE 故事生态」开关，再启用本测试版，避免双开重挂；API 设置与现有聊天存档会自动沿用。`
  : `NDE V${VERSION} 动态故事生态引擎（独立通用版）：无需依赖特定预设，可直接导入酒馆助手脚本配合任意预设使用。V5.3.1 底牌改革、长期记忆与认知分离升级：支持大脑底牌增量沿用（[沿用] / [沿用并已复核] 三盒复核阀）、五段 KV-Cache 友好排版与大脑/编剧圆桌输入预算硬治理、四类认知轻量账本（既定事实 / 主观认知 / 未证实推测 / 未执行计划，区分涉及人物与认知持有者，保留唯一事件 ID、来源楼层、Swipe 与分支签名）、无损休眠事实冷库与相关性热召回、幂等 A03 态势时钟（稀疏门控零空耗 + 写入隔离）、A04 可观测权限与分寸备注、Sync 漏跑楼层结构化事实补记与反失真校验，以及 Timeline-Scoped / Session-Scoped 双时间线持久化与旧存档无损安全迁移；同时完整保留 V5.3.0 三维度节奏偏好、三轨降速留韵、逐轮 @D0 审计闭环与独立双模型 API。`;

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
        ? `/* NDE V${VERSION} 动态故事生态引擎（思考→落盘管道升级实测版） */`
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
