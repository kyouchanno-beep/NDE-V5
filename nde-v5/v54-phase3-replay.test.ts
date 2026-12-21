import test from "node:test";
import assert from "node:assert/strict";
import { harvestContext } from "./harvester";
import { parseBrainProseOutput, validateAndSanitizeSyncResult } from "./llm";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "./prompts";
import {
  applySyncResult,
  clonePlain,
  createDefaultApiSettings,
  createDefaultState,
  evaluateBrainWakeup,
  mergeBrainPayload,
} from "./state";
import { compileAdvisoryCompass } from "./firewall";
import { selectTailConditionalOperators } from "./funnel";
import type { ApiSettings, NdeV5State } from "./types";

/**
 * V5.4 Phase 3 Minimal Continuous Offline Replay & Multi-Turn Guard Precedence Suite.
 *
 * STRICT EVIDENCE BOUNDARY:
 * - [SIMULATED_INPUT]: Canned player turns, Sync JSON outputs, and Brain prose drafts.
 * - [PRODUCTION_RUNTIME]: Real production code paths (`harvestContext`, `parseBrainProseOutput`,
 *   `validateAndSanitizeSyncResult`, `mergeBrainPayload`, `applySyncResult`,
 *   `evaluateBrainWakeup`, `buildBrainInitPrompt`, `buildBrainTickPrompt`,
 *   `compileAdvisoryCompass`, `selectTailConditionalOperators`).
 * - This suite verifies deterministic multi-turn state propagation, wakeup gating,
 *   prompt construction, and `@D0` firewall projection WITHOUT live LLM calls.
 *   It MUST NOT be cited as proof of real LLM creative writing quality.
 */

function makeAutoApi(): ApiSettings {
  const api = createDefaultApiSettings();
  api.brainTriggerMode = "auto";
  api.brainCooldownTurns = 5;
  api.d0PressureMode = "auto";
  api.d0MaxPlotSparks = 1;
  api.d0RespectClimaxBlank = true;
  return api;
}

function runSyncStep(
  state: NdeV5State,
  rawSyncJson: Record<string, unknown>,
  floor: number,
  api: ApiSettings
): NdeV5State {
  // [PRODUCTION_RUNTIME] Validate Sync JSON through the real schema sanitizer
  const knownSparkIds = (state.macro.sparks || []).map((s) => s.id);
  const validated = validateAndSanitizeSyncResult(rawSyncJson, { knownSparkIds });
  assert.equal(validated.ok, true, `Sync payload at F${floor} must pass production validation`);
  if (!validated.ok || !validated.value) throw new Error(validated.reason || "invalid sync");

  // [PRODUCTION_RUNTIME] Settle Sync into state via real state machine
  const applied = applySyncResult(state, validated.value, floor, 0, api.brainCooldownTurns, {
    d0PressureMode: api.d0PressureMode,
    d0RespectClimaxBlank: api.d0RespectClimaxBlank,
    d0MaxPlotSparks: api.d0MaxPlotSparks,
    playerName: "顾宁",
  });
  return applied.state;
}

function compileD0(state: NdeV5State, api: ApiSettings) {
  return compileAdvisoryCompass(state, {
    d0PressureMode: api.d0PressureMode,
    d0RespectClimaxBlank: api.d0RespectClimaxBlank,
    d0MaxPlotSparks: api.d0MaxPlotSparks,
  });
}

test("V5.4-P3-1: multi-turn climax_blank nonSpoilerGuard staleness & latest-fact precedence (consultant 3-turn reproduction)", () => {
  const api = makeAutoApi();

  // [SIMULATED_INPUT] Initial Brain output at F4 setting an old nickname habit + durable boundary
  const initBrainProse = [
    "===【导演便签】===",
    "卷名：冬夜灯下",
    "潮汐：蓄水铺垫",
    "当前主调：屋里暖灯安静，两人各自收拾旧账。",
    "",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：平实都市日常。",
    "②【远景主轴与长期关系】：慢慢磨合日常分寸。",
    "③【当前中观一幕与选定局面】：冬夜静坐闲聊。",
    "④【各方力场、热账与演化条件】：沈砚习惯在家唤对方小名，同时尊重对方书桌私物边界。",
    "⑤【休眠闲笔仓】：- 旧台灯：灯罩边有一道搬家留下的细裂纹。",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：客厅灯光柔和，适合松弛慢聊。",
    "关系与分寸：在家仍顺口唤阿辞小名，未获明确同意绝不擅自翻看对方锁着的工作笔记本。",
    "1. 桌上的红茶晾得刚好，沈砚顺手把热杯往对方手边推了半寸。｜适用时机：闲聊停顿时｜角色当下态度：放松温和",
  ].join("\n");

  // [PRODUCTION_RUNTIME] Parse + Merge Init
  const parsedInit = parseBrainProseOutput(initBrainProse);
  assert.ok(parsedInit, "Init Brain prose must parse cleanly");
  let state = mergeBrainPayload(createDefaultState("v54_p3_guard_staleness"), parsedInit!, 4, true).state;

  // Turn 0 baseline right after Brain Init: NOT aged
  const d0Init = compileD0(state, api);
  assert.ok(d0Init.d0Text.includes("⚖️【关系与分寸】"), "Baseline @D0 includes nonSpoilerGuard");
  assert.ok(
    !d0Init.suppressionReasons.includes("relation_guard_aged_precedence"),
    "Fresh Brain guard must NOT trigger aged precedence immediately after Init"
  );

  // [SIMULATED_INPUT] Turn 1 (F6): Player asks to switch from nickname to full name; Sync chooses climax_blank
  state = runSyncStep(
    state,
    {
      fact_line: "沈砚答应林辞，此后在家里也改口叫全名“林辞”不再叫小名。",
      intensity: "calm",
      tension_mood: "intimate",
      next_stage_mode: "climax_blank",
      consumed_spark_ids: [],
      d0_pick_ids: [],
      d0_pressure: "subtle",
      d0_pressure_reason: "静坐交心让戏",
      scene_shifted: false,
      player_stance: "engaging",
    },
    6,
    api
  );
  // [PRODUCTION_RUNTIME] Real wakeup gate must stay asleep (climax_blank + inside cooldown)
  assert.equal(evaluateBrainWakeup(state, api, 6, false).shouldWake, false, "Turn 1 climax_blank keeps Brain asleep");

  // [SIMULATED_INPUT] Turn 2 (F8): Second consecutive climax_blank turn; full name is already in use
  state = runSyncStep(
    state,
    {
      fact_line: "沈砚开口已自然改口叫全名“林辞”，两人隔着茶几继续安安静静聊近况。",
      intensity: "calm",
      tension_mood: "intimate",
      next_stage_mode: "climax_blank",
      consumed_spark_ids: [],
      d0_pick_ids: [],
      d0_pressure: "subtle",
      d0_pressure_reason: "温存延续让戏",
      scene_shifted: false,
      player_stance: "engaging",
    },
    8,
    api
  );
  assert.equal(evaluateBrainWakeup(state, api, 8, false).shouldWake, false, "Turn 2 climax_blank keeps Brain asleep");

  // [PRODUCTION_RUNTIME] Compile @D0 on Turn 2: aged guard precedence MUST activate without deleting durable boundary
  const d0Turn2 = compileD0(state, api);
  assert.equal(d0Turn2.stageMode, "climax_blank");
  assert.ok(
    d0Turn2.suppressionReasons.includes("relation_guard_aged_precedence"),
    "2nd post-Brain turn with settled facts must activate relation_guard_aged_precedence"
  );
  assert.ok(d0Turn2.d0Text.includes("⚖️【关系与分寸】"), "Aged guard keeps standard section anchor");
  assert.ok(
    d0Turn2.d0Text.includes("未获明确同意绝不擅自翻看对方锁着的工作笔记本"),
    "Durable boundary MUST remain intact (no regex slicing or blanket deletion)"
  );
  assert.ok(
    d0Turn2.d0Text.includes("F4 前序参考基线") && d0Turn2.d0Text.includes("最新已确认正文优先"),
    "@D0 explicitly states latest-confirmed-prose precedence over aged F4 baseline"
  );
  assert.ok(
    d0Turn2.d0Text.includes("权限放宽或边界收紧") && d0Turn2.d0Text.includes("单次亲近或松口不自动视为永久授权"),
    "@D0 covers both loosening & tightening and forbids treating one-turn closeness as permanent blanket permission"
  );

  // [SIMULATED_INPUT] Turn 3 (F10): Third consecutive climax_blank turn
  state = runSyncStep(
    state,
    {
      fact_line: "两人坐在窗边继续闲聊，未再提旧称谓，也未碰书桌上锁着的笔记本。",
      intensity: "calm",
      tension_mood: "intimate",
      next_stage_mode: "climax_blank",
      consumed_spark_ids: [],
      d0_pick_ids: [],
      d0_pressure: "subtle",
      d0_pressure_reason: "安稳相处让戏",
      scene_shifted: false,
      player_stance: "engaging",
    },
    10,
    api
  );
  assert.equal(evaluateBrainWakeup(state, api, 10, false).shouldWake, false, "Turn 3 climax_blank keeps Brain asleep");
  const d0Turn3 = compileD0(state, api);
  assert.ok(d0Turn3.suppressionReasons.includes("relation_guard_aged_precedence"));
  assert.ok(d0Turn3.d0Text.includes("未获明确同意绝不擅自翻看对方锁着的工作笔记本"));

  // [SIMULATED_INPUT] Later Brain replan at F14 updates nonSpoilerGuard cleanly
  const replanBrainProse = [
    "===【导演便签】===",
    "卷名：冬夜灯下",
    "潮汐：蓄水铺垫",
    "当前主调：屋里安静暖和，彼此更熟络却仍留有体面分寸。",
    "",
    "===【后台底牌与后手】===",
    "[沿用]",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：灯下从容安静。",
    "关系与分寸：在家已自然改口叫全名“林辞”，仍守住不擅动对方锁着的工作笔记本的分寸。",
    "- 暂无新切口",
  ].join("\n");
  const parsedReplan = parseBrainProseOutput(replanBrainProse);
  assert.ok(parsedReplan);
  state = mergeBrainPayload(state, parsedReplan!, 14, false).state;

  // [PRODUCTION_RUNTIME] Aged precedence resets immediately once Brain updates lastBrainFloor
  const d0PostReplan = compileD0(state, api);
  assert.ok(
    !d0PostReplan.suppressionReasons.includes("relation_guard_aged_precedence"),
    "Brain replan must reset aged guard precedence cleanly"
  );
  assert.ok(d0PostReplan.d0Text.includes("已自然改口叫全名“林辞”"));
  assert.ok(d0PostReplan.d0Text.includes("不擅动对方锁着的工作笔记本"));
});

test("V5.4-P3-2: minimal continuous 4-branch offline replay from one shared initial situation (engage / pivot / early-resolve / withdraw)", () => {
  const api = makeAutoApi();
  const SECRET_BACKSTAGE_FACT = "去年船坞私下漏报过一笔老旧货驳的船检缺口";

  // [SIMULATED_INPUT] Shared realistic non-romance dockside opening (F0-F2)
  const baseChat = [
    { is_user: false, mes: "青川船坞的潮风裹着机油味，三号泊位铁门前贴着港务复核倒计时告示。" },
    { is_user: true, mes: "我带着待出港的修船工单走进调度室，询问周慎行今天能不能先放三号泊位的驳船出坞。" },
    { is_user: false, mes: "周慎行翻完台账，指节在桌沿敲了两下：“规矩摆在这里，没见到船检原件我签不了放行。”" },
  ];

  const baseCtx = harvestContext({
    chatId: "v54_p3_replay_shared",
    charName: "周慎行",
    userName: "顾宁",
    charDescription: "青川船坞老调度长，讲究流程与责任留痕，对港务核查格外谨慎。",
    worldbookEntries: [
      {
        comment: "青川船坞放行规程",
        keys: ["青川船坞", "放行", "船检"],
        content: "出坞驳船需核验船检原件或港务市政豁免回执，潮位窗口按两个班次结算。",
        constant: true,
        enabled: true,
      },
    ],
    chat: baseChat,
  });

  // [PRODUCTION_RUNTIME] Verify Init Prompt constructs cleanly without leaking nonexistent Tick blocks
  const initPrompt = buildBrainInitPrompt(baseCtx, createDefaultState("v54_p3_replay_init"), "开卷建盘");
  assert.ok(initPrompt.systemPrompt.includes("各方不必互相敌对"), "Phase 3 non-hostile multi-party prompt active");
  assert.ok(initPrompt.userPrompt.includes("青川船坞放行规程"), "Init prompt harvests shared worldbook");

  // [SIMULATED_INPUT] Shared Brain Init prose draft (with active A02 hard ledger + objective_deadline clock + 3 sparks)
  const sharedInitBrainProse = [
    "===【导演便签】===",
    "卷名：潮前放行单",
    "潮汐：涨潮发酵",
    "当前主调：潮位窗口紧贴规程门槛，各方按各自职责周旋。",
    "",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：港务写实日常与多方职责摩擦。",
    "②【远景主轴与长期关系】：船坞调度、修船工匠与港务文书之间的信任与协作边界。",
    "③【当前中观一幕与选定局面】：三号泊位放行单交涉与替补凭证博弈。",
    `④【各方力场、热账与演化条件】：周慎行因${SECRET_BACKSTAGE_FACT}，对签字留痕格外谨慎；林小满手头存着旧修船底单；港务办事处下午四点截单。`,
    "⑤【休眠闲笔仓】：- 潮汐旧标尺：修船棚后墙刻着十年前的水位线。",
    "- [态势时钟] CLK_BERTH｜潮位放行截单｜类型：客观期限｜1/2｜推进中｜条件：跨过下午调度班次｜溢出：三号泊位顺延至明早涨潮",
    `- [硬底账] HL_CLEAR｜三号泊位放行签字约束｜关联方：周慎行、顾宁｜诉求：规程留痕免责｜底线：不让${SECRET_BACKSTAGE_FACT}被港务倒查｜筹码：泊位放行签字权｜交换口：补齐原件或合规责任回执｜失效条件：取得合规豁免或分批结清放行｜台前边界：周慎行坚持见船检原件或合规替代凭证才肯落笔签放行单｜台前状态：在场`,
    "",
    "===【当期台前风向与引子】===",
    "场域气压：调度室算盘声与潮风交错，各方按规矩讲条件但不撕破脸。",
    "关系与分寸：周慎行对顾宁保持老同事式的公事分寸，话留三分余地，签字前绝不松口违规。",
    "1. 周慎行把未签字的放行联推回桌中，顺口提到港务复核科两点半前还收补充回执。｜适用时机：玩家继续留在调度室谈放行条件时｜角色当下态度：按章办事、留出合规窗口",
    "2. 车间外林小满拎着沾油的旧工具箱路过窗边，低头翻看去年留底的检修薄。｜适用时机：对话出现停顿或玩家留意窗外动静时｜角色当下态度：热心帮衬但怕添乱",
    "3. [退路] 码头坡口的老茶摊刚揭开竹蒸笼，水汽漫过石阶，正好能先喘口气再定去留。｜适用时机：玩家想暂离调度室换气或另作打算时｜角色当下态度：摊主随和招呼、不问船务",
  ].join("\n");

  // [PRODUCTION_RUNTIME] Parse & merge shared initial state at F2
  const parsedSharedInit = parseBrainProseOutput(sharedInitBrainProse);
  assert.ok(parsedSharedInit, "Shared Init Brain prose must parse cleanly");
  const sharedState = mergeBrainPayload(createDefaultState("v54_p3_shared"), parsedSharedInit!, 2, true).state;
  assert.equal(sharedState.macro.sparks.length, 3, "Shared box has 3 sparks (2 active + 1 safe-exit)");
  assert.equal((sharedState.macro.hardLedgers || []).length, 1, "Shared box registers 1 active A02 hard ledger");

  const sp1Id = sharedState.macro.sparks[0].id;
  const sp2Id = sharedState.macro.sparks[1].id;
  const sp3ExitId = sharedState.macro.sparks[2].id;
  assert.equal(sharedState.macro.sparks[2].isSafeExit, true, "Spark 3 parsed as [退路]");

  // Verify Turn-0 shared @D0 baseline: single-card protection + A02 onstage boundary + zero secret leak
  const d0Shared = compileD0(sharedState, api);
  assert.equal(d0Shared.selectedSparkIds.length, 1, "Turn-0 single-card protection holds");
  assert.ok(d0Shared.d0Text.includes("⚔️【局内行为边界】"), "Shared @D0 projects onstage A02 boundary");
  assert.ok(!d0Shared.d0Text.includes(SECRET_BACKSTAGE_FACT), "Backstage secret MUST NEVER leak to @D0");

  // =========================================================================
  // BRANCH A: Normal Engagement -> Candidate -> Converged -> Natural Wakeup -> Deepened Box
  // =========================================================================
  {
    let stA = clonePlain(sharedState);
    // [SIMULATED_INPUT] Turn A1 (F4): Player engages with Zhou's clearance ledger -> Candidate focus
    stA = runSyncStep(
      stA,
      {
        fact_line: "顾宁留下来逐项核对三号泊位放行单缺口，周慎行把旧台账摊开对照。",
        intensity: "friction",
        tension_mood: "conflict",
        next_stage_mode: "play_picks",
        consumed_spark_ids: [],
        in_progress_spark_ids: [sp1Id],
        d0_pick_ids: [sp1Id],
        d0_pressure: "subtle",
        d0_pressure_reason: "玩家顺势深谈",
        scene_shifted: false,
        player_stance: "engaging",
        focus_signal: {
          focus: "三号泊位放行核验",
          entities: ["周慎行", "三号泊位"],
          engaged: true,
        },
      },
      4,
      api
    );
    assert.equal(stA.macro.funnel?.mode, "candidate", "Branch A Turn 1 enters candidate focus");
    assert.equal(evaluateBrainWakeup(stA, api, 4, false).shouldWake, false, "Branch A Turn 1 respects cooldown");

    // [SIMULATED_INPUT] Turn A2 (F6): Player keeps digging into the inspection gap -> Converged!
    stA = runSyncStep(
      stA,
      {
        fact_line: "顾宁顺着台账缺页追问去年旧检档，周慎行神色一顿，改口提出可先调码头联签底稿。",
        intensity: "friction",
        tension_mood: "conflict",
        next_stage_mode: "play_picks",
        consumed_spark_ids: [sp1Id],
        d0_pick_ids: [sp2Id],
        d0_pressure: "subtle",
        d0_pressure_reason: "纵深推进",
        scene_shifted: false,
        player_stance: "engaging",
        focus_signal: {
          focus: "三号泊位放行核验",
          entities: ["周慎行", "三号泊位"],
          engaged: true,
        },
      },
      6,
      api
    );
    assert.equal(stA.macro.funnel?.mode, "converged", "Branch A Turn 2 converges naturally");

    // [PRODUCTION_RUNTIME] Real evaluateBrainWakeup wakes naturally on first converge pierce
    const wakeA = evaluateBrainWakeup(stA, api, 6, false);
    assert.equal(wakeA.shouldWake, true, "Branch A MUST wake Brain naturally via evaluateBrainWakeup");
    assert.ok(wakeA.reason.includes("收束纵深"), `Wake reason should cite converge pierce: ${wakeA.reason}`);

    // [PRODUCTION_RUNTIME] Real Tick prompt mounts A09_CONVERGE_DEPTH and preserves HL_CLEAR
    const ctxA = harvestContext({
      chatId: "v54_p3_replay_a",
      charName: "周慎行",
      userName: "顾宁",
      chat: [
        ...baseChat,
        { is_user: true, mes: "我翻开台账对比去年编号，问他缺少的那张检验证是不是留在旧档柜里。" },
        { is_user: false, mes: "周慎行顿了顿，把柜门钥匙推到桌角，说可以先查联签底稿。" },
      ],
    });
    const lensesA = selectTailConditionalOperators(stA, 6, { isInit: false });
    assert.ok(lensesA.some((o) => o.id === "A09_CONVERGE_DEPTH"), "Branch A Tick mounts A09_CONVERGE_DEPTH");
    const tickPromptA = buildBrainTickPrompt(ctxA, stA, wakeA.reason);
    assert.ok(tickPromptA.userPrompt.includes("主轴展开与防倒带"));
    assert.ok(tickPromptA.userPrompt.includes("HL_CLEAR｜活跃"));

    // [SIMULATED_INPUT] Deepened Brain Tick box (L1 / L2[前置：L1] / [退路])
    const brainAProse = [
      "===【导演便签】===",
      "卷名：潮前放行单",
      "潮汐：涨潮发酵",
      "当前主调：联签底稿成为新抓手，双方开始试探彼此底牌。",
      "永久锚点：顾宁察觉三号泊位旧台账存在缺页，周慎行松口允许查验联签底稿。",
      "",
      "===【后台底牌与后手】===",
      "[沿用]",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：档案柜打开后空气更凝实，每翻一页都牵动签字权。",
      "关系与分寸：周慎行愿意在顾宁面前翻旧联签底稿，但仍要求所有补充签注走明面流程。",
      "1. [L1] 旧档柜里压着一份盖有船厂与港务双章的联签副本，日期刚好卡在去年梅雨季前。｜适用时机：翻看档案柜时｜角色当下态度：嘴上克制、暗自留意顾宁是否看出端倪",
      "2. [L2][前置：L1] 若顾宁核对出联签日期与现行驳船编号的出入，周慎行会提出由双方共同补签现场验船单。｜适用时机：指出联签日期出入后｜角色当下态度：务实找折中方案",
      "3. [退路] 窗外拖轮汽笛响起，周慎行借口去盯二号泊位系缆，把安静核对的空间留给顾宁。｜适用时机：玩家想暂缓追问单独消化时｜角色当下态度：体面给台阶",
    ].join("\n");
    const parsedA = parseBrainProseOutput(brainAProse);
    assert.ok(parsedA);
    stA = mergeBrainPayload(stA, parsedA!, 6, false).state;

    const d0A = compileD0(stA, api);
    assert.equal(d0A.selectedSparkIds.length, 1, "Deepened box Turn-0 delivers single L1 card");
    assert.ok(d0A.d0Text.includes("双章的联签副本"), "Deepened L1 card projected to @D0");
    assert.ok(d0A.d0Text.includes("⚔️【局内行为边界】"), "Active onstage A02 boundary preserved");
    assert.ok(!d0A.d0Text.includes(SECRET_BACKSTAGE_FACT), "Backstage secret never leaks on deepened Turn-0");
  }

  // =========================================================================
  // BRANCH B: Changed Approach (Creative Bypass) -> C05_PIVOT_REFRAME + Updated Boundary
  // =========================================================================
  {
    let stB = clonePlain(sharedState);
    // [SIMULATED_INPUT] Turn B1 (F4): Player bypasses paper inspection argument by pulling a municipal digital waiver
    stB = runSyncStep(
      stB,
      {
        fact_line: "顾宁没有继续在调度室争辩原件，而是直接致电港务政务窗调出了市政电子豁免单。",
        intensity: "friction",
        tension_mood: "conflict",
        next_stage_mode: "replan_urgent",
        consumed_spark_ids: [],
        expired_spark_ids: [sp1Id],
        d0_pick_ids: [],
        improv_seed: "玩家绕开原件争执，改用港务市政电子豁免单直接重构放行前提",
        scene_shifted: false,
        player_stance: "engaging",
        a02_updates: [
          {
            id: "HL_CLEAR",
            outcome: "creative_bypass",
            backstage_verdict: "玩家用市政电子豁免单绕过原件卡点，周慎行不能再以缺原件拒签，转而要求签署码头现场责任回执",
            onstage_boundary: "周慎行承认市政电子豁免单有效，但坚持在放行前补签一份码头现场责任回执。",
            onstage_present: true,
          },
        ],
      },
      4,
      api
    );

    // [PRODUCTION_RUNTIME] Real evaluateBrainWakeup wakes naturally on replan_urgent
    const wakeB = evaluateBrainWakeup(stB, api, 4, false);
    assert.equal(wakeB.shouldWake, true, "Branch B MUST wake Brain naturally on approach pivot");

    // [PRODUCTION_RUNTIME] Real Tick prompt mounts C05_PIVOT_REFRAME & surfaces updated A02 verdict + improv seed
    const ctxB = harvestContext({
      chatId: "v54_p3_replay_b",
      charName: "周慎行",
      userName: "顾宁",
      chat: [
        ...baseChat,
        { is_user: true, mes: "我没再争辩原件，直接打给港务值班窗把电子豁免回执发到了调度室邮箱。" },
        { is_user: false, mes: "周慎行盯着屏幕上的电子章看了几秒，收起旧台账：“电子单我认，但码头责任回执得你当面签。”" },
      ],
    });
    const lensesB = selectTailConditionalOperators(stB, 4, { isInit: false, hasImprovSeeds: true });
    assert.ok(lensesB.some((o) => o.id === "C05_PIVOT_REFRAME"), "Branch B Tick mounts C05_PIVOT_REFRAME");
    const tickPromptB = buildBrainTickPrompt(ctxB, stB, wakeB.reason);
    assert.ok(tickPromptB.userPrompt.includes("市政电子豁免单"), "Tick prompt surfaces player's changed approach");
    assert.ok(tickPromptB.userPrompt.includes("最新核验："), "Tick prompt surfaces updated A02 creative_bypass verdict");

    // [SIMULATED_INPUT] Adapted Brain Tick box drops obsolete paper-inspection carrier and opens liability-receipt route
    const brainBProse = [
      "===【导演便签】===",
      "卷名：潮前放行单",
      "潮汐：涨潮发酵",
      "当前主调：电子豁免单改写局面，焦点转为责任回执与互信分工。",
      "永久锚点：顾宁凭港务市政电子豁免单绕过原件僵局，周慎行转而要求当面签收码头责任回执。",
      "",
      "===【后台底牌与后手】===",
      "[沿用]",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：旧僵局已破，桌上只剩最后一道责任划分。",
      "关系与分寸：周慎行对顾宁的办事效率明显高看一眼，公事上仍把签字免责落到纸面。",
      "1. 周慎行打印出两份码头现场责任回执，把其中空白备忘栏朝顾宁转了半圈。｜适用时机：电子豁免单核验完成后｜角色当下态度：爽快认账但守住免责底线",
    ].join("\n");
    const parsedB = parseBrainProseOutput(brainBProse);
    assert.ok(parsedB);
    stB = mergeBrainPayload(stB, parsedB!, 4, false).state;

    const d0B = compileD0(stB, api);
    assert.ok(d0B.d0Text.includes("码头现场责任回执"), "Branch B @D0 reflects updated A02 boundary & adapted spark");
    assert.ok(!d0B.d0Text.includes("港务复核科两点半前还收补充回执"), "Obsolete direct-argument carrier is gone");
  }

  // =========================================================================
  // BRANCH C: Early Resolution -> Immediate A02 Drop -> Closed Ledger Surfaced to Brain -> Clean Aftermath
  // =========================================================================
  {
    let stC = clonePlain(sharedState);
    // [SIMULATED_INPUT] Turn C1 (F4): Player resolves the entire clearance dispute in one decisive settlement
    stC = runSyncStep(
      stC,
      {
        fact_line: "顾宁当场拆批过驳并预缴港务押金，周慎行核对无误后痛快签发了三号泊位放行单，放行纠纷彻底结清。",
        intensity: "calm",
        tension_mood: "aftermath",
        next_stage_mode: "replan_now",
        consumed_spark_ids: [sp1Id],
        expired_spark_ids: [sp2Id],
        d0_pick_ids: [],
        scene_shifted: false,
        player_stance: "engaging",
        a02_updates: [
          {
            id: "HL_CLEAR",
            outcome: "breakthrough",
            backstage_verdict: "顾宁以拆批过驳与预缴押金彻底结清放行条件，周慎行当场签发放行单",
            onstage_present: false,
          },
        ],
      },
      4,
      api
    );

    // [PRODUCTION_RUNTIME] Hard ledger is now resolved & IMMEDIATELY dropped from @D0 before Brain even wakes
    assert.equal((stC.macro.hardLedgers || [])[0]?.status, "resolved", "Early resolution marks HL_CLEAR resolved");
    const d0ImmediateC = compileD0(stC, api);
    assert.ok(
      !d0ImmediateC.d0Text.includes("⚔️【局内行为边界】"),
      "Resolved hard ledger MUST disappear from @D0 immediately"
    );
    // Inside cooldown with [退路] reserve still intact and scene_shifted=false, WP-A holds replan_keep_blank without panic-piercing
    assert.equal(
      evaluateBrainWakeup(stC, api, 4, false).shouldWake,
      false,
      "Branch C Turn 1 respects WP-A safe-exit reserve hold inside cooldown while already muting resolved A02"
    );

    // [SIMULATED_INPUT] Turn C2 (F6): Player finishes seeing the barge out and steps away from the dock -> full depletion / wrap
    stC = runSyncStep(
      stC,
      {
        fact_line: "驳船顺利解缆出坞，顾宁收好放行回执走出调度室，准备沿着江堤慢慢散步回城。",
        intensity: "calm",
        tension_mood: "aftermath",
        next_stage_mode: "replan_now",
        consumed_spark_ids: [],
        expired_spark_ids: [sp3ExitId],
        d0_pick_ids: [],
        scene_shifted: true,
        player_stance: "engaging",
      },
      6,
      api
    );

    // [PRODUCTION_RUNTIME] Real evaluateBrainWakeup now wakes naturally (all sparks gone + scene_shifted replan_now)
    const wakeC = evaluateBrainWakeup(stC, api, 6, false);
    assert.equal(wakeC.shouldWake, true, "Branch C Turn 2 MUST wake Brain naturally via evaluateBrainWakeup");

    // [PRODUCTION_RUNTIME] Real Tick prompt STILL surfaces HL_CLEAR resolved@F4 across turns so Brain does NOT resurrect old restriction
    const ctxC = harvestContext({
      chatId: "v54_p3_replay_c",
      charName: "周慎行",
      userName: "顾宁",
      chat: [
        ...baseChat,
        { is_user: true, mes: "我干脆把货拆成两批先走轻载，并把港务押金单拍在桌上。" },
        { is_user: false, mes: "周慎行爽快落笔盖章，把放行单递回过来，笑说这回省了不少扯皮。" },
        { is_user: true, mes: "目送驳船出坞后，我收好回执走出调度室，打算沿江堤慢慢走回去。" },
        { is_user: false, mes: "午后江风暖和起来，周慎行靠在门框边挥了挥手。" },
      ],
    });
    const tickPromptC = buildBrainTickPrompt(ctxC, stC, wakeC.reason);
    assert.ok(
      tickPromptC.userPrompt.includes("本阶段已结案/失效硬底账"),
      "Branch C Tick prompt MUST surface recently resolved hard ledger to Brain"
    );
    assert.ok(
      tickPromptC.userPrompt.includes("HL_CLEAR｜已解决@F4") && tickPromptC.userPrompt.includes("拆批过驳"),
      "Branch C Tick prompt includes resolution verdict so Brain won't invent substitute friction"
    );

    // [SIMULATED_INPUT] Replanned Brain Tick box cleanly closes clock & shifts to quiet post-work calm
    const brainCProse = [
      "===【导演便签】===",
      "卷名：潮前放行单",
      "潮汐：退潮余波",
      "当前主调：放行单已落定，码头风势转缓，可以自然收尾或歇口茶。",
      "永久锚点：三号泊位放行纠纷以拆批过驳与预缴押金顺利结清。",
      "",
      "===【后台底牌与后手】===",
      "[沿用]",
      "- [态势时钟] CLK_BERTH｜潮位放行截单｜类型：客观期限｜2/2｜已结算｜条件：放行单已签发｜溢出：无",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：事毕人松，午后码头阳光正好。",
      "关系与分寸：周慎行与顾宁公事结清后多了几分利落默契，彼此客气随和。",
      "1. 拖轮缓缓带出三号泊位驳船，周慎行顺手拎起搪瓷壶问顾宁要不要在廊下喝口热茶再走。｜适用时机：送船出坞后的轻松空档｜角色当下态度：轻松爽快、不留旧账",
    ].join("\n");
    const parsedC = parseBrainProseOutput(brainCProse);
    assert.ok(parsedC);
    stC = mergeBrainPayload(stC, parsedC!, 6, false).state;

    const d0AfterC = compileD0(stC, api);
    assert.ok(!d0AfterC.d0Text.includes("⚔️【局内行为边界】"), "Post-resolution @D0 has zero resurrected A02 boundary");
    assert.ok(d0AfterC.d0Text.includes("喝口热茶"), "Post-resolution @D0 delivers clean aftermath cue");
  }

  // =========================================================================
  // BRANCH D: Rejection / Withdrawal -> Offscreen World Continues, Onstage Muted Immediately, Zero Nagging
  // =========================================================================
  {
    let stD = clonePlain(sharedState);
    // [SIMULATED_INPUT] Turn D1 (F4): Player declines to keep negotiating, leaves the dock, and returns home
    stD = runSyncStep(
      stD,
      {
        fact_line: "顾宁决定不再为这班潮位硬耗，向周慎行打了声招呼便离开青川船坞，乘电车回到城北住处。",
        intensity: "calm",
        tension_mood: "calm",
        next_stage_mode: "replan_urgent",
        consumed_spark_ids: [],
        expired_spark_ids: [sp1Id, sp2Id],
        d0_pick_ids: [],
        scene_shifted: true,
        player_stance: "withdrawing",
        a02_updates: [
          {
            id: "HL_CLEAR",
            outcome: "stalled",
            backstage_verdict: "玩家主动撤离船坞回家，三号泊位放行事务仅在后台按潮位时钟自然延续",
            onstage_present: false,
          },
        ],
      },
      4,
      api
    );

    // [PRODUCTION_RUNTIME] Offscreen ledger stays active in world, while onstageMuted=true & staleOnstageDirection=true
    assert.equal((stD.macro.hardLedgers || [])[0]?.status, "active", "Offscreen world event remains active in backstage");
    assert.equal((stD.macro.hardLedgers || [])[0]?.onstageMuted, true, "Withdrawn ledger is muted onstage immediately");
    assert.equal(stD.micro.staleOnstageDirection, true, "Scene shift marks old dockside direction stale");

    // [PRODUCTION_RUNTIME] Immediate @D0 MUST suppress both stale dockside direction and offscreen A02 boundary
    const d0ImmediateD = compileD0(stD, api);
    assert.ok(
      !d0ImmediateD.d0Text.includes("⚔️【局内行为边界】"),
      "Withdrawn player at home MUST NOT see offscreen dockside A02 boundary"
    );
    assert.ok(
      !d0ImmediateD.d0Text.includes("调度室算盘声"),
      "Withdrawn player at home MUST NOT see stale dockside onstageDirection"
    );

    // [PRODUCTION_RUNTIME] Real evaluateBrainWakeup wakes naturally on replan_urgent
    const wakeD = evaluateBrainWakeup(stD, api, 4, false);
    assert.equal(wakeD.shouldWake, true, "Branch D MUST wake Brain naturally on withdrawal/scene shift");

    // [PRODUCTION_RUNTIME] Real Tick prompt explicitly shows `活跃·台前暂隐` so Brain keeps offscreen world offstage
    const ctxD = harvestContext({
      chatId: "v54_p3_replay_d",
      charName: "周慎行",
      userName: "顾宁",
      chat: [
        ...baseChat,
        { is_user: true, mes: "算了，这班潮位我不抢了。我把工单收好，告辞坐电车回了城北公寓。" },
        { is_user: false, mes: "推开公寓门，屋里安静凉爽，阳台的绿植在晚风里轻轻晃着。" },
      ],
    });
    const tickPromptD = buildBrainTickPrompt(ctxD, stD, wakeD.reason);
    assert.ok(
      tickPromptD.userPrompt.includes("HL_CLEAR｜活跃·台前暂隐"),
      "Branch D Tick prompt explicitly marks withdrawn ledger as active-but-muted onstage"
    );
    assert.ok(sp3ExitId.length > 0);

    // [SIMULATED_INPUT] Replanned Brain Tick shifts onstage cleanly to apartment life while keeping dock offscreen
    const brainDProse = [
      "===【导演便签】===",
      "卷名：潮前放行单",
      "潮汐：蓄水铺垫",
      "当前主调：回到城北公寓的安静傍晚，船坞事务退居后台自转。",
      "",
      "===【后台底牌与后手】===",
      "[沿用]",
      "- [硬底账] HL_CLEAR｜三号泊位放行签字约束｜关联方：周慎行、顾宁｜诉求：规程留痕免责｜底线：不让旧案倒查｜筹码：泊位放行签字权｜交换口：补齐原件或合规责任回执｜失效条件：玩家彻底放弃该单｜台前边界：周慎行坚持见船检原件或合规替代凭证才肯落笔签放行单｜台前状态：暂隐",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：傍晚公寓安静松弛，远离码头喧嚣。",
      "关系与分寸：顾宁独自在家休整，暂无外人打扰。",
      "1. 阳台晚风吹得晾衣杆轻响，茶几上摊着上周没看完的旧杂志。｜适用时机：独自在家放松歇息时｜角色当下态度：安静自在、无外部催促",
    ].join("\n");
    const parsedD = parseBrainProseOutput(brainDProse);
    assert.ok(parsedD);
    stD = mergeBrainPayload(stD, parsedD!, 4, false).state;

    assert.equal((stD.macro.hardLedgers || [])[0]?.status, "active", "Offscreen ledger still tracked in world state");
    assert.equal((stD.macro.hardLedgers || [])[0]?.onstageMuted, true, "Offscreen ledger stays muted onstage after replan");
    const d0AfterD = compileD0(stD, api);
    assert.ok(d0AfterD.d0Text.includes("旧杂志"), "Branch D @D0 delivers calm home cue");
    assert.ok(!d0AfterD.d0Text.includes("⚔️【局内行为边界】"), "Branch D @D0 keeps offscreen dockside boundary silent");
    assert.ok(!d0AfterD.d0Text.includes("周慎行"), "Branch D @D0 does NOT drag withdrawn dockside dispute back onstage");
  }
});
