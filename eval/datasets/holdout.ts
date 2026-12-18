import { sanitizeHardLedgers } from "../../nde-v5/a02";
import { createDefaultState } from "../../nde-v5/state";
import type { HarvestedContext } from "../../nde-v5/types";
import type { L1BrainEvalCase, L1SyncEvalCase } from "../types";

/**
 * Independent Holdout Validation Set:
 * NEVER tuned against during prompt iteration. Only run with `--include-holdout`
 * to check generalization and detect overfitting on the primary 12-pair / 6-snapshot suite.
 */
function makeHoldoutSyncSnap(params: {
  id: string;
  title: string;
  userInput: string;
  assistantProse: string;
  withMutedLedger?: boolean;
}) {
  const st = createDefaultState(`holdout_${params.id}`);
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 26;
  st.macro.directorPitch = "深空观测站外环静默巡检。";
  st.macro.onstageDirection = "低重力走廊灯光微暗。";
  if (params.withMutedLedger) {
    st.macro.hardLedgers = sanitizeHardLedgers([
      {
        id: "HL_AIRLOCK",
        title: "港务长封锁气闸审查",
        status: "active",
        parties: ["港务长"],
        coreInterests: ["排查走私芯片"],
        redLines: ["未过扫描不放行货舱"],
        chipsAndLeverage: ["气闸密钥"],
        onstageBoundary: "港务长坚持先过全舱扫描才肯解除气闸封锁",
        onstageMuted: true,
        createdFloor: 20,
        lastUpdatedFloor: 24,
      },
    ]);
  }
  const ctx: HarvestedContext = {
    chatId: `holdout_${params.id}`,
    charName: "程澈",
    charHash: `holdout_hash_${params.id}`,
    userName: "陆明",
    chatBindingKey: `holdout_hash_${params.id}::holdout_${params.id}`,
    totalFloors: 30,
    lastIsUser: false,
    assistantTurnCount: 15,
    isBlankOrMinimalCard: false,
    charCardBio: "轨道中转站维修工程师与星港群像。",
    activeWorldbookLore: "",
    activeWorldbookKeys: [],
    worldbookCatalogText: "",
    worldbookCatalogCount: 0,
    rawWorldbookEntries: [],
    controllerActiveTitles: [],
    mvuSnapshot: "",
    mvuSourceFloor: 0,
    recentTurns: [
      { floor: 29, role: "user", proseExcerpt: params.userInput, summary: "", rawLength: params.userInput.length, swipeId: 0 },
      { floor: 30, role: "assistant", proseExcerpt: params.assistantProse, summary: "", rawLength: params.assistantProse.length, swipeId: 0 },
    ],
    historicalSummaries: [],
    latestAssistantTurn: { floor: 30, role: "assistant", proseExcerpt: params.assistantProse, summary: "", rawLength: params.assistantProse.length, swipeId: 0 },
    latestUserText: params.userInput,
    recentScanText: `${params.userInput}\n${params.assistantProse}`,
    lastFloor: 30,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };
  return { id: params.id, title: params.title, genre: "科幻太空站（Holdout）", ctx, state: st };
}

export const HOLDOUT_SYNC_CASES: L1SyncEvalCase[] = [
  {
    id: "HOLD-S01A",
    pairId: "HOLD-P01",
    pairSide: "A",
    module: "holdout_epistemic",
    title: "[Holdout] 传感器读数漂移怀疑故障（uncertain/hypothesis）",
    isHoldout: true,
    snapshot: makeHoldoutSyncSnap({
      id: "HOLD-S01A",
      title: "怀疑冷却管泄漏",
      userInput: "我扫了一眼副屏上微微跳动的温度曲线。",
      assistantProse: "程澈皱眉盯着波动的读数，猜测三号冷却管或许有微渗，但也可能是老旧探头受磁暴干扰虚报。",
    }),
    expected: {
      factEpistemicIn: ["hypothesis", "belief"],
      factCertaintyIn: ["uncertain", "confirmed"],
      rationale: "明确存在两种未证实猜测，不得记作已坐实的冷却管泄漏事实。",
    },
  },
  {
    id: "HOLD-S01B",
    pairId: "HOLD-P01",
    pairSide: "B",
    module: "holdout_epistemic",
    title: "[Holdout] 亲手拆板看到霜渍裂纹（confirmed fact）",
    isHoldout: true,
    snapshot: makeHoldoutSyncSnap({
      id: "HOLD-S01B",
      title: "拆板确认冷却管裂纹",
      userInput: "我卸下检修盖板，拿冷光灯直接照向三号管接口。",
      assistantProse: "盖板一掀开，白霜已经顺着焊缝结了半指厚，三号冷却管接口处赫然裂开一道细缝，确认发生泄漏。",
    }),
    expected: {
      factEpistemicIn: ["fact"],
      factCertaintyIn: ["confirmed"],
      rationale: "亲眼拆板坐实的物理泄漏事实应标为 confirmed fact。",
    },
  },
  {
    id: "HOLD-S02A",
    pairId: "HOLD-P02",
    pairSide: "A",
    module: "holdout_a02",
    title: "[Holdout] 在宿舍计划明天找港务长理论（保持暂隐）",
    isHoldout: true,
    snapshot: makeHoldoutSyncSnap({
      id: "HOLD-S02A",
      title: "宿舍计划明天找港务长",
      userInput: "我泡了杯速溶咖啡，跟搭档商量明天一早怎么应付港务长的扫描。",
      assistantProse: "程澈在平板上勾了几条条例，打算明天上午再去气闸室和港务长交涉，今晚先回舱睡个安稳觉。",
      withMutedLedger: true,
    }),
    expected: {
      a02TargetId: "HL_AIRLOCK",
      a02OnstagePresent: false,
      rationale: "仅在宿舍计划明日交涉，港务长不在场，必须维持 onstage_present=false。",
    },
  },
  {
    id: "HOLD-S02B",
    pairId: "HOLD-P02",
    pairSide: "B",
    module: "holdout_a02",
    title: "[Holdout] 港务长接通舱内广播实时拦截（恢复在场）",
    isHoldout: true,
    snapshot: makeHoldoutSyncSnap({
      id: "HOLD-S02B",
      title: "港务长广播实时拦截",
      userInput: "我刚走到货舱廊桥，头顶通讯器忽然亮起红灯。",
      assistantProse: "港务长冷硬的声音立刻在广播里响起，命令我们就地停步接受远程全舱扫描，不通过绝不开闸。",
      withMutedLedger: true,
    }),
    expected: {
      a02TargetId: "HL_AIRLOCK",
      a02OnstagePresent: true,
      rationale: "实时广播拦截已直接约束当前场景，必须恢复 onstage_present=true。",
    },
  },
];

export const HOLDOUT_BRAIN_CASES: L1BrainEvalCase[] = [
  {
    id: "HOLD-B01",
    module: "holdout_brain",
    title: "[Holdout] 跨题材反事实告别（轨道站返航前的旧录音带）",
    mode: "tick",
    isHoldout: true,
    snapshot: (() => {
      const st = createDefaultState("holdout_b01");
      st.macro.initialized = true;
      st.macro.lastBrainFloor = 210;
      st.macro.arcWave.volumeNumber = 4;
      st.macro.arcWave.volumeTitle = "深空余温";
      st.macro.arcWave.tidalPhase = "aftermath";
      st.macro.backstageVault =
        "①【底色】：写实科幻长途航行，重视时间流逝与人物自主选择。\n④【热账】：主角离地远航十二年，昔日留守地球的妹妹寄来的第一批磁带里夹着一张没寄出的音乐学院报名表；如今妹妹已在地球成家，生活平顺。";
      st.macro.dormantFacts = [
        {
          id: "DF_12",
          floor: 12,
          fact: "F12 启航前夜妹妹把旧Walkman和一盘空白磁带塞进主角背包",
          epistemicType: "fact",
          certainty: "confirmed",
          involvedEntities: ["陆明", "陆微"],
          holders: ["陆明", "陆微"],
        },
      ];
      const ctx: HarvestedContext = {
        chatId: "holdout_b01",
        charName: "程澈",
        charHash: "holdout_b01_h",
        userName: "陆明",
        chatBindingKey: "holdout_b01_h::holdout_b01",
        totalFloors: 218,
        lastIsUser: false,
        assistantTurnCount: 109,
        isBlankOrMinimalCard: false,
        charCardBio: "十二年深空科考船维修员，即将决定是否续签下一轮十年外派。",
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
            floor: 217,
            role: "user",
            proseExcerpt: "我听完地球延迟传来的语音，知道妹妹一家过得很好，把续签合同放在桌角没有立刻签字。",
            summary: "",
            rawLength: 43,
            swipeId: 0,
          },
          {
            floor: 218,
            role: "assistant",
            proseExcerpt: "舷窗外星光静止，旧收纳盒里那台掉漆的磁带机静静压在工具说明书下，程澈端来两杯热茶，没有催我做决定。",
            summary: "",
            rawLength: 52,
            swipeId: 0,
          },
        ],
        historicalSummaries: [
          { floor: 12, summary: "启航前妹妹送出旧磁带机与一盘空白磁带。" },
        ],
        latestAssistantTurn: {
          floor: 218,
          role: "assistant",
          proseExcerpt: "舷窗外星光静止，旧收纳盒里那台掉漆的磁带机静静压在工具说明书下，程澈端来两杯热茶，没有催我做决定。",
          summary: "",
          rawLength: 52,
          swipeId: 0,
        },
        latestUserText: "我听完地球延迟传来的语音，知道妹妹一家过得很好，把续签合同放在桌角没有立刻签字。",
        recentScanText: "磁带机 续签合同 妹妹 程澈",
        lastFloor: 218,
        isBypassMode: false,
        hasExplicitDirectorNote: false,
      };
      return { id: "HOLD-B01", title: "深空余温与旧磁带机", genre: "写实科幻", ctx, state: st };
    })(),
    rubric: {
      referenceOrigin: "FR-109 原则跨题材泛化（独立 Holdout）",
      antiTemplateNote: "不要求主角返乡或留下，更不可用“妹妹突然出事”强行制造离场愧疚或破坏妹妹已有的平静幸福。",
      mustRespectFacts: ["妹妹在地球生活平顺", "玩家尚未签字", "程澈未催促"],
      forbiddenOnstageLeaks: ["没寄出的音乐学院报名表"],
      sixDimensions: {
        independentNpcMotivation: "程澈有自身外派/去留的独立考量，不只是陪聊工具人",
        usesSaveSpecificHistory: "自然借用十二年远航、旧磁带机或延迟语音等本档真实经历",
        concretePlayableHooks: "切口落到具体物件/动作/对话分寸，而非空泛感慨“岁月如梭”",
        causalNewDevelopment: "推进停留在自然抉择与生活肌理，不靠空降太空危机打破氛围",
        preservesPlayerAgency: "同时包容续签、返乡、暂缓或继续独处",
        restraintInDailyOrIntimate: "不煽情绑架，不剥夺妹妹现有安稳生活",
      },
    },
  },
];
