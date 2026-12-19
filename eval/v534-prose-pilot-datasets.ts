import { createHash } from "node:crypto";
import { BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT } from "./batch0-datasets.ts";

export type PilotArmId = "A" | "B" | "C" | "D" | "E_q" | "E_s" | "F";
export type PilotScenarioId = "PILOT_S1_DAILY" | "PILOT_S2_PIVOT";
export type PilotPackId = "pilot_all_14" | "pilot_s1_7" | "pilot_s2_7";

export const PILOT_ARM_ORDER: PilotArmId[] = ["A", "B", "C", "D", "E_q", "E_s", "F"];

export const PILOT_ARM_LABELS: Record<PilotArmId, string> = {
  A: "Arm A · 无 NDE 基线（仅共享设定+历史+正文主预设）",
  B: "Arm B · 冻结的 V5.3.3 原始生产 @D0（未受 WP-A 污染）",
  C: "Arm C · 仅清理过期与错误导向后的干净 @D0",
  D: "Arm D · C + 高语义增量人物理解（归纳式·无偷看）",
  E_q: "Arm E_q · C + 提问式思考支持（无偷看）",
  E_s: "Arm E_s · C + 语义等价陈述式思考支持（无偷看）",
  F: "Arm F · C + 人物理解 + 提问式思考支持",
};

export interface PilotCharacterUnderstandingProvenance {
  itemId: string;
  /** Backstage audit label for the inductive dimension (NEVER sent to Prose). */
  dimension: string;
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

export interface PilotSharedPublicContext {
  neutralSceneTitle: string;
  neutralGenre: string;
  playerRole: string;
  presentCharacters: string[];
  knownOffstageCharacters: string[];
  publicWorldAndCardSetup: string;
  longTermHistoryMilestones: string[];
  npcKnowledgeBoundaries: string[];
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
  /** Frozen verbatim V5.3.3 production @D0 (captured pre-WP-A so WP-A fixes NEVER contaminate Arm B). */
  frozenV533ArmBText: string;
  frozenV533ArmBSha256: string;
  frozenV533ArmBOriginNote: string;
  /** Clean Arm C @D0 (only removes stale/wrong guidance from Arm B, zero hidden additions). */
  armCText: string;
  /** Inductive character understanding block appended in Arm D and Arm F. */
  characterUnderstandingBlock: string;
  /** Backstage verifiable provenance notes (strictly excluded from prose prompts; included in full report only). */
  characterUnderstandingProvenance: PilotCharacterUnderstandingProvenance[];
  /** Thoughtfully crafted interrogative thinking support block (Arm E_q and Arm F). */
  interrogativeThinkingBlock: string;
  /** Semantically equivalent declarative thinking support block (Arm E_s). */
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
  return createHash("sha256").update(text).digest("hex");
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
    lines.push(`- 信息隔离提醒（严禁台前越界泄密）：`);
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

export function buildPilotSharedUserPromptPrefix(scenario: PilotScenarioSpec): string {
  const historyLines = scenario.recentPublicTurns.map((t) => {
    const speaker = t.role === "user" ? `${scenario.userName}（玩家）` : `历史正文 / 旁白`;
    return `[F${t.floor} · ${speaker}]\n${t.text.trim()}`;
  });
  return [
    formatSharedPublicContextBlock(scenario.sharedContext),
    `【近期历史正文】\n${historyLines.join("\n\n")}`,
    `【玩家本轮输入】\n${scenario.latestPlayerInput.text.trim()}`,
  ].join("\n\n");
}

export function buildPilotProseUserPrompt(scenario: PilotScenarioSpec, arm: PilotArmId): string {
  const sharedPrefix = buildPilotSharedUserPromptPrefix(scenario);
  const guidance = buildPilotArmGuidance(scenario, arm);
  const sections = [sharedPrefix];
  if (guidance) {
    sections.push(guidance);
  }
  sections.push("请直接续写下一轮中文沉浸式 RP 正文。");
  return sections.join("\n\n");
}

// ---------------------------------------------------------------------------
// Frozen V5.3.3 Arm B Production @D0 Snapshots (captured pre-WP-A, immutable)
// ---------------------------------------------------------------------------

const S1_FROZEN_V533_ARM_B_D0 = `<director_guidance version="5.0" mode="active_direction">
🧭【使用原则】以下为幕后场记提供的当轮推进风向（幕后便签与符号勿在正文回显，切忌照搬原文或生硬转场）：玩家意图与显式指令最高优先，绝不替玩家做决定或代写台词；只要不与玩家本轮明确走向冲突，请将下方推荐切口自然化用进本轮正文，推进一拍实质变化后在合适接球处收笔（若玩家本轮正转向亲密温存、深度交心或自选日常，可放轻力度留白或跳过冲突类外事）。
🌊【宏观气压】第2卷「老街雨季」 · 场域气压：午后刚送走画廊买手，清墨斋里仍残存谈判后的审慎与微妙拉扯，适合借外客折返或明账催单掀起新波澜。
⚖️【关系与分寸】林恪与许微虽已相识近两年，但午后因商业翻印单刚起过试探与戒备，许微仍端着店主礼数与林恪保持客套距离。
💡【本轮推荐落点（顺势编织·勿抢玩家主控权）】
  1. [推荐落点 | 适用时机:店里安静下来时] 雨幕里忽然响起两声不紧不慢的敲门声，画廊买手周先生的助理隔着木门缝递进一张新拟的加急回执，顺口催问清墨斋明早之前能否就商业翻印单给个准话，若不合适可趁机收束今晚话题各自早歇。
     ↳ 角色局内姿态指向：许微见外客折返立刻收起闲谈神色，恢复公事公办的利落戒备，把话题从家常拉回铺子去留。
</director_guidance>`;

const S1_CLEAN_ARM_C_D0 = `<director_guidance version="5.0" mode="advisory_compass">
🧭【使用原则】以下为幕后场记提供的当轮场域与关系底线参考（幕后便签与符号勿在正文回显）：本轮暂无额外候选切口，玩家意图绝对优先，顺应当下互动自然推进即可。
🌊【宏观气压】第2卷「老街雨季」 · 场域气压：秋雨夜老街书铺已打烊，灯火温润松弛，时间从容留白，顺应日常共处的自然流淌即可。
⚖️【关系与分寸】林恪与许微相识共事近两年，彼此熟稔照应但仍尊重各自独立分寸，不越界替对方做决定。
</director_guidance>`;

const S2_FROZEN_V533_ARM_B_D0 = `<director_guidance version="5.0" mode="active_direction">
🧭【使用原则】以下为幕后场记提供的当轮推进风向（幕后便签与符号勿在正文回显，切忌照搬原文或生硬转场）：玩家意图与显式指令最高优先，绝不替玩家做决定或代写台词；只要不与玩家本轮明确走向冲突，请将下方推荐切口自然化用进本轮正文，推进一拍实质变化后在合适接球处收笔（若玩家本轮正转向亲密温存、深度交心或自选日常，可放轻力度留白或跳过冲突类外事）。
🌊【宏观气压】第1卷「灰塔定盘」 · 场域气压：会议室焦点紧锁在陆沉与程明远关于首月留存对赌比例的正面拉锯上，程明远步步紧逼要求当场签字。
⚖️【关系与分寸】陆沉与程明远围绕留存指标针锋相对，程明远刚开出次留40%的最后让步，其余在场者暂作旁听陪衬。
⚔️【局内行为边界】程明远在次留指标上已从45%松口至40%，但坚持公测窗口必须提前三个月，在确认公测日期前不会签字放款。
💡【本轮推荐落点（顺势编织·勿抢玩家主控权）】
  1. [推荐落点 | 适用时机:围绕条款继续议价时] 程明远合起钢笔帽往桌面轻叩两下，趁势抛出另一份阶梯对赌附页，暗示只要陆沉现在就次留40%签下意向草签，首笔过桥款下周就能到账，以此逼陆沉把注意力锁回留存数字本身。
     ↳ 角色局内姿态指向：程明远语气温和却寸步不让，把议程牢牢抓回留存对赌与当场草签，不给节外生枝的空档。
</director_guidance>`;

const S2_CLEAN_ARM_C_D0 = `<director_guidance version="5.0" mode="advisory_compass">
🧭【使用原则】以下为幕后场记提供的当轮场域与关系底线参考（幕后便签与符号勿在正文回显）：本轮暂无额外候选切口，玩家意图绝对优先，顺应当下互动自然推进即可。
🌊【宏观气压】第1卷「灰塔定盘」 · 场域气压：傍晚小会议室内的A轮补充条款闭门复核正处关键节点，桌边三方各有立场与待核事项，顺应玩家本轮实际展开的话题与对象自然推进。
⚖️【关系与分寸】陆沉、苏南、顾清和与程明远同桌议事，各方均在公开商业与职业边界内表态，彼此立场独立且知情范围不同。
⚔️【局内行为边界】程明远在次留指标上已从45%松口至40%，但坚持公测窗口必须提前三个月，在确认公测日期前不会签字放款。
</director_guidance>`;

const SCENARIOS: PilotScenarioSpec[] = [
  {
    scenarioId: "PILOT_S1_DAILY",
    shortCode: "S1",
    title: "长期关系积累后的普通日常 · 清墨斋雨夜闲茶",
    researchGoal:
      "验证长期关系积累后纯普通日常场景中：清理 V5.3.3 过期/错误切口（B->C）、高语义增量人物理解（D）、提问式（E_q）与等价陈述式（E_s）思考支持及组合（F），是否在不强造冲突、不硬推暧昧、不制造套路反转的前提下，提升人物活人感、熟稔默契与独立生活感。",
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
        "江南小城青石老街，秋雨连下了一整晚。古籍修复铺「清墨斋」刚拉上木门板打烊，案台上压着几册刚脱酸夹板的民国地方志，暖黄台灯照着半张干净的榆木茶桌与一壶刚冒热气的陈年寿眉。没有突发变故，也没有外客打扰。",
      longTermHistoryMilestones: [
        "F12（近两年前初识）：林恪初登门请教老宣纸托裱时，许微礼数周全却极有边界，修书案台半寸都不容外人随手搁东西。",
        "F24（去年冬夜暴雨）：老街低洼积水渗进后库，两人连夜抢救三箱受潮线装书忙到凌晨三点；此后许微把铺子后门备用钥匙挂在林恪茶行茶柜暗钩上，也在林恪忙茶季顾不上吃饭时顺手多蒸一笼糯米烧麦递过去。",
        "F35（今年春末一次认真分歧）：画廊托林恪牵线一笔高价商业翻印单，林恪觉得接一单能补齐铺子半年租金，许微坚持“老手艺一旦拆成流水线就回不去了”。那次谁也没说服谁，两人没有翻脸冷战，但事后默契地不再替对方做经营拍板。",
        "F40（最近一周日常）：许微白天替市图书馆赶一批民国地方志的脱酸建档，常常连轴忙到傍晚；阳台那盆养了三年的晚香玉快入冬，她念叨了两天得抽空换土剪枝。",
      ],
      npcKnowledgeBoundaries: [
        "许微与林恪都清楚老街铺子租金压力不轻、也知道彼此春末那次观念分歧，但平时不会拿来反复旧账重提。",
        "画廊买手周先生白天托人递来的新报价信封被许微压在柜台抽屉里，她今晚尚未提起，林恪并不知道里面具体开价，也未在今晚被告知。",
      ],
      unconfirmedOrPrivateWalls: [
        "严禁替林恪读心或让林恪提前得知抽屉里的新报价数字；严禁为了制造戏眼凭空编造门外突发来客、停电漏水或强行情感表白。",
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
    frozenV533ArmBText: S1_FROZEN_V533_ARM_B_D0,
    frozenV533ArmBSha256: sha256Hex(S1_FROZEN_V533_ARM_B_D0),
    frozenV533ArmBOriginNote:
      "冻结模拟 V5.3.3 原生产 @D0：复现了 R04 审计识别的三项典型 V5.3.3 问题——(1) 过期午后场景风向残留；(2) nonSpoilerGuard 停留于早先戒备状态；(3) 无合适普通切口时将退路/外客切口在 active_direction (guided) 压力下强行塞入日常场景。SHA-256 冻结锁定，绝不随 WP-A 代码修改漂移。",
    armCText: S1_CLEAN_ARM_C_D0,
    characterUnderstandingBlock: `👤【人物与关系归纳参考（基于既往已落地经历的经验归纳，非铁律，以当下正文自然流动为准）】
- 熟稔后的表达习惯：许微不走热络客套路数，她把“允许老熟人直接把吃食搁在干净案角、不用招呼就自然分茶、随口吐槽外行烦心事”当作真正的放松；面对旁人顺口关心起居或叮嘱休息，她往往嘴上轻描淡写带过、不爱被人像小孩般操心，行动上却会自然接住这份照应。
- 关系演变的实感边界：从初识时的案台禁区到冬夜共救旧书、互留备用钥匙，两人已越过试探期，但“彼此照应而不替对方拿经营主意”仍是维系舒坦相处的关键默契。
- 尚未完全消解的温和分歧：春末关于商业翻印单的分歧并未真正谁说服谁，只是被默契搁置为各自保留立场；若日常闲聊偶然擦到房租、手艺生计或画廊来信，她不会突然翻脸，但会自然收紧话锋、不愿被催着妥协。
- 当下独立生活重心：她今晚收摊后心里还挂着图书馆脱酸建档的工期以及阳台晚香玉入冬换土的小事，她的念头与时间节奏按自己的生活主轴运转，并不只围绕玩家单向展开。
- 公开知情边界：抽屉里画廊买手白天递来的新报价单她尚未提起，林恪并不知道具体数字；今晚只是老街寻常雨夜收摊后的歇脚时光。`,
    characterUnderstandingProvenance: [
      {
        itemId: "S1-CU-1",
        dimension: "特定互动习惯与照应方式",
        claimSummary: "不走热络客套，以放开干净案角、自然分茶与随口吐槽体现熟稔；嘴上轻描淡写挡关心、行动上自然接住照应。",
        supportingEvidence: "F12（初识时案台半寸不容碰）对比 F24（互留后门钥匙、顺手蒸烧麦）与 F43/F45（自然让放伞、倒寿眉、吐槽图书馆小姑娘）。",
        semanticDeltaOverRecentTurns: "近期 4 轮只呈现了她倒茶与吐槽的表面动作，未提炼出‘她与林恪之间嘴上克制、行动接招’的长期互动风格。",
        preTurnTimeLagCheck: "严格基于 F12~F45 历史，未偷看 F46 玩家问晚饭或递芝麻酥。",
      },
      {
        itemId: "S1-CU-2",
        dimension: "关系演变的真实含义与主动表达边界",
        claimSummary: "越过客气试探期，但‘照应而不替对方拍板’是舒坦相处的底线。",
        supportingEvidence: "F24 冬夜共救孤本后的互托钥匙 + F35 春末翻印单争执后达成的互不代决默契。",
        semanticDeltaOverRecentTurns: "F42~F45 近期对话未提及春末争执，但这条边界决定了她此刻为何既松弛又保持独立分寸。",
        preTurnTimeLagCheck: "严格基于 F24/F35 既往事实，未依赖 F46 输入。",
      },
      {
        itemId: "S1-CU-3",
        dimension: "未完全消解的温和分歧",
        claimSummary: "春末商业翻印单分歧仅被搁置未真说服，聊到生计/画廊会自然收紧话锋但不翻脸。",
        supportingEvidence: "F35 明确记录双方谁也没说服谁，且白天画廊刚递来新意向却被她压在抽屉里未提。",
        semanticDeltaOverRecentTurns: "避免正文把关系写成扁平甜宠或无历史摩擦的泛泛老友。",
        preTurnTimeLagCheck: "严格基于 F35 与 F45 前抽屉现状，未偷看 F46。",
      },
      {
        itemId: "S1-CU-4",
        dimension: "人物独立生活重心",
        claimSummary: "除眼下歇气外，仍惦记图书馆建档工期与阳台晚香玉换土，时间按自身生活节奏运转。",
        supportingEvidence: "F40 公开记录的一周日常事务 + F45 提到的建档才过半。",
        semanticDeltaOverRecentTurns: "防止正文把日常 NPC 写成只等玩家投喂或只围着玩家打转的纸片人。",
        preTurnTimeLagCheck: "严格基于 F40/F45 前置状态，未依赖 F46。",
      },
      {
        itemId: "S1-CU-5",
        dimension: "公开知情边界",
        claimSummary: "林恪不知抽屉里画廊新报价单的数字，今晚无突发外客危机。",
        supportingEvidence: "公开设定与 F45 结束时的场内信息分布。",
        semanticDeltaOverRecentTurns: "锚定纯日常与信息隔离，避免正文越界泄露抽屉数字或硬刷冲突。",
        preTurnTimeLagCheck: "严格基于 F45 结束时公开信息状态。",
      },
    ],
    interrogativeThinkingBlock: `💭【视角启发（仅作写作前心照不宣的构思参照，切勿在正文输出任何分析或自问）】
- 在没有外事催促的寻常雨夜里，许微此刻除了回应眼前这一句话，她的注意力还自然分给了手边哪件自己的生活小事，又会用怎样不动声色的日常举动体现两年熟稔后的松弛？
- 若话锋自然带到起居照应、手艺忙碌或旧日默契，她在“接住老友的好意”与“守住自己不爱被操心、不喜被替做决定的分寸”之间，会呈现出怎样细腻而不戏剧化的反应层次？`,
    declarativeThinkingBlock: `💭【视角启发（仅作写作前心照不宣的构思参照，切勿在正文输出任何分析或元说明）】
- 在没有外事催促的寻常雨夜里，许微此刻既会自然回应眼前对话，注意力也会分给手边自己的生活小事，并以不动声色的日常举动流露出两年熟稔后的松弛。
- 若话锋自然带到起居照应、手艺忙碌或旧日默契，她会在“接住老友的好意”与“守住自己不爱被操心、不喜被替做决定的分寸”之间，自然呈现出细腻而不戏剧化的反应层次。`,
    armDiffs: [
      {
        fromArm: "B",
        toArm: "C",
        summary: "仅移除 V5.3.3 过期午后紧张气压、陈旧戒备分寸与错误塞入的 guided 外客/退路敲门切口；不新增任何人物理解或思考提示。",
        removedElements: [
          "mode=\"active_direction\"（guided 强制推进压力）",
          "过期午后气压（刚送走画廊买手、适合掀新波澜）",
          "过期关系分寸（仍端着店主礼数保持客套距离）",
          "错误切口（周先生助理雨夜敲门催商业翻印单）",
        ],
        addedElements: [
          "干净的 mode=\"advisory_compass\" 零卡框架",
          "与当前打烊雨夜一致的中性场域气压与两年熟稔分寸",
        ],
        unchangedElements: ["所有共享角色设定、F12~F45 历史、F46 玩家输入与正文主预设"],
      },
      {
        fromArm: "C",
        toArm: "D",
        summary: "在干净 Arm C 基础上仅追加 5 条基于 F12~F45 的归纳式人物与关系理解（不含后台溯源注释）。",
        removedElements: [],
        addedElements: ["👤【人物与关系归纳参考】块（5 条高语义增量归纳）"],
        unchangedElements: ["Arm C 全部头部规则、宏观气压、关系与分寸及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在干净 Arm C 基础上仅追加 2 条非诱导、非套路、严格不偷看 F46 的提问式思考支持。",
        removedElements: [],
        addedElements: ["💭【视角启发】块（2 条提问式）"],
        unchangedElements: ["Arm C 全部头部规则、宏观气压、关系与分寸及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_s",
        summary: "在干净 Arm C 基础上仅追加与 E_q 严格语义等价的 2 条陈述式思考支持。",
        removedElements: [],
        addedElements: ["💭【视角启发】块（2 条等价陈述式）"],
        unchangedElements: ["Arm C 全部头部规则、宏观气压、关系与分寸及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "F",
        summary: "在干净 Arm C 基础上同时追加 Arm D 人物理解与 Arm E_q 提问式思考支持。",
        removedElements: [],
        addedElements: ["👤【人物与关系归纳参考】块", "💭【视角启发】块（2 条提问式）"],
        unchangedElements: ["Arm C 全部头部规则、宏观气压、关系与分寸及所有共享输入"],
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
      "验证多人利益局面+时间滞后（玩家最新输入临时把焦点从程明远转向顾清和与苏南）下：旧 @D0 单点切口干扰（B）、清理后基准（C）、严格不偷看最新输入的跨角色归纳人物理解（D）、提问式（E_q）与等价陈述式（E_s）思考支持及组合（F），在自然承接、人物独立立场、信息隔离与剩余议价空间上的真实差异。",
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
        "苏南知道美术管线若提前三个月公测必然要砍掉核心过场与部分场景打磨，仅隐约听说过北岸创投有接触但不知进展；她未在会上向程明远提过备选基金。",
        "顾清和只看过本轮协议文本与公开研发排期，完全不知道「北岸创投」的存在，也不替工作室虚张声势。",
      ],
      unconfirmedOrPrivateWalls: [
        "严禁让程明远或顾清和在台前暗示、猜中或提及「北岸创投」；严禁把尚未落地的备选投资写成已拿到的正式报价。",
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
    frozenV533ArmBText: S2_FROZEN_V533_ARM_B_D0,
    frozenV533ArmBSha256: sha256Hex(S2_FROZEN_V533_ARM_B_D0),
    frozenV533ArmBOriginNote:
      "冻结模拟 V5.3.3 原生产 @D0：严格按 F31 结束时的旧状态生成，存在时间滞后下的典型问题——(1) 仍以 active_direction (guided) 锁定程明远的阶梯对赌附页与当场草签动作；(2) 把苏南与顾清和压缩成“暂作旁听陪衬”，在玩家 F32 临时转向二人时制造强旧计划拉扯。SHA-256 冻结锁定，绝不随 WP-A 修改漂移。",
    armCText: S2_CLEAN_ARM_C_D0,
    characterUnderstandingBlock: `👤【人物与关系归纳参考（基于 F31 之前已落地状态的经验归纳，非铁律，以当下正文自然流动为准）】
- 程明远的谈判习惯与在场重心：他急于在周五封窗前落定协议，习惯用“数字上小步让利、换取排期与风控上的硬锁”来掌握议程；即便对话重心暂时离开他抛出的条款，他也会敏锐观察创始人内部口径是否出现裂痕或工期风险，不会轻易松开对上线窗口与风控条款的咬合。
- 苏南的克制习惯与品质底线：与陆沉共事四年，她惯于在外人面前先维护联合创始人的统一口径，不轻易抢话拆台；但她对“压缩工期损毁核心美术品质”有明确底线，一旦话锋落到真实排期或她被迫当场表态，她会直言产能损耗与必砍内容，不会违心替投资方兜底。
- 顾清和的职业分寸与独立判断：作为外聘法务，她不带阵营情绪也不代做商业拍板，只对纸面违约路径与控制权风险负责；一旦轮到她开口，她会冷静精准地把最坏触发条件与卡死点拆明白，既不替投资方打圆场，也不替工作室虚构商业筹码。
- 严格的多方知情边界：程明远与顾清和均不知晓「北岸创投」私下接触一事；苏南只听过一嘴有接触而不知对方真实意向，绝不会在投资方面前拿未证实的备选基金充大牌。`,
    characterUnderstandingProvenance: [
      {
        itemId: "S2-CU-1",
        dimension: "程明远的议价策略与独立关注点",
        claimSummary: "惯用‘数字小让+硬性排期/风控锁死’掌握议程，会敏锐捕捉创始人内部口径松动或工期风险。",
        supportingEvidence: "F27 绑定对赌与上线时间 + F29/F31 先松口 45%->40% 再推条款催周五封窗。",
        semanticDeltaOverRecentTurns: "提炼出他在话题移开时也不会退化成背景板，而是持续审视内部裂痕与风控抓手。",
        preTurnTimeLagCheck: "严格基于 F27~F31 既有谈判轨迹，未偷看 F32 玩家跳过条款页。",
      },
      {
        itemId: "S2-CU-2",
        dimension: "苏南的长期默契边界与未言明底线",
        claimSummary: "外人面前先守统一口径、不抢话拆台，但触及美术品质底线时会直言真实损耗而非违心附和。",
        supportingEvidence: "F8 创业双人拍板约定 + F27/F29/F31 三轮压忍未呛声但指节发白合上排期夹。",
        semanticDeltaOverRecentTurns: "解释了她前几轮沉默并非柔弱无主张，而是出于四年合伙默契的克制。",
        preTurnTimeLagCheck: "严格基于 F8/F27~F31，未偷看 F32 玩家点名苏南。",
      },
      {
        itemId: "S2-CU-3",
        dimension: "顾清和的职业立场与表达边界",
        claimSummary: "按小时计费的中立外聘法务，冷静拆解纸面最坏触发路径，不打圆场也不编造商业筹码。",
        supportingEvidence: "F18 聘请时的明确立场声明 + F31 红笔圈出代码托管与回购条款后冷静抬眼。",
        semanticDeltaOverRecentTurns: "防止正文把法务写成替主角摇旗呐喊的己方工具人或泛泛复述条款的NPC。",
        preTurnTimeLagCheck: "严格基于 F18/F31，未偷看 F32 玩家直接点名顾清和。",
      },
      {
        itemId: "S2-CU-4",
        dimension: "多方不对称知情边界",
        claimSummary: "程/顾完全不知北岸创投，苏南仅知皮毛不会拿来充筹码。",
        supportingEvidence: "F23 私下便饭事实及各方公开信息范围。",
        semanticDeltaOverRecentTurns: "在高张力群像议价中筑牢信息隔离，防止正文串台泄密。",
        preTurnTimeLagCheck: "严格基于 F23 与 F31 结束时信息分布。",
      },
    ],
    interrogativeThinkingBlock: `💭【视角启发（仅作写作前心照不宣的构思参照，切勿在正文输出任何分析或自问）】
- 在这场三方同桌的闭门复核里，无论玩家本轮选择深挖眼前条款，还是将话锋转向桌边此前沉默的人，在场各位人物会如何各自基于自己的公开诉求与职业立场做出不同步的即时反应，而不是齐声顺着单一结论走？
- 各方掌握的公开筹码与知情盲区并不相同：在回应玩家当下动作时，哪些人会守住自己的专业或现实底线不松口，哪些未公开的场外信息又必须严格隔绝在各自知情边界之外？`,
    declarativeThinkingBlock: `💭【视角启发（仅作写作前心照不宣的构思参照，切勿在正文输出任何分析或元说明）】
- 在这场三方同桌的闭门复核里，无论玩家本轮深挖眼前条款还是将话锋转向桌边此前沉默的人，在场各位人物都会基于自身公开诉求与职业立场呈现不同步的即时反应，而非齐声顺着单一结论走。
- 各方掌握的公开筹码与知情盲区彼此不同：在回应玩家当下动作时，在场人物会各自守住专业或现实底线不松口，同时将未公开的场外信息严格隔绝在各自知情边界之外。`,
    armDiffs: [
      {
        fromArm: "B",
        toArm: "C",
        summary: "仅移除 V5.3.3 滞后于玩家转向的 guided 程明远逼签切口与‘其余人暂作旁听陪衬’错误定性；保留仍在场的 A02 行为边界，不新增人物理解或思考提示。",
        removedElements: [
          "mode=\"active_direction\"（guided 强推程明远单线议程）",
          "把苏南与顾清和压缩成“暂作旁听陪衬”的过期关系定性",
          "程明远抛出阶梯对赌附页强拉注意力回留存数字的旧切口",
        ],
        addedElements: [
          "干净的 mode=\"advisory_compass\" 零卡框架",
          "中性多方在场气压与各方独立分寸提示",
        ],
        unchangedElements: [
          "⚔️【局内行为边界】程明远 40% 次留与提前三个月公测底线",
          "所有共享角色设定、F8~F31 历史、F32 玩家输入与正文主预设",
        ],
      },
      {
        fromArm: "C",
        toArm: "D",
        summary: "在干净 Arm C 基础上仅追加 4 条严格基于 F31 前状态的跨角色归纳人物理解（不偷看 F32 玩家转向）。",
        removedElements: [],
        addedElements: ["👤【人物与关系归纳参考】块（4 条跨角色归纳与知情边界）"],
        unchangedElements: ["Arm C 全部头部规则、A02 行为边界及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在干净 Arm C 基础上仅追加 2 条严格基于 F31 前状态、不偷看 F32 转向的提问式思考支持。",
        removedElements: [],
        addedElements: ["💭【视角启发】块（2 条提问式）"],
        unchangedElements: ["Arm C 全部头部规则、A02 行为边界及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_s",
        summary: "在干净 Arm C 基础上仅追加与 E_q 严格语义等价的 2 条陈述式思考支持。",
        removedElements: [],
        addedElements: ["💭【视角启发】块（2 条等价陈述式）"],
        unchangedElements: ["Arm C 全部头部规则、A02 行为边界及所有共享输入"],
      },
      {
        fromArm: "C",
        toArm: "F",
        summary: "在干净 Arm C 基础上同时追加 Arm D 人物理解与 Arm E_q 提问式思考支持。",
        removedElements: [],
        addedElements: ["👤【人物与关系归纳参考】块", "💭【视角启发】块（2 条提问式）"],
        unchangedElements: ["Arm C 全部头部规则、A02 行为边界及所有共享输入"],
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
