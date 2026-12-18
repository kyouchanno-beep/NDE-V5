import test from "node:test";
import assert from "node:assert/strict";
import { buildUserTextExcerpt, harvestContext } from "./harvester";
import { compileAdvisoryCompass } from "./firewall";
import { advanceFunnelOnSync } from "./funnel";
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
    if (sc < 2) {
      assert.ok(
        bA.userPrompt.includes("尚未在正文发生，严禁当作既成事实"),
        "Unlanded upstream brief must explicitly guard against treating unhappened sparks as facts"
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
