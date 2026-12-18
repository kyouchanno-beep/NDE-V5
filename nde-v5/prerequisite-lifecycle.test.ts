import test from "node:test";
import assert from "node:assert/strict";
import { compileAdvisoryCompass } from "./firewall";
import { filterEligibleSparksByPrerequisites, isSparkPrerequisiteMet } from "./funnel";
import { buildSyncPrompt } from "./prompts";
import {
  applySyncResult,
  createDefaultApiSettings,
  createDefaultState,
  enforceSlotCaps,
  evaluateBrainWakeup,
  mergeBrainPayload,
  rollbackToFloor,
  saveFloorCheckpoint,
} from "./state";
import type { HarvestedContext, NdeV5State, SparkItem, SyncCheckResult } from "./types";

function makeCryptState(): NdeV5State {
  const s = createDefaultState("crypt_prereq_test");
  s.macro.initialized = true;
  s.macro.lastBrainFloor = 10;
  s.macro.onstageDirection = "雾气弥漫的旧墓道，东侧甬道口半掩。";
  s.macro.sparks = [
    {
      id: "SP_CRYPT_L1",
      sourceType: "thread",
      sourceId: "东室石台青铜印",
      urgency: "ready",
      onstage_spark: "玩家若折返东侧石台，会注意到青铜印下方压着半截断裂的刻纹。",
      trigger_hint: "玩家检查东侧石台或拾起青铜印时",
      funnelLayer: "L1",
      focusTag: "沉没石室",
      status: "available",
      shownCount: 1,
      createdFloor: 10,
    },
    {
      id: "SP_CRYPT_L2",
      sourceType: "thread",
      sourceId: "青铜印开启密门",
      urgency: "ready",
      onstage_spark: "青铜印嵌入石门凹槽后，暗门缓缓滑开，露出内室积灰的祭坛。",
      trigger_hint: "玩家带着青铜印回到石门前尝试嵌合时",
      funnelLayer: "L2",
      requiresSparkIds: ["SP_CRYPT_L1"],
      focusTag: "沉没石室",
      status: "available",
      shownCount: 0,
      createdFloor: 10,
    },
  ];
  return s;
}

function makeMinimalCtx(floor: number, userText: string, asstText: string): HarvestedContext {
  const recentTurns: HarvestedContext["recentTurns"] = [
    { floor: floor - 1, role: "user", proseExcerpt: userText, summary: "", rawLength: userText.length, swipeId: 0 },
    { floor, role: "assistant", proseExcerpt: asstText, summary: "", rawLength: asstText.length, swipeId: 0 },
  ];
  return {
    chatId: "crypt_prereq_test",
    charName: "林砚",
    charHash: "crypt_hash",
    userName: "玩家",
    chatBindingKey: "crypt_hash::crypt_prereq_test",
    totalFloors: floor,
    lastIsUser: false,
    assistantTurnCount: Math.floor(floor / 2),
    isBlankOrMinimalCard: false,
    charCardBio: "冷静细心的遗迹勘探同伴。",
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

test("Case 2 (Sunken Crypt F12 -> F14 cross-turn regression): expired L1 tombstone blocks L2 across turns and prevents @D0 fallback hijack", () => {
  const s0 = makeCryptState();

  // F12: Player walks back up the stairs without taking the bronze seal -> Sync expires SP_CRYPT_L1
  const syncF12: SyncCheckResult = {
    fact_line: "玩家没有折返东室取青铜印，而是直接沿着主阶退回上层检查行囊。",
    fact_involved: ["玩家", "林砚"],
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    consumed_spark_ids: [],
    expired_spark_ids: ["SP_CRYPT_L1"],
    next_stage_mode: "play_picks",
    d0_pick_ids: [],
    intensity: "calm",
    tension_mood: "neutral",
    scene_shifted: false,
    wake_brain: "no",
  };
  const r12 = applySyncResult(s0, syncF12, 12, 0, 5, { playerName: "玩家" });
  const s12 = r12.state;

  // 1) Tombstone retained, SP_CRYPT_L2 stays strictly blocked
  const l1After12 = s12.macro.sparks.find((sp) => sp.id === "SP_CRYPT_L1");
  const l2After12 = s12.macro.sparks.find((sp) => sp.id === "SP_CRYPT_L2");
  assert.ok(l1After12, "Referenced expired SP_CRYPT_L1 tombstone must be retained");
  assert.equal(l1After12?.status, "expired");
  assert.ok(l2After12);
  assert.equal(
    isSparkPrerequisiteMet(l2After12!, s12.macro.sparks),
    false,
    "SP_CRYPT_L2 MUST NOT unlock when its explicit prerequisite SP_CRYPT_L1 expired"
  );
  assert.deepEqual(
    filterEligibleSparksByPrerequisites(s12.macro.sparks).map((sp) => sp.id),
    [],
    "No eligible spark should remain after L1 expires"
  );
  assert.deepEqual(
    s12.micro.unreviewedUnlockedSparkIds,
    [],
    "Blocked SP_CRYPT_L2 must never enter unreviewedUnlockedSparkIds"
  );
  assert.equal(s12.micro.nextD0Action, "keep_blank");
  assert.deepEqual(s12.micro.nextD0PickIds, []);

  const compass12 = compileAdvisoryCompass(s12);
  assert.ok(
    !compass12.d0Text.includes("暗门缓缓滑开") && !compass12.d0Text.includes("青铜印嵌入"),
    "F12 @D0 must NOT inject SP_CRYPT_L2"
  );

  // evaluateBrainWakeup sees 0 usable sparks and cleanly requests Brain wakeup
  const apiSettings = { ...createDefaultApiSettings(), brainTriggerMode: "auto" as const, brainCooldownTurns: 2 };
  const wake12 = evaluateBrainWakeup(s12, apiSettings, 12, false);
  assert.equal(wake12.shouldWake, true, "0 usable sparks should trigger Brain wakeup instead of false fallback");

  // F14: Even before Brain replans, another Sync round runs with play_picks + empty d0_pick_ids
  const syncF14: SyncCheckResult = {
    fact_line: "玩家在石阶转角清点照明油与绳索，确认补给充足。",
    fact_involved: ["玩家", "林砚"],
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    next_stage_mode: "play_picks",
    d0_pick_ids: [],
    intensity: "calm",
    tension_mood: "aftermath",
    scene_shifted: false,
    wake_brain: "no",
  };
  const r14 = applySyncResult(s12, syncF14, 14, 0, 5, { playerName: "玩家" });
  const s14 = r14.state;

  const l2After14 = s14.macro.sparks.find((sp) => sp.id === "SP_CRYPT_L2");
  assert.ok(l2After14);
  assert.equal(
    isSparkPrerequisiteMet(l2After14!, s14.macro.sparks),
    false,
    "At F14, SP_CRYPT_L2 MUST still remain prerequisite-blocked"
  );
  assert.equal(s14.micro.nextD0Action, "keep_blank", "Empty picks at F14 must NOT fallback to blocked SP_CRYPT_L2");
  assert.deepEqual(s14.micro.nextD0PickIds, []);

  const compass14 = compileAdvisoryCompass(s14);
  assert.ok(
    !compass14.d0Text.includes("暗门缓缓滑开") && !compass14.d0Text.includes("青铜印嵌入"),
    "F14 @D0 must NEVER render SP_CRYPT_L2 when SP_CRYPT_L1 expired"
  );

  // Sync prompt at F14 also excludes SP_CRYPT_L2 from candidate pool
  const syncPrompt14 = buildSyncPrompt(
    makeMinimalCtx(14, "我先清点油灯和绳索。", "石阶上的风声很轻，油灯芯还剩大半。"),
    s14
  );
  assert.ok(
    !syncPrompt14.userPrompt.includes("SP_CRYPT_L2"),
    "Sync candidate pool must not offer prerequisite-blocked SP_CRYPT_L2"
  );
});

test("Case 1 (normal consumed unlock): consumed L1 unlocks L2 cleanly, holds unreviewed guard on F12, and allows legal F14 delivery", () => {
  const s0 = makeCryptState();

  // F12: Player takes the bronze seal -> SP_CRYPT_L1 consumed
  const syncF12: SyncCheckResult = {
    fact_line: "玩家从东侧石台取下了青铜印，收进怀中。",
    fact_involved: ["玩家", "林砚"],
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    consumed_spark_ids: ["SP_CRYPT_L1"],
    expired_spark_ids: [],
    next_stage_mode: "play_picks",
    d0_pick_ids: [],
    intensity: "friction",
    tension_mood: "conflict",
    scene_shifted: false,
    wake_brain: "no",
  };
  const s12 = applySyncResult(s0, syncF12, 12, 0, 5, { playerName: "玩家" }).state;
  const l2After12 = s12.macro.sparks.find((sp) => sp.id === "SP_CRYPT_L2")!;
  assert.equal(isSparkPrerequisiteMet(l2After12, s12.macro.sparks), true, "Consumed L1 must unlock L2");
  assert.deepEqual(
    s12.micro.unreviewedUnlockedSparkIds,
    ["SP_CRYPT_L2"],
    "Newly unlocked L2 must be held in unreviewedUnlockedSparkIds on the unlocking turn"
  );
  assert.deepEqual(s12.micro.nextD0PickIds, [], "F12 must not blindly auto-pick unreviewed L2");

  // F14: Sync now sees SP_CRYPT_L2 in prompt and legally selects it
  const syncPrompt14 = buildSyncPrompt(
    makeMinimalCtx(14, "我握着青铜印走回石门前。", "石门正中那道方形凹槽在火光下清晰可见。"),
    s12
  );
  assert.ok(syncPrompt14.userPrompt.includes("SP_CRYPT_L2"), "Sync must see legally unlocked SP_CRYPT_L2 on F14");

  const syncF14: SyncCheckResult = {
    fact_line: "玩家带着青铜印回到石门前，端详着门上凹槽。",
    fact_involved: ["玩家", "林砚"],
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_CRYPT_L2"],
    intensity: "friction",
    tension_mood: "conflict",
    scene_shifted: false,
    wake_brain: "no",
  };
  const s14 = applySyncResult(s12, syncF14, 14, 0, 5, { playerName: "玩家" }).state;
  assert.equal(s14.micro.nextD0Action, "pick");
  assert.deepEqual(s14.micro.nextD0PickIds, ["SP_CRYPT_L2"]);

  const compass14 = compileAdvisoryCompass(s14);
  assert.ok(
    compass14.d0Text.includes("暗门缓缓滑开"),
    "Legally unlocked and Sync-selected SP_CRYPT_L2 must render into @D0 on F14"
  );
});

test("Case 3 (slot-cap eviction): evicting an unconsumed prerequisite beyond MAX_AVAILABLE_PLOT_SPARKS keeps an expired tombstone and blocks dependent", () => {
  const s = createDefaultState("slot_cap_prereq");
  const extraAvailable: SparkItem[] = Array.from({ length: 5 }, (_, i) => ({
    id: `SP_FILL_${i + 1}`,
    sourceType: "thread",
    sourceId: `填充线_${i + 1}`,
    urgency: "ready",
    onstage_spark: `填充切口 ${i + 1}`,
    trigger_hint: "任意时机",
    status: "available",
    shownCount: 0,
    createdFloor: 20 + i,
  }));
  s.macro.sparks = [
    ...extraAvailable,
    {
      id: "SP_DEP",
      sourceType: "thread",
      sourceId: "依赖切口",
      urgency: "ready",
      onstage_spark: "依赖 SP_REQ 完成后才能触发的后续切口。",
      trigger_hint: "前置完成后",
      requiresSparkIds: ["SP_REQ"],
      status: "available",
      shownCount: 0,
      createdFloor: 30,
    },
    {
      // 7th available plot spark with lowest urgency + oldest floor -> evicted by MAX_AVAILABLE_PLOT_SPARKS=6
      id: "SP_REQ",
      sourceType: "thread",
      sourceId: "被挤出前置",
      urgency: "casual",
      onstage_spark: "原本的前置切口。",
      trigger_hint: "前置时机",
      status: "available",
      shownCount: 1,
      inProgress: true,
      inProgressFloor: 18,
      inProgressSummary: "进行中",
      createdFloor: 10,
    },
  ];

  const capped = enforceSlotCaps(s.macro);
  const availPlots = capped.sparks.filter((sp) => sp.status === "available" && sp.sourceType !== "trace");
  assert.equal(availPlots.length, 6, "Available plot sparks must still respect MAX_AVAILABLE_PLOT_SPARKS=6");
  const reqTombstone = capped.sparks.find((sp) => sp.id === "SP_REQ");
  assert.ok(reqTombstone, "Evicted referenced prerequisite must be retained as tombstone");
  assert.equal(reqTombstone?.status, "expired");
  assert.equal(reqTombstone?.inProgress, false);

  const dep = capped.sparks.find((sp) => sp.id === "SP_DEP")!;
  assert.equal(
    isSparkPrerequisiteMet(dep, capped.sparks),
    false,
    "Slot-cap eviction of SP_REQ must NOT falsely unlock SP_DEP"
  );
});

test("Case 4 (consumedRecent > 6 cap): referenced early consumed spark is preserved and never deadlocks dependent spark", () => {
  const s = createDefaultState("consumed_cap_prereq");
  const consumedCards: SparkItem[] = Array.from({ length: 8 }, (_, i) => ({
    id: `SP_DONE_${i + 1}`,
    sourceType: "thread",
    sourceId: `完成_${i + 1}`,
    urgency: "ready",
    onstage_spark: `已完成切口 ${i + 1}`,
    trigger_hint: "已完成",
    status: "consumed",
    shownCount: 1,
    createdFloor: 2 + i * 2,
  }));
  s.macro.sparks = [
    ...consumedCards,
    {
      id: "SP_LATE_DEP",
      sourceType: "thread",
      sourceId: "远期后续",
      urgency: "ready",
      onstage_spark: "引用最早核销切口 SP_DONE_1 的后续。",
      trigger_hint: "随时",
      requiresSparkIds: ["SP_DONE_1"],
      status: "available",
      shownCount: 0,
      createdFloor: 30,
    },
  ];

  const capped = enforceSlotCaps(s.macro);
  const earlyDone = capped.sparks.find((sp) => sp.id === "SP_DONE_1");
  assert.ok(earlyDone, "Referenced early consumed spark beyond 6-card cap should be preserved");
  assert.equal(earlyDone?.status, "consumed");
  const lateDep = capped.sparks.find((sp) => sp.id === "SP_LATE_DEP")!;
  assert.equal(isSparkPrerequisiteMet(lateDep, capped.sparks), true);
});

test("Case 5 (cross-box mergeBrainPayload): preserves cross-box expired/consumed refs and garbage-collects unreferenced tombstones", () => {
  const s = createDefaultState("cross_box_prereq");
  s.macro.initialized = true;
  s.macro.lastBrainFloor = 10;
  s.macro.sparks = [
    {
      id: "SP_OLD_EXPIRED",
      sourceType: "thread",
      sourceId: "旧过窗前置",
      urgency: "ready",
      onstage_spark: "旧过窗前提",
      trigger_hint: "旧时机",
      status: "expired",
      shownCount: 1,
      createdFloor: 10,
    },
    {
      id: "SP_OLD_UNREF_EXPIRED",
      sourceType: "thread",
      sourceId: "无人引用的旧过窗",
      urgency: "ready",
      onstage_spark: "应该被垃圾回收",
      trigger_hint: "旧时机",
      status: "expired",
      shownCount: 1,
      createdFloor: 8,
    },
    {
      id: "SP_ANCIENT_CONSUMED",
      sourceType: "thread",
      sourceId: "很早核销的前置",
      urgency: "ready",
      onstage_spark: "早已完成",
      trigger_hint: "旧时机",
      status: "consumed",
      shownCount: 1,
      createdFloor: 2,
    },
  ];

  const payload: Parameters<typeof mergeBrainPayload>[1] = {
    sparks: [
      {
        id: "SP_NEW_NEEDS_EXPIRED",
        sourceType: "thread",
        sourceId: "跨盒引用旧过窗",
        urgency: "ready",
        onstage_spark: "不应因跨盒而误解锁。",
        trigger_hint: "前提满足后",
        requires_spark_ids: ["SP_OLD_EXPIRED"],
      },
      {
        id: "SP_NEW_NEEDS_CONSUMED",
        sourceType: "thread",
        sourceId: "跨盒引用远期已核销",
        urgency: "ready",
        onstage_spark: "应正常保持解锁。",
        trigger_hint: "随时",
        requires_spark_ids: ["SP_ANCIENT_CONSUMED"],
      },
    ],
  };

  const mergeRes = mergeBrainPayload(s, payload, 40, false);
  assert.equal(mergeRes.accepted, true);
  const merged = mergeRes.state;
  assert.equal(
    merged.macro.sparks.some((sp) => sp.id === "SP_OLD_UNREF_EXPIRED"),
    false,
    "Unreferenced old expired tombstones must be garbage-collected on Brain replan"
  );
  const needsExpired = merged.macro.sparks.find((sp) => sp.id === "SP_NEW_NEEDS_EXPIRED")!;
  const needsConsumed = merged.macro.sparks.find((sp) => sp.id === "SP_NEW_NEEDS_CONSUMED")!;
  assert.equal(
    isSparkPrerequisiteMet(needsExpired, merged.macro.sparks),
    false,
    "Cross-box reference to previous expired spark must remain blocked"
  );
  assert.equal(
    isSparkPrerequisiteMet(needsConsumed, merged.macro.sparks),
    true,
    "Cross-box reference to previous consumed spark (>24 floors old) must stay unlocked"
  );
});

test("Case 6 (legacy save compatibility): missing prerequisite ID from pre-upgrade save does not deadlock", () => {
  const legacySparks: SparkItem[] = [
    {
      id: "SP_LEGACY_L2",
      sourceType: "thread",
      sourceId: "旧档后续",
      urgency: "ready",
      onstage_spark: "旧档中前置已早早被历史裁剪的后续切口。",
      trigger_hint: "随时",
      requiresSparkIds: ["SP_ALREADY_PRUNED_IN_V531"],
      status: "available",
      shownCount: 0,
      createdFloor: 12,
    },
  ];
  assert.equal(
    isSparkPrerequisiteMet(legacySparks[0], legacySparks),
    true,
    "Missing prerequisite ID in legacy save must not deadlock"
  );
});

test("Case 7 (multi-prereq [A,B], cascading L1->L2->L3, and self-reference guard)", () => {
  const s = createDefaultState("multi_and_cascade");
  s.macro.sparks = [
    {
      id: "SP_A",
      sourceType: "thread",
      sourceId: "条件A",
      urgency: "ready",
      onstage_spark: "条件A",
      trigger_hint: "A",
      status: "consumed",
      shownCount: 1,
      createdFloor: 4,
    },
    {
      id: "SP_B",
      sourceType: "thread",
      sourceId: "条件B",
      urgency: "ready",
      onstage_spark: "条件B",
      trigger_hint: "B",
      status: "expired",
      shownCount: 1,
      createdFloor: 4,
    },
    {
      id: "SP_AB",
      sourceType: "thread",
      sourceId: "双前置目标",
      urgency: "ready",
      onstage_spark: "必须 A 与 B 都核销才能解锁。",
      trigger_hint: "AB之后",
      requiresSparkIds: ["SP_A", "SP_B"],
      status: "available",
      shownCount: 0,
      createdFloor: 6,
    },
    {
      id: "SP_C1",
      sourceType: "thread",
      sourceId: "级联L1",
      urgency: "ready",
      onstage_spark: "级联L1",
      trigger_hint: "C1",
      funnelLayer: "L1",
      focusTag: "级联线",
      status: "expired",
      shownCount: 1,
      createdFloor: 6,
    },
    {
      id: "SP_C2",
      sourceType: "thread",
      sourceId: "级联L2",
      urgency: "ready",
      onstage_spark: "级联L2",
      trigger_hint: "C2",
      funnelLayer: "L2",
      focusTag: "级联线",
      requiresSparkIds: ["SP_C1"],
      status: "available",
      shownCount: 0,
      createdFloor: 6,
    },
    {
      id: "SP_C3",
      sourceType: "thread",
      sourceId: "级联L3",
      urgency: "ready",
      onstage_spark: "级联L3",
      trigger_hint: "C3",
      funnelLayer: "L3",
      focusTag: "级联线",
      requiresSparkIds: ["SP_C2"],
      status: "available",
      shownCount: 0,
      createdFloor: 6,
    },
    {
      id: "SP_SELF",
      sourceType: "thread",
      sourceId: "畸形自引用",
      urgency: "ready",
      onstage_spark: "自引用容错测试",
      trigger_hint: "随时",
      requiresSparkIds: ["SP_SELF"],
      status: "available",
      shownCount: 0,
      createdFloor: 6,
    },
  ];

  const capped = enforceSlotCaps(s.macro);
  assert.equal(
    isSparkPrerequisiteMet(capped.sparks.find((x) => x.id === "SP_AB")!, capped.sparks),
    false,
    "Multi-prereq [A=consumed, B=expired] must stay blocked"
  );
  assert.equal(
    isSparkPrerequisiteMet(capped.sparks.find((x) => x.id === "SP_C2")!, capped.sparks),
    false,
    "Cascading L2 must stay blocked when L1 expired"
  );
  assert.equal(
    isSparkPrerequisiteMet(capped.sparks.find((x) => x.id === "SP_C3")!, capped.sparks),
    false,
    "Cascading L3 must stay blocked when L2 is blocked/unconsumed"
  );
  assert.equal(
    isSparkPrerequisiteMet(capped.sparks.find((x) => x.id === "SP_SELF")!, capped.sparks),
    true,
    "Self-reference must be safely ignored rather than deadlocking"
  );
});

test("Case 8 (rollback / Swipe / branch isolation): rollbackToFloor restores pre-expiry available state and drops expired tombstone", () => {
  const s10 = saveFloorCheckpoint(makeCryptState(), 10, 0);
  const syncF12: SyncCheckResult = {
    fact_line: "玩家未进入东室，直接折返。",
    fact_involved: ["玩家"],
    consumed_spark_ids: [],
    expired_spark_ids: ["SP_CRYPT_L1"],
    next_stage_mode: "play_picks",
    d0_pick_ids: [],
    intensity: "calm",
    scene_shifted: false,
    wake_brain: "no",
  };
  const s12 = applySyncResult(s10, syncF12, 12, 0, 5, { playerName: "玩家" }).state;
  assert.equal(s12.macro.sparks.find((sp) => sp.id === "SP_CRYPT_L1")?.status, "expired");

  const rollRes = rollbackToFloor(s12, 10, 0);
  assert.equal(rollRes.rolledBack, true);
  const rolled = rollRes.state;
  const restoredL1 = rolled.macro.sparks.find((sp) => sp.id === "SP_CRYPT_L1");
  assert.ok(restoredL1);
  assert.equal(restoredL1?.status, "available", "Rollback must restore L1 back to available");
  assert.equal(
    isSparkPrerequisiteMet(rolled.macro.sparks.find((sp) => sp.id === "SP_CRYPT_L2")!, rolled.macro.sparks),
    false,
    "L2 remains cleanly gated by available L1 after rollback"
  );
});

test("Case 9 (manual pick vs auto-pick permissions): blocked card is rejected by Sync/auto-pick yet still allows explicit manual pick override", () => {
  const s0 = makeCryptState();
  // Expire L1 at F12
  const s12 = applySyncResult(
    s0,
    {
      fact_line: "玩家绕开东室直接上楼。",
      fact_involved: ["玩家"],
      consumed_spark_ids: [],
      expired_spark_ids: ["SP_CRYPT_L1"],
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_CRYPT_L2"], // even if Sync hallucinated picking SP_CRYPT_L2
      intensity: "calm",
      scene_shifted: false,
      wake_brain: "no",
    },
    12,
    0,
    5,
    { playerName: "玩家" }
  ).state;

  // Auto/Sync path strictly rejects blocked SP_CRYPT_L2
  assert.deepEqual(s12.micro.nextD0PickIds, [], "Sync pick of prerequisite-blocked L2 must be rejected");
  const autoCompass = compileAdvisoryCompass({
    ...s12,
    micro: { ...s12.micro, nextD0Action: "auto", nextD0PickIds: [], nextD0Reason: "" },
  });
  assert.ok(!autoCompass.d0Text.includes("暗门缓缓滑开"), "Auto mode must never inject blocked L2");

  // Explicit user manual override (`nextD0Reason` includes "手动") still works
  const manualCompass = compileAdvisoryCompass({
    ...s12,
    micro: {
      ...s12.micro,
      nextD0Action: "pick",
      nextD0PickId: "SP_CRYPT_L2",
      nextD0PickIds: ["SP_CRYPT_L2"],
      nextD0Reason: "玩家手动预推",
    },
  });
  assert.ok(
    manualCompass.d0Text.includes("暗门缓缓滑开"),
    "Explicit player manual pick must still be able to override prerequisite gate"
  );
});
