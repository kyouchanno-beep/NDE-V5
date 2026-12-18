import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { compileAdvisoryCompass } from "./firewall";
import {
  applyIdempotentClockTicks,
  computeBranchSig,
  computeClockTickKey,
  mergeBrainClocksDetailed,
  migrateV531StateFields,
  resolveClockKind,
} from "./ledger";
import { parseBrainProseOutput, validateAndSanitizeSyncResult } from "./llm";
import { buildBrainTickPrompt, buildSyncPrompt } from "./prompts";
import {
  applySyncResult,
  computeDirectivesSig,
  createDefaultState,
  enforceSlotCaps,
  mergeBrainPayload,
  reconcileLoadedChatState,
  rollbackToFloor,
  saveFloorCheckpoint,
} from "./state";
import type { HarvestedContext, NdeV5State, SyncCheckResult } from "./types";

function makeBaseSyncPayload(overrides: Partial<SyncCheckResult> = {}): SyncCheckResult {
  return {
    fact_line: "本轮正文推进",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "calm",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: [],
    brief_for_brain: "",
    ...overrides,
  };
}

function makeMinimalHarvest(floor: number, prose = "两人低声交谈片刻。"): HarvestedContext {
  return {
    chatId: "clock_test_chat",
    charHash: "char_hash",
    chatBindingKey: "clock_test_chat::char_hash",
    charName: "测试角色",
    userName: "玩家",
    charCardBio: "沉稳克制｜跨题材测试场景",
    activeWorldbookLore: "",
    activeWorldbookKeys: [],
    mvuSnapshot: "",
    recentTurns: [
      {
        floor: Math.max(0, floor - 1),
        role: "user",
        summary: "",
        proseExcerpt: "我停下脚步问他接下来怎么打算。",
        rawLength: 16,
        cleanProseLength: 16,
        swipeId: 0,
      },
      {
        floor,
        role: "assistant",
        summary: "",
        proseExcerpt: prose,
        rawLength: prose.length,
        cleanProseLength: prose.length,
        swipeId: 0,
      },
    ],
    latestAssistantTurn: {
      floor,
      role: "assistant",
      summary: "",
      proseExcerpt: prose,
      rawLength: prose.length,
      cleanProseLength: prose.length,
      swipeId: 0,
    },
    latestUserText: "我停下脚步问他接下来怎么打算。",
    recentScanText: prose,
    totalFloors: floor + 1,
    lastFloor: floor,
    lastIsUser: false,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
    rawWorldbookEntries: [],
    historicalSummaries: [],
    assistantTurnCount: Math.max(1, Math.floor(floor / 2)),
    isBlankOrMinimalCard: false,
  };
}

function extractVisibleBrainOutputFromRef(relPath: string): string {
  const full = readFileSync(resolve(process.cwd(), relPath), "utf-8");
  const marker = "### 原始可见返回";
  const idx = full.indexOf(marker);
  assert.ok(idx > 0, `${relPath} must contain ${marker}`);
  const after = full.slice(idx + marker.length);
  const m = after.match(/```(?:text)?\n([\s\S]*?)\n```/);
  assert.ok(m && m[1], `${relPath} must contain fenced visible Brain output`);
  return m[1].trim();
}

test("Clock Task B #1: Real R02 BRAIN-07 Brain output MUST NOT double-count CLK_72H (1/6 stays 1/6, NOT 2/6)", () => {
  // Build authoritative F102 state where F100 Sync ALREADY counted the Day1 morning -> Day1 night half-day transition (1/6)
  let state = createDefaultState("r02_brain07_clock_guard::1");
  state.macro.initialized = true;
  state.macro.initializedAtFloor = 96;
  state.macro.lastBrainFloor = 96;
  state.macro.backstageVault = "原始商战底牌";
  state.macro.clocks = [
    {
      id: "CLK_72H",
      title: "七十二小时专利窗口",
      clockKind: "objective_deadline",
      progress: 0,
      maxSteps: 6,
      onstage_sign: "排他窗口持续逼近",
      trigger_hint: "每实际流逝半日（约12小时）或跨越白天/夜晚推进1格；同场景短对话不计步",
      secret_consequence: "排他窗口届满，专利进入公开竞拍失控期",
      spilloverHint: "排他窗口届满，专利进入公开竞拍失控期",
      status: "ticking",
      lastTickedFloor: 96,
      lastProgressSource: "init",
    },
  ];

  // F100 Sync counts Day1 morning -> Day1 late night (~12h) -> 1/6
  const f100Sync = applySyncResult(
    state,
    makeBaseSyncPayload({
      fact_line: "等到深夜九点半，物流旧识调出港口冷库副卡线索。",
      in_world_time: "第1日 21:30 深夜",
      clock_ticks: [
        {
          id: "CLK_72H",
          delta: 1,
          reason: "从早间跨越白昼进入第1日深夜（约半日）",
          elapsed_anchor: "第1日早间至深夜",
        },
      ],
    }),
    100,
    0,
    5
  );
  state = f100Sync.state;
  assert.equal(state.macro.clocks[0].progress, 1);
  assert.equal(state.macro.clocks[0].lastTickedFloor, 100);
  assert.equal(state.macro.clocks[0].lastCountedAnchor, "第1日早间至深夜");

  // F102 Sync: same night ~23:30 dockside interception (no new half-day elapsed -> 0 ticks)
  const f102Sync = applySyncResult(
    state,
    makeBaseSyncPayload({
      fact_line: "周叙在码头茶室外截住老梁，老梁提出五分钟私谈。",
      in_world_time: "第1日 23:30 深夜",
      clock_ticks: [],
    }),
    102,
    0,
    5
  );
  state = f102Sync.state;
  assert.equal(state.macro.clocks[0].progress, 1);

  // Verify Brain prompt clearly surfaces clockKind & lastCountedAnchor (so Brain sees F100 already absorbed it)
  const brainPrompt = buildBrainTickPrompt(makeMinimalHarvest(102), state);
  assert.ok(brainPrompt.userPrompt.includes("客观期限"));
  assert.ok(brainPrompt.userPrompt.includes("已计锚点：F100(第1日早间至深夜)"));

  // Replay the ACTUAL production R02 BRAIN-07 visible Brain output from REF/R02/...88tc-full.md
  // which contains `- [态势时钟] CLK_72H｜七十二小时专利窗口｜2/6｜推进中｜...` (uncalibrated echo!)
  const realBrainText = extractVisibleBrainOutputFromRef(
    "REF/R02/nde-single-brain-SB_20261218163746_88tc-full.md"
  );
  assert.ok(
    realBrainText.includes("CLK_72H｜七十二小时专利窗口｜2/6｜推进中"),
    "Precondition: real R02 BRAIN-07 ref file contains the uncalibrated 2/6 echo"
  );
  const parsed = parseBrainProseOutput(realBrainText);
  assert.ok(parsed);
  assert.equal(parsed.clock_updates?.[0]?.id, "CLK_72H");
  assert.equal(parsed.clock_updates?.[0]?.progress, 2);
  assert.equal(parsed.clock_updates?.[0]?.calibrationReason, undefined);

  const merged = mergeBrainPayload(
    state,
    parsed,
    102,
    false,
    computeDirectivesSig(state.directives)
  );
  assert.equal(merged.accepted, true);
  const clkAfter = merged.state.macro.clocks.find((c) => c.id === "CLK_72H");
  assert.ok(clkAfter);
  assert.equal(
    clkAfter.progress,
    1,
    "Normal Brain replan MUST preserve authoritative 1/6 and NEVER double-count to 2/6"
  );
  assert.equal(clkAfter.status, "ticking");
  assert.equal(clkAfter.clockKind, "objective_deadline");
  assert.equal(clkAfter.lastTickedFloor, 100);
  assert.equal(clkAfter.lastCountedAnchor, "第1日早间至深夜");
});

test("Clock Task B #2: Cross-genre deadline vs pressure distinction, pure-dialogue guard, and anchor deduplication", () => {
  let state = createDefaultState("cross_genre_clocks::1");
  state.macro.initialized = true;
  state.macro.clocks = [
    {
      id: "CLK_ECLIPSE",
      title: "血月祭坛三日时限",
      clockKind: "objective_deadline",
      progress: 1,
      maxSteps: 6,
      onstage_sign: "夜空赤晕渐浓",
      trigger_hint: "每经过半日昼夜交替推进1格",
      secret_consequence: "祭坛封印彻底崩解",
      status: "ticking",
      lastTickedFloor: 10,
      lastCountedAnchor: "第一日入夜",
    },
    {
      id: "CLK_SUSPICION",
      title: "警署内审警戒",
      clockKind: "event_pressure",
      progress: 1,
      maxSteps: 4,
      onstage_sign: "督察频繁翻阅卷宗",
      trigger_hint: "角色公开试探或留下异常口供时推进",
      secret_consequence: "正式立案停职调查",
      status: "ticking",
      lastTickedFloor: 10,
      lastCountedAnchor: "档案室查借记录",
    },
  ];

  // Sync prompt surfaces kind + last_counted for both clocks
  const syncPrompt = buildSyncPrompt(makeMinimalHarvest(12), state);
  assert.ok(syncPrompt.userPrompt.includes('"kind":"objective_deadline"'));
  assert.ok(syncPrompt.userPrompt.includes('"kind":"event_pressure"'));
  assert.ok(syncPrompt.userPrompt.includes("F10: 第一日入夜"));

  // Turn F12: Pure dialogue with NO in-world time elapsed -> deadline clock MUST NOT tick even if Sync sent delta:1 with no_time_elapsed=true,
  // while event_pressure clock DOES tick on concrete verbal slip during dialogue!
  const sanitized = validateAndSanitizeSyncResult(
    makeBaseSyncPayload({
      fact_line: "两人在走廊低声争执十分钟，主角言语露出破绽引起督察怀疑。",
      clock_ticks: [
        {
          id: "CLK_ECLIPSE",
          delta: 1,
          reason: "走廊短对话",
          no_time_elapsed: true,
        },
        {
          id: "CLK_SUSPICION",
          delta: 1,
          reason: "口供出现明显矛盾",
          elapsed_anchor: "走廊口供矛盾",
        },
      ],
    }),
    { knownSparkIds: [] }
  );
  assert.equal(sanitized.ok, true);

  const afterDialogue = applySyncResult(state, sanitized.value!, 12, 0, 5);
  const eclipse = afterDialogue.state.macro.clocks.find((c) => c.id === "CLK_ECLIPSE");
  const suspicion = afterDialogue.state.macro.clocks.find((c) => c.id === "CLK_SUSPICION");
  assert.equal(eclipse?.progress, 1, "Pure dialogue (no_time_elapsed=true) must NOT advance objective_deadline clock");
  assert.equal(suspicion?.progress, 2, "Event/pressure clock advances on concrete dialogue incident");
  assert.equal(suspicion?.lastCountedAnchor, "走廊口供矛盾");

  // Turn F14: Repeating an already-absorbed elapsed_anchor ("第一日入夜") MUST NOT double-count!
  const dupAnchorRes = applyIdempotentClockTicks(
    afterDialogue.state.macro.clocks,
    [{ id: "CLK_ECLIPSE", delta: 1, reason: "再次提及入夜", elapsed_anchor: "第一日入夜" }],
    computeClockTickKey(state.chatBindingKey, 14, 0),
    afterDialogue.state.micro.clockTickedKeys,
    14
  );
  assert.equal(dupAnchorRes.appliedIds.length, 0);
  assert.equal(dupAnchorRes.skipReasons["CLK_ECLIPSE"], "anchor_already_counted");
  assert.equal(dupAnchorRes.clocks.find((c) => c.id === "CLK_ECLIPSE")?.progress, 1);
});

test("Clock Task B #3: Large time skips (no delta<=2 permanent under-count), overflow tracking, critical/ready lifecycle, dormancy & settlement", () => {
  let state = createDefaultState("large_skip_sci_fi::1");
  state.macro.initialized = true;
  state.macro.sparks = [
    {
      id: "SP_IDLE_CABIN",
      sourceType: "daily",
      sourceId: "IDLE",
      onstage_spark: "舱壁接缝传来一阵极轻的热胀冷缩声",
      trigger_hint: "舱内安静时",
      urgency: "casual",
      status: "available",
      shownCount: 0,
      createdFloor: 2,
    },
  ];
  state.macro.clocks = [
    {
      id: "CLK_OXYGEN",
      title: "轨道舱氧气余量（72小时）",
      clockKind: "objective_deadline",
      progress: 1,
      maxSteps: 6,
      onstage_sign: "维生面板亮起琥珀色低氧提示",
      trigger_hint: "每经过12小时推进1格",
      secret_consequence: "主舱进入紧急休眠封锁",
      status: "ticking",
      lastTickedFloor: 4,
    },
    {
      id: "CLK_SOLAR_STORM",
      title: "太阳耀斑窗口（5天）",
      clockKind: "objective_deadline",
      progress: 2,
      maxSteps: 6,
      onstage_sign: "通讯频道静电噪声持续拉长",
      trigger_hint: "每过一天推进1格",
      secret_consequence: "近地轨道通讯中断",
      status: "ticking",
      lastTickedFloor: 4,
    },
    {
      id: "CLK_BARE_GUARD",
      title: "无依据失控测试钟",
      clockKind: "event_pressure",
      progress: 0,
      maxSteps: 8,
      onstage_sign: "",
      trigger_hint: "事件推进",
      secret_consequence: "升级",
      status: "ticking",
    },
  ];

  // 1) Genuine 4-step time skip (48h) commits full +4 (1 -> 5, NOT clipped to 3!),
  //    6-step overflow skip (2 + 6 = 8 on maxSteps=6) commits ready + overflowSteps=2,
  //    and evidence-free runaway delta=9 with empty reason is safely guarded to +2!
  const sanitized = validateAndSanitizeSyncResult(
    makeBaseSyncPayload({
      fact_line: "休眠舱强制待机整整两天两夜，通讯窗口彻底错过。",
      clock_ticks: [
        {
          id: "CLK_OXYGEN",
          delta: 4,
          reason: "强制休眠跨越48小时（4个12小时区间）",
          elapsed_anchor: "第1日至第3日休眠",
        },
        {
          id: "CLK_SOLAR_STORM",
          delta: 6,
          reason: "连续跳时六天，耀斑早已越过峰值窗口",
          elapsed_anchor: "跳时六天越过耀斑窗",
        },
        {
          id: "CLK_BARE_GUARD",
          delta: 9,
        },
      ],
    }),
    { knownSparkIds: [] }
  );
  assert.equal(sanitized.ok, true);
  assert.equal(sanitized.value?.clock_ticks?.find((x) => x.id === "CLK_OXYGEN")?.delta, 4);
  assert.equal(sanitized.value?.clock_ticks?.find((x) => x.id === "CLK_SOLAR_STORM")?.delta, 6);
  assert.equal(sanitized.value?.clock_ticks?.find((x) => x.id === "CLK_BARE_GUARD")?.delta, 2);

  const afterSkip = applySyncResult(state, sanitized.value!, 6, 0, 5);
  state = afterSkip.state;

  const oxy = state.macro.clocks.find((c) => c.id === "CLK_OXYGEN")!;
  const storm = state.macro.clocks.find((c) => c.id === "CLK_SOLAR_STORM")!;
  const bare = state.macro.clocks.find((c) => c.id === "CLK_BARE_GUARD")!;
  assert.equal(oxy.progress, 5, "Large 4-step time skip must commit 1 -> 5 without permanent delta<=2 cap");
  assert.equal(oxy.status, "ticking");
  assert.equal(storm.progress, 6);
  assert.equal(storm.status, "ready");
  assert.equal(storm.overflowSteps, 2, "Overflow beyond maxSteps must be tracked cleanly");
  assert.equal(storm.readyFloor, 6);
  assert.equal(bare.progress, 2, "Evidence-free runaway delta without reason/anchor stays guarded at +2");

  // 2) Ready clock surfaces cleanly in Brain prompt (with overflow visibility) and @D0 (auto mode),
  //    AND ignores further Sync ticks once already ready
  const brainPromptWithReady = buildBrainTickPrompt(makeMinimalHarvest(6), state);
  assert.match(brainPromptWithReady.userPrompt, /CLK_SOLAR_STORM｜客观期限｜临界溢出｜6\/6\+2溢出.*已达满格临界/);
  const autoCompassState: NdeV5State = {
    ...state,
    micro: {
      ...state.micro,
      nextD0Action: "auto",
      nextD0PickIds: [],
      nextD0PickId: "",
      staleOnstageDirection: false,
    },
  };
  const compiled = compileAdvisoryCompass(autoCompassState, { d0PressureMode: "subtle" });
  assert.ok(compiled.d0Text.includes("通讯频道静电噪声持续拉长"));

  const postReadyTick = applySyncResult(
    state,
    makeBaseSyncPayload({
      fact_line: "又过去一小时。",
      clock_ticks: [{ id: "CLK_SOLAR_STORM", delta: 1, reason: "继续尝试推动已满格时钟" }],
    }),
    8,
    0,
    5
  );
  assert.equal(postReadyTick.state.macro.clocks.find((c) => c.id === "CLK_SOLAR_STORM")?.overflowSteps, 2);

  // 3) Brain pauses CLK_OXYGEN to dormant (retaining 5/6) & settles CLK_SOLAR_STORM to resolved
  const brainLifecycle = mergeBrainClocksDetailed(
    state.macro.clocks,
    [
      {
        id: "CLK_OXYGEN",
        title: "轨道舱氧气余量（72小时）",
        progress: 2, // normal uncalibrated echo must NOT overwrite 5/6!
        status: "dormant",
        dormantReason: "主角已撤离至空间站主区",
      },
      {
        id: "CLK_SOLAR_STORM",
        title: "太阳耀斑窗口（5天）",
        status: "resolved",
      },
    ],
    8
  );
  const dormOxy = brainLifecycle.clocks.find((c) => c.id === "CLK_OXYGEN")!;
  const resolvedStorm = brainLifecycle.clocks.find((c) => c.id === "CLK_SOLAR_STORM")!;
  assert.equal(dormOxy.status, "dormant");
  assert.equal(dormOxy.progress, 5, "Dormant transition preserves authoritative 5/6 progress");
  assert.equal(dormOxy.dormantReason, "主角已撤离至空间站主区");
  assert.equal(resolvedStorm.status, "resolved");
  assert.equal(resolvedStorm.resolvedFloor, 8);

  // Dormant clock ignores stray Sync ticks
  const dormantAttempt = applyIdempotentClockTicks(
    brainLifecycle.clocks,
    [{ id: "CLK_OXYGEN", delta: 1, reason: "尝试推休眠时钟" }],
    computeClockTickKey(state.chatBindingKey, 10, 0),
    {},
    10
  );
  assert.equal(dormantAttempt.appliedIds.length, 0);
  assert.equal(dormantAttempt.skipReasons["CLK_OXYGEN"], "status_dormant");

  // enforceSlotCaps drops resolved clocks while preserving dormant clocks
  state.macro.clocks = brainLifecycle.clocks;
  const capped = enforceSlotCaps(state.macro);
  assert.equal(capped.clocks.some((c) => c.id === "CLK_SOLAR_STORM"), false);
  assert.equal(capped.clocks.some((c) => c.id === "CLK_OXYGEN" && c.status === "dormant" && c.progress === 5), true);
});

test("Clock Task B #4: Explicit justified Brain calibration vs normal echo, duplicate-anchor rejection, and downward un-ready calibration", () => {
  const initialClocks = [
    {
      id: "CLK_CARAVAN",
      title: "商队入冬封山倒计时",
      clockKind: "objective_deadline" as const,
      progress: 1,
      maxSteps: 6,
      onstage_sign: "山口积雪渐厚",
      trigger_hint: "每经过两天推进1格",
      secret_consequence: "大雪封山断道",
      status: "ticking" as const,
      lastTickedFloor: 20,
      lastCountedAnchor: "前两日商道霜降",
    },
  ];

  // 1) Normal Brain text echoing 3/6 without explicit calibration -> MUST stay 1/6
  const normalText = `《幕后编剧手记》
常规续脉。

===【导演便签】===
卷名：寒山行
潮汐：涨潮发酵
当前主调：商队休整备货。

===【后台底牌与后手】===
[沿用]
- [态势时钟] CLK_CARAVAN｜商队入冬封山倒计时｜类型：客观期限｜3/6｜推进中｜条件：每经过两天推进1格｜溢出：大雪封山断道

===【当期台前风向与引子】===
场域气压：驿站寒意渐重。
关系与分寸：掌柜依旧精明克制。
1. 驿站掌柜提醒明日山道可能落雪。｜适用时机：夜间盘点时｜角色当下态度：务实谨慎`;

  const parsedNormal = parseBrainProseOutput(normalText);
  assert.ok(parsedNormal?.clock_updates?.[0]);
  const resNormal = mergeBrainClocksDetailed(initialClocks, parsedNormal!.clock_updates!, 22);
  assert.equal(resNormal.clocks[0].progress, 1, "Uncalibrated Brain echo must NOT alter 1/6");
  assert.ok(resNormal.auditNotes.some((n) => n.includes("保留权威进度 1/6")));

  // 2) Duplicate upward calibration citing the ALREADY-absorbed anchor -> rejected!
  const resDupCal = mergeBrainClocksDetailed(
    initialClocks,
    [
      {
        id: "CLK_CARAVAN",
        title: "商队入冬封山倒计时",
        calibrationProgress: 2,
        calibrationReason: "补计前两日霜降",
        calibrationAnchor: "前两日商道霜降",
      },
    ],
    22
  );
  assert.equal(resDupCal.clocks[0].progress, 1, "Calibration repeating already-absorbed anchor must be blocked");
  assert.ok(resDupCal.auditNotes.some((n) => n.includes("拒绝重复校准")));

  // 3) Valid explicit justified calibration via Brain prose syntax -> commits cleanly to 6/6 (ready) + overflowSteps=1!
  const calibratedText = `《幕后编剧手记》
核实正文跳过十日暴雪航程，显式校准封山倒计时。

===【导演便签】===
卷名：寒山行
潮汐：洪峰质变
当前主调：暴雪突至，山口告急。

===【后台底牌与后手】===
[沿用]
- [态势时钟] CLK_CARAVAN｜商队入冬封山倒计时｜类型：客观期限｜校准：7/6（理由：补正漏记的十日驿路跳时）｜推进中｜条件：每经过两天推进1格｜溢出：大雪封山断道

===【当期台前风向与引子】===
场域气压：暴雪封锁山口前夕。
关系与分寸：掌柜神色凝重。
1. 驿站门外传回前哨雪崩消息。｜适用时机：清早整装时｜角色当下态度：紧绷果断`;

  const parsedCal = parseBrainProseOutput(calibratedText);
  assert.ok(parsedCal?.clock_updates?.[0]);
  assert.equal(parsedCal!.clock_updates![0].calibrationProgress, 7);
  assert.equal(parsedCal!.clock_updates![0].calibrationReason, "补正漏记的十日驿路跳时");

  const resCal = mergeBrainClocksDetailed(initialClocks, parsedCal!.clock_updates!, 24);
  assert.equal(resCal.clocks[0].progress, 6);
  assert.equal(resCal.clocks[0].status, "ready");
  assert.equal(resCal.clocks[0].overflowSteps, 1);
  assert.equal(resCal.clocks[0].lastProgressSource, "brain_calibration");
  assert.equal(resCal.clocks[0].lastCalibrationFloor, 24);
  assert.equal(resCal.clocks[0].lastCalibrationReason, "补正漏记的十日驿路跳时");

  // 4) Downward justified calibration from ready (6/6) -> 4/6 restores ticking and clears overflow
  const resDown = mergeBrainClocksDetailed(
    resCal.clocks,
    [
      {
        id: "CLK_CARAVAN",
        title: "商队入冬封山倒计时",
        calibrationProgress: 4,
        calibrationReason: "核实正文实际仅过六日而非十日，回调进度",
        status: "ticking",
      },
    ],
    26
  );
  assert.equal(resDown.clocks[0].progress, 4);
  assert.equal(resDown.clocks[0].status, "ticking");
  assert.equal(resDown.clocks[0].overflowSteps, undefined);
  assert.equal(resDown.clocks[0].readyFloor, undefined);
});

test("Clock Task B #5: Catch-up settlement, Continue/retry idempotency, real checkpoint save/rollback/Swipe/truncation, and branch isolation", () => {
  const parentBinding = "parent_chat::avatar_a";
  let state = createDefaultState(parentBinding);
  state.macro.initialized = true;
  state.macro.initializedAtFloor = 2;
  state.macro.lastBrainFloor = 2;
  state.macro.clocks = [
    {
      id: "CLK_SIEGE",
      title: "城外合围期限（六日）",
      clockKind: "objective_deadline",
      progress: 0,
      maxSteps: 6,
      onstage_sign: "城头烽烟渐密",
      trigger_hint: "每经过一日推进1格",
      secret_consequence: "四门合围断粮",
      status: "ticking",
      lastTickedFloor: 2,
    },
  ];
  state = saveFloorCheckpoint(state, 2, 0);

  // F4 S0: Normal tick (+1 -> 1/6) + checkpoint save (matching production orchestrator timing)
  const f4 = applySyncResult(
    state,
    makeBaseSyncPayload({
      fact_line: "第一日入夜，斥候回报敌军前锋抵达十里坡。",
      clock_ticks: [{ id: "CLK_SIEGE", delta: 1, reason: "第一日结束", elapsed_anchor: "第一日" }],
    }),
    4,
    0,
    5,
    { branchSig: computeBranchSig({ chatBindingKey: parentBinding, floor: 4, swipeId: 0, proseAnchor: "第一段" }) }
  );
  state = saveFloorCheckpoint(f4.state, 4, 0);
  assert.equal(state.macro.clocks[0].progress, 1);

  // Continue on F4 S0 (prose grew -> different branchSig, same floor+swipe): MUST NOT double-tick!
  const f4Continue = applySyncResult(
    state,
    makeBaseSyncPayload({
      fact_line: "第一日入夜续写，守城将领巡视垛口。",
      clock_ticks: [{ id: "CLK_SIEGE", delta: 1, reason: "第一日结束", elapsed_anchor: "第一日" }],
    }),
    4,
    0,
    5,
    { branchSig: computeBranchSig({ chatBindingKey: parentBinding, floor: 4, swipeId: 0, proseAnchor: "第一段加上很长的续写内容" }) }
  );
  assert.equal(f4Continue.state.macro.clocks[0].progress, 1, "Continue on F4 S0 must NEVER double-tick");

  // Missed floors F6 & F8 -> Catch-up on F10 S0 (+3 -> 4/6) + checkpoint save
  const f10Catchup = applySyncResult(
    state,
    makeBaseSyncPayload({
      fact_line: "连过三日急行，敌军大营已抵护城河外。",
      clock_ticks: [
        {
          id: "CLK_SIEGE",
          delta: 3,
          reason: "F6~F10连跨三日补算",
          elapsed_anchor: "第二至第四日",
          is_catchup: true,
          covered_floors: [6, 8],
        },
      ],
    }),
    10,
    0,
    5
  );
  state = saveFloorCheckpoint(f10Catchup.state, 10, 0);
  assert.equal(state.macro.clocks[0].progress, 4);
  assert.equal(state.macro.clocks[0].lastProgressSource, "catchup");

  // Duplicate catch-up trying to re-count already-ticked floor [4] on F12 -> blocked!
  const dupCatchup = applyIdempotentClockTicks(
    state.macro.clocks,
    [
      {
        id: "CLK_SIEGE",
        delta: 1,
        reason: "误重算F4第一日",
        is_catchup: true,
        covered_floors: [4],
      },
    ],
    computeClockTickKey(parentBinding, 12, 0),
    state.micro.clockTickedKeys,
    12
  );
  assert.equal(dupCatchup.appliedIds.length, 0);
  assert.equal(dupCatchup.skipReasons["CLK_SIEGE"], "catchup_floors_already_ticked");

  // Swipe F10 S0 -> brand-new F10 S1: rollbackToFloor(state, 10, 1, 10) rolls back to F4 (1/6)!
  const rbNewSwipe = rollbackToFloor(state, 10, 1, 10);
  assert.equal(rbNewSwipe.rolledBack, true);
  assert.equal(rbNewSwipe.restoredFloor, 4);
  assert.equal(rbNewSwipe.state.macro.clocks[0].progress, 1);

  // Sync on F10 S1 ticks only +1 -> 2/6, saved to checkpoint (10, 1)
  const f10S1 = applySyncResult(
    rbNewSwipe.state,
    makeBaseSyncPayload({
      fact_line: "改写分支：仅过一日，敌军因暴雨滞留渡口。",
      clock_ticks: [{ id: "CLK_SIEGE", delta: 1, reason: "暴雨延缓仅过一日", elapsed_anchor: "第二日暴雨" }],
    }),
    10,
    1,
    5
  );
  const stateAfterS1 = saveFloorCheckpoint(f10S1.state, 10, 1);
  assert.equal(stateAfterS1.macro.clocks[0].progress, 2);

  // Swipe BACK to F10 S0 -> restores exact 4/6 checkpoint!
  const rbBackS0 = rollbackToFloor(stateAfterS1, 10, 0, 10);
  assert.equal(rbBackS0.rolledBack, true);
  assert.equal(rbBackS0.restoredFloor, 10);
  assert.equal(rbBackS0.state.macro.clocks[0].progress, 4);

  // Branch fork at F10 S0 via reconcileLoadedChatState (new branch bindingKey!)
  const branchBinding = "branch_chat_alt::avatar_a";
  const forked = reconcileLoadedChatState(rbBackS0.state, branchBinding, 10, 0, 10);
  assert.equal(forked.branchDetected, true);
  assert.equal(forked.state.macro.clocks[0].progress, 4);

  // Continue/retry on fork floor F10 S0 in new branch MUST NOT double-tick (rebound idempotency lock!)
  const branchRetryF10 = applySyncResult(
    forked.state,
    makeBaseSyncPayload({
      fact_line: "分支起点F10同楼续写",
      clock_ticks: [{ id: "CLK_SIEGE", delta: 1, reason: "误重算F10" }],
    }),
    10,
    0,
    5
  );
  assert.equal(
    branchRetryF10.state.macro.clocks[0].progress,
    4,
    "Pre-fork floor F10 S0 must remain idempotently locked on the new branch"
  );

  // New floor F12 S0 on new branch ticks independently (+1 -> 5/6)
  const branchF12 = applySyncResult(
    forked.state,
    makeBaseSyncPayload({
      fact_line: "新分支第五日，围城迫近。",
      clock_ticks: [{ id: "CLK_SIEGE", delta: 1, reason: "第五日结束", elapsed_anchor: "第五日" }],
    }),
    12,
    0,
    5
  );
  assert.equal(branchF12.state.macro.clocks[0].progress, 5);

  // Truncation / deletion back to F4 on branch prunes F10/F12 keys & restores 1/6, allowing fresh F6 tick
  const truncated = rollbackToFloor(branchF12.state, 4, 0, 4);
  assert.equal(truncated.rolledBack, true);
  assert.equal(truncated.restoredFloor, 4);
  assert.equal(truncated.state.macro.clocks[0].progress, 1);
  assert.equal(
    Object.keys(truncated.state.micro.clockTickedKeys || {}).some((k) => /:F(10|12):/.test(k)),
    false,
    "Rollback must prune all future-floor clockTickedKeys"
  );
  const freshF6 = applySyncResult(
    truncated.state,
    makeBaseSyncPayload({
      fact_line: "删楼重写后全新第二日。",
      clock_ticks: [{ id: "CLK_SIEGE", delta: 1, reason: "全新第二日", elapsed_anchor: "重写第二日" }],
    }),
    6,
    0,
    5
  );
  assert.equal(freshF6.state.macro.clocks[0].progress, 2);
});

test("Clock Task B #6: Backward compatibility with legacy saves and legacy Brain/Sync payloads", () => {
  // Legacy save missing clockKind, lastCountedAnchor, overflowSteps, and clockTickedKeys
  const legacyState: NdeV5State = createDefaultState("legacy_clock_save::1");
  legacyState.schemaRevision = 530;
  delete (legacyState.micro as Partial<NdeV5State["micro"]>).clockTickedKeys;
  legacyState.macro.initialized = true;
  legacyState.macro.clocks = [
    {
      id: "CLK_LEGACY_DEADLINE",
      title: "三日期限密令",
      progress: 1,
      maxSteps: 6,
      onstage_sign: "驿站马蹄声急",
      trigger_hint: "每过半日推进1格",
      secret_consequence: "密令失效",
      status: "ticking",
    },
    {
      id: "CLK_LEGACY_PRESSURE",
      title: "帮派暗探疑心",
      progress: 0,
      maxSteps: 4,
      onstage_sign: "茶馆生面孔增多",
      trigger_hint: "暴露行踪或打听内情时推进",
      secret_consequence: "暗探上门盘查",
      status: "ticking",
    },
  ];

  const migrated = migrateV531StateFields(legacyState);
  assert.equal(migrated.state.macro.clocks.length, 2);
  assert.equal(resolveClockKind(migrated.state.macro.clocks[0]), "objective_deadline");
  assert.equal(resolveClockKind(migrated.state.macro.clocks[1]), "event_pressure");
  assert.equal(migrated.state.macro.clocks[0].progress, 1);

  // Legacy Sync payload without elapsed_anchor or reason works seamlessly
  const legacySync = validateAndSanitizeSyncResult(
    makeBaseSyncPayload({
      fact_line: "茶馆掌柜察觉异样。",
      clock_ticks: [{ id: "CLK_LEGACY_PRESSURE", delta: 1 }],
    }),
    { knownSparkIds: [] }
  );
  assert.equal(legacySync.ok, true);
  const applied = applySyncResult(migrated.state, legacySync.value!, 12, 0, 5);
  assert.equal(applied.state.macro.clocks.find((c) => c.id === "CLK_LEGACY_PRESSURE")?.progress, 1);
});
