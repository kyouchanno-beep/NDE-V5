import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultApiSettings, createDefaultState } from "../nde-v5/state";
import { buildEvalSnapshotV1 } from "../nde-v5/snapshot-export";
import { L1_BRAIN_EVAL_CASES } from "../eval/datasets/l1-brain-snapshots";
import {
  auditPayloadForSecretLeaks,
  extractCleanTurnProse,
} from "./isolation";
import {
  buildPlayerChroniclePrompt,
  importEvalSnapshotForCurator,
  ingestChronicleBaseline,
  projectChronicleAtFloor,
  removeChronicleAttributionOverride,
  setChronicleAttributionOverride,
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
    // F3: User input with noise tags & HTML comment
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
    // F8: Player input explicitly agreeing to F4 proposal
    JSON.stringify({
      name: "林深",
      is_user: true,
      is_system: false,
      mes: "我当面正式答应，明早卯时去北渡口核对旧约账本。",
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
  assert.equal(byFloor.get(4)?.role, "assistant");
  assert.equal(byFloor.get(4)?.swipeId, 1);
  assert.equal(byFloor.get(4)?.swipeCount, 2);
  assert.equal(byFloor.get(5), undefined); // unrecognized wrapper fail-closed
  assert.equal(byFloor.get(6)?.sourceKind, "historical_summary_only");
  assert.equal(byFloor.get(7)?.role, "assistant");
  assert.equal(byFloor.get(8)?.role, "user");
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
