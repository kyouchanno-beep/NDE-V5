import assert from "node:assert/strict";
import test from "node:test";
import { BATCH0_USES_ARCHIVE, loadFrozenBatch0BaselineManifest } from "./batch0-datasets.ts";
import {
  runBrainProsePrereqPipelineStudy,
  runCompleteR03OfflineStudy,
  runParallelL1PolicyPrototype,
} from "./r03-research.ts";

test("R03: without the frozen baseline the historical audit fails explicitly and the synthetic pipeline remains available", () => {
  const emptyRoot = import.meta.dirname;
  assert.throws(() => runCompleteR03OfflineStudy(emptyRoot), /R03 历史对照需要/);
  const study = runBrainProsePrereqPipelineStudy(emptyRoot);
  assert.equal(study.realDockFrozenProseCheck, null);
  assert.equal(study.cases.length, 11);
});

test("R03 Task 3 (offline prototype only): 3-policy parallel-L1 comparison across 5 cross-genre scenarios", () => {
  const proto = runParallelL1PolicyPrototype();
  const expectedSource = BATCH0_USES_ARCHIVE
    ? loadFrozenBatch0BaselineManifest() ? "frozen" : "rebuilt"
    : "synthetic";
  assert.equal(proto.dockSource, expectedSource);
  assert.equal(proto.policies.length, 3);
  assert.equal(proto.scenarios.length, 5);

  const bySc = new Map(proto.scenarios.map((s) => [s.scenarioId, s]));

  // SC1: Dock parallel L1 — Policy 1 blocks, Policy 2 & 3 unlock
  const sc1 = bySc.get("SC1_DOCK_PARALLEL_L1_ONE_CONSUMED")!;
  assert.equal(sc1.policyOutcomes.POLICY_1_CURRENT_PROD.eligible, false);
  assert.equal(sc1.policyOutcomes.POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT.eligible, true);
  assert.equal(sc1.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible, true);

  // SC2: Dual-key vault — all 3 block until both keys consumed
  const sc2 = bySc.get("SC2_DUAL_KEY_VAULT_BOTH_REQUIRED")!;
  assert.equal(sc2.policyOutcomes.POLICY_1_CURRENT_PROD.eligible, false);
  assert.equal(sc2.policyOutcomes.POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT.eligible, false);
  assert.equal(sc2.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible, false);

  // SC3: Brain omitted requiresSparkIds — all 3 fall back to implicit gate and block
  const sc3 = bySc.get("SC3_BRAIN_OMITTED_EXPLICIT_PREREQ")!;
  assert.equal(sc3.policyOutcomes.POLICY_1_CURRENT_PROD.eligible, false);
  assert.equal(sc3.policyOutcomes.POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT.eligible, false);
  assert.equal(sc3.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible, false);

  // SC4: Brain typo/dangling explicit ref — Policy 2 leaks (true), Policy 1 & 3 safely block (false)!
  const sc4 = bySc.get("SC4_BRAIN_TYPO_DANGLING_EXPLICIT_REF")!;
  assert.equal(sc4.policyOutcomes.POLICY_1_CURRENT_PROD.eligible, false);
  assert.equal(sc4.policyOutcomes.POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT.eligible, true);
  assert.equal(sc4.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible, false);

  // SC5: Expired L1 tombstone — all 3 block
  const sc5 = bySc.get("SC5_CRYPT_EXPIRED_L1_TOMBSTONE")!;
  assert.equal(sc5.policyOutcomes.POLICY_1_CURRENT_PROD.eligible, false);
  assert.equal(sc5.policyOutcomes.POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT.eligible, false);
  assert.equal(sc5.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible, false);
  assert.equal(proto.realPipelineStudy.cases.length, 11);
});

test("R03 Audit Counterexample (real parseBrainProseOutput -> mergeBrainPayload -> gating): layer shorthand info loss, cumulative/parallel/omission/swap contrasts", () => {
  const study = runBrainProsePrereqPipelineStudy();
  assert.equal(study.cases.length, 11);

  // 1) Exact audit counterexample reproduction: `前置：L1` vs `前置：#1+#2`
  const audit = study.auditCounterexampleReproduced;
  assert.deepEqual(audit.shorthandL1Parsed, ["L1"]);
  assert.deepEqual(audit.shorthandL1Merged, ["SP_20_1"]); // ONLY first L1 mapped!
  assert.deepEqual(audit.explicitHashParsed, ["#1", "#2"]);
  assert.deepEqual(audit.explicitHashMerged, ["SP_20_1", "SP_20_2"]); // BOTH L1 mapped!
  assert.equal(audit.policy1BlocksShorthand, true, "Current prod must block L2 under `前置：L1` when #2 is still available");
  assert.equal(audit.policy3FalselyUnlocksShorthand, true, "Policy 3 falsely unlocks L2 under `前置：L1` when only #1 is consumed");
  assert.equal(audit.policy1BlocksExplicitHash, true, "Current prod blocks L2 under `前置：#1+#2` when #2 is available");
  assert.equal(audit.policy3BlocksExplicitHash, true, "Policy 3 blocks L2 under `前置：#1+#2` when #2 is available");
  // End-to-end Sync + compileAdvisoryCompass on current prod (MUST be initialized & live, zero false pass!)
  const e2e = audit.endToEndSyncOnShorthandL1;
  assert.equal(e2e.initialized, true, "End-to-end state MUST be initialized via mergeBrainPayload(isInit=true)");
  assert.equal(e2e.enabled, true);
  assert.notEqual(e2e.positiveControlStageMode, "uninitialized");
  assert.deepEqual(e2e.positiveControlSelectedSparkIds, ["SP_20_1"]);
  assert.equal(e2e.positiveControlContainsKeyA, true, "Positive control must genuinely deliver SP_20_1 into @D0");
  assert.notEqual(e2e.afterTurn1StageMode, "uninitialized");
  assert.deepEqual(e2e.afterTurn1SelectedSparkIds, ["SP_20_2"], "Turn 1 live firewall must deliver legal L1-B while blocking L2");
  assert.equal(e2e.afterTurn1ContainsPasswordB, true);
  assert.deepEqual(e2e.prodUnreviewedUnlockedIds, []);
  assert.equal(e2e.prodNextD0PickIds.includes("SP_20_3"), false);
  assert.equal(e2e.prodCompiledContainsVaultOpen, false);

  const byCase = new Map(study.cases.map((c) => [c.caseId, c]));

  // 2) Cumulative AND: both consumed unlocks all 3; B expired blocks all 3; no prereq tag blocks all 3
  const bothDone = byCase.get("PIPE_03_CUM_EXPLICIT_1_2_BOTH_DONE")!;
  assert.equal(bothDone.policyOutcomes.POLICY_1_CURRENT_PROD.eligible, true);
  assert.equal(bothDone.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible, true);
  const bExpired = byCase.get("PIPE_04_CUM_EXPLICIT_1_2_A_DONE_B_EXPIRED")!;
  assert.equal(bExpired.policyOutcomes.POLICY_1_CURRENT_PROD.eligible, false);
  assert.equal(bExpired.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible, false);
  const noTag = byCase.get("PIPE_05_CUM_NO_EXPLICIT_TAG_ONLY_A_DONE")!;
  assert.equal(noTag.policyOutcomes.POLICY_1_CURRENT_PROD.eligible, false);
  assert.equal(noTag.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible, false);

  // 3) Parallel alternative asymmetry under `前置：L1`: 1st branch unlocks Policy 3, 2nd branch blocks ALL 3!
  assert.equal(study.parallelAlternativeAsymmetry.shorthandL1_whenFirstConsumed_policy3Eligible, true);
  assert.equal(study.parallelAlternativeAsymmetry.shorthandL1_whenSecondConsumed_policy3Eligible, false);
  assert.equal(study.parallelAlternativeAsymmetry.shorthandL1FailsSecondParallelBranchUnderAllPolicies, true);
  const explicitHash2 = byCase.get("PIPE_08_PAR_EXPLICIT_HASH2_SECOND_DONE")!;
  assert.deepEqual(explicitHash2.mergedResolvedRequiresSparkIds, ["SP_20_2"]);
  assert.equal(explicitHash2.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible, true);
  assert.equal(explicitHash2.policyOutcomes.POLICY_1_CURRENT_PROD.eligible, false);

  // 4) Partial omission (`前置：#1` on cumulative vault): Policy 1 safely blocks, Policy 3 falsely unlocks
  const omit = byCase.get("PIPE_09_PARTIAL_OMISSION_HASH1_ONLY_A_DONE")!;
  assert.deepEqual(omit.mergedResolvedRequiresSparkIds, ["SP_20_1"]);
  assert.equal(omit.policyOutcomes.POLICY_1_CURRENT_PROD.eligible, false);
  assert.equal(omit.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible, true);

  // 5) Same-layer order swap (`[铜钥,密码]` vs `[密码,铜钥]` under `前置：L1`) flips Policy 3 on identical world state!
  assert.equal(study.orderSwapSensitivity.orderAB_policy3Eligible, true);
  assert.equal(study.orderSwapSensitivity.orderBA_policy3Eligible, false);
  assert.equal(study.orderSwapSensitivity.policy3FlippedByBulletOrderAlone, true);
  assert.equal(study.orderSwapSensitivity.policy1InvariantAcrossSwap, true);
  const swapPassDone = byCase.get("PIPE_11_ORDER_SWAP_BA_SHORTHAND_L1_PASS_DONE")!;
  assert.equal(swapPassDone.policyOutcomes.POLICY_1_CURRENT_PROD.eligible, false);
  assert.equal(swapPassDone.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible, true);

  // 6) 3-turn initialized Dual-Key cross-turn counterexample (`前置：L1` vs `前置：#1+#2`)
  const dkShort = study.dualKeyThreeTurnCounterexample.shorthandL1;
  const dkHash = study.dualKeyThreeTurnCounterexample.explicitHash12;

  // Positive control on BOTH tracks proves firewall is initialized and actively delivering cards
  for (const track of [dkShort, dkHash]) {
    assert.equal(track.initCheck.initialized, true);
    assert.equal(track.initCheck.enabled, true);
    assert.equal(track.initCheck.stageMode, "auto");
    assert.deepEqual(track.initCheck.selectedSparkIds, ["SP_20_1"]);
    assert.equal(track.initCheck.d0ContainsKeyA, true);
    assert.equal(track.turn1AfterKeyAConsumed.stageMode, "play_picks");
    assert.deepEqual(track.turn1AfterKeyAConsumed.selectedSparkIds, ["SP_20_2"]);
    assert.equal(track.turn1AfterKeyAConsumed.d0ContainsPasswordB, true);
    assert.equal(track.turn1AfterKeyAConsumed.l2PrerequisiteMet, false);
  }

  // `前置：L1`: Turn 2 expiry drops SP_20_2, unlocks SP_20_3, holds in unreviewed_hold_blank (no wakeup), and Turn 3 falsely delivers L2!
  assert.equal(dkShort.turn2AfterPasswordBExpired.l2PrerequisiteMet, true);
  assert.deepEqual(dkShort.turn2AfterPasswordBExpired.unreviewedUnlockedSparkIds, ["SP_20_3"]);
  assert.equal(dkShort.turn2AfterPasswordBExpired.stageMode, "unreviewed_hold_blank");
  assert.equal(dkShort.turn2AfterPasswordBExpired.wakeupDefaultCd5.shouldWake, false);
  assert.equal(dkShort.turn2AfterPasswordBExpired.wakeupCd2.shouldWake, false);
  for (const branch of [
    dkShort.turn3NoReplanCounterfactual.emptyPick,
    dkShort.turn3NoReplanCounterfactual.explicitPickL2,
  ]) {
    assert.equal(branch.initialized, true);
    assert.equal(branch.stageMode, "play_picks");
    assert.deepEqual(branch.selectedSparkIds, ["SP_20_3"]);
    assert.equal(
      branch.d0ContainsVaultOpen,
      true,
      `Initialized prod with 前置：L1 falsely delivers L2 on Turn 3 (${branch.turn3Branch})`
    );
    // Post unconfirmed-consumption hardening: Turn 1 Spread consumption omitted player_stance,
    // so Turn 3 without player_stance no longer pre-stores hasStructuredHook=true or fires converge pierce inside cd5;
    // under cd2 it still wakes normally due to low standby card reserve.
    assert.equal(branch.wakeupDefaultCd5.shouldWake, false);
    assert.ok(branch.wakeupDefaultCd5.reason.includes("冷静发酵保护期"));
    assert.equal(branch.wakeupCd2.shouldWake, true);
    assert.ok(branch.wakeupCd2.reason.includes("可用候选切口余量不足"));
  }

  // `前置：#1+#2`: Turn 2 retains SP_20_2:expired tombstone, blocks L2 across T2/T3a/T3b, and fires natural Brain wakeup at T2!
  assert.equal(dkHash.turn2AfterPasswordBExpired.l2PrerequisiteMet, false);
  assert.deepEqual(dkHash.turn2AfterPasswordBExpired.unreviewedUnlockedSparkIds, []);
  assert.ok(dkHash.turn2AfterPasswordBExpired.remainingSparkStatuses.includes("SP_20_2:expired"));
  assert.equal(dkHash.turn2AfterPasswordBExpired.stageMode, "replan_keep_blank");
  assert.equal(dkHash.turn2AfterPasswordBExpired.wakeupDefaultCd5.shouldWake, true);
  assert.equal(dkHash.turn2AfterPasswordBExpired.wakeupCd2.shouldWake, true);
  for (const branch of [
    dkHash.turn3NoReplanCounterfactual.emptyPick,
    dkHash.turn3NoReplanCounterfactual.explicitPickL2,
  ]) {
    assert.equal(branch.initialized, true);
    assert.equal(branch.stageMode, "replan_keep_blank");
    assert.notEqual(branch.stageMode, "uninitialized");
    assert.deepEqual(branch.selectedSparkIds, []);
    assert.equal(branch.d0ContainsVaultOpen, false);
  }

  // 7) Bypass-carrier macro closing study: player bypasses original carrier yet satisfies world precondition via another route
  const bypass = study.bypassCarrierMacroStudy;
  assert.equal(bypass.initialized, true);
  assert.equal(bypass.bypassedCarrierStatus, "expired");
  assert.equal(bypass.obtainedSiblingStatus, "consumed");
  assert.equal(bypass.staticPrereqMet, false, "Static requiresSparkIds cannot tell carrier-bypass apart from missing key");
  assert.equal(bypass.compiledStageMode, "replan_keep_blank");
  assert.deepEqual(bypass.compiledSelectedSparkIds, []);
  assert.equal(bypass.confirmedWorldFactsInRecentFacts.length, 2);
  assert.ok(
    bypass.confirmedWorldFactsInRecentFacts.every(
      (f) => f.epistemicType === "fact" && f.certainty === "confirmed"
    )
  );
  assert.equal(
    bypass.naturalBrainWakeupDefaultCd5.shouldWake,
    true,
    "Existing recentFacts + natural evaluateBrainWakeup bridges carrier-bypass without any new DSL/truth store"
  );
});
