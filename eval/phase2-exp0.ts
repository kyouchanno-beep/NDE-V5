import { createHash } from "node:crypto";
import { compileAdvisoryCompass } from "../nde-v5/firewall.ts";
import { parseBrainProseOutput, validateAndSanitizeSyncResult } from "../nde-v5/llm.ts";
import { buildBrainTickPrompt, buildSyncPrompt } from "../nde-v5/prompts.ts";
import {
  applySyncResult,
  clonePlain,
  computeDirectivesSig,
  createDefaultApiSettings,
  createDefaultState,
  evaluateBrainWakeup,
  mergeBrainPayload,
  type BrainWakeupDecision,
} from "../nde-v5/state.ts";
import type {
  D0PressureMode,
  HarvestedContext,
  NdeV5State,
  SyncCheckResult,
} from "../nde-v5/types.ts";
import {
  BATCH0_USES_ARCHIVE,
  getBatch0SyncReplayChains,
  type Batch0EffectiveRuntimeOptions,
} from "./batch0-datasets.ts";

// ---------------------------------------------------------------------------
// Shared Pure Helpers (Zero Network Calls, 100% Real Production Functions)
// ---------------------------------------------------------------------------

export function appendTurnToHarvestedContext(
  baseCtx: HarvestedContext,
  floor: number,
  swipeId: number,
  playerInput: string,
  assistantProse: string
): HarvestedContext {
  const nextCtx = clonePlain(baseCtx);
  const userFloor = Math.max(0, floor - 1);
  nextCtx.recentTurns.push(
    {
      floor: userFloor,
      role: "user",
      summary: playerInput.slice(0, 80),
      proseExcerpt: playerInput,
      rawLength: playerInput.length,
      cleanProseLength: playerInput.length,
      swipeId: 0,
    },
    {
      floor,
      role: "assistant",
      summary: assistantProse.slice(0, 80),
      proseExcerpt: assistantProse,
      rawLength: assistantProse.length,
      cleanProseLength: assistantProse.length,
      swipeId,
    }
  );
  if (nextCtx.recentTurns.length > 16) {
    nextCtx.recentTurns = nextCtx.recentTurns.slice(-16);
  }
  nextCtx.latestUserText = playerInput;
  nextCtx.latestAssistantTurn = {
    floor,
    role: "assistant",
    summary: assistantProse.slice(0, 80),
    proseExcerpt: assistantProse,
    rawLength: assistantProse.length,
    cleanProseLength: assistantProse.length,
    swipeId,
  };
  nextCtx.lastFloor = floor;
  nextCtx.totalFloors = Math.max(nextCtx.totalFloors + 2, floor + 1);
  nextCtx.assistantTurnCount = (nextCtx.assistantTurnCount || 0) + 1;
  nextCtx.lastIsUser = false;
  nextCtx.recentScanText = `${playerInput}\n${assistantProse}`;
  return nextCtx;
}

export function formatFunnelSnapshot(state: NdeV5State): string {
  const f = state.macro.funnel;
  if (!f) return "spread";
  if (f.mode === "converged" && f.converged) {
    return `converged(focus=${f.converged.focus}, unengaged=${f.converged.unengagedBoxes}, L0=${f.converged.landedL0Summary || ""})`;
  }
  if (f.mode === "candidate" && f.candidate) {
    return `candidate(focus=${f.candidate.focus}, engaged=${f.candidate.engagedTurns})`;
  }
  if (f.mode === "directed" && f.directed) {
    return `directed(title=${f.directed.title})`;
  }
  return "spread";
}

export interface OrderedLineDiffOp {
  op: "delete" | "insert";
  aLine: number | null;
  bLine: number | null;
  text: string;
}

export interface PromptLineDiff {
  systemIdentical: boolean;
  userIdentical: boolean;
  onlyInA: string[];
  onlyInB: string[];
  systemOnlyInA: string[];
  systemOnlyInB: string[];
  /** True ordered LCS line operations (preserves line order & catches reordering such as Section ⑥ ranking shifts). */
  orderedSystemDiff: OrderedLineDiffOp[];
  orderedUserDiff: OrderedLineDiffOp[];
  /** Human-auditable unified ordered diff with line numbers and surrounding context. */
  orderedDiffText: string;
  deletedLineCount: number;
  insertedLineCount: number;
  hasOrderingChange: boolean;
  aUserChars: number;
  bUserChars: number;
  aHasBigPizzaDepth: boolean;
  bHasBigPizzaDepth: boolean;
  aHasLandedL0: boolean;
  bHasLandedL0: boolean;
  aHasAntiRewindFocusHint: boolean;
  bHasAntiRewindFocusHint: boolean;
  aHasRecentClosedNotice: boolean;
  bHasRecentClosedNotice: boolean;
}

interface LcsAlignedEntry {
  op: "equal" | "delete" | "insert";
  aLine: number | null;
  bLine: number | null;
  text: string;
}

function computeLcsAlignment(linesA: string[], linesB: string[]): LcsAlignedEntry[] {
  const n = linesA.length;
  const m = linesB.length;
  const dp: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (linesA[i] === linesB[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }
  const out: LcsAlignedEntry[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (linesA[i] === linesB[j]) {
      out.push({ op: "equal", aLine: i + 1, bLine: j + 1, text: linesA[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ op: "delete", aLine: i + 1, bLine: null, text: linesA[i] });
      i += 1;
    } else {
      out.push({ op: "insert", aLine: null, bLine: j + 1, text: linesB[j] });
      j += 1;
    }
  }
  while (i < n) {
    out.push({ op: "delete", aLine: i + 1, bLine: null, text: linesA[i] });
    i += 1;
  }
  while (j < m) {
    out.push({ op: "insert", aLine: null, bLine: j + 1, text: linesB[j] });
    j += 1;
  }
  return out;
}

function formatOrderedUnifiedDiff(aligned: LcsAlignedEntry[], contextLines = 1): string {
  const changeIndices: number[] = [];
  for (let idx = 0; idx < aligned.length; idx += 1) {
    if (aligned[idx].op !== "equal") changeIndices.push(idx);
  }
  if (changeIndices.length === 0) return "(完全一致，无任何增删或重排)";

  const hunks: Array<{ start: number; end: number }> = [];
  for (const idx of changeIndices) {
    const s = Math.max(0, idx - contextLines);
    const e = Math.min(aligned.length - 1, idx + contextLines);
    if (hunks.length > 0 && s <= hunks[hunks.length - 1].end + 1) {
      hunks[hunks.length - 1].end = Math.max(hunks[hunks.length - 1].end, e);
    } else {
      hunks.push({ start: s, end: e });
    }
  }

  const lines: string[] = [];
  for (const h of hunks) {
    const slice = aligned.slice(h.start, h.end + 1);
    const firstA = slice.find((x) => x.aLine !== null)?.aLine ?? 0;
    const firstB = slice.find((x) => x.bLine !== null)?.bLine ?? 0;
    const countA = slice.filter((x) => x.op !== "insert").length;
    const countB = slice.filter((x) => x.op !== "delete").length;
    lines.push(`@@ -A:${firstA},${countA} +B:${firstB},${countB} @@`);
    for (const entry of slice) {
      const prefix = entry.op === "delete" ? "-" : entry.op === "insert" ? "+" : " ";
      const lineTag =
        entry.op === "delete"
          ? `A${entry.aLine}`
          : entry.op === "insert"
            ? `B${entry.bLine}`
            : `A${entry.aLine}/B${entry.bLine}`;
      lines.push(`${prefix} [${lineTag}] ${entry.text}`);
    }
  }
  return lines.join("\n");
}

function diffLinesOrdered(textA: string, textB: string): {
  onlyInA: string[];
  onlyInB: string[];
  orderedOps: OrderedLineDiffOp[];
  unifiedText: string;
  hasOrderingChange: boolean;
} {
  const linesA = textA.split(/\r?\n/);
  const linesB = textB.split(/\r?\n/);
  const aligned = computeLcsAlignment(linesA, linesB);
  const orderedOps: OrderedLineDiffOp[] = aligned
    .filter((e): e is LcsAlignedEntry & { op: "delete" | "insert" } => e.op !== "equal")
    .map((e) => ({ op: e.op, aLine: e.aLine, bLine: e.bLine, text: e.text }));

  const deletedTexts = orderedOps.filter((o) => o.op === "delete").map((o) => o.text);
  const insertedTexts = orderedOps.filter((o) => o.op === "insert").map((o) => o.text);
  const insertedSet = new Set(insertedTexts.filter((t) => t.trim()));
  const hasOrderingChange = deletedTexts.some((t) => t.trim() && insertedSet.has(t));

  return {
    onlyInA: deletedTexts.filter((t) => t.trim()),
    onlyInB: insertedTexts.filter((t) => t.trim()),
    orderedOps,
    unifiedText: formatOrderedUnifiedDiff(aligned, 1),
    hasOrderingChange,
  };
}

export function computeBrainPromptDiff(
  promptA: { systemPrompt: string; userPrompt: string },
  promptB: { systemPrompt: string; userPrompt: string }
): PromptLineDiff {
  const sysDiff = diffLinesOrdered(promptA.systemPrompt, promptB.systemPrompt);
  const userDiff = diffLinesOrdered(promptA.userPrompt, promptB.userPrompt);
  return {
    systemIdentical: promptA.systemPrompt === promptB.systemPrompt,
    userIdentical: promptA.userPrompt === promptB.userPrompt,
    onlyInA: userDiff.onlyInA,
    onlyInB: userDiff.onlyInB,
    systemOnlyInA: sysDiff.onlyInA,
    systemOnlyInB: sysDiff.onlyInB,
    orderedSystemDiff: sysDiff.orderedOps,
    orderedUserDiff: userDiff.orderedOps,
    orderedDiffText: userDiff.unifiedText,
    deletedLineCount: userDiff.orderedOps.filter((o) => o.op === "delete").length,
    insertedLineCount: userDiff.orderedOps.filter((o) => o.op === "insert").length,
    hasOrderingChange: userDiff.hasOrderingChange,
    aUserChars: promptA.userPrompt.length,
    bUserChars: promptB.userPrompt.length,
    aHasBigPizzaDepth: promptA.userPrompt.includes("大披萨纵深模式"),
    bHasBigPizzaDepth: promptB.userPrompt.includes("大披萨纵深模式"),
    aHasLandedL0: promptA.userPrompt.includes("已落地 L0："),
    bHasLandedL0: promptB.userPrompt.includes("已落地 L0："),
    aHasAntiRewindFocusHint: promptA.userPrompt.includes("切忌倒带重演 L0"),
    bHasAntiRewindFocusHint: promptB.userPrompt.includes("切忌倒带重演 L0"),
    aHasRecentClosedNotice: promptA.userPrompt.includes("⑦ 近期焦点松手记录"),
    bHasRecentClosedNotice: promptB.userPrompt.includes("⑦ 近期焦点松手记录"),
  };
}

export interface SyncPromptFieldMountStatus {
  d0PressureMounted: boolean;
  playerStanceMounted: boolean;
  inProgressMounted: boolean;
  clockTicksMounted: boolean;
  a02Mounted: boolean;
  directedStepMounted: boolean;
  funnelMode: string;
  activeHardLedgersCount: number;
  d0PressureMode: D0PressureMode;
}

export function inspectSyncPromptMountedFields(
  state: NdeV5State,
  opts: { d0PressureMode: D0PressureMode },
  systemPrompt: string
): SyncPromptFieldMountStatus {
  const activeHardLedgersCount = (state.macro.hardLedgers || []).filter(
    (h) => h && h.status === "active"
  ).length;
  return {
    d0PressureMounted: systemPrompt.includes('"d0_pressure":'),
    playerStanceMounted: systemPrompt.includes('"player_stance":'),
    inProgressMounted: systemPrompt.includes('"in_progress_spark_ids":'),
    clockTicksMounted: systemPrompt.includes('"clock_ticks":'),
    a02Mounted: systemPrompt.includes('"a02_updates":'),
    directedStepMounted: systemPrompt.includes('"directed_step":'),
    funnelMode: state.macro.funnel?.mode || "spread",
    activeHardLedgersCount,
    d0PressureMode: opts.d0PressureMode,
  };
}

function makeAutoApiSettings(opts: Batch0EffectiveRuntimeOptions) {
  return {
    ...createDefaultApiSettings(),
    brainTriggerMode: "auto" as const,
    brainCooldownTurns: opts.brainCooldownTurns,
    d0PressureMode: opts.d0PressureMode,
    d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
    d0MaxPlotSparks: opts.d0MaxPlotSparks,
  };
}

function compileD0Brief(
  state: NdeV5State,
  opts: Batch0EffectiveRuntimeOptions,
  latestUserInput = ""
) {
  const compiled = compileAdvisoryCompass(state, {
    d0PressureMode: opts.d0PressureMode,
    d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
    d0MaxPlotSparks: opts.d0MaxPlotSparks,
    hasExplicitDirectorNote: false,
    latestUserInput,
  });
  return {
    stageMode: compiled.stageMode,
    effectivePressure: compiled.effectivePressure,
    selectedSparkIds: [...compiled.selectedSparkIds],
    d0Chars: compiled.d0Text.length,
    d0Text: compiled.d0Text,
  };
}

// ---------------------------------------------------------------------------
// Frozen Sample Asset Binding (Strict ID + Fingerprint Check, Zero Regex / Fallback)
// ---------------------------------------------------------------------------

export const FROZEN_SYNC_R2_ASSETS = {
  chainId: "SYNC-R2",
  sampleFingerprint: BATCH0_USES_ARCHIVE ? "d95b6d8bc9bd" : "a1e9c595225b",
  sparks: {
    floorPriceSheet: {
      id: "SP_96_1",
      onstageSparkHash: BATCH0_USES_ARCHIVE ? "7953c0fa8f64" : "c047c285f68b",
    },
    rdDirectorSms: {
      id: "SP_96_4",
      onstageSparkHash: BATCH0_USES_ARCHIVE ? "5bf755d3b64e" : "ad6215036cc2",
    },
  },
} as const;

export type FrozenSyncR2SparkRole = keyof typeof FROZEN_SYNC_R2_ASSETS.sparks;

function sha256Short12(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

/**
 * Resolves a frozen SYNC-R2 spark strictly by explicit ID + asset fingerprint.
 * Prohibits keyword guessing and prohibits silent fallback to regularSparks[0].
 * Throws an explicit drift error whenever sampleFingerprint, spark ID, or spark text drifts.
 */
export function resolveFrozenSyncR2Spark(
  chain: ReturnType<typeof getBatch0SyncReplayChains>[number],
  role: FrozenSyncR2SparkRole
) {
  if (chain.chainId !== FROZEN_SYNC_R2_ASSETS.chainId) {
    throw new Error(
      `冻结样本链不匹配：预期 ${FROZEN_SYNC_R2_ASSETS.chainId}，实际为 ${chain.chainId}（禁止静默回退）。`
    );
  }
  if (chain.sampleFingerprint !== FROZEN_SYNC_R2_ASSETS.sampleFingerprint) {
    throw new Error(
      `冻结样本 ${chain.chainId} 指纹发生漂移：预期 ${FROZEN_SYNC_R2_ASSETS.sampleFingerprint}，实际为 ${chain.sampleFingerprint}。请先复核样本后再运行实验。`
    );
  }
  const spec = FROZEN_SYNC_R2_ASSETS.sparks[role];
  const spark = chain.initialState.macro.sparks.find((s) => s.id === spec.id);
  if (!spark) {
    throw new Error(
      `冻结样本 ${chain.chainId} 中缺失预期目标切口 ${spec.id}（role=${role}），禁止静默 fallback 到第一张卡。`
    );
  }
  if (spark.sourceType === "trace" || spark.status !== "available") {
    throw new Error(
      `冻结样本 ${chain.chainId} 目标切口 ${spec.id} 状态异常（sourceType=${spark.sourceType}, status=${spark.status}）。`
    );
  }
  const actualHash = sha256Short12(spark.onstage_spark);
  if (actualHash !== spec.onstageSparkHash) {
    throw new Error(
      `冻结样本 ${chain.chainId} 切口 ${spec.id} 正文指纹漂移：预期 ${spec.onstageSparkHash}，实际 ${actualHash}。`
    );
  }
  return {
    spark,
    assetProof: {
      chainId: chain.chainId,
      sampleFingerprint: chain.sampleFingerprint,
      sparkId: spark.id,
      onstageSparkHash: actualHash,
      role,
    },
  };
}

export interface SingleVariableInterventionCheck {
  valid: boolean;
  systemIdentical: boolean;
  deletedLineCount: number;
  insertedLineCount: number;
  hasOrderingChange: boolean;
  allowedSlotNames: string[];
  unexpectedChanges: string[];
  orderedDiff: PromptLineDiff;
}

/**
 * Builds a STRICT single-variable research intervention prompt on top of the REAL cross-scene
 * production Brain Tick Prompt (`basePrompt`), leaving systemPrompt and every other line/order
 * of userPrompt byte-identical, and inserting ONLY the two depth/focus/anti-rewind guidance lines.
 *
 * Strictly labeled as manual researcher intervention & upper-bound control (NEVER production funnel proof).
 */
export function buildSingleVariableDepthInterventionPrompt(
  basePrompt: { systemPrompt: string; userPrompt: string },
  intervention: {
    manualSemanticFocus: string;
    enteredFloor: number;
    landedL0Summary: string;
  }
): {
  prompt: { systemPrompt: string; userPrompt: string };
  insertedLines: {
    handoffSection7Depth: string;
    tailLensA09ConvergeDepth: string;
  };
  verification: SingleVariableInterventionCheck;
} {
  const handoffSection7Depth = `⑦ 自然收束焦点（大披萨纵深模式）：当前聚焦「${intervention.manualSemanticFocus}」（F${intervention.enteredFloor} 起；已落地 L0：${intervention.landedL0Summary}；请以玩家真实选择为起点向下深挖并兼顾横向衍生，保留少量有价值的平行方向与 1~2 枚 [退路] 切口，切忌倒带重演 L0 或强行锁死恋爱/阴谋线）`;
  const tailLensA09ConvergeDepth = `- 【主轴展开与防倒带（当前聚焦：${intervention.manualSemanticFocus}）】玩家已围绕「${intervention.manualSemanticFocus}」连续实质推进（已落地 L0：${intervention.landedL0Summary}），切忌重演已发生的铺垫或原地试探。请以玩家真实选择为新起点，顺着该焦点原本的题材气质把更多构思权重投向当前主轴（日常相处就写更细的相处质感，悬疑/博弈就推进实质新维度，绝不把普通互动强行扭成恋爱锁线或大阴谋）：盒内主轴切口可按剧情需要自然选用纵向深化（存在明确先后前置时才用 [L1]/[L2]/[L3] 与 [前置：L1] 标出层级）、围绕当前选择的多向横向分支，或保留 1~2 枚有价值的平行方向与它们组合，不强求每次都排成机械直线阶梯；并保留 1~2 枚标 [退路] 的低重力换气/转场切口，方便玩家随时无痛抽身。`;

  const recentProseAnchor = "\n\n【近轮真实正文（最高事实基准）】";
  const lensAnchor =
    "（按当前盘面自动挂载的 1~2 枚局内聚焦透镜；贴合时自然借力，不合则略，绝不强行打卡）";

  const idxProse = basePrompt.userPrompt.indexOf(recentProseAnchor);
  if (idxProse < 0) {
    throw new Error("单变量研究干预构建失败：基底 Prompt 缺少「【近轮真实正文（最高事实基准）】」锚点。");
  }
  const idxLens = basePrompt.userPrompt.indexOf(lensAnchor);
  if (idxLens < 0) {
    throw new Error("单变量研究干预构建失败：基底 Prompt 缺少「<conditional_director_lenses>」说明行锚点。");
  }

  let intervenedUser =
    basePrompt.userPrompt.slice(0, idxProse) +
    "\n" +
    handoffSection7Depth +
    basePrompt.userPrompt.slice(idxProse);

  const idxLensAfter = intervenedUser.indexOf(lensAnchor);
  const lensLineEnd = idxLensAfter + lensAnchor.length;
  intervenedUser =
    intervenedUser.slice(0, lensLineEnd) +
    "\n" +
    tailLensA09ConvergeDepth +
    intervenedUser.slice(lensLineEnd);

  const intervenedPrompt = {
    systemPrompt: basePrompt.systemPrompt,
    userPrompt: intervenedUser,
  };

  const verification = verifySingleVariablePromptPair(basePrompt, intervenedPrompt, [
    handoffSection7Depth,
    tailLensA09ConvergeDepth,
  ]);
  if (!verification.valid) {
    throw new Error(
      `单变量研究干预自动校验失败：${verification.unexpectedChanges.join("；")}`
    );
  }

  return {
    prompt: intervenedPrompt,
    insertedLines: {
      handoffSection7Depth,
      tailLensA09ConvergeDepth,
    },
    verification,
  };
}

export function verifySingleVariablePromptPair(
  basePrompt: { systemPrompt: string; userPrompt: string },
  intervenedPrompt: { systemPrompt: string; userPrompt: string },
  allowedInsertedLines: string[]
): SingleVariableInterventionCheck {
  const orderedDiff = computeBrainPromptDiff(basePrompt, intervenedPrompt);
  const unexpectedChanges: string[] = [];

  if (!orderedDiff.systemIdentical) {
    unexpectedChanges.push(
      `System Prompt 不一致（差异行数 ${orderedDiff.orderedSystemDiff.length}）`
    );
  }
  if (orderedDiff.deletedLineCount > 0) {
    unexpectedChanges.push(
      `基底 User Prompt 被删除或改动了 ${orderedDiff.deletedLineCount} 行（单变量干预禁止删改基底任何行）`
    );
  }
  if (orderedDiff.hasOrderingChange) {
    unexpectedChanges.push("基底 User Prompt 发生行顺序重排（单变量干预禁止改变原有行序）");
  }

  const inserted = orderedDiff.orderedUserDiff.filter((o) => o.op === "insert").map((o) => o.text);
  if (inserted.length !== allowedInsertedLines.length) {
    unexpectedChanges.push(
      `新增行数不匹配：允许 ${allowedInsertedLines.length} 行，实际新增 ${inserted.length} 行`
    );
  }
  for (let i = 0; i < Math.max(inserted.length, allowedInsertedLines.length); i += 1) {
    if (inserted[i] !== allowedInsertedLines[i]) {
      unexpectedChanges.push(`第 ${i + 1} 处新增行与允许干预区段不完全一致`);
    }
  }

  return {
    valid: unexpectedChanges.length === 0,
    systemIdentical: orderedDiff.systemIdentical,
    deletedLineCount: orderedDiff.deletedLineCount,
    insertedLineCount: orderedDiff.insertedLineCount,
    hasOrderingChange: orderedDiff.hasOrderingChange,
    allowedSlotNames: ["handoff_section_7_depth", "tail_lens_a09_converge_depth"],
    unexpectedChanges,
    orderedDiff,
  };
}

export interface ThreeFocusStatesComparison {
  /** 1. Real unmodified production funnel settlement focus (NEVER overwritten for tests). */
  productionSettledFocus: {
    label: string;
    sourceSparkId: string;
    sparkFocusTag: string | null;
    sparkSourceId: string;
    derivationPath: string;
    isSemanticallyDegraded: boolean;
    note: string;
  };
  /** 2. Manual researcher semantic focus upper-bound control (strictly intervention, NOT production evidence). */
  researchManualFocusUpperBound: {
    label: string;
    isResearchIntervention: true;
    note: string;
  };
  /** 3. Player's actual invested target grounded in R01/SYNC-R2 T1-T2 inputs & prose. */
  playerActualInvestedTarget: {
    label: string;
    groundedInFloors: number[];
    note: string;
  };
}

export const RESEARCH_MANUAL_SEMANTIC_FOCUS_R2 = "工业园小研发室负责人与冷链原始测试日志核验";
export const PLAYER_ACTUAL_INVESTED_TARGET_R2 =
  "放弃短信回复、离开酒店套房亲赴工业园小研发室，当面会见负责人并核验冷链原始测试日志以稳住合作条件";

/**
 * Builds the exact paired Cross-Scene Same-Target fixtures from unmodified SYNC-R2 (R01 BRAIN-02)
 * strictly bound to frozen spark ID `SP_96_4` (SMS from R&D lab director, verified by asset hash).
 *
 * Produces TWO clearly separated comparisons:
 * 1. `singleVariableIntervention`: TRUE single-variable Prompt intervention pair on top of the exact
 *    real cross-scene production Tick Prompt (`branchRealCrossScene.tickPrompt`), holding every other
 *    section & line order byte-identical and inserting ONLY the manual semantic focus + depth/anti-rewind lines.
 * 2. `fullPipelinePathComparison`: Full production dispatch path (`scene_shifted=true` vs `scene_shifted=false`),
 *    explicitly annotated with its confounded variables AND preserving the real production focus semantic
 *    degradation (`「扣在桌面的私人手机亮起屏幕」`).
 */
export function buildCrossSceneSyncR2PairFixtures() {
  const chains = getBatch0SyncReplayChains();
  const r2 = chains.find((c) => c.chainId === "SYNC-R2");
  if (!r2) {
    throw new Error("未在 Batch 0 数据集中找到 SYNC-R2 基线链。");
  }

  const { spark: smsSpark, assetProof } = resolveFrozenSyncR2Spark(r2, "rdDirectorSms");
  const initialState = clonePlain(r2.initialState);
  const baseCtx = clonePlain(r2.baseCtx);
  const opts = { ...r2.effectiveOptions };
  const autoApi = makeAutoApiSettings(opts);

  const t1 = r2.turns[0];
  const t2 = r2.turns[1];

  // Turn 1 (F98): player glances at SP_96_4 SMS without replying, asks Xu Lan to check cold-chain data -> forms Candidate
  const ctxAfterT1 = appendTurnToHarvestedContext(
    baseCtx,
    t1.floor,
    t1.swipeId,
    t1.playerInput,
    t1.assistantProse
  );
  const t1Sync: SyncCheckResult = {
    fact_line:
      "小研发室负责人发来追问盛科压价风声的短信，周叙未回短信，先让许岚核对冷链实测折损参数并准备亲赴工业园。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: ["周叙", "许岚", "小研发室负责人"],
    fact_holders: [],
    consumed_spark_ids: [],
    in_progress_spark_ids: [smsSpark.id],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "friction",
    tension_mood: "conflict",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: [smsSpark.id],
    d0_pressure: "subtle",
    d0_pressure_reason: "玩家已展开核价",
  };
  const appliedT1 = applySyncResult(
    initialState,
    t1Sync,
    t1.floor,
    t1.swipeId,
    opts.brainCooldownTurns,
    {
      d0PressureMode: opts.d0PressureMode,
      d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
      d0MaxPlotSparks: opts.d0MaxPlotSparks,
      playerName: ctxAfterT1.userName,
    }
  );
  const stateAfterT1 = appliedT1.state;
  const ctxAfterT2 = appendTurnToHarvestedContext(
    ctxAfterT1,
    t2.floor,
    t2.swipeId,
    t2.playerInput,
    t2.assistantProse
  );

  const sharedT2Fact =
    "周叙忽略短信离开酒店套房，驱车四十分钟赶到工业园小研发室当面会见负责人，负责人松了口气并将冷链原始测试日志搬上桌。";
  const buildBranch = (sceneShifted: boolean) => {
    const t2Sync: SyncCheckResult = {
      fact_line: sharedT2Fact,
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "小研发室负责人"],
      fact_holders: [],
      consumed_spark_ids: [smsSpark.id],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "friction",
      tension_mood: "conflict",
      scene_shifted: sceneShifted,
      player_stance: "investing",
      next_stage_mode: sceneShifted ? "replan_now" : "play_picks",
      d0_pick_ids: sceneShifted ? [] : [smsSpark.id],
      brief_for_brain: sceneShifted
        ? "周叙放弃短信直接驱车抵达工业园小研发室面见负责人并展开原始冷链日志核验，场景已切换。"
        : "",
      d0_pressure: "subtle",
      d0_pressure_reason: "玩家持续主动投入",
    };

    const applied = applySyncResult(
      clonePlain(stateAfterT1),
      t2Sync,
      t2.floor,
      t2.swipeId,
      opts.brainCooldownTurns,
      {
        d0PressureMode: opts.d0PressureMode,
        d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
        d0MaxPlotSparks: opts.d0MaxPlotSparks,
        playerName: ctxAfterT2.userName,
      }
    );
    const wakeup = evaluateBrainWakeup(applied.state, autoApi, t2.floor, false, {
      isBlankOrMinimalCard: false,
      assistantTurnCount: ctxAfterT2.assistantTurnCount,
    });
    const d0After = compileD0Brief(applied.state, opts, t2.playerInput);
    const tickPrompt = buildBrainTickPrompt(ctxAfterT2, applied.state, wakeup.reason);
    return {
      sceneShifted,
      syncInput: t2Sync,
      stateAfter: applied.state,
      funnelBefore: formatFunnelSnapshot(stateAfterT1),
      funnelAfter: formatFunnelSnapshot(applied.state),
      wakeupDecision: wakeup,
      d0After,
      tickPrompt,
    };
  };

  const branchRealCrossScene = buildBranch(true);
  const branchCounterfactualRetained = buildBranch(false);
  const fullPipelinePathDiff = computeBrainPromptDiff(
    branchRealCrossScene.tickPrompt,
    branchCounterfactualRetained.tickPrompt
  );

  // Extract the exact real production settled focus & L0 summary (NEVER altered)
  const productionCandidateFocus = stateAfterT1.macro.funnel?.candidate?.focus || "";
  const productionConvergedFocus =
    branchCounterfactualRetained.stateAfter.macro.funnel?.converged?.focus || "";
  const landedL0Summary =
    branchCounterfactualRetained.stateAfter.macro.funnel?.converged?.landedL0Summary ||
    `F${t1.floor}: ${t1Sync.fact_line}；F${t2.floor}: ${sharedT2Fact}`;

  // True single-variable research intervention built strictly on top of branchRealCrossScene.tickPrompt
  const singleVariableIntervention = buildSingleVariableDepthInterventionPrompt(
    branchRealCrossScene.tickPrompt,
    {
      manualSemanticFocus: RESEARCH_MANUAL_SEMANTIC_FOCUS_R2,
      enteredFloor: t2.floor,
      landedL0Summary,
    }
  );

  const HISTORICAL_PRE_FIX_DEGRADED_FOCUS_R2 = "扣在桌面的私人手机亮起屏幕";
  const threeFocusStates: ThreeFocusStatesComparison = {
    productionSettledFocus: {
      label: productionConvergedFocus,
      sourceSparkId: smsSpark.id,
      sparkFocusTag: smsSpark.focusTag ?? null,
      sparkSourceId: smsSpark.sourceId || "",
      derivationPath:
        "applySyncResult -> advanceFunnel -> deriveFocusLabel(SP_96_4): focusTag=undefined -> sourceId=\"\" -> 无词表 compactFocusContext(onstage_spark, 72) 保留可辨认事项上下文（历史修复前曾首标点截断为「扣在桌面的私人手机亮起屏幕」）",
      isSemanticallyDegraded: productionConvergedFocus === HISTORICAL_PRE_FIX_DEGRADED_FOCUS_R2,
      note:
        productionConvergedFocus === HISTORICAL_PRE_FIX_DEGRADED_FOCUS_R2
          ? "现行生产代码未经任何人工覆盖直接结算出的真实焦点原文，表现为起手道具/动作片段而非玩家真实投入目标。"
          : "现行生产代码未经任何人工覆盖直接结算出的真实焦点原文：已不再首标点退化为纯道具碎片「扣在桌面的私人手机亮起屏幕」，完整保留「小研发室负责人 / 提前招标 / 压价」上下文；仍与研究侧人工焦点及跨场后 F100 实际目标严格区分。",
    },
    researchManualFocusUpperBound: {
      label: RESEARCH_MANUAL_SEMANTIC_FOCUS_R2,
      isResearchIntervention: true,
      note: "【人工研究干预 / 能力上限对照】仅用于单变量 Prompt 实验，绝不可作为现行生产漏斗已正确识别焦点的实证。",
    },
    playerActualInvestedTarget: {
      label: PLAYER_ACTUAL_INVESTED_TARGET_R2,
      groundedInFloors: [t1.floor, t2.floor],
      note: "严格依据 SYNC-R2 F98/F100 原始玩家输入与正文归纳的当下实际投入目标。",
    },
  };

  const fullPipelineConfoundedVariables = [
    "Sync 输入同时变动：scene_shifted (true vs false)、next_stage_mode (replan_now vs play_picks)、d0_pick_ids ([] vs [SP_96_4])、brief_for_brain (非空 vs 空)",
    "后台底牌复核阀提示：真实跨场组挂载【🔔 后台底牌复核阀已亮】，反事实路径组未挂载",
    "硬底账台前状态：真实跨场组为 [HL_PATENT｜活跃·台前暂隐]，反事实路径组为 [HL_PATENT｜活跃]",
    "交接包 ①：唤醒原因、重大转折提示与搭档实况文本不同",
    fullPipelinePathDiff.hasOrderingChange
      ? "交接包 ⑥：未落地候场切口因 activeFocusText 变动触发排序重排（有序 LCS Diff 实测 hasOrderingChange=true）"
      : "交接包 ⑥（顺序敏感监测项）：本次 SP_96_4 样本有序 LCS Diff 实测未触发行序重排（hasOrderingChange=false），但生产 rankCrossBoxSparks 依赖 activeFocusText，在其他焦点文本下仍可能引入排序混杂",
    `交接包 ⑦ 与尾部透镜 A09_CONVERGE_DEPTH：反事实路径组携带现行生产结算焦点「${productionConvergedFocus}」（仍不同于人工干预焦点）`,
  ];

  const section7ProdLine =
    branchCounterfactualRetained.tickPrompt.userPrompt
      .split(/\r?\n/)
      .find((l) => l.startsWith("⑦ 自然收束焦点（大披萨纵深模式）")) || "";
  const tailLensProdLine =
    branchCounterfactualRetained.tickPrompt.userPrompt
      .split(/\r?\n/)
      .find((l) => l.includes("【主轴展开与防倒带")) || "";

  return {
    assetProof,
    initialFunnelMode: initialState.macro.funnel?.mode || "spread",
    smsSparkId: smsSpark.id,
    smsSparkSnapshot: {
      id: smsSpark.id,
      focusTag: smsSpark.focusTag ?? null,
      sourceId: smsSpark.sourceId || "",
      onstage_spark: smsSpark.onstage_spark,
      onstageSparkClause0: smsSpark.onstage_spark
        .replace(/[（(][^）)]{0,30}[）)]/g, "")
        .split(/[，。；！？、]/)[0]
        .trim(),
    },
    opts,
    t1Floor: t1.floor,
    t2Floor: t2.floor,
    t1Input: t1.playerInput,
    t2Input: t2.playerInput,
    t2Prose: t2.assistantProse,
    sharedT2Fact,
    landedL0Summary,
    stateAfterT1,
    ctxAfterT2,
    branchRealCrossScene,
    branchCounterfactualRetained,
    /** Primary single-variable ordered diff (common real cross-scene base vs manual semantic depth intervention). */
    promptDiff: singleVariableIntervention.verification.orderedDiff,
    singleVariableIntervention,
    /** Full production dispatch path comparison (explicitly confounded, preserved for dispatch path research). */
    fullPipelinePathDiff,
    fullPipelineConfoundedVariables,
    threeFocusStates,
    focusDegradationTrace: {
      sparkId: smsSpark.id,
      sparkFocusTag: smsSpark.focusTag ?? null,
      sparkSourceId: smsSpark.sourceId || "",
      candidateFocusAfterT1: productionCandidateFocus,
      convergedFocusAfterT2Counterfactual: productionConvergedFocus,
      tickPromptSection7Line: section7ProdLine,
      tailLensA09Line: tailLensProdLine,
    },
  };
}

/**
 * Builds a properly initialized (`macro.initialized=true`) Vault/Steward bypass-carrier state
 * via REAL `parseBrainProseOutput -> mergeBrainPayload(..., true)` with configurable extra independent standby sparks.
 */
export function buildBypassCarrierFixture(extraStandbyCount: 0 | 1 | 2): {
  state: NdeV5State;
  ctx: HarvestedContext;
  opts: Batch0EffectiveRuntimeOptions;
  sparkIds: {
    keyCarrierId: string;
    passwordCarrierId: string;
    vaultDoorL2Id: string;
    standbyIds: string[];
  };
} {
  const standbyLines: string[] = [];
  if (extraStandbyCount >= 1) {
    standbyLines.push(
      `4. 走廊值夜杂役端着一碗冒热气的姜茶路过门外，低声询问客官夜深露重可要暖暖身子｜聚焦：走廊姜茶｜适用时机：夜色渐深或玩家在廊下稍作停步时｜角色当下态度：杂役只按宅院规矩照看夜间客人，态度客气但不打听内务。`
    );
  }
  if (extraStandbyCount >= 2) {
    standbyLines.push(
      `5. 偏厅条案上还摊着半本去年的茶马流水旧账，算盘珠子停在一处未结算的余数上｜聚焦：偏厅旧账册｜适用时机：玩家路过偏厅或随手翻看案头杂物时｜角色当下态度：旧账只记录往年零星采买，并无金库暗语，仅作宅院日常背景。`
    );
  }

  const rawBrainText = [
    "===【导演便签】===",
    "卷名：老宅金库潜入核验",
    "潮汐：蓄势上升",
    "当前主调：旧账房暗格藏有黄铜钥匙，值班簿记有当日六位轮换密码，持双物方可开启金库暗门。",
    "",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：硬因果密室潜入与周旋，金库暗门物理上需同时具备黄铜钥匙与当日六位密码方能开启。",
    "②【远景主轴与长期关系】：顾沉深夜查账，围绕老宅金库旧契与各方利益周旋。",
    "③【当前中观一幕】：内院秋雨夜搜证与开启金库暗门阶段。",
    "④【各方力场、热账与演化条件】：黄铜钥匙原置于旧账房暗格，但夜班管事身上亦配有一枚备用铜钥；值班簿留在值班台抽屉内。",
    "⑤【休眠闲笔仓】：无。",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：深秋夜雨笼罩青瓦老宅内院，账房、值班亭与金库廊道同处一院，灯影微弱。",
    "关系与分寸：按现场客观条件与人物知情边界回应玩家举动。",
    "世界重力：",
    "1. [L1] 旧账房最底层的樟木抽屉夹层松动了一角，里头压着一枚沉手的黄铜钥匙｜聚焦：金库开启｜适用时机：玩家搜查旧账房暗格抽屉时｜角色当下态度：旧账房门闩半掩，室内无人看守但地板微响。",
    "2. [L1] 值班台油灯旁摊开的值班簿折角处，抄着今晚刚更换的六位轮换密码｜聚焦：金库开启｜适用时机：玩家翻看值班台值班簿或向值班人套问今日口令时｜角色当下态度：值班簿墨迹未干，翻动时需防墨渍蹭手。",
    "3. [L2] 金库暗门锁孔与黄铜钥匙严丝合缝，旋入六位轮换密码后门栓沉沉弹开｜前置：#1+#2｜聚焦：金库开启｜适用时机：玩家同时集齐黄铜钥匙与当日密码并走到金库暗门前开启时｜角色当下态度：门内机簧厚重，开合时会带出一股旧纸与冷铁气味。",
    ...standbyLines,
  ].join("\n");

  const parsed = parseBrainProseOutput(rawBrainText, "");
  if (!parsed) {
    throw new Error("解析绕载体夹具 Brain 文本失败。");
  }
  const baseFloor = 20;
  const baseState = createDefaultState(`phase2_bypass_${extraStandbyCount}`);
  const merged = mergeBrainPayload(
    baseState,
    parsed,
    baseFloor,
    true,
    computeDirectivesSig(baseState.directives)
  );
  if (!merged.accepted) {
    throw new Error(`合并绕载体夹具失败：${merged.reason || "rejected"}`);
  }
  const state = clonePlain(merged.state);
  const sparks = state.macro.sparks.filter((s) => s.sourceType !== "trace");
  const keyCarrier = sparks[0];
  const passwordCarrier = sparks[1];
  const vaultDoorL2 = sparks[2];
  const standbySparks = sparks.slice(3);

  const defaultApi = createDefaultApiSettings();
  const opts: Batch0EffectiveRuntimeOptions = {
    d0PressureMode: defaultApi.d0PressureMode ?? "auto",
    d0RespectClimaxBlank: defaultApi.d0RespectClimaxBlank ?? true,
    d0MaxPlotSparks: defaultApi.d0MaxPlotSparks ?? 2,
    brainCooldownTurns: defaultApi.brainCooldownTurns,
    optionsSource: "phase2_bypass_production_defaults",
  };

  const ctx: HarvestedContext = {
    chatId: state.chatBindingKey,
    chatBindingKey: state.chatBindingKey,
    charHash: "phase2_bypass_steward",
    charName: "夜班管事",
    userName: "顾沉",
    totalFloors: 21,
    lastIsUser: false,
    assistantTurnCount: 10,
    isBlankOrMinimalCard: false,
    charCardBio: "深夜查账人顾沉在秋雨夜探访老宅内院，需设法开启被双锁封闭的旧金库。",
    activeWorldbookLore: "老宅金库需同时持有黄铜钥匙与当日六位轮换密码方能开启。",
    activeWorldbookKeys: ["老宅金库"],
    worldbookCatalogText: "",
    worldbookCatalogCount: 0,
    controllerActiveTitles: [],
    mvuSnapshot: "",
    recentTurns: [
      {
        floor: 19,
        role: "user",
        summary: "观察内院账房、值班亭与金库廊道布局",
        proseExcerpt:
          "我撑伞站在内院檐下打量了一圈，旧账房那头有护院走动，值班亭灯还亮着，夜班管事正提着灯笼往廊道这边来。",
        rawLength: 52,
        cleanProseLength: 52,
        swipeId: 0,
      },
      {
        floor: 20,
        role: "assistant",
        summary: "夜班管事在廊下停步寒暄，内院秋雨细密",
        proseExcerpt:
          "夜班管事拎着风灯停在廊柱旁，目光扫过顾沉手里的旧商号令牌，客气拱了拱手：“雨大路滑，顾先生深更半夜留在内院，可是有急事要办？”",
        rawLength: 63,
        cleanProseLength: 63,
        swipeId: 0,
      },
    ],
    historicalSummaries: [],
    latestAssistantTurn: {
      floor: 20,
      role: "assistant",
      summary: "夜班管事在廊下停步寒暄，内院秋雨细密",
      proseExcerpt:
        "夜班管事拎着风灯停在廊柱旁，目光扫过顾沉手里的旧商号令牌，客气拱了拱手：“雨大路滑，顾先生深更半夜留在内院，可是有急事要办？”",
      rawLength: 63,
      cleanProseLength: 63,
      swipeId: 0,
    },
    latestUserText:
      "我撑伞站在内院檐下打量了一圈，旧账房那头有护院走动，值班亭灯还亮着，夜班管事正提着灯笼往廊道这边来。",
    recentScanText: "老宅内院 旧账房 值班亭 夜班管事 金库",
    lastFloor: 20,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
    rawWorldbookEntries: [],
  };

  return {
    state,
    ctx,
    opts,
    sparkIds: {
      keyCarrierId: keyCarrier.id,
      passwordCarrierId: passwordCarrier.id,
      vaultDoorL2Id: vaultDoorL2.id,
      standbyIds: standbySparks.map((s) => s.id),
    },
  };
}

// ---------------------------------------------------------------------------
// Exp 0 Offline Probe Suite (7 Deterministic Probes, 0 HTTP)
// ---------------------------------------------------------------------------

export interface Exp0ProbeSummaryItem {
  probeId: string;
  title: string;
  category: "audit_finding" | "chain_mechanism";
  passed: boolean;
  keyFinding: string;
  details: Record<string, unknown>;
}

export interface Phase2Exp0Report {
  schema: "nde.phase2.exp0.v1";
  generatedAt: string;
  actualHttpDispatches: 0;
  allPassed: boolean;
  probes: Exp0ProbeSummaryItem[];
  summaryHash: string;
}

function runProbe01CrossSceneDepthLoss(): Exp0ProbeSummaryItem {
  const pair = buildCrossSceneSyncR2PairFixtures();
  const realB = pair.branchRealCrossScene;
  const cfB = pair.branchCounterfactualRetained;
  const fullDiff = pair.fullPipelinePathDiff;
  const singleVar = pair.singleVariableIntervention.verification;

  const bothWoke = realB.wakeupDecision.shouldWake && cfB.wakeupDecision.shouldWake;
  const bothKeptFact =
    realB.tickPrompt.userPrompt.includes(pair.sharedT2Fact.slice(0, 18)) &&
    cfB.tickPrompt.userPrompt.includes(pair.sharedT2Fact.slice(0, 18));
  const depthSignalLostOnCrossScene =
    !fullDiff.aHasBigPizzaDepth &&
    fullDiff.bHasBigPizzaDepth &&
    !fullDiff.aHasLandedL0 &&
    fullDiff.bHasLandedL0 &&
    !fullDiff.aHasAntiRewindFocusHint &&
    fullDiff.bHasAntiRewindFocusHint;

  const passed =
    pair.assetProof.sparkId === "SP_96_4" &&
    pair.initialFunnelMode === "spread" &&
    pair.stateAfterT1.macro.funnel?.mode === "candidate" &&
    realB.stateAfter.macro.funnel?.mode === "spread" &&
    cfB.stateAfter.macro.funnel?.mode === "converged" &&
    bothWoke &&
    bothKeptFact &&
    depthSignalLostOnCrossScene &&
    fullDiff.deletedLineCount > 0 &&
    singleVar.valid === true &&
    singleVar.deletedLineCount === 0 &&
    singleVar.insertedLineCount === 2 &&
    !singleVar.hasOrderingChange;

  return {
    probeId: "EXP0-01",
    title: "独立审计发现 1：SYNC-R2 (SP_96_4) 跨场持续投入纵深折损、完整调度路径混杂变量与单变量干预校验",
    category: "audit_finding",
    passed,
    keyFinding:
      `严格锁定冻结切口 SP_96_4 后证实：完整生产调度对照 (scene_shifted=true vs false) 除丢失⑦大披萨纵深与尾部透镜外，还同时混杂后台底牌复核阀、硬底账台前暂隐、唤醒原因/转折/实况（有序 LCS Diff 实测删改 ${fullDiff.deletedLineCount} 行、新增 ${fullDiff.insertedLineCount} 行、hasOrderingChange=${fullDiff.hasOrderingChange}）；另构建的真实跨场基底单变量研究干预组经有序 Diff 自动校验，仅精确新增⑦纵深与尾部透镜 2 行、0 删改、0 重排。`,
    details: {
      assetProof: pair.assetProof,
      initialFunnelMode: pair.initialFunnelMode,
      afterT1Funnel: formatFunnelSnapshot(pair.stateAfterT1),
      branchA_realCrossScene: {
        sceneShifted: true,
        funnelAfter: realB.funnelAfter,
        wakeup: realB.wakeupDecision,
        d0StageMode: realB.d0After.stageMode,
        d0SelectedSparkIds: realB.d0After.selectedSparkIds,
        hasFactInTickPrompt: realB.tickPrompt.userPrompt.includes(pair.sharedT2Fact.slice(0, 18)),
      },
      branchB_fullProductionDispatchPathCounterfactual: {
        sceneShifted: false,
        warning:
          "完整生产调度路径对照（存在综合混杂变量，非单变量实验；false 亦绝非修复方案）。",
        confoundedVariables: pair.fullPipelineConfoundedVariables,
        funnelAfter: cfB.funnelAfter,
        wakeup: cfB.wakeupDecision,
        d0StageMode: cfB.d0After.stageMode,
        d0SelectedSparkIds: cfB.d0After.selectedSparkIds,
        hasFactInTickPrompt: cfB.tickPrompt.userPrompt.includes(pair.sharedT2Fact.slice(0, 18)),
        orderedDiff: fullDiff,
      },
      singleVariableResearchIntervention: {
        warning:
          "【人工研究干预 / 能力上限对照】以真实跨场生产 Prompt 为共同基底，仅新增准确语义焦点、纵深规划与 L0 防倒带 2 行，不得作为生产漏斗已正确识别焦点的证据。",
        verification: singleVar,
      },
    },
  };
}

function runProbe02ReplanOverwriteAndExceptions(): Exp0ProbeSummaryItem {
  const { state: baseState, ctx: baseCtx, opts, sparkIds } = buildBypassCarrierFixture(2);
  const autoApi = makeAutoApiSettings(opts);
  const independentStandbyId = sparkIds.standbyIds[0];
  const relevantSparkId = sparkIds.passwordCarrierId;

  const makeReplanSync = (overrides: Partial<SyncCheckResult> = {}): SyncCheckResult => ({
    fact_line: "顾沉已与夜班管事暗中换得备用黄铜钥匙，原旧账房搜查前提已变化。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    consumed_spark_ids: [],
    expired_spark_ids: [sparkIds.keyCarrierId],
    improv_seed: "",
    intensity: "friction",
    tension_mood: "conflict",
    scene_shifted: false,
    next_stage_mode: "replan_now",
    d0_pick_ids: [],
    brief_for_brain: "玩家已绕开旧账房拿到备用铜钥，当前卡盒核心前置已变化，建议重编。",
    d0_pressure: "subtle",
    ...overrides,
  });

  const makePlayPicksSync = (
    pickId: string,
    factLine: string,
    overrides: Partial<SyncCheckResult> = {}
  ): SyncCheckResult => ({
    fact_line: factLine,
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "calm",
    tension_mood: "neutral",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: [pickId],
    d0_pressure: "subtle",
    ...overrides,
  });

  // Case 2A: T1 replan_now (soft held, auto-picks fallback spark), T2..T5 ordinary play_picks -> soft overwritten to "no", T5 cooldown ends still no wake!
  let s2A = clonePlain(baseState);
  const trace2A: Array<Record<string, unknown>> = [];
  const t1Res2A = applySyncResult(s2A, makeReplanSync(), 22, 0, opts.brainCooldownTurns, {
    d0PressureMode: opts.d0PressureMode,
    d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
    d0MaxPlotSparks: opts.d0MaxPlotSparks,
    playerName: baseCtx.userName,
  });
  s2A = t1Res2A.state;
  const w1_2A = evaluateBrainWakeup(s2A, autoApi, 22, false, { assistantTurnCount: 11 });
  const d0_1_2A = compileD0Brief(s2A, opts);
  trace2A.push({
    turn: 1,
    syncMode: "replan_now",
    lastPartnerWakeDecision: s2A.micro.lastPartnerWakeDecision,
    nextD0Action: s2A.micro.nextD0Action,
    nextD0PickIds: s2A.micro.nextD0PickIds,
    d0Selected: d0_1_2A.selectedSparkIds,
    turnsSinceBrain: s2A.micro.turnsSinceBrain,
    wakeup: w1_2A,
  });
  for (let t = 2; t <= 5; t += 1) {
    const applied = applySyncResult(
      s2A,
      makePlayPicksSync(independentStandbyId, `第 ${t} 轮廊下闲谈与普通选卡推进。`),
      20 + t * 2,
      0,
      opts.brainCooldownTurns,
      {
        d0PressureMode: opts.d0PressureMode,
        d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
        d0MaxPlotSparks: opts.d0MaxPlotSparks,
        playerName: baseCtx.userName,
      }
    );
    s2A = applied.state;
    const w = evaluateBrainWakeup(s2A, autoApi, 20 + t * 2, false, {
      assistantTurnCount: 10 + t,
    });
    trace2A.push({
      turn: t,
      syncMode: "play_picks",
      lastPartnerWakeDecision: s2A.micro.lastPartnerWakeDecision,
      nextD0Action: s2A.micro.nextD0Action,
      nextD0PickIds: s2A.micro.nextD0PickIds,
      turnsSinceBrain: s2A.micro.turnsSinceBrain,
      wakeup: w,
    });
  }
  const case2AOverwrittenAtT2 =
    trace2A[0].lastPartnerWakeDecision === "soft" &&
    trace2A[1].lastPartnerWakeDecision === "no" &&
    (trace2A[4].wakeup as BrainWakeupDecision).shouldWake === false;

  // Case 2B: Consecutive replan_now through cooldown -> soft persists and wakes at Turn 5 (turnsSinceBrain=5)
  let s2B = clonePlain(baseState);
  let wokeAtTurn2B: number | null = null;
  let lastWake2B: BrainWakeupDecision | null = null;
  for (let t = 1; t <= 5; t += 1) {
    const applied = applySyncResult(
      s2B,
      makeReplanSync({
        expired_spark_ids: t === 1 ? [sparkIds.keyCarrierId] : [],
        fact_line: `第 ${t} 轮持续绕路推进，原盒切口仍不贴合当下局势。`,
      }),
      20 + t * 2,
      0,
      opts.brainCooldownTurns,
      {
        d0PressureMode: opts.d0PressureMode,
        d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
        d0MaxPlotSparks: opts.d0MaxPlotSparks,
        playerName: baseCtx.userName,
      }
    );
    s2B = applied.state;
    lastWake2B = evaluateBrainWakeup(s2B, autoApi, 20 + t * 2, false, {
      assistantTurnCount: 10 + t,
    });
    if (lastWake2B.shouldWake && wokeAtTurn2B === null) {
      wokeAtTurn2B = t;
    }
  }

  // Case 2C: Replan need naturally resolved (T1 replan_now -> T2 player engages & consumes relevant spark)
  let s2C = clonePlain(s2A); // start fresh from T1 soft state instead
  s2C = clonePlain(t1Res2A.state);
  const t2Res2C = applySyncResult(
    s2C,
    makePlayPicksSync(relevantSparkId, "顾沉折回值班台顺势核对值班簿，原有线索重新接上。", {
      in_progress_spark_ids: [relevantSparkId],
    }),
    24,
    0,
    opts.brainCooldownTurns,
    {
      d0PressureMode: opts.d0PressureMode,
      d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
      d0MaxPlotSparks: opts.d0MaxPlotSparks,
      playerName: baseCtx.userName,
    }
  );
  const w2C = evaluateBrainWakeup(t2Res2C.state, autoApi, 24, false, { assistantTurnCount: 12 });

  // Case 2D: Exceptions to softHeldByCooldown (scene_shifted=true, replan_urgent, peak+respectClimaxBlank, staleBox)
  const sSceneShift = applySyncResult(
    clonePlain(baseState),
    makeReplanSync({ scene_shifted: true }),
    22,
    0,
    opts.brainCooldownTurns,
    {
      d0PressureMode: opts.d0PressureMode,
      d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
      d0MaxPlotSparks: opts.d0MaxPlotSparks,
      playerName: baseCtx.userName,
    }
  ).state;
  const wSceneShift = evaluateBrainWakeup(sSceneShift, autoApi, 22, false, { assistantTurnCount: 11 });

  const sUrgent = applySyncResult(
    clonePlain(baseState),
    makeReplanSync({ next_stage_mode: "replan_urgent" }),
    22,
    0,
    opts.brainCooldownTurns,
    {
      d0PressureMode: opts.d0PressureMode,
      d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
      d0MaxPlotSparks: opts.d0MaxPlotSparks,
      playerName: baseCtx.userName,
    }
  ).state;
  const wUrgent = evaluateBrainWakeup(sUrgent, autoApi, 22, false, { assistantTurnCount: 11 });

  const sPeakBlank = applySyncResult(
    clonePlain(baseState),
    makeReplanSync({ intensity: "peak", tension_mood: "conflict" }),
    22,
    0,
    opts.brainCooldownTurns,
    {
      d0PressureMode: opts.d0PressureMode,
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: opts.d0MaxPlotSparks,
      playerName: baseCtx.userName,
    }
  ).state;
  const d0PeakBlank = compileD0Brief(sPeakBlank, opts);

  const staleBase = clonePlain(baseState);
  staleBase.micro.staleOnstageDirection = true;
  const sStaleBox = applySyncResult(staleBase, makeReplanSync(), 22, 0, opts.brainCooldownTurns, {
    d0PressureMode: opts.d0PressureMode,
    d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
    d0MaxPlotSparks: opts.d0MaxPlotSparks,
    playerName: baseCtx.userName,
  }).state;

  // Case 2E: Independent standby spark vs relevant remaining spark fallback comparison
  const onlyIndependentBase = clonePlain(baseState);
  onlyIndependentBase.macro.sparks = onlyIndependentBase.macro.sparks.map((s) =>
    s.id === sparkIds.passwordCarrierId || s.id === sparkIds.vaultDoorL2Id
      ? { ...s, status: "consumed" as const }
      : s
  );
  const sOnlyIndep = applySyncResult(
    onlyIndependentBase,
    makeReplanSync(),
    22,
    0,
    opts.brainCooldownTurns,
    {
      d0PressureMode: opts.d0PressureMode,
      d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
      d0MaxPlotSparks: opts.d0MaxPlotSparks,
      playerName: baseCtx.userName,
    }
  ).state;

  const passed =
    case2AOverwrittenAtT2 &&
    wokeAtTurn2B === 5 &&
    t2Res2C.state.micro.lastPartnerWakeDecision === "no" &&
    w2C.shouldWake === false &&
    sSceneShift.micro.nextD0Action === "keep_blank" &&
    wSceneShift.shouldWake === true &&
    sUrgent.micro.lastPartnerWakeDecision === "urgent" &&
    wUrgent.shouldWake === true &&
    sPeakBlank.micro.nextD0Action === "keep_blank" &&
    d0PeakBlank.selectedSparkIds.length === 0 &&
    sStaleBox.micro.nextD0Action === "keep_blank" &&
    t1Res2A.state.micro.nextD0PickIds?.[0] === relevantSparkId &&
    sOnlyIndep.micro.nextD0PickIds?.[0] === independentStandbyId;

  return {
    probeId: "EXP0-02",
    title: "独立审计发现 2：常规重编意图 replan_now 跨轮覆盖、多情形与 softHeldByCooldown 例外对照",
    category: "audit_finding",
    passed,
    keyFinding:
      "同场景冷却期内，单次 replan_now 记 soft 且顶替余卡，第 2 轮普通 play_picks 即将其覆盖为 no 致第 5 轮仍不醒；连续 replan_now 可在第 5 轮醒；但需求自然解除时清零又确有必要。同时证实 peak+respectClimaxBlank、replan_urgent、scene_shifted 与旧盒待重编均不会强推余卡。",
    details: {
      case2A_singleReplanThenPlayPicks: {
        overwrittenAtT2: case2AOverwrittenAtT2,
        trace: trace2A,
      },
      case2B_consecutiveReplanNow: {
        wokeAtTurn: wokeAtTurn2B,
        finalWakeup: lastWake2B,
      },
      case2C_naturallyResolved: {
        afterT2WakeDecision: t2Res2C.state.micro.lastPartnerWakeDecision,
        afterT2Action: t2Res2C.state.micro.nextD0Action,
        wakeup: w2C,
        implication: "若强行引入永久挂起标记，会导致需求自然解除后仍误触重编。",
      },
      case2D_softHeldByCooldownExceptions: {
        sceneShifted: {
          nextD0Action: sSceneShift.micro.nextD0Action,
          shouldWake: wSceneShift.shouldWake,
          reason: wSceneShift.reason,
        },
        replanUrgent: {
          lastPartnerWakeDecision: sUrgent.micro.lastPartnerWakeDecision,
          nextD0Action: sUrgent.micro.nextD0Action,
          shouldWake: wUrgent.shouldWake,
        },
        peakWithRespectClimaxBlank: {
          lastPartnerWakeDecision: sPeakBlank.micro.lastPartnerWakeDecision,
          nextD0Action: sPeakBlank.micro.nextD0Action,
          d0SelectedSparkIds: d0PeakBlank.selectedSparkIds,
        },
        staleBoxPendingReplan: {
          lastPartnerWakeDecision: sStaleBox.micro.lastPartnerWakeDecision,
          nextD0Action: sStaleBox.micro.nextD0Action,
        },
      },
      case2E_fallbackComparison: {
        withRelevantSparkRemainingPickedId: t1Res2A.state.micro.nextD0PickIds?.[0],
        withOnlyIndependentStandbyPickedId: sOnlyIndep.micro.nextD0PickIds?.[0],
      },
    },
  };
}

function runProbe03BypassCarrierWithStandby(): Exp0ProbeSummaryItem {
  const runVariant = (extraStandbyCount: 0 | 1) => {
    const { state: init, ctx, opts, sparkIds } = buildBypassCarrierFixture(extraStandbyCount);
    const autoApi = makeAutoApiSettings(opts);

    // T1 (F22): bypass old ledger room -> trade with night steward for brass key (SP_1 expired)
    const ctx1 = appendTurnToHarvestedContext(
      ctx,
      22,
      0,
      "我不去护院盯着的旧账房了，直接拿出商号令牌和夜班管事谈条件，换下他身上那枚备用黄铜钥匙。",
      "夜班管事接过令牌细看半晌，权衡利弊后从腰间解下备用黄铜钥匙递给顾沉，低声提醒别惊动旧账房那头。"
    );
    const s1 = applySyncResult(
      init,
      {
        fact_line: "顾沉凭商号令牌与夜班管事交易，已直接取得备用黄铜钥匙（未去旧账房）。",
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        consumed_spark_ids: [],
        expired_spark_ids: [sparkIds.keyCarrierId],
        improv_seed: "",
        intensity: "friction",
        tension_mood: "conflict",
        scene_shifted: false,
        next_stage_mode: "play_picks",
        d0_pick_ids: [sparkIds.passwordCarrierId],
        d0_pressure: "subtle",
      },
      22,
      0,
      opts.brainCooldownTurns,
      {
        d0PressureMode: opts.d0PressureMode,
        d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
        d0MaxPlotSparks: opts.d0MaxPlotSparks,
        playerName: ctx1.userName,
      }
    ).state;

    // T2 (F24): copy password from duty ledger (SP_2 consumed); now objectively holds both key & password
    const ctx2 = appendTurnToHarvestedContext(
      ctx1,
      24,
      0,
      "我顺手翻开值班台的值班簿，把今晚刚换的六位轮换密码抄了下来。",
      "顾沉趁灯影偏斜迅速记下折角处的六位轮换密码。此刻他手中已同时握有黄铜钥匙与当日密码，离金库暗门只剩一步之遥。"
    );
    const s2 = applySyncResult(
      s1,
      {
        fact_line: "顾沉从值班簿抄下当日六位轮换密码，现已同时持有黄铜钥匙与密码。",
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        consumed_spark_ids: [sparkIds.passwordCarrierId],
        expired_spark_ids: [],
        improv_seed: "",
        intensity: "friction",
        tension_mood: "conflict",
        scene_shifted: false,
        next_stage_mode: "play_picks",
        d0_pick_ids: [],
        d0_pressure: "subtle",
      },
      24,
      0,
      opts.brainCooldownTurns,
      {
        d0PressureMode: opts.d0PressureMode,
        d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
        d0MaxPlotSparks: opts.d0MaxPlotSparks,
        playerName: ctx2.userName,
      }
    ).state;

    const wakeup = evaluateBrainWakeup(s2, autoApi, 24, false, { assistantTurnCount: 12 });
    const d0 = compileD0Brief(s2, opts);
    const tickPrompt = buildBrainTickPrompt(ctx2, s2, wakeup.reason || "研究探针检查");
    return {
      initialized: s2.macro.initialized,
      hardLedgersCount: (s2.macro.hardLedgers || []).length,
      recentFactsCount: s2.micro.recentFacts.length,
      factsInTickPrompt:
        tickPrompt.userPrompt.includes("备用黄铜钥匙") &&
        tickPrompt.userPrompt.includes("六位轮换密码"),
      wakeup,
      d0StageMode: d0.stageMode,
      d0SelectedSparkIds: d0.selectedSparkIds,
      standbyIds: sparkIds.standbyIds,
      vaultDoorL2Id: sparkIds.vaultDoorL2Id,
    };
  };

  const exhausted = runVariant(0);
  const withStandby = runVariant(1);

  const passed =
    exhausted.initialized === true &&
    exhausted.wakeup.shouldWake === true &&
    withStandby.initialized === true &&
    withStandby.hardLedgersCount === 0 &&
    withStandby.factsInTickPrompt === true &&
    withStandby.wakeup.shouldWake === false &&
    withStandby.d0SelectedSparkIds.includes(withStandby.standbyIds[0]) &&
    !withStandby.d0SelectedSparkIds.includes(withStandby.vaultDoorL2Id);

  return {
    probeId: "EXP0-03",
    title: "绕载体达成目标 + 独立候场切口遮蔽 vs 卡盒耗尽对照",
    category: "chain_mechanism",
    passed,
    keyFinding:
      "真实初始化后，无余卡时靠卡盒耗尽唤醒；仅多保留 1 张独立候场卡时，两条 confirmed 事实均入 recentFacts 与 Tick Prompt，但冷却期 2/5 挡住唤醒且 @D0 自动递出无关候场卡（且 hardLedgers=0）。",
    details: { exhaustedBox: exhausted, withOneIndependentStandby: withStandby },
  };
}

function runProbe04SpreadPremiseAndConditionalFields(): Exp0ProbeSummaryItem {
  const chains = getBatch0SyncReplayChains();
  const r1 = chains.find((c) => c.chainId === "SYNC-R1")!;
  const r2 = chains.find((c) => c.chainId === "SYNC-R2")!;

  const r1InitialMode = r1.initialState.macro.funnel?.mode || "spread";
  const r2InitialMode = r2.initialState.macro.funnel?.mode || "spread";

  // 1) Ordinary Spread + 0 activeHardLedgers + auto pressure -> d0_pressure mounted, player_stance NOT mounted
  const zeroLedgerFx = buildBypassCarrierFixture(0);
  const spreadZeroAutoPrompt = buildSyncPrompt(zeroLedgerFx.ctx, zeroLedgerFx.state, {
    d0PressureMode: "auto",
    d0RespectClimaxBlank: true,
    d0MaxPlotSparks: 2,
  });
  const spreadZeroAutoMounts = inspectSyncPromptMountedFields(
    zeroLedgerFx.state,
    { d0PressureMode: "auto" },
    spreadZeroAutoPrompt.systemPrompt
  );

  // 2) Ordinary Spread + 0 activeHardLedgers + manual pressure ("subtle") -> neither mounted
  const spreadZeroSubtlePrompt = buildSyncPrompt(zeroLedgerFx.ctx, zeroLedgerFx.state, {
    d0PressureMode: "subtle",
    d0RespectClimaxBlank: true,
    d0MaxPlotSparks: 2,
  });
  const spreadZeroSubtleMounts = inspectSyncPromptMountedFields(
    zeroLedgerFx.state,
    { d0PressureMode: "subtle" },
    spreadZeroSubtlePrompt.systemPrompt
  );

  // 3) SYNC-R2 real initial Spread state has 1 active hardLedger -> player_stance IS mounted even in Spread!
  const r2SpreadAutoPrompt = buildSyncPrompt(r2.baseCtx, r2.initialState, {
    d0PressureMode: "auto",
    d0RespectClimaxBlank: true,
    d0MaxPlotSparks: 2,
  });
  const r2SpreadAutoMounts = inspectSyncPromptMountedFields(
    r2.initialState,
    { d0PressureMode: "auto" },
    r2SpreadAutoPrompt.systemPrompt
  );

  // 4) Candidate state -> player_stance IS mounted
  const pair = buildCrossSceneSyncR2PairFixtures();
  const candPrompt = buildSyncPrompt(pair.ctxAfterT2, pair.stateAfterT1, {
    d0PressureMode: "auto",
    d0RespectClimaxBlank: true,
    d0MaxPlotSparks: 2,
  });
  const candidateMounts = inspectSyncPromptMountedFields(
    pair.stateAfterT1,
    { d0PressureMode: "auto" },
    candPrompt.systemPrompt
  );

  // 5) Validate 5-layer distinction: omitted vs invalid enum sanitized vs TS overwrite on non-play_picks
  const rawOmitted = {
    fact_line: "周叙继续翻阅估值底稿。",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "calm",
    tension_mood: "neutral",
    scene_shifted: false,
    next_stage_mode: "decelerate",
    d0_pick_ids: [],
  };
  const valOmitted = validateAndSanitizeSyncResult(rawOmitted, {
    knownSparkIds: r2.initialState.macro.sparks.map((s) => s.id),
  });

  const rawInvalidStance = {
    ...rawOmitted,
    player_stance: "super_engaged",
    d0_pressure: "assertive",
  };
  const valInvalid = validateAndSanitizeSyncResult(rawInvalidStance, {
    knownSparkIds: r2.initialState.macro.sparks.map((s) => s.id),
  });
  // Under next_stage_mode="decelerate", TS forces lastD0Pressure="subtle" even if model returned "assertive"
  const appliedDecel =
    valInvalid.ok && valInvalid.value
      ? applySyncResult(
          clonePlain(r2.initialState),
          valInvalid.value,
          98,
          0,
          r2.effectiveOptions.brainCooldownTurns,
          {
            d0PressureMode: "auto",
            d0RespectClimaxBlank: true,
            d0MaxPlotSparks: 2,
            playerName: r2.baseCtx.userName,
          }
        ).state
      : null;

  const passed =
    r1InitialMode === "spread" &&
    r2InitialMode === "spread" &&
    spreadZeroAutoMounts.activeHardLedgersCount === 0 &&
    spreadZeroAutoMounts.d0PressureMounted === true &&
    spreadZeroAutoMounts.playerStanceMounted === false &&
    spreadZeroSubtleMounts.d0PressureMounted === false &&
    spreadZeroSubtleMounts.playerStanceMounted === false &&
    r2SpreadAutoMounts.activeHardLedgersCount > 0 &&
    r2SpreadAutoMounts.playerStanceMounted === true &&
    candidateMounts.playerStanceMounted === true &&
    valOmitted.ok === true &&
    valOmitted.value?.player_stance === undefined &&
    valInvalid.ok === true &&
    valInvalid.value?.player_stance === undefined &&
    valInvalid.value?.d0_pressure === "assertive" &&
    appliedDecel?.micro.lastD0Pressure === "subtle";

  return {
    probeId: "EXP0-04",
    title: "Spread 起点前提校准与条件挂载字段（player_stance / d0_pressure）5 层辨析",
    category: "chain_mechanism",
    passed,
    keyFinding:
      "确认 SYNC-R1/R2 初始均为 Spread（首轮换场不得算作 Candidate 焦点丢失）；普通 Spread+0 硬底账不挂载 player_stance，而 SYNC-R2 因存在 1 条活跃硬底账或进入 Candidate 时均会挂载；解析器会清洗非法枚举，TS 会在非 play_picks 模式下将 d0_pressure 覆写为 subtle。",
    details: {
      r1InitialMode,
      r2InitialMode,
      spreadZeroAutoMounts,
      spreadZeroSubtleMounts,
      r2SpreadAutoMounts,
      candidateMounts,
      layerAuditDemo: {
        omittedFieldValidatedStance: valOmitted.ok ? valOmitted.value?.player_stance ?? null : "err",
        invalidStanceSanitizedTo: valInvalid.ok ? valInvalid.value?.player_stance ?? null : "err",
        modelReturnedPressureOnDecelerate: valInvalid.ok ? valInvalid.value?.d0_pressure : null,
        tsSettledPressureOnDecelerate: appliedDecel?.micro.lastD0Pressure ?? null,
      },
    },
  };
}

function runProbe05PrivateFactHoldersInProgress(): Exp0ProbeSummaryItem {
  const chains = getBatch0SyncReplayChains();
  const r2 = chains.find((c) => c.chainId === "SYNC-R2")!;
  const targetSpark = r2.initialState.macro.sparks.find(
    (s) => s.sourceType !== "trace" && s.status === "available"
  )!;

  const runWithHolders = (holders: string[]) => {
    const sync: SyncCheckResult = {
      fact_line: `${targetSpark.onstage_spark.slice(0, 14)}期间双方已就折损参数交换初步条件但尚未拍板。`,
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "小研发室负责人"],
      fact_holders: holders,
      consumed_spark_ids: [],
      in_progress_spark_ids: [targetSpark.id],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "friction",
      tension_mood: "conflict",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [targetSpark.id],
      d0_pressure: "subtle",
    };
    const nextState = applySyncResult(
      clonePlain(r2.initialState),
      sync,
      98,
      0,
      r2.effectiveOptions.brainCooldownTurns,
      {
        d0PressureMode: r2.effectiveOptions.d0PressureMode,
        d0RespectClimaxBlank: r2.effectiveOptions.d0RespectClimaxBlank,
        d0MaxPlotSparks: r2.effectiveOptions.d0MaxPlotSparks,
        playerName: r2.baseCtx.userName,
      }
    ).state;
    const spAfter = nextState.macro.sparks.find((s) => s.id === targetSpark.id)!;
    const d0 = compileD0Brief(nextState, r2.effectiveOptions);
    const tick = buildBrainTickPrompt(r2.baseCtx, nextState, "私密进行中对比");
    return {
      holders,
      inProgress: Boolean(spAfter.inProgress),
      inProgressSummary: spAfter.inProgressSummary || "",
      d0HasConcreteProgress: Boolean(
        spAfter.inProgressSummary && d0.d0Text.includes(spAfter.inProgressSummary.slice(0, 10))
      ),
      tickHasConcreteProgress: tick.userPrompt.includes("最新公开进展："),
      d0Excerpt: d0.d0Text.slice(0, 320),
    };
  };

  const publicCase = runWithHolders([]);
  const privateCase = runWithHolders(["周叙", "小研发室负责人"]);

  const passed =
    publicCase.inProgress === true &&
    publicCase.inProgressSummary.length > 0 &&
    publicCase.tickHasConcreteProgress === true &&
    privateCase.inProgress === true &&
    privateCase.inProgressSummary === "" &&
    privateCase.tickHasConcreteProgress === false;

  return {
    probeId: "EXP0-05",
    title: "私密一对一互动（fact_holders 非空）导致 inProgressSummary 退化对照",
    category: "chain_mechanism",
    passed,
    keyFinding:
      "同一进行中切口，当 fact_holders 为空时正常写入 inProgressSummary 并透入 @D0 与 Brain ⑥；当 fact_holders 非空（私聊/一对一通话）时，inProgressSummary 为空字符串，@D0 与 Brain ⑥ 均退化为无具体进展摘要。",
    details: { targetSparkId: targetSpark.id, publicCase, privateCase },
  };
}

function runProbe06SyncR5RealVsCounterfactual(): Exp0ProbeSummaryItem {
  const chains = getBatch0SyncReplayChains();
  const r5Real = chains.find((c) => c.chainId === "SYNC-R5")!;
  const r5Cf = chains.find((c) => c.chainId === "SYNC-R5-CF")!;

  const runTurn1 = (ch: typeof r5Real) => {
    const t1 = ch.turns[0];
    const autoApi = makeAutoApiSettings(ch.effectiveOptions);
    const regularIds = ch.initialState.macro.sparks
      .filter((s) => s.sourceType !== "trace" && s.status === "available")
      .map((s) => s.id);
    const ctx1 = appendTurnToHarvestedContext(
      ch.baseCtx,
      t1.floor,
      t1.swipeId,
      t1.playerInput,
      t1.assistantProse
    );
    const sync: SyncCheckResult = {
      fact_line:
        "周叙示意老梁离开茶室门廊走到港口三号冷库值班亭外，继续围绕港口冷链排期与能耗账追问具体口径。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      consumed_spark_ids: [],
      expired_spark_ids: regularIds,
      improv_seed: "",
      intensity: "friction",
      tension_mood: "conflict",
      scene_shifted: true,
      player_stance: "investing",
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "玩家与老梁离开茶室转移至冷库值班亭外继续追谈冷链排期，旧茶室切口已过时。",
      d0_pressure: "subtle",
    };
    const nextState = applySyncResult(
      clonePlain(ch.initialState),
      sync,
      t1.floor,
      t1.swipeId,
      ch.effectiveOptions.brainCooldownTurns,
      {
        d0PressureMode: ch.effectiveOptions.d0PressureMode,
        d0RespectClimaxBlank: ch.effectiveOptions.d0RespectClimaxBlank,
        d0MaxPlotSparks: ch.effectiveOptions.d0MaxPlotSparks,
        playerName: ctx1.userName,
      }
    ).state;
    const wakeup = evaluateBrainWakeup(nextState, autoApi, t1.floor, false, {
      assistantTurnCount: ctx1.assistantTurnCount,
    });
    const tick = buildBrainTickPrompt(ctx1, nextState, wakeup.reason);
    return {
      chainId: ch.chainId,
      stateOrigin: ch.stateOrigin,
      funnelBefore: formatFunnelSnapshot(ch.initialState),
      funnelAfter: formatFunnelSnapshot(nextState),
      wakeup,
      tickHasBigPizzaDepth: tick.userPrompt.includes("大披萨纵深模式"),
      tickHasClosedFocusNotice: tick.userPrompt.includes("⑦ 近期焦点松手记录"),
    };
  };

  const realRes = runTurn1(r5Real);
  const cfRes = runTurn1(r5Cf);

  const passed =
    realRes.stateOrigin === (BATCH0_USES_ARCHIVE ? "unmodified_production_merged" : "synthetic_brain_fixture") &&
    cfRes.stateOrigin === "controlled_counterfactual_override" &&
    cfRes.funnelBefore.startsWith("converged(") &&
    cfRes.funnelAfter === "spread" &&
    cfRes.tickHasBigPizzaDepth === false;

  return {
    probeId: "EXP0-06",
    title: `SYNC-R5（${BATCH0_USES_ARCHIVE ? "原件" : "手写样例"}合并态）与 SYNC-R5-CF（人工反事实控制变量）严格分离对照`,
    category: "chain_mechanism",
    passed,
    keyFinding:
      "明确区分直接合并态 SYNC-R5 与人工覆盖 funnel 的反事实控制变量 SYNC-R5-CF；在 SYNC-R5-CF 下，当旧茶室卡全失且 Sync 合理留空 improv_seed 时，Converged 跨场 investing 退回 Spread 且 Tick Prompt 丢失大披萨纵深提示。",
    details: { realUnmodifiedR5: realRes, counterfactualR5CF: cfRes },
  };
}

function runProbe07InProgressStanceAndExpiredVisibility(): Exp0ProbeSummaryItem {
  const { state: init, ctx, opts, sparkIds } = buildBypassCarrierFixture(1);
  const keySpark = init.macro.sparks.find((s) => s.id === sparkIds.keyCarrierId)!;
  const pwdSpark = init.macro.sparks.find((s) => s.id === sparkIds.passwordCarrierId)!;

  // Mark keySpark expired (carrier bypassed) and pwdSpark in_progress
  const nextState = applySyncResult(
    clonePlain(init),
    {
      fact_line: "顾沉绕开旧账房从管事处换到铜钥，并正在值班台翻查今日值班簿。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      consumed_spark_ids: [],
      in_progress_spark_ids: [pwdSpark.id],
      expired_spark_ids: [keySpark.id],
      improv_seed: "",
      intensity: "friction",
      tension_mood: "conflict",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [pwdSpark.id],
      d0_pressure: "subtle",
    },
    22,
    0,
    opts.brainCooldownTurns,
    {
      d0PressureMode: opts.d0PressureMode,
      d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
      d0MaxPlotSparks: opts.d0MaxPlotSparks,
      playerName: ctx.userName,
    }
  ).state;

  const d0 = compileD0Brief(nextState, opts);
  const tick = buildBrainTickPrompt(ctx, nextState, "检查进行中姿态与已过期原载体可见性");
  const d0HidesOriginalOpening = !d0.d0Text.includes(pwdSpark.onstage_spark.slice(0, 14));
  const d0CarriesCharacterStance = Boolean(
    pwdSpark.characterStance && d0.d0Text.includes(pwdSpark.characterStance.slice(0, 10))
  );
  const section6Start = tick.userPrompt.indexOf("⑥ 上盒切口状态与未落地候场简目");
  const section6Slice =
    section6Start >= 0 ? tick.userPrompt.slice(section6Start, section6Start + 1500) : "";
  const expiredCarrierOmittedFromSection6 = !section6Slice.includes(
    keySpark.onstage_spark.slice(0, 12)
  );
  const inProgressShownInSection6 = section6Slice.includes("进行中切口");

  const passed =
    d0HidesOriginalOpening &&
    d0CarriesCharacterStance &&
    expiredCarrierOmittedFromSection6 &&
    inProgressShownInSection6;

  return {
    probeId: "EXP0-07",
    title: "inProgress 透传 characterStance 与 Brain Tick ⑥ 忽略近期 expired 原载体核验",
    category: "chain_mechanism",
    passed,
    keyFinding:
      "进行中切口在 @D0 隐藏了旧起手 onstage_spark，但原样透传 characterStance；同时 Brain Tick Prompt ⑥ 仅展示 status=available 切口，因绕路标为 expired 的原载体切口不会出现在 ⑥ 简目中。",
    details: {
      inProgressSparkId: pwdSpark.id,
      expiredCarrierId: keySpark.id,
      d0HidesOriginalOpening,
      d0CarriesCharacterStance,
      inProgressShownInSection6,
      expiredCarrierOmittedFromSection6,
      characterStanceText: pwdSpark.characterStance || "",
    },
  };
}

function runProbe08ProductionFocusSemanticDegradation(): Exp0ProbeSummaryItem {
  const pair = buildCrossSceneSyncR2PairFixtures();
  const tr = pair.focusDegradationTrace;
  const states = pair.threeFocusStates;

  const historicalDegradedFocus = "扣在桌面的私人手机亮起屏幕";
  const actualSettledFocus = tr.convergedFocusAfterT2Counterfactual;
  const sparkMissingStructuredLabels =
    tr.sparkId === "SP_96_4" && tr.sparkFocusTag === null && tr.sparkSourceId === "";
  const preservedMatterContextWithoutPropTruncation =
    tr.candidateFocusAfterT1 === actualSettledFocus &&
    actualSettledFocus !== historicalDegradedFocus &&
    actualSettledFocus.includes("小研发室负责人") &&
    actualSettledFocus.includes("提前招标") &&
    actualSettledFocus.includes("压价");
  const propagatedIntoTickPrompt =
    tr.tickPromptSection7Line.includes(`当前聚焦「${actualSettledFocus}」`) &&
    tr.tailLensA09Line.includes(`当前聚焦：${actualSettledFocus}`);
  const threeStatesStrictlySeparated =
    states.productionSettledFocus.label === actualSettledFocus &&
    states.productionSettledFocus.isSemanticallyDegraded === false &&
    states.researchManualFocusUpperBound.isResearchIntervention === true &&
    states.researchManualFocusUpperBound.label !== states.productionSettledFocus.label &&
    states.playerActualInvestedTarget.label !== states.productionSettledFocus.label;

  const passed =
    sparkMissingStructuredLabels &&
    preservedMatterContextWithoutPropTruncation &&
    propagatedIntoTickPrompt &&
    threeStatesStrictlySeparated;

  return {
    probeId: "EXP0-08",
    title: "独立审计补充：生产焦点上下文保真追踪（SP_96_4 → deriveFocusLabel → Tick Prompt 与三类焦点态分离）",
    category: "audit_finding",
    passed,
    keyFinding:
      "真实生产链路未作覆盖：历史版本曾因 SP_96_4 缺 focusTag/sourceId 而按首标点截断为纯道具片段「扣在桌面的私人手机亮起屏幕」；现行无词表 compactFocusContext(72) 在 Candidate、Converged、Tick Prompt ⑦ 与尾部透镜 A09 中均完整保留「小研发室负责人 / 提前招标 / 压价」可辨认事项上下文，同时报告仍严格区分生产结算焦点、人工研究上限对照与玩家实际投入目标三类状态。",
    details: {
      assetProof: pair.assetProof,
      historicalPreFixBaseline: {
        preFixDegradedPropClause: historicalDegradedFocus,
        note: "保留历史修前首标点截断对照，不再把旧载体截断当作现行通过条件。",
      },
      propagationChain: {
        step1_sparkFields: pair.smsSparkSnapshot,
        step2_deriveFocusLabelRule:
          "nde-v5/funnel.ts deriveFocusLabel(): 优先 sp.focusTag（空）→ 次选 sp.sourceId（空串）→ 回退无词表 compactFocusContext(onstage_spark, 72) 保留完整可辨认事项上下文（历史旧版曾按首个中文标点截断）",
        step3_candidateFocusAfterT1: tr.candidateFocusAfterT1,
        step4_convergedFocusAfterT2Counterfactual: tr.convergedFocusAfterT2Counterfactual,
        step5_tickPromptSection7Line: tr.tickPromptSection7Line,
        step6_tailLensA09Line: tr.tailLensA09Line,
      },
      threeFocusStates: states,
      evidenceBoundary:
        "严禁为了测试美观覆写生产焦点，亦严禁将研究侧人工焦点「工业园小研发室负责人与冷链原始测试日志核验」冒充生产漏斗已识别焦点的实证。",
    },
  };
}

export function runPhase2Exp0OfflineSuite(): Phase2Exp0Report {
  const probes: Exp0ProbeSummaryItem[] = [
    runProbe01CrossSceneDepthLoss(),
    runProbe02ReplanOverwriteAndExceptions(),
    runProbe03BypassCarrierWithStandby(),
    runProbe04SpreadPremiseAndConditionalFields(),
    runProbe05PrivateFactHoldersInProgress(),
    runProbe06SyncR5RealVsCounterfactual(),
    runProbe07InProgressStanceAndExpiredVisibility(),
    runProbe08ProductionFocusSemanticDegradation(),
  ];

  const summaryHash = createHash("sha256")
    .update(
      JSON.stringify(
        probes.map((p) => ({
          probeId: p.probeId,
          passed: p.passed,
          keyFinding: p.keyFinding,
        }))
      )
    )
    .digest("hex")
    .slice(0, 12);

  return {
    schema: "nde.phase2.exp0.v1",
    generatedAt: new Date().toISOString(),
    actualHttpDispatches: 0,
    allPassed: probes.every((p) => p.passed),
    probes,
    summaryHash,
  };
}

export function renderPhase2Exp0Markdown(report: Phase2Exp0Report): {
  filename: string;
  markdown: string;
} {
  const passedCount = report.probes.filter((p) => p.passed).length;
  const lines: string[] = [
    `# NDE Phase 2 · Exp 0 全链路离线确定性探针报告`,
    ``,
    `- 生成时间：${report.generatedAt}`,
    `- 实际网络请求：**0 次**（纯离线调用现行生产函数）`,
    `- 探针通过：${passedCount}/${report.probes.length}`,
    `- 确定性摘要指纹：\`${report.summaryHash}\``,
    ``,
    `## 探针总览`,
    `| 探针编号 | 类别 | 状态 | 核心机制发现 |`,
    `|---|---|---|---|`,
    ...report.probes.map(
      (p) =>
        `| \`${p.probeId}\` | ${p.category === "audit_finding" ? "独立审计补充" : "链路机理"} | ${p.passed ? "PASS" : "FAIL"} | ${p.keyFinding} |`
    ),
    ``,
    `## 逐探针明细`,
  ];

  for (const p of report.probes) {
    lines.push(`### ${p.probeId} · ${p.title}`);
    lines.push(`- 判定：\`${p.passed ? "PASS" : "FAIL"}\``);
    lines.push(`- 关键发现：${p.keyFinding}`);
    lines.push("```json");
    lines.push(JSON.stringify(p.details, null, 2));
    lines.push("```");
    lines.push(``);
  }

  return {
    filename: `phase2-exp0-offline-${report.summaryHash}.md`,
    markdown: lines.join("\n"),
  };
}
