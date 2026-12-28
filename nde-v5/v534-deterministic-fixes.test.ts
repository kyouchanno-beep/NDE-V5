import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { compileAdvisoryCompass, getKeepBlankState, selectDefaultFirstTurnSparks } from "./firewall";
import {
  applySyncResult,
  clonePlain,
  computeDirectivesSig,
  createDefaultApiSettings,
  createDefaultState,
  evaluateBrainWakeup,
} from "./state";
import type { HardLedgerRecord, NdeV5State, SparkItem, SyncCheckResult } from "./types";
import { BATCH0_USES_ARCHIVE } from "../eval/batch0-datasets";
import { loadR04Exp1Record, R04_EXP1_JSON_REL_PATH, replayExp1ChainOffline } from "../eval/r04-exp1-study";
import { getPhase2Exp1Chains, type Phase2Exp1ChainSpec } from "../eval/phase2-exp1-exp2";

function makeSpark(overrides: Partial<SparkItem> & { id: string }): SparkItem {
  return {
    sourceType: "thread",
    sourceId: overrides.id,
    urgency: "ready",
    onstage_spark: `切口内容 ${overrides.id}`,
    trigger_hint: "场内交谈时",
    status: "available",
    shownCount: 0,
    createdFloor: 10,
    ...overrides,
  };
}

function makeActiveLedger(overrides: Partial<HardLedgerRecord> = {}): HardLedgerRecord {
  return {
    id: "HL_1",
    title: "保函与放行期限底账（幕后标题）",
    parties: ["玩家", "陈伯言"],
    coreInterests: ["争取六小时审核空窗"],
    redLines: ["拒绝未核验直接签字"],
    chipsAndLeverage: ["港务复核单"],
    exchangeTerms: ["补充单据后可延后截单"],
    invalidationTriggers: ["玩家离场放弃交涉"],
    onstageBoundary: "陈伯言暂给六小时空窗，但仍要求补齐港口复核原件后才松口签字。",
    status: "active",
    createdFloor: 10,
    lastUpdatedFloor: 12,
    staleBoxes: 0,
    ...overrides,
  };
}

function makeBaseState(sparks: SparkItem[], hardLedgers: HardLedgerRecord[] = []): NdeV5State {
  const st = createDefaultState("v534_wp_a_test");
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 10;
  st.macro.onstageDirection = "会议室气氛胶着，桌面摊着待核单据。";
  st.macro.arcWave.nonSpoilerGuard =
    "双方共事三年虽有分歧，但仍守住就事论事与体面分寸，不轻易翻脸。";
  st.macro.sparks = sparks;
  st.macro.hardLedgers = hardLedgers;
  st.micro.turnsSinceBrain = 1;
  return st;
}

function makeSafeExitExample(spec: Phase2Exp1ChainSpec) {
  const syncs: SyncCheckResult[] = [
    {
      fact_line: "周叙与老梁继续核对排期，茶室的谈话机会已过。",
      intensity: "calm",
      consumed_spark_ids: [],
      expired_spark_ids: ["SP_102_1", "SP_102_2", "SP_102_4"],
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
    },
    {
      fact_line: "老梁给出六小时空窗。",
      intensity: "calm",
      consumed_spark_ids: [],
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_102_6"],
      d0_pressure: "assertive",
      a02_updates: [{
        id: "HL_DOCK_TALK",
        outcome: "gray_success",
        onstage_present: true,
        backstage_verdict: "仅确认可用时段。",
        onstage_boundary: "实测可用六小时空窗。",
      }],
    },
  ];
  return {
    turns: spec.turns.map((turn, i) => ({
      ...turn, status: "ok" as const, segment: "synthetic" as const, parsedSync: syncs[i],
    })),
  };
}

const hasR5Archive = BATCH0_USES_ARCHIVE && existsSync(R04_EXP1_JSON_REL_PATH);

test(`WP-A-1 (${hasR5Archive ? "R04 SYNC-R5 real JSON" : "synthetic safe exits"} counterfactual replay, 0 HTTP): no safe-exit hijack, no false staleOnstageDirection, no cooldown-pierce panic, and post-cooldown wakes cleanly`, () => {
  const spec = getPhase2Exp1Chains().find((c) => c.chainId === "SYNC-R5")!;
  assert.ok(spec);
  const runChain = hasR5Archive
    ? loadR04Exp1Record().chains.find((c) => c.chainId === "SYNC-R5")
    : makeSafeExitExample(spec);
  assert.ok(runChain);

  const replayed = replayExp1ChainOffline({ spec, runChain });
  const t1 = replayed[0];
  const t2 = replayed[1];

  // T1: Only safe-exit cards remain inside cooldown; Sync asked replan_now + []
  assert.equal(t1.nextD0Action, "keep_blank", "T1 must NOT auto-pick safe-exit SP_102_5");
  assert.deepEqual(t1.nextD0PickIds, [], "T1 must keep pick list empty");
  assert.equal(
    t1.staleBoxPendingReplan,
    false,
    "T1 must NOT falsely poison staleOnstageDirection=true when scene did not shift"
  );
  assert.equal(t1.lastPartnerWakeDecision, "soft", "T1 records deferred soft replan");
  assert.equal(
    t1.wakeup.shouldWake,
    false,
    "T1 must NOT pierce cooldown while safe-exit reserve remains held"
  );
  assert.equal(t1.d0StageMode, "replan_keep_blank");
  assert.deepEqual(t1.d0SelectedSparkIds, []);
  assert.ok(
    t1.d0Text.includes("局内行为边界"),
    "T1 @D0 must preserve valid onstage A02 boundary when staleOnstageDirection stays false"
  );

  // T2: Sync explicitly picks safe-exit SP_102_6 -> allowed, but auto-pressure is strictly capped to subtle
  assert.equal(t2.nextD0Action, "pick");
  assert.deepEqual(t2.nextD0PickIds, ["SP_102_6"]);
  assert.equal(
    t2.d0EffectivePressure,
    "subtle",
    "Explicit safe-exit pick must NEVER receive auto guided/assertive push"
  );
  assert.ok(t2.d0Text.includes("六小时空窗"), "T2 @D0 preserves updated A02 six-hour window");

  // Counterfactual: T2 forced to replan_now OR play_picks + [] still never forces SP_102_5 or poisons stale
  for (const mode of ["replan_now", "play_picks"] as const) {
    const cf = replayExp1ChainOffline({
      spec,
      runChain,
      mutateTurn: (turnIndex, _st, sync) => {
        if (turnIndex === 2) {
          sync.next_stage_mode = mode;
          sync.d0_pick_ids = [];
        }
      },
    });
    const cfT2 = cf[1];
    assert.equal(cfT2.nextD0Action, "keep_blank", `CF ${mode} must not stuff SP_102_5`);
    assert.deepEqual(cfT2.nextD0PickIds, []);
    assert.equal(cfT2.staleBoxPendingReplan, false, `CF ${mode} must not falsely flip stale`);
    assert.equal(cfT2.wakeup.shouldWake, false, `CF ${mode} must respect cooldown`);
    assert.ok(cfT2.d0Text.includes("六小时空窗"), `CF ${mode} preserves onstage A02`);
  }

  // Counterfactual: Once cooldown elapses (turnsSinceBrain >= 5), safe-exit cards NEVER block Brain restock
  const postCooldownState = clonePlain(t1.stateAfter);
  postCooldownState.micro.turnsSinceBrain = spec.effectiveOptions.brainCooldownTurns;
  const apiSettings = {
    ...createDefaultApiSettings(),
    brainTriggerMode: "auto" as const,
    brainCooldownTurns: spec.effectiveOptions.brainCooldownTurns,
  };
  const postWake = evaluateBrainWakeup(postCooldownState, apiSettings, t1.floor + 4, false);
  assert.equal(postWake.shouldWake, true, "Post-cooldown must wake Brain even with safe exits present");
  assert.equal(postWake.kind, "brain_tick");

  // Even on T2 where Sync explicitly picked SP_102_6 (`lastPartnerWakeDecision === "no"`), post-cooldown
  // low-ammo check counts ordinary sparks only so safe-exit cards NEVER block restock
  const postCooldownT2 = clonePlain(t2.stateAfter);
  postCooldownT2.micro.turnsSinceBrain = spec.effectiveOptions.brainCooldownTurns;
  const postWakeAmmo = evaluateBrainWakeup(postCooldownT2, apiSettings, t2.floor + 4, false);
  assert.equal(
    postWakeAmmo.shouldWake,
    true,
    "Safe-exit cards must never mask 0 ordinary sparks to block post-cooldown restock"
  );
});

test("WP-A-2 (Safe-exit decoupling & edge scenarios): Turn-0 protection, genuine empty box, explicit withdrawal, manual overrides, and low ordinary ammo", () => {
  // 1) Turn-0 default selection skips safe-exit cards even if urgency=ready, keeps max-1 ordinary spark
  const turn0OnlyExit = makeBaseState([
    makeSpark({ id: "SP_EXIT_1", isSafeExit: true, urgency: "ready" }),
  ]);
  turn0OnlyExit.micro.turnsSinceBrain = 0;
  assert.deepEqual(selectDefaultFirstTurnSparks(turn0OnlyExit), []);

  const turn0Mixed = makeBaseState([
    makeSpark({ id: "SP_EXIT_TOP", isSafeExit: true, urgency: "ready" }),
    makeSpark({ id: "SP_NORM_1", urgency: "brewing" }),
    makeSpark({ id: "SP_NORM_2", urgency: "casual" }),
  ]);
  turn0Mixed.micro.turnsSinceBrain = 0;
  assert.deepEqual(
    selectDefaultFirstTurnSparks(turn0Mixed).map((s) => s.id),
    ["SP_NORM_1"],
    "Turn-0 default must skip safe-exit and keep max-1 ordinary spark"
  );

  // 2) Genuine empty box (0 ordinary, 0 safe-exit, 0 unreviewed) wakes Brain immediately inside cooldown
  const emptyBox = makeBaseState([
    makeSpark({ id: "SP_DONE", status: "consumed" }),
  ]);
  emptyBox.micro.turnsSinceBrain = 1;
  const apiSettings = { ...createDefaultApiSettings(), brainTriggerMode: "auto" as const, brainCooldownTurns: 5 };
  const emptyWake = evaluateBrainWakeup(emptyBox, apiSettings, 12, false);
  assert.equal(emptyWake.shouldWake, true, "Genuine empty box must pierce cooldown at turnsSinceBrain >= 1");

  // 3) Sync explicit safe-exit pick on player withdrawal: allowed, auto pressure capped to subtle
  const withdrawState = makeBaseState([
    makeSpark({ id: "SP_EXIT_W", isSafeExit: true, urgency: "ready", onstage_spark: "对方点头示意可以改日再谈。" }),
  ]);
  const withdrawSync: SyncCheckResult = {
    fact_line: "玩家收起文件夹准备先离开会议室缓一口气。",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    intensity: "calm",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_EXIT_W"],
    d0_pressure: "assertive",
    player_stance: "withdrawing",
  };
  const afterWithdraw = applySyncResult(withdrawState, withdrawSync, 12, 0, 5, {
    d0PressureMode: "auto",
  }).state;
  assert.equal(afterWithdraw.micro.nextD0Action, "pick");
  assert.deepEqual(afterWithdraw.micro.nextD0PickIds, ["SP_EXIT_W"]);
  assert.equal(afterWithdraw.micro.lastD0Pressure, "subtle");
  const d0WithdrawAuto = compileAdvisoryCompass(afterWithdraw, { d0PressureMode: "auto" });
  assert.equal(d0WithdrawAuto.effectivePressure, "subtle");
  assert.deepEqual(d0WithdrawAuto.selectedSparkIds, ["SP_EXIT_W"]);

  // Manual pressure override & manual safe-exit pick are still respected!
  const d0WithdrawManualPressure = compileAdvisoryCompass(afterWithdraw, { d0PressureMode: "guided" });
  assert.equal(d0WithdrawManualPressure.effectivePressure, "guided");

  const manualSafeExitState = clonePlain(withdrawState);
  manualSafeExitState.micro.nextD0Action = "pick";
  manualSafeExitState.micro.nextD0PickIds = ["SP_EXIT_W"];
  manualSafeExitState.micro.nextD0PickId = "SP_EXIT_W";
  manualSafeExitState.micro.nextD0Reason = "玩家手动下轮预推";
  manualSafeExitState.micro.lastD0Pressure = "guided";
  const d0ManualSafe = compileAdvisoryCompass(manualSafeExitState, { d0PressureMode: "auto" });
  assert.equal(d0ManualSafe.effectivePressure, "guided", "Manual safe-exit pick must keep user control");

  // 4) replan_now with safe-exit in d0_pick_ids MUST NOT downgrade replan_now to play_picks
  const replanWithExitSync: SyncCheckResult = {
    fact_line: "双方围绕原条款继续深挖。",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    intensity: "friction",
    scene_shifted: false,
    next_stage_mode: "replan_now",
    d0_pick_ids: ["SP_EXIT_W"],
  };
  const afterReplanWithExit = applySyncResult(withdrawState, replanWithExitSync, 12, 0, 5).state;
  assert.equal(afterReplanWithExit.micro.nextD0Action, "keep_blank");
  assert.deepEqual(afterReplanWithExit.micro.nextD0PickIds, []);
  assert.equal(afterReplanWithExit.micro.staleOnstageDirection, false);

  // 5) Post-cooldown: 1 ordinary + 2 safe-exits -> wakes cleanly (safe exits don't inflate ordinary ammo)
  const oneOrdTwoExit = makeBaseState([
    makeSpark({ id: "SP_ORD_1", isSafeExit: false }),
    makeSpark({ id: "SP_EX_1", isSafeExit: true }),
    makeSpark({ id: "SP_EX_2", isSafeExit: true }),
  ]);
  oneOrdTwoExit.micro.turnsSinceBrain = 5;
  assert.equal(
    evaluateBrainWakeup(oneOrdTwoExit, apiSettings, 18, false).shouldWake,
    true,
    "1 ordinary + 2 safe-exit after cooldown should still trigger low-ammo restock"
  );
});

test("WP-A-3 (Empty-pick diagnostics & zero-card consistency): lossless mixed reasons, never misreads play_picks+[], preserves unreviewed/trace/stale/manual/directive/Directed invariants", () => {
  const ledger = makeActiveLedger();

  // 1) Mixed causes in a single turn: invalid ID + consumed ID + prereq blocked + newly unlocked unreviewed + cooled trace
  const mixedState = makeBaseState(
    [
      makeSpark({ id: "SP_L1", status: "available" }),
      makeSpark({ id: "SP_L2", status: "available", requiresSparkIds: ["SP_L1"] }),
      makeSpark({ id: "SP_EXPIRED_PRE", status: "expired" }),
      makeSpark({ id: "SP_BLOCKED", status: "available", requiresSparkIds: ["SP_EXPIRED_PRE"] }),
      makeSpark({ id: "SP_DONE", status: "consumed" }),
      makeSpark({
        id: "TR_COOL",
        sourceType: "trace",
        status: "available",
        shownCount: 2,
      }),
      makeSpark({ id: "SP_EXIT", isSafeExit: true, status: "available" }),
    ],
    [ledger]
  );

  const mixedSync: SyncCheckResult = {
    fact_line: "玩家刚完成第一阶段检验，继续追问细节。",
    consumed_spark_ids: ["SP_L1"],
    expired_spark_ids: [],
    intensity: "friction",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_GHOST", "SP_DONE", "SP_BLOCKED", "SP_L2", "TR_COOL"],
  };
  const afterMixed = applySyncResult(mixedState, mixedSync, 14, 0, 5).state;
  const diags = afterMixed.micro.lastEmptyPickDiagnostics || [];
  assert.ok(diags.includes("invalid_or_unavailable_id:SP_GHOST"), "Must record unknown ID");
  assert.ok(diags.includes("invalid_or_unavailable_id:SP_DONE"), "Must record consumed/unavailable ID");
  assert.ok(diags.includes("prerequisite_blocked:SP_BLOCKED"), "Must record prerequisite-blocked ID");
  assert.ok(diags.includes("unreviewed_unlocked_filtered:SP_L2"), "Must record newly unlocked unreviewed ID");
  assert.ok(diags.includes("trace_cooldown_or_cap_filtered:TR_COOL"), "Must record cooled/capped trace ID");

  // Unreviewed L2 holds cleanly without poisoning staleOnstageDirection or misclassifying as climax_blank
  assert.equal(afterMixed.micro.nextD0Action, "keep_blank");
  assert.equal(afterMixed.micro.staleOnstageDirection, false);
  assert.deepEqual(afterMixed.micro.unreviewedUnlockedSparkIds, ["SP_L2"]);
  const d0Mixed = compileAdvisoryCompass(afterMixed, { d0RespectClimaxBlank: false });
  assert.equal(d0Mixed.stageMode, "unreviewed_hold_blank");
  assert.deepEqual(d0Mixed.selectedSparkIds, []);
  assert.ok(d0Mixed.d0Text.includes("局内行为边界"), "unreviewed_hold_blank must preserve onstage A02");
  assert.ok(d0Mixed.suppressionReasons.includes("unreviewed_hold_blank"));
  assert.ok(d0Mixed.suppressionReasons.includes("empty_pick:prerequisite_blocked:SP_BLOCKED"));
  assert.ok(d0Mixed.suppressionReasons.includes("empty_pick:unreviewed_unlocked_filtered:SP_L2"));
  assert.ok(d0Mixed.suppressionReasons.includes("empty_pick:trace_cooldown_or_cap_filtered:TR_COOL"));

  // 2) Stale-box filtered diagnostic
  const staleState = makeBaseState([makeSpark({ id: "SP_OLD_BOX" })], [ledger]);
  staleState.micro.staleOnstageDirection = true;
  const staleSync: SyncCheckResult = {
    fact_line: "场景已经切到楼下大厅。",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    intensity: "calm",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_OLD_BOX"],
  };
  const afterStale = applySyncResult(staleState, staleSync, 15, 0, 5).state;
  assert.deepEqual(afterStale.micro.lastEmptyPickDiagnostics, ["stale_box_filtered:SP_OLD_BOX"]);
  assert.equal(afterStale.micro.nextD0Action, "keep_blank");

  // 3) raw_empty & missing_pick_field NEVER interpreted as intentional active zero-card continuation
  const rawEmptyState = makeBaseState([makeSpark({ id: "SP_ONLY_EXIT", isSafeExit: true })], [ledger]);
  const missingFieldSync: SyncCheckResult = {
    fact_line: "双方继续围绕合同细则来回推敲。",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    intensity: "calm",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    // d0_pick_ids intentionally omitted
  };
  const afterMissing = applySyncResult(rawEmptyState, missingFieldSync, 16, 0, 5).state;
  assert.ok(afterMissing.micro.lastEmptyPickDiagnostics?.includes("raw_empty"));
  assert.ok(afterMissing.micro.lastEmptyPickDiagnostics?.includes("missing_pick_field"));
  assert.equal(
    afterMissing.micro.nextD0Action,
    "keep_blank",
    "play_picks + omitted/empty must NOT stay in pick mode as active zero-card continuation"
  );
  assert.equal(afterMissing.micro.lastPartnerWakeDecision, "soft");
  const d0Missing = compileAdvisoryCompass(afterMissing);
  assert.equal(d0Missing.stageMode, "replan_keep_blank");
  assert.ok(d0Missing.suppressionReasons.includes("empty_pick:raw_empty"));
  assert.ok(d0Missing.suppressionReasons.includes("empty_pick:missing_pick_field"));

  // 4) Zero-card path consistency: manual_keep_blank & directive_freeze_blank & climax_blank
  const manualBlankState = makeBaseState([makeSpark({ id: "SP_A" })], [ledger]);
  manualBlankState.micro.nextD0Action = "keep_blank";
  manualBlankState.micro.nextD0Reason = "玩家手动清空下轮预推";
  const d0ManualBlank = compileAdvisoryCompass(manualBlankState);
  assert.equal(d0ManualBlank.stageMode, "manual_keep_blank");
  assert.deepEqual(d0ManualBlank.selectedSparkIds, []);
  assert.ok(d0ManualBlank.suppressionReasons.includes("manual_keep_blank"));

  const freezeState = makeBaseState([makeSpark({ id: "SP_A" })], [ledger]);
  freezeState.macro.appliedDirectivesSig = computeDirectivesSig([]);
  freezeState.directives = [
    { id: "D1", text: "接下来转向地下档案室调查", enabled: true, createdAt: 1 },
  ];
  const d0Freeze = compileAdvisoryCompass(freezeState);
  assert.equal(d0Freeze.stageMode, "directive_freeze_blank");
  assert.deepEqual(d0Freeze.selectedSparkIds, []);
  assert.ok(d0Freeze.suppressionReasons.includes("directive_freeze_blank"));
  assert.ok(d0Freeze.injectedD0Summary.includes("新钉板暂缓旧切口"));

  // 5) Active Directed beat still takes precedence cleanly
  const directedState = makeBaseState([makeSpark({ id: "SP_A" })], [ledger]);
  directedState.macro.funnel = {
    mode: "directed",
    candidate: null,
    converged: null,
    recentClosedFocuses: [],
    directed: {
      id: "SEQ_1",
      title: "幕后序列名",
      status: "active",
      createdFloor: 10,
      activatedFloor: 10,
      lastUpdatedFloor: 10,
      deferCount: 0,
      currentBeatIndex: 0,
      beats: [
        {
          id: "B1",
          index: 0,
          goal: "核对港口原件印章",
          onstageCue: "陈伯言推过印章样本等你比对。",
          status: "active",
        },
      ],
    },
  };
  const d0Directed = compileAdvisoryCompass(directedState);
  assert.equal(d0Directed.stageMode, "directed_beat");
  assert.ok(d0Directed.d0Text.includes("核对港口原件印章"));
  assert.ok(d0Directed.d0Text.includes("局内行为边界"));
});

test("WP-A-4 (A02 applicability in decelerate & stale-content discipline): C-track restores valid onstage A02, respects onstageMuted & driftFloor, A/B tracks stay muted, nonSpoilerGuard intact", () => {
  const onstageLedger = makeActiveLedger({ id: "HL_ON", lastUpdatedFloor: 14, onstageMuted: false });
  const offstageMutedLedger = makeActiveLedger({
    id: "HL_MUTED",
    onstageBoundary: "已离场的周总要求明天再谈报价。",
    lastUpdatedFloor: 14,
    onstageMuted: true,
  });

  const baseDecel = makeBaseState([], [onstageLedger, offstageMutedLedger]);
  baseDecel.micro.nextD0Action = "decelerate";
  baseDecel.micro.nextNonEventAnchor = "桌面待审单据的纸角微微卷起";

  // 1) C-track (`tabletop_profile`) restores ONLY valid onstage A02, never offstage/muted ledgers
  baseDecel.micro.nextDecelerateLens = "tabletop_profile";
  const decelC = compileAdvisoryCompass(baseDecel);
  assert.equal(decelC.stageMode, "decelerate_c");
  assert.ok(decelC.d0Text.includes("局内行为边界"), "decelerate_c must render active onstage A02");
  assert.ok(decelC.d0Text.includes("六小时空窗"));
  assert.ok(!decelC.d0Text.includes("周总要求明天再谈报价"), "Muted offstage A02 must NEVER be assumed onstage");
  assert.ok(decelC.injectedD0Summary.includes("A02边界(1)"));
  assert.deepEqual(decelC.suppressionReasons, []);

  // 2) C-track respects staleOnstageDirection + topologyDriftFloor + lastUpdatedFloor
  const shiftedDecelC = clonePlain(baseDecel);
  shiftedDecelC.micro.staleOnstageDirection = true;
  shiftedDecelC.micro.topologyDriftFloor = 16; // > onstageLedger.lastUpdatedFloor (14)
  const decelCShifted = compileAdvisoryCompass(shiftedDecelC);
  assert.ok(
    !decelCShifted.d0Text.includes("六小时空窗"),
    "Pre-drift A02 must remain excluded in decelerate_c after scene shift"
  );
  // Long-term relationship nonSpoilerGuard is NEVER destructively wiped on an ordinary scene shift
  assert.ok(
    decelCShifted.d0Text.includes("双方共事三年虽有分歧"),
    "Ordinary scene shift must not wipe long-term nonSpoilerGuard"
  );

  // 3) A-track (`air_aftermath`) and B-track (`inward_trace`) keep A02 muted with transparent audit reason
  for (const lens of ["air_aftermath", "inward_trace"] as const) {
    const abState = clonePlain(baseDecel);
    abState.micro.nextDecelerateLens = lens;
    const decelAB = compileAdvisoryCompass(abState);
    assert.ok(!decelAB.d0Text.includes("局内行为边界"), `${lens} keeps A02 muted`);
    assert.ok(decelAB.suppressionReasons.includes("decelerate_a02_muted"));
  }

  // 4) Preempted decelerate preserves valid onstage A02 when player breaks out with explicit command
  const preempted = compileAdvisoryCompass(baseDecel, {
    latestUserInput: "[直接推进] 我把原件拍在桌上要求当场签字。",
  });
  assert.equal(preempted.stageMode, "decelerate_preempted");
  assert.ok(preempted.d0Text.includes("六小时空窗"), "Preempted decelerate retains valid onstage A02");
  assert.ok(preempted.injectedD0Summary.includes("A02边界(1)"));
});

test("WP-A-5 (Mixed Safe-Exit Pick at d0MaxPlotSparks=2): demotes auto-picked safe-exit card individually without weakening ordinary card or breaking manual overrides", () => {
  const base = createDefaultState("wp_a_mixed_safe_exit");
  base.macro.initialized = true;
  base.macro.lastBrainFloor = 10;
  base.micro.turnsSinceBrain = 1;
  base.macro.sparks = [
    makeSpark({
      id: "SP_ORD",
      onstage_spark: "柜台后的伙计压低声音提醒，方才有人打听过这批货的下落",
      trigger_hint: "继续问询线索时",
      urgency: "ready",
    }),
    makeSpark({
      id: "SP_SAFE",
      onstage_spark: "如果不想深究，可以先收起账单回厢房歇脚",
      trigger_hint: "玩家表露想暂缓时",
      urgency: "brewing",
      isSafeExit: true,
    }),
  ];

  // 1) Auto pressure = guided with mixed pick [SP_ORD, SP_SAFE] under d0MaxPlotSparks=2
  const mixedGuided = applySyncResult(
    base,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "双方刚查完头一页账目",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_ORD", "SP_SAFE"],
      d0_pressure: "guided",
      d0_pressure_reason: "线索刚露头适合顺势推进",
    },
    12,
    0,
    5,
    { d0PressureMode: "auto", d0MaxPlotSparks: 2 }
  ).state;

  assert.equal(mixedGuided.micro.lastD0Pressure, "guided", "Ordinary spark retains guided pressure");
  const d0Guided = compileAdvisoryCompass(mixedGuided, {
    d0PressureMode: "auto",
    d0MaxPlotSparks: 2,
  });
  assert.equal(d0Guided.effectivePressure, "guided");
  assert.deepEqual(d0Guided.selectedSparkIds, ["SP_ORD", "SP_SAFE"]);
  assert.ok(d0Guided.suppressionReasons.includes("safe_exit_mixed_pick_demoted"));
  assert.ok(
    d0Guided.d0Text.includes("[推荐落点 | 适用时机:继续问询线索时] 柜台后的伙计压低声音提醒"),
    "Ordinary spark keeps full guided recommendation tag"
  );
  assert.ok(
    d0Guided.d0Text.includes("[可选退路（轻托备选） | 适用时机:玩家表露想暂缓时] 如果不想深究"),
    "Safe-exit card in mixed auto pick must be demoted to optional fallback framing"
  );
  assert.ok(
    !d0Guided.d0Text.includes("[推荐落点 | 适用时机:玩家表露想暂缓时]"),
    "Safe-exit card must NEVER receive guided recommendation tag in auto mode"
  );

  // 2) Auto pressure = assertive with mixed pick [SP_ORD, SP_SAFE] under d0MaxPlotSparks=2
  const mixedAssertive = applySyncResult(
    base,
    {
      consumed_spark_ids: [],
      intensity: "friction",
      fact_line: "伙计话音未落门外已有脚步声逼近",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_ORD", "SP_SAFE"],
      d0_pressure: "assertive",
      d0_pressure_reason: "窗口收紧适合推进",
    },
    12,
    0,
    5,
    { d0PressureMode: "auto", d0MaxPlotSparks: 2 }
  ).state;
  const d0Assertive = compileAdvisoryCompass(mixedAssertive, {
    d0PressureMode: "auto",
    d0MaxPlotSparks: 2,
  });
  assert.equal(d0Assertive.effectivePressure, "assertive");
  assert.ok(d0Assertive.suppressionReasons.includes("safe_exit_mixed_pick_demoted"));
  assert.ok(d0Assertive.d0Text.includes("[核心推进 | 适用时机:继续问询线索时]"));
  assert.ok(d0Assertive.d0Text.includes("[可选退路（轻托备选） | 适用时机:玩家表露想暂缓时]"));
  assert.ok(!d0Assertive.d0Text.includes("[核心推进 | 适用时机:玩家表露想暂缓时]"));

  // 3) Single-card cap (`d0MaxPlotSparks = 1`) still trims the second card cleanly
  const d0SingleCap = compileAdvisoryCompass(mixedGuided, {
    d0PressureMode: "auto",
    d0MaxPlotSparks: 1,
  });
  assert.deepEqual(d0SingleCap.selectedSparkIds, ["SP_ORD"]);
  assert.ok(!d0SingleCap.suppressionReasons.includes("safe_exit_mixed_pick_demoted"));

  // 4) Manual pick & explicit manual pressure override remain 100% respected
  const manualMixed = clonePlain(mixedAssertive);
  manualMixed.micro.nextD0Reason = "玩家手动下轮预推";
  manualMixed.micro.nextD0ReasonCode = "manual_pick";
  const d0ManualPick = compileAdvisoryCompass(manualMixed, {
    d0PressureMode: "auto",
    d0MaxPlotSparks: 2,
  });
  assert.ok(
    !d0ManualPick.suppressionReasons.includes("safe_exit_mixed_pick_demoted"),
    "Explicit manual pick must not be silently demoted"
  );
  const d0ManualPressure = compileAdvisoryCompass(mixedAssertive, {
    d0PressureMode: "assertive",
    d0MaxPlotSparks: 2,
  });
  assert.ok(
    !d0ManualPressure.suppressionReasons.includes("safe_exit_mixed_pick_demoted"),
    "Explicit manual assertive pressure mode must remain respected"
  );
});

test("WP-A-6 (Structured nextD0ReasonCode): changing display text nextD0Reason never alters state/firewall logic while legacy saves remain compatible", () => {
  const apiSettings = createDefaultApiSettings();
  apiSettings.brainCooldownTurns = 5;

  // 1) cooldown_reserve_hold produced by applySyncResult works even if nextD0Reason display text is overwritten
  const reserveBase = createDefaultState("wp_a_reason_code_reserve");
  reserveBase.macro.initialized = true;
  reserveBase.macro.lastBrainFloor = 10;
  reserveBase.micro.turnsSinceBrain = 1;
  reserveBase.macro.sparks = [
    makeSpark({ id: "SP_EXIT", isSafeExit: true, onstage_spark: "顺势道别离场" }),
  ];
  const reserveAfter = applySyncResult(
    reserveBase,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "二人聊起日常",
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
    },
    12,
    0,
    5
  ).state;
  assert.equal(reserveAfter.micro.nextD0ReasonCode, "cooldown_reserve_hold");
  // Mutate display text to completely unrelated non-Chinese wording
  reserveAfter.micro.nextD0Reason = "arbitrary ui copy #1";
  const d0Reserve = compileAdvisoryCompass(reserveAfter);
  assert.equal(d0Reserve.stageMode, "replan_keep_blank");
  assert.ok(
    d0Reserve.suppressionReasons.includes("safe_exit_or_unreviewed_reserve_held_in_cooldown"),
    "Firewall must rely on nextD0ReasonCode rather than Chinese substring"
  );
  // Even if lastPartnerWakeDecision were flipped to "no", cooldown_reserve_hold still bypasses climax lock
  const wakeCheckState = clonePlain(reserveAfter);
  wakeCheckState.micro.lastPartnerWakeDecision = "no";
  wakeCheckState.micro.turnsSinceBrain = 5;
  const wakeRes = evaluateBrainWakeup(wakeCheckState, apiSettings, 18, false);
  assert.equal(wakeRes.shouldWake, true, "cooldown_reserve_hold must not be mistaken for climax_blank");

  // 2) unreviewed_unlock_hold produced by applySyncResult works even when display text is overwritten
  const unrevBase = createDefaultState("wp_a_reason_code_unrev");
  unrevBase.macro.initialized = true;
  unrevBase.macro.lastBrainFloor = 10;
  unrevBase.micro.turnsSinceBrain = 1;
  unrevBase.macro.sparks = [
    makeSpark({ id: "SP_PRE", onstage_spark: "先递出钥匙" }),
    makeSpark({
      id: "SP_DEP",
      requiresSparkIds: ["SP_PRE"],
      onstage_spark: "打开密室抽屉",
    }),
  ];
  const unrevAfter = applySyncResult(
    unrevBase,
    {
      fact_line: "钥匙已经递出",
      consumed_spark_ids: ["SP_PRE"],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_DEP"],
    },
    12,
    0,
    5
  ).state;
  assert.equal(unrevAfter.micro.nextD0ReasonCode, "unreviewed_unlock_hold");
  unrevAfter.micro.nextD0Reason = "display text edited in English";
  const kbUnrev = getKeepBlankState(unrevAfter, { d0RespectClimaxBlank: false });
  assert.equal(kbUnrev.isUnreviewedHoldBlank, true);
  assert.equal(kbUnrev.isClimaxBlank, false);
  assert.equal(kbUnrev.isKeepBlank, true);
  const d0Unrev = compileAdvisoryCompass(unrevAfter, { d0RespectClimaxBlank: false });
  assert.equal(d0Unrev.stageMode, "unreviewed_hold_blank");
  assert.ok(d0Unrev.suppressionReasons.includes("unreviewed_hold_blank"));

  // 3) manual_keep_blank & directive_freeze rely on structured code regardless of display text
  const manualBlank = createDefaultState("wp_a_reason_code_manual");
  manualBlank.macro.initialized = true;
  manualBlank.micro.nextD0Action = "keep_blank";
  manualBlank.micro.nextD0ReasonCode = "manual_keep_blank";
  manualBlank.micro.nextD0Reason = "user cleared stage"; // no "手动" substring
  const kbManual = getKeepBlankState(manualBlank, { d0RespectClimaxBlank: false });
  assert.equal(kbManual.isManualKeepBlank, true);
  assert.equal(kbManual.isKeepBlank, true);

  const dirFreeze = createDefaultState("wp_a_reason_code_dir");
  dirFreeze.macro.initialized = true;
  dirFreeze.micro.nextD0Action = "keep_blank";
  dirFreeze.micro.nextD0ReasonCode = "directive_freeze";
  dirFreeze.micro.nextD0Reason = "pending replan"; // no "新钉板" substring
  const kbDir = getKeepBlankState(dirFreeze, { d0RespectClimaxBlank: false });
  assert.equal(kbDir.isDirectiveFreezeBlank, true);
  assert.equal(kbDir.isKeepBlank, true);

  // 4) Legacy saves without nextD0ReasonCode keep 100% backwards compatibility
  const legacyUnrev = clonePlain(unrevAfter);
  delete legacyUnrev.micro.nextD0ReasonCode;
  legacyUnrev.micro.nextD0Reason = "新解锁切口待下轮场记核验，本轮暂留白";
  assert.equal(getKeepBlankState(legacyUnrev, { d0RespectClimaxBlank: false }).isUnreviewedHoldBlank, true);

  const legacyReserve = clonePlain(reserveAfter);
  delete legacyReserve.micro.nextD0ReasonCode;
  legacyReserve.micro.nextD0Reason = "盒内仅余退路或待审切口，冷静期内暂留白待换盒";
  assert.ok(
    compileAdvisoryCompass(legacyReserve).suppressionReasons.includes(
      "safe_exit_or_unreviewed_reserve_held_in_cooldown"
    )
  );
});

