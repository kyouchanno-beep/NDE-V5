import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultApiSettings, createDefaultState } from "../nde-v5/state";
import { buildEvalSnapshotV1 } from "../nde-v5/snapshot-export";
import { L1_BRAIN_EVAL_CASES } from "../eval/datasets/l1-brain-snapshots";
import {
  auditPayloadForSecretLeaks,
  buildChronicleStateInputPayload,
  buildPlayerSafeChronicleInput,
  cleanChatProseForChronicle,
  computeChronicleFingerprint,
  computeProductionStateDigest,
  extractCuratorChatTurns,
  locatePublicProseCandidate,
  segmentParagraphIntoIntactUnits,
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
 * 1. Temporal Anti-Backflow & Input Time-Permissions (Round 2 + Round 3)
 * ========================================================================= */

test("Audit Repro #1A: F6 plantedTrace does NOT backflow F24 payoffNote, and unlanded payoffNote is withheld by unified v4 gate", () => {
  const scenario = createMistHarborScenario();

  const { store, safeInput } = ingestChronicleBaseline(scenario);
  const f6Trace = store.events.find((e) => e.id === "TR_PT_1");
  const f24Payoff = store.events.find((e) => e.id === "TR_PAYOFF_PT_1");
  assert.ok(f6Trace, "F6 trace first-landing event should exist");
  assert.equal(f6Trace!.floor, 6);
  assert.ok(!f6Trace!.summary.includes("渡轮失事"), "F6 trace summary must NEVER embed F24 payoffNote");
  // In Mist Harbor F24 prose, "三点一刻正是当年渡轮失事的时刻" never actually appeared verbatim!
  // Under the unified v4 gate, unlanded backend payoffNote is conservatively withheld instead of leaking into Track A.
  assert.equal(
    f24Payoff,
    undefined,
    "Unlanded backend payoffNote '渡轮失事' must be withheld by unified v4 gate"
  );
  assert.ok(
    safeInput.withheldFactsAudit.some(
      (w) =>
        w.id === "PT_1_PAYOFF" &&
        w.sourceChannel === "trace_payoff" &&
        w.reason === "trace_design_no_public_prose_grounding"
    )
  );

  for (const viewFloor of [6, 8, 23]) {
    const projected = projectChronicleAtFloor(store, viewFloor);
    const serialized = JSON.stringify(projected);
    assert.ok(
      !serialized.includes("渡轮失事"),
      `projectChronicleAtFloor(store, ${viewFloor}) must NOT contain unverified backend payoffNote`
    );
    assert.ok(
      !serialized.includes("沈砚"),
      `projectChronicleAtFloor(store, ${viewFloor}) must NOT contain F24 true name 沈砚`
    );
    assert.ok(
      !serialized.includes("铜钥匙"),
      `projectChronicleAtFloor(store, ${viewFloor}) must NOT contain F24 prose 铜钥匙`
    );
    const searchAtEarly = projectChronicleAtFloor(store, viewFloor, { searchQuery: "铜钥匙" });
    assert.equal(searchAtEarly.events.length, 0);
  }

  // At F24, real F24 prose ("铜钥匙" / "沈砚") IS revealed, while unlanded "渡轮失事" stays withheld!
  const atF24 = projectChronicleAtFloor(store, 24);
  const f24Serialized = JSON.stringify(atF24);
  assert.ok(f24Serialized.includes("铜钥匙"), "F24 view should reveal verified F24 prose");
  assert.ok(f24Serialized.includes("沈砚"), "F24 view should reveal F24 public confession 沈砚");
  assert.ok(
    !f24Serialized.includes("渡轮失事"),
    "v4 unified gate must withhold unlanded backend payoffNote wording '渡轮失事'"
  );
  assert.ok(
    atF24.causalLinks.some((l) => l.fromEventId === "TR_PT_1" && l.toEventId === "EV_F24_1"),
    "F24 view should still preserve verified TR_PT_1 -> EV_F24_1 relatedFactIds link"
  );

  const earlyIngest = ingestChronicleBaseline(scenario, { maxFloor: 8 });
  assert.ok(
    !JSON.stringify(earlyIngest.safeInput).includes("渡轮失事"),
    "maxFloor=8 safeInput must physically strip F24 payoffNote"
  );
  assert.equal(earlyIngest.safeInput.landedTraces[0]?.payoffFloor, undefined);
  assert.equal(earlyIngest.safeInput.landedTraces[0]?.status, "planted");
  assert.ok(earlyIngest.safeInput.strippedBackstageStats.futurePayoffsWithheld >= 1);
  // Under v4 unified gate, backend relationNotes (Brain judgments) do NOT leak straight into L0 safeInput!
  assert.equal(
    earlyIngest.safeInput.relationNotes.find((r) => r.id === "RN_1"),
    undefined,
    "Unverified backend relationNote RN_1 must be withheld at L0"
  );
  assert.ok(earlyIngest.safeInput.strippedBackstageStats.backendRelationNotesWithheld >= 1);

  // Round-3 Anti-Backflow: latest Volume 2 title MUST NOT backflow into F8 safeInput!
  assert.equal(earlyIngest.safeInput.volumeNumber, 1, "F8 volumeNumber must be 1, not future Volume 2");
  assert.ok(
    !earlyIngest.safeInput.volumeTitle.includes("潮落之后"),
    "F8 volumeTitle must NOT leak latest Volume 2 title"
  );
});

test("Audit Repro #1B: jobAnchorFloor=8 promptPreview & patch leak ZERO F24/F26 content, and F8 view clamps lastMentionedFloor", () => {
  const scenario = createMistHarborScenario();
  const { store: fullStore } = ingestChronicleBaseline(scenario);
  const fullCurated = runOfflineDemoChronicleCuration(scenario, fullStore).store;

  const at8 = runOfflineDemoChronicleCuration(scenario, fullCurated, { jobAnchorFloor: 8 });
  const promptBlob = `${at8.promptPreview.systemPrompt}\n${at8.promptPreview.userPrompt}`;

  assert.ok(!promptBlob.includes("沈砚"), "F8 promptPreview must NOT contain F24 true name 沈砚");
  assert.ok(!promptBlob.includes("渡轮失事"), "F8 promptPreview must NOT contain F24 payoffNote");
  assert.ok(!promptBlob.includes("客轮缓缓驶离"), "F8 promptPreview must NOT contain F26 prose");
  assert.ok(!promptBlob.includes("潮落之后"), "F8 promptPreview must NOT leak latest Volume 2 title");
  assert.ok(!promptBlob.includes("F24"), "F8 promptPreview must NOT reference F24");
  assert.ok(!promptBlob.includes("F26"), "F8 promptPreview must NOT reference F26");
  assert.equal(at8.patch.coveredUpToFloor, 8);
  assert.ok(!JSON.stringify(at8.patch).includes("沈砚"));

  const viewF14 = projectChronicleAtFloor(fullCurated, 14);
  const ev14At14 = viewF14.events.find((e) => e.id === "EV_F14_1");
  assert.ok(ev14At14, "EV_F14_1 should exist at F14");
  assert.equal(ev14At14!.supersededById, undefined);
  assert.equal(ev14At14!.correctionNote, undefined);

  const viewF18 = projectChronicleAtFloor(fullCurated, 18);
  assert.equal(viewF18.events.find((e) => e.id === "EV_F14_1")?.supersededById, "EV_F18_1");

  const prmAt14 = viewF14.promises.find((p) => p.id === "DEMO_PRM_MIST_F10");
  assert.equal(prmAt14?.status, "open");
  assert.equal(prmAt14?.resolvedAtFloor, undefined);

  const viewF22 = projectChronicleAtFloor(fullCurated, 22);
  const prmAt22 = viewF22.promises.find((p) => p.id === "DEMO_PRM_MIST_F10");
  assert.equal(prmAt22?.status, "ambiguous");
  assert.equal(prmAt22?.resolvedAtFloor, 22);

  const viewF8 = projectChronicleAtFloor(fullCurated, 8);
  const linYanAt8 = viewF8.characters.find((c) => c.canonicalName === "林砚");
  assert.ok(linYanAt8);
  assert.ok(linYanAt8!.lastMentionedFloor <= 8, "lastMentionedFloor must not leak future floor F24 at F8");
  assert.equal(linYanAt8!.aliases.length, 0, "F24 alias 沈砚 must be hidden at F8");
  assert.equal(
    linYanAt8!.relationshipArc.find((r) => r.id === "DEMO_RN_MIST_LY_F6")?.status,
    "active",
    "F6 prose-grounded relationship shift must still be active as of F8 (not prematurely superseded by F24)"
  );
});

/* =========================================================================
 * 2. Round-3 Core Problem #1: Source-Provenance-First Public Evidence Boundary
 *    (Anti-Trojan-Horse, <think>, historicalSummaries, Adjacent-Floor, Alias Merge)
 * ========================================================================= */

test("Round-3 Audit Repro #1 (Trojan-Horse Secret Laundering): matching prose action NEVER authorizes unverified backend motives/codewords or secret evidence pairings", () => {
  // Attack A (Auditor's exact repro): F6 private fact combines real F6 prose action + secret codeword!
  const attackA = createMistHarborScenario();
  attackA.state.macro.dormantFacts = attackA.state.macro.dormantFacts || [];
  attackA.state.macro.dormantFacts.push({
    id: "EV_F6_TROJAN_CODEWORD",
    floor: 6,
    swipeId: 0,
    branchSig: "trojan_a",
    fact: "林砚头也不抬地拨紧手里的游丝，暗示暗号松烟七号已经启动，准备半夜私放渡轮账册。",
    epistemicType: "fact",
    certainty: "confirmed",
    involvedEntities: ["林砚", "沈砚"], // Also attempts to smuggle F24 true name into F6!
    holders: ["林砚"],
    evidence: "",
    source: "sync",
  });

  // Attack B (Auditor's second repro): real F6 prose put into `evidence`, while `fact` holds an unrelated secret!
  attackA.state.macro.dormantFacts.push({
    id: "EV_F6_TROJAN_EVIDENCE_SMUGGLE",
    floor: 6,
    swipeId: 0,
    branchSig: "trojan_b",
    fact: "幕后主使陆承业将于明夜三更截杀陈屿并烧毁老盐库。",
    epistemicType: "fact",
    certainty: "confirmed",
    involvedEntities: ["林砚", "陆承业"],
    holders: ["林砚"],
    evidence: "林砚头也不抬地拨紧手里的游丝",
    source: "sync",
  });

  const { store, safeInput } = ingestChronicleBaseline(attackA);
  const prompt = buildPlayerChroniclePrompt(safeInput, store);
  const projectedF6 = projectChronicleAtFloor(store, 6);
  const projectedF26 = projectChronicleAtFloor(store, 26);

  const combinedTrackA = JSON.stringify({ safeInput, store, prompt, projectedF6, projectedF26 });

  // NONE of the unverified backend secrets may leak into Track A!
  for (const secret of ["松烟七号", "暗示暗号", "私放渡轮账册", "陆承业", "截杀陈屿", "烧毁老盐库"]) {
    assert.ok(
      !combinedTrackA.includes(secret),
      `Trojan-horse secret "${secret}" MUST NOT leak into Track A!`
    );
  }

  // Smuggled future entity name "沈砚" on F6 must be stripped, and conflicting F6 records pointing to the
  // same F6 prose sentence deduplicate cleanly into a single verified prose excerpt!
  const f6Facts = safeInput.publicFacts.filter((f) => f.floor === 6);
  assert.equal(f6Facts.length, 1, "Conflicting F6 records pointing to same prose must collapse to 1 neutral excerpt");
  assert.equal(f6Facts[0].provenanceKind, "prose_excerpt_only");
  assert.ok(!f6Facts[0].involvedEntities.includes("沈砚"), "Unrevealed entity '沈砚' must be stripped at F6");
  assert.ok(!JSON.stringify(projectedF6).includes("沈砚"), "F6 view must not leak smuggled entity '沈砚'");

  // Audit trail must transparently log `backend_semantics_unverified_prose_only_emitted`
  assert.ok(
    safeInput.withheldFactsAudit.some(
      (w) =>
        w.id === "EV_F6_TROJAN_CODEWORD" &&
        w.reason === "backend_semantics_unverified_prose_only_emitted"
    )
  );
  assert.ok(
    safeInput.withheldFactsAudit.some(
      (w) =>
        w.id === "EV_F6_TROJAN_EVIDENCE_SMUGGLE" &&
        w.reason === "backend_semantics_unverified_prose_only_emitted"
    )
  );
  assert.ok(safeInput.strippedBackstageStats.backendSemanticsStrippedToProse >= 2);
});

test("Round-3 Audit Repro #2A: <think> tags stripped, historicalSummaries strictly isolated from chat_prose, and F5 NEVER borrows F6 prose", () => {
  // (a) <think> / <reasoning> / unclosed <think> stripping
  const dirtyProse =
    "<think>内部推理：幕后黑手其实是沈砚，准备设局。</think>雨滴敲在修钟铺的玻璃门上。\n<details><summary>Thinking Process</summary>隐藏推演：走私暗号</details>柜台后的油灯亮着。<think>未闭合的内心独白秘密";
  const cleaned = cleanChatProseForChronicle(dirtyProse);
  assert.ok(cleaned.includes("雨滴敲在修钟铺的玻璃门上"));
  assert.ok(cleaned.includes("柜台后的油灯亮着"));
  for (const leak of ["内部推理", "幕后黑手", "隐藏推演", "走私暗号", "未闭合的内心独白"]) {
    assert.ok(!cleaned.includes(leak), `CoT tag content "${leak}" must be stripped from prose`);
  }

  // (b) `importEvalSnapshotForCurator` MUST NOT duplicate `historicalSummaries` into raw `prose`
  const realCase = L1_BRAIN_EVAL_CASES[0];
  assert.ok(realCase.snapshot.ctx, "realCase.snapshot.ctx should exist");
  const realSnapshot = buildEvalSnapshotV1({
    state: realCase.snapshot.state,
    apiSettings: createDefaultApiSettings(),
    hCtx: {
      ...realCase.snapshot.ctx,
      historicalSummaries: [
        { floor: 1, summary: "历史压缩摘要：两人在码头的旧账谈判细节。" },
      ],
      recentTurns: [
        {
          floor: 6,
          role: "assistant",
          summary: "",
          proseExcerpt: "窗外海雾渐散，桌上的瓷杯已经凉透。",
          rawLength: 18,
          swipeId: 0,
        },
      ],
      lastFloor: 6,
    },
    wakeupDecision: { shouldWake: true, kind: "brain_tick", reason: "test" },
    wakeupOptions: {},
    hasNewWorldbookEntries: false,
    title: "摘要隔离测试",
  });
  // Add a backend record at floor 1 that tries to match the historicalSummary!
  realSnapshot.state.micro.recentFacts = [
    {
      id: "F1_SUMMARY_ONLY_FACT",
      floor: 1,
      swipeId: 0,
      branchSig: "s1",
      fact: "两人在码头的旧账谈判细节。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: [],
      holders: [],
      evidence: "两人在码头的旧账谈判细节。",
      source: "sync",
    },
  ];

  const imported = importEvalSnapshotForCurator(realSnapshot);
  assert.equal(imported.ok, true);
  if (!imported.ok) return;

  const extractedTurns = extractCuratorChatTurns(imported.bundle.chat);
  const f1Turn = extractedTurns.find((t) => t.floor === 1);
  assert.ok(f1Turn, "Floor 1 summary-only turn should be preserved with explicit sourceKind");
  assert.equal(f1Turn!.sourceKind, "historical_summary_only");
  assert.equal(f1Turn!.prose, "", "historicalSummaries MUST NEVER be duplicated into prose!");
  assert.ok(f1Turn!.summary?.includes("历史压缩摘要"));

  const safeImported = buildPlayerSafeChronicleInput(imported.bundle);
  assert.equal(
    safeImported.publicFacts.find((f) => f.id === "F1_SUMMARY_ONLY_FACT"),
    undefined,
    "historical_summary_only MUST NOT authorize backend facts as chat_prose-grounded!"
  );

  // (c) Adjacent-floor premature reveal check: F5 fact whose text only appears in F6 prose!
  const adjState = createDefaultState("adj_floor_test");
  adjState.micro.lastSyncedFloor = 6;
  adjState.micro.recentFacts = [
    {
      id: "F5_BORROWS_F6",
      floor: 5,
      swipeId: 0,
      branchSig: "s5",
      fact: "林砚在柜台下按响了暗铃。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["林砚"],
      holders: ["林砚"],
      evidence: "林砚在柜台下按响了暗铃。",
      source: "sync",
    },
  ];
  const adjChat = Array.from({ length: 7 }, () => ({
    mes: "",
    is_user: false,
    is_system: true,
    swipe_id: 0,
  }));
  adjChat[5] = {
    mes: "修钟铺里十分安静，只有挂钟轻轻滴答。",
    is_user: false,
    is_system: false,
    swipe_id: 0,
  };
  adjChat[6] = {
    mes: "次日清晨，林砚在柜台下按响了暗铃，提醒伙计闭门。",
    is_user: false,
    is_system: false,
    swipe_id: 0,
  };
  const adjBundle = {
    scenarioId: "adj_test",
    title: "相邻楼层防提前公开",
    subtitle: "",
    genreLabel: "测试",
    userName: "陈屿",
    charName: "林砚",
    chatBindingKey: "adj_floor_test",
    state: adjState,
    chat: adjChat,
    sourceOrigin: "imported_snapshot" as const,
  };

  const ingestAt5 = ingestChronicleBaseline(adjBundle, { maxFloor: 5 });
  const ingestFull = ingestChronicleBaseline(adjBundle);
  const projectFullAt5 = projectChronicleAtFloor(ingestFull.store, 5);

  assert.equal(
    ingestAt5.store.events.find((e) => e.id === "F5_BORROWS_F6"),
    undefined,
    "ingest(maxFloor: 5) must withhold F5 record whose text only exists at F6"
  );
  assert.equal(
    projectFullAt5.events.find((e) => e.id === "F5_BORROWS_F6"),
    undefined,
    "project(fullStore, 5) MUST ALSO withhold F5 record (NEVER borrow F6 prose into F5!)"
  );
  assert.ok(
    !JSON.stringify(projectFullAt5).includes("暗铃"),
    "F5 view from full store must match ingest(maxFloor: 5) with zero F6 premature reveal"
  );
});

test("Round-3 Audit Repro #2B: Manual alias merge after F24 (林砚 -> 沈砚) NEVER backflows into F8 view or F8 prompt", () => {
  const scenario = createMistHarborScenario();
  const base = ingestChronicleBaseline(scenario).store;
  const curated = runOfflineDemoChronicleCuration(scenario, base).store;

  // User merges "林砚" -> "沈砚" after F24 reveal
  const mergedStore = mergeCharacterAliasOverride(curated, "林砚", "沈砚", 24);

  // At F24/F26, the merge takes effect
  const view24 = projectChronicleAtFloor(mergedStore, 24);
  assert.ok(
    view24.characters.some((c) => c.canonicalName === "沈砚"),
    "Alias merge should apply at F24+"
  );

  // At F8, the future true name "沈砚" MUST NOT appear in projected view OR Track A prompt!
  const view8 = projectChronicleAtFloor(mergedStore, 8);
  assert.ok(
    !JSON.stringify(view8).includes("沈砚"),
    "Alias merge at F24 must NOT backflow '沈砚' into F8 projected Chronicle!"
  );
  assert.ok(
    view8.characters.some((c) => c.canonicalName === "林砚"),
    "At F8 the character must still be listed under '林砚'"
  );

  const safeAt8 = buildPlayerSafeChronicleInput(scenario, { asOfFloor: 8 });
  const promptAt8 = buildPlayerChroniclePrompt(safeAt8, mergedStore);
  assert.ok(
    !`${promptAt8.systemPrompt}\n${promptAt8.userPrompt}`.includes("沈砚"),
    "Alias merge at F24 must NOT backflow '沈砚' into F8 Track A Prompt!"
  );
});

test("Audit Repro #2 (Epistemic Tiers): Unrevealed NPC-only dormantFact withheld, grounded cutaway preserved as reader_observed, zero secret leaks", () => {
  const scenario = createMistHarborScenario();
  const { store, safeInput } = ingestChronicleBaseline(scenario);

  assert.equal(store.events.find((e) => e.id === "EV_F6_NPC_HIDDEN"), undefined);
  const withheldEntry = safeInput.withheldFactsAudit.find((w) => w.id === "EV_F6_NPC_HIDDEN");
  assert.ok(withheldEntry);
  assert.equal(withheldEntry!.reason, "npc_only_no_public_prose_grounding");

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
  assert.equal(safeMutated.publicFacts.find((f) => f.id === "EV_F6_NPC_SECRET_WITH_NAME"), undefined);
  assert.equal(safeMutated.publicFacts.find((f) => f.id === "EV_F6_NPC_UNEXPRESSED_BELIEF"), undefined);
  assert.ok(!JSON.stringify(safeMutated.publicFacts).includes("灯塔地下密室"));

  const cutawayEv = store.events.find((e) => e.id === "EV_F12_CUTAWAY");
  assert.ok(cutawayEv, "Valid prose-grounded cutaway scene must be preserved");
  assert.equal(cutawayEv!.epistemicTier, "reader_observed");
  assert.ok(
    cutawayEv!.provenanceKind === "direct_chat_prose" ||
      cutawayEv!.provenanceKind === "prose_excerpt_only"
  );

  // v4 separation of prose extraction from semantic authorization:
  // At L0, assistant-turn prose excerpts stay neutral `reader_observed` with `holders: []` (ZERO automatic backend inheritance).
  assert.equal(store.events.find((e) => e.id === "EV_F14_1")?.epistemicTier, "reader_observed");
  assert.deepEqual(store.events.find((e) => e.id === "EV_F14_1")?.holders, []);
  assert.equal(store.events.find((e) => e.id === "EV_F10_1")?.epistemicTier, "reader_observed");

  // Semantic tier classification (`npc_belief` / `pc_known`) enters strictly via semantic curation (`eventAnnotations`).
  const curatedStore = runOfflineDemoChronicleCuration(scenario, store).store;
  assert.equal(curatedStore.events.find((e) => e.id === "EV_F14_1")?.epistemicTier, "npc_belief");
  assert.deepEqual(curatedStore.events.find((e) => e.id === "EV_F14_1")?.holders, ["顾明微"]);
  assert.equal(curatedStore.events.find((e) => e.id === "EV_F10_1")?.epistemicTier, "pc_known");

  const prompt = buildPlayerChroniclePrompt(safeInput, store);
  const projected = projectChronicleAtFloor(store, 26);
  const markers = scenario.auditSecretMarkers || [];
  assert.deepEqual(auditPayloadForSecretLeaks(safeInput, markers), []);
  assert.deepEqual(auditPayloadForSecretLeaks(prompt, markers), []);
  assert.deepEqual(auditPayloadForSecretLeaks(projected, markers), []);
});

/* =========================================================================
 * 3. Round-3 Core Problem #2: Historical Curation Non-Regression &
 *    Fail-Closed State Input Verification
 * ========================================================================= */

test("Round-3 Audit Repro #3A: Curating F12 then F6 in Rainy Bookshop (and F26 then F12 in Mist Harbor) NEVER overwrites future progress", () => {
  // (a) Auditor Repro A: Rainy Bookshop F12 -> F6
  const cozy = createRainyBookshopScenario();
  const cozyL0 = ingestChronicleBaseline(cozy).store;
  const afterF12 = runOfflineDemoChronicleCuration(cozy, cozyL0, { jobAnchorFloor: 12 });
  assert.equal(afterF12.validation.ok, true);
  assert.equal(afterF12.store.lastSemanticCuratedFloor, 12);
  assert.equal(
    afterF12.store.promises.find((p) => p.id === "DEMO_PRM_BOOK_F4")?.status,
    "fulfilled",
    "After F12 curation, DEMO_PRM_BOOK_F4 must be fulfilled"
  );

  // Now run curation at historical floor F6 on the F12-curated store!
  const afterF6 = runOfflineDemoChronicleCuration(cozy, afterF12.store, { jobAnchorFloor: 6 });
  assert.equal(afterF6.validation.ok, false, "Historical F6 job must NOT mutate F12-curated live store");
  assert.equal(afterF6.validation.outcome, "rejected_historical_watermark_regressed");
  const liveBookPromise = afterF6.store.promises.find((p) => p.id === "DEMO_PRM_BOOK_F4");
  assert.equal(liveBookPromise?.status, "fulfilled", "Live store MUST retain F12 fulfilled status!");
  assert.equal(liveBookPromise?.resolvedAtFloor, 12, "Live store MUST retain resolvedAtFloor=12!");
  assert.equal(afterF6.store.lastSemanticCuratedFloor, 12);

  // Meanwhile, isolated historicalPreviewStore cleanly provides point-in-time F6 view without harming live store
  assert.ok(afterF6.historicalPreviewStore, "Should return isolated historicalPreviewStore for F6");
  assert.equal(
    afterF6.historicalPreviewStore!.promises.find((p) => p.id === "DEMO_PRM_BOOK_F4")?.status,
    "open"
  );

  // (b) Auditor Repro B: Mist Harbor F26 -> F12
  const mist = createMistHarborScenario();
  const mistL0 = ingestChronicleBaseline(mist).store;
  const mistF26 = runOfflineDemoChronicleCuration(mist, mistL0, { jobAnchorFloor: 26 });
  assert.equal(mistF26.validation.ok, true);
  assert.equal(mistF26.store.lastSemanticCuratedFloor, 26);
  assert.equal(mistF26.store.promises.find((p) => p.id === "DEMO_PRM_MIST_F10")?.status, "ambiguous");

  const mistF12 = runOfflineDemoChronicleCuration(mist, mistF26.store, { jobAnchorFloor: 12 });
  assert.equal(mistF12.validation.ok, false);
  assert.equal(mistF12.validation.outcome, "rejected_historical_watermark_regressed");
  assert.equal(
    mistF12.store.promises.find((p) => p.id === "DEMO_PRM_MIST_F10")?.status,
    "ambiguous",
    "Mist Harbor live store MUST retain F22 ambiguous promise status!"
  );
  assert.equal(mistF12.store.promises.find((p) => p.id === "DEMO_PRM_MIST_F10")?.resolvedAtFloor, 22);
  assert.ok(
    mistF12.store.characters
      .find((c) => c.canonicalName === "林砚")
      ?.aliases.some((a) => a.label === "沈砚"),
    "Mist Harbor live store MUST retain F24 alias!"
  );
  assert.equal(
    mistF12.store.characters.find((c) => c.canonicalName === "林砚")?.presenceStatus,
    "explicitly_offscreen",
    "Mist Harbor live store MUST retain F26 explicit offscreen presence!"
  );
});

test("Round-3 Audit Repro #3B: Full-prose fingerprint + FAIL-CLOSED missing stateInputPayloadAtAnchor", () => {
  const longPrefix = "秋雨连绵不断，雾港码头的石阶湿滑得反光，远处轮渡的汽笛在浓雾里拉得很长。".repeat(8);
  const baseTurns = [
    {
      floor: 0,
      role: "assistant" as const,
      swipeId: 0,
      sourceKind: "chat_prose" as const,
      prose: `${longPrefix}最终她答应了你的请求。`,
      summary: "港口初谈",
    },
    {
      floor: 2,
      role: "assistant" as const,
      swipeId: 0,
      sourceKind: "chat_prose" as const,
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

  // (b) FAIL-CLOSED: omitting stateInputPayloadAtAnchor MUST reject (never silently pass!)
  const missingState = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_1",
    turns: baseTurns,
  });
  assert.equal(missingState.ok, false, "Missing stateInputPayloadAtAnchor must fail closed!");
  assert.equal(missingState.outcome, "rejected_state_input_missing");

  // (c) Tail rewrite past char 180
  const tailRewrittenTurns = [
    { ...baseTurns[0], prose: `${longPrefix}最终她拒绝了你的请求。` },
    baseTurns[1],
  ];
  const tailRej = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_1",
    turns: tailRewrittenTurns,
    stateInputPayloadAtAnchor: statePayloadV1,
  });
  assert.equal(tailRej.ok, false);
  assert.equal(tailRej.outcome, "rejected_prose_diverged");

  // (d) Continue growth on anchorFloor
  const continuedAnchorTurns = [
    baseTurns[0],
    { ...baseTurns[1], prose: `${baseTurns[1].prose}随后他又突然改口取消了约定。` },
  ];
  const continueRej = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_1",
    turns: continuedAnchorTurns,
    stateInputPayloadAtAnchor: statePayloadV1,
  });
  assert.equal(continueRej.ok, false);
  assert.equal(continueRej.outcome, "rejected_anchor_continued");

  // (e) Structured public state input drift
  const stateDriftRej = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_1",
    turns: baseTurns,
    stateInputPayloadAtAnchor: { facts: [{ id: "F1", text: "拒绝请求" }] },
  });
  assert.equal(stateDriftRej.ok, false);
  assert.equal(stateDriftRej.outcome, "rejected_state_input_diverged");

  // (f) Swipe on anchorFloor
  const swipeRej = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_1",
    turns: [baseTurns[0], { ...baseTurns[1], swipeId: 1 }],
    stateInputPayloadAtAnchor: statePayloadV1,
  });
  assert.equal(swipeRej.ok, false);
  assert.equal(swipeRej.outcome, "rejected_swipe_mismatch");

  // (g) Rollback / floor delete
  const rollbackRej = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_1",
    turns: [baseTurns[0]],
    stateInputPayloadAtAnchor: statePayloadV1,
  });
  assert.equal(rollbackRej.ok, false);
  assert.equal(rollbackRej.outcome, "rejected_floor_rollback");

  // (h) Branch fork
  const forkRej = validateAsyncCommitAgainstLiveTimeline(anchor, {
    chatBindingKey: "test_chat::branch_2",
    turns: baseTurns,
    stateInputPayloadAtAnchor: statePayloadV1,
  });
  assert.equal(forkRej.ok, false);
  assert.equal(forkRej.outcome, "rejected_binding_mismatch");

  // (i) Pure append -> accepted_cold_hot_merge preserving hot tail!
  const appended = [
    ...baseTurns,
    { floor: 3, role: "user" as const, swipeId: 0, sourceKind: "chat_prose" as const, prose: "我决定先去城南药铺。" },
    { floor: 4, role: "assistant" as const, swipeId: 0, sourceKind: "chat_prose" as const, prose: "药铺掌柜递来旧收据。" },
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
 * 4. Round-3 Core Problem #3: Abolish Floor-Count Presence/Offscreen Rulings
 *    & Name-Mention = Onstage
 * ========================================================================= */

test("Round-3 Audit Repro #4: ZERO floor-count offscreen rulings (4/6 floors) and ZERO bare name-mention = onstage rulings", () => {
  const mist = createMistHarborScenario();
  const { store } = ingestChronicleBaseline(mist);

  // (a) Track A L0 Chronicle: 顾明微 was last mentioned 8 floors ago (F18 vs F26),
  // MUST NOT be automatically labeled `explicitly_offscreen`!
  const guL0 = store.characters.find((c) => c.canonicalName === "顾明微");
  assert.ok(guL0, "顾明微 should exist in Mist Harbor confirmed characters");
  assert.notEqual(
    guL0!.presenceStatus,
    "explicitly_offscreen",
    "L0 Chronicle must NEVER infer explicitly_offscreen solely from floor count!"
  );
  assert.equal(guL0!.presenceStatus, "recently_mentioned");

  // Non-character items like 黄铜挂钟 must NEVER appear in L0 characters!
  assert.equal(
    store.characters.find((c) => c.canonicalName === "黄铜挂钟"),
    undefined,
    "Item '黄铜挂钟' must NOT enter L0 characters"
  );

  // 林砚 mentioned at F24/F26 MUST NOT be automatically labeled `explicitly_onstage` in L0 either!
  const linYanL0 = store.characters.find((c) => c.canonicalName === "林砚");
  assert.ok(linYanL0);
  assert.notEqual(
    linYanL0!.presenceStatus,
    "explicitly_onstage",
    "L0 Chronicle must NEVER infer explicitly_onstage solely from name appearance!"
  );
  assert.equal(linYanL0!.presenceStatus, "recently_mentioned");

  // (b) Track B Derived Offscreen Evidence: separates archived `materialReadiness` from `whereaboutsKnown` & `presenceAssessment`!
  const derived = deriveOffscreenContextFromSnapshot(mist);
  assert.equal(
    derived.overallReadiness,
    "materials_ready_whereabouts_pending",
    "When materials are rich but structured presence/whereabouts are unconfirmed, overallReadiness must say so honestly!"
  );

  const zhou = derived.actors.find((a) => a.name === "周叙");
  const gu = derived.actors.find((a) => a.name === "顾明微");
  assert.ok(zhou && gu);
  assert.equal(zhou!.materialReadiness, "rich_materials");
  assert.equal(zhou!.whereaboutsKnown, false, "Must NOT claim whereaboutsKnown without structured location/departure!");
  assert.equal(zhou!.presenceAssessment, "recently_mentioned");
  assert.notEqual(zhou!.presenceAssessment, "explicitly_offscreen");
  assert.equal(gu!.lastMentionedFloor, 18);
  assert.equal(gu!.whereaboutsKnown, false);
  assert.notEqual(gu!.presenceAssessment, "explicitly_offscreen");

  // (c) Synthetic test: someone mentioned ONLY in dialogue on F26 ("她提到老张上周去了南方")
  // must NOT be declared explicitly_onstage!
  const mentionOnlyState = createDefaultState("mention_only_test");
  mentionOnlyState.micro.lastSyncedFloor = 26;
  mentionOnlyState.macro.characterArcs = [
    {
      id: "ARC_LAOZHANG",
      name: "老张",
      armor: "沉默寡言的老修船匠",
      fracture: "惦记南方船厂旧债",
      shiftEvidence: "托人打听南方船厂近况",
      nextCatalyst: "南方来信",
    },
  ];
  const mentionChat = Array.from({ length: 27 }, () => ({
    mes: "",
    is_user: false,
    is_system: true,
    swipe_id: 0,
  }));
  mentionChat[26] = {
    mes: "我们在茶馆里闲聊时，她随口提到老张的名字，说不知他近来如何。",
    is_user: false,
    is_system: false,
    swipe_id: 0,
  };
  const mentionBundle = {
    scenarioId: "mention_only",
    title: "仅被提及测试",
    subtitle: "",
    genreLabel: "测试",
    userName: "陈屿",
    charName: "苏禾",
    chatBindingKey: "mention_only_test",
    state: mentionOnlyState,
    chat: mentionChat,
    sourceOrigin: "imported_snapshot" as const,
  };
  const mentionDerived = deriveOffscreenContextFromSnapshot(mentionBundle);
  const laoZhang = mentionDerived.actors.find((a) => a.name === "老张");
  assert.ok(laoZhang);
  assert.equal(laoZhang!.lastMentionedFloor, 26);
  assert.equal(laoZhang!.floorsSinceLastMention, 0);
  assert.equal(
    laoZhang!.presenceAssessment,
    "recently_mentioned",
    "Name appearing in F26 dialogue MUST NOT be classified as explicitly_onstage!"
  );
  assert.equal(laoZhang!.whereaboutsKnown, false);
});

/* =========================================================================
 * 5. Zero Overreaching Regex/Co-occurrence Inference & Strict Demo Separation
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
      fact: "陈屿答应下周归还旧书，林砚其实本名张三。",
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
      fact: "两人在茶馆偶遇，各自喝茶并未提起旧书。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["陈屿", "林砚"],
      holders: ["陈屿"],
      evidence: "两人在茶馆偶遇，各自喝茶并未提起旧书。",
      source: "sync",
    },
  ];
  const chat = Array.from({ length: 11 }, () => ({
    mes: "",
    is_user: false,
    is_system: true,
    swipe_id: 0,
  }));
  chat[2] = { mes: "陈屿答应下周归还旧书，林砚其实本名张三。", is_user: false, is_system: false, swipe_id: 0 };
  chat[8] = { mes: "两人在茶馆偶遇，各自喝茶并未提起旧书。", is_user: false, is_system: false, swipe_id: 0 };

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
  assert.equal(store.promises.length, 0);
  assert.equal(store.causalLinks.length, 0);
  assert.equal(store.characters.find((c) => c.canonicalName === "林砚")?.aliases.length ?? 0, 0);

  const demoAttempt = runOfflineDemoChronicleCuration(bundle, store);
  assert.equal(demoAttempt.store.promises.length, 0);
  assert.equal(demoAttempt.store.causalLinks.length, 0);

  const mist = createMistHarborScenario();
  const mistL0 = ingestChronicleBaseline(mist).store;
  assert.equal(mistL0.promises.length, 0);
  const mistDemo = runOfflineDemoChronicleCuration(mist, mistL0);
  assert.ok(mistDemo.store.promises.length >= 1);
  assert.ok(mistDemo.store.promises.every((p) => p.origin === "offline_demo_mock"));
});

/* =========================================================================
 * 6. Real NdeEvalSnapshotV1 Import & Evidence-Grounded Offscreen Context
 * ========================================================================= */

test("Audit Repro #5: Real NdeEvalSnapshotV1 from L1_BRAIN_EVAL_CASES derives honest evidence & abstains offline", () => {
  const realCase = L1_BRAIN_EVAL_CASES[0];
  assert.ok(realCase && realCase.snapshot.ctx);

  const realSnapshot = buildEvalSnapshotV1({
    state: realCase.snapshot.state,
    apiSettings: createDefaultApiSettings(),
    hCtx: realCase.snapshot.ctx,
    wakeupDecision: { shouldWake: true, kind: "brain_tick", reason: "test_export" },
    wakeupOptions: {},
    hasNewWorldbookEntries: false,
    title: realCase.title,
  });

  const imported = importEvalSnapshotForCurator(realSnapshot);
  assert.equal(imported.ok, true);
  if (!imported.ok) return;

  assert.equal(imported.bundle.sourceOrigin, "imported_snapshot");
  assert.equal(imported.bundle.demoOffscreenActors, undefined);

  const { store: realChronicle, safeInput: realSafeInput } = ingestChronicleBaseline(imported.bundle);
  assert.ok(realChronicle.turns.length > 0);
  assert.deepEqual(
    auditPayloadForSecretLeaks(realSafeInput, imported.bundle.auditSecretMarkers || []),
    []
  );

  const derived = deriveOffscreenContextFromSnapshot(imported.bundle);
  assert.equal(derived.baseFloor, realCase.snapshot.ctx.lastFloor);
  assert.ok(derived.summaryReason.length > 0);
  // Real snapshot actors never falsely claim confirmed whereabouts when unprovided
  assert.ok(derived.actors.every((a) => a.whereaboutsKnown === false));

  const offStore = createInitialOffscreenStore(imported.bundle);
  assert.equal(offStore.demoActors.length, 0);
  const digestBefore = computeProductionStateDigest(imported.bundle.state);
  const { store: checkedStore, run: checkRun } = runOfflineDemoOffscreenPreview(
    imported.bundle,
    offStore,
    { elapsedTimeLabel: "离别一周" }
  );
  assert.equal(computeProductionStateDigest(imported.bundle.state), digestBefore);
  assert.equal(checkRun.isolationReceipt.productionStateMutated, false);
  assert.equal(checkRun.runMode, "insufficient_context_abstained");
  assert.equal(checkRun.reunionCandidates.length, 0);
  assert.equal(checkedStore.runs[0].evolutions[0].origin, "deterministic_abstention");

  // Minimal empty snapshot -> insufficient_cannot_simulate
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
 * 7. Track B Quarantine, Demo Showcase & Non-Destructive User Controls
 * ========================================================================= */

test("Track B demo showcase & commitOffscreenSimulationProposal enforce strict zero-writeback and quarantine", () => {
  const mist = createMistHarborScenario();
  const digestBefore = computeProductionStateDigest(mist.state);
  const offStore = createInitialOffscreenStore(mist);

  assert.equal(offStore.derivedEvidence.overallReadiness, "materials_ready_whereabouts_pending");
  const zhouEvidence = offStore.derivedEvidence.actors.find((a) => a.name === "周叙");
  assert.ok(zhouEvidence && zhouEvidence.linkedClockTitles.length > 0);
  assert.equal(zhouEvidence!.lastMentionedFloor, 22);
  assert.equal(zhouEvidence!.whereaboutsKnown, false);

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

  const candId = deadlineRun.store.reunionCandidates[0].id;
  const approved = updateReunionCandidateStatus(deadlineRun.store, candId, "approved_for_future_brain");
  assert.equal(
    approved.reunionCandidates.find((c) => c.id === candId)?.reviewStatus,
    "approved_for_future_brain"
  );
  assert.equal(computeProductionStateDigest(mist.state), digestBefore);

  const cozy = createRainyBookshopScenario();
  const cozyOff = runOfflineDemoOffscreenPreview(cozy, createInitialOffscreenStore(cozy), {
    presetKey: "short_gap",
  });
  assert.equal(
    cozyOff.run.evolutions.some((e) => e.participationPolicy === "irreversible_cost"),
    false
  );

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
        reviewStatus: "approved_for_future_brain",
        origin: "curator_model_proposal",
      },
    ],
  });
  assert.equal(customCommit.run.reunionCandidates[0].reviewStatus, "quarantined_draft");
});

test("User non-destructive overrides (effectiveAtFloor correction, bookmark, hide, alias merge) + cold/hot merge never mutate NdeV5State", () => {
  const scenario = createMistHarborScenario();
  const digestBefore = computeProductionStateDigest(scenario.state);
  let { store } = ingestChronicleBaseline(scenario);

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

  store = mergeCharacterAliasOverride(store, "顾明微", "顾记者", 26);
  assert.ok(projectChronicleAtFloor(store, 26).characters.some((c) => c.canonicalName === "顾记者"));
  assert.ok(!projectChronicleAtFloor(store, 14).characters.some((c) => c.canonicalName === "顾记者"));

  const compacted = compactChronicleStore(store);
  assert.ok(measureChronicleFootprint(compacted).totalBytes > 0);
  assert.equal(computeProductionStateDigest(scenario.state), digestBefore);

  // Cold/hot merge with explicit stateInputPayloadAtAnchor (fail-closed compliant!)
  const baseTurns = extractCuratorChatTurns(scenario.chat);
  const anchorSafe = buildPlayerSafeChronicleInput(scenario, { asOfFloor: 24 });
  const appendedTurns = [
    ...baseTurns,
    {
      floor: 27,
      role: "user" as const,
      swipeId: 0,
      sourceKind: "chat_prose" as const,
      prose: "北上途中重读旧账笔记。",
    },
  ];
  const mergedRes = runOfflineDemoChronicleCuration(scenario, store, {
    jobAnchorFloor: 24,
    simulatedLiveTimeline: {
      chatBindingKey: scenario.chatBindingKey,
      turns: appendedTurns,
      stateInputPayloadAtAnchor: buildChronicleStateInputPayload(anchorSafe),
    },
  });
  assert.equal(mergedRes.validation.outcome, "accepted_cold_hot_merge");
  assert.ok(mergedRes.store.events.some((e) => e.floor === 27 && e.sourceKind === "hot_tail_prose"));

  // Direct defense-in-depth test on applyChronicleCurationPatch: even if a newer floor patch carries an older
  // promise observation (`observedUpToFloor: 6`), it MUST NOT regress an existing `fulfilled` promise (`observedUpToFloor: 12`)!
  const cozy = createRainyBookshopScenario();
  const cozyCurated12 = runOfflineDemoChronicleCuration(cozy, ingestChronicleBaseline(cozy).store, {
    jobAnchorFloor: 12,
  }).store;
  const safe12 = buildPlayerSafeChronicleInput(cozy, { asOfFloor: 12 });
  const stalePromisePatchRes = applyChronicleCurationPatch(
    cozyCurated12,
    {
      patchId: "PATCH_STALE_PROMISE",
      origin: "curator_model_proposal",
      anchorFingerprint: safe12.fingerprint,
      coveredUpToFloor: 12,
      promises: [
        {
          id: "DEMO_PRM_BOOK_F4",
          title: "修补散页绝版诗集书脊并雨夜归还",
          parties: ["林深", "苏禾"],
          madeAtFloor: 4,
          revealedAtFloor: 4,
          observedUpToFloor: 6, // older observation!
          status: "open",
          summary: "旧状态",
          evidenceQuote: "旧引文",
          epistemicTier: "pc_known",
          origin: "curator_model_proposal",
        },
      ],
    },
    {
      chatBindingKey: cozy.chatBindingKey,
      turns: extractCuratorChatTurns(cozy.chat),
      stateInputPayloadAtAnchor: buildChronicleStateInputPayload(safe12),
    }
  );
  assert.equal(stalePromisePatchRes.validation.ok, true);
  assert.equal(
    stalePromisePatchRes.store.promises.find((p) => p.id === "DEMO_PRM_BOOK_F4")?.status,
    "fulfilled",
    "Defense-in-depth monotonic merge MUST prevent older observedUpToFloor from regressing fulfilled promise!"
  );
});

/* =========================================================================
 * 8. Round-4 Audit Phase-Closure: Unified Source Permissions Across ALL
 *    Backend Channels, Partial-Landing Trace Stripping, Semantic Decoupling,
 *    and Strict Character vs. Non-Person Entity Separation
 * ========================================================================= */

test("Round-4 Repro #1 (BRAIN-11 Real Snapshot): Backend relationNote & ungrounded milestone NEVER bypass into Track A, while Track B retains evidence", () => {
  const brain11 = L1_BRAIN_EVAL_CASES.find((c) => c.id === "BRAIN-11");
  assert.ok(brain11 && brain11.snapshot.ctx, "Real BRAIN-11 eval case must exist");

  const mutatedState = JSON.parse(JSON.stringify(brain11.snapshot.state));
  // Inject exact auditor-reproduced Brain F28 backend relation judgment + ungrounded milestone
  mutatedState.macro.relationNotes = [
    ...(mutatedState.macro.relationNotes || []),
    {
      id: "RN_BRAIN11_F28",
      subject: "周明川",
      note: "对师父留下的航海器物极为看重，只肯在见到实据时松口谈旧年航道",
      floor: 28,
      status: "active",
    },
  ];
  mutatedState.macro.coldMilestones = [
    ...(mutatedState.macro.coldMilestones || []),
    {
      id: "MS_BRAIN11_F28",
      volume: 1,
      floor: 28,
      inscription: "周明川暗中定下试探主角底细的规矩",
    },
  ];

  const snapshot = buildEvalSnapshotV1({
    state: mutatedState,
    apiSettings: createDefaultApiSettings(),
    hCtx: brain11.snapshot.ctx,
    wakeupDecision: { shouldWake: true, kind: "brain_tick", reason: "round4_brain11_audit" },
    wakeupOptions: {},
    hasNewWorldbookEntries: false,
    title: brain11.title,
  });

  const imported = importEvalSnapshotForCurator(snapshot);
  assert.equal(imported.ok, true);
  if (!imported.ok) return;

  const { store, safeInput } = ingestChronicleBaseline(imported.bundle);
  const prompt = buildPlayerChroniclePrompt(safeInput, store);
  const projected = projectChronicleAtFloor(store, store.latestObservedFloor);
  const combinedTrackA = JSON.stringify({ safeInput, store, prompt, projected });

  for (const leak of [
    "对师父留下的航海器物极为看重",
    "只肯在见到实据时松口谈旧年航道",
    "暗中定下试探主角底细的规矩",
  ]) {
    assert.ok(
      !combinedTrackA.includes(leak),
      `Unverified Brain backend judgment/milestone "${leak}" MUST NOT leak into Track A!`
    );
  }

  // Audit log must explicitly record withheld relation_note & milestone channels
  assert.ok(
    safeInput.withheldFactsAudit.some(
      (w) =>
        w.id === "RN_BRAIN11_F28" &&
        w.sourceChannel === "relation_note" &&
        w.reason === "backend_judgment_no_public_prose_grounding"
    )
  );
  assert.ok(
    safeInput.withheldFactsAudit.some(
      (w) =>
        w.id === "MS_BRAIN11_F28" &&
        w.sourceChannel === "milestone" &&
        w.reason === "backend_milestone_no_public_prose_grounding"
    )
  );
  assert.ok(safeInput.strippedBackstageStats.backendRelationNotesWithheld >= 1);
  assert.ok(safeInput.strippedBackstageStats.backendMilestonesWithheld >= 1);

  // Real public prose at F34 IS directly visible (as chat_prose-grounded fact or direct_prose_turn);
  // historical summaries stay segregated (`evidenceQuote: ""`)
  assert.ok(
    store.events.some(
      (e) =>
        e.floor === 34 &&
        (e.provenanceKind === "direct_chat_prose" || e.provenanceKind === "prose_excerpt_only") &&
        e.evidenceQuote.length > 0
    ),
    "Real F34 chat_prose must remain visible in Track A"
  );
  const summaryEvents = store.events.filter((e) => e.provenanceKind === "historical_summary_only");
  assert.ok(summaryEvents.length > 0, "Historical summaries should remain transparently listed");
  assert.ok(
    summaryEvents.every((e) => e.evidenceQuote === ""),
    "Historical summaries must NEVER populate evidenceQuote as verbatim prose"
  );

  // Track B (authorized backstage) STILL legitimately retains 周明川's backend relationNote!
  const trackB = deriveOffscreenContextFromSnapshot(imported.bundle);
  const zhouEvidence = trackB.actors.find((a) => a.name === "周明川");
  assert.ok(zhouEvidence, "Track B should derive 周明川 evidence");
  assert.ok(
    zhouEvidence!.evidencedRelationNotes.some((n) => n.includes("航海器物")),
    "Track B backstage ecology must still have access to Brain relationNotes"
  );
});

test("Round-4 Repro #2 (BRAIN-10 Partial-Landing Trace): Unlanded design details stripped & shop '东街阵器铺' NEVER enters Characters", () => {
  const brain10 = L1_BRAIN_EVAL_CASES.find((c) => c.id === "BRAIN-10");
  assert.ok(brain10 && brain10.snapshot.ctx, "Real BRAIN-10 eval case must exist");

  const runBrain10TraceScenario = (f44Prose: string, label: string) => {
    const mutatedState = JSON.parse(JSON.stringify(brain10.snapshot.state));
    mutatedState.micro.lastSyncedFloor = 44;
    // Production Sync resolved TR_42_1 by copying full original Brain design text into plantedTraces[].echo
    mutatedState.macro.plantedTraces = [
      ...(mutatedState.macro.plantedTraces || []),
      {
        id: "TR_42_1",
        focus: "东街阵器铺",
        echo: "坊市东街阵器铺近半月忽然多出几批成色极佳的粗灵石，掌柜出手阔绰，修补工期缩短一半",
        floor: 44,
        swipeId: 0,
        status: "planted",
        relatedFactIds: [],
      },
    ];

    const hCtx = {
      ...JSON.parse(JSON.stringify(brain10.snapshot.ctx)),
      lastFloor: 44,
      recentTurns: [
        ...(brain10.snapshot.ctx?.recentTurns || []),
        {
          floor: 43,
          role: "user" as const,
          summary: "",
          proseExcerpt: "我去坊市转了一圈，顺道打听矿石行市。",
          rawLength: 20,
          swipeId: 0,
        },
        {
          floor: 44,
          role: "assistant" as const,
          summary: "",
          proseExcerpt: f44Prose,
          rawLength: f44Prose.length,
          swipeId: 0,
        },
      ],
    };

    const snapshot = buildEvalSnapshotV1({
      state: mutatedState,
      apiSettings: createDefaultApiSettings(),
      hCtx,
      wakeupDecision: { shouldWake: false, kind: "none", reason: "round4_brain10_audit" },
      wakeupOptions: {},
      hasNewWorldbookEntries: false,
      title: `${brain10.title} (${label})`,
    });

    const imported = importEvalSnapshotForCurator(snapshot);
    assert.equal(imported.ok, true);
    if (!imported.ok) return;

    const { store, safeInput } = ingestChronicleBaseline(imported.bundle);
    const prompt = buildPlayerChroniclePrompt(safeInput, store);
    const projected = projectChronicleAtFloor(store, 44);
    const combinedTrackA = JSON.stringify({ safeInput, store, prompt, projected });

    // Unlanded design card details MUST NEVER leak into Track A, evidenceQuote, or Prompt!
    for (const unlanded of ["掌柜出手阔绰", "修补工期缩短一半"]) {
      assert.ok(
        !combinedTrackA.includes(unlanded),
        `[${label}] Unlanded trace design detail "${unlanded}" MUST NOT leak into Track A!`
      );
    }

    // Actual F44 public prose MUST still be cleanly presented to the player!
    assert.ok(
      store.events.some((e) => e.floor === 44 && e.evidenceQuote.includes("东街阵器铺")),
      `[${label}] Real F44 chat_prose must still be visible in Track A`
    );

    // Shop name "东街阵器铺" MUST NEVER be promoted into Characters (`人物档案`)!
    assert.equal(
      store.characters.find((c) => c.canonicalName === "东街阵器铺"),
      undefined,
      `[${label}] Shop '东街阵器铺' MUST NOT appear in store.characters!`
    );
    assert.equal(
      projected.characters.find((c) => c.canonicalName === "东街阵器铺"),
      undefined,
      `[${label}] Shop '东街阵器铺' MUST NOT appear in projected.characters!`
    );
  };

  // Variant A (Auditor's exact repro): F44 prose ONLY mentions "东街阵器铺最近收了好矿" -> TR_42_1 withheld, F44 direct_prose_turn shown
  runBrain10TraceScenario(
    "听码头脚夫随口说起，坊市东街阵器铺最近收了好矿，价钱给得比往常公道。",
    "minimal_mention"
  );

  // Variant B (Partial landing): F44 prose matches first clause ("多出几批成色极佳的粗灵石") ONLY -> TR_42_1 stripped down to F44 prose excerpt ONLY!
  runBrain10TraceScenario(
    "坊市东街阵器铺近半月忽然多出几批成色极佳的粗灵石，引得几个散修驻足打听。",
    "partial_landing"
  );
});

test("Round-4 Repro #3 (Semantic Decoupling): Conflicting backend records matching same F6 prose NEVER stamp npc_belief or holders onto L0 prose excerpt", () => {
  const scenario = createMistHarborScenario();
  scenario.state.macro.dormantFacts = (scenario.state.macro.dormantFacts || []).filter(
    (f) => f.floor !== 6
  );

  // Inject 3 conflicting backend records all pointing to the exact same F6 sentence "林砚头也不抬地拨紧手里的游丝"
  scenario.state.macro.dormantFacts.push(
    {
      id: "F6_BACKEND_BELIEF_CONFLICT",
      floor: 6,
      swipeId: 0,
      branchSig: "c1",
      fact: "林砚头也不抬地拨紧手里的游丝，内心盘算试探陈屿底细。",
      epistemicType: "belief",
      certainty: "uncertain",
      involvedEntities: ["林砚", "黄铜挂钟"],
      holders: ["林砚"],
      evidence: "林砚头也不抬地拨紧手里的游丝",
      source: "sync",
    },
    {
      id: "F6_BACKEND_VERBATIM_WITH_BELIEF_TAG",
      floor: 6,
      swipeId: 0,
      branchSig: "c2",
      fact: "林砚头也不抬地拨紧手里的游丝",
      epistemicType: "belief",
      certainty: "uncertain",
      involvedEntities: ["林砚"],
      holders: ["林砚"],
      evidence: "林砚头也不抬地拨紧手里的游丝",
      source: "sync",
    },
    {
      id: "F6_BACKEND_FACT_CODEWORD",
      floor: 6,
      swipeId: 0,
      branchSig: "c3",
      fact: "林砚头也不抬地拨紧手里的游丝，暗示暗号松烟七号。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["林砚", "盐运账房"],
      holders: ["林砚"],
      evidence: "",
      source: "sync",
    }
  );

  const { store, safeInput } = ingestChronicleBaseline(scenario);
  const f6LedgerEvents = store.events.filter(
    (e) => e.floor === 6 && e.sourceKind === "fact_ledger"
  );

  // Deduplicated to ONE single neutral prose excerpt — zero conflicting stamps!
  assert.equal(
    f6LedgerEvents.length,
    1,
    "Multiple conflicting backend records pointing to the same F6 prose must collapse to one neutral excerpt"
  );
  assert.equal(
    f6LedgerEvents[0].epistemicTier,
    "reader_observed",
    "L0 MUST NOT inherit backend epistemicType='belief' onto a matched prose excerpt"
  );
  assert.deepEqual(
    f6LedgerEvents[0].holders,
    [],
    "L0 MUST NOT inherit backend holders=['林砚'] onto an assistant-turn prose excerpt"
  );
  assert.equal(f6LedgerEvents[0].certainty, "confirmed");
  assert.ok(!JSON.stringify({ store, safeInput }).includes("松烟七号"));
  assert.ok(!JSON.stringify({ store, safeInput }).includes("试探陈屿底细"));
});

test("Round-4 Repro #4 (Entity vs. Character Separation): Items, shops, orgs, and locations in involvedEntities/trace.focus NEVER enter Characters", () => {
  const scenario = createMistHarborScenario();
  scenario.state.macro.dormantFacts = scenario.state.macro.dormantFacts || [];
  scenario.state.macro.dormantFacts.push({
    id: "EV_F6_NON_PERSON_ENTITIES",
    floor: 6,
    swipeId: 0,
    branchSig: "np1",
    fact: "老巷修钟铺里弥漫着机油味。",
    epistemicType: "fact",
    certainty: "confirmed",
    involvedEntities: ["老巷修钟铺", "黄铜挂钟", "暗绿色铁盒", "盐运账房", "航务局"],
    holders: ["林砚"],
    evidence: "老巷修钟铺里弥漫着机油味。",
    source: "sync",
  });

  const { store } = ingestChronicleBaseline(scenario);
  const charNames = store.characters.map((c) => c.canonicalName);

  // Confirmed human characters who appeared in prose ARE present
  assert.ok(charNames.includes("林砚"));
  assert.ok(charNames.includes("周叙"));
  assert.ok(charNames.includes("顾明微"));

  // Non-person entities MUST NEVER appear in `store.characters`
  for (const nonPerson of ["老巷修钟铺", "黄铜挂钟", "暗绿色铁盒", "盐运账房", "航务局"]) {
    assert.ok(
      !charNames.includes(nonPerson),
      `Non-person entity "${nonPerson}" MUST NOT enter store.characters!`
    );
  }
});

/* =========================================================================
 * 9. Task B — Intact Utterance Context & Anti-Truncation Regressions
 * ========================================================================= */

test("Task B-1 (Auditor Mist Harbor F6 Repro): Negated/rumor substring NEVER becomes bare affirmative fact, title, or prompt line", () => {
  const scenario = createMistHarborScenario();
  const f6Prose = "林砚说：“我没说过沈砚已经上船，那只是码头上的传言。”";
  scenario.chat[6].mes = f6Prose;
  scenario.state.macro.coldMilestones = [];
  scenario.state.macro.plantedTraces = [];
  scenario.state.macro.relationNotes = [];
  scenario.state.macro.dormantFacts = [
    {
      id: "EV_F6_HYP_RUMOR",
      floor: 6,
      swipeId: 0,
      branchSig: "task_b1",
      fact: "沈砚已经上船",
      epistemicType: "hypothesis",
      certainty: "uncertain",
      involvedEntities: ["林砚"],
      holders: ["林砚"],
      evidence: "",
      source: "sync",
    },
  ];
  scenario.state.micro.recentFacts = [];

  const { store, safeInput } = ingestChronicleBaseline(scenario, { maxFloor: 6 });
  const projected = projectChronicleAtFloor(store, 6);
  const prompt = buildPlayerChroniclePrompt(safeInput, store);

  const safeFact = safeInput.publicFacts.find((f) => f.id === "EV_F6_HYP_RUMOR");
  assert.ok(safeFact, "F6 public prose excerpt must still be preserved");
  assert.equal(safeFact!.provenanceKind, "prose_excerpt_only");
  assert.equal(safeFact!.fact, f6Prose);
  assert.equal(safeFact!.evidence, f6Prose, "Closing quotation mark ” must NEVER be chopped off");

  assert.ok(
    safeInput.withheldFactsAudit.some(
      (a) =>
        a.id === "EV_F6_HYP_RUMOR" &&
        a.reason === "backend_semantics_unverified_prose_only_emitted"
    ),
    "Audit log must record backend substring downgrade to prose_excerpt_only"
  );

  const storeEv = store.events.find((e) => e.id === "EV_F6_HYP_RUMOR");
  const projEv = projected.events.find((e) => e.id === "EV_F6_HYP_RUMOR");
  assert.ok(storeEv && projEv);
  assert.equal(storeEv!.provenanceKind, "prose_excerpt_only");
  assert.equal(storeEv!.title, f6Prose);
  assert.equal(storeEv!.summary, f6Prose);
  assert.equal(storeEv!.evidenceQuote, f6Prose);
  assert.equal(projEv!.title, f6Prose);
  assert.equal(projEv!.summary, f6Prose);
  assert.equal(projEv!.evidenceQuote, f6Prose);

  const promptLine = prompt.userPrompt
    .split("\n")
    .find((line) => line.includes("EV_F6_HYP_RUMOR"));
  assert.equal(
    promptLine,
    `- [F6][prose_excerpt_only][id=EV_F6_HYP_RUMOR] ${f6Prose}`,
    "Track A Prompt must emit full intact utterance with speaker, negation, rumor qualifier, and closing quote"
  );
  assert.ok(
    !prompt.userPrompt.includes("- [F6][direct_chat_prose][id=EV_F6_HYP_RUMOR] 沈砚已经上船"),
    "Track A Prompt must NEVER emit bare affirmative claim"
  );
});

test("Task B-2 (Cross-Sentence Splice & Long-Paragraph Contiguity): Never matches across sentence boundary or glues non-adjacent units", () => {
  // Variant A: Adjacent cross-sentence boundary ("不是沈砚。已经上船的是港务署的押运员。")
  const scenarioA = createMistHarborScenario();
  const adjProse = "林砚摇头说不是沈砚。已经上船的是港务署的押运员。";
  scenarioA.chat[6].mes = adjProse;
  scenarioA.state.macro.coldMilestones = [];
  scenarioA.state.macro.plantedTraces = [];
  scenarioA.state.macro.relationNotes = [];
  scenarioA.state.macro.dormantFacts = [
    {
      id: "EV_F6_CROSS_ADJ",
      floor: 6,
      swipeId: 0,
      branchSig: "task_b2a",
      fact: "沈砚已经上船",
      epistemicType: "hypothesis",
      certainty: "uncertain",
      involvedEntities: ["林砚"],
      holders: [],
      evidence: "",
      source: "sync",
    },
  ];
  scenarioA.state.micro.recentFacts = [];

  const resA = ingestChronicleBaseline(scenarioA, { maxFloor: 6 });
  const evA = resA.store.events.find((e) => e.id === "EV_F6_CROSS_ADJ");
  assert.ok(evA);
  assert.equal(evA!.provenanceKind, "prose_excerpt_only");
  assert.equal(evA!.summary, adjProse);
  assert.equal(evA!.title, adjProse);
  assert.ok(evA!.evidenceQuote.includes("林砚摇头说不是沈砚。"));
  assert.ok(evA!.evidenceQuote.includes("已经上船的是港务署的押运员。"));

  // Variant B: Long (> 350 chars) 3-unit paragraph — unit[0] + unit[2] both score, unit[1] sits between them.
  // Excerpt MUST be a strictly contiguous verbatim substring of the original paragraph (NEVER unit[0] + unit[2]!).
  const u0 = "林砚在账台前翻出旧登记簿，提到沈砚的名字昨晚被划掉了。";
  const u1 =
    "接着阿婆端来两碗热茶，慢慢讲起码头连日大雾、渡船误点、搬运工在栈桥边排了半宿长队、仓库铁锁生锈难开、连灯塔看守都抱怨油灯快耗尽的琐碎近况，又细数了街角修补渔网的开销、杂货铺涨价的盐巴、渡口石阶上结的薄霜、修船厂迟迟未到的桐油、海关验货单积压成摞、茶馆里几位老船工争论潮汐涨落的闲话，以及巡夜更夫在老巷口多敲了半拍梆子的趣闻；后半段她还扯到东岸码头的旧仓库翻修、南街米铺新换的木招牌、城西诊所门前排起的长队、雨季过后青石板缝里冒出的苔藓、以及渡口茶棚换了新炉膛的零碎小事，足足絮叨了将近半个时辰，一直说到钟楼敲响第二遍。";
  const u2 = "最后伙计才补了一句，说已经上船的其实是来核查货单的船务稽查。";
  const longPara = u0 + u1 + u2;
  assert.ok(longPara.length > 300, `Long paragraph fixture must exceed 280-char contiguous window cap (got ${longPara.length})`);

  const located = locatePublicProseCandidate({
    fact: "沈砚已经上船的货单核查记录",
    evidence: "沈砚的名字昨晚被划掉了；已经上船的其实是来核查货单的船务稽查",
    targetFloor: 6,
    turnsUpToAsOf: [
      {
        floor: 6,
        role: "assistant",
        swipeId: 0,
        sourceKind: "chat_prose",
        prose: longPara,
      },
    ],
    involvedEntities: ["林砚"],
  });

  assert.equal(located.matched, true);
  assert.equal(located.exactFactVerbatimInProse, false);
  assert.ok(
    longPara.includes(located.verifiedProseExcerpt),
    "verifiedProseExcerpt MUST be a strictly contiguous verbatim substring of the source paragraph"
  );
  assert.ok(
    located.verifiedProseExcerpt !== u0 + u2,
    "Non-contiguous cross-sentence gluing (u0 + u2 skipping u1) MUST NEVER happen"
  );

  // Variant C: Short denial sentences (< 4 chars, e.g. "不是。") MUST NOT be discarded by segmentation!
  const shortUnits = segmentParagraphIntoIntactUnits("沈砚已经上船了吗？不是。");
  assert.deepEqual(shortUnits, ["沈砚已经上船了吗？", "不是。"]);
});

test("Task B-3 (Questions & Multi-Sentence Quoted Dialogue): Preserves question marks, closing quotes, and full multi-sentence quotes", () => {
  const scenario = createMistHarborScenario();
  const qProse = "周叙压低声音问：“沈砚已经上船了吗？”";
  scenario.chat[6].mes = qProse;
  scenario.state.macro.coldMilestones = [];
  scenario.state.macro.plantedTraces = [];
  scenario.state.macro.relationNotes = [];
  scenario.state.macro.dormantFacts = [
    {
      id: "EV_F6_Q",
      floor: 6,
      swipeId: 0,
      branchSig: "task_b3",
      fact: "沈砚已经上船",
      epistemicType: "hypothesis",
      certainty: "uncertain",
      involvedEntities: ["周叙"],
      holders: [],
      evidence: "",
      source: "sync",
    },
  ];
  scenario.state.micro.recentFacts = [];

  const { store, safeInput } = ingestChronicleBaseline(scenario, { maxFloor: 6 });
  const projected = projectChronicleAtFloor(store, 6);
  const prompt = buildPlayerChroniclePrompt(safeInput, store);

  const ev = store.events.find((e) => e.id === "EV_F6_Q");
  const pev = projected.events.find((e) => e.id === "EV_F6_Q");
  assert.ok(ev && pev);
  assert.equal(ev!.provenanceKind, "prose_excerpt_only");
  assert.equal(ev!.title, qProse);
  assert.equal(ev!.summary, qProse);
  assert.equal(ev!.evidenceQuote, qProse);
  assert.equal(pev!.title, qProse);
  assert.ok(prompt.userPrompt.includes(`- [F6][prose_excerpt_only][id=EV_F6_Q] ${qProse}`));

  // Multi-sentence dialogue inside a single paired quote MUST NEVER split at the internal `？`!
  const multiInsideQuote = "林砚摇头：“沈砚已经上船？别听码头胡扯，我压根没说过这话。”";
  assert.deepEqual(segmentParagraphIntoIntactUnits(multiInsideQuote), [multiInsideQuote]);

  // Declarative backend claim matching a bare interrogative unit without `?`/`？` MUST NOT become direct_chat_prose!
  const qCheck = locatePublicProseCandidate({
    fact: "沈砚已经上船了吗",
    evidence: "",
    targetFloor: 6,
    turnsUpToAsOf: [
      {
        floor: 6,
        role: "assistant",
        swipeId: 0,
        sourceKind: "chat_prose",
        prose: "沈砚已经上船了吗？",
      },
    ],
  });
  assert.equal(qCheck.exactFactVerbatimInProse, false);
  assert.equal(qCheck.verifiedProseExcerpt, "沈砚已经上船了吗？");
});

test("Task B-4 (Reported Speech & Leading-Quote Attribution): Preserves speaker framing, quotes, and post-quote qualifiers", () => {
  const cases = [
    {
      label: "indirect_reported",
      prose: "茶摊阿婆听码头脚夫转述，说沈砚已经上船，但谁也没亲眼见过。",
      fact: "沈砚已经上船",
    },
    {
      label: "leading_quote_comma",
      prose: "“沈砚已经上船，”茶摊阿婆压低声音，“码头上都在这么传，但我没信。”",
      fact: "沈砚已经上船",
    },
    {
      label: "leading_quote_period_with_post_attribution",
      prose: "“沈砚已经上船。”茶摊阿婆压低声音道，“其实谁也没亲眼见过。”",
      fact: "“沈砚已经上船。”",
    },
    {
      label: "preceding_speaker_plus_standalone_quote",
      prose: "林砚冷笑一声，指着谣言纸条念出上面那句假话。“沈砚已经上船。”",
      fact: "“沈砚已经上船。”",
    },
  ];

  for (const tc of cases) {
    const scenario = createMistHarborScenario();
    scenario.chat[6].mes = tc.prose;
    scenario.state.macro.coldMilestones = [];
    scenario.state.macro.plantedTraces = [];
    scenario.state.macro.relationNotes = [];
    scenario.state.macro.dormantFacts = [
      {
        id: `EV_F6_${tc.label}`,
        floor: 6,
        swipeId: 0,
        branchSig: tc.label,
        fact: tc.fact,
        epistemicType: "hypothesis",
        certainty: "uncertain",
        involvedEntities: ["林砚"],
        holders: [],
        evidence: "",
        source: "sync",
      },
    ];
    scenario.state.micro.recentFacts = [];

    const { store, safeInput } = ingestChronicleBaseline(scenario, { maxFloor: 6 });
    const projected = projectChronicleAtFloor(store, 6);
    const prompt = buildPlayerChroniclePrompt(safeInput, store);
    const ev = store.events.find((e) => e.id === `EV_F6_${tc.label}`);
    const pev = projected.events.find((e) => e.id === `EV_F6_${tc.label}`);

    assert.ok(ev && pev, `[${tc.label}] event must exist`);
    assert.equal(ev!.provenanceKind, "prose_excerpt_only", `[${tc.label}] must downgrade to prose_excerpt_only`);
    assert.equal(ev!.summary, tc.prose, `[${tc.label}] summary must retain intact utterance`);
    assert.equal(ev!.evidenceQuote, tc.prose, `[${tc.label}] evidenceQuote must retain intact utterance`);
    assert.equal(pev!.summary, tc.prose, `[${tc.label}] player view must retain intact utterance`);
    assert.notEqual(ev!.title, "沈砚已经上船", `[${tc.label}] title MUST NEVER be stripped down to bare claim`);
    assert.ok(
      prompt.userPrompt.includes(`- [F6][prose_excerpt_only][id=EV_F6_${tc.label}] ${tc.prose}`),
      `[${tc.label}] Track A Prompt must preserve full attribution & quotes`
    );
  }
});

test("Task B-5 (Complete Affirmative Verbatim Sentence): Genuine intact declarative sentence admitted as direct_chat_prose without false negative", () => {
  const scenario = createMistHarborScenario();
  const intactSentence = "林砚把柜台后那口挂钟擦干净，推过来半枚铜钥匙。";
  scenario.chat[6].mes = `秋末海雾漫过雾港码头的石阶。${intactSentence}`;
  scenario.state.macro.coldMilestones = [];
  scenario.state.macro.plantedTraces = [];
  scenario.state.macro.relationNotes = [];
  scenario.state.macro.dormantFacts = [
    {
      id: "EV_F6_VERBATIM_OK",
      floor: 6,
      swipeId: 0,
      branchSig: "task_b5",
      fact: intactSentence,
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["林砚"],
      holders: ["林砚"],
      evidence: "",
      source: "sync",
    },
  ];
  scenario.state.micro.recentFacts = [];

  const { store, safeInput } = ingestChronicleBaseline(scenario, { maxFloor: 6 });
  const safeFact = safeInput.publicFacts.find((f) => f.id === "EV_F6_VERBATIM_OK");
  const ev = store.events.find((e) => e.id === "EV_F6_VERBATIM_OK");

  assert.ok(safeFact && ev);
  assert.equal(safeFact!.provenanceKind, "direct_chat_prose");
  assert.equal(safeFact!.fact, intactSentence);
  assert.equal(ev!.provenanceKind, "direct_chat_prose");
  assert.equal(ev!.title, intactSentence);
  assert.equal(ev!.summary, intactSentence);
  assert.equal(ev!.evidenceQuote, intactSentence);
  assert.equal(
    safeInput.withheldFactsAudit.filter((w) => w.id === "EV_F6_VERBATIM_OK").length,
    0,
    "Complete verbatim declarative sentence must NOT be falsely downgraded or withheld"
  );
});

test("Task B-6 (Backend relationNote Substring Ambush): Sub-clause inside denied prose is WITHHELD while real prose stays visible via direct_prose_turn", () => {
  const scenario = createMistHarborScenario();
  const f6Prose = "旁人胡说林砚只肯在见到实据时松口谈旧年航道，可他当场就笑了：“哪有这回事。”";
  scenario.chat[6].mes = f6Prose;
  scenario.state.macro.coldMilestones = [];
  scenario.state.macro.plantedTraces = [];
  scenario.state.macro.dormantFacts = [];
  scenario.state.micro.recentFacts = [];
  scenario.state.macro.relationNotes = [
    {
      id: "RN_SUBSTRING_AMBUSH",
      subject: "林砚",
      note: "只肯在见到实据时松口谈旧年航道",
      floor: 6,
      status: "active",
    },
  ];

  const { store, safeInput } = ingestChronicleBaseline(scenario, { maxFloor: 6 });
  const projected = projectChronicleAtFloor(store, 6);

  // Substring ambush MUST be strictly withheld by requireExactVerbatim intact-unit check!
  assert.equal(
    safeInput.relationNotes.find((r) => r.id === "RN_SUBSTRING_AMBUSH"),
    undefined,
    "Backend relationNote matching only a sub-clause inside denied prose MUST be withheld"
  );
  assert.ok(
    safeInput.withheldFactsAudit.some(
      (a) =>
        a.id === "RN_SUBSTRING_AMBUSH" &&
        a.sourceChannel === "relation_note" &&
        a.reason === "backend_judgment_no_public_prose_grounding"
    )
  );
  const linChar = projected.characters.find((c) => c.canonicalName === "林砚");
  assert.ok(linChar);
  assert.equal(linChar!.relationshipArc.length, 0);

  // Real F6 player experience MUST NOT be hidden — direct_prose_turn preserves it cleanly!
  const directProseEv = projected.events.find(
    (e) => e.floor === 6 && e.sourceKind === "direct_prose_turn"
  );
  assert.ok(directProseEv, "Real F6 prose must remain visible via direct_prose_turn fallback");
  assert.equal(directProseEv!.summary, f6Prose);
  assert.equal(directProseEv!.evidenceQuote, f6Prose);
});

test("Task B-7 (Denied plantedTrace & Unbalanced Quotes Fallback): Denied trace keeps full refusal context, shop stays out of characters, unbalanced quotes fall back intact", () => {
  const scenario = createMistHarborScenario();
  const deniedTraceProse =
    "掌柜摆手否认：“什么坊市东街阵器铺近半月忽然多出几批成色极佳的粗灵石，全是同行瞎传的。”";
  scenario.chat[6].mes = deniedTraceProse;
  scenario.state.macro.coldMilestones = [];
  scenario.state.macro.dormantFacts = [];
  scenario.state.micro.recentFacts = [];
  scenario.state.macro.relationNotes = [];
  scenario.state.macro.plantedTraces = [
    {
      id: "TR_42_1",
      focus: "东街阵器铺",
      motif: "东街阵器铺异常粗灵石传闻",
      echo: "坊市东街阵器铺近半月忽然多出几批成色极佳的粗灵石",
      floor: 6,
      swipeId: 0,
      status: "planted",
      relatedFactIds: [],
    },
  ];

  const { store, safeInput } = ingestChronicleBaseline(scenario, { maxFloor: 6 });
  const projected = projectChronicleAtFloor(store, 6);
  const prompt = buildPlayerChroniclePrompt(safeInput, store);

  const tr = safeInput.landedTraces.find((t) => t.id === "TR_42_1");
  assert.ok(tr);
  assert.equal(tr!.provenanceKind, "prose_excerpt_only");
  assert.equal(tr!.echo, deniedTraceProse);
  assert.ok(
    safeInput.withheldFactsAudit.some(
      (a) => a.id === "TR_42_1" && a.reason === "trace_design_partially_landed_prose_only"
    )
  );

  const trEv = projected.events.find((e) => e.id === "TR_TR_42_1");
  assert.ok(trEv);
  assert.equal(trEv!.summary, deniedTraceProse);
  assert.equal(trEv!.evidenceQuote, deniedTraceProse);
  assert.ok(
    prompt.userPrompt.includes(`- [F6][TR_42_1][prose_excerpt_only] 东街阵器铺：${deniedTraceProse}`)
  );
  assert.equal(
    projected.characters.find((c) => c.canonicalName === "东街阵器铺"),
    undefined,
    "Non-person shop '东街阵器铺' must still NEVER enter characters"
  );

  // Unbalanced quotes safely fall back to intact paragraph (never mid-quote break!)
  const unbalanced = "林砚冷笑：“沈砚已经上船？别信这种谣传。";
  assert.deepEqual(segmentParagraphIntoIntactUnits(unbalanced), [unbalanced]);
});



test("旧事取材 · 玩家提议不能占用下一楼当事人的答复，也不变成对方说过的话", () => {
  const key = "harbor-cloth";
  const state = createDefaultState(key);
  const proposal = "这卷白帆布，先借你盖货。你把帆角那块破洞留给我，别先补了。";
  const response = "燕玲摊开双手，摇了摇头，转身划船走了。";
  state.micro.recentFacts = [{
    id: "offer", floor: 2, swipeId: 0, source: "sync", epistemicType: "fact",
    fact: proposal, involvedEntities: ["江九", "燕玲"],
  }];
  const source = {
    scenarioId: "cloth", title: "栈桥", subtitle: "", genreLabel: "日常",
    userName: "江九", charName: "燕玲", chatBindingKey: key, state,
    sourceOrigin: "imported_snapshot" as const,
    chat: [
      { mes: "刚下过一阵雨。" },
      { mes: proposal, is_user: true },
      { mes: response, is_user: false },
    ],
  };
  const { store, safeInput } = ingestChronicleBaseline(source);
  assert.ok(!safeInput.publicFacts.some(f => f.id === "offer"));
  assert.deepEqual(store.events.filter(e => e.floor > 0).map(e => [e.floor, e.turnRole, e.evidenceQuote]),
    [[1, "user", proposal], [2, "assistant", response]]);
  assert.ok(!JSON.stringify(projectChronicleAtFloor(store, 1)).includes(response));
  // A genuine same-floor ledger record must retain its identifier.
  state.micro.recentFacts[0].fact = response;
  const verified = ingestChronicleBaseline(source).store.events.find(e => e.id === "offer");
  assert.equal(verified?.evidenceQuote, response);
  assert.equal(verified?.turnRole, "assistant");
});
