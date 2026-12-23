#!/usr/bin/env node
/**
 * Local standalone SillyTavern playtest bundler for Build A ("V5.4 编排轮 · 让一件眼前就好玩的事，长出下一场戏").
 *
 * Controlled comparison setup (per `DOC/BUILD/A.md`):
 * - Control bundle (THIS round's control is `v5-choice + live_scene`, NOT older `v5-timing`):
 *     node scripts/choice-playtest/build-choice-playtest.mjs --mode=candidate
 *   (or pass `--mode=control` here, which delegates directly to `buildChoicePlaytestBundle({ mode: "candidate" })`).
 * - New candidate bundle (ONLY Brain screenwriting block + 1-line user tail + bundle ID differ):
 *     node scripts/composition-playtest/build-composition-playtest.mjs
 *
 * Safety & purity guarantees:
 * - Refuses writing inside the repository (default output dir: `~/.nde-composition-playtest/`).
 * - Verifies all 4 Brain prompt paths (`init`, `init+rejected`, `tick`, `tick+rejected`) AND
 *   verifies Sync Prompt + `live_scene` -> `@D0` parity against the `v5-choice + live_scene` control in memory.
 * - Verifies via esbuild `metafile` that ONLY `nde-v5/*` (non-test) and
 *   `scripts/composition-playtest/candidate.ts` enter the browser bundle (0 eval, 0 tests, 0 datasets, 0 Node).
 *
 * Usage:
 *   node scripts/composition-playtest/build-composition-playtest.mjs [--out <仓库外路径>]
 *   node scripts/composition-playtest/build-composition-playtest.mjs --mode=control [--out <仓库外路径>]
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import { isPathInsideDir } from "../brain-playtest/build-playtest-bundle.mjs";
import { buildChoicePlaytestBundle } from "../choice-playtest/build-choice-playtest.mjs";
import { loadTransformedChoiceRuntime } from "../choice-playtest/transforms.mjs";
import {
  COMPOSITION_VARIANT_ID,
  createCompositionPlaytestPlugin,
  LIVE_SCENE_MODE_VALUE,
  loadTransformedCompositionRuntime,
  PROD_ENTRY,
  REPO_ROOT,
} from "./transforms.mjs";

const NODE_BUILTIN_RE =
  /^(node:|fs$|path$|os$|crypto$|vm$|url$|child_process$|http$|https$|net$|tls$|stream$|util$|events$|buffer$|zlib$|worker_threads$)/;

export const COMPOSITION_VERSION_TAG = "5.4.0-composition-a-v5";
export const COMPOSITION_SCRIPT_ID = "nde_v5_composition_playtest_a_v5";
export const COMPOSITION_SCRIPT_NAME = "NDE 故事生态 (发现与编排候选 A · v5-composition + live_scene)";

export function parseCliArgs(argv) {
  let mode = "candidate";
  let outPath = "";
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--mode") {
      const next = (argv[i + 1] || "").trim();
      if (!next || next.startsWith("-")) {
        throw new Error("缺少 --mode 参数值（可选：candidate | control）");
      }
      mode = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--mode=")) {
      mode = arg.slice("--mode=".length).trim();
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
    throw new Error(`未知参数: ${arg}（支持 --mode=candidate|control --out <仓库外路径>）`);
  }

  if (mode !== "candidate" && mode !== "control") {
    throw new Error(`无效 --mode="${mode}"（仅支持 candidate | control）`);
  }

  return { mode, outPath, help };
}

function assertBrowserBundlePurity(metafile) {
  const inputs = Object.keys(metafile.inputs || {});
  if (inputs.length === 0) {
    throw new Error("[composition-playtest] esbuild metafile 为空，无法核验打包纯度");
  }

  const forbiddenInputs = [];
  let sawProdEntry = false;
  let sawCompositionCandidate = false;

  for (const rawInput of inputs) {
    const norm = rawInput.replace(/\\/g, "/");
    if (norm === "nde-v5/index.ts") sawProdEntry = true;
    if (norm === "scripts/composition-playtest/candidate.ts") sawCompositionCandidate = true;

    const isAllowedProd = norm.startsWith("nde-v5/") && !norm.includes(".test.");
    const isAllowedCandidate = norm === "scripts/composition-playtest/candidate.ts";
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
    throw new Error("[composition-playtest] metafile 中未见生产入口 nde-v5/index.ts");
  }
  if (!sawCompositionCandidate) {
    throw new Error(
      "[composition-playtest] metafile 中未见 v5-composition 编剧模块 scripts/composition-playtest/candidate.ts"
    );
  }
  if (forbiddenInputs.length > 0) {
    throw new Error(
      `[composition-playtest] 检测到禁止打入酒馆浏览器脚本的模块/依赖:\n  - ${forbiddenInputs.join("\n  - ")}`
    );
  }

  return inputs.sort();
}

/**
 * In-memory self-check against BOTH the composition candidate runtime AND this round's control
 * runtime (`v5-choice + live_scene`):
 * 1) Confirms all 4 Brain prompt paths (`init`, `init+rejected`, `tick`, `tick+rejected`) apply
 *    ONLY the v5-composition screenwriting block + 1-line user tail while preserving protocol
 *    delimiters and keeping all non-target sections byte-identical to control.
 * 2) Confirms Sync prompt (`live_scene`) and `@D0` compilation are 100% byte-identical to control.
 */
async function verifyCompositionRuntimeInMemory() {
  const [compRt, controlRt] = await Promise.all([
    loadTransformedCompositionRuntime(),
    loadTransformedChoiceRuntime(),
  ]);
  const spec = compRt.COMPOSITION_CANDIDATE_SPEC;
  const ctrlSpec = controlRt.CHOICE_CANDIDATE_SPEC;

  const makeBrainProbeCtx = () => ({
    chatId: "composition_probe_chat",
    charName: "测试角色",
    charHash: "composition_probe_hash",
    userName: "玩家",
    chatBindingKey: "composition_probe_hash::composition_probe_chat",
    totalFloors: 6,
    lastIsUser: false,
    assistantTurnCount: 3,
    isBlankOrMinimalCard: false,
    charCardBio: "一位在日常街区安静谋生的普通手艺人。",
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
        proseExcerpt: "我推门进来，想借套工具顺手修一下手头的小毛病。",
        summary: "",
        rawLength: 23,
        swipeId: 0,
      },
      {
        floor: 6,
        role: "assistant",
        proseExcerpt: "对方抬头看过来，擦了擦手上的油污。",
        summary: "",
        rawLength: 16,
        swipeId: 0,
      },
    ],
    historicalSummaries: [],
    latestAssistantTurn: {
      floor: 6,
      role: "assistant",
      proseExcerpt: "对方抬头看过来，擦了擦手上的油污。",
      summary: "",
      rawLength: 16,
      swipeId: 0,
    },
    latestUserText: "我推门进来，想借套工具顺手修一下手头的小毛病。",
    recentScanText: "我推门进来，想借套工具顺手修一下手头的小毛病。\n对方抬头看过来，擦了擦手上的油污。",
    lastFloor: 6,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  });

  const makeStates = (rt) => {
    const baseState = rt.createDefaultState("composition_probe_chat");
    const rejectedState = rt.createDefaultState("composition_probe_chat");
    rejectedState.macro.pendingRejectedReplan = true;
    rejectedState.macro.rejectedDrafts = [
      {
        summary: "旧废案示例：强行安排外人上门砸场子",
        reason: "偏离日常手感与自然编排",
        floor: 6,
        timestamp: 1700000000000,
      },
    ];
    const tickState = rt.createDefaultState("composition_probe_chat");
    tickState.macro.initialized = true;
    tickState.macro.lastBrainFloor = 2;
    const tickRejectedState = rt.createDefaultState("composition_probe_chat");
    tickRejectedState.macro.initialized = true;
    tickRejectedState.macro.lastBrainFloor = 2;
    tickRejectedState.macro.pendingRejectedReplan = true;
    tickRejectedState.macro.rejectedDrafts = [
      {
        summary: "旧废案示例：强行安排外人上门砸场子",
        reason: "偏离日常手感与自然编排",
        floor: 6,
        timestamp: 1700000000000,
      },
    ];
    return { baseState, rejectedState, tickState, tickRejectedState };
  };

  const cStates = makeStates(compRt);
  const bStates = makeStates(controlRt);

  const compModes = [
    ["init", compRt.buildBrainInitPrompt(makeBrainProbeCtx(), cStates.baseState, "新存档开局建盘")],
    ["init+rejected", compRt.buildBrainInitPrompt(makeBrainProbeCtx(), cStates.rejectedState, "打回重编")],
    ["tick", compRt.buildBrainTickPrompt(makeBrainProbeCtx(), cStates.tickState, "常规节奏推演")],
    ["tick+rejected", compRt.buildBrainTickPrompt(makeBrainProbeCtx(), cStates.tickRejectedState, "打回重编")],
  ];
  const controlModes = [
    ["init", controlRt.buildBrainInitPrompt(makeBrainProbeCtx(), bStates.baseState, "新存档开局建盘")],
    ["init+rejected", controlRt.buildBrainInitPrompt(makeBrainProbeCtx(), bStates.rejectedState, "打回重编")],
    ["tick", controlRt.buildBrainTickPrompt(makeBrainProbeCtx(), bStates.tickState, "常规节奏推演")],
    ["tick+rejected", controlRt.buildBrainTickPrompt(makeBrainProbeCtx(), bStates.tickRejectedState, "打回重编")],
  ];

  const fingerprints = {};
  for (let i = 0; i < compModes.length; i++) {
    const [modeName, pair] = compModes[i];
    const [, ctrlPair] = controlModes[i];

    if (!pair.systemPrompt.includes(spec.systemBlock)) {
      throw new Error(`[composition-playtest] ${modeName} 未包含 v5-composition Brain 系统段`);
    }
    if (!pair.userPrompt.endsWith(spec.userTailReplacement)) {
      throw new Error(`[composition-playtest] ${modeName} 未命中 v5-composition User 尾句`);
    }
    if (pair.userPrompt.includes(compRt.BRAIN_USER_TAIL_ANCHOR)) {
      throw new Error(`[composition-playtest] ${modeName} 仍残留旧生产 User 尾句`);
    }
    if (pair.systemPrompt === ctrlPair.systemPrompt) {
      throw new Error(`[composition-playtest] ${modeName} 与 v5-choice 对照版 Brain System Prompt 无差异`);
    }

    // Verify non-target sections (before creative block, after the format section ===【导演便签】===, and user materials before tail) are byte-identical
    const cEndIdx = pair.systemPrompt.lastIndexOf("===【导演便签】===");
    const bEndIdx = ctrlPair.systemPrompt.lastIndexOf("===【导演便签】===");
    if (
      cEndIdx <= 0 ||
      bEndIdx <= 0 ||
      pair.systemPrompt.slice(cEndIdx) !== ctrlPair.systemPrompt.slice(bEndIdx)
    ) {
      throw new Error(`[composition-playtest] ${modeName} 意外修改了 ===【导演便签】=== 之后的协议/格式区`);
    }
    const cHead = pair.systemPrompt.slice(0, pair.systemPrompt.indexOf("【第一阶段："));
    const bHead = ctrlPair.systemPrompt.slice(0, ctrlPair.systemPrompt.indexOf("【第一阶段："));
    if (cHead !== bHead) {
      throw new Error(`[composition-playtest] ${modeName} 意外修改了创作段之前的基础准则区`);
    }
    const cUserBody = pair.userPrompt.slice(0, pair.userPrompt.length - spec.userTailReplacement.length);
    const bUserBody = ctrlPair.userPrompt.slice(
      0,
      ctrlPair.userPrompt.length - ctrlSpec.userTailReplacement.length
    );
    if (cUserBody !== bUserBody) {
      throw new Error(`[composition-playtest] ${modeName} 意外修改了 User Prompt 故事材料正文`);
    }

    for (const delim of compRt.BRAIN_PROTOCOL_DELIMITERS) {
      if (!pair.systemPrompt.includes(delim)) {
        throw new Error(`[composition-playtest] ${modeName} 缺失协议分隔符 ${delim}`);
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

  // Verify Sync prompt + live_scene -> @D0 is 100% byte-identical to v5-choice control
  const syncPayload = {
    arc_wave: {
      volumeTitle: "南街车棚午后",
      tidalPhase: "seeding",
      nonSpoilerGuard: "沈昭手稳嘴实，肯教真活但不爱替人包办。",
      worldGravity: "老钢圈辐条易锈死，硬拉单侧会把偏摆拉成纵向蛋形跳动。",
    },
    onstage_direction: "巷口修车棚机油味淡散，倒架起的后轮还在微微发颤。",
    sparks: [
      {
        onstage_spark:
          "沈昭用指甲壳抵住车叉摸出跳动高点，先松两扣卸掉应力，把最后两根留给玩家收齐。",
        trigger_hint: "车圈调偏露出闷颤时",
        character_stance: "手下利落带一点不服输的亮色，若玩家干脆换新轮则爽快按工时办理。",
      },
      {
        onstage_spark: "收工后沈昭递过一块干抹布，指了指墙上收款码。",
        trigger_hint: "轮子转稳准备道别时",
        character_stance: "利落不留客，干脆收尾。",
      },
    ],
  };

  const cSeeded = compRt.mergeBrainPayload(compRt.createDefaultState("sync_parity"), syncPayload, 8, true).state;
  const bSeeded = controlRt.mergeBrainPayload(controlRt.createDefaultState("sync_parity"), syncPayload, 8, true).state;
  const cSyncPrompt = compRt.buildSyncPrompt(makeBrainProbeCtx(), cSeeded, { d0PressureMode: "auto" });
  const bSyncPrompt = controlRt.buildSyncPrompt(makeBrainProbeCtx(), bSeeded, { d0PressureMode: "auto" });
  if (
    cSyncPrompt.systemPrompt !== bSyncPrompt.systemPrompt ||
    cSyncPrompt.userPrompt !== bSyncPrompt.userPrompt
  ) {
    throw new Error("[composition-playtest] Sync Prompt 与 v5-choice 对照版不一致（严禁改动 Sync）");
  }
  if (!cSyncPrompt.systemPrompt.includes(`"${LIVE_SCENE_MODE_VALUE}"`)) {
    throw new Error("[composition-playtest] Sync Prompt 未继承 live_scene 路由");
  }

  const cD0 = compRt.compileAdvisoryCompass(cSeeded, { d0PressureMode: "auto" });
  const bD0 = controlRt.compileAdvisoryCompass(bSeeded, { d0PressureMode: "auto" });
  if (cD0.d0Text !== bD0.d0Text || JSON.stringify(cD0.selectedSparkIds) !== JSON.stringify(bD0.selectedSparkIds)) {
    throw new Error("[composition-playtest] @D0 编译输出与 v5-choice 对照版不一致");
  }

  fingerprints.sync = crypto
    .createHash("sha256")
    .update(cSyncPrompt.systemPrompt)
    .digest("hex")
    .slice(0, 16);

  return { fingerprints };
}

export async function buildCompositionPlaytestBundle(options = {}) {
  const mode = options.mode || "candidate";
  const defaultDir = path.join(os.homedir(), ".nde-composition-playtest");

  if (mode === "control") {
    const outPath = path.resolve(
      options.outPath ||
        path.join(defaultDir, "NDE-V5-CompositionPlaytest-control-v5-choice-live-scene.json")
    );
    // CRITICAL: This round's control MUST be `v5-choice + live_scene` (`choice-playtest --mode=candidate`),
    // NEVER `choice-playtest --mode=control` (which falls back to older `v5-timing`).
    const report = await buildChoicePlaytestBundle({
      mode: "candidate",
      outPath,
    });
    return {
      ...report,
      mode: "control",
    };
  }

  const defaultOutPath = path.join(
    defaultDir,
    "NDE-V5-CompositionPlaytest-v5-composition-live-scene.json"
  );
  const outPath = path.resolve(options.outPath || defaultOutPath);

  if (isPathInsideDir(outPath, REPO_ROOT)) {
    throw new Error(
      `[composition-playtest] 拒绝把实验构建产物写入仓库目录内（${outPath}）。请输出到仓库外路径（默认：${defaultOutPath}）`
    );
  }

  // Step 1: In-memory verification (4 Brain modes + strict Sync/@D0/non-target parity against v5-choice control)
  const { fingerprints } = await verifyCompositionRuntimeInMemory();

  // Step 2: Bundle browser IIFE directly from unmodified `nde-v5/index.ts`
  const { plugin, assertAllInterceptedOnce } = createCompositionPlaytestPlugin();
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
      __NDE_BUILD_VERSION__: JSON.stringify(COMPOSITION_VERSION_TAG),
    },
    banner: {
      js: `/* NDE ${COMPOSITION_VERSION_TAG} 发现与编排本地实玩候选（d2c2784 + live_scene + v5-composition Brain；与 v5-choice + live_scene 对照仅差 Brain 创作段、1 行尾句与包标识） */`,
    },
    plugins: [plugin],
  });

  assertAllInterceptedOnce("browser-bundle");
  const bundledInputs = assertBrowserBundlePurity(buildResult.metafile);
  const bundledJs = buildResult.outputFiles[0].text;

  if (!bundledJs.includes(COMPOSITION_VERSION_TAG)) {
    throw new Error(`[composition-playtest] 产物中未检出版本标识 ${COMPOSITION_VERSION_TAG}`);
  }
  if (!bundledJs.includes("live_scene_continue")) {
    throw new Error("[composition-playtest] 产物中未检出继承的 live_scene_continue 路由逻辑");
  }
  if (!bundledJs.includes("排过程而非先给结论")) {
    throw new Error("[composition-playtest] 产物中未检出 v5-composition 创作替换段");
  }
  if (!bundledJs.includes("确认卡片之外没有提前把局面写成")) {
    throw new Error("[composition-playtest] 产物中未检出卡片外防写死结果合读校验");
  }

  const infoText = [
    `NDE ${COMPOSITION_VERSION_TAG}（Build A V5.4 发现与编排隔离候选 · 基于 d2c2784 + live_scene）`,
    "与本轮同底版对照（node scripts/choice-playtest/build-choice-playtest.mjs --mode=candidate，即 v5-choice + live_scene）共享完全同一套 Sync(live_scene)、漏斗、时机、@D0 防火墙、格式与调用次数，仅单点替换 Brain 创作段与 1 行 User 尾句：从眼前事本身的趣味与出场/看见顺序排过程（不先亮结论、不靠另添事故），区分换场仍成立的处境与应作废的旧载体，并合读场域气压/关系基线/首卡防止卡片外提前写死结果。",
    "",
    "【边界与兼容性】零新增存档字段、零新增模型调用、零用户设置、零词表，不带入 B/D 改动。与对照版及原生产包互不冲突。",
    "【本地试装与防双开】1) 先在酒馆助手脚本库关闭其他所有「NDE 故事生态」脚本开关，确认列表里只启用 1 份；2) 导入本仓库外 JSON 并启用；3) 建议干净新档自然游玩，与 v5-choice 对照版分开评估。",
    "【关闭与回退步骤】关闭并删除本实验脚本 -> 重新打开 v5-choice 对照版或原冻结包 NDE-V5.3.3.json / NDE-V5.4.0-playtest1.json 即可无损切换。",
  ].join("\n");

  const standaloneJson = {
    type: "script",
    enabled: false,
    name: COMPOSITION_SCRIPT_NAME,
    id: COMPOSITION_SCRIPT_ID,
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
    mode: "candidate",
    brainVariant: COMPOSITION_VARIANT_ID,
    versionTag: COMPOSITION_VERSION_TAG,
    scriptId: COMPOSITION_SCRIPT_ID,
    scriptName: COMPOSITION_SCRIPT_NAME,
    outPath,
    bundleBytes: Buffer.byteLength(bundledJs, "utf8"),
    jsonBytes: Buffer.byteLength(serialized, "utf8"),
    sha256,
    bundledInputs,
    promptFingerprints: fingerprints,
  };
}

function printHelp() {
  console.log(`NDE Build A · V5.4 发现与编排本地酒馆实玩构建器（基于 d2c2784 + live_scene，产物始终写到仓库外）

用法:
  node scripts/composition-playtest/build-composition-playtest.mjs [--out <仓库外路径>]
  node scripts/composition-playtest/build-composition-playtest.mjs --mode=control [--out <仓库外路径>]

说明:
  本轮对照包直接复用 scripts/choice-playtest/build-choice-playtest.mjs --mode=candidate（v5-choice + live_scene）。
  新候选包（默认 --mode=candidate）与之仅差 Brain 创作段（v5-composition）、1 行 User 尾句与必要包标识。
`);
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  (async () => {
    const { mode, outPath, help } = parseCliArgs(process.argv.slice(2));
    if (help) {
      printHelp();
      return;
    }
    const report = await buildCompositionPlaytestBundle({ mode, outPath });
    console.log("========================================");
    console.log(
      mode === "control"
        ? "NDE Build A 本轮对照包构建完成（d2c2784 + live_scene + v5-choice）"
        : "NDE Build A 发现与编排新候选构建完成（d2c2784 + live_scene + v5-composition）"
    );
    console.log("========================================");
    console.log(`构建模式     : ${report.mode}`);
    console.log(`编剧变体     : ${report.brainVariant}`);
    console.log(`版本标识     : ${report.versionTag}`);
    console.log(`脚本名称     : ${report.scriptName}`);
    console.log(`脚本 ID      : ${report.scriptId}`);
    console.log(`仓库外输出   : ${report.outPath}`);
    console.log(`JS 体积      : ${report.bundleBytes} bytes`);
    console.log(`JSON 体积    : ${report.jsonBytes} bytes`);
    console.log(`SHA-256      : ${report.sha256}`);
    console.log(`打包模块数   : ${report.bundledInputs.length}（已核验 0 eval/test/Node 依赖）`);
    if (report.promptFingerprints) {
      const fp = report.promptFingerprints;
      console.log(
        `Prompt 指纹  : init=${fp.init} | init+rej=${fp["init+rejected"]} | tick=${fp.tick} | tick+rej=${fp["tick+rejected"]}${fp.sync ? ` | sync=${fp.sync}` : ""}`
      );
    }
    console.log("----------------------------------------");
    console.log("酒馆装载提示：先关闭其他所有 NDE 脚本 -> 确认只开 1 份 -> 导入上方仓库外 JSON 并启用（建议新档试玩）。");
    console.log("回退提示：关闭并删除本脚本 -> 重新开启 v5-choice 对照版或原 NDE-V5.3.3.json / NDE-V5.4.0-playtest1.json。");
  })().catch((err) => {
    console.error("[composition-playtest] 构建失败:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
