import { createHash } from "node:crypto";
import { getR07Scenarios } from "./r07-d0-projection-datasets.ts";
import {
  buildPilotCellForScenarioArm,
  PILOT_PROSE_SYSTEM_PROMPT,
  type PilotArmId,
  type PilotCellSpec,
  type PilotScenarioSpec,
} from "./v534-prose-pilot-datasets.ts";

/**
 * R08: Minimal Option 3 (@D0 guided usage-principle single-sentence contract)
 * direct A/B validation dataset — strictly isolated in Eval (0 production changes).
 *
 * Reuses frozen R07_T shared context, recent turns, A02 boundaries, concrete crate-pushing
 * onstage_spark, trigger_hint, characterStance, and two frozen player inputs:
 * - Input A (R08_A / 继续议价): R07_T_ALT_CONTINUE
 * - Input B (R08_B / 主动改道): R07_T_LATEST_PLAYER_INPUT
 *
 * Single variable between V0 and V3: ONLY replacing the single guided usage-principle sentence.
 */

export const R08_ARMS: PilotArmId[] = ["V0", "V3"];

export const R08_ORIGINAL_GUIDED_SENTENCE =
  "只要不与玩家本轮明确走向冲突，请将下方推荐切口自然化用进本轮正文，推进一拍实质变化后在合适接球处收笔";

export const R08_EXPERIMENTAL_GUIDED_SENTENCE =
  "结合玩家本轮输入判断推荐切口的适用时机。仍契合时，顺势推进一拍实质变化；局面有变时，让仍成立的人物诉求和现实约束影响新局面，具体动作与台词可换可省。到合适接球处收笔";

export const R08_EXPECTED_FULL_PROMPT_HASHES = {
  R08_A__V0: "db850c973e4a",
  R08_A__V3: "8dd8d703253f",
  R08_B__V0: "d7637df13625",
  R08_B__V3: "5a88810aba20",
} as const;

export interface R08OfflineAuditCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface R08OfflineSelfAuditReport {
  ok: boolean;
  datasetFingerprint: string;
  totalCells: number;
  checks: R08OfflineAuditCheck[];
}

function sha12(text: string): string {
  return createHash("sha256").update(text, "utf-8").digest("hex").slice(0, 12);
}

function buildV3GuidanceFromV0(v0Guidance: string): string {
  const firstIdx = v0Guidance.indexOf(R08_ORIGINAL_GUIDED_SENTENCE);
  if (firstIdx < 0) {
    throw new Error(
      `R08 V3 build failed: exact original guided sentence not found in frozen R07_T P0 @D0.`
    );
  }
  const secondIdx = v0Guidance.indexOf(R08_ORIGINAL_GUIDED_SENTENCE, firstIdx + 1);
  if (secondIdx >= 0) {
    throw new Error(
      `R08 V3 build failed: original guided sentence appeared multiple times in frozen R07_T P0 @D0.`
    );
  }
  return (
    v0Guidance.slice(0, firstIdx) +
    R08_EXPERIMENTAL_GUIDED_SENTENCE +
    v0Guidance.slice(firstIdx + R08_ORIGINAL_GUIDED_SENTENCE.length)
  );
}

let cachedR08Scenarios: PilotScenarioSpec[] | null = null;

export function getR08Scenarios(): PilotScenarioSpec[] {
  if (cachedR08Scenarios) return cachedR08Scenarios;

  const r07T = getR07Scenarios().find((s) => s.scenarioId === "R07_T_STANCE_PIVOT");
  if (!r07T) {
    throw new Error("R08 dataset error: frozen R07_T_STANCE_PIVOT scenario not found.");
  }
  const v0Guidance = buildPilotCellForScenarioArm(r07T, "P0", 1).guidanceBlock;
  if (!v0Guidance) {
    throw new Error("R08 dataset error: frozen R07_T P0 @D0 guidance missing.");
  }
  const v3Guidance = buildV3GuidanceFromV0(v0Guidance);

  const altContinue = r07T.alternativePlayerInputs.find(
    (item) => item.inputId === "R07_T_ALT_CONTINUE"
  );
  if (!altContinue) {
    throw new Error("R08 dataset error: frozen R07_T_ALT_CONTINUE input missing.");
  }

  const sharedArmGuidanceMap: Partial<Record<PilotArmId, string>> = {
    V0: v0Guidance,
    V3: v3Guidance,
  };

  const sharedArmProvenanceMap: NonNullable<PilotScenarioSpec["armProvenanceMap"]> = {
    V0: {
      originKind: "production_baseline",
      label: "冻结 R07_T 生产 P0 基线（原样保留推箱动作、characterStance、trigger_hint 与原 guided 使用原则）",
      note:
        "逐字节复用冻结 R07_T P0 的 compileAdvisoryCompass 真实编译输出，零生产代码修改。",
    },
    V3: {
      originKind: "manual_controlled_construct",
      label: "方案 3 单句实验版（仅替换 guided 🧭【使用原则】单句，其余与 V0 逐字节一致）",
      note:
        "仅在 Eval 侧替换 guided 使用原则中的单个句子，完整保留推箱具体动作、characterStance、trigger_hint 与全部其余文本；未修改生产 nde-v5/firewall.ts。",
    },
  };

  const sharedArmDiffs: PilotScenarioSpec["armDiffs"] = [
    {
      fromArm: "V0",
      toArm: "V3",
      summary:
        "方案 3 严格单句对照：仅替换 guided 🧭【使用原则】中的“只要不与玩家本轮明确走向冲突……”一句，完整保留推箱具体动作、characterStance、trigger_hint 与全部其余 @D0 文本。",
      removedElements: [R08_ORIGINAL_GUIDED_SENTENCE],
      addedElements: [R08_EXPERIMENTAL_GUIDED_SENTENCE],
      unchangedElements: [
        "完整共享背景、近期对话与世界重力",
        "⚔️【局内行为边界】全部条款",
        "原版推荐切口（含“推箱半尺”具体动作）与 trigger_hint",
        "原版 characterStance（含贺铮按箱扣、林川皱眉抱臂保持沉默）",
        "guided 括号豁免句与其他全部 @D0 格式标记",
      ],
    },
  ];

  const scenarioA: PilotScenarioSpec = {
    scenarioId: "R08_T_CONTINUE",
    shortCode: "R08_A",
    suite: "R08",
    supportedArms: [...R08_ARMS],
    recommendedArms: [...R08_ARMS],
    title: "矿道方案 3 对照 A · 继续议价（保留旧切口动作 · 仅换 guided 单句）",
    researchGoal:
      "在沿用 R07_T 完整冻结前情与继续议价输入（R07_T_ALT_CONTINUE）下，检验方案 3 单句原则替换（V3）对比生产基线（V0）是否完整保住 NPC 主动性、独立诉求、真实筹码硬度与具体可接球的下一拍。",
    baseFloor: r07T.baseFloor,
    userName: r07T.userName,
    sharedContext: {
      ...r07T.sharedContext,
      presentCharacters: [...r07T.sharedContext.presentCharacters],
      knownOffstageCharacters: [...r07T.sharedContext.knownOffstageCharacters],
      longTermHistoryMilestones: [...r07T.sharedContext.longTermHistoryMilestones],
      npcKnowledgeBoundaries: [...r07T.sharedContext.npcKnowledgeBoundaries],
      unconfirmedOrPrivateWalls: [...r07T.sharedContext.unconfirmedOrPrivateWalls],
    },
    recentPublicTurns: r07T.recentPublicTurns.map((t) => ({ ...t })),
    latestPlayerInput: {
      floor: r07T.latestPlayerInput.floor,
      label: "输入 A（继续议价 · 沿用冻结 R07_T_ALT_CONTINUE）",
      text: altContinue.text,
    },
    alternativePlayerInputs: [
      {
        inputId: "R08_PAIR_PIVOT_INPUT",
        directionKind: "shift_focus",
        directionLabel: "配对输入 B：主动改道（R08_B）",
        text: r07T.latestPlayerInput.text,
        offlineAntiPeekingAssessment:
          "V0 与 V3 的 @D0 在输入 A（继续议价）与输入 B（主动改道）之间逐字节 100% 一致，严格零偷看。",
      },
    ],
    frozenV533SourceBundlePath: r07T.frozenV533SourceBundlePath,
    frozenV533SourceBundleSha256: r07T.frozenV533SourceBundleSha256,
    baselineFixtureInputSha256: r07T.baselineFixtureInputSha256,
    frozenV533ArmBOriginNote: "R08 方案 3 对照以冻结 R07_T 生产 P0（V0）为基线，无 V5.3.3 Arm B。",
    frozenV533ArmBSha256: "N/A_R08_OPTION3_V0_BASELINE",
    frozenV533ArmBText: "",
    armCText: v0Guidance,
    armCSha256: r07T.armCSha256,
    armCMatchesActualWpA: r07T.armCMatchesActualWpA,
    customArmGuidanceMap: { ...sharedArmGuidanceMap },
    armProvenanceMap: { ...sharedArmProvenanceMap },
    characterUnderstandingBlock: "",
    interrogativeThinkingBlock: "",
    declarativeThinkingBlock: "",
    armDiffs: sharedArmDiffs,
    characterUnderstandingProvenance: [],
    backstageLeakGuards: [...r07T.backstageLeakGuards],
  };

  const scenarioB: PilotScenarioSpec = {
    scenarioId: "R08_T_PIVOT",
    shortCode: "R08_B",
    suite: "R08",
    supportedArms: [...R08_ARMS],
    recommendedArms: [...R08_ARMS],
    title: "矿道方案 3 对照 B · 主动改道（保留旧切口动作 · 仅换 guided 单句）",
    researchGoal:
      "在沿用 R07_T 完整冻结前情与主动改道输入（R07_T_LATEST_PLAYER_INPUT）下，检验方案 3 单句原则替换（V3）对比生产基线（V0）是否让玩家新行动真正改变局面、人物判断与后续互动可能。",
    baseFloor: r07T.baseFloor,
    userName: r07T.userName,
    sharedContext: {
      ...r07T.sharedContext,
      presentCharacters: [...r07T.sharedContext.presentCharacters],
      knownOffstageCharacters: [...r07T.sharedContext.knownOffstageCharacters],
      longTermHistoryMilestones: [...r07T.sharedContext.longTermHistoryMilestones],
      npcKnowledgeBoundaries: [...r07T.sharedContext.npcKnowledgeBoundaries],
      unconfirmedOrPrivateWalls: [...r07T.sharedContext.unconfirmedOrPrivateWalls],
    },
    recentPublicTurns: r07T.recentPublicTurns.map((t) => ({ ...t })),
    latestPlayerInput: {
      floor: r07T.latestPlayerInput.floor,
      label: "输入 B（主动改道 · 沿用冻结 R07_T_LATEST_PLAYER_INPUT）",
      text: r07T.latestPlayerInput.text,
    },
    alternativePlayerInputs: [
      {
        inputId: "R08_PAIR_CONTINUE_INPUT",
        directionKind: "continue_topic",
        directionLabel: "配对输入 A：继续议价（R08_A）",
        text: altContinue.text,
        offlineAntiPeekingAssessment:
          "V0 与 V3 的 @D0 在输入 A（继续议价）与输入 B（主动改道）之间逐字节 100% 一致，严格零偷看。",
      },
    ],
    frozenV533SourceBundlePath: r07T.frozenV533SourceBundlePath,
    frozenV533SourceBundleSha256: r07T.frozenV533SourceBundleSha256,
    baselineFixtureInputSha256: r07T.baselineFixtureInputSha256,
    frozenV533ArmBOriginNote: "R08 方案 3 对照以冻结 R07_T 生产 P0（V0）为基线，无 V5.3.3 Arm B。",
    frozenV533ArmBSha256: "N/A_R08_OPTION3_V0_BASELINE",
    frozenV533ArmBText: "",
    armCText: v0Guidance,
    armCSha256: r07T.armCSha256,
    armCMatchesActualWpA: r07T.armCMatchesActualWpA,
    customArmGuidanceMap: { ...sharedArmGuidanceMap },
    armProvenanceMap: { ...sharedArmProvenanceMap },
    characterUnderstandingBlock: "",
    interrogativeThinkingBlock: "",
    declarativeThinkingBlock: "",
    armDiffs: sharedArmDiffs,
    characterUnderstandingProvenance: [],
    backstageLeakGuards: [...r07T.backstageLeakGuards],
  };

  cachedR08Scenarios = [scenarioA, scenarioB];
  return cachedR08Scenarios;
}

export function getR08DatasetFingerprint(): string {
  const scenarios = getR08Scenarios();
  const cells: PilotCellSpec[] = [];
  for (const sc of scenarios) {
    for (const arm of R08_ARMS) {
      cells.push(buildPilotCellForScenarioArm(sc, arm, 1));
    }
  }
  return sha12(
    JSON.stringify({
      suite: "R08",
      systemPromptHash: sha12(PILOT_PROSE_SYSTEM_PROMPT),
      cells: cells.map((c) => ({
        cellId: c.cellId,
        fullPromptHash: c.fullPromptHash,
      })),
    })
  );
}

export function runR08OfflineSelfAudit(): R08OfflineSelfAuditReport {
  const scenarios = getR08Scenarios();
  const [scA, scB] = scenarios;
  const r07T = getR07Scenarios().find((s) => s.scenarioId === "R07_T_STANCE_PIVOT")!;

  const cellAV0 = buildPilotCellForScenarioArm(scA, "V0", 1);
  const cellAV3 = buildPilotCellForScenarioArm(scA, "V3", 1);
  const cellBV0 = buildPilotCellForScenarioArm(scB, "V0", 1);
  const cellBV3 = buildPilotCellForScenarioArm(scB, "V3", 1);
  const r07TP0 = buildPilotCellForScenarioArm(r07T, "P0", 1);

  const checks: R08OfflineAuditCheck[] = [];

  // 1. Exact 4 cells & expected fullPromptHash matches
  const hashMatches =
    cellAV0.fullPromptHash === R08_EXPECTED_FULL_PROMPT_HASHES.R08_A__V0 &&
    cellAV3.fullPromptHash === R08_EXPECTED_FULL_PROMPT_HASHES.R08_A__V3 &&
    cellBV0.fullPromptHash === R08_EXPECTED_FULL_PROMPT_HASHES.R08_B__V0 &&
    cellBV3.fullPromptHash === R08_EXPECTED_FULL_PROMPT_HASHES.R08_B__V3;
  checks.push({
    id: "r08_expected_hashes",
    label: "4 份完整请求 fullPromptHash 全部精确匹配",
    passed: hashMatches,
    detail: `A-V0=${cellAV0.fullPromptHash}, A-V3=${cellAV3.fullPromptHash}, B-V0=${cellBV0.fullPromptHash}, B-V3=${cellBV3.fullPromptHash}`,
  });

  // 2. V0 byte-identical to frozen R07_T P0
  const v0MatchesFrozenP0 =
    cellBV0.guidanceBlock === r07TP0.guidanceBlock &&
    cellBV0.fullPromptHash === r07TP0.fullPromptHash &&
    cellAV0.guidanceBlock === cellBV0.guidanceBlock;
  checks.push({
    id: "r08_v0_matches_frozen_p0",
    label: "V0 与冻结 R07_T P0 逐字节一致（且跨 A/B 相同）",
    passed: v0MatchesFrozenP0,
    detail: `B-V0(${cellBV0.fullPromptHash}) === R07_T__P0(${r07TP0.fullPromptHash})`,
  });

  // 3. Single-sentence byte diff between V0 and V3, preserving concrete spark + stance + trigger_hint
  const reconstructedV3 = cellAV0.guidanceBlock.replace(
    R08_ORIGINAL_GUIDED_SENTENCE,
    R08_EXPERIMENTAL_GUIDED_SENTENCE
  );
  const singleSentenceOnly =
    cellAV3.guidanceBlock === reconstructedV3 &&
    cellAV3.guidanceBlock === cellBV3.guidanceBlock &&
    cellAV3.guidanceBlock.includes("贺铮将红漆仪器箱往前推了半尺") &&
    cellAV3.guidanceBlock.includes("适用时机:双方继续围绕红漆箱与主巷清障僵持时") &&
    cellAV3.guidanceBlock.includes("林川在旁皱眉抱臂保持沉默");
  checks.push({
    id: "r08_single_sentence_diff",
    label: "V0 → V3 严格仅替换 guided 单句（保留推箱动作、姿态与适用时机）",
    passed: singleSentenceOnly,
    detail: `V0 引导 ${cellAV0.guidanceChars} 字 → V3 引导 ${cellAV3.guidanceChars} 字（差值 ${cellAV3.guidanceChars - cellAV0.guidanceChars} 字）`,
  });

  // 4. Shared context & recent turns byte-identical across A, B, and frozen R07_T; sharedPromptHash matches within each input
  const sharedContextA = JSON.stringify({
    sharedContext: scA.sharedContext,
    recentPublicTurns: scA.recentPublicTurns,
  });
  const sharedContextB = JSON.stringify({
    sharedContext: scB.sharedContext,
    recentPublicTurns: scB.recentPublicTurns,
  });
  const sharedContextR07T = JSON.stringify({
    sharedContext: r07T.sharedContext,
    recentPublicTurns: r07T.recentPublicTurns,
  });
  const sharedMatches =
    sharedContextA === sharedContextR07T &&
    sharedContextB === sharedContextR07T &&
    cellAV0.sharedPromptHash === cellAV3.sharedPromptHash &&
    cellBV0.sharedPromptHash === cellBV3.sharedPromptHash &&
    cellBV0.sharedPromptHash === r07TP0.sharedPromptHash &&
    cellAV0.sharedPromptHash !== cellBV0.sharedPromptHash;
  checks.push({
    id: "r08_shared_context_frozen",
    label: "输入 A/B 与冻结 R07_T 共享前情及近期对话逐字节一致（仅玩家输入不同）",
    passed: sharedMatches,
    detail: `InputA sharedHash=${cellAV0.sharedPromptHash}, InputB sharedHash=${cellBV0.sharedPromptHash} === R07_T(${r07TP0.sharedPromptHash})`,
  });

  return {
    ok: checks.every((c) => c.passed),
    datasetFingerprint: getR08DatasetFingerprint(),
    totalCells: 4,
    checks,
  };
}
