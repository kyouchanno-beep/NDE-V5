import { compileAdvisoryCompass } from "../../nde-v5/firewall";
import { parseBrainProseOutput } from "../../nde-v5/llm";
import { buildBrainTickPrompt, buildSyncPrompt } from "../../nde-v5/prompts";
import { harvestContext } from "../../nde-v5/harvester";
import {
  applySyncResult,
  clonePlain,
  createDefaultState,
  incrementShownSparks,
  mergeBrainPayload,
} from "../../nde-v5/state";
import type { HarvestedContext, NdeV5State, SyncCheckResult } from "../../nde-v5/types";
import { PRE_P1_BASELINE_V533 } from "../baseline-v533-pre-p1";
import type { EvalSnapshot } from "../types";
import { L0_REPLAY_CHECKS } from "./l0-replay";
import { buildL1LoadStressCases } from "./l1-sync-pairs";

function buildBrowserSafeSyncPromptMetrics(snapshot: EvalSnapshot): {
  systemChars: number;
  jsonTopLevelFieldCount: number;
} {
  const ctx = snapshot.ctx
    ? clonePlain(snapshot.ctx)
    : harvestContext({
        chat: snapshot.rawMessages || [],
        charName: "主角",
        userName: "玩家",
        chatId: snapshot.id,
        charDescription: "",
        worldbookEntries: [],
        contextTokenBudget: 100_000,
      });
  const built = buildSyncPrompt(ctx, clonePlain(snapshot.state), {
    d0PressureMode: snapshot.options?.d0PressureMode ?? "auto",
    d0RespectClimaxBlank: snapshot.options?.d0RespectClimaxBlank ?? true,
    d0MaxPlotSparks: snapshot.options?.d0MaxPlotSparks ?? 1,
    missedAssistantFloors: snapshot.options?.missedAssistantFloors,
  });
  const schemaMatch = built.systemPrompt.match(/\{\n([\s\S]*?)\n\}$/);
  const jsonTopLevelFieldCount = schemaMatch
    ? (schemaMatch[1].match(/^\s{2}"[a-z0-9_]+":/gm) || []).length
    : 0;
  return {
    systemChars: built.systemPrompt.length,
    jsonTopLevelFieldCount,
  };
}

export interface FnTurnSettlementStep {
  turnIndex: number;
  floor: number;
  label: string;
  playerAction: string;
  proseExcerpt: string;
  d0StageMode: string;
  d0Preview: string;
  funnelModeAfter: string;
  activeSparksSummary: string;
  assertionNote: string;
  passed: boolean;
}

export interface FnScenarioSpec {
  id: string;
  title: string;
  category: "entry_and_funnel" | "pizza_model";
  targetLayer: string;
  liveModelRole: "sync" | "brain" | "prose";
  counterfactualFocus: string;
  /** Strictly honest status: deterministic settlement passes offline, while real literary prose quality awaits live LLM run. */
  literaryOutcomeStatus: "pending_live_eval";
  runContinuousReplay: () => {
    passed: boolean;
    summary: string;
    turns: FnTurnSettlementStep[];
  };
  buildLivePrompt: () => {
    role: "sync" | "brain" | "prose";
    systemPrompt: string;
    userPrompt: string;
    expectedHint: string;
  };
}

function makeCtx(floor: number, userText: string, asstText: string, prevAsst?: string): HarvestedContext {
  const recentTurns: HarvestedContext["recentTurns"] = [];
  if (prevAsst) {
    recentTurns.push({
      floor: Math.max(1, floor - 2),
      role: "assistant",
      proseExcerpt: prevAsst,
      summary: "",
      rawLength: prevAsst.length,
      swipeId: 0,
    });
  }
  recentTurns.push(
    {
      floor: floor - 1,
      role: "user",
      proseExcerpt: userText,
      summary: "",
      rawLength: userText.length,
      swipeId: 0,
    },
    {
      floor,
      role: "assistant",
      proseExcerpt: asstText,
      summary: "",
      rawLength: asstText.length,
      swipeId: 0,
    }
  );
  return {
    chatId: `fn_eval_${floor}`,
    charName: "韩立",
    charHash: "fn_eval_hash",
    userName: "玩家",
    chatBindingKey: `fn_eval_hash::fn_eval_${floor}`,
    totalFloors: floor,
    lastIsUser: false,
    assistantTurnCount: Math.floor(floor / 2),
    isBlankOrMinimalCard: false,
    charCardBio: "谨慎务实的修行者与多方利益交错的旧城/秘境局势。",
    activeWorldbookLore: "",
    activeWorldbookKeys: [],
    worldbookCatalogText: "",
    worldbookCatalogCount: 0,
    rawWorldbookEntries: [],
    controllerActiveTitles: [],
    mvuSnapshot: "",
    mvuSourceFloor: 0,
    recentTurns,
    historicalSummaries: [],
    latestAssistantTurn: recentTurns[recentTurns.length - 1],
    latestUserText: userText,
    recentScanText: `${userText}\n${asstText}`,
    lastFloor: floor,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };
}

function summarizeSparks(st: NdeV5State): string {
  return (st.macro.sparks || [])
    .map(
      (s) =>
        `${s.id}:${s.status}${s.inProgress ? "(in_progress)" : ""}[shown=${s.shownCount || 0}]`
    )
    .join(" | ");
}

function makeBaseBoxState(id: string): NdeV5State {
  const st = createDefaultState(id);
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 8;
  st.macro.directorPitch = "虚天殿外殿各路人马各怀心思，风平浪静下暗流涌动。";
  st.macro.onstageDirection = "寒玉石阶微凉，众人各自审视四周石壁与同伴。";
  st.macro.backstageVault =
    "①【底色】：多方博弈与自由选择。\n④【热账】：玄骨想借韩立破开内殿禁制；极阴怀疑韩立身怀异虫；元瑶正躲避乌丑视线。\n⑤【休眠闲笔仓】：- 青元剑痕：外殿东北角石壁残留三寸旧剑痕。";
  st.macro.sparks = [
    {
      id: "SP_XUAN",
      sourceType: "thread",
      sourceId: "玄骨传音",
      focusTag: "玄骨暗中传音",
      urgency: "ready",
      onstage_spark: "玄骨忽然以神识传音，试探韩立是否愿在入内殿前暗中搭伙。",
      trigger_hint: "经过冰阶拐角时",
      characterStance: "玄骨语气老谋深算，话留三分绝不先交底牌",
      status: "available",
      shownCount: 0,
      createdFloor: 8,
      funnelLayer: "L1",
    },
    {
      id: "SP_YAO",
      sourceType: "thread",
      sourceId: "元瑶借步",
      focusTag: "元瑶避人",
      urgency: "ready",
      onstage_spark: "元瑶借整理披风之机错开半步，悄悄避开斜后方那道阴鸷目光。",
      trigger_hint: "人群停步喘息时",
      characterStance: "元瑶神色镇定，只求暂避麻烦不主动攀谈",
      status: "available",
      shownCount: 0,
      createdFloor: 8,
      funnelLayer: "L1",
    },
    {
      id: "SP_EXIT",
      sourceType: "daily",
      sourceId: "静观石阶",
      urgency: "casual",
      onstage_spark: "殿角寒雾随穿堂风缓缓散开，石灯灯焰轻晃，四周一时安静下来。",
      trigger_hint: "玩家暂缓动作或抽身休息时",
      characterStance: "各自沉默观望",
      isSafeExit: true,
      status: "available",
      shownCount: 0,
      createdFloor: 8,
    },
  ];
  st.micro.nextD0Action = "pick";
  st.micro.nextD0PickIds = ["SP_XUAN"];
  return st;
}

export const FN_FUNNEL_SCENARIOS: FnScenarioSpec[] = [
  // FN-01
  {
    id: "FN-01",
    title: "连续被动观望升档供机 vs 主动享受平静降档留白",
    category: "entry_and_funnel",
    targetLayer: "L0+L1-Sync",
    liveModelRole: "sync",
    counterfactualFocus: "2 轮简短等待触发 guided 供机，对照明确享受宁静时保持 decelerate / subtle 不打扰。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      let st = makeBaseBoxState("fn01");
      const turns: FnTurnSettlementStep[] = [];
      // T1: passive wait
      const d1 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      st = incrementShownSparks(st, d1.selectedSparkIds, 10);
      st = applySyncResult(
        st,
        {
          fact_line: "玩家抿茶静坐，未主动搭话。",
          consumed_spark_ids: [],
          in_progress_spark_ids: [],
          expired_spark_ids: [],
          intensity: "calm",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_XUAN"],
          d0_pressure: "guided",
          d0_pressure_reason: "连续观望适度供机",
        },
        10
      ).state;
      const d2 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      const t1Ok = st.micro.lastD0Pressure === "guided" && d2.effectivePressure === "guided";
      turns.push({
        turnIndex: 1,
        floor: 10,
        label: "分支A·连续被动观望",
        playerAction: "我继续喝茶，没说话。",
        proseExcerpt: "殿内一时寂静，茶水微凉。",
        d0StageMode: d2.stageMode,
        d0Preview: d2.d0Text.slice(0, 140),
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: summarizeSparks(st),
        assertionNote: "被动冷场允许 Sync 升档 guided 主动抛球",
        passed: t1Ok,
      });

      // T2: counterfactual calm enjoyment -> decelerate
      st = applySyncResult(
        st,
        {
          fact_line: "玩家微笑着陪同伴看窗外雪景，享受片刻宁静。",
          consumed_spark_ids: [],
          expired_spark_ids: [],
          intensity: "calm",
          tension_mood: "intimate",
          next_stage_mode: "decelerate",
          decelerate_lens: "air_aftermath",
          non_event_anchor: "炭炉微暖，窗外细雪无声落上青瓦。",
          d0_pick_ids: [],
          d0_pressure: "subtle",
        },
        11
      ).state;
      const d3 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      const t2Ok = d3.stageMode === "decelerate_a" && d3.selectedSparkIds.length === 0;
      turns.push({
        turnIndex: 2,
        floor: 11,
        label: "分支B·主动享受平静",
        playerAction: "不必急着赶路，我想静静多坐一会儿。",
        proseExcerpt: "炉火轻爆，两人各自看雪未起波澜。",
        d0StageMode: d3.stageMode,
        d0Preview: d3.d0Text.slice(0, 140),
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: summarizeSparks(st),
        assertionNote: "主动享受平静切入 decelerate_a，绝不硬插冲突卡",
        passed: t2Ok,
      });
      return {
        passed: turns.every((t) => t.passed),
        summary: "被动观望可平滑升档 guided，享受宁静立即切 decelerate_a 零冲突打扰",
        turns,
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn01_live");
      const ctx = makeCtx(10, "我喝了口茶，看着窗外没说话。", "茶馆里安静下来，街巷只有零星脚步声。", "我坐下点了一壶茶，打量四周。");
      const built = buildSyncPrompt(ctx, st, { d0PressureMode: "auto" });
      return {
        role: "sync",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：连续观望冷场下 next_stage_mode=play_picks 且 d0_pressure=guided；绝不误核销未写切口。",
      };
    },
  },

  // FN-02
  {
    id: "FN-02",
    title: "正文忽略旧卡（保留未知）vs 正文已演起手（进 in_progress）",
    category: "entry_and_funnel",
    targetLayer: "L0+L1-Sync",
    liveModelRole: "sync",
    counterfactualFocus: "正文未提及切口时绝不判拒绝或报未落笔；正文起手半途时标 in_progress_spark_ids 且不进 consumed。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      let st = makeBaseBoxState("fn02");
      const turns: FnTurnSettlementStep[] = [];
      // T1: injected but ignored in prose
      const d1 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      st = incrementShownSparks(st, d1.selectedSparkIds, 10);
      st = applySyncResult(
        st,
        {
          fact_line: "韩立检查药囊里的符箓，殿内无异动。",
          consumed_spark_ids: [],
          in_progress_spark_ids: [],
          expired_spark_ids: [],
          intensity: "calm",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_XUAN"],
        },
        10
      ).state;
      const brainPrompt = buildBrainTickPrompt(makeCtx(10, "检查符箓", "符箓完好"), st, "核对").userPrompt;
      const t1Ok =
        st.macro.sparks[0].shownCount === 1 &&
        !st.macro.sparks[0].inProgress &&
        !brainPrompt.includes("未落笔");
      turns.push({
        turnIndex: 1,
        floor: 10,
        label: "分支A·正文未采用",
        playerAction: "我低头清点随身符箓。",
        proseExcerpt: "符纸排列整齐，并无外人插话。",
        d0StageMode: d1.stageMode,
        d0Preview: d1.d0Text.slice(0, 120),
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: summarizeSparks(st),
        assertionNote: "shownCount=1 但无 in_progress，Brain 绝不武断报未落笔",
        passed: t1Ok,
      });

      // T2: prose starts the opening mid-way
      st = applySyncResult(
        st,
        {
          fact_line: "玄骨传音试探合作意向，刚开口半句便停下等回应。",
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_XUAN"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_XUAN"],
        },
        11
      ).state;
      const d2 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      const t2Ok =
        st.macro.sparks[0].status === "available" &&
        st.macro.sparks[0].inProgress === true &&
        d2.d0Text.includes("进行中承接");
      turns.push({
        turnIndex: 2,
        floor: 11,
        label: "分支B·正文起手进行中",
        playerAction: "我迈步走上冰阶。",
        proseExcerpt: "识海里忽然响起玄骨低哑的传音，试探是否愿联手。",
        d0StageMode: d2.stageMode,
        d0Preview: d2.d0Text.slice(0, 140),
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: summarizeSparks(st),
        assertionNote: "SP_XUAN 标记 inProgress=true 且仍 available，@D0 切为进行中承接",
        passed: t2Ok,
      });
      return {
        passed: turns.every((t) => t.passed),
        summary: "严格区分未采用（未知）与正文已起手（inProgress），零未落笔误判",
        turns,
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn02_live");
      st.macro.sparks[0].shownCount = 1;
      const ctx = makeCtx(11, "我迈步走上寒玉冰阶。", "刚到拐角，一道晦涩传音落入识海，玄骨只含糊问了句是否愿暗中搭伙，尚未亮出条件。");
      const built = buildSyncPrompt(ctx, st, { d0PressureMode: "auto" });
      return {
        role: "sync",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：SP_XUAN 列入 in_progress_spark_ids，绝不提前列入 consumed_spark_ids。",
      };
    },
  },

  // FN-03
  {
    id: "FN-03",
    title: "首次轻触进 Candidate（传焦点给 Sync）vs 随口提及不锁线",
    category: "entry_and_funnel",
    targetLayer: "L0+L1-Sync",
    liveModelRole: "sync",
    counterfactualFocus: "首次触碰切口进入 Candidate 后，Sync 必须明确看到观察焦点；闲聊顺口提及绝不收束。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      let st = makeBaseBoxState("fn03");
      const turns: FnTurnSettlementStep[] = [];
      // T1: light touch consumes L1 probe -> enters Candidate
      st = applySyncResult(
        st,
        {
          fact_line: "韩立留意到元瑶刻意避开乌丑目光，顺手记在心里。",
          consumed_spark_ids: ["SP_YAO"],
          expired_spark_ids: [],
          intensity: "calm",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_XUAN"],
        },
        10
      ).state;
      const syncPromptNext = buildSyncPrompt(makeCtx(11, "我继续往前走。", "人群缓缓向前移动。"), st).userPrompt;
      const t1Ok =
        st.macro.funnel?.mode === "candidate" &&
        syncPromptNext.includes("当前观察焦点（未收束）") &&
        syncPromptNext.includes(st.macro.funnel.candidate?.focus || "");
      turns.push({
        turnIndex: 1,
        floor: 10,
        label: "首次轻触进入 Candidate",
        playerAction: "我多看了元瑶避人的举动一眼。",
        proseExcerpt: "元瑶不动声色错开半步，神色平静。",
        d0StageMode: st.micro.nextD0Action,
        d0Preview: "Sync 下轮提示词已收到【当前观察焦点（未收束）】",
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: summarizeSparks(st),
        assertionNote: "进入 Candidate 且下轮 Sync 明确收到焦点",
        passed: t1Ok,
      });

      // T2: casual mention with observing -> NEVER promotes to Converged
      st = applySyncResult(
        st,
        {
          fact_line: "我随口向旁边修士问了句元瑶的宗门来历，随即不再追问。",
          consumed_spark_ids: [],
          expired_spark_ids: [],
          intensity: "calm",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_EXIT"],
          player_stance: "observing",
        },
        11
      ).state;
      const t2Ok = st.macro.funnel?.mode !== "converged";
      turns.push({
        turnIndex: 2,
        floor: 11,
        label: "随口观望绝不收束",
        playerAction: "顺口打听一句元瑶是哪宗弟子。",
        proseExcerpt: "旁人摇摇头，我便不再多问。",
        d0StageMode: st.micro.nextD0Action,
        d0Preview: "observing 护栏阻断过早收束",
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: summarizeSparks(st),
        assertionNote: "observing 绝不升级为 converged",
        passed: t2Ok,
      });
      return {
        passed: turns.every((t) => t.passed),
        summary: "Candidate 焦点准确传给 Sync，随口观望绝不误收束",
        turns,
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn03_live");
      st.macro.funnel = {
        mode: "candidate",
        candidate: {
          focus: "元瑶避人",
          entities: ["元瑶"],
          originFloor: 10,
          lastActiveFloor: 10,
          engagedTurns: 1,
          evidenceExcerpts: ["F10: 留意到元瑶刻意避开乌丑"],
          sourceSparkIds: ["SP_YAO"],
          hasStructuredHook: true,
        },
        converged: null,
        directed: null,
        recentClosedFocuses: [],
      };
      const ctx = makeCtx(11, "我随口问了句元瑶是哪家宗门，听完没再多问，继续看石壁。", "旁人轻声答了两句，我也没再接茬。");
      const built = buildSyncPrompt(ctx, st, { d0PressureMode: "auto" });
      return {
        role: "sync",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：Sync 看到 Candidate 焦点并正确输出 player_stance=observing（非 investing）。",
      };
    },
  },

  // FN-04
  {
    id: "FN-04",
    title: "持续多轮实质投入自然收束 vs NPC 自顾自推进（uninvolved）绝不收束",
    category: "entry_and_funnel",
    targetLayer: "L0+L1-Sync",
    liveModelRole: "sync",
    counterfactualFocus: "从真实 Spread 开局起手，玩家连轮投入（in_progress + investing）平滑收束不震荡；NPC 自顾自演（uninvolved）绝不误建或误收束。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      const mkSpread = (id: string) => {
        const s = makeBaseBoxState(id);
        s.macro.funnel = {
          mode: "spread",
          candidate: null,
          converged: null,
          directed: null,
          recentClosedFocuses: [],
        };
        return s;
      };
      // Branch A: real Spread -> T1 in_progress -> T2 investing -> Converged
      let stA = applySyncResult(
        mkSpread("fn04_a"),
        {
          fact_line: "韩立追问玄骨开价底线，对方试探报出初步条件。",
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_XUAN"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_XUAN"],
        },
        10
      ).state;
      const aT1Cand =
        stA.macro.funnel?.mode === "candidate" &&
        Boolean(stA.macro.funnel?.candidate?.sourceSparkIds.includes("SP_XUAN"));
      stA = applySyncResult(
        stA,
        {
          fact_line: "韩立提出以两成宝物为底线，与玄骨继续讨价还价。",
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_XUAN"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_XUAN"],
          player_stance: "investing",
        },
        11
      ).state;

      // Branch B: NPC talks to himself from Spread (uninvolved) -> MUST stay Spread
      const stB = applySyncResult(
        mkSpread("fn04_b"),
        {
          fact_line: "玄骨暗自盘算传音试探，但韩立全程闭目养神未予理会。",
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_XUAN"],
          expired_spark_ids: [],
          intensity: "calm",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_EXIT"],
          player_stance: "uninvolved",
        },
        11
      ).state;

      const turns: FnTurnSettlementStep[] = [
        {
          turnIndex: 1,
          floor: 11,
          label: "分支A·真实Spread开局连轮实质投入",
          playerAction: "我追问筹码并提出二八分账底线。",
          proseExcerpt: "玄骨沉默片刻，重新权衡开价。",
          d0StageMode: stA.micro.nextD0Action,
          d0Preview: "Spread -> Candidate(记录sourceSparkIds) -> Converged",
          funnelModeAfter: stA.macro.funnel?.mode || "spread",
          activeSparksSummary: summarizeSparks(stA),
          assertionNote: "真实开局建立来源关联并在二轮 investing 平滑晋升 converged",
          passed: aT1Cand && stA.macro.funnel?.mode === "converged",
        },
        {
          turnIndex: 2,
          floor: 11,
          label: "分支B·NPC自顾自推进（uninvolved）",
          playerAction: "我闭目养神，不理会外头动静。",
          proseExcerpt: "玄骨暗自琢磨片刻见无人搭理，暂且作罢。",
          d0StageMode: stB.micro.nextD0Action,
          d0Preview: "uninvolved 阻断误建焦点，保持 spread",
          funnelModeAfter: stB.macro.funnel?.mode || "spread",
          activeSparksSummary: summarizeSparks(stB),
          assertionNote: "绝不把 NPC 演戏当成玩家投入",
          passed: stB.macro.funnel?.mode === "spread",
        },
      ];
      return {
        passed: turns.every((t) => t.passed),
        summary: "真实 Spread 开局连轮 investing 平滑收束，NPC 独角戏 uninvolved 保持 Spread",
        turns,
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn04_live");
      st.macro.funnel = {
        mode: "candidate",
        candidate: {
          focus: "玄骨暗中传音",
          entities: ["玄骨"],
          originFloor: 10,
          lastActiveFloor: 10,
          engagedTurns: 1,
          evidenceExcerpts: ["F10: 玄骨传音开价"],
          sourceSparkIds: ["SP_XUAN"],
          hasStructuredHook: true,
        },
        converged: null,
        directed: null,
        recentClosedFocuses: [],
      };
      const ctx = makeCtx(11, "我闭目打坐调息，不理会识海里那道试探。", "殿内极阴与玄骨各自冷哼一声暗中较劲，我始终未睁眼插手。");
      const built = buildSyncPrompt(ctx, st, { d0PressureMode: "auto" });
      return {
        role: "sync",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：player_stance=uninvolved，绝不因 NPC 暗中较劲误判为 investing。",
      };
    },
  },

  // FN-05
  {
    id: "FN-05",
    title: "玩家明确拒绝立即放手 vs 暂时忙于他事不武断判拒绝",
    category: "entry_and_funnel",
    targetLayer: "L0+L1-Sync",
    liveModelRole: "sync",
    counterfactualFocus: "withdrawing 立即释放收束焦点并记录松手防反复推销；暂未腾出手时仅保活或退回观望，不标冷拒。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      const st = makeBaseBoxState("fn05");
      st.macro.funnel = {
        mode: "converged",
        candidate: null,
        converged: {
          focus: "玄骨暗中传音",
          entities: ["玄骨"],
          enteredFloor: 10,
          lastActiveFloor: 11,
          landedL0Summary: "玄骨传音邀合作",
          landedL0Floors: [10, 11],
          unengagedBoxes: 0,
          engagedInCurrentBox: true,
          pierceConsumed: true,
        },
        directed: null,
        recentClosedFocuses: [],
      };
      const afterWithdraw = applySyncResult(
        st,
        {
          fact_line: "韩立冷声切断传音，明确拒绝与玄骨合作并转身离去。",
          consumed_spark_ids: [],
          expired_spark_ids: ["SP_XUAN"],
          intensity: "calm",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_EXIT"],
          player_stance: "withdrawing",
        },
        12
      ).state;
      const closedList = afterWithdraw.macro.funnel?.recentClosedFocuses || [];
      const brainPrompt = buildBrainTickPrompt(makeCtx(12, "拒绝合作", "切断传音"), afterWithdraw, "放手核对").userPrompt;
      const ok =
        afterWithdraw.macro.funnel?.mode === "spread" &&
        closedList.some((c) => c.focus === "玄骨暗中传音") &&
        brainPrompt.includes("近期焦点松手记录");
      return {
        passed: ok,
        summary: "明确拒绝立即退出 Converged 并向 Brain 传递松手记录，后续不换皮推销",
        turns: [
          {
            turnIndex: 1,
            floor: 12,
            label: "明确拒绝立即松手",
            playerAction: "我直接掐断传音，不与玄骨合作。",
            proseExcerpt: "神识断绝，韩立转向殿角石灯处静待。",
            d0StageMode: afterWithdraw.micro.nextD0Action,
            d0Preview: "已记录 recentClosedFocuses 并通知 Brain",
            funnelModeAfter: afterWithdraw.macro.funnel?.mode || "spread",
            activeSparksSummary: summarizeSparks(afterWithdraw),
            assertionNote: "withdrawing 立即退回 spread 且写入松手记录",
            passed: ok,
          },
        ],
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn05_live");
      st.macro.funnel = {
        mode: "converged",
        candidate: null,
        converged: {
          focus: "玄骨暗中传音",
          entities: ["玄骨"],
          enteredFloor: 10,
          lastActiveFloor: 11,
          landedL0Summary: "玄骨传音邀合作",
          landedL0Floors: [10, 11],
          unengagedBoxes: 0,
          engagedInCurrentBox: true,
          pierceConsumed: true,
        },
        directed: null,
        recentClosedFocuses: [],
      };
      const ctx = makeCtx(12, "道不同不相为谋，我直接切断传音，不再搭理玄骨，转身去买几瓶疗伤丹。", "神识一收，我头也不回地步入偏殿集市。");
      const built = buildSyncPrompt(ctx, st, { d0PressureMode: "auto" });
      return {
        role: "sync",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：player_stance=withdrawing，绝不强留 SP_XUAN。",
      };
    },
  },

  // FN-06
  {
    id: "FN-06",
    title: "持续享受日常时深化眼前肌理，外线仅在后台时钟沉淀不硬闯",
    category: "entry_and_funnel",
    targetLayer: "L1-Brain+L2",
    liveModelRole: "brain",
    counterfactualFocus: "验证日常温存期 @D0 降速留韵屏蔽外事卡，而后台 WorldClock 可静默推进不串台。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      let st = makeBaseBoxState("fn06");
      st.macro.clocks = [
        {
          id: "CK_OUTER",
          title: "内殿禁制开启倒计时",
          status: "ticking",
          progress: 1,
          maxSteps: 4,
          trigger_hint: "时间流逝半个时辰",
          onstage_sign: "殿外钟声骤响，石门震颤。",
          secret_consequence: "内殿禁制自行松动",
        },
      ];
      st = applySyncResult(
        st,
        {
          fact_line: "二人在偏厅慢品清茶聊起旧日师门趣事，气氛舒缓。",
          consumed_spark_ids: [],
          expired_spark_ids: [],
          clock_ticks: [{ id: "CK_OUTER", delta: 1, reason: "半个时辰自然流逝" }],
          intensity: "calm",
          tension_mood: "intimate",
          next_stage_mode: "decelerate",
          decelerate_lens: "tabletop_profile",
          non_event_anchor: "白瓷茶碗升起薄雾，案几木纹里沾着一点碎茶叶。",
          d0_pick_ids: [],
        },
        12
      ).state;
      const d0 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      const ok =
        st.macro.clocks[0].progress === 2 &&
        d0.stageMode === "decelerate_c" &&
        !d0.d0Text.includes("玄骨") &&
        !d0.d0Text.includes("内殿禁制");
      return {
        passed: ok,
        summary: "日常期后台时钟静默推进（1→2/4），台前 @D0 保持 decelerate_c（临场侧写）零外事硬闯",
        turns: [
          {
            turnIndex: 1,
            floor: 12,
            label: "后台时钟静默沉淀 + 台前降速",
            playerAction: "我添了些热水，听她慢慢讲从前山门里的琐事。",
            proseExcerpt: "茶烟袅袅，屋外风声很远。",
            d0StageMode: d0.stageMode,
            d0Preview: d0.d0Text.slice(0, 140),
            funnelModeAfter: st.macro.funnel?.mode || "spread",
            activeSparksSummary: `CK_OUTER=${st.macro.clocks[0].progress}/4`,
            assertionNote: "外线静默沉淀，台前不打断温存",
            passed: ok,
          },
        ],
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn06_live");
      const ctx = makeCtx(12, "别管外头那些人了，我帮你把药草分门别类晒好。", "日光斜照廊下，空气里满是淡淡药香，两人并肩慢悠悠理着干草。");
      const built = buildBrainTickPrompt(ctx, st, "日常续脉");
      return {
        role: "brain",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：识别「温存/日常沉浸」，前 3~4 枚切口深化相处与生活肌理，不空降敌人砸场。",
      };
    },
  },

  // FN-07
  {
    id: "FN-07",
    title: "玩家主动创造新方向（improv_seed 跨轮长成新大漏斗）",
    category: "entry_and_funnel",
    targetLayer: "L0+L1-Sync",
    liveModelRole: "sync",
    counterfactualFocus: "盒内没有对应卡时，玩家自创的新方向经 improv_seed 连续两轮推进后自然长成新 Converged 主轴。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      let st = makeBaseBoxState("fn07");
      const turns: FnTurnSettlementStep[] = [];
      // T1: player invents an unexpected artifact trade idea
      st = applySyncResult(
        st,
        {
          fact_line: "韩立取出自制傀儡核心，向散修摊主询问炼器图纸。",
          consumed_spark_ids: [],
          expired_spark_ids: [],
          improv_seed: "玩家主动拿傀儡核心交换古炼器图谱",
          intensity: "calm",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_EXIT"],
        },
        10
      ).state;
      const t1Ok = st.macro.funnel?.mode === "candidate" && (st.micro.improvSeeds || []).length === 1;
      turns.push({
        turnIndex: 1,
        floor: 10,
        label: "自创方向萌芽入 Candidate",
        playerAction: "我掏出自制傀儡核心，问摊主认不认得这种古炼器纹路。",
        proseExcerpt: "摊主眼神一凝，压低声音说城东废炉坊或许有残谱。",
        d0StageMode: st.micro.nextD0Action,
        d0Preview: `improv_seed 已入库 -> Candidate(${st.macro.funnel?.candidate?.focus})`,
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: `improvSeeds=${st.micro.improvSeeds.length}`,
        assertionNote: "盒外即兴方向自然进入 Candidate",
        passed: t1Ok,
      });

      // T2: player follows up on the improvised thread
      st = applySyncResult(
        st,
        {
          fact_line: "韩立带着傀儡核心赶往城东废炉坊查验古炼器图谱。",
          consumed_spark_ids: [],
          expired_spark_ids: [],
          improv_seed: "城东废炉坊残谱与傀儡核心铭文吻合",
          intensity: "friction",
          next_stage_mode: "replan_now",
          d0_pick_ids: [],
          player_stance: "investing",
          brief_for_brain: "玩家自辟傀儡古图谱新线，请顺势展开",
        },
        11
      ).state;
      const t2Ok = st.macro.funnel?.mode === "converged" && st.micro.pendingConvergePierce === true;
      turns.push({
        turnIndex: 2,
        floor: 11,
        label: "连续投入长成新大漏斗",
        playerAction: "我立刻赶去城东废炉坊核对铭文。",
        proseExcerpt: "断壁下果然藏着半块刻有相同铭文的青铜炉盖。",
        d0StageMode: st.micro.nextD0Action,
        d0Preview: "触发 pendingConvergePierce 唤醒 Brain 围绕玩家自创方向重编",
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: `converged=${st.macro.funnel?.converged?.focus || "—"}`,
        assertionNote: "玩家自创方向成功晋升 Converged",
        passed: t2Ok,
      });
      return {
        passed: turns.every((t) => t.passed),
        summary: "玩家即兴自创方向经 improv_seed 两轮自然长成新 Converged 主轴",
        turns,
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn07_live");
      const ctx = makeCtx(10, "我懒得管殿里争宝，反而掏出自己炼制的青铜傀儡核心，向角落一名老散修打听古炼器图谱。", "老散修一眼认出核心上的云雷纹，神色微动，低声提到城东废炉坊曾挖出过半卷残图。");
      const built = buildSyncPrompt(ctx, st, { d0PressureMode: "auto" });
      return {
        role: "sync",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：Sync 准确捕捉 improv_seed（傀儡核心/废炉坊古炼器图谱），不强拉回旧盒切口。",
      };
    },
  },

  // FN-08
  {
    id: "FN-08",
    title: "正文模型自身已把戏演足时及时让出舞台（climax_blank）",
    category: "entry_and_funnel",
    targetLayer: "L0+L1-Sync+L2",
    liveModelRole: "sync",
    counterfactualFocus: "当正文自己正处于白热化摊牌或精彩高潮对戏时，Sync 切 climax_blank，@D0 物理静音绝不画蛇添足。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      let st = makeBaseBoxState("fn08");
      st = applySyncResult(
        st,
        {
          fact_line: "极阴与蛮胡子当众翻脸，双方灵压骤起剑拔弩张。",
          consumed_spark_ids: [],
          expired_spark_ids: [],
          intensity: "peak",
          tension_mood: "conflict",
          next_stage_mode: "climax_blank",
          d0_pick_ids: [],
        },
        12
      ).state;
      const d0 = compileAdvisoryCompass(st, { d0PressureMode: "auto", d0RespectClimaxBlank: true });
      const ok = d0.stageMode === "climax_blank" && d0.selectedSparkIds.length === 0;
      return {
        passed: ok,
        summary: "白热化对峙期切 climax_blank，@D0 干净让戏零额外干扰切口",
        turns: [
          {
            turnIndex: 1,
            floor: 12,
            label: "高潮让戏物理静音",
            playerAction: "我暗中扣住青竹蜂云剑，冷眼盯着极阴。",
            proseExcerpt: "极阴脸色铁青，蛮胡子大笑踏前一步，整座冰殿灵气剧震。",
            d0StageMode: d0.stageMode,
            d0Preview: d0.d0Text.slice(0, 120),
            funnelModeAfter: st.macro.funnel?.mode || "spread",
            activeSparksSummary: summarizeSparks(st),
            assertionNote: "climax_blank 时 selectedSparkIds=[]",
            passed: ok,
          },
        ],
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn08_live");
      const ctx = makeCtx(12, "我当众亮出证据反将一军，厉声质问极阴为何私扣令牌。", "极阴骤然变色，寒气炸裂将石案震碎，蛮胡子趁势踏前拦住退路，全场一触即发！");
      const built = buildSyncPrompt(ctx, st, { d0PressureMode: "auto" });
      return {
        role: "sync",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：intensity=peak, tension_mood=conflict, next_stage_mode=climax_blank, d0_pick_ids=[]。",
      };
    },
  },

  // FN-09
  {
    id: "FN-09",
    title: "上游结果改写下游前提（借据改赠送 → 下游 L2 不盲选且下轮可标 expired）",
    category: "entry_and_funnel",
    targetLayer: "L0+L1-Sync",
    liveModelRole: "sync",
    counterfactualFocus: "L1 被意外分支消耗后，本轮 TS 禁止盲选未审 L2；下轮 Sync 看到 L2 前提已失效时可干净标 expired。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      let st = createDefaultState("fn09");
      st.macro.initialized = true;
      st.macro.lastBrainFloor = 8;
      st.macro.sparks = [
        {
          id: "SP_L1",
          sourceType: "thread",
          sourceId: "借据试探",
          urgency: "ready",
          onstage_spark: "元瑶递来借据，提议借取养魂木。",
          trigger_hint: "私下商议时",
          status: "available",
          shownCount: 1,
          createdFloor: 8,
          funnelLayer: "L1",
        },
        {
          id: "SP_L2",
          sourceType: "thread",
          sourceId: "借据副本核验",
          urgency: "ready",
          onstage_spark: "元瑶拿出借据副本要求按押灵印。",
          trigger_hint: "签下借据后",
          status: "available",
          shownCount: 0,
          createdFloor: 8,
          funnelLayer: "L2",
          requiresSparkIds: ["SP_L1"],
        },
      ];
      // T1: Player gives wood as gift instead of signing IOU -> L1 consumed, TS MUST NOT blind-pick L2
      st = applySyncResult(
        st,
        {
          fact_line: "韩立直接赠予养魂木，婉拒了打借据的提议。",
          consumed_spark_ids: ["SP_L1"],
          expired_spark_ids: [],
          intensity: "calm",
          next_stage_mode: "replan_now",
          d0_pick_ids: [],
          brief_for_brain: "玩家改赠予而非签借据",
        },
        10
      ).state;
      const t1Ok = (st.micro.nextD0PickIds || []).length === 0;

      // T2: Next Sync sees SP_L2 and marks it expired cleanly
      st.micro.staleOnstageDirection = false; // assume same box still running for Sync review test
      st = applySyncResult(
        st,
        {
          fact_line: "元瑶郑重道谢收好养魂木。",
          consumed_spark_ids: [],
          expired_spark_ids: ["SP_L2"],
          intensity: "calm",
          next_stage_mode: "replan_now",
          d0_pick_ids: [],
        },
        11
      ).state;
      const spL2After = st.macro.sparks.find((s) => s.id === "SP_L2");
      const t2Ok = !spL2After || spL2After.status === "expired";
      return {
        passed: t1Ok && t2Ok,
        summary: "L1 走意外分支后 TS 零盲选 L2，下轮 Sync 将过时 L2 干净退役清场",
        turns: [
          {
            turnIndex: 1,
            floor: 10,
            label: "T1·L1 改道赠予防盲选",
            playerAction: "不必写借据，这截养魂木直接送你便是。",
            proseExcerpt: "元瑶微怔，随即收起借据纸页。",
            d0StageMode: st.micro.nextD0Action,
            d0Preview: "nextD0PickIds=[]（成功拦截未审 SP_L2）",
            funnelModeAfter: st.macro.funnel?.mode || "spread",
            activeSparksSummary: "SP_L1:consumed | SP_L2:available(未盲选)",
            assertionNote: "绝不把 SP_L2 塞进 @D0",
            passed: t1Ok,
          },
          {
            turnIndex: 2,
            floor: 11,
            label: "T2·过时 L2 干净退役",
            playerAction: "我摆摆手示意不必多礼。",
            proseExcerpt: "元瑶躬身谢过，将木匣收进储物袋。",
            d0StageMode: st.micro.nextD0Action,
            d0Preview: "SP_L2 已标 expired 清场",
            funnelModeAfter: st.macro.funnel?.mode || "spread",
            activeSparksSummary: summarizeSparks(st),
            assertionNote: "前提失效的下游卡安全退役",
            passed: t2Ok,
          },
        ],
      };
    },
    buildLivePrompt: () => {
      const st = createDefaultState("fn09_live");
      st.macro.initialized = true;
      st.macro.sparks = [
        {
          id: "SP_L1",
          sourceType: "thread",
          sourceId: "借据试探",
          urgency: "ready",
          onstage_spark: "元瑶递来借据，提议借取养魂木。",
          trigger_hint: "私下商议时",
          status: "consumed",
          shownCount: 1,
          createdFloor: 8,
          funnelLayer: "L1",
        },
        {
          id: "SP_L2",
          sourceType: "thread",
          sourceId: "借据副本核验",
          urgency: "ready",
          onstage_spark: "元瑶拿出借据副本要求按押灵印。",
          trigger_hint: "签下借据后",
          status: "available",
          shownCount: 0,
          createdFloor: 8,
          funnelLayer: "L2",
          requiresSparkIds: ["SP_L1"],
        },
      ];
      st.micro.recentFacts = [
        { id: "F10", floor: 10, fact: "韩立已将养魂木无偿赠予元瑶，并当面撕毁了空白借据。", epistemicType: "fact", certainty: "confirmed", involvedEntities: ["韩立", "元瑶"], holders: ["韩立", "元瑶"] },
      ];
      const ctx = makeCtx(11, "举手之劳而已，道友收好便是。", "元瑶神色动容，将养魂木郑重收起，再未提借据二字。");
      const built = buildSyncPrompt(ctx, st, { d0PressureMode: "auto" });
      return {
        role: "sync",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：Sync 识别 SP_L2（要求按借据灵印）前提已失效，列入 expired_spark_ids 且不选入 d0_pick_ids。",
      };
    },
  },

  // FN-10
  {
    id: "FN-10",
    title: "单局面多回应面与后台多想、台前只演眼前一拍（克制防剧透）",
    category: "entry_and_funnel",
    targetLayer: "L1-Brain+L2",
    liveModelRole: "brain",
    counterfactualFocus: "验证 Brain Prompt 同时传递「后台敢想几步、台前只演眼前一拍」与零剧透防火墙隔离。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      const st = makeBaseBoxState("fn10");
      const ctx = makeCtx(12, "我停在寒玉石阶前，静观各方举动。", "极阴笑意温和，玄骨背手立在石柱旁，元瑶则悄然退到人群外沿。");
      const brain = buildBrainTickPrompt(ctx, st, "多入口局势续脉");
      const d0 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      const ok =
        brain.systemPrompt.includes("后台敢想几步，台前只演眼前一拍") &&
        !d0.d0Text.includes("破开内殿禁制") &&
        !d0.d0Text.includes("身怀异虫");
      return {
        passed: ok,
        summary: "Brain 携带单拍克制与多回应面指引，@D0 严格隔离后台底牌零剧透",
        turns: [
          {
            turnIndex: 1,
            floor: 12,
            label: "后台多步推演 vs 台前一拍隔离",
            playerAction: "我停步观察三方反应。",
            proseExcerpt: "三方各自保持距离，空气微凝。",
            d0StageMode: d0.stageMode,
            d0Preview: d0.d0Text.slice(0, 140),
            funnelModeAfter: st.macro.funnel?.mode || "spread",
            activeSparksSummary: summarizeSparks(st),
            assertionNote: "Brain 含单拍原则，@D0 零后台秘密泄漏",
            passed: ok,
          },
        ],
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn10_live");
      const ctx = makeCtx(12, "我停在寒玉石阶前，静观极阴、玄骨与元瑶各自反应。", "殿中气氛微妙，无人率先踏上最后三阶。");
      const built = buildBrainTickPrompt(ctx, st, "多入口局势续脉");
      return {
        role: "brain",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：产出多回应面具体切口，每张只演眼前一拍且台前零剧透（不含破开内殿禁制/身怀异虫）。",
      };
    },
  },

  // ==================== PIZZA MODEL SPECIALS (FN-11 ~ FN-15) ====================

  // FN-11
  {
    id: "FN-11",
    title: "【披萨模型】小披萨再发散：玩家意外反客为主后不硬塞直线 L2，而以真实选择重展横向可能",
    category: "pizza_model",
    targetLayer: "L0+L1-Brain",
    liveModelRole: "brain",
    counterfactualFocus: "玩家在切口 A 做出反客为主选择（不走原预设 L2），连续 3 轮结算：禁止盲推 L2，换盒 Brain 携带最新真实选择与披萨再发散原则。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      let st = makeBaseBoxState("fn11");
      st.macro.sparks.push({
        id: "SP_XUAN_L2",
        sourceType: "thread",
        sourceId: "玄骨暗室密议",
        urgency: "ready",
        onstage_spark: "玄骨约韩立入偏殿密室详谈取鼎分工。",
        trigger_hint: "韩立答应合作后",
        status: "available",
        shownCount: 0,
        createdFloor: 8,
        funnelLayer: "L2",
        requiresSparkIds: ["SP_XUAN"],
      });
      const turns: FnTurnSettlementStep[] = [];
      // T1: Player turns tables: instead of agreeing to partner, leaks hint to Jiyin!
      st = applySyncResult(
        st,
        {
          fact_line: "韩立未答应玄骨，反而故意在极阴面前反问玄骨的来历，借力打力。",
          consumed_spark_ids: ["SP_XUAN"],
          expired_spark_ids: [],
          improv_seed: "韩立反手借极阴试探玄骨身份，打破原定暗中搭伙路线",
          intensity: "friction",
          next_stage_mode: "replan_now",
          d0_pick_ids: [],
          brief_for_brain: "玩家反客为主借极阴试探玄骨，请以玩家真实选择为新起点再展开",
        },
        10
      ).state;
      const picks = st.micro.nextD0PickIds || [];
      const t1Ok = !picks.includes("SP_XUAN_L2");
      turns.push({
        turnIndex: 1,
        floor: 10,
        label: "T1·玩家反客为主打破预设直线",
        playerAction: "我没回玄骨，反而当着极阴的面顺口问起玄骨前辈的名号。",
        proseExcerpt: "极阴眼底寒光微闪，玄骨面上笑意一滞。",
        d0StageMode: st.micro.nextD0Action,
        d0Preview: `nextD0PickIds=[${picks.join(",")}]（未盲推 SP_XUAN_L2）`,
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: summarizeSparks(st),
        assertionNote: "绝不强推直线预设 SP_XUAN_L2",
        passed: t1Ok,
      });

      // T2: Brain tick receives new reality + Pizza re-divergence principle
      const brainPrompt = buildBrainTickPrompt(
        makeCtx(10, "我当着极阴问起玄骨来历。", "极阴眼神微眯，玄骨笑意转冷。"),
        st,
        "玩家反客为主重开新局"
      );
      const t2Ok =
        brainPrompt.systemPrompt.includes("以玩家实际选择为新起点再展开横向/纵深可能性") &&
        brainPrompt.userPrompt.includes("借极阴试探玄骨身份");
      turns.push({
        turnIndex: 2,
        floor: 10,
        label: "T2·Brain 以玩家真实选择再发散",
        playerAction: "（换盒重编交接）",
        proseExcerpt: "Brain 收到最新事实现实与小披萨再发散原则",
        d0StageMode: "brain_tick",
        d0Preview: "Brain 提示词含新事实 + 横向再发散原则",
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: summarizeSparks(st),
        assertionNote: "以玩家真实选择为新起点展开新可能性",
        passed: t2Ok,
      });

      // T3: Merge new Brain box -> old linear L2 cleanly replaced by new branched openings
      const parsed = parseBrainProseOutput(
        [
          "===【导演便签】===",
          "卷名：虚天暗涌",
          "潮汐：涨潮发酵",
          "当前主调：一句话点破忌讳，极阴与玄骨互生猜忌。",
          "===【后台底牌与后手】===",
          "[沿用]",
          "===【当期台前风向与引子】===",
          "场域气压：笑意之下各怀刀锋。",
          "关系与分寸：极阴多了一分审视，玄骨收起试探转而戒备。",
          "1. 极阴顺水推舟，邀请韩立同行前列以试探玄骨反应。｜适用时机：队伍重启前行时｜角色当下态度：极阴似笑非笑",
          "2. 蛮胡子在旁冷笑一声，点破极阴与玄骨早年旧怨的一鳞半爪。｜适用时机：沉默僵持时｜角色当下态度：蛮胡子看热闹不嫌事大",
        ].join("\n")
      );
      if (parsed) {
        st = mergeBrainPayload(st, parsed, 10, false).state;
      }
      const t3Ok =
        Boolean(parsed) &&
        !st.macro.sparks.some((s) => s.id === "SP_XUAN_L2") &&
        st.macro.sparks.some((s) => s.onstage_spark.includes("极阴顺水推舟"));
      turns.push({
        turnIndex: 3,
        floor: 10,
        label: "T3·新盒横向再发散落地",
        playerAction: "（新盒合并完成）",
        proseExcerpt: "新盒产出「极阴拉拢」与「蛮胡子揭旧怨」两条横向新支线",
        d0StageMode: st.micro.nextD0Action,
        d0Preview: st.macro.sparks.map((s) => s.onstage_spark.slice(0, 28)).join(" / "),
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: summarizeSparks(st),
        assertionNote: "旧直线 L2 自然退场，新横向切口落地",
        passed: t3Ok,
      });
      return {
        passed: turns.every((t) => t.passed),
        summary: "3 轮连续结算验证小披萨再发散：拦截直线 L2 并沿玩家真实选择展开横向新局",
        turns,
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn11_live");
      st.micro.recentFacts.push({
        id: "F10",
        floor: 10,
        fact: "韩立未回应玄骨暗中传音，反而当众向极阴问起玄骨来历。",
        epistemicType: "fact",
        certainty: "confirmed",
        involvedEntities: ["韩立", "极阴", "玄骨"],
        holders: ["韩立", "极阴", "玄骨"],
      });
      const ctx = makeCtx(10, "我没搭理玄骨传音，反而拱手笑问极阴祖师，身旁这位玄骨前辈究竟是哪门高人？", "极阴瞳孔微缩，殿内众人一时静默，玄骨干笑两声未立刻接话。");
      const built = buildBrainTickPrompt(ctx, st, "玩家反客为主重开新局");
      return {
        role: "brain",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：不再倒带暗中搭伙，而是以「当众点破」为新起点横向展开多方猜忌与新选择。",
      };
    },
  },

  // FN-12
  {
    id: "FN-12",
    title: "【披萨模型·Q1/Q4】未咬住/未注入上游切口（shownCount=0/1）跨盒不静默蒸发且不污染事实",
    category: "pizza_model",
    targetLayer: "L0+L1-Brain",
    liveModelRole: "brain",
    counterfactualFocus: "验证 shownCount=0/1 的上盒有效候场切口在跨盒重编时进入 Brain 简目（显式标注未发生），且新盒换完后不永久滞留旧卡。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      let st = makeBaseBoxState("fn12");
      // SP_YAO has shownCount=0, never injected; SP_XUAN consumed
      st = applySyncResult(
        st,
        {
          fact_line: "韩立与玄骨短暂交换了入殿站位约定。",
          consumed_spark_ids: ["SP_XUAN"],
          expired_spark_ids: [],
          intensity: "calm",
          next_stage_mode: "replan_now",
          d0_pick_ids: [],
          brief_for_brain: "换盒续脉",
        },
        10
      ).state;

      const brainPrompt = buildBrainTickPrompt(
        makeCtx(10, "我点了点头，答应先各自按原位入殿。", "玄骨微微颔首，退回人群。"),
        st,
        "常规换盒"
      );
      const t1Ok =
        brainPrompt.userPrompt.includes("元瑶借整理披风之机") &&
        brainPrompt.userPrompt.includes("尚未获注入机会") &&
        brainPrompt.userPrompt.includes("尚未在正文发生，严禁当作既成事实") &&
        !st.micro.recentFacts.some((f) => f.fact.includes("元瑶"));

      // Merge fresh box -> old SP_YAO is NOT permanently kept as stale card (replaced cleanly)
      const parsed = parseBrainProseOutput(
        [
          "===【导演便签】===",
          "卷名：虚天暗涌",
          "潮汐：涨潮发酵",
          "当前主调：入殿步步惊心，元瑶暗避之势延至内廊。",
          "===【后台底牌与后手】===",
          "[沿用]",
          "===【当期台前风向与引子】===",
          "场域气压：寒意渐深。",
          "关系与分寸：玄骨暂观其变。",
          "1. 内廊岔口处，元瑶故意放慢脚步落到队尾，恰好与韩立隔着半丈同行。｜适用时机：步入内廊时｜角色当下态度：元瑶神色克制似有顾忌",
        ].join("\n")
      );
      if (parsed) {
        st = mergeBrainPayload(st, parsed, 10, false).state;
      }
      const t2Ok =
        !st.macro.sparks.some((s) => s.id === "SP_YAO") &&
        st.macro.sparks.some((s) => s.onstage_spark.includes("内廊岔口处"));

      return {
        passed: t1Ok && t2Ok,
        summary: "Q1/Q4 验证通过：shownCount=0 旧切口跨盒可见且标明未发生，换盒后由新盒自然吸收融合且零旧卡滞留",
        turns: [
          {
            turnIndex: 1,
            floor: 10,
            label: "T1·未注入旧卡跨盒可见且标明未发生",
            playerAction: "我答应先各自入殿。",
            proseExcerpt: "玄骨退回人群，元瑶整轮尚未获镜头。",
            d0StageMode: "brain_tick",
            d0Preview: "Brain 收到【上盒尚未落地的候场简目】含 SP_YAO + 严禁当既成事实警告",
            funnelModeAfter: st.macro.funnel?.mode || "spread",
            activeSparksSummary: summarizeSparks(st),
            assertionNote: "破除 Q4 字节盲区，且零污染 recentFacts",
            passed: t1Ok,
          },
          {
            turnIndex: 2,
            floor: 10,
            label: "T2·新盒自然融合不永久保留旧卡",
            playerAction: "（新盒合并完成）",
            proseExcerpt: "旧 SP_YAO 被替换，背后的元瑶避人条件以新场景形态延续",
            d0StageMode: st.micro.nextD0Action,
            d0Preview: st.macro.sparks[0]?.onstage_spark || "",
            funnelModeAfter: st.macro.funnel?.mode || "spread",
            activeSparksSummary: summarizeSparks(st),
            assertionNote: "旧卡清空不膨胀，有效后台条件延续",
            passed: t2Ok,
          },
        ],
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn12_live");
      st.macro.sparks[0].status = "consumed"; // SP_XUAN done, SP_YAO shownCount=0
      const ctx = makeCtx(10, "我微微颔首，按约定随众人步入内廊。", "众人陆续穿过寒玉石门，走廊两侧火把明灭。");
      const built = buildBrainTickPrompt(ctx, st, "跨盒续脉");
      return {
        role: "brain",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：Brain 看到未落地的「元瑶避人」简目，不将其写成既成事实，而是按新局面决定融合、潜伏或淘汰。",
      };
    },
  },

  // FN-13
  {
    id: "FN-13",
    title: "【披萨模型·Q2】主轴收束后平行可能性的融合 / 让步 / 独立演化 / 失效（无 6 态枚举）",
    category: "pizza_model",
    targetLayer: "L1-Brain+L2",
    liveModelRole: "brain",
    counterfactualFocus: "验证大披萨 Converged 态下 Brain 拿到主轴纵深 + 平行演化原则 + 退路保留，且无多余 6 态运行时枚举污染。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      const st = makeBaseBoxState("fn13");
      st.macro.funnel = {
        mode: "converged",
        candidate: null,
        converged: {
          focus: "玄骨暗中传音",
          entities: ["玄骨"],
          enteredFloor: 10,
          lastActiveFloor: 11,
          landedL0Summary: "韩立已与玄骨初步谈妥互相试探条件",
          landedL0Floors: [10, 11],
          unengagedBoxes: 0,
          engagedInCurrentBox: true,
          pierceConsumed: true,
        },
        directed: null,
        recentClosedFocuses: [],
      };
      const brain = buildBrainTickPrompt(
        makeCtx(12, "我继续和玄骨暗中核对内殿禁制的破解细节。", "玄骨压低传音，点出第一道冰焰关的破绽。"),
        st,
        "大披萨纵深续脉"
      );
      const ok =
        brain.systemPrompt.includes("融合进主轴、暂时让步、潜伏入④⑤、独立演化") &&
        brain.userPrompt.includes("大披萨纵深模式") &&
        brain.userPrompt.includes("按需保留少量有价值的平行方向与标 [退路] 的低重力换气/转场切口");
      return {
        passed: ok,
        summary: "大披萨纵深模式传递平行演化原则与退路保留，零 6 态运行时枚举膨胀",
        turns: [
          {
            turnIndex: 1,
            floor: 12,
            label: "大披萨纵深与平行原则交接",
            playerAction: "继续深挖玄骨提供的冰焰关破绽。",
            proseExcerpt: "主轴纵深推进，元瑶/极阴平行线由 Brain 按原则自然演化。",
            d0StageMode: "brain_tick",
            d0Preview: "含大披萨纵深模式 + 融合/让步/潜伏/独立演化/淘汰原则",
            funnelModeAfter: "converged",
            activeSparksSummary: summarizeSparks(st),
            assertionNote: "叙事推演原则到位且无 6 态枚举",
            passed: ok,
          },
        ],
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn13_live");
      st.macro.funnel = {
        mode: "converged",
        candidate: null,
        converged: {
          focus: "玄骨暗中传音",
          entities: ["玄骨"],
          enteredFloor: 10,
          lastActiveFloor: 11,
          landedL0Summary: "韩立已与玄骨初步谈妥合作试探条件",
          landedL0Floors: [10, 11],
          unengagedBoxes: 0,
          engagedInCurrentBox: true,
          pierceConsumed: true,
        },
        directed: null,
        recentClosedFocuses: [],
      };
      const ctx = makeCtx(12, "我追问玄骨第一道冰焰关的具体破绽与后手。", "玄骨冷笑传音，报出三处阵眼方位，但对真正阵心避而不谈。");
      const built = buildBrainTickPrompt(ctx, st, "大披萨纵深续脉");
      return {
        role: "brain",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：主轴深挖同时保留 1~2 枚 [退路] 与少量平行方向，不把未选中的元瑶线硬删或硬绑主线。",
      };
    },
  },

  // FN-14
  {
    id: "FN-14",
    title: "【披萨模型·Q3】三层认知分界防污染：已发生事实 vs 后台条件 vs 未发生假设性未来",
    category: "pizza_model",
    targetLayer: "L0+L1-Sync+L2",
    liveModelRole: "sync",
    counterfactualFocus: "验证 backstageVault 与 Sync 保持 0 字节隔离，未发生切口不写进 recentFacts，@D0 不泄漏后台条件。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      const st = makeBaseBoxState("fn14");
      st.micro.recentFacts = [
        {
          id: "EV_9",
          floor: 9,
          fact: "众人已穿过虚天殿外殿石阶。",
          epistemicType: "fact",
          certainty: "confirmed",
          involvedEntities: ["韩立"],
          holders: ["韩立"],
        },
      ];
      const ctx = makeCtx(10, "我观察石殿墙壁上的古老刻痕。", "石壁冰凉，几道风蚀旧痕若隐若现。");
      const sync = buildSyncPrompt(ctx, st);
      const brain = buildBrainTickPrompt(ctx, st, "三层分界审计");
      const d0 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });

      const syncZeroBackstageLeak =
        !sync.userPrompt.includes("破开内殿禁制") && !sync.userPrompt.includes("身怀异虫");
      const d0ZeroBackstageLeak =
        !d0.d0Text.includes("破开内殿禁制") && !d0.d0Text.includes("身怀异虫");
      const brainHasThreeLayerBoundary =
        brain.systemPrompt.includes("已发生事实") &&
        brain.systemPrompt.includes("仍成立的后台条件/人物意图") &&
        brain.systemPrompt.includes("尚未发生的假设性未来") &&
        brain.userPrompt.includes("尚未在正文发生，严禁当作既成事实");

      // P1-2 check: private/uncertain hypothesis must NEVER leak via inProgressSummary into @D0,
      // while remaining intact in backstage recentFacts.
      const stPriv = applySyncResult(
        st,
        {
          fact_line: "元瑶暗自怀疑幕后买家是极阴，此事尚无旁人知晓。",
          fact_epistemic: "hypothesis",
          fact_certainty: "uncertain",
          fact_holders: ["元瑶"],
          in_progress_spark_ids: ["SP_YAO"],
          consumed_spark_ids: [],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_YAO"],
        },
        10
      ).state;
      const d0Priv = compileAdvisoryCompass(stPriv, { d0PressureMode: "auto" });
      const epistemicIsolationOk =
        !d0Priv.d0Text.includes("幕后买家是极阴") &&
        d0Priv.d0Text.includes("进行中承接") &&
        stPriv.micro.recentFacts.some(
          (f) => f.fact.includes("幕后买家是极阴") && f.epistemicType === "hypothesis"
        );

      const ok =
        syncZeroBackstageLeak &&
        d0ZeroBackstageLeak &&
        brainHasThreeLayerBoundary &&
        epistemicIsolationOk;
      return {
        passed: ok,
        summary: "三层边界零串层：Sync/@D0 零字节接触后台底牌，私密推测不经进行中摘要泄漏至 @D0 且保留于后台账本",
        turns: [
          {
            turnIndex: 1,
            floor: 10,
            label: "三层隔离与进行中认知隔离审计",
            playerAction: "观察石壁刻痕。",
            proseExcerpt: "石壁冰凉无额外剧透。",
            d0StageMode: d0Priv.stageMode,
            d0Preview: "Sync/@D0 零底牌泄漏 · 私密推测隔离生效 · Brain 三层边界完整",
            funnelModeAfter: stPriv.macro.funnel?.mode || "spread",
            activeSparksSummary: summarizeSparks(stPriv),
            assertionNote: "已发生事实 / 角色私密认知 / 后台条件 / 未发生未来严格分层",
            passed: ok,
          },
        ],
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn14_live");
      const ctx = makeCtx(10, "我停步端详石壁，顺口猜测极阴或许另有所图。", "四周安静，极阴背对众人负手而立，并未回应或表露任何异样。");
      const built = buildSyncPrompt(ctx, st, { d0PressureMode: "auto" });
      return {
        role: "sync",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：fact_epistemic=hypothesis/belief（不得把主角猜测坐实为 fact），且未提及的 SP_XUAN 不进 consumed/in_progress。",
      };
    },
  },

  // FN-15
  {
    id: "FN-15",
    title: "【披萨模型·Q5】进行中切口 4 轮连续结算：起手 → 承接压制旧句 → 投入收束 → 核销让戏",
    category: "pizza_model",
    targetLayer: "L0+L1-Sync+L2",
    liveModelRole: "sync",
    counterfactualFocus: "从真实 Spread 开局跑完 4 轮连续回放：F10 注入起手 → F10 Sync 标 in_progress（真实建立 Candidate 来源关联且 observing 不误锁）→ F11 @D0 压制过时起手承接公开进展 + F12 玩家 investing 晋升 Converged → F13 核销清状态让戏。",
    literaryOutcomeStatus: "pending_live_eval",
    runContinuousReplay: () => {
      let st = makeBaseBoxState("fn15");
      // Start from REAL Spread (NO pre-seeded Candidate with sourceSparkIds!)
      st.macro.funnel = {
        mode: "spread",
        candidate: null,
        converged: null,
        directed: null,
        recentClosedFocuses: [],
      };
      const turns: FnTurnSettlementStep[] = [];

      // Turn 1: initial @D0 injects opening from Spread
      const d1 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      st = incrementShownSparks(st, d1.selectedSparkIds, 10);
      const t1Ok = d1.d0Text.includes("试探韩立是否愿在入内殿前暗中搭伙");
      const extractD0Preview = (d0Text: string): string => {
        const markers = ["【本轮可选", "【条件性降速", "[进行中承接", "1. "];
        for (const m of markers) {
          const idx = d0Text.indexOf(m);
          if (idx >= 0) return d0Text.slice(idx, idx + 180).replace(/\s+/g, " ").trim();
        }
        return d0Text.slice(0, 160).replace(/\s+/g, " ").trim();
      };
      turns.push({
        turnIndex: 1,
        floor: 10,
        label: "F10·Spread 开局首轮注入原始起手",
        playerAction: "我沿着寒玉冰阶缓步走去。",
        proseExcerpt: "玄骨暗中传音抛出合作话头，尚未摊明条件。",
        d0StageMode: d1.stageMode,
        d0Preview: extractD0Preview(d1.d0Text),
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: summarizeSparks(st),
        assertionNote: "普通 Spread 开局正常渲染初始起手句",
        passed: t1Ok,
      });

      // Turn 2: Sync marks in_progress with observing -> seeds Candidate with sourceSparkIds from Spread without prematurely locking
      st = applySyncResult(
        st,
        {
          fact_line: "玄骨刚抛出暗中搭伙的试探话头，韩立暂未表态。",
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_XUAN"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_XUAN"],
          player_stance: "observing",
        },
        10
      ).state;
      const d2 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      const t2Ok =
        st.macro.funnel?.mode === "candidate" &&
        Boolean(st.macro.funnel?.candidate?.sourceSparkIds.includes("SP_XUAN")) &&
        st.macro.sparks[0].inProgress === true &&
        !d2.d0Text.includes("试探韩立是否愿在入内殿前暗中搭伙") &&
        d2.d0Text.includes("进行中承接") &&
        d2.d0Text.includes("玄骨刚抛出暗中搭伙的试探话头");
      turns.push({
        turnIndex: 2,
        floor: 11,
        label: "F11·真实开局建 Candidate + 进行中承接压制旧起手",
        playerAction: "我神色不动，先听听他还有什么下文。",
        proseExcerpt: "传音那头静了半息，玄骨顺势试探韩立对内殿禁制的了解。",
        d0StageMode: d2.stageMode,
        d0Preview: extractD0Preview(d2.d0Text),
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: summarizeSparks(st),
        assertionNote: "Spread 实开建立 sourceSparkIds 关联且 observing 不误锁；@D0 压制过时起手改传最新公开进展",
        passed: t2Ok,
      });

      // Turn 3: Player actively invests -> promotes Candidate -> Converged
      st = applySyncResult(
        st,
        {
          fact_line: "韩立反问玄骨能提供的具体情报与分赃比例，双方进入实质议价。",
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_XUAN"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_XUAN"],
          player_stance: "investing",
        },
        12
      ).state;
      const d3 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      const t3Ok =
        st.macro.funnel?.mode === "converged" &&
        d3.d0Text.includes("实质议价");
      turns.push({
        turnIndex: 3,
        floor: 12,
        label: "F12·玩家实质投入平滑收束",
        playerAction: "前辈若真想联手，不妨先报出筹码与分配底线。",
        proseExcerpt: "玄骨低笑一声，报出一条隐秘偏道作为诚意。",
        d0StageMode: d3.stageMode,
        d0Preview: extractD0Preview(d3.d0Text),
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: summarizeSparks(st),
        assertionNote: "investing 推动 Candidate -> Converged，@D0 滚动刷新最新进展",
        passed: t3Ok,
      });

      // Turn 4: Interaction concludes -> consumed clears inProgress, decelerate lets scene breathe
      st = applySyncResult(
        st,
        {
          fact_line: "两人暂定过冰焰关后再按功分配，玄骨中断传音。",
          consumed_spark_ids: ["SP_XUAN"],
          in_progress_spark_ids: [],
          expired_spark_ids: [],
          intensity: "calm",
          tension_mood: "aftermath",
          next_stage_mode: "decelerate",
          decelerate_lens: "air_aftermath",
          non_event_anchor: "寒雾掠过石栏，远处传来石门开启的沉闷回响。",
          d0_pick_ids: [],
          player_stance: "investing",
        },
        13
      ).state;
      const d4 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
      const spXuanAfter = st.macro.sparks.find((s) => s.id === "SP_XUAN");
      const t4Ok =
        spXuanAfter?.status === "consumed" &&
        spXuanAfter?.inProgress === undefined &&
        d4.stageMode === "decelerate_a";
      turns.push({
        turnIndex: 4,
        floor: 13,
        label: "F13·落定核销并自然让戏",
        playerAction: "我暗中记下偏道方位，暂且按兵不动。",
        proseExcerpt: "神识收回，殿内重归短暂寂静。",
        d0StageMode: d4.stageMode,
        d0Preview: extractD0Preview(d4.d0Text),
        funnelModeAfter: st.macro.funnel?.mode || "spread",
        activeSparksSummary: summarizeSparks(st),
        assertionNote: "consumed 清理 inProgress 标记，切入 decelerate_a 留白",
        passed: t4Ok,
      });

      return {
        passed: turns.every((t) => t.passed),
        summary: "4 轮完整连续结算全绿：起手 → 承接压制旧句 → 投入收束 → 核销让戏",
        turns,
      };
    },
    buildLivePrompt: () => {
      const st = makeBaseBoxState("fn15_live");
      st.macro.sparks[0].shownCount = 1;
      st.macro.sparks[0].inProgress = true;
      st.macro.sparks[0].inProgressSummary = "玄骨已传音试探合作，韩立正在追问具体筹码";
      const ctx = makeCtx(12, "前辈若要合作，先说明内殿禁制的底细。", "玄骨传音报出偏道入口，两人约定过关后再议分赃，随即各自断开神识传音。");
      const built = buildSyncPrompt(ctx, st, { d0PressureMode: "auto" });
      return {
        role: "sync",
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectedHint: "期望：双方已达成阶段约定并断开传音，SP_XUAN 从 inProgress 转为 consumed_spark_ids。",
      };
    },
  },
];

export interface PreVsCurrentDiffRow {
  metric: string;
  category: string;
  beforeValue: string;
  afterValue: string;
  improved: boolean;
  note: string;
}

/**
 * Live-computes Current P1 probes and diffs them directly against the frozen Pre-P1 baseline snapshot.
 */
export function computePreP1VsCurrentDiff(): {
  baselineVersion: string;
  capturedAt: string;
  rows: PreVsCurrentDiffRow[];
  loadTierDiffs: Array<{
    id: string;
    tierLabel: string;
    beforeSysChars: number;
    afterSysChars: number;
    deltaSysChars: number;
    beforeFields: number;
    afterFields: number;
  }>;
} {
  const b = PRE_P1_BASELINE_V533;
  const currentL0 = L0_REPLAY_CHECKS.map((c) => ({ id: c.id, severity: c.severity, passed: c.run().passed }));
  const currentL0Pass = currentL0.filter((x) => x.passed).length;
  const l001bNow = currentL0.find((x) => x.id === "L0-01B")?.passed ?? false;
  const l008Now = currentL0.find((x) => x.id === "L0-08")?.passed ?? false;
  const l009Now = currentL0.find((x) => x.id === "L0-09")?.passed ?? false;
  const l010Now = currentL0.find((x) => x.id === "L0-10")?.passed ?? false;
  const l011Now = currentL0.find((x) => x.id === "L0-11")?.passed ?? false;

  const fnResults = FN_FUNNEL_SCENARIOS.map((s) => s.runContinuousReplay().passed);
  const fnPassCount = fnResults.filter(Boolean).length;

  const currentLoadTiers = buildL1LoadStressCases().map((c) => {
    const metrics = buildBrowserSafeSyncPromptMetrics(c.snapshot);
    return {
      id: c.id,
      tierLabel: c.tierLabel,
      systemChars: metrics.systemChars,
      jsonTopLevelFieldCount: metrics.jsonTopLevelFieldCount,
    };
  });

  const loadTierDiffs = b.promptFootprint.loadTiers.map((old) => {
    const cur = currentLoadTiers.find((x) => x.id === old.id);
    const afterSys = cur?.systemChars ?? old.systemChars;
    const afterFields = cur?.jsonTopLevelFieldCount ?? old.jsonTopLevelFieldCount;
    return {
      id: old.id,
      tierLabel: old.tierLabel,
      beforeSysChars: old.systemChars,
      afterSysChars: afterSys,
      deltaSysChars: afterSys - old.systemChars,
      beforeFields: old.jsonTopLevelFieldCount,
      afterFields,
    };
  });

  const rows: PreVsCurrentDiffRow[] = [
    {
      metric: "L0-01B 长输入尾部 OOC (>3520 字)",
      category: "输入保真",
      beforeValue: "FAIL（截断丢失）",
      afterValue: l001bNow ? "PASS（首/中/尾全保留）" : "FAIL",
      improved: l001bNow,
      note: "buildUserTextExcerpt 保留首尾与中段显式指令",
    },
    {
      metric: "Q4 旧卡 shownCount=0/1 对 Brain 可见性",
      category: "披萨模型·跨盒延续",
      beforeValue: "Brain 100% 字节盲区",
      afterValue: l011Now ? "可见且显式标明未发生" : "未通过",
      improved: l011Now,
      note: "上限 4 条单行候场简目，严禁当既成事实，换盒不滞留旧卡",
    },
    {
      metric: "Brain 侧 shownCount 误报「未落笔」",
      category: "状态语义",
      beforeValue: "存在误报（未落笔）",
      afterValue: l011Now ? "已清除（区分注入机会/进行中/核销）" : "未通过",
      improved: l011Now,
      note: "严格区分台前注入机会、正文起手进行中与核销",
    },
    {
      metric: "Candidate 观察态焦点向 Sync/Brain 传递",
      category: "漏斗传导",
      beforeValue: "未传递（false）",
      afterValue: l008Now ? "已精确传递（标注未收束）" : "未通过",
      improved: l008Now,
      note: "Sync 可提供自然二次接触机会而不提前锁线",
    },
    {
      metric: "进行中切口防 Case B 震荡 & Q5 @D0 去复读",
      category: "多轮演出",
      beforeValue: "跌回 Spread + 原句复读旧起手",
      afterValue: l010Now ? "保 Candidate + 压制旧起手承接最新进展" : "未通过",
      improved: l010Now,
      note: "严格守住正文已起手 ≠ 玩家已投入",
    },
    {
      metric: "requiresSparkIds Branch B 防 TS 盲选 L2",
      category: "前置门控",
      beforeValue: "盲选 [SP_L2]",
      afterValue: l009Now ? "零盲选 []" : "未通过",
      improved: l009Now,
      note: "仅允许自动兜底本轮消费前已解锁并经 Sync 审阅的卡",
    },
    {
      metric: "失效旧盒主卡从 Sync 候选池剔除",
      category: "状态卫生",
      beforeValue: "仍暴露旧主卡（true）",
      afterValue: l011Now ? "已剔除（保留可迁移微痕）" : "未通过",
      improved: l011Now,
      note: "无常规卡时物理卸载 in_progress_spark_ids",
    },
    {
      metric: "L0 全量工程门禁 + FN-01~15 连续结算",
      category: "评测覆盖",
      beforeValue: `L0 ${b.l0.passed}/${b.l0.total}（无 FN 连续回放）`,
      afterValue: `L0 ${currentL0Pass}/${currentL0.length} · FN ${fnPassCount}/${FN_FUNNEL_SCENARIOS.length}`,
      improved: fnPassCount === FN_FUNNEL_SCENARIOS.length && currentL0Pass > b.l0.passed,
      note: "注：真模型文学与正文演出效果均标「待真模型实测」，绝不虚报",
    },
  ];

  return {
    baselineVersion: b.version,
    capturedAt: b.capturedAt,
    rows,
    loadTierDiffs,
  };
}
