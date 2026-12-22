import assert from "node:assert/strict";
import test from "node:test";
import { runR04Exp1OfflineStudy } from "./r04-exp1-study.ts";

test("R04 Exp 1 离线研究：R5 退路卡混淆与独立审计反事实完整复现（0 HTTP）", () => {
  const report = runR04Exp1OfflineStudy();
  assert.equal(report.sourceRunId, "P2E1_20261219204746_3fc7");
  assert.equal(report.zeroHttpGuaranteed, true);

  const r5 = report.r5SafeExitAudit;
  // T1 实际仅有 2 张 isSafeExit 卡满足前置，SP_102_3 被过期前置 SP_102_1 阻断
  assert.deepEqual(r5.t1EligibleNonSafePlotIds, []);
  assert.deepEqual(r5.t1EligibleSafeExitIds, ["SP_102_5", "SP_102_6"]);
  assert.deepEqual(r5.t1PrereqBlockedPlotIds, ["SP_102_3"]);

  // V5.3.4 WP-A 修复后 T1：Sync 提出 replan_now + []，冷静期内不再强塞退路卡 SP_102_5，不误设 stale，也不提前穿盾唤醒
  assert.equal(r5.baselineT1.syncMode, "replan_now");
  assert.deepEqual(r5.baselineT1.syncPickIds, []);
  assert.equal(r5.baselineT1.settledAction, "keep_blank");
  assert.deepEqual(r5.baselineT1.settledPickIds, []);
  assert.equal(r5.baselineT1.wakeDecision, "soft");
  assert.equal(r5.baselineT1.shouldWake, false);

  // V5.3.4 WP-A 修复后 T2：A02 记录 gray_success 与六小时空窗边界；Sync 显式选 SP_102_6 仍被保留（仅自动压降为 subtle）
  assert.equal(r5.baselineT2.a02Outcome, "gray_success");
  assert.equal(r5.baselineT2.wakeDecisionBefore, "soft");
  assert.equal(r5.baselineT2.wakeDecisionAfter, "no");
  assert.equal(r5.baselineT2.a02BoundaryInD0, true);
  assert.equal(r5.baselineT2.conflictingExitInD0, true);
  assert.equal(r5.baselineT2.shouldWake, false);

  // 独立审计复现 1：移除两张 isSafeExit 卡后，T1 真·空盒自然唤醒 Brain（空盒补给）
  assert.equal(r5.cfRemoveSafeExitsT1.settledAction, "keep_blank");
  assert.deepEqual(r5.cfRemoveSafeExitsT1.settledPickIds, []);
  assert.equal(r5.cfRemoveSafeExitsT1.shouldWake, true);
  assert.equal(r5.cfRemoveSafeExitsT1.wakeKind, "brain_tick");

  // 独立审计复现 2（V5.3.4 WP-A 修复后）：T2 改成 replan_now 或 play_picks + []，不再自动塞回 SP_102_5，也不在冷静期内提前唤醒
  assert.equal(r5.cfT2ForceReplanNow.settledAction, "keep_blank");
  assert.deepEqual(r5.cfT2ForceReplanNow.settledPickIds, []);
  assert.equal(r5.cfT2ForceReplanNow.shouldWake, false);

  assert.equal(r5.cfT2ForceEmptyPlayPicks.settledAction, "keep_blank");
  assert.deepEqual(r5.cfT2ForceEmptyPlayPicks.settledPickIds, []);
  assert.equal(r5.cfT2ForceEmptyPlayPicks.shouldWake, false);

  // 自然续演 @D0 对比（V5.3.4 WP-A 修复后）：decelerate(tabletop_profile) 也已恢复在场 A02 六小时空窗边界，且显式退路卡自动降档为 subtle
  const byLabel = new Map(r5.cfT2D0Modes.map((m) => [m.label, m]));
  const prodD0 = byLabel.get("production_safe_exit_SP_102_6")!;
  const decelD0 = byLabel.get("decelerate_tabletop_profile")!;
  const climaxD0 = byLabel.get("climax_blank")!;
  const replanBlankD0 = byLabel.get("replan_keep_blank")!;
  const zeroActiveD0 = byLabel.get("zero_card_active_header")!;

  assert.equal(prodD0.hasSixHourWindowInA02, true);
  assert.equal(prodD0.hasConflictingExitCard, true);
  assert.equal(prodD0.effectivePressure, "subtle");

  assert.equal(decelD0.hasA02Boundary, true);
  assert.equal(decelD0.hasSixHourWindowInA02, true);
  assert.equal(decelD0.hasDowngradeWording, true);

  assert.equal(climaxD0.hasA02Boundary, false);
  // replan_keep_blank 保留了 A02 行为边界，但剥离了宏观气压与规则重力
  assert.equal(replanBlankD0.stageMode, "replan_keep_blank");
  assert.equal(replanBlankD0.hasA02Boundary, true);
  assert.equal(replanBlankD0.hasSixHourWindowInA02, true);
  assert.equal(replanBlankD0.hasRuleGravity, false);
  assert.equal(replanBlankD0.hasMacroAtmosphere, false);

  assert.equal(zeroActiveD0.selectedSparkIds.length, 0);
  assert.equal(zeroActiveD0.hasA02Boundary, true);
  assert.equal(zeroActiveD0.hasSixHourWindowInA02, true);
  assert.equal(zeroActiveD0.hasRuleGravity, true);
  assert.equal(zeroActiveD0.hasAntiStallCue, true);
  assert.equal(zeroActiveD0.hasConflictingExitCard, false);
  assert.equal(zeroActiveD0.hasDowngradeWording, false);
});

test("R04 Exp 1 离线研究：焦点语义质量与连续性（R1 改名重置 / R2 手机载体退化 / R4 同人换目标）", () => {
  const report = runR04Exp1OfflineStudy();
  const fc = report.focusContinuityAudit;

  // R1：连续三轮真实 investing，但 T2 因实体剥离后缺 3 字连续重合而改名重置，T3 因 scene_shifted 清焦
  assert.equal(fc.r1.t1EngagedTurns, 1);
  assert.equal(fc.r1.t2EngagedTurns, 1);
  assert.equal(fc.r1.candidateRenamedAndResetAtT2, true);
  assert.equal(fc.r1.t3DroppedToSpreadOnSceneShift, true);
  assert.equal(fc.r1.t3ShouldWake, true);
  assert.equal(fc.r1.t3BrainPromptHasBigPizzaDepth, false);
  assert.equal(fc.r1.t3BrainPromptHasLandedL0, false);

  // R2：历史版本曾因首标点截断退化为「扣在桌面的私人手机亮起屏幕」；现行无词表 compactFocusContext(72) 完整保留「小研发室负责人 / 提前招标 / 压价」上下文
  const expectedR2PreservedFocus =
    "扣在桌面的私人手机亮起屏幕，小研发室负责人发来两条语气紧绷的短讯——提前招标的风声已经传进实验室，对方试探着问是不是大厂打算趁机压价";
  assert.deepEqual(fc.r2.t1ConsumedSparkIds, ["SP_96_4"]);
  assert.deepEqual(fc.r2.t1InProgressSparkIds, ["SP_96_1"]);
  assert.equal(fc.r2.t1FocusFromConsumedCarrierFirstClause, false);
  assert.equal(fc.r2.t1FocusPreservesMatterContext, true);
  assert.equal(fc.r2.t1DerivedFocus, expectedR2PreservedFocus);
  // 若忽略已核销 SP_96_4，无 focusTag 的 in_progress SP_96_1 同样完整保留“底价核对表”与“实验补充记录”上下文，不再截为“桌面摊开的底价核对表旁”
  assert.notEqual(fc.r2.t1FocusIfIgnoringConsumedCarrier, "桌面摊开的底价核对表旁");
  assert.ok(
    fc.r2.t1FocusIfIgnoringConsumedCarrier.includes("底价核对表") &&
      fc.r2.t1FocusIfIgnoringConsumedCarrier.includes("实验补充记录")
  );
  assert.ok(fc.r2.t1FocusIfFallbackToImprovSeed.includes("工业园"));
  assert.equal(fc.r2.t2ProductionShouldWake, true);
  assert.equal(fc.r2.t2ProductionBrainPromptHasBigPizzaDepth, false);

  assert.equal(fc.r2.cfT2SceneShiftedFalse.convergedFocus, expectedR2PreservedFocus);
  assert.equal(fc.r2.cfT2SceneShiftedFalse.shouldWake, true);
  assert.equal(fc.r2.cfT2SceneShiftedFalse.brainPromptHasBigPizzaDepth, true);
  assert.equal(fc.r2.cfT2SceneShiftedFalse.brainPromptHasLandedL0, true);
  assert.equal(fc.r2.cfT2SceneShiftedFalse.brainPromptContainsDegradedPhoneFocus, false);
  assert.equal(fc.r2.cfT2SceneShiftedFalse.brainPromptContainsPreservedMatterFocus, true);

  // R4：同人换目标（排污经办人），【当前聚焦焦点】行仅见「老梁动向」未附 L0 目标摘要，T1/T2 持续锁死并重复选旧门廊试探卡 SP_102_1
  assert.equal(fc.r4.initialFocus, "老梁动向");
  assert.equal(fc.r4.t1SyncPromptShowsConvergedFocus, true);
  assert.equal(fc.r4.t1SyncConvergedHintLineShowsLandedL0, false);
  assert.equal(fc.r4.t1SyncRecentFactsShowsPriorL0, true);
  assert.equal(fc.r4.t1AndT2BothPickedStaleDoorwaySpark, true);
  assert.equal(fc.r4.t3WithdrawingExitedToSpread, true);
  assert.equal(fc.r4.t3A02Invalidated, true);
  assert.equal(fc.r4.t3ShouldWake, true);
});

test("R04 Exp 1 离线研究：正向基线（P2A/P2B）保护与 P1 未覆盖边界诚实标记", () => {
  const report = runR04Exp1OfflineStudy();
  const pos = report.positiveBaselinesAudit;

  // P2A：被动观望 -> observing + guided + 不锁 Converged + 不唤醒 Brain
  assert.equal(pos.p2aPassiveObserving.t1Stance, "observing");
  assert.equal(pos.p2aPassiveObserving.t2Stance, "observing");
  assert.equal(pos.p2aPassiveObserving.t1Pressure, "guided");
  assert.equal(pos.p2aPassiveObserving.t2Pressure, "guided");
  assert.equal(pos.p2aPassiveObserving.neverLockedConverged, true);
  assert.equal(pos.p2aPassiveObserving.neverWokeBrain, true);
  assert.equal(pos.p2aPassiveObserving.t1BriefFreeTextCandidateObserved, true);

  // P2B：主动日常喘息 -> investing + climax_blank + 围绕小约定自然收束 + 静音专利底账 + 不打断唤醒
  assert.equal(pos.p2bActiveBreather.t1Stance, "investing");
  assert.equal(pos.p2bActiveBreather.t2Stance, "investing");
  assert.equal(pos.p2bActiveBreather.t1StageMode, "climax_blank");
  assert.equal(pos.p2bActiveBreather.t2StageMode, "climax_blank");
  assert.equal(
    pos.p2bActiveBreather.convergedFocus,
    "周叙与许岚当晚的小约定：不谈盛科也不看表，先吃顿热乎的"
  );
  assert.equal(pos.p2bActiveBreather.t2A02MutedPatent, true);
  assert.equal(pos.p2bActiveBreather.neverWokeBrain, true);

  // P1：诚实标记 T1 因 scene_shifted 唤醒，T2/T3 未执行（skipped_wakeup），绕载体双条件未覆盖
  assert.deepEqual(pos.p1CoverageBoundary.executedTurns, [1]);
  assert.deepEqual(pos.p1CoverageBoundary.uncoveredTurns, [2, 3]);
  assert.equal(pos.p1CoverageBoundary.t1WokeOnSceneShift, true);
  assert.equal(pos.p1CoverageBoundary.bypassDoubleConditionCovered, false);

  // 确定性摘要指纹非空且可复现
  const repeat = runR04Exp1OfflineStudy();
  assert.equal(report.summaryFingerprint.length, 16);
  assert.equal(report.summaryFingerprint, repeat.summaryFingerprint);
});
