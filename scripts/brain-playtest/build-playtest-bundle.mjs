#!/usr/bin/env node
/**
 * Local standalone SillyTavern playtest bundler for Build A Brain candidates.
 *
 * Design guarantees:
 * - Builds directly from the unmodified production entry (`nde-v5/index.ts`) and real
 *   `buildBrainInitPrompt` / `buildBrainTickPrompt` (`nde-v5/prompts.ts`).
 * - Never writes inside the repository (default output: `~/.nde-brain-playtest/NDE-V5-BrainPlaytest-<variant>.json`).
 * - Fails loudly at build time if source hook anchors OR runtime prompt replacement anchors
 *   are missing or match more than once across Init / Init+Rejected / Tick / Tick+Rejected.
 * - Verifies via esbuild `metafile` that zero `eval/`, test, case-library, or Node built-in
 *   modules enter the browser script bundle.
 * - Leaves production parsing, merging, scheduling, Sync, worldbook, `@D0`, and save protocol 100% intact.
 *
 * Usage:
 *   node scripts/brain-playtest/build-playtest-bundle.mjs
 *   node scripts/brain-playtest/build-playtest-bundle.mjs --variant=v5-timing
 *   node scripts/brain-playtest/build-playtest-bundle.mjs --variant=v5
 *   node scripts/brain-playtest/build-playtest-bundle.mjs --variant=v5-timing --out /tmp/NDE-playtest.json
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const PROD_ENTRY = path.join(REPO_ROOT, "nde-v5", "index.ts");
const PROD_PROMPTS = path.join(REPO_ROOT, "nde-v5", "prompts.ts");
const PROD_STATE = path.join(REPO_ROOT, "nde-v5", "state.ts");
const CANDIDATE_MODULE = path.join(__dirname, "candidate.ts");

const INIT_FN_DECL = "export function buildBrainInitPrompt(";
const TICK_FN_DECL = "export function buildBrainTickPrompt(";

const NODE_BUILTIN_RE =
  /^(node:|fs$|path$|os$|crypto$|vm$|url$|child_process$|http$|https$|net$|tls$|stream$|util$|events$|buffer$|zlib$|worker_threads$)/;

function countOccurrences(haystack, needle) {
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + needle.length;
  }
  return count;
}

export function isPathInsideDir(targetPath, dirPath) {
  const rel = path.relative(path.resolve(dirPath), path.resolve(targetPath));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function parseCliArgs(argv) {
  let variant = "v5-timing";
  let outPath = "";
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--variant") {
      const next = (argv[i + 1] || "").trim();
      if (!next || next.startsWith("-")) {
        throw new Error("缺少 --variant 参数值（可选：v5-timing | v5）");
      }
      variant = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--variant=")) {
      variant = arg.slice("--variant=".length).trim();
      continue;
    }
    if (arg === "--out") {
      const next = (argv[i + 1] || "").trim();
      if (!next || next.startsWith("-")) {
        throw new Error("缺少 --out 输出路径（必须位于仓库目录之外）");
      }
      outPath = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--out=")) {
      outPath = arg.slice("--out=".length).trim();
      continue;
    }
    throw new Error(`未知参数: ${arg}（支持 --variant=v5-timing|v5 --out <仓库外路径>）`);
  }

  return { variant, outPath, help };
}

/**
 * Wraps ONLY `buildBrainInitPrompt` and `buildBrainTickPrompt` inside the in-memory copy of
 * `nde-v5/prompts.ts` during esbuild bundling, leaving every other function in `nde-v5/prompts.ts`
 * and every other file in `nde-v5/` 100% untouched.
 */
export function rewriteProductionPromptsSource(source, candidateImportPath, variantId) {
  const initCount = countOccurrences(source, INIT_FN_DECL);
  if (initCount !== 1) {
    throw new Error(
      `[build-playtest] 生产 prompts.ts 中 "${INIT_FN_DECL}" 必须恰好命中 1 次，实际命中 ${initCount} 次`
    );
  }
  const tickCount = countOccurrences(source, TICK_FN_DECL);
  if (tickCount !== 1) {
    throw new Error(
      `[build-playtest] 生产 prompts.ts 中 "${TICK_FN_DECL}" 必须恰好命中 1 次，实际命中 ${tickCount} 次`
    );
  }

  const rewritten = source
    .replace(INIT_FN_DECL, "function _prod_buildBrainInitPrompt(")
    .replace(TICK_FN_DECL, "function _prod_buildBrainTickPrompt(");

  const importSpecifier = candidateImportPath.replace(/\\/g, "/");
  const wrapperBlock = [
    "",
    `import { transformBrainPromptPair as _ndePlaytestTransformBrainPromptPair } from ${JSON.stringify(importSpecifier)};`,
    "",
    "export function buildBrainInitPrompt(",
    "  ...args: Parameters<typeof _prod_buildBrainInitPrompt>",
    "): ReturnType<typeof _prod_buildBrainInitPrompt> {",
    `  return _ndePlaytestTransformBrainPromptPair(_prod_buildBrainInitPrompt(...args), ${JSON.stringify(variantId)});`,
    "}",
    "",
    "export function buildBrainTickPrompt(",
    "  ...args: Parameters<typeof _prod_buildBrainTickPrompt>",
    "): ReturnType<typeof _prod_buildBrainTickPrompt> {",
    `  return _ndePlaytestTransformBrainPromptPair(_prod_buildBrainTickPrompt(...args), ${JSON.stringify(variantId)});`,
    "}",
    "",
  ].join("\n");

  return `${rewritten}\n${wrapperBlock}`;
}

function createBrainPlaytestPlugin(variantId) {
  const normalizedTarget = path.resolve(PROD_PROMPTS);
  const relativeCandidate = path
    .relative(path.dirname(normalizedTarget), CANDIDATE_MODULE)
    .replace(/\\/g, "/");
  const importPath = relativeCandidate.startsWith(".")
    ? relativeCandidate
    : `./${relativeCandidate}`;

  let interceptedCount = 0;

  const plugin = {
    name: "nde-brain-playtest-prompts-transform",
    setup(build) {
      build.onLoad({ filter: /prompts\.ts$/ }, async (args) => {
        if (path.resolve(args.path) !== normalizedTarget) {
          return null;
        }
        interceptedCount += 1;
        const originalSource = fs.readFileSync(args.path, "utf8");
        const contents = rewriteProductionPromptsSource(originalSource, importPath, variantId);
        return {
          contents,
          loader: "ts",
          resolveDir: path.dirname(args.path),
        };
      });
    },
  };

  return {
    plugin,
    getInterceptedCount() {
      return interceptedCount;
    },
  };
}

/**
 * In-memory esbuild + VM probe:
 * Compiles the real wrapped `nde-v5/prompts.ts` + `nde-v5/state.ts` + `candidate.ts` into a CJS buffer
 * (never touching disk) and runs all 4 orthogonal production Brain prompt branches
 * (`Init`, `Init+Rejected`, `Tick`, `Tick+Rejected`) to prove exact-1-match anchor replacement
 * succeeds on the real production constructors before emitting the SillyTavern bundle.
 */
async function verifyWrappedPromptsInMemory(variantId) {
  const { plugin, getInterceptedCount } = createBrainPlaytestPlugin(variantId);
  const probeSource = `
    export { buildBrainInitPrompt, buildBrainTickPrompt } from "./nde-v5/prompts.ts";
    export { createDefaultState } from "./nde-v5/state.ts";
    export {
      PLAYTEST_CANDIDATE_VARIANTS,
      BRAIN_PROTOCOL_DELIMITERS,
      BRAIN_USER_TAIL_ANCHOR,
    } from "./scripts/brain-playtest/candidate.ts";
  `;

  const result = await esbuild.build({
    stdin: {
      contents: probeSource,
      resolveDir: REPO_ROOT,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    target: ["node20"],
    plugins: [plugin],
  });

  if (getInterceptedCount() !== 1) {
    throw new Error(
      `[build-playtest] 预检插件必须恰好拦截 nde-v5/prompts.ts 1 次，实际 ${getInterceptedCount()} 次`
    );
  }

  const probeCode = result.outputFiles[0].text;
  const moduleSandbox = { exports: {} };
  const fn = new vm.Script(probeCode, { filename: "brain-playtest-probe.cjs" });
  fn.runInNewContext({
    exports: moduleSandbox.exports,
    module: moduleSandbox,
    require: () => {
      throw new Error("[build-playtest] 预检产物不得动态 require 任何 Node 模块");
    },
    console,
    Date,
    Math,
    JSON,
    RegExp,
    Array,
    Object,
    Map,
    Set,
    String,
    Number,
    Boolean,
    Error,
    TypeError,
    Promise,
  });

  const {
    buildBrainInitPrompt,
    buildBrainTickPrompt,
    createDefaultState,
    PLAYTEST_CANDIDATE_VARIANTS,
    BRAIN_PROTOCOL_DELIMITERS,
    BRAIN_USER_TAIL_ANCHOR,
  } = moduleSandbox.exports;

  const spec = PLAYTEST_CANDIDATE_VARIANTS[variantId];
  if (!spec) {
    throw new Error(`[build-playtest] 无效候选变体 "${variantId}"（可选：v5-timing | v5）`);
  }

  const makeCtx = () => ({
    chatId: "build_probe_chat",
    charName: "测试角色",
    charHash: "probe_hash",
    userName: "玩家",
    chatBindingKey: "probe_hash::build_probe_chat",
    totalFloors: 6,
    lastIsUser: false,
    assistantTurnCount: 3,
    isBlankOrMinimalCard: false,
    charCardBio: "一位在日常街区安静谋生的普通店主。",
    activeWorldbookLore: "",
    activeWorldbookKeys: [],
    worldbookCatalogText: "",
    worldbookCatalogCount: 0,
    rawWorldbookEntries: [],
    controllerActiveTitles: [],
    mvuSnapshot: "",
    mvuSourceFloor: 0,
    recentTurns: [
      {
        floor: 5,
        role: "user",
        proseExcerpt: "我推门进来打了个招呼。",
        summary: "",
        rawLength: 11,
        swipeId: 0,
      },
      {
        floor: 6,
        role: "assistant",
        proseExcerpt: "对方抬头看过来，手里的活计停了半拍。",
        summary: "",
        rawLength: 18,
        swipeId: 0,
      },
    ],
    historicalSummaries: [],
    latestAssistantTurn: {
      floor: 6,
      role: "assistant",
      proseExcerpt: "对方抬头看过来，手里的活计停了半拍。",
      summary: "",
      rawLength: 18,
      swipeId: 0,
    },
    latestUserText: "我推门进来打了个招呼。",
    recentScanText: "我推门进来打了个招呼。\n对方抬头看过来，手里的活计停了半拍。",
    lastFloor: 6,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  });

  const baseState = createDefaultState("build_probe_chat");
  const rejectedState = createDefaultState("build_probe_chat");
  rejectedState.macro.pendingRejectedReplan = true;
  rejectedState.macro.rejectedDrafts = [
    {
      summary: "旧废案示例：强行制造失窃风波",
      reason: "偏离轻松日常基调",
      floor: 6,
      timestamp: 1700000000000,
    },
  ];

  const tickState = createDefaultState("build_probe_chat");
  tickState.macro.initialized = true;
  tickState.macro.lastBrainFloor = 2;

  const tickRejectedState = createDefaultState("build_probe_chat");
  tickRejectedState.macro.initialized = true;
  tickRejectedState.macro.lastBrainFloor = 2;
  tickRejectedState.macro.pendingRejectedReplan = true;
  tickRejectedState.macro.rejectedDrafts = [
    {
      summary: "旧废案示例：强行制造失窃风波",
      reason: "偏离轻松日常基调",
      floor: 6,
      timestamp: 1700000000000,
    },
  ];

  const modes = [
    ["init", buildBrainInitPrompt(makeCtx(), baseState, "新存档开局建盘")],
    ["init+rejected", buildBrainInitPrompt(makeCtx(), rejectedState, "打回重编")],
    ["tick", buildBrainTickPrompt(makeCtx(), tickState, "常规节奏推演")],
    ["tick+rejected", buildBrainTickPrompt(makeCtx(), tickRejectedState, "打回重编")],
  ];

  const fingerprints = {};
  for (const [modeName, pair] of modes) {
    if (!pair.systemPrompt.includes(spec.systemBlock)) {
      throw new Error(`[build-playtest] ${modeName} 变换后未包含目标候选系统段落`);
    }
    if (!pair.userPrompt.endsWith(spec.userTailReplacement)) {
      throw new Error(`[build-playtest] ${modeName} 变换后 User Prompt 未命中目标末尾交接句`);
    }
    if (pair.userPrompt.includes(BRAIN_USER_TAIL_ANCHOR)) {
      throw new Error(`[build-playtest] ${modeName} 仍残留旧生产末尾交接句`);
    }
    for (const delim of BRAIN_PROTOCOL_DELIMITERS) {
      if (!pair.systemPrompt.includes(delim)) {
        throw new Error(`[build-playtest] ${modeName} 缺失生产协议分隔符 ${delim}`);
      }
    }
    fingerprints[modeName] = crypto
      .createHash("sha256")
      .update(pair.systemPrompt)
      .update("\n---USER---\n")
      .update(pair.userPrompt)
      .digest("hex")
      .slice(0, 16);
  }

  return { spec, fingerprints };
}

function assertBrowserBundlePurity(metafile) {
  const inputs = Object.keys(metafile.inputs || {});
  if (inputs.length === 0) {
    throw new Error("[build-playtest] esbuild metafile 为空，无法核验打包纯度");
  }

  const forbiddenInputs = [];
  let sawCandidate = false;
  let sawProdEntry = false;

  for (const rawInput of inputs) {
    const norm = rawInput.replace(/\\/g, "/");
    if (norm === "nde-v5/index.ts") sawProdEntry = true;
    if (norm === "scripts/brain-playtest/candidate.ts") sawCandidate = true;

    const isAllowedProd = norm.startsWith("nde-v5/") && !norm.includes(".test.");
    const isAllowedCandidate = norm === "scripts/brain-playtest/candidate.ts";
    if (!isAllowedProd && !isAllowedCandidate) {
      forbiddenInputs.push(norm);
    }

    const imports = metafile.inputs[rawInput]?.imports || [];
    for (const imp of imports) {
      if (NODE_BUILTIN_RE.test(imp.path) || imp.external) {
        forbiddenInputs.push(`${norm} -> external/node(${imp.path})`);
      }
    }
  }

  if (!sawProdEntry) {
    throw new Error("[build-playtest] metafile 中未见生产入口 nde-v5/index.ts");
  }
  if (!sawCandidate) {
    throw new Error("[build-playtest] metafile 中未见候选模块 scripts/brain-playtest/candidate.ts");
  }
  if (forbiddenInputs.length > 0) {
    throw new Error(
      `[build-playtest] 检测到禁止打入酒馆浏览器脚本的模块/依赖:\n  - ${forbiddenInputs.join("\n  - ")}`
    );
  }

  return inputs.sort();
}

export async function buildPlaytestBundle(options = {}) {
  const variantId = options.variant || "v5-timing";
  const defaultOutPath = path.join(
    os.homedir(),
    ".nde-brain-playtest",
    `NDE-V5-BrainPlaytest-${variantId}.json`
  );
  const outPath = path.resolve(options.outPath || defaultOutPath);

  if (isPathInsideDir(outPath, REPO_ROOT)) {
    throw new Error(
      `[build-playtest] 拒绝把实验构建产物写入仓库目录内（${outPath}）。请输出到仓库外路径（默认：${defaultOutPath}）`
    );
  }

  // Step 1: Verify real production Init/Tick constructors + exact-1-match anchors in memory
  const { spec, fingerprints } = await verifyWrappedPromptsInMemory(variantId);

  // Step 2: Build browser IIFE directly from unmodified `nde-v5/index.ts`
  const { plugin: browserPlugin, getInterceptedCount: getBrowserInterceptedCount } =
    createBrainPlaytestPlugin(variantId);
  const buildResult = await esbuild.build({
    entryPoints: [PROD_ENTRY],
    bundle: true,
    write: false,
    metafile: true,
    format: "iife",
    target: ["es2020"],
    platform: "browser",
    minify: false,
    charset: "utf8",
    define: {
      __NDE_BUILD_VERSION__: JSON.stringify(spec.versionTag),
    },
    banner: {
      js: `/* NDE ${spec.versionTag} 本地实玩候选（仅替换 Brain 创作与交付段落；解析/合并/调度/Sync/世界书/@D0/存档协议与生产完全一致） */`,
    },
    plugins: [browserPlugin],
  });

  if (getBrowserInterceptedCount() !== 1) {
    throw new Error(
      `[build-playtest] 浏览器构建插件必须恰好拦截 nde-v5/prompts.ts 1 次，实际 ${getBrowserInterceptedCount()} 次`
    );
  }

  const bundledInputs = assertBrowserBundlePurity(buildResult.metafile);
  const bundledJs = buildResult.outputFiles[0].text;

  if (!bundledJs.includes(spec.versionTag)) {
    throw new Error(`[build-playtest] 构建产物中未检出版本标识 ${spec.versionTag}`);
  }

  const infoText = [
    `NDE ${spec.versionTag}（${spec.shortLabel}）`,
    spec.summary,
    "",
    "【边界声明】仅替换生产 Brain Init/Tick 的创作与交付提示段落；解析、合并、调度、Sync、世界书、@D0 与存档协议 100% 与当前生产基线一致，未包含任何测试/案例库/Node 依赖。",
    "",
    "【本地试装步骤】1) 先在酒馆助手脚本库关闭原有「NDE 故事生态」正式版或旧试玩版开关（避免双开重挂）；2) 导入本 JSON 并启用本脚本；3) 在新档（或备份存档）中运行，API 配置会自动沿用。",
    "【恢复原包步骤】关闭并删除本试玩脚本，再重新打开原「NDE 故事生态」正式版（如 NDE-V5.3.3.json 或 NDE-V5.4.0-playtest1.json）开关即可无损恢复。",
  ].join("\n");

  const standaloneJson = {
    type: "script",
    enabled: false,
    name: spec.scriptName,
    id: spec.scriptId,
    content: bundledJs,
    info: infoText,
    button: {
      enabled: true,
      buttons: [{ name: "NDE", visible: true }],
    },
    data: {},
    export_with: { data: true, button: true },
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const serialized = JSON.stringify(standaloneJson, null, 2);
  fs.writeFileSync(outPath, serialized, "utf8");

  const sha256 = crypto.createHash("sha256").update(serialized).digest("hex");

  return {
    variantId: spec.id,
    versionTag: spec.versionTag,
    scriptId: spec.scriptId,
    scriptName: spec.scriptName,
    outPath,
    bundleBytes: Buffer.byteLength(bundledJs, "utf8"),
    jsonBytes: Buffer.byteLength(serialized, "utf8"),
    sha256,
    bundledInputs,
    promptFingerprints: fingerprints,
  };
}

function printHelp() {
  console.log(`NDE Build A · 本地酒馆实玩候选构建器（产物始终写到仓库外）

用法:
  node scripts/brain-playtest/build-playtest-bundle.mjs [选项]

选项:
  --variant <id>   候选变体（默认: v5-timing；可选: v5-timing | v5）
  --out <path>     输出 JSON 路径（必须位于仓库目录之外；默认: ~/.nde-brain-playtest/NDE-V5-BrainPlaytest-<variant>.json）
  -h, --help       显示本帮助
`);
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  (async () => {
    const { variant, outPath, help } = parseCliArgs(process.argv.slice(2));
    if (help) {
      printHelp();
      return;
    }
    const report = await buildPlaytestBundle({ variant, outPath });
    console.log("========================================");
    console.log("NDE Build A 本地实玩候选构建完成");
    console.log("========================================");
    console.log(`候选变体     : ${report.variantId}`);
    console.log(`版本标识     : ${report.versionTag}`);
    console.log(`脚本名称     : ${report.scriptName}`);
    console.log(`脚本 ID      : ${report.scriptId}`);
    console.log(`仓库外输出   : ${report.outPath}`);
    console.log(`JS 体积      : ${report.bundleBytes} bytes`);
    console.log(`JSON 体积    : ${report.jsonBytes} bytes`);
    console.log(`SHA-256      : ${report.sha256}`);
    console.log(`打包模块数   : ${report.bundledInputs.length}（已核验 0 eval/test/Node 依赖）`);
    console.log(
      `Prompt 指纹  : init=${report.promptFingerprints.init} | init+rej=${report.promptFingerprints["init+rejected"]} | tick=${report.promptFingerprints.tick} | tick+rej=${report.promptFingerprints["tick+rejected"]}`
    );
    console.log("----------------------------------------");
    console.log("酒馆装载提示：先关闭原正式版/旧试玩版 NDE 脚本 -> 导入上方 JSON -> 开启本候选脚本。");
    console.log("恢复原包提示：关闭并删除本候选脚本 -> 重新开启原 NDE-V5.3.3.json / NDE-V5.4.0-playtest1.json。");
  })().catch((err) => {
    console.error("[build-playtest] 构建失败:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
