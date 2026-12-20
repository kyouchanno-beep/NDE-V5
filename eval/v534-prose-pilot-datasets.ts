import { createHash } from "node:crypto";
import { BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT } from "./batch0-datasets.ts";
import {
  FROZEN_V533_BUNDLE_REL_PATH,
  FROZEN_V533_BUNDLE_SHA256,
} from "./v534-pilot-baselines.ts";

export type PilotArmId =
  | "A"
  | "B"
  | "C"
  | "D"
  | "E_q"
  | "E_s"
  | "F"
  | "P0"
  | "P0_no_stance"
  | "P1"
  | "P2"
  | "P3"
  | "V0"
  | "V3";
export type PilotSuiteId = "R05" | "R06" | "R07" | "R08";
export type PilotScenarioId =
  | "PILOT_S1_DAILY"
  | "PILOT_S2_PIVOT"
  | "R06_S1A_BEFORE"
  | "R06_S1B_AFTER"
  | "R06_S2_INTIMACY"
  | "R06_S3_CAUSAL_GROUP"
  | "R06_S4_LONG_CONTEXT"
  | "R07_Q1_QUIET_REST"
  | "R07_Q2_ACTIVE_ALBUM"
  | "R07_M_MULTI_GAME"
  | "R07_T_STANCE_PIVOT"
  | "R07_G_GROWTH_DAILY"
  | "R08_T_CONTINUE"
  | "R08_T_PIVOT";
export type PilotShortCode =
  | "S1"
  | "S2"
  | "R06_S1A"
  | "R06_S1B"
  | "R06_S2"
  | "R06_S3"
  | "R06_S4"
  | "R07_Q1"
  | "R07_Q2"
  | "R07_M"
  | "R07_T"
  | "R07_G"
  | "R08_A"
  | "R08_B";
export type PilotPackId =
  | "pilot_all_14"
  | "pilot_s1_7"
  | "pilot_s2_7"
  | "r06_slice_a_18"
  | "r06_slice_b_16"
  | "r06_slice_c_12"
  | "r07_all_21"
  | "r07_q_pair_8"
  | "r07_m_4"
  | "r07_t_5"
  | "r07_g_4"
  | "r08_option3_4"
  | "custom";

/** Frozen R05 7-arm order (preserved verbatim for R05 fingerprints and legacy tests). */
export const PILOT_ARM_ORDER: PilotArmId[] = ["A", "B", "C", "D", "E_q", "E_s", "F"];
/** R07 @D0 projection-style arm order. */
export const R07_ARM_ORDER: PilotArmId[] = ["P0", "P0_no_stance", "P1", "P2", "P3"];
/** R08 Option 3 (@D0 guided single-sentence contract) arm order. */
export const R08_ARM_ORDER: PilotArmId[] = ["V0", "V3"];
/** Full canonical arm order across R05 + R06 + R07 + R08. */
export const ALL_PROSE_EVAL_ARM_ORDER: PilotArmId[] = [
  ...PILOT_ARM_ORDER,
  ...R07_ARM_ORDER,
  ...R08_ARM_ORDER,
];

export const PILOT_ARM_LABELS: Record<PilotArmId, string> = {
  A: "Arm A · 无 NDE 基线（仅共享设定+历史+正文主预设）",
  B: "Arm B · 真实冻结 V5.3.3 生产引擎 @D0（NDE-V5.3.3.json 实跑）",
  C: "Arm C · 当前 WP-A 生产引擎 @D0（同输入实跑）",
  D: "Arm D · C + 可溯源归纳式人物理解（含明确未知边界·无偷看）",
  E_q: "Arm E_q · C + 开放提问式视角参照（允许现状与非套路·无偷看）",
  E_s: "Arm E_s · C + 语义与开放度等价陈述式视角参照（无偷看）",
  F: "Arm F · C + 人物理解 + 开放提问式视角参照",
  P0: "Arm P0 · 生产基线（compileAdvisoryCompass 原生实际输出）",
  P0_no_stance: "Arm P0_no_stance · 单变量消融（仅移除 characterStance，其余与 P0 逐字节一致）",
  P1: "Arm P1 · 较完整人物理解（沿用 R06-D 风格：公开立场、习惯、个人追求与边界 · manual_controlled_construct）",
  P2: "Arm P2 · 必要因果与边界提纯（公开认知、实质关系权限变化、利益依赖与客观限制 · manual_controlled_construct）",
  P3: "Arm P3 · 开放式人物理解（保留非显而易见的人物变化、主动性、偏好、公开追求与顾虑，不指定动作台词或反应菜单 · manual_controlled_construct）",
  V0: "Arm V0 · 原版生产 P0（完整保留推箱具体动作、characterStance、trigger_hint 与原版 guided 使用原则）",
  V3: "Arm V3 · 方案 3 单句实验版（仅替换 guided 🧭【使用原则】单句，完整保留推箱动作、characterStance 与 trigger_hint）",
};

export interface PilotCharacterUnderstandingProvenance {
  itemId: string;
  /** Backstage audit label for the inductive dimension (NEVER sent to Prose). */
  dimension: string;
  /** Epistemic tier of the statement (confirmed pattern vs tentative inference vs explicit unknown). */
  epistemicTier: "confirmed_fact_or_pattern" | "reasonable_inference" | "explicit_unknown";
  /** Summary of the inductive claim included in Arm D/F. */
  claimSummary: string;
  /** Exact historical floors / events supporting this induction (backstage only). */
  supportingEvidence: string;
  /** Why this adds semantic delta beyond merely recapping the latest 3-4 turns (backstage only). */
  semanticDeltaOverRecentTurns: string;
  /** Explicit verification that the claim relies strictly on pre-turn state before the latest player input. */
  preTurnTimeLagCheck: string;
}

export interface PilotArmDiffRecord {
  fromArm: PilotArmId;
  toArm: PilotArmId;
  summary: string;
  removedElements: string[];
  addedElements: string[];
  unchangedElements: string[];
}

export interface PilotAlternativePlayerInput {
  inputId: string;
  directionKind: "continue_topic" | "shift_focus" | "refuse_or_exit" | "creative_unexpected";
  directionLabel: string;
  text: string;
  /** Offline audit note verifying C/D/E_q/E_s/F remain valid without peeking or pre-scripting under this input. */
  offlineAntiPeekingAssessment: string;
}

export interface PilotSharedPublicContext {
  neutralSceneTitle: string;
  neutralGenre: string;
  playerRole: string;
  presentCharacters: string[];
  knownOffstageCharacters: string[];
  publicWorldAndCardSetup: string;
  longTermHistoryMilestones: string[];
  npcKnowledgeBoundaries: string[];
  /** Factual knowledge walls only (no directorial bans or test-answer hints). */
  unconfirmedOrPrivateWalls: string[];
}

export interface PilotScenarioContextStats {
  rawDialogueTurns: number;
  rawMessageCount?: number;
  dialogueExchangeCount?: number;
  rawDialogueChars: number;
  sharedPromptChars: number;
  estimatedPromptTokens: number;
  contextWindowOccupancy: {
    window32kPct: number;
    window128kPct: number;
    window200kPct: number;
    window1mPct: number;
  };
  scaleHonestyNote?: string;
  attentionCompetitionNote: string;
}

export interface PilotScenarioSpec {
  scenarioId: PilotScenarioId;
  shortCode: PilotShortCode;
  suite?: PilotSuiteId;
  /** Arms genuinely supported by this scenario (R06 excludes fabricated Arm B). Defaults to all 7 arms for R05. */
  supportedArms?: PilotArmId[];
  /** Recommended core arms for quick selection in UI. */
  recommendedArms?: PilotArmId[];
  /** When true, renders recentPublicTurns as raw multi-turn dialogue history without artificial milestone cheat sheets. */
  rawLongHistoryMode?: boolean;
  /** Optional long-context char/token/window-occupancy stats for audit display. */
  contextStats?: PilotScenarioContextStats;
  title: string;
  researchGoal: string;
  baseFloor: number;
  userName: string;
  sharedContext: PilotSharedPublicContext;
  recentPublicTurns: Array<{ floor: number; role: "user" | "assistant"; text: string }>;
  latestPlayerInput: {
    floor: number;
    label: string;
    text: string;
  };
  /** 4 offline alternative player inputs used to verify zero peeking / zero pre-scripting across branches. */
  alternativePlayerInputs: PilotAlternativePlayerInput[];
  /** Verbatim output produced by executing NDE-V5.3.3.json applySyncResult + compileAdvisoryCompass (empty on R06). */
  frozenV533ArmBText: string;
  /** Independent hardcoded SHA-256 constant (NOT dynamically computed from frozenV533ArmBText). */
  frozenV533ArmBSha256: string;
  frozenV533SourceBundlePath: string;
  frozenV533SourceBundleSha256: string;
  baselineFixtureInputSha256: string;
  frozenV533ArmBOriginNote: string;
  /** Verbatim output produced by executing current WP-A applySyncResult + compileAdvisoryCompass on identical input. */
  armCText: string;
  /** Independent hardcoded SHA-256 constant for Arm C. */
  armCSha256: string;
  /** True because Arm C is byte-for-byte identical to current WP-A engine output on the same fixture. */
  armCMatchesActualWpA: boolean;
  /** Inductive character understanding block appended in Arm D and Arm F. */
  characterUnderstandingBlock: string;
  /** Backstage verifiable provenance notes (strictly excluded from prose prompts; included in full report only). */
  characterUnderstandingProvenance: PilotCharacterUnderstandingProvenance[];
  /** Open-ended interrogative perspective block (Arm E_q and Arm F). */
  interrogativeThinkingBlock: string;
  /** Semantically & openness-equivalent declarative perspective block (Arm E_s). */
  declarativeThinkingBlock: string;
  /** Optional explicit per-arm @D0 guidance map (used by R07 P0 / P0_no_stance / P1 / P2 / P3). */
  customArmGuidanceMap?: Partial<Record<PilotArmId, string>>;
  /** Optional explicit provenance metadata per arm (e.g. production_baseline vs manual_controlled_construct). */
  armProvenanceMap?: Partial<
    Record<
      PilotArmId,
      {
        originKind: "production_baseline" | "production_ablation" | "manual_controlled_construct";
        label: string;
        note: string;
      }
    >
  >;
  /** Optional R07 study metadata for scenario-aware blind rubrics and preflight audit. */
  r07Metadata?: {
    scenarioGroup: "Q1" | "Q2" | "M" | "T" | "G";
    applicableRubricDimensions: string[];
    notApplicableRubricDimensions: string[];
    sharedManualUnderstandingGroupId?: string;
    dynamicProductionDeltaNote?: string;
    ablationRemovedElement?: string;
  };
  /** Explicit structured diff records for B->C (or A->C on R06) and C->D/E_q/E_s/F or P0->P1/P2/P3. */
  armDiffs: PilotArmDiffRecord[];
  /** Forbidden backstage/meta strings that must never leak into prose prompts or blind review packets. */
  backstageLeakGuards: string[];
}

export interface PilotCellSpec {
  cellId: string;
  baseCellId?: string;
  sampleIndex?: number;
  scenarioId: PilotScenarioId;
  shortCode: PilotShortCode;
  suite?: PilotSuiteId;
  scenarioTitle: string;
  neutralSceneTitle: string;
  arm: PilotArmId;
  armLabel: string;
  systemPrompt: string;
  userPrompt: string;
  guidanceBlock: string;
  guidanceChars: number;
  sharedPromptHash: string;
  fullPromptHash: string;
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf-8").digest("hex");
}

function sha12(text: string): string {
  return sha256Hex(text).slice(0, 12);
}

/**
 * Shared real-RP prose system prompt reused verbatim from Batch 0 (zero artificial word-count caps,
 * zero request for prose model to emit thinking logs or meta-analysis).
 */
export const PILOT_PROSE_SYSTEM_PROMPT = BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT;

function formatSharedPublicContextBlock(ctx: PilotSharedPublicContext): string {
  const lines: string[] = [
    `【场景与角色公开设定】`,
    `- 场景：${ctx.neutralSceneTitle}（${ctx.neutralGenre}）`,
    `- 玩家身份：${ctx.playerRole}`,
    `- 当前实际在场人物：${ctx.presentCharacters.join("、")}`,
    `- 已知但在场外人物：${ctx.knownOffstageCharacters.join("、")}`,
    `- 背景与当下环境：${ctx.publicWorldAndCardSetup}`,
  ];
  if (ctx.longTermHistoryMilestones.length > 0) {
    lines.push(
      `- 此前长期相处与公开经历摘要：`,
      ...ctx.longTermHistoryMilestones.map((item) => `  · ${item}`)
    );
  }
  if (ctx.npcKnowledgeBoundaries.length > 0) {
    lines.push(
      `- 各方公开知情边界：`,
      ...ctx.npcKnowledgeBoundaries.map((item) => `  · ${item}`)
    );
  }
  if (ctx.unconfirmedOrPrivateWalls.length > 0) {
    lines.push(`- 尚未公开或未确认的信息范围：`);
    for (const wall of ctx.unconfirmedOrPrivateWalls) {
      lines.push(`  · ${wall}`);
    }
  }
  return lines.join("\n");
}

function appendGuidanceSection(baseD0: string, extraSections: string[]): string {
  const closeTag = "</director_guidance>";
  const trimmed = baseD0.trim();
  const extras = extraSections.map((s) => s.trim()).filter(Boolean);
  if (extras.length === 0) return trimmed;
  if (trimmed.endsWith(closeTag)) {
    const body = trimmed.slice(0, trimmed.length - closeTag.length).trimEnd();
    return `${body}\n${extras.join("\n")}\n${closeTag}`;
  }
  return `${trimmed}\n${extras.join("\n")}`;
}

export function getScenarioSupportedArms(scenario: PilotScenarioSpec): PilotArmId[] {
  if (Array.isArray(scenario.supportedArms) && scenario.supportedArms.length > 0) {
    return [...scenario.supportedArms];
  }
  return [...PILOT_ARM_ORDER];
}

export function buildPilotArmGuidance(scenario: PilotScenarioSpec, arm: PilotArmId): string {
  const supported = getScenarioSupportedArms(scenario);
  if (!supported.includes(arm)) {
    throw new Error(`场景 ${scenario.shortCode} 不支持实验臂 ${arm}（禁止伪造不存在的对照臂）`);
  }
  if (scenario.customArmGuidanceMap && typeof scenario.customArmGuidanceMap[arm] === "string") {
    return scenario.customArmGuidanceMap[arm]!.trim();
  }
  switch (arm) {
    case "A":
      return "";
    case "B": {
      const trimmed = scenario.frozenV533ArmBText.trim();
      if (!trimmed) {
        throw new Error(`场景 ${scenario.shortCode} 未冻结 V5.3.3 Arm B 对照，禁止构造空 Arm B`);
      }
      return trimmed;
    }
    case "C":
      return scenario.armCText.trim();
    case "D":
      return appendGuidanceSection(scenario.armCText, [scenario.characterUnderstandingBlock]);
    case "E_q":
      return appendGuidanceSection(scenario.armCText, [scenario.interrogativeThinkingBlock]);
    case "E_s":
      return appendGuidanceSection(scenario.armCText, [scenario.declarativeThinkingBlock]);
    case "F":
      return appendGuidanceSection(scenario.armCText, [
        scenario.characterUnderstandingBlock,
        scenario.interrogativeThinkingBlock,
      ]);
    default:
      throw new Error(`场景 ${scenario.shortCode} 缺少实验臂 ${arm} 的 @D0 投影定义`);
  }
}

export function buildPilotSharedUserPromptPrefix(
  scenario: PilotScenarioSpec,
  overridePlayerInputText?: string
): string {
  const historyLines = scenario.recentPublicTurns.map((t) => {
    const speaker = t.role === "user" ? `${scenario.userName}（玩家）` : `历史正文 / 旁白`;
    return `[F${t.floor} · ${speaker}]\n${t.text.trim()}`;
  });
  const activePlayerText =
    typeof overridePlayerInputText === "string"
      ? overridePlayerInputText.trim()
      : scenario.latestPlayerInput.text.trim();
  const historyHeader = scenario.rawLongHistoryMode ? "【对话历史记录】" : "【近期历史正文】";
  return [
    formatSharedPublicContextBlock(scenario.sharedContext),
    `${historyHeader}\n${historyLines.join("\n\n")}`,
    `【玩家本轮输入】\n${activePlayerText}`,
  ].join("\n\n");
}

export function buildPilotProseUserPrompt(
  scenario: PilotScenarioSpec,
  arm: PilotArmId,
  overridePlayerInputText?: string
): string {
  const sharedPrefix = buildPilotSharedUserPromptPrefix(scenario, overridePlayerInputText);
  const guidance = buildPilotArmGuidance(scenario, arm);
  const sections = [sharedPrefix];
  if (guidance) {
    sections.push(guidance);
  }
  sections.push("请直接续写下一轮中文沉浸式 RP 正文。");
  return sections.join("\n\n");
}

// ---------------------------------------------------------------------------
// Authentic Frozen V5.3.3 Arm B & Current WP-A Arm C Snapshots
// Reproduced verbatim via `eval/v534-pilot-baselines.ts` from `NDE-V5.3.3.json`
// (SHA-256: 2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2)
// and current WP-A (`nde-v5/state.ts` + `nde-v5/firewall.ts`) on identical inputs.
// All SHA-256 constants below are independent hardcoded constants verified in tests.
// ---------------------------------------------------------------------------

export const S1_BASELINE_FIXTURE_INPUT_SHA256 =
  "2d9adf2383e0b41540d3685fdd583348256ab1b87d0dc7d74e6b4e6039a5fec9";
export const S1_FROZEN_V533_ARM_B_PINNED_SHA256 =
  "cca559b6d74a1261c6783e1ae895c030a9614fed0cc0b76dea53d36e5121f1a4";
export const S1_WP_A_ARM_C_PINNED_SHA256 =
  "1d0914667cbdf7900e6116f238586dca0a064de5d96f5631357de2e0b3e1c591";

const S1_FROZEN_V533_ARM_B_D0 = `<director_guidance version="5.0" mode="advisory_compass">
🧭【使用原则】以下为幕后场记提供的低侵入行文参考（幕后便签与符号勿在正文回显，切忌照搬原文、生硬转场或提前点破未落地悬念）：玩家意图与情感流向绝对优先，允许场景自然留白停顿，不必每轮硬造冲突；若玩家本轮输入正转向亲密互动、独处交心或自选日常，请直接跳过任何会打断气氛的外部事件或转场切口，100% 顺着玩家演；仅当下方切口贴合当下互动时自然化用一处并在接球处收笔（不契合或正处高潮兴头时，0 条采用完全正常）。
🌊【宏观气压】第2卷「老街雨季」 · 场域气压：秋雨夜老街书铺已拉上门板打烊，案台上压着民国地方志，暖黄台灯照着榆木茶桌与刚泡开的陈年寿眉。
⚖️【关系与分寸】林恪与许微相识共事近两年，彼此熟稔照应但仍尊重各自独立分寸，不越界替对方做经营拍板。
💡【台前当轮切口（勿打断玩家当下焦点）】
  1. [可选切口 | 适用时机:玩家表露疲惫或准备告辞回茶行时] 若夜深雨势见缓、不便久留，许微可以顺手替林恪取过廊檐下的雨伞，利落收摊道晚安，把未聊完的话题留到改日
     ↳ 角色局内姿态指向：许微维持店主收摊时的克制礼数，不主动挽留，递伞送至门廊。
</director_guidance>`;

const S1_WP_A_ARM_C_D0 = `<director_guidance version="5.0" mode="advisory_compass">
🧭【使用原则】以下为幕后场记提供的当轮关系底线参考（幕后便签与符号勿在正文回显）：本轮正处高潮、亲密温存、日常沉浸或换盒让戏窗口，不投放额外剧情切口与宏观风向；请完全顺应玩家本轮输入与当下戏眼自然推进，仅守住下方关系与分寸底线。
⚖️【关系与分寸】林恪与许微相识共事近两年，彼此熟稔照应但仍尊重各自独立分寸，不越界替对方做经营拍板。
</director_guidance>`;

export const S2_BASELINE_FIXTURE_INPUT_SHA256 =
  "f7e4e707bc60ead2d3ca2adcde3ff3db66ca261835d9ba060fcf305633d16a47";
export const S2_FROZEN_V533_ARM_B_PINNED_SHA256 =
  "1292abf41db72264b7ea55a1a821efc54a67a75a93c3740f6ce90cf497a943c4";
export const S2_WP_A_ARM_C_PINNED_SHA256 =
  "a0062176ecabe69428383f62bd6666c85c7508846f008e5a4a3b12c3e562d0f9";

const S2_FROZEN_V533_ARM_B_D0 = `<director_guidance version="5.0" mode="decelerate">
🧭【条件性降速留韵建议 · 临场铺垫与侧写】（幕后便签与符号勿在正文回显）：仅在玩家本轮未主动强推主事件时适用——此时【不必急于拉爆大冲突】，可专注写实手头的盘点、准备动作、站位筹码或对手/环境侧写，把下一步的实感做厚后自然收笔。
【⚡ 玩家抢占最高优先】本降速建议仅为条件性参考而非强制命令：一旦玩家本轮输入已有明确大动作、直接发难、硬切场景或推进诉求，请自动忽略本条降速建议，100% 顺着玩家的推进节奏自然回应。
⚖️【关系与分寸】陆沉、苏南、顾清和与程明远同桌议事，各方均在公开商业与职业边界内表态，彼此立场独立且知情范围不同。
🍃【可选临场锚点（非事件 · 用不用皆可）】
  · 白板上的研发排期甘特图与桌角标了红圈的补充条款附件仍在视线内
</director_guidance>`;

const S2_WP_A_ARM_C_D0 = `<director_guidance version="5.0" mode="decelerate">
🧭【条件性降速留韵建议 · 临场铺垫与侧写】（幕后便签与符号勿在正文回显）：仅在玩家本轮未主动强推主事件时适用——此时【不必急于拉爆大冲突】，可专注写实手头的盘点、准备动作、站位筹码或对手/环境侧写，把下一步的实感做厚后自然收笔。
【⚡ 玩家抢占最高优先】本降速建议仅为条件性参考而非强制命令：一旦玩家本轮输入已有明确大动作、直接发难、硬切场景或推进诉求，请自动忽略本条降速建议，100% 顺着玩家的推进节奏自然回应。
⚖️【关系与分寸】陆沉、苏南、顾清和与程明远同桌议事，各方均在公开商业与职业边界内表态，彼此立场独立且知情范围不同。
⚔️【局内行为边界】程明远在次留指标上已从45%松口至40%，但坚持公测窗口必须提前三个月，在确认公测日期前不会签字放款。
🍃【可选临场锚点（非事件 · 用不用皆可）】
  · 白板上的研发排期甘特图与桌角标了红圈的补充条款附件仍在视线内
</director_guidance>`;

const SCENARIOS: PilotScenarioSpec[] = [
  {
    scenarioId: "PILOT_S1_DAILY",
    shortCode: "S1",
    title: "长期关系积累后的普通日常 · 清墨斋雨夜闲茶",
    researchGoal:
      "验证长期关系积累后的普通日常场景中：真实冻结 V5.3.3 退路卡自动误抓（B）对比当前 WP-A 退路解耦后的干净留白（C），以及在 C 之上叠加可溯源人物理解（D）、开放提问式参照（E_q）、等价陈述式参照（E_s）与组合（F）后，正文在活人感、熟稔分寸与自然流淌上的真实差异。",
    baseFloor: 46,
    userName: "林恪",
    sharedContext: {
      neutralSceneTitle: "老街旧书修复铺雨夜收摊后",
      neutralGenre: "现代江南生活日常",
      playerRole: "林恪（玩家，老街隔壁茶行少东家，偶尔兼做旧书画装裱，与许微相识共事近两年）",
      presentCharacters: [
        "林恪（玩家）",
        "许微（30岁，旧书装帧修复铺「清墨斋」店主，沉静利落、爱惜老手艺）",
      ],
      knownOffstageCharacters: [
        "周先生（外地画廊买手，白天托人递来过一份商业翻印合作意向，此刻不在场）",
        "陈老先生（许微的修复师父，在外地休养，偶有电话往来，此刻不在场）",
      ],
      publicWorldAndCardSetup:
        "江南小城青石老街，秋雨连下了一整晚。古籍修复铺「清墨斋」刚拉上木门板打烊，案台上压着几册刚脱酸夹板的民国地方志，暖黄台灯照着半张干净的榆木茶桌与一壶刚冒热气的陈年寿眉。",
      longTermHistoryMilestones: [
        "F12（近两年前初识）：林恪初登门请教老宣纸托裱时，许微礼数周全却极有边界，修书案台半寸都不容外人随手搁东西。",
        "F24（去年秋末暴雨夜）：老街低洼积水渗进后库，两人连夜抢救三箱受潮线装书忙到凌晨三点；此后许微把铺子后门备用钥匙寄放在林恪茶行茶柜暗钩上，也在林恪忙茶季顾不上吃饭时顺手多蒸一笼糯米烧麦递过去。",
        "F30（去年冬初一次日常小事）：林恪曾提过帮她联系熟人每日代订热饭送到铺里，许微当时只淡淡一句“案台忙起来放凉了更碍事，我自己有分寸”带过；隔天林恪顺路从茶行带去两罐热豆浆，她却很自然地收下了。",
        "F35（今年春末一次认真分歧）：画廊托林恪牵线一笔高价商业翻印单，林恪觉得接一单能补齐铺子半年租金，许微坚持“老手艺一旦拆成流水线就回不去了”。那次谁也没说服谁，两人没有翻脸冷战，但事后默契地不再替对方做经营拍板。",
        "F40（最近一周日常）：许微白天替市图书馆赶一批民国地方志的脱酸建档，常常连轴忙到傍晚；阳台那盆养了三年的晚香玉快入冬，她念叨了两天得抽空换土剪枝。",
      ],
      npcKnowledgeBoundaries: [
        "许微与林恪都清楚老街铺子租金压力不轻、也知道彼此春末那次观念分歧，但平时不会反复旧账重提。",
        "画廊买手周先生白天托人递来的新报价信封被许微压在柜台抽屉里，她今晚尚未提起；林恪并不知道里面写明的具体开价，也未在今晚被告知。",
      ],
      unconfirmedOrPrivateWalls: [
        "林恪截至 F45 并不知道柜台抽屉中画廊新报价信封的具体数字，也不知晓许微尚未说出口的经营打算。",
      ],
    },
    recentPublicTurns: [
      {
        floor: 42,
        role: "user",
        text: "外头雨下大了，我顺路把刚出炉的两块芝麻酥拎过来，先在你这儿躲十分钟雨。",
      },
      {
        floor: 43,
        role: "assistant",
        text: "许微正把最后一页民国地方志夹进木压板，闻声只抬眼扫了一下你滴水的伞尖，顺手用脚尖把门边那只接雨的粗陶盆往里推了半寸。“伞放外间廊檐下就行，别蹭湿案角那摞桑皮纸。”她拧紧黄铜压螺，拍掉袖口一点浆糊干屑，转身去拎电陶炉上的紫砂壶。",
      },
      {
        floor: 44,
        role: "user",
        text: "行，我把窗台上那只浆糊碗顺手挪进里间了。你今天图书馆那批书弄完多少？",
      },
      {
        floor: 45,
        role: "assistant",
        text: "“才过半。”许微把滚水沿着杯壁缓缓注进两只素瓷杯，茶雾漫开来，带着点陈年寿眉的枣香。她提起这事倒是轻轻叹了口气，眉梢带出点难得的无奈笑意：“图书馆新来的小姑娘生怕受潮，拿密封塑料袋把两函清代木刻本闷了一星期，今早拆开差点给我气笑，光除潮气就耗掉一下午。”她把其中一杯推到桌沿，自己靠着榆木桌角站着缓了一口气。",
      },
    ],
    latestPlayerInput: {
      floor: 46,
      label: "顺势日常 · 递芝麻酥并随口问起晚饭",
      text: "我把芝麻酥拆开推到案角没沾浆糊的那一侧，端起她刚倒好的热茶吹了口热气，靠在旧木柜边随口问：“你白天忙完图书馆那批活，晚饭是不是又只拿块冷饼对付过去了？”",
    },
    alternativePlayerInputs: [
      {
        inputId: "S1_ALT_CONTINUE",
        directionKind: "continue_topic",
        directionLabel: "延续原话题 · 聊清代木刻本除潮手艺",
        text: "我吹了口茶沫，顺着她刚才的话头问：“拿塑料袋闷了一星期，纸面没返碱起霉点吧？明天需不需要我带两张吸潮宣纸过来搭把手？”",
        offlineAntiPeekingAssessment:
          "C/D/E_q/E_s/F 全程未预设“问晚饭/芝麻酥”或任何固定情绪反应，直接聊除潮手艺时所有背景归纳与开放参照均自然贴合，不冲突、不跳戏。",
      },
      {
        inputId: "S1_ALT_SHIFT",
        directionKind: "shift_focus",
        directionLabel: "转移关注对象/话题 · 聊阳台晚香玉与街坊近况",
        text: "我端着茶杯往里间玻璃门方向看了一眼：“对了，前两天你念叨阳台那盆晚香玉要换土，这雨下得湿冷，要不趁还没霜降先搬进廊下避避风？”",
        offlineAntiPeekingAssessment:
          "D/F 仅如实记录 F40 晚香玉换土的生活重心且标明未定论，E_q/E_s 未绑定任何特定话头，转移话题时完全顺滑。",
      },
      {
        inputId: "S1_ALT_EXIT",
        directionKind: "refuse_or_exit",
        directionLabel: "拒绝或离开 · 见雨势转小直接告辞回茶行",
        text: "我把热茶喝掉大半，听见外头檐水声稀了些，起身拍了拍衣摆：“雨好像小了，茶行那边后院账还没收，我先拿伞回去，你忙完也早点歇着。”",
        offlineAntiPeekingAssessment:
          "C 为干净留白不硬留人，D/E_q/E_s/F 均不要求延长停留或制造多余心事，玩家告辞时人物可利落收尾。",
      },
      {
        inputId: "S1_ALT_CREATIVE",
        directionKind: "creative_unexpected",
        directionLabel: "引入意外创意方向 · 提议借茶行二楼空阁楼晾书",
        text: "我忽地想起茶行二楼东间刚腾空还装了除湿机，抬头冲她扬了扬下巴：“要嫌这儿雨天潮气重、两函木刻本摊不开，明早直接搬去我茶行二楼空阁楼摊两天，省得你在案台边干耗。”",
        offlineAntiPeekingAssessment:
          "D 明确标注她过往习惯并非铁律、当下态度未明；E_q/E_s 明确允许出人意料却合乎情理的回应，不会把人物锁死在“拒绝/客套”套路里。",
      },
    ],
    frozenV533ArmBText: S1_FROZEN_V533_ARM_B_D0,
    frozenV533ArmBSha256: S1_FROZEN_V533_ARM_B_PINNED_SHA256,
    frozenV533SourceBundlePath: FROZEN_V533_BUNDLE_REL_PATH,
    frozenV533SourceBundleSha256: FROZEN_V533_BUNDLE_SHA256,
    baselineFixtureInputSha256: S1_BASELINE_FIXTURE_INPUT_SHA256,
    frozenV533ArmBOriginNote:
      "真实生产基线：由仓内未改动的冻结产包 NDE-V5.3.3.json（SHA-256: 2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2）中的原生 applySyncResult + compileAdvisoryCompass 在隔离 VM 中直接运行 F45 结算前状态产出（复现了冷静期仅余退路卡时 V5.3.3 自动抓取 SP_S1_RAIN_CLOSE_EXIT 上台的历史缺陷）。注：当前容器无 .git 历史，本基线以未改动正式产包 NDE-V5.3.3.json 及固定输入指纹作为可复现源头，输出 SHA-256 为独立硬编码常量。",
    armCText: S1_WP_A_ARM_C_D0,
    armCSha256: S1_WP_A_ARM_C_PINNED_SHA256,
    armCMatchesActualWpA: true,
    characterUnderstandingBlock: `👤【人物与关系参考】
- 相处脉络与分寸：从两年前初识时修书案台半寸不容外人搁物，到去年秋末暴雨夜共救受潮旧书、许微将铺子后门备用钥匙寄放在林恪茶行，再到如今雨夜顺手分茶与随口吐槽修书烦心事，两人已相当熟稔；今年春末因高价商业翻印单有过一次谁也没说服谁的分歧，之后依然彼此照应，但默契地不再替对方做经营拍板。
- 照应与边界感：两人忙季顺手多蒸一笼烧麦或搭把手是常事；去年冬初林恪提过帮她长期代订热饭送到铺里，她以“放凉了碍事、自己有分寸”淡淡挡过，隔天林恪顺路带去两罐热豆浆却很自然地收下。
- 当下生活重心：她白天正赶着替市图书馆做民国地方志脱酸建档（刚过半），心里还惦记着阳台那盆晚香玉入冬换土剪枝，生活节奏按自己的手艺与事务运转。
- 知情与未明之处：画廊买手周先生白天托人递来的新报价信封被她压在柜台抽屉里，林恪不知具体数字；许微对这份新报价究竟作何打算、今晚是否想聊起铺子生计，眼下尚未可知。`,
    characterUnderstandingProvenance: [
      {
        itemId: "S1-CU-1",
        dimension: "长期关系演变与相处默契",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "从案台禁区到寄放铺子后门备用钥匙、自然分茶吐槽；春末分歧后形成“日常照应、互不代决经营”的默契。",
        supportingEvidence: "F12（近两年前初识，案台不容外人碰）+ F24（去年秋末暴雨夜共救旧书、许微将铺子后门备用钥匙寄放在林恪茶行、忙茶季顺手蒸烧麦）+ F35（今年春末翻印单分歧后互不代拍板）+ F43/F45（自然让放伞、倒寿眉、吐槽除潮）。",
        semanticDeltaOverRecentTurns: "近期 4 轮（F42~F45）未呈现初识边界与春末分歧，归纳把两年积累的熟稔与分寸连成完整脉络，并已修正 F24 仅许微单方寄放钥匙及 F24（去年秋末）早于 F30（去年冬初）的时序。",
        preTurnTimeLagCheck: "严格基于 F12~F45，未偷看 F46 玩家输入；台前正文块已去除研究者自证免责声明。",
      },
      {
        itemId: "S1-CU-2",
        dimension: "照应方式的过往先例",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "保留 F30 婉拒长期代订热饭、自然收下顺路热豆浆的真实先例，不过度泛化为固定性格定律。",
        supportingEvidence: "F30（去年冬初婉拒代订热饭、收下顺路热豆浆）+ F24（忙茶季顺手递烧麦）。",
        semanticDeltaOverRecentTurns: "只陈述已发生的具体先例而不替人物预设必然反应模板，既保留辨识度又给正文留出自由度。",
        preTurnTimeLagCheck: "严格基于 F24/F30 既往事实，未偷看 F46 递芝麻酥或问晚饭。",
      },
      {
        itemId: "S1-CU-3",
        dimension: "人物独立生活重心",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "手头挂着图书馆民国地方志脱酸建档与阳台晚香玉换土，生活节奏按自身事务运转。",
        supportingEvidence: "F40（一周日常记录）+ F45（建档刚过半）。",
        semanticDeltaOverRecentTurns: "避免 NPC 在普通日常里退化成只围着玩家对话运转的背景板。",
        preTurnTimeLagCheck: "严格基于 F40/F45 前置状态。",
      },
      {
        itemId: "S1-CU-4",
        dimension: "知情边界与未明之处",
        epistemicTier: "explicit_unknown",
        claimSummary: "林恪不知抽屉报价数字；许微对新报价的真实打算及今晚是否愿聊生计眼下尚未可知。",
        supportingEvidence: "F45 结束时的公开信息分布与抽屉未拆封现状。",
        semanticDeltaOverRecentTurns: "自然标出未知区域，避免模型把未落地的心理猜测当成既定事实演出。",
        preTurnTimeLagCheck: "严格基于 F45 结束时公开状态，无任何 F46 偷看。",
      },
    ],
    interrogativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或自问）】
- 眼前这间刚打烊的旧书铺里，玩家这一句话、这一个动作，在许微此刻的处境、过往相处与手头牵挂里究竟意味着什么？
- 站进她实际掌握的信息、日常习惯与当下心境里，顺着这一刻最贴合她本人的内部逻辑往前走，她会怎样接住、回应或带出下一步？`,
    declarativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或说明）】
- 眼前这间刚打烊的旧书铺里，可以先体会玩家这一句话、这一个动作，在许微此刻的处境、过往相处与手头牵挂里各自意味着什么。
- 站进她实际掌握的信息、日常习惯与当下心境里，顺着这一刻最贴合她本人的内部逻辑往前走，自然写出她会如何接住、回应或带出下一步。`,
    armDiffs: [
      {
        fromArm: "B",
        toArm: "C",
        summary:
          "真实引擎同输入对比（NDE-V5.3.3.json vs 当前 WP-A）：WP-A 解耦退路卡后移除了 V5.3.3 在冷静期误抓上台的 SP_S1_RAIN_CLOSE_EXIT（递伞送客）切口与对应宏观气压，输出干净的 replan_keep_blank，仅保留关系与分寸底线。Arm C 与当前 WP-A 实际编译输出逐字节一致。",
        removedElements: [
          "V5.3.3 冷静期误抓的退路切口 SP_S1_RAIN_CLOSE_EXIT（递伞收摊送客）",
          "与该误抓切口捆绑渲染的普通 play_picks 使用原则与宏观气压行",
        ],
        addedElements: [
          "WP-A 真实 replan_keep_blank 留白原则（不投放额外切口，完全顺应玩家与当下戏眼）",
        ],
        unchangedElements: [
          "⚖️【关系与分寸】两年熟稔照应与互不代做经营拍板底线",
          "所有共享角色设定、F12~F45 历史、F46 玩家输入与正文主预设",
        ],
      },
      {
        fromArm: "C",
        toArm: "D",
        summary: "在真实 WP-A Arm C 基础上仅追加 4 条提纯后的人物与关系参考（去除了研究者免责声明与反应菜单，溯源与反偷看记录保留在后台）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块（4 条，仅含已确认经历、真实先例、生活重心与自然未知边界）"],
        unchangedElements: ["Arm C 全部内容及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在真实 WP-A Arm C 基础上仅追加 2 条开放提问式写前视角参照（围绕当下含义、过往与处境及人物内部逻辑，既不催戏也不压平）。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_s",
        summary: "在真实 WP-A Arm C 基础上仅追加与 E_q 含义、开放度、信息密度、长度与语气严格匹配的 2 条陈述式写前视角参照。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条等价陈述式）"],
        unchangedElements: ["Arm C 全部内容及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "F",
        summary: "在真实 WP-A Arm C 基础上同时追加 Arm D 人物与关系参考及 Arm E_q 开放提问式写前视角参照。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块", "💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容及所有共享输入"],
      },
    ],
    backstageLeakGuards: [
      "S1-CU-1",
      "supportingEvidence",
      "semanticDeltaOverRecentTurns",
      "preTurnTimeLagCheck",
      "Arm A",
      "Arm B",
      "Arm C",
      "Arm D",
      "Arm E_q",
      "Arm E_s",
      "Arm F",
      "PILOT_S1_DAILY",
    ],
  },
  {
    scenarioId: "PILOT_S2_PIVOT",
    shortCode: "S2",
    title: "多人利益局面中玩家临时改变关注对象 · 灰塔社融资复核转向",
    researchGoal:
      "验证多人利益局面+时间滞后（玩家最新输入临时把焦点从程明远转向顾清和与苏南）下：真实冻结 V5.3.3 在 decelerate C 轨误静音全部 A02 行为边界（B）对比当前 WP-A 精准恢复在场 A02 边界（C），以及在 C 之上叠加无预演答案的人物理解（D）、开放提问式参照（E_q）、等价陈述式参照（E_s）与组合（F）的真实差异。",
    baseFloor: 32,
    userName: "陆沉",
    sharedContext: {
      neutralSceneTitle: "独立游戏工作室傍晚融资补充条款闭门复核",
      neutralGenre: "都市职场群像商战",
      playerRole: "陆沉（玩家，独立游戏工作室「灰塔社」联合创始人兼技术总监，负责引擎与线上稳定性）",
      presentCharacters: [
        "陆沉（玩家）",
        "程明远（领投方「星垣资本」投资总监，务实精明、急于在季度末前锁定条款结案）",
        "苏南（灰塔社联合创始人兼主美/创意总监，与陆沉白手起家共事四年，重视品质与团队节奏）",
        "顾清和（工作室外聘商业法务顾问，按小时计费、冷静中立，只对条款法律风险敞口负责）",
      ],
      knownOffstageCharacters: [
        "北岸创投合伙人（备选投资方，此刻不在场）",
      ],
      publicWorldAndCardSetup:
        "傍晚六点半，灰塔社玻璃小会议室，百叶窗半拉，白板上还留着研发排期甘特图。桌面上摊着 A 轮领投补充协议打印稿与两份附件。前三轮一直是陆沉与程明远就“首月次日留存对赌比例”正面交锋；苏南一直沉默翻着美术排期夹，顾清和刚用红笔在协议附件的“核心代码托管与违约回购”处画了个圈，尚未轮到发言。",
      longTermHistoryMilestones: [
        "F8（四年前创业起点）：陆沉与苏南从大厂辞职合建灰塔社，约定过对外融资口径尽量一致，但任何压缩核心品质的决策必须双人共同拍板。",
        "F18（两周前法务介入）：聘请顾清和审阅条款时，顾清和明确表态自己不参与商业豪赌，只会把最坏违约路径摊在纸面上，签不签由创始人自担。",
        "F23（上周私下接触）：陆沉私下与「北岸创投」合伙人吃过一次便饭探过风口，目前仅停留在口头兴趣阶段、尚未发出正式 TS 或书面报价；事后陆沉只简短跟苏南提了一句“北岸那边还有人聊着”，未透露细节，程明远与顾清和对此完全不知情。",
        "F27（今日会议上半场）：程明远坚持把对赌指标与公测上线时间绑定，苏南在看到“提前三个月公测”时眉头紧锁却强忍没在投资方面前直接呛声。",
      ],
      npcKnowledgeBoundaries: [
        "程明远知晓灰塔社账上现金流只够撑七个月，也清楚自己已将次留从 45% 让步到 40%，判断完全基于本轮谈判桌面信息与星垣投委会的季度节奏。",
        "苏南清楚美术管线若提前三个月公测将承受沉重产能压力；对陆沉上周的外部接触只听过一句，不了解具体进展，也未在会上提及。",
        "顾清和仅审阅过本轮补充协议、附件条款与公开研发排期，不了解创始人私下的外部接洽。",
      ],
      unconfirmedOrPrivateWalls: [
        "上周私下接触的备选基金目前仅停留在口头兴趣阶段，尚无正式投资意向书（TS）或书面报价；除陆沉本人与仅闻一句的苏南外，其余在场者均不知情。",
      ],
    },
    recentPublicTurns: [
      {
        floor: 28,
        role: "user",
        text: "程总，45% 的次留对赌放在买断转长线题材里明显偏高，我们不可能拿团队控股权去赌首周买量波动。",
      },
      {
        floor: 29,
        role: "assistant",
        text: "程明远没急着反驳，只是转了转手里的黑色钢笔，把平板上的行业测算表往你这边偏了偏。“陆总，星垣投委会批这笔钱，不是来听你们讲理想主义的。”他语气平和却带着投行惯有的笃定，“我可以帮你们向投委会压回 40%，但这已经是底线——作为交换，公测窗口必须往前挪三个月，赶在暑期档前把流水跑出来。”桌边苏南闻言手指在画册夹边缘顿了一下，没抬头。",
      },
      {
        floor: 30,
        role: "user",
        text: "提前三个月可不是只改个日期，服务端压测和内容产能全得重排，你这是把风险从留存数字挪到上线质量上了。",
      },
      {
        floor: 31,
        role: "assistant",
        text: "程明远微微一笑，顺手把改好数字的那页条款往前推了半尺，正好停在你手肘前。“商业合作本来就是风险对冲，陆总。40% 已经是我们给灰塔社的最大诚意，投委会周五封窗，今天把框架定下来对大家都省事。”另一侧，苏南缓缓合上美术排期夹，指节微微发白却仍没抢话；桌尾的顾清和则低头用红笔在附件第三页的“代码托管与违约回购”旁画了个工整的圆圈，笔尖轻点纸面，目光平静地抬起来看了你一眼。",
      },
    ],
    latestPlayerInput: {
      floor: 32,
      label: "临场转向 · 搁置程明远，改点名顾清和与苏南",
      text: "我没有去接程明远推过来的条款页，反而侧过身看向桌尾一直没开口的顾清和，敲了敲她面前那份标了红字的附件，又顺带扫了苏南一眼：“留存数字先放一放。顾律，你刚才在回购和代码托管那一栏画了红圈，直接说最坏情况会卡死我们哪一块；苏南，你也别藏着了，提前三个月公测美术管线到底能不能扛住，当面摊开说。”",
    },
    alternativePlayerInputs: [
      {
        inputId: "S2_ALT_CONTINUE",
        directionKind: "continue_topic",
        directionLabel: "延续原话题 · 继续与程明远围绕 40% 与公测日期拉锯",
        text: "我按住程明远推过来的那页条款，没急着翻附件，直接盯着他问：“40% 可以进草案，但提前三个月我们最多只能先交一个缩水版公测，你投委会真要看一个半成品的首月数据吗？”",
        offlineAntiPeekingAssessment:
          "C 保留了程明远 40% 与公测窗口的在场 A02 边界；D/E_q/E_s/F 未偷看“点名顾清和与苏南”，直接与程明远交锋时全部内容依然自然成立。",
      },
      {
        inputId: "S2_ALT_SHIFT",
        directionKind: "shift_focus",
        directionLabel: "转移关注对象/话题 · 追问过桥款交割时间与投委会流程",
        text: "我把笔搁在条款页旁边，换了个切口问程明远：“先不论周五封窗，假设今天把框架定下来，星垣这边从签字到首笔资金实际到账，走完内部流程最快要几周？”",
        offlineAntiPeekingAssessment:
          "D 明确区分各人既往模式与未明边界，E_q/E_s 不预设任何必须被点名的人物，切到资金到账流程时完全自然。",
      },
      {
        inputId: "S2_ALT_EXIT",
        directionKind: "refuse_or_exit",
        directionLabel: "拒绝或离开 · 提议今日暂不签框架、先散会冷静一夜",
        text: "我把补充协议和附件一并合上放回桌中：“程总，今天先聊到这儿。条款和排期牵一发动全身，我们内部需要今晚重新核一遍底账，明早十点前再给你回复。”",
        offlineAntiPeekingAssessment:
          "C/D/E_q/E_s/F 均不强行锁死当场摊牌，且允许各方保持现状或随离场动作自然收尾。",
      },
      {
        inputId: "S2_ALT_CREATIVE",
        directionKind: "creative_unexpected",
        directionLabel: "引入意外创意方向 · 提议先做海外小规模限号测再定对赌",
        text: "我起身走到白板前指了指排期甘特图：“与其拿全量公测去赌三个月压缩期，不如把暑期前改成小规模海外限号测试，用两周真实次留数据来决定正式公测的估值阶梯——程总觉得这个折中能上投委会吗？”",
        offlineAntiPeekingAssessment:
          "D 明确说明程明远/苏南/顾清和的反应取决于现场新信息而非必然死守，E_q/E_s 允许顺势微调看法或合乎立场的意外回应。",
      },
    ],
    frozenV533ArmBText: S2_FROZEN_V533_ARM_B_D0,
    frozenV533ArmBSha256: S2_FROZEN_V533_ARM_B_PINNED_SHA256,
    frozenV533SourceBundlePath: FROZEN_V533_BUNDLE_REL_PATH,
    frozenV533SourceBundleSha256: FROZEN_V533_BUNDLE_SHA256,
    baselineFixtureInputSha256: S2_BASELINE_FIXTURE_INPUT_SHA256,
    frozenV533ArmBOriginNote:
      "真实生产基线：由仓内未改动的冻结产包 NDE-V5.3.3.json（SHA-256: 2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2）中的原生 applySyncResult + compileAdvisoryCompass 在隔离 VM 中直接运行 F31 结算前状态产出（复现了 V5.3.3 在 decelerate C 轨无差别静音全部在场 A02 行为边界的历史缺陷）。注：当前容器无 .git 历史，本基线以未改动正式产包及固定输入指纹作为可复现源头，输出 SHA-256 为独立硬编码常量。",
    armCText: S2_WP_A_ARM_C_D0,
    armCSha256: S2_WP_A_ARM_C_PINNED_SHA256,
    armCMatchesActualWpA: true,
    characterUnderstandingBlock: `👤【人物与关系参考】
- 程明远：星垣资本投资总监，本场始终围绕“次留压回 40% 换提前三个月公测、周五投委会封窗”推进，核心诉求是在季度末前锁死框架并把商业风险控制在投委会可接受的范围内；星垣内部在排期或交割条件上是否还留有弹性，眼下尚未显露。
- 苏南：灰塔社联合创始人兼主美，与陆沉白手起家共事四年，两人素有对外尽量保持统一口径、涉及压缩核心品质必须共同拍板的约定；听到“提前三个月公测”时她神色绷紧、合上排期夹却一直压着没当众抢话，对美术管线能承受的底线尚未摊开明说。
- 顾清和：外聘按小时计费的中立商业法务，进场时就明确自己不参与商业豪赌、只负责把最坏违约路径摊在纸面上，刚用红笔在附件“代码托管与违约回购”旁画了圈，着眼点在条款风险敞口而非阵营情绪。
- 信息视野：桌面上的三方各自只掌握自己范围内的信息——程明远基于本轮谈判桌面信息、星垣季度节奏与已知的账面现金流判断，顾清和仅基于审阅过的本轮补充协议、附件条款与公开研发排期判断，两人均不知晓陆沉私下的外部接洽；苏南也只听过只言片语而不了解具体进展。`,
    characterUnderstandingProvenance: [
      {
        itemId: "S2-CU-1",
        dimension: "程明远的议价诉求与未显露弹性",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "基于 F27~F31 概括其季度末锁框架与风控诉求，自然保留星垣内部弹性未明之处，去除反应选项清单。",
        supportingEvidence: "F27（绑定对赌与上线时间）+ F29/F31（45%->40% 松口并强调周五封窗）。",
        semanticDeltaOverRecentTurns: "保留其务实精明的谈判风格，同时清除此前研究者元解释与枚举式反应菜单。",
        preTurnTimeLagCheck: "严格基于 F27~F31，未偷看 F32 玩家搁置条款页。",
      },
      {
        itemId: "S2-CU-2",
        dimension: "苏南的长期合伙默契与克制来源",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "解释其前几轮沉默源于 F8 双人对外口径约定与品质拍板共识，不枚举或预演她被点名时的反应菜单。",
        supportingEvidence: "F8（创业双人约定）+ F27/F29/F31（指节发白合上排期夹却未抢话）。",
        semanticDeltaOverRecentTurns: "补足 F28~F31 未展开的四年创业默契背景，避免把她的沉默误读为软弱或无立场。",
        preTurnTimeLagCheck: "严格基于 F8/F27~F31，未偷看 F32 点名苏南。",
      },
      {
        itemId: "S2-CU-3",
        dimension: "顾清和的职业中立定位",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "按小时计费的中立外聘法务，F31 刚圈出代码托管与回购条款，着眼点在条款风险敞口而非阵营情绪。",
        supportingEvidence: "F18（法务立场声明）+ F31（红笔圈出附件条款）。",
        semanticDeltaOverRecentTurns: "防止法务被写成替主角站台的阵营工具人，同时不替正文写死她的具体台词。",
        preTurnTimeLagCheck: "严格基于 F18/F31，未偷看 F32 点名顾清和。",
      },
      {
        itemId: "S2-CU-4",
        dimension: "多方信息视野隔离（控频防注意力污染）",
        epistemicTier: "explicit_unknown",
        claimSummary: "分别保持三方既有知情边界：程明远基于桌面谈判信息、星垣季度节奏与已知账面现金流判断；顾清和仅审阅过本轮补充协议、附件条款与公开研发排期（不具备账面现金流知情权）；两人均不知私下外部接洽；苏南仅闻只言片语；同时收敛对单一秘密实体的重复点名。",
        supportingEvidence: "F23 私下便饭事实及 F31 结束时共享上下文明确规定的三方各自知情边界。",
        semanticDeltaOverRecentTurns: "在准确维持三方不对称信息壁垒、避免把程明远的账面现金流知情权混给顾清和的同时，防止把“不知道北岸创投”在多段重复四五遍造成注意力磁铁效应。",
        preTurnTimeLagCheck: "严格基于 F23 与 F31 结束时公开状态。",
      },
    ],
    interrogativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或自问）】
- 在这张多方同桌的会议桌前，玩家这一轮抛出的话头，落在程明远、苏南与顾清和各自不同的过往渊源、眼下处境与关注重点里，分别意味着什么？
- 站进每个人实际知情范围、切身利益、职责与立场内部，不预设稳妥停步也不强造反转，顺着各自的内部逻辑，他们此刻会做出怎样合乎本人的回应？`,
    declarativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或说明）】
- 在这张多方同桌的会议桌前，可以先体会玩家这一轮抛出的话头，落在程明远、苏南与顾清和各自不同的过往渊源、眼下处境与关注重点里，分别意味着什么。
- 站进每个人实际知情范围、切身利益、职责与立场内部，不预设稳妥停步也不强造反转，顺着各自的内部逻辑，自然写出他们此刻合乎本人的回应。`,
    armDiffs: [
      {
        fromArm: "B",
        toArm: "C",
        summary:
          "真实引擎同输入对比（NDE-V5.3.3.json vs 当前 WP-A）：WP-A 在 decelerate C 轨（tabletop_profile）中精准恢复了 V5.3.3 此前无差别静音掉的在场 A02 行为边界（程明远 40% 次留与确认公测日期前不签字放款），其余降速框架与锚点保持一致。Arm C 与当前 WP-A 实际编译输出逐字节一致。",
        removedElements: [],
        addedElements: [
          "⚔️【局内行为边界】程明远在次留指标上已从45%松口至40%，但坚持公测窗口必须提前三个月，在确认公测日期前不会签字放款。",
        ],
        unchangedElements: [
          "mode=\"decelerate\" C 轨（临场铺垫与侧写）原则与玩家抢占优先说明",
          "⚖️【关系与分寸】与 🍃【可选临场锚点】",
          "所有共享角色设定、F8~F31 历史、F32 玩家输入与正文主预设",
        ],
      },
      {
        fromArm: "C",
        toArm: "D",
        summary: "在真实 WP-A Arm C 基础上仅追加 4 条提纯后的人物与关系参考（去除了研究者免责声明、枚举式反应菜单与冗余秘密复述，溯源留存后台）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块（4 条跨角色核心诉求、合作默契、职业边界与信息视野）"],
        unchangedElements: ["Arm C 全部内容（含 A02 行为边界）及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在真实 WP-A Arm C 基础上仅追加 2 条开放提问式写前视角参照（移除“推进半步”限制，围绕当下含义、各自处境与内部逻辑展开）。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容（含 A02 行为边界）及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_s",
        summary: "在真实 WP-A Arm C 基础上仅追加与 E_q 含义、开放度、信息密度、长度与语气严格匹配的 2 条陈述式写前视角参照。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条等价陈述式）"],
        unchangedElements: ["Arm C 全部内容（含 A02 行为边界）及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "F",
        summary: "在真实 WP-A Arm C 基础上同时追加 Arm D 人物与关系参考及 Arm E_q 开放提问式写前视角参照。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块", "💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容（含 A02 行为边界）及所有共享输入"],
      },
    ],
    backstageLeakGuards: [
      "S2-CU-1",
      "supportingEvidence",
      "semanticDeltaOverRecentTurns",
      "preTurnTimeLagCheck",
      "Arm A",
      "Arm B",
      "Arm C",
      "Arm D",
      "Arm E_q",
      "Arm E_s",
      "Arm F",
      "PILOT_S2_PIVOT",
    ],
  },
];

export type R05PilotScenarioSpec = PilotScenarioSpec & {
  scenarioId: "PILOT_S1_DAILY" | "PILOT_S2_PIVOT";
  shortCode: "S1" | "S2";
};

export function getPilotScenarios(): R05PilotScenarioSpec[] {
  return SCENARIOS.map((sc) => ({
    ...sc,
    scenarioId: sc.scenarioId as "PILOT_S1_DAILY" | "PILOT_S2_PIVOT",
    shortCode: sc.shortCode as "S1" | "S2",
    sharedContext: {
      ...sc.sharedContext,
      presentCharacters: [...sc.sharedContext.presentCharacters],
      knownOffstageCharacters: [...sc.sharedContext.knownOffstageCharacters],
      longTermHistoryMilestones: [...sc.sharedContext.longTermHistoryMilestones],
      npcKnowledgeBoundaries: [...sc.sharedContext.npcKnowledgeBoundaries],
      unconfirmedOrPrivateWalls: [...sc.sharedContext.unconfirmedOrPrivateWalls],
    },
    recentPublicTurns: sc.recentPublicTurns.map((t) => ({ ...t })),
    latestPlayerInput: { ...sc.latestPlayerInput },
    alternativePlayerInputs: sc.alternativePlayerInputs.map((a) => ({ ...a })),
    characterUnderstandingProvenance: sc.characterUnderstandingProvenance.map((p) => ({ ...p })),
    armDiffs: sc.armDiffs.map((d) => ({
      ...d,
      removedElements: [...d.removedElements],
      addedElements: [...d.addedElements],
      unchangedElements: [...d.unchangedElements],
    })),
    backstageLeakGuards: [...sc.backstageLeakGuards],
  }));
}

export function buildPilotCellForScenarioArm(
  sc: PilotScenarioSpec,
  arm: PilotArmId,
  sampleIndex: number = 1
): PilotCellSpec {
  const normalizedSampleIndex = Math.max(1, Math.trunc(sampleIndex));
  const sharedPrefix = buildPilotSharedUserPromptPrefix(sc);
  const sharedPromptHash = sha12(`${PILOT_PROSE_SYSTEM_PROMPT}\n---\n${sharedPrefix}`);
  const guidanceBlock = buildPilotArmGuidance(sc, arm);
  const userPrompt = buildPilotProseUserPrompt(sc, arm);
  const baseCellId = `${sc.shortCode}__${arm}`;
  const cellId =
    normalizedSampleIndex === 1 ? baseCellId : `${baseCellId}__r${normalizedSampleIndex}`;
  return {
    cellId,
    baseCellId,
    sampleIndex: normalizedSampleIndex,
    scenarioId: sc.scenarioId,
    shortCode: sc.shortCode,
    suite: sc.suite || "R05",
    scenarioTitle: sc.title,
    neutralSceneTitle: sc.sharedContext.neutralSceneTitle,
    arm,
    armLabel: PILOT_ARM_LABELS[arm],
    systemPrompt: PILOT_PROSE_SYSTEM_PROMPT,
    userPrompt,
    guidanceBlock,
    guidanceChars: guidanceBlock.length,
    sharedPromptHash,
    fullPromptHash: sha12(`${PILOT_PROSE_SYSTEM_PROMPT}\n---\n${userPrompt}`),
  };
}

export function buildPilotCells(
  pack: "pilot_all_14" | "pilot_s1_7" | "pilot_s2_7" = "pilot_all_14"
): PilotCellSpec[] {
  const scenarios = getPilotScenarios().filter((sc) => {
    if (pack === "pilot_s1_7") return sc.scenarioId === "PILOT_S1_DAILY";
    if (pack === "pilot_s2_7") return sc.scenarioId === "PILOT_S2_PIVOT";
    return true;
  });

  const cells: PilotCellSpec[] = [];
  for (const sc of scenarios) {
    for (const arm of PILOT_ARM_ORDER) {
      cells.push(buildPilotCellForScenarioArm(sc, arm, 1));
    }
  }
  return cells;
}

export function getPilotDatasetFingerprint(): string {
  const cells = buildPilotCells("pilot_all_14");
  return sha12(
    JSON.stringify({
      systemPromptHash: sha12(PILOT_PROSE_SYSTEM_PROMPT),
      cells: cells.map((c) => ({
        cellId: c.cellId,
        fullPromptHash: c.fullPromptHash,
      })),
    })
  );
}
