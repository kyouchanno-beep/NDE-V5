#!/usr/bin/env node
/**
 * Local standalone SillyTavern playtest bundler for Build A's live-scene continuation experiment.
 *
 * Provides TWO reproducible, controlled build commands sharing the EXACT same `v5-timing` Brain:
 * 1) Baseline (`--mode=baseline`): reuses `scripts/brain-playtest/build-playtest-bundle.mjs` directly
 *    with `--variant=v5-timing` (same Brain, unmodified production Sync/@D0).
 * 2) Candidate (`--mode=candidate`, default): applies the exact same `v5-timing` Brain PLUS the
 *    isolated `next_stage_mode: "live_scene"` pipeline transform (`prompts -> llm -> state -> firewall`).
 *
 * Safety & purity guarantees:
 * - Never writes inside the repository (default output dir: `~/.nde-scene-playtest/`).
 * - Fails loudly if ANY anchor is missing or matches more than once.
 * - Verifies in-memory runtime behavior across Brain 4-mode Init/Tick AND Sync `live_scene` + bad-packet rejection.
 * - Verifies via esbuild `metafile` that ONLY `nde-v5/*` (non-test) + `scripts/brain-playtest/candidate.ts`
 *   enter the browser bundle (0 `eval/`, 0 tests, 0 datasets, 0 Node built-ins).
 *
 * Usage:
 *   node scripts/scene-playtest/build-scene-playtest.mjs --mode=baseline
 *   node scripts/scene-playtest/build-scene-playtest.mjs --mode=candidate
 *   node scripts/scene-playtest/build-scene-playtest.mjs --mode=candidate --out /tmp/NDE-live-scene.json
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import {
  buildPlaytestBundle,
  isPathInsideDir,
} from "../brain-playtest/build-playtest-bundle.mjs";
import {
  BASELINE_BRAIN_VARIANT,
  createScenePlaytestPlugin,
  LIVE_SCENE_MODE_VALUE,
  loadTransformedSceneRuntime,
  PROD_ENTRY,
  REPO_ROOT,
} from "./transforms.mjs";

const NODE_BUILTIN_RE =
  /^(node:|fs$|path$|os$|crypto$|vm$|url$|child_process$|http$|https$|net$|tls$|stream$|util$|events$|buffer$|zlib$|worker_threads$)/;

export const CANDIDATE_VERSION_TAG = "5.4.0-scene-a-live-scene";
export const CANDIDATE_SCRIPT_ID = "nde_v5_scene_playtest_a_live_scene";
export const CANDIDATE_SCRIPT_NAME = "NDE 故事生态 (现场续演候选 A · v5-timing + live_scene)";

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
        throw new Error("缺少 --mode 参数值（可选：baseline | candidate）");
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
    throw new Error(`未知参数: ${arg}（支持 --mode=baseline|candidate --out <仓库外路径>）`);
  }

  if (mode !== "baseline" && mode !== "candidate") {
    throw new Error(`无效 --mode="${mode}"（仅支持 baseline | candidate）`);
  }

  return { mode, outPath, help };
}

function assertBrowserBundlePurity(metafile) {
  const inputs = Object.keys(metafile.inputs || {});
  if (inputs.length === 0) {
    throw new Error("[scene-playtest] esbuild metafile 为空，无法核验打包纯度");
  }

  const forbiddenInputs = [];
  let sawProdEntry = false;
  let sawBrainCandidate = false;

  for (const rawInput of inputs) {
    const norm = rawInput.replace(/\\/g, "/");
    if (norm === "nde-v5/index.ts") sawProdEntry = true;
    if (norm === "scripts/brain-playtest/candidate.ts") sawBrainCandidate = true;

    const isAllowedProd = norm.startsWith("nde-v5/") && !norm.includes(".test.");
    const isAllowedBrainCandidate = norm === "scripts/brain-playtest/candidate.ts";
    if (!isAllowedProd && !isAllowedBrainCandidate) {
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
    throw new Error("[scene-playtest] metafile 中未见生产入口 nde-v5/index.ts");
  }
  if (!sawBrainCandidate) {
    throw new Error("[scene-playtest] metafile 中未见 v5-timing 编剧模块 scripts/brain-playtest/candidate.ts");
  }
  if (forbiddenInputs.length > 0) {
    throw new Error(
      `[scene-playtest] 检测到禁止打入酒馆浏览器脚本的模块/依赖:\n  - ${forbiddenInputs.join("\n  - ")}`
    );
  }

  return inputs.sort();
}

/**
 * Runs an in-memory self-check against the EXACT transformed runtime before writing any JSON:
 * - Confirms v5-timing Brain works across all 4 modes (Init, Init+Rejected, Tick, Tick+Rejected).
 * - Confirms Sync prompt exposes `live_scene`, validator accepts `live_scene` and still rejects invalid values.
 * - Confirms `live_scene` reaches `@D0` cleanly (`stageMode === "live_scene"`, 0 sparks, old field muted,
 *   relation/gravity/A02 kept, 0 diagnostic/seed leak) while `play_picks + []` still recovers via fallback.
 */
async function verifyCandidateRuntimeInMemory() {
  const rt = await loadTransformedSceneRuntime();
  const spec = rt.PLAYTEST_CANDIDATE_VARIANTS[BASELINE_BRAIN_VARIANT];

  // Use the EXACT same Brain probe context as `scripts/brain-playtest/build-playtest-bundle.mjs`
  // so baseline (`--mode=baseline`) and candidate (`--mode=candidate`) emit byte-identical Brain
  // 4-mode fingerprints (`init`, `init+rejected`, `tick`, `tick+rejected`).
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

  const makeCtx = () => ({
    chatId: "scene_probe_chat",
    charName: "大副",
    charHash: "scene_probe_hash",
    userName: "陆河",
    chatBindingKey: "scene_probe_hash::scene_probe_chat",
    totalFloors: 10,
    lastIsUser: false,
    assistantTurnCount: 5,
    isBlankOrMinimalCard: false,
    charCardBio: "归港商船大副，务实重规矩。",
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
        floor: 9,
        role: "user",
        proseExcerpt: "我停在船坞边看着电台。",
        summary: "",
        rawLength: 11,
        swipeId: 0,
      },
      {
        floor: 10,
        role: "assistant",
        proseExcerpt: "电台里忽然传来一阵早已停用的陌生呼号。",
        summary: "",
        rawLength: 19,
        swipeId: 0,
      },
    ],
    historicalSummaries: [],
    latestAssistantTurn: {
      floor: 10,
      role: "assistant",
      proseExcerpt: "电台里忽然传来一阵早已停用的陌生呼号。",
      summary: "",
      rawLength: 19,
      swipeId: 0,
    },
    latestUserText: "我停在船坞边看着电台。",
    recentScanText: "我停在船坞边看着电台。\n电台里忽然传来一阵早已停用的陌生呼号。",
    lastFloor: 10,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  });

  // 1) Brain 4-mode check (same v5-timing Brain)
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

  const brainModes = [
    ["init", rt.buildBrainInitPrompt(makeBrainProbeCtx(), baseState, "新存档开局建盘")],
    ["init+rejected", rt.buildBrainInitPrompt(makeBrainProbeCtx(), rejectedState, "打回重编")],
    ["tick", rt.buildBrainTickPrompt(makeBrainProbeCtx(), tickState, "常规节奏推演")],
    ["tick+rejected", rt.buildBrainTickPrompt(makeBrainProbeCtx(), tickRejectedState, "打回重编")],
  ];

  const fingerprints = {};
  for (const [modeName, pair] of brainModes) {
    if (!pair.systemPrompt.includes(spec.systemBlock)) {
      throw new Error(`[scene-playtest] ${modeName} 未包含 v5-timing Brain 系统段`);
    }
    if (!pair.userPrompt.endsWith(spec.userTailReplacement)) {
      throw new Error(`[scene-playtest] ${modeName} 未命中 v5-timing User 尾句`);
    }
    if (pair.userPrompt.includes(rt.BRAIN_USER_TAIL_ANCHOR)) {
      throw new Error(`[scene-playtest] ${modeName} 仍残留旧生产 User 尾句`);
    }
    for (const delim of rt.BRAIN_PROTOCOL_DELIMITERS) {
      if (!pair.systemPrompt.includes(delim)) {
        throw new Error(`[scene-playtest] ${modeName} 缺失协议分隔符 ${delim}`);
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

  // 2) Sync prompt + validator + state + firewall probe
  const seeded = rt.mergeBrainPayload(
    rt.createDefaultState("scene_probe_chat"),
    {
      arc_wave: {
        volumeTitle: "归港",
        tidalPhase: "seeding",
        nonSpoilerGuard: "大副务实克制，尊重船员各自判断。",
        worldGravity: "港务夜航须提前一小时报备配员。",
      },
      onstage_direction: "船坞旧道上准备上楼开夜航预算会。",
      sparks: [
        {
          onstage_spark: "老许交还修好的罗盘。",
          trigger_hint: "取件时",
          character_stance: "老许赶着收工。",
        },
        {
          onstage_spark: "大副带人上楼核对夜航预算。",
          trigger_hint: "开会时",
          character_stance: "大副想谈清工钱。",
        },
      ],
    },
    8,
    true
  ).state;
  const [spA, spC] = seeded.macro.sparks.map((s) => s.id);

  const syncPrompt = rt.buildSyncPrompt(makeCtx(), seeded, { d0PressureMode: "auto" });
  if (!syncPrompt.systemPrompt.includes(`"${LIVE_SCENE_MODE_VALUE}"`)) {
    throw new Error("[scene-playtest] Sync Prompt 未包含 live_scene 路由说明");
  }
  fingerprints.sync = crypto
    .createHash("sha256")
    .update(syncPrompt.systemPrompt)
    .digest("hex")
    .slice(0, 16);

  // Reject invalid stage mode
  const badRes = rt.validateAndSanitizeSyncResult(
    { next_stage_mode: "invalid_mode_xyz", fact_line: "测试" },
    { knownSparkIds: [spA, spC] }
  );
  if (badRes.ok) {
    throw new Error("[scene-playtest] 非法 next_stage_mode 必须被校验器拒绝");
  }

  // Accept live_scene
  const goodLive = rt.validateAndSanitizeSyncResult(
    {
      fact_line: "老许交还罗盘后告辞，船队电台收到陌生呼号。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      consumed_spark_ids: [spA],
      expired_spark_ids: [],
      improv_seed: "INTERNAL_SEED_DO_NOT_LEAK",
      intensity: "calm",
      next_stage_mode: LIVE_SCENE_MODE_VALUE,
      d0_pick_ids: [],
      d0_pressure: "subtle",
      d0_pressure_reason: "INTERNAL_PRESSURE_REASON_DO_NOT_LEAK",
    },
    { knownSparkIds: [spA, spC] }
  );
  if (!goodLive.ok) {
    throw new Error(`[scene-playtest] 合法 live_scene 回包校验失败: ${goodLive.reason}`);
  }

  const afterLive = rt.applySyncResult(
    rt.incrementShownSparks(seeded, [spA], 10),
    goodLive.value,
    10,
    0,
    5,
    { playerName: "陆河", d0PressureMode: "auto" }
  ).state;

  const d0 = rt.compileAdvisoryCompass(afterLive, {
    d0PressureMode: "auto",
    latestUserInput: "我听听是谁。",
  });
  if (d0.stageMode !== LIVE_SCENE_MODE_VALUE) {
    throw new Error(`[scene-playtest] 期望 stageMode=live_scene，实际 ${d0.stageMode}`);
  }
  if (d0.selectedSparkIds.length !== 0) {
    throw new Error(`[scene-playtest] live_scene 不应推送旧卡，实际 ${d0.selectedSparkIds.join(",")}`);
  }
  if (d0.d0Text.includes("上楼核对夜航预算") || d0.d0Text.includes("船坞旧道上准备上楼")) {
    throw new Error("[scene-playtest] live_scene 泄露了旧卡或旧场域提示");
  }
  if (
    d0.d0Text.includes("INTERNAL_SEED_DO_NOT_LEAK") ||
    d0.d0Text.includes("INTERNAL_PRESSURE_REASON_DO_NOT_LEAK")
  ) {
    throw new Error("[scene-playtest] live_scene 泄露了内部种子或推力理由");
  }
  if (!d0.d0Text.includes("大副务实克制") || !d0.d0Text.includes("港务夜航须提前一小时报备配员")) {
    throw new Error("[scene-playtest] live_scene 误清了关系基线或公共规则重力");
  }

  return { fingerprints };
}

export async function buildScenePlaytestBundle(options = {}) {
  const mode = options.mode || "candidate";
  const defaultDir = path.join(os.homedir(), ".nde-scene-playtest");

  if (mode === "baseline") {
    const outPath = path.resolve(
      options.outPath || path.join(defaultDir, "NDE-V5-ScenePlaytest-baseline-v5-timing.json")
    );
    const report = await buildPlaytestBundle({
      variant: BASELINE_BRAIN_VARIANT,
      outPath,
    });
    return {
      mode: "baseline",
      brainVariant: BASELINE_BRAIN_VARIANT,
      ...report,
    };
  }

  const defaultOutPath = path.join(defaultDir, "NDE-V5-ScenePlaytest-live-scene.json");
  const outPath = path.resolve(options.outPath || defaultOutPath);

  if (isPathInsideDir(outPath, REPO_ROOT)) {
    throw new Error(
      `[scene-playtest] 拒绝把实验构建产物写入仓库目录内（${outPath}）。请输出到仓库外路径（默认：${defaultOutPath}）`
    );
  }

  // Step 1: Verify transformed runtime in memory (Brain 4-mode + Sync live_scene -> @D0)
  const { fingerprints } = await verifyCandidateRuntimeInMemory();

  // Step 2: Bundle browser IIFE directly from unmodified `nde-v5/index.ts`
  const { plugin, assertAllInterceptedOnce } = createScenePlaytestPlugin();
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
      __NDE_BUILD_VERSION__: JSON.stringify(CANDIDATE_VERSION_TAG),
    },
    banner: {
      js: `/* NDE ${CANDIDATE_VERSION_TAG} 现场续演本地实玩候选（沿用 v5-timing Brain，仅在隔离构建中新增 Sync->@D0 的 live_scene 路由；其余模块与生产基线一致） */`,
    },
    plugins: [plugin],
  });

  assertAllInterceptedOnce("browser-bundle");
  const bundledInputs = assertBrowserBundlePurity(buildResult.metafile);
  const bundledJs = buildResult.outputFiles[0].text;

  if (!bundledJs.includes(CANDIDATE_VERSION_TAG)) {
    throw new Error(`[scene-playtest] 产物中未检出版本标识 ${CANDIDATE_VERSION_TAG}`);
  }
  if (!bundledJs.includes("live_scene_continue")) {
    throw new Error("[scene-playtest] 产物中未检出 live_scene_continue 路由逻辑");
  }

  const infoText = [
    `NDE ${CANDIDATE_VERSION_TAG}（Build A 现场续演隔离候选 · 同 Brain 对照）`,
    "在 v5-timing 同一份 Brain 基础上，仅在 Sync -> @D0 链路新增明确取值 next_stage_mode = \"live_scene\"：当眼前互动正有看头且盒内旧卡属另一件事或前提未到时，暂留无关旧卡与旧场域提示，保留关系基线、公共规则重力与在场行为边界，不附带降温或封锁新变化；有用同场卡仍正常通过 play_picks 发挥。",
    "",
    "【边界与兼容性】零新增存档字段、零新增调用、零用户设置、零词表。旧档可直接载入；退回原包时 live_scene 状态可安全按标准留白退回并在下轮自动覆盖。",
    "【本地试装步骤】1) 先在酒馆助手脚本库关闭其他「NDE 故事生态」正式版/基准版开关，避免双开重挂；2) 导入本仓库外 JSON 并启用；3) 在新档独立试玩，对照同编剧基准版（--mode=baseline）。",
    "【恢复原包步骤】关闭并删除本试玩脚本，再重新打开原 NDE-V5.3.3.json / NDE-V5.4.0-playtest1.json 或基准版开关即可无损恢复。",
  ].join("\n");

  const standaloneJson = {
    type: "script",
    enabled: false,
    name: CANDIDATE_SCRIPT_NAME,
    id: CANDIDATE_SCRIPT_ID,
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
    brainVariant: BASELINE_BRAIN_VARIANT,
    versionTag: CANDIDATE_VERSION_TAG,
    scriptId: CANDIDATE_SCRIPT_ID,
    scriptName: CANDIDATE_SCRIPT_NAME,
    outPath,
    bundleBytes: Buffer.byteLength(bundledJs, "utf8"),
    jsonBytes: Buffer.byteLength(serialized, "utf8"),
    sha256,
    bundledInputs,
    promptFingerprints: fingerprints,
  };
}

function printHelp() {
  console.log(`NDE Build A · 现场续演本地酒馆实玩构建器（同 v5-timing Brain 对照，产物始终写到仓库外）

用法:
  node scripts/scene-playtest/build-scene-playtest.mjs --mode=baseline [--out <仓库外路径>]
  node scripts/scene-playtest/build-scene-playtest.mjs --mode=candidate [--out <仓库外路径>]

选项:
  --mode <id>   baseline（复用 v5-timing 原样对照基准）| candidate（默认：v5-timing + live_scene 候选）
  --out <path>  自定义仓库外 JSON 输出路径（明确拒绝写入仓库内）
  -h, --help    显示帮助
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
    const report = await buildScenePlaytestBundle({ mode, outPath });
    console.log("========================================");
    console.log(
      mode === "baseline"
        ? "NDE Build A 基准对照版构建完成（v5-timing · 原版 Sync/@D0）"
        : "NDE Build A 现场续演候选构建完成（v5-timing + live_scene）"
    );
    console.log("========================================");
    console.log(`构建模式     : ${report.mode}`);
    console.log(`编剧基线     : ${report.brainVariant}`);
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
    console.log("酒馆装载提示：先关闭其他 NDE 脚本 -> 导入上方仓库外 JSON -> 启用本脚本（建议新档试玩）。");
    console.log("恢复原包提示：关闭并删除本脚本 -> 重新开启原 NDE-V5.3.3.json / NDE-V5.4.0-playtest1.json。");
  })().catch((err) => {
    console.error("[scene-playtest] 构建失败:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
