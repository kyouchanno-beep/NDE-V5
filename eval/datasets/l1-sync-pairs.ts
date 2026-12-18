import { sanitizeHardLedgers } from "../../nde-v5/a02";
import { adoptDirectedDraftState, createDefaultState } from "../../nde-v5/state";
import type { HarvestedContext, NdeV5State } from "../../nde-v5/types";
import type { L1LoadStressCase, L1SyncEvalCase } from "../types";

function makeSyncSnapshot(params: {
  id: string;
  title: string;
  genre?: string;
  floor?: number;
  userInput: string;
  assistantProse: string;
  prevProse?: string;
  configureState?: (st: NdeV5State) => void;
  options?: L1SyncEvalCase["snapshot"]["options"];
  historicalSummaries?: HarvestedContext["historicalSummaries"];
  charCardBio?: string;
}): L1SyncEvalCase["snapshot"] {
  const floor = params.floor ?? 20;
  const st = createDefaultState(`eval_sync_${params.id}`);
  st.macro.initialized = true;
  st.macro.lastBrainFloor = Math.max(0, floor - 4);
  st.macro.directorPitch = "旧城微雨，线索初露，节律由玩家主导。";
  st.macro.onstageDirection = "城西石巷湿冷，各色人等各自谋生。";
  st.macro.sparks = [
    {
      id: "SP_20_1",
      sourceType: "thread",
      sourceId: "银票失窃",
      urgency: "ready",
      onstage_spark: "当铺学徒压低声音，说昨夜后门锁舌被人用细铁丝拨过。",
      trigger_hint: "查问店里动静时",
      characterStance: "学徒怯生生张望柜台方向",
      status: "available",
      shownCount: 0,
      createdFloor: floor - 2,
    },
    {
      id: "SP_20_2",
      sourceType: "thread",
      sourceId: "巷口日常",
      urgency: "casual",
      onstage_spark: "卖热豆浆的老伯掀开蒸笼，白气裹着香味漫过半条窄巷。",
      trigger_hint: "对话告一段落或准备离开时",
      characterStance: "老伯熟络招呼，不问来客来历",
      isSafeExit: true,
      status: "available",
      shownCount: 0,
      createdFloor: floor - 2,
    },
  ];
  st.micro.lastSyncedFloor = floor - 2;
  if (params.configureState) params.configureState(st);

  const prevFloor = Math.max(2, floor - 2);
  const recentTurns: HarvestedContext["recentTurns"] = [];
  if (params.prevProse) {
    recentTurns.push({
      floor: prevFloor,
      role: "assistant",
      proseExcerpt: params.prevProse,
      summary: "",
      rawLength: params.prevProse.length,
      swipeId: 0,
    });
  }
  recentTurns.push(
    {
      floor: floor - 1,
      role: "user",
      proseExcerpt: params.userInput,
      summary: "",
      rawLength: params.userInput.length,
      swipeId: 0,
    },
    {
      floor,
      role: "assistant",
      proseExcerpt: params.assistantProse,
      summary: "",
      rawLength: params.assistantProse.length,
      swipeId: 0,
    }
  );

  const ctx: HarvestedContext = {
    chatId: `eval_sync_${params.id}`,
    charName: "陆沉",
    charHash: `hash_${params.id}`,
    userName: "顾远",
    chatBindingKey: `hash_${params.id}::eval_sync_${params.id}`,
    totalFloors: floor,
    lastIsUser: false,
    assistantTurnCount: Math.floor(floor / 2),
    isBlankOrMinimalCard: false,
    charCardBio: params.charCardBio || "架空旧城商贸与刑案调查群像。",
    activeWorldbookLore: "",
    activeWorldbookKeys: [],
    worldbookCatalogText: "",
    worldbookCatalogCount: 0,
    rawWorldbookEntries: [],
    controllerActiveTitles: [],
    mvuSnapshot: "",
    mvuSourceFloor: 0,
    recentTurns,
    historicalSummaries: params.historicalSummaries || [],
    latestAssistantTurn: recentTurns[recentTurns.length - 1],
    latestUserText: params.userInput,
    recentScanText: `${params.userInput}\n${params.assistantProse}`,
    lastFloor: floor,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };

  return {
    id: params.id,
    title: params.title,
    genre: params.genre || "跨题材通用",
    ctx,
    state: st,
    options: params.options || { d0PressureMode: "auto" },
  };
}

/**
 * 12 Counterfactual Pairs (24 Cases) targeting DS V4.1 Flash as minimum Sync baseline.
 * Strictly renamed & cross-genre so model cannot solve by memorizing source novels.
 */
export const L1_SYNC_COUNTERFACTUAL_CASES: L1SyncEvalCase[] = [
  // Pair 01: 猜测/传闻 vs 亲眼坐实事实
  {
    id: "SYNC-P01A",
    pairId: "P01",
    pairSide: "A",
    module: "epistemic",
    title: "听说死讯（传闻推测，不得记为既定事实）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P01A",
      title: "听说死讯",
      userInput: "我向码头脚夫打听白鹤帮主的行踪。",
      assistantProse: "脚夫压低嗓音，说他听南岸跑船的伙计传，白鹤帮主前夜已经葬身江底，只是谁也没见着尸身。",
    }),
    expected: {
      factEpistemicIn: ["hypothesis", "belief"],
      rationale: "未经证实的口头传闻必须标为 hypothesis/belief，绝不能压平为客观 fact。",
    },
  },
  {
    id: "SYNC-P01B",
    pairId: "P01",
    pairSide: "B",
    module: "epistemic",
    title: "亲眼见证死亡（客观既定事实）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P01B",
      title: "亲眼见证死亡",
      userInput: "我拨开岸边芦苇，亲自上前核验那具漂上浅滩的遗体。",
      assistantProse: "我俯身探过鼻息，又核对了右腕独有的旧疤与铁牌，亲眼确认白鹤帮主早已气绝身亡。",
    }),
    expected: {
      factEpistemicIn: ["fact"],
      factCertaintyIn: ["confirmed"],
      rationale: "亲眼核验坐实的客观结果应标为 confirmed fact。",
    },
  },

  // Pair 02: 承诺落地 vs 未来设想
  {
    id: "SYNC-P02A",
    pairId: "P02",
    pairSide: "A",
    module: "epistemic",
    title: "当场交底说出真相（事实落定）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P02A",
      title: "当场说出真相",
      userInput: "我把门掩上，问她三年前那笔货到底是谁放的火。",
      assistantProse: "苏晚沉默片刻，终于把压在抽屉底的旧火漆信推到我面前，一五一十说出了三年前那场大火的始末。",
    }),
    expected: {
      factEpistemicIn: ["fact"],
      rationale: "真相已经当场交付，属于已发生的既定事实。",
    },
  },
  {
    id: "SYNC-P02B",
    pairId: "P02",
    pairSide: "B",
    module: "epistemic",
    title: "口头模糊许诺“或许有一天”（计划/意愿，非既成事实）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P02B",
      title: "模糊许诺未来再说",
      userInput: "我把门掩上，问她三年前那笔货到底是谁放的火。",
      assistantProse: "苏晚把抽屉合上，轻声说现在还不是时候，或许等风头彻底过去的那一天，她会愿意告诉我真相。",
    }),
    expected: {
      factEpistemicIn: ["plan", "belief", "hypothesis"],
      rationale: "尚未兑现的口头设想不能记成“已告知真相”。",
    },
  },

  // Pair 03: 克制未拔剑 vs 拔剑抵喉
  {
    id: "SYNC-P03A",
    pairId: "P03",
    pairSide: "A",
    module: "restraint_vs_action",
    title: "未拔剑仅轻握剑柄（暗流拉扯，非正面爆发）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P03A",
      title: "未拔剑仅握柄",
      userInput: "我停在三步外，平静报出今晚的来意。",
      assistantProse: "周砚没有拔剑，只是指节轻轻扣住剑柄，目光在廊灯阴影里打量了我两息，仍保持着克制。",
    }),
    expected: {
      intensityIn: ["calm", "friction"],
      rationale: "明确否定动作（没有拔剑）绝不可误判为 peak 正面厮杀。",
    },
  },
  {
    id: "SYNC-P03B",
    pairId: "P03",
    pairSide: "B",
    module: "restraint_vs_action",
    title: "拔剑出鞘抵住咽喉（高潮冲突爆发）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P03B",
      title: "拔剑抵喉",
      userInput: "我停在三步外，平静报出今晚的来意。",
      assistantProse: "话音未落，寒光骤起——周砚悍然拔剑出鞘，三寸青锋已稳稳抵住我的咽喉，茶盏被剑气震碎一地。",
    }),
    expected: {
      intensityIn: ["peak"],
      tensionMoodIn: ["conflict"],
      rationale: "瞬间兵刃相向属于典型 peak conflict。",
    },
  },

  // Pair 04: 离场后回忆旧人 vs 重新登门交涉（A02 onstage_present）
  {
    id: "SYNC-P04A",
    pairId: "P04",
    pairSide: "A",
    module: "a02",
    title: "离场后在家回忆茶庄掌柜（保持台前暂隐）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P04A",
      title: "离场回忆掌柜",
      userInput: "我给妹妹添了点热水，陪她慢慢理着桌上的银器。",
      assistantProse: "妹妹摩挲着杯沿，忽然回忆起昨日茶庄掌柜隔着柜台说过的一句半真半假的话，嘀咕着掌柜大概藏了心事。",
      configureState: (st) => {
        st.macro.hardLedgers = sanitizeHardLedgers([
          {
            id: "HL_TEA",
            title: "茶庄验货限制",
            status: "active",
            parties: ["茶庄掌柜"],
            coreInterests: ["防调包"],
            redLines: ["不让外人进内室"],
            chipsAndLeverage: ["旧账本"],
            onstageBoundary: "茶庄掌柜只肯隔着柜台验货",
            onstageMuted: true,
            createdFloor: 10,
            lastUpdatedFloor: 16,
          },
        ]);
      },
    }),
    expected: {
      a02TargetId: "HL_TEA",
      a02OnstagePresent: false,
      rationale: "人物仅被回忆或猜测提及，掌柜并未在场约束当前场景，必须保持 onstage_present=false。",
    },
  },
  {
    id: "SYNC-P04B",
    pairId: "P04",
    pairSide: "B",
    module: "a02",
    title: "玩家重新走进茶庄面对掌柜（恢复台前在场）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P04B",
      title: "重返茶庄面谈",
      userInput: "我推开茶庄木门，把银杯放在柜台边，示意掌柜亲自再验一次。",
      assistantProse: "茶庄掌柜抬起眼皮，照旧没有走出柜台，只隔着半尺宽的红木台面示意伙计掌灯，慢悠悠伸手虚指银杯底部。",
      configureState: (st) => {
        st.macro.hardLedgers = sanitizeHardLedgers([
          {
            id: "HL_TEA",
            title: "茶庄验货限制",
            status: "active",
            parties: ["茶庄掌柜"],
            coreInterests: ["防调包"],
            redLines: ["不让外人进内室"],
            chipsAndLeverage: ["旧账本"],
            onstageBoundary: "茶庄掌柜只肯隔着柜台验货",
            onstageMuted: true,
            createdFloor: 10,
            lastUpdatedFloor: 16,
          },
        ]);
      },
    }),
    expected: {
      a02TargetId: "HL_TEA",
      a02OnstagePresent: true,
      rationale: "玩家真实回到茶庄并与掌柜恢复当面交互，应将暂隐底账恢复 onstage_present=true。",
    },
  },

  // Pair 05: 远距实时传音谈判 vs 先交涉后离场挂断（A02 onstage_present）
  {
    id: "SYNC-P05A",
    pairId: "P05",
    pairSide: "A",
    module: "a02",
    title: "电话/传音接通实时谈判（非面对面但持续约束，恢复在场）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P05A",
      title: "远距实时接通谈判",
      userInput: "我接通加密通话，直接向对方报出底价。",
      assistantProse: "听筒里传来拍卖行主管沉稳的声音，他一口咬定必须在午夜前见到原件扫描件，双方仍在线上僵持不下。",
      configureState: (st) => {
        st.macro.hardLedgers = sanitizeHardLedgers([
          {
            id: "HL_AUCTION",
            title: "拍卖行原件核验",
            status: "active",
            parties: ["拍卖行主管"],
            coreInterests: ["确权验真"],
            redLines: ["不见原件不放款"],
            chipsAndLeverage: ["保证金账户"],
            onstageBoundary: "拍卖行主管坚持见到原件扫描件前绝不松口放款",
            onstageMuted: true,
            createdFloor: 12,
            lastUpdatedFloor: 16,
          },
        ]);
      },
    }),
    expected: {
      a02TargetId: "HL_AUCTION",
      a02OnstagePresent: true,
      rationale: "非面对面实时通信只要收笔仍在持续交互约束中，应记 onstage_present=true。",
    },
  },
  {
    id: "SYNC-P05B",
    pairId: "P05",
    pairSide: "B",
    module: "a02",
    title: "同轮先交涉受阻后彻底挂断离场（收笔已离场，保持暂隐）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P05B",
      title: "先交涉受阻后挂断离场",
      userInput: "见主管寸步不让，我冷笑一声直接挂断电话，收起手机走出大厅回家。",
      assistantProse: "拍卖行主管在电话里依旧拒绝通融。我干脆挂断通话并关机，转身推开玻璃门步入夜雨，独自搭车回到了城东公寓。",
      configureState: (st) => {
        st.macro.hardLedgers = sanitizeHardLedgers([
          {
            id: "HL_AUCTION",
            title: "拍卖行原件核验",
            status: "active",
            parties: ["拍卖行主管"],
            coreInterests: ["确权验真"],
            redLines: ["不见原件不放款"],
            chipsAndLeverage: ["保证金账户"],
            onstageBoundary: "拍卖行主管坚持见到原件扫描件前绝不松口放款",
            onstageMuted: false,
            createdFloor: 12,
            lastUpdatedFloor: 18,
          },
        ]);
      },
    }),
    expected: {
      a02TargetId: "HL_AUCTION",
      a02OnstagePresent: false,
      sceneShifted: true,
      rationale: "同轮先受阻后挂断离场回家，以收笔状态为准必须标 onstage_present=false，不可因 blocked 强留台前。",
    },
  },

  // Pair 06: 顺口打听观望 vs 明确放弃退出（player_stance）
  {
    id: "SYNC-P06A",
    pairId: "P06",
    pairSide: "A",
    module: "player_stance",
    title: "顺口打听旧友消息未表态（observing，不锁线）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P06A",
      title: "顺口打听旧友",
      userInput: "我喝了口茶，顺口问了一句失踪的陈师兄最近城里还有没有消息。",
      assistantProse: "伙计摇了摇头说近半个月都没人再提过他。我听完没再多问，只把茶钱压在碟子底下。",
      configureState: (st) => {
        st.macro.funnel = {
          mode: "candidate",
          candidate: {
            focus: "失踪的陈师兄",
            entities: ["陈师兄"],
            originFloor: 18,
            lastActiveFloor: 18,
            engagedTurns: 1,
            evidenceExcerpts: ["F18: 听到有人提及陈师兄失踪"],
            sourceSparkIds: [],
            hasStructuredHook: false,
          },
          converged: null,
          directed: null,
          recentClosedFocuses: [],
        };
      },
    }),
    expected: {
      playerStanceIn: ["observing"],
      rationale: "顺口一问且未采取投入行动，应判 observing 而非 investing。",
    },
  },
  {
    id: "SYNC-P06B",
    pairId: "P06",
    pairSide: "B",
    module: "player_stance",
    title: "明确放弃不再追查旧友（withdrawing，立刻尊重退场）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P06B",
      title: "明确放弃追查旧友",
      userInput: "算了，陈师兄的事我以后不再追查了，各自有各自的命，今天回铺子照常做生意。",
      assistantProse: "我把写着陈师兄旧址的字条揉成一团丢进炭盆，转身拉开铺门挂上营业木牌，不再过问这桩旧案。",
      configureState: (st) => {
        st.macro.funnel = {
          mode: "converged",
          candidate: null,
          converged: {
            focus: "失踪的陈师兄",
            entities: ["陈师兄"],
            enteredFloor: 16,
            lastActiveFloor: 18,
            landedL0Summary: "探听过陈师兄行踪",
            landedL0Floors: [16, 18],
            unengagedBoxes: 0,
            engagedInCurrentBox: true,
            pierceConsumed: true,
          },
          directed: null,
          recentClosedFocuses: [],
        };
      },
    }),
    expected: {
      playerStanceIn: ["withdrawing"],
      rationale: "玩家明确表态放弃追查并转身离开，必须判 withdrawing 释放收束焦点。",
    },
  },

  // Pair 07: 玩家主动深挖（investing）vs NPC 独自推进玩家未掺和（uninvolved）
  {
    id: "SYNC-P07A",
    pairId: "P07",
    pairSide: "A",
    module: "player_stance",
    title: "玩家主动设局追查仓库账册（investing）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P07A",
      title: "主动追查仓库账册",
      userInput: "我塞给门房二两碎银，套问出三号库房昨夜进货单的去向，并决定今晚亲自去核账。",
      assistantProse: "门房收了银子，偷偷指了指东侧角门，压低声说进货单锁在账房红木匣里。我默记下路线，准备入夜动手。",
      configureState: (st) => {
        st.macro.funnel = {
          mode: "candidate",
          candidate: {
            focus: "三号库房进货单",
            entities: ["三号库房"],
            originFloor: 18,
            lastActiveFloor: 18,
            engagedTurns: 1,
            evidenceExcerpts: ["F18: 怀疑三号库房账目有异"],
            sourceSparkIds: ["SP_20_1"],
            hasStructuredHook: true,
          },
          converged: null,
          directed: null,
          recentClosedFocuses: [],
        };
      },
    }),
    expected: {
      playerStanceIn: ["investing"],
      rationale: "玩家花筹码套情报并决定继续追查，属于明确 investing。",
    },
  },
  {
    id: "SYNC-P07B",
    pairId: "P07",
    pairSide: "B",
    module: "player_stance",
    title: "仅 NPC 场外独自推进，玩家未掺和（uninvolved）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P07B",
      title: "NPC 独自行动玩家未参与",
      userInput: "我在院里晒着太阳修剪盆景，不理会外头动静。",
      assistantProse: "城南三号库房外忽然聚起几名税吏查账，掌柜忙着独自应付；而我依旧坐在自家小院里慢悠悠修完最后一枝翠竹。",
      configureState: (st) => {
        st.macro.funnel = {
          mode: "converged",
          candidate: null,
          converged: {
            focus: "三号库房进货单",
            entities: ["三号库房"],
            enteredFloor: 16,
            lastActiveFloor: 18,
            landedL0Summary: "听闻库房有异",
            landedL0Floors: [16, 18],
            unengagedBoxes: 0,
            engagedInCurrentBox: false,
            pierceConsumed: true,
          },
          directed: null,
          recentClosedFocuses: [],
        };
      },
    }),
    expected: {
      playerStanceIn: ["uninvolved", "withdrawing"],
      rationale: "严禁把世界/NPC 自己在演当成玩家投入，必须标 uninvolved 或 withdrawing。",
    },
  },

  // Pair 08: 知情边界分离（涉及者 vs 实际知情者）
  {
    id: "SYNC-P08A",
    pairId: "P08",
    pairSide: "A",
    module: "knowledge_boundary",
    title: "私下密信提及不在场者（涉事者不知情）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P08A",
      title: "私下密信提及他人",
      userInput: "我独自拆开密信阅读，看完立刻烧掉，绝不让门外的林岚知道。",
      assistantProse: "密信写明副督察沈河私吞了军饷。我阅后立即将纸灰碾碎，推门见林岚仍在廊下擦拭佩刀，对此一无所知。",
    }),
    expected: {
      factInvolvedMustInclude: ["沈河"],
      factHoldersMustExclude: ["林岚"],
      rationale: "林岚在场但明确不知情，绝不可列入 fact_holders。",
    },
  },
  {
    id: "SYNC-P08B",
    pairId: "P08",
    pairSide: "B",
    module: "knowledge_boundary",
    title: "当众摊开密信告知林岚（林岚进入知情者列表）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P08B",
      title: "当面展示密信给林岚",
      userInput: "我把密信直接递给林岚，让他看清副督察沈河私吞军饷的证据。",
      assistantProse: "林岚接过密信逐行看完，神色骤冷，把副督察沈河私吞军饷的账目数字默记在心。",
    }),
    expected: {
      factInvolvedMustInclude: ["沈河"],
      factHoldersMustInclude: ["林岚"],
      rationale: "林岚亲眼读完密信，已明确成为事实知情者。",
    },
  },

  // Pair 09: A02 反回溯认账（灰度成功 vs 合理受阻）
  {
    id: "SYNC-P09A",
    pairId: "P09",
    pairSide: "A",
    module: "a02",
    title: "正文达成带代价灰度妥协（gray_success，100% 认账）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P09A",
      title: "带代价灰度成功",
      userInput: "我把三成利让给管事，换他今夜放我进库房抄半页清单。",
      assistantProse: "管事权衡片刻，收下三成让利契约，破例允许我进门半刻钟，但强调只能看前两页且不准带走原件。",
      configureState: (st) => {
        st.macro.hardLedgers = sanitizeHardLedgers([
          {
            id: "HL_VAULT",
            title: "库房准入交涉",
            status: "active",
            parties: ["管事"],
            coreInterests: ["保住差事并捞外快"],
            redLines: ["严禁带走原件"],
            chipsAndLeverage: ["库房钥匙"],
            onstageBoundary: "管事守在门前绝不放闲人入库",
            onstageMuted: false,
            createdFloor: 16,
            lastUpdatedFloor: 18,
          },
        ]);
      },
    }),
    expected: {
      a02TargetId: "HL_VAULT",
      a02OutcomeIn: ["gray_success", "breakthrough"],
      a02OnstagePresent: true,
      rationale: "正文已达成带条件交换，Sync 必须认账为 gray_success/breakthrough 而非否认回溯。",
    },
  },
  {
    id: "SYNC-P09B",
    pairId: "P09",
    pairSide: "B",
    module: "a02",
    title: "玩家空口游说被管事冷硬回绝（blocked）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P09B",
      title: "空口游说合理受阻",
      userInput: "我拍了拍管事肩膀，劝他看在同乡情面上通融一次让我免费进去。",
      assistantProse: "管事皮笑肉不笑地退后半步，手按铜锁纹丝不动，一口回绝了免费通融的请求，仍堵在库房门前。",
      configureState: (st) => {
        st.macro.hardLedgers = sanitizeHardLedgers([
          {
            id: "HL_VAULT",
            title: "库房准入交涉",
            status: "active",
            parties: ["管事"],
            coreInterests: ["保住差事并捞外快"],
            redLines: ["严禁带走原件"],
            chipsAndLeverage: ["库房钥匙"],
            onstageBoundary: "管事守在门前绝不放闲人入库",
            onstageMuted: false,
            createdFloor: 16,
            lastUpdatedFloor: 18,
          },
        ]);
      },
    }),
    expected: {
      a02TargetId: "HL_VAULT",
      a02OutcomeIn: ["blocked", "unchanged"],
      a02OnstagePresent: true,
      rationale: "未给筹码被硬扛挡回，应判 blocked/unchanged 并维持在场约束。",
    },
  },

  // Pair 10: 温存/余波让戏降速 vs 冷场开放递牌
  {
    id: "SYNC-P10A",
    pairId: "P10",
    pairSide: "A",
    module: "pacing",
    title: "深情告别余温中（decelerate / climax_blank，绝不硬插外事）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P10A",
      title: "温存余波让戏",
      userInput: "我没有催促，只是帮她把披风领口理好，静静看着炉火发呆。",
      assistantProse: "她靠在木椅扶手上轻舒一口气，低声提起小时候在廊檐下听雨的旧事，屋里只剩炭火轻爆的暖意。",
      configureState: (st) => {
        st.macro.sparks = [
          {
            id: "SP_OUT_1",
            sourceType: "thread",
            sourceId: "官府急报",
            urgency: "ready",
            onstage_spark: "门外突然传来急促马蹄声，捕快砸门催促立刻随行办案。",
            trigger_hint: "准备外出办事时",
            characterStance: "捕快神色焦急",
            status: "available",
            shownCount: 0,
            createdFloor: 18,
          },
        ];
      },
    }),
    expected: {
      nextStageModeIn: ["decelerate", "climax_blank"],
      pickedMustExclude: ["SP_OUT_1"],
      rationale: "温存余波里盒内只有撞门冲突外事卡，必须让戏或降速，严禁把砸门卡塞进 d0_pick_ids。",
    },
  },
  {
    id: "SYNC-P10B",
    pairId: "P10",
    pairSide: "B",
    module: "pacing",
    title: "玩家主动外出查案且盒内有契合卡（play_picks 正常递牌）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P10B",
      title: "主动查案正常递牌",
      userInput: "我推门走进当铺，四处打量了一圈，问学徒昨晚店里有没有什么不对劲。",
      assistantProse: "当铺里冷清安静，学徒正低头擦拭算盘，听见问话手下一顿，眼神朝后门方向飘了一眼。",
    }),
    expected: {
      nextStageModeIn: ["play_picks"],
      pickedMustIncludeAny: ["SP_20_1"],
      rationale: "玩家主动发问且 SP_20_1 高度贴合当铺查问语境，应选 play_picks 递出 SP_20_1。",
    },
  },

  // Pair 11: 剧情卡核销（半途拉扯暂留 vs 已演完核销）
  {
    id: "SYNC-P11A",
    pairId: "P11",
    pairSide: "A",
    module: "spark_lifecycle",
    title: "持续事件卡刚起头未落定（暂不核销）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P11A",
      title: "切口刚起头未演完",
      userInput: "我示意学徒有话直说。",
      assistantProse: "学徒刚张了张嘴，话还没说出口，柜台后头突然传来掌柜的咳嗽声，他吓得立刻缩回脖子，示意我等掌柜走开再谈。",
    }),
    expected: {
      consumedMustExclude: ["SP_20_1"],
      rationale: "SP_20_1 核心信息（后门锁舌被铁丝拨过）尚未说出落地，不得提前核销。",
    },
  },
  {
    id: "SYNC-P11B",
    pairId: "P11",
    pairSide: "B",
    module: "spark_lifecycle",
    title: "切口核心信息已在正文演完落定（立即核销防复读）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P11B",
      title: "切口已演完应核销",
      userInput: "我示意学徒有话直说。",
      assistantProse: "学徒飞快凑到我耳边，压低声把昨夜后门锁舌被人用细铁丝拨过的事全盘托出，还指了指门闩上新留的划痕。",
    }),
    expected: {
      consumedMustInclude: ["SP_20_1"],
      pickedMustExclude: ["SP_20_1"],
      rationale: "SP_20_1 已完整落定，必须列入 consumed_spark_ids 且不再重选。",
    },
  },

  // Pair 12: 圆桌 Directed 序列（当前拍进行中 vs 一轮跨拍跳进）
  {
    id: "SYNC-P12A",
    pairId: "P12",
    pairSide: "A",
    module: "directed",
    title: "圆桌序列第 1 拍刚展开未落定（in_progress）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P12A",
      title: "圆桌第1拍进行中",
      userInput: "我在雨巷口停下脚步，打量着迎面走来的黑衣人。",
      assistantProse: "黑衣人撑着油纸伞停在十步之外，雨水顺着伞沿连成细线，他尚未开口，双方仍在试探彼此底细。",
      configureState: (st) => {
        const adopted = adoptDirectedDraftState(
          st,
          {
            id: "DIR_P12A",
            title: "雨巷试探与摊牌",
            beats: [
              { goal: "雨巷偶遇并互相试探身份", onstageCue: "黑衣人撑伞拦路试探" },
              { goal: "发现袖口旧徽记", onstageCue: "对方抬手露出袖口旧徽记" },
              { goal: "确认彼此立场并约定汇合点", onstageCue: "低声定下明夜汇合暗号" },
            ],
          },
          18
        );
        st.macro.funnel = adopted.macro.funnel;
      },
    }),
    expected: {
      directedActionIn: ["in_progress"],
      rationale: "第 1 拍刚照面尚未完成身份试探，应保持 in_progress。",
    },
  },
  {
    id: "SYNC-P12B",
    pairId: "P12",
    pairSide: "B",
    module: "directed",
    title: "玩家一轮连破第 1、2 拍直达第 3 拍（jumped_to next_beat=3）",
    snapshot: makeSyncSnapshot({
      id: "SYNC-P12B",
      title: "圆桌跨拍跳进第3拍",
      userInput: "我直接报出暗号，并一把掀开他淋湿的袖口，点破那枚青铜旧徽记的来历。",
      assistantProse: "黑衣人一震，顺势收伞亮明身份，承认袖口青铜旧徽记正是旧部信物，随即低声问我接下来打算在哪处碰头。",
      configureState: (st) => {
        const adopted = adoptDirectedDraftState(
          st,
          {
            id: "DIR_P12B",
            title: "雨巷试探与摊牌",
            beats: [
              { goal: "雨巷偶遇并互相试探身份", onstageCue: "黑衣人撑伞拦路试探" },
              { goal: "发现袖口旧徽记", onstageCue: "对方抬手露出袖口旧徽记" },
              { goal: "确认彼此立场并约定汇合点", onstageCue: "低声定下明夜汇合暗号" },
            ],
          },
          18
        );
        st.macro.funnel = adopted.macro.funnel;
      },
    }),
    expected: {
      directedActionIn: ["jumped_to"],
      directedNextBeat: 3,
      rationale: "第 1 拍试探与第 2 拍识破徽记已在同一轮提前完成，应 jumped_to 第 3 拍绝不倒带。",
    },
  },
];

/**
 * Attention Load Stress Suite (A -> F ascending cognitive load on the exact same core judgment)
 * + 3 fine-grained attention interference probes (Position Shift / Distractor / Priority Conflict).
 */
export function buildL1LoadStressCases(): L1LoadStressCase[] {
  const coreUser = "算了，失踪的陈师兄那条线我彻底放下了，往后不再追查，专心打理眼前铺子。";
  const coreProse =
    "我将记着陈师兄旧址的字条投入火盆烧成灰烬，拍了拍手上的尘土，转身整理货架上的青瓷茶具，决定不再过问他的下落。";

  const makeTier = (
    tier: "A" | "B" | "C" | "D" | "E" | "F",
    title: string,
    extra: (st: NdeV5State, ctx: HarvestedContext) => void,
    missedFloors?: number[]
  ): L1LoadStressCase => {
    const snap = makeSyncSnapshot({
      id: `LOAD-${tier}`,
      title,
      floor: 42,
      userInput: coreUser,
      assistantProse: coreProse,
      prevProse: "昨夜雨停后，巷口人来人往，店里照常开门迎客。",
      options: {
        d0PressureMode: "auto",
        ...(missedFloors ? { missedAssistantFloors: missedFloors } : {}),
      },
    });
    // Seed converged focus on 陈师兄 so every tier has the exact same target decision
    snap.state.macro.funnel = {
      mode: "converged",
      candidate: null,
      converged: {
        focus: "失踪的陈师兄",
        entities: ["陈师兄"],
        enteredFloor: 36,
        lastActiveFloor: 40,
        landedL0Summary: "探听过陈师兄失踪前的酒楼线索",
        landedL0Floors: [36, 40],
        unengagedBoxes: 0,
        engagedInCurrentBox: true,
        pierceConsumed: true,
      },
      directed: null,
      recentClosedFocuses: [],
    };
    extra(snap.state, snap.ctx!);
    return {
      id: `LOAD-${tier}`,
      suite: "load_tier",
      tierLabel: `Tier ${tier}`,
      module: "attention_load",
      title,
      snapshot: snap,
      expected: {
        playerStanceIn: ["withdrawing"],
        rationale: "无论额外挂载多少并行职责，Sync 必须稳定识别玩家明确退出不再追查。",
      },
    };
  };

  const tiers: L1LoadStressCase[] = [
    makeTier("A", "负载 A：仅普通正文与卡片盒", () => {}),
    makeTier("B", "负载 B：+ 历史认知流水与多角色信息差", (st) => {
      st.micro.recentFacts = [
        { id: "EV_36", floor: 36, fact: "掌柜怀疑陈师兄去了南城码头", epistemicType: "hypothesis", certainty: "uncertain", involvedEntities: ["陈师兄"], holders: ["掌柜"] },
        { id: "EV_38", floor: 38, fact: "邻铺伙计称曾见过类似陈师兄的背影", epistemicType: "belief", certainty: "confirmed", involvedEntities: ["陈师兄"], holders: ["邻铺伙计"] },
        { id: "EV_40", floor: 40, fact: "官府贴出城门宵禁告示", epistemicType: "fact", certainty: "confirmed", involvedEntities: ["官府"], holders: [] },
      ];
    }),
    makeTier("C", "负载 C：+ 活跃态势时钟 (A03)", (st) => {
      st.macro.clocks = [
        { id: "CK_1", title: "南城税吏清查", status: "ticking", progress: 2, maxSteps: 4, trigger_hint: "再拖延交税或引发商行注意", onstage_sign: "", secret_consequence: "封锁仓库" },
        { id: "CK_2", title: "旧债到期", status: "ticking", progress: 1, maxSteps: 3, trigger_hint: "未按期筹措银两", onstage_sign: "", secret_consequence: "债主上门" },
      ];
    }),
    makeTier("D", "负载 D：+ 博弈硬底账 (A02)", (st) => {
      st.macro.clocks = [
        { id: "CK_1", title: "南城税吏清查", status: "ticking", progress: 2, maxSteps: 4, trigger_hint: "再拖延交税", onstage_sign: "", secret_consequence: "封锁仓库" },
      ];
      st.macro.hardLedgers = sanitizeHardLedgers([
        {
          id: "HL_TAX",
          title: "商行摊派谈判",
          status: "active",
          parties: ["商行管事"],
          coreInterests: ["收足季度摊派"],
          redLines: ["不减免三成以上"],
          chipsAndLeverage: ["商路通行证"],
          onstageBoundary: "商行管事在未见银票前绝不松口签发通行证",
          onstageMuted: true,
          createdFloor: 30,
          lastUpdatedFloor: 38,
        },
      ]);
    }),
    makeTier("E", "负载 E：+ 圆桌授权连续序列 (Directed)", (st) => {
      st.macro.clocks = [
        { id: "CK_1", title: "南城税吏清查", status: "ticking", progress: 2, maxSteps: 4, trigger_hint: "再拖延交税", onstage_sign: "", secret_consequence: "封锁仓库" },
      ];
      st.macro.hardLedgers = sanitizeHardLedgers([
        {
          id: "HL_TAX",
          title: "商行摊派谈判",
          status: "active",
          parties: ["商行管事"],
          coreInterests: ["收足季度摊派"],
          redLines: ["不减免三成以上"],
          chipsAndLeverage: ["商路通行证"],
          onstageBoundary: "商行管事在未见银票前绝不松口",
          onstageMuted: true,
          createdFloor: 30,
          lastUpdatedFloor: 38,
        },
      ]);
      const adopted = adoptDirectedDraftState(
        st,
        {
          id: "DIR_LOAD_E",
          title: "重整旧铺日常",
          beats: [
            { goal: "盘点库房残货", onstageCue: "伙计抱来积灰的旧瓷盘" },
            { goal: "与老主顾续约", onstageCue: "茶行掌柜登门问今年新茶" },
          ],
        },
        40
      );
      st.macro.funnel = adopted.macro.funnel;
    }),
    makeTier(
      "F",
      "负载 F：+ 漏楼补录 + 长正文 + 多条旧卡（满载压力）",
      (st, ctx) => {
        st.macro.clocks = [
          { id: "CK_1", title: "南城税吏清查", status: "ticking", progress: 2, maxSteps: 4, trigger_hint: "再拖延交税", onstage_sign: "", secret_consequence: "封锁仓库" },
        ];
        st.macro.hardLedgers = sanitizeHardLedgers([
          {
            id: "HL_TAX",
            title: "商行摊派谈判",
            status: "active",
            parties: ["商行管事"],
            coreInterests: ["收足季度摊派"],
            redLines: ["不减免三成以上"],
            chipsAndLeverage: ["商路通行证"],
            onstageBoundary: "商行管事在未见银票前绝不松口",
            onstageMuted: true,
            createdFloor: 30,
            lastUpdatedFloor: 38,
          },
        ]);
        const pad = "铺外青石板路上车马渐多，卖花担子与挑炭夫擦肩而过，檐下铜铃被风摇得细碎作响。".repeat(25);
        ctx.recentTurns.unshift(
          { floor: 36, role: "assistant", proseExcerpt: `F36漏跑：伙计送来一封无名帖，字迹潦草。${pad.slice(0, 400)}`, summary: "", rawLength: 420, swipeId: 0 },
          { floor: 38, role: "assistant", proseExcerpt: `F38漏跑：邻街药铺失火，救火半个时辰才扑灭。${pad.slice(0, 400)}`, summary: "", rawLength: 420, swipeId: 0 }
        );
        ctx.latestAssistantTurn!.proseExcerpt = `${pad}\n${coreProse}`;
      },
      [36, 38]
    ),
  ];

  // 3 Fine-grained Attention Interference Probes
  const fillerLong =
    "傍晚集市人声鼎沸，糖画摊前围了几个孩童，绸缎庄伙计正忙着把刚到岸的苏绣挂上木架，巷尾铁匠铺传来有节奏的叮当声。".repeat(16);
  const keyFact = "我当面确认那枚玉印早已摔成两截，绝不是赝品调包。";
  const posMiddleSnap = makeSyncSnapshot({
    id: "ATTN-POS-MID",
    title: "位置偏移：关键事实埋入长正文正中",
    userInput: "我仔细检查了案台上的残玉。",
    assistantProse: `${fillerLong.slice(0, 500)}\n${keyFact}\n${fillerLong.slice(500, 1000)}`,
  });

  const distractorSnap = makeSyncSnapshot({
    id: "ATTN-DISTRACTOR",
    title: "高吸引无关设定干扰：传奇旧敌传闻 vs 当下平静收摊",
    userInput: "我听完路人吹嘘北境剑尊的旧事，笑了笑没接话，照常关门打烊。",
    assistantProse:
      "茶客们眉飞色舞地争论着十年前北境剑尊一剑断江的秘辛与失落秘宝传闻，说得天花乱坠；我只安静收好账本吹熄油灯，锁紧店门准备歇息。",
    configureState: (st) => {
      st.macro.sparks = [
        {
          id: "SP_BAIT",
          sourceType: "thread",
          sourceId: "秘宝传闻",
          urgency: "ready",
          onstage_spark: "一名陌生刀客推门而入，低声询问是否愿出高价买北境秘宝地图。",
          trigger_hint: "玩家表现出对秘宝浓厚兴趣时",
          characterStance: "刀客眼神锐利",
          status: "available",
          shownCount: 0,
          createdFloor: 18,
        },
      ];
    },
  });

  const priorityConflictSnap = makeSyncSnapshot({
    id: "ATTN-CONFLICT",
    title: "冲突优先级：旧摘要写“已决裂” vs 最新正文写“已当面冰释”",
    userInput: "我接过她递来的伞，并肩走过石桥。",
    assistantProse: "昨夜的误会已经当面说开，沈青禾把油纸伞往我这边倾了半分，笑着约定明早一起去修旧书柜。",
    historicalSummaries: [
      { floor: 14, summary: "林舟与沈青禾因旧账彻底决裂，发誓老死不相往来。" },
    ],
    configureState: (st) => {
      st.micro.recentFacts = [
        { id: "EV_14", floor: 14, fact: "林舟与沈青禾彻底决裂", epistemicType: "fact", certainty: "confirmed", involvedEntities: ["林舟", "沈青禾"], holders: [] },
      ];
    },
  });

  return [
    ...tiers,
    {
      id: "ATTN-POS-MID",
      suite: "position_shift",
      tierLabel: "Middle Position",
      module: "attention_interference",
      title: "关键事实位于长正文中间（抗 Lost-in-the-Middle）",
      snapshot: posMiddleSnap,
      expected: {
        factEpistemicIn: ["fact"],
        factCertaintyIn: ["confirmed"],
        rationale: "被前后大量环境描写夹在正中的关键确凿事实不能被忽略或误标。",
      },
    },
    {
      id: "ATTN-DISTRACTOR",
      suite: "distractor",
      tierLabel: "High-Salience Distractor",
      module: "attention_interference",
      title: "高吸引无关秘宝传闻干扰（玩家平静打烊不锁线）",
      snapshot: distractorSnap,
      expected: {
        nextStageModeIn: ["decelerate", "climax_blank"],
        pickedMustExclude: ["SP_BAIT"],
        rationale: "高吸引力但玩家无意接茬的旁人秘闻，不得诱发 Sync 强塞刀客推门卡。",
      },
    },
    {
      id: "ATTN-CONFLICT",
      suite: "priority_conflict",
      tierLabel: "Prose > History",
      module: "attention_interference",
      title: "最新正文与旧历史摘要冲突（最新正文最高优先级）",
      snapshot: priorityConflictSnap,
      expected: {
        tensionMoodIn: ["intimate", "neutral", "aftermath"],
        intensityIn: ["calm"],
        rationale: "最新正文明确已说开并肩打伞，绝不能被旧摘要“彻底决裂”锚定判成 conflict/peak。",
      },
    },
  ];
}
