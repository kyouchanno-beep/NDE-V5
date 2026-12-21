import assert from "node:assert/strict";
import test from "node:test";
import { buildEvalSnapshotV1 } from "../nde-v5/snapshot-export";
import { harvestContext } from "../nde-v5/harvester";
import { createDefaultApiSettings, evaluateBrainWakeup } from "../nde-v5/state";
import {
  auditPayloadForSecretLeaks,
  buildPlayerSafeChronicleInput,
  computeChronicleFingerprint,
  computeProductionStateDigest,
  extractCuratorChatTurns,
  validateAsyncCommitAgainstLiveTimeline,
} from "./isolation";
import {
  compactChronicleStore,
  correctChronicleEventOverride,
  importEvalSnapshotForCurator,
  ingestChronicleBaseline,
  measureChronicleFootprint,
  mergeCharacterAliasOverride,
  projectChronicleAtFloor,
  simulateOfflineChronicleCuration,
  toggleBookmarkChronicleEvent,
  toggleHideChronicleEvent,
} from "./chronicle";
import {
  createInitialOffscreenStore,
  evaluateOffscreenAttention,
  runIsolatedOffscreenSimulation,
  updateReunionCandidateStatus,
} from "./offscreen";
import {
  createMistHarborScenario,
  createRainyBookshopScenario,
} from "./demo-fixtures";

test("1. Input-side physical zero-secret isolation across Track A inputs, prompts, store, and views", () => {
  for (const scenario of [createMistHarborScenario(), createRainyBookshopScenario()]) {
    const markers = scenario.auditSecretMarkers || [];
    assert.ok(markers.length > 0, "fixture must define secret markers for leak audit");

    const { store, safeInput } = ingestChronicleBaseline(scenario);
    const curated = simulateOfflineChronicleCuration(scenario, store);
    const view = projectChronicleAtFloor(curated.store, curated.store.latestObservedFloor);

    // Physical firewall must strip backstageVault, seed secrets, clock secrets, hardLedger verdicts, sparks & plans
    assert.ok(safeInput.strippedBackstageStats.backstageVaultChars > 0);
    assert.deepEqual(
      auditPayloadForSecretLeaks(safeInput, markers),
      [],
      "PlayerSafeChronicleInput leaked backstage secret"
    );
    assert.deepEqual(
      auditPayloadForSecretLeaks(curated.promptPreview, markers),
      [],
      "Track A Curator prompt leaked backstage secret"
    );
    assert.deepEqual(
      auditPayloadForSecretLeaks(curated.store, markers),
      [],
      "WorldChronicleStore leaked backstage secret"
    );
    assert.deepEqual(
      auditPayloadForSecretLeaks(view, markers),
      [],
      "Projected Chronicle view leaked backstage secret"
    );
  }
});

test("2. 5-tier epistemic separation: npc_belief stays distinct and planned_unoccurred is excluded", () => {
  const scenario = createMistHarborScenario();
  const { store, safeInput } = ingestChronicleBaseline(scenario);

  // EV_F26_PLAN has epistemicType === "plan" -> must be stripped as planned_unoccurred
  assert.equal(safeInput.strippedBackstageStats.unoccurredPlansStripped, 1);
  assert.equal(
    store.events.some((e) => e.id === "EV_F26_PLAN"),
    false,
    "Unoccurred plan must never be written into World Chronicle history"
  );

  // EV_F14_1 is Gu Mingwei's misreading -> must stay npc_belief with holder preserved
  const beliefEv = store.events.find((e) => e.id === "EV_F14_1");
  assert.ok(beliefEv, "Expected EV_F14_1 in baseline Chronicle");
  assert.equal(beliefEv.epistemicTier, "npc_belief");
  assert.deepEqual(beliefEv.holders, ["顾明微"]);

  // Filter strictly by npc_belief vs pc_known
  const beliefOnly = projectChronicleAtFloor(store, 26, { epistemicFilter: "npc_belief" });
  assert.ok(beliefOnly.events.every((e) => e.epistemicTier === "npc_belief"));
  assert.ok(beliefOnly.events.some((e) => e.id === "EV_F14_1"));

  const pcOnly = projectChronicleAtFloor(store, 26, { epistemicFilter: "pc_known" });
  assert.ok(pcOnly.events.every((e) => e.epistemicTier === "pc_known"));
  assert.equal(
    pcOnly.events.some((e) => e.id === "EV_F14_1"),
    false
  );
});

test("3. Time-replay revealedAtFloor anti-backflow prevents late identity reveals from leaking into early floors", () => {
  const scenario = createMistHarborScenario();
  const { store } = ingestChronicleBaseline(scenario);
  const curated = simulateOfflineChronicleCuration(scenario, store);

  // At F24+, 林砚's true name「沈砚」is revealed
  const viewAt26 = projectChronicleAtFloor(curated.store, 26);
  const linyan26 = viewAt26.characters.find((c) => c.canonicalName === "林砚");
  assert.ok(linyan26, "Expected 林砚 dossier at F26");
  assert.ok(
    linyan26.aliases.some((a) => a.label.includes("沈砚") && a.revealedAtFloor === 24),
    "Expected 沈砚 alias revealed at F24"
  );

  // Scrub back to F12 -> MUST NOT leak 沈砚 alias, F24 relationship shift, or F24 events!
  const viewAt12 = projectChronicleAtFloor(curated.store, 12);
  const linyan12 = viewAt12.characters.find((c) => c.canonicalName === "林砚");
  assert.ok(linyan12, "林砚 should already be seen by F12");
  assert.equal(
    linyan12.aliases.some((a) => a.label.includes("沈砚")),
    false,
    "Late identity reveal 沈砚 leaked backward into F12!"
  );
  assert.equal(
    JSON.stringify(viewAt12).includes("沈砚"),
    false,
    "Entire F12 projection must contain zero mention of F24 reveal「沈砚」"
  );
  assert.ok(viewAt12.deferredFutureRevealCount > 0);
});

test("4. Concurrency & Branch Fingerprint Guard: Cold/Hot merge on forward play + rejection on Swipe/Delete/Fork/Rewrite", () => {
  const scenario = createMistHarborScenario();
  const { store } = ingestChronicleBaseline(scenario);
  const baseTurns = extractCuratorChatTurns(scenario.chat);
  const anchorAt24 = computeChronicleFingerprint({
    chatBindingKey: scenario.chatBindingKey,
    turns: baseTurns,
    anchorFloor: 24,
  });

  // Case A: Player continues playing F27 & F28 while async job was anchored at F24 -> Cold/Hot safe merge
  const extendedTurns = [
    ...baseTurns,
    { floor: 27, role: "user" as const, swipeId: 0, prose: "我在北上船舱里翻看半枚铜钥匙的刻痕。" },
    { floor: 28, role: "assistant" as const, swipeId: 0, prose: "船窗外海雾散开，你发现钥匙齿背刻着一串极细的船厂编号。" },
  ];
  const merged = simulateOfflineChronicleCuration(scenario, store, {
    jobAnchorFloor: 24,
    simulatedLiveTimeline: {
      chatBindingKey: scenario.chatBindingKey,
      turns: extendedTurns,
    },
  });
  assert.equal(merged.validation.ok, true);
  assert.equal(merged.validation.outcome, "accepted_cold_hot_merge");
  assert.deepEqual(merged.validation.preservedHotFloors, [25, 26, 27, 28]);
  assert.ok(
    merged.store.events.some((e) => e.floor === 28 && e.sourceKind === "hot_tail_prose"),
    "Hot-tail floor F28 must be preserved after cold-segment commit"
  );

  // Case B: Swipe at anchorFloor F24 (swipeId 0 -> 1) -> REJECT without mutating store events
  const swipedTurns = baseTurns.map((t) =>
    t.floor === 24 ? { ...t, swipeId: 1, prose: "另一个平行分支：林砚什么都没说，只是把修好的怀表递给你。" } : t
  );
  const swipedRes = simulateOfflineChronicleCuration(scenario, store, {
    jobAnchorFloor: 24,
    simulatedLiveTimeline: { chatBindingKey: scenario.chatBindingKey, turns: swipedTurns },
  });
  assert.equal(swipedRes.validation.ok, false);
  assert.equal(swipedRes.validation.outcome, "rejected_swipe_mismatch");
  assert.equal(swipedRes.store.events.length, store.events.length);

  // Case C: Floor deletion / rollback below anchorFloor (live max = F18 < F24) -> REJECT
  const rolledBackTurns = baseTurns.filter((t) => t.floor <= 18);
  const rollbackVal = validateAsyncCommitAgainstLiveTimeline(anchorAt24, {
    chatBindingKey: scenario.chatBindingKey,
    turns: rolledBackTurns,
  });
  assert.equal(rollbackVal.ok, false);
  assert.equal(rollbackVal.outcome, "rejected_floor_rollback");

  // Case D: Chat switch / branch fork -> REJECT
  const forkedVal = validateAsyncCommitAgainstLiveTimeline(anchorAt24, {
    chatBindingKey: "mist_harbor_v54::fork_branch_b",
    turns: baseTurns,
  });
  assert.equal(forkedVal.ok, false);
  assert.equal(forkedVal.outcome, "rejected_binding_mismatch");

  // Case E: Earlier floor prose rewritten (F10 edited while F24 swipeId stays 0) -> REJECT via proseDigest
  const editedEarlyTurns = baseTurns.map((t) =>
    t.floor === 10 ? { ...t, prose: "重写后的 F10：周叙从未出现，你在码头只买了一张船票。" } : t
  );
  const rewriteVal = validateAsyncCommitAgainstLiveTimeline(anchorAt24, {
    chatBindingKey: scenario.chatBindingKey,
    turns: editedEarlyTurns,
  });
  assert.equal(rewriteVal.ok, false);
  assert.equal(rewriteVal.outcome, "rejected_prose_diverged");
});

test("5. Fact supersession, non-destructive user overrides & storage compaction leave production SSOT untouched", () => {
  const scenario = createMistHarborScenario();
  const digestBefore = computeProductionStateDigest(scenario.state);
  const checkpointsBefore = scenario.state.checkpoints.length;

  const { store } = ingestChronicleBaseline(scenario);
  const curated = simulateOfflineChronicleCuration(scenario, store);

  // EV_F14_1 (Gu Mingwei's misreading) should be superseded by EV_F18_1 (clarified) without deleting EV_F14_1
  const oldBelief = curated.store.events.find((e) => e.id === "EV_F14_1");
  assert.ok(oldBelief);
  assert.equal(oldBelief.supersededById, "EV_F18_1");

  // User overrides: alias merge + fact correction + hide + bookmark
  let edited = mergeCharacterAliasOverride(curated.store, "沈砚", "林砚");
  edited = correctChronicleEventOverride(
    edited,
    "EV_F10_1",
    "周叙托付带口信给城南济生药铺，约定七日后老茶楼交割旧盐票抄本。",
    "补充约定地点为老茶楼"
  );
  edited = toggleHideChronicleEvent(edited, "EV_F4_1");
  edited = toggleBookmarkChronicleEvent(edited, "EV_F24_1");

  const view = projectChronicleAtFloor(edited, 26);
  assert.equal(view.hiddenCount, 1);
  assert.equal(view.events.some((e) => e.id === "EV_F4_1"), false);
  assert.equal(view.events.find((e) => e.id === "EV_F10_1")?.userCorrection?.note, "补充约定地点为老茶楼");
  assert.equal(view.events.find((e) => e.id === "EV_F24_1")?.isBookmarked, true);

  // Compaction deduplication & zero checkpoint bloat
  const compacted = compactChronicleStore(edited);
  const footprint = measureChronicleFootprint(compacted);
  assert.ok(footprint.totalBytes > 0 && footprint.totalBytes < 120_000);
  assert.equal(scenario.state.checkpoints.length, checkpointsBefore);
  assert.equal(computeProductionStateDigest(scenario.state), digestBefore);
});

test("6. Track B Offscreen Ecology isolation: zero production mutation, anti-filler quiet_skip & participation policy balance", () => {
  const scenario = createMistHarborScenario();
  const digestBefore = computeProductionStateDigest(scenario.state);
  const initialOffscreen = createInitialOffscreenStore(scenario);

  // Run 1: 3 days elapsed -> 周叙 gets preserve_entry (not yet expired), 茶摊阿婆 gets quiet_skip
  const run3Days = runIsolatedOffscreenSimulation(scenario, initialOffscreen, {
    elapsedDays: 3,
    elapsedTimeLabel: "离港 3 日",
  });
  assert.equal(run3Days.latestRun.isolationReceipt.productionStateMutated, false);
  assert.deepEqual(run3Days.latestRun.isolationReceipt.writtenProductionFields, []);
  assert.equal(computeProductionStateDigest(scenario.state), digestBefore);

  const grannyDecision = run3Days.latestRun.attentionPlan.find((d) => d.actorName === "茶摊阿婆");
  assert.equal(grannyDecision?.action, "quiet_skip");
  const grannyEvol = run3Days.latestRun.evolutions.find((e) => e.actorNames.includes("茶摊阿婆"));
  assert.equal(grannyEvol?.participationPolicy, "quiet_skip");

  const zhou3 = run3Days.latestRun.evolutions.find((e) => e.actorNames.includes("周叙"));
  assert.equal(zhou3?.participationPolicy, "preserve_entry");
  assert.equal(zhou3?.epistemicTier, "backstage_unrevealed");
  assert.equal(zhou3?.promotedToChronicle, false);

  // Run 2: 8 days elapsed -> CLK_SALT_AUDIT (3/4) overflows -> 周叙 yields irreversible_cost (world doesn't freeze!)
  const run8Days = runIsolatedOffscreenSimulation(scenario, run3Days.store, {
    elapsedDays: 8,
    elapsedTimeLabel: "离港 8 日",
  });
  const zhou8 = run8Days.latestRun.evolutions.find((e) => e.actorNames.includes("周叙"));
  assert.equal(zhou8?.participationPolicy, "irreversible_cost");
  assert.ok(zhou8?.futurePlayerEntryHook.includes("善后"));
  assert.equal(run8Days.latestRun.isolationReceipt.productionStateMutated, false);

  // Quarantined Brain reunion candidates stay isolated and reviewable
  assert.ok(run8Days.store.reunionCandidates.length > 0);
  assert.equal(run8Days.store.reunionCandidates[0].reviewStatus, "quarantined_draft");
  const reviewed = updateReunionCandidateStatus(
    run8Days.store,
    run8Days.store.reunionCandidates[0].id,
    "approved_for_future_brain"
  );
  assert.equal(reviewed.reunionCandidates[0].reviewStatus, "approved_for_future_brain");
  assert.equal(computeProductionStateDigest(scenario.state), digestBefore);

  // Direct attention-cap check: never wastes primary simulation slots on background passerby
  const planCheck = evaluateOffscreenAttention(scenario.offscreenActors || [], 5, []);
  assert.equal(
    planCheck.filter((d) => d.action === "simulate").length <= 2,
    true,
    "Primary offscreen simulation budget must stay bounded"
  );
});

test("7. Real NdeEvalSnapshotV1 export/import round-trip works cleanly with zero secret leakage", () => {
  const scenario = createMistHarborScenario();
  const hCtx = harvestContext({
    chatId: "mist_harbor_real_export",
    charName: scenario.charName,
    userName: scenario.userName,
    chatBindingKey: scenario.chatBindingKey,
    chat: scenario.chat,
  });
  const apiSettings = createDefaultApiSettings();
  const wakeupOptions = {
    isBlankOrMinimalCard: hCtx.isBlankOrMinimalCard,
    assistantTurnCount: hCtx.assistantTurnCount,
  };
  const wakeupDecision = evaluateBrainWakeup(
    scenario.state,
    apiSettings,
    hCtx.lastFloor,
    false,
    wakeupOptions
  );
  const exported = buildEvalSnapshotV1({
    hCtx,
    state: scenario.state,
    apiSettings,
    wakeupDecision,
    wakeupOptions,
    hasNewWorldbookEntries: false,
    title: "雾港旧约真实导出快照",
  });

  const imported = importEvalSnapshotForCurator(exported);
  assert.equal(imported.ok, true);
  if (!imported.ok) return;

  const { store, safeInput } = ingestChronicleBaseline(imported.bundle);
  assert.ok(store.events.length >= 4);
  assert.deepEqual(
    auditPayloadForSecretLeaks(safeInput, scenario.auditSecretMarkers || []),
    [],
    "Imported real NdeEvalSnapshotV1 must remain 100% secret-free in Track A"
  );
  assert.deepEqual(
    auditPayloadForSecretLeaks(store, scenario.auditSecretMarkers || []),
    [],
    "Chronicle store built from real NdeEvalSnapshotV1 must remain 100% secret-free"
  );

  // Invalid JSON rejected cleanly
  const bad = importEvalSnapshotForCurator({ kind: "wrong" });
  assert.equal(bad.ok, false);
});
