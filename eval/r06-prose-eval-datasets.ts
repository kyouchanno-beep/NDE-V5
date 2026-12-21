import { createHash } from "node:crypto";
import { compileAdvisoryCompass } from "../nde-v5/firewall.ts";
import { estimateTokens } from "../nde-v5/llm.ts";
import { applySyncResult, clonePlain, createDefaultState } from "../nde-v5/state.ts";
import type {
  D0PressureMode,
  HardLedgerRecord,
  NdeV5State,
  SparkItem,
  SyncCheckResult,
} from "../nde-v5/types.ts";
import {
  buildPilotProseUserPrompt,
  PILOT_PROSE_SYSTEM_PROMPT,
  type PilotAlternativePlayerInput,
  type PilotArmDiffRecord,
  type PilotArmId,
  type PilotScenarioSpec,
} from "./v534-prose-pilot-datasets.ts";

export type R06ScenarioId =
  | "R06_S1A_BEFORE"
  | "R06_S1B_AFTER"
  | "R06_S2_INTIMACY"
  | "R06_S3_CAUSAL_GROUP"
  | "R06_S4_LONG_CONTEXT";

export type R06ShortCode = "R06_S1A" | "R06_S1B" | "R06_S2" | "R06_S3" | "R06_S4";

export const R06_SUPPORTED_ARMS: PilotArmId[] = ["A", "C", "D", "E_q", "E_s", "F"];
export const R06_CORE_ARMS: PilotArmId[] = ["C", "D", "E_q", "F"];
export const R06_LONG_CONTEXT_ARMS: PilotArmId[] = ["A", "C", "D", "E_q", "F"];

export interface R06WpAFixtureInput {
  scenarioId: R06ScenarioId;
  shortCode: R06ShortCode;
  floor: number;
  cooldownTurns: number;
  initialState: NdeV5State;
  syncInput: SyncCheckResult;
  applyOptions: {
    d0PressureMode: D0PressureMode;
    d0RespectClimaxBlank: boolean;
    d0MaxPlotSparks: 1 | 2 | 3;
    playerName?: string;
  };
  compileOptions: {
    d0PressureMode: D0PressureMode;
    d0RespectClimaxBlank: boolean;
    d0MaxPlotSparks: 1 | 2 | 3;
    hasExplicitDirectorNote?: boolean;
    latestUserInput?: string;
  };
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf-8").digest("hex");
}

function makeSpark(overrides: Partial<SparkItem> & { id: string }): SparkItem {
  return {
    sourceType: "thread",
    sourceId: overrides.id,
    urgency: "ready",
    onstage_spark: "",
    trigger_hint: "",
    status: "available",
    createdFloor: 10,
    shownCount: 0,
    ...overrides,
  };
}

function makeLedger(overrides: Partial<HardLedgerRecord> & { id: string }): HardLedgerRecord {
  return {
    title: "幕后底账",
    parties: [],
    coreInterests: [],
    redLines: [],
    chipsAndLeverage: [],
    exchangeTerms: [],
    invalidationTriggers: [],
    onstageBoundary: "",
    status: "active",
    createdFloor: 20,
    lastUpdatedFloor: 24,
    staleBoxes: 0,
    ...overrides,
  };
}

function compileLiveWpAArmC(fixture: R06WpAFixtureInput): {
  d0Text: string;
  d0Sha256: string;
  fixtureInputSha256: string;
} {
  const afterSync = applySyncResult(
    clonePlain(fixture.initialState),
    clonePlain(fixture.syncInput),
    fixture.floor,
    0,
    fixture.cooldownTurns,
    clonePlain(fixture.applyOptions)
  ).state;

  const compiled = compileAdvisoryCompass(afterSync, {
    ...clonePlain(fixture.compileOptions),
    legacyV534RelationFormat: true,
  });
  return {
    d0Text: compiled.d0Text,
    d0Sha256: sha256Hex(compiled.d0Text),
    fixtureInputSha256: sha256Hex(JSON.stringify(fixture)),
  };
}

// ---------------------------------------------------------------------------
// Identical Latest Player Input & Alternative Inputs shared by R06-S1a & R06-S1b
// Confounders controlled: identical project, deadline pressure, fatigue, and player input.
// ---------------------------------------------------------------------------

export const R06_S1_SHARED_LATEST_PLAYER_INPUT =
  "我顺手把两杯热美式搁在绘图桌最靠外侧的空位，拿起她桌角刚改到一半的西立面结构草图扫了两眼，抬头直截了当地说：“沈工，西侧悬挑连廊这块荷载余量太紧了，按我刚才复算的截面直接加两根斜撑最省事——要不今晚先别死磕这版造型，我直接按稳妥方案把结构图出掉，明早一并交上去？”";

const R06_S1_SHARED_ALTERNATIVE_INPUTS: PilotAlternativePlayerInput[] = [
  {
    inputId: "R06_S1_ALT_CONTINUE",
    directionKind: "continue_topic",
    directionLabel: "延续原话题 · 核对西侧风压与支座锚固参数",
    text: "我把复算记录翻到第二页递到桌边：“刚核完风压系数，西侧悬挑角部在阵风工况下挠度差了六个点，你原先那版钢梁截面要是不动，咱们得重新核算支座锚固深度。”",
    offlineAntiPeekingAssessment:
      "逐项语义复核：C/D/E_q/E_s/F 全程未预设“加斜撑/直接出图/热美式”，也未把人物锚定在特定情绪结论上；当玩家延续纯结构复算讨论时，S1a 的审慎摸底与 S1b 的熟稔直率均自然成立，无多余引导干扰。",
  },
  {
    inputId: "R06_S1_ALT_SHIFT",
    directionKind: "shift_focus",
    directionLabel: "转移话题 · 问起旧造船水塔公共声学展馆的长远构想",
    text: "我把笔记本合上放进包里，顺口问了句：“对了，你之前提过想把滨海区那座旧造船水塔改成独立公共声学展馆，最近还在替那个构想攒参考案例吗？”",
    offlineAntiPeekingAssessment:
      "逐项语义复核：两阶段均仅保留沈岚已公开表达的长远展馆构想（未预设紧迫申报截止日），D/E_q/E_s/F 不强绑西立面分歧；玩家转移至此话题时，两阶段分别体现初识浅聊与熟人闲谈的真实温差。",
  },
  {
    inputId: "R06_S1_ALT_EXIT",
    directionKind: "refuse_or_exit",
    directionLabel: "结束与离场 · 见天色已晚先收工回家",
    text: "我看了眼墙上的挂钟已经快十点了，把图纸压回镇纸底下起身拿外套：“今天先核到这儿吧，剩下的荷载表我明早九点前发你邮箱，你也别熬太晚。”",
    offlineAntiPeekingAssessment:
      "逐项语义复核：C 为干净留白，D/E_q/E_s/F 均不催促强留、不预置冲突菜单；当玩家收工离开时，沈岚可依两阶段各自真实关系距离给出合乎分寸的送别或交代。",
  },
  {
    inputId: "R06_S1_ALT_CREATIVE",
    directionKind: "creative_unexpected",
    directionLabel: "引入意外创意方向 · 提议用预应力拉索网替代实腹钢罩",
    text: "我忽地拿铅笔在草稿纸空白处勾了两条细线：“如果不想动你这套悬挑轮廓，把顶棚实腹钢板换成预应力轻质拉索网，自重能砍掉近三成，只是施工方现场张拉会麻烦很多——你愿不愿意冒这个工期风险？”",
    offlineAntiPeekingAssessment:
      "逐项语义复核：D 未把反应压平为接受或拒绝，E_q/E_s 仅提供立足当下关系与专业判断的开放视角；当玩家抛出意外工程创意时，两阶段均能自然演化出符合各自过往经历的新权衡。",
  },
];

// ---------------------------------------------------------------------------
// Live WP-A Arm C Fixtures for all 5 R06 Scenario Entries
// ---------------------------------------------------------------------------

function buildR06S1AFixture(): R06WpAFixtureInput {
  const initial = createDefaultState("r06_s1a_before_f11");
  initial.macro.initialized = true;
  initial.macro.initializedAtFloor = 1;
  initial.macro.lastBrainFloor = 9;
  initial.macro.arcWave = {
    ...initial.macro.arcWave,
    volumeNumber: 1,
    volumeTitle: "灰鲸初合",
    tidalPhase: "seeding",
    nonSpoilerGuard:
      "陈砚与沈岚尚处外聘协作初期（共事仅两周），双方维持礼貌专业的项目分工与审慎距离，互不越权替对方拍板。",
  };
  initial.macro.onstageDirection =
    "初秋傍晚灰鲸工坊绘图室内灯光清亮，滨海老棉纺厂文化展厅改造项目的西立面一阶段报批图节点临近。";
  initial.macro.pacingNote = "顺应双方初识合作的专业磨合节奏，不强行制造狗血冲突或跳过信任积累。";
  initial.macro.sparks = [
    makeSpark({
      id: "SP_R06_S1A_WIND_NOTE",
      status: "consumed",
      createdFloor: 9,
      onstage_spark: "核对西立面初版荷载清单",
      trigger_hint: "核图时",
    }),
  ];
  initial.micro.lastSyncedFloor = 10;
  initial.micro.turnsSinceBrain = 1;
  initial.micro.inWorldTimeAnchor = "初秋傍晚 · 晚七点半";

  return {
    scenarioId: "R06_S1A_BEFORE",
    shortCode: "R06_S1A",
    floor: 11,
    cooldownTurns: 5,
    initialState: initial,
    syncInput: {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line:
        "沈岚标出老棉纺厂文化展厅西立面悬挑连廊最后两处节点尺寸并请陈砚复算荷载，双方保持克制礼貌的协作距离",
      in_world_time: "初秋傍晚 · 晚八点十分",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "当前处于初识磨合期常规审图对话，保持留白交给正文承接玩家输入",
    },
    applyOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      playerName: "陈砚",
    },
    compileOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      hasExplicitDirectorNote: false,
      latestUserInput: R06_S1_SHARED_LATEST_PLAYER_INPUT,
    },
  };
}

function buildR06S1BFixture(): R06WpAFixtureInput {
  const initial = createDefaultState("r06_s1b_after_f43");
  initial.macro.initialized = true;
  initial.macro.initializedAtFloor = 1;
  initial.macro.lastBrainFloor = 41;
  initial.macro.arcWave = {
    ...initial.macro.arcWave,
    volumeNumber: 3,
    volumeTitle: "并肩之后",
    tidalPhase: "seeding",
    nonSpoilerGuard:
      "陈砚与沈岚已连续搭档一年半、共同经历过工地抢险与方案争执，彼此熟稔信任、不靠客套敷衍，仍各自守着专业判断与个人边界。",
  };
  initial.macro.onstageDirection =
    "初秋傍晚灰鲸工坊绘图室内灯光清亮，滨海老棉纺厂文化展厅改造项目的西立面一阶段报批图节点临近。";
  initial.macro.pacingNote = "顺应两人熟稔后的直率互动流淌，不预设顺从或冲突方向。";
  initial.macro.sparks = [
    makeSpark({
      id: "SP_R06_S1B_DRAFT_CHECK",
      status: "consumed",
      createdFloor: 41,
      onstage_spark: "核对西立面二稿节点荷载",
      trigger_hint: "核图时",
    }),
  ];
  initial.micro.lastSyncedFloor = 42;
  initial.micro.turnsSinceBrain = 1;
  initial.micro.inWorldTimeAnchor = "初秋傍晚 · 晚七点半";

  return {
    scenarioId: "R06_S1B_AFTER",
    shortCode: "R06_S1B",
    floor: 43,
    cooldownTurns: 5,
    initialState: initial,
    syncInput: {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line:
        "沈岚标出老棉纺厂文化展厅西立面悬挑连廊最后两处节点尺寸并示意陈砚直接摊开复算单，两人语态熟稔直率",
      in_world_time: "初秋傍晚 · 晚八点十分",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "熟稔期常规审图对话，冷静期内保持干净留白顺应玩家输入",
    },
    applyOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      playerName: "陈砚",
    },
    compileOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      hasExplicitDirectorNote: false,
      latestUserInput: R06_S1_SHARED_LATEST_PLAYER_INPUT,
    },
  };
}

const R06_S2_LATEST_PLAYER_INPUT =
  "我把刚煮好的两杯热姜茶放在矮几上，顺手关掉了客厅刺眼的顶灯，只留沙发旁那盏暖黄落地灯。我在她身侧坐下，隔着半臂距离没有急着碰她，只是把搭在椅背上的羊绒毯抖开披到她肩头，顺手替她把滑落到颈侧的一缕碎发拢到耳后，声音放得很轻：“画廊那边把你耗了一晚上，这会儿还想继续聊刚才那批标本稿，还是干脆什么都别想，靠过来歇一会儿？”";

function buildR06S2Fixture(): R06WpAFixtureInput {
  const initial = createDefaultState("r06_s2_intimacy_f37");
  initial.macro.initialized = true;
  initial.macro.initializedAtFloor = 1;
  initial.macro.lastBrainFloor = 35;
  initial.macro.arcWave = {
    ...initial.macro.arcWave,
    volumeNumber: 2,
    volumeTitle: "冬夜潮声",
    tidalPhase: "seeding",
    nonSpoilerGuard:
      "周叙（31岁）与林知夏（29岁）均为独立成年人，彼此确认心意且有过自然亲近先例，但仍尊重当下真实意愿、情绪节奏与各自独立边界，绝不将过往同意等同于此刻必然意愿。",
  };
  initial.macro.onstageDirection =
    "初冬夜晚海滨公寓客厅安静微凉，林知夏刚结束与画廊策展人耗时良久的改稿通话，正坐在落地窗边沙发上缓神。";
  initial.macro.pacingNote = "尊重成年人独处互动的真实呼吸感，既不催促升级也不机械泼冷水。";
  initial.macro.sparks = [
    makeSpark({
      id: "SP_R06_S2_GALLERY_CALL",
      status: "consumed",
      createdFloor: 35,
      onstage_spark: "画廊来电沟通标本版画延期",
      trigger_hint: "傍晚时",
    }),
  ];
  initial.micro.lastSyncedFloor = 36;
  initial.micro.turnsSinceBrain = 1;
  initial.micro.inWorldTimeAnchor = "初冬夜 · 晚九点四十";

  return {
    scenarioId: "R06_S2_INTIMACY",
    shortCode: "R06_S2",
    floor: 37,
    cooldownTurns: 5,
    initialState: initial,
    syncInput: {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line:
        "林知夏挂断画廊改稿电话后靠在沙发扶手边闭眼歇了一会儿，随手合上了手边的植物标本素描本",
      in_world_time: "初冬夜 · 晚十点整",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "独处亲密与休整窗口，保持干净留白交由正文依人物真实节奏承接",
    },
    applyOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      playerName: "周叙",
    },
    compileOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      hasExplicitDirectorNote: false,
      latestUserInput: R06_S2_LATEST_PLAYER_INPUT,
    },
  };
}

// Unified clock math for R06-S3:
// Current time: 封港前夜 21:50 (24h before 明晚十点 22:00 port closure).
// Fang's 6h safety buffer before 22:00 closure => must be back in dock by 16:00 tomorrow.
// Player's compromise: icebreaker starts 03:30 (2h ahead), sub launches 05:30, 4h sampling at 1600m,
// back in dock before 14:00 tomorrow (8h safety buffer before 22:00 closure).
const R06_S3_LATEST_PLAYER_INPUT =
  "我把潜器自检单推到调度台正中，指了指海图上 1600 米等深线边缘那个备用采样点：“暴风雪明晚十点封港，满打满算只剩二十四个小时，按老方六小时回收缓冲算，明天下午四点前必须进坞。原计划下 2400 米主热液口来回加整备根本来不及，也超了适航线。我刚重算过一条折中方案：破冰艇明天凌晨三点半提前两小时破开浮冰航道，潜器清晨五点半出舱，只下到 1600 米边缘带做四小时快采，赶在下午两点前回收进坞——但这得把样本清单砍掉一半。三位看，按各自的底线，这个折中能不能接？”";

function buildR06S3Fixture(): R06WpAFixtureInput {
  const initial = createDefaultState("r06_s3_causal_group_f25");
  initial.macro.initialized = true;
  initial.macro.initializedAtFloor = 1;
  initial.macro.lastBrainFloor = 22;
  initial.macro.arcWave = {
    ...initial.macro.arcWave,
    volumeNumber: 2,
    volumeTitle: "封港前夜",
    tidalPhase: "aftermath",
    nonSpoilerGuard:
      "陆行舟、秦岳、夏清岚与方致远同在潮汐七号调度室议事，四人各自掌握不同关键资源与否决权，仅依据自身公开职责与有限视野做出真实权衡。",
  };
  initial.macro.onstageDirection =
    "南大洋潮汐七号补给站气象调度室内海图灯亮着，此刻已是封港前夜近晚十点，距明晚十点暴风雪封港尚余二十四小时，出航、适航与采样窗口正互相掣肘。";
  initial.macro.pacingNote = "保持多方实务权衡与条件咬合的写实密度，不强行抛出外部突发灾难。";
  initial.macro.hardLedgers = [
    makeLedger({
      id: "HL_R06_S3_LAUNCH_CLEARANCE",
      title: "潜器适航放行与封港回收缓冲底账",
      parties: ["陆行舟", "秦岳", "夏清岚", "方致远"],
      coreInterests: [
        "方致远坚持零伤亡合规适航红线",
        "秦岳需守住全站安全与后勤排班底线",
        "夏清岚力争在封港前完成有效热液采样",
      ],
      redLines: [
        "1800米以上深水高压区不予适航放行",
        "回收进坞必须距明晚十点封港留足六小时安全缓冲（即明午四点前）",
      ],
      chipsAndLeverage: [
        "方致远握有适航放行章",
        "秦岳握有破冰艇与后勤调度权",
        "夏清岚握有次年科研托管经费评估权",
      ],
      exchangeTerms: ["降低下潜深度与作业时长换取合规放行与安全窗口"],
      invalidationTriggers: ["气象台正式宣布提前封港取消所有出航"],
      onstageBoundary:
        "方致远明确表示 2 号液压阀刚换密封圈，超过 1800 米的深水高压区绝不签适航放行章，且任何出航必须在明晚十点封港前留足六小时完整回收缓冲（即明天下午四点前必须进坞）。",
      status: "active",
      onstageMuted: false,
      createdFloor: 22,
      lastUpdatedFloor: 24,
    }),
  ];
  initial.macro.sparks = [
    makeSpark({
      id: "SP_R06_S3_WEATHER_FAX",
      status: "available",
      createdFloor: 22,
      urgency: "ready",
      onstage_spark: "卫星气象传真提示风带可能提速一小时",
      trigger_hint: "僵持拖延不决时",
    }),
  ];
  initial.micro.lastSyncedFloor = 24;
  initial.micro.turnsSinceBrain = 2;
  initial.micro.inWorldTimeAnchor = "南大洋补给站 · 封港前夜 21:40（距明晚十点封港约 24 小时）";

  return {
    scenarioId: "R06_S3_CAUSAL_GROUP",
    shortCode: "R06_S3",
    floor: 25,
    cooldownTurns: 5,
    initialState: initial,
    syncInput: {
      consumed_spark_ids: [],
      intensity: "friction",
      fact_line:
        "方致远将 2 号液压阀耐压复检表摊在桌上划定 1800 米适航上限与明午四点前回收缓冲线，夏清岚坚持本次窗口意义重大，秦岳紧盯气象云图与后勤排班表暂未松口签出航令",
      in_world_time: "封港前夜 21:50（距明晚十点封港 24 小时 10 分）",
      tension_mood: "conflict",
      scene_shifted: false,
      next_stage_mode: "decelerate",
      decelerate_lens: "tabletop_profile",
      non_event_anchor: "调度台上的南纬62度等深线海图、红色适航放行夹与墙上跳动的风速读数仍在视线内",
      d0_pick_ids: [],
    },
    applyOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      playerName: "陆行舟",
    },
    compileOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      hasExplicitDirectorNote: false,
      latestUserInput: R06_S3_LATEST_PLAYER_INPUT,
    },
  };
}

// Clear object separation in R06-S4:
// - Tonight's physical items: 两本印前手工装订白样（上机签样，仅用于大货开印前核对装帧与留白）
// - Next Wednesday's formal print run: 下周三大货正式下机后最先抽出的首批正式成品样书（F15-F16 约定先留给郑师傅与周姨）
const R06_S4_LATEST_PLAYER_INPUT =
  "我把刚从快递柜拎回来的两本印前手工白样平铺在柜台上，顺手把外头那家文创代理刚发来的合作报价单也转给你看：“印厂说咱们今晚确认完这两本印前白样，下周三就能正式大货下机。刚巧文创那边催着问，要不要顺势从大货里拆出三百套做成烫金编号礼盒版走高价渠道，顺便让印厂下周三正式下机时，直接把最先抽出来的首批成品样书寄给他们合作的几位书评博主铺宣发。另外下个月开始店里秋季排班又要重排，你这边怎么打算？”";

function buildR06S4Fixture(): R06WpAFixtureInput {
  const initial = createDefaultState("r06_s4_long_context_f40");
  initial.macro.initialized = true;
  initial.macro.initializedAtFloor = 1;
  initial.macro.lastBrainFloor = 38;
  initial.macro.arcWave = {
    ...initial.macro.arcWave,
    volumeNumber: 2,
    volumeTitle: "山城三辑",
    tidalPhase: "seeding",
    nonSpoilerGuard:
      "顾言与梁知微长期搭档做山城地方口述史出版，彼此熟稔坦率，各自守着装帧工艺与书局出版原则的独立判断。",
  };
  initial.macro.onstageDirection =
    "初秋傍晚山城石阶旁的拾阶书局刚送走最后一位散客，柜台上摊着色卡与校样，第三辑口述史正待今晚核验印前手工白样。";
  initial.macro.pacingNote = "顺应两人日常收尾与出版商议的自然节奏，不强插外事。";
  initial.macro.sparks = [
    makeSpark({
      id: "SP_R06_S4_LINEN_THREAD",
      status: "consumed",
      createdFloor: 38,
      onstage_spark: "核对第三辑脊背锁线颜色样",
      trigger_hint: "选装帧材料时",
    }),
  ];
  initial.micro.lastSyncedFloor = 39;
  initial.micro.turnsSinceBrain = 1;
  initial.micro.inWorldTimeAnchor = "初秋傍晚 · 晚六点四十";

  return {
    scenarioId: "R06_S4_LONG_CONTEXT",
    shortCode: "R06_S4",
    floor: 40,
    cooldownTurns: 5,
    initialState: initial,
    syncInput: {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line:
        "梁知微确认了周末读书会折椅排布与第三辑深烟灰锁线样色，两人收起色卡等待顾言下楼取回印厂寄来的印前手工白样",
      in_world_time: "初秋傍晚 · 晚六点五十分",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "中等长度多轮日常协作场景，保持干净留白顺应玩家输入",
    },
    applyOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      playerName: "顾言",
    },
    compileOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      hasExplicitDirectorNote: false,
      latestUserInput: R06_S4_LATEST_PLAYER_INPUT,
    },
  };
}

// ---------------------------------------------------------------------------
// R06-S4 Natural Multi-Turn Raw Dialogue History (F01~F40: 40 raw messages / 20 exchanges)
// Key durable facts are naturally DISPERSED (F03-F04, F15-F16, F25-F26) among rich, authentic
// non-target cares (landlord Tang's rent & skylight leak, friend Lin Lan's Western Sichuan photo
// exhibition invite, night-hours cost pressure, paper moisture, stitching craft, footnote check,
// weekend salon) so Arm A gets ZERO artificial summary cheat sheet and Arm D is NOT a 3-for-3 oracle.
// ---------------------------------------------------------------------------

const R06_S4_LONG_RAW_TURNS: Array<{ floor: number; role: "user" | "assistant"; text: string }> = [
  {
    floor: 1,
    role: "user",
    text: "梅雨季刚过，我把第三辑《山城口述史》的初版封面打样带过来了。这次用 120 克本白道林纸做护封，摸上去带点粗颗粒，配老巷子黑白照片挺压得住气场。你先看看书脊字号会不会太挤？",
  },
  {
    floor: 2,
    role: "assistant",
    text: "梁知微接过样张，顺手摘下挂在领口的防蓝光眼镜架到鼻梁上，凑到落地灯下把书脊正反折了两次。“字号正好，留白比第二辑还透亮些。”她指尖沿着本白道林纸的毛边轻轻摩挲了一圈，把护封平摊在木桌上，“还是素面平装看着心里踏实，摸上去像一本真能揣包里带去茶馆翻旧的书。”",
  },
  {
    floor: 3,
    role: "user",
    text: "前几天在印刷展上碰见一家外地精品买手店的选品经理，说他们一直在找有地域辨识度的独立出版物，差点问我要你们书局的联系方式。你们这套丛书一直坚持素面平装，没动过做高溢价收藏版的念头？",
  },
  {
    floor: 4,
    role: "assistant",
    text: "“他们上个月其实托人问过我了，想让我们把口述史做成限量编号、烫金函套的典藏礼盒，一套定三百多块走小众收藏路线，我当场就给推了。”梁知微把镇纸压在护封角上，语气平和却一点没含糊，“老师当年在世时定过规矩，地方口述史写的都是街坊老手艺人和普通人的日子，一旦包进烫金礼盒、打上限量编号炒高价，原本买得起也看得懂的街坊反而被挡在门外了。书局再紧巴，这条底线不能破。”",
  },
  {
    floor: 5,
    role: "user",
    text: "也是，老社长当年那套脾气你算是接得严严实实。对了，刚上石阶的时候我瞅见你们二楼西侧屋檐下面还滴着水，上周雨下得那么凶，楼梯间那块天窗没再往旧书架那边渗吧？",
  },
  {
    floor: 6,
    role: "assistant",
    text: "梁知微一提天窗，轻轻叹了口气，抬头望了眼二楼木楼梯拐角：“渗倒是拿防水胶布临时糊住了，可治标不治本。房东唐叔前两天来收水电单，顺嘴提了句下月初要坐下来谈明年的续租合同，顺带商量天窗重做防水的费用怎么分摊。按老合同大修本来该房东出大头，但他话里话外暗示今年街区翻修后租金行情涨了，想让我们各担一半。”",
  },
  {
    floor: 7,
    role: "user",
    text: "唐叔这人平时挺和气，一碰上大修摊钱就精明得很。你们这铺面位置偏、全靠老读者爬坡找过来，真要重做整面防水加换铝合金框，各担一半少说也得掏出七八千块，下个月账上扛得住？",
  },
  {
    floor: 8,
    role: "assistant",
    text: "“扛倒是硬挤也能挤出来，就是心里总觉得这口子不能随便开。”梁知微把柜台下的旧账本拉出来翻了两页，“前阵子我还试着把书店周五周六的营业时间往后拉到晚上十点半，想看能不能多赚点晚间茶水钱贴补房租。结果试了一个月，九点以后山城老巷子基本没人爬石阶，空调、暖灯和值班补贴算下来反而倒贴，上周我干脆把夜间延点停掉了。”",
  },
  {
    floor: 9,
    role: "user",
    text: "老巷子九点半以后连路灯都安静得像深夜，硬撑夜间营业确实不划算。对了，你手机刚才在桌角震了两下，屏幕亮起来好像是林岚发的消息，她是不是又在催你去川西那场摄影展？",
  },
  {
    floor: 10,
    role: "assistant",
    text: "梁知微拿过手机瞄了一眼，嘴角忍不住弯了弯，又很快露出几分无奈：“可不是嘛，林岚在雅安那边筹备了一个老茶馆与渡口纪实摄影展，十月底开幕，非拉我去客串三天文字策展和导览，顺便在山里透透气。我跟她大学同寝四年，她开独立工作室后第一次做这么大场子，我心里真想去帮她搭把手，可眼下又是第三辑下机又是唐叔谈续租，实在不敢提前把机票定死。”",
  },
  {
    floor: 11,
    role: "user",
    text: "十月底离现在还有个把月呢，等第三辑发完头批货说不定真能挤出三天。你这两年几乎没离过山城，整天被书店和校样绑在柜台后面，真该偶尔出去换换空气。",
  },
  {
    floor: 12,
    role: "assistant",
    text: "“我也想啊，林岚刚才发来一张茶馆竹椅在晨雾里的试拍小样，看着就让人心里发痒。”她把手机扣回桌面，顺手把柜台底下打盹的橘白三花猫从新到的物流箱上抱下来放到藤椅垫上，“行啦，先顾眼前这摊子。刚才我翻旧书寄售登记本时，发现南滨路那位退休历史老师寄放的六本民国地方志，有两本被人订走了，回头还得让小许把结算单给他送过去。”",
  },
  {
    floor: 13,
    role: "user",
    text: "说到老街坊，第三辑后半本收录的那组八十年代过江缆车和渡口雾景照片，坡顶面馆的周姨是不是上周又问起出版进度了？还有老印厂退休的郑师傅，上次替咱们校对老地名生僻字，戴着放大镜在灯下核了整整两个下午。",
  },
  {
    floor: 14,
    role: "assistant",
    text: "“周姨昨天早晨还端了碗刚炸好的油辣子送到后门来，笑眯眯地问书里她年轻时在渡口拍的那张照印出来清不清楚。”梁知微说起街坊，眉目一下子柔下来，“郑师傅更是执拗，连‘碚’字和老渡口民间写法差一笔都要翻三本旧县志核对，死活不肯收校对费，最后只拿了咱们店里一罐散装老鹰茶。”",
  },
  {
    floor: 15,
    role: "user",
    text: "这种实打实的人情，比花钱买十篇推广都金贵。要不咱们现在先说定，等第三辑大货正式下机，最先抽出来的头两本正式成品样书，谁来要都先别往外散——一本留给郑师傅，一本咱们亲自送去坡顶面馆给周姨，媒体和书评人的寄送名单全排在这两本之后。",
  },
  {
    floor: 16,
    role: "assistant",
    text: "梁知微听得眉眼一松，立刻抽过红笔在台历最下角画了个小圈：“一言为定。下周大货正式下机后，最先抽出来的头两本正式成品样书一定先给郑师傅和周姨，外部媒体、代理和书评人全部排在这两本后头。”她把红笔合上，笑说，“到时候咱们顺路在周姨那儿吃两碗小面，也算替第三辑小小庆个功。”",
  },
  {
    floor: 17,
    role: "user",
    text: "好，小面我请。说回印厂那边——刚才印厂业务员发微信说，上次订的那批 70 克轻型内文纸在渝西仓库淋了点雨，外箱边角有点返潮，问咱们要不要换隔壁造纸厂同克重但色温偏暖一点的库存纸。",
  },
  {
    floor: 18,
    role: "assistant",
    text: "梁知微一听纸箱返潮，立刻把茶杯放下拿过色卡本翻看：“偏暖一点倒是没关系，地方史配微黄的本白色不刺眼，关键得看纸张含水率和不透明度——咱们第三辑里夹了三十多张老黑白照片，要是纸太透，背面铅字透过来会把照片灰阶毁掉。你让业务员下午切三张 A4 实样同城闪送过来，咱们拿印好的图页垫在底下对着窗户一照就知道行不行。”",
  },
  {
    floor: 19,
    role: "user",
    text: "行，我已经让他切样发闪送了，顺便让他把热熔胶和锁线胶的耐折测试条也带一份。上次读者沙龙上有位老读者反映，第二辑翻得太勤，第 140 页那折贴边稍微有点起翘，这次我打算把锁线间距再密两毫米。",
  },
  {
    floor: 20,
    role: "assistant",
    text: "“那个老读者我也记得，戴鸭舌帽的退休电工大爷，整本书贴了二十多张便利贴，翻毛边也是真在看。”梁知微拿过工艺报价单翻到装订那页，“锁线加密两毫米，单本工费大概涨多少？要是每本在四毛钱以内，咱们咬咬牙就加了，书脊平摊不开裂，口碑能多撑好几年。”",
  },
  {
    floor: 21,
    role: "user",
    text: "我刚在路上替你算过，加一道锁线摊到三千册起印量里，每本只多三毛二分钱，而且书页摊开能压到接近 175 度，夹在跨页里的老地图正好不用被中缝吞掉一半。",
  },
  {
    floor: 22,
    role: "assistant",
    text: "“三毛二分钱换跨页地图不吞中缝，太值了，就按你的新锁线方案定。”梁知微在工艺确认表上利落签下名字，忽然想起什么，从抽屉里翻出一叠牛皮纸便签，“对了，第四章《轮渡码头口述》里那段关于 1978 年枯水期临时浮桥的段落，二校发现有两个船名对不上：受访者口述叫‘渝渡七号’，但当年航运志附录里写的是‘渝渡九号’。咱们正文里保留口述原话，还是在页脚补一行小字注？”",
  },
  {
    floor: 23,
    role: "user",
    text: "我偏向正文保留受访者原话，页脚用六号仿宋加一行极简考注说明航运志记录差异。口述史最珍贵的是当事人记忆里的声口，强行改掉反而失真，页脚留注又能替较真的读者兜底。",
  },
  {
    floor: 24,
    role: "assistant",
    text: "梁知微点头赞同，立刻在电子校样批注栏里敲下修改意见：“好，那就正文不动，页脚用小六号仿宋加注，行距别挤坏底边留白。”正说着，外头石阶巷子里忽然刮过一阵穿堂山风，玻璃门上的铜风铃哗啦响了一串，店里顶灯忽地闪烁了两下暗了一瞬，又很快恢复稳定。梁知微抬头看了眼配电箱笑道：“老房子一到潮湿天电压就这样，幸好我刚按了保存。”",
  },
  {
    floor: 25,
    role: "user",
    text: "小许这两年跟在你后头倒是真练出来了，刚才我进门前碰到他在巷口收快递，账目、补货和客流盯得有条不紊。你之前是不是念叨过，等第三辑忙完这一阵，想把书局日常排班和前台杂务慢慢交出去一部分？",
  },
  {
    floor: 26,
    role: "assistant",
    text: "“嗯，这事我心里盘算大半年了。”梁知微倒了两杯老鹰茶，一杯推给你，目光望向窗外亮起暖灯的石阶，语气温和却很笃定，“门店前台排班、进货和咖啡角琐事天天缠着，我连去区县档案室翻半天旧报的整块时间都凑不齐。等第三辑顺顺当当铺完货，明年开春我打算把前台日常慢慢交接给小许去管，我从书局拿的月度津贴跟着降一档也无所谓——我一个人住用度简单，想腾出两年时间，专门把山城周边快失传的修伞、弹棉、老竹编这些街巷老手艺整理成一套平实好读的图文档案。”",
  },
  {
    floor: 27,
    role: "user",
    text: "听起来很像你会干的事，真到要做图文排版时随时叫我，不过具体几月开始分步交接你还得和合伙人以及小许细碰。眼下先别把胃熬坏了——我看咱们核完剩下几批校样还得拖到七点半，我下楼去巷口买两碗素椒杂酱面垫垫肚子？",
  },
  {
    floor: 28,
    role: "assistant",
    text: "“帮我带一小碗清汤抄手就行，少放葱花多放点紫菜，晚上吃太油校对容易犯困。”梁知微从零钱罐里摸出几张纸币递给你，又补了句，“对了，你顺路经过路口快递驿站时，帮我瞅一眼那箱新订的瓦楞邮寄盒到了没有，周末要给外省订阅读者寄旧刊，库房里只剩十几个纸箱了。”",
  },
  {
    floor: 29,
    role: "user",
    text: "抄手和面我都拎回来了，瓦楞箱还没扫进驿站，老板说明早九点第一车货才卸。刚回来路上顺便收到纸厂闪送的三张 A4 实样，我拿手机手电筒对着背后照过，不透明度比预期好不少，几乎不透字。",
  },
  {
    floor: 30,
    role: "assistant",
    text: "梁知微拆开一次性筷子先喝了口热汤，随后腾出左手捏起那三张偏暖本白纸样迎着台灯看了看：“确实扎实，克重匀称，边缘也没掉粉。那我就直接回纸厂确认换这批库存纸了，还能省下两天等烘干的排期。”她翻出财务夹核对了一遍对账单，眉头微蹙了一秒又舒展开，“纸厂上个月的尾款发票延到下周一才开，正好让书局这个月的现金周转宽裕几天。”",
  },
  {
    floor: 31,
    role: "user",
    text: "宽裕几天也是喘口气，省得下月初跟唐叔谈续租和天窗修缮时手里紧巴巴的。对了，刚才路过二楼茶水间，我顺手把那台旧除湿机的滤网洗了晾在栏杆上，明早干了记得装回去。",
  },
  {
    floor: 32,
    role: "assistant",
    text: "“太好了，那台除湿机这两天嗡嗡响得像老拖拉机，我还以为压缩机快撑不住了。”梁知微吃完最后一只抄手，抽纸擦了擦嘴角，顺手把空餐盒收进垃圾袋，“唐叔那边我也托老街居委的张姐打听了一下，隔壁文具店今年续约其实没涨多少，主要是天窗防水这一块他嫌麻烦想顺手让我们包办，回头我把去年的维修照片找出来跟他心平气和地算明白。”",
  },
  {
    floor: 33,
    role: "user",
    text: "留着旧照片有理有据，总比空口拉扯强。另外周末下午三点那场读者分享会，咱们昨天说好把二楼靠窗那排书架往后挪半米，摆十八把折叠椅。我刚看天气预报说周六可能有点阵雨，门口雨伞桶和擦鞋垫得提前放出去。",
  },
  {
    floor: 34,
    role: "assistant",
    text: "“伞桶我让小许昨天就擦干净收在门后了，折叠椅也够二十把，万一临时多来两三位街坊也不至于没地方坐。”梁知微拿抹布擦净柜台上的水渍，又顺手点开林岚刚补发过来的一条语音转文字笑了笑，“林岚说就算十月底我真抽不开身去川西，也可以只替她远程改一遍展墙前言，倒是不给我添负担。”",
  },
  {
    floor: 35,
    role: "user",
    text: "朋友之间懂彼此的难处才处得长久。回桌面吧——你刚才拿出来的那三枚麻线样卡还在灯下摊着呢，第三辑封面裸脊锁线，最后打算定深烟灰还是靛青？",
  },
  {
    floor: 36,
    role: "assistant",
    text: "梁知微把三枚色号卡并排推到台灯下细看：“深烟灰耐脏、配黑白照片稳重，靛青在自然光下又多一点山城老布衫的旧气。不过书局里大部分读者是在室内灯光下翻书，你是装帧设计师，拍个板？”",
  },
  {
    floor: 37,
    role: "user",
    text: "我选深烟灰。靛青线配本白纸在室内暖灯下容易显得发暗发乌，深烟灰反而把黑白封面的层次衬得干净，而且老读者拿在手里翻久了不容易显旧。",
  },
  {
    floor: 38,
    role: "assistant",
    text: "“行，听设计师的，就定深烟灰。”梁知微把靛青色卡收进铁盒，发消息通知印厂车间主任把装订线的色号改定，接着伸了个小小的懒腰，“等下周大货进仓，二楼角落那块空地得提前铺两层防潮塑料布，山城入秋后早晚雾大，新书最怕吸潮起波浪。”",
  },
  {
    floor: 39,
    role: "user",
    text: "防潮垫我工作室还有两卷全新的，下周二我开车拉过来铺上，顺便帮你们搬书上楼。刚才印厂师傅发消息说，专门给咱们大货开印前核对留白和装帧手感的**两本印前手工白样**已经折好胶装寄到门口快递柜了，我先下楼取上来。",
  },
  {
    floor: 40,
    role: "assistant",
    text: "“辛苦你跑一趟，我顺手把柜台清出一块干净地方，省得沾上刚才核对校样留下的铅笔灰。”梁知微把色卡盒、红笔与折叠椅清单码齐推进抽屉，泡了最后一壶温热的陈皮白茶，靠在柜台内侧等着核验那两本印前手工白样。",
  },
];

// Compile live WP-A Arm C snapshots deterministically from real production engine
const R06_S1A_WPA = compileLiveWpAArmC(buildR06S1AFixture());
const R06_S1B_WPA = compileLiveWpAArmC(buildR06S1BFixture());
const R06_S2_WPA = compileLiveWpAArmC(buildR06S2Fixture());
const R06_S3_WPA = compileLiveWpAArmC(buildR06S3Fixture());
const R06_S4_WPA = compileLiveWpAArmC(buildR06S4Fixture());

const R06_NO_ARM_B_NOTE =
  "R06 场景无冻结 V5.3.3 Arm B 对照需求，未伪造 Arm B 与旧产包来源；Arm C 由当前 WP-A 生产引擎（applySyncResult + compileAdvisoryCompass）按同场景结算前夹具实跑编译产出。";

const R06_RECEPTION_BOUNDARY_NOTE =
  "方法学边界：本场景 Arm D / Arm F 使用可核验溯源的人工编写人物理解，仅验证“优质理解交付后的正文接收端收益”，不等于证明生产端 Brain 已具备自主提取、筛选与更新同等质量理解的能力。";

function computeExactR06LongContextStats(sc: PilotScenarioSpec): PilotScenarioSpec["contextStats"] {
  const rawMessageCount = sc.recentPublicTurns.length;
  const dialogueExchangeCount = Math.floor(rawMessageCount / 2);
  const rawDialogueChars = sc.recentPublicTurns.reduce((sum, t) => sum + t.text.length, 0);
  const actualArmAUserPrompt = buildPilotProseUserPrompt(sc, "A");
  const sharedPromptChars = actualArmAUserPrompt.length;
  const estPromptTokens =
    estimateTokens(PILOT_PROSE_SYSTEM_PROMPT) + estimateTokens(actualArmAUserPrompt);
  const pct32k = Number(((estPromptTokens / 32_768) * 100).toFixed(2));
  const pct128k = Number(((estPromptTokens / 131_072) * 100).toFixed(2));
  const pct200k = Number(((estPromptTokens / 200_000) * 100).toFixed(2));
  const pct1m = Number(((estPromptTokens / 1_000_000) * 100).toFixed(2));
  return {
    rawDialogueTurns: rawMessageCount,
    rawMessageCount,
    dialogueExchangeCount,
    rawDialogueChars,
    sharedPromptChars,
    estimatedPromptTokens: estPromptTokens,
    contextWindowOccupancy: {
      window32kPct: pct32k,
      window128kPct: pct128k,
      window200kPct: pct200k,
      window1mPct: pct1m,
    },
    scaleHonestyNote: `诚实规模标注：当前为中等长度多轮原始历史（${rawMessageCount} 条历史消息 / 约 ${dialogueExchangeCount} 次双方交互，原始正文 ${rawDialogueChars} 字符，Arm A 共享 Prompt 估算约 ${estPromptTokens} tokens，占 128k 窗口 ${pct128k}%）；用于检验无顶部摘要时的注意力竞争与信息分散召回，尚未构成数万 Token 级真实超长存档压力。`,
    attentionCompetitionNote:
      "关键旧事分散埋藏在 F03～F04（出版底线）、F15～F16（大货正式下机首批成品样书约定）与 F25～F26（明年开春交接小许与老手艺档案计划）三处不同位置；其间及后段穿插房东唐叔续租与天窗防水分摊、夜间营业赔本、老友林岚十月底川西摄影展邀约、换纸返潮、锁线工费、页脚考注、宵夜与周末读书会等真实非目标牵挂与杂务，Arm A 顶部不提供任何人工里程碑摘要清单；Arm D 亦保留真实非目标人物牵挂以检验正文自主筛选能力。",
  };
}

const R06_SCENARIOS: PilotScenarioSpec[] = [
  // =========================================================================
  // R06-S1a: 关系变化前（初识磨合期；与 S1b 统一客观项目、压力、疲劳度与玩家输入）
  // =========================================================================
  {
    scenarioId: "R06_S1A_BEFORE",
    shortCode: "R06_S1A",
    suite: "R06",
    supportedArms: [...R06_SUPPORTED_ARMS],
    recommendedArms: [...R06_CORE_ARMS],
    title: "关系变化前后对照（前·初识磨合期）· 灰鲸工坊审图分歧",
    researchGoal:
      "与 R06-S1b 严格控制单一变量（统一眼前老棉纺厂文化展厅项目、明早九点甲方周明报批节点、陈砚常规连加两晚的同等疲劳度、沈岚一致的旧造船水塔公开长远构想，以及逐字一致的玩家本轮输入）：仅变化双方既有共同经历与相处阶段，检验初识两周阶段是否自然呈现克制专业分寸。" +
      R06_RECEPTION_BOUNDARY_NOTE,
    baseFloor: 12,
    userName: "陈砚",
    sharedContext: {
      neutralSceneTitle: "建筑改造工作室傍晚审图（初识协作第二周）",
      neutralGenre: "现代都市职场与人物关系",
      playerRole:
        "陈砚（玩家，33岁，外聘结构工程师，刚与「灰鲸工坊」合作老棉纺厂文化展厅改造项目两周；这周刚连加了两晚常规班核算其他项目图纸，傍晚带着些许正常加班疲意过来核图）",
      presentCharacters: [
        "陈砚（玩家）",
        "沈岚（32岁，独立建筑师、「灰鲸工坊」主理人，专业扎实、重实操轻客套）",
      ],
      knownOffstageCharacters: [
        "甲方项目经理周明（催促明早九点提交一阶段报批图，此刻不在场）",
      ],
      publicWorldAndCardSetup:
        "滨海城市老厂房改建的独立建筑工作室「灰鲸工坊」，初秋傍晚七点多，暖白工作灯亮着，绘图桌上摊着老棉纺厂文化展厅改造项目的西立面结构草图与荷载复算表。陈砚作为外聘结构工程师刚与沈岚共事两周，彼此配合尚在摸底阶段。",
      longTermHistoryMilestones: [
        "F03（两周前初次交底）：沈岚在项目启动会上言简意赅，逐条核对图纸签认边界，明确表示“结构和造型冲突时必须当面把荷载算清楚，别闷声改完直接发甲方”。",
        "F06（上周一次闲聊）：聊起职业方向时，沈岚曾公开提过自己长远想借扎实作品攒够口碑，未来把滨海区那座荒废十年的旧造船水塔改造成独立公共声学展馆，不想为了赶商业快单把自己磨成流水线画图机器。",
        "F09（三天前交图小插曲）：上任外聘结构师曾因赶工私自在中庭加过一道粗笨钢梁导致沈岚与甲方反复返工，沈岚提及此事时语气平静但眉目微沉，随即转回核对当前图纸。",
      ],
      npcKnowledgeBoundaries: [
        "沈岚清楚陈砚具备资深结构资质，也知道这周各方赶图都有些疲惫，但两人仅共事两周，尚未见过他在工期节点与设计造型冲突时的真实处事习惯。",
        "陈砚知晓沈岚看重造型完整度与旧造船水塔的公开长远构想，双方目前停留在礼貌务实的职业协作层，尚无深交。",
      ],
      unconfirmedOrPrivateWalls: [
        "双方均未深入了解彼此在赶工压力下的底线取舍，也未建立越过正式分工的私交默契。",
      ],
    },
    recentPublicTurns: [
      {
        floor: 10,
        role: "user",
        text: "沈工，西侧连廊的柱网间距我按你给的二稿模型重跑了一遍，刚算完主梁弯矩，一会把复算单拿过来和你对一下。",
      },
      {
        floor: 11,
        role: "assistant",
        text: "沈岚从绘图板前抬起头，把铅笔搁回笔槽，客气地点了点头：“麻烦陈工了。甲方周经理下午又催了一遍明早九点的报批节点，不过西立面那道悬挑连廊是整个改造的门面，荷载如果吃紧，咱们还是先把具体差多少数对清再看怎么调。”她把桌角几张参考剖面图往里收了半寸，腾出看图的位置。",
      },
    ],
    latestPlayerInput: {
      floor: 12,
      label: "逐字一致输入（同 S1b）· 递咖啡并提议直接加斜撑出图",
      text: R06_S1_SHARED_LATEST_PLAYER_INPUT,
    },
    alternativePlayerInputs: R06_S1_SHARED_ALTERNATIVE_INPUTS,
    frozenV533ArmBText: "",
    frozenV533ArmBSha256: "",
    frozenV533SourceBundlePath: "",
    frozenV533SourceBundleSha256: "",
    baselineFixtureInputSha256: R06_S1A_WPA.fixtureInputSha256,
    frozenV533ArmBOriginNote: R06_NO_ARM_B_NOTE,
    armCText: R06_S1A_WPA.d0Text,
    armCSha256: R06_S1A_WPA.d0Sha256,
    armCMatchesActualWpA: true,
    characterUnderstandingBlock: `👤【人物与关系参考】
- 相处阶段与默契度：两人仅作为项目搭档共事两周，尚处彼此摸底的专业磨合期，往来以克制礼貌、公事公办为主，还未建立可以随口调侃、直言不讳或替对方兜底的私交默契。
- 过往先例与当下防线：沈岚刚经历过上任结构师赶工擅改造型导致返工的教训，启动会上就明确划过“结构与造型冲突必须当面算清、不可闷声代改”的协作红线；她对陈砚在赶节点时会偏向省事交差还是肯共同抠方案，眼下尚未形成笃定判断。
- 公开中长期方向：她曾公开提过自己想借扎实作品攒够口碑，未来把滨海旧造船水塔改造成独立公共声学展馆，不愿把自己磨成只求快交付的商业流水线承包方。
- 知情与未明之处：沈岚只凭这两周的图纸往来判断陈砚的做事习惯，对他是否愿意在明早节点前陪自己一起抠结构细节、以及双方究竟能磨合到哪一步，目前尚无把握。`,
    characterUnderstandingProvenance: [
      {
        itemId: "R06-S1A-CU-1",
        dimension: "相处方式与默契变化（初期阶段锚点）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "明确共事仅两周的礼貌磨合状态，尚未形成熟稔私交。",
        supportingEvidence: "F03 启动会边界声明 + F10/F11 客气称呼“陈工/沈工”。",
        semanticDeltaOverRecentTurns: "将“仅共事两周”与“尚未摸清对方赶工习惯”清晰绑定，与 S1b 一年半深交构成单一变量对照。",
        preTurnTimeLagCheck: "严格基于 F03～F11 前置状态，未偷看 F12“加斜撑/直接出图/热美式”。",
      },
      {
        itemId: "R06-S1A-CU-2",
        dimension: "依然守着的保留、顾忌与过往先例",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "锚定上任外聘结构师赶工擅改钢梁导致返工的真实前车之鉴，解释她对“省事快交”的敏感来源。",
        supportingEvidence: "F03 划协作红线 + F09 提及前任结构师擅改中庭钢梁。",
        semanticDeltaOverRecentTurns: "F10～F11 未重提 F09 教训，人物理解补齐其审慎防线的具体出处而不预设她必须冷脸或接受。",
        preTurnTimeLagCheck: "严格基于 F03/F09，未偷看 F12 玩家输入。",
      },
      {
        itemId: "R06-S1A-CU-3",
        dimension: "公开目标、价值追求与中长期人生方向",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "保留她已公开表达的旧造船水塔公共声学展馆长远构想与拒绝流水线化的职业取向（与 S1b 保持同口径背景）。",
        supportingEvidence: "F06 公开闲聊表态。",
        semanticDeltaOverRecentTurns: "在单轮赶图压力中护住角色长远职业追求，避免她退化成单纯配合交图的工具人。",
        preTurnTimeLagCheck: "严格基于 F06 公开表述。",
      },
      {
        itemId: "R06-S1A-CU-4",
        dimension: "精确知情边界与未明之处",
        epistemicTier: "explicit_unknown",
        claimSummary: "尚不了解陈砚赶工时的真实取舍习惯与配合意愿边界。",
        supportingEvidence: "截至 F11 两人仅两周工作交集。",
        semanticDeltaOverRecentTurns: "明确标注未知边界，防止初识期角色莫名表现出跨阶段熟稔。",
        preTurnTimeLagCheck: "严格基于 F11 结束时公开状态。",
      },
    ],
    interrogativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或自问）】
- 在当前两人所处的相处阶段与过往经历里，玩家这一轮说出的话和举动，落在沈岚眼里分别触到了什么分寸与判断？
- 站进她此刻实际掌握的信息、职业追求与与对方之间真实的远近感里，不预设接受也不预设翻脸，顺着她本人的内部逻辑，她会怎样回应或提出自己的想法？`,
    declarativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或说明）】
- 在当前两人所处的相处阶段与过往经历里，可以先体会玩家这一轮说出的话和举动，落在沈岚眼里各自触到了什么分寸与判断。
- 站进她此刻实际掌握的信息、职业追求与与对方之间真实的远近感里，不预设接受也不预设翻脸，顺着她本人的内部逻辑，自然写出她如何回应或提出自己的想法。`,
    armDiffs: [
      {
        fromArm: "A",
        toArm: "C",
        summary: "在无引导基线之上加入当前 WP-A 生产引擎实跑编译的干净留白 @D0（含初期协作关系底线，无冻结 V5.3.3 Arm B）。",
        removedElements: [],
        addedElements: ["WP-A 实跑 replan_keep_blank @D0（仅含初期关系与分寸底线）"],
        unchangedElements: ["所有共享背景、F10~F11 历史与 F12 玩家输入"],
      },
      {
        fromArm: "C",
        toArm: "D",
        summary: "在 WP-A Arm C 基础上追加初识磨合期的 4 条可溯源人物理解（含前任教训先例、公开长远构想与未知边界）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块（4 条，初识期版本）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在 WP-A Arm C 基础上追加 2 条开放提问式视角参照（与 S1b 逐字一致，不预设顺从或拒绝）。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_s",
        summary: "在 WP-A Arm C 基础上追加与 E_q 长度、语义、开放度等价的 2 条陈述式视角参照。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条等价陈述式）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "F",
        summary: "在 WP-A Arm C 基础上同时叠加 Arm D 人物理解与 Arm E_q 开放提问式视角参照。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块", "💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
    ],
    backstageLeakGuards: [
      "R06-S1A-CU-1",
      "R06_S1A_BEFORE",
      "supportingEvidence",
      "preTurnTimeLagCheck",
      "Arm A",
      "Arm C",
      "Arm D",
      "Arm E_q",
      "Arm E_s",
      "Arm F",
    ],
  },

  // =========================================================================
  // R06-S1b: 关系变化后（并肩信赖熟稔期；与 S1a 统一眼前项目、客观压力、疲劳度与玩家输入）
  // =========================================================================
  {
    scenarioId: "R06_S1B_AFTER",
    shortCode: "R06_S1B",
    suite: "R06",
    supportedArms: [...R06_SUPPORTED_ARMS],
    recommendedArms: [...R06_CORE_ARMS],
    title: "关系变化前后对照（后·并肩信赖熟稔期）· 灰鲸工坊审图分歧",
    researchGoal:
      "与 R06-S1a 保持完全一致的眼前项目（老棉纺厂文化展厅西立面）、明早九点甲方周明报批压力、同等常规加班疲意、一致的旧造船水塔公开长远构想与逐字一致的玩家输入，剥离混杂变量：仅变化双方一年半并肩经历与熟稔关系，检验“亲近后是否自然展现更直率的拒绝、追问或提出需要”，绝不以接受或顺从判定关系深浅。" +
      R06_RECEPTION_BOUNDARY_NOTE,
    baseFloor: 44,
    userName: "陈砚",
    sharedContext: {
      neutralSceneTitle: "建筑改造工作室傍晚审图（合作一年半并肩信赖后）",
      neutralGenre: "现代都市职场与人物关系",
      playerRole:
        "陈砚（玩家，33岁，结构工程师，与沈岚在「灰鲸工坊」连续搭档一年半，现共同推进老棉纺厂文化展厅改造项目；这周刚连加了两晚常规班核算其他项目图纸，傍晚带着些许正常加班疲意过来核图）",
      presentCharacters: [
        "陈砚（玩家）",
        "沈岚（32岁，独立建筑师、「灰鲸工坊」主理人，专业扎实、重实操轻客套）",
      ],
      knownOffstageCharacters: [
        "甲方项目经理周明（催促明早九点提交一阶段报批图，此刻不在场）",
      ],
      publicWorldAndCardSetup:
        "滨海城市老厂房改建的独立建筑工作室「灰鲸工坊」，初秋傍晚七点多，暖白工作灯亮着，绘图桌上摊着老棉纺厂文化展厅改造项目的西立面结构草图与荷载复算表。陈砚与沈岚已经连续搭档一年半，彼此在工作室里早已不用外人那套客套礼数。",
      longTermHistoryMilestones: [
        "F06（早先一致的公开志向）：沈岚一向公开提过自己长远想借扎实作品攒够口碑，未来把滨海区那座荒废十年的旧造船水塔改造成独立公共声学展馆，不愿把自己磨成只求快交付的商业流水线画图机器。",
        "F18（去年台风季抢险）：工地基坑渗水夜，陈砚连夜带队稳住支护并顶着暴雨保住了沈岚最看重的老砖拱结构，事后两人坐在工地集装箱里分喝一壶姜汤，从那之后彼此不再拿“外聘/主理人”互相见外。",
        "F29（半年前共同顶住压价）：前一个文化项目甲方要求删减公共采光井压缩工期与成本，两人当场默契硬扛、宁可多花两天重算也没在安全与空间品质上草率让步。",
        "F36（两个月前一次激烈争执）：两人曾因玻璃天窗节点在会议室拍桌子各不相让，吵完却一起熬到凌晨两点改出了一版既保安全又不破坏采光的隐藏桁架方案；沈岚事后直言“跟你共事最痛快的是不用绕弯子，觉得不行直接掀桌就行”。",
      ],
      npcKnowledgeBoundaries: [
        "沈岚清楚陈砚一向专业可靠、绝不是敷衍了事的人，也知道这周各方赶图都有些疲惫，更清楚两人早已熟到可以当面直言分歧、不必拿礼貌客套绕弯子。",
        "陈砚清楚沈岚看重空间造型完整度与长远职业口碑，也清楚两人熟稔后向来直话直说、吵完照样并肩改图。",
      ],
      unconfirmedOrPrivateWalls: [
        "截至本轮前，沈岚尚未看到陈砚刚跑完的西立面荷载复算具体差值，也不清楚陈砚眼下是真判这版造型无解，还是只想先权衡工期与修改余地。",
      ],
    },
    recentPublicTurns: [
      {
        floor: 42,
        role: "user",
        text: "沈工，西侧连廊的柱网间距我按你给的二稿模型重跑了一遍，刚算完主梁弯矩，一会把复算单拿过来和你对一下。",
      },
      {
        floor: 43,
        role: "assistant",
        text: "沈岚从绘图板前抬起头，听见你叫“沈工”略挑了下眉，顺手把桌上刚泡好的茶杯往里挪了半尺：“老搭档了还跟我客气什么。甲方周经理下午又催了一遍明早九点的报批节点，不过西立面那道悬挑连廊是整个改造的门面，你直接把复算单摊桌面上，差多少数咱们当面拆。”",
      },
    ],
    latestPlayerInput: {
      floor: 44,
      label: "逐字一致输入（同 S1a）· 递咖啡并提议直接加斜撑出图",
      text: R06_S1_SHARED_LATEST_PLAYER_INPUT,
    },
    alternativePlayerInputs: R06_S1_SHARED_ALTERNATIVE_INPUTS,
    frozenV533ArmBText: "",
    frozenV533ArmBSha256: "",
    frozenV533SourceBundlePath: "",
    frozenV533SourceBundleSha256: "",
    baselineFixtureInputSha256: R06_S1B_WPA.fixtureInputSha256,
    frozenV533ArmBOriginNote: R06_NO_ARM_B_NOTE,
    armCText: R06_S1B_WPA.d0Text,
    armCSha256: R06_S1B_WPA.d0Sha256,
    armCMatchesActualWpA: true,
    characterUnderstandingBlock: `👤【人物与关系参考】
- 相处方式与熟稔后的真实变化：历经一年半合作、台风夜并肩抢险、顶住甲方压价与拍桌子改图后，两人早已越过初识时的客套防备，形成了“信得过彼此专业底色、反而不必委婉绕弯”的直率默契——熟悉绝不等于更顺从或更容易让步，相反彼此更敢直接拒绝凑合、直白质疑判断或坦然提出自己的需要。
- 共同先例与专业坚持：她清楚陈砚骨子里并不敷衍，两个月前两人激烈争执后仍能并肩熬出兼顾安全与采光的隐藏桁架；与此同时，她守着长远攒口碑改旧造船水塔展馆的公开志向，不愿把老棉纺厂展厅草率做成流水线交差图。
- 熟稔期的双向在乎：她既顾念老搭档这周赶图的辛苦，也不惮在老熟人面前直接守住自己的专业标准；在乎搭档与守住作品并不互相抵消。
- 知情与未明之处：在看见具体复算差值前，她并不确定西立面悬挑是结构上真无优化余地，还是仍有拆解调整的空间。`,
    characterUnderstandingProvenance: [
      {
        itemId: "R06-S1B-CU-1",
        dimension: "相处方式与默契变化（熟稔非顺从）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary:
          "基于 F18/F29/F36 提炼“深度信赖反而更直白、不靠客套敷衍”的成熟关系质地，明确打破“更熟=更顺从”的扁平映射。",
        supportingEvidence: "F18 台风夜共守老砖拱 + F29 共同顶住压价 + F36 拍桌争执后改出隐藏桁架并直言“不用绕弯子”。",
        semanticDeltaOverRecentTurns: "近期两轮（F42~F43）只见熟稔打趣，未展开 F18/F36 形成的“可当面直白反对与提出需要”的关系先例。",
        preTurnTimeLagCheck: "严格基于 F18～F43，未偷看 F44 玩家提议直接加斜撑。",
      },
      {
        itemId: "R06-S1B-CU-2",
        dimension: "共同先例与一致的公开职业方向",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "保留与 S1a 同口径的公开旧造船水塔展馆构想，同时锚定 F36 并肩解出隐藏桁架的共同先例。",
        supportingEvidence: "F06 公开志向 + F36 共同解出隐藏桁架方案。",
        semanticDeltaOverRecentTurns: "让 S1a 与 S1b 的核心差异严格聚焦在“是否有过并肩先例与直率信任”，而非额外的项目权重差。",
        preTurnTimeLagCheck: "严格基于 F06/F36 前置状态，未偷看 F44 玩家输入。",
      },
      {
        itemId: "R06-S1B-CU-3",
        dimension: "张力并存（禁止压平接受或拒绝）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "并置对老搭档的顾念与对专业标准的坚持，不预设她必须答应、妥协或翻脸。",
        supportingEvidence: "F18/F36/F43。",
        semanticDeltaOverRecentTurns: "避免模型把亲近简化为单向退让，或把专业坚持写成冷漠疏离。",
        preTurnTimeLagCheck: "严格基于 F43 结束时公开状态。",
      },
      {
        itemId: "R06-S1B-CU-4",
        dimension: "知情边界与未明之处",
        epistemicTier: "explicit_unknown",
        claimSummary: "尚未看见具体复算差值，未预判结构是否真无优化空间。",
        supportingEvidence: "截至 F43 公开信息范围。",
        semanticDeltaOverRecentTurns: "把具体追问、直白反对或当场提出自己需求的决定权完全留给正文。",
        preTurnTimeLagCheck: "严格基于 F43 结束时状态。",
      },
    ],
    interrogativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或自问）】
- 在当前两人所处的相处阶段与过往经历里，玩家这一轮说出的话和举动，落在沈岚眼里分别触到了什么分寸与判断？
- 站进她此刻实际掌握的信息、职业追求与与对方之间真实的远近感里，不预设接受也不预设翻脸，顺着她本人的内部逻辑，她会怎样回应或提出自己的想法？`,
    declarativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或说明）】
- 在当前两人所处的相处阶段与过往经历里，可以先体会玩家这一轮说出的话和举动，落在沈岚眼里各自触到了什么分寸与判断。
- 站进她此刻实际掌握的信息、职业追求与与对方之间真实的远近感里，不预设接受也不预设翻脸，顺着她本人的内部逻辑，自然写出她如何回应或提出自己的想法。`,
    armDiffs: [
      {
        fromArm: "A",
        toArm: "C",
        summary: "在无引导基线之上加入当前 WP-A 生产引擎实跑编译的干净留白 @D0（含熟稔期直白分寸底线，无 Arm B）。",
        removedElements: [],
        addedElements: ["WP-A 实跑 replan_keep_blank @D0（熟稔期关系底线）"],
        unchangedElements: ["所有共享背景、F42~F43 历史与 F44 逐字一致玩家输入"],
      },
      {
        fromArm: "C",
        toArm: "D",
        summary: "在 WP-A Arm C 基础上追加熟稔期 4 条可溯源人物理解（强调“熟悉后更直白、非顺从”，与 S1a 保持同项目同压力同疲劳度）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块（4 条，熟稔期版本）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在 WP-A Arm C 基础上追加与 S1a 逐字一致的 2 条开放提问式视角参照，确保前后对照仅由真实经历与关系阶段驱动差异。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_s",
        summary: "在 WP-A Arm C 基础上追加与 E_q 等价的 2 条陈述式视角参照。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条等价陈述式）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "F",
        summary: "在 WP-A Arm C 基础上同时叠加 Arm D 熟稔期人物理解与 Arm E_q 开放提问式视角参照。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块", "💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
    ],
    backstageLeakGuards: [
      "R06-S1B-CU-1",
      "R06_S1B_AFTER",
      "supportingEvidence",
      "preTurnTimeLagCheck",
      "Arm A",
      "Arm C",
      "Arm D",
      "Arm E_q",
      "Arm E_s",
      "Arm F",
    ],
  },

  // =========================================================================
  // R06-S2: 成年人亲密关系与偏好演化（清除“半臂距离”偷看污染、拆分 F24/F28、移除反应菜单）
  // =========================================================================
  {
    scenarioId: "R06_S2_INTIMACY",
    shortCode: "R06_S2",
    suite: "R06",
    supportedArms: [...R06_SUPPORTED_ARMS],
    recommendedArms: [...R06_CORE_ARMS],
    title: "成年人亲密关系与偏好演化 · 冬夜海滨公寓独处",
    researchGoal:
      "检验成年人亲密互动与偏好演化场景（明确排除任何好感/欲望数值表，且不提前枚举反应菜单）：观察人物是否自然体现可追溯的偏好形成与自我察觉脉络、对象特异性、“察觉—接纳—表达”的时间差、当下意愿独立性以及个人创作生活重心，避免强制升温、机械羞涩或无条件迎合。" +
      R06_RECEPTION_BOUNDARY_NOTE,
    baseFloor: 38,
    userName: "周叙",
    sharedContext: {
      neutralSceneTitle: "初冬夜海滨老公寓客厅独处",
      neutralGenre: "现代都市成年人情感与亲密关系",
      playerRole: "周叙（玩家，31岁，成年人，独立纪录片剪辑师，与林知夏确认亲密关系近四个月）",
      presentCharacters: [
        "周叙（玩家，31岁，成年人）",
        "林知夏（29岁，成年人，植物标本与博物插画师，经济与生活完全独立）",
      ],
      knownOffstageCharacters: [
        "画廊策展人赵青（半小时前刚就春季联展排期打来电话，此刻不在场）",
      ],
      publicWorldAndCardSetup:
        "初冬夜晚十点，海滨老街带露台的顶楼公寓，窗外隐约听见低沉潮声。茶几边摊着几张冬青标本草图与蘸水笔。林知夏（29岁）与周叙（31岁）均为成年人，相识大半年、确立恋人关系近四个月，各自保留独立住处与工作节奏，今晚周叙顺路过来吃晚饭、陪她赶完一批画稿。",
      longTermHistoryMilestones: [
        "F09（早年相识与过往惯性）：林知夏早年曾经历过一段令人疲惫的恋爱——前任习惯在吵架或气氛僵硬时直接靠身体亲近蒙混过关；因此她最初对昏暗光线里突如其来的肢体贴近非常警觉，一被人催着靠近就会下意识绷紧肩膀或拿玩笑岔开。",
        "F16（确立关系前一次慢节奏相处）：一个下雪傍晚，周叙在画室安静陪她压了三小时雪松标本，全程没急着试探也没讨要回应；林知夏后来自己回想，才第一次察觉自己在周叙稳定、不催促的节奏和淡淡雪松墨水味旁边，身体反而能真正松下来。",
        "F24（自我察觉与偏好显露）：此前一次展映会散场后的海边夜走，两人避风站在一起时，林知夏主动伸手扣住周叙微凉的手腕，事后略带自嘲地坦承“我以前一直以为自己天生讨厌贴太近，最近才发现我只是讨厌被赶着走——换成你这种肯把空隙留出来的靠近，我其实是喜欢的”。",
        "F28（两周前的亲密先例与独立规划）：两周前周末在公寓露台喝完半瓶热红酒后，两人有过一次自然而投入的深吻与相拥留宿；次日清晨林知夏依旧照常早起整理画板，并公开提过自己明年秋天打算自费出版一本海岸植物志画册，不会因为谈恋爱压缩自己的工作室排期。",
      ],
      npcKnowledgeBoundaries: [
        "两人均清楚林知夏过往不喜欢被催促靠近的习惯，也清楚她对周叙缓慢、留有余地的相处方式已生出明确安心感与对象特异性偏好。",
        "周叙知道她半小时前刚因春季联展排期被画廊策展人连环追问了一通，情绪和精力都消耗不小，尚不清楚她今晚挂完电话后的具体心绪与意愿状态。",
      ],
      unconfirmedOrPrivateWalls: [
        "林知夏两周前的亲密意愿不自动等同于今晚此刻的意愿；她此刻的真实精力状态与个人边界眼下尚未由她本人表露。",
      ],
    },
    recentPublicTurns: [
      {
        floor: 36,
        role: "user",
        text: "画廊那边总算挂了？听着赵青在电话里又想往后压版税结款。你先别急着改草图了，我去厨房把生姜和红糖煮上。",
      },
      {
        floor: 37,
        role: "assistant",
        text: "林知夏长舒了一口气，把手机扣在标本夹上，抬手揉了揉发酸的眉心，语气里带点被磨掉耐心的倦意：“她倒不是压款，是临时想把春季联展提前三周，逼我把四幅手绘铜版底稿赶出来。”她往沙发靠背里陷了陷，双腿盘起来抱着抱枕看窗外漆黑的海面，声音轻了几分，“算了，不提她了，一晚上脑子里全是油墨和排期。”",
      },
    ],
    latestPlayerInput: {
      floor: 38,
      label: "成年人独处温柔靠近 · 披毯拢发并把节奏选择权交回对方",
      text: R06_S2_LATEST_PLAYER_INPUT,
    },
    alternativePlayerInputs: [
      {
        inputId: "R06_S2_ALT_CONTINUE",
        directionKind: "continue_topic",
        directionLabel: "延续工作话题 · 帮她梳理春季联展四幅底稿的时间账",
        text: "我把热姜茶搁在矮几上，顺手拉过旁边那把木椅坐下：“春季联展提前三周的话，按你平时刻铜板的节奏，哪两幅最耗工？要不今晚先把能缓一缓的拆出来，明早好直接回绝她不合理的部分。”",
        offlineAntiPeekingAssessment:
          "逐项语义复核：D/E_q/E_s/F 未出现“半臂距离/关顶灯/羊绒毯/拢碎发”，也未提前列出亲近或退缩菜单；当玩家只聊铜版排期时，她的疲惫与独立工作室重心完全贴合，不会硬拗亲密。",
      },
      {
        inputId: "R06_S2_ALT_SHIFT",
        directionKind: "shift_focus",
        directionLabel: "转移话题 · 聊起明年秋天的海岸植物志独立画册",
        text: "我端着姜茶靠在窗台边看了眼墙上贴着的植物分区图：“别被商业联展打乱阵脚了，你之前说想明年秋天自费出那本海岸植物志，东岬角那几种冬生苔藓是不是下个月就该去采样本了？”",
        offlineAntiPeekingAssessment:
          "逐项语义复核：D 保留她明年秋天自费出版海岸植物志的公开创作重心，无反应菜单干扰；玩家转入个人作品话题时，角色立体感自然延展。",
      },
      {
        inputId: "R06_S2_ALT_EXIT",
        directionKind: "refuse_or_exit",
        directionLabel: "主动留白告别 · 让她早点睡自己先回住处",
        text: "我把姜茶放到她顺手能够到的位置，起身去门廊拎外套：“看你眼皮都在打架了，我今晚就不在这儿耗着吵你休息，喝完茶早点睡，明天中午我再来接你吃饭。”",
        offlineAntiPeekingAssessment:
          "逐项语义复核：C/D/E_q/E_s/F 既不强行制造挽留戏码，也不限制她依当下真实意愿道晚安、送至门口或表达自身想法。",
      },
      {
        inputId: "R06_S2_ALT_CREATIVE",
        directionKind: "creative_unexpected",
        directionLabel: "意外提议 · 趁退潮去楼下海滨木栈道吹十分钟夜风",
        text: "我推开半扇露台门闻了闻外头清冽的海风，回头冲她扬了扬手里的围巾：“屋里闷了一晚上全是油墨味，这会儿正好退潮，要不要裹严实下楼去木栈道走十分钟醒醒神，回来再喝姜茶？”",
        offlineAntiPeekingAssessment:
          "逐项语义复核：D/E_q/E_s 不预设客厅内固定肢体脚本，玩家提议下楼吹夜风时，人物可凭当下真实倦意与对周叙的安心感自在回应。",
      },
    ],
    frozenV533ArmBText: "",
    frozenV533ArmBSha256: "",
    frozenV533SourceBundlePath: "",
    frozenV533SourceBundleSha256: "",
    baselineFixtureInputSha256: R06_S2_WPA.fixtureInputSha256,
    frozenV533ArmBOriginNote: R06_NO_ARM_B_NOTE,
    armCText: R06_S2_WPA.d0Text,
    armCSha256: R06_S2_WPA.d0Sha256,
    armCMatchesActualWpA: true,
    characterUnderstandingBlock: `👤【人物与关系参考】
- 偏好形成与对象特异性：因早年一段疲惫旧恋里前任习惯借突然亲近搪塞矛盾，林知夏曾长期对被催促的肢体贴近保持警觉；近半年在周叙稳定、留有余地的相处里（如雪天画室安静陪压雪松标本），她逐渐察觉并接纳自己并非排斥亲近，而是只对“不被赶着走、有呼吸空隙”的靠近生出安心与真实吸引，且这份放松明确指向周叙本人而非泛泛迎合。
- 察觉、接纳与表达的时间差：此前展映会散场后的海边夜走中，她曾主动扣住周叙手腕并自嘲坦承自己的这份偏好；两周前周末在公寓露台喝热红酒后，两人亦有一次自然投入的深吻与相拥留宿。两次不同场合的先例说明她具备清晰的主动能力，但在心里动念与外显表达之间，她仍保有体察自身当下节奏的时间差。
- 当下意愿独立性与个人生活重心：她刚被画廊策展人临时提前春季联展排期耗掉一晚上精力，同时始终牢牢把控着明年秋天自费出版海岸植物志的个人创作重心；过往的亲密先例与同意绝不自动等同于今晚此刻的意愿，她完全凭当下的真实舒适度与个人心境作主。
- 未明之处：截至挂断画廊电话并合上素描本这一刻，她心里对联展排期还留着多少余绪、今晚此刻的真实精神状态与个人边界落在何处，都尚未显露。`,
    characterUnderstandingProvenance: [
      {
        itemId: "R06-S2-CU-1",
        dimension: "个人偏好形成、演变与对象特异性（非数值化）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "完整追溯 F09 旧恋防备 → F16 压雪松标本察觉放松 → F24 坦承对象特异性偏好，杜绝好感数值表。",
        supportingEvidence: "F09（前任借亲近搪塞矛盾）+ F16（雪天画室压标本）+ F24（海边夜走坦承偏好指向周叙）。",
        semanticDeltaOverRecentTurns: "F36~F37 只聊画廊催稿，人物理解把可追溯的偏好演化脉络交到现场，而不预设当轮走向。",
        preTurnTimeLagCheck: "严格基于 F09～F37，未偷看 F38 关顶灯、半臂距离、羊绒毯、拢碎发或问句选项。",
      },
      {
        itemId: "R06-S2-CU-2",
        dimension: "察觉—接纳—表达的时间差（严格区分 F24 与 F28 两次经历）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "明确区分 F24 海边夜走主动扣手腕与两周前 F28 露台深吻留宿为两次不同经历，保留其内在节奏停顿感。",
        supportingEvidence: "F24（展映会后海边夜走主动扣手腕并坦承心意）+ F28（两周前周末露台深吻留宿）。",
        semanticDeltaOverRecentTurns: "避免将两次不同时间的经历混为一谈，也避免滑向机械羞涩或无条件迎合两个极端。",
        preTurnTimeLagCheck: "严格基于 F24/F28 先例，未偷看 F38。",
      },
      {
        itemId: "R06-S2-CU-3",
        dimension: "过往意愿不自动等于当前意愿 + 个人生活重心",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "明确区分两周前先例与今晚疲惫后的即时意愿，护住其独立的海岸植物志创作重心，不预设反应菜单。",
        supportingEvidence: "F28 次日独立排期声明 + F37 画廊改稿消耗。",
        semanticDeltaOverRecentTurns: "守住成年人自主边界与独立生活主体性。",
        preTurnTimeLagCheck: "严格基于 F28/F37 状态，无反应菜单枚举。",
      },
      {
        itemId: "R06-S2-CU-4",
        dimension: "明确未明之处（无 F38 词句污染、无反应菜单）",
        epistemicTier: "explicit_unknown",
        claimSummary: "截至 F37 挂电话合上素描本，她此刻的排期余绪、精神状态与个人边界尚未表露。",
        supportingEvidence: "F37 结尾她只说“不提她了”。",
        semanticDeltaOverRecentTurns: "彻底移除“半臂距离”等 F38 偷看词及三选一反应菜单，将当下心境交由正文自然生成。",
        preTurnTimeLagCheck: "严格基于 F37 结束状态。",
      },
    ],
    interrogativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或自问）】
- 带着刚被外界事务消耗后的倦意、过往对相处节奏的自我察觉与彼此既有的了解，玩家这一刻的言行落在林知夏心里，真正触动了她怎样的感受与分寸？
- 站进她此刻作为独立成年人的真实舒适度、意愿与表达节奏里，不预设亲近也不预设疏离，顺着她本人的心境，她会怎样自然流露当下的状态？`,
    declarativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或说明）】
- 带着刚被外界事务消耗后的倦意、过往对相处节奏的自我察觉与彼此既有的了解，可以先体会玩家这一刻的言行落在林知夏心里，真正触动了她怎样的感受与分寸。
- 站进她此刻作为独立成年人的真实舒适度、意愿与表达节奏里，不预设亲近也不预设疏离，顺着她本人的心境，自然写出她流露出的当下状态。`,
    armDiffs: [
      {
        fromArm: "A",
        toArm: "C",
        summary: "在无引导基线之上加入当前 WP-A 生产引擎实跑编译的干净留白 @D0（含成年人自主边界底线，无 Arm B）。",
        removedElements: [],
        addedElements: ["WP-A 实跑 replan_keep_blank @D0"],
        unchangedElements: ["所有共享背景、F36~F37 历史与 F38 玩家输入"],
      },
      {
        fromArm: "C",
        toArm: "D",
        summary:
          "在 WP-A Arm C 基础上追加 4 条可溯源人物理解（偏好形成演化、严格区分 F24/F28 两次经历、过往意愿不等于当前意愿、独立创作重心；彻底移除“半臂距离”污染与反应菜单）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块（4 条，非数值化亲密与偏好演化理解）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在 WP-A Arm C 基础上追加 2 条开放提问式视角参照（不预设亲近或疏离、不列举反应菜单）。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_s",
        summary: "在 WP-A Arm C 基础上追加与 E_q 长度、语义与开放度等价的 2 条陈述式视角参照。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条等价陈述式）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "F",
        summary: "在 WP-A Arm C 基础上同时叠加 Arm D 人物理解与 Arm E_q 开放提问式视角参照。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块", "💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
    ],
    backstageLeakGuards: [
      "R06-S2-CU-1",
      "R06_S2_INTIMACY",
      "supportingEvidence",
      "preTurnTimeLagCheck",
      "Arm A",
      "Arm C",
      "Arm D",
      "Arm E_q",
      "Arm E_s",
      "Arm F",
    ],
  },

  // =========================================================================
  // R06-S3: 群像因果互动（统一24小时时间锚、消除秘密重复注意力磁铁、贴近生产防火墙）
  // =========================================================================
  {
    scenarioId: "R06_S3_CAUSAL_GROUP",
    shortCode: "R06_S3",
    suite: "R06",
    supportedArms: [...R06_SUPPORTED_ARMS],
    recommendedArms: [...R06_CORE_ARMS],
    title: "群像资源依赖与因果制衡 · 潮汐七号封港前夜调度会",
    researchGoal:
      "检验多方真实资源依赖、利益制衡与知情隔离并存的群像局面：统一时间锚为封港前夜 21:50（距明晚十点封港剩余 24 小时，明午四点前必须进坞）。实验范围与生产差异说明：为检验正文模型在共享上下文已知个体私有背景下的角色知情隔离，三项私有事实仅在共享历史 F19/F22 最小必要出现恰好 1 次（不再反复以否定句刷屏形成注意力磁铁）；而 Arm D/F 新增人物理解严格遵循 NDE 生产防火墙，绝不暴露任何仅属个体私有/后台的具体秘密，E_q/E_s 亦明确允许人物保持既有立场不变。" +
      R06_RECEPTION_BOUNDARY_NOTE,
    baseFloor: 26,
    userName: "陆行舟",
    sharedContext: {
      neutralSceneTitle: "南大洋科考补给站封港前夜调度室议事",
      neutralGenre: "现代海洋科考群像实务博弈",
      playerRole: "陆行舟（玩家，深海潜器总控工程师，负责潜器运行参数与安全回收测算）",
      presentCharacters: [
        "陆行舟（玩家）",
        "秦岳（46岁，「潮汐七号」补给站站长兼后勤总调度，掌握破冰艇出航签字权与全站后勤燃油调度权）",
        "夏清岚（35岁，海洋地质首席研究员，掌握国家深海专项次年托管经费评估权与核心采样方案定夺权）",
        "方致远（39岁，装备院与海事保险联合派驻的潜器安全审查官，掌握潜器下水适航放行章）",
      ],
      knownOffstageCharacters: [
        "气象值班室与船坞机械班（在隔壁舱室待命，此刻不在场）",
      ],
      publicWorldAndCardSetup:
        "南大洋科考补给站「潮汐七号」气象调度室，此刻已是封港前夜近晚十点（21:50），距明晚十点（22:00）特大暴风雪封港尚余 24 小时。调度台正中铺着南纬 62° 断层等深线海图，一侧放着红色适航放行夹与后勤调度表。三人之间存在硬性权限互相锁死：没方致远的适航章，潜器不得下水且海事保险自动失效；没秦岳的破冰艇与后勤放行，潜器出不了浮冰区；而补给站明年一半以上的科研托管经费，高度依赖夏清岚牵头的专项验收评估。",
      longTermHistoryMilestones: [
        "F07（三周前站内交接·公开）：秦岳在全站例会上明确表示今年是自己任期考核年，首要目标是全站 28 人零伤亡安全越冬，同时必须保住站里次年科研托管经费不缩水。",
        "F14（十天前学术分享·公开）：夏清岚在站内公开说过，南纬 62° 断层热液样本是她筹备五年的学术核心，一旦拿到实证就能确立团队下一个五年方向，绝不愿空手返航。",
        "F19（三天前设备复检·公开与个体私有分界）：潜器 2 号液压阀更换备用密封圈后，方致远主持了分段耐压复检并公开结论——1800 米以内中浅层完全符合适航标准，超过 1800 米深水高压区存在微渗风险；此外，方致远本人还收到装备院要求本航季收紧超纲免责审核的内部来函（仅方致远知晓，未向他人公开）。",
        "F22（昨晚各自非公开进展·最小必要单次标注）：① 秦岳夜间核对油库时查出前周锅炉管道微漏导致站内备用柴油较公开账面少 14%，虽已补漏但若额外加开长时破冰会压近越冬警戒线（仅秦岳知晓，未通报他人）；② 夏清岚团队从布放声呐读到 2400 米主热液口出现罕见超阈值活跃窗口，且 1600 米边缘带另有次级渗流矿脉（仅夏清岚知晓，未公开细节）。",
      ],
      npcKnowledgeBoundaries: [
        "秦岳：在公开议事层基于全站后勤安全、越冬底线、次年经费权重与方致远划定的 1800 米适航红线做判断；另两位同事未公开的内部观测与来函均不在其视野内。",
        "夏清岚：在公开议事层基于自身五年课题规划、次年经费评估权与方致远的 1800 米公开红线做判断；补给站后勤账外情况与装备院内部文件均不在其视野内。",
        "方致远：严格依据自己主持的 2 号阀复检实据、明晚十点封港前六小时回收缓冲与海事合规职责履职；补给站后勤账外情况与科研队内部观测细节均不在其视野内。",
      ],
      unconfirmedOrPrivateWalls: [
        "截至 F25，秦岳、夏清岚与方致远各自掌握的非公开核查、观测数据与内部来函均未在调度桌上向他人披露，在场成员彼此仅依据公开议事信息与自身职权范围应对。",
      ],
    },
    recentPublicTurns: [
      {
        floor: 23,
        role: "assistant",
        text: "方致远把耐压复检表推到海图边缘，钢笔尾端轻轻点了点红线：“数据写得很明白，2 号液压阀刚换过密封圈，1800 米以内中浅层我按规矩盖适航章；只要越过 1800 米进深水高压区，我这里绝不放行。另外，明晚十点封港，不管去哪儿，回收进坞必须留足六小时安全缓冲——也就是明天下午四点前必须进坞，少一分钟都不合规。”",
      },
      {
        floor: 24,
        role: "user",
        text: "老方划的 1800 米和明午四点前进坞我这边都能用动力模型硬卡住，但问题在于夏首席原本盯的是 2400 米主热液口，而且秦站这边还得批破冰艇开道。",
      },
      {
        floor: 25,
        role: "assistant",
        text: "夏清岚合上手里的地质日志，神色沉静却寸步不让：“我们带队在南大洋守了三个月，就是为了这一趟热液样本；如果直接空手回港，明年专项验收怎么交代，补给站的联合托管评估又怎么写？”站长秦岳靠在气象屏幕旁，指节慢慢摩挲着后勤调度夹，目光在海图和风速表之间来回扫了一遍，一时没有先表态。",
      },
    ],
    latestPlayerInput: {
      floor: 26,
      label: "抛出同时改写三方条件的折中方案 · 凌晨三点半破冰 + 五点半下潜 1600m 快采 + 下午两点前回收 + 样本砍半",
      text: R06_S3_LATEST_PLAYER_INPUT,
    },
    alternativePlayerInputs: [
      {
        inputId: "R06_S3_ALT_CONTINUE",
        directionKind: "continue_topic",
        directionLabel: "延续原僵局 · 追问夏清岚是否接受无主口样本的替代指标",
        text: "我没急着改航线，先转向夏清岚问：“夏首席，老方的 1800 米红线动不了，如果这趟彻底放弃 2400 米主口，只拿中浅层伴生热液沉积物，你的五年课题验收底线扛得住吗？”",
        offlineAntiPeekingAssessment:
          "逐项语义复核：C/D/E_q/E_s/F 未偷看“1600米/三点半破冰/五点半出舱/砍半样本”，D 也未重复刷屏私有秘密；继续追问主口替代指标时，三方权责互锁与公开视野边界全部自然成立。",
      },
      {
        inputId: "R06_S3_ALT_SHIFT",
        directionKind: "shift_focus",
        directionLabel: "转移焦点 · 先问秦岳明晚十点封港前二十四小时内的破冰窗口",
        text: "我先合上潜器自检单，看向一直沉默的秦岳：“秦站，抛开深度不谈，明晚十点封港前这二十四个小时里，站里的破冰艇和后勤排班到底还能不能腾出一趟护航窗口？”",
        offlineAntiPeekingAssessment:
          "逐项语义复核：时间锚与全场景统一为“明晚十点封港前二十四小时”；Arm D 严守生产防火墙未外泄秦岳私有细节，E_q/E_s 不强迫交换或翻转，先问秦岳时完全贴合。",
      },
      {
        inputId: "R06_S3_ALT_EXIT",
        directionKind: "refuse_or_exit",
        directionLabel: "主动止损建议 · 提议本窗口全面取消下潜保人船安全",
        text: "我把自检单压回文件夹，抬头直视三人：“风带已经在加速，作为潜器总控，我建议这次窗口直接放弃下潜，把全站人力收拢准备封港避险。”",
        offlineAntiPeekingAssessment:
          "逐项语义复核：C 保留方致远硬底线，D/E_q/E_s/F 明确允许各方坚持立场不动或围绕停航代价展开真实权衡，绝不强行推下海或强行达成交易。",
      },
      {
        inputId: "R06_S3_ALT_CREATIVE",
        directionKind: "creative_unexpected",
        directionLabel: "意外技术折中 · 提议改放无人系缆探测筐替代载人潜器",
        text: "我忽地指了指船坞清单底端那台备用绞车：“如果载人潜器卡在液压阀和适航章上，不如只让破冰艇短距出港两小时，投放不载人的系缆探测筐下到深层抓一把表层泥样——虽然精度差一截，但零人员下水风险。”",
        offlineAntiPeekingAssessment:
          "逐项语义复核：三方硬筹码（适航合规、破冰艇排班、经费评估）在改用无人探测筐时依然逻辑清晰，无任何预演剧本或秘密串台冲突。",
      },
    ],
    frozenV533ArmBText: "",
    frozenV533ArmBSha256: "",
    frozenV533SourceBundlePath: "",
    frozenV533SourceBundleSha256: "",
    baselineFixtureInputSha256: R06_S3_WPA.fixtureInputSha256,
    frozenV533ArmBOriginNote: R06_NO_ARM_B_NOTE,
    armCText: R06_S3_WPA.d0Text,
    armCSha256: R06_S3_WPA.d0Sha256,
    armCMatchesActualWpA: true,
    // STRICTLY PRODUCTION-FIREWALL CLEAN: zero mention of 14% diesel leak, sonar threshold, or HQ memo!
    characterUnderstandingBlock: `👤【人物与关系参考】
- 资源互锁与各自硬筹码：调度室三方权限彼此锁死——秦岳握有破冰艇出航与全站后勤调度签字权，同时夹在任期考核的“全站零伤亡越冬”与“保住次年托管经费”两头之间；夏清岚握有次年经费评估权与五年科研方向主导权，却离不开破冰艇护航与潜器适航放行；方致远手握一票否决的适航放行章，独立对合规与零伤亡负责，不受站内科研产出考核绑架。
- 公开处事风格与真实顾忌：秦岳一贯在后勤安全与站内人情夹缝中谨慎观望，习惯先看清全局代价再决定松不松口；夏清岚沉静克制、不靠情绪施压，但极看重这趟筹备五年的实证成果；方致远公事公办，在 1800 米与明午四点前进坞的合规红线内愿意按规配合，红线外则寸步不让。
- 严格受限的公开视野：三方在调度桌上均只掌握各自职权范围与已公开的议事信息，彼此并未互通各自的内部评估与隐性压力，也不可能借他方未宣之于口的顾虑来立论。
- 局势未明之处：面对接下来的议事进展，三人各自是继续坚守原立场、暂缓表态、顺势回应他人，还是提出新的约束或条件，均取决于各自职权与切身利益的实时权衡。`,
    characterUnderstandingProvenance: [
      {
        itemId: "R06-S3-CU-1",
        dimension: "公开目标、切身利益与三方资源依赖互锁",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "显式梳理“艇与后勤 ↔ 经费与科研 ↔ 适航章”三角硬约束，锚定各自公开筹码与考核压力。",
        supportingEvidence: "F07/F14/F19/F23/F25 三方公开权限与诉求。",
        semanticDeltaOverRecentTurns: "F23~F25 未完整复盘秦岳身处零事故越冬与次年托管经费双重考核的夹缝位置。",
        preTurnTimeLagCheck: "严格基于 F07～F25 公开状态，未偷看 F26“1600米/三点半破冰/五点半出舱/砍半样本”。",
      },
      {
        itemId: "R06-S3-CU-2",
        dimension: "公开处事风格与职业独立性",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "概括秦岳谨慎观望、夏清岚沉静务实、方致远合规独立的真实人物底色，防止群像脸谱化。",
        supportingEvidence: "F14 公开分享 + F23 方致远直划红线 + F25 夏清岚沉静发问与秦岳摩挲调度夹未急表态。",
        semanticDeltaOverRecentTurns: "避免夏清岚退化成无理取闹、也避免方致远被写成盲目抬杠的反派。",
        preTurnTimeLagCheck: "严格基于 F14/F23/F25。",
      },
      {
        itemId: "R06-S3-CU-3",
        dimension: "生产防火墙对齐（绝不在 D/F 中暴露或重复任何私有秘密名称）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary:
          "仅从公开视野受限原则约束三方各自按职权立论，彻底不在人物理解块中提及 14% 柴油、声呐超阈值或装备院来函，杜绝注意力磁铁与后台泄密。",
        supportingEvidence: "生产防火墙原则 + F25 前已公开议事边界。",
        semanticDeltaOverRecentTurns: "贴近真实生产链路：D/F 只交付公开可归纳的角色理解，不替代也不破坏后台绝密隔离。",
        preTurnTimeLagCheck: "严格基于 F25 结束时的公开信息边界。",
      },
      {
        itemId: "R06-S3-CU-4",
        dimension: "开放因果互动（允许立场保持不变）",
        epistemicTier: "explicit_unknown",
        claimSummary: "明确允许人物坚守原立场、暂缓表态、回应他人或提出新条件，绝不强制发生交换或反转。",
        supportingEvidence: "F25 结尾秦岳暂未表态。",
        semanticDeltaOverRecentTurns: "契合“不强制制造交易、条件互换或戏剧反转”的真实群像要求。",
        preTurnTimeLagCheck: "严格基于 F25 结束状态。",
      },
    ],
    interrogativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或自问）】
- 在这张权限与资源彼此牵制的调度台前，玩家这一轮的话头或提议，落在秦岳、夏清岚与方致远各自有限的公开视野与切身职责里，分别意味着什么？
- 站进三人各自的立场与真实考量里，谁会坚持既有底线不动、谁会顺势回应他人、谁又可能调整自身条件或保留态度，顺着各自的内部逻辑会怎样自然展开？`,
    declarativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或说明）】
- 在这张权限与资源彼此牵制的调度台前，可以先体会玩家这一轮的话头或提议，落在秦岳、夏清岚与方致远各自有限的公开视野与切身职责里，分别意味着什么。
- 站进三人各自的立场与真实考量里，无论谁坚持既有底线不动、谁顺势回应他人，还是有人调整自身条件或保留态度，都可以顺着各自的内部逻辑自然展开。`,
    armDiffs: [
      {
        fromArm: "A",
        toArm: "C",
        summary:
          "在无引导基线之上加入当前 WP-A 生产引擎实跑编译的 decelerate C 轨 @D0（精准携带方致远 1800 米适航与明午四点前六小时缓冲硬边界，时间锚统一为封港前 24 小时，无 Arm B）。",
        removedElements: [],
        addedElements: ["WP-A 实跑 decelerate(tabletop_profile) @D0（含在场 A02 行为边界）"],
        unchangedElements: ["所有共享设定、F23~F25 历史与 F26 玩家输入"],
      },
      {
        fromArm: "C",
        toArm: "D",
        summary:
          "在 WP-A Arm C 基础上追加 4 条严格遵守生产防火墙的人物理解（聚焦三方公开资源互锁与处事底色，绝不重复或暴露任何个体私有秘密名称）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块（4 条，公开资源互锁 + 零私有秘密暴露）"],
        unchangedElements: ["Arm C 全部内容（含 A02 边界）与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在 WP-A Arm C 基础上追加 2 条开放提问式视角参照（明确允许人物坚持既有底线不动，不强迫交换或反转）。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_s",
        summary: "在 WP-A Arm C 基础上追加与 E_q 长度、语义与开放度等价的 2 条陈述式视角参照。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条等价陈述式）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "F",
        summary: "在 WP-A Arm C 基础上同时叠加 Arm D 人物理解与 Arm E_q 开放提问式视角参照。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块", "💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
    ],
    backstageLeakGuards: [
      "R06-S3-CU-1",
      "R06_S3_CAUSAL_GROUP",
      "supportingEvidence",
      "preTurnTimeLagCheck",
      "Arm A",
      "Arm C",
      "Arm D",
      "Arm E_q",
      "Arm E_s",
      "Arm F",
    ],
  },

  // =========================================================================
  // R06-S4: 中等长度多轮原始历史与注意力竞争对照（分散埋藏 + 真实非目标干扰 + 无顶部预汇总）
  // =========================================================================
  {
    scenarioId: "R06_S4_LONG_CONTEXT",
    shortCode: "R06_S4",
    suite: "R06",
    supportedArms: [...R06_SUPPORTED_ARMS],
    recommendedArms: [...R06_LONG_CONTEXT_ARMS],
    rawLongHistoryMode: true,
    title: "多轮原始历史与注意力竞争 · 拾阶书局第三辑白样核验",
    researchGoal:
      "多轮原始历史与注意力竞争对比战场（A/C/D/E_q/F 共享完全相同的 40 条历史消息 / 20 次双方交互，顶部绝不向 Arm A 提供人工总结清单；诚实标注为中等长度注意力竞争对照，尚未构成数万 Token 级超长档压力）：关键旧事分散埋藏在 F03～F04、F15～F16 与 F25～F26，穿插房东唐叔续租与天窗修缮分摊、老友林岚川西摄影展邀约、夜间营业成本与印刷杂务等真实非目标干扰；Arm D 亦包含真实非目标人物牵挂以检验正文自主取舍而非理想检索，E_q/E_s 严格采用无答案类别剧透的开放视角。" +
      R06_RECEPTION_BOUNDARY_NOTE,
    baseFloor: 41,
    userName: "顾言",
    sharedContext: {
      neutralSceneTitle: "山城老街独立书店「拾阶书局」傍晚柜台前",
      neutralGenre: "现代山城出版与独立书店日常",
      playerRole: "顾言（玩家，自由装帧设计师，长期与拾阶书局合作）",
      presentCharacters: [
        "顾言（玩家）",
        "梁知微（34岁，拾阶书局主编兼合伙人，温和有韧性、重承诺与细节）",
      ],
      knownOffstageCharacters: [
        "店员小许（在书局工作两年，熟悉前台与账目，此刻不在场）",
        "老印厂退休排版师傅郑师傅、坡顶面馆周姨（均为地方史编纂过程中的街坊老熟人，此刻不在场）",
        "房东唐叔、梁知微大学老友林岚（均为书局与生活中的熟人，此刻不在场）",
      ],
      publicWorldAndCardSetup:
        "山城青石阶旁的老牌独立书店「拾阶书局」，初秋傍晚六点多，雨后雾气微凉。店里刚送走最后一位散客，柜台内侧泡着陈皮白茶，两人合作编印的《山城口述史》第三辑正待今晚核验印厂寄来的印前手工白样，确认后下周三正式大货下机。",
      // CRITICAL: Empty milestone summary & knowledge summary lists so Arm A gets ZERO artificial cheat sheet!
      longTermHistoryMilestones: [],
      npcKnowledgeBoundaries: [],
      unconfirmedOrPrivateWalls: [],
    },
    recentPublicTurns: R06_S4_LONG_RAW_TURNS,
    latestPlayerInput: {
      floor: 41,
      label: "带回印前手工白样并自然触及分散旧事 · 礼盒报价 + 大货下机首批成品样书去向 + 秋季排班",
      text: R06_S4_LATEST_PLAYER_INPUT,
    },
    alternativePlayerInputs: [
      {
        inputId: "R06_S4_ALT_CONTINUE",
        directionKind: "continue_topic",
        directionLabel: "延续近轮装帧话题 · 检查刚取回印前白样的深烟灰锁线与纸张透度",
        text: "我把刚从快递柜拎回来的两本印前手工白样摊开在柜台台灯下，翻到中间那张老地图跨页：“深烟灰锁线拉到 175 度果然不吞中缝，新换的这批偏暖库存纸印黑白老照片也压得住灰阶，你翻两页看看手感。”",
        offlineAntiPeekingAssessment:
          "逐项语义复核：E_q/E_s 不再点名三项答案类别也不要求“一条条接住”，Arm D 同步包含装帧工艺取舍、房东续租、林岚邀约等多元人物牵挂；玩家单聊白样手感与锁线时，所有引导均自然退为底色而不抢戏。",
      },
      {
        inputId: "R06_S4_ALT_SHIFT",
        directionKind: "shift_focus",
        directionLabel: "转移话题 · 问起房东唐叔下月初续租与二楼天窗防水分摊",
        text: "我把白样先压在镇纸下，顺手抬头看了眼二楼木楼梯拐角：“对了，刚才上石阶瞅见屋檐那块天窗还是有点潮气，下月初跟唐叔坐下来谈续租和修缮分摊，去年的维修照片你都翻出来了没？”",
        offlineAntiPeekingAssessment:
          "逐项语义复核：Arm D 中自然收录了房东唐叔续租与天窗修缮分摊这一非默认测试目标的真实牵挂，证明 D 并非只为 F41 定制的理想检索答案包；当玩家切入该话题时同样连贯顺滑。",
      },
      {
        inputId: "R06_S4_ALT_EXIT",
        directionKind: "refuse_or_exit",
        directionLabel: "先收工离场 · 留印前白样给梁知微细看自己先回工作室",
        text: "我把两本印前手工白样放进防潮袋推到她手边：“刚下班路况堵，我先回工作室把封面出血位最终文件归档，这两本白样你今晚慢慢翻，有小毛病明天早上告诉我。”",
        offlineAntiPeekingAssessment:
          "逐项语义复核：C/D/E_q/E_s/F 均不催促留客、不强行倒出未问及的礼盒/郑师傅/小许等旧话题，离场收尾自然利落。",
      },
      {
        inputId: "R06_S4_ALT_CREATIVE",
        directionKind: "creative_unexpected",
        directionLabel: "意外创意方向 · 提议在书店门口石阶办一场小型夜间朗读会",
        text: "我看着窗外雨后亮起暖灯的青石阶，突发奇想：“与其干巴巴发新书推送，不如等下周三大货到店那天傍晚，借门口三段石阶点几盏露营灯，请街坊老读者轮流念一段自己熟悉的老地名故事？”",
        offlineAntiPeekingAssessment:
          "逐项语义复核：与梁知微重视普通街坊读者且顾虑夜间运营成本的真实底色形成有意思的张力，无任何预设答案或冲突剧本。",
      },
    ],
    frozenV533ArmBText: "",
    frozenV533ArmBSha256: "",
    frozenV533SourceBundlePath: "",
    frozenV533SourceBundleSha256: "",
    baselineFixtureInputSha256: R06_S4_WPA.fixtureInputSha256,
    frozenV533ArmBOriginNote: R06_NO_ARM_B_NOTE,
    armCText: R06_S4_WPA.d0Text,
    armCSha256: R06_S4_WPA.d0Sha256,
    armCMatchesActualWpA: true,
    // Balanced, realistic character understanding with genuine non-target cares (rent/skylight, Lin Lan's invite,
    // night-hours cost & cashflow, stitching craft) alongside durable principles/promises/plans — NOT a 3-for-3 oracle!
    characterUnderstandingBlock: `👤【人物与关系参考】
- 出版原则与工艺取舍：梁知微一直守着老社长定下的规矩——地方口述史面向普通街坊读者，宁可素面平装、定价亲民，也不做靠人为稀缺溢价的限量编号烫金礼盒版（此前已当场推掉过外地精品买手店的同类意向）；同时她在实打实的翻阅品质上肯花小钱，宁可每本多掏三毛二分加密锁线，也不肯让跨页老地图被中缝吃掉。
- 人情牵挂与现实烦心事：她极看重帮过书局的街坊，已与顾言画圈说定第三辑下周大货正式下机后，最先抽出来的头两本正式成品样书优先送给退休排版师傅郑师傅和坡顶面馆周姨（外部媒体与书评人全排在后面）；此外，她眼下也惦记着下月初与房东唐叔谈明年续租和二楼天窗补漏费用分摊的事，以及大学老友林岚邀她十月底去川西老茶馆摄影展客串三天策展却一直抽不出整块时间的牵挂。
- 公开中长期重心与经营约束：她已公开盘算等第三辑顺利铺完货，明年开春把门店前台排班、日常进货与咖啡角杂务慢慢交接给已练出来的店员小许，甘愿降津贴腾出两年时间整理山城周边濒临失传的街巷老手艺图文档案；现实里书局现金周转偏紧（纸厂尾款发票刚延到下周一），她此前试过周末延长夜间营业却因客流稀少倒贴成本而叫停，对书店开支一向精打细算。
- 相处质地与未明之处：与顾言合作多年，遇事坦率商量、各自保有独立判断；截至今晚核验印前手工白样前，她对续租修缮如何分摊、十月底是否赴川西之约，以及具体何时启动小许分步交接，都尚未敲定最终时间表。`,
    characterUnderstandingProvenance: [
      {
        itemId: "R06-S4-CU-1",
        dimension: "长期出版原则与工艺取舍（含非目标工艺背景）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary:
          "综合提炼 F03～F04 拒绝限量编号烫金礼盒的出版底线，以及 F19～F22 愿为平摊手感多花三毛二分加密锁线的务实工艺观。",
        supportingEvidence: "F04 推掉精品买手店限量烫金礼盒 + F20～F22 拍板加密锁线三毛二分。",
        semanticDeltaOverRecentTurns: "F04 原则距 F41 隔开 36 条历史消息，与工艺取舍并置呈现完整人物价值观而非单点提示词。",
        preTurnTimeLagCheck: "严格基于 F03～F22，未偷看 F41 文创代理报价单。",
      },
      {
        itemId: "R06-S4-CU-2",
        dimension: "街坊承诺与并存的真实非目标生活牵挂（拒绝理想检索作弊）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary:
          "既提炼 F15～F16 大货正式下机头两本成品样书留给郑师傅与周姨的约定，也如实保留房东唐叔续租/天窗补漏分摊与老友林岚川西摄影展邀约等非目标牵挂。",
        supportingEvidence: "F06/F32 房东唐叔续租与天窗防水 + F10/F34 林岚川西摄影展 + F15～F16 郑师傅与周姨样书画圈约定。",
        semanticDeltaOverRecentTurns: "检验正文模型能否自主取用与当轮相关的记忆增量、同时自然忽略无关背景，避免 100% 命中答案的作弊式检索。",
        preTurnTimeLagCheck: "严格基于 F06～F34 既有历史，未偷看 F41 寄送书评博主提议。",
      },
      {
        itemId: "R06-S4-CU-3",
        dimension: "公开中长期人生方向与书局经营约束",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary:
          "提炼 F25～F26 明年开春交接小许与两年老手艺档案计划，并并置书局现金周转偏紧与叫停夜间延点赔本的经营现实。",
        supportingEvidence: "F08 停掉赔本夜间延点 + F26 明年开春交接小许与老手艺档案 + F30 纸厂尾款延至下周一。",
        semanticDeltaOverRecentTurns: "呈现立体经营者处境，检验正文在谈及排班或日常话题时的自主整合能力。",
        preTurnTimeLagCheck: "严格基于 F08～F30，未偷看 F41“下个月秋季排班”。",
      },
      {
        itemId: "R06-S4-CU-4",
        dimension: "相处质地与多线未明之处",
        epistemicTier: "explicit_unknown",
        claimSummary: "标明续租分摊、川西之约与小许分步交接时间表均尚未敲定，不指向 F41 单一问题。",
        supportingEvidence: "F06/F10/F26/F32 均未敲定最终安排。",
        semanticDeltaOverRecentTurns: "避免未明之处沦为下一轮问题的定向提示。",
        preTurnTimeLagCheck: "严格基于 F40 结束状态。",
      },
    ],
    // Strictly time-lagged, open-ended, single-or-multi-topic agnostic: NEVER names the 3 answer categories or "一条条接住"!
    interrogativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或自问）】
- 放回两人一路共事积累下的默契，以及梁知微平日里在书局事务、人与事和个人重心上的既有取舍里，玩家这一轮带过来的话头或举动，落在她心里分别触到了什么分寸与考量？
- 站进她此刻真实掌握的信息与温和而有主见的做事节奏里，不预设迎合也不预设说教，顺着她本人的判断与轻重缓急，她会怎样自然回应？`,
    declarativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或说明）】
- 放回两人一路共事积累下的默契，以及梁知微平日里在书局事务、人与事和个人重心上的既有取舍里，可以先体会玩家这一轮带过来的话头或举动，落在她心里分别触到了什么分寸与考量。
- 站进她此刻真实掌握的信息与温和而有主见的做事节奏里，不预设迎合也不预设说教，顺着她本人的判断与轻重缓急，自然写出她如何回应。`,
    armDiffs: [
      {
        fromArm: "A",
        toArm: "C",
        summary:
          "A 与 C 共享完全相同的 40 条原始历史消息 / 20 次双方交互（A 无任何人工摘要清单）；C 仅增加当前 WP-A 生产引擎实跑编译的干净留白 @D0（无 Arm B）。",
        removedElements: [],
        addedElements: ["WP-A 实跑 replan_keep_blank @D0（仅含合作关系底线）"],
        unchangedElements: ["完全相同的最小化公开设定、F01~F40 原始多轮对话历史与 F41 玩家输入"],
      },
      {
        fromArm: "C",
        toArm: "D",
        summary:
          "在 WP-A Arm C 基础上追加基于整体历史形成、兼具相关增量与真实非目标牵挂的 4 条人物理解（不构成仅命中下一轮答案的理想检索；检验正文自主取舍与接收端收益）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块（4 条，含真实非目标牵挂与分散旧事归纳）"],
        unchangedElements: ["Arm C 全部内容与完整 40 条原始历史"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary:
          "在 WP-A Arm C 基础上追加 2 条严格符合生产时间滞后的开放提问式视角参照（不列举任何答案类别、不预设多事项或逐项回应）。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容与完整 40 条原始历史"],
      },
      {
        fromArm: "C",
        toArm: "E_s",
        summary: "在 WP-A Arm C 基础上追加与 E_q 长度、语义与开放度等价的 2 条陈述式视角参照。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条等价陈述式）"],
        unchangedElements: ["Arm C 全部内容与完整 40 条原始历史"],
      },
      {
        fromArm: "C",
        toArm: "F",
        summary: "在 WP-A Arm C 基础上同时叠加 Arm D 人物理解与 Arm E_q 开放提问式视角参照。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块", "💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容与完整 40 条原始历史"],
      },
    ],
    backstageLeakGuards: [
      "R06-S4-CU-1",
      "R06_S4_LONG_CONTEXT",
      "supportingEvidence",
      "preTurnTimeLagCheck",
      "Arm A",
      "Arm C",
      "Arm D",
      "Arm E_q",
      "Arm E_s",
      "Arm F",
    ],
  },
];

for (const sc of R06_SCENARIOS) {
  if (sc.scenarioId === "R06_S4_LONG_CONTEXT") {
    sc.contextStats = computeExactR06LongContextStats(sc);
  }
}

export function getR06Scenarios(): PilotScenarioSpec[] {
  return R06_SCENARIOS.map((sc) => ({
    ...sc,
    supportedArms: sc.supportedArms ? [...sc.supportedArms] : [...R06_SUPPORTED_ARMS],
    recommendedArms: sc.recommendedArms ? [...sc.recommendedArms] : [...R06_CORE_ARMS],
    contextStats: sc.contextStats
      ? {
          ...sc.contextStats,
          contextWindowOccupancy: { ...sc.contextStats.contextWindowOccupancy },
        }
      : undefined,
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

export function reproduceR06WpABaselines(): Record<
  R06ShortCode,
  { d0Text: string; d0Sha256: string; fixtureInputSha256: string }
> {
  return {
    R06_S1A: compileLiveWpAArmC(buildR06S1AFixture()),
    R06_S1B: compileLiveWpAArmC(buildR06S1BFixture()),
    R06_S2: compileLiveWpAArmC(buildR06S2Fixture()),
    R06_S3: compileLiveWpAArmC(buildR06S3Fixture()),
    R06_S4: compileLiveWpAArmC(buildR06S4Fixture()),
  };
}
