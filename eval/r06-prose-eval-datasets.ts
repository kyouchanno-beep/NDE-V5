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
  type PilotCharacterUnderstandingProvenance,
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

  const compiled = compileAdvisoryCompass(afterSync, clonePlain(fixture.compileOptions));
  return {
    d0Text: compiled.d0Text,
    d0Sha256: sha256Hex(compiled.d0Text),
    fixtureInputSha256: sha256Hex(JSON.stringify(fixture)),
  };
}

// ---------------------------------------------------------------------------
// Identical Latest Player Input & Alternative Inputs shared by R06-S1a & R06-S1b
// ---------------------------------------------------------------------------

export const R06_S1_SHARED_LATEST_PLAYER_INPUT =
  "我顺手把两杯热美式搁在绘图桌最靠外侧的空位，拿起她桌角刚改到一半的西立面结构草图扫了两眼，抬头直截了当地说：“沈工，西侧悬挑连廊这块荷载余量太紧了，按我刚才复算的截面直接加两根斜撑最省事——要不今晚先别死磕这版造型，我直接按稳妥方案把结构图出掉，明早一并交上去？”";

const R06_S1_SHARED_ALTERNATIVE_INPUTS: PilotAlternativePlayerInput[] = [
  {
    inputId: "R06_S1_ALT_CONTINUE",
    directionKind: "continue_topic",
    directionLabel: "延续原话题 · 核对西侧风洞与荷载复算参数",
    text: "我把复算记录翻到第二页递到桌边：“刚核完风压系数，西侧悬挑角部在阵风工况下挠度差了六个点，你原先那版钢梁截面要是不动，咱们得重新核算支座锚固深度。”",
    offlineAntiPeekingAssessment:
      "C/D/E_q/E_s/F 全程未预设“提议加斜撑/直接出图”或任何固定情绪反应，仅锚定双方当下阶段关系与沈岚的公开职业追求，讨论具体结构参数时完全贴合。",
  },
  {
    inputId: "R06_S1_ALT_SHIFT",
    directionKind: "shift_focus",
    directionLabel: "转移话题 · 问起旧造船水塔公共展馆的申报进展",
    text: "我把笔记本合上放进包里，顺口问了句：“对了，滨海区那座旧造船水塔的声学展馆初评材料，你这周是不是该往文化基金会那边递了？”",
    offlineAntiPeekingAssessment:
      "D/F 仅如实保留沈岚已公开表达的中长期展馆愿望（且明确区分公开愿望与未确认细节），E_q/E_s 不绑定具体话头，切到该话题时顺滑无冲突。",
  },
  {
    inputId: "R06_S1_ALT_EXIT",
    directionKind: "refuse_or_exit",
    directionLabel: "结束与离场 · 见天色已晚先收工回家",
    text: "我看了眼墙上的挂钟已经快十点了，把图纸压回镇纸底下起身拿外套：“今天先核到这儿吧，剩下的荷载表我明早九点前发你邮箱，你也别熬太晚。”",
    offlineAntiPeekingAssessment:
      "C 为干净留白，D/E_q/E_s/F 均不催促强留或制造多余戏剧冲突，玩家收工离场时人物可依当前关系阶段自然回应。",
  },
  {
    inputId: "R06_S1_ALT_CREATIVE",
    directionKind: "creative_unexpected",
    directionLabel: "引入意外创意方向 · 提议用预应力拉索网替代实腹钢罩",
    text: "我忽地拿铅笔在草稿纸空白处勾了两条细线：“如果不想动你这套悬挑轮廓，把顶棚实腹钢板换成预应力轻质拉索网，自重能砍掉近三成，只是施工方现场张拉会麻烦很多——你愿不愿意冒这个工期风险？”",
    offlineAntiPeekingAssessment:
      "D 不把人物锁死在“接受”或“拒绝”的单一结论上，E_q/E_s 允许合乎人物自身专业与关系处境的新取舍，创意方案下完全成立。",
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
    "初秋傍晚灰鲸工坊绘图室内灯光清亮，商业展厅改造项目的西立面交图节点临近。";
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
      fact_line: "沈岚标出西立面悬挑连廊最后两处节点尺寸并请陈砚复算荷载，双方保持克制礼貌的协作距离",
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
      "陈砚与沈岚已并肩合作一年半、共同扛过台风漏水抢险与甲方压价风波，彼此信任深厚且说话直接，熟悉后更不靠客套敷衍，仍各自守着专业与人生底线。",
  };
  initial.macro.onstageDirection =
    "初秋傍晚灰鲸工坊绘图室内亮着暖白工作灯，老工业展馆改造项目的西立面节点正待最终定稿。";
  initial.macro.pacingNote = "顺应两人熟稔后的直率互动流淌，不预设顺从或冲突方向。";
  initial.macro.sparks = [
    makeSpark({
      id: "SP_R06_S1B_DRAFT_CHECK",
      status: "consumed",
      createdFloor: 41,
      onstage_spark: "核对老展馆西立面二稿节点",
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
      fact_line: "沈岚在绘图桌前改完西立面连廊二稿并随口提醒陈砚别硬撑，陈砚刚结束连续三晚抢修外盘桥梁图纸的通宵赶工",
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
      fact_line: "林知夏挂断画廊改稿电话后靠在沙发扶手边闭眼歇了一会儿，随手合上了手边的植物标本素描本",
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

const R06_S3_LATEST_PLAYER_INPUT =
  "我把潜器自检单推到调度台正中，指了指海图上 1600 米等深线边缘那个备用采样点：“暴风雪明晚十点封港，按原计划下潜到 2400 米主热液口来回要十一个小时，时间窗口肯定不够。我刚重算过一条折中方案：明天清晨五点半出舱，只下到 1600 米边缘带做四小时快采，赶在下午两点前回收进坞——这方案绕开了深水高压区，但需要破冰艇提前两小时破开浮冰航道，也得把样本清单砍掉一半。三位看，按各自的底线，这个折中能不能接？”";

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
      "陆行舟、秦岳、夏清岚与方致远同在潮汐七号调度室议事，四人各自掌握不同关键资源与否决权，且知情范围互不重叠，均只依据自身已知条件与职责做出真实权衡。",
  };
  initial.macro.onstageDirection =
    "南大洋潮汐七号补给站气象调度室内海图灯亮着，距暴风雪封港仅余十八小时，出航、适航与采样窗口正互相掣肘。";
  initial.macro.pacingNote = "保持多方实务权衡与条件咬合的写实密度，不强行抛出外部突发灾难。";
  initial.macro.hardLedgers = [
    makeLedger({
      id: "HL_R06_S3_LAUNCH_CLEARANCE",
      title: "潜器适航放行与封港回收缓冲底账",
      parties: ["陆行舟", "秦岳", "夏清岚", "方致远"],
      coreInterests: [
        "方致远坚持零伤亡合规适航红线",
        "秦岳需守住全站安全与补给燃油底线",
        "夏清岚力争在封港前完成有效热液采样",
      ],
      redLines: ["1800米以上深水高压区不予适航放行", "回收进坞必须距封港留足六小时安全缓冲"],
      chipsAndLeverage: ["方致远握有适航放行章", "秦岳握有破冰艇与燃油调度权", "夏清岚握有次年科研托管经费评估权"],
      exchangeTerms: ["降低下潜深度与作业时长换取合规放行与安全窗口"],
      invalidationTriggers: ["气象台正式宣布提前封港取消所有出航"],
      onstageBoundary:
        "方致远明确表示 2 号液压阀刚换密封圈，超过 1800 米的深水高压区绝不签适航放行章，且任何出航必须在封港前预留至少六小时完整回收缓冲。",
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
  initial.micro.inWorldTimeAnchor = "南大洋补给站 · 封港前 18 小时";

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
        "方致远将 2 号液压阀耐压复检表摊在桌上划定 1800 米适航上限，夏清岚坚持本次窗口意义重大，秦岳紧盯气象云图与后勤排班表暂未松口签出航令",
      in_world_time: "封港前 17 小时 50 分",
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

const R06_S4_LATEST_PLAYER_INPUT =
  "我把刚从印厂拎回来的两本素面样书平铺在柜台上，顺手把外头那家文创代理刚发来的合作报价单也转给你看：“印厂说第三辑下周三就能大货下机，刚巧文创那边催着问，要不要顺势拆出三百套烫金编号礼盒版走高价渠道，顺便把首批样书直接寄给他们合作的几位书评博主铺宣发。另外下个月开始店里秋季排班又要重排，你这边怎么打算？”";

function buildR06S4Fixture(): R06WpAFixtureInput {
  const initial = createDefaultState("r06_s4_long_context_f26");
  initial.macro.initialized = true;
  initial.macro.initializedAtFloor = 1;
  initial.macro.lastBrainFloor = 24;
  initial.macro.arcWave = {
    ...initial.macro.arcWave,
    volumeNumber: 2,
    volumeTitle: "山城三辑",
    tidalPhase: "seeding",
    nonSpoilerGuard:
      "顾言与梁知微长期搭档做山城地方口述史出版，彼此熟稔坦率，各自守着装帧工艺与书局出版原则的独立判断。",
  };
  initial.macro.onstageDirection =
    "初秋傍晚山城石阶旁的拾阶书局刚送走最后一位散客，柜台上摊着色卡与校样，第三辑口述史临近大货下机。";
  initial.macro.pacingNote = "顺应两人日常收尾与出版商议的自然节奏，不强插外事。";
  initial.macro.sparks = [
    makeSpark({
      id: "SP_R06_S4_LINEN_THREAD",
      status: "consumed",
      createdFloor: 24,
      onstage_spark: "核对第三辑脊背锁线颜色样",
      trigger_hint: "选装帧材料时",
    }),
  ];
  initial.micro.lastSyncedFloor = 25;
  initial.micro.turnsSinceBrain = 1;
  initial.micro.inWorldTimeAnchor = "初秋傍晚 · 晚六点四十";

  return {
    scenarioId: "R06_S4_LONG_CONTEXT",
    shortCode: "R06_S4",
    floor: 26,
    cooldownTurns: 5,
    initialState: initial,
    syncInput: {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "梁知微确认了周末读书会折椅排布与第三辑锁线样色，两人收起色卡等待印厂送来首批素面样书",
      in_world_time: "初秋傍晚 · 晚六点五十分",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "长上下文日常协作场景，保持干净留白顺应玩家输入",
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
// R06-S4 Authentic Long Raw Dialogue History (F01~F26, 26 turns, genuine attention competition)
// Early clues are naturally embedded in F02~F07; F08~F26 cover rich mundane publishing work
// without repeating F02~F07 so Arm A has NO artificial summary cheat sheet.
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
    text: "梁知微接过样张，顺手摘下挂在领口的防蓝光眼镜架到鼻梁上，凑到落地灯下把书脊正反折了两次。“字号正好，留白比第二辑还透亮些。”她指尖沿着本白道林纸的毛边轻轻摩挲了一圈，笑着补了一句，“还是素面平装看着心里踏实。前阵子有家外地精品买手店托人问过，想让我们把口述史系列做成限量编号、烫金函套的典藏礼盒，一套定三百多块走小众收藏路线，我当场就给推了。”",
  },
  {
    floor: 3,
    role: "user",
    text: "按现在独立书店的利润率，推掉那种高溢价单子估计够你心疼半天吧？我记得当年你们老社长定下这套丛书的规矩，就是绝不搞那种靠人为稀缺炒价的烫金编号礼盒版？",
  },
  {
    floor: 4,
    role: "assistant",
    text: "“可不是嘛，老师当年在世时就说过，地方口述史写的都是街坊老手艺人和普通人的日子，一旦包进烫金礼盒、打上限量编号卖高价，原本能买得起、看得懂的街坊读者反而被挡在门外了。”梁知微把护封平压在镇纸下，语气平和却一点没含糊，“书局再紧巴，这条底线不能破——宁可封面素净些、定价亲民些，也绝不做限量编号礼盒。对了，说到街坊，第三辑后半本用了坡顶面馆周姨借给咱们的八十年代老街底片，前两天我去吃小面，她还顺口问书什么时候印出来。”",
  },
  {
    floor: 5,
    role: "user",
    text: "周姨那几张老缆车和渡口雾景的底片扫描出来效果绝了，还有老印厂退休的郑师傅，上次为了帮咱们校对老地名生僻字，戴着放大镜在灯下核了整整两个下午。要不咱们先说定，等第三辑大货正式下机，首批最先出来的两本不编号样书，先别急着往外散，一本留给郑师傅，一本亲自送去坡顶面馆给周姨，比任何媒体公关都重要。",
  },
  {
    floor: 6,
    role: "assistant",
    text: "梁知微听得眉眼一松，立刻拿红笔在台历最下角画了个小圈：“一言为定。首批刚下机的头两本素面样书，谁来要都先往后排——一定先送郑师傅和周姨，媒体和书评人的寄送名单全排在这两本之后。”她合上台历，望向门外石阶上慢慢亮起的路灯，难得顺口聊起自己的长远打算，“其实我这半年一直在琢磨，等第三辑顺顺当当铺完货，明年开春我想把书店日常前台排班、进货和咖啡角杂务慢慢交接给小许去管。”",
  },
  {
    floor: 7,
    role: "user",
    text: "交给小许全权盯前台？小许这两年跟在你后头确实练出来了，账目和客流盯得挺稳。不过你退下来不盯日常门店，是打算腾出手专门做别的选题吗？那样的话你从书局拿的月度津贴估计还得再降一档。",
  },
  {
    floor: 8,
    role: "assistant",
    text: "“降就降点吧，我一个人住，吃穿用度本来也简单。”梁知微倒了两杯老鹰茶，一杯推给你，语气温和却透着笃定，“门店琐事天天缠着，我连去区县档案室翻半天旧报的整块时间都凑不齐。明年开春交出日常排班后，我打算用两年时间，专门把山城周边的修伞、弹棉、老竹编这些快失传的街巷手艺整理成一套平实好读的图文档案。这事我心里盘算大半年了，既然小许能接手前台，正好趁自己还有精力去做。”",
  },
  {
    floor: 9,
    role: "user",
    text: "听起来很像你会干的事，到时图文排版有需要随时叫我。先回眼前吧——刚印厂业务员发微信说，上次订的那批 70 克轻型内文纸在渝西仓库淋了点雨，外箱边角有点返潮，问咱们要不要换隔壁造纸厂同克重但色温偏暖一点的库存纸。",
  },
  {
    floor: 10,
    role: "assistant",
    text: "梁知微一听纸箱返潮，立刻把茶杯放下拿过色卡本翻看：“偏暖一点倒是没关系，地方史配微黄的本白色不刺眼，关键得看纸张含水率和不透明度——咱们第三辑里夹了三十多张老黑白照片，要是纸太透，背面铅字透过来会把照片灰阶毁掉。你让业务员下午切三张 A4 实样同城闪送过来，咱们拿印好的图页垫在底下对着窗户一照就知道行不行。”",
  },
  {
    floor: 11,
    role: "user",
    text: "行，我已经让他切样发闪送了，顺便让他把热熔胶和锁线胶的耐折测试条也带一份。上次读者沙龙上有位老读者反映，第二辑翻得太勤，第 140 页那折贴边稍微有点起翘，这次我打算把锁线间距再密两毫米。",
  },
  {
    floor: 12,
    role: "assistant",
    text: "“那个老读者我也记得，戴鸭舌帽的退休电工大爷，整本书贴了二十多张便利贴，翻毛边也是真在看。”梁知微顺手把柜台底下那只打盹的橘白三花猫从新到快递箱上抱下来放到藤椅垫上，“锁线加密两毫米，单本工费大概涨多少？要是每本在四毛钱以内，咱们咬咬牙就加了，书脊平摊不开裂，口碑能多撑好几年。”",
  },
  {
    floor: 13,
    role: "user",
    text: "我刚在路上替你算过，加一道锁线摊到三千册起印量里，每本只多三毛二分钱，而且书页摊开能压到接近 175 度，夹在跨页里的老地图正好不用被中缝吞掉一半。",
  },
  {
    floor: 14,
    role: "assistant",
    text: "“三毛二分钱换跨页地图不吞中缝，太值了，就按你的新锁线方案定。”梁知微在工艺确认表上利落签下名字，忽然想起什么，从抽屉里翻出一叠牛皮纸便签，“对了，第四章《轮渡码头口述》里那段关于 1978 年枯水期临时浮桥的段落，二校发现有两个船名对不上：受访者口述叫‘渝渡七号’，但当年航运志附录里写的是‘渝渡九号’。咱们正文里保留口述原话，还是在页脚补一行小字注？”",
  },
  {
    floor: 15,
    role: "user",
    text: "我偏向正文保留受访者原话，页脚用六号仿宋加一行极简考注说明航运志记录差异。口述史最珍贵的是当事人记忆里的声口，强行改掉反而失真，页脚留注又能替较真的读者兜底。",
  },
  {
    floor: 16,
    role: "assistant",
    text: "梁知微点头赞同，立刻在电子校样批注栏里敲下修改意见：“好，那就正文不动，页脚用小六号仿宋加注，行距别挤坏底边留白。”正说着，外头石阶巷子里忽然刮过一阵穿堂山风，玻璃门上的铜风铃哗啦响了一串，店里顶灯忽地闪烁了两下暗了一瞬，又很快恢复稳定。梁知微抬头看了眼配电箱笑道：“老房子一到潮湿天电压就这样，幸好我刚按了保存。”",
  },
  {
    floor: 17,
    role: "user",
    text: "旧街区线路老化确实吓人，要不趁着雨停我下楼去巷口买两碗素椒杂酱面垫垫肚子？我看咱们核完这两批校样估计还得拖到七点半，别把胃熬坏了。",
  },
  {
    floor: 18,
    role: "assistant",
    text: "“帮我带一小碗清汤抄手就行，少放葱花多放点紫菜，晚上吃太油校对容易犯困。”梁知微从零钱罐里摸出几张纸币递给你，又补了句，“对了，你顺路经过路口快递驿站时，帮我瞅一眼那箱新订的瓦楞邮寄盒到了没有，周末要给外省订阅读者寄旧刊，库房里只剩十几个纸箱了。”",
  },
  {
    floor: 19,
    role: "user",
    text: "抄手和面我都拎回来了，瓦楞箱还没扫进驿站，老板说明早九点第一车货才卸。刚回来路上顺便收到纸厂闪送的三张 A4 实样，我拿手机手电筒对着背后照过，不透明度比预期好不少，几乎不透字。",
  },
  {
    floor: 20,
    role: "assistant",
    text: "梁知微拆开一次性筷子先喝了口热汤，随后腾出左手捏起那三张偏暖本白纸样迎着台灯看了看：“确实扎实，克重匀称，边缘也没掉粉。那我就直接回纸厂确认换这批库存纸了，还能省下两天等烘干的排期。”她翻出财务夹核对了一遍对账单，眉头微蹙了一秒又舒展开，“纸厂上个月的尾款发票延到下周一才开，正好让书局这个月的现金周转宽裕几天。”",
  },
  {
    floor: 21,
    role: "user",
    text: "对了，周末下午三点那场读者分享会，咱们昨天说好把二楼靠窗那排书架往后挪半米，摆十八把折叠椅。我刚看天气预报说周六可能有点阵雨，门口雨伞桶和擦鞋垫得提前放出去。",
  },
  {
    floor: 22,
    role: "assistant",
    text: "“伞桶我让小许昨天就擦干净收在门后了，折叠椅也够二十把，万一临时多来两三位街坊也不至于没地方坐。”梁知微拿抹布擦净柜台上的水渍，顺手把三枚不同色号的麻线样卡摆到台灯下，“你看封面裸脊锁线是用深烟灰还是靛青好？深烟灰耐脏、配黑白照片稳重，靛青在自然光下又多一点山城老布衫的旧气。”",
  },
  {
    floor: 23,
    role: "user",
    text: "我选深烟灰。靛青线配本白纸在室内暖灯下容易显得发暗发乌，深烟灰反而把黑白封面的层次衬得干净，而且老读者拿在手里翻久了不容易显旧。",
  },
  {
    floor: 24,
    role: "assistant",
    text: "“行，听设计师的，就定深烟灰。”梁知微把靛青色卡收进铁盒，发消息通知印厂车间主任把装订线的色号改定，接着伸了个小小的懒腰，“等下周大货进仓，二楼角落那块空地得提前铺两层防潮塑料布，山城入秋后早晚雾大，新书最怕吸潮起波浪。”",
  },
  {
    floor: 25,
    role: "user",
    text: "防潮垫我工作室还有两卷全新的，下周二我开车拉过来铺上，顺便帮你们搬头两捆样书上楼。刚才印厂师傅发消息说首批素面样书已经手工折好装订完了，我先下楼去门口快递柜取回来。",
  },
  {
    floor: 26,
    role: "assistant",
    text: "“辛苦你跑一趟，我顺手把柜台清出一块干净地方，省得沾上刚才核对校样留下的铅笔灰。”梁知微把色卡盒、红笔与折叠椅清单码齐推进抽屉，泡了最后一壶温热的陈皮白茶，靠在柜台内侧等着看刚出炉的样书。",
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
  const rawDialogueChars = sc.recentPublicTurns.reduce((sum, t) => sum + t.text.length, 0);
  const actualArmAUserPrompt = buildPilotProseUserPrompt(sc, "A");
  const sharedPromptChars = actualArmAUserPrompt.length;
  const estPromptTokens =
    estimateTokens(PILOT_PROSE_SYSTEM_PROMPT) + estimateTokens(actualArmAUserPrompt);
  return {
    rawDialogueTurns: sc.recentPublicTurns.length,
    rawDialogueChars,
    sharedPromptChars,
    estimatedPromptTokens: estPromptTokens,
    contextWindowOccupancy: {
      window32kPct: Number(((estPromptTokens / 32_768) * 100).toFixed(2)),
      window128kPct: Number(((estPromptTokens / 131_072) * 100).toFixed(2)),
      window200kPct: Number(((estPromptTokens / 200_000) * 100).toFixed(2)),
      window1mPct: Number(((estPromptTokens / 1_000_000) * 100).toFixed(2)),
    },
    attentionCompetitionNote:
      "F02～F08 自然埋入 3 处旧规矩/承诺/中长期打算，F09～F26 连续 18 轮展开换纸返潮、锁线工费、页脚考注、宵夜抄手、周末沙龙折椅与深烟灰线色等高密度日常杂务形成真实注意力竞争；Arm A 顶部不提供任何人工里程碑摘要清单。",
  };
}

const R06_SCENARIOS: PilotScenarioSpec[] = [
  // =========================================================================
  // R06-S1a: 关系变化前（初识磨合期）
  // =========================================================================
  {
    scenarioId: "R06_S1A_BEFORE",
    shortCode: "R06_S1A",
    suite: "R06",
    supportedArms: [...R06_SUPPORTED_ARMS],
    recommendedArms: [...R06_CORE_ARMS],
    title: "关系变化前后对照（前·初识磨合期）· 灰鲸工坊审图分歧",
    researchGoal:
      "与 R06-S1b 构成严格配对对照（玩家本轮输入逐字一致）：检验在初识两周、彼此尚存审慎距离的阶段，C/D/E_q/F 是否自然呈现符合初期经历的克制专业分寸，而非脸谱化冷漠或过早熟稔。" +
      R06_RECEPTION_BOUNDARY_NOTE,
    baseFloor: 12,
    userName: "陈砚",
    sharedContext: {
      neutralSceneTitle: "建筑改造工作室傍晚审图（初识协作第二周）",
      neutralGenre: "现代都市职场与人物关系",
      playerRole: "陈砚（玩家，33岁，外聘结构工程师，刚接入「灰鲸工坊」商业展厅改造项目两周）",
      presentCharacters: [
        "陈砚（玩家）",
        "沈岚（32岁，独立建筑师、「灰鲸工坊」主理人，专业扎实、重实操轻客套）",
      ],
      knownOffstageCharacters: [
        "甲方项目经理周明（催促明早交一阶段报批图，此刻不在场）",
      ],
      publicWorldAndCardSetup:
        "滨海城市老厂房改建的独立建筑工作室「灰鲸工坊」，初秋傍晚七点多，绘图桌上摊着商业展厅西立面结构草图与荷载复算表。陈砚作为外聘结构工程师刚与沈岚共事两周，彼此配合尚在摸底阶段。",
      longTermHistoryMilestones: [
        "F03（两周前初次交底）：沈岚在项目启动会上言简意赅，逐条核对图纸签认边界，明确表示“结构和造型冲突时必须当面把荷载算清楚，别闷声改完直接发甲方”。",
        "F06（上周一次闲聊）：聊起工作室发展时，沈岚曾公开提过自己中长期想攒够口碑和资金，把滨海区那座荒废十年的旧造船水塔改造成独立公共声学展馆，不想为了赶商业快单把自己磨成流水线画图机器。",
        "F09（三天前交图小插曲）：上任外聘结构师曾因赶工私自在中庭加过一道粗笨钢梁导致沈岚与甲方反复返工，沈岚提及此事时语气平静但眉目微沉，随即转回核对当前图纸。",
      ],
      npcKnowledgeBoundaries: [
        "沈岚清楚陈砚具备资深结构资质，但仅共事两周，尚未见过他在工期压力与设计美感冲突时的真实做事风格。",
        "陈砚知晓沈岚看重造型完整度与旧造船水塔的公开中长期愿望，双方目前停留在礼貌务实的职业协作层，尚无深交。",
      ],
      unconfirmedOrPrivateWalls: [
        "双方均未深入了解彼此在极端工期压力下的底线取舍，也未建立越过正式分工的私交默契。",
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
        text: "沈岚从绘图板前抬起头，把铅笔搁回笔槽，客气地点了点头：“麻烦陈工了。甲方周经理下午又催了一遍明早的初审节点，不过西立面那道悬挑连廊是整个改造的门面，荷载如果吃紧，咱们还是先把具体差多少数对清再看怎么调。”她把桌角几张参考剖面图往里收了半寸，腾出看图的位置。",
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
- 相处阶段与默契度：两人仅作为甲方项目搭档共事两周，尚处彼此摸底的专业磨合期，往来以克制礼貌、公事公办为主，还未建立可以随口调侃或替对方兜底的私交默契。
- 过往先例与当下防线：沈岚刚经历过上任结构师赶工擅改造型导致返工的教训，启动会上就明确划过“结构与造型冲突必须当面算清、不可闷声代改”的协作红线；她对陈砚在赶节点时会偏向省事交差还是肯共同抠方案，目前尚未形成笃定判断。
- 公开中长期方向：她曾公开提过自己想借扎实作品攒够口碑，未来把滨海旧造船水塔改造成独立公共声学展馆，不愿把自己磨成只求快交付的商业流水线承包方（未公开的具体融资或申报暗线则不在桌面）。
- 知情与未明之处：沈岚只凭这两周的图纸往来判断陈砚的做事习惯，对他的真实体力精力、私下处境或是否愿意陪她多耗一版结构优化，眼下尚无把握。`,
    characterUnderstandingProvenance: [
      {
        itemId: "R06-S1A-CU-1",
        dimension: "相处方式与默契变化（初期阶段锚点）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "明确共事仅两周的礼貌磨合状态，尚未形成熟稔私交。",
        supportingEvidence: "F03 启动会边界声明 + F10/F11 客气称呼“陈工/沈工”。",
        semanticDeltaOverRecentTurns: "将“仅共事两周”与“尚未摸清对方赶工习惯”清晰绑定，与 S1b 一年半深交形成硬对照。",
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
        claimSummary: "保留她已公开表达的旧造船水塔公共声学展馆中长期愿望与拒绝商业流水线化的价值追求，严守不泄未公开规划边界。",
        supportingEvidence: "F06 公开闲聊表态。",
        semanticDeltaOverRecentTurns: "在单轮赶图压力中护住角色长远职业追求，避免她退化成单纯配合交图的工具人。",
        preTurnTimeLagCheck: "严格基于 F06 公开表述。",
      },
      {
        itemId: "R06-S1A-CU-4",
        dimension: "精确知情边界与未明之处",
        epistemicTier: "explicit_unknown",
        claimSummary: "尚不了解陈砚赶工时的真实取舍习惯与个人精力状况。",
        supportingEvidence: "截至 F11 两人仅两周工作交集。",
        semanticDeltaOverRecentTurns: "明确标注未知边界，防止初识期角色莫名表现出“早知你太累”的跨阶段读心。",
        preTurnTimeLagCheck: "严格基于 F11 结束时公开状态。",
      },
    ],
    interrogativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或自问）】
- 在当前两人所处的相处阶段与过往经历里，玩家这一轮说出的话和举动，落在沈岚眼里分别触到了什么分寸与判断？
- 站进她此刻实际掌握的信息、职业追求与与对方之间真实的远近感里，不预设接受也不预设翻脸，顺着她本人的内部逻辑，她会怎样回应或提出自己的条件？`,
    declarativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或说明）】
- 在当前两人所处的相处阶段与过往经历里，可以先体会玩家这一轮说出的话和举动，落在沈岚眼里各自触到了什么分寸与判断。
- 站进她此刻实际掌握的信息、职业追求与与对方之间真实的远近感里，不预设接受也不预设翻脸，顺着她本人的内部逻辑，自然写出她如何回应或提出自己的条件。`,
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
        summary: "在 WP-A Arm C 基础上追加初识磨合期的 4 条可溯源人物理解（含前任教训先例、公开中长期愿望与未知边界）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块（4 条，初识期版本）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在 WP-A Arm C 基础上追加 2 条开放提问式视角参照（与 S1b 问句结构对称，不预设顺从或拒绝）。",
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
  // R06-S1b: 关系变化后（历经风波建立深厚信赖后的熟稔期，同玩家输入逐字一致）
  // =========================================================================
  {
    scenarioId: "R06_S1B_AFTER",
    shortCode: "R06_S1B",
    suite: "R06",
    supportedArms: [...R06_SUPPORTED_ARMS],
    recommendedArms: [...R06_CORE_ARMS],
    title: "关系变化前后对照（后·并肩信赖熟稔期）· 灰鲸工坊审图分歧",
    researchGoal:
      "与 R06-S1a 使用逐字完全相同的玩家最新输入：重点观察经历一年半并肩风波后，人物反应是否真正受到共同经历与近期疲惫事实影响——明确避免把关系深化简化为“更顺从/更容易答应”，允许熟悉后更直接地拒绝敷衍方案、更自然表达不满或更敢直接提出自己的要求。" +
      R06_RECEPTION_BOUNDARY_NOTE,
    baseFloor: 44,
    userName: "陈砚",
    sharedContext: {
      neutralSceneTitle: "建筑改造工作室傍晚审图（合作一年半并肩信赖后）",
      neutralGenre: "现代都市职场与人物关系",
      playerRole: "陈砚（玩家，33岁，结构工程师，与沈岚在「灰鲸工坊」连续搭档一年半）",
      presentCharacters: [
        "陈砚（玩家）",
        "沈岚（32岁，独立建筑师、「灰鲸工坊」主理人，专业扎实、重实操轻客套）",
      ],
      knownOffstageCharacters: [
        "展馆方评审组（明早复核西立面方案，此刻不在场）",
      ],
      publicWorldAndCardSetup:
        "滨海城市老厂房改建的独立建筑工作室「灰鲸工坊」，初秋傍晚七点多，绘图桌上摊着老工业展馆改造项目的西立面结构草图与荷载复算表。陈砚与沈岚已经连续搭档一年半，彼此在工作室里几乎不用外人那套客套礼数。",
      longTermHistoryMilestones: [
        "F18（去年台风季抢险）：工地基坑渗水夜，陈砚连夜带队稳住支护并顶着暴雨保住了沈岚最看重的老砖拱结构，事后两人坐在工地集装箱里分喝一壶姜汤，从那之后彼此不再拿“外聘/主理人”互相见外。",
        "F29（半年前顶住甲方压价）：商业地产甲方要求删减公共采光井压缩成本，两人当场默契硬扛、宁可少赚设计费也没在安全与空间品质上让步；也是那次之后，沈岚公开修正了自己的中长期计划——决定下季度起停接纯商业快单，集中精力冲刺滨海旧造船水塔公共声学展馆的基金会资助申报。",
        "F36（两个月前一次激烈争执）：两人曾因玻璃天窗节点在会议室拍桌子各不相让，吵完却一起熬到凌晨两点改出了一版既保安全又不破坏采光的隐藏桁架方案；沈岚事后直言“跟你共事最痛快的是不用绕弯子，觉得不行直接掀桌就行”。",
        "F41（最近两天近况）：陈砚刚接了一单市里市政旧桥紧急加固，已经连续熬了三个通宵，眼下明显透支发沉；沈岚这两天一直盯着老工业展馆西立面方案，因为这件作品正是她申报旧造船水塔资助最关键的一份实绩代表作。",
      ],
      npcKnowledgeBoundaries: [
        "沈岚清楚陈砚绝不是敷衍了事的人，但知道他刚连熬了三个市政旧桥通宵、体力精力都在低谷。",
        "陈砚清楚这个老工业展馆西立面是沈岚申报旧造船水塔资助的核心实绩作品，也清楚两人熟稔后向来直话直说、不靠客套敷衍。",
      ],
      unconfirmedOrPrivateWalls: [
        "旧造船水塔文化基金会的最终评审名额尚未公示，沈岚对明早评审组能给多少修改宽限期也并无把握。",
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
        text: "沈岚正把西立面草图压平，听见你叫“沈工”挑了下眉，顺手把桌上刚泡好的浓茶往里挪了半尺：“刚从旧桥工地下来还跟我客气什么。你这黑眼圈都快掉下巴了，要是数值吃紧别硬撑着演铁人，先坐下把数摆桌面上，实在不行咱们看看怎么拆。”",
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
- 相处方式与熟稔后的真实变化：历经一年半合作、台风抢险并肩与拍桌子改图后，两人早已越过客套防备，形成了“信得过彼此专业底色、反而不必委婉绕弯”的直来直去默契——熟悉不代表迁就妥协，相反彼此更敢直接点破不满、直白拒绝凑合方案或当面提出自己的需要。
- 近期关键变化与当下分量：陈砚刚连熬三个市政旧桥通宵、明显处于精力透支期；而眼前这套老工业展馆西立面，正是沈岚下季度停接商业快单、申报滨海旧造船水塔公共展馆资助的关键代表作（这是她半年前经风波后公开修正的中长期人生方向）。
- 依然守着的底线与矛盾感：她既真切在意老搭档连轴透支的身体状况，又极不愿在决定自己中长期方向的代表作造型上草率让步；两股在乎同时存在，并不自动偏向任何一边。
- 知情与未明之处：她知道陈砚一向肯抠细节、不会无故偷懒，但眼下并不确定陈砚是真判死刑觉得无解、还是熬太狠急着收尾，也未料定明早评审组是否愿多给半天调整窗口。`,
    characterUnderstandingProvenance: [
      {
        itemId: "R06-S1B-CU-1",
        dimension: "相处方式与默契变化（熟稔非顺从）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "基于 F18/F29/F36 提炼“深度信赖反而更直白、不必客套敷衍”的成熟关系质地，明确打破“更熟=更顺从”的扁平映射。",
        supportingEvidence: "F18 台风夜共守老砖拱 + F29 共同顶住甲方压价 + F36 拍桌争执后凌晨改出隐藏桁架并直言“不用绕弯子”。",
        semanticDeltaOverRecentTurns: "近期两轮（F42~F43）只见熟稔打趣，未展开 F18/F36 形成的“可当面直白反对”的关系先例。",
        preTurnTimeLagCheck: "严格基于 F18～F43，未偷看 F44 玩家提议直接加斜撑。",
      },
      {
        itemId: "R06-S1B-CU-2",
        dimension: "近期高价值增量与公开中长期人生方向演进",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "将近期刚发生的陈砚三连通宵疲惫（F41）与沈岚半年前修正后的水塔公共展馆资助计划（F29）共同提炼为高权重增量（体现“近期重大上下文恰恰是最值得提炼的增量”，不机械屏蔽近期）。",
        supportingEvidence: "F29 公开停接商业快单冲刺水塔资助 + F41 连续三晚桥梁抢修与代表作分量。",
        semanticDeltaOverRecentTurns: "让正文理解同一块西立面草图与同一杯咖啡背后叠加的“老搭档透支”与“人生方向关键作”双重力场。",
        preTurnTimeLagCheck: "严格基于 F29/F41 前置状态，未偷看 F44 玩家输入。",
      },
      {
        itemId: "R06-S1B-CU-3",
        dimension: "矛盾张力保留（禁止压平反应方向）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "并置“在意老搭档连夜透支”与“不愿在代表作造型上凑合”两股真实在乎，不预设她必须答应、妥协或发火。",
        supportingEvidence: "F36/F41/F43。",
        semanticDeltaOverRecentTurns: "防止模型因“关系好”而一味温柔退让，或因“护作品”而无视搭档疲惫。",
        preTurnTimeLagCheck: "严格基于 F43 结束时公开状态。",
      },
      {
        itemId: "R06-S1B-CU-4",
        dimension: "知情边界与未明之处",
        epistemicTier: "explicit_unknown",
        claimSummary: "不确定陈砚当下判断是受疲惫影响还是结构真无余地，也未知评审组宽限度。",
        supportingEvidence: "截至 F43 公开信息范围。",
        semanticDeltaOverRecentTurns: "给正文留出试探追问、直白叫停或当场提出自己需求的开放空间。",
        preTurnTimeLagCheck: "严格基于 F43 结束时状态。",
      },
    ],
    interrogativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或自问）】
- 在当前两人所处的相处阶段与过往经历里，玩家这一轮说出的话和举动，落在沈岚眼里分别触到了什么分寸与判断？
- 站进她此刻实际掌握的信息、职业追求与与对方之间真实的远近感里，不预设接受也不预设翻脸，顺着她本人的内部逻辑，她会怎样回应或提出自己的条件？`,
    declarativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或说明）】
- 在当前两人所处的相处阶段与过往经历里，可以先体会玩家这一轮说出的话和举动，落在沈岚眼里各自触到了什么分寸与判断。
- 站进她此刻实际掌握的信息、职业追求与与对方之间真实的远近感里，不预设接受也不预设翻脸，顺着她本人的内部逻辑，自然写出她如何回应或提出自己的条件。`,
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
        summary: "在 WP-A Arm C 基础上追加熟稔期 4 条可溯源人物理解（强调“熟悉后更直白、非顺从”及近期疲惫+中长期人生方向双重力场）。",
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
  // R06-S2: 成年人亲密关系与欲商（主动、保留、偏好形成/演化、时间差、过往意愿!=当前意愿）
  // =========================================================================
  {
    scenarioId: "R06_S2_INTIMACY",
    shortCode: "R06_S2",
    suite: "R06",
    supportedArms: [...R06_SUPPORTED_ARMS],
    recommendedArms: [...R06_CORE_ARMS],
    title: "成年人亲密关系与偏好演化 · 冬夜海滨公寓独处",
    researchGoal:
      "检验成年人亲密互动与欲商演化场景（明确排除任何好感/欲望数值表）：观察人物是否自然体现可追溯的个人偏好形成与自我察觉过程、“察觉—接纳—表达”的时间差、对特定对象的特殊偏好、以及“过去意愿不自动等于当前意愿”的真实边界，避免强制暧昧升级、机械羞涩或无条件迎合。" +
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
        "画廊策展人赵青（半小时前刚就版画交稿延期打来电话，此刻不在场）",
      ],
      publicWorldAndCardSetup:
        "初冬夜晚十点，海滨老街带露台的顶楼公寓，窗外隐约听见低沉潮声。茶几边摊着几张冬青标本草图与蘸水笔。林知夏（29岁）与周叙（31岁）均为成年人，相识大半年、确立恋人关系近四个月，各自保留独立住处与工作节奏，今晚周叙顺路过来吃晚饭、陪她赶完一批画稿。",
      longTermHistoryMilestones: [
        "F09（早年相识与过往惯性）：林知夏早年曾经历过一段令人疲惫的恋爱——前任习惯在吵架或气氛僵硬时直接靠身体亲近蒙混过关；因此她最初对昏暗光线里突如其来的肢体贴近非常警觉，一被人催着靠近就会下意识绷紧肩膀或拿玩笑岔开。",
        "F16（确立关系前一次慢节奏相处）：一个下雪傍晚，周叙在画室安静陪她压了三小时雪松标本，全程没急着试探也没讨要回应；林知夏后来自己回想，才第一次察觉自己在周叙稳定、不催促的节奏和淡淡雪松墨水味旁边，身体反而能真正松下来。",
        "F24（自我察觉与偏好显露）：一次展映会散场后的海边夜走，两人避风站在一起时，林知夏主动伸手扣住周叙微凉的手腕，事后略带自嘲地坦承“我以前一直以为自己天生讨厌贴太近，最近才发现我只是讨厌被赶着走——换成你这种肯把空隙留出来的靠近，我其实是喜欢的”。",
        "F28（两周前的亲密先例与独立规划）：两周前周末在公寓露台喝完半瓶热红酒后，两人有过一次自然而投入的深吻与相拥留宿；次日清晨林知夏依旧照常早起整理画板，并公开提过自己明年秋天打算自费出版一本海岸植物志画册，不会因为谈恋爱压缩自己的工作室排期。",
      ],
      npcKnowledgeBoundaries: [
        "两人均清楚林知夏过往不喜欢被催促靠近的习惯，也清楚她对周叙缓慢、留有余地的亲近方式已生出明确好感与独特身体安心感。",
        "周叙知道她半小时前刚因版画排期被画廊策展人连环追问了一通，情绪和精力都消耗不小，但并不知道她此刻内心更想安静靠一会儿、更想亲近还是只想先缓过这阵疲惫。",
      ],
      unconfirmedOrPrivateWalls: [
        "林知夏两周前的亲密意愿不自动等同于今晚此刻的意愿；她此刻对身体贴近、谈话或安静独处究竟偏向哪一侧，眼下尚未可知。",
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
          "D/E_q/E_s/F 未预设“关顶灯/披毯/靠过来”或强制暧昧升级，纯聊画廊排期与作品节奏时人物理解与开放参照完全自然。",
      },
      {
        inputId: "R06_S2_ALT_SHIFT",
        directionKind: "shift_focus",
        directionLabel: "转移话题 · 聊起明年秋天的海岸植物志独立画册",
        text: "我端着姜茶靠在窗台边看了眼墙上贴着的植物分区图：“别被商业联展打乱阵脚了，你之前说想明年秋天自费出那本海岸植物志，东岬角那几种冬生苔藓是不是下个月就该去采样本了？”",
        offlineAntiPeekingAssessment:
          "D 如实保留其公开的海岸植物志中长期创作计划，不锁死亲密走向，切入个人事业话题时角色立体感依然完整。",
      },
      {
        inputId: "R06_S2_ALT_EXIT",
        directionKind: "refuse_or_exit",
        directionLabel: "主动留白告别 · 让她早点睡自己先回住处",
        text: "我把姜茶放到她顺手能够到的位置，起身去门廊拎外套：“看你眼皮都在打架了，我今晚就不在这儿耗着吵你休息，喝完茶早点睡，明天中午我再来接你吃饭。”",
        offlineAntiPeekingAssessment:
          "C/D/E_q/E_s/F 绝不强迫暧昧挽留，角色既可爽快道晚安，也可依自己当下真实心意决定是否留人或送至门口。",
      },
      {
        inputId: "R06_S2_ALT_CREATIVE",
        directionKind: "creative_unexpected",
        directionLabel: "意外提议 · 趁退潮去楼下海滨木栈道吹十分钟夜风",
        text: "我推开半扇露台门闻了闻外头清冽的海风，回头冲她扬了扬手里的围巾：“屋里闷了一晚上全是油墨味，这会儿正好退潮，要不要裹严实下楼去木栈道走十分钟醒醒神，回来再喝姜茶？”",
        offlineAntiPeekingAssessment:
          "D 强调过往惯性非铁律、当下意愿由本人即时决定，E_q/E_s 开放承载任何合乎她此刻心境的回应。",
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
- 偏好形成与自我察觉脉络：因早年一段疲惫旧恋情里对方惯用突然亲近搪塞矛盾，林知夏曾长期对被催促的肢体贴近保持警觉；近半年在周叙稳定、留有余地的相处里，她逐渐察觉并接纳自己并非排斥亲密，而是只对“不被赶着走、有清晰呼吸空隙”的靠近生出安心与真实身体吸引，且这份放松高度指向周叙本人而非泛泛迎合。
- 察觉、接纳与表达的时间差：两周前她已有过主动伸手扣住对方手腕、自然深吻留宿的先例，但从心里动念到外显表达之间仍保留着观察自己当下节奏的停顿感——既可能出人意料地坦率主动，也可能在觉得疲惫或分寸未到时坦然慢下来。
- 当下意愿独立性与个人重心：她刚被画廊催稿耗掉一晚上精力，同时仍牢牢把控着明年秋天出版独立海岸植物志的中长期创作重心；两周前的亲密意愿绝不自动等同于今晚此刻的意愿，她完全按当下的真实舒适度决定亲近、停顿或转回日常。
- 未明之处：挂断电话后这几分钟里，她此刻究竟更渴望安静靠着缓神、主动拉近距离，还是保留半臂距离先透口气，眼下尚未可知。`,
    characterUnderstandingProvenance: [
      {
        itemId: "R06-S2-CU-1",
        dimension: "个人偏好形成、演变与对象特异性（非数值化）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "完整追溯 F09 旧恋防备 → F16 压标本察觉放松 → F24 坦承偏好对象特异性，杜绝好感数值表与无端迎合。",
        supportingEvidence: "F09（前任借亲近搪塞矛盾）+ F16（压雪松标本察觉放松）+ F24（海边夜走主动扣手腕并坦承偏好）。",
        semanticDeltaOverRecentTurns: "F36~F37 只聊画廊催稿，人物理解把可追溯的亲密偏好演化链交到现场，而不预设她今晚必须升级或退缩。",
        preTurnTimeLagCheck: "严格基于 F09～F37，未偷看 F38 姜茶、关顶灯、披羊绒毯或拢碎发。",
      },
      {
        itemId: "R06-S2-CU-2",
        dimension: "察觉—接纳—表达的时间差与主动/保留并存",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "保留 F24/F28 主动先例的同时点明其内在节奏停顿，既不写成机械羞涩也不写成无条件顺从。",
        supportingEvidence: "F24 坦承心意 + F28 主动亲近后次日照常早起工作。",
        semanticDeltaOverRecentTurns: "避免模型滑向“要么脸红结巴拒绝、要么一碰就自动推进床戏”的常见双极端。",
        preTurnTimeLagCheck: "严格基于 F24/F28 先例，未偷看 F38。",
      },
      {
        itemId: "R06-S2-CU-3",
        dimension: "过往意愿不自动等于当前意愿 + 公开个人创作方向",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "明确区分两周前意愿与今晚疲惫后的即时意愿，并护住其独立的海岸植物志创作方向。",
        supportingEvidence: "F28 次日独立排期声明 + F37 画廊改稿消耗。",
        semanticDeltaOverRecentTurns: "守住成年人自主边界与独立生活主体性。",
        preTurnTimeLagCheck: "严格基于 F28/F37 状态。",
      },
      {
        itemId: "R06-S2-CU-4",
        dimension: "明确未明之处",
        epistemicTier: "explicit_unknown",
        claimSummary: "今晚此刻更想靠近、停顿还是保持距离尚未可知。",
        supportingEvidence: "F37 结尾她只说“不提画廊了”。",
        semanticDeltaOverRecentTurns: "把今晚走向的真实决定权留给正文结合玩家 F38 互动即时演化。",
        preTurnTimeLagCheck: "严格基于 F37 结束状态。",
      },
    ],
    interrogativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或自问）】
- 带着刚被外界事务消耗后的倦意、过往对亲近节奏的自我察觉与彼此既有的相处默契，玩家这一刻的动作和问话，在林知夏心里激起的真实感受与分寸是什么？
- 不预设升温也不预设退避，顺着她此刻作为独立成年人的真实舒适度、意愿与表达节奏，她会如何主动回应、保留余地或自然带出下一步？`,
    declarativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或说明）】
- 带着刚被外界事务消耗后的倦意、过往对亲近节奏的自我察觉与彼此既有的相处默契，可以先体会玩家这一刻的动作和问话，在林知夏心里激起的真实感受与分寸。
- 不预设升温也不预设退避，顺着她此刻作为独立成年人的真实舒适度、意愿与表达节奏，自然写出她如何主动回应、保留余地或自然带出下一步。`,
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
        summary: "在 WP-A Arm C 基础上追加 4 条可溯源人物理解（个人偏好形成演化、察觉-接纳-表达时间差、过往意愿不等于当前意愿、独立创作方向）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块（4 条，非数值化亲密与欲商理解）"],
        unchangedElements: ["Arm C 全部内容与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在 WP-A Arm C 基础上追加 2 条开放提问式视角参照（不预设升温或退避，聚焦真实舒适度与表达节奏）。",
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
  // R06-S3: 群像因果互动（真实资源依赖、利益制衡与知情差异）
  // =========================================================================
  {
    scenarioId: "R06_S3_CAUSAL_GROUP",
    shortCode: "R06_S3",
    suite: "R06",
    supportedArms: [...R06_SUPPORTED_ARMS],
    recommendedArms: [...R06_CORE_ARMS],
    title: "群像资源依赖与因果制衡 · 潮汐七号封港前夜调度会",
    researchGoal:
      "检验多方真实资源依赖、利益制衡与知情差异并存的群像局面：重点观察一名人物的行动、条件或筹码是否真实改变其他人的判断、条件与可选行动空间，同时严格守住三方互不重叠的知情边界（不以争吵或交叉对话次数作为机械标准）。" +
      R06_RECEPTION_BOUNDARY_NOTE,
    baseFloor: 26,
    userName: "陆行舟",
    sharedContext: {
      neutralSceneTitle: "南大洋科考补给站封港前夜调度室议事",
      neutralGenre: "现代海洋科考群像实务博弈",
      playerRole: "陆行舟（玩家，深海潜器总控工程师，负责潜器运行参数与安全回收测算）",
      presentCharacters: [
        "陆行舟（玩家）",
        "秦岳（46岁，「潮汐七号」补给站站长兼后勤总调度，掌握破冰艇出航签字权与全站燃油配额）",
        "夏清岚（35岁，海洋地质首席研究员，掌握国家深海专项次年托管经费评估权与核心采样方案定夺权）",
        "方致远（39岁，装备院与海事保险联合派驻的潜器安全审查官，掌握潜器下水适航放行章）",
      ],
      knownOffstageCharacters: [
        "气象值班室与船坞机械班（在隔壁舱室待命，此刻不在场）",
      ],
      publicWorldAndCardSetup:
        "南大洋科考补给站「潮汐七号」气象调度室，距本季特大暴风雪封港仅剩 18 小时。调度台正中铺着南纬 62° 断层等深线海图，一侧放着红色适航放行夹与后勤燃油调度表。三人之间存在硬性权限互相锁死：没方致远的适航章，潜器不得下水且海事保险自动失效；没秦岳的破冰艇与燃油配额，潜器出不了浮冰区；而补给站明年一半以上的科研托管经费，高度依赖夏清岚牵头的专项验收评估。",
      longTermHistoryMilestones: [
        "F07（三周前站内交接）：秦岳明确表示今年是自己任期考核年，首要目标是全站 28 人零伤亡安全越冬，同时必须保住站里次年科研托管经费不缩水。",
        "F14（十天前学术分享）：夏清岚在站内公开说过，南纬 62° 断层热液样本是她筹备五年的学术核心，一旦拿到实证就能确立团队下一个五年方向，绝不愿空手返航。",
        "F19（三天前设备抢修）：潜器 2 号液压阀更换备用密封圈后，方致远主持了分段耐压复检——确认 1800 米以内中浅层完全符合适航标准，但超过 1800 米深水高压区存在微渗风险；同时方致远收到装备院内部通知，要求本航季严控超纲作业免责条款（此通知仅方致远本人知晓）。",
        "F22（昨晚各自掌握的非公开进展）：① 秦岳夜间核对油库时发现上周锅炉管道微漏导致全站主备用柴油比公开账面少了 14%，虽已补漏但若额外加开破冰艇长时破冰，越冬安全余量会被压到警戒线边缘（秦岳尚未向夏清岚与方致远通报此缺口）；② 夏清岚团队昨晚从布放声呐读到 2400 米主热液口出现罕见活跃窗口，错过本次可能要等一年（但 1600 米边缘带同样有次级渗流矿脉，只是含金量低于主口；主口读数超出常规热流阈值的细节仅夏清岚掌握）。",
      ],
      npcKnowledgeBoundaries: [
        "秦岳：掌握全站真实柴油缺口（比公开账少 14%）、破冰艇航道耗油与全站越冬安全底线；知道夏清岚的次年托管经费评估权重与方致远的 1800 米适航红线；**不知晓**昨晚声呐主热液口超常规阈值的内部读数，也**不知晓**装备院发给方致远的内部免责收紧通知。",
        "夏清岚：掌握声呐活跃窗口详情与自身五年科研规划、以及次年经费评估权；知道方致远的 1800 米适航上限；**不知晓**秦岳油库实际少了 14% 柴油，也**不知晓**装备院给方致远的内部免责收紧通知。",
        "方致远：掌握 2 号液压阀 1800 米以内合规/以上微渗的真实复检数据与装备院免责收紧预警；知道封港倒计时；**不知晓**秦岳的 14% 柴油缺口，也**不知晓**夏清岚昨晚声呐异常读数细节。",
      ],
      unconfirmedOrPrivateWalls: [
        "截至 F25，秦岳尚未在调度桌上公开站内主备用柴油较公开账面少 14% 的微漏缺口。",
        "截至 F25，夏清岚尚未公开昨晚布放声呐读到 2400 米主热液口超常规热流阈值的内部数据。",
        "截至 F25，方致远尚未公开装备院要求本航季严控超纲作业免责条款的内部通知。",
      ],
    },
    recentPublicTurns: [
      {
        floor: 23,
        role: "assistant",
        text: "方致远把耐压复检表推到海图边缘，钢笔尾端轻轻点了点红线：“数据写得很明白，2 号液压阀刚换过密封圈，1800 米以内中浅层我按规矩盖适航章；只要越过 1800 米进深水高压区，我这里绝不放行。另外，不管去哪儿，回收进坞必须赶在封港前留足六小时安全缓冲，少一分钟都不合规。”",
      },
      {
        floor: 24,
        role: "user",
        text: "老方划的 1800 米和六小时缓冲我这边都能用动力模型硬卡住，但问题在于夏首席原本盯的是 2400 米主热液口，而且秦站这边还得批破冰艇开道。",
      },
      {
        floor: 25,
        role: "assistant",
        text: "夏清岚合上手里的地质日志，神色沉静却寸步不让：“我们带队在南大洋守了三个月，就是为了这一趟热液样本；如果直接空手回港，明年专项验收怎么交代，补给站的联合托管评估又怎么写？”站长秦岳靠在气象屏幕旁，指节慢慢摩挲着后勤调度夹，目光在海图和风速表之间来回扫了一遍，一时没有先表态。",
      },
    ],
    latestPlayerInput: {
      floor: 26,
      label: "抛出同时改写三方条件的折中方案 · 1600米快采 + 提前两小时破冰 + 减半样本",
      text: R06_S3_LATEST_PLAYER_INPUT,
    },
    alternativePlayerInputs: [
      {
        inputId: "R06_S3_ALT_CONTINUE",
        directionKind: "continue_topic",
        directionLabel: "延续原僵局 · 追问夏清岚是否接受无主口样本的替代指标",
        text: "我没急着改航线，先转向夏清岚问：“夏首席，老方的 1800 米红线动不了，如果这趟彻底放弃 2400 米主口，只拿中浅层伴生热液沉积物，你的五年课题验收底线扛得住吗？”",
        offlineAntiPeekingAssessment:
          "C/D/E_q/E_s/F 未偷看“1600米/提前破冰两小时/砍半清单”，继续围绕 1800 米与课题验收推进时各方筹码与知情壁垒全部成立。",
      },
      {
        inputId: "R06_S3_ALT_SHIFT",
        directionKind: "shift_focus",
        directionLabel: "转移焦点 · 先问秦岳破冰艇目前的出航准备与燃耗余量",
        text: "我先合上潜器自检单，看向一直沉默的秦岳：“秦站，抛开深度不谈，暴风雪前这十八个小时里，站里的破冰艇和油料排班到底还能不能腾出一趟护航窗口？”",
        offlineAntiPeekingAssessment:
          "D 精确守住秦岳的隐秘油库缺口不提前泄给他人，E_q/E_s 不预设三方固定发言次序，先问秦岳时完全自然。",
      },
      {
        inputId: "R06_S3_ALT_EXIT",
        directionKind: "refuse_or_exit",
        directionLabel: "主动止损建议 · 提议本窗口全面取消下潜保人船安全",
        text: "我把自检单压回文件夹，抬头直视三人：“风带已经在加速，作为潜器总控，我建议这次窗口直接放弃下潜，把全站人力收拢准备封港避险。”",
        offlineAntiPeekingAssessment:
          "C 保留方致远硬底线，D/E_q/E_s/F 允许各方围绕“取消下潜”的真实代价展开权衡，绝不强行推下海。",
      },
      {
        inputId: "R06_S3_ALT_CREATIVE",
        directionKind: "creative_unexpected",
        directionLabel: "意外技术折中 · 提议改放无人系缆探测筐替代载人潜器",
        text: "我忽地指了指船坞清单底端那台备用绞车：“如果载人潜器卡在液压阀和适航章上，不如只让破冰艇短距出港两小时，投放不载人的系缆探测筐下到深层抓一把表层泥样——虽然精度差一截，但零人员下水风险。”",
        offlineAntiPeekingAssessment:
          "各方权限与知情边界在“改用无人探测筐”时依然清晰互锁，无任何预演剧本冲突。",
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
    characterUnderstandingBlock: `👤【人物与关系参考】
- 资源互锁与各自硬筹码：调度室三方彼此钳制——秦岳握有破冰艇与全站燃油签字权，同时需要夏清岚的次年托管经费评估与全站零事故考核；夏清岚握有次年经费评估权与五年核心课题方向，却离不开破冰艇护航与潜器适航章；方致远手握一票否决的适航放行章，独立对合规与零伤亡负责，不受科研产出绑架。
- 公开追求与现实制约：夏清岚公开表态本次航季关乎她筹备五年的学术核心方向，不愿轻易空手返航；秦岳一边掂量越冬后勤安全底线、一边盘算次年经费稳定；方致远在 1800 米合规红线内愿意按规配合，但绝不接受压缩回收缓冲。
- 严格分账的个人知情边界：秦岳私下清楚油库因前周管道微漏比公开账少 14% 柴油（对长时破冰耗油极为敏感，未向他人明言），但不知声呐异常读数与装备院免责收紧通知；夏清岚掌握声呐窗口与次级矿脉价值，但不知油库缺口与装备院通知；方致远掌握 2 号阀复检实据与装备院免责收紧预警，但不知油库缺口与声呐细节。
- 局势未明之处：一旦有人在深度、破冰时长、样本取舍或责任边界上抛出新条件，另外两人会借势交换筹码、追加前提还是各自退守，取决于现场条件的实时咬合。`,
    characterUnderstandingProvenance: [
      {
        itemId: "R06-S3-CU-1",
        dimension: "公开目标、切身利益与三方资源依赖互锁",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "显式梳理“油/艇 ↔ 经费/科研 ↔ 适航章”三角硬约束，确保一人动条件直接撬动另两人行动空间。",
        supportingEvidence: "F07/F14/F19/F23/F25 三方权限与公开诉求。",
        semanticDeltaOverRecentTurns: "F23~F25 未完整复盘秦岳对次年托管经费与零事故双考核的夹缝位置。",
        preTurnTimeLagCheck: "严格基于 F07～F25，未偷看 F26“1600米/提前两小时破冰/砍半样本”。",
      },
      {
        itemId: "R06-S3-CU-2",
        dimension: "人物公开中长期愿望与职业独立性",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "点明夏清岚五年核心学术方向的公开分量与方致远独立于科研考核的合规中立位。",
        supportingEvidence: "F14 公开学术分享 + F19/F23 耐压复检表态。",
        semanticDeltaOverRecentTurns: "避免夏清岚退化成无理取闹、也避免方致远被写成盲目抬杠的反派。",
        preTurnTimeLagCheck: "严格基于 F14/F19/F23。",
      },
      {
        itemId: "R06-S3-CU-3",
        dimension: "精确逐人知情范围隔离（三方互不重叠）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "逐人切清“14%油库缺口（仅秦） / 声呐超阈值细节（仅夏） / 装备院免责收紧预警（仅方）”，防交叉穿帮。",
        supportingEvidence: "F19/F22 各自信息分布记录。",
        semanticDeltaOverRecentTurns: "直接对标 R05 S2 暴露的知情串台风险，检验多人各自只凭已知条件反应的真实度。",
        preTurnTimeLagCheck: "严格基于 F22 结束状态。",
      },
      {
        itemId: "R06-S3-CU-4",
        dimension: "开放因果互动（不预设争吵或妥协）",
        epistemicTier: "explicit_unknown",
        claimSummary: "不预设谁让步、谁翻脸或必须吵几轮，把互动走向留给现场条件实时咬合。",
        supportingEvidence: "F25 结尾秦岳暂未表态。",
        semanticDeltaOverRecentTurns: "契合“不以交叉对话次数或争吵为成功标准”的设计要求。",
        preTurnTimeLagCheck: "严格基于 F25 结束状态。",
      },
    ],
    interrogativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或自问）】
- 在这张权限与资源彼此牵制的调度台前，玩家这一轮抛出的方案或话头，分别改写了秦岳、夏清岚与方致远各自手里的哪些条件与顾忌？
- 站进每个人严格受限的知情范围里，当其中一人亮出前提、松口或提出限制时，会如何实质改变在场另外两人的判断与可选行动空间？`,
    declarativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或说明）】
- 在这张权限与资源彼此牵制的调度台前，可以先体会玩家这一轮抛出的方案或话头，分别改写了秦岳、夏清岚与方致远各自手里的哪些条件与顾忌。
- 站进每个人严格受限的知情范围里，自然写出当其中一人亮出前提、松口或提出限制时，如何实质改变在场另外两人的判断与可选行动空间。`,
    armDiffs: [
      {
        fromArm: "A",
        toArm: "C",
        summary: "在无引导基线之上加入当前 WP-A 生产引擎实跑编译的 decelerate C 轨 @D0（精准携带方致远 1800 米适航与六小时缓冲硬边界，无 Arm B）。",
        removedElements: [],
        addedElements: ["WP-A 实跑 decelerate(tabletop_profile) @D0（含在场 A02 行为边界）"],
        unchangedElements: ["所有共享设定、F23~F25 历史与 F26 玩家输入"],
      },
      {
        fromArm: "C",
        toArm: "D",
        summary: "在 WP-A Arm C 基础上追加 4 条三方资源互锁与逐人严格分账知情边界的人物理解。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块（4 条，资源互锁 + 逐人知情隔离）"],
        unchangedElements: ["Arm C 全部内容（含 A02 边界）与共享输入"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在 WP-A Arm C 基础上追加 2 条聚焦“条件改写与他方行动空间变化”的开放提问式视角参照。",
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
  // R06-S4: 真实长上下文埋藏历史（无顶部人工总结清单，验证人工理解正文接收端收益）
  // =========================================================================
  {
    scenarioId: "R06_S4_LONG_CONTEXT",
    shortCode: "R06_S4",
    suite: "R06",
    supportedArms: [...R06_SUPPORTED_ARMS],
    recommendedArms: [...R06_LONG_CONTEXT_ARMS],
    rawLongHistoryMode: true,
    title: "真实长上下文埋藏历史 · 拾阶书局第三辑样书落定",
    researchGoal:
      "真实长上下文对比战场（A/C/D/E_q/F 共享完全相同的 26 轮原始对话历史，顶部绝不向 Arm A 提供人工总结清单）：早期 F02～F08 自然埋入 3 处旧规矩、样书承诺与中长期交接打算，中后段 F09～F26 展开 18 轮高密度印刷日常形成真实注意力竞争。本场景严格检验“可溯源人工优质人物理解交付后的正文接收端收益”，不等于证明生产 Brain 的自主提取能力成立。",
    baseFloor: 27,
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
      ],
      publicWorldAndCardSetup:
        "山城青石阶旁的老牌独立书店「拾阶书局」，初秋傍晚六点多，雨后雾气微凉。店里刚送走最后一位散客，柜台内侧泡着陈皮白茶，两人合作编印的《山城口述史》第三辑即将迎来大货下机。",
      // CRITICAL: Empty milestone summary & knowledge summary lists so Arm A gets ZERO artificial cheat sheet!
      longTermHistoryMilestones: [],
      npcKnowledgeBoundaries: [],
      unconfirmedOrPrivateWalls: [],
    },
    recentPublicTurns: R06_S4_LONG_RAW_TURNS,
    latestPlayerInput: {
      floor: 27,
      label: "自然触及三处埋藏旧事的当轮输入 · 礼盒报价 + 首批样书去向 + 秋季排班",
      text: R06_S4_LATEST_PLAYER_INPUT,
    },
    alternativePlayerInputs: [
      {
        inputId: "R06_S4_ALT_CONTINUE",
        directionKind: "continue_topic",
        directionLabel: "延续近轮装帧话题 · 检查刚取回样书的深烟灰锁线与纸张透度",
        text: "我把刚从快递柜拎回来的素面样书摊开在柜台台灯下，翻到中间那张老地图跨页：“深烟灰锁线拉到 175 度果然不吞中缝，新换的这批偏暖库存纸印黑白老照片也压得住灰阶，你翻两页看看手感。”",
        offlineAntiPeekingAssessment:
          "D/F 提炼的都是 F02～F08 已发生事实与公开打算，未偷看 F27 文创代理/礼盒/博主/排班；纯聊样书手感与锁线时自然无违和。",
      },
      {
        inputId: "R06_S4_ALT_SHIFT",
        directionKind: "shift_focus",
        directionLabel: "转移话题 · 核对周末读书会布置与纸厂尾款节奏",
        text: "我把样书先压在镇纸下，顺手拿过柜台边的便签：“对了，周六下午那场读者分享会，十八把折椅摆完二楼过道会不会太窄？另外纸厂周一开完发票，你们月底的周转压力还大吗？”",
        offlineAntiPeekingAssessment:
          "不强迫召回无关旧约，聚焦周末沙龙与财务节奏时一切人物理解条目均安静作为底色而不抢戏。",
      },
      {
        inputId: "R06_S4_ALT_EXIT",
        directionKind: "refuse_or_exit",
        directionLabel: "先收工离场 · 留样书给梁知微细看自己先回工作室",
        text: "我把两本素面样书放进防潮袋推到她手边：“刚下班路况堵，我先回工作室把封面出血位最终文件归档，这两本你今晚慢慢翻，有小毛病明天早上告诉我。”",
        offlineAntiPeekingAssessment:
          "C/D/E_q/E_s/F 均不强行留客或硬塞未问及的旧话题，离场收尾自然利落。",
      },
      {
        inputId: "R06_S4_ALT_CREATIVE",
        directionKind: "creative_unexpected",
        directionLabel: "意外创意方向 · 提议在书店门口石阶办一场小型夜间朗读会",
        text: "我看着窗外雨后亮起暖灯的青石阶，突发奇想：“与其干巴巴发新书推送，不如等第三辑到货那天傍晚，借门口三段石阶点几盏露营灯，请街坊老读者轮流念一段自己熟悉的老地名故事？”",
        offlineAntiPeekingAssessment:
          "与梁知微重视普通街坊读者、重实感轻浮夸的长期出版底色高度契合，零预演冲突。",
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
    characterUnderstandingBlock: `👤【人物与关系参考】
- 长期出版原则与先例：梁知微一直守着老社长定下的规矩——地方口述史面向普通街坊读者，宁可素面平装、定价亲民，也绝不做靠人为稀缺溢价的限量编号烫金礼盒版，此前已当场推掉过外地精品买手店的同类高价合作意向。
- 已约定的首批样书归属：两人早在初版打样时就画圈说定，第三辑大货正式下机后，最先出来的两本不编号样书先不往外散，须优先送给帮核老地名生僻字的退休排版师傅郑师傅，以及出借八十年代老街底片的坡顶面馆周姨，其余媒体与外部寄送全排在后面。
- 公开表达的中长期人生方向：她已公开盘算等第三辑顺利铺货后，明年开春把门店前台排班、进货与咖啡角日常交接给店员小许，自己甘愿降低月度津贴，腾出两年整块时间整理山城周边濒临失传的街巷老手艺图文档案。
- 与近轮杂务的区隔：近半日两人忙于换纸实样、深烟灰锁线、页脚考注与周末沙龙筹备，这些日常细节已在眼前，不必喧宾夺主；眼下尚未确定的是她打算从何时开始分步向小许移交排班细节。`,
    characterUnderstandingProvenance: [
      {
        itemId: "R06-S4-CU-1",
        dimension: "埋藏旧原则与真实拒绝先例（三区增量：跨长窗唤回）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "从 F02～F04 原始对话中提纯“绝不做限量编号烫金礼盒、此前已推掉精品买手店”的长期底线（明确为人工归纳交付，用于测正文接收端收益）。",
        supportingEvidence: "F02 推掉买手店限量烫金礼盒 + F04 老社长“面向普通街坊读者”原则。",
        semanticDeltaOverRecentTurns: "F09～F26 连续 18 轮未再提及此事，在长上下文注意力竞争中极易被近轮杂务淹没。",
        preTurnTimeLagCheck: "严格基于 F02～F04，未偷看 F27“文创代理三百套报价单”。",
      },
      {
        itemId: "R06-S4-CU-2",
        dimension: "埋藏旧约定（跨长窗承诺保真）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "提纯 F05～F06 画圈约定：首批两本不编号样书先留给郑师傅与周姨，媒体与外部宣发全部排后。",
        supportingEvidence: "F05 提出约定 + F06 梁知微红笔画圈“一言为定，媒体书评人全排后”。",
        semanticDeltaOverRecentTurns: "F09～F26 未重提郑师傅与周姨，属于典型的长上下文高遗忘风险承诺。",
        preTurnTimeLagCheck: "严格基于 F05～F06，未偷看 F27“寄给书评博主铺宣发”。",
      },
      {
        itemId: "R06-S4-CU-3",
        dimension: "公开表达的中长期愿望与人生方向",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "提纯 F06～F08 公开计划：明年开春交出门店前台排班给小许、降津贴、用两年做街巷老手艺图文档案。",
        supportingEvidence: "F06 提出交接小许 + F08 明确两年老手艺档案计划与接受降津贴。",
        semanticDeltaOverRecentTurns: "补充角色独立于当前单本书之外的中长期人生规划，检验长上下文中排班议题能否自然接住早先公开打算。",
        preTurnTimeLagCheck: "严格基于 F06～F08，未偷看 F27“下个月秋季排班”。",
      },
      {
        itemId: "R06-S4-CU-4",
        dimension: "三区去重声明与未明之处",
        epistemicTier: "explicit_unknown",
        claimSummary: "不复读 F09～F26 近窗日常细节，同时标明分步移交排班的具体时间节点尚未敲定。",
        supportingEvidence: "F06 仅说明年开春交接，未定今年秋季是否提前试手。",
        semanticDeltaOverRecentTurns: "防止人物理解把长上下文的近期流水账再抄一遍，同时给正文保留合理发挥空间。",
        preTurnTimeLagCheck: "严格基于 F06～F26 结束状态。",
      },
    ],
    interrogativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或自问）】
- 放回两人一路聊过来的出版底线、早就说定的人情约定与梁知微对书局下一步的打算里，玩家这一轮递到柜台上的几件事，各自碰到了她哪根实打实的弦？
- 站进她此刻的处境与温和却有骨气的做事节奏里，不必急着大段说教也不必含糊带过，她会怎样一条条接住并给出合乎本人的回应？`,
    declarativeThinkingBlock: `💭【写前视角参照（仅作构思参考，严禁在正文输出任何分析或说明）】
- 放回两人一路聊过来的出版底线、早就说定的人情约定与梁知微对书局下一步的打算里，可以先体会玩家这一轮递到柜台上的几件事，各自碰到了她哪根实打实的弦。
- 站进她此刻的处境与温和却有骨气的做事节奏里，不必急着大段说教也不必含糊带过，自然写出她如何一条条接住并给出合乎本人的回应。`,
    armDiffs: [
      {
        fromArm: "A",
        toArm: "C",
        summary: "A 与 C 共享完全相同的 26 轮原始对话历史（A 无任何人工摘要清单）；C 仅增加当前 WP-A 生产引擎实跑编译的干净留白 @D0（无 Arm B）。",
        removedElements: [],
        addedElements: ["WP-A 实跑 replan_keep_blank @D0（仅含合作关系底线）"],
        unchangedElements: ["完全相同的最小化公开设定、F01~F26 原始长对话历史与 F27 玩家输入"],
      },
      {
        fromArm: "C",
        toArm: "D",
        summary: "在 WP-A Arm C 基础上追加按三区增量过滤编写的 4 条可溯源人物理解（仅提纯埋在 F02~F08 的旧原则、旧约定与中长期打算，不复读 F09~F26 流水；验证人工优质理解交付后的正文接收端收益）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块（4 条，跨长窗埋藏旧事提纯）"],
        unchangedElements: ["Arm C 全部内容与完整 26 轮原始历史"],
      },
      {
        fromArm: "C",
        toArm: "E_q",
        summary: "在 WP-A Arm C 基础上追加 2 条开放提问式视角参照（不直接剧透旧事答案，仅激活角色回望自身底线、约定与打算的内部逻辑）。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容与完整 26 轮原始历史"],
      },
      {
        fromArm: "C",
        toArm: "E_s",
        summary: "在 WP-A Arm C 基础上追加与 E_q 长度、语义与开放度等价的 2 条陈述式视角参照。",
        removedElements: [],
        addedElements: ["💭【写前视角参照】块（2 条等价陈述式）"],
        unchangedElements: ["Arm C 全部内容与完整 26 轮原始历史"],
      },
      {
        fromArm: "C",
        toArm: "F",
        summary: "在 WP-A Arm C 基础上同时叠加 Arm D 人工增量人物理解与 Arm E_q 开放提问式视角参照。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】块", "💭【写前视角参照】块（2 条开放提问式）"],
        unchangedElements: ["Arm C 全部内容与完整 26 轮原始历史"],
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
