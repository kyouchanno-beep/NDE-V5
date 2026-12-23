#!/usr/bin/env node
/**
 * Local standalone SillyTavern playtest bundler for Build A ("一次选择怎样改变下一场戏").
 *
 * Controlled comparison setup (per `DOC/BUILD/A.md`):
 * - Control bundle (same `fde1ef4` + B fix + `live_scene` + `v5-timing` Brain):
 *     node scripts/scene-playtest/build-scene-playtest.mjs --mode=candidate
 *   (or pass `--mode=control` here, which delegates directly to `buildScenePlaytestBundle({ mode: "candidate" })`).
 * - New candidate bundle (ONLY Brain screenwriting block + 1-line user tail + bundle ID differ):
 *     node scripts/choice-playtest/build-choice-playtest.mjs
 *
 * Safety & purity guarantees:
 * - Refuses writing inside the repository (default output dir: `~/.nde-choice-playtest/`).
 * - Verifies all 4 Brain prompt paths (`init`, `init+rejected`, `tick`, `tick+rejected`) AND
 *   verifies Sync Prompt + `live_scene` -> `@D0` parity against the control runtime in memory.
 * - Verifies via esbuild `metafile` that ONLY `nde-v5/*` (non-test), `scripts/brain-playtest/candidate.ts`,
 *   and `scripts/choice-playtest/candidate.ts` enter the browser bundle (0 eval, 0 tests, 0 datasets, 0 Node).
 *
 * Usage:
 *   node scripts/choice-playtest/build-choice-playtest.mjs [--out <仓库外路径>]
 *   node scripts/choice-playtest/build-choice-playtest.mjs --mode=control [--out <仓库外路径>]
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import { isPathInsideDir } from "../brain-playtest/build-playtest-bundle.mjs";
import { buildScenePlaytestBundle } from "../scene-playtest/build-scene-playtest.mjs";
import { loadTransformedSceneRuntime } from "../scene-playtest/transforms.mjs";
import {
  CHOICE_VARIANT_ID,
  createChoicePlaytestPlugin,
  LIVE_SCENE_MODE_VALUE,
  loadTransformedChoiceRuntime,
  PROD_ENTRY,
  REPO_ROOT,
} from "./transforms.mjs";

const NODE_BUILTIN_RE =
  /^(node:|fs$|path$|os$|crypto$|vm$|url$|child_process$|http$|https$|net$|tls$|stream$|util$|events$|buffer$|zlib$|worker_threads$)/;

export const CHOICE_VERSION_TAG = "5.4.0-choice-a-v5";
export const CHOICE_SCRIPT_ID = "nde_v5_choice_playtest_a_v5";
export const CHOICE_SCRIPT_NAME = "NDE 故事生态 (选择延续候选 A · v5-choice + live_scene)";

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
    throw new Error("[choice-playtest] esbuild metafile 为空，无法核验打包纯度");
  }

  const forbiddenInputs = [];
  let sawProdEntry = false;
  let sawChoiceCandidate = false;

  for (const rawInput of inputs) {
    const norm = rawInput.replace(/\\/g, "/");
    if (norm === "nde-v5/index.ts") sawProdEntry = true;
    if (norm === "scripts/choice-playtest/candidate.ts") sawChoiceCandidate = true;

    const isAllowedProd = norm.startsWith("nde-v5/") && !norm.includes(".test.");
    const isAllowedCandidate = norm === "scripts/choice-playtest/candidate.ts";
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
    throw new Error("[choice-playtest] metafile 中未见生产入口 nde-v5/index.ts");
  }
  if (!sawChoiceCandidate) {
    throw new Error("[choice-playtest] metafile 中未见 v5-choice 编剧模块 scripts/choice-playtest/candidate.ts");
  }
  if (forbiddenInputs.length > 0) {
    throw new Error(
      `[choice-playtest] 检测到禁止打入酒馆浏览器脚本的模块/依赖:\n  - ${forbiddenInputs.join("\n  - ")}`
    );
  }

  return inputs.sort();
}

/**
 * In-memory self-check against BOTH the choice candidate runtime AND the control runtime:
 * 1) Confirms all 4 Brain prompt paths (`init`, `init+rejected`, `tick`, `tick+rejected`) apply
 *    ONLY the v5-choice screenwriting block + 1-line user tail while preserving protocol delimiters
 *    and keeping all non-target sections byte-identical to control.
 * 2) Confirms Sync prompt (`live_scene`) and `@D0` compilation are 100% byte-identical to control.
 */
async function verifyChoiceRuntimeInMemory() {
  const [choiceRt, controlRt] = await Promise.all([
    loadTransformedChoiceRuntime(),
    loadTransformedSceneRuntime(),
  ]);
  const spec = choiceRt.CHOICE_CANDIDATE_SPEC;

  const makeBrainProbeCtx = () => ({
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

  const makeStates = (rt) => {
    const baseState = rt.createDefaultState("build_probe_chat");
    const rejectedState = rt.createDefaultState("build_probe_chat");
    rejectedState.macro.pendingRejectedReplan = true;
    rejectedState.macro.rejectedDrafts = [
      {
        summary: "旧废案示例：强行制造失窃风波",
        reason: "偏离轻松日常基调",
        floor: 6,
        timestamp: 1700000000000,
      },
    ];
    const tickState = rt.createDefaultState("build_probe_chat");
    tickState.macro.initialized = true;
    tickState.macro.lastBrainFloor = 2;
    const tickRejectedState = rt.createDefaultState("build_probe_chat");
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
    return { baseState, rejectedState, tickState, tickRejectedState };
  };

  const cStates = makeStates(choiceRt);
  const bStates = makeStates(controlRt);

  const choiceModes = [
    ["init", choiceRt.buildBrainInitPrompt(makeBrainProbeCtx(), cStates.baseState, "新存档开局建盘")],
    ["init+rejected", choiceRt.buildBrainInitPrompt(makeBrainProbeCtx(), cStates.rejectedState, "打回重编")],
    ["tick", choiceRt.buildBrainTickPrompt(makeBrainProbeCtx(), cStates.tickState, "常规节奏推演")],
    ["tick+rejected", choiceRt.buildBrainTickPrompt(makeBrainProbeCtx(), cStates.tickRejectedState, "打回重编")],
  ];
  const controlModes = [
    ["init", controlRt.buildBrainInitPrompt(makeBrainProbeCtx(), bStates.baseState, "新存档开局建盘")],
    ["init+rejected", controlRt.buildBrainInitPrompt(makeBrainProbeCtx(), bStates.rejectedState, "打回重编")],
    ["tick", controlRt.buildBrainTickPrompt(makeBrainProbeCtx(), bStates.tickState, "常规节奏推演")],
    ["tick+rejected", controlRt.buildBrainTickPrompt(makeBrainProbeCtx(), bStates.tickRejectedState, "打回重编")],
  ];

  const fingerprints = {};
  for (let i = 0; i < choiceModes.length; i++) {
    const [modeName, pair] = choiceModes[i];
    const [, ctrlPair] = controlModes[i];

    if (!pair.systemPrompt.includes(spec.systemBlock)) {
      throw new Error(`[choice-playtest] ${modeName} 未包含 v5-choice Brain 系统段`);
    }
    if (!pair.userPrompt.endsWith(spec.userTailReplacement)) {
      throw new Error(`[choice-playtest] ${modeName} 未命中 v5-choice User 尾句`);
    }
    if (pair.userPrompt.includes(choiceRt.BRAIN_USER_TAIL_ANCHOR)) {
      throw new Error(`[choice-playtest] ${modeName} 仍残留旧生产 User 尾句`);
    }
    if (pair.systemPrompt === ctrlPair.systemPrompt) {
      throw new Error(`[choice-playtest] ${modeName} 与对照版 Brain System Prompt 无差异`);
    }

    // Verify non-target sections (before creative block, after the format section ===【导演便签】===, and user materials before tail) are byte-identical
    const cEndIdx = pair.systemPrompt.lastIndexOf("===【导演便签】===");
    const bEndIdx = ctrlPair.systemPrompt.lastIndexOf("===【导演便签】===");
    if (cEndIdx <= 0 || bEndIdx <= 0 || pair.systemPrompt.slice(cEndIdx) !== ctrlPair.systemPrompt.slice(bEndIdx)) {
      throw new Error(`[choice-playtest] ${modeName} 意外修改了 ===【导演便签】=== 之后的协议/格式区`);
    }
    const cHead = pair.systemPrompt.slice(0, pair.systemPrompt.indexOf("【第一阶段："));
    const bHead = ctrlPair.systemPrompt.slice(0, ctrlPair.systemPrompt.indexOf("【第一阶段："));
    if (cHead !== bHead) {
      throw new Error(`[choice-playtest] ${modeName} 意外修改了创作段之前的基础准则区`);
    }
    const cUserBody = pair.userPrompt.slice(0, pair.userPrompt.length - spec.userTailReplacement.length);
    const bSpec = controlRt.PLAYTEST_CANDIDATE_VARIANTS["v5-timing"];
    const bUserBody = ctrlPair.userPrompt.slice(0, ctrlPair.userPrompt.length - bSpec.userTailReplacement.length);
    if (cUserBody !== bUserBody) {
      throw new Error(`[choice-playtest] ${modeName} 意外修改了 User Prompt 故事材料正文`);
    }

    for (const delim of choiceRt.BRAIN_PROTOCOL_DELIMITERS) {
      if (!pair.systemPrompt.includes(delim)) {
        throw new Error(`[choice-playtest] ${modeName} 缺失协议分隔符 ${delim}`);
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

  // Verify Sync prompt + live_scene -> @D0 is 100% byte-identical to control
  const syncPayload = {
    arc_wave: {
      volumeTitle: "旧冷库夜班",
      tidalPhase: "seeding",
      nonSpoilerGuard: "许明岚精明利落，认账不拖泥带水。",
      worldGravity: "旧冷库临时接线须经物业天亮前核验。",
    },
    onstage_direction: "冷库后门刚拉好备用柴油发电机。",
    sparks: [
      {
        onstage_spark: "电工收线撤走，许明岚掂着总闸钥匙把分摊单夹在机箱铁皮上。",
        trigger_hint: "凌晨拉货进院时",
        character_stance: "精明护利但愿替熟人留旧价。",
      },
      {
        onstage_spark: "老魏带人来盘点备用位余量。",
        trigger_hint: "天亮交班时",
        character_stance: "老魏想借机压价。",
      },
    ],
  };

  const cSeeded = choiceRt.mergeBrainPayload(choiceRt.createDefaultState("sync_parity"), syncPayload, 8, true).state;
  const bSeeded = controlRt.mergeBrainPayload(controlRt.createDefaultState("sync_parity"), syncPayload, 8, true).state;
  const cSyncPrompt = choiceRt.buildSyncPrompt(makeBrainProbeCtx(), cSeeded, { d0PressureMode: "auto" });
  const bSyncPrompt = controlRt.buildSyncPrompt(makeBrainProbeCtx(), bSeeded, { d0PressureMode: "auto" });
  if (
    cSyncPrompt.systemPrompt !== bSyncPrompt.systemPrompt ||
    cSyncPrompt.userPrompt !== bSyncPrompt.userPrompt
  ) {
    throw new Error("[choice-playtest] Sync Prompt 与对照版不一致（严禁改动 Sync）");
  }
  if (!cSyncPrompt.systemPrompt.includes(`"${LIVE_SCENE_MODE_VALUE}"`)) {
    throw new Error("[choice-playtest] Sync Prompt 未继承 live_scene 路由");
  }

  fingerprints.sync = crypto
    .createHash("sha256")
    .update(cSyncPrompt.systemPrompt)
    .digest("hex")
    .slice(0, 16);

  return { fingerprints };
}

export async function buildChoicePlaytestBundle(options = {}) {
  const mode = options.mode || "candidate";
  const defaultDir = path.join(os.homedir(), ".nde-choice-playtest");

  if (mode === "control") {
    const outPath = path.resolve(
      options.outPath || path.join(defaultDir, "NDE-V5-ChoicePlaytest-control-v5-timing-live-scene.json")
    );
    const report = await buildScenePlaytestBundle({
      mode: "candidate",
      outPath,
    });
    return {
      ...report,
      mode: "control",
    };
  }

  const defaultOutPath = path.join(defaultDir, "NDE-V5-ChoicePlaytest-v5-choice-live-scene.json");
  const outPath = path.resolve(options.outPath || defaultOutPath);

  if (isPathInsideDir(outPath, REPO_ROOT)) {
    throw new Error(
      `[choice-playtest] 拒绝把实验构建产物写入仓库目录内（${outPath}）。请输出到仓库外路径（默认：${defaultOutPath}）`
    );
  }

  // Step 1: In-memory verification (4 Brain modes + strict Sync/non-target parity against control)
  const { fingerprints } = await verifyChoiceRuntimeInMemory();

  // Step 2: Bundle browser IIFE directly from unmodified `nde-v5/index.ts`
  const { plugin, assertAllInterceptedOnce } = createChoicePlaytestPlugin();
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
      __NDE_BUILD_VERSION__: JSON.stringify(CHOICE_VERSION_TAG),
    },
    banner: {
      js: `/* NDE ${CHOICE_VERSION_TAG} 选择延续本地实玩候选（fde1ef4 + live_scene + v5-choice Brain；与 scene-playtest candidate 对照仅差 Brain 创作段与包标识） */`,
    },
    plugins: [plugin],
  });

  assertAllInterceptedOnce("browser-bundle");
  const bundledInputs = assertBrowserBundlePurity(buildResult.metafile);
  const bundledJs = buildResult.outputFiles[0].text;

  if (!bundledJs.includes(CHOICE_VERSION_TAG)) {
    throw new Error(`[choice-playtest] 产物中未检出版本标识 ${CHOICE_VERSION_TAG}`);
  }
  if (!bundledJs.includes("live_scene_continue")) {
    throw new Error("[choice-playtest] 产物中未检出继承的 live_scene_continue 路由逻辑");
  }
  if (!bundledJs.includes("谁有权决定哪一步")) {
    throw new Error("[choice-playtest] 产物中未检出 v5-choice 创作替换段");
  }

  const infoText = [
    `NDE ${CHOICE_VERSION_TAG}（Build A 选择延续隔离候选 · 基于 fde1ef4 + live_scene）`,
    "与同底版对照（scripts/scene-playtest/build-scene-playtest.mjs --mode=candidate）共享完全同一套 Sync(live_scene)、B 投入归属修复、漏斗与 @D0 防火墙，仅单点替换 Brain 创作段与 1 行 User 尾句：让人物基于自身处境或通过真实渠道知晓的玩家旧选择拿出有分量的新做法，向台前投影正文不易自行补齐的公开增量材料，并停在玩家仍可改写的那一步；不强扣旧事、不预排完整脚本、不新增字段或调用。",
    "",
    "【边界与兼容性】零新增存档字段、零新增模型调用、零用户设置、零词表。与对照版及原生产包互不冲突。",
    "【本地试装步骤】1) 先在酒馆助手脚本库关闭其他「NDE 故事生态」正式版或对照版开关，避免双开重挂；2) 导入本仓库外 JSON 并启用；3) 建议在干净新档自然游玩，与对照版分开评估。",
    "【关闭与恢复步骤】关闭并删除本实验脚本 -> 重新打开对照版或原 NDE-V5.3.3.json / NDE-V5.4.0-playtest1.json 开关即可无损切换。",
  ].join("\n");

  const standaloneJson = {
    type: "script",
    enabled: false,
    name: CHOICE_SCRIPT_NAME,
    id: CHOICE_SCRIPT_ID,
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
    brainVariant: CHOICE_VARIANT_ID,
    versionTag: CHOICE_VERSION_TAG,
    scriptId: CHOICE_SCRIPT_ID,
    scriptName: CHOICE_SCRIPT_NAME,
    outPath,
    bundleBytes: Buffer.byteLength(bundledJs, "utf8"),
    jsonBytes: Buffer.byteLength(serialized, "utf8"),
    sha256,
    bundledInputs,
    promptFingerprints: fingerprints,
  };
}

function printHelp() {
  console.log(`NDE Build A · 选择延续本地酒馆实玩构建器（基于 fde1ef4 + live_scene，产物始终写到仓库外）

用法:
  node scripts/choice-playtest/build-choice-playtest.mjs [--out <仓库外路径>]
  node scripts/choice-playtest/build-choice-playtest.mjs --mode=control [--out <仓库外路径>]

说明:
  本轮对照包直接复用 scripts/scene-playtest/build-scene-playtest.mjs --mode=candidate（含现场续演与 B 修复）。
  新候选包（默认 --mode=candidate）与之仅差 Brain 创作段（v5-choice）与必要包标识。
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
    const report = await buildChoicePlaytestBundle({ mode, outPath });
    console.log("========================================");
    console.log(
      mode === "control"
        ? "NDE Build A 本轮对照包构建完成（fde1ef4 + live_scene + v5-timing）"
        : "NDE Build A 选择延续新候选构建完成（fde1ef4 + live_scene + v5-choice）"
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
    console.log("酒馆装载提示：先关闭其他 NDE 脚本 -> 导入上方仓库外 JSON -> 启用本脚本（建议新档试玩，防止双开）。");
    console.log("切换/恢复提示：关闭并删除本脚本 -> 重新开启对照版或原 NDE-V5.3.3.json / NDE-V5.4.0-playtest1.json。");
  })().catch((err) => {
    console.error("[choice-playtest] 构建失败:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
