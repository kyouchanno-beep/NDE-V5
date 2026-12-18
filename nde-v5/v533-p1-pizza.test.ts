import test from "node:test";
import assert from "node:assert/strict";
import { buildUserTextExcerpt, harvestContext } from "./harvester";
import { compileAdvisoryCompass } from "./firewall";
import { advanceFunnelOnSync, selectTailConditionalOperators } from "./funnel";
import { validateAndSanitizeSyncResult } from "./llm";
import { buildBrainTickPrompt, buildSyncPrompt } from "./prompts";
import { applySyncResult, createDefaultState, incrementShownSparks } from "./state";
import type { HarvestedContext, NdeV5State, SyncCheckResult } from "./types";

function makeCtx(floor: number, userText: string, asstText: string): HarvestedContext {
  const recentTurns: HarvestedContext["recentTurns"] = [
    { floor: floor - 1, role: "user", proseExcerpt: userText, summary: "", rawLength: userText.length, swipeId: 0 },
    { floor, role: "assistant", proseExcerpt: asstText, summary: "", rawLength: asstText.length, swipeId: 0 },
  ];
  return {
    chatId: "p1_pizza_test",
    charName: "韩立",
    charHash: "p1_hash",
    userName: "玩家",
    chatBindingKey: "p1_hash::p1_pizza_test",
    totalFloors: floor,
    lastIsUser: false,
    assistantTurnCount: Math.floor(floor / 2),
    isBlankOrMinimalCard: false,
    charCardBio: "谨慎务实的修士，步入虚天殿秘境。",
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
    latestAssistantTurn: recentTurns[1],
    latestUserText: userText,
    recentScanText: `${userText}\n${asstText}`,
    lastFloor: floor,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };
}

test("P1-1 (Q4 & shownCount semantics): Brain sees shownCount 0/1 unlanded sparks as UNHAPPENED possibilities and never uses 未落笔", () => {
  const ctx = makeCtx(10, "韩立沿着寒玉石阶稳步前行。", "石殿深处雾气缭绕，几道神识掠过。");
  const makeState = (sc: number, text: string): NdeV5State => {
    const s = createDefaultState("p1_q4");
    s.macro.initialized = true;
    s.macro.lastBrainFloor = 6;
    s.macro.sparks = [
      {
        id: "SP_OLD_1",
        sourceType: "thread",
        sourceId: "玄骨传音",
        urgency: "ready",
        onstage_spark: text,
        trigger_hint: "步入冰阶时",
        characterStance: "玄骨暗中窥探",
        status: "available",
        shownCount: sc,
        createdFloor: 6,
      },
    ];
    return s;
  };

  for (const sc of [0, 1, 2]) {
    const bA = buildBrainTickPrompt(ctx, makeState(sc, "玄骨暗中传音试探韩立是否携带噬金虫。"), "常规续脉");
    const bB = buildBrainTickPrompt(ctx, makeState(sc, "玄骨改以血玉蜘蛛的秘密暗中向韩立开价。"), "常规续脉");
    assert.notEqual(
      bA.userPrompt,
      bB.userPrompt,
      `Brain Tick userPrompt must reflect unlanded spark change even at shownCount=${sc}`
    );
    assert.ok(!bA.userPrompt.includes("未落笔"), "Brain Tick must NEVER label unconsumed cards as 未落笔");
    if (sc === 0) {
      assert.ok(
        bA.userPrompt.includes("尚未在正文发生，严禁当作既成事实"),
        "shownCount=0 upstream brief must explicitly guard against treating unhappened sparks as facts"
      );
    } else if (sc === 1) {
      assert.ok(
        bA.userPrompt.includes("正文是否提及未知，严禁当作既成事实"),
        "shownCount=1 upstream brief must explicitly mark prose occurrence as unknown rather than guaranteed unhappened"
      );
    }
  }
});

test("P1-2 (Conditional sparse in_progress_spark_ids): physically unloaded when 0 regular sparks, soft-sanitized on malformed input", () => {
  const ctx = makeCtx(10, "我喝完茶起身。", "茶楼外细雨蒙蒙。");
  const traceOnlyState = createDefaultState("p1_trace_only");
  traceOnlyState.macro.initialized = true;
  traceOnlyState.macro.sparks = [
    {
      id: "TR_1",
      sourceType: "trace",
      sourceId: "茶渍",
      urgency: "casual",
      onstage_spark: "桌角残留半圈未干的茶渍。",
      trigger_hint: "任何时刻",
      status: "available",
      shownCount: 0,
      createdFloor: 8,
    },
  ];
  const syncTraceOnly = buildSyncPrompt(ctx, traceOnlyState);
  assert.ok(
    !syncTraceOnly.systemPrompt.includes("in_progress_spark_ids"),
    "in_progress_spark_ids MUST be physically unloaded when no regular plot sparks exist"
  );

  // When a regular spark exists, field is mounted
  const withRegular = createDefaultState("p1_with_reg");
  withRegular.macro.initialized = true;
  withRegular.macro.sparks = [
    {
      id: "SP_REG_1",
      sourceType: "thread",
      sourceId: "玄骨传音",
      urgency: "ready",
      onstage_spark: "玄骨传音试探韩立。",
      trigger_hint: "经过冰阶时",
      status: "available",
      shownCount: 1,
      createdFloor: 8,
    },
  ];
  const syncWithReg = buildSyncPrompt(ctx, withRegular);
  assert.ok(
    syncWithReg.systemPrompt.includes("in_progress_spark_ids"),
    "in_progress_spark_ids must mount when eligible regular sparks exist"
  );

  // Malformed or omitted in_progress_spark_ids degrades gracefully to unknown (undefined) without failing Sync
  const missingRes = validateAndSanitizeSyncResult({
    fact_line: "韩立继续往前走。",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    intensity: "calm",
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_REG_1"],
  });
  assert.equal(missingRes.ok, true);
  assert.equal(missingRes.value?.in_progress_spark_ids, undefined);

  const malformedRes = validateAndSanitizeSyncResult({
    fact_line: "韩立继续往前走。",
    consumed_spark_ids: [],
    in_progress_spark_ids: "not_an_array",
    expired_spark_ids: [],
    intensity: "calm",
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_REG_1"],
  });
  assert.equal(malformedRes.ok, true);
  assert.equal(malformedRes.value?.in_progress_spark_ids, undefined);
});

test("P1-3 (Prose != Player Invested & Case B Anti-Oscillation & Q5 @D0 continuation): 4-turn continuous settlement replay", () => {
  // Setup: F10 player first engages SP_XUAN (entering Candidate), F11 prose starts opening without settling
  let st = createDefaultState("p1_4turn");
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 8;
  st.macro.sparks = [
    {
      id: "SP_XUAN",
      sourceType: "thread",
      sourceId: "玄骨传音",
      focusTag: "玄骨暗中传音",
      urgency: "ready",
      onstage_spark: "玄骨忽然向韩立传音，试探是否愿联手谋取虚天鼎。",
      trigger_hint: "步入冰阶时",
      characterStance: "玄骨语带老谋深算的试探，绝不先露底牌",
      status: "available",
      shownCount: 0,
      createdFloor: 8,
      funnelLayer: "L1",
    },
  ];
  st.macro.funnel = {
    mode: "candidate",
    candidate: {
      focus: "玄骨暗中传音",
      entities: ["玄骨"],
      originFloor: 10,
      lastActiveFloor: 10,
      engagedTurns: 1,
      evidenceExcerpts: ["F10: 留意到玄骨异动"],
      sourceSparkIds: ["SP_XUAN"],
      hasStructuredHook: true,
    },
    converged: null,
    directed: null,
    recentClosedFocuses: [],
  };
  st.micro.nextD0Action = "pick";
  st.micro.nextD0PickIds = ["SP_XUAN"];

  // Turn 1 (F11): @D0 injects opening, Sync sees Candidate focus, marks SP_XUAN in_progress while player only observes
  const ctx11 = makeCtx(11, "我停下脚步静观其变。", "玄骨的声音在识海响起，只说了半句合作之邀。");
  const syncPrompt11 = buildSyncPrompt(ctx11, st);
  assert.ok(syncPrompt11.userPrompt.includes("玄骨暗中传音"), "Candidate focus must be passed into Sync prompt");
  const d0_11 = compileAdvisoryCompass(st, { latestUserInput: ctx11.latestUserText, d0PressureMode: "auto" });
  assert.ok(d0_11.d0Text.includes("试探是否愿联手谋取虚天鼎"), "First injection should show initial opening spark");
  st = incrementShownSparks(st, d0_11.selectedSparkIds, 11);

  const sync11: SyncCheckResult = {
    fact_line: "玄骨传音抛出合作话头，韩立暂未表态仅静观其变。",
    consumed_spark_ids: [],
    in_progress_spark_ids: ["SP_XUAN"],
    expired_spark_ids: [],
    intensity: "friction",
    tension_mood: "neutral",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_XUAN"],
    player_stance: "observing",
  };
  st = applySyncResult(st, sync11, 11).state;
  // CRITICAL INVARIANT: prose opened the spark (in_progress) while player is only observing -> MUST NOT promote to Converged, AND MUST NOT drop to Spread!
  assert.equal(st.macro.funnel?.mode, "candidate", "Observing an in_progress spark must hold Candidate without promoting OR oscillating to Spread");
  assert.equal(st.macro.funnel?.candidate?.engagedTurns, 1, "Observing must not increment engagedTurns");
  assert.equal(st.macro.sparks[0].inProgress, true);

  // Turn 2 (F12): Q5 @D0 re-entry suppresses outdated verbatim opening and carries latest public progress + characterStance
  const d0_12 = compileAdvisoryCompass(st, { latestUserInput: "我压低神识反问他要什么筹码。", d0PressureMode: "auto" });
  assert.ok(!d0_12.d0Text.includes("试探是否愿联手谋取虚天鼎"), "Q5: @D0 must suppress stale opening sentence when spark is inProgress");
  assert.ok(d0_12.d0Text.includes("进行中承接"), "Q5: @D0 must render in-progress continuation anchor");
  assert.ok(d0_12.d0Text.includes("玄骨传音抛出合作话头"), "Q5: @D0 must carry forward latest public progress");
  assert.ok(d0_12.d0Text.includes("老谋深算的试探"), "Q5: @D0 must preserve ongoing characterStance");

  // Turn 3 (F13): Player now actively invests (`player_stance: "investing"`) on the in_progress spark without consuming it yet -> naturally promotes to Converged!
  const sync13: SyncCheckResult = {
    fact_line: "韩立追问合作筹码与分配方式，双方继续暗中试探。",
    consumed_spark_ids: [],
    in_progress_spark_ids: ["SP_XUAN"],
    expired_spark_ids: [],
    intensity: "friction",
    tension_mood: "conflict",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_XUAN"],
    player_stance: "investing",
  };
  st = applySyncResult(st, sync13, 13).state;
  assert.equal(st.macro.funnel?.mode, "converged", "Sustained player investing on an in-progress Candidate spark should naturally promote to Converged");

  // Turn 4 (F14): Spark finally settles -> consumed clears inProgress cleanly
  const sync14: SyncCheckResult = {
    fact_line: "两人暂定入内殿后再议分赃，玄骨断开传音。",
    consumed_spark_ids: ["SP_XUAN"],
    in_progress_spark_ids: [],
    expired_spark_ids: [],
    intensity: "calm",
    tension_mood: "aftermath",
    scene_shifted: false,
    next_stage_mode: "decelerate",
    d0_pick_ids: [],
    player_stance: "investing",
  };
  st = applySyncResult(st, sync14, 14).state;
  assert.equal(st.macro.sparks[0].status, "consumed");
  assert.equal(st.macro.sparks[0].inProgress, undefined);
});

test("P1-4 (Branch B requiresSparkIds & Stale Box Sync Exclusion & L0-01B Long Tail OOC): all 3 invariants hold", () => {
  // 1) Branch B: consuming SP_L1 unlocks SP_L2, Sync requests replan_now -> TS MUST NOT blindly auto-pick SP_L2
  const reqState = createDefaultState("p1_branch_b");
  reqState.macro.initialized = true;
  reqState.macro.lastBrainFloor = 10;
  reqState.macro.sparks = [
    {
      id: "SP_L1",
      sourceType: "thread",
      sourceId: "暗巷传信",
      urgency: "ready",
      onstage_spark: "信使递来密函邀韩立赴约",
      trigger_hint: "走出客栈时",
      status: "available",
      shownCount: 1,
      createdFloor: 10,
      funnelLayer: "L1",
    },
    {
      id: "SP_L2",
      sourceType: "thread",
      sourceId: "密室接头",
      urgency: "ready",
      onstage_spark: "密室内神秘人展示虚天残图",
      trigger_hint: "赴约入密室后",
      status: "available",
      shownCount: 0,
      createdFloor: 10,
      funnelLayer: "L2",
      requiresSparkIds: ["SP_L1"],
    },
  ];
  const afterReq = applySyncResult(
    reqState,
    {
      fact_line: "韩立烧毁密函，未赴约而是转身探查黑市。",
      consumed_spark_ids: ["SP_L1"],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "玩家撕毁密函改道黑市",
    },
    14
  ).state;
  assert.deepEqual(
    afterReq.micro.nextD0PickIds,
    [],
    "TS must NEVER blindly auto-pick newly unlocked SP_L2 that Sync never saw"
  );

  // 2) Stale box excludes old plot sparks from Sync prompt while retaining portable trace sparks
  const staleState = createDefaultState("p1_stale");
  staleState.macro.initialized = true;
  staleState.micro.staleOnstageDirection = true;
  staleState.macro.sparks = [
    {
      id: "SP_OLD_PLOT",
      sourceType: "thread",
      sourceId: "旧主线",
      urgency: "ready",
      onstage_spark: "旧客栈里的过时伏笔",
      trigger_hint: "客栈内",
      status: "available",
      shownCount: 0,
      createdFloor: 4,
    },
    {
      id: "TR_PORTABLE",
      sourceType: "trace",
      sourceId: "寒气",
      urgency: "casual",
      onstage_spark: "袖口沾染的一缕寒气",
      trigger_hint: "随时",
      status: "available",
      shownCount: 0,
      createdFloor: 4,
    },
  ];
  const staleSync = buildSyncPrompt(makeCtx(16, "我已乘舟离开。", "江风猎猎。"), staleState);
  assert.ok(!staleSync.userPrompt.includes("SP_OLD_PLOT"), "Stale box regular plot spark must be excluded from Sync pool");
  assert.ok(staleSync.userPrompt.includes("TR_PORTABLE"), "Portable trace spark should stay visible in Sync pool");

  // 3) L0-01B: Long user text (>3500 chars) preserves trailing OOC note in both Brain & Sync prompts
  const longBody = "青石巷里细雨绵绵，行人撑伞匆匆而过，茶楼檐下水珠滴答作响。".repeat(130); // ~3640 chars
  const tailNote = "【OOC：请把焦点留在城南药铺，不要切回码头线】";
  const fullLongInput = `${longBody}\n${tailNote}`;
  const excerpt = buildUserTextExcerpt(fullLongInput, 3000);
  assert.ok(excerpt.includes("城南药铺"), "buildUserTextExcerpt must preserve trailing explicit OOC note");

  const harvested = harvestContext({
    chatId: "l0_01b_test",
    charName: "主角",
    userName: "玩家",
    chat: [
      { is_user: false, mes: "开场正文。" },
      { is_user: true, mes: fullLongInput },
      { is_user: false, mes: "最新正文回执。" },
    ],
  });
  const s = createDefaultState("l0_01b_state");
  s.macro.initialized = true;
  const syncP = buildSyncPrompt(harvested, s);
  const brainP = buildBrainTickPrompt(harvested, s, "测试");
  assert.ok(syncP.userPrompt.includes("城南药铺"), "Sync prompt must receive trailing OOC from >3500 char user input");
  assert.ok(brainP.userPrompt.includes("城南药铺"), "Brain prompt must receive trailing OOC from >3500 char user input");
});

test("Audit P1-1: real Spread-start 3-turn in_progress investing converges cleanly without Candidate->Spread->Candidate oscillation, preserves focus on climax_blank/decelerate, and blocks stale/non-investing false convergence", () => {
  // 1) Exact 3-turn Spread-start borrowing negotiation (no pre-seeded Candidate, no consumed, no improv_seed)
  let st = createDefaultState("audit_p1_1_spread");
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 8;
  st.macro.funnel = { mode: "spread", candidate: null, converged: null, directed: null, recentClosedFocuses: [] };
  st.macro.sparks = [
    {
      id: "SP_LOAN",
      sourceType: "thread",
      sourceId: "周转灵石",
      urgency: "ready",
      onstage_spark: "女修神色窘迫，低声试探能否暂借一笔灵石周转。",
      trigger_hint: "客栈二楼议事桌边",
      characterStance: "女修既要体面又急需灵石",
      status: "available",
      shownCount: 1,
      createdFloor: 8,
    },
  ];

  // Turn 1: opens in_progress from normal Spread (no player_stance or fact_involved)
  st = applySyncResult(
    st,
    {
      fact_line: "韩立追问周转数额，女修伸出两根手指。",
      consumed_spark_ids: [],
      in_progress_spark_ids: ["SP_LOAN"],
      expired_spark_ids: [],
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_LOAN"],
    },
    10
  ).state;
  assert.equal(st.macro.funnel?.mode, "candidate", "T1 from Spread with in_progress must seed Candidate");
  assert.ok(
    st.macro.funnel?.candidate?.sourceSparkIds.includes("SP_LOAN"),
    "T1 Candidate MUST record in_progress spark ID in sourceSparkIds"
  );
  assert.equal(
    st.macro.funnel?.candidate?.hasStructuredHook,
    false,
    "T1 prose-only in_progress without explicit investing must NOT pre-confirm structured hook (P1-3)"
  );

  // Turn 2: explicit investing on same in_progress spark -> promotes cleanly to Converged (NOT dropping to Spread!)
  st = applySyncResult(
    st,
    {
      fact_line: "他只肯出一百块，对方正斟酌是否点头。",
      consumed_spark_ids: [],
      in_progress_spark_ids: ["SP_LOAN"],
      expired_spark_ids: [],
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_LOAN"],
      player_stance: "investing",
    },
    11
  ).state;
  assert.equal(
    st.macro.funnel?.mode,
    "converged",
    "T2 investing on same in_progress spark must promote Candidate -> Converged (must not drop to Spread)"
  );

  // Turn 3: continued investing stays Converged and refreshes lastActiveFloor
  st = applySyncResult(
    st,
    {
      fact_line: "她改拿青玉剑作抵，希望年底清偿债务。",
      consumed_spark_ids: [],
      in_progress_spark_ids: ["SP_LOAN"],
      expired_spark_ids: [],
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_LOAN"],
      player_stance: "investing",
    },
    12
  ).state;
  assert.equal(st.macro.funnel?.mode, "converged", "T3 continued investing must remain Converged");
  assert.equal(st.macro.funnel?.converged?.lastActiveFloor, 12);

  // 2) climax_blank / decelerate with active same-focus investing keeps backstage focus while letting stage yield
  let breatherSt = createDefaultState("audit_p1_1_breather");
  breatherSt.macro.initialized = true;
  breatherSt.macro.lastBrainFloor = 8;
  breatherSt.macro.funnel = { mode: "spread", candidate: null, converged: null, directed: null, recentClosedFocuses: [] };
  breatherSt.macro.sparks = [
    {
      id: "SP_LOAN",
      sourceType: "thread",
      sourceId: "周转灵石",
      urgency: "ready",
      onstage_spark: "女修试探借灵石周转。",
      trigger_hint: "桌边",
      status: "available",
      shownCount: 1,
      createdFloor: 8,
    },
  ];
  breatherSt = applySyncResult(
    breatherSt,
    {
      fact_line: "韩立追问周转数额，女修伸出两根手指。",
      consumed_spark_ids: [],
      in_progress_spark_ids: ["SP_LOAN"],
      expired_spark_ids: [],
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_LOAN"],
    },
    10
  ).state;
  breatherSt = applySyncResult(
    breatherSt,
    {
      fact_line: "两人压低声音细谈归期与抵押细节，气氛沉静。",
      consumed_spark_ids: [],
      in_progress_spark_ids: ["SP_LOAN"],
      expired_spark_ids: [],
      intensity: "peak",
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
      player_stance: "investing",
    },
    11
  ).state;
  assert.equal(breatherSt.micro.nextD0Action, "keep_blank", "Onstage still yields during climax_blank");
  assert.notEqual(
    breatherSt.macro.funnel?.mode,
    "spread",
    "climax_blank with active same-focus investing MUST keep backstage focus instead of wiping to Spread"
  );

  // 3) Historical stale sp.inProgress + unrelated investing turn (in_progress_spark_ids: []) MUST NOT falsely converge
  let staleInProg = createDefaultState("audit_p1_1_stale_inprog");
  staleInProg.macro.initialized = true;
  staleInProg.macro.lastBrainFloor = 8;
  staleInProg.macro.funnel = { mode: "spread", candidate: null, converged: null, directed: null, recentClosedFocuses: [] };
  staleInProg.macro.sparks = [
    {
      id: "SP_LOAN",
      sourceType: "thread",
      sourceId: "周转灵石",
      urgency: "ready",
      onstage_spark: "女修试探借灵石周转。",
      trigger_hint: "桌边",
      status: "available",
      shownCount: 1,
      createdFloor: 8,
    },
  ];
  staleInProg = applySyncResult(
    staleInProg,
    {
      fact_line: "女修顺口提起手头吃紧，韩立只点了点头。",
      consumed_spark_ids: [],
      in_progress_spark_ids: ["SP_LOAN"],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_LOAN"],
      player_stance: "observing",
    },
    10
  ).state;
  assert.equal(staleInProg.macro.sparks[0].inProgress, true);
  // Next turn: player invests in a COMPLETELY DIFFERENT topic; Sync reports in_progress_spark_ids: []
  staleInProg = applySyncResult(
    staleInProg,
    {
      fact_line: "韩立转去药园仔细清点年份成熟的紫猴花，研究丹方配比。",
      fact_involved: ["韩立", "紫猴花"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      player_stance: "investing",
    },
    11
  ).state;
  assert.notEqual(
    staleInProg.macro.funnel?.mode,
    "converged",
    "Historical sp.inProgress leftover MUST NOT falsely converge when current turn invests in an unrelated topic"
  );

  // 4) Counterexamples: prose started != player invested (uninvolved / observing / withdrawing from Spread)
  for (const stance of ["uninvolved", "withdrawing"] as const) {
    let cx = createDefaultState(`audit_p1_1_${stance}`);
    cx.macro.initialized = true;
    cx.macro.lastBrainFloor = 8;
    cx.macro.funnel = { mode: "spread", candidate: null, converged: null, directed: null, recentClosedFocuses: [] };
    cx.macro.sparks = [
      {
        id: "SP_LOAN",
        sourceType: "thread",
        sourceId: "周转灵石",
        urgency: "ready",
        onstage_spark: "女修试探借灵石周转。",
        trigger_hint: "桌边",
        status: "available",
        shownCount: 1,
        createdFloor: 8,
      },
    ];
    cx = applySyncResult(
      cx,
      {
        fact_line: "女修独自提起周转难处，韩立并未理会或明确回绝。",
        consumed_spark_ids: [],
        in_progress_spark_ids: ["SP_LOAN"],
        expired_spark_ids: [],
        intensity: "calm",
        next_stage_mode: "play_picks",
        d0_pick_ids: [],
        player_stance: stance,
      },
      10
    ).state;
    assert.equal(
      cx.macro.funnel?.mode,
      "spread",
      `From Spread, player_stance=${stance} must NEVER seed Candidate even if spark is in_progress`
    );
  }

  // Passive observing across 3 turns NEVER promotes to Converged
  let obs = createDefaultState("audit_p1_1_observing");
  obs.macro.initialized = true;
  obs.macro.lastBrainFloor = 8;
  obs.macro.funnel = { mode: "spread", candidate: null, converged: null, directed: null, recentClosedFocuses: [] };
  obs.macro.sparks = [
    {
      id: "SP_LOAN",
      sourceType: "thread",
      sourceId: "周转灵石",
      urgency: "ready",
      onstage_spark: "女修试探借灵石周转。",
      trigger_hint: "桌边",
      status: "available",
      shownCount: 1,
      createdFloor: 8,
    },
  ];
  for (const fl of [10, 11, 12]) {
    obs = applySyncResult(
      obs,
      {
        fact_line: `女修继续试探借钱，韩立始终沉默喝茶观察（F${fl}）。`,
        consumed_spark_ids: [],
        in_progress_spark_ids: ["SP_LOAN"],
        expired_spark_ids: [],
        intensity: "calm",
        next_stage_mode: "play_picks",
        d0_pick_ids: ["SP_LOAN"],
        player_stance: "observing",
      },
      fl
    ).state;
  }
  assert.notEqual(
    obs.macro.funnel?.mode,
    "converged",
    "Repeated passive observing must NEVER promote to Converged"
  );
});

test("Audit P1-2: epistemic isolation blocks private/uncertain/hypothesis/belief/plan fact_line from leaking into inProgressSummary and @D0 while preserving backstage recentFacts", () => {
  const mkState = (id: string) => {
    const s = createDefaultState(id);
    s.macro.initialized = true;
    s.macro.lastBrainFloor = 8;
    s.macro.sparks = [
      {
        id: "SP_A",
        sourceType: "thread",
        sourceId: "元瑶密谈",
        focusTag: "元瑶密谈",
        urgency: "ready",
        onstage_spark: "元瑶欲言又止地打量人群，低声试探韩立对拍卖行底细的看法。",
        trigger_hint: "茶楼雅间",
        characterStance: "元瑶神色戒备却有求于人",
        status: "available",
        shownCount: 1,
        createdFloor: 8,
      },
      {
        id: "SP_B",
        sourceType: "thread",
        sourceId: "药铺账目",
        focusTag: "药铺账目",
        urgency: "casual",
        onstage_spark: "掌柜拿着账本凑过来核对上月灵草差额。",
        trigger_hint: "柜台前",
        status: "available",
        shownCount: 1,
        createdFloor: 8,
      },
    ];
    return s;
  };

  // Exact external audit payload: private hypothesis held only by 元瑶
  const res = applySyncResult(
    mkState("audit_p1_2_hypo"),
    {
      fact_line: "元瑶暗自怀疑幕后买家是极阴，此事尚无旁人知晓。",
      fact_epistemic: "hypothesis",
      fact_certainty: "uncertain",
      fact_holders: ["元瑶"],
      in_progress_spark_ids: ["SP_A"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_A"],
    },
    10
  );
  const st = res.state;
  const spA = st.macro.sparks.find((s) => s.id === "SP_A")!;
  assert.equal(spA.inProgress, true, "SP_A should still be marked inProgress");
  assert.ok(
    !spA.inProgressSummary || !spA.inProgressSummary.includes("幕后买家是极阴"),
    "Private hypothesis MUST NOT be written into sp.inProgressSummary"
  );
  const d0 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
  assert.ok(
    !d0.d0Text.includes("幕后买家是极阴") && !d0.d0Text.includes("元瑶暗自怀疑"),
    "@D0 MUST NOT leak private character hypothesis as public progress"
  );
  assert.ok(d0.d0Text.includes("进行中承接"), "@D0 must fall back to neutral continuation cue");
  // Backstage recentFacts MUST preserve the private hypothesis intact!
  assert.ok(
    st.micro.recentFacts.some(
      (f) =>
        f.fact.includes("幕后买家是极阴") &&
        f.epistemicType === "hypothesis" &&
        f.certainty === "uncertain" &&
        f.holders?.includes("元瑶")
    ),
    "Backstage recentFacts MUST retain private character cognition intact"
  );

  // Also block confirmed fact when restricted to private fact_holders (e.g. ["元瑶"])
  const privateFactSt = applySyncResult(
    mkState("audit_p1_2_private_holder"),
    {
      fact_line: "元瑶悄悄在袖底捏碎了一枚传音符，在场无人察觉。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_holders: ["元瑶"],
      in_progress_spark_ids: ["SP_A"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_A"],
    },
    10
  ).state;
  const d0Priv = compileAdvisoryCompass(privateFactSt, { d0PressureMode: "auto" });
  assert.ok(
    !d0Priv.d0Text.includes("捏碎了一枚传音符"),
    "Epistemically scoped fact (non-empty fact_holders) MUST NOT leak into @D0 public progress"
  );

  // Also prevent copying one fact_line onto multiple unrelated in_progress sparks in the same turn
  const multiSt = applySyncResult(
    mkState("audit_p1_2_multi"),
    {
      fact_line: "元瑶与韩立围绕拍卖行底细交换了第一轮试探。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["韩立", "元瑶"],
      in_progress_spark_ids: ["SP_A", "SP_B"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_B"],
    },
    10
  ).state;
  const spB = multiSt.macro.sparks.find((s) => s.id === "SP_B")!;
  assert.ok(
    !spB.inProgressSummary || !spB.inProgressSummary.includes("拍卖行底细"),
    "Unrelated second in_progress spark SP_B must not receive SP_A's fact_line"
  );
});

test("Audit P1-3: climax_blank with d0RespectClimaxBlank=false and firewall fallback NEVER blindly auto-pick newly unlocked unreviewed prerequisite spark, while allowing legal progression once Sync reviews it", () => {
  const mkPrereqState = (id: string) => {
    const s = createDefaultState(id);
    s.macro.initialized = true;
    s.macro.lastBrainFloor = 8;
    s.micro.turnsSinceBrain = 1;
    s.macro.sparks = [
      {
        id: "SP_L1",
        sourceType: "thread",
        sourceId: "借据风波",
        focusTag: "借据风波",
        funnelLayer: "L1",
        urgency: "ready",
        onstage_spark: "女修递来一张空白借据请韩立画押。",
        trigger_hint: "议价时",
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
        onstage_spark: "女修顺势掏出盖好指印的借据副本核对归期。",
        trigger_hint: "签下借据后",
        status: "available",
        shownCount: 0,
        createdFloor: 8,
      },
    ];
    return s;
  };

  // Case 1: applySyncResult with d0RespectClimaxBlank: false + climax_blank after consuming SP_L1 (player tore up IOU & gifted stones)
  const afterClimaxNoRespect = applySyncResult(
    mkPrereqState("audit_p1_3_climax_false"),
    {
      fact_line: "韩立直接撕掉空白借据，将灵石作为赠礼推了过去。",
      consumed_spark_ids: ["SP_L1"],
      expired_spark_ids: [],
      intensity: "peak",
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
    },
    10,
    0,
    5,
    { d0RespectClimaxBlank: false }
  ).state;
  assert.deepEqual(
    afterClimaxNoRespect.micro.nextD0PickIds,
    [],
    "climax_blank with d0RespectClimaxBlank=false MUST NOT auto-pick newly unlocked SP_L2"
  );
  const d0Case1 = compileAdvisoryCompass(afterClimaxNoRespect, { d0RespectClimaxBlank: false });
  assert.equal(
    d0Case1.selectedSparkIds.includes("SP_L2"),
    false,
    "@D0 must not render unreviewed newly unlocked SP_L2"
  );

  // Case 2: applySyncResult with default d0RespectClimaxBlank: true, THEN compileAdvisoryCompass called with d0RespectClimaxBlank: false
  const afterClimaxDefault = applySyncResult(
    mkPrereqState("audit_p1_3_firewall_override"),
    {
      fact_line: "韩立撕掉借据，场面一时温情脉脉。",
      consumed_spark_ids: ["SP_L1"],
      expired_spark_ids: [],
      intensity: "peak",
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
    },
    10,
    0,
    5,
    { d0RespectClimaxBlank: true }
  ).state;
  const d0Case2 = compileAdvisoryCompass(afterClimaxDefault, { d0RespectClimaxBlank: false });
  assert.equal(
    d0Case2.selectedSparkIds.includes("SP_L2"),
    false,
    "Firewall climax override fallback (selectDefaultFirstTurnSparks) MUST NOT grab newly unlocked unreviewed SP_L2"
  );

  // Case 3: On the NEXT turn, Sync actually sees SP_L2 in its prompt and explicitly picks it -> legal progression works!
  const nextSyncPrompt = buildSyncPrompt(
    makeCtx(11, "借据已经签好按了指印，咱们核对一下条款吧。", "女修收好灵石，展开纸页。"),
    afterClimaxDefault
  );
  assert.ok(nextSyncPrompt.userPrompt.includes("SP_L2"), "Next turn Sync prompt must present unlocked SP_L2 for review");
  const afterReviewedPick = applySyncResult(
    afterClimaxDefault,
    {
      fact_line: "双方已妥善签字画押，准备核对副本归期。",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_L2"],
    },
    11
  ).state;
  assert.deepEqual(
    afterReviewedPick.micro.nextD0PickIds,
    ["SP_L2"],
    "Once Sync reviews SP_L2 on a subsequent turn and picks it, progression must work legally"
  );
});

test("Audit P2-1: cross-box unlanded brief ranks by relevance/value instead of raw order, preserves trigger/stance, and separates shownCount=0 vs shownCount=1 unknown status", () => {
  const st = createDefaultState("audit_p2_1");
  st.macro.initialized = true;
  st.macro.funnel = {
    mode: "candidate",
    candidate: {
      focus: "虚天鼎暗契",
      entities: ["玄骨", "虚天鼎"],
      originFloor: 9,
      lastActiveFloor: 10,
      engagedTurns: 1,
      evidenceExcerpts: ["F10: 韩立追问虚天鼎内殿禁制"],
      sourceSparkIds: [],
      hasStructuredHook: false,
    },
    converged: null,
    directed: null,
    recentClosedFocuses: [],
  };
  // Put 5 low-relevance sparks first, and a HIGH-VALUE relevant 6th spark at index 5!
  st.macro.sparks = [
    ...Array.from({ length: 5 }, (_, idx) => ({
      id: `SP_LOW_${idx + 1}`,
      sourceType: "thread" as const,
      sourceId: `闲散路人${idx + 1}`,
      urgency: "casual" as const,
      onstage_spark: `街角茶摊闲人甲${idx + 1}随口聊起昨夜雨势与集市菜价。`,
      trigger_hint: "路过茶摊时",
      characterStance: "路人闲谈无甚紧要",
      status: "available" as const,
      shownCount: 0,
      createdFloor: 4,
    })),
    {
      id: "SP_HIGH_6",
      sourceType: "thread",
      sourceId: "玄骨暗契",
      focusTag: "虚天鼎暗契",
      urgency: "ready",
      onstage_spark: "玄骨趁众人被寒雾阻隔视线，以极细神识抛出虚天鼎暗契的真实筹码与退路条件。",
      trigger_hint: "踏入内殿寒雾走廊时",
      characterStance: "玄骨既想借韩立破禁又防其反水",
      status: "available",
      shownCount: 0,
      createdFloor: 9,
    },
    {
      id: "SP_SHOWN_ONCE",
      sourceType: "thread",
      sourceId: "元瑶托付",
      urgency: "brewing",
      onstage_spark: "元瑶指尖轻扣青玉匣，试探韩立是否知晓养魂木去向。",
      trigger_hint: "石廊独处间隙",
      characterStance: "元瑶欲借力却不敢亮底",
      status: "available",
      shownCount: 1,
      createdFloor: 8,
    },
  ];

  const ctx = makeCtx(11, "我追问玄骨关于虚天鼎内殿禁制的底细。", "寒雾翻涌，众人暂歇于石阶前。");
  const brain = buildBrainTickPrompt(ctx, st, "换盒续编");

  // 1) 6th high-value/relevant spark MUST surface instead of being cut off by raw array order
  assert.ok(
    brain.userPrompt.includes("虚天鼎暗契的真实筹码"),
    "High-value relevant 6th unlanded spark must be selected over lower-value earlier sparks"
  );
  // 2) Key trigger_hint and characterStance must be preserved concisely
  assert.ok(
    brain.userPrompt.includes("踏入内殿寒雾走廊时") && brain.userPrompt.includes("防其反水"),
    "Cross-box brief must preserve key trigger condition and character stance"
  );
  // 3) shownCount === 1 MUST NOT be grouped under '均尚未在正文发生' — unknown must remain unknown!
  const shownOnceIdx = brain.userPrompt.indexOf("养魂木去向");
  assert.ok(shownOnceIdx > 0, "shownCount=1 spark should be surfaced");
  const snippetBeforeShownOnce = brain.userPrompt.slice(Math.max(0, shownOnceIdx - 220), shownOnceIdx);
  assert.ok(
    !snippetBeforeShownOnce.includes("均尚未在正文发生"),
    "shownCount=1 spark MUST NOT be labeled '均尚未在正文发生' (unknown must stay unknown)"
  );
  assert.ok(
    snippetBeforeShownOnce.includes("未知") || snippetBeforeShownOnce.includes("正文是否提及未知"),
    "shownCount=1 section must explicitly state prose occurrence is unknown"
  );
});

test("Audit P2-2: Converged A09 lens and Brain prompt align with Pizza model (support longitudinal, lateral branching, parallel directions, or combinations instead of forcing rigid L1-L3 staircase)", () => {
  const st = createDefaultState("audit_p2_2");
  st.macro.initialized = true;
  st.macro.funnel = {
    mode: "converged",
    candidate: null,
    converged: {
      focus: "虚天鼎暗契",
      entities: ["玄骨"],
      enteredFloor: 10,
      lastActiveFloor: 11,
      landedL0Summary: "韩立已与玄骨初步议定分账底线",
      landedL0Floors: [10, 11],
      unengagedBoxes: 0,
      engagedInCurrentBox: true,
      pierceConsumed: false,
    },
    directed: null,
    recentClosedFocuses: [],
  };

  const ops = selectTailConditionalOperators(st, 12);
  const a09 = ops.find((o) => o.id === "A09_CONVERGE_DEPTH");
  assert.ok(a09, "A09_CONVERGE_DEPTH lens must activate in Converged mode");
  assert.ok(
    !a09!.prompt.includes("盒内给 3~4 枚分层递增切口"),
    "A09 lens must no longer mechanically mandate 3~4 linear tiered sparks"
  );
  assert.ok(
    a09!.prompt.includes("横向") && a09!.prompt.includes("平行"),
    "A09 lens must explicitly allow lateral branching and parallel directions alongside optional longitudinal deepening"
  );

  const brain = buildBrainTickPrompt(
    makeCtx(12, "我追问玄骨内殿禁制怎么破。", "玄骨微微一笑。"),
    st,
    "聚焦展开"
  );
  assert.ok(
    brain.systemPrompt.includes("横向") && brain.systemPrompt.includes("平行"),
    "Brain system prompt must unify Converged guidance with Pizza model principles"
  );
});

test("Round-2 Audit P1-1: multi-spark parallel in_progress attributes focus by event evidence (order-invariant even without focusTag) and stays observing when ambiguous", () => {
  const mkPairState = (order: "AB" | "BA", withFocusTag: boolean): NdeV5State => {
    const s = createDefaultState(`r2_p1_1_${order}_${withFocusTag}`);
    s.macro.initialized = true;
    s.macro.lastBrainFloor = 8;
    s.macro.funnel = {
      mode: "spread",
      candidate: null,
      converged: null,
      directed: null,
      recentClosedFocuses: [],
    };
    const spA = {
      id: "SP_A",
      sourceType: "thread" as const,
      sourceId: "元瑶借款",
      ...(withFocusTag ? { focusTag: "元瑶借灵石" } : {}),
      urgency: "ready" as const,
      onstage_spark: "元瑶低声向韩立借两百灵石周转。",
      trigger_hint: "偏厅落座时",
      characterStance: "元瑶神色窘迫但克制",
      status: "available" as const,
      shownCount: 1,
      createdFloor: 8,
    };
    const spB = {
      id: "SP_B",
      sourceType: "thread" as const,
      sourceId: "追查失踪弟子",
      ...(withFocusTag ? { focusTag: "追查失踪弟子" } : {}),
      urgency: "ready" as const,
      onstage_spark: "玄骨请韩立追查失踪弟子的下落。",
      trigger_hint: "廊下独处时",
      characterStance: "玄骨暗藏算计",
      status: "available" as const,
      shownCount: 1,
      createdFloor: 8,
    };
    s.macro.sparks = order === "AB" ? [spA, spB] : [spB, spA];
    return s;
  };

  for (const withFocusTag of [true, false]) {
    const results: Array<{ mode?: string; focus?: string; t1Ids: string[] }> = [];
    for (const order of ["AB", "BA"] as const) {
      let st = mkPairState(order, withFocusTag);
      // Turn 1: both SP_A and SP_B start simultaneously, but fact_line/fact_involved/d0_pick_ids clearly point to SP_B
      st = applySyncResult(
        st,
        {
          fact_line: "韩立只追问玄骨失踪弟子的姓氏。",
          fact_involved: ["玄骨", "韩立"],
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_B", "SP_A"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_B"],
        },
        10
      ).state;
      assert.equal(st.macro.funnel?.mode, "candidate", `order=${order} T1 should seed Candidate for SP_B`);
      const t1Ids = [...(st.macro.funnel?.candidate?.sourceSparkIds || [])];
      assert.deepEqual(
        t1Ids,
        ["SP_B"],
        `order=${order} (focusTag=${withFocusTag}) MUST bind Candidate ONLY to SP_B, never mechanically merge SP_A`
      );
      assert.ok(
        !st.macro.funnel?.candidate?.focus.includes("元瑶") &&
          !st.macro.funnel?.candidate?.focus.includes("灵石"),
        `order=${order} (focusTag=${withFocusTag}) Candidate focus must belong to SP_B, got: ${st.macro.funnel?.candidate?.focus}`
      );

      // Turn 2: only SP_B continues with investing -> MUST converge to SP_B (disappeared disciple), NEVER SP_A (borrowing)
      st = applySyncResult(
        st,
        {
          fact_line: "韩立继续追问失踪弟子最后现身的地点。",
          fact_involved: ["玄骨", "韩立"],
          consumed_spark_ids: [],
          in_progress_spark_ids: ["SP_B"],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_B"],
          player_stance: "investing",
        },
        11
      ).state;
      assert.equal(st.macro.funnel?.mode, "converged", `order=${order} T2 investing on SP_B must converge`);
      const convFocus = st.macro.funnel?.converged?.focus || "";
      assert.ok(
        !convFocus.includes("元瑶") && !convFocus.includes("灵石"),
        `order=${order} (focusTag=${withFocusTag}) MUST NOT converge onto 元瑶借款, got: ${convFocus}`
      );
      assert.ok(
        convFocus.includes("失踪弟子") || convFocus.includes("玄骨"),
        `order=${order} (focusTag=${withFocusTag}) MUST converge onto 追查失踪弟子, got: ${convFocus}`
      );
      results.push({ mode: st.macro.funnel?.mode, focus: convFocus, t1Ids });
    }
    // Order invariance: swapping [SP_A, SP_B] <-> [SP_B, SP_A] produces identical narrative judgment
    assert.deepEqual(results[0], results[1], `Swapping sparks order (focusTag=${withFocusTag}) must not alter focus attribution`);
  }

  // Ambiguous simultaneous start: two parallel sparks both open with NO disambiguating evidence -> stay Spread observing, order-invariant!
  const ambAB = applySyncResult(
    mkPairState("AB", false),
    {
      fact_line: "偏厅内众人各自落座，一时间气氛微妙。",
      fact_involved: ["韩立"],
      consumed_spark_ids: [],
      in_progress_spark_ids: ["SP_A", "SP_B"],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    10
  ).state;
  const ambBA = applySyncResult(
    mkPairState("BA", false),
    {
      fact_line: "偏厅内众人各自落座，一时间气氛微妙。",
      fact_involved: ["韩立"],
      consumed_spark_ids: [],
      in_progress_spark_ids: ["SP_A", "SP_B"],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    10
  ).state;
  assert.equal(ambAB.macro.funnel?.mode, "spread", "Ambiguous parallel sparks must stay in Spread observing instead of guessing by array order");
  assert.equal(ambBA.macro.funnel?.mode, "spread", "Swapped ambiguous parallel sparks must identically stay in Spread");
});

test("Round-2 Audit P1-2: inProgressSummary checks public safety AND event relevance separately (blocks protagonist-only cross-talk and single-spark unrelated soup)", () => {
  // 1) Multi-spark cross-talk: SP_A (元瑶借款) and SP_B (玄骨失踪弟子) both in_progress; fact_line is about SP_B and mentions protagonist 韩立
  const multi = createDefaultState("r2_p1_2_multi");
  multi.macro.initialized = true;
  multi.macro.sparks = [
    {
      id: "SP_A",
      sourceType: "thread",
      sourceId: "元瑶借款",
      urgency: "ready",
      onstage_spark: "元瑶向韩立借两百灵石周转。",
      trigger_hint: "偏厅",
      status: "available",
      shownCount: 1,
      createdFloor: 8,
    },
    {
      id: "SP_B",
      sourceType: "thread",
      sourceId: "追查失踪弟子",
      urgency: "ready",
      onstage_spark: "玄骨请韩立追查失踪弟子下落。",
      trigger_hint: "廊下",
      status: "available",
      shownCount: 1,
      createdFloor: 8,
    },
  ];
  const afterMulti = applySyncResult(
    multi,
    {
      fact_line: "韩立只追问玄骨失踪弟子的姓氏。",
      fact_involved: ["玄骨", "韩立"],
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      consumed_spark_ids: [],
      in_progress_spark_ids: ["SP_B", "SP_A"],
      expired_spark_ids: [],
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_B"],
    },
    10
  ).state;
  const spAAfter = afterMulti.macro.sparks.find((s) => s.id === "SP_A")!;
  const spBAfter = afterMulti.macro.sparks.find((s) => s.id === "SP_B")!;
  assert.equal(spBAfter.inProgressSummary, "韩立只追问玄骨失踪弟子的姓氏。", "SP_B should receive its own relevant public progress summary");
  assert.equal(
    spAAfter.inProgressSummary,
    undefined,
    "SP_A MUST NOT receive SP_B's fact_line merely because both mention protagonist 韩立"
  );

  // 2) Single in-progress spark MUST STILL verify event relevance: borrowing spark must NOT receive unrelated waiter-bringing-soup fact_line!
  const single = createDefaultState("r2_p1_2_single_soup");
  single.macro.initialized = true;
  single.macro.sparks = [
    {
      id: "SP_LOAN",
      sourceType: "thread",
      sourceId: "元瑶借款",
      urgency: "ready",
      onstage_spark: "元瑶向韩立借两百灵石周转。",
      trigger_hint: "客栈二楼",
      status: "available",
      shownCount: 1,
      createdFloor: 8,
    },
  ];
  const afterSoup = applySyncResult(
    single,
    {
      fact_line: "店小二端来一碗热汤放在韩立桌前。",
      fact_involved: ["店小二", "韩立"],
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      consumed_spark_ids: [],
      in_progress_spark_ids: ["SP_LOAN"],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_LOAN"],
    },
    10
  ).state;
  const loanAfter = afterSoup.macro.sparks.find((s) => s.id === "SP_LOAN")!;
  assert.equal(loanAfter.inProgress, true);
  assert.equal(
    loanAfter.inProgressSummary,
    undefined,
    "Single in-progress borrowing spark MUST NOT accept unrelated waiter-soup fact_line as inProgressSummary"
  );
  const d0Soup = compileAdvisoryCompass(afterSoup, { d0PressureMode: "auto" });
  assert.ok(!d0Soup.d0Text.includes("端来一碗热汤"), "@D0 must fall back to neutral continuation cue without unrelated soup text");
  assert.ok(d0Soup.d0Text.includes("进行中承接"), "@D0 should still render neutral in-progress continuation cue");
});

test("Round-2 Audit P1-3: missing investment receipt on Turn 2 (empty in_progress + omitted player_stance + NPC repeating opening) MUST NOT promote to Converged or pierce cooldown", () => {
  let st = createDefaultState("r2_p1_3_missing_receipt");
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 8;
  st.micro.turnsSinceBrain = 1;
  st.macro.funnel = {
    mode: "spread",
    candidate: null,
    converged: null,
    directed: null,
    recentClosedFocuses: [],
  };
  st.macro.sparks = [
    {
      id: "SP_LOAN",
      sourceType: "thread",
      sourceId: "周转灵石",
      urgency: "ready",
      onstage_spark: "元瑶低声试探能否向韩立借两百灵石周转。",
      trigger_hint: "客栈二楼",
      status: "available",
      shownCount: 1,
      createdFloor: 8,
    },
  ];

  // Turn 1: spark enters in_progress with NO player_stance (prose opened, investment unknown) -> Candidate observing
  st = applySyncResult(
    st,
    {
      fact_line: "元瑶试探向韩立借两百灵石周转。",
      fact_involved: ["元瑶", "韩立"],
      consumed_spark_ids: [],
      in_progress_spark_ids: ["SP_LOAN"],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_LOAN"],
    },
    10
  ).state;
  assert.equal(st.macro.funnel?.mode, "candidate");
  assert.equal(st.micro.pendingConvergePierce, false);

  // Turn 2: NPC repeats opening, player does not respond, in_progress_spark_ids is [] and player_stance is omitted!
  st = applySyncResult(
    st,
    {
      fact_line: "元瑶见韩立沉默，又轻声重复了一遍借两百灵石周转的难处。",
      fact_involved: ["元瑶", "韩立"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_LOAN"],
    },
    11
  ).state;
  assert.notEqual(
    st.macro.funnel?.mode,
    "converged",
    "Missing in_progress_spark_ids + omitted player_stance MUST NEVER treat unknown as player investment and converge"
  );
  assert.equal(
    st.micro.pendingConvergePierce,
    false,
    "Missing investment receipt MUST NOT pierce Brain cooldown"
  );
});

test("Round-2 Audit P2: rawPickList rejects same-turn newly unlocked unreviewed L2 so nextD0PickIds never contradicts unreviewedUnlockedSparkIds", () => {
  const st = createDefaultState("r2_p2_prereq_unified");
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 8;
  st.micro.turnsSinceBrain = 1;
  st.macro.sparks = [
    {
      id: "SP_L1",
      sourceType: "thread",
      sourceId: "借据风波",
      focusTag: "借据风波",
      funnelLayer: "L1",
      urgency: "ready",
      onstage_spark: "女修递来一张空白借据请韩立画押。",
      trigger_hint: "议价时",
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
      onstage_spark: "女修顺势掏出盖好指印的借据副本核对归期。",
      trigger_hint: "签下借据后",
      status: "available",
      shownCount: 0,
      createdFloor: 8,
    },
  ];

  // Same turn: Sync consumes SP_L1 AND hallucinates picking SP_L2 (which Sync never saw in this turn's prompt!)
  const afterSameTurn = applySyncResult(
    st,
    {
      fact_line: "韩立直接撕毁借据改以赠予处理。",
      consumed_spark_ids: ["SP_L1"],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_L2"],
    },
    10
  ).state;

  const picked = afterSameTurn.micro.nextD0PickIds || [];
  const unreviewed = afterSameTurn.micro.unreviewedUnlockedSparkIds || [];
  assert.equal(
    picked.includes("SP_L2"),
    false,
    "rawPickList MUST reject same-turn newly unlocked SP_L2 that Sync never saw"
  );
  assert.ok(
    unreviewed.includes("SP_L2"),
    "SP_L2 should remain recorded in unreviewedUnlockedSparkIds until next Sync review"
  );
  // Invariant: intersection of nextD0PickIds and unreviewedUnlockedSparkIds must ALWAYS be empty
  const overlap = picked.filter((id) => unreviewed.includes(id));
  assert.deepEqual(overlap, [], "nextD0PickIds and unreviewedUnlockedSparkIds must never contradict each other");

  // Next turn: Sync now sees SP_L2 and explicitly picks it -> succeeds cleanly with zero contradiction
  const afterNextTurn = applySyncResult(
    afterSameTurn,
    {
      fact_line: "女修核对后续细节。",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_L2"],
    },
    11
  ).state;
  assert.deepEqual(afterNextTurn.micro.nextD0PickIds, ["SP_L2"]);
  assert.deepEqual(afterNextTurn.micro.unreviewedUnlockedSparkIds, []);
});


