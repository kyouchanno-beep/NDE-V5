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

const STABLE_VERSION = "5.2.5";
const VERSION = IS_BETA ? BETA_TAG : STABLE_VERSION;
const TARGET_STANDALONE = path.join(rootDir, `NDE-V${VERSION}.json`);
const LEGACY_STANDALONE = path.join(rootDir, "NDE-V5.2.4.json");
const BUNDLE_OUT = path.join(
  __dirname,
  "dist",
  IS_BETA ? "nde-v5.beta.bundle.js" : "nde-v5.bundle.js"
);

const STANDALONE_INFO = IS_BETA
  ? `NDE V${VERSION} 动态故事生态引擎（思考→落盘管道升级实测版）：打通总编剧思考到台前抓手转译、解放五类多元节拍切口（含温存/亲密桥段整盒配齐、盘点抉择、NPC 回忆余波、舞台摆盘 C03 与人物双刃剑 M01）、拆分主切口(6)/微痕(1)独立上限，并新增可选「规则与成长重力」@D0 公开常识护栏。⚠️ 实测前请先在酒馆助手脚本库关闭正式版「NDE 故事生态」开关，再启用本测试版，避免双开重挂；API 设置与现有聊天存档会自动沿用。`
  : `NDE V${VERSION} 动态故事生态引擎（独立通用版）：无需依赖特定预设，可直接导入酒馆助手脚本配合任意预设使用。内置全面升级版总编剧引擎（L1+L2 全部 8 条常驻母机制齐备 + 思考→落盘转译管道 + 五类多元节拍与温存/亲密桥段整盒铺开 + 拆分主切口(6)/微痕(1)独立上限 + 可选「规则与成长重力」公开常识护栏 + 2x2 正交开卷/续脉/双打回入口 + 五区高保真底牌与休眠闲笔仓防扫描隔离 + 静在上动在下前缀缓存友好排序）、场记慢拍核销与三轨协同、编剧圆桌防剧透、台前 @D0 侵入度 4 档控制（轻柔 / 引导 / 强推 / 自动动态切档）与全档统一高潮/温存静默让戏开关、独立双模型 API、只读外部记忆桥接（自动兼容柏宝书 / MemoGraph / 龙血玄黄数据库 / 酒馆自带摘要）、世界书自适应目录预览、统一卡片盒（含伏笔埋线卡盒与已埋伏笔回滚台账）、上下文 Token 占用示意与注入标签自动雷达、引子手动下轮预推与过窗自动清场、酒馆后端零跨域兜底转发与移动端/SillyDroid 视口防漂移工作台。`;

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
