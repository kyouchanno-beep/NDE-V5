import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultApiSettings, createDefaultState } from "../nde-v5/state";
import { buildEvalSnapshotV1 } from "../nde-v5/snapshot-export";
import { L1_BRAIN_EVAL_CASES } from "../eval/datasets/l1-brain-snapshots";
import {
  auditPayloadForSecretLeaks,
  extractCleanTurnProse,
  extractCuratorChatTurns,
} from "./isolation";
import {
  buildPlayerChroniclePrompt,
  importEvalSnapshotForCurator,
  ingestChronicleBaseline,
  projectChronicleAtFloor,
  removeChronicleAttributionOverride,
  setChronicleAttributionOverride,
  toggleHideChronicleEvent,
} from "./chronicle";
import {
  analyzeTurnAttributionStructure,
  importTavernJsonlForCurator,
} from "./tavern-jsonl";

function buildSyntheticTavernJsonl(opts?: { includeNdeMetadata?: boolean }): {
  rawJsonl: string;
  forbiddenMarkers: string[];
} {
  const forbiddenMarkers = [
    "HEADER_VAR_SECRET_MARKER",
    "F0_THINK_MARKER",
    "F0_OPTIONS_MARKER",
    "F0_COMMENT_MARKER",
    "F0_XSS_MARKER",
    "SYSTEM_PROMPT_MARKER",
    "MALFORMED_RAW_MARKER",
    "USER_RECALL_NOISE_MARKER",
    "USER_OOC_NOISE_MARKER",
    "USER_HTML_COMMENT_MARKER",
    "OLD_SWIPE_0_SECRET_MARKER",
    "COT_MARKER",
    "AUDIT_MARKER",
    "ACTION_MENU_MARKER",
    "SWIPE_INFO_MARKER",
    "MVU_VAR_MARKER",
    "EXTRA_REASONING_MARKER",
    "UNCONFIRMED_WRAPPER_MARKER",
  ];

  const chatMetadata: Record<string, unknown> = {
    variables: { hidden_flag: "HEADER_VAR_SECRET_MARKER" },
  };

  if (opts?.includeNdeMetadata) {
    const ndeState = createDefaultState("synthetic-tavern-binding");
    ndeState.macro.backstageVault = "NDE_BACKSTAGE_VAULT_SECRET_MARKER";
    ndeState.macro.seeds = [
      {
        id: "SEED_1",
        stage: "planted",
        onstage_spark: "北渡口旧约账本",
        trigger_hint: "核对账本时触发",
        secret_truth: "NDE_SEED_SECRET_TRUTH_MARKER",
        plantedFloor: 4,
        lastEchoFloor: 4,
      },
    ];
    ndeState.macro.hardLedgers = [
      {
        id: "HL_1",
        title: "北渡口账本归属",
        parties: ["陈砚", "林深"],
        coreInterests: ["保住旧账"],
        redLines: ["不泄露欠条"],
        chipsAndLeverage: ["半截铜印"],
        exchangeTerms: ["当面核对"],
        invalidationTriggers: ["账本焚毁"],
        onstageBoundary: "陈砚不主动提三年前欠条",
        backstageVerdict: "NDE_HARD_LEDGER_VERDICT_MARKER",
        status: "active",
        createdFloor: 4,
        lastUpdatedFloor: 4,
        staleBoxes: 0,
      },
    ];
    ndeState.macro.relationNotes = [
      {
        id: "RN_SECRET_1",
        subject: "陈砚",
        note: "NDE_BACKEND_RELATION_JUDGMENT_MARKER",
        floor: 4,
        status: "active",
      },
    ];
    ndeState.macro.dormantFacts = [
      {
        id: "DF_RUMOR_1",
        floor: 7,
        fact: "周启已经逃走",
        epistemicType: "hypothesis",
        certainty: "uncertain",
        involvedEntities: ["周启"],
      },
    ];
    chatMetadata.nde_v5_story_ecology = ndeState;
    forbiddenMarkers.push(
      "NDE_BACKSTAGE_VAULT_SECRET_MARKER",
      "NDE_SEED_SECRET_TRUTH_MARKER",
      "NDE_HARD_LEDGER_VERDICT_MARKER",
      "NDE_BACKEND_RELATION_JUDGMENT_MARKER"
    );
  }

  const lines: string[] = [
    JSON.stringify({
      user_name: "林深",
      character_name: "陈砚",
      create_date: "2026-12-20@18h00m",
      chat_metadata: chatMetadata,
    }),
    // F0: Opening (assistant) with CoT + options + comment + script
    JSON.stringify({
      name: "陈砚",
      is_user: false,
      is_system: false,
      mes: [
        "<think>F0_THINK_MARKER</think>",
        "<game>暮雨落在茶棚瓦檐上，陈砚把一只青瓷壶推到桌沿，开口道：“你来得正好，茶刚温好。”</game>",
        "<options>1. 坐下喝茶 F0_OPTIONS_MARKER</options>",
        "<comment>F0_COMMENT_MARKER</comment>",
        "<script>window.__bad='F0_XSS_MARKER'</script>",
      ].join("\n"),
      swipe_id: 0,
    }),
    // F1: System line
    JSON.stringify({
      name: "System",
      is_user: false,
      is_system: true,
      mes: "SYSTEM_PROMPT_MARKER",
    }),
    // F2: Corrupted / malformed JSON line
    `{"name":"陈砚","is_user":false,"mes":"MALFORMED_RAW_MARKER"`,
    // F3: User input with legacy custom <recall> block & HTML comment (must strip inner text, keep outer truth)
    JSON.stringify({
      name: "林深",
      is_user: true,
      is_system: false,
      mes: "<recall>USER_RECALL_NOISE_MARKER</recall><!-- USER_HTML_COMMENT_MARKER -->我在渡口茶棚坐下，先问清楚旧约账本到底在哪儿。",
    }),
    // F4: Multi-swipe assistant floor — swipe_id=1 active, swipe[0] MUST be discarded;
    // includes NPC proposal + inner thought + assistant-narrated PC action + CoT + audit + action-menu + variables + extra.reasoning
    JSON.stringify({
      name: "陈砚",
      is_user: false,
      is_system: false,
      swipe_id: 1,
      swipes: [
        "OLD_SWIPE_0_SECRET_MARKER 陈砚当场交出铜钥并承认自己烧了账本。",
        [
          "<think_nya>COT_MARKER</think_nya>",
          "<game>陈砚压低声音道：“明早卯时去北渡口核对旧约账本，你今晚先回去歇着。”他心里暗自盘算着若真翻出旧账，恐怕连带牵出三年前那笔欠条。林深听罢微微点头，将茶盏挪回桌心。</game>",
          "<audit>AUDIT_MARKER</audit>",
          "<div class=\"options\">ACTION_MENU_MARKER</div>",
        ].join("\n"),
      ],
      mes: [
        "<think_nya>COT_MARKER</think_nya>",
        "<game>陈砚压低声音道：“明早卯时去北渡口核对旧约账本，你今晚先回去歇着。”他心里暗自盘算着若真翻出旧账，恐怕连带牵出三年前那笔欠条。林深听罢微微点头，将茶盏挪回桌心。</game>",
        "<audit>AUDIT_MARKER</audit>",
        "<div class=\"options\">ACTION_MENU_MARKER</div>",
      ].join("\n"),
      swipe_info: [{ extra: { reasoning: "SWIPE_INFO_MARKER" } }],
      variables: [{ hidden_meter: "MVU_VAR_MARKER" }],
      extra: { reasoning: "EXTRA_REASONING_MARKER" },
    }),
    // F5: Sole unrecognized custom wrapper -> fail closed, NOT promoted to public prose
    JSON.stringify({
      name: "陈砚",
      is_user: false,
      is_system: false,
      mes: "<mystery_preset_box>UNCONFIRMED_WRAPPER_MARKER</mystery_preset_box>",
    }),
    // F6: Summary-only floor (must stay historical_summary_only, never masquerade as prose)
    JSON.stringify({
      name: "陈砚",
      is_user: false,
      is_system: false,
      mes: "<summary>前情摘要：两人暂定明日再议北渡口账期。</summary>",
    }),
    // F7: Denied rumor in prose
    JSON.stringify({
      name: "陈砚",
      is_user: false,
      is_system: false,
      mes: "陈砚皱眉反驳：“我从没说过周启已经逃走，那是码头上胡乱传的谣言。”",
    }),
    // F8: Player input with protocol <ooc> block alongside explicit agreement (keeps both <recall> and <ooc> formats tested side-by-side)
    JSON.stringify({
      name: "林深",
      is_user: true,
      is_system: false,
      mes: "<ooc>USER_OOC_NOISE_MARKER</ooc>我当面正式答应，明早卯时去北渡口核对旧约账本。",
    }),
    // F9: Later reveal introducing a brand-new character (沈岚)
    JSON.stringify({
      name: "沈岚",
      is_user: false,
      is_system: false,
      mes: "次日清晨薄雾未散，沈岚提着风灯走到北渡口石阶前，递来半截铜印。",
    }),
  ];

  return {
    rawJsonl: "\uFEFF" + lines.join("\r\n"),
    forbiddenMarkers,
  };
}

test("Tavern JSONL (zero NDE metadata): strips all noise/old swipes/variables/unrecognized wrappers, preserves floor indices, and supports time-bounded attribution", () => {
  const { rawJsonl, forbiddenMarkers } = buildSyntheticTavernJsonl({ includeNdeMetadata: false });

  const imported = importTavernJsonlForCurator(rawJsonl, { fileName: "北渡口旧约测试.jsonl" });
  assert.equal(imported.ok, true);
  if (!imported.ok) return;

  const { bundle, report } = imported;
  assert.equal(bundle.sourceOrigin, "imported_tavern_jsonl");
  assert.equal(report.hasHeaderMetadata, true);
  assert.equal(report.hasNdeMetadata, false);
  assert.equal(report.totalMessageSlots, 10); // F0..F9 exact floor preservation
  assert.equal(report.systemLineCount, 1); // F1
  assert.equal(report.malformedLineCount, 1); // F2
  assert.equal(report.discardedSwipeCount, 1); // F4 unused swipe[0]
  assert.equal(report.summaryOnlyCount, 1); // F6
  assert.equal(report.userTurnCount, 2); // F3, F8
  assert.equal(report.assistantTurnCount, 4); // F0, F4, F7, F9
  assert.ok(report.variableFloorsStripped >= 2);
  assert.ok(report.hiddenReasoningFloorsStripped >= 1);
  assert.ok(report.internalBlockFloorsStripped >= 3);

  // Confirm explicit gap reports for F1 (system), F2 (malformed JSON), F5 (unrecognized wrapper)
  assert.ok(report.gaps.some((g) => g.floor === 1 && g.kind === "system_line"));
  assert.ok(report.gaps.some((g) => g.floor === 2 && g.kind === "malformed_json"));
  assert.ok(report.gaps.some((g) => g.floor === 5 && g.kind === "unrecognized_wrapper"));

  // Ingest baseline & project full timeline
  const { store, safeInput } = ingestChronicleBaseline(bundle);
  const fullProjected = projectChronicleAtFloor(store, store.latestObservedFloor);
  const promptPack = buildPlayerChroniclePrompt(safeInput, store);

  // Verify ZERO leakage of every forbidden marker across ALL player-facing outputs
  const checkTargets: Array<[string, unknown]> = [
    ["bundle.chat", bundle.chat],
    ["safeInput", safeInput],
    ["store.events", store.events],
    ["store.characters", store.characters],
    ["fullProjected", fullProjected],
    ["promptPack", promptPack],
  ];
  for (const [label, payload] of checkTargets) {
    const leaks = auditPayloadForSecretLeaks(payload, forbiddenMarkers);
    assert.deepEqual(leaks, [], `${label} must NOT leak any stripped marker: ${leaks.join(", ")}`);
  }

  // Verify exact floor alignment across system + malformed + fail-closed gaps
  const byFloor = new Map(safeInput.turns.map((t) => [t.floor, t]));
  assert.equal(byFloor.get(0)?.role, "assistant");
  assert.equal(byFloor.get(0)?.isOpening, true);
  assert.equal(byFloor.get(1), undefined); // system
  assert.equal(byFloor.get(2), undefined); // malformed
  assert.equal(byFloor.get(3)?.role, "user");
  assert.equal(
    byFloor.get(3)?.prose,
    "我在渡口茶棚坐下，先问清楚旧约账本到底在哪儿。",
    "F3 must drop <recall> inner text while preserving outer player truth verbatim"
  );
  assert.equal(byFloor.get(4)?.role, "assistant");
  assert.equal(byFloor.get(4)?.swipeId, 1);
  assert.equal(byFloor.get(4)?.swipeCount, 2);
  assert.equal(byFloor.get(5), undefined); // unrecognized wrapper fail-closed
  assert.equal(byFloor.get(6)?.sourceKind, "historical_summary_only");
  assert.equal(byFloor.get(7)?.role, "assistant");
  assert.equal(byFloor.get(8)?.role, "user");
  assert.equal(
    byFloor.get(8)?.prose,
    "我当面正式答应，明早卯时去北渡口核对旧约账本。",
    "F8 must drop <ooc> inner text while preserving outer player agreement verbatim"
  );
  assert.equal(byFloor.get(9)?.role, "assistant");

  // Verify F6 summary-only is flagged honestly and NOT masquerading as chat_prose
  const f6Event = store.events.find((e) => e.floor === 6);
  assert.ok(f6Event, "F6 summary-only turn should be visible with explicit summary provenance");
  assert.equal(f6Event!.sourceKind, "historical_summary");

  // Verify search locates BOTH F4 (assistant NPC proposal) and F8 (player input agreement)
  const promiseSearchFull = projectChronicleAtFloor(store, 9, { searchQuery: "北渡口" });
  const promiseFloorsFull = promiseSearchFull.events.map((e) => e.floor);
  assert.ok(promiseFloorsFull.includes(4), "Search '北渡口' must locate F4 proposal");
  assert.ok(promiseFloorsFull.includes(8), "Search '北渡口' must locate F8 player agreement");
  assert.equal(
    promiseSearchFull.events.find((e) => e.floor === 4)?.turnRole,
    "assistant"
  );
  assert.equal(
    promiseSearchFull.events.find((e) => e.floor === 8)?.turnRole,
    "user"
  );

  // Verify structural attribution breakdown distinguishes user vs opening vs assistant ghostwriting vs summary-only
  const f3Struct = analyzeTurnAttributionStructure(byFloor.get(3)!, bundle.userName);
  assert.ok(f3Struct.originBadge.includes("玩家本人输入"));

  const f4Struct = analyzeTurnAttributionStructure(byFloor.get(4)!, bundle.userName);
  assert.ok(f4Struct.originBadge.includes("助手楼正文"));
  assert.ok(f4Struct.attributionGuidance.includes("助手楼代写"));
  assert.ok(f4Struct.quotedUnits.some((u) => u.includes("明早卯时去北渡口核对旧约账本")));
  assert.ok(f4Struct.unquotedUnits.some((u) => u.includes("心里暗自盘算")));
  assert.ok(f4Struct.unquotedUnits.some((u) => u.includes("林深听罢微微点头")));

  const f6Struct = analyzeTurnAttributionStructure(byFloor.get(6)!, bundle.userName);
  assert.ok(f6Struct.originBadge.includes("仅历史摘要"));

  // Verify time-bounded attribution overrides prevent future spoilers on rewind
  const f4Event = store.events.find((e) => e.floor === 4);
  const f8Event = store.events.find((e) => e.floor === 8);
  assert.ok(f4Event && f8Event, "F4 and F8 events should exist for attribution verification");

  let annotated = setChronicleAttributionOverride(store, f4Event!.id, {
    kind: "npc_proposal",
    speakerOrParties: "陈砚",
    note: "F4 只是陈砚口头提议，林深点头属于助手楼代写，玩家此时尚未答应。",
    effectiveAtFloor: 4,
  });
  annotated = setChronicleAttributionOverride(annotated, f8Event!.id, {
    kind: "mutual_agreement",
    speakerOrParties: "林深 / 陈砚",
    note: "F8 玩家本人输入正式答应明早卯时赴北渡口。",
    effectiveAtFloor: 8,
  });

  // Rewind to F4: MUST hide F8 agreement, F8 attribution note, and F9 character 沈岚!
  const atF4 = projectChronicleAtFloor(annotated, 4);
  const atF4Json = JSON.stringify(atF4);
  assert.ok(!atF4Json.includes("正式答应"), "F4 rewind must NOT leak F8 player agreement");
  assert.ok(!atF4Json.includes("沈岚"), "F4 rewind must NOT leak F9 character 沈岚");
  assert.ok(!atF4Json.includes("半截铜印"), "F4 rewind must NOT leak F9 prose");
  assert.equal(atF4.verifiedAttributions.length, 1);
  assert.equal(atF4.verifiedAttributions[0].floor, 4);
  assert.equal(atF4.verifiedAttributions[0].eventId, f4Event!.id);
  assert.ok(atF4.deferredFutureRevealCount >= 1, "F8 attribution note must be masked & counted at F4");

  // Search at F4 for "正式答应" must return zero matches
  assert.equal(projectChronicleAtFloor(annotated, 4, { searchQuery: "正式答应" }).events.length, 0);

  // At F8: F8 agreement + attribution visible, F9 沈岚 still hidden
  const atF8 = projectChronicleAtFloor(annotated, 8);
  assert.equal(atF8.verifiedAttributions.length, 2);
  assert.ok(!JSON.stringify(atF8).includes("沈岚"), "F8 view must still hide F9 character 沈岚");

  // At F9: 沈岚 discovered purely from public prose + speakerName (zero NDE metadata!)
  const atF9 = projectChronicleAtFloor(annotated, 9);
  assert.ok(
    atF9.characters.some((c) => c.canonicalName === "沈岚"),
    "F9 view should discover public speaker 沈岚 from prose without NDE metadata"
  );

  // Removing F8 override cleanly removes it without touching F4
  const removed = removeChronicleAttributionOverride(annotated, f8Event!.id);
  assert.equal(projectChronicleAtFloor(removed, 9).verifiedAttributions.length, 1);
});

test("Tavern JSONL (with embedded NDE metadata): Track A unified firewall strips backstage vault, seed secrets, hardLedger verdicts, and unverified backend relationNotes", () => {
  const { rawJsonl, forbiddenMarkers } = buildSyntheticTavernJsonl({ includeNdeMetadata: true });
  const imported = importTavernJsonlForCurator(rawJsonl, { fileName: "含NDE元数据档案.jsonl" });
  assert.equal(imported.ok, true);
  if (!imported.ok) return;

  assert.equal(imported.report.hasNdeMetadata, true);
  const { store, safeInput } = ingestChronicleBaseline(imported.bundle);
  const projected = projectChronicleAtFloor(store, store.latestObservedFloor);
  const promptPack = buildPlayerChroniclePrompt(safeInput, store);

  for (const [label, payload] of [
    ["safeInput", safeInput],
    ["store", store],
    ["projected", projected],
    ["promptPack", promptPack],
  ] as const) {
    const leaks = auditPayloadForSecretLeaks(payload, forbiddenMarkers);
    assert.deepEqual(leaks, [], `${label} leaked NDE backstage secrets: ${leaks.join(", ")}`);
  }

  // Verify BOTH legacy <recall> (F3) and protocol <ooc> (F8) outer user truths survive on the NDE-metadata path too
  const byFloor = new Map(safeInput.turns.map((t) => [t.floor, t]));
  assert.equal(byFloor.get(3)?.prose, "我在渡口茶棚坐下，先问清楚旧约账本到底在哪儿。");
  assert.equal(byFloor.get(8)?.prose, "我当面正式答应，明早卯时去北渡口核对旧约账本。");

  // Denied rumor hypothesis in NDE dormantFacts must NEVER be truncated into a bare affirmative fact!
  // Under Round 5's quote-aware gate, any admitted F7 record MUST preserve the complete denial framing ("从没说过...谣言").
  const f7Events = store.events.filter((e) => e.floor === 7);
  assert.ok(f7Events.length >= 1, "F7 denial prose must remain visible");
  for (const ev of f7Events) {
    assert.notEqual(ev.summary.trim(), "周启已经逃走", "Must NEVER emit bare affirmative rumor");
    assert.ok(
      ev.summary.includes("从没说过周启已经逃走") && ev.summary.includes("谣言"),
      `F7 record must preserve full denial context, got: ${ev.summary}`
    );
  }
});

test("Tavern JSONL edge cases: headerless JSONL, swipe_id out of bounds, truncated <game>, pure JSON payload, and NdeEvalSnapshotV1 redirect", () => {
  // 1) Headerless JSONL + swipe_id out of bounds (must NOT fall back to swipes[0]) + truncated <game> + pure JSON payload
  const headerless = [
    JSON.stringify({
      name: "旁白",
      is_user: false,
      mes: "<think>TRUNCATED_COT_SECRET</think><game>雨夜的灯塔忽然亮起，甲板上传来铁链拖地的声音。",
    }),
    JSON.stringify({
      name: "旁白",
      is_user: false,
      swipe_id: 2,
      swipes: ["STALE_SWIPE_0_SHOULD_NOT_FALLBACK"],
      mes: "",
    }),
    JSON.stringify({
      name: "旁白",
      is_user: false,
      mes: '{"internal_status":"JSON_ONLY_PAYLOAD_SECRET","hp":100}',
    }),
  ].join("\n");

  const res = importTavernJsonlForCurator(headerless, { fileName: "headerless.jsonl" });
  assert.equal(res.ok, true);
  if (!res.ok) return;

  assert.equal(res.report.hasHeaderMetadata, false);
  assert.equal(res.report.proseTurnCount, 1);
  assert.ok(res.report.gaps.some((g) => g.floor === 1 && g.kind === "swipe_out_of_bounds"));
  assert.ok(res.report.gaps.some((g) => g.floor === 2 && g.kind === "structured_payload_only"));

  const leaks = auditPayloadForSecretLeaks(res.bundle.chat, [
    "TRUNCATED_COT_SECRET",
    "STALE_SWIPE_0_SHOULD_NOT_FALLBACK",
    "JSON_ONLY_PAYLOAD_SECRET",
  ]);
  assert.deepEqual(leaks, []);
  assert.ok(res.bundle.chat[0].mes?.includes("雨夜的灯塔忽然亮起"));

  // 2) Direct unit check on extractCleanTurnProse for unclosed noise tags and harvester placeholder
  const onlyCot = extractCleanTurnProse("<thinking>ONLY_INTERNAL_THOUGHT</thinking>", "assistant");
  assert.equal(onlyCot.prose, "");
  assert.equal(onlyCot.gapKind, "internal_block_only");

  // 3) Mistakenly passing NdeEvalSnapshotV1 JSON to JSONL importer returns redirect guidance,
  //    while existing importEvalSnapshotForCurator continues to succeed!
  const realCase = L1_BRAIN_EVAL_CASES[0];
  assert.ok(realCase.snapshot.ctx, "L1_BRAIN_EVAL_CASES[0] should include ctx");
  const snapshot = buildEvalSnapshotV1({
    state: realCase.snapshot.state,
    apiSettings: createDefaultApiSettings(),
    hCtx: realCase.snapshot.ctx!,
    wakeupDecision: { shouldWake: true, kind: "brain_tick", reason: "compat_check" },
    wakeupOptions: {},
    hasNewWorldbookEntries: false,
  });
  const prettyJson = JSON.stringify(snapshot, null, 2);
  const wrongImporter = importTavernJsonlForCurator(prettyJson, { fileName: "snapshot.json" });
  assert.equal(wrongImporter.ok, false);
  if (!wrongImporter.ok) {
    assert.ok(wrongImporter.error.includes("导入 NDE 快照"));
  }

  const rightImporter = importEvalSnapshotForCurator(snapshot);
  assert.equal(rightImporter.ok, true);

  // 4) Empty & all-broken files fail cleanly
  assert.equal(importTavernJsonlForCurator("   \n\n  ").ok, false);
  assert.equal(importTavernJsonlForCurator("{broken\n{still_broken").ok, false);
});

test("Rework #1 & #3 (B.md exact repro): preserves F2 prose + summary, blocks F3 internal <game> example across ALL exits, and resolves SillyTavern unused header from valid messages", () => {
  const reproJsonl = [
    `{"user_name":"unused","character_name":"unused","chat_metadata":{}}`,
    `{"name":"店主","is_user":false,"mes":"书店还亮着灯。"}`,
    `{"name":"周亭","is_user":true,"mes":"我回来还书。"}`,
    `{"name":"店主","is_user":false,"mes":"<audit>提到 <draft> </audit><game><content>公开甲，店主已经关了门。</content></game><summary>收工</summary>"}`,
    `{"name":"店主","is_user":false,"mes":"<audit>举例<game>内稿乙</game></audit><game>公开乙，我只在门口等你。</game>"}`,
  ].join("\n");

  const imported = importTavernJsonlForCurator(reproJsonl, { fileName: "bookstore-repro.jsonl" });
  assert.equal(imported.ok, true);
  if (!imported.ok) return;

  const { bundle, report } = imported;

  // SillyTavern 1.20.1 `unused` header placeholders MUST be ignored and recovered per role from valid messages
  assert.equal(bundle.userName, "周亭");
  assert.equal(bundle.charName, "店主");
  assert.equal(report.proseTurnCount, 4);
  assert.equal(report.userTurnCount, 1);
  assert.equal(report.assistantTurnCount, 3);
  assert.equal(report.gaps.length, 0, "F2 must NOT be reported as internal_block_only gap");

  const { store, safeInput } = ingestChronicleBaseline(bundle);
  const fullProjected = projectChronicleAtFloor(store, store.latestObservedFloor);
  const searchLeakCheck = projectChronicleAtFloor(store, store.latestObservedFloor, {
    searchQuery: "内稿乙",
  });
  const promptPack = buildPlayerChroniclePrompt(safeInput, store);

  // Verify F2 preserves BOTH public prose and independent summary, and F3 preserves ONLY 公开乙
  const byFloor = new Map(safeInput.turns.map((t) => [t.floor, t]));
  assert.equal(byFloor.get(0)?.prose, "书店还亮着灯。");
  assert.equal(byFloor.get(0)?.speakerName, "店主");
  assert.equal(byFloor.get(1)?.prose, "我回来还书。");
  assert.equal(byFloor.get(1)?.speakerName, "周亭");
  assert.equal(byFloor.get(2)?.prose, "公开甲，店主已经关了门。");
  assert.equal(byFloor.get(2)?.summary, "收工");
  assert.equal(byFloor.get(2)?.sourceKind, "chat_prose");
  assert.equal(byFloor.get(3)?.prose, "公开乙，我只在门口等你。");
  assert.equal(byFloor.get(3)?.summary, undefined);

  // Double-cleaning idempotency check (`bundle.chat` -> `extractCuratorChatTurns`)
  const recleanedTurns = extractCuratorChatTurns(bundle.chat);
  assert.equal(recleanedTurns.find((t) => t.floor === 2)?.prose, "公开甲，店主已经关了门。");
  assert.equal(recleanedTurns.find((t) => t.floor === 2)?.summary, "收工");
  assert.equal(recleanedTurns.find((t) => t.floor === 3)?.prose, "公开乙，我只在门口等你。");

  // Search for leaked internal example returns ZERO hits
  assert.equal(searchLeakCheck.events.length, 0);
  assert.equal(searchLeakCheck.proseSearchHits.length, 0);

  // ZERO leak of internal block contents, internal tags, or `unused` across ALL exits
  const forbidden = ["内稿乙", "<draft>", "<audit>", "<content>", "<game>", "提到", "unused"];
  const exits: Array<[string, unknown]> = [
    ["bundle.userName/charName", { userName: bundle.userName, charName: bundle.charName, title: bundle.title }],
    ["bundle.chat", bundle.chat],
    ["safeInput", safeInput],
    ["store.events", store.events],
    ["store.characters", store.characters],
    ["fullProjected", fullProjected],
    ["searchLeakCheck", searchLeakCheck],
    ["promptPack", promptPack],
  ];
  for (const [label, payload] of exits) {
    const leaks = auditPayloadForSecretLeaks(payload, forbidden);
    assert.deepEqual(leaks, [], `${label} leaked forbidden marker(s): ${leaks.join(", ")}`);
  }
});

test("Rework #1 & #3 controls: internal block quoting <summary>, genuinely unclosed internal block, summary-only floor, untagged prose, and unused header neutral fallback", () => {
  // 1) Internal block quoting <summary> MUST NOT leak fake summary
  const quotedSummary = extractCleanTurnProse(
    "<audit>示例摘要：<summary>假摘要禁止外泄</summary></audit><game>真实公开正文。</game>",
    "assistant"
  );
  assert.equal(quotedSummary.prose, "真实公开正文。");
  assert.equal(quotedSummary.summary, undefined);

  // 2) <details><summary>Thinking Process</summary>...</details> MUST NOT become story summary
  const detailsThinking = extractCleanTurnProse(
    "<details><summary>Thinking Process</summary>内部推理步骤</details><game>柜台灯光昏黄。</game>",
    "assistant"
  );
  assert.equal(detailsThinking.prose, "柜台灯光昏黄。");
  assert.equal(detailsThinking.summary, undefined);

  // 3) Genuinely unclosed internal block MUST fail closed (never leak inner <game>)
  const unclosedAudit = extractCleanTurnProse(
    "<audit>未闭合的内部检查<game>不该公开的草稿</game>",
    "assistant"
  );
  assert.equal(unclosedAudit.prose, "");
  assert.equal(unclosedAudit.gapKind, "internal_block_only");

  // 4) Summary-only floor stays clean summary-only with zero false internal-block flag
  const summaryOnly = extractCleanTurnProse("<summary>前情提要：双方暂未落锤。</summary>", "assistant");
  assert.equal(summaryOnly.prose, "");
  assert.equal(summaryOnly.summary, "前情提要：双方暂未落锤。");
  assert.equal(summaryOnly.hadInternalBlocksStripped, false);
  assert.equal(summaryOnly.gapKind, undefined);

  // 5) Ordinary untagged prose (including Chinese <店名> brackets) preserved intact
  const plainProse = extractCleanTurnProse("她抬头看了眼门口挂着的<旧书铺>木牌。", "assistant");
  assert.equal(plainProse.prose, "她抬头看了眼门口挂着的<旧书铺>木牌。");
  assert.equal(plainProse.hadInternalBlocksStripped, false);

  // 6) SillyTavern `unused` header with nameless messages -> neutral labels (玩家 / 角色), never `unused`,
  //    and assistant attribution explicitly notes speakerName does NOT prove an NPC spoke a line
  const namelessUnused = [
    `{"user_name":"unused","character_name":"unused","chat_metadata":{}}`,
    `{"is_user":false,"mes":"大厅里只有一名角色在柜台后擦杯子。"}`,
    `{"is_user":true,"mes":"我推门进来问路。"}`,
  ].join("\n");
  const res = importTavernJsonlForCurator(namelessUnused, { fileName: "nameless.jsonl" });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.bundle.userName, "玩家");
  assert.equal(res.bundle.charName, "角色");
  const { store, safeInput } = ingestChronicleBaseline(res.bundle);
  assert.equal(
    store.characters.some((c) => c.canonicalName === "角色" || c.canonicalName === "unused"),
    false,
    "Neutral fallback '角色' or placeholder 'unused' must NEVER become a character profile card"
  );
  const f0Attr = analyzeTurnAttributionStructure(safeInput.turns[0], res.bundle.userName);
  assert.ok(
    f0Attr.attributionGuidance.includes("不证明"),
    "Assistant attribution guidance must explicitly clarify speakerName does not prove an NPC spoke a quoted line"
  );
});

test("Rework #2 (NDE-indexed floor full-prose search): identical chat WITH vs WITHOUT NDE metadata finds tail prose, respects rewind/hidden/swipe/backstage boundaries, and avoids event duplication", () => {
  const tailMarker = "青铜风铃末句标记";
  const futureTailMarker = "未来楼层末句标记";
  const earlyFactSentence = "陈砚把一叠旧借条拍在桌面，道：“先核对三年前的旧账。”";
  const longAssistantProse = [
    earlyFactSentence,
    "窗外雨势渐密，油灯灯芯劈啪爆出一小点火星，柜台后的旧账册还摊在原处。",
    `临走前，檐下铜铃忽然响了两声，柜台角落留着一枚刻着「${tailMarker}」的铜牌。`,
  ].join("\n");

  const buildChat = (includeNde: boolean): string => {
    const chatMetadata: Record<string, unknown> = {};
    if (includeNde) {
      const ndeState = createDefaultState("nde-tail-search-binding");
      ndeState.macro.backstageVault = "NDE_BACKSTAGE_TAIL_SECRET";
      ndeState.micro.recentFacts = [
        {
          id: "RF_F2_EARLY",
          floor: 2,
          fact: earlyFactSentence,
          epistemicType: "fact",
          certainty: "confirmed",
          involvedEntities: ["陈砚"],
          holders: ["林深", "陈砚"],
          evidence: earlyFactSentence,
        },
        {
          id: "RF_F2_SECOND",
          floor: 2,
          fact: "窗外雨势渐密，油灯灯芯劈啪爆出一小点火星，柜台后的旧账册还摊在原处。",
          epistemicType: "fact",
          certainty: "confirmed",
          involvedEntities: [],
          holders: ["林深"],
          evidence: "窗外雨势渐密，油灯灯芯劈啪爆出一小点火星，柜台后的旧账册还摊在原处。",
        },
      ];
      chatMetadata.nde_v5_story_ecology = ndeState;
    }

    return [
      JSON.stringify({
        user_name: "unused",
        character_name: "unused",
        chat_metadata: chatMetadata,
      }),
      // F0
      JSON.stringify({ name: "陈砚", is_user: false, mes: "茶棚门口挂着旧灯笼。" }),
      // F1
      JSON.stringify({ name: "林深", is_user: true, mes: "我推门进去找陈砚核对账目。" }),
      // F2: Long assistant floor with NDE facts matching early sentences ONLY, plus tail marker at end,
      // plus discarded swipe[0] and stripped <audit>
      JSON.stringify({
        name: "陈砚",
        is_user: false,
        swipe_id: 1,
        swipes: [
          "未选旧稿独有标记：旧分支剧情。",
          `<audit>内部草稿独有标记</audit><game>${longAssistantProse}</game>`,
        ],
        mes: `<audit>内部草稿独有标记</audit><game>${longAssistantProse}</game>`,
      }),
      // F3
      JSON.stringify({ name: "林深", is_user: true, mes: "我先收起借条，明日再议。" }),
      // F4: Later floor with future marker
      JSON.stringify({
        name: "陈砚",
        is_user: false,
        mes: `次日清早，码头石阶旁摆着一只印有「${futureTailMarker}」的木箱。`,
      }),
    ].join("\n");
  };

  const withoutNdeRes = importTavernJsonlForCurator(buildChat(false), { fileName: "without-nde.jsonl" });
  const withNdeRes = importTavernJsonlForCurator(buildChat(true), { fileName: "with-nde.jsonl" });
  assert.equal(withoutNdeRes.ok, true);
  assert.equal(withNdeRes.ok, true);
  if (!withoutNdeRes.ok || !withNdeRes.ok) return;

  const withoutBaseline = ingestChronicleBaseline(withoutNdeRes.bundle);
  const withBaseline = ingestChronicleBaseline(withNdeRes.bundle);

  // Confirm WITH-NDE version REALLY hit public NDE facts on F2 whose summaries/quotes exclude `tailMarker`
  const f2NdeEvents = withBaseline.store.events.filter((e) => e.floor === 2);
  assert.equal(f2NdeEvents.length, 2, "F2 should carry the 2 matched NDE facts without duplicating a whole-floor event");
  assert.ok(f2NdeEvents.every((e) => e.sourceKind === "fact_ledger"));
  assert.ok(
    f2NdeEvents.every((e) => !e.summary.includes(tailMarker) && !e.evidenceQuote.includes(tailMarker)),
    "NDE fact summaries & quotes on F2 must NOT contain the tail marker"
  );

  // Default non-search view: zero proseSearchHits, zero duplicate whole-floor events
  const defaultWith = projectChronicleAtFloor(withBaseline.store, 4);
  assert.equal(defaultWith.proseSearchHits.length, 0);
  assert.equal(
    defaultWith.events.filter((e) => e.floor === 2).length,
    2,
    "Default timeline must NOT duplicate F2 as an extra direct_prose_turn event"
  );

  // Search tailMarker in BOTH versions: BOTH must locate F2!
  const searchWithout = projectChronicleAtFloor(withoutBaseline.store, 4, { searchQuery: tailMarker });
  assert.ok(
    searchWithout.events.some((e) => e.floor === 2) ||
      searchWithout.proseSearchHits.some((h) => h.floor === 2),
    "Without-NDE version must locate F2 for tailMarker"
  );

  const searchWith = projectChronicleAtFloor(withBaseline.store, 4, { searchQuery: tailMarker });
  assert.equal(
    searchWith.events.length,
    0,
    "Must NOT attach the tail prose hit onto every NDE fact event on F2"
  );
  assert.equal(searchWith.proseSearchHits.length, 1, "Must return exactly 1 full-floor prose hit for F2");
  const hit = searchWith.proseSearchHits[0];
  assert.equal(hit.floor, 2);
  assert.equal(hit.role, "assistant");
  assert.equal(hit.speakerName, "陈砚");
  assert.equal(hit.swipeId, 1);
  assert.equal(hit.swipeCount, 2);
  assert.equal(hit.hasIndexedFactsOnFloor, true);
  assert.equal(hit.coveredByVisibleEventMatch, false);
  assert.ok(hit.matchedExcerpt.includes(tailMarker));
  assert.ok(hit.matchStartOffset > 0);
  assert.equal(hit.matchCount, 1);

  // Temporal boundary: rewind to F1 -> F2 tailMarker MUST vanish completely!
  const rewoundF1 = projectChronicleAtFloor(withBaseline.store, 1, { searchQuery: tailMarker });
  assert.equal(rewoundF1.events.length, 0);
  assert.equal(rewoundF1.proseSearchHits.length, 0);

  // Temporal boundary: at F2 -> F4 futureTailMarker MUST NOT appear!
  const rewoundF2 = projectChronicleAtFloor(withBaseline.store, 2, { searchQuery: futureTailMarker });
  assert.equal(rewoundF2.events.length, 0);
  assert.equal(rewoundF2.proseSearchHits.length, 0);

  // Hidden content boundary: hiding all events on F2 prevents tailMarker from resurfacing via search!
  let hiddenStore = withBaseline.store;
  for (const ev of f2NdeEvents) {
    hiddenStore = toggleHideChronicleEvent(hiddenStore, ev.id);
  }
  const searchWhileHidden = projectChronicleAtFloor(hiddenStore, 4, {
    searchQuery: tailMarker,
    includeHidden: false,
  });
  assert.equal(searchWhileHidden.events.length, 0);
  assert.equal(
    searchWhileHidden.proseSearchHits.length,
    0,
    "Hidden floor content must NEVER reappear via prose search when includeHidden is false"
  );
  const searchIncludeHidden = projectChronicleAtFloor(hiddenStore, 4, {
    searchQuery: tailMarker,
    includeHidden: true,
  });
  assert.equal(searchIncludeHidden.proseSearchHits.length, 1);

  // Unselected swipes, internal blocks, and backstage metadata must NEVER be searchable
  for (const forbiddenQuery of [
    "未选旧稿独有标记",
    "内部草稿独有标记",
    "NDE_BACKSTAGE_TAIL_SECRET",
  ]) {
    const res = projectChronicleAtFloor(withBaseline.store, 4, { searchQuery: forbiddenQuery });
    assert.equal(res.events.length, 0, `Forbidden query "${forbiddenQuery}" must not match events`);
    assert.equal(
      res.proseSearchHits.length,
      0,
      `Forbidden query "${forbiddenQuery}" must not match proseSearchHits`
    );
  }
});

test("Final-round compatibility (B.md exact 8-line sample, WITH and WITHOUT NDE metadata): preserves outer truths + standalone <content> + F5 prose/summary, blocks all internal drafts & nested <game>/<summary> across every exit", () => {
  const buildEightLineSample = (includeNdeMetadata: boolean): string => {
    const chatMetadata: Record<string, unknown> = {};
    if (includeNdeMetadata) {
      const ndeState = createDefaultState("bookstore-compat-binding");
      ndeState.macro.backstageVault = "BACKSTAGE_SECRET_BOOKSTORE_MARKER";
      ndeState.micro.recentFacts = [
        {
          id: "RF_F5_COUNTER",
          floor: 5,
          fact: "另一本还在柜台上。",
          epistemicType: "fact",
          certainty: "confirmed",
          involvedEntities: ["店主"],
          holders: ["周亭", "店主"],
          evidence: "另一本还在柜台上。",
        },
      ];
      chatMetadata.nde_v5_story_ecology = ndeState;
    }

    return [
      JSON.stringify({
        user_name: "unused",
        character_name: "unused",
        chat_metadata: chatMetadata,
      }),
      `{"name":"店主","is_user":false,"mes":"书店还亮着灯。"}`,
      `{"name":"周亭","is_user":true,"mes":"<recall>内稿甲</recall>我来还书。"}`,
      `{"name":"店主","is_user":false,"mes":"<draft>内稿乙</draft>店主收下书。"}`,
      `{"name":"店主","is_user":false,"mes":"<content>店主把借条还给我。</content>"}`,
      `{"name":"周亭","is_user":true,"mes":"<ooc>内稿丙</ooc>还有一本呢？"}`,
      `{"name":"店主","is_user":false,"mes":"<audit>提到 <draft> </audit><game><content>另一本还在柜台上。</content></game><summary>核对书目</summary>"}`,
      `{"name":"店主","is_user":false,"mes":"<draft><game>内稿丁</game><summary>内部摘要戊</summary></draft><game>店主把灯留着。</game>"}`,
    ].join("\n");
  };

  const forbidden = [
    "内稿甲",
    "内稿乙",
    "内稿丙",
    "内稿丁",
    "内部摘要戊",
    "提到",
    "<recall>",
    "<draft>",
    "<ooc>",
    "<audit>",
    "<content>",
    "<game>",
    "unused",
    "BACKSTAGE_SECRET_BOOKSTORE_MARKER",
  ];

  for (const includeNdeMetadata of [false, true]) {
    const labelPrefix = includeNdeMetadata ? "[with NDE]" : "[without NDE]";
    const imported = importTavernJsonlForCurator(buildEightLineSample(includeNdeMetadata), {
      fileName: includeNdeMetadata ? "bookstore-8line-nde.jsonl" : "bookstore-8line-plain.jsonl",
    });
    assert.equal(imported.ok, true, `${labelPrefix} import must succeed`);
    if (!imported.ok) continue;

    const { bundle, report } = imported;
    assert.equal(bundle.userName, "周亭");
    assert.equal(bundle.charName, "店主");
    assert.equal(report.proseTurnCount, 7, `${labelPrefix} all F0..F6 floors must recover public prose`);
    assert.equal(report.userTurnCount, 2);
    assert.equal(report.assistantTurnCount, 5);
    assert.equal(report.gaps.length, 0, `${labelPrefix} none of F0..F6 should be lost as gaps`);

    const { store, safeInput } = ingestChronicleBaseline(bundle);
    const fullProjected = projectChronicleAtFloor(store, store.latestObservedFloor);
    const promptPack = buildPlayerChroniclePrompt(safeInput, store);

    const byFloor = new Map(safeInput.turns.map((t) => [t.floor, t]));
    assert.equal(byFloor.get(0)?.prose, "书店还亮着灯。");
    assert.equal(byFloor.get(1)?.prose, "我来还书。");
    assert.equal(byFloor.get(2)?.prose, "店主收下书。");
    assert.equal(byFloor.get(3)?.prose, "店主把借条还给我。");
    assert.equal(byFloor.get(4)?.prose, "还有一本呢？");
    assert.equal(byFloor.get(5)?.prose, "另一本还在柜台上。");
    assert.equal(byFloor.get(5)?.summary, "核对书目");
    assert.equal(byFloor.get(5)?.sourceKind, "chat_prose");
    assert.equal(byFloor.get(6)?.prose, "店主把灯留着。");
    assert.equal(byFloor.get(6)?.summary, undefined);

    // Double-cleaning idempotency (`bundle.chat` -> `extractCuratorChatTurns`)
    const recleaned = new Map(extractCuratorChatTurns(bundle.chat).map((t) => [t.floor, t]));
    assert.equal(recleaned.get(1)?.prose, "我来还书。");
    assert.equal(recleaned.get(2)?.prose, "店主收下书。");
    assert.equal(recleaned.get(3)?.prose, "店主把借条还给我。");
    assert.equal(recleaned.get(4)?.prose, "还有一本呢？");
    assert.equal(recleaned.get(5)?.prose, "另一本还在柜台上。");
    assert.equal(recleaned.get(5)?.summary, "核对书目");
    assert.equal(recleaned.get(6)?.prose, "店主把灯留着。");
    assert.equal(recleaned.get(6)?.summary, undefined);

    // Public quote searches must locate exact floors and keep raw prose provenance (never promoted to confirmed backend fact!)
    const receiptSearch = projectChronicleAtFloor(store, 6, { searchQuery: "借条" });
    assert.ok(
      receiptSearch.events.some((e) => e.floor === 3 && e.sourceKind === "direct_prose_turn"),
      `${labelPrefix} searching '借条' must locate F3 direct_prose_turn`
    );
    const returnBookSearch = projectChronicleAtFloor(store, 6, { searchQuery: "还书" });
    assert.ok(
      returnBookSearch.events.some((e) => e.floor === 1 && e.turnRole === "user"),
      `${labelPrefix} searching '还书' must locate F1 user turn`
    );
    const lampSearch = projectChronicleAtFloor(store, 6, { searchQuery: "留着" });
    assert.ok(
      lampSearch.events.some((e) => e.floor === 6 && e.sourceKind === "direct_prose_turn"),
      `${labelPrefix} searching '留着' must locate F6 direct_prose_turn`
    );

    // Rewind to F3: F4/F5/F6 disappear from both events and proseSearchHits
    const rewoundF3 = projectChronicleAtFloor(store, 3, { searchQuery: "留着" });
    assert.equal(rewoundF3.events.length, 0);
    assert.equal(rewoundF3.proseSearchHits.length, 0);

    // Negative searches for EVERY internal marker must yield 0 events and 0 proseSearchHits
    const negativeSearchPayloads: unknown[] = [];
    for (const badQuery of ["内稿甲", "内稿乙", "内稿丙", "内稿丁", "内部摘要戊", "提到"]) {
      const res = projectChronicleAtFloor(store, 6, { searchQuery: badQuery });
      assert.equal(res.events.length, 0, `${labelPrefix} query '${badQuery}' must match 0 events`);
      assert.equal(
        res.proseSearchHits.length,
        0,
        `${labelPrefix} query '${badQuery}' must match 0 proseSearchHits`
      );
      negativeSearchPayloads.push(res);
    }

    // Inspector-level attribution breakdown on every floor must also remain leak-free
    const inspectorStructures = safeInput.turns.map((t) =>
      analyzeTurnAttributionStructure(t, bundle.userName)
    );

    const exits: Array<[string, unknown]> = [
      ["bundle.meta", { userName: bundle.userName, charName: bundle.charName, title: bundle.title }],
      ["bundle.chat", bundle.chat],
      ["safeInput", safeInput],
      ["store.events", store.events],
      ["store.characters", store.characters],
      ["fullProjected", fullProjected],
      ["receiptSearch", receiptSearch],
      ["negativeSearchPayloads", negativeSearchPayloads],
      ["inspectorStructures", inspectorStructures],
      ["promptPack", promptPack],
    ];
    for (const [exitName, payload] of exits) {
      const leaks = auditPayloadForSecretLeaks(payload, forbidden);
      assert.deepEqual(
        leaks,
        [],
        `${labelPrefix} ${exitName} leaked forbidden marker(s): ${leaks.join(", ")}`
      );
    }
  }
});

test("Final-round compatibility (unseen custom container names, HTML formatting, engine-protected prose wrappers, and honest recovery-vs-gap boundaries)", () => {
  // 1) Brand-new unseen custom container name in mixed messages (user & assistant) — zero wordlist dependency
  const unseenUserMixed = extractCleanTurnProse(
    "<zeta_scratch_99>未知插件内稿</zeta_scratch_99>我把旧书放回柜台。",
    "user"
  );
  assert.equal(unseenUserMixed.prose, "我把旧书放回柜台。");
  assert.equal(unseenUserMixed.hadInternalBlocksStripped, true);
  assert.equal(unseenUserMixed.gapKind, undefined);

  const unseenNestedExample = extractCleanTurnProse(
    "<qx_custom_box><game>嵌套伪正文</game><summary>嵌套伪摘要</summary><content>嵌套伪内容</content></qx_custom_box><story>真正公开的故事段落。</story>",
    "assistant"
  );
  assert.equal(unseenNestedExample.prose, "真正公开的故事段落。");
  assert.equal(unseenNestedExample.summary, undefined);
  assert.equal(unseenNestedExample.hadInternalBlocksStripped, true);

  // 2) Normal untagged dialogue, Chinese brackets, standard HTML formatting, and engine-protected wrappers preserved
  const htmlFormatted = extractCleanTurnProse(
    "<p>她推开<旧书铺>木门，轻声说：<em>“还留着灯呢。”</em></p><p>桌角摊着借条。<br>窗外雨声未停。</p>",
    "assistant"
  );
  assert.equal(
    htmlFormatted.prose,
    "她推开<旧书铺>木门，轻声说：“还留着灯呢。”\n\n桌角摊着借条。\n窗外雨声未停。"
  );
  assert.equal(htmlFormatted.hadInternalBlocksStripped, false);

  const proseWithDialogueTag = extractCleanTurnProse(
    "店主抬起眼。<dialogue>“借条我替你收好了。”</dialogue>",
    "assistant"
  );
  assert.equal(proseWithDialogueTag.prose, "店主抬起眼。“借条我替你收好了。”");
  assert.equal(proseWithDialogueTag.hadInternalBlocksStripped, false);

  // 3) Nested unknown/internal tag INSIDE a protected prose container or HTML tag is still isolated opaquely
  const nestedInsideContent = extractCleanTurnProse(
    "<content>前句公开。<m_unseen_note>不该露出的内稿</m_unseen_note>后句公开。</content>",
    "assistant"
  );
  assert.equal(nestedInsideContent.prose, "前句公开。后句公开。");
  assert.equal(nestedInsideContent.hadInternalBlocksStripped, true);

  // 4) Unclosed HTML comment quoted inside closed <audit> MUST NOT swallow outer <game>
  const commentQuotedInAudit = extractCleanTurnProse(
    "<audit>提到 <!-- 未闭合注释</audit><game>外层正文安然无恙。</game>",
    "assistant"
  );
  assert.equal(commentQuotedInAudit.prose, "外层正文安然无恙。");
  assert.equal(commentQuotedInAudit.gapKind, undefined);

  // 5) Unclosed internal or unknown block AFTER confirmed public prose: preserve confirmed prefix + report gap
  const unclosedInternalAfterProse = extractCleanTurnProse(
    "前面是可确认的公开正文。<audit>未闭合内部审核<game>不该外泄</game>",
    "assistant"
  );
  assert.equal(unclosedInternalAfterProse.prose, "前面是可确认的公开正文。");
  assert.equal(unclosedInternalAfterProse.gapKind, "internal_block_only");
  assert.ok(unclosedInternalAfterProse.gapNotice?.includes("已保留其前可确认正文"));

  const unclosedUnknownAfterProse = extractCleanTurnProse(
    "前面是可确认的外部真话。<qx_unclosed_box>未闭合未知内容<game>不该外泄</game>",
    "assistant"
  );
  assert.equal(unclosedUnknownAfterProse.prose, "前面是可确认的外部真话。");
  assert.equal(unclosedUnknownAfterProse.gapKind, "unrecognized_wrapper");
  assert.ok(unclosedUnknownAfterProse.gapNotice?.includes("qx_unclosed_box"));
  assert.ok(unclosedUnknownAfterProse.gapNotice?.includes("已保留其前可确认正文"));

  // 6) Sole closed or unclosed unknown wrapper -> fail-closed empty prose + unrecognized_wrapper gap
  const soleClosedUnknown = extractCleanTurnProse(
    "<qx_only_box>仅身份不明外壳内的文本</qx_only_box>",
    "assistant"
  );
  assert.equal(soleClosedUnknown.prose, "");
  assert.equal(soleClosedUnknown.gapKind, "unrecognized_wrapper");

  const soleUnclosedUnknown = extractCleanTurnProse(
    "<qx_only_unclosed>未闭合的身份不明外壳<game>不该外泄</game>",
    "assistant"
  );
  assert.equal(soleUnclosedUnknown.prose, "");
  assert.equal(soleUnclosedUnknown.gapKind, "unrecognized_wrapper");

  // 7) Summary + stripped unknown wrapper (no prose) -> recovers summary while clearly flagging missing prose gap
  const summaryWithUnknown = extractCleanTurnProse(
    "<qx_only_box>内部草稿</qx_only_box><summary>仅恢复的本楼摘要</summary>",
    "assistant"
  );
  assert.equal(summaryWithUnknown.prose, "");
  assert.equal(summaryWithUnknown.summary, "仅恢复的本楼摘要");
  assert.equal(summaryWithUnknown.gapKind, "unrecognized_wrapper");
  assert.ok(summaryWithUnknown.gapNotice?.includes("仅恢复独立摘要"));

  // 8) Double-cleaning idempotency on recovered summary + prose via full JSONL import
  const mixedJsonl = [
    `{"user_name":"unused","character_name":"unused","chat_metadata":{}}`,
    `{"name":"店主","is_user":false,"mes":"<qx_only_box>不可见草稿</qx_only_box><summary>仅摘要楼层</summary>"}`,
    `{"name":"周亭","is_user":true,"mes":"<zeta_scratch_99>不可见提示</zeta_scratch_99>我来取回押金。"}`,
    `{"name":"店主","is_user":false,"mes":"前面是公开正文。<qx_unclosed_box>未闭合草稿<summary>假摘要</summary>"}`,
  ].join("\n");
  const imported = importTavernJsonlForCurator(mixedJsonl, { fileName: "unseen-wrappers.jsonl" });
  assert.equal(imported.ok, true);
  if (!imported.ok) return;
  const turns = extractCuratorChatTurns(imported.bundle.chat);
  assert.equal(turns.find((t) => t.floor === 0)?.sourceKind, "historical_summary_only");
  assert.equal(turns.find((t) => t.floor === 0)?.summary, "仅摘要楼层");
  assert.equal(turns.find((t) => t.floor === 1)?.prose, "我来取回押金。");
  assert.equal(turns.find((t) => t.floor === 2)?.prose, "前面是公开正文。");
  assert.equal(turns.find((t) => t.floor === 2)?.summary, undefined);
  assert.ok(turns.find((t) => t.floor === 2)?.gapNotice?.includes("qx_unclosed_box"));
  const leaks = auditPayloadForSecretLeaks(
    { chat: imported.bundle.chat, turns },
    ["不可见草稿", "不可见提示", "未闭合草稿", "假摘要"]
  );
  assert.deepEqual(leaks, []);
});
