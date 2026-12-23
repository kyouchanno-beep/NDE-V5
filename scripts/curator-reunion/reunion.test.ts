import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { projectChronicleAtFloor } from "../../curator/chronicle";
import {
  auditPayloadForSecretLeaks,
  buildPlayerSafeChronicleInput,
  computeProductionStateDigest,
} from "../../curator/isolation";
import { updateReunionCandidateStatus } from "../../curator/offscreen";
import {
  buildReunionBridgePacket,
  resolveChroniclePresenceAtFloor,
} from "./reunion-bridge";
import {
  ALL_SECRET_MARKERS,
  BLUE_SLUICE_CHAR_NAME,
  BLUE_SLUICE_SECRET_MARKERS,
  createBlueSluiceSourceBundle,
  runCompleteBlueSluicePrototype,
} from "./scenario";

describe("V5.4 Build D · Curator 离场到重逢离线原型（scripts/curator-reunion）", () => {
  it("CR-1 离开时（F0–F6）：三层信息物理分离，保留独立私事，幕后秘密零泄漏", () => {
    const bundle = runCompleteBlueSluicePrototype();
    const safeInput = buildPlayerSafeChronicleInput(bundle.departureSource, { asOfFloor: 6 });
    const viewF6 = projectChronicleAtFloor(bundle.departureChronicleStore, 6);

    // 1. Backstage secrets & unoccurred plans have ZERO leaks in safeInput, store, and F6 projection
    assert.deepEqual(auditPayloadForSecretLeaks(safeInput, ALL_SECRET_MARKERS), []);
    assert.deepEqual(
      auditPayloadForSecretLeaks(bundle.departureChronicleStore, ALL_SECRET_MARKERS),
      []
    );
    assert.deepEqual(auditPayloadForSecretLeaks(viewF6, ALL_SECRET_MARKERS), []);

    // 2. Epistemic tier separation:
    //    - F1 player input -> pc_known
    //    - F2 cutaway (old copper shears for Xiao Dou, unrelated to PC) -> reader_observed (NOT pc_known)
    //    - F4 Chen Shen rumor -> npc_belief with explicit holder "陈婶"
    const f1Events = viewF6.events.filter((e) => e.floor === 1);
    assert.ok(f1Events.some((e) => e.epistemicTier === "pc_known"));

    const f2Cutaway = viewF6.events.find((e) => e.floor === 2 && e.summary.includes("老铜剪"));
    assert.ok(f2Cutaway, "F2 读者旁观切镜（给小豆留老铜剪）应保留在玩家绘卷中");
    assert.equal(f2Cutaway.epistemicTier, "reader_observed");

    const f4Rumor = viewF6.events.find((e) => e.floor === 4 && e.summary.includes("张记"));
    assert.ok(f4Rumor, "F4 陈婶主观猜测应保留在公开视图中");
    assert.equal(f4Rumor.epistemicTier, "npc_belief");
    assert.deepEqual(f4Rumor.holders, ["陈婶"]);

    // 3. Backstage-only dormant fact & unoccurred plan are withheld / stripped
    assert.ok(
      bundle.departureChronicleStore.withheldFactsAudit.some((w) => w.id === "F_F2_HIDDEN_PAWN"),
      "未在正文公开的后台典当银簪事实必须进入 withheldFactsAudit"
    );
    assert.ok(
      bundle.departureChronicleStore.strippedBackstageStats.backstageVaultChars > 0,
      "backstageVault 必须在输入防火墙被剥离"
    );
    assert.ok(
      bundle.departureChronicleStore.strippedBackstageStats.unlandedSparksStripped >= 1,
      "未落地切口必须在输入防火墙被剥离"
    );

    // 4. Explicit presence confirmation at F4 (never inferred from floor count)
    assert.equal(
      resolveChroniclePresenceAtFloor(bundle.departureChronicleStore, BLUE_SLUICE_CHAR_NAME, 6),
      "explicitly_offscreen"
    );
  });

  it("CR-2 离场期间：三类人物就绪区分（充分 / 缺材料留白 / 路人略过）与手工提案隔离回执", () => {
    const bundle = runCompleteBlueSluicePrototype();
    const { derivedReport, actorMatrix } = bundle.readinessAudit;

    // Real deriveOffscreenContextFromSnapshot honestly keeps whereaboutsKnown === false (no structured presence field in NdeV5State)
    assert.equal(derivedReport.overallReadiness, "materials_ready_whereabouts_pending");
    assert.ok(derivedReport.actors.every((a) => a.whereaboutsKnown === false));

    // Three-way distinction: Song He (sufficient), Zhou Ke (insufficient -> abstain), Zhao Bo (passerby -> quiet_skip)
    const songHeRow = actorMatrix.find((r) => r.actorName === BLUE_SLUICE_CHAR_NAME);
    const zhouKeRow = actorMatrix.find((r) => r.actorName === "周客");
    const zhaoBoRow = actorMatrix.find((r) => r.actorName === "赵伯");

    assert.ok(songHeRow);
    assert.equal(songHeRow.bucket, "sufficient_for_simulation");
    assert.equal(songHeRow.recommendedAction, "simulate");

    assert.ok(zhouKeRow);
    assert.equal(zhouKeRow.bucket, "insufficient_materials_abstain");
    assert.equal(zhouKeRow.recommendedAction, "cannot_simulate");

    assert.ok(zhaoBoRow);
    assert.equal(zhaoBoRow.bucket, "no_update_needed_quiet_skip");
    assert.equal(zhaoBoRow.recommendedAction, "quiet_skip");

    // Manual offscreen proposal flows through commitOffscreenSimulationProposal with zero production mutation
    const latestRun = bundle.offscreenStoreAfterManualProposal.runs[0];
    assert.ok(latestRun);
    assert.equal(latestRun.runMode, "offline_demo_mock");
    assert.equal(latestRun.isolationReceipt.productionStateMutated, false);
    assert.deepEqual(latestRun.isolationReceipt.writtenProductionFields, []);
    assert.ok(
      latestRun.evolutions.every(
        (ev) => ev.epistemicTier === "backstage_unrevealed" && ev.promotedToChronicle === false
      )
    );
    assert.ok(
      latestRun.reunionCandidates.every((c) => c.reviewStatus === "quarantined_draft")
    );
  });

  it("CR-3 可能重逢：正常路径、提前回去撤下原候选、逾期未赴约切换后果、以及改状态不等于事情发生", () => {
    const bundle = runCompleteBlueSluicePrototype();

    // 3A. Normal reunion (Day 6, clock 3/4 ticking, window_open)
    const normalOpen = bundle.normalBridge.brainPrivatePackets.find(
      (p) => p.candidateId === "CAND_REUNION_WINDOW_OPEN"
    );
    const normalMissed = bundle.normalBridge.brainPrivatePackets.find(
      (p) => p.candidateId === "CAND_REUNION_WINDOW_MISSED"
    );
    assert.ok(normalOpen && normalMissed);
    assert.equal(normalOpen.bridgeStatus, "eligible_for_brain_review");
    assert.equal(normalOpen.needsReReview, false);
    assert.equal(normalMissed.bridgeStatus, "withdrawn_premise_invalidated");
    assert.equal(normalOpen.safetyGuarantees.directToD0, false);
    assert.equal(normalOpen.safetyGuarantees.forcesNpcOnstage, false);
    assert.equal(normalOpen.safetyGuarantees.reviewStatusChangeMeansOccurred, false);

    // Player view BEFORE reunion has zero backstage context & zero offscreen bulletin
    assert.equal(bundle.normalBridge.playerVisibleView.offscreenBulletinDeliveredToPlayer, false);
    assert.equal(bundle.normalBridge.playerVisibleView.secretLeakAudit.passed, true);
    assert.deepEqual(
      auditPayloadForSecretLeaks(bundle.normalBridge.playerVisibleView, [
        BLUE_SLUICE_SECRET_MARKERS.pawnedHairpin,
        BLUE_SLUICE_SECRET_MARKERS.leaseCoercion,
        "新扎的青竹晾架",
        "刚摆完出师饭",
      ]),
      []
    );

    // 3B. Counterfactual 1: Early return (Day 2, clock 1/4, returned_early) -> ACTUAL CODE withdraws Day-6 candidate!
    const earlyOpen = bundle.earlyReturnBridge.brainPrivatePackets.find(
      (p) => p.candidateId === "CAND_REUNION_WINDOW_OPEN"
    );
    assert.ok(earlyOpen);
    assert.equal(earlyOpen.branchValidation.ok, true, "同分支前提校验应命中前提失效而非分支分叉");
    assert.equal(earlyOpen.bridgeStatus, "withdrawn_premise_invalidated");
    assert.equal(earlyOpen.needsReReview, true);
    assert.ok(
      earlyOpen.premiseChecks.some((p) => p.premiseId === "PREM_OPEN_ELAPSED" && !p.passed),
      "离镇仅 2 天必须触发 elapsed_days_range 前提失效"
    );
    assert.ok(
      earlyOpen.premiseChecks.some((p) => p.premiseId === "PREM_OPEN_CLOCK" && !p.passed),
      "时钟 1/4 必须触发 clock_state 前提失效"
    );

    // 3C. Counterfactual 2: Missed appointment (Day 11, clock 4/4 triggered, missed_window)
    const missedOpen = bundle.missedAppointmentBridge.brainPrivatePackets.find(
      (p) => p.candidateId === "CAND_REUNION_WINDOW_OPEN"
    );
    const missedCost = bundle.missedAppointmentBridge.brainPrivatePackets.find(
      (p) => p.candidateId === "CAND_REUNION_WINDOW_MISSED"
    );
    assert.ok(missedOpen && missedCost);
    assert.equal(missedOpen.bridgeStatus, "withdrawn_premise_invalidated");
    assert.equal(missedCost.bridgeStatus, "eligible_for_brain_review");
    assert.equal(missedCost.participationPolicy, "irreversible_cost");

    // 3D. Premise interruption: hardLedger invalidated withdraws preserve_entry candidate too!
    const brokenLedgerSource = createBlueSluiceSourceBundle({
      clockProgress: 3,
      clockStatus: "ticking",
      hardLedgerStatus: "invalidated",
    });
    const brokenBridge = buildReunionBridgePacket({
      liveSource: brokenLedgerSource,
      chronicleStore: bundle.departureChronicleStore,
      offscreenStore: bundle.offscreenStoreAfterManualProposal,
      bindings: bundle.bindings,
      liveContext: { elapsedDays: 6, appointmentState: "window_open" },
      viewFloor: 6,
      secretMarkers: ALL_SECRET_MARKERS,
    });
    const brokenOpen = brokenBridge.brainPrivatePackets.find(
      (p) => p.candidateId === "CAND_REUNION_WINDOW_OPEN"
    );
    assert.equal(brokenOpen?.bridgeStatus, "withdrawn_premise_invalidated");
    assert.ok(
      brokenOpen?.premiseChecks.some((p) => p.premiseId === "PREM_OPEN_LEDGER" && !p.passed)
    );

    // 3E. Changing Track B reviewStatus -> approved_for_future_brain does NOT mutate state or mark event occurred!
    const digestBefore = computeProductionStateDigest(bundle.departureSource.state);
    const approvedStore = updateReunionCandidateStatus(
      bundle.offscreenStoreAfterManualProposal,
      "CAND_REUNION_WINDOW_OPEN",
      "approved_for_future_brain"
    );
    const afterApprove = buildReunionBridgePacket({
      liveSource: bundle.departureSource,
      chronicleStore: bundle.departureChronicleStore,
      offscreenStore: approvedStore,
      bindings: bundle.bindings,
      liveContext: { elapsedDays: 6, appointmentState: "window_open" },
      viewFloor: 6,
      secretMarkers: ALL_SECRET_MARKERS,
    });
    assert.equal(afterApprove.productionStateMutated, false);
    assert.equal(computeProductionStateDigest(bundle.departureSource.state), digestBefore);
    const approvedPkt = afterApprove.brainPrivatePackets.find(
      (p) => p.candidateId === "CAND_REUNION_WINDOW_OPEN"
    );
    assert.equal(approvedPkt?.trackBReviewStatus, "approved_for_future_brain");
    assert.equal(approvedPkt?.bridgeStatus, "eligible_for_brain_review");
    assert.equal(
      afterApprove.playerVisibleView.chronicleProjection.events.length,
      bundle.normalBridge.playerVisibleView.chronicleProjection.events.length
    );
  });

  it("CR-4 分支切换、删楼回滚与 Swipe 重抽：旧候选与旧 Patch 全部拦截，绝不串线", () => {
    const { branchIsolationChecks } = runCompleteBlueSluicePrototype();

    // Branch switch
    assert.equal(branchIsolationChecks.stalePatchRejectedOnBranchSwitch, true);
    for (const pkt of branchIsolationChecks.branchSwitch.brainPrivatePackets) {
      assert.equal(pkt.bridgeStatus, "withdrawn_branch_diverged");
      assert.equal(pkt.branchValidation.outcome, "rejected_binding_mismatch");
    }

    // Floor rollback (F6 -> F3)
    assert.equal(branchIsolationChecks.stalePatchRejectedOnRollback, true);
    for (const pkt of branchIsolationChecks.floorRollback.brainPrivatePackets) {
      assert.equal(pkt.bridgeStatus, "withdrawn_branch_diverged");
      assert.equal(pkt.branchValidation.outcome, "rejected_floor_rollback");
    }

    // Swipe reroll (F6 swipeId 0 -> 1)
    assert.equal(branchIsolationChecks.stalePatchRejectedOnSwipeReroll, true);
    for (const pkt of branchIsolationChecks.swipeReroll.brainPrivatePackets) {
      assert.equal(pkt.bridgeStatus, "withdrawn_branch_diverged");
      assert.equal(pkt.branchValidation.outcome, "rejected_swipe_mismatch");
    }
  });

  it("CR-5 实际露面后（F7–F8）：公开重采只确认公开变化，传闻留来源，秘密零泄漏，防倒灌与零写回", () => {
    const bundle = runCompleteBlueSluicePrototype();
    const audit = bundle.postReunionAudit;

    // 1. Production state completely untouched
    assert.equal(audit.productionStateMutated, false);
    assert.equal(audit.productionStateDigestBefore, audit.productionStateDigestAfter);

    // 2. Zero secret leaks across safeInput, store, F2, F6, AND F8!
    assert.equal(audit.secretAudits.totalLeaks, 0);
    assert.deepEqual(audit.secretAudits.safeInput, []);
    assert.deepEqual(audit.secretAudits.chronicleStore, []);
    assert.deepEqual(audit.secretAudits.earlyView, []);
    assert.deepEqual(audit.secretAudits.preReunionView, []);
    assert.deepEqual(audit.secretAudits.postReunionView, []);

    // 3. Anti-backflow across F2 / F6 / F8 observation points
    assert.equal(audit.antiBackflowChecks.reunionEventsInEarlyView, 0);
    assert.equal(audit.antiBackflowChecks.reunionEventsInPreReunionView, 0);
    assert.ok(audit.antiBackflowChecks.reunionEventsInPostReunionView >= 2);
    assert.equal(audit.antiBackflowChecks.promiseOpenAtPreReunion, true);
    assert.equal(audit.antiBackflowChecks.promiseResolvedAtPostReunion, true);

    // 4. Both F4 & F8 Chen Shen rumors stay strictly `npc_belief` with explicit holder "陈婶"
    //    while F8 objective public reunion observations remain `reader_observed`!
    assert.equal(audit.attributedRumorEvents.length, 2);
    for (const r of audit.attributedRumorEvents) {
      assert.equal(r.epistemicTier, "npc_belief");
      assert.deepEqual(r.holders, ["陈婶"]);
    }
    const f8PublicYard = audit.newlyConfirmedPublicEvents.find(
      (e) => e.id === "F_F8_PUBLIC_REUNION"
    );
    const f8Rumor = audit.newlyConfirmedPublicEvents.find(
      (e) => e.id === "F_F8_CHENSHEN_NEW_RUMOR"
    );
    assert.ok(f8PublicYard && f8Rumor);
    assert.equal(f8PublicYard.epistemicTier, "reader_observed");
    assert.equal(f8Rumor.epistemicTier, "npc_belief");
    assert.ok(f8Rumor.summary.includes("大铜锅"));
    assert.equal(f8Rumor.summary.includes("青竹晾架"), false);

    // 5. Landed candidate cleanly closes out as `resolved_in_public_prose`
    const landedPkt = audit.postReunionBridgeEvaluation.brainPrivatePackets.find(
      (p) => p.candidateId === "CAND_REUNION_WINDOW_OPEN"
    );
    assert.equal(landedPkt?.bridgeStatus, "resolved_in_public_prose");

    // 6. Song He presence history at F6 vs F8 respects temporal anti-backflow
    const viewF6 = projectChronicleAtFloor(bundle.postReunionChronicleStore, 6);
    const viewF8 = projectChronicleAtFloor(bundle.postReunionChronicleStore, 8);
    const songHeF6 = viewF6.characters.find((c) => c.canonicalName === BLUE_SLUICE_CHAR_NAME);
    const songHeF8 = viewF8.characters.find((c) => c.canonicalName === BLUE_SLUICE_CHAR_NAME);
    assert.equal(songHeF6?.presenceStatus, "explicitly_offscreen");
    assert.equal(songHeF8?.presenceStatus, "explicitly_onstage");
  });

  it("CR-6 玩家绘卷随当前聊天切换，剔除旧档注释、原句、楼层与时标", () => {
    const { branchIsolationChecks, departureChronicleStore } = runCompleteBlueSluicePrototype();
    const { branchSwitch, floorRollback, swipeReroll } = branchIsolationChecks;
    for (const result of [branchSwitch, floorRollback, swipeReroll]) {
      const view = result.playerVisibleView;
      const projection = view.chronicleProjection;
      assert.equal(result.productionStateMutated, false);
      assert.equal(view.inWorldTimeAnchor, "");
      assert.equal(projection.promises.length, 0);
      assert.equal(projection.deferredFutureRevealCount, 0);
      assert.ok(projection.events.every(e => e.sourceKind === "direct_prose_turn"));
      assert.deepEqual(auditPayloadForSecretLeaks(view, ALL_SECRET_MARKERS), []);
    }
    const cross = branchSwitch.playerVisibleView.chronicleProjection;
    assert.ok(cross.events.length > 0);
    assert.ok(cross.events.every(e => e.branchSig !== departureChronicleStore.anchorFingerprint.branchSig));
    const rollback = floorRollback.playerVisibleView;
    assert.equal(rollback.maxFloor, 3);
    assert.equal(rollback.chronicleProjection.maxFloor, 3);
    assert.ok(rollback.chronicleProjection.events.every(e => e.floor <= 3));
    const swipe = swipeReroll.playerVisibleView.chronicleProjection;
    const newTurn = swipe.events.find(e => e.floor === 6);
    assert.equal(newTurn?.swipeId, 1);
    assert.equal(newTurn.evidenceQuote, createBlueSluiceSourceBundle({ rerollFloor6Swipe: true }).chat[6].mes);
    assert.ok(!JSON.stringify(swipe).includes("连日打桩锯木"));
  });

  it("CR-7 无候选也独立验库，旧楼改写、公开账变化、空聊天均不沿用旧绘卷", () => {
    const bundle = runCompleteBlueSluicePrototype();
    const read = (liveSource: typeof bundle.departureSource, viewFloor?: number) => buildReunionBridgePacket({
      liveSource,
      viewFloor,
      chronicleStore: bundle.departureChronicleStore,
      offscreenStore: bundle.offscreenStoreAfterManualProposal,
      bindings: [],
      liveContext: { elapsedDays: 6, appointmentState: "window_open" },
    }).playerVisibleView;
    const edited = createBlueSluiceSourceBundle();
    edited.chat[1].mes = "我在渡口等船。";
    const afterEdit = read(edited).chronicleProjection;
    assert.equal(afterEdit.events.find(e => e.floor === 1)?.evidenceQuote, edited.chat[1].mes);
    assert.equal(afterEdit.promises.length, 0);
    const revised = createBlueSluiceSourceBundle();
    revised.state.micro.recentFacts = [];
    assert.equal(read(revised).chronicleProjection.promises.length, 0);
    const renamed = createBlueSluiceSourceBundle();
    renamed.chat[6].extra = { __curatorFloorMeta: { speakerName: "工头", swipeCount: 3 } };
    const attribution = read(renamed).chronicleProjection.events.at(-1);
    assert.equal(attribution?.speakerName, "工头");
    assert.equal(attribution?.swipeCount, 3);
    const empty = read({ ...bundle.departureSource, chat: [] });
    assert.equal(empty.maxFloor, 0);
    assert.equal(empty.inWorldTimeAnchor, "");
    assert.deepEqual(empty.chronicleProjection.events, []);
    assert.deepEqual(empty.chronicleProjection.characters, []);
    assert.equal(read(bundle.departureSource).chronicleProjection.promises[0].status, "open");
    const appended = read(bundle.postReunionSource, 6);
    assert.equal(appended.chronicleProjection.promises[0].status, "open");
    assert.equal(appended.inWorldTimeAnchor, "");
    assert.equal(read(bundle.postReunionSource).chronicleProjection.events.at(-1)?.floor, 8);
  });

  it("CR-8 同源回看保留当时的约定、传闻和出处，整份视图不预告 F8", () => {
    const bundle = runCompleteBlueSluicePrototype();
    const liveSource = bundle.postReunionSource;
    const chronicleStore = bundle.postReunionChronicleStore;
    const original = structuredClone(chronicleStore);
    for (const viewFloor of [2, 6, 8]) {
      const view = buildReunionBridgePacket({
        liveSource, chronicleStore, viewFloor, bindings: [],
        offscreenStore: bundle.offscreenStoreAfterManualProposal,
        liveContext: { elapsedDays: 6, appointmentState: "window_open" },
      }).playerVisibleView;
      const { promises, events } = view.chronicleProjection;
      assert.equal(view.viewFloor, viewFloor);
      assert.equal(view.maxFloor, viewFloor);
      assert.equal(view.chronicleProjection.maxFloor, viewFloor);
      assert.equal(view.chronicleProjection.deferredFutureRevealCount, 0);
      assert.equal(view.inWorldTimeAnchor, viewFloor < 8 ? "" : liveSource.state.micro.inWorldTimeAnchor);
      assert.equal(promises[0].status, viewFloor < 8 ? "open" : "fulfilled");
      assert.equal(promises[0].observedUpToFloor, viewFloor);
      assert.ok(promises[0].evidenceQuote && liveSource.chat[1].mes?.includes(promises[0].evidenceQuote));
      if (viewFloor >= 4) {
        const rumor = events.find(e => e.floor === 4);
        assert.equal(rumor?.epistemicTier, "npc_belief");
        assert.deepEqual(rumor.holders, ["陈婶"]);
      }
      if (viewFloor < 8) {
        assert.deepEqual(auditPayloadForSecretLeaks(view, [
          "再等你两天", "把黄铜镇纸顺手递回", "新扎的青竹晾架",
          chronicleStore.anchorFingerprint.branchSig, liveSource.state.micro.inWorldTimeAnchor,
        ]), []);
      }
    }
    assert.deepEqual(chronicleStore, original);
    assert.equal(bundle.earlyReturnBridge.playerVisibleView.inWorldTimeAnchor, "立秋前六日·午后（离镇仅2日提前返镇）");
  });
});
