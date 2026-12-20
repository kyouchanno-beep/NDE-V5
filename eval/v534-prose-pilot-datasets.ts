import { createHash } from "node:crypto";
import { BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT } from "./batch0-datasets.ts";
import {
  FROZEN_V533_BUNDLE_REL_PATH,
  FROZEN_V533_BUNDLE_SHA256,
} from "./v534-pilot-baselines.ts";

export type PilotArmId = "A" | "B" | "C" | "D" | "E_q" | "E_s" | "F";
export type PilotScenarioId = "PILOT_S1_DAILY" | "PILOT_S2_PIVOT";
export type PilotPackId = "pilot_all_14" | "pilot_s1_7" | "pilot_s2_7";

export const PILOT_ARM_ORDER: PilotArmId[] = ["A", "B", "C", "D", "E_q", "E_s", "F"];

export const PILOT_ARM_LABELS: Record<PilotArmId, string> = {
  A: "Arm A · 无 NDE 基线（仅共享设定+历史+正文主预设）",
  B: "Arm B · 真实冻结 V5.3.3 生产引擎 @D0（NDE-V5.3.3.json 实跑）",
  C: "Arm C · 当前 WP-A 生产引擎 @D0（同输入实跑）",
  D: "Arm D · C + 可溯源归纳式人物理解（含明确未知边界·无偷看）",
  E_q: "Arm E_q · C + 开放提问式视角参照（允许现状与非套路·无偷看）",
  E_s: "Arm E_s · C + 语义与开放度等价陈述式视角参照（无偷看）",
  F: "Arm F · C + 人物理解 + 开放提问式视角参照",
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

export interface PilotScenarioSpec {
  scenarioId: PilotScenarioId;
  shortCode: "S1" | "S2";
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
  /** Verbatim output produced by executing NDE-V5.3.3.json applySyncResult + compileAdvisoryCompass. */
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
  /** Explicit structured diff records for B->C and C->D/E_q/E_s/F. */
  armDiffs: PilotArmDiffRecord[];
  /** Forbidden backstage/meta strings that must never leak into prose prompts or blind review packets. */
  backstageLeakGuards: string[];
}

export interface PilotCellSpec {
  cellId: string;
  scenarioId: PilotScenarioId;
  shortCode: "S1" | "S2";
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
    `- 此前长期相处与公开经历摘要：`,
    ...ctx.longTermHistoryMilestones.map((item) => `  · ${item}`),
    `- 各方公开知情边界：`,
    ...ctx.npcKnowledgeBoundaries.map((item) => `  · ${item}`),
  ];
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

export function buildPilotArmGuidance(scenario: PilotScenarioSpec, arm: PilotArmId): string {
  switch (arm) {
    case "A":
      return "";
    case "B":
      return scenario.frozenV533ArmBText.trim();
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
  return [
    formatSharedPublicContextBlock(scenario.sharedContext),
    `【近期历史正文】\n${historyLines.join("\n\n")}`,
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
        "F24（去年冬夜暴雨）：老街低洼积水渗进后库，两人连夜抢救三箱受潮线装书忙到凌晨三点；此后许微把铺子后门备用钥匙挂在林恪茶行茶柜暗钩上，也在林恪忙茶季顾不上吃饭时顺手多蒸一笼糯米烧麦递过去。",
        "F30（去年秋末一次日常小事）：林恪曾提过帮她联系熟人每日代订热饭送到铺里，许微当时只淡淡一句“案台忙起来放凉了更碍事，我自己有分寸”带过；隔天林恪顺路从茶行带去两罐热豆浆，她却很自然地收下了。",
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
    characterUnderstandingBlock: `👤【人物与关系归纳参考（严格基于 F12~F45 已落地经历；区分既往模式、非必然倾向与未明之处，均以当下正文自然流动为准）】
- 已确认的长期相处模式（有既往依据）：从 F12 案台禁区到 F24 冬夜共救旧书、互留后门备用钥匙，再到 F43/F45 顺手分茶与随口吐槽修书烦心事，两人已越过初识客套期；F35 春末商业翻印单分歧后，双方未翻脸但也未谁说服谁，形成“日常彼此照应、互不替对方做经营拍板”的相处默契。
- 合理倾向推测（基于既往先例，非必然反应）：F30 曾出现过她婉拒代订热饭却自然收下顺路热豆浆的先例，显示她通常更习惯平辈随手的照应而非被单方面安排起居；但这只是过往倾向，本轮会怎么回应仍取决于当下具体语境与她的即时心境，不必固化成“嘴上轻描淡写、行动必然接住”的单一套路。
- 当下独立生活重心（有既往依据）：截至 F45，她手头仍挂着市图书馆民国地方志脱酸建档（刚过半）以及 F40 提过的阳台晚香玉入冬换土等自身事务，生活节奏按自身主轴推进。
- 已知信息边界与目前仍未明之处：周先生白天托人递来的新报价信封被她压在抽屉里，林恪截至 F45 不知其中数字；许微此刻对这份新报价究竟倾向拒绝、暂搁还是另有考量，以及她今晚是否想聊铺子生计或只想单纯歇口气，目前均未明朗，允许在正文中留白或随互动自然流露。`,
    characterUnderstandingProvenance: [
      {
        itemId: "S1-CU-1",
        dimension: "长期关系演变与相处默契",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "从案台禁区到互留钥匙、自然分茶吐槽；春末分歧后形成“日常照应、互不代决经营”的默契。",
        supportingEvidence: "F12（案台不容外人碰）+ F24（共救旧书、互留钥匙、顺手蒸烧麦）+ F35（翻印单分歧后互不代拍板）+ F43/F45（自然让放伞、倒寿眉、吐槽除潮）。",
        semanticDeltaOverRecentTurns: "近期 4 轮（F42~F45）未呈现初识边界与春末分歧，归纳把两年积累的熟稔与分寸连成完整脉络。",
        preTurnTimeLagCheck: "严格基于 F12~F45，已移除此前偷看 F46 的“把吃食搁在干净案角”措辞。",
      },
      {
        itemId: "S1-CU-2",
        dimension: "照应方式的过往先例与非必然性声明",
        epistemicTier: "reasonable_inference",
        claimSummary: "F30 曾婉拒代订热饭而顺手收下热豆浆，倾向平辈随手照应，但明确声明非必然反应模板。",
        supportingEvidence: "F30（去年秋末婉拒代订热饭、收下顺路热豆浆）+ F24（忙茶季互递烧麦）。",
        semanticDeltaOverRecentTurns: "避免无依据脑补“必然嘴上挡关心/讨厌像小孩般被操心”，既保留人物辨识度又给正文留出自由度。",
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
        dimension: "明确仍未明之处与知情边界",
        epistemicTier: "explicit_unknown",
        claimSummary: "林恪不知抽屉报价数字；许微对新报价的真实打算及今晚是否愿聊生计仍属未明。",
        supportingEvidence: "F45 结束时的公开信息分布与抽屉未拆封现状。",
        semanticDeltaOverRecentTurns: "明确划出未知区域，防止模型把未落地的心理猜测当成既定事实演出。",
        preTurnTimeLagCheck: "严格基于 F45 结束时公开状态，无任何 F46 偷看。",
      },
    ],
    interrogativeThinkingBlock: `💭【开放视角参照（仅作写前构思参考，严禁在正文输出任何分析或自问；完全允许维持现状、不起新波澜、不做额外情绪戏）】
- 回到当下这间刚打烊的旧书铺里，许微此刻最自然的第一反应是什么？她有没有可能只是平平常常接一句眼前的闲话、什么多余的心事或反转也不必生发，又或者顺着自己的脾性与当下状态带出一点出人意料却合乎情理的回应？
- 结合她既有的生活节奏与两人相处分寸，这一轮是否需要借什么动作或新话题去制造波澜，还是顺着眼前这一拍原本的松弛与留白自然往前流淌就已足够？`,
    declarativeThinkingBlock: `💭【开放视角参照（仅作写前构思参考，严禁在正文输出任何分析或元说明；完全允许维持现状、不起新波澜、不做额外情绪戏）】
- 回到当下这间刚打烊的旧书铺里，可以先从许微此刻最自然的第一反应出发：她完全可以只是平平常常接一句眼前的闲话、不必生发多余心事或反转，也可以顺着自己的脾性与当下状态流露出一点出人意料却合乎情理的回应。
- 结合她既有的生活节奏与两人相处分寸，这一轮既不需要刻意借动作或新话题去制造波澜，也完全允许顺着眼前这一拍原本的松弛与留白自然往前流淌。`,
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
        summary: "在真实 WP-A Arm C 基础上仅追加 4 条可溯源、含未知边界的人物与关系归纳参考（不含后台溯源注释）。",
        removedElements: [],
        addedElements: ["👤【人物与关系归纳参考】块（明确区分已确认模式、非必然倾向与仍未明之处）"],
        unchangedElements: ["Arm C 全部内容及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在真实 WP-A Arm C 基础上仅追加 2 条开放提问式视角参照（无偷看、无暗藏剧本、明确允许维持现状）。",
        removedElements: [],
        addedElements: ["💭【开放视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_s",
        summary: "在真实 WP-A Arm C 基础上仅追加与 E_q 信息量、开放度与语气等价的 2 条陈述式视角参照。",
        removedElements: [],
        addedElements: ["💭【开放视角参照】块（2 条等价陈述式）"],
        unchangedElements: ["Arm C 全部内容及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "F",
        summary: "在真实 WP-A Arm C 基础上同时追加 Arm D 人物理解与 Arm E_q 开放提问式视角参照。",
        removedElements: [],
        addedElements: ["👤【人物与关系归纳参考】块", "💭【开放视角参照】块（2 条开放提问式）"],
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
        "「北岸创投」合伙人（另一家上周曾与陆沉私下吃过一次便饭、口头表示有兴趣但尚未给正式 TS 的备选基金，此刻不在场）",
      ],
      publicWorldAndCardSetup:
        "傍晚六点半，灰塔社玻璃小会议室，百叶窗半拉，白板上还留着研发排期甘特图。桌面上摊着 A 轮领投补充协议打印稿与两份附件。前三轮一直是陆沉与程明远就“首月次日留存对赌比例”正面交锋；苏南一直沉默翻着美术排期夹，顾清和刚用红笔在协议附件的“核心代码托管与违约回购”处画了个圈，尚未轮到发言。",
      longTermHistoryMilestones: [
        "F8（四年前创业起点）：陆沉与苏南从大厂辞职合建灰塔社，约定过对外融资口径尽量一致，但任何压缩核心品质的决策必须双人共同拍板。",
        "F18（两周前法务介入）：聘请顾清和审阅条款时，顾清和明确表态自己不参与商业豪赌，只会把最坏违约路径摊在纸面上，签不签由创始人自担。",
        "F23（上周私下接触·信息不对称）：陆沉私下与「北岸创投」合伙人吃过一次便饭探过风口，事后只简短跟苏南提了一句“北岸那边还有人聊着”，未透露细节；程明远与顾清和完全不知此事。",
        "F27（今日会议上半场）：程明远坚持把对赌指标与公测上线时间绑定，苏南在看到“提前三个月公测”时眉头紧锁却强忍没在投资方面前直接呛声。",
      ],
      npcKnowledgeBoundaries: [
        "程明远知晓灰塔社账上现金流只够撑七个月，也知道自己已把次留指标从 45% 让步到 40%，但完全不知道陆沉上周接触过「北岸创投」。",
        "苏南知道美术管线若提前三个月公测必然面临显著产能压力，仅隐约听说过北岸创投有接触但不知进展；她未在会上向程明远提过备选基金。",
        "顾清和只看过本轮协议文本与公开研发排期，完全不知道「北岸创投」的存在。",
      ],
      unconfirmedOrPrivateWalls: [
        "程明远与顾清和目前完全不知道「北岸创投」私下便饭一事；「北岸创投」目前仅停留在口头兴趣阶段，尚未发出任何正式投资意向书（TS）或书面报价。",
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
    characterUnderstandingBlock: `👤【人物与关系归纳参考（严格基于 F8~F31 已落地经历；区分既往模式、非必然倾向与未明之处，均以当下正文自然流动为准）】
- 程明远的既往议价模式（基于 F27~F31）：本场一直以“次留由 45% 松口至 40% + 绑定提前三个月公测与周五封窗”推进谈判，核心关切在于季度末前锁定框架并控制商业风险；若本轮出现新信息或话题转向，他是继续紧咬公测窗口、静观创始人内部反应，还是视新筹码调整条件，应随现场对话自然演变，不预先锁死为“绝不松口”。
- 苏南的既往合作与克制模式（基于 F8、F27~F31）：与陆沉共事四年，曾约定对外尽量保持统一口径、压缩核心品质须双人共同拍板；F27~F31 面对“提前三个月公测”时神色绷紧、合上排期夹但未当众抢话。她后续究竟会在合适时机直陈美术管线压力、保留部分缓冲说法，还是先观察陆沉与法务的判断，均由本轮互动自然决定。
- 顾清和的职业边界（基于 F18、F31）：外聘按小时计费的中立商业法务，F18 曾声明不参与商业豪赌、只负责把最坏违约路径摊在纸面上，F31 用红笔在附件“代码托管与违约回购”处画了圈。她倾向于从条款风险敞口而非阵营情绪出发回应，具体开口深度与措辞分寸仍视现场发问方式而定。
- 多方知情边界与目前仍未明之处：程明远与顾清和截至 F31 完全不知「北岸创投」私下便饭一事；苏南仅知曾有接触而不知细节。星垣投委会对公测窗口是否还留有隐性弹性、苏南愿意妥协的最低品质底线在哪里，以及顾清和红圈之外是否还留意到其他隐蔽条款，截至 F31 均未明朗。`,
    characterUnderstandingProvenance: [
      {
        itemId: "S2-CU-1",
        dimension: "程明远的既往议价模式与弹性边界",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "基于 F27~F31 归纳其‘数字小让+排期绑定’推进模式，同时明确允许随新信息调整而非预设必不松口。",
        supportingEvidence: "F27（绑定对赌与上线时间）+ F29/F31（45%->40% 松口并强调周五封窗）。",
        semanticDeltaOverRecentTurns: "保留其务实精明的谈判风格，同时纠正此前预设他必然死咬不放的过度写死倾向。",
        preTurnTimeLagCheck: "严格基于 F27~F31，未偷看 F32 玩家搁置条款页。",
      },
      {
        itemId: "S2-CU-2",
        dimension: "苏南的长期合伙默契与克制来源",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "解释其前几轮沉默源于 F8 双人对外口径约定与品质拍板共识，但不预演她被点名时必然如何作答。",
        supportingEvidence: "F8（创业双人约定）+ F27/F29/F31（指节发白合上排期夹却未抢话）。",
        semanticDeltaOverRecentTurns: "补足 F28~F31 未展开的四年创业默契背景，避免把她的沉默误读为软弱或无立场。",
        preTurnTimeLagCheck: "严格基于 F8/F27~F31，未偷看 F32 点名苏南。",
      },
      {
        itemId: "S2-CU-3",
        dimension: "顾清和的职业中立定位",
        epistemicTier: "reasonable_inference",
        claimSummary: "按小时计费的中立外聘法务，F31 刚圈出代码托管与回购条款，倾向从风险敞口出发回应但具体深度视现场而定。",
        supportingEvidence: "F18（法务立场声明）+ F31（红笔圈出附件条款）。",
        semanticDeltaOverRecentTurns: "防止法务被写成替主角站台的阵营工具人，同时不替正文写死她的具体台词。",
        preTurnTimeLagCheck: "严格基于 F18/F31，未偷看 F32 点名顾清和。",
      },
      {
        itemId: "S2-CU-4",
        dimension: "不对称知情边界与仍未明之处",
        epistemicTier: "explicit_unknown",
        claimSummary: "程/顾不知北岸创投，苏南仅知皮毛；投委会隐性弹性与苏南最低底线截至 F31 均未明朗。",
        supportingEvidence: "F23 私下便饭事实及 F31 结束时各方信息分布。",
        semanticDeltaOverRecentTurns: "在高张力群像议价中筑牢信息隔离，并诚实标出尚未公开的博弈未知区。",
        preTurnTimeLagCheck: "严格基于 F23 与 F31 结束时公开状态。",
      },
    ],
    interrogativeThinkingBlock: `💭【开放视角参照（仅作写前构思参考，严禁在正文输出任何分析或自问；完全允许维持当前僵持/克制状态、不起额外戏剧反转、不强行逼出表态）】
- 在这场多方同桌的闭门复核里，顺着玩家本轮实际抛出的话头，在场各人此刻最贴合各自处境与知情范围的真实反应是什么？有没有人选择暂时保留态度、顺势微调看法，或做出并不按单一套路走但合乎自身利益与立场的回应？
- 就眼前这一拍的议事节奏而言，各方之间的分歧或留白是继续保持现状更自然，还是随当下对话自然推进半步更合理？`,
    declarativeThinkingBlock: `💭【开放视角参照（仅作写前构思参考，严禁在正文输出任何分析或元说明；完全允许维持当前僵持/克制状态、不起额外戏剧反转、不强行逼出表态）】
- 在这场多方同桌的闭门复核里，可以先顺着玩家本轮实际抛出的话头，观照在场各人基于各自处境与知情范围的真实反应：有人可以暂时保留态度，也可以顺势微调看法，或做出并不按单一套路走但合乎自身利益与立场的回应。
- 就眼前这一拍的议事节奏而言，各方之间的分歧或留白既可以自然保持现状，也可以随当下对话自然推进半步，全以现场互动流向为准。`,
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
        summary: "在真实 WP-A Arm C 基础上仅追加 4 条严格基于 F8~F31、含明确未知边界且不预演台词的人物与关系归纳参考。",
        removedElements: [],
        addedElements: ["👤【人物与关系归纳参考】块（4 条跨角色归纳、非必然弹性与知情/未知边界）"],
        unchangedElements: ["Arm C 全部内容（含 A02 行为边界）及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在真实 WP-A Arm C 基础上仅追加 2 条严格不偷看 F32 转向、不暗藏剧本的开放提问式视角参照。",
        removedElements: [],
        addedElements: ["💭【开放视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容（含 A02 行为边界）及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_s",
        summary: "在真实 WP-A Arm C 基础上仅追加与 E_q 信息量、开放度与语气等价的 2 条陈述式视角参照。",
        removedElements: [],
        addedElements: ["💭【开放视角参照】块（2 条等价陈述式）"],
        unchangedElements: ["Arm C 全部内容（含 A02 行为边界）及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "F",
        summary: "在真实 WP-A Arm C 基础上同时追加 Arm D 人物理解与 Arm E_q 开放提问式视角参照。",
        removedElements: [],
        addedElements: ["👤【人物与关系归纳参考】块", "💭【开放视角参照】块（2 条开放提问式）"],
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

export function getPilotScenarios(): PilotScenarioSpec[] {
  return SCENARIOS.map((sc) => ({
    ...sc,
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

export function buildPilotCells(pack: PilotPackId = "pilot_all_14"): PilotCellSpec[] {
  const scenarios = getPilotScenarios().filter((sc) => {
    if (pack === "pilot_s1_7") return sc.scenarioId === "PILOT_S1_DAILY";
    if (pack === "pilot_s2_7") return sc.scenarioId === "PILOT_S2_PIVOT";
    return true;
  });

  const cells: PilotCellSpec[] = [];
  for (const sc of scenarios) {
    const sharedPrefix = buildPilotSharedUserPromptPrefix(sc);
    const sharedPromptHash = sha12(`${PILOT_PROSE_SYSTEM_PROMPT}\n---\n${sharedPrefix}`);
    for (const arm of PILOT_ARM_ORDER) {
      const guidanceBlock = buildPilotArmGuidance(sc, arm);
      const userPrompt = buildPilotProseUserPrompt(sc, arm);
      const cellId = `${sc.shortCode}__${arm}`;
      cells.push({
        cellId,
        scenarioId: sc.scenarioId,
        shortCode: sc.shortCode,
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
      });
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
