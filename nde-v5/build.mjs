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

const STABLE_VERSION = "5.3.2";
const VERSION = IS_BETA ? BETA_TAG : STABLE_VERSION;
const TARGET_STANDALONE = path.join(rootDir, `NDE-V${VERSION}.json`);
const LEGACY_STANDALONE = path.join(rootDir, "NDE-V5.3.1.json");
const BUNDLE_OUT = path.join(
  __dirname,
  "dist",
  IS_BETA ? "nde-v5.beta.bundle.js" : "nde-v5.bundle.js"
);

const STANDALONE_INFO = IS_BETA
  ? `NDE V${VERSION} 动态故事生态引擎（实测版）：内置自然收束漏斗（Spread→Candidate→Converged）、前置依赖门控、L0 防倒带与无痛流产退路、伏笔回收台账与尾段条件算子透镜。⚠️ 实测前请先在酒馆助手脚本库关闭正式版「NDE 故事生态」开关，再启用本测试版，避免双开重挂；API 设置与现有聊天存档会自动沿用。`
  : `NDE V${VERSION} 动态故事生态引擎（独立通用版）：无需依赖特定预设，可直接导入酒馆助手脚本配合任意预设使用。V5.3.2 剧情纵深、自然收束与伏笔因果升级：新增自然收束状态机（Spread 多向铺开 → Sync 局部防抖兴趣缓冲 Candidate → Converged 纵深聚焦，首次聚焦穿盾唤醒大脑，绝不机械锁线或强扭恋爱/阴谋）、切口前置依赖门控（后台 L1→L2→L3 递进不剧透跳阶、台前 @D0 零术语泄露）、L0 防倒带与低重力 [退路] 平滑转向、连续两盒冷处理自动无痛流产防沉没成本、已埋伏笔自然回收台账（- [伏笔回收]）、以及大脑尾段 Recency 条件算子槽（单轮最多 2 枚，不破坏 KV-Cache 前缀缓存）；零新增常规 Sync 字段与零新增用户设置项，完整继承 V5.3.1 四类认知账本/无损冷库/态势时钟与 V5.3.0 三维节奏/审计闭环，并支持旧存档无损迁移。`;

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
