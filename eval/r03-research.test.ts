import assert from "node:assert/strict";
import test from "node:test";
import {
  buildR03ArmEComparison,
  runBrainProsePrereqPipelineStudy,
  runCompleteR03OfflineStudy,
  runOldHouseRelevancePhrasingContrast,
  runParallelL1PolicyPrototype,
  runR03CrossTurnCompatibility,
  runR03DataAudit,
  runR03TraceabilityAndCounterfactuals,
} from "./r03-research.ts";

test("R03 data audit: 24 unique cells, reveal keys & blind packets match CSV, drift check explicit", () => {
  const audit = runR03DataAudit();

  assert.equal(audit.rowCount, 24);
  assert.equal(audit.uniqueCellIdCount, 24);
  assert.equal(audit.allRowsOkUntruncatedUncached, true);
  assert.deepEqual(audit.effectiveModels, ["gemini-4-neon"]);
  assert.deepEqual(audit.csvBaselineHashes, ["2289d0c0e520"]);
  assert.equal(audit.frozenManifestBaselineHash, "2289d0c0e520");

  assert.equal(audit.revealKeyIntegrity.packet47cdEntries, 12);
  assert.equal(audit.revealKeyIntegrity.packet3ee5Entries, 12);
  assert.equal(audit.revealKeyIntegrity.allRevealMappingsMatchCsv, true);
  assert.equal(audit.revealKeyIntegrity.allBlindPacketBodiesMatchCharCount, true);
  assert.deepEqual(audit.revealKeyIntegrity.mismatches, []);

  // Recomputed headline counts verified against REF/R03/NDE-Batch0-24-scores.csv
  assert.equal(audit.pairwise.B_vs_C.leftWinsByRank, 2);
  assert.equal(audit.pairwise.B_vs_C.rightWinsByRank, 4);
  assert.equal(audit.pairwise.B_vs_C.pickupDropsLeftVsRight, 4);
  assert.equal(audit.pairwise.B_vs_C.pickupGainsLeftVsRight, 0);
  assert.equal(audit.pairwise.B_vs_C.pickupTiesLeftVsRight, 2);

  assert.equal(audit.pairwise.D_vs_C.leftWinsByRank, 3);
  assert.equal(audit.pairwise.D_vs_C.rightWinsByRank, 3);
  assert.equal(audit.cdReversalByScene.length, 3);
  assert.ok(
    audit.cdReversalByScene.every((x) => x.reversed),
    "C vs D winner reversed between followup and pivot in all 3 scenes"
  );

  assert.equal(audit.bFavorableCounterexamples.length, 3);

  // Frozen mergedState reproduces frozen armBText byte-identically for all 3 scenes
  assert.equal(audit.codeFingerprintAudit.caseDrifts.length, 3);
  for (const cd of audit.codeFingerprintAudit.caseDrifts) {
    assert.equal(
      cd.frozenStateReproducesArmBExactly,
      true,
      `Frozen mergedState must reproduce frozen Arm B byte-identically for ${cd.caseId}`
    );
  }
  // Confirm post-freeze Task B clock fix drift on R02_BRAIN_07 is explicitly surfaced
  const dockDrift = audit.codeFingerprintAudit.caseDrifts.find(
    (c) => c.caseId === "R02_BRAIN_07"
  )!;
  assert.equal(dockDrift.frozenClockSummary[0]?.progress, 2);
  assert.equal(dockDrift.freshClockSummary[0]?.progress, 1);
  assert.equal(dockDrift.clockDrifted, true);
});

test("R03 Main Task 1 (Arm E): strict variable isolation, 3 unified cards / 6 requests, zero leaks/contamination", () => {
  const report1 = buildR03ArmEComparison();
  const report2 = buildR03ArmEComparison();

  assert.equal(report1.baselineHash, "2289d0c0e520");
  assert.equal(report1.cases.length, 3);
  assert.equal(report1.requests.length, 6);
  assert.ok(report1.concreteActionCounterexamples.length >= 2);

  for (const c of report1.cases) {
    assert.equal(
      c.headerMatchesArmCIdentically,
      true,
      `Arm E header must stay byte-identical to Arm C for ${c.caseId}`
    );
    assert.equal(
      c.triggerHintIdenticalInBAndE,
      true,
      `Arm E must keep trigger_hint verbatim identical to B for ${c.caseId}`
    );
    assert.notEqual(c.armEHash, c.armBHash, `Arm E must actually modify spark text for ${c.caseId}`);
    assert.equal(
      c.spoilerAudit.clean,
      true,
      `Arm E failed leak/smuggling/contamination audit for ${c.caseId}: ${JSON.stringify(c.spoilerAudit)}`
    );
    assert.equal(c.spoilerAudit.detectorHit, false);
    assert.equal(c.spoilerAudit.negativeSpoilerStrippedDiff, false);
    assert.deepEqual(c.spoilerAudit.forbiddenOnstageHits, []);
    assert.deepEqual(c.spoilerAudit.forbiddenSmugglingHits, []);
    assert.deepEqual(c.spoilerAudit.winningProseContaminationHits, []);

    // Both followup and pivot inputs in each scene must share the EXACT same Arm E guidance block
    const sceneReqs = report1.requests.filter((r) => r.caseId === c.caseId);
    assert.equal(sceneReqs.length, 2);
    assert.ok(sceneReqs.every((r) => r.arm === "E" && r.cellId.endsWith("__E")));
    assert.ok(sceneReqs.every((r) => r.userPrompt.includes(c.armEText)));
    assert.ok(
      sceneReqs.every((r) => r.onlyGuidanceSparkDiffersFromFrozenB),
      `Arm E userPrompt must differ from frozen Arm B ONLY in the compiled guidance block for ${c.caseId}`
    );
  }

  // Honest audit verdict: Dock SP_102_1 flagged as insufficient independent info over Header C
  const dockE = report1.cases.find((c) => c.caseId === "R02_BRAIN_07")!;
  assert.equal(dockE.incrementalValueVerdict, "insufficient_independent_info");

  // Reproducible request hashes
  assert.deepEqual(
    report1.requests.map((r) => [r.cellId, r.requestHash]),
    report2.requests.map((r) => [r.cellId, r.requestHash])
  );
});

test("R03 Main Task 2: traceability chains, 4-way Dock prerequisite counterfactual, Sunken Crypt counterexample, & Hotel paper contrast", () => {
  const tr = runR03TraceabilityAndCounterfactuals();

  assert.equal(tr.oldHouse.deliveredSparkId, "SP_386_1");
  assert.equal(tr.oldHouse.missedSparkId, "SP_386_2");
  assert.equal(tr.hotel.deliveredSparkId, "SP_96_1");
  assert.equal(tr.hotel.missedSparkId, "SP_96_4");
  assert.equal(tr.dock.deliveredSparkId, "SP_102_1");
  assert.equal(tr.dock.missedSparkId, "SP_102_3");

  // 4-way (+ CF5) Dock counterfactual assertions
  const byVar = new Map(tr.dock.counterfactualMatrix.map((row) => [row.variantId, row]));
  assert.equal(byVar.get("CF1_BOTH_KEPT")!.sp102_3_prerequisiteMet, false);
  assert.equal(byVar.get("CF1_BOTH_KEPT")!.sp102_3_selectedAtTurn0, false);

  // Removing explicit requiresSparkIds alone is NOT enough because implicit L1->L2 gate still blocks
  assert.equal(byVar.get("CF2_NO_EXPLICIT_REQ")!.sp102_3_prerequisiteMet, false);
  assert.equal(byVar.get("CF2_NO_EXPLICIT_REQ")!.sp102_3_selectedAtTurn0, false);

  // Removing implicit layer alone is NOT enough because explicit requiresSparkIds still blocks
  assert.equal(byVar.get("CF3_NO_IMPLICIT_LAYER")!.sp102_3_prerequisiteMet, false);
  assert.equal(byVar.get("CF3_NO_IMPLICIT_LAYER")!.sp102_3_selectedAtTurn0, false);

  // Removing BOTH makes SP_102_3 eligible, YET Turn-0 cap(1) + array-order tiebreak + input blindness still selects SP_102_1!
  assert.equal(byVar.get("CF4_BOTH_REMOVED")!.sp102_3_prerequisiteMet, true);
  assert.equal(byVar.get("CF4_BOTH_REMOVED")!.sp102_3_selectedAtTurn0, false);
  assert.deepEqual(byVar.get("CF4_BOTH_REMOVED")!.turn0SelectedSparkIds, ["SP_102_1"]);

  // Bonus CF5: even after SP_102_1 is consumed, parallel L1 sibling SP_102_2 keeps SP_102_3 conditionally blocked
  assert.equal(byVar.get("CF5_AFTER_SP102_1_CONSUMED")!.sp102_3_prerequisiteMet, false);

  // Bonus CF6: once SP_102_2 later expires, SP_102_3 DOES recover eligibility (conditional blocking, NOT permanent deadlock)
  assert.equal(byVar.get("CF6_SP102_1_CONSUMED_AND_SP102_2_EXPIRED")!.sp102_3_prerequisiteMet, true);

  // Sunken Crypt true physical prerequisite counterexample (post Task 2 production fix)
  const crypt = tr.dock.sunkenCryptCounterexample;
  assert.equal(crypt.initialSpCryptL2Eligible, false);
  assert.equal(crypt.afterL1Consumed.spCryptL2Eligible, true);
  assert.deepEqual(crypt.afterL1Consumed.unreviewedUnlockedSparkIds, ["SP_CRYPT_L2"]);
  assert.equal(
    crypt.afterL1Consumed.turn2CompiledSelectedSparkIds.includes("SP_CRYPT_L2"),
    false,
    "Newly unlocked L2 must NOT be blindly injected before Sync reviews it"
  );
  // Task 2 fix verified: marking L1 expired retains tombstone -> L2 stays blocked across F12 & F14!
  assert.equal(crypt.afterL1ExpiredFixCheck.l1TombstoneRetainedAfterEnforceSlotCaps, true);
  assert.equal(crypt.afterL1ExpiredFixCheck.l1StatusAfterExpire, "expired");
  assert.equal(crypt.afterL1ExpiredFixCheck.spCryptL2EligibleAfterExpire, false);
  assert.deepEqual(crypt.afterL1ExpiredFixCheck.unreviewedUnlockedSparkIds, []);
  assert.equal(crypt.afterL1ExpiredFixCheck.turn2NextD0Action, "keep_blank");
  assert.deepEqual(crypt.afterL1ExpiredFixCheck.turn2CompiledSelectedSparkIds, []);

  // Independent Hotel Lab-Director paper contrast (OPT2_V3 positive observable-only framing)
  assert.equal(tr.hotel.labDirectorPaperContrast.independentOfArmE, true);
  assert.equal(tr.hotel.labDirectorPaperContrast.options.length, 3);
  const opt2 = tr.hotel.labDirectorPaperContrast.options.find(
    (o) => o.optionId === "OPT2_V3_LAB_DIRECTOR_OBSERVABLE_ONLY"
  )!;
  assert.equal(opt2.isHumanUpperBound, true);
  assert.equal(opt2.spoilerClean, true);
  assert.equal(opt2.negativeSecretHintClean, true);
  assert.equal(opt2.prescriptedActionClean, true);
  // Historical R03 B02-IN2 fixture regression assertions ONLY (NOT a generalizable semantic safety detector; never promote to prod)
  assert.ok(opt2.regressionCheckScopeNotice.includes("仅作 R03 历史样本"));
  assert.ok(opt2.regressionCheckScopeNotice.includes("不具备泛化语义安全检测能力"));
  const opt2SparkSection = opt2.guidanceText.split("💡【台前当轮切口")[1] || "";
  assert.ok(opt2SparkSection.length > 0);
  assert.ok(
    !/不得|不可|严禁|私自|私下|别手|尚未|无法证实|未核实|未公开内容|凭空获知|声称|避嫌|退了两步|定死/.test(
      opt2SparkSection
    ),
    "OPT2_V3 B02-IN2 fixture regression check: spark & stance must stay positive and observable-only"
  );
  assert.ok(opt2SparkSection.includes("业内提前招标的风声已传进小研发室"));
  assert.ok(opt2SparkSection.includes("同在套房桌旁的许岚正专注于手头核算文件"));
});

test("R03 Main Task 3: cross-turn B vs E compatibility under identical simulated Sync inputs", () => {
  const ct = runR03CrossTurnCompatibility();
  assert.equal(ct.chains.length, 5);

  for (const chain of ct.chains) {
    assert.ok(chain.simulationDisclosure.includes("模拟输入"));
    // Strict no-backfill exposure invariant across every chain for both B and E
    for (const trace of [chain.originalB, chain.armE]) {
      assert.equal(trace.turn1DeliveredSparkIds.length, 1);
      const deliveredId = trace.turn1DeliveredSparkIds[0];
      assert.equal(trace.turn1ShownCountAfterExposure[deliveredId], 1);
      for (const [undelId, count] of Object.entries(trace.undeliveredSparkShownCounts)) {
        assert.equal(
          count,
          0,
          `Undelivered spark ${undelId} in ${chain.chainId} (${trace.arm}) must NOT have shownCount backfilled`
        );
      }
    }
  }

  // Chain 1: Old House in_progress -> Turn 2 continuation -> Turn 2 consumed
  const c1 = ct.chains.find((c) => c.chainId === "CT-01-OLD-HOUSE-IN-PROGRESS")!;
  assert.equal(c1.originalB.relevanceEvalOnTurn1Fact.relevant, true);
  assert.equal(c1.armE.relevanceEvalOnTurn1Fact.relevant, true);
  assert.equal(c1.originalB.afterTurn1Sync.targetSparkInProgress, true);
  assert.equal(c1.armE.afterTurn1Sync.targetSparkInProgress, true);
  assert.ok(c1.originalB.afterTurn1Sync.targetSparkInProgressSummary.length > 0);
  assert.ok(c1.armE.afterTurn1Sync.targetSparkInProgressSummary.length > 0);
  assert.equal(c1.originalB.turn2Compiled.containsInProgressTag, true);
  assert.equal(c1.armE.turn2Compiled.containsInProgressTag, true);
  assert.equal(c1.originalB.turn2Compiled.containsOldOpeningChoreography, false);
  assert.equal(c1.armE.turn2Compiled.containsOldOpeningChoreography, false);
  // Real downstream discovery: B's opening choreography leaks into deriveFocusLabel, while E gives concrete object anchor
  assert.ok(c1.originalB.afterTurn1Sync.funnelDetail.includes("focus=沈宁手里的竹筛顿了顿"));
  assert.ok(c1.armE.afterTurn1Sync.funnelDetail.includes("focus=廊下旧药箱磕掉漆的木角"));
  // Post wordlist-removal structural scoring: both B and E hit full disjoint-span saturation (relevant=true, score=6 vs 6)
  // without losing inProgressSummary or cross-turn continuation.
  assert.equal(c1.originalB.relevanceEvalOnTurn1Fact.score, 6);
  assert.equal(c1.armE.relevanceEvalOnTurn1Fact.score, 6);
  // Chain 1: Old House — verify corrected involvedEntities ("沈舟", not "沉舟") & cross-turn results
  assert.deepEqual(c1.originalB.afterTurn1Sync.latestFactCuratorFields?.involvedEntities, ["沈舟", "沈宁"]);
  assert.deepEqual(c1.armE.afterTurn1Sync.latestFactCuratorFields?.involvedEntities, ["沈舟", "沈宁"]);
  assert.equal(c1.originalB.afterTurn2Sync?.targetSparkStatus, "consumed");
  assert.equal(c1.armE.afterTurn2Sync?.targetSparkStatus, "consumed");

  // Chain 2: Hotel call replaces SMS (SP_96_4 expired) + epistemic Gate 1 + Curator fields + stance durability
  const c2 = ct.chains.find((c) => c.chainId === "CT-02-HOTEL-CALL-REPLACES-SMS")!;
  assert.equal(c2.originalB.afterTurn1Sync.secondarySparkPresent, false);
  assert.equal(c2.armE.afterTurn1Sync.secondarySparkPresent, false);
  // Gate 1 blocks belief/uncertain/scoped-holders from leaking into public @D0 inProgressSummary
  assert.equal(c2.originalB.afterTurn1Sync.targetSparkInProgressSummary, "");
  assert.equal(c2.armE.afterTurn1Sync.targetSparkInProgressSummary, "");
  // Curator fields preserved cleanly
  const fE = c2.armE.afterTurn1Sync.latestFactCuratorFields!;
  assert.equal(fE.floor, 98);
  assert.equal(fE.swipeId, 0);
  assert.ok(fE.branchSig.length > 0);
  assert.equal(fE.epistemicType, "belief");
  assert.equal(fE.certainty, "uncertain");
  assert.deepEqual(fE.holders, ["周叙", "小研发室负责人"]);
  // Stance durability check: B still leaks one-shot posture into Turn 2 @D0, E does not!
  assert.equal(c2.originalB.turn2Compiled.containsOldOpeningChoreography, true);
  assert.equal(c2.armE.turn2Compiled.containsOldOpeningChoreography, false);

  // Chain 3A: Dock doorway in_progress — E preserves relevance & funnel convergence, removes rigid catchphrase
  const c3a = ct.chains.find((c) => c.chainId === "CT-03A-DOCK-DOORWAY-IN-PROGRESS")!;
  assert.equal(c3a.originalB.relevanceEvalOnTurn1Fact.relevant, true);
  assert.equal(c3a.armE.relevanceEvalOnTurn1Fact.relevant, true);
  assert.equal(c3a.originalB.afterTurn1Sync.funnelMode, "converged");
  assert.equal(c3a.armE.afterTurn1Sync.funnelMode, "converged");
  assert.equal(c3a.originalB.afterTurn1Sync.secondarySparkPrerequisiteMet, false);
  assert.equal(c3a.armE.afterTurn1Sync.secondarySparkPrerequisiteMet, false);
  assert.equal(c3a.originalB.turn2Compiled.containsOldOpeningChoreography, true);
  assert.equal(c3a.armE.turn2Compiled.containsOldOpeningChoreography, false);

  // Chain 3B: Dock SP_102_1 consumed but parallel L1 SP_102_2 still conditionally blocks SP_102_3 on BOTH B and E
  const c3b = ct.chains.find((c) => c.chainId === "CT-03B-DOCK-CONSUMED-PARALLEL-L1-LOCK")!;
  assert.equal(c3b.originalB.afterTurn1Sync.secondarySparkPrerequisiteMet, false);
  assert.equal(c3b.armE.afterTurn1Sync.secondarySparkPrerequisiteMet, false);
  assert.deepEqual(c3b.originalB.afterTurn1Sync.nextD0PickIds, ["SP_102_2"]);
  assert.deepEqual(c3b.armE.afterTurn1Sync.nextD0PickIds, ["SP_102_2"]);

  // Chain 3C: Dock expired-L1 tombstone guard (post Task 2 production fix) prevents false unlock on BOTH B and E
  const c3c = ct.chains.find((c) => c.chainId === "CT-03C-DOCK-EXPIRED-L1-TOMBSTONE-GUARD")!;
  assert.equal(c3c.originalB.afterTurn1Sync.secondarySparkPrerequisiteMet, false);
  assert.equal(c3c.armE.afterTurn1Sync.secondarySparkPrerequisiteMet, false);
  assert.deepEqual(c3c.originalB.afterTurn1Sync.unreviewedUnlockedSparkIds, []);
  assert.deepEqual(c3c.armE.afterTurn1Sync.unreviewedUnlockedSparkIds, []);

  // Sync prompt visibility check passes identically for B and E
  assert.equal(ct.syncPromptVisibilityCheck.oldHouseTurn2SyncPromptHasInProgressB, true);
  assert.equal(ct.syncPromptVisibilityCheck.oldHouseTurn2SyncPromptHasInProgressE, true);
  assert.equal(ct.syncPromptVisibilityCheck.dockTurn2SyncPromptHasInProgressB, true);
  assert.equal(ct.syncPromptVisibilityCheck.dockTurn2SyncPromptHasInProgressE, true);
});

test("R03 Task 1 Item 5: Old House semantically equivalent fact phrasings shift B vs E relevance score delta (lexical surface sensitivity)", () => {
  const contrast = runOldHouseRelevancePhrasingContrast();
  assert.equal(contrast.rows.length, 2);
  const orig = contrast.rows.find((r) => r.phrasingId === "ORIGINAL_REPAIR_WORDING")!;
  const equiv = contrast.rows.find((r) => r.phrasingId === "EQUIVALENT_DUST_CLASP_WORDING")!;

  assert.equal(orig.armB.relevant, true);
  assert.equal(orig.armE.relevant, true);
  assert.equal(equiv.armB.relevant, true);
  assert.equal(equiv.armE.relevant, true);

  // Post wordlist-removal: original wording ties (6 vs 6), while semantically equivalent dust/clasp wording shifts to B (6 vs 5)
  assert.equal(orig.leader, "tie");
  assert.equal(equiv.leader, "B");
  assert.notEqual(orig.leader, equiv.leader);
  assert.notEqual(orig.armE.score - orig.armB.score, equiv.armE.score - equiv.armB.score);
  assert.ok(contrast.antiGamingConclusion.includes("禁止为了刷高该分数"));
});

test("R03 Task 3 (offline prototype only): 3-policy parallel-L1 comparison across 5 cross-genre scenarios", () => {
  const proto = runParallelL1PolicyPrototype();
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

  // 6) Real frozen R02_BRAIN_07 Dock check: if player chose SP_102_2 (2nd L1), even Policy 3 blocks SP_102_3!
  assert.deepEqual(study.realDockFrozenProseCheck.mergedRequiresSparkIds, ["SP_102_1"]);
  assert.equal(study.realDockFrozenProseCheck.whenPlayerTakesSecondL1_Sp102_2.policy1Eligible, false);
  assert.equal(study.realDockFrozenProseCheck.whenPlayerTakesSecondL1_Sp102_2.policy2Eligible, false);
  assert.equal(study.realDockFrozenProseCheck.whenPlayerTakesSecondL1_Sp102_2.policy3Eligible, false);

  // 7) 3-turn initialized Dual-Key cross-turn counterexample (`前置：L1` vs `前置：#1+#2`)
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

  // 8) Bypass-carrier macro closing study: player bypasses original carrier yet satisfies world precondition via another route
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

test("R03 complete offline study aggregator is deterministic with zero mutations", () => {
  const s1 = runCompleteR03OfflineStudy();
  const s2 = runCompleteR03OfflineStudy();
  assert.equal(s1.summaryHash, s2.summaryHash);
});
