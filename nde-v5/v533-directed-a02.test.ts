import assert from "node:assert/strict";
import test from "node:test";
import {
  applySyncA02Updates,
  getActiveHardLedgers,
  mergeBrainHardLedgers,
  sanitizeA02OnstageBoundary,
} from "./a02";
import { formatDirectedSyncBrief, parseDirectedDraftFromWritersRoom } from "./directed";
import { compileAdvisoryCompass } from "./firewall";
import { parseBrainProseOutput, validateAndSanitizeSyncResult } from "./llm";
import { buildBrainTickPrompt, buildSyncPrompt, buildWritersRoomPrompt } from "./prompts";
import {
  abortDirectedState,
  adoptDirectedDraftState,
  applySyncResult,
  createDefaultState,
  editDirectedBeatsState,
  mergeBrainPayload,
  pauseDirectedState,
  resumeDirectedState,
  rollbackToFloor,
  saveFloorCheckpoint,
} from "./state";
import type { HarvestedContext, NdeV5State, SyncCheckResult } from "./types";

function makeCtx(overrides: Partial<HarvestedContext> = {}): HarvestedContext {
  return {
    chatId: "v533_test_chat",
    charName: "韩立",
    charHash: "char_hash_v533",
    userName: "道友",
    chatBindingKey: "char_hash_v533::v533_test_chat",
    totalFloors: 10,
    lastIsUser: false,
    assistantTurnCount: 5,
    isBlankOrMinimalCard: false,
    charCardBio: "修仙界散修与多方势力博弈。",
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
        floor: 9,
        role: "user",
        proseExcerpt: "我收起玉简，静静看着殿内各方反应。",
        summary: "玩家观望殿内各方",
        rawLength: 20,
        swipeId: 0,
      },
      {
        floor: 10,
        role: "assistant",
        proseExcerpt: "星宫长老与极阴祖师各自按剑不动，殿中寒气逼人。",
        summary: "各方僵持",
        rawLength: 24,
        swipeId: 0,
      },
    ],
    historicalSummaries: [],
    latestAssistantTurn: {
      floor: 10,
      role: "assistant",
      proseExcerpt: "星宫长老与极阴祖师各自按剑不动，殿中寒气逼人。",
      summary: "各方僵持",
      rawLength: 24,
      swipeId: 0,
    },
    latestUserText: "我收起玉简，静静看着殿内各方反应。",
    recentScanText: "虚天殿 寒气 星宫",
    lastFloor: 10,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
    ...overrides,
  };
}

function makeBaseSync(overrides: Partial<SyncCheckResult> = {}): SyncCheckResult {
  return {
    consumed_spark_ids: [],
    intensity: "friction",
    tension_mood: "conflict",
    fact_line: "双方完成一轮试探。",
    fact_epistemic: "fact",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: [],
    ...overrides,
  };
}

function initState(): NdeV5State {
  const st = createDefaultState("v533_test_chat");
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 8;
  st.macro.onstageDirection = "青霜茶庄雨夜灯影微暖。";
  st.macro.sparks = [
    {
      id: "SP_8_1",
      sourceType: "thread",
      sourceId: "虚天殿取宝",
      urgency: "ready",
      onstage_spark: "玄骨传音催促趁乱靠近冰火道。",
      trigger_hint: "玩家表露出探查冰火道意图时",
      characterStance: "玄骨语带试探，留三分余地。",
      status: "available",
      shownCount: 0,
      createdFloor: 8,
    },
  ];
  st.micro.lastSyncedFloor = 9;
  return st;
}

// =========================================================================
// STAGE 1: Directed Sequence Lifecycle & L0 Sparse Gating
// =========================================================================

test("S1-1: parseDirectedDraftFromWritersRoom parses multi-line & inline drafts and preserves [PROPOSAL]", () => {
  const raw = [
    "我们可以按三拍走这段夜谈：",
    "[DIRECTED_SEQ] 雨夜摊牌",
    "1. 先借旧账墨迹逼沈清秋承认库房有人动过 | 提示：借添茶或翻页的自然停顿带出",
    "2. 趁她试探时亮出半张盐引残角换取口风",
    "3. 敲定暂时的合作底线后各自退回体面",
    "[/DIRECTED_SEQ]",
    "[PROPOSAL] 保持克制体面，不要突然撕破脸",
  ].join("\n");

  const parsed = parseDirectedDraftFromWritersRoom(raw);
  assert.ok(parsed.draft, "should parse multi-line [DIRECTED_SEQ]");
  assert.equal(parsed.draft!.title, "雨夜摊牌");
  assert.equal(parsed.draft!.beats.length, 3);
  assert.equal(parsed.draft!.beats[0].onstageCue, "借添茶或翻页的自然停顿带出");
  assert.ok(!parsed.bodyText.includes("[DIRECTED_SEQ]"));
  assert.ok(parsed.bodyText.includes("[PROPOSAL] 保持克制体面"));

  // Inline single-line form + >4 beats clamped to 4
  const inlineRaw =
    "好主意。\n[DIRECTED_SEQ] 五拍测试 | 1. 一拍 2. 二拍 3. 三拍 4. 四拍 5. 五拍";
  const parsedInline = parseDirectedDraftFromWritersRoom(inlineRaw);
  assert.ok(parsedInline.draft);
  assert.equal(parsedInline.draft!.beats.length, 4, "must clamp to max 4 beats");

  // Single-beat draft is rejected (2~4 beats required)
  const oneBeat = "[DIRECTED_SEQ] 单拍\n1. 只有一拍\n[/DIRECTED_SEQ]";
  assert.equal(parseDirectedDraftFromWritersRoom(oneBeat).draft, null);
});

test("S1-2: L0 sparse gating imposes ZERO extra Sync fields/bytes on ordinary Spread RP", () => {
  const st = initState();
  const ctx = makeCtx();
  assert.equal(st.macro.funnel?.mode, "spread");
  assert.equal(getActiveHardLedgers(st.macro.hardLedgers).length, 0);

  const syncPrompt = buildSyncPrompt(ctx, st);
  assert.ok(!syncPrompt.systemPrompt.includes("player_stance"), "Spread RP must not mount player_stance");
  assert.ok(!syncPrompt.systemPrompt.includes("directed_step"), "Spread RP must not mount directed_step");
  assert.ok(!syncPrompt.systemPrompt.includes("a02_updates"), "0 active ledgers must not mount a02_updates");
  assert.ok(!syncPrompt.userPrompt.includes("【玩家已确认的圆桌授权序列"));
  assert.ok(!syncPrompt.userPrompt.includes("【当前活跃局势硬底账"));

  // @D0 also has zero Directed / A02 blocks in ordinary Spread RP
  const d0 = compileAdvisoryCompass(st);
  assert.ok(!d0.d0Text.includes("🎬【玩家已确认当前节拍"));
  assert.ok(!d0.d0Text.includes("⚔️【局内行为边界】"));
});

test("S1-3: Directed activation, @D0 single-core-intent, auto-advance, early jump & natural return", () => {
  let st = initState();
  const ctx = makeCtx();
  st = adoptDirectedDraftState(
    st,
    {
      id: "DRAFT_1",
      title: "夜审旧账",
      beats: [
        { goal: "借松烟墨迹试探沈清秋反应", onstageCue: "借翻页停顿自然点出" },
        { goal: "亮出半张盐引残角试探她的底线", onstageCue: "借烛影微晃递出残角" },
        { goal: "敲定雨夜合作约定并各自收锋", onstageCue: "以续茶收束对话" },
      ],
    },
    10,
    "WR_A_1"
  );

  assert.equal(st.macro.funnel?.mode, "directed");
  assert.equal(st.macro.funnel?.directed?.currentBeatIndex, 0);

  // Sync prompt now mounts directed_step + player_stance (sparse gated ON)
  const syncPrompt = buildSyncPrompt(ctx, st);
  assert.ok(syncPrompt.systemPrompt.includes("directed_step"));
  assert.ok(syncPrompt.systemPrompt.includes("player_stance"));
  assert.ok(syncPrompt.userPrompt.includes("【玩家已确认的圆桌授权序列"));

  // @D0 injects active Directed beat and suppresses unconfirmed random sparks
  const d0 = compileAdvisoryCompass(st);
  assert.equal(d0.stageMode, "directed_beat");
  assert.ok(d0.d0Text.includes("🎬【玩家已确认当前节拍"));
  assert.ok(d0.d0Text.includes("借松烟墨迹试探沈清秋反应"));
  assert.ok(!d0.d0Text.includes("💡【台前当轮切口"));
  assert.ok(!d0.d0Text.includes("玄骨传音催促"));

  // Beat 1 completed -> auto-advance to Beat 2
  st = applySyncResult(
    st,
    makeBaseSync({
      directed_step: { action: "completed", reason: "沈清秋神色微顿，已承认墨迹出处" },
    }),
    11,
    0,
    4
  ).state;
  assert.equal(st.macro.funnel?.directed?.currentBeatIndex, 1);
  assert.equal(st.macro.funnel?.directed?.beats[0].status, "completed");
  assert.equal(st.macro.funnel?.directed?.beats[1].status, "active");

  // Continue on SAME floor (floor 11) is idempotent -> must NOT double-advance
  st = applySyncResult(
    st,
    makeBaseSync({
      directed_step: { action: "completed", reason: "续写补全细节" },
    }),
    11,
    0,
    4
  ).state;
  assert.equal(st.macro.funnel?.directed?.currentBeatIndex, 1, "same-floor Continue must not double-advance");

  // Early breakthrough on floor 12 jumps past Beat 2 & Beat 3 (next_beat = 4 > length 3) -> completes & returns to spread
  st = applySyncResult(
    st,
    makeBaseSync({
      directed_step: {
        action: "jumped_to",
        next_beat: 4,
        reason: "玩家一口气拿实证谈妥合作，直接提前走完全程",
      },
    }),
    12,
    0,
    4
  ).state;
  assert.equal(st.macro.funnel?.mode, "spread");
  assert.equal(st.macro.funnel?.directed?.status, "completed");
  assert.ok(
    st.macro.funnel?.recentClosedFocuses?.some((c) => c.focus === "夜审旧账"),
    "completed Directed sequence must be recorded in recentClosedFocuses"
  );
});

test("S1-4: Priority yield (explicit note, decelerate, climax_blank) & mild_detour auto-pause", () => {
  let st = initState();
  st = adoptDirectedDraftState(
    st,
    {
      id: "DRAFT_2",
      title: "天台坦白",
      beats: [
        { goal: "午休天台递出热饮打开话匣", onstageCue: "借风声递出罐装热饮" },
        { goal: "正面回应上周躲避的真实原因", onstageCue: "靠在栏杆边开口" },
      ],
    },
    10
  );

  // 1) Explicit director note yields Directed cleanly in @D0
  const d0Explicit = compileAdvisoryCompass(st, { hasExplicitDirectorNote: true });
  assert.notEqual(d0Explicit.stageMode, "directed_beat");
  assert.ok(!d0Explicit.d0Text.includes("🎬【玩家已确认当前节拍"));

  // Explicit director note on Sync carries over with zero detour penalty
  st = applySyncResult(
    st,
    makeBaseSync({ directed_step: { action: "mild_detour" } }),
    11,
    0,
    4,
    { hasExplicitDirectorNote: true }
  ).state;
  assert.equal(st.macro.funnel?.directed?.deferCount, 0, "explicit note must not increment detour count");
  assert.equal(st.macro.funnel?.directed?.status, "active");

  // 2) Decelerate yields Directed in @D0
  const decelSt = structuredClone(st);
  decelSt.micro.nextD0Action = "decelerate";
  decelSt.micro.nextDecelerateLens = "air_aftermath";
  const d0Decel = compileAdvisoryCompass(decelSt);
  assert.equal(d0Decel.stageMode, "decelerate_a");
  assert.ok(!d0Decel.d0Text.includes("🎬【玩家已确认当前节拍"));

  // 3) Climax blank yields Directed in @D0
  const climaxSt = structuredClone(st);
  climaxSt.micro.nextD0Action = "keep_blank";
  climaxSt.micro.nextD0Reason = "情绪高潮留白让戏";
  climaxSt.micro.lastPartnerWakeDecision = "no";
  const d0Climax = compileAdvisoryCompass(climaxSt);
  assert.equal(d0Climax.stageMode, "climax_blank");
  assert.ok(!d0Climax.d0Text.includes("🎬【玩家已确认当前节拍"));

  // 4) Mild detour tolerance: 2 carry-overs allowed, 3rd silently auto-pauses into spread
  st = applySyncResult(st, makeBaseSync({ directed_step: { action: "mild_detour" } }), 12, 0, 4).state;
  assert.equal(st.macro.funnel?.directed?.status, "active");
  assert.equal(st.macro.funnel?.directed?.deferCount, 1);

  st = applySyncResult(st, makeBaseSync({ directed_step: { action: "mild_detour" } }), 13, 0, 4).state;
  assert.equal(st.macro.funnel?.directed?.status, "active");
  assert.equal(st.macro.funnel?.directed?.deferCount, 2);

  st = applySyncResult(st, makeBaseSync({ directed_step: { action: "mild_detour" } }), 14, 0, 4).state;
  assert.equal(st.macro.funnel?.directed?.status, "paused", "3rd consecutive mild detour must silently auto-pause");
  assert.equal(st.macro.funnel?.mode, "spread");

  // Manual resume restores active Directed cleanly
  st = resumeDirectedState(st, 15);
  assert.equal(st.macro.funnel?.mode, "directed");
  assert.equal(st.macro.funnel?.directed?.status, "active");
  assert.equal(st.macro.funnel?.directed?.deferCount, 0);

  // Manual pause returns to spread
  st = pauseDirectedState(st, 16);
  assert.equal(st.macro.funnel?.mode, "spread");
  assert.equal(st.macro.funnel?.directed?.status, "paused");
});

test("S1-5: Edit remaining beats keeps completed beats immutable, Brain protects Directed, and Swipe/Delete rolls back atomically", () => {
  let st = initState();
  st = adoptDirectedDraftState(
    st,
    {
      id: "DRAFT_3",
      title: "冰火道潜行",
      beats: [
        { goal: "借雾气遮掩摸近寒气通道", onstageCue: "借寒雾隐匿身形" },
        { goal: "观察极阴与星宫先行探路", onstageCue: "静观两派人马落脚点" },
        { goal: "择机取走边缘灵草后撤退", onstageCue: "顺手收走冰壁寒髓" },
      ],
    },
    10
  );
  st = saveFloorCheckpoint(st, 10, 0);

  // Advance Beat 1 on floor 11
  st = applySyncResult(
    st,
    makeBaseSync({ directed_step: { action: "completed" } }),
    11,
    0,
    4
  ).state;
  st = saveFloorCheckpoint(st, 11, 0);
  assert.equal(st.macro.funnel?.directed?.currentBeatIndex, 1);

  // Edit remaining beats: Beat 1 (completed) must remain immutable!
  st = editDirectedBeatsState(
    st,
    [{ goal: "改道直接潜往侧殿石门" }],
    11,
    "侧殿改道"
  );
  assert.equal(st.macro.funnel?.directed?.title, "侧殿改道");
  assert.equal(st.macro.funnel?.directed?.beats[0].goal, "借雾气遮掩摸近寒气通道");
  assert.equal(st.macro.funnel?.directed?.beats[0].status, "completed");
  assert.equal(st.macro.funnel?.directed?.beats[1].goal, "改道直接潜往侧殿石门");
  assert.equal(st.macro.funnel?.directed?.beats[1].status, "active");

  // Brain refresh while Directed is active must NOT overwrite mode back to spread/converged
  const merged = mergeBrainPayload(
    st,
    {
      arc_wave: { volumeTitle: "虚天外殿", tidalPhase: "rising" },
      onstage_direction: "殿内气氛紧张",
      funnel_directive: { action: "spread", focus: "", reason: "自然铺开" },
      sparks: [],
    },
    11,
    false
  );
  assert.equal(merged.state.macro.funnel?.mode, "directed", "Brain merge must protect active Directed");
  assert.equal(merged.state.macro.funnel?.directed?.beats[1].goal, "改道直接潜往侧殿石门");

  // Rollback to floor 10 (Swipe / floor deletion) atomically restores Beat 1 active!
  const rolled = rollbackToFloor(st, 10, 0);
  assert.ok(rolled.rolledBack);
  assert.equal(rolled.state.macro.funnel?.directed?.currentBeatIndex, 0);
  assert.equal(rolled.state.macro.funnel?.directed?.title, "冰火道潜行");
  assert.equal(rolled.state.macro.funnel?.directed?.beats[0].status, "active");

  // Weak-model fallback: omitted directed_step & invalid rewind next_beat
  const weakOmitted = applySyncResult(st, makeBaseSync({}), 12, 0, 4).state;
  assert.equal(weakOmitted.macro.funnel?.directed?.currentBeatIndex, 1, "omitted directed_step carries over");
  const weakRewind = applySyncResult(
    st,
    makeBaseSync({ directed_step: { action: "jumped_to", next_beat: 1 } }),
    13,
    0,
    4
  ).state;
  assert.equal(weakRewind.macro.funnel?.directed?.currentBeatIndex, 1, "invalid rewind next_beat must be ignored");
});

// =========================================================================
// STAGE 2: A02 Qualitative Hard Ledgers, ACL, Two-Column Isolation & Anti-Retcon
// =========================================================================

test("S2-1: Brain parses - [硬底账] & - [硬底账退场], enforces max-2 active cap & 3-box stale decay", () => {
  const brainText = [
    "===【导演便签】===",
    "卷名：虚天博弈",
    "潮汐：rising",
    "===【后台底牌与后手】===",
    "① 格局：多方入殿各自心怀鬼胎。",
    "- [硬底账] HL_XUTIAN | 标题：虚天鼎争夺暗线 | 各方：极阴祖师、星宫长老、玄骨 | 底线：未确认虚天鼎禁制底细前，元婴修士绝不亲自以身犯险 | 筹码：玄骨知晓古禁制残缺处；星宫手握外殿封锁阵盘 | 交换条件：需要有人先踏入寒气通道探明机关 | 台前边界：几位元婴前辈言辞客气却步步留后手，绝不主动替晚辈挡第一道禁制",
    "- [硬底账] HL_YANG | 标题：蛮胡子试探 | 各方：蛮胡子、玩家 | 底线：未见真本事前不肯平分灵药 | 筹码：蛮胡子肉身强横可破外层冰壁 | 台前边界：蛮胡子豪爽大笑，却始终把最前排的险位让给同行者先试",
    "- [硬底账] HL_THIRD | 标题：第三条超上限 | 各方：散修甲、散修乙 | 底线：见势不妙立刻退走 | 筹码：外殿退路密图 | 台前边界：两名散修神色游移，随时准备抽身离场",
    "===【当期台前风向与引子】===",
    "场域气压：殿内寒气翻涌。",
    "关系与分寸：各方客套之下皆藏算计。",
  ].join("\n");

  const parsed = parseBrainProseOutput(brainText);
  assert.ok(parsed);
  assert.equal(parsed!.hard_ledger_updates?.length, 3);

  let st = initState();
  st = mergeBrainPayload(st, parsed!, 10, false).state;
  const active = getActiveHardLedgers(st.macro.hardLedgers);
  assert.equal(active.length, 2, "must cap active hard ledgers to max 2");
  const third = st.macro.hardLedgers?.find((l) => l.id === "HL_THIRD");
  assert.equal(third?.status, "dormant", "3rd active ledger must be demoted to dormant");

  // Prompt contains zero numeric affection/hostility/DC tables
  const brainPrompt = buildBrainTickPrompt(makeCtx(), st, "常规刷新");
  assert.ok(!/好感度\s*\d+|敌意值\s*\d+|DC\s*\d+|检定骰/i.test(brainPrompt.systemPrompt));

  // 3 consecutive Brain refreshes without touching HL_YANG auto-demotes it to dormant
  const emptyTick = {
    arc_wave: { volumeTitle: "虚天博弈", tidalPhase: "rising" as const },
    onstage_direction: "寒气渐散",
    sparks: [],
  };
  st = mergeBrainPayload(st, emptyTick, 14, false).state;
  st = mergeBrainPayload(st, emptyTick, 18, false).state;
  st = mergeBrainPayload(st, emptyTick, 22, false).state;
  assert.equal(
    st.macro.hardLedgers?.find((l) => l.id === "HL_YANG")?.status,
    "dormant",
    "3 untouched Brain boxes must auto-demote ledger to dormant"
  );

  // Explicit retire line works (supporting both colon and equals format)
  const retireParsed = parseBrainProseOutput(
    "===【后台底牌与后手】===\n- [硬底账退场] id=HL_XUTIAN | 状态=invalidated | 原因=外殿禁制提前崩塌\n===【当期台前风向与引子】===\n场域气压：禁制已碎。"
  );
  assert.ok(retireParsed);
  st = mergeBrainPayload(st, retireParsed!, 24, false).state;
  assert.equal(st.macro.hardLedgers?.find((l) => l.id === "HL_XUTIAN")?.status, "invalidated");
});

test("S2-2: Sync A02 strict ACL, two-column isolation, white-bear scrubber & @D0 Tier B rendering", () => {
  let st = initState();
  st.macro.hardLedgers = mergeBrainHardLedgers(
    [],
    [
      {
        id: "HL_TEA",
        op: "upsert",
        title: "青霜茶庄暗账",
        parties: ["沈清秋", "陆尘"],
        red_lines: ["未见盐引实证前绝不松口"],
        chips_and_leverage: ["松烟墨账页"],
        exchange_terms: ["以真账换实情"],
        onstage_boundary: "沈清秋神色温和，未见实证前对所有试探皆四两拨千斤。",
      },
    ],
    10
  );

  // Sync prompt mounts a02_updates when active ledger exists
  const syncPrompt = buildSyncPrompt(makeCtx(), st);
  assert.ok(syncPrompt.systemPrompt.includes("a02_updates"));
  assert.ok(syncPrompt.userPrompt.includes("HL_TEA"));

  // Apply Sync updates: unknown ID must be ignored; leaky onstage_boundary must be scrubbed
  const res = applySyncA02Updates(
    st.macro.hardLedgers,
    [
      {
        id: "HL_UNKNOWN_FAKE",
        outcome: "blocked",
        backstage_verdict: "尝试伪造账本",
        onstage_boundary: "不应被写入",
      },
      {
        id: "HL_TEA",
        outcome: "gray_success",
        backstage_verdict: "后台绝密：沈清秋其实认出了盐政司暗记，但决定先拖延两日再灭口",
        onstage_boundary: "绝对不要剧透她其实认出了暗记，严禁提前揭示幕后真相。",
      },
    ],
    11
  );

  assert.equal(res.ledgers.length, 1, "ACL must ignore unknown ledger ID");
  assert.deepEqual(res.ignoredIds, ["HL_UNKNOWN_FAKE"]);
  assert.equal(res.ledgers[0].backstageVerdict?.includes("拖延两日"), true);
  assert.ok(
    !res.ledgers[0].onstageBoundary.includes("绝对不要剧透"),
    "white-bear phrase must be scrubbed from onstageBoundary"
  );

  // @D0 must have 0 bytes of backstage_verdict and cleanly show Tier B boundary
  st.macro.hardLedgers = res.ledgers;
  const d0 = compileAdvisoryCompass(st);
  assert.ok(d0.d0Text.includes("⚔️【局内行为边界】"));
  assert.ok(!d0.d0Text.includes("拖延两日"), "backstage_verdict must have 0 bytes in @D0");
  assert.ok(!d0.d0Text.includes("严禁提前揭示"), "white-bear text must never reach @D0");

  // White-bear scrubber directly preserves clean behavioral line
  assert.equal(
    sanitizeA02OnstageBoundary("她笑意未减，但手始终按在账本封皮上不肯松开。"),
    "她笑意未减，但手始终按在账本封皮上不肯松开。"
  );
});

// =========================================================================
// STAGE 3: Cross-Genre 6-Scenario Counterfactual Acceptance
// (Both Mortal's Journey Xutian Hall Ep.95-96 AND GAL Romance / Slice-of-Life)
// =========================================================================

test("CF-1 (Refusal / Uninvolved): World event active with NPCs acting does NOT hijack player focus in Xianxia & GAL", () => {
  // Xianxia: Xutian Hall NPCs fight over treasure while player stays uninvolved at tea house
  let xianxia = initState();
  xianxia.macro.funnel = {
    mode: "candidate",
    candidate: {
      focus: "虚天殿取宝",
      entities: ["虚天殿", "玄骨"],
      originFloor: 9,
      lastActiveFloor: 9,
      engagedTurns: 1,
      evidenceExcerpts: ["初听冰火道传闻"],
      sourceSparkIds: ["SP_8_1"],
      hasStructuredHook: true,
    },
    converged: null,
    directed: null,
    recentClosedFocuses: [],
  };
  xianxia = applySyncResult(
    xianxia,
    makeBaseSync({
      consumed_spark_ids: ["SP_8_1"], // NPC triggered spark on their own
      fact_line: "玄骨与极阴在殿外互相试探，玩家端茶旁观未接茬。",
      player_stance: "uninvolved",
    }),
    10,
    0,
    4
  ).state;
  assert.notEqual(
    xianxia.macro.funnel?.mode,
    "converged",
    "Xianxia: NPC spark consumption with player_stance=uninvolved must NOT promote Candidate -> Converged"
  );
  assert.equal(
    xianxia.macro.funnel?.mode,
    "spread",
    "Xianxia: uninvolved stance decays Candidate back to Spread"
  );

  // GAL: Active Directed rooftop confession, player clearly withdraws to go home alone
  let gal = initState();
  gal = adoptDirectedDraftState(
    gal,
    {
      id: "GAL_1",
      title: "放学天台告白",
      beats: [
        { goal: "夕阳下递出社团钥匙引出心事", onstageCue: "天台微风递钥匙" },
        { goal: "在风停时把压了半学期的心意说出口", onstageCue: "目光停在对方肩头" },
      ],
    },
    10
  );
  gal = applySyncResult(
    gal,
    makeBaseSync({
      fact_line: "玩家礼貌道别，背起书包直接走下楼梯回家。",
      player_stance: "withdrawing",
      directed_step: { action: "in_progress" },
    }),
    11,
    0,
    4
  ).state;
  assert.equal(gal.macro.funnel?.mode, "spread", "GAL: withdrawing stance must immediately release Directed to Spread");
  assert.equal(gal.macro.funnel?.directed?.status, "paused");
});

test("CF-2 (Mid-Sequence Pivot): Player pivots mid-sequence in Xianxia & GAL -> silent auto-pause, zero nagging", () => {
  for (const scenario of [
    {
      name: "Xianxia Xutian Hall pivot",
      title: "冰火道探路",
      beats: [
        { goal: "假意配合星宫探查冰道", onstageCue: "借寒雾放慢脚步" },
        { goal: "趁机暗中截取万年灵乳", onstageCue: "留意石台凹槽" },
      ],
      fact: "玩家半途改变主意，转身退回外殿偏阁翻看古碑。",
    },
    {
      name: "GAL slice-of-life pivot",
      title: "学园祭摊位约定",
      beats: [
        { goal: "一起去采购可丽饼原料", onstageCue: "顺路穿过商店街" },
        { goal: "傍晚趁人少在后操场聊天", onstageCue: "靠着器材室长椅坐下" },
      ],
      fact: "玩家中途改去保健室照顾发烧的同桌，把采购托付给了班长。",
    },
  ]) {
    let st = initState();
    st = adoptDirectedDraftState(st, { id: "PIVOT_1", title: scenario.title, beats: scenario.beats }, 10);
    st = applySyncResult(
      st,
      makeBaseSync({
        fact_line: scenario.fact,
        directed_step: { action: "off_track", reason: "玩家已自然转向新情境" },
      }),
      11,
      0,
      4
    ).state;
    assert.equal(st.macro.funnel?.mode, "spread", `${scenario.name}: off_track must return to Spread`);
    assert.equal(st.macro.funnel?.directed?.status, "paused", `${scenario.name}: must silently pause`);
    const d0 = compileAdvisoryCompass(st);
    assert.ok(!d0.d0Text.includes("🎬【玩家已确认当前节拍"), `${scenario.name}: paused sequence must not push beat`);
  }
});

test("CF-3 (Creative Bypass): Unpredicted player solution retires old A02 constraint cleanly in Xianxia & GAL", () => {
  // Xianxia: Player bypasses Xutian Hall trap using puppet + spatial crack instead of trading with Xuegu
  let xianxia = initState();
  xianxia.macro.hardLedgers = mergeBrainHardLedgers(
    [],
    [
      {
        id: "HL_ICE_PASS",
        op: "upsert",
        title: "寒气通道过关条件",
        parties: ["玄骨", "星宫", "玩家"],
        red_lines: ["不交出古阵残图，玄骨绝不透露冰道安全落脚点"],
        chips_and_leverage: ["古阵残图"],
        onstage_boundary: "玄骨笑而不语，未见残图前绝不松口指路。",
      },
    ],
    10
  );

  xianxia = applySyncResult(
    xianxia,
    makeBaseSync({
      fact_line: "玩家放出傀儡试探冰气并用辟邪神雷硬开侧道，根本没找玄骨换情报。",
      a02_updates: [
        {
          id: "HL_ICE_PASS",
          outcome: "creative_bypass",
          backstage_verdict: "玩家以傀儡与雷法绕开情报垄断，玄骨原本的筹码失效。",
          onstage_boundary: "",
        },
      ],
    }),
    11,
    0,
    4
  ).state;
  assert.equal(xianxia.macro.hardLedgers?.[0].status, "resolved");
  assert.equal(getActiveHardLedgers(xianxia.macro.hardLedgers).length, 0);

  // GAL: Player turns school-council rule into a public vote, bypassing rival's secret veto
  let gal = initState();
  gal.macro.hardLedgers = mergeBrainHardLedgers(
    [],
    [
      {
        id: "HL_CLUB_BUDGET",
        op: "upsert",
        title: "社团预算审批博弈",
        parties: ["学生会副会长", "玩家"],
        red_lines: ["副会长坚持必须凑齐五人实名联署才肯签字"],
        chips_and_leverage: ["审批印章"],
        onstage_boundary: "副会长公事公办地推了推眼镜，在凑齐五人前绝不破例盖章。",
      },
    ],
    10
  );

  gal = applySyncResult(
    gal,
    makeBaseSync({
      fact_line: "玩家直接申请将旧活动室转为跨社团公用茶室，走了总务老师特批渠道跳过学生会审批。",
      a02_updates: [
        {
          id: "HL_CLUB_BUDGET",
          outcome: "creative_bypass",
          backstage_verdict: "玩家绕过审批瓶颈，旧限制已成过去式。",
          onstage_boundary: "",
        },
      ],
    }),
    11,
    0,
    4
  ).state;
  assert.equal(gal.macro.hardLedgers?.[0].status, "resolved");
  const d0Gal = compileAdvisoryCompass(gal);
  assert.ok(!d0Gal.d0Text.includes("绝不破例盖章"), "retired A02 boundary must disappear immediately from @D0");
});

test("CF-4 (Early Breakthrough / Anti-Retcon): Unexpected prose success advances Directed & resolves A02 without punishment", () => {
  let st = initState();
  st = adoptDirectedDraftState(
    st,
    {
      id: "DRAFT_CF4",
      title: "古宝鉴真",
      beats: [
        { goal: "借茶局试探掌柜口风", onstageCue: "借茶盏试探" },
        { goal: "夜探后院寻找印泥匣", onstageCue: "绕过后院枯井" },
        { goal: "凭实证谈成同盟", onstageCue: "摆出实证谈条件" },
      ],
    },
    10
  );
  st.macro.hardLedgers = mergeBrainHardLedgers(
    [],
    [
      {
        id: "HL_TRUST",
        op: "upsert",
        title: "东家信任门槛",
        parties: ["沈清秋", "陆尘"],
        red_lines: ["未见真凭实据前不肯摊牌合作"],
        chips_and_leverage: ["旧盐引暗记"],
        onstage_boundary: "沈清秋言语留有三分退路，不主动交底。",
      },
    ],
    10
  );

  // Prose achieves unexpected early breakthrough on floor 11 (skips Beat 2 straight to Beat 3)
  st = applySyncResult(
    st,
    makeBaseSync({
      fact_line: "陆尘一眼点破茶罐暗格并道出十年前旧案细节，沈清秋当场松口愿谈合作。",
      directed_step: { action: "jumped_to", next_beat: 3, reason: "提前突破，直入第 3 拍谈同盟" },
      a02_updates: [
        {
          id: "HL_TRUST",
          outcome: "breakthrough",
          backstage_verdict: "正文已实现破局，承认既成事实，转入同盟谈判。",
          onstage_boundary: "",
        },
      ],
    }),
    11,
    0,
    4
  ).state;

  assert.equal(st.macro.funnel?.directed?.currentBeatIndex, 2);
  assert.equal(st.macro.funnel?.directed?.beats[0].status, "completed");
  assert.equal(st.macro.funnel?.directed?.beats[1].status, "skipped_satisfied");
  assert.equal(st.macro.funnel?.directed?.beats[2].status, "active");
  assert.equal(st.macro.hardLedgers?.[0].status, "resolved", "Anti-Retcon: breakthrough resolves old gate cleanly");
});

test("CF-5 (NPC Autonomous Pivot / Betrayal): NPC stops losses or betrays within epistemic bounds with zero spoiler leak", () => {
  let st = initState();
  st.macro.hardLedgers = mergeBrainHardLedgers(
    [],
    [
      {
        id: "HL_ALLY",
        op: "upsert",
        title: "临时同盟底线",
        parties: ["极阴门弟子", "玩家"],
        red_lines: ["一旦发现己方处于劣势便会果断断尾求生"],
        chips_and_leverage: ["血玉蜘蛛"],
        onstage_boundary: "对方神色警觉，始终与你隔着三步距离。",
      },
    ],
    10
  );

  st = applySyncResult(
    st,
    makeBaseSync({
      fact_line: "察觉星宫援军将至，对方假意引路实则悄悄收回血玉蜘蛛准备随时反水。",
      a02_updates: [
        {
          id: "HL_ALLY",
          outcome: "npc_pivot",
          backstage_verdict: "后台策略切换：对方因星宫援军情报决定三回合内倒戈自保",
          onstage_boundary: "对方嘴上仍应承着并肩前行，脚步却不动声色地退到了通道退路一侧。",
        },
      ],
    }),
    11,
    0,
    4
  ).state;

  assert.equal(st.macro.hardLedgers?.[0].status, "active");
  assert.ok(st.macro.hardLedgers?.[0].onstageBoundary.includes("退到了通道退路一侧"));
  const d0 = compileAdvisoryCompass(st);
  assert.ok(d0.d0Text.includes("退到了通道退路一侧"), "Tier B visible behavior must reach @D0");
  assert.ok(!d0.d0Text.includes("三回合内倒戈自保"), "backstage betrayal plan must NOT leak to @D0");
});

test("CF-6 (Offstage World Evolution Without Hijacking): Abandoned event evolves in clocks/vault while onstage stays on player's new focus", () => {
  let st = initState();
  st = adoptDirectedDraftState(
    st,
    {
      id: "DRAFT_CF6",
      title: "虚天殿取宝",
      beats: [
        { goal: "入内殿争鼎", onstageCue: "借寒雾进入主殿" },
        { goal: "带宝脱身", onstageCue: "寻找传送阵出口" },
      ],
    },
    10
  );
  // Player explicitly aborts Xutian Hall sequence to attend quiet clan dinner
  st = abortDirectedState(st, 11, "玩家放弃入殿，转回坊市静修");
  assert.equal(st.macro.funnel?.mode, "spread");
  assert.ok(st.macro.funnel?.recentClosedFocuses?.some((c) => c.focus === "虚天殿取宝"));

  st.macro.onstageDirection = "坊市小院药香袅袅，玩家正安心整理丹方。";

  // Brain updates backstage vault & offstage clock for Xutian Hall, AND mistakenly tries to re-converge & inject Xutian Hall ledger
  const merged = mergeBrainPayload(
    st,
    {
      arc_wave: { volumeTitle: "坊市静修", tidalPhase: "seeding" },
      backstage_vault: "①【后台暗线】：虚天殿内极阴与万天明已大打出手，外殿封锁将在十日后解除。",
      onstage_direction: "虚天殿内寒气呼啸，众人剑拔弩张。",
      funnel_directive: { action: "converge", focus: "虚天殿取宝", reason: "旧事件升级" },
      clocks: [
        {
          id: "CLK_XUTIAN",
          title: "虚天殿内殿混战",
          progress: 2,
          maxSteps: 4,
          status: "ticking",
          onstage_sign: "坊市偶有流言传出外海异象",
          secret_consequence: "内殿混战升级并引发外海传闻",
          trigger_hint: "后台自然推进",
        },
      ],
      hard_ledger_updates: [
        {
          id: "HL_XUTIAN_REVIVE",
          op: "upsert",
          title: "虚天殿取宝残局",
          parties: ["极阴", "星宫"],
          red_lines: ["见人就抢"],
          chips_and_leverage: ["虚天鼎"],
          onstage_boundary: "虚天殿寒气逼人。",
        },
      ],
      sparks: [],
    },
    12,
    false
  );

  // Backstage world evolution IS preserved
  assert.ok(merged.state.macro.backstageVault.includes("极阴与万天明已大打出手"));
  assert.equal(merged.state.macro.clocks.length, 1);
  // Onstage focus is NOT hijacked back to abandoned Xutian Hall
  assert.equal(merged.state.macro.funnel?.mode, "spread");
  assert.equal(
    merged.state.macro.onstageDirection,
    "坊市小院药香袅袅，玩家正安心整理丹方。",
    "rejected old focus must NOT overwrite player's onstage atmosphere"
  );
  assert.equal(
    getActiveHardLedgers(merged.state.macro.hardLedgers).length,
    0,
    "rejected old focus must NOT reactivate an active onstage A02 hard ledger"
  );

  // Writers' Room prompt also stays clean and aware of Directed format
  const wrPrompt = buildWritersRoomPrompt(makeCtx(), st, "帮我把下一段拆成三拍推进");
  assert.ok(wrPrompt.systemPrompt.includes("[DIRECTED_SEQ]"));
});

// =============================================================================
// V5.3.3 Hardening Regressions (P1-1..P1-4 & P2-1..P2-2)
// =============================================================================

test("P1-1 (Zero Backstage Title Leak): @D0 never leaks A02 ledger.title or Directed sequence.title", () => {
  let st = initState();
  st.macro.hardLedgers = mergeBrainHardLedgers(
    [],
    [
      {
        id: "HL_CULPRIT",
        op: "upsert",
        title: "掌柜就是灭门案真凶",
        parties: ["掌柜", "玩家"],
        red_lines: ["不得暴露旧案"],
        chips_and_leverage: ["地窖密信"],
        onstage_boundary: "掌柜只肯隔着柜台验货，手始终压在账簿上。",
      },
    ],
    10
  );
  st = adoptDirectedDraftState(
    st,
    {
      id: "DRAFT_SECRET_TITLE",
      title: "揭穿真凶并救出人质",
      beats: [
        { goal: "借买茶观察柜台后的暗格位置", onstageCue: "茶盏轻敲桌面，顺势打量柜台后方" },
        { goal: "引掌柜离柜后查验地窖钥匙", onstageCue: "借口查看后院货箱引开注意力" },
      ],
    },
    10
  );

  const d0 = compileAdvisoryCompass(st);
  assert.ok(d0.d0Text.includes("掌柜只肯隔着柜台验货"), "camera-visible A02 boundary must still reach @D0");
  assert.ok(d0.d0Text.includes("茶盏轻敲桌面"), "Directed beat onstage cue must still reach @D0");
  assert.ok(!d0.d0Text.includes("掌柜就是灭门案真凶"), "A02 backstage title MUST NOT leak into @D0");
  assert.ok(!d0.d0Text.includes("揭穿真凶并救出人质"), "Directed sequence title MUST NOT leak into @D0");
});

test("P1-2 (Offstage A02 Muting & Re-Encounter Auto-Resume): Scene shift pauses @D0 cross-talk while preserving backstage continuity", () => {
  let st = initState();
  st.macro.hardLedgers = mergeBrainHardLedgers(
    [],
    [
      {
        id: "HL_TEASHOP",
        op: "upsert",
        title: "茶庄旧账试探",
        parties: ["茶庄掌柜", "玩家"],
        red_lines: ["绝不离开柜台半步"],
        chips_and_leverage: ["半页旧银票"],
        onstage_boundary: "茶庄掌柜只肯隔着柜台验货，神情客气却滴水不漏。",
      },
    ],
    10
  );

  // Initially onstage at floor 10
  const d0AtShop = compileAdvisoryCompass(st);
  assert.ok(d0AtShop.d0Text.includes("茶庄掌柜只肯隔着柜台验货"));

  // Floor 11: Player leaves tea shop to go home with sister (scene_shifted + withdrawing)
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: true,
      player_stance: "withdrawing",
      fact_line: "玩家转身离开茶庄，回到自家院中与妹妹商议家事。",
      fact_involved: ["妹妹"],
    }),
    11,
    0,
    4
  ).state;

  // Backstage continuity preserved, but onstage muted!
  assert.equal(st.macro.hardLedgers?.[0].status, "active", "backstage ledger must stay active, NOT deleted");
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, true, "offstage ledger must be muted from @D0");
  const d0AtHome1 = compileAdvisoryCompass(st);
  assert.ok(!d0AtHome1.d0Text.includes("茶庄掌柜只肯隔着柜台验货"), "tea-shop boundary must NOT cross-talk into home scene");

  // Floor 12: Still at home investigating silver cup with sister
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      fact_line: "妹妹翻出银杯旧账本，两人对照着查核日期。",
      fact_involved: ["妹妹"],
    }),
    12,
    0,
    4
  ).state;
  const d0AtHome2 = compileAdvisoryCompass(st);
  assert.ok(!d0AtHome2.d0Text.includes("茶庄掌柜只肯隔着柜台验货"), "muted ledger must remain quiet while player stays away");

  // Floor 14: Player walks back into tea shop and Sync confirms onstage_present=true
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: true,
      fact_line: "玩家带着银杯重返茶庄，茶庄掌柜正站在柜台后拭茶盏。",
      fact_involved: ["茶庄掌柜"],
      a02_updates: [
        {
          id: "HL_TEASHOP",
          outcome: "unchanged",
          onstage_present: true,
          backstage_verdict: "玩家重返茶庄与掌柜再次面对面照面，旧博弈恢复台前约束",
        },
      ],
    }),
    14,
    0,
    4
  ).state;

  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, false, "confirmed re-encounter must automatically unmute ledger");
  const d0BackAtShop = compileAdvisoryCompass(st);
  assert.ok(d0BackAtShop.d0Text.includes("茶庄掌柜只肯隔着柜台验货"), "boundary must cleanly resume upon re-encounter");
});

test("P1-3 (Directed Manual Actions Checkpoint Sync): Adopting/editing/pausing Directed survives Swipe/Re-roll of next floor", () => {
  let st = initState();
  st.micro.lastSyncedFloor = 9;
  st = saveFloorCheckpoint(st, 9, 2); // anchor floor 9 on swipe branch #2

  // Player adopts Directed draft at floor 9 WITHOUT manually calling saveFloorCheckpoint
  st = adoptDirectedDraftState(
    st,
    {
      id: "DRAFT_SILVER_CUP",
      title: "失窃的银杯",
      beats: [
        { goal: "在茶楼核对银杯刻痕", onstageCue: "翻看杯底印记" },
        { goal: "追踪当铺掌柜问清来路", onstageCue: "出示拓印试探当铺" },
        { goal: "在城门截住私运马车", onstageCue: "借官道盘查拦车" },
      ],
    },
    9
  );

  // Floor 10 generates & completes Beat 1
  st = applySyncResult(
    st,
    makeBaseSync({ directed_step: { action: "completed", reason: "核对完毕" } }),
    10,
    0,
    4
  ).state;
  st = saveFloorCheckpoint(st, 10, 0);
  assert.equal(st.macro.funnel?.directed?.currentBeatIndex, 1);

  // Player swipes / re-rolls floor 10 -> rolls back to anchor floor 9 (swipeId 2)
  const rb = rollbackToFloor(st, 9, 2, 9);
  assert.equal(rb.rolledBack, true);
  assert.equal(rb.state.macro.funnel?.mode, "directed", "adopted Directed sequence MUST survive floor 10 re-roll!");
  assert.equal(rb.state.macro.funnel?.directed?.title, "失窃的银杯");
  assert.equal(rb.state.macro.funnel?.directed?.currentBeatIndex, 0, "rolled back cleanly to Beat 1");

  // Also verify edit / pause / resume / abort persist to anchor floor checkpoint cleanly
  let st2 = editDirectedBeatsState(
    rb.state,
    [
      { goal: "改去钱庄查汇票", onstageCue: "借兑银试探钱庄账房" },
      { goal: "夜间拦下信使", onstageCue: "在长巷口截住马蹄声" },
    ],
    9,
    "钱庄追查"
  );
  st2 = applySyncResult(st2, makeBaseSync({ directed_step: { action: "in_progress" } }), 10, 0, 4).state;
  st2 = saveFloorCheckpoint(st2, 10, 0);
  const rbEdit = rollbackToFloor(st2, 9, 2, 9);
  assert.equal(rbEdit.state.macro.funnel?.directed?.title, "钱庄追查", "edited Directed sequence must survive re-roll");

  let st3 = pauseDirectedState(rbEdit.state, 9);
  st3 = applySyncResult(st3, makeBaseSync(), 10, 0, 4).state;
  st3 = saveFloorCheckpoint(st3, 10, 0);
  const rbPause = rollbackToFloor(st3, 9, 2, 9);
  assert.equal(rbPause.state.macro.funnel?.directed?.status, "paused", "paused state must survive re-roll");
});

test("P1-4 (Weak-Model Malformed Sync Fields): Non-string a02_updates / directed_step / player_stance degrade cleanly without throwing", () => {
  // 1) Through validateAndSanitizeSyncResult
  const rawMalformed = {
    consumed_spark_ids: [],
    intensity: "friction",
    fact_line: "双方完成一轮暗中试探。",
    scene_shifted: false,
    player_stance: ["withdrawing"],
    directed_step: "completed",
    a02_updates: [
      {
        id: "HL_WEAK",
        outcome: "gray_success",
        backstage_verdict: ["bad", "array"],
        onstage_boundary: [],
        chips_note: 12345,
        redline_note: { nested: true },
      },
      "garbage_entry",
      { id: 999, outcome: "breakthrough" },
    ],
  };

  const validated = validateAndSanitizeSyncResult(rawMalformed);
  assert.equal(validated.ok, true, "malformed sparse fields must degrade cleanly instead of rejecting Sync");
  assert.equal(validated.value?.player_stance, undefined);
  assert.equal(validated.value?.directed_step, undefined);
  assert.equal(validated.value?.a02_updates?.length, 1);
  assert.equal(validated.value?.a02_updates?.[0].id, "HL_WEAK");
  assert.equal(validated.value?.a02_updates?.[0].outcome, "gray_success");
  assert.equal(validated.value?.a02_updates?.[0].onstage_boundary, undefined);

  // 2) Direct call to applySyncA02Updates & applySyncResult with raw unvalidated malformed fields must NOT throw
  let st = initState();
  st.macro.hardLedgers = mergeBrainHardLedgers(
    [],
    [
      {
        id: "HL_WEAK",
        op: "upsert",
        title: "弱模型兜底测试",
        parties: ["掌柜", "玩家"],
        red_lines: ["绝不松口"],
        chips_and_leverage: ["旧玉佩"],
        onstage_boundary: "掌柜垂眼拨弄算盘，不接茬。",
      },
    ],
    10
  );

  const directA02 = applySyncA02Updates(
    st.macro.hardLedgers,
    [
      {
        id: "HL_WEAK",
        outcome: "breakthrough",
        backstage_verdict: "",
        onstage_boundary: [] as unknown as string,
        chips_note: 42 as unknown as string,
      },
    ],
    11
  );
  assert.equal(directA02.appliedIds.length, 1);
  assert.equal(directA02.ledgers[0].status, "resolved");

  // Full applySyncResult with unvalidated malformed fields must settle fact_line cleanly
  const syncRes = applySyncResult(
    st,
    makeBaseSync({
      fact_line: "玩家拿到关键凭据，账本正常落账。",
      a02_updates: [
        {
          id: "HL_WEAK",
          outcome: "gray_success",
          backstage_verdict: "灰度推进",
          onstage_boundary: { bad: 1 } as unknown as string,
        },
      ],
    }),
    11,
    0,
    4
  );
  assert.ok(
    syncRes.state.micro.recentFacts.some((f) => f.fact.includes("玩家拿到关键凭据")),
    "fact_line settlement must succeed even when a02_updates contains malformed values"
  );
  assert.equal(
    syncRes.state.macro.hardLedgers?.[0].onstageBoundary,
    "掌柜垂眼拨弄算盘，不接茬。",
    "previous safe boundary must be preserved when malformed onstage_boundary is ignored"
  );
});

test("P2-1 (Directed mild_detour Idempotency & Reset): Same-floor Continue does not double-count, and in_progress resets deferCount", () => {
  let st = initState();
  st = adoptDirectedDraftState(
    st,
    {
      id: "DRAFT_DETOUR",
      title: "夜探书房",
      beats: [
        { goal: "支开守院家丁", onstageCue: "借声东击西引开院门灯笼" },
        { goal: "查验书架暗格", onstageCue: "顺手拂过最底层旧卷轴" },
      ],
    },
    10
  );

  // Same floor 11 runs mild_detour 3 times (e.g. Continue re-runs) -> must stay deferCount = 1, active!
  for (let i = 0; i < 3; i++) {
    st = applySyncResult(st, makeBaseSync({ directed_step: { action: "mild_detour" } }), 11, 0, 4).state;
  }
  assert.equal(st.macro.funnel?.directed?.status, "active", "same-floor Continue re-runs must NOT auto-pause");
  assert.equal(st.macro.funnel?.directed?.deferCount, 1, "same-floor mild_detour must deduplicate to 1");

  // Floor 12 returns on track (`in_progress`) -> resets deferCount back to 0!
  st = applySyncResult(st, makeBaseSync({ directed_step: { action: "in_progress" } }), 12, 0, 4).state;
  assert.equal(st.macro.funnel?.directed?.deferCount, 0, "in_progress must reset accumulated deferCount");

  // Floor 13 & 14 mild_detour -> deferCount goes 1 -> 2 (still active, not prematurely paused)
  st = applySyncResult(st, makeBaseSync({ directed_step: { action: "mild_detour" } }), 13, 0, 4).state;
  assert.equal(st.macro.funnel?.directed?.deferCount, 1);
  st = applySyncResult(st, makeBaseSync({ directed_step: { action: "mild_detour" } }), 14, 0, 4).state;
  assert.equal(st.macro.funnel?.directed?.deferCount, 2);
  assert.equal(st.macro.funnel?.directed?.status, "active");

  // 3rd consecutive distinct floor (floor 15) -> silently pauses
  st = applySyncResult(st, makeBaseSync({ directed_step: { action: "mild_detour" } }), 15, 0, 4).state;
  assert.equal(st.macro.funnel?.directed?.status, "paused");
});

test("P2-2 (Compact Directed Sync Brief): Completed/skipped beats omit old onstage cues and identical cues are not duplicated", () => {
  let st = initState();
  st = adoptDirectedDraftState(
    st,
    {
      id: "DRAFT_4BEATS",
      title: "港城暗线追踪",
      beats: [
        { goal: "在码头茶棚打听货船班次", onstageCue: "借续茶顺口问起夜班驳船" },
        { goal: "查验仓库封条真伪", onstageCue: "借煤油灯光比对封条印泥" },
        { goal: "截留转运密匣", onstageCue: "截留转运密匣" },
        { goal: "带着证物约见督察", onstageCue: "在旧钟楼下递出封存账册" },
      ],
    },
    10
  );
  // Jump straight from Beat 1 to Beat 3 (Beat 1 completed, Beat 2 skipped_satisfied)
  st = applySyncResult(
    st,
    makeBaseSync({ directed_step: { action: "jumped_to", next_beat: 3 } }),
    11,
    0,
    4
  ).state;

  const brief = formatDirectedSyncBrief(st.macro.funnel);
  assert.ok(brief.includes("[已完成] 在码头茶棚打听货船班次"));
  assert.ok(!brief.includes("借续茶顺口问起夜班驳船"), "completed beat must omit old onstageCue");
  assert.ok(!brief.includes("借煤油灯光比对封条印泥"), "skipped beat must omit old onstageCue");
  assert.ok(brief.includes("[当前拍] 截留转运密匣"), "active beat goal preserved");
  assert.ok(!brief.includes("截留转运密匣（台前切口：截留转运密匣）"), "redundant identical cue must not duplicate goal");
  assert.ok(brief.includes("在旧钟楼下递出封存账册"), "pending beat distinct cue preserved");
});

test("P1-5 (A02 Presence Discipline): Offstage recall, speculation, future plan, unchanged/backstage Sync updates, and Brain maintenance NEVER falsely unmute @D0", () => {
  let st = initState();
  st.macro.hardLedgers = mergeBrainHardLedgers(
    [],
    [
      {
        id: "HL_SHOP",
        op: "upsert",
        title: "茶庄验货博弈",
        parties: ["掌柜", "玩家"],
        red_lines: ["绝不离开柜台半步"],
        chips_and_leverage: ["旧茶庄账本"],
        onstage_boundary: "掌柜只肯隔着柜台验货，绝不离柜半步。",
      },
    ],
    10
  );

  // Initially onstage at tea shop
  assert.ok(compileAdvisoryCompass(st).d0Text.includes("掌柜只肯隔着柜台验货"));

  // 1) Leave tea shop — even when farewell fact_line explicitly mentions "掌柜"!
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: true,
      player_stance: "withdrawing",
      fact_line: "玩家向掌柜告辞后离开茶庄，回到自家院中陪妹妹。",
      fact_involved: ["掌柜", "妹妹"],
    }),
    11,
    0,
    4
  ).state;
  assert.equal(st.macro.hardLedgers?.[0].status, "active");
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, true, "farewell mentioning NPC with withdrawing must still mute");
  assert.ok(!compileAdvisoryCompass(st).d0Text.includes("掌柜只肯隔着柜台验货"));

  // Sync brief & Brain prompt both reflect offstage muted state cleanly
  const syncPromptMuted = buildSyncPrompt(makeCtx({ totalFloors: 11 }), st);
  assert.ok(syncPromptMuted.userPrompt.includes("台前暂隐·未在场"));
  assert.ok(syncPromptMuted.systemPrompt.includes("onstage_present"));
  const brainPromptMuted = buildBrainTickPrompt(makeCtx({ totalFloors: 11 }), st, "换盒");
  assert.ok(brainPromptMuted.userPrompt.includes("活跃·台前暂隐"));

  // 2) At home investigating silver cup, even when improv_seed & brief_for_brain mention "掌柜"
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      player_stance: "investing",
      fact_line: "玩家和妹妹在灯下查验银杯底部的刻痕。",
      fact_involved: ["妹妹"],
      improv_seed: "妹妹怀疑这银杯是掌柜暗中调包过的",
      brief_for_brain: "玩家正在家中陪妹妹查银杯，尚未再去见掌柜",
    }),
    12,
    0,
    4
  ).state;
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, true, "improv_seed & brief_for_brain mentions must never unmute");
  assert.ok(!compileAdvisoryCompass(st).d0Text.includes("掌柜只肯隔着柜台验货"));

  // 3a) Sister recalls what shopkeeper said (epistemic = belief)
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      player_stance: "investing",
      fact_epistemic: "belief",
      fact_line: "妹妹回忆起掌柜上次在茶庄说过的一句反常话。",
      fact_involved: ["妹妹", "掌柜"],
    }),
    13,
    0,
    4
  ).state;
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, true, "recall (belief) must NOT unmute offstage ledger");

  // 3b) Even if a weak Sync mislabels recall as fact_epistemic="fact" on same scene (scene_shifted=false)
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      player_stance: "investing",
      fact_epistemic: "fact",
      fact_line: "妹妹回忆起掌柜上次说过的话，神色微紧。",
      fact_involved: ["妹妹", "掌柜"],
    }),
    14,
    0,
    4
  ).state;
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, true, "non-shifted name mention without confirmed contact must NOT unmute");

  // 4) Sister plans to visit shopkeeper tomorrow (epistemic = plan, even with scene_shifted=true!)
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: true,
      player_stance: "investing",
      fact_epistemic: "plan",
      fact_line: "妹妹计划明天一早去茶庄找掌柜当面对质。",
      fact_involved: ["妹妹", "掌柜"],
    }),
    15,
    0,
    4
  ).state;
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, true, "future plan (epistemic=plan) must NOT unmute even on scene_shifted=true");
  assert.ok(!compileAdvisoryCompass(st).d0Text.includes("掌柜只肯隔着柜台验货"));

  // 5) Sync reports unchanged & pure backstage chips/npc_pivot update without onstage_present=true
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      fact_line: "妹妹端来热汤，两人在桌边细理线索。",
      fact_involved: ["妹妹"],
      a02_updates: [
        {
          id: "HL_SHOP",
          outcome: "unchanged",
          backstage_verdict: "掌柜此刻未在场，局势维持原状",
          chips_note: "掌柜暗中派伙计盯梢后巷",
        },
      ],
    }),
    16,
    0,
    4
  ).state;
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, true, "unchanged + backstage chip update must preserve onstageMuted=true");
  assert.ok(st.macro.hardLedgers?.[0].chipsAndLeverage.includes("掌柜暗中派伙计盯梢后巷"), "backstage chip update must still apply");
  assert.ok(!compileAdvisoryCompass(st).d0Text.includes("掌柜只肯隔着柜台验货"));

  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      fact_line: "夜色渐深，家中灯火安静。",
      fact_involved: ["妹妹"],
      a02_updates: [
        {
          id: "HL_SHOP",
          outcome: "npc_pivot",
          backstage_verdict: "掌柜后台悄悄把真账本转移至后院暗柜",
          chips_note: "真账本已转移",
        },
      ],
    }),
    17,
    0,
    4
  ).state;
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, true, "offstage npc_pivot without onstage_present=true must stay muted");

  // 6) Brain maintains offstage ledger during replan -> must NOT unconditionally unmute!
  st = mergeBrainPayload(
    st,
    {
      director_pitch: "家中兄妹夜谈，理清旧物线索。",
      onstage_direction: "灯下复盘银杯来历。",
      hard_ledger_updates: [
        {
          id: "HL_SHOP",
          op: "upsert",
          title: "茶庄验货博弈",
          parties: ["掌柜", "玩家"],
          red_lines: ["绝不离开柜台半步", "绝不交出真账本"],
          chips_and_leverage: ["真账本已转移"],
          onstage_boundary: "掌柜只肯隔着柜台验货，绝不离柜半步。",
        },
      ],
      sparks: [
        { onstage_spark: "妹妹拿出旧账本。", trigger_hint: "兄妹对账" },
      ],
    },
    17,
    false
  ).state;
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, true, "Brain maintaining offstage active ledger must preserve onstageMuted=true");
  assert.ok(st.macro.hardLedgers?.[0].redLines.includes("绝不交出真账本"), "Brain backstage ledger updates must still persist");
  const d0HomeAfterBrain = compileAdvisoryCompass(st).d0Text;
  assert.ok(d0HomeAfterBrain.includes("妹妹拿出旧账本"), "new home spark renders cleanly");
  assert.ok(!d0HomeAfterBrain.includes("掌柜只肯隔着柜台验货"), "offstage tea-shop boundary MUST stay hidden after Brain refresh");

  // 7a) Confirmed re-encounter via scene transition back to tea shop (Sync confirms onstage_present=true)
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: true,
      player_stance: "investing",
      fact_epistemic: "fact",
      fact_line: "次日清晨，玩家带着银杯重返茶庄，与掌柜隔着柜台碰面。",
      fact_involved: ["掌柜"],
      a02_updates: [
        {
          id: "HL_SHOP",
          outcome: "unchanged",
          onstage_present: true,
          backstage_verdict: "玩家次日重返茶庄与掌柜当面照面，旧博弈恢复当前约束",
        },
      ],
    }),
    18,
    0,
    4
  ).state;
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, false, "confirmed scene-shift re-encounter must resume onstage boundary");
  assert.ok(compileAdvisoryCompass(st).d0Text.includes("掌柜只肯隔着柜台验货"));

  // 7b) Mute again, then verify same-scene surprise visit unmutes via explicit Sync `onstage_present: true`
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: true,
      player_stance: "withdrawing",
      fact_line: "玩家退回客栈休整。",
      fact_involved: ["妹妹"],
    }),
    19,
    0,
    4
  ).state;
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, true);

  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      player_stance: "observing",
      fact_line: "客栈门被叩响，茶庄掌柜竟亲自登门拜访。",
      fact_involved: ["掌柜"],
      a02_updates: [
        {
          id: "HL_SHOP",
          outcome: "unchanged",
          onstage_present: true,
          backstage_verdict: "掌柜主动登门，重新进入面对面博弈",
        },
      ],
    }),
    20,
    0,
    4
  ).state;
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, false, "explicit Sync onstage_present=true must resume onstage boundary even without scene_shifted");
  assert.ok(compileAdvisoryCompass(st).d0Text.includes("掌柜只肯隔着柜台验货"));

  // Validate sanitizer accepts boolean onstage_present and cleanly drops malformed non-boolean values
  const sanitizedPresence = validateAndSanitizeSyncResult({
    consumed_spark_ids: [],
    intensity: "calm",
    fact_line: "测试字段清洗。",
    a02_updates: [
      { id: "HL_SHOP", outcome: "unchanged", onstage_present: false, backstage_verdict: "未在场" },
      { id: "HL_2", outcome: "unchanged", onstage_present: "yes", backstage_verdict: "非布尔值" },
    ],
  });
  assert.equal(sanitizedPresence.ok, true);
  assert.equal(sanitizedPresence.value?.a02_updates?.[0].onstage_present, false);
  assert.equal(sanitizedPresence.value?.a02_updates?.[1].onstage_present, undefined);
});

test("P1-6 (Stale Pre-Drift Box Guard): Empty Sync picks after scene shift NEVER auto-grab obsolete sparks before Brain refreshes", () => {
  let st = initState();
  st = mergeBrainPayload(
    st,
    {
      director_pitch: "茶庄试探与验货。",
      onstage_direction: "茶庄大堂内围绕木匣试探。",
      sparks: [
        { id: "SP_SHOP_1", onstage_spark: "店伙计捧来木匣。", trigger_hint: "在茶庄内验货" },
        { id: "SP_SHOP_2", onstage_spark: "柜台后传来缓慢的算盘声。", trigger_hint: "掌柜施压" },
      ],
    },
    10,
    false
  ).state;
  assert.ok(compileAdvisoryCompass(st).d0Text.includes("店伙计捧来木匣"));

  // Floor 11: Player leaves tea shop -> scene_shifted=true, replan_now (marks box stale)
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: true,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      fact_line: "玩家离开茶庄，步行回到家中与妹妹会合。",
      brief_for_brain: "玩家已离开茶庄回家，旧茶庄卡盒失效",
    }),
    11,
    0,
    4
  ).state;
  assert.equal(st.micro.staleOnstageDirection, true);
  assert.equal(st.micro.nextD0Action, "keep_blank");
  assert.ok(!compileAdvisoryCompass(st).d0Text.includes("店伙计捧来木匣"), "stale box must stay blank right after shift");

  // Floor 12 (Brain has NOT refreshed yet, still inside cooldown): Sync returns play_picks with empty d0_pick_ids=[]
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      fact_line: "玩家和妹妹在厨房里一边热饭一边聊起白天的事。",
    }),
    12,
    0,
    4
  ).state;
  assert.equal(st.micro.staleOnstageDirection, true);
  assert.equal(st.micro.nextD0Action, "keep_blank", "empty play_picks on stale box must NOT auto-pick old spark");
  assert.deepEqual(st.micro.nextD0PickIds, []);
  assert.ok(!compileAdvisoryCompass(st).d0Text.includes("店伙计捧来木匣"), "old tea-shop spark MUST NOT resurrect into home scene");

  // Floor 13 (still stale, inside cooldown): Sync returns soft replan_now -> softHeldByCooldown must NOT grab SP_SHOP_1
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      fact_line: "妹妹盛了两碗热汤，两人安静吃饭。",
    }),
    13,
    0,
    4
  ).state;
  assert.equal(st.micro.nextD0Action, "keep_blank", "replan_now inside cooldown on stale box must NOT fall back to old spark");
  assert.deepEqual(st.micro.nextD0PickIds, []);
  assert.ok(!compileAdvisoryCompass(st).d0Text.includes("店伙计捧来木匣"));

  // Floor 14 (still stale, respectClimaxBlank=false): climax_blank must NOT grab SP_SHOP_1 either
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
      fact_line: "兄妹俩难得放松下来，聊起小时候的趣事。",
    }),
    14,
    0,
    4,
    { d0RespectClimaxBlank: false }
  ).state;
  assert.equal(st.micro.nextD0Action, "keep_blank");
  assert.deepEqual(st.micro.nextD0PickIds, []);
  assert.ok(!compileAdvisoryCompass(st).d0Text.includes("店伙计捧来木匣"));

  // Even direct @D0 compilation with nextD0Action="auto" while staleOnstageDirection=true must NOT grab default sparks
  const autoStaleState: NdeV5State = {
    ...st,
    micro: { ...st.micro, nextD0Action: "auto", turnsSinceBrain: 0, staleOnstageDirection: true },
  };
  assert.ok(
    !compileAdvisoryCompass(autoStaleState).d0Text.includes("店伙计捧来木匣"),
    "@D0 firewall must never auto-select default first-turn sparks from a stale box"
  );

  // Floor 14 Brain refresh completes -> staleOnstageDirection clears and new home sparks work normally
  st = mergeBrainPayload(
    st,
    {
      director_pitch: "家中温馨晚饭，妹妹提起旧账线索。",
      onstage_direction: "灯下餐桌闲谈。",
      sparks: [{ onstage_spark: "妹妹拿出旧账本。", trigger_hint: "饭后对账" }],
    },
    14,
    false
  ).state;
  assert.equal(st.micro.staleOnstageDirection, false);
  const d0Fresh = compileAdvisoryCompass(st).d0Text;
  assert.ok(d0Fresh.includes("妹妹拿出旧账本"));
  assert.ok(!d0Fresh.includes("店伙计捧来木匣"));
});

test("P1-7 (End-of-Turn Presence, Remote Channels, Same-Turn Negotiate-Then-Leave, Player Real Name & Casual Scene-Shift Mention)", () => {
  let st = initState();
  st.macro.hardLedgers = mergeBrainHardLedgers(
    [],
    [
      {
        id: "HL_CALL",
        op: "upsert",
        title: "茶庄验货博弈",
        parties: ["茶庄掌柜", "林晚"],
        red_lines: ["绝不松口真账本去向"],
        chips_and_leverage: ["旧银票残页"],
        onstage_boundary: "茶庄掌柜话里留三分余地，绝不先交实底。",
      },
    ],
    10
  );

  // 1) Same-turn negotiate (blocked) then withdraw -> MUST mute even if Sync omits onstage_present
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      player_stance: "withdrawing",
      fact_line: "林晚向茶庄掌柜追问旧账受阻，转身告辞离去。",
      fact_involved: ["林晚", "茶庄掌柜"],
      a02_updates: [
        {
          id: "HL_CALL",
          outcome: "blocked",
          backstage_verdict: "掌柜拒不松口，林晚当场抽身离去",
        },
      ],
    }),
    11,
    0,
    4,
    { playerName: "林晚" }
  ).state;
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, true, "same-turn blocked + withdrawing MUST mute");
  assert.ok(!compileAdvisoryCompass(st).d0Text.includes("茶庄掌柜话里留三分余地"));

  // 2) Casual mention during scene shift (market stroll) + player real name hit -> MUST NOT unmute!
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: true,
      player_stance: "investing",
      fact_epistemic: "fact",
      fact_line: "林晚陪妹妹来到长街集市，路上顺口聊起茶庄掌柜昨天的反常。",
      fact_involved: ["林晚", "妹妹", "茶庄掌柜"],
    }),
    12,
    0,
    4,
    { playerName: "林晚" }
  ).state;
  assert.equal(
    st.macro.hardLedgers?.[0].onstageMuted,
    true,
    "casual mention of old NPC during scene shift + player real name MUST NOT unmute"
  );

  // 3) Non-face-to-face live interaction (phone call / 传音玉简) still active at end of turn -> unmutes via onstage_present=true!
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      player_stance: "investing",
      fact_epistemic: "fact",
      fact_line: "林晚袖中传音玉简亮起，茶庄掌柜隔空传音试探银杯下落。",
      fact_involved: ["林晚", "茶庄掌柜"],
      a02_updates: [
        {
          id: "HL_CALL",
          outcome: "unchanged",
          onstage_present: true,
          backstage_verdict: "传音玉简实时接通，收笔时仍在隔空博弈中",
        },
      ],
    }),
    13,
    0,
    4,
    { playerName: "林晚" }
  ).state;
  assert.equal(
    st.macro.hardLedgers?.[0].onstageMuted,
    false,
    "remote live interaction (phone/传音) with onstage_present=true MUST resume @D0 boundary"
  );
  assert.ok(compileAdvisoryCompass(st).d0Text.includes("茶庄掌柜话里留三分余地"));

  // 4) Same-turn negotiate (blocked) then shift scene away WITHOUT withdrawing -> MUST mute (not kept by blocked!)
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: true,
      player_stance: "observing",
      fact_line: "传音中茶庄掌柜拒绝交出底册，林晚收起玉简转去城南药铺。",
      fact_involved: ["林晚", "茶庄掌柜"],
      a02_updates: [
        {
          id: "HL_CALL",
          outcome: "blocked",
          backstage_verdict: "隔空交涉受阻后结束传音并转场",
        },
      ],
    }),
    14,
    0,
    4,
    { playerName: "林晚" }
  ).state;
  assert.equal(
    st.macro.hardLedgers?.[0].onstageMuted,
    true,
    "same-turn blocked + scene_shifted without explicit onstage_present=true MUST mute"
  );

  // 5) Offstage ledger + same-turn blocked with explicit onstage_present=false -> MUST stay muted!
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      player_stance: "investing",
      fact_line: "林晚拨通电话试探一句遭到敷衍，随手挂断继续和妹妹吃饭。",
      fact_involved: ["林晚", "茶庄掌柜", "妹妹"],
      a02_updates: [
        {
          id: "HL_CALL",
          outcome: "blocked",
          onstage_present: false,
          backstage_verdict: "电话试探受阻后已挂断，收笔时不再约束当前场面",
        },
      ],
    }),
    15,
    0,
    4,
    { playerName: "林晚" }
  ).state;
  assert.equal(
    st.macro.hardLedgers?.[0].onstageMuted,
    true,
    "same-turn blocked + hang-up (onstage_present=false) MUST NOT restore old boundary"
  );

  // 6) Player real name exclusion on onstage uninvolved turn:
  //    Bring back onstage via onstage_present=true, then set player_stance="uninvolved" with ONLY player's real name in fact_involved
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      a02_updates: [{ id: "HL_CALL", outcome: "unchanged", onstage_present: true, backstage_verdict: "重新接通" }],
    }),
    16,
    0,
    4,
    { playerName: "林晚" }
  ).state;
  assert.equal(st.macro.hardLedgers?.[0].onstageMuted, false);

  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      player_stance: "uninvolved",
      fact_line: "林晚在一旁安静喝茶，未再理会茶庄风波。",
      fact_involved: ["林晚", "妹妹"],
    }),
    17,
    0,
    4,
    { playerName: "林晚" }
  ).state;
  assert.equal(
    st.macro.hardLedgers?.[0].onstageMuted,
    true,
    "player real name matching ledger.parties must NOT count as NPC presence on uninvolved turn"
  );
});

test("P1-8 (Stale Box Rejects Sync Active Plot Pick, Preserves Pending Replan / Valid Traces / Manual Picks & Brain Stage Contract)", () => {
  let st = initState();
  st = mergeBrainPayload(
    st,
    {
      director_pitch: "茶庄试探与验货。",
      onstage_direction: "茶庄大堂围绕木匣试探。",
      sparks: [
        { id: "SP_SHOP_1", onstage_spark: "店伙计捧来木匣。", trigger_hint: "茶庄大堂" },
        { id: "SP_SHOP_2", onstage_spark: "柜台后算盘轻响。", trigger_hint: "茶庄对峙" },
        {
          id: "TR_SILVER_MARK",
          sourceType: "trace",
          onstage_spark: "银杯底座的冷月纹在灯光下若隐若现。",
          trigger_hint: "任何灯光细看旧物时",
        },
      ],
    },
    10,
    false
  ).state;

  // Floor 11: Scene shifts home -> urgent replan requested, staleOnstageDirection & pendingTopologyChange armed
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: true,
      next_stage_mode: "replan_urgent",
      d0_pick_ids: [],
      fact_line: "玩家彻底离开茶庄回到家中。",
      brief_for_brain: "玩家已回家，旧茶庄卡盒失效需紧急重编",
    }),
    11,
    0,
    4
  ).state;
  assert.equal(st.micro.staleOnstageDirection, true);
  assert.equal(st.micro.pendingTopologyChange, true);
  assert.equal(st.micro.lastPartnerWakeDecision, "urgent");

  // Floor 12 (Brain not yet refreshed): Sync actively tries to pick obsolete plot ID "SP_SHOP_1"!
  // MUST reject SP_SHOP_1, keep @D0 blank, AND preserve staleOnstageDirection / pendingTopologyChange / urgent wake!
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_SHOP_1"],
      fact_line: "兄妹俩在家中灯下吃晚饭。",
    }),
    12,
    0,
    4
  ).state;
  assert.equal(st.micro.staleOnstageDirection, true, "staleOnstageDirection must stay true until Brain refreshes");
  assert.equal(st.micro.pendingTopologyChange, true, "pendingTopologyChange must NOT be cleared by stale Sync pick");
  assert.equal(st.micro.lastPartnerWakeDecision, "urgent", "urgent wake decision must NOT be downgraded or cleared");
  assert.equal(st.micro.nextD0Action, "keep_blank");
  assert.deepEqual(st.micro.nextD0PickIds, []);
  assert.ok(!compileAdvisoryCompass(st).d0Text.includes("店伙计捧来木匣"));

  // Floor 13 (still stale): Sync picks BOTH obsolete plot SP_SHOP_1 AND valid portable trace TR_SILVER_MARK!
  // MUST drop SP_SHOP_1, ALLOW valid trace TR_SILVER_MARK onto @D0, AND STILL preserve pending replan flags!
  st = applySyncResult(
    st,
    makeBaseSync({
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_SHOP_1", "TR_SILVER_MARK"],
      fact_line: "饭后妹妹把银杯擦拭干净放到桌灯下。",
    }),
    13,
    0,
    4
  ).state;
  assert.equal(st.micro.staleOnstageDirection, true);
  assert.equal(st.micro.pendingTopologyChange, true, "valid trace pick must NOT clear pendingTopologyChange");
  assert.equal(st.micro.lastPartnerWakeDecision, "urgent", "valid trace pick must NOT clear pending Brain wake");
  assert.deepEqual(st.micro.nextD0PickIds, ["TR_SILVER_MARK"]);
  const d0WithTrace = compileAdvisoryCompass(st).d0Text;
  assert.ok(d0WithTrace.includes("银杯底座的冷月纹"), "valid portable trace spark must still stage cleanly");
  assert.ok(!d0WithTrace.includes("店伙计捧来木匣"), "obsolete plot spark must remain blocked");

  // Defense-in-depth: even if non-manual stale state had SP_SHOP_1 in nextD0PickIds, firewall drops it
  const leakedAutoPickState: NdeV5State = {
    ...st,
    micro: {
      ...st.micro,
      nextD0Action: "pick",
      nextD0PickIds: ["SP_SHOP_1"],
      nextD0PickId: "SP_SHOP_1",
      nextD0Reason: "",
    },
  };
  assert.ok(
    !compileAdvisoryCompass(leakedAutoPickState).d0Text.includes("店伙计捧来木匣"),
    "@D0 firewall must reject non-manual stale plot spark"
  );

  // Player manual pick MUST still be respected even while staleOnstageDirection=true!
  const manualPickState: NdeV5State = {
    ...st,
    micro: {
      ...st.micro,
      nextD0Action: "pick",
      nextD0PickIds: ["SP_SHOP_1"],
      nextD0PickId: "SP_SHOP_1",
      nextD0Reason: "玩家手动下轮预推",
    },
  };
  assert.ok(
    compileAdvisoryCompass(manualPickState).d0Text.includes("店伙计捧来木匣"),
    "player manual pick from panel MUST still be honored"
  );

  // Brain prompt output contract & parser round-trip for `台前状态：暂隐` / `台前状态：在场`
  const brainTickPrompt = buildBrainTickPrompt(makeCtx({ totalFloors: 13 }), st, "换盒");
  assert.ok(
    brainTickPrompt.systemPrompt.includes("台前状态：在场/暂隐"),
    "Brain system prompt must declare the optional 台前状态：在场/暂隐 output contract"
  );
  const parsedMutedLedger = parseBrainProseOutput(
    [
      "===【后台底牌与后手】===",
      "[沿用]",
      "- [硬底账] HL_BG｜茶庄旧账｜关联方：茶庄掌柜、林晚｜诉求：保住密账｜底线：不离柜台｜筹码：半页银票｜台前边界：茶庄掌柜只肯隔着柜台验货。｜台前状态：暂隐",
      "===【当期台前风向与引子】===",
      "场域气压：家中灯下平静温和。",
      "关系与分寸：妹妹放松下来。",
      "1. 妹妹拿出旧账本。｜适用时机：饭后闲谈｜角色当下态度：妹妹神情柔和",
    ].join("\n")
  );
  assert.equal(parsedMutedLedger?.hard_ledger_updates?.[0].onstage_present, false);
  const stAfterBrainMuted = mergeBrainPayload(st, parsedMutedLedger!, 14, false).state;
  assert.equal(stAfterBrainMuted.macro.hardLedgers?.[0].onstageMuted, true);
  assert.ok(!compileAdvisoryCompass(stAfterBrainMuted).d0Text.includes("茶庄掌柜只肯隔着柜台验货"));

  const parsedOnstageLedger = parseBrainProseOutput(
    [
      "===【后台底牌与后手】===",
      "[沿用]",
      "- [硬底账] HL_BG｜茶庄旧账｜台前状态：在场",
      "===【当期台前风向与引子】===",
      "场域气压：茶庄重新剑拔弩张。",
      "关系与分寸：掌柜重新戒备。",
      "1. 柜台后传来算盘声。｜适用时机：进门照面｜角色当下态度：掌柜目光审视",
    ].join("\n")
  );
  assert.equal(parsedOnstageLedger?.hard_ledger_updates?.[0].onstage_present, true);
  const stAfterBrainOnstage = mergeBrainPayload(stAfterBrainMuted, parsedOnstageLedger!, 15, false).state;
  assert.equal(stAfterBrainOnstage.macro.hardLedgers?.[0].onstageMuted, false);
  assert.ok(compileAdvisoryCompass(stAfterBrainOnstage).d0Text.includes("茶庄掌柜只肯隔着柜台验货"));
});



