import assert from "node:assert/strict";
import test from "node:test";
import {
  SCENARIO_MARKERS,
  runBranchReplay,
  runFullChoiceEvidenceMatrix,
} from "./replay.ts";

test("CE-1 (Counterfactual Choices at CP1 & CP2 — Production + Live-Scene): same present, distinct evidence reaches natural Brain Tick without fake replies or misattribution", async () => {
  const prodRefused = await runBranchReplay("refused_heard", "production");
  const prodAccepted = await runBranchReplay("accepted_heard", "production");
  const prodUnheard = await runBranchReplay("refused_unheard", "production");

  // 1) CP1 (Immediate F6): inside cooldown (2/5 turns), offline potential input probe clearly tagged
  for (const rep of [prodRefused, prodAccepted, prodUnheard]) {
    assert.equal(rep.cp1.floor, 6);
    assert.equal(rep.cp1.wakeup.shouldWake, false);
    assert.equal(rep.cp1.deliveryStatus, "offline_potential_input_only");
    assert.equal(rep.cp1.evidence.inRecentDialogue.hasChoiceAction, true);
    assert.equal(rep.cp1.evidence.inRecentDialogue.hasConfidentialityPromise, true);
    assert.equal(rep.cp1.evidence.inEngineLedger.inFactsTimelineSlice8, true);
    assert.equal(rep.cp1.evidence.inEngineLedger.holdersPresentInPrompt, true);
    // Real display count recorded for broker spark (SP_2_1) shown before F4 and consumed on F4
    assert.equal(rep.cp1.sparkDisplayCounts["SP_2_1"]?.shownCount, 1);
    assert.equal(rep.cp1.sparkDisplayCounts["SP_2_1"]?.status, "consumed");
  }

  // 2) CP2-early (F8 after natural scene shift & new commission topic, turnsSinceBrain=3/5):
  //    fde1ef4 attribution guard MUST NOT credit new commission topic to F4's closed broker card!
  for (const rep of [prodRefused, prodAccepted, prodUnheard]) {
    assert.equal(rep.cp2Early.floor, 8);
    assert.equal(rep.cp2Early.turnsSinceBrain, 3);
    assert.notEqual(
      rep.cp2Early.funnelMode,
      "converged",
      `${rep.branchId}: new commission topic MUST NOT falsely converge on F4's broker spark`
    );
    assert.equal(rep.cp2Early.wakeup.shouldWake, false);
    assert.equal(rep.cp2Early.deliveryStatus, "offline_potential_input_only");
    assert.ok(rep.cp2Early.nextCreationOpportunities.length >= 2);
  }

  // 3) Live-scene runtime (`scripts/scene-playtest/transforms.mjs`) holds back unrelated repair card at CP2-early (F8)
  //    AND contrasts with production on F10 `scene_shifted=true` (production `play_picks`+stale-box converts to
  //    `pendingTopologyChange` piercing cooldown immediately, whereas `live_scene` holds softly until F12 cooldown completes).
  const liveRefused = await runBranchReplay("refused_heard", "live_scene");
  assert.equal(prodRefused.cp2Early.d0StageMode, "play_picks");
  assert.equal(liveRefused.cp2Early.d0StageMode, "live_scene");
  assert.deepEqual(liveRefused.cp2Early.d0SelectedSparkIds, []);
  assert.equal(liveRefused.cp2Early.wakeup.shouldWake, false);
  // F10 (`scene_shifted=true`, turnsSinceBrain=4/5): real scheduling difference between prod and live_scene
  assert.equal(prodRefused.cp2SceneShift.wakeup.shouldWake, true);
  assert.equal(prodRefused.cp2SceneShift.deliveryStatus, "scheduled_live_wakeup");
  assert.equal(liveRefused.cp2SceneShift.wakeup.shouldWake, false);
  // F12 (`turnsSinceBrain=5/5`): live_scene does NOT trap post-cooldown natural wakeup
  assert.equal(liveRefused.cp2Wake.wakeup.shouldWake, true);
  assert.equal(liveRefused.cp2Wake.deliveryStatus, "scheduled_live_wakeup");

  // 4) CP2-wake (F12, turnsSinceBrain=5/5): natural post-cooldown wakeup fires WITHOUT forcing!
  //    All 3 branches share the exact same F8-F12 present (Shen Qing receives Chen Bo's rush commission),
  //    yet `buildBrainTickPrompt` ALREADY carries distinct choice & knowledge-channel evidence!
  for (const rep of [prodRefused, prodAccepted, prodUnheard]) {
    assert.equal(rep.cp2Wake.floor, 12);
    assert.equal(rep.cp2Wake.turnsSinceBrain, 5);
    assert.equal(rep.cp2Wake.wakeup.shouldWake, true);
    assert.equal(rep.cp2Wake.wakeup.kind, "brain_tick");
    assert.equal(rep.cp2Wake.deliveryStatus, "scheduled_live_wakeup");
    assert.equal(rep.cp2Wake.evidence.inRecentDialogue.hasChoiceAction, true);
    assert.equal(rep.cp2Wake.evidence.inEngineLedger.inFactsTimelineSlice8, true);
    assert.equal(rep.cp2Wake.evidence.inEngineLedger.holdersPresentInPrompt, true);
  }

  // Contrast A (refused_heard) vs B (accepted_heard) vs C (refused_unheard) in live Brain Tick prompt
  assert.ok(
    prodRefused.cp2Wake.sections.factsTimelineSection.includes(SCENARIO_MARKERS.REFUSAL_PHRASE)
  );
  assert.ok(
    prodAccepted.cp2Wake.sections.factsTimelineSection.includes(SCENARIO_MARKERS.ACCEPTANCE_PHRASE)
  );
  assert.deepEqual(prodRefused.cp2Wake.evidence.npcAccessibleChannel.recordedFactHolders, [
    SCENARIO_MARKERS.PLAYER_NAME,
    SCENARIO_MARKERS.PARTNER_NAME,
  ]);
  assert.deepEqual(prodUnheard.cp2Wake.evidence.npcAccessibleChannel.recordedFactHolders, [
    SCENARIO_MARKERS.PLAYER_NAME,
    SCENARIO_MARKERS.BROKER_NAME,
  ]);
  assert.equal(
    prodUnheard.cp2Wake.evidence.npcAccessibleChannel.partnerKnowsChoiceAction,
    false
  );
  assert.equal(
    prodUnheard.cp2Wake.evidence.inRecentDialogue.hasPartnerAbsenceCue,
    true
  );

  // Clean separation: knowing player refused != knowing why player refused (honest Sync does NOT smear motive)
  assert.equal(prodRefused.cp2Wake.evidence.backstageOnly.unspokenMotivePresentInRecentUserText, true);
  assert.equal(prodRefused.cp2Wake.evidence.backstageOnly.unspokenMotiveSmearedIntoSyncFact, false);
  assert.equal(prodRefused.cp2Wake.evidence.npcAccessibleChannel.partnerKnowsUnspokenMotive, false);
});

test("CE-2 (First Loss Points — Sync Layer & Single-Record Holder Collision): Sync omission, private-motive smearing, and same-floor dual-holder collision cannot be guessed back by backend", async () => {
  const omitted = await runBranchReplay("weak_sync_omitted_refusal", "production");
  const smeared = await runBranchReplay("weak_sync_smeared_motive", "production");
  const sameFloorCollision = await runBranchReplay("refused_unheard_same_floor", "production");

  // 1) Sync omits the refusal -> engine ledger immediately lacks refusal (at CP1/CP2 only recent prose saves it; at CP3 it vanishes!)
  assert.equal(
    omitted.cp2Wake.evidence.inEngineLedger.choiceFactLineText.includes(
      SCENARIO_MARKERS.REFUSAL_PHRASE
    ),
    false,
    "When Sync omits the refusal, backend ledger cannot reconstruct it"
  );
  assert.equal(
    omitted.cp2Wake.evidence.inRecentDialogue.hasChoiceAction,
    true,
    "At CP2, raw recent prose still masks Sync omission temporarily"
  );
  assert.equal(
    omitted.cp3Aged.evidence.inRecentDialogue.hasChoiceAction,
    false,
    "Once F4 naturally rolls out of 16-message recent window at CP3, Sync omission becomes total loss"
  );
  assert.equal(
    omitted.cp3Aged.sections.historySection.includes(SCENARIO_MARKERS.REFUSAL_PHRASE),
    false
  );

  // 2) Sync smears unspoken player motive into shared fact_line -> backend preserves the smeared claim verbatim
  assert.equal(
    smeared.cp2Wake.evidence.backstageOnly.unspokenMotiveSmearedIntoSyncFact,
    true
  );
  assert.ok(
    smeared.cp2Wake.sections.factsTimelineSection.includes(
      SCENARIO_MARKERS.UNSPOKEN_MOTIVE_REFUSE
    ),
    "Once Sync smears unspoken motive into fact_line + shared holders, backend delivers it as shared fact"
  );

  // 3) Same-floor two-event holder collision: one `fact_holders` array cannot assign [陆河,韩五] to refusal
  //    and [陆河,沈青] to confidentiality promise independently -> `沈青` gets merged into F4's flat holders list!
  assert.equal(
    sameFloorCollision.cp2Wake.evidence.npcAccessibleChannel.recordedFactHolders.includes(
      SCENARIO_MARKERS.PARTNER_NAME
    ),
    true,
    "Single-record per-floor Sync schema collapses distinct-holder clauses into one flat `fact_holders` array"
  );
});

test("CE-3 (Natural Long-Horizon Aging WITHOUT Manual Context Deletion): proves exact first backend loss at F24 (`historyText` strips `holders`), `<summary>` suppression, and 48-turn `recentFacts` eviction", async () => {
  const refusedAged = await runBranchReplay("refused_heard", "production", {
    checkSummarySuppression: true,
    check48PlusEviction: true,
  });
  const unheardAged = await runBranchReplay("refused_unheard", "production");

  // 1) At F24 (after 6 genuine routine rounds, ZERO manual deletion), F4 naturally rolls out of:
  //    - `ctx.recentTurns` (default 100k tok -> recentTurnLimit = 16 -> keeps F9..F24)
  //    - `② 本阶段进展轨迹` (`recentFacts.slice(-8)`)
  assert.equal(unheardAged.cp3Aged.floor, 24);
  assert.ok(unheardAged.cp3Aged.evidence.inRecentDialogue.earliestRecentFloor > 4);
  assert.equal(unheardAged.cp3Aged.evidence.inRecentDialogue.hasChoiceAction, false);
  assert.equal(unheardAged.cp3Aged.evidence.inEngineLedger.inFactsTimelineSlice8, false);
  assert.equal(unheardAged.cp3Aged.evidence.inEngineLedger.inHistoryArchiveFallback, true);

  // 2) EXACT BACKEND LOSS POINT IN `nde-v5/prompts.ts` L1012:
  //    `historyText` formats aged `recentFacts` as bare `[F4 场记归档] ${f.fact}` instead of `formatLedgerFactLine(f)` ->
  //    structured `holders` (`知情/持有者：陆河、韩五`) is STRIPPED right when raw prose exits the window!
  assert.equal(
    unheardAged.cp3Aged.evidence.inEngineLedger.holdersStrippedInHistoryFallback,
    true,
    "F4 aged into historyText MUST expose the exact `holders` metadata strip in prompts.ts L1012"
  );
  assert.equal(unheardAged.cp3Aged.evidence.inEngineLedger.holdersPresentInPrompt, false);
  assert.ok(
    unheardAged.cp3Aged.sections.historySection.includes("[F4 场记归档]"),
    "F4 text survives in historyText, but without structured holders/epistemic tags"
  );

  // 3) Coarse SillyTavern `<summary>` tag on F4 suppresses `[F4 场记归档]` (`prompts.ts` L1008)
  assert.equal(
    refusedAged.summarySuppressionAtCp3?.choiceFactSuppressedBySummary,
    true,
    "A coarse <summary> on F4 suppresses the Sync fact_line fallback in historyText"
  );

  // 4) Natural advancement past `SLOT_CAPS.MAX_RECENT_FACTS` (48 Sync turns) without Brain archiving to `dormantFacts`
  assert.equal(refusedAged.longHorizonEvictionAt48Plus?.totalSyncTurnsApplied, 51);
  assert.equal(refusedAged.longHorizonEvictionAt48Plus?.choiceFloorStillInRecentFacts, false);
  assert.equal(refusedAged.longHorizonEvictionAt48Plus?.choiceFloorStillInBrainPrompt, false);
});

test("CE-4 (Curator Recovery, Pre-Choice Rollback Zero-Leak, & Honest Boundary): Curator retrieves F4 verbatim at F24, leaks 0 future at F2, strips secrets, and exposes why it is NOT yet a Brain NPC-memory bridge", async () => {
  const { productionReports } = await runFullChoiceEvidenceMatrix();

  for (const branchId of ["refused_heard", "accepted_heard", "refused_unheard"] as const) {
    const audit = productionReports[branchId].curatorAudit;

    // 1) At F24 (when Brain has lost raw F4 prose), Curator CAN recover F4 via both snapshot & SillyTavern JSONL
    assert.equal(audit.canRetrieveAtQueryFloor, true);
    assert.equal(audit.jsonlImportCanRetrieveAtQueryFloor, true);
    assert.ok(
      audit.retrievedChoiceFloors.includes(4),
      `${branchId}: Curator must retrieve exact choice floor F4`
    );

    // 2) Explicitly separated: retrievable in Curator != fed to Brain
    assert.equal(audit.fedToBrain, false);

    // 3) Rolling back to F2 (before F4 happened) MUST return ZERO future hits
    assert.equal(audit.rollbackHitsBeforeChoice, 0);
    assert.equal(audit.jsonlRollbackHitsBeforeChoice, 0);
    assert.ok(audit.rollbackDeferredFutureCount > 0);

    // 4) Backstage vault secret NEVER leaks into Curator player-safe projection
    assert.deepEqual(audit.backstageSecretLeaks, []);

    // 5) Honest Curator boundaries documented empirically:
    //    - Track A firewall strips backend NPC `holders` (F4 assistant fact has `[]`; F3 user turn has only PC `["陆河"]`,
    //      NEVER NPC holders like `沈青`/`韩五` — so Curator does NOT maintain a per-NPC knowledge graph)
    //    - Untagged unspoken inner motive inside raw player input (F3) remains inside `player_direct` user text ->
    //      safe for the player's own chronicle, NOT safe to hand blindly to an NPC as NPC-known fact!
    const allTrackAHolders = audit.retrievedHoldersFromTrackA.flat();
    assert.equal(
      allTrackAHolders.includes(SCENARIO_MARKERS.PARTNER_NAME) ||
        allTrackAHolders.includes(SCENARIO_MARKERS.BROKER_NAME),
      false,
      "Curator Track A strips backend NPC `holders` rather than maintaining a per-NPC knowledge graph"
    );
    assert.equal(
      audit.unspokenMotiveVisibleInPlayerDirectUserTurn,
      true,
      "Untagged player inner thought in F3 user text appears in player_direct chronicle turn (must NEVER be handed raw to NPC)"
    );
  }
});
