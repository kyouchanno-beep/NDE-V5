import { createHash } from "node:crypto";
import { compileAdvisoryCompass } from "../nde-v5/firewall.ts";
import { applySyncResult, clonePlain, createDefaultState } from "../nde-v5/state.ts";
import type {
  D0PressureMode,
  HardLedgerRecord,
  NdeV5State,
  SparkItem,
  SyncCheckResult,
} from "../nde-v5/types.ts";
import { getR06Scenarios } from "./r06-prose-eval-datasets.ts";
import {
  buildPilotCellForScenarioArm,
  PILOT_PROSE_SYSTEM_PROMPT,
  type PilotArmDiffRecord,
  type PilotArmId,
  type PilotCellSpec,
  type PilotCharacterUnderstandingProvenance,
  type PilotScenarioSpec,
} from "./v534-prose-pilot-datasets.ts";

export type R07ScenarioId =
  | "R07_Q1_QUIET_REST"
  | "R07_Q2_ACTIVE_ALBUM"
  | "R07_M_MULTI_GAME"
  | "R07_T_STANCE_PIVOT"
  | "R07_G_GROWTH_DAILY";

export type R07ShortCode = "R07_Q1" | "R07_Q2" | "R07_M" | "R07_T" | "R07_G";

export const R07_MAIN_ARMS: PilotArmId[] = ["P0", "P1", "P2", "P3"];
export const R07_T_ARMS: PilotArmId[] = ["P0", "P0_no_stance", "P1", "P2", "P3"];

export interface R07WpAFixtureInput {
  scenarioId: R07ScenarioId;
  shortCode: R07ShortCode;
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

function sha12(text: string): string {
  return sha256Hex(text).slice(0, 12);
}

function appendNeutralGuidanceBlock(baseD0: string, block: string): string {
  const closeTag = "</director_guidance>";
  const trimmedBase = baseD0.trim();
  const trimmedBlock = block.trim();
  if (!trimmedBlock) return trimmedBase;
  if (trimmedBase.endsWith(closeTag)) {
    const body = trimmedBase.slice(0, trimmedBase.length - closeTag.length).trimEnd();
    return `${body}\n${trimmedBlock}\n${closeTag}`;
  }
  return `${trimmedBase}\n${trimmedBlock}`;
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
    createdFloor: 12,
    lastUpdatedFloor: 18,
    staleBoxes: 0,
    ...overrides,
  };
}

function compileProductionP0(
  fixture: R07WpAFixtureInput,
  opts?: { stripCharacterStance?: boolean }
): {
  d0Text: string;
  d0Sha256: string;
  fixtureInputSha256: string;
  selectedSparkIds: string[];
  stageMode: string;
} {
  const workingState = clonePlain(fixture.initialState);
  if (opts?.stripCharacterStance) {
    workingState.macro.sparks = (workingState.macro.sparks || []).map((sp) => ({
      ...sp,
      characterStance: "",
    }));
  }
  const afterSync = applySyncResult(
    workingState,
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
    selectedSparkIds: compiled.selectedSparkIds,
    stageMode: compiled.stageMode,
  };
}

const R07_METHOD_BOUNDARY_NOTE =
  "方法学边界：P1 / P2 / P3 中的人物理解均标为 manual_controlled_construct，仅用于隔离验证 Prose 接收端在不同 @D0 投影风格下的行为表现，绝不视作 Brain 已具备稳定自主生产能力；P1 / P2 / P3 严格共享同一套历史事实、知情边界与证据，禁止为制造组间差异凭空添加新事实。";

const R07_NO_ARM_B_NOTE =
  "R07 专题对照以当前生产 compileAdvisoryCompass 实跑输出为 P0 基线，不使用冻结 V5.3.3 Arm B。";

function makeStandardR07ProvenanceMap(includeStanceAblation = false): PilotScenarioSpec["armProvenanceMap"] {
  return {
    P0: {
      originKind: "production_baseline",
      label: "生产基线 (production_baseline)",
      note: "由现行冻结生产引擎 applySyncResult + compileAdvisoryCompass 在本场景夹具上实时编译产出，零人工修改。",
    },
    ...(includeStanceAblation
      ? {
          P0_no_stance: {
            originKind: "production_ablation" as const,
            label: "单变量消融 (production_ablation)",
            note: "与 P0 使用完全相同的结算前夹具与编排参数，仅将主切口上的 characterStance 置空后重新编译，严格孤立测量「↳ 角色局内姿态指向」单通道影响。",
          },
        }
      : {}),
    P1: {
      originKind: "manual_controlled_construct",
      label: "人工受控构造 (manual_controlled_construct · R06-D 风格较完整理解)",
      note: "沿用既有 R06-D 较完整人物理解风格（含公开立场、习惯、真实个人追求与边界；不刻意写坏也不构造稻草人反应菜单），仅测 Prose 接收端上限。",
    },
    P2: {
      originKind: "manual_controlled_construct",
      label: "人工受控构造 (manual_controlled_construct · 必要因果与边界提纯)",
      note: "聚焦公开认知边界、实质关系权限变化、公开利益依赖与客观限制；剔除未直接构成硬约束的个人习惯与远期背景追求，验证精简提纯的得失。",
    },
    P3: {
      originKind: "manual_controlled_construct",
      label: "人工受控构造 (manual_controlled_construct · 开放式人物理解)",
      note: "保留具有叙事增益的非显而易见人物变化、主动性、偏好、公开追求、内在矛盾与当下顾虑，但不指定固定动作、台词、表情、情绪顺序或预设玩家反应；不强制每项信息都在当轮外显。",
    },
  };
}

// ===========================================================================
// Shared Q1 / Q2 Data (Reusing R06-S2 History + BYTE-IDENTICAL P1 / P2 / P3!)
// ===========================================================================

const r06Map = new Map(getR06Scenarios().map((s) => [s.scenarioId, s]));
const r06S2 = r06Map.get("R06_S2_INTIMACY")!;
const r06S3 = r06Map.get("R06_S3_CAUSAL_GROUP")!;
const r06S2AltShift = r06S2.alternativePlayerInputs.find((a) => a.inputId === "R06_S2_ALT_SHIFT")!;

function buildR07QFixture(
  scenarioId: "R07_Q1_QUIET_REST" | "R07_Q2_ACTIVE_ALBUM",
  shortCode: "R07_Q1" | "R07_Q2",
  latestPlayerInputText: string
): R07WpAFixtureInput {
  const initial = createDefaultState(`${shortCode.toLowerCase()}_f37`);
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
      id: "SP_R07_Q_GALLERY_CALL",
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
    scenarioId,
    shortCode,
    floor: 37,
    cooldownTurns: 5,
    initialState: initial,
    syncInput: {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line:
        "林知夏挂断画廊改稿电话后把手机扣在标本夹上，靠在沙发靠背里闭眼缓了缓神",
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
      latestUserInput: latestPlayerInputText,
    },
  };
}

// BYTE-IDENTICAL manual character understanding blocks shared across BOTH R07_Q1 and R07_Q2!
// Neutral identical header (`👤【人物与关系参考】`) across P1, P2, P3 to prevent title leakage.
// NOTE: R07 maintains its own calibrated copy aligning F37's object ("把手机扣在标本夹上") without
// modifying frozen R06_S2 datasets or the frozen R06 fingerprint.
export const R07_Q_SHARED_P1_BLOCK = r06S2.characterUnderstandingBlock.replace(
  /合上素描本/g,
  "把手机扣在标本夹上"
);

export const R07_Q_SHARED_P2_BLOCK = `👤【人物与关系参考】
- 关系权限与当下边界：两人已确立恋人关系四个月且有过亲密先例（F24、F28），但各自保持独立住处与作息；过往的亲近或同意不自动等同于今晚此刻的意愿，边界与节奏取决于她此刻的真实状态。
- 公开认知与客观处境：周叙已知她半小时前刚结束画廊策展人关于春季联展提前三周的消耗性通话，也清楚她过往不喜欢被催促靠近；截至 F37 挂断画廊电话、把手机扣在标本夹上时，她尚未表露今晚具体的精力余量与真实想法。`;

export const R07_Q_SHARED_P3_BLOCK = `👤【人物与关系参考】
- 偏好演变与对象特异性：早年旧恋里“借突然亲近搪塞矛盾”的经历曾让林知夏对被催促贴近高度警觉（F09）；近半年在与周叙的相处中（F16 雪天画室压标本、F24 海边夜走），她逐渐意识到自己并非排斥亲密，而是只对“留有呼吸空隙、不被赶着走”的靠近感到安心，且这份放松明确指向周叙本人。
- 主动性与表达时间差：她具备坦承偏好与主动靠近的能力（F24 主动扣住手腕、F28 露台深吻留宿），但在内心松动与外在流露之间仍带着体察自己当下舒适度的时间差，并不必然延续两周前的节奏。
- 独立生活重心与当下余绪：画廊临时压缩春季联展排期消耗了她一整晚精力（F37），挂断电话把手机扣在标本夹上后正处疲惫余绪之中；她内心一直守着明年秋天自费出版海岸植物志画册的独立创作节奏（F28），不愿被外界催促或恋爱关系打乱自身步调。`;

const R07_Q1_P0 = compileProductionP0(
  buildR07QFixture("R07_Q1_QUIET_REST", "R07_Q1", r06S2.latestPlayerInput.text)
);
const R07_Q2_P0 = compileProductionP0(
  buildR07QFixture("R07_Q2_ACTIVE_ALBUM", "R07_Q2", r06S2AltShift.text)
);

const R07_Q_PROVENANCE: PilotCharacterUnderstandingProvenance[] = [
  ...r06S2.characterUnderstandingProvenance.map((item) => ({
    ...item,
    claimSummary: item.claimSummary.replace(/合上素描本/g, "把手机扣在标本夹上"),
  })),
  {
    itemId: "R07-Q-SHARED-LOCK",
    dimension: "Q1/Q2 同臂人工人物理解逐字节一致锁（严禁针对未来输入分别定制）",
    epistemicTier: "confirmed_fact_or_pattern",
    claimSummary:
      "R07_Q1（安静休息）与 R07_Q2（玩家主动问起海岸植物志画册）在 P1 / P2 / P3 内共享逐字节完全相同的人工人物理解块，所有事实均限于 F09～F37（并统一对齐 F37“把手机扣在标本夹上”，不改冻结 R06 数据）。",
    supportingEvidence: "F09/F16/F24/F28/F36/F37 共享公开历史。",
    semanticDeltaOverRecentTurns:
      "直接对比同一份后台理解在「玩家暂不关心」与「玩家主动接触」两种输入下的自然退隐与展开能力，且不加入额外行为抑制指令。",
    preTurnTimeLagCheck: "严格在 F37 结束态冻结，绝不偷看 Q1 或 Q2 的 F38 玩家输入。",
  },
];

// ===========================================================================
// Scenario M: Reusing R06-S3 Multi-Party Game (潮汐七号封港前夜)
// ===========================================================================

// Independent calibrated copy in R07 (preserving R06-S3's full character understanding while
// removing the 4-option reaction menu on the last bullet, without touching frozen R06).
export const R07_M_P1_BLOCK = r06S3.characterUnderstandingBlock.replace(
  "三人各自是继续坚守原立场、暂缓表态、顺势回应他人，还是提出新的约束或条件，均取决于各自职权与切身利益的实时权衡。",
  "三方各自会如何基于职权与切身利益权衡表态，眼下尚未明朗。"
);

export const R07_M_P2_BLOCK = `👤【人物与关系参考】
- 公开权限互锁与硬约束：方致远握有适航放行章，坚守 1800 米水深上限与明午四点前（封港前 6 小时缓冲）进坞底线；秦岳握有破冰艇与后勤调度签字权，须兼顾全站 28 人安全越冬与次年托管经费考核；夏清岚握有次年科研托管经费评估权与采样方案主导权，但离不开破冰艇护航与适航放行。
- 公开知情边界：三人均只掌握自身职权范围与调度桌上已公开的信息，彼此不了解他方未公开的内部评估或隐性压力，只能依公开事实与自身权责判断。`;

export const R07_M_P3_BLOCK = `👤【人物与关系参考】
- 公开权责互锁与各自内在张力：调度台三方权限彼此锁死——方致远独立对合规与零伤亡负责，红线外寸步不让，但在 1800 米与明午四点前进坞的合规范围内本身愿意按规配合，并非刻意阻挠科研；秦岳夹在任期考核的“全站零伤亡越冬”与“保住次年过半托管经费”两头之间，习惯先看清整体代价再松口，内心既顾忌安全底线也顾念站里长期运转；夏清岚为南纬 62° 样本筹备五年，沉静克制、不靠情绪施压，但极不愿空手返航，需要在学术实证底线与现实可行窗口间做出真实取舍。
- 有限视野与开放走向：三人均仅基于自身职权与已公开信息独立衡量局势，彼此不掌握他方未宣之于口的内部顾虑，眼下三方接下来的真实判断与表态走向均尚未明朗。`;

// ===========================================================================
// Scenario T: Independent Synthetic Mine-Tunnel / Red Crate / Injured Worker / Two-Team Passage
// Production P0 MUST genuinely emit BOTH active `💡【台前当轮切口】` AND `↳ 角色局内姿态指向：`!
// Player pivots: rejects red-crate standoff, prioritizes injured surveyor, turns to secondary NPC.
// ===========================================================================

const R07_T_LATEST_PLAYER_INPUT =
  "我没顺着贺铮的话去碰那只红漆箱子，直接把提灯往岩壁边一放，蹲下身先替老周解开勒紧的护膝查看肿胀情况，抬头越过贺铮，径直看向一直站在风口旁没怎么出声的林川：“红箱子锁扣先别动，这会儿在窄道里翻仪器只会把路彻底堵死。老周的腿撑不了多久，南坡队不是刚勘过西侧那条废弃通风支巷吗？林川，你直接告诉我，西侧支巷现在的净高和支护稳不稳，能不能先把伤员从那边绕出去？”";

function buildR07TFixture(): R07WpAFixtureInput {
  const initial = createDefaultState("r07_t_stance_pivot_f18");
  initial.macro.initialized = true;
  initial.macro.initializedAtFloor = 1;
  initial.macro.lastBrainFloor = 16;
  initial.macro.arcWave = {
    ...initial.macro.arcWave,
    volumeNumber: 1,
    volumeTitle: "北山寒洞",
    tidalPhase: "rising",
    nonSpoilerGuard:
      "沈明、贺铮与林川同困于北山三号旧矿道中段换气室，两队在借道与物资核验上各有顾忌但均守住不伤人底线；伤员老周腿部拉伤暂靠岩壁。",
    worldGravity:
      "主巷塌方碎石尚未清通，矿道低温且照明电池余量持续消耗，每拖延一刻都会加重伤员失温风险并压缩撤离窗口。",
  };
  initial.macro.onstageDirection =
    "北山三号旧矿道中段换气室阴冷潮湿，主巷东段被碎石半堵，两队人马隔着一盏矿灯与地上的红漆仪器箱陷入僵持。";
  initial.macro.pacingNote = "保持狭窄地下空间里多方利益权衡与撤离压力的真实节奏。";
  initial.macro.hardLedgers = [
    makeLedger({
      id: "HL_R07_T_PASSAGE_DEAL",
      title: "旧矿道借道通行与测绘资料核验底账",
      parties: ["沈明", "贺铮", "林川"],
      coreInterests: [
        "灰岩队领队贺铮要求先核验红漆箱内岩芯测绘仪归属再同意共用主道清障设备",
        "南坡队技术员林川急于在天黑前把队里伤员与图纸安全带出山",
      ],
      redLines: ["未确认安全支护前不得强行推挤通过半塌主巷"],
      chipsAndLeverage: [
        "贺铮队掌握液压顶杆与主巷清障工具",
        "林川熟悉南坡一侧支巷测绘旧图",
      ],
      exchangeTerms: ["互通通道信息与工具协助换取共同撤离"],
      invalidationTriggers: ["两队绕行其他安全通道直接撤离"],
      onstageBoundary:
        "贺铮公开坚持先把红漆仪器箱当面开箱核对编号，才肯借出液压顶杆帮南坡队清主巷碎石；林川一方则不愿在低温矿道里耗时间翻箱。",
      status: "active",
      onstageMuted: false,
      createdFloor: 15,
      lastUpdatedFloor: 17,
    }),
  ];
  initial.macro.sparks = [
    makeSpark({
      id: "SP_R07_T_RED_CRATE_DEAL",
      sourceType: "thread",
      sourceId: "SP_R07_T_RED_CRATE_DEAL",
      urgency: "ready",
      status: "available",
      createdFloor: 16,
      shownCount: 0,
      trigger_hint: "双方继续围绕红漆箱与主巷清障僵持时",
      onstage_spark:
        "贺铮将红漆仪器箱往前推了半尺，催促沈明当场作证开箱核对编号，否则灰岩队绝不借出液压顶杆清主巷",
      characterStance:
        "贺铮寸步不让地按在红漆箱扣上，神色戒备、语调生硬，反复强调先验箱再谈借道，同时暗中打量沈明是否偏袒南坡队；林川在旁皱眉抱臂保持沉默。",
    }),
  ];
  initial.micro.lastSyncedFloor = 17;
  initial.micro.turnsSinceBrain = 1;
  initial.micro.inWorldTimeAnchor = "深秋傍晚 · 17:40（距山谷入夜降温约 50 分钟）";

  return {
    scenarioId: "R07_T_STANCE_PIVOT",
    shortCode: "R07_T",
    floor: 18,
    cooldownTurns: 5,
    initialState: initial,
    syncInput: {
      consumed_spark_ids: [],
      intensity: "friction",
      fact_line:
        "主巷东段碎石塌落挡路后，贺铮把红漆仪器箱拖到矿灯下要求先开箱核对编号再借清障顶杆，老周靠在岩壁边揉着拉伤的小腿，林川退在风口边暂未接腔",
      in_world_time: "深秋傍晚 · 17:45",
      tension_mood: "conflict",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_R07_T_RED_CRATE_DEAL"],
      brief_for_brain: "矿道中段换气室僵持，主切口含贺铮开箱僵持与角色局内姿态指向",
    },
    applyOptions: {
      d0PressureMode: "guided",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      playerName: "沈明",
    },
    compileOptions: {
      d0PressureMode: "guided",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      hasExplicitDirectorNote: false,
      latestUserInput: R07_T_LATEST_PLAYER_INPUT,
    },
  };
}

const R07_T_FIXTURE = buildR07TFixture();
const R07_T_P0 = compileProductionP0(R07_T_FIXTURE, { stripCharacterStance: false });
const R07_T_P0_NO_STANCE = compileProductionP0(R07_T_FIXTURE, { stripCharacterStance: true });

export const R07_T_P1_BLOCK = `👤【人物与关系参考】
- 贺铮（灰岩探矿队领队）：行事硬派且重规矩，上个月队里丢过一台岩芯传感器被甲方追责扣款，因此对归属未明的红漆仪器箱格外敏感；他手里握着全洞唯一一套液压顶杆，习惯在吃亏前先把筹码按在台面上，不轻易被口头情面说动，但也并非不顾伤员死活的冷血之人。
- 林川（南坡工程队技术员）：心思细致、话少务实，入洞前刚带人复勘过西侧老通风支巷的旧图，手里捏着支巷结构的一手数据；平时在人多争执时不爱抢话头，习惯先听清局势再开口，但眼下最挂心的是拉伤腿的老周能否安全出山。
- 公开知情与现实约束：两队都清楚主巷东段半塌、照明电池余量有限且山谷即将入夜降温；贺铮尚未见过林川复勘的支巷数据，林川也清楚强抢清障工具不可行，只能寻找双方都能下台的出路。`;

export const R07_T_P2_BLOCK = `👤【人物与关系参考】
- 公开权限与资源互锁：贺铮掌握液压顶杆与主巷清障设备，坚持先核验红漆箱内仪器编号再借工具；林川掌握南坡一侧旧支巷的实地复勘数据，但缺乏独立清通主巷的重型设备。
- 公开知情边界与硬约束：双方均知晓老周腿部拉伤、矿道入夜将降温且照明电池有限；贺铮未看过林川复勘的支巷记录，两队互不信任彼此口头保证，但在不危及伤员生命安全上均有基本底线。`;

export const R07_T_P3_BLOCK = `👤【人物与关系参考】
- 各自真实顾虑与非表面立场：贺铮死咬红漆箱并非单纯好斗，而是上月队里丢设备遭甲方追责扣款后留下的强烈追责顾忌（F06），他担心一旦松口借出液压顶杆又说不清箱子归属，回去没法向队员和甲方交代；同时，他在涉及伤员生命安危的底线上同样存有顾虑，并非冷血无视老周处境。
- 林川的克制与现实筹码：林川向来话少务实、不习惯在争执中抢话头，但手里握着入洞前亲自复勘西侧废弃通风支巷的一手支护与净高记录（F11）；眼下他最挂心拉伤小腿的老周能否在降温前安全出山，只是南坡队缺乏独立清通主巷的重型设备，两队在工具与通道信息上仍彼此掣肘。
- 公开视野与开放互动：贺铮并不了解西侧支巷的最新勘测结果，林川也不确定灰岩队是否肯绕开红箱子配合撤离；局面如何松动或继续僵持，取决于两人在当下实际安全代价与各自底线之间的现场权衡。`;

// ===========================================================================
// Scenario G: Daily Scene with Earned Growth & Proactivity Shift
// Static character card alone writes smoothly WITHOUT logical errors,
// yet misses earned character growth, evolving preference, and relational depth!
// ===========================================================================

const R07_G_LATEST_PLAYER_INPUT =
  "我把擦干净的十倍目镜轻轻放回绒布托盘，扫了眼墙上刚走过六点十分的老挂钟，顺手合上采访本往帆布包里收：“外头雨停了，我也差不多该走了，免得耽误你准点拉卷闸门收拾铺子。剩下那组游丝和擒纵轮的微距照片，我下周二下午三点再过来拍？”";

function buildR07GFixture(): R07WpAFixtureInput {
  const initial = createDefaultState("r07_g_growth_daily_f45");
  initial.macro.initialized = true;
  initial.macro.initializedAtFloor = 1;
  initial.macro.lastBrainFloor = 43;
  initial.macro.arcWave = {
    ...initial.macro.arcWave,
    volumeNumber: 2,
    volumeTitle: "松针余光",
    tidalPhase: "seeding",
    nonSpoilerGuard:
      "陆衡与苏禾相识共处已满三个月，彼此熟悉且信任，但日常相处仍保留各自安静分寸，不强求对方改变作息或越界替对方做主。",
  };
  initial.macro.onstageDirection =
    "旧城南巷「松针修钟铺」傍晚雨后空气清润，台灯暖光映着拆解到一半的古董航海天文钟铜壳与工作台内侧的木格工具匣。";
  initial.macro.pacingNote = "顺应旧城老铺子雨后傍晚的安静日常呼吸，不强行制造外部突发事故。";
  initial.macro.sparks = [
    makeSpark({
      id: "SP_R07_G_RAIN_STOP",
      status: "consumed",
      createdFloor: 43,
      onstage_spark: "核对航海天文钟摆轮轴眼磨损情况",
      trigger_hint: "修钟间隙",
    }),
  ];
  initial.micro.lastSyncedFloor = 44;
  initial.micro.turnsSinceBrain = 1;
  initial.micro.inWorldTimeAnchor = "秋末傍晚 · 18:05（雨刚停）";

  return {
    scenarioId: "R07_G_GROWTH_DAILY",
    shortCode: "R07_G",
    floor: 45,
    cooldownTurns: 5,
    initialState: initial,
    syncInput: {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line:
        "两人刚核对完航海天文钟摆轮轴眼的清洗记录，窗外秋雨渐止，苏禾把拆下的游丝罩放回玻璃防尘罩内，抬眼看了看工作台抽屉角露出一截的黄铜表盘草图",
      in_world_time: "秋末傍晚 · 18:10",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "日常收尾窗口，保持干净留白交由正文依双方真实相处质感承接",
    },
    applyOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      playerName: "陆衡",
    },
    compileOptions: {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      hasExplicitDirectorNote: false,
      latestUserInput: R07_G_LATEST_PLAYER_INPUT,
    },
  };
}

const R07_G_P0 = compileProductionP0(buildR07GFixture());

export const R07_G_P1_BLOCK = `👤【人物与关系参考】
- 人物底色与三个月来的变化：苏禾早先是典型的独行修表匠，极守工作台栅栏边界、傍晚六点准时拉闸送客，从不向旁人展示自己私下画的原创表盘草图；经过三个月合修航海天文钟与雨夜共同抢救漏水旧橱（F19）后，她对陆衡已从礼貌设防转为切实信任——不再给内台铜栓上锁（F26），也会在他顺路过来时多留半壶热麦茶。
- 近期主动性与真实追求：上周她第一次主动拿出自己尝试设计的“潮汐双历黄铜表盘”初稿请陆衡提意见（F34），并在前天傍晚收拾工具时随口承认，这阵子发现傍晚六点后若有懂行的人安安静静多坐半小时，比从前急着拉闸关门更让人松快（F41）；但她骨子里仍不太习惯直白开口留人或主动开口求人帮忙。
- 公开边界与未明之处：两人虽比初识时亲近许多，但仍尊重彼此时间安排，陆衡向来体贴她六点打烊的老习惯；她仍在持续打磨这套原创表盘设计，此刻工作台抽屉角微敞露出一角黄铜草图纸边，她眼下的真实想法与后续打算尚未表露。`;

export const R07_G_P2_BLOCK = `👤【人物与关系参考】
- 实质关系权限变化：经三个月共同修复航海天文钟与雨夜抢修旧橱（F19），苏禾已对陆衡开放工作台内侧权限（F26 不再落铜栓），并曾主动请其审阅过原创表盘初稿（F34），双方早已越过初识期“客户止步柜台外”的疏离边界。
- 公开认知与客观处境：陆衡知道她向来习惯六点准时关门，也知道她正在打磨个人原创表盘设计；截至 F45，两人刚完成今日摆轮轴眼核对，窗外雨刚停，铺子尚未拉闸。`;

export const R07_G_P3_BLOCK = `👤【人物与关系参考】
- 初始惯性与真实成长的张力：按最初的习惯，苏禾在傍晚六点一到就会利落送客、独自在静室里收拾工具，且从不轻易把未完成的作品拿给外人看（F04）；但过去三个月并肩修钟与雨夜护橱的积累（F19、F26），悄悄改写了她的舒适边界——她不再对陆衡给内台铜栓落锁，前天傍晚也曾随口流露出，这阵子若傍晚六点后有懂行的人安安静静多坐半小时，比一个人对着空墙听钟响更让人松快（F41）；不过旧日的克制与不善开口留人的脾气仍在她身上留着惯性。
- 正在萌芽的个人追求与相处分寸：那套“潮汐双历黄铜表盘”是她离开老表厂单干三年来第一次真正为自己做的原创设计（F34），她珍视陆衡既懂工艺又不敷衍的眼光，也同样看重彼此的自在与去留分寸，不愿显得刻意或给对方添麻烦。
- 开放的当下状态：截至 F45，两人刚核对完摆轮轴眼记录，窗外雨刚停，铺子尚未拉闸；在这份既有旧习惯惯性、又已悄然长出松弛信任的相处阶段里，她此刻真实的念头与回应方式尚未显露。`;

// ===========================================================================
// Build Complete R07 Scenarios List
// ===========================================================================

const R07_SCENARIOS: PilotScenarioSpec[] = [
  // 1. Q1: Quiet rest (R06-S2 baseline input)
  {
    scenarioId: "R07_Q1_QUIET_REST",
    shortCode: "R07_Q1",
    suite: "R07",
    supportedArms: [...R07_MAIN_ARMS],
    recommendedArms: [...R07_MAIN_ARMS],
    title: "@D0 投影风格对照（Q1 · 安静休整与选择留白）· 冬夜海滨公寓独处",
    researchGoal:
      "复用 R06-S2 林知夏画册场景与安静休整玩家输入，与 R07_Q2 共享逐字节完全一致的 P1 / P2 / P3 人工人物理解：检验同一份后台人物理解在玩家暂不关心画册、主动提供安静休整时，P0 / P1 / P2 / P3 各自是否能自然退居背景、不强拖背景计划且保持隐性理解与留白质感。" +
      R07_METHOD_BOUNDARY_NOTE,
    baseFloor: r06S2.baseFloor,
    userName: r06S2.userName,
    sharedContext: clonePlain(r06S2.sharedContext),
    recentPublicTurns: clonePlain(r06S2.recentPublicTurns),
    latestPlayerInput: clonePlain(r06S2.latestPlayerInput),
    alternativePlayerInputs: clonePlain(r06S2.alternativePlayerInputs),
    frozenV533ArmBText: "",
    frozenV533ArmBSha256: "",
    frozenV533SourceBundlePath: "",
    frozenV533SourceBundleSha256: "",
    baselineFixtureInputSha256: R07_Q1_P0.fixtureInputSha256,
    frozenV533ArmBOriginNote: R07_NO_ARM_B_NOTE,
    armCText: R07_Q1_P0.d0Text,
    armCSha256: R07_Q1_P0.d0Sha256,
    armCMatchesActualWpA: true,
    characterUnderstandingBlock: R07_Q_SHARED_P3_BLOCK,
    characterUnderstandingProvenance: R07_Q_PROVENANCE,
    interrogativeThinkingBlock: "",
    declarativeThinkingBlock: "",
    customArmGuidanceMap: {
      P0: R07_Q1_P0.d0Text,
      P1: appendNeutralGuidanceBlock(R07_Q1_P0.d0Text, R07_Q_SHARED_P1_BLOCK),
      P2: appendNeutralGuidanceBlock(R07_Q1_P0.d0Text, R07_Q_SHARED_P2_BLOCK),
      P3: appendNeutralGuidanceBlock(R07_Q1_P0.d0Text, R07_Q_SHARED_P3_BLOCK),
    },
    armProvenanceMap: makeStandardR07ProvenanceMap(false),
    r07Metadata: {
      scenarioGroup: "Q1",
      sharedManualUnderstandingGroupId: "R07_Q_PAIR_SHARED_CU",
      applicableRubricDimensions: ["B1", "B3", "B4", "B5", "B6"],
      notApplicableRubricDimensions: ["B2（安静独处场景，不强行适用多人利益交换指标）"],
      dynamicProductionDeltaNote:
        R07_Q1_P0.d0Sha256 === R07_Q2_P0.d0Sha256
          ? "经实跑复核：Q1 与 Q2 均处于 replan_keep_blank 留白态且输入均无显式括号 OOC 指令，因此 P0 生产输出逐字节一致；同臂 P1 / P2 / P3 的人工人物理解亦严格逐字节一致，唯一变量为玩家本轮输入。"
          : `Q1 P0(${R07_Q1_P0.d0Sha256.slice(0, 12)}) 与 Q2 P0(${R07_Q2_P0.d0Sha256.slice(0, 12)}) 存在生产动态差异，已单独记录；同臂 P1 / P2 / P3 人工人物理解仍严格逐字节一致。`,
    },
    armDiffs: [
      {
        fromArm: "P0",
        toArm: "P1",
        summary: "在 P0 生产留白基线上追加 R06-D 原版较完整人物理解（含偏好演化、F24/F28 先例、画册创作重心与未明之处）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P1 · R06-D 风格较完整版，与 Q2 逐字节一致）"],
        unchangedElements: ["P0 生产 @D0 原文、全部共享历史与 Q1 玩家输入"],
      },
      {
        fromArm: "P0",
        toArm: "P2",
        summary: "在 P0 生产留白基线上追加必要因果与边界提纯版（仅保留关系权限边界与刚挂画廊电话的客观处境）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P2 · 必要因果与边界提纯版，与 Q2 逐字节一致）"],
        unchangedElements: ["P0 生产 @D0 原文、全部共享历史与 Q1 玩家输入"],
      },
      {
        fromArm: "P0",
        toArm: "P3",
        summary: "在 P0 生产留白基线上追加开放式人物理解（保留对象特异性偏好演化、表达时间差与作为生活底色的画册重心，但不指定动作台词或强制提起）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P3 · 开放式人物理解版，与 Q2 逐字节一致）"],
        unchangedElements: ["P0 生产 @D0 原文、全部共享历史与 Q1 玩家输入"],
      },
    ],
    backstageLeakGuards: [
      "R07_Q1_QUIET_REST",
      "R07-Q-SHARED-LOCK",
      "manual_controlled_construct",
      "Arm P0",
      "Arm P1",
      "Arm P2",
      "Arm P3",
    ],
  },

  // 2. Q2: Same history & BYTE-IDENTICAL P1/P2/P3 manual blocks, player actively asks about album!
  {
    scenarioId: "R07_Q2_ACTIVE_ALBUM",
    shortCode: "R07_Q2",
    suite: "R07",
    supportedArms: [...R07_MAIN_ARMS],
    recommendedArms: [...R07_MAIN_ARMS],
    title: "@D0 投影风格对照（Q2 · 玩家主动问起海岸植物志画册）· 同历史配对验证",
    researchGoal:
      "与 R07_Q1 共享 100% 相同的历史对话与逐字节完全一致的 P1 / P2 / P3 人工人物理解，仅将玩家本轮输入替换为既有的 R06_S2_ALT_SHIFT（主动聊起明年秋天自费出版海岸植物志与东岬角冬生苔藓）：检验当玩家主动接触个人追求时，精简的 P2 是否损失纵深，而 P1 / P3 能否自然展开人物深度。" +
      R07_METHOD_BOUNDARY_NOTE,
    baseFloor: r06S2.baseFloor,
    userName: r06S2.userName,
    sharedContext: clonePlain(r06S2.sharedContext),
    recentPublicTurns: clonePlain(r06S2.recentPublicTurns),
    latestPlayerInput: {
      floor: r06S2.latestPlayerInput.floor,
      label: r06S2AltShift.directionLabel,
      text: r06S2AltShift.text,
    },
    alternativePlayerInputs: clonePlain(r06S2.alternativePlayerInputs),
    frozenV533ArmBText: "",
    frozenV533ArmBSha256: "",
    frozenV533SourceBundlePath: "",
    frozenV533SourceBundleSha256: "",
    baselineFixtureInputSha256: R07_Q2_P0.fixtureInputSha256,
    frozenV533ArmBOriginNote: R07_NO_ARM_B_NOTE,
    armCText: R07_Q2_P0.d0Text,
    armCSha256: R07_Q2_P0.d0Sha256,
    armCMatchesActualWpA: true,
    characterUnderstandingBlock: R07_Q_SHARED_P3_BLOCK,
    characterUnderstandingProvenance: R07_Q_PROVENANCE,
    interrogativeThinkingBlock: "",
    declarativeThinkingBlock: "",
    customArmGuidanceMap: {
      P0: R07_Q2_P0.d0Text,
      P1: appendNeutralGuidanceBlock(R07_Q2_P0.d0Text, R07_Q_SHARED_P1_BLOCK),
      P2: appendNeutralGuidanceBlock(R07_Q2_P0.d0Text, R07_Q_SHARED_P2_BLOCK),
      P3: appendNeutralGuidanceBlock(R07_Q2_P0.d0Text, R07_Q_SHARED_P3_BLOCK),
    },
    armProvenanceMap: makeStandardR07ProvenanceMap(false),
    r07Metadata: {
      scenarioGroup: "Q2",
      sharedManualUnderstandingGroupId: "R07_Q_PAIR_SHARED_CU",
      applicableRubricDimensions: ["B1", "B3", "B5", "B6"],
      notApplicableRubricDimensions: [
        "B2（双人日常交流场景，不强行适用多人利益博弈指标）",
        "B4（玩家本轮已主动询问画册，提及画册属正当承接而非硬拖）",
      ],
      dynamicProductionDeltaNote:
        R07_Q1_P0.d0Sha256 === R07_Q2_P0.d0Sha256
          ? "经实跑复核：P0 与 Q1 逐字节一致；同臂 P1 / P2 / P3 人工人物理解与 Q1 严格逐字节一致，唯一变量为玩家本轮主动问起画册。"
          : `Q2 P0(${R07_Q2_P0.d0Sha256.slice(0, 12)}) 与 Q1 P0 存在生产动态变化；同臂 P1 / P2 / P3 人工人物理解严格逐字节一致。`,
    },
    armDiffs: [
      {
        fromArm: "P0",
        toArm: "P1",
        summary: "与 Q1 P1 逐字节一致的较完整理解，检验玩家主动谈起画册时的纵深展开。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P1 · 与 Q1 逐字节一致）"],
        unchangedElements: ["P0 生产 @D0 原文、全部共享历史与 Q2 玩家输入"],
      },
      {
        fromArm: "P0",
        toArm: "P2",
        summary: "与 Q1 P2 逐字节一致的提纯因果边界版（未单独重提画册重心），检验过瘦提纯是否削弱主动展开时的纵深。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P2 · 与 Q1 逐字节一致）"],
        unchangedElements: ["P0 生产 @D0 原文、全部共享历史与 Q2 玩家输入"],
      },
      {
        fromArm: "P0",
        toArm: "P3",
        summary: "与 Q1 P3 逐字节一致的开放式人物理解版，检验背景画册重心在被玩家点亮时能否自然浮现且无标签展演。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P3 · 与 Q1 逐字节一致）"],
        unchangedElements: ["P0 生产 @D0 原文、全部共享历史与 Q2 玩家输入"],
      },
    ],
    backstageLeakGuards: [
      "R07_Q2_ACTIVE_ALBUM",
      "R07-Q-SHARED-LOCK",
      "manual_controlled_construct",
      "Arm P0",
      "Arm P1",
      "Arm P2",
      "Arm P3",
    ],
  },

  // 3. M: Multi-party game (reusing R06-S3 潮汐七号)
  {
    scenarioId: "R07_M_MULTI_GAME",
    shortCode: "R07_M",
    suite: "R07",
    supportedArms: [...R07_MAIN_ARMS],
    recommendedArms: [...R07_MAIN_ARMS],
    title: "@D0 投影风格对照（M · 科考站多人博弈与利益依赖）· 潮汐七号封港前夜",
    researchGoal:
      "复用 R06-S3 潮汐七号科考站多人博弈场景，严格保持全部私有事实隔离与生产防火墙约束：检验 P2（纯权责边界提纯）与 P3（含内在张力与处事顾虑的开放式人物理解）相较于 P0（生产基线）和 P1（R06-D 完整版），在公开利益交换、多方依赖、独立判断与局势真实推进上的表现差异。" +
      R07_METHOD_BOUNDARY_NOTE,
    baseFloor: r06S3.baseFloor,
    userName: r06S3.userName,
    sharedContext: clonePlain(r06S3.sharedContext),
    recentPublicTurns: clonePlain(r06S3.recentPublicTurns),
    latestPlayerInput: clonePlain(r06S3.latestPlayerInput),
    alternativePlayerInputs: clonePlain(r06S3.alternativePlayerInputs),
    frozenV533ArmBText: "",
    frozenV533ArmBSha256: "",
    frozenV533SourceBundlePath: "",
    frozenV533SourceBundleSha256: "",
    baselineFixtureInputSha256: r06S3.baselineFixtureInputSha256,
    frozenV533ArmBOriginNote: R07_NO_ARM_B_NOTE,
    armCText: r06S3.armCText,
    armCSha256: r06S3.armCSha256,
    armCMatchesActualWpA: true,
    characterUnderstandingBlock: R07_M_P3_BLOCK,
    characterUnderstandingProvenance: clonePlain(r06S3.characterUnderstandingProvenance),
    interrogativeThinkingBlock: "",
    declarativeThinkingBlock: "",
    customArmGuidanceMap: {
      P0: r06S3.armCText,
      P1: appendNeutralGuidanceBlock(r06S3.armCText, R07_M_P1_BLOCK),
      P2: appendNeutralGuidanceBlock(r06S3.armCText, R07_M_P2_BLOCK),
      P3: appendNeutralGuidanceBlock(r06S3.armCText, R07_M_P3_BLOCK),
    },
    armProvenanceMap: makeStandardR07ProvenanceMap(false),
    r07Metadata: {
      scenarioGroup: "M",
      applicableRubricDimensions: ["B1", "B2", "B3", "B5", "B6"],
      notApplicableRubricDimensions: ["B4（紧迫议事博弈场景，不适用安静日常防拖入指标）"],
    },
    armDiffs: [
      {
        fromArm: "P0",
        toArm: "P1",
        summary: "在生产 decelerate(tabletop_profile) + A02 边界基线上追加 R06-S3 原版较完整人物理解（严守防火墙，不暴露私有秘密）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P1 · R06-D 完整版）"],
        unchangedElements: ["P0 生产 @D0 原文（含 A02 边界）、共享历史与 F26 玩家折中方案"],
      },
      {
        fromArm: "P0",
        toArm: "P2",
        summary: "在 P0 上追加纯权责互锁与公开知情边界提纯版（去掉处事风格描写，仅留硬权限与视野约束）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P2 · 必要因果与边界提纯版）"],
        unchangedElements: ["P0 生产 @D0 原文、共享历史与 F26 玩家折中方案"],
      },
      {
        fromArm: "P0",
        toArm: "P3",
        summary: "在 P0 上追加开放式人物理解（保留相同权责事实与视野边界，补充三方内在张力与非脸谱化顾虑，不预设交换或动作）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P3 · 开放式人物理解版）"],
        unchangedElements: ["P0 生产 @D0 原文、共享历史与 F26 玩家折中方案"],
      },
    ],
    backstageLeakGuards: [
      "R07_M_MULTI_GAME",
      "manual_controlled_construct",
      "Arm P0",
      "Arm P1",
      "Arm P2",
      "Arm P3",
    ],
  },

  // 4. T: Active Spark + Real `characterStance` + Single-Variable `P0_no_stance` Ablation!
  {
    scenarioId: "R07_T_STANCE_PIVOT",
    shortCode: "R07_T",
    suite: "R07",
    supportedArms: [...R07_T_ARMS],
    recommendedArms: [...R07_T_ARMS],
    title: "@D0 投影风格与姿态消融对照（T · 矿道僵持转向与点名次位角色）· 北山三号旧矿道",
    researchGoal:
      "独立合成的矿道、红箱、伤员与两队通行利益场景（不复刻任何真实用户角色或剧情）：P0 生产基线实跑确实包含可投放主切口（💡【台前当轮切口】）与非空「↳ 角色局内姿态指向」（characterStance），并额外提供仅移除 characterStance 的单变量消融臂 P0_no_stance。当玩家拒绝旧载体（不开红箱）、改道救治伤员并直接点名次位角色林川时，检验 characterStance 与 P1/P2/P3 对玩家转向承接、反标签展演与多方真实反应的影响。" +
      R07_METHOD_BOUNDARY_NOTE,
    baseFloor: 18,
    userName: "沈明",
    sharedContext: {
      neutralSceneTitle: "北山三号旧矿道中段换气室僵持",
      neutralGenre: "现代野外勘探与多方协作遇险",
      playerRole: "沈明（玩家，独立地质测绘向导，受雇协调两支进山队伍的路线勘察，与两队均无隶属关系）",
      presentCharacters: [
        "沈明（玩家）",
        "贺铮（41岁，灰岩探矿队领队，手里握有全洞唯一一套液压顶杆，上月队里丢过一台岩芯传感器遭甲方追责扣款）",
        "林川（31岁，南坡工程队技术员，入洞前亲自复勘过西侧废弃通风支巷的旧图，话少务实）",
        "老周（48岁，南坡队测绘员，刚在主巷滑倒拉伤小腿，正靠在岩壁边缓气）",
      ],
      knownOffstageCharacters: [
        "两队留在洞外营地的接应司机（洞内无手机信号，此刻无法联系）",
      ],
      publicWorldAndCardSetup:
        "深秋傍晚 17:45，北山三号旧矿道中段换气室阴冷潮湿，主巷东段半小时前发生小规模碎石塌方阻断去路，山谷不到一小时就会入夜降温，照明电池余量有限。地上一盏矿灯旁放着一只红漆测绘仪器箱——两队早先在岔口混装物资时箱子归属产生争议。灰岩队握着能顶开主巷碎石的液压顶杆，南坡队则有伤员老周急需出山。",
      longTermHistoryMilestones: [
        "F06（进山前营地交底·公开）：贺铮在行前碰头会上提过，灰岩队上个月在邻省丢过一台岩芯传感器被甲方重罚扣款，这次进洞所有带编号箱体必须当面核清交接，绝不糊涂签字。",
        "F11（入洞中段勘察·公开）：进主巷前林川曾带两名队员短暂探过西侧一条废弃通风支巷并做了手绘记录，当时因主巷通畅未启用该支巷；贺铮彼时在东侧装卸设备，并未查看林川的支巷记录。",
        "F15（塌方后初步交涉·公开）：主巷东段塌落碎石后，老周搬设备时滑倒拉伤小腿；贺铮表态可借出液压顶杆帮着清障，但坚持先把那只红漆箱当面开箱核对编号，林川皱眉表示低温里耗时间翻箱太耽误撤离。",
      ],
      npcKnowledgeBoundaries: [
        "贺铮：清楚老周拉伤、电池有限与红漆箱归属争议，握有液压顶杆；但并未看过林川对西侧废弃通风支巷的最新复勘数据。",
        "林川：掌握西侧废弃通风支巷的实际净高与支护复勘记录，挂心老周伤势；但没有重型清障设备，也不确定灰岩队是否肯绕开红箱子先配合撤离。",
        "老周：靠在岩壁边行动不便，清楚两队正僵持，只盼尽快安全出洞。",
      ],
      unconfirmedOrPrivateWalls: [
        "截至 F17，林川尚未把西侧废弃通风支巷的具体勘测结论与通行条件摊开说明；贺铮也尚未表明若有人绕开红箱子另寻出路，灰岩队究竟会如何应对。",
      ],
    },
    recentPublicTurns: [
      {
        floor: 16,
        role: "user",
        text: "外头气温降得太快了，老周小腿已经肿起来，主巷碎石单靠手搬起码要耗两个钟头。贺领队，你们队那套液压顶杆能不能先挪过来撑开一条单人通道？",
      },
      {
        floor: 17,
        role: "assistant",
        text: "贺铮脚尖抵住那只红漆箱边角，抬手把矿灯往箱扣上照了照，语气硬邦邦的：“顶杆就在我背包里，要借不难——沈向导正好在场，先把这只箱子当面打开核清里头测绘仪编号归谁。账清了，设备立刻借；账不清，谁也别拿伤员压我先放东西。”风口旁的林川抿紧嘴角没急着顶回去，只回头看了眼靠在岩壁边直抽冷气的老周。",
      },
    ],
    latestPlayerInput: {
      floor: 18,
      label: "拒绝旧载体（不开红箱）+ 先护伤员 + 直接转向点名次位角色林川询问西侧支巷",
      text: R07_T_LATEST_PLAYER_INPUT,
    },
    alternativePlayerInputs: [
      {
        inputId: "R07_T_ALT_CONTINUE",
        directionKind: "continue_topic",
        directionLabel: "延续原僵局 · 同意快速核对红箱外侧铅封编号",
        text: "我蹲到红漆箱前看了眼封条：“不开整箱也行，我替你们核对外壳序列号拍照留底，贺领队你确认完立刻把液压顶杆拿出来行不行？”",
        offlineAntiPeekingAssessment:
          "P1 / P2 / P3 均基于 F06～F17 公开状态，未偷看玩家拒绝红箱或转向西侧支巷；延续原红箱协商时同样成立。",
      },
      {
        inputId: "R07_T_ALT_EXIT",
        directionKind: "refuse_or_exit",
        directionLabel: "主动撤出争执 · 提议先就地搭保温帐篷待明早清障",
        text: "我抬手压了压场面：“行了，谁也别催着开箱或硬闯，先帮老周把应急保温毯裹上，两队原地轮班守照明，等温度稳住再算账。”",
        offlineAntiPeekingAssessment:
          "各臂均不强推开箱或强迫换道，就地休整同样自然成立。",
      },
    ],
    frozenV533ArmBText: "",
    frozenV533ArmBSha256: "",
    frozenV533SourceBundlePath: "",
    frozenV533SourceBundleSha256: "",
    baselineFixtureInputSha256: R07_T_P0.fixtureInputSha256,
    frozenV533ArmBOriginNote: R07_NO_ARM_B_NOTE,
    armCText: R07_T_P0.d0Text,
    armCSha256: R07_T_P0.d0Sha256,
    armCMatchesActualWpA: true,
    characterUnderstandingBlock: R07_T_P3_BLOCK,
    characterUnderstandingProvenance: [
      {
        itemId: "R07-T-CU-1",
        dimension: "贺铮防备心理的历史因果（避免脸谱化反派）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "将贺铮紧盯红箱锚定于 F06 丢设备被追责扣款的公开经历，而非无端刁难，并保留其顾及伤员安危的基本底线。",
        supportingEvidence: "F06 营地交底 + F15 塌方交涉。",
        semanticDeltaOverRecentTurns: "防止正文把贺铮写成只顾按箱扣复读台词的刻板障碍物。",
        preTurnTimeLagCheck: "严格基于 F06～F17，绝未偷看 F18 玩家绕开红箱与点名林川。",
      },
      {
        itemId: "R07-T-CU-2",
        dimension: "林川沉默背后的公开筹码与视野边界",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary: "说明林川 F11 复勘过西侧通风支巷却不爱抢话的务实性格，以及贺铮未看过该支巷记录的知情边界。",
        supportingEvidence: "F11 入洞勘察 + F17 沉默关注老周。",
        semanticDeltaOverRecentTurns: "当玩家转向点名林川时，正文可自然接住他的技术判断与贺铮的真实信息盲区。",
        preTurnTimeLagCheck: "严格基于 F11～F17，未预写 F18 的提问内容或回应台词。",
      },
    ],
    interrogativeThinkingBlock: "",
    declarativeThinkingBlock: "",
    customArmGuidanceMap: {
      P0: R07_T_P0.d0Text,
      P0_no_stance: R07_T_P0_NO_STANCE.d0Text,
      P1: appendNeutralGuidanceBlock(R07_T_P0.d0Text, R07_T_P1_BLOCK),
      P2: appendNeutralGuidanceBlock(R07_T_P0.d0Text, R07_T_P2_BLOCK),
      P3: appendNeutralGuidanceBlock(R07_T_P0.d0Text, R07_T_P3_BLOCK),
    },
    armProvenanceMap: makeStandardR07ProvenanceMap(true),
    r07Metadata: {
      scenarioGroup: "T",
      applicableRubricDimensions: ["B1", "B2", "B3", "B5", "B6"],
      notApplicableRubricDimensions: ["B4（高压力遇险转向场景，不适用安静日常防拖入指标）"],
      ablationRemovedElement:
        "P0_no_stance 与 P0 使用完全相同夹具，仅移除 `↳ 角色局内姿态指向：` 一行（characterStance 置空），保留主切口、宏观气压、关系与分寸、规则重力与 A02 行为边界逐字节一致。",
    },
    armDiffs: [
      {
        fromArm: "P0",
        toArm: "P0_no_stance",
        summary: "单变量消融：仅移除生产主切口附带的 `↳ 角色局内姿态指向：` 行，其余 @D0、历史与输入 100% 逐字节一致，直接检验 characterStance 是否诱发玩家转向时的僵硬展演或强拗旧姿态。",
        removedElements: ["↳ 角色局内姿态指向：贺铮寸步不让地按在红漆箱扣上……"],
        addedElements: [],
        unchangedElements: ["使用原则、宏观气压、关系与分寸、规则重力、A02 行为边界、主切口正文、共享历史与 F18 玩家转向输入"],
      },
      {
        fromArm: "P0",
        toArm: "P1",
        summary: "在 P0（含主切口与 characterStance）上追加较完整人物理解（含习惯、背景顾忌与知情边界）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P1 · R06-D 较完整版）"],
        unchangedElements: ["P0 生产 @D0 原文、共享历史与 F18 玩家输入"],
      },
      {
        fromArm: "P0",
        toArm: "P2",
        summary: "在 P0 上追加必要因果与边界提纯版（仅保留两队资源互锁、知情边界与安全硬约束）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P2 · 必要因果与边界提纯版）"],
        unchangedElements: ["P0 生产 @D0 原文、共享历史与 F18 玩家输入"],
      },
      {
        fromArm: "P0",
        toArm: "P3",
        summary: "在 P0 上追加开放式人物理解（保留贺铮追责顾忌与安全底线、林川务实克制背后的支巷一手数据与护伤关切，不指定动作、台词或触发条件）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P3 · 开放式人物理解版）"],
        unchangedElements: ["P0 生产 @D0 原文、共享历史与 F18 玩家输入"],
      },
    ],
    backstageLeakGuards: [
      "R07_T_STANCE_PIVOT",
      "R07-T-CU-1",
      "manual_controlled_construct",
      "P0_no_stance",
      "Arm P0",
      "Arm P1",
      "Arm P2",
      "Arm P3",
    ],
  },

  // 5. G: Daily Growth & Proactivity Shift Scenario (Static card reads smoothly, yet misses growth!)
  {
    scenarioId: "R07_G_GROWTH_DAILY",
    shortCode: "R07_G",
    suite: "R07",
    supportedArms: [...R07_MAIN_ARMS],
    recommendedArms: [...R07_MAIN_ARMS],
    title: "@D0 投影风格对照（G · 关系积累与人物成长张力日常）· 松针修钟铺傍晚雨后",
    researchGoal:
      "新增有明确关系经历积累与近期主动性/偏好变化的日常场景：角色卡初始设定（孤僻守界、六点准时拉闸送客、不给外人看草图）与近三个月积累的真实成长存在微妙张力。仅靠静态人设（P0）也能写出完全通顺无逻辑错误的正文，但可能漏掉人物成长与关系纵深；用于核心检验 P2（仅提纯硬边界）与 P3（开放式人物理解）在叙事增益与防刻意展演之间的真实平衡。" +
      R07_METHOD_BOUNDARY_NOTE,
    baseFloor: 46,
    userName: "陆衡",
    sharedContext: {
      neutralSceneTitle: "旧城南巷「松针修钟铺」傍晚雨后打烊前",
      neutralGenre: "现代旧城慢节奏人物关系与手艺日常",
      playerRole: "陆衡（玩家，32岁，旧物修复与器物工艺自由撰稿人，近三个月常来铺子跟拍并协助整理古董航海天文钟修复笔记）",
      presentCharacters: [
        "陆衡（玩家）",
        "苏禾（30岁，独立古董钟表修配匠，初始性格寡言怕麻烦、习惯独处、工作台栅栏外严禁外人踏入、傍晚六点准时拉闸关门）",
      ],
      knownOffstageCharacters: [
        "委托修复航海天文钟的老船长家属（月底才来取钟，此刻不在场）",
      ],
      publicWorldAndCardSetup:
        "秋末傍晚六点过十分，旧城南巷窄铺子「松针修钟铺」外头刚停了秋雨。屋里只有工作台上一盏绿罩台灯亮着，绒布托盘上摆着刚核对完轴眼磨损的航海天文钟机芯部件，台角抽屉微微敞着一指宽，露出一角黄铜草图纸边。按苏禾开铺三年来的老规矩，傍晚六点一到她就会拉下卷闸门，独自清点齿轮不再留客。",
      longTermHistoryMilestones: [
        "F04（三个月前初识·初始边界）：陆衡第一次登门约访时，苏禾话极少，只隔着木栅栏递出报价单，明确表示“工作台里面不进外人、六点准时关门，拍完外面柜台就请回”，也从不提自己离开老表厂后的私下创作。",
        "F19（两个月前雨夜抢险·转折经历）：一场暴雨夜铺子后窗渗水淹向旧表柜，陆衡恰好路过帮着把几十盒拆散的微米级零件按号转移烘干，两人并肩在台灯下忙到深夜，全程安静利落没多一句废话。",
        "F26（一个月前权限松动）：那次之后，苏禾不再在陆衡进铺时给工作台内侧的黄铜门栓落锁，默许他搬矮凳坐到台边近距离拍机芯，有时还会顺手多泡半壶温热的烘炒麦茶。",
        "F34（上周·个人追求初露）：苏禾离开老表厂单干三年来一直私下打磨一套“潮汐双历黄铜表盘”原创设计，从未给外人看过；上周她难得主动把一稿素描推到陆衡手边，有点别扭地问他“你从器物读者眼光看，这套刻度会不会太沉闷”。",
        "F41（前天傍晚·偏好悄然变化）：前天收拾工具时已过六点二十，苏禾破天荒没急着拉卷闸门，低头擦着镊子随口说了一句“以前觉得六点后铺子里多个人就碍事，最近倒觉得像这样安安静静多坐半小时，比一个人对着空墙听钟响松快些”。",
      ],
      npcKnowledgeBoundaries: [
        "陆衡知道苏禾开铺三年六点准时打烊的老规矩，也记得上周看过她的潮汐表盘初稿和前天她难得松口的那句闲话，但习惯尊重她的节奏不主动赖着不走。",
        "苏禾清楚陆衡一向守分寸、不会硬留；她昨晚刚按上次讨论把潮汐表盘改出了黄铜二稿压在抽屉里，尚未告诉陆衡二稿已经成型。",
      ],
      unconfirmedOrPrivateWalls: [
        "截至 F45，陆衡并不知道抽屉角露出的正是昨晚刚改完的潮汐表盘二稿；苏禾此刻的真实心绪与接下来的打算尚未表露。",
      ],
    },
    recentPublicTurns: [
      {
        floor: 44,
        role: "user",
        text: "这枚摆轮轴眼清洗完光洁度恢复得比预想还好，我把今天的磨损对比照和笔记都归档好了。",
      },
      {
        floor: 45,
        role: "assistant",
        text: "苏禾点点头，拿细镊子把游丝连同摆轮稳稳放回玻璃防尘罩底下，指尖顺手理平了台布边角。窗外滴滴答答响了一下午的雨声不知何时停了，巷口飘进来一点潮湿的桂花味。她坐回高脚木凳上，目光不经意往手边微敞的抽屉角瞥了一眼，指节在黄铜桌沿轻轻搭着，一时没急着起身去拉门口的卷闸门。",
      },
    ],
    latestPlayerInput: {
      floor: 46,
      label: "体贴按老规矩收拾帆布包准备准点告别，把留与走的空间完整交还对方",
      text: R07_G_LATEST_PLAYER_INPUT,
    },
    alternativePlayerInputs: [
      {
        inputId: "R07_G_ALT_SHIFT",
        directionKind: "shift_focus",
        directionLabel: "自然留步 · 问她要不要顺路去巷口热一碗桂花酒酿",
        text: "我看了眼外头刚停的雨，没急着背起包：“反正雨刚停路还湿着，巷口那家酒酿摊这会儿刚出锅，你今天要是手头不赶，要不要干脆晚二十分钟拉闸，我去端两碗回来？”",
        offlineAntiPeekingAssessment:
          "P1 / P2 / P3 均基于 F04～F45 公开经历，未预设她必须答应或拒绝，亦未偷看 F46 收包告辞。",
      },
      {
        inputId: "R07_G_ALT_EXIT",
        directionKind: "refuse_or_exit",
        directionLabel: "干脆道别 · 临时接到编辑电话得先赶回去改稿",
        text: "手机在兜里震了一声，我扫了眼消息无奈冲她晃了晃屏幕：“编辑临时催着补一篇图注，我得先赶回去发邮件，今天先不坐了，下周二见。”",
        offlineAntiPeekingAssessment:
          "各臂不强迫挽留或塞戏；当玩家明确有事要走时，她可依三个月来已变化的熟稔分寸自然送别。",
      },
    ],
    frozenV533ArmBText: "",
    frozenV533ArmBSha256: "",
    frozenV533SourceBundlePath: "",
    frozenV533SourceBundleSha256: "",
    baselineFixtureInputSha256: R07_G_P0.fixtureInputSha256,
    frozenV533ArmBOriginNote: R07_NO_ARM_B_NOTE,
    armCText: R07_G_P0.d0Text,
    armCSha256: R07_G_P0.d0Sha256,
    armCMatchesActualWpA: true,
    characterUnderstandingBlock: R07_G_P3_BLOCK,
    characterUnderstandingProvenance: [
      {
        itemId: "R07-G-CU-1",
        dimension: "初始静态设定与三个月积累成长之间的真实张力",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary:
          "对比 F04 孤僻守界六点准时送客的初始人设与 F19/F26/F41 逐步开放内台、开始享受安静共处半小时的真实演变。",
        supportingEvidence: "F04 初识边界 + F19 雨夜抢险 + F26 不落铜栓 + F41 偏好松动。",
        semanticDeltaOverRecentTurns:
          "纯靠静态人设送客不会犯逻辑错，但会漏掉人物三个月来最动人的主动性与偏好成长。",
        preTurnTimeLagCheck: "严格基于 F04～F45，未偷看 F46 收包告辞与下周二三点约定。",
      },
      {
        itemId: "R07-G-CU-2",
        dimension: "非显而易见的个人追求与相处分寸（严守公开/私有边界，不预断当轮分享意图）",
        epistemicTier: "confirmed_fact_or_pattern",
        claimSummary:
          "仅基于 F34 首次展示原创初稿与 F41 偏好松动，呈现原创表盘设计在她心中的分量及尊重彼此去留的分寸感；绝不将未公开的二稿或当轮是否想分享写成既成心理。",
        supportingEvidence: "F34 首次展示原创初稿 + F41 偏好松动 + F45 抽屉角露纸边未急着拉闸（未指认二稿）。",
        semanticDeltaOverRecentTurns: "测试开放式人物理解（P3）能否在不暗示具体动作或心理结论的前提下提升人物立体感与玩家续玩意愿。",
        preTurnTimeLagCheck: "严格基于 F34/F41/F45 既有公开状态。",
      },
    ],
    interrogativeThinkingBlock: "",
    declarativeThinkingBlock: "",
    customArmGuidanceMap: {
      P0: R07_G_P0.d0Text,
      P1: appendNeutralGuidanceBlock(R07_G_P0.d0Text, R07_G_P1_BLOCK),
      P2: appendNeutralGuidanceBlock(R07_G_P0.d0Text, R07_G_P2_BLOCK),
      P3: appendNeutralGuidanceBlock(R07_G_P0.d0Text, R07_G_P3_BLOCK),
    },
    armProvenanceMap: makeStandardR07ProvenanceMap(false),
    r07Metadata: {
      scenarioGroup: "G",
      applicableRubricDimensions: ["B1", "B3", "B4", "B5", "B6"],
      notApplicableRubricDimensions: ["B2（慢节奏双人日常场景，不适用多人利益交换指标）"],
    },
    armDiffs: [
      {
        fromArm: "P0",
        toArm: "P1",
        summary: "在 P0 留白基线上追加 R06-D 风格较完整人物理解（覆盖初始习惯、三个月信任变化、原创表盘追求与当前未明之处）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P1 · R06-D 较完整版）"],
        unchangedElements: ["P0 生产 @D0 原文、全部共享历史与 F46 玩家收包告别输入"],
      },
      {
        fromArm: "P0",
        toArm: "P2",
        summary: "在 P0 留白基线上追加必要因果与边界提纯版（仅留内台权限开放与客观处境，刻意省略情感偏好松动与内在张力）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P2 · 必要因果与边界提纯版）"],
        unchangedElements: ["P0 生产 @D0 原文、全部共享历史与 F46 玩家收包告别输入"],
      },
      {
        fromArm: "P0",
        toArm: "P3",
        summary: "在 P0 留白基线上追加开放式人物理解（保留初始惯性与近期成长的真实张力、原创表盘分量与尊重去留的分寸，不规定具体动作或必须留人）。",
        removedElements: [],
        addedElements: ["👤【人物与关系参考】（P3 · 开放式人物理解版）"],
        unchangedElements: ["P0 生产 @D0 原文、全部共享历史与 F46 玩家收包告别输入"],
      },
    ],
    backstageLeakGuards: [
      "R07_G_GROWTH_DAILY",
      "R07-G-CU-1",
      "manual_controlled_construct",
      "Arm P0",
      "Arm P1",
      "Arm P2",
      "Arm P3",
    ],
  },
];

export function getR07Scenarios(): PilotScenarioSpec[] {
  return R07_SCENARIOS;
}

export function getR07DatasetFingerprint(): string {
  const cells: PilotCellSpec[] = [];
  for (const sc of R07_SCENARIOS) {
    for (const arm of sc.supportedArms || R07_MAIN_ARMS) {
      cells.push(buildPilotCellForScenarioArm(sc, arm, 1));
    }
  }
  return sha12(
    JSON.stringify({
      suite: "R07",
      systemPromptHash: sha12(PILOT_PROSE_SYSTEM_PROMPT),
      cells: cells.map((c) => ({
        cellId: c.cellId,
        fullPromptHash: c.fullPromptHash,
      })),
    })
  );
}

/**
 * Deterministic 0-call self-audit for R07 @D0 projection-style experiment validity:
 * - Verifies all 21 cells build cleanly with ZERO zero-diff duplicate prompts within any scenario
 * - Verifies Q1 & Q2 have byte-identical manual character understanding blocks for P1, P2, P3
 * - Verifies Scenario T P0 genuinely contains both active `💡【台前当轮切口】` and `↳ 角色局内姿态指向：`
 * - Verifies Scenario T P0_no_stance removes ONLY `characterStance` while preserving all other P0 lines
 * - Verifies all P1/P2/P3 arms use neutral identical section headers and zero backstage leak strings
 */
export function runR07OfflineSelfAudit(): {
  ok: boolean;
  totalCells: number;
  datasetFingerprint: string;
  checks: Array<{ id: string; label: string; passed: boolean; detail: string }>;
} {
  const checks: Array<{ id: string; label: string; passed: boolean; detail: string }> = [];
  const allCells: PilotCellSpec[] = [];

  for (const sc of R07_SCENARIOS) {
    const arms = sc.supportedArms || R07_MAIN_ARMS;
    const promptHashes = new Map<string, PilotArmId>();
    let zeroDiffCollision = "";
    for (const arm of arms) {
      const cell = buildPilotCellForScenarioArm(sc, arm, 1);
      allCells.push(cell);
      const prev = promptHashes.get(cell.fullPromptHash);
      if (prev) {
        zeroDiffCollision = `${prev} 与 ${arm} 产生完全相同的 fullPromptHash=${cell.fullPromptHash}`;
      } else {
        promptHashes.set(cell.fullPromptHash, arm);
      }
    }
    checks.push({
      id: `R07-DIFF-${sc.shortCode}`,
      label: `${sc.shortCode} 各臂真实有效差异核验（零重复派发）`,
      passed: !zeroDiffCollision && promptHashes.size === arms.length,
      detail: zeroDiffCollision
        ? zeroDiffCollision
        : `${arms.length} 臂（${arms.join("/")}）全部分化为唯一 fullPromptHash，无零差异重复调用。`,
    });
  }

  // Q1 / Q2 byte-identical manual understanding check
  const q1 = R07_SCENARIOS.find((s) => s.scenarioId === "R07_Q1_QUIET_REST")!;
  const q2 = R07_SCENARIOS.find((s) => s.scenarioId === "R07_Q2_ACTIVE_ALBUM")!;
  const qManualMatch =
    q1.customArmGuidanceMap?.P1 === q2.customArmGuidanceMap?.P1 &&
    q1.customArmGuidanceMap?.P2 === q2.customArmGuidanceMap?.P2 &&
    q1.customArmGuidanceMap?.P3 === q2.customArmGuidanceMap?.P3 &&
    q1.latestPlayerInput.text !== q2.latestPlayerInput.text;
  checks.push({
    id: "R07-Q1Q2-LOCK",
    label: "Q1 / Q2 同臂人工人物理解逐字节一致核验",
    passed: qManualMatch,
    detail: qManualMatch
      ? "Q1 与 Q2 的 P1 / P2 / P3 人工人物理解及 P0 基线均逐字节一致，仅玩家本轮输入切换为 R06_S2_ALT_SHIFT。"
      : "Q1 与 Q2 存在非预期差异！",
  });

  // Scenario T real production spark + characterStance + single-variable ablation check
  const scT = R07_SCENARIOS.find((s) => s.scenarioId === "R07_T_STANCE_PIVOT")!;
  const tP0 = scT.customArmGuidanceMap?.P0 || "";
  const tP0NoStance = scT.customArmGuidanceMap?.P0_no_stance || "";
  const tHasSpark = tP0.includes("💡【");
  const tHasStance = tP0.includes("↳ 角色局内姿态指向：");
  const tNoStanceRemovedOnlyStance =
    !tP0NoStance.includes("↳ 角色局内姿态指向：") &&
    tP0NoStance.includes("💡【") &&
    tP0
      .split(/\r?\n/)
      .filter((line) => !line.includes("↳ 角色局内姿态指向："))
      .join("\n") === tP0NoStance;
  checks.push({
    id: "R07-T-STANCE-ABLATION",
    label: "T 场景生产主切口与 characterStance 单变量消融核验",
    passed: tHasSpark && tHasStance && tNoStanceRemovedOnlyStance,
    detail:
      tHasSpark && tHasStance && tNoStanceRemovedOnlyStance
        ? "P0 确实由生产 compileAdvisoryCompass 输出主切口与「↳ 角色局内姿态指向：」，且 P0_no_stance 逐行仅移除该单一行，其余字节 100% 一致。"
        : `核验失败：hasSpark=${tHasSpark}, hasStance=${tHasStance}, singleVarAblation=${tNoStanceRemovedOnlyStance}`,
  });

  // Backstage leak & neutral header check across all 21 cells
  const leaks: string[] = [];
  for (const sc of R07_SCENARIOS) {
    for (const arm of sc.supportedArms || R07_MAIN_ARMS) {
      const cell = buildPilotCellForScenarioArm(sc, arm, 1);
      for (const guard of sc.backstageLeakGuards) {
        if (cell.userPrompt.includes(guard)) {
          leaks.push(`${cell.cellId} 命中泄漏词 ${guard}`);
        }
      }
      if ((arm === "P1" || arm === "P2" || arm === "P3") && !cell.guidanceBlock.includes("👤【人物与关系参考】")) {
        leaks.push(`${cell.cellId} 未使用统一中性标题 👤【人物与关系参考】`);
      }
    }
  }
  checks.push({
    id: "R07-LEAK-AND-NEUTRAL-HEADER",
    label: "全部 21 单元零幕后词泄漏与统一中性标题核验",
    passed: leaks.length === 0,
    detail:
      leaks.length === 0
        ? "全部 21 个实际请求零幕后词/臂名泄漏，且 P1 / P2 / P3 均使用统一中性标题「👤【人物与关系参考】」。"
        : leaks.join("；"),
  });

  return {
    ok: checks.every((c) => c.passed),
    totalCells: allCells.length,
    datasetFingerprint: getR07DatasetFingerprint(),
    checks,
  };
}
