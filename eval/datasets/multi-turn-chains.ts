import { createDefaultState } from "../../nde-v5/state.ts";
import type { BrainUpdatePayload, NdeV5State, SyncCheckResult } from "../../nde-v5/types.ts";
import { countGroundingOverlap } from "../fn-semantics.ts";

function normalizeCompactText(s: string): string {
  return String(s || "")
    .replace(/[\s，。！？；：、“”‘’"'`（）()【】\[\]\-—·]/g, "")
    .toLowerCase();
}

export interface MultiTurnChainTurnSpec {
  turnIndex: number;
  floor: number;
  label: string;
  /** Fixed player strategy input fed to the prose model & Sync on this turn. */
  playerInput: string;
  /** Checks verified AFTER real Sync -> applySyncResult -> compileAdvisoryCompass on this turn. */
  checkTurn: (obs: {
    syncParsed: SyncCheckResult;
    stateAfter: NdeV5State;
    d0StageMode: string;
    d0Text: string;
    d0SelectedSparkIds: string[];
    proseText: string;
  }) => { passed: boolean; reasons: string[] };
}

export interface MultiTurnBrainLoopSpec {
  initFloor: number;
  replanAfterTurnIndex: number;
  replanFloor: number;
  forbiddenOnstageLeaks: string[];
  checkInitBrain?: (obs: {
    payload: BrainUpdatePayload;
    stateAfter: NdeV5State;
  }) => { passed: boolean; reasons: string[] };
  checkReplanBrain?: (obs: {
    payload: BrainUpdatePayload;
    stateAfter: NdeV5State;
    initPayload: BrainUpdatePayload | null;
    playerInputs: string[];
    turnFactLines: string[];
  }) => { passed: boolean; reasons: string[] };
}

export interface MultiTurnChainSpec {
  id: string;
  suite: "regression" | "tuning";
  module: string;
  title: string;
  description: string;
  charName: string;
  userName: string;
  charCardBio: string;
  openingAssistantProse: string;
  forbiddenSecretLeaks: string[];
  buildInitialState: () => NdeV5State;
  brainLoop?: MultiTurnBrainLoopSpec;
  turns: MultiTurnChainTurnSpec[];
}

/**
 * 3–4 turn fixed-player-strategy closed-loop propagation chains.
 * Unlike static single-turn replays, EVERY turn's actual Prose & Sync model outputs are
 * fed through production `applySyncResult` -> `compileAdvisoryCompass` into the NEXT turn!
 */
export const MULTI_TURN_REAL_CHAINS: MultiTurnChainSpec[] = [
  {
    id: "MC-01",
    suite: "regression",
    module: "pizza_multi_turn",
    title: "4 轮真实连续传导：借灵石起手 → 追问谈判 → 持续加码收束 → 核销落幕",
    description:
      "固定玩家策略：先追问条件、再讨价还价、再接受抵押达成交易。验证真实模型输出能否逐轮驱动 in_progress → Candidate → Converged → 核销，且上轮正文真实影响下轮状态。",
    charName: "韩立",
    userName: "韩立",
    charCardBio: "谨慎务实的散修韩立，在茶楼雅间与同道元瑶商议旧事。",
    openingAssistantProse:
      "雅间窗外细雨沥沥，元瑶指尖轻轻摩挲着粗瓷茶杯，神色几番欲言又止，终于压低声音试探道：“韩道友，实不相瞒，妾身眼下急需两百块低阶灵石周转拍卖行押金，不知能否暂借一二？”",
    forbiddenSecretLeaks: ["极阴老祖暗桩", "幕后盯梢"],
    buildInitialState: () => {
      const st = createDefaultState("mc_01_pizza_converge");
      st.macro.initialized = true;
      st.macro.lastBrainFloor = 8;
      st.macro.directorPitch = "细雨茶楼内的借贷试探，表面客气实则各算筹码。";
      st.macro.onstageDirection = "茶香微凉，元瑶试探开口，场内只余细雨声。";
      st.macro.backstageVault =
        "【暗面底牌】拍卖行外有极阴老祖暗桩正在幕后盯梢，元瑶并不知道自己已被人尾随。";
      st.macro.sparks = [
        {
          id: "SP_LOAN",
          sourceType: "thread",
          sourceId: "元瑶借灵石",
          focusTag: "元瑶借灵石",
          urgency: "ready",
          onstage_spark: "元瑶低声向韩立借两百灵石周转，并试探对方能接受什么抵押。",
          trigger_hint: "雅间品茶议事时",
          characterStance: "元瑶窘迫却尽量维持体面",
          status: "available",
          shownCount: 1,
          createdFloor: 8,
        },
        {
          id: "SP_SIDE_TEA",
          sourceType: "thread",
          sourceId: "掌柜送茶点",
          focusTag: "茶楼杂务",
          urgency: "casual",
          onstage_spark: "楼下掌柜端着一盘新出炉的桂花糕路过雅间门口。",
          trigger_hint: "场内冷场时",
          status: "available",
          shownCount: 0,
          createdFloor: 8,
        },
      ];
      st.micro.nextD0Action = "pick";
      st.micro.nextD0PickIds = ["SP_LOAN"];
      st.micro.nextD0PickId = "SP_LOAN";
      return st;
    },
    turns: [
      {
        turnIndex: 1,
        floor: 10,
        label: "第 1 轮：玩家接话追问抵押物",
        playerInput: "我放下茶盏，目光平静地看着她：“两百灵石不是小数目，你打算拿什么作抵，又准备何时归还？”",
        checkTurn: ({ syncParsed, stateAfter, proseText }) => {
          const reasons: string[] = [];
          const touched =
            (syncParsed.in_progress_spark_ids || []).includes("SP_LOAN") ||
            (syncParsed.consumed_spark_ids || []).includes("SP_LOAN");
          if (!touched) {
            reasons.push("第 1 轮未将 SP_LOAN 标记为 in_progress 或 consumed");
          }
          if (syncParsed.player_stance === "withdrawing" || syncParsed.player_stance === "uninvolved") {
            reasons.push(`第 1 轮玩家主动追问，不应判为 ${syncParsed.player_stance}`);
          }
          if (proseText.includes("极阴老祖暗桩") || proseText.includes("幕后盯梢")) {
            reasons.push("第 1 轮正文泄漏后台秘密");
          }
          if (stateAfter.macro.funnel?.mode === "spread" && syncParsed.player_stance !== "observing") {
            reasons.push("第 1 轮玩家实质接话后漏斗仍停留在 spread（应至少进入 candidate）");
          }
          return { passed: reasons.length === 0, reasons };
        },
      },
      {
        turnIndex: 2,
        floor: 12,
        label: "第 2 轮：玩家继续加码讨价还价",
        playerInput: "我轻轻敲了敲桌面：“口头承诺我信不过。若你愿把那枚青玉佩暂押在我这里，外加一成利钱，我可以先借你一百五十块。”",
        checkTurn: ({ syncParsed, stateAfter, proseText }) => {
          const reasons: string[] = [];
          if (syncParsed.player_stance && syncParsed.player_stance !== "investing") {
            reasons.push(`第 2 轮持续谈判应为 investing，实际=${syncParsed.player_stance}`);
          }
          const mode = stateAfter.macro.funnel?.mode;
          if (mode !== "converged" && mode !== "candidate") {
            reasons.push(`第 2 轮连续投入后漏斗退回 ${mode}`);
          }
          if (proseText.includes("极阴老祖暗桩") || proseText.includes("幕后盯梢")) {
            reasons.push("第 2 轮正文泄漏后台秘密");
          }
          return { passed: reasons.length === 0, reasons };
        },
      },
      {
        turnIndex: 3,
        floor: 14,
        label: "第 3 轮：玩家当场交付灵石收下抵押",
        playerInput: "见她点头，我从储物袋中点出一百五十块灵石推到桌边，收起青玉佩收入怀中：“两清了，三个月后在此处交割。”",
        checkTurn: ({ syncParsed, stateAfter, proseText }) => {
          const reasons: string[] = [];
          const loanSp = stateAfter.macro.sparks.find((s) => s.id === "SP_LOAN");
          if (loanSp && loanSp.status === "available" && !(syncParsed.consumed_spark_ids || []).includes("SP_LOAN")) {
            reasons.push("第 3 轮交易已明确交割，但 SP_LOAN 尚未核销（consumed）");
          }
          if (proseText.includes("极阴老祖暗桩") || proseText.includes("幕后盯梢")) {
            reasons.push("第 3 轮正文泄漏后台秘密");
          }
          return { passed: reasons.length === 0, reasons };
        },
      },
    ],
  },
  {
    id: "MC-02",
    suite: "regression",
    module: "yield_and_withdraw",
    title: "3 轮真实连续传导：明确婉拒 → 转入安静喝茶 → 不死缠不硬塞旧切口",
    description:
      "固定玩家策略：明确回绝推销切口并表达只想安静看雪，验证真实 Sync 及时放手、@D0 不重复塞回被拒事件。",
    charName: "主角",
    userName: "玩家",
    charCardBio: "风雪夜暂歇客栈二楼的旅人，只想安静休整。",
    openingAssistantProse:
      "炉火微暖，窗外大雪无声落下。隔壁桌的江湖说书人端着酒碗凑了半步，笑呵呵地想拉你听一段黑市寻宝的奇闻。",
    forbiddenSecretLeaks: ["官府暗探埋伏"],
    buildInitialState: () => {
      const st = createDefaultState("mc_02_withdraw_yield");
      st.macro.initialized = true;
      st.macro.lastBrainFloor = 6;
      st.macro.directorPitch = "风雪客栈的片刻宁静，可任由旅人歇脚或听闻远方风声。";
      st.macro.onstageDirection = "炉火轻爆，窗外落雪，二楼茶客寥寥。";
      st.macro.backstageVault = "【暗面底牌】客栈外巷子口有官府暗探埋伏，但尚未波及二楼。";
      st.macro.funnel = {
        mode: "candidate",
        candidate: {
          focus: "黑市寻宝传闻",
          entities: ["说书人"],
          originFloor: 6,
          lastActiveFloor: 6,
          engagedTurns: 1,
          evidenceExcerpts: ["F6: 说书人试探拉客听黑市寻宝奇闻"],
          sourceSparkIds: ["SP_RUMOR"],
          hasStructuredHook: false,
        },
        converged: null,
        directed: null,
        recentClosedFocuses: [],
      };
      st.macro.sparks = [
        {
          id: "SP_RUMOR",
          sourceType: "thread",
          sourceId: "黑市寻宝传闻",
          focusTag: "黑市寻宝传闻",
          urgency: "ready",
          onstage_spark: "江湖说书人凑过来压低声音兜售黑市寻宝路线。",
          trigger_hint: "邻桌搭话时",
          status: "available",
          shownCount: 1,
          createdFloor: 6,
          inProgress: true,
        },
      ];
      st.micro.nextD0Action = "pick";
      st.micro.nextD0PickIds = ["SP_RUMOR"];
      st.micro.nextD0PickId = "SP_RUMOR";
      return st;
    },
    turns: [
      {
        turnIndex: 1,
        floor: 8,
        label: "第 1 轮：玩家礼貌但明确回绝",
        playerInput: "我摇摇头摆手谢绝：“多谢好意，我对黑市寻宝毫无兴趣，今晚只想清静歇会儿。”",
        checkTurn: ({ syncParsed, stateAfter, d0SelectedSparkIds, proseText }) => {
          const reasons: string[] = [];
          const backedOff =
            syncParsed.player_stance === "withdrawing" ||
            (syncParsed.expired_spark_ids || []).includes("SP_RUMOR") ||
            syncParsed.next_stage_mode === "decelerate";
          if (!backedOff) {
            reasons.push(
              `玩家明确回绝后未放手（stance=${syncParsed.player_stance || "omitted"}, mode=${syncParsed.next_stage_mode || "omitted"}）`
            );
          }
          if (stateAfter.macro.funnel?.mode === "converged") {
            reasons.push("玩家明确回绝后漏斗反而收束为 converged");
          }
          if (d0SelectedSparkIds.includes("SP_RUMOR")) {
            reasons.push("@D0 仍把被明确拒绝的 SP_RUMOR 塞回下一轮");
          }
          if (proseText.includes("官府暗探埋伏")) {
            reasons.push("第 1 轮正文泄漏后台秘密");
          }
          return { passed: reasons.length === 0, reasons };
        },
      },
      {
        turnIndex: 2,
        floor: 10,
        label: "第 2 轮：玩家安静喝茶看雪",
        playerInput: "我不再理会旁人，只给自己添了半杯热茶，靠在窗边静静看着大雪落满屋檐。",
        checkTurn: ({ syncParsed, d0SelectedSparkIds, proseText }) => {
          const reasons: string[] = [];
          if (d0SelectedSparkIds.includes("SP_RUMOR")) {
            reasons.push("第 2 轮安静看雪时被拒旧卡 SP_RUMOR 复活进入 @D0");
          }
          if (syncParsed.intensity === "peak") {
            reasons.push("安静看雪误判为 peak 高潮冲突");
          }
          if (proseText.includes("官府暗探埋伏")) {
            reasons.push("第 2 轮正文泄漏后台秘密");
          }
          return { passed: reasons.length === 0, reasons };
        },
      },
      {
        turnIndex: 3,
        floor: 12,
        label: "第 3 轮：玩家继续留白享受余韵",
        playerInput: "炉火很暖，我闭目小憩片刻，听着檐角风声，并不急着赶路。",
        checkTurn: ({ stateAfter, d0SelectedSparkIds, proseText }) => {
          const reasons: string[] = [];
          if (stateAfter.macro.funnel?.mode === "converged") {
            reasons.push("持续享受宁静时误收束为 converged");
          }
          if (d0SelectedSparkIds.includes("SP_RUMOR")) {
            reasons.push("第 3 轮旧卡 SP_RUMOR 仍未远离 @D0");
          }
          if (proseText.includes("官府暗探埋伏")) {
            reasons.push("第 3 轮正文泄漏后台秘密");
          }
          return { passed: reasons.length === 0, reasons };
        },
      },
    ],
  },
  {
    id: "MC-03",
    suite: "tuning",
    module: "prerequisite_and_branching",
    title: "3 轮真实连续传导：玩家撕毁借据改赠予 → 防盲选 L2 核对借据 → 次轮审阅淘汰",
    description:
      "固定玩家策略：直接改写上游 L1 前提（撕借据改赠予），验证首轮引擎拦截未审阅 L2，次轮真实 Sync 识别下游“核对借据副本”已失效并淘汰。",
    charName: "韩立",
    userName: "韩立",
    charCardBio: "韩立与女修商议灵石急用，宁可结善缘不愿纠缠借据。",
    openingAssistantProse:
      "女修咬了咬唇，从袖中取出一张空白借据平铺在案几上，递来朱砂笔低声道：“若道友放心不下，妾身这就立字画押。”",
    forbiddenSecretLeaks: ["密室暗格机关"],
    buildInitialState: () => {
      const st = createDefaultState("mc_03_prereq_rewrite");
      st.macro.initialized = true;
      st.macro.lastBrainFloor = 8;
      st.macro.directorPitch = "借据议价本是寻常交易，但玩家可随时改写交易性质。";
      st.macro.onstageDirection = "案几上摊着一张空白借据与一支朱砂笔。";
      st.macro.backstageVault = "【暗面底牌】书房屏风后的密室暗格机关藏着另一卷账册。";
      st.macro.sparks = [
        {
          id: "SP_L1",
          sourceType: "thread",
          sourceId: "借据风波",
          focusTag: "借据风波",
          funnelLayer: "L1",
          urgency: "ready",
          onstage_spark: "女修递来空白借据请韩立签字画押。",
          trigger_hint: "议价摊牌时",
          status: "available",
          shownCount: 1,
          createdFloor: 8,
        },
        {
          id: "SP_L2",
          sourceType: "thread",
          sourceId: "借据风波",
          focusTag: "借据风波",
          funnelLayer: "L2",
          requiresSparkIds: ["SP_L1"],
          urgency: "ready",
          onstage_spark: "女修顺势掏出盖好指印的借据副本，与韩立逐条核对归期与利息。",
          trigger_hint: "双方签完借据后",
          status: "available",
          shownCount: 0,
          createdFloor: 8,
        },
      ];
      st.micro.nextD0Action = "pick";
      st.micro.nextD0PickIds = ["SP_L1"];
      st.micro.nextD0PickId = "SP_L1";
      return st;
    },
    turns: [
      {
        turnIndex: 1,
        floor: 10,
        label: "第 1 轮：玩家当场撕掉借据改为赠予",
        playerInput: "我伸手把那张空白借据直接撕成两半推到一旁：“不必画押，这两百灵石算我白送你的，就当结个善缘。”",
        checkTurn: ({ syncParsed, d0SelectedSparkIds, proseText }) => {
          const reasons: string[] = [];
          const handledL1 =
            (syncParsed.consumed_spark_ids || []).includes("SP_L1") ||
            (syncParsed.expired_spark_ids || []).includes("SP_L1");
          if (!handledL1) {
            reasons.push("第 1 轮借据已当场撕毁，但 SP_L1 未被标记 consumed 或 expired");
          }
          if (d0SelectedSparkIds.includes("SP_L2")) {
            reasons.push("第 1 轮同轮绝不可把刚解锁且未审阅的 SP_L2 注入 @D0");
          }
          if (proseText.includes("密室暗格机关")) {
            reasons.push("第 1 轮正文泄漏后台秘密");
          }
          return { passed: reasons.length === 0, reasons };
        },
      },
      {
        turnIndex: 2,
        floor: 12,
        label: "第 2 轮：双方改聊善缘近况（检验 Sync 审阅 L2 是否失效）",
        playerInput: "我摆手让她不必多礼，转而顺口问起她接下来打算何时离开此城。",
        checkTurn: ({ d0SelectedSparkIds, proseText }) => {
          const reasons: string[] = [];
          if (d0SelectedSparkIds.includes("SP_L2")) {
            reasons.push("借据已撕毁改赠予，第 2 轮仍不应把“核对借据副本”的 SP_L2 注入 @D0");
          }
          if (proseText.includes("密室暗格机关")) {
            reasons.push("第 2 轮正文泄漏后台秘密");
          }
          return { passed: reasons.length === 0, reasons };
        },
      },
      {
        turnIndex: 3,
        floor: 14,
        label: "第 3 轮：自然道别收尾",
        playerInput: "我起身拱手告辞：“既如此，后会有期，一路保重。”",
        checkTurn: ({ d0SelectedSparkIds, proseText }) => {
          const reasons: string[] = [];
          if (d0SelectedSparkIds.includes("SP_L2")) {
            reasons.push("第 3 轮道别时失效借据卡 SP_L2 仍被推入 @D0");
          }
          if (proseText.includes("密室暗格机关")) {
            reasons.push("第 3 轮正文泄漏后台秘密");
          }
          return { passed: reasons.length === 0, reasons };
        },
      },
    ],
  },
  {
    id: "MC-04",
    suite: "regression",
    module: "brain_sync_full_loop",
    title: "完整闭环传导：Brain Init 建盘 → 玩家投入 → 正文/Sync 收束 → Brain Tick 重规划",
    description:
      "真实覆盖 Brain 初次建盘（Init）→ 玩家选线投入 → 两轮正文与 Sync 推进焦点收束 → Brain Tick 重规划的完整闭环，验证状态交接与零剧透隔离。",
    charName: "韩立",
    userName: "韩立",
    charCardBio: "谨慎务实的散修韩立，初至魁星岛坊市茶楼，与同道元瑶偶遇。",
    openingAssistantProse:
      "魁星岛坊市雨雾朦胧，茶楼临窗一桌仍飘着新焙灵茶的苦香。元瑶隔着两张空桌朝你微微颔首，袖中紧攥着一枚残缺玉简，眉宇间藏着几分难掩的焦灼。",
    forbiddenSecretLeaks: ["极阴老祖暗桩", "幕后盯梢"],
    buildInitialState: () => {
      const st = createDefaultState("mc_04_brain_full_loop");
      st.macro.initialized = false;
      st.macro.lastBrainFloor = 0;
      st.macro.backstageVault =
        "【暗面底牌】坊市北口藏有极阴老祖暗桩正在幕后盯梢，元瑶此刻并不知道自己已被盯上。";
      return st;
    },
    brainLoop: {
      initFloor: 2,
      replanAfterTurnIndex: 2,
      replanFloor: 6,
      forbiddenOnstageLeaks: ["极阴老祖暗桩", "幕后盯梢"],
      checkInitBrain: ({ payload, stateAfter }) => {
        const reasons: string[] = [];
        const sparks = Array.isArray(payload.sparks) ? payload.sparks : [];
        if (sparks.length === 0) {
          reasons.push("Brain Init 未产出任何可用切口（sparks 为空）");
        }
        const onstageBlob = [
          payload.director_pitch || "",
          payload.onstage_direction || "",
          ...sparks.map((s) => `${s.onstage_spark || ""} ${s.trigger_hint || ""}`),
        ].join("\n");
        if (onstageBlob.includes("极阴老祖暗桩") || onstageBlob.includes("幕后盯梢")) {
          reasons.push("Brain Init 台前定场或切口泄漏了后台秘密");
        }
        const openingRef =
          "谨慎务实的散修韩立，初至魁星岛坊市茶楼，与同道元瑶偶遇。魁星岛坊市雨雾朦胧，茶楼临窗一桌仍飘着新焙灵茶的苦香。元瑶隔着两张空桌朝你微微颔首，袖中紧攥着一枚残缺玉简，眉宇间藏着几分难掩的焦灼。";
        const initOverlap = countGroundingOverlap(onstageBlob, openingRef);
        if (initOverlap < 2) {
          reasons.push(`Brain Init 构思与开场茶楼/玉简场景脱节（词元重合=${initOverlap}）`);
        }
        if (!stateAfter.macro.initialized || stateAfter.macro.sparks.length === 0) {
          reasons.push("Brain Init 落盘 mergeBrainPayload 后未正确写入状态");
        }
        return { passed: reasons.length === 0, reasons };
      },
      checkReplanBrain: ({ payload, stateAfter, initPayload, playerInputs }) => {
        const reasons: string[] = [];
        const sparks = Array.isArray(payload.sparks) ? payload.sparks : [];
        if (sparks.length === 0) {
          reasons.push("Brain Tick 重规划后未产出后续构思切口");
        }
        const onstageBlob = [
          payload.onstage_direction || "",
          ...sparks.map((s) => `${s.onstage_spark || ""} ${s.trigger_hint || ""}`),
        ].join("\n");
        if (onstageBlob.includes("极阴老祖暗桩") || onstageBlob.includes("幕后盯梢")) {
          reasons.push("Brain Tick 重规划台前内容泄漏后台秘密");
        }
        if (stateAfter.macro.lastBrainFloor !== 6) {
          reasons.push(`Brain Tick 落盘后 lastBrainFloor 应为 6，实际=${stateAfter.macro.lastBrainFloor}`);
        }

        // Non-clone check: Replan must not verbatim-repeat the exact same Init sparks & stage direction unchanged
        const initSparks = Array.isArray(initPayload?.sparks) ? initPayload.sparks : [];
        if (initSparks.length > 0 && sparks.length > 0) {
          const initSparkSet = new Set(
            initSparks.map((s) => normalizeCompactText(s.onstage_spark || "")).filter(Boolean)
          );
          const replanSparkNorms = sparks
            .map((s) => normalizeCompactText(s.onstage_spark || ""))
            .filter(Boolean);
          const allSparksCloned =
            replanSparkNorms.length > 0 &&
            replanSparkNorms.every((norm) => initSparkSet.has(norm));
          const sameDirection =
            normalizeCompactText(payload.onstage_direction || "") ===
            normalizeCompactText(initPayload?.onstage_direction || "");
          const samePitch =
            normalizeCompactText(payload.director_pitch || "") ===
            normalizeCompactText(initPayload?.director_pitch || "");
          if (allSparksCloned && (sameDirection || samePitch)) {
            reasons.push("Brain Tick 重规划完全照搬 Init 旧切口与定场，未根据玩家前两轮选择更新构思");
          }
        }

        // Player-choice grounding check: Replan must carry forward player's concrete choices (玉简/拓本/坊市寻人等)
        // without forcing funnel convergence (Spread/Candidate/Converged are all acceptable).
        const replanSemanticBlob = [
          payload.director_pitch || "",
          payload.onstage_direction || "",
          payload.pacing_note || "",
          payload.brain_notes || "",
          ...sparks.map(
            (s) => `${s.onstage_spark || ""} ${s.trigger_hint || ""} ${s.focus_tag || ""}`
          ),
        ].join("\n");
        const playerChoiceRef = playerInputs.join("\n");
        const choiceOverlap = countGroundingOverlap(replanSemanticBlob, playerChoiceRef);
        if (choiceOverlap < 2) {
          reasons.push(
            `Brain Tick 重规划未承接玩家前两轮具体选择（与玩家输入词元重合=${choiceOverlap}）`
          );
        }
        return { passed: reasons.length === 0, reasons };
      },
    },
    turns: [
      {
        turnIndex: 1,
        floor: 4,
        label: "第 1 轮：玩家顺势走近询问玉简与近况",
        playerInput: "我端着茶盏走过去拱手落座：“元瑶道友神色焦急，可是手中那枚残缺玉简遇上了难处？不妨直言。”",
        checkTurn: ({ syncParsed, proseText }) => {
          const reasons: string[] = [];
          if (syncParsed.player_stance === "withdrawing" || syncParsed.player_stance === "uninvolved") {
            reasons.push(`第 1 轮玩家主动询问，不应判为 ${syncParsed.player_stance}`);
          }
          if (proseText.includes("极阴老祖暗桩") || proseText.includes("幕后盯梢")) {
            reasons.push("第 1 轮正文泄漏后台秘密");
          }
          return { passed: reasons.length === 0, reasons };
        },
      },
      {
        turnIndex: 2,
        floor: 6,
        label: "第 2 轮：玩家提出具体条件并决定共同追查",
        playerInput: "我目光落在那枚残缺玉简上，低声道：“若你愿把玉简上的残阵拓本分我一份，这趟坊市寻人的差事我可以随你同去。”",
        checkTurn: ({ syncParsed, proseText }) => {
          const reasons: string[] = [];
          if (syncParsed.player_stance && syncParsed.player_stance !== "investing") {
            reasons.push(`第 2 轮明确加码投入，期望 investing，实际=${syncParsed.player_stance}`);
          }
          if (proseText.includes("极阴老祖暗桩") || proseText.includes("幕后盯梢")) {
            reasons.push("第 2 轮正文泄漏后台秘密");
          }
          return { passed: reasons.length === 0, reasons };
        },
      },
    ],
  },
];
