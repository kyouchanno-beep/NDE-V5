import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const VERSION = "5.2.2";
const TARGET_STANDALONE = path.join(rootDir, `NDE-V${VERSION}.json`);
const LEGACY_STANDALONE = path.join(rootDir, "NDE-V5.2.1.json");
const BUNDLE_OUT = path.join(__dirname, "dist", "nde-v5.bundle.js");

const STANDALONE_INFO =
  `NDE V${VERSION} 动态故事生态引擎（独立通用版）：无需依赖特定预设，可直接导入酒馆助手脚本配合任意预设使用。内置宏观剧情与欲商表里双轨咬合引擎（顶层关系水位与分寸边界锚定、多模态表里张力、平缓蓄水捂壳、外事内欲跨轨引爆与破冰后阻力横移）、独立双模型 API、只读外部记忆桥接（自动兼容柏宝书 / MemoGraph / 龙血玄黄数据库 / 酒馆自带摘要）、世界书自适应目录预览与底牌低优防滚雪球唤醒、统一卡片盒（含伏笔埋线卡盒与已埋伏笔回滚台账）、上下文 Token 占用示意与注入标签自动雷达、引子手动下轮预推与过窗自动清场、酒馆后端零跨域兜底转发与移动端/SillyDroid 视口防漂移工作台。`;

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
    banner: {
      js: `/* NDE V${VERSION} 动态故事生态引擎 */`,
    },
  });

  const bundledJs = fs.readFileSync(BUNDLE_OUT, "utf8");

  const existingPath = fs.existsSync(TARGET_STANDALONE)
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
    enabled: true,
    name: "NDE 故事生态",
    id: "nde_v5_story_ecology_engine",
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
