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

const STABLE_VERSION = "5.3.0";
const VERSION = IS_BETA ? BETA_TAG : STABLE_VERSION;
const TARGET_STANDALONE = path.join(rootDir, `NDE-V${VERSION}.json`);
const LEGACY_STANDALONE = path.join(rootDir, "NDE-V5.2.8.json");
const BUNDLE_OUT = path.join(
  __dirname,
  "dist",
  IS_BETA ? "nde-v5.beta.bundle.js" : "nde-v5.bundle.js"
);

const STANDALONE_INFO = IS_BETA
  ? `NDE V${VERSION} 动态故事生态引擎（实测版）：内置逐轮 @D0 审计闭环、三维度节奏与三轨降速协议。⚠️ 实测前请先在酒馆助手脚本库关闭正式版「NDE 故事生态」开关，再启用本测试版，避免双开重挂；API 设置与现有聊天存档会自动沿用。`
  : `NDE V${VERSION} 动态故事生态引擎（独立通用版）：无需依赖特定预设，可直接导入酒馆助手脚本配合任意预设使用。V5.3.0 零剧透传导与回合节奏协议升级：内置逐轮 @D0 因果审计闭环与诊断报告回放、三维度节奏偏好（长篇剧情进度 / 当前场景流速 / 单轮正文停笔点）与单轮主切口上限 1/2/3 可调、三轨舞台路由（正常递牌 / A·B·C 正向降速留韵与弹性无事件抓手 / 高潮温存让戏）、情感高潮与冲突僵局解耦、玩家显式指令与高置信强动作三级反抢占护栏、新增愿望钉板自动暂缓旧切口防撞车、台前降速状态可视化与一键退出、伴侣文风条一键复制与编剧圆桌按需提及 L3 模块开关；同时完整保留总编剧 L1+L2+L3 模块、五区高保真底牌、自适应未知预设外壳剥离、漏跑补核销与 Continue 原地刷新、独立双模型 API 与只读外部记忆桥接。`;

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
