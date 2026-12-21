import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultApiSettings, createDefaultState } from "../nde-v5/state";
import { buildEvalSnapshotV1 } from "../nde-v5/snapshot-export";
import { L1_BRAIN_EVAL_CASES } from "../eval/datasets/l1-brain-snapshots";
import {
  auditPayloadForSecretLeaks,
  buildPlayerSafeChronicleInput,
  computeChronicleFingerprint,
  computeProductionStateDigest,
  extractCuratorChatTurns,
  validateAsyncCommitAgainstLiveTimeline,
} from "./isolation";
import {
  applyChronicleCurationPatch,
  buildPlayerChroniclePrompt,
  compactChronicleStore,
  correctChronicleEventOverride,
  importEvalSnapshotForCurator,
  ingestChronicleBaseline,
  measureChronicleFootprint,
  mergeCharacterAliasOverride,
  projectChronicleAtFloor,
  toggleBookmarkChronicleEvent,
  toggleHideChronicleEvent,
} from "./chronicle";
import {
  commitOffscreenSimulationProposal,
  createInitialOffscreenStore,
  deriveOffscreenContextFromSnapshot,
  runDeterministicOffscreenReadinessCheck,
  updateReunionCandidateStatus,
} from "./offscreen";
import {
  runOfflineDemoChronicleCuration,
  runOfflineDemoOffscreenPreview,
} from "./demo-simulator";
import { createMistHarborScenario, createRainyBookshopScenario } from "./demo-fixtures";

/* =========================================================================
 * 1. Temporal Anti-Backflow & Input Time-Permissions (Auditor Repro #1)
 * ========================================================================= */

test("Audit Repro #1A: F6 plantedTrace does NOT backflow F24 payoffNote into F6/F8/F23 views or maxFloor=8 safeInput", () => {
  const scenario = createMistHarborScenario();

  // (a) Full baseline store projected at F6, F8, F23 vs F24
  const { store } = ingestChronicleBaseline(scenario);
  const f6Trace = store.events.find((e) => e.id === "TR_PT_1");
  const f24Payoff = store.events.find((e) => e.id === "TR_PAYOFF_PT_1");
  assert.ok(f6Trace, "F6 trace first-landing event should exist");
  assert.ok(f24Payoff, "F24 trace payoff should be separated into its own event at floor 24");
  assert.equal(f6Trace!.floor, 6);
  assert.equal(f24Payoff!.floor, 24);
  assert.equal(f24Payoff!.revealedAtFloor, 24);
  assert.ok(!f6Trace!.summary.includes("渡轮失事"), "F6 trace summary must NEVER embed F24 payoffNote");

  for (const viewFloor of [6, 8, 23]) {
    const projected = projectChronicleAtFloor(store, viewFloor);
    const serialized = JSON.stringify(projected);
    assert.ok(
      !serialized.includes("渡轮失事"),
      `projectChronicleAtFloor(store, ${viewFloor}) must NOT contain F24 payoffNote`
    );
    assert.ok(
      !serialized.includes("沈砚"),
      `projectChronicleAtFloor(store, ${viewFloor}) must NOT contain F24 true name 沈砚`
    );
    // Searching for F24 text at F8 must return 0 hits!
    const searchAtEarly = projectChronicleAtFloor(store, viewFloor, { searchQuery: "渡轮失事" });
    assert.equal(searchAtEarly.events.length, 0);
  }

  // At F24, F24 payoff and its solid causal link from TR_PT_1 become visible
  const atF24 = projectChronicleAtFloor(store, 24);
  assert.ok(JSON.stringify(atF24).includes("渡轮失事"), "F24 view should reveal F24 payoff");
  assert.ok(
    atF24.causalLinks.some((l) => l.fromEventId === "TR_PT_1" && l.toEventId === "TR_PAYOFF_PT_1"),
    "F24 view should reveal TR_PT_1 -> TR_PAYOFF_PT_1 link"
  );

  // (b) ingestChronicleBaseline(source, { maxFloor: 8 }) MUST strip F24 payoff from safeInput at data-construction layer
  const earlyIngest = ingestChronicleBaseline(scenario, { maxFloor: 8 });
  assert.ok(
    !JSON.stringify(earlyIngest.safeInput).includes("渡轮失事"),
    "maxFloor=8 safeInput must physically strip F24 payoffNote"
  );
  assert.equal(
    earlyIngest.safeInput.landedTraces[0]?.payoffFloor,
    undefined,
    "maxFloor=8 landedTrace must not carry future payoffFloor"
  );
  assert.equal(
    earlyIngest.safeInput.landedTraces[0]?.status,
    "planted",
    "maxFloor=8 landedTrace status must be 'planted', not future 'paid_off'"
  );
  assert.ok(
    earlyIngest.safeInput.strippedBackstageStats.futurePayoffsWithheld >= 1,
    "should audit future payoffs stripped"
  );
  // F6 relation note RN_1 was only superseded by RN_2 at F24 -> at F8 it must still be active!
  const rn1AtF8 = earlyIngest.safeInput.relationNotes.find((r) => r.id === "RN_1");
  assert.equal(rn1AtF8?.status, "active", "RN_1 must still be active as of F8");
});

test("Audit Repro #1B: jobAnchorFloor=8 curation promptPreview & patch leak ZERO F24 true name, F24 payoff, or F26 prose", () => {
  const scenario = createMistHarborScenario();
  // Even when passing an existingStore that ALREADY ingested up to F26!
  const { store: fullStore } = ingestChronicleBaseline(scenario);
  const fullCurated = runOfflineDemoChronicleCuration(scenario, fullStore).store;

  const at8 = runOfflineDemoChronicleCuration(scenario, fullCurated, { jobAnchorFloor: 8 });
  const promptBlob = `${at8.promptPreview.systemPrompt}\n${at8.promptPreview.userPrompt}`;

  assert.ok(!promptBlob.includes("沈砚"), "F8 promptPreview must NOT contain F24 true name 沈砚");
  assert.ok(!promptBlob.includes("渡轮失事"), "F8 promptPreview must NOT contain F24 payoffNote");
  assert.ok(!promptBlob.includes("客轮缓缓驶离"), "F8 promptPreview must NOT contain F26 prose");
  assert.ok(!promptBlob.includes("F24"), "F8 promptPreview must NOT reference F24");
  assert.ok(!promptBlob.includes("F26"), "F8 promptPreview must NOT reference F26");
  assert.equal(at8.patch.coveredUpToFloor, 8);
  assert.ok(!JSON.stringify(at8.patch).includes("沈砚"));

  // Also verify F14 belief clarification (which happens at F18) does NOT leak backward into F14 view!
  const viewF14 = projectChronicleAtFloor(fullCurated, 14);
  const ev14At14 = viewF14.events.find((e) => e.id === "EV_F14_1");
  assert.ok(ev14At14, "EV_F14_1 should exist at F14");
  assert.equal(ev14At14!.supersededById, undefined, "EV_F14_1 must NOT be marked superseded at F14");
  assert.equal(ev14At14!.correctionNote, undefined, "EV_F14_1 must NOT carry F18 clarification note at F14");

  const viewF18 = projectChronicleAtFloor(fullCurated, 18);
  const ev14At18 = viewF18.events.find((e) => e.id === "EV_F14_1");
  assert.equal(ev14At18?.supersededById, "EV_F18_1", "EV_F14_1 becomes clarified at F18");

  // Also verify promise made at F10 & resolved at F22 appears OPEN at F14 and AMBIGUOUS at F22!
  const prmAt14 = viewF14.promises.find((p) => p.id === "DEMO_PRM_MIST_F10");
  assert.equal(prmAt14?.status, "open", "F10 promise must still be open at F14 before F22");
  assert.equal(prmAt14?.resolvedAtFloor, undefined);

  const viewF22 = projectChronicleAtFloor(fullCurated, 22);
  const prmAt22 = viewF22.promises.find((p) => p.id === "DEMO_PRM_MIST_F10");
  assert.equal(prmAt22?.status, "ambiguous", "F10 promise updates at F22");
  assert.equal(prmAt22?.resolvedAtFloor, 22);

  // Also verify character lastSeenFloor clamps to viewFloor (never says 末见 F24 when viewing F8!)
  const viewF8 = projectChronicleAtFloor(fullCurated, 8);
  const linYanAt8 = viewF8.characters.find((c) => c.canonicalName === "林砚");
  assert.ok(linYanAt8);
  assert.ok(linYanAt8!.lastSeenFloor <= 8, "lastSeenFloor must not leak future floor F24 at F8");
  assert.equal(linYanAt8!.aliases.length, 0, "F24 alias 沈砚 must be hidden at F8");
  assert.equal(
    linYanAt8!.relationshipArc.find((r) => r.id === "RN_1")?.status,
    "active",
    "RN_1 superseded at F24 must still be active at F8"
  );
});

/* =========================================================================
 * 2. Objective Truth vs. PC Knowledge vs. Reader Observation (Auditor Repro #2)
 * ========================================================================= */

test("Audit Repro #2: Unrevealed NPC-only dormantFact is withheld (NEVER reader_observed or given unrelated floor prose), while grounded cutaway IS preserved as reader_observed", () => {
  const scenario = createMistHarborScenario();
  const { store, safeInput } = ingestChronicleBaseline(scenario);

  // (a) Unrevealed NPC-only dormantFact at F6 (`EV_F6_NPC_HIDDEN`) MUST be withheld!
  assert.equal(
    store.events.find((e) => e.id === "EV_F6_NPC_HIDDEN"),
    undefined,
    "Unrevealed NPC-only dormantFact must NOT enter player Chronicle events"
  );
  const withheldEntry = safeInput.withheldFactsAudit.find((w) => w.id === "EV_F6_NPC_HIDDEN");
  assert.ok(withheldEntry, "Withheld fact must be transparently recorded in withheldFactsAudit");
  assert.equal(withheldEntry!.reason, "npc_only_no_public_prose_grounding");

  // (b) Even if an NPC-only dormantFact tries to mention the character name present on F6,
  // pure name overlap MUST NOT falsely ground it or attach F6 clock prose!
  const mutated = createMistHarborScenario();
  mutated.state.macro.dormantFacts = mutated.state.macro.dormantFacts || [];
  mutated.state.macro.dormantFacts.push({
    id: "EV_F6_NPC_SECRET_WITH_NAME",
    floor: 6,
    swipeId: 0,
    branchSig: "test_sig",
    fact: "林砚暗中将走私账本藏进了灯塔地下密室。",
    epistemicType: "fact",
    certainty: "confirmed",
    involvedEntities: ["林砚"],
    holders: ["林砚"],
    evidence: "",
    source: "sync",
  });
  // Also add an unexpressed private NPC belief never stated in F6 prose
  mutated.state.macro.dormantFacts.push({
    id: "EV_F6_NPC_UNEXPRESSED_BELIEF",
    floor: 6,
    swipeId: 0,
    branchSig: "test_sig",
    fact: "林砚内心怀疑码头走私案和城北洋行有关。",
    epistemicType: "belief",
    certainty: "uncertain",
    involvedEntities: ["林砚"],
    holders: ["林砚"],
    evidence: "",
    source: "sync",
  });

  const safeMutated = buildPlayerSafeChronicleInput(mutated);
  assert.equal(
    safeMutated.publicFacts.find((f) => f.id === "EV_F6_NPC_SECRET_WITH_NAME"),
    undefined,
    "Ungrounded NPC-only secret mentioning 林砚 must NOT be promoted to reader_observed"
  );
  assert.equal(
    safeMutated.publicFacts.find((f) => f.id === "EV_F6_NPC_UNEXPRESSED_BELIEF"),
    undefined,
    "Unexpressed private NPC belief must NOT be admitted as public npc_belief"
  );
  assert.ok(
    !JSON.stringify(safeMutated.publicFacts).includes("灯塔地下密室"),
    "Unrevealed secret content must not appear anywhere in publicFacts"
  );

  // (c) Valid third-person cutaway scene (`EV_F12_CUTAWAY`: PC NOT in holders, but genuinely in F12 prose)
  // MUST be preserved as `reader_observed`!
  const cutawayEv = store.events.find((e) => e.id === "EV_F12_CUTAWAY");
  assert.ok(cutawayEv, "Valid prose-grounded cutaway scene must be preserved");
  assert.equal(
    cutawayEv!.epistemicTier,
    "reader_observed",
    "PC-unaware cutaway shown in prose must be classified as reader_observed"
  );
  assert.equal(cutawayEv!.groundingStatus, "prose_grounded");

  // (d) Publicly expressed NPC belief (F14 顾明微) is admitted as `npc_belief`, and PC-held grounded facts are `pc_known`
  const beliefEv = store.events.find((e) => e.id === "EV_F14_1");
  assert.equal(beliefEv?.epistemicTier, "npc_belief");
  const pcKnownEv = store.events.find((e) => e.id === "EV_F10_1");
  assert.equal(pcKnownEv?.epistemicTier, "pc_known");

  // (e) Zero secret markers leak across safeInput, promptPreview, and projected view
  const prompt = buildPlayerChroniclePrompt(safeInput, store);
  const projected = projectChronicleAtFloor(store, 26);
  const markers = scenario.auditSecretMarkers || [];
  assert.deepEqual(auditPayloadForSecretLeaks(safeInput, markers), []);
  assert.deepEqual(auditPayloadForSecretLeaks(prompt, markers), []);
  assert.deepEqual(auditPayloadForSecretLeaks(projected, markers), []);
});

/* =========================================================================
 * 3. Full-Input Branch Fingerprint & Concurrency Guard (Auditor Repro #3)
 * ========================================================================= */

test("Audit Repro #3: Full-prose fingerprint catches tail rewrite past char 180, Continue growth, Swipe, rollback, fork, and state input drift", () => {
  const longPrefix = "秋雨连绵不断，雾港码头的石阶湿滑得反光，远处轮渡的汽笛在浓雾里拉得很长。".repeat(8); // > 250 chars
  const baseTurns = [
    {
      floor: 0,
      role: "assistant" as const,
      swipeId: 0,
      prose: `${longPrefix}最终她答应了你的请求。`,
      summary: "港口初谈",
    },
    {
      floor: 2,
      role: "assistant" as const,
      swipeId: 0,
      prose: `${longPrefix}账房低声确认了交割地点。`,
      summary: "码头约定",
    },
  ];
  const statePayloadV1 = { facts: [{ id: "F1", text: "答应请求" }] };
  const anchor = computeChronicleFingerprint({
    chatBindingKey: "test_chat::branch_1",
    turns: baseTurns,
    anchorFloor: 2,
    stateInputPayload: statePayloadV1,
  });

  // (a) Exact match -> accepted_exact
  const exact = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_1",
    turns: baseTurns,
    stateInputPayloadAtAnchor: statePayloadV1,
  });
  assert.equal(exact.ok, true);
  assert.equal(exact.outcome, "accepted_exact");

  // (b) Auditor exact repro: keep first 250+ chars unchanged, change ONLY tail "她答应了" -> "她拒绝了"!
  const tailRewrittenTurns = [
    {
      ...baseTurns[0],
      prose: `${longPrefix}最终她拒绝了你的请求。`,
    },
    baseTurns[1],
  ];
  const tailRej = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_1",
    turns: tailRewrittenTurns,
    stateInputPayloadAtAnchor: statePayloadV1,
  });
  assert.equal(tailRej.ok, false);
  assert.equal(
    tailRej.outcome,
    "rejected_prose_diverged",
    "Must reject tail edit past char 180!"
  );

  // (c) Continue growth on anchorFloor (same floor=2, same swipeId=0, appended text)
  const continuedAnchorTurns = [
    baseTurns[0],
    {
      ...baseTurns[1],
      prose: `${baseTurns[1].prose}随后他又突然改口取消了约定。`,
    },
  ];
  const continueRej = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_1",
    turns: continuedAnchorTurns,
    stateInputPayloadAtAnchor: statePayloadV1,
  });
  assert.equal(continueRej.ok, false);
  assert.equal(
    continueRej.outcome,
    "rejected_anchor_continued",
    "Must reject Continue growth on anchorFloor!"
  );

  // (d) Structured public state input changed up to anchorFloor
  const stateDriftRej = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_1",
    turns: baseTurns,
    stateInputPayloadAtAnchor: { facts: [{ id: "F1", text: "拒绝请求" }] },
  });
  assert.equal(stateDriftRej.ok, false);
  assert.equal(stateDriftRej.outcome, "rejected_state_input_diverged");

  // (e) Swipe on anchorFloor
  const swipeRej = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_1",
    turns: [baseTurns[0], { ...baseTurns[1], swipeId: 1 }],
    stateInputPayloadAtAnchor: statePayloadV1,
  });
  assert.equal(swipeRej.ok, false);
  assert.equal(swipeRej.outcome, "rejected_swipe_mismatch");

  // (f) Rollback / floor delete
  const rollbackRej = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_1",
    turns: [baseTurns[0]],
    stateInputPayloadAtAnchor: statePayloadV1,
  });
  assert.equal(rollbackRej.ok, false);
  assert.equal(rollbackRej.outcome, "rejected_floor_rollback");

  // (g) Branch fork
  const forkRej = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_2",
    turns: baseTurns,
    stateInputPayloadAtAnchor: statePayloadV1,
  });
  assert.equal(forkRej.ok, false);
  assert.equal(forkRej.outcome, "rejected_binding_mismatch");

  // (h) Pure append -> accepted_cold_hot_merge preserving hot tail!
  const appended = [
    ...baseTurns,
    { floor: 3, role: "user" as const, swipeId: 0, prose: "我决定先去城南药铺。" },
    { floor: 4, role: "assistant" as const, swipeId: 0, prose: "药铺掌柜递来旧收据。" },
  ];
  const merged = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_1",
    turns: appended,
    stateInputPayloadAtAnchor: statePayloadV1,
  });
  assert.equal(merged.ok, true);
  assert.equal(merged.outcome, "accepted_cold_hot_merge");
  assert.deepEqual(merged.preservedHotFloors, [3, 4]);
});

/* =========================================================================
 * 4. Zero Overreaching Regex/Co-occurrence Inference & Strict Demo Separation
 * ========================================================================= */

test("Audit Repro #4: Deterministic L0 NEVER invents promises via keyword regex or causal links via entity co-occurrence", () => {
  const state = createDefaultState("pure_l0_no_regex");
  state.micro.lastSyncedFloor = 10;
  state.micro.recentFacts = [
    {
      id: "A1",
      floor: 2,
      swipeId: 0,
      branchSig: "s2",
      fact: "陈屿在书店答应下周归还旧书，林砚其实本名张三。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["陈屿", "林砚"],
      holders: ["陈屿"],
      evidence: "陈屿答应下周归还旧书，林砚其实本名张三。",
      source: "sync",
    },
    {
      id: "A2",
      floor: 8,
      swipeId: 0,
      branchSig: "s8",
      fact: "六楼之后两人在茶馆偶遇，各自喝茶并未提起旧书。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["陈屿", "林砚"],
      holders: ["陈屿"],
      evidence: "两人在茶馆偶遇，各自喝茶并未提起旧书。",
      // Notice: NO relatedIds!
      source: "sync",
    },
  ];
  const chat = Array.from({ length: 11 }, () => ({
    mes: "",
    is_user: false,
    is_system: true,
    swipe_id: 0,
  }));
  chat[2] = {
    mes: "陈屿答应下周归还旧书，林砚其实本名张三。",
    is_user: false,
    is_system: false,
    swipe_id: 0,
  };
  chat[8] = {
    mes: "两人在茶馆偶遇，各自喝茶并未提起旧书。",
    is_user: false,
    is_system: false,
    swipe_id: 0,
  };

  const bundle = {
    scenarioId: "pure_l0_test",
    title: "无启发式验证",
    subtitle: "",
    genreLabel: "测试",
    userName: "陈屿",
    charName: "林砚",
    chatBindingKey: "pure_l0_no_regex",
    state,
    chat,
    sourceOrigin: "imported_snapshot" as const,
  };

  const { store } = ingestChronicleBaseline(bundle);
  assert.equal(store.promises.length, 0, "Deterministic L0 must NOT regex-guess promises from '答应/归还'");
  assert.equal(
    store.causalLinks.length,
    0,
    "Deterministic L0 must NOT promote entity co-occurrence 6 floors apart into confirmed_solid causal link"
  );
  const linYan = store.characters.find((c) => c.canonicalName === "林砚");
  assert.equal(
    linYan?.aliases.length ?? 0,
    0,
    "Deterministic L0 must NOT regex-extract alias from '其实本名'"
  );

  // Even calling runOfflineDemoChronicleCuration on an imported_snapshot emits 0 fake promises/links!
  const demoAttempt = runOfflineDemoChronicleCuration(bundle, store);
  assert.equal(demoAttempt.store.promises.length, 0);
  assert.equal(demoAttempt.store.causalLinks.length, 0);

  // Meanwhile built-in demo mocks explicitly tag all demo records with `origin: "offline_demo_mock"`
  const mist = createMistHarborScenario();
  const mistL0 = ingestChronicleBaseline(mist).store;
  assert.equal(mistL0.promises.length, 0, "Mist Harbor L0 baseline has 0 promises until curation");
  const mistDemo = runOfflineDemoChronicleCuration(mist, mistL0);
  assert.ok(mistDemo.store.promises.length >= 1);
  assert.ok(mistDemo.store.promises.every((p) => p.origin === "offline_demo_mock"));
});

/* =========================================================================
 * 5. Real NdeEvalSnapshotV1 Import & Evidence-Grounded Offscreen Context
 * ========================================================================= */

test("Audit Repro #5: Real NdeEvalSnapshotV1 from L1_BRAIN_EVAL_CASES derives honest evidence & missingInformation (never fabricates dossiers) and abstains when context is insufficient", () => {
  // (a) Real production evaluation snapshot from eval/datasets/l1-brain-snapshots.ts (read-only!)
  const realCase = L1_BRAIN_EVAL_CASES[0];
  assert.ok(realCase && realCase.snapshot.ctx, "Should have real L1 brain eval case with ctx");

  const realSnapshot = buildEvalSnapshotV1({
    state: realCase.snapshot.state,
    apiSettings: createDefaultApiSettings(),
    hCtx: realCase.snapshot.ctx,
    wakeupDecision: {
      shouldWake: true,
      kind: "brain_tick",
      reason: "test_export",
    },
    wakeupOptions: {},
    hasNewWorldbookEntries: false,
    title: realCase.title,
  });

  const imported = importEvalSnapshotForCurator(realSnapshot);
  assert.equal(imported.ok, true, "Real NdeEvalSnapshotV1 must import cleanly");
  if (!imported.ok) return;

  assert.equal(imported.bundle.sourceOrigin, "imported_snapshot");
  assert.equal(
    imported.bundle.demoOffscreenActors,
    undefined,
    "Imported real snapshot must NEVER carry fabricated demoOffscreenActors"
  );

  // Track A baseline on real snapshot leaks 0 backstage secrets
  const { store: realChronicle, safeInput: realSafeInput } = ingestChronicleBaseline(imported.bundle);
  assert.ok(realChronicle.turns.length > 0);
  assert.deepEqual(
    auditPayloadForSecretLeaks(realSafeInput, imported.bundle.auditSecretMarkers || []),
    []
  );

  // Track B evidence-grounded extraction on real snapshot
  const derived = deriveOffscreenContextFromSnapshot(imported.bundle);
  assert.equal(derived.baseFloor, realCase.snapshot.ctx.lastFloor);
  assert.ok(derived.summaryReason.length > 0);

  // Running Track B on imported real snapshot NEVER fabricates demo stories & keeps production state untouched
  const offStore = createInitialOffscreenStore(imported.bundle);
  assert.equal(offStore.demoActors.length, 0);
  const digestBefore = computeProductionStateDigest(imported.bundle.state);
  const { store: checkedStore, run: checkRun } = runOfflineDemoOffscreenPreview(
    imported.bundle,
    offStore,
    { elapsedTimeLabel: "离别一周" }
  );
  const digestAfter = computeProductionStateDigest(imported.bundle.state);
  assert.equal(digestBefore, digestAfter);
  assert.equal(checkRun.isolationReceipt.productionStateMutated, false);
  assert.equal(checkRun.runMode, "insufficient_context_abstained");
  assert.equal(checkRun.reunionCandidates.length, 0, "Must not fabricate reunion candidates offline for real snapshot");
  assert.equal(checkedStore.runs[0].evolutions[0].origin, "deterministic_abstention");

  // (b) Minimal/empty snapshot MUST honestly yield `insufficient_cannot_simulate`
  const emptyState = createDefaultState("minimal_empty_snap");
  const minimalBundle = {
    scenarioId: "minimal_empty",
    title: "极简空存档",
    subtitle: "",
    genreLabel: "测试",
    userName: "玩家",
    charName: "角色",
    chatBindingKey: "minimal_empty_snap",
    state: emptyState,
    chat: [{ mes: "路过街角。", is_user: false, is_system: false, swipe_id: 0 }],
    sourceOrigin: "imported_snapshot" as const,
  };
  const emptyDerived = deriveOffscreenContextFromSnapshot(minimalBundle);
  assert.equal(emptyDerived.overallReadiness, "insufficient_cannot_simulate");
  assert.ok(emptyDerived.globalMissingInformation.length >= 2);
  const abstained = runDeterministicOffscreenReadinessCheck(
    minimalBundle,
    createInitialOffscreenStore(minimalBundle),
    "十日后"
  );
  assert.equal(abstained.run.evolutions[0].participationPolicy, "insufficient_info");
});

/* =========================================================================
 * 6. Track B Quarantine, Demo Showcase & Non-Destructive User Controls
 * ========================================================================= */

test("Track B demo showcase & commitOffscreenSimulationProposal enforce strict zero-writeback and quarantine", () => {
  const mist = createMistHarborScenario();
  const digestBefore = computeProductionStateDigest(mist.state);
  const offStore = createInitialOffscreenStore(mist);

  // Built-in Mist Harbor also has real derived evidence from state.macro.characterArcs + relationNotes + clocks!
  assert.equal(offStore.derivedEvidence.overallReadiness, "grounded_ready");
  const zhouEvidence = offStore.derivedEvidence.actors.find((a) => a.name === "周叙");
  const guEvidence = offStore.derivedEvidence.actors.find((a) => a.name === "顾明微");
  assert.ok(zhouEvidence && zhouEvidence.linkedClockTitles.length > 0);
  assert.equal(zhouEvidence!.lastSeenFloor, 22);
  assert.equal(zhouEvidence!.likelyOffscreen, true);
  assert.equal(guEvidence?.lastSeenFloor, 18);
  assert.equal(guEvidence?.likelyOffscreen, true);

  const shortRun = runOfflineDemoOffscreenPreview(mist, offStore, { presetKey: "short_gap" });
  const deadlineRun = runOfflineDemoOffscreenPreview(mist, shortRun.store, {
    presetKey: "deadline_near",
  });

  assert.equal(computeProductionStateDigest(mist.state), digestBefore);
  assert.equal(shortRun.run.isolationReceipt.productionStateMutated, false);
  assert.equal(deadlineRun.run.isolationReceipt.productionStateMutated, false);
  assert.equal(shortRun.run.runMode, "offline_demo_mock");
  assert.ok(shortRun.run.evolutions.every((e) => e.origin === "offline_demo_mock"));
  assert.ok(shortRun.run.evolutions.every((e) => e.promotedToChronicle === false));
  assert.ok(shortRun.run.evolutions.every((e) => e.epistemicTier === "backstage_unrevealed"));
  assert.ok(shortRun.run.attentionPlan.some((a) => a.actorName === "茶摊阿婆" && a.action === "quiet_skip"));
  assert.ok(deadlineRun.run.evolutions.some((e) => e.participationPolicy === "irreversible_cost"));

  // Review status update stays quarantined
  const candId = deadlineRun.store.reunionCandidates[0].id;
  const approved = updateReunionCandidateStatus(deadlineRun.store, candId, "approved_for_future_brain");
  assert.equal(
    approved.reunionCandidates.find((c) => c.id === candId)?.reviewStatus,
    "approved_for_future_brain"
  );
  assert.equal(computeProductionStateDigest(mist.state), digestBefore);

  // Cozy Rainy Bookshop demo preserves gentle tone without irreversible crisis
  const cozy = createRainyBookshopScenario();
  const cozyOff = runOfflineDemoOffscreenPreview(cozy, createInitialOffscreenStore(cozy), {
    presetKey: "short_gap",
  });
  assert.equal(
    cozyOff.run.evolutions.some((e) => e.participationPolicy === "irreversible_cost"),
    false
  );

  // Verify direct commitOffscreenSimulationProposal locks quarantine fields even if caller tries to mutate
  const customCommit = commitOffscreenSimulationProposal(mist, offStore, {
    runId: "MODEL_PROP_1",
    elapsedTimeLabel: "模型提案测试",
    runMode: "model_proposal_validated",
    attentionPlan: [],
    evolutions: [],
    reunionCandidates: [
      {
        id: "RC_MODEL_1",
        evolutionId: "EV_1",
        targetFocus: "修钟铺",
        naturalTriggerCondition: "回访",
        spoilerSafeSurfaceCue: "新怀表",
        backstageContextForBrain: "幕后上下文",
        reviewStatus: "approved_for_future_brain", // should be forced back to quarantined_draft!
        origin: "curator_model_proposal",
      },
    ],
  });
  assert.equal(customCommit.run.reunionCandidates[0].reviewStatus, "quarantined_draft");
});

test("User non-destructive overrides (effectiveAtFloor correction, bookmark, hide, alias merge) + compaction never mutate NdeV5State", () => {
  const scenario = createMistHarborScenario();
  const digestBefore = computeProductionStateDigest(scenario.state);
  let { store } = ingestChronicleBaseline(scenario);

  // Apply user correction effective at F18 onto F10 event -> must NOT appear when viewing F10!
  store = correctChronicleEventOverride(store, "EV_F10_1", "补充：城南济生药铺旧口信", "玩家于F18勘误", 18);
  const at10 = projectChronicleAtFloor(store, 10);
  assert.equal(at10.events.find((e) => e.id === "EV_F10_1")?.userCorrection, undefined);
  const at18 = projectChronicleAtFloor(store, 18);
  assert.equal(
    at18.events.find((e) => e.id === "EV_F10_1")?.userCorrection?.correctedSummary,
    "补充：城南济生药铺旧口信"
  );

  store = toggleBookmarkChronicleEvent(store, "EV_F10_1");
  assert.equal(projectChronicleAtFloor(store, 26, { onlyBookmarked: true }).events.length, 1);

  store = toggleHideChronicleEvent(store, "EV_F4_1");
  assert.equal(projectChronicleAtFloor(store, 26).events.find((e) => e.id === "EV_F4_1"), undefined);

  store = mergeCharacterAliasOverride(store, "茶摊阿婆", "旧港阿婆");
  assert.ok(projectChronicleAtFloor(store, 26).characters.some((c) => c.canonicalName === "旧港阿婆"));

  const compacted = compactChronicleStore(store);
  assert.ok(measureChronicleFootprint(compacted).totalBytes > 0);
  assert.equal(computeProductionStateDigest(scenario.state), digestBefore);

  // Also test applyChronicleCurationPatch cold/hot merge preserves newly appended floors
  const baseTurns = extractCuratorChatTurns(scenario.chat);
  const appendedTurns = [
    ...baseTurns,
    { floor: 27, role: "user" as const, swipeId: 0, prose: "北上途中重读旧账笔记。" },
  ];
  const mergedRes = runOfflineDemoChronicleCuration(scenario, store, {
    jobAnchorFloor: 24,
    simulatedLiveTimeline: {
      chatBindingKey: scenario.chatBindingKey,
      turns: appendedTurns,
    },
  });
  assert.equal(mergedRes.validation.outcome, "accepted_cold_hot_merge");
  assert.ok(mergedRes.store.events.some((e) => e.floor === 27 && e.sourceKind === "hot_tail_prose"));
});
