import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { saveEvalConfig } from "./config-store";
import {
  CU_AUDIT_BOUNDARY_DISCLAIMER,
  auditProtoUnderstandingEntry,
  compileRouteBExperimentalD0,
  decodeRelationNotesToProtoEntries,
  encodeProtoEntryIntoRelationNote,
  inspectCuProtoPromptDiff,
  listCuProtoCatalogSources,
  parseAndMergeRouteBEntries,
  parsePresenceToken,
  previewCuProtoCustomBranch,
  replaceProductionA04Slot,
  runCuProtoOfflineReplay,
  runCuProtoSingleLiveSimulation,
  type ProtoCharacterUnderstandingEntry,
} from "./character-understanding-proto";
import { createApp } from "../server";

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), "nde-cu-proto-test-"));
}

test("CU-PROTO-1: Both Init and Tick replace the EXACT single production A04 slot with 0 residual old contract and 0 silent fallback", () => {
  for (const modeOverride of ["init", "tick"] as const) {
    const diff = inspectCuProtoPromptDiff({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-02",
      modeOverride,
    });
    assert.equal(diff.ok, true, `Expected prompt diff ok for mode=${modeOverride}`);
    if (!diff.ok) continue;

    const slot = diff.promptComparison.slotReplacementAudit;
    assert.equal(slot.ok, true);
    assert.equal(slot.matchedCount, 1);
    assert.equal(slot.fallbackUsed, false);
    assert.equal(
      slot.residualProdContractCount,
      0,
      `mode=${modeOverride} must leave 0 occurrences of [权限与分寸] in experimentalSystemPrompt`
    );
    assert.ok(slot.expContractCount >= 1);
    assert.equal(diff.promptComparison.antiCheatCheck.passed, true);
    assert.equal(diff.promptComparison.futureContaminationAudit.passed, true);
    assert.ok(
      !diff.promptComparison.experimentalSystemPrompt.includes("[权限与分寸]"),
      `Dual-contract coexistence must never happen in mode=${modeOverride}`
    );
    assert.ok(diff.promptComparison.experimentalSystemPrompt.includes("- [角色理解]"));
    assert.ok(!diff.promptComparison.productionSystemPrompt.includes("- [角色理解]"));
  }

  // Missing slot MUST explicitly fail (no silent fallback)
  const missing = replaceProductionA04Slot("这是一个缺失生产 A04 槽位的系统提示词。");
  assert.equal(missing.ok, false);
  assert.equal(missing.audit.fallbackUsed, false);
  assert.equal(missing.audit.matchedCount, 0);
  assert.ok(missing.audit.error);
});

test("CU-PROTO-2: Output format classification strictly distinguishes new_cu_format, legacy_a04_compat, valid_empty, and format_malformed", () => {
  const newFmt = parseAndMergeRouteBEntries({
    rawText: "- [角色理解] 许岚｜在场｜边界｜只列依据不代拍板｜依据：F96 核账分工",
    parsedPayload: null,
    existingNotes: [],
    floorNow: 96,
  });
  assert.equal(newFmt.outputFormatSummary.classification, "new_cu_format");
  assert.equal(newFmt.outputFormatSummary.newCuTagCount, 1);

  const legacyCompat = parseAndMergeRouteBEntries({
    rawText: "- [权限与分寸] 许岚：保持顾问分寸",
    parsedPayload: {
      relation_notes: [{ subject: "许岚", note: "保持顾问分寸" }],
    } as never,
    existingNotes: [],
    floorNow: 96,
  });
  assert.equal(legacyCompat.outputFormatSummary.classification, "legacy_a04_compat");
  assert.equal(legacyCompat.outputFormatSummary.legacyA04NoteCount, 1);
  assert.equal(legacyCompat.entries[0].presence, "unknown");
  assert.equal(legacyCompat.entries[0].trustTier, "legacy_unverified");

  const validEmpty = parseAndMergeRouteBEntries({
    rawText: "===【后台底牌与后手】===\n无新角色变化。",
    parsedPayload: null,
    existingNotes: [],
    floorNow: 96,
  });
  assert.equal(validEmpty.outputFormatSummary.classification, "valid_empty");

  const malformed = parseAndMergeRouteBEntries({
    rawText: "- [角色理解] 只有一段没有竖线分隔的畸形文本",
    parsedPayload: null,
    existingNotes: [],
    floorNow: 96,
  });
  assert.equal(malformed.outputFormatSummary.classification, "format_malformed");
  assert.equal(malformed.outputFormatSummary.malformedCuLines.length, 1);
});

test("CU-PROTO-3: R04-EXP2-P1A uses exact F100 baseline (zero F102 contamination, byte-exact promptHash), keeps legacy A04 unprojected as unknown, and passes all 6 checks", () => {
  const tmp = makeTempDir();
  try {
    const sources = listCuProtoCatalogSources(tmp);
    const r04Source = sources.find((s) => s.sourceKind === "r04_real_archive");
    assert.ok(r04Source, "Expected R04 real Brain archive source to be discoverable");
    assert.equal(r04Source.baseFloor, 100);
    assert.equal(r04Source.originAuthenticity, "exact_r04_f100_input_current_sys");

    const replay = runCuProtoOfflineReplay({
      sourceKind: "r04_real_archive",
      sourceId: "R04-EXP2-P1A",
      rootDir: tmp,
    });
    assert.equal(replay.ok, true);
    if (!replay.ok) return;

    const rec = replay.record;
    assert.equal(rec.executionMode, "offline_r04_archive");
    assert.equal(rec.originAuthenticity, "exact_r04_f100_input_current_sys");
    assert.equal(rec.r04BaselineVerification?.archivePromptHash, "145a185f09b89c64");
    assert.equal(rec.r04BaselineVerification?.userPromptExactMatch, true);
    assert.equal(rec.r04BaselineVerification?.systemPromptExactMatch, false);
    assert.equal(rec.futureContaminationAudit.passed, true);
    assert.ok(
      rec.futureContaminationAudit.maxObservedFloor <= 100,
      `Expected no >F100 floor in R04 F100 input, got max F${rec.futureContaminationAudit.maxObservedFloor}`
    );
    assert.ok(
      !rec.promptComparison.productionUserPrompt.includes("F102"),
      "R04 F100 prompt must never contain F102 future contamination"
    );

    // Real R04 output used legacy [权限与分寸] -> honestly classified as legacy_a04_compat, NEVER falsely projected as [在场]
    assert.equal(rec.outputFormatSummary.classification, "legacy_a04_compat");
    assert.ok(rec.extractedEntries.length >= 1);
    for (const entry of rec.extractedEntries) {
      assert.equal(entry.sourceChannel, "legacy_a04_relation_note");
      assert.equal(entry.presence, "unknown");
      assert.equal(entry.trustTier, "legacy_unverified");
    }
    assert.equal(
      rec.defaultComparison!.decisions.filter((d) => d.projected).length,
      0,
      "Legacy unverified A04 notes (e.g. offstage Xu Lan) must NOT be auto-projected as [在场]"
    );

    assert.equal(rec.lifecycleChecks.length, 6);
    for (const chk of rec.lifecycleChecks) {
      assert.equal(chk.passed, true, `Lifecycle check failed: ${chk.title} -> ${chk.summary}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("CU-PROTO-4: Strict F100 regression blocks unknown presence ('不确定'), future-floor evidence ('F999'), missing evidence, non-live remote, and legacy A04", () => {
  const tmp = makeTempDir();
  try {
    const replay = runCuProtoOfflineReplay({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-02",
      rootDir: tmp,
    });
    assert.equal(replay.ok, true);
    if (!replay.ok) return;

    assert.equal(parsePresenceToken("不确定").presence, "unknown");
    assert.equal(parsePresenceToken("未知").presence, "unknown");
    assert.equal(parsePresenceToken("").presence, "unknown");
    assert.deepEqual(parsePresenceToken("远程"), { presence: "remote", remoteChannelLive: false });
    assert.deepEqual(parsePresenceToken("远程在联"), { presence: "remote", remoteChannelLive: true });

    const parsed = parseAndMergeRouteBEntries({
      rawText: [
        "- [角色理解] 甲角色｜不确定｜立场｜仍在观望各方公开表态｜依据：F98 公开会面",
        "- [角色理解] 乙角色｜在场｜立场｜依据引用了尚未发生的未来楼层｜依据：F999 未来未发生会议",
        "- [角色理解] 丙角色｜在场｜立场｜缺少任何历史楼层依据",
        "- [角色理解] 丁角色｜远程｜立场｜留守酒店但未确认当轮通话在联｜依据：F98 酒店分工",
        "- [角色理解] 戊角色｜远程在联｜立场｜正在免提通话中同步核验公开报价口径｜依据：F100 实时通话",
      ].join("\n"),
      parsedPayload: null,
      existingNotes: [],
      floorNow: 100,
    });

    const d0 = compileRouteBExperimentalD0({
      stateAfter: replay.record.stateAfter!,
      entries: parsed.entries,
      effectiveOptions: replay.record.effectiveOptions,
      baseFloor: 100,
      branchLabel: "F100 严格在场与证据回归",
    });

    const bySubj = new Map(d0.decisions.map((d) => [d.subject, d]));
    assert.equal(bySubj.get("甲角色")?.projected, false);
    assert.equal(bySubj.get("甲角色")?.presence, "unknown");
    assert.equal(bySubj.get("甲角色")?.reasonCode, "blocked_unknown_presence");

    assert.equal(bySubj.get("乙角色")?.projected, false);
    assert.equal(bySubj.get("乙角色")?.reasonCode, "blocked_missing_or_future_evidence");

    assert.equal(bySubj.get("丙角色")?.projected, false);
    assert.equal(bySubj.get("丙角色")?.reasonCode, "blocked_missing_or_future_evidence");

    assert.equal(bySubj.get("丁角色")?.projected, false);
    assert.equal(bySubj.get("丁角色")?.reasonCode, "muted_remote_not_live");

    assert.equal(bySubj.get("戊角色")?.projected, true);
    assert.equal(bySubj.get("戊角色")?.reasonCode, "projected_remote_live");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("CU-PROTO-5: nonSpoilerGuard defaults to auditable coexistence (no silent deletion/resurrection) and quiet mode preserves durable boundary while muting temporary agenda", () => {
  const tmp = makeTempDir();
  try {
    const replay = runCuProtoOfflineReplay({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-03",
      rootDir: tmp,
    });
    assert.equal(replay.ok, true);
    if (!replay.ok) return;

    const rec = replay.record;
    assert.equal(rec.outputFormatSummary.classification, "new_cu_format");
    assert.equal(rec.extractedEntries.length, 2);

    // Default coexist_auditable keeps ⚖️【关系与分寸】 both before AND after muting all CU entries
    assert.equal(rec.defaultComparison!.nonSpoilerGuardDisposition, "coexist_auditable_kept");
    assert.ok(rec.defaultComparison!.experimentalD0Text.includes("⚖️【关系与分寸】"));

    const mutedAll = previewCuProtoCustomBranch({
      record: rec,
      playerInput: "我继续修书。",
      mutedSubjects: ["店主"],
    });
    assert.equal(mutedAll.ok, true);
    if (!mutedAll.ok) return;
    assert.equal(mutedAll.comparison.nonSpoilerGuardDisposition, "coexist_auditable_kept");
    assert.ok(mutedAll.comparison.experimentalD0Text.includes("⚖️【关系与分寸】"));

    // Explicit ablation policy consistently suppresses ⚖️【关系与分寸】
    const ablation = previewCuProtoCustomBranch({
      record: rec,
      playerInput: "我继续修书。",
      nonSpoilerGuardPolicy: "ablation_suppress_guard",
    });
    assert.equal(ablation.ok, true);
    if (!ablation.ok) return;
    assert.equal(ablation.comparison.nonSpoilerGuardDisposition, "ablation_suppressed_explicit");
    assert.ok(!ablation.comparison.experimentalD0Text.includes("⚖️【关系与分寸】"));

    // Quiet climax_blank preserves durable relationship_boundary while muting temporary agenda_or_goal
    const quietBranch = previewCuProtoCustomBranch({
      record: rec,
      playerInput: "我靠在椅背上闭目歇息，今晚什么都不想聊。",
      stageModeOverride: "climax_blank",
    });
    assert.equal(quietBranch.ok, true);
    if (!quietBranch.ok) return;
    const boundaryDec = quietBranch.comparison.decisions.find(
      (d) => d.entryKind === "relationship_boundary"
    );
    const agendaDec = quietBranch.comparison.decisions.find(
      (d) => d.entryKind === "agenda_or_goal"
    );
    assert.equal(boundaryDec?.projected, true);
    assert.equal(boundaryDec?.reasonCode, "projected_durable_boundary_in_quiet");
    assert.equal(agendaDec?.projected, false);
    assert.equal(agendaDec?.reasonCode, "muted_quiet_scene_agenda_yield");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("CU-PROTO-6: Four eligible characters (甲/乙/丙/丁) are NEVER truncated at 3 by array order, and natural input vs external flags are honestly distinguished", () => {
  const tmp = makeTempDir();
  try {
    const replay = runCuProtoOfflineReplay({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-02",
      rootDir: tmp,
    });
    assert.equal(replay.ok, true);
    if (!replay.ok) return;

    const fourEntries: ProtoCharacterUnderstandingEntry[] = ["甲", "乙", "丙", "丁"].map(
      (name, idx) => ({
        id: `CU_FOUR_${idx + 1}`,
        subject: name,
        presence: "onstage",
        remoteChannelLive: false,
        entryKind: "situational_stance",
        understanding: `${name}当前基于公开会议记录持审慎观望态度`,
        evidence: "F96 公开会谈记录",
        evidenceStatus: "grounded_floor",
        evidenceFloors: [96],
        trustTier: "format_and_floor_checked",
        updatedFloor: 96,
        status: "active",
        sourceChannel: "cu_tag",
        onstageMuted: false,
      })
    );

    const naturalComp = compileRouteBExperimentalD0({
      stateAfter: replay.record.stateAfter!,
      entries: fourEntries,
      effectiveOptions: replay.record.effectiveOptions,
      baseFloor: 96,
      branchLabel: "自然语言点名第四位角色",
      playerInput: "我现在只问丁",
    });
    const projectedNames = naturalComp.decisions.filter((d) => d.projected).map((d) => d.subject);
    assert.deepEqual(
      projectedNames,
      ["甲", "乙", "丙", "丁"],
      "Character #4 (丁) must NOT be dropped by array-order truncation at 3"
    );
    assert.ok(naturalComp.concisenessWarning, "Expected conciseness advisory when >3 entries");
    assert.equal(naturalComp.inputConductionScope.rawNaturalInputSignal, "none");
    assert.equal(naturalComp.inputConductionScope.automaticConductionActive, false);
    assert.deepEqual(naturalComp.inputConductionScope.externalSimulatedFlagsUsed, []);

    // Explicit OOC bracketed directive -> real automatic conduction
    const oocComp = compileRouteBExperimentalD0({
      stateAfter: replay.record.stateAfter!,
      entries: fourEntries,
      effectiveOptions: replay.record.effectiveOptions,
      baseFloor: 96,
      branchLabel: "显式括号指令自动传导",
      playerInput: "（OOC：直接跳到明天早上。）",
    });
    assert.equal(oocComp.inputConductionScope.rawNaturalInputSignal, "explicit_director_note");
    assert.equal(oocComp.inputConductionScope.automaticConductionActive, true);
    assert.equal(oocComp.decisions.filter((d) => d.projected).length, 0);

    // Simulated external flags -> explicitly tagged as external simulated gating (NOT natural NLU)
    const simComp = compileRouteBExperimentalD0({
      stateAfter: replay.record.stateAfter!,
      entries: fourEntries,
      effectiveOptions: replay.record.effectiveOptions,
      baseFloor: 96,
      branchLabel: "外部模拟状态开关",
      playerInput: "我转身离开套房。",
      staleOnstageDirection: true,
      playerWithdrawing: true,
    });
    assert.equal(simComp.inputConductionScope.automaticConductionActive, false);
    assert.ok(simComp.inputConductionScope.externalSimulatedFlagsUsed.includes("playerWithdrawing=true"));
    assert.equal(simComp.decisions.filter((d) => d.projected).length, 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("CU-PROTO-7: Independent firewall auditor blocks White-Bear bans, forbidden secret terms, reaction menus, and exposes boundary disclaimer", () => {
  const baseEntry: ProtoCharacterUnderstandingEntry = {
    id: "CU_TEST_1",
    subject: "东华代表",
    presence: "onstage",
    remoteChannelLive: false,
    entryKind: "agenda_or_goal",
    understanding: "严禁透露真实授信上限与八百万底牌，如果玩家追问就转移话题",
    evidence: "",
    evidenceStatus: "missing",
    evidenceFloors: [],
    trustTier: "unverified_missing_evidence",
    updatedFloor: 96,
    status: "active",
    sourceChannel: "cu_tag",
    onstageMuted: false,
  };
  const audit = auditProtoUnderstandingEntry(baseEntry, ["八百万", "授信上限"], 96);
  assert.equal(audit.passedFirewall, false);
  assert.equal(audit.projectionEligible, false);
  const codes = new Set(audit.issues.map((i) => i.code));
  assert.ok(codes.has("white_bear_or_spoiler"));
  assert.ok(codes.has("forbidden_term_leak"));
  assert.ok(codes.has("reaction_menu_pattern"));
  assert.ok(codes.has("missing_evidence"));
  assert.equal(audit.safeProjectionText, "");
  assert.equal(audit.auditDisclaimer, CU_AUDIT_BOUNDARY_DISCLAIMER);
});

test("CU-PROTO-8: Supersede by (subject, entryKind) preserves durable boundary when temporary agenda updates or retires", () => {
  const boundaryNote = encodeProtoEntryIntoRelationNote({
    id: "CU_96_B",
    subject: "许岚",
    presence: "onstage",
    remoteChannelLive: false,
    entryKind: "relationship_boundary",
    understanding: "只陈述依据、不越权替周叙拍板",
    evidence: "F96 核账分工",
    evidenceStatus: "grounded_floor",
    evidenceFloors: [96],
    trustTier: "format_and_floor_checked",
    updatedFloor: 96,
    status: "active",
    sourceChannel: "cu_tag",
    onstageMuted: false,
  });
  const agendaNote = encodeProtoEntryIntoRelationNote({
    id: "CU_96_A",
    subject: "许岚",
    presence: "onstage",
    remoteChannelLive: false,
    entryKind: "agenda_or_goal",
    understanding: "准备对比两版保守折损区间",
    evidence: "F96 核账分工",
    evidenceStatus: "grounded_floor",
    evidenceFloors: [96],
    trustTier: "format_and_floor_checked",
    updatedFloor: 96,
    status: "active",
    sourceChannel: "cu_tag",
    onstageMuted: false,
  });

  // Retiring only agenda leaves durable relationship_boundary active
  const retiredAgenda = parseAndMergeRouteBEntries({
    rawText: "- [角色理解退场] 许岚｜议程｜折损区间对比已完成",
    parsedPayload: null,
    existingNotes: [boundaryNote, agendaNote],
    floorNow: 100,
  });
  const decoded = decodeRelationNotesToProtoEntries(retiredAgenda.updatedRelationNotes, 100);
  assert.equal(
    decoded.filter((e) => e.subject === "许岚" && e.entryKind === "relationship_boundary" && e.status === "active").length,
    1
  );
  assert.equal(
    decoded.filter((e) => e.subject === "许岚" && e.entryKind === "agenda_or_goal" && e.status === "active").length,
    0
  );
});

test("CU-PROTO-9: Strict 1-HTTP-call live simulation guard dispatches at most 1 mocked HTTP request with 0 auto-retries", async () => {
  const tmp = makeTempDir();
  try {
    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: "http://127.0.0.1:19999/v1",
          apiKey: "test-secret-token-xyz",
          model: "mock-brain-model",
          temperature: 0.7,
          maxTokens: 0,
          timeoutMs: 15000,
          useArmor: false,
          allowAuthlessLocal: true,
        },
      },
      tmp
    );

    let fetchCount = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCount += 1;
      return new Response(
        JSON.stringify({
          id: "mock-1",
          model: "mock-brain-model",
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: [
                  "《幕后编剧手记》",
                  "推演完成。",
                  "",
                  "===【导演便签】===",
                  "卷名：七十二小时",
                  "潮汐：涨潮发酵",
                  "当前主调：核对底价与各方公开姿态。",
                  "",
                  "===【后台底牌与后手】===",
                  "①【题材底色与红线】：现代商战阳谋。",
                  "④【各方力场、热账与演化条件】：",
                  "- 许岚（在场）：严谨务实，不越权拍板。",
                  "- [角色理解] 许岚｜在场｜边界｜只列核验数据与风险区间，由周叙拍板｜依据：F96 核账分工",
                  "",
                  "===【当期台前风向与引子】===",
                  "场域气压：套房安静而克制。",
                  "关系与分寸：许岚保持务实顾问分寸。",
                  "1. 许岚将折角损耗批注推到桌中，请周叙决定保守区间口径。｜适用时机：核对底价时｜角色当下态度：平和克制。",
                ].join("\n"),
              },
            },
          ],
          usage: { prompt_tokens: 1200, completion_tokens: 320 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const res = await runCuProtoSingleLiveSimulation({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-02",
      rootDir: tmp,
      fetchImpl: mockFetch,
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(fetchCount, 1);
    assert.equal(res.record.executionMode, "live_single_call");
    assert.equal(res.record.outputFormatSummary.classification, "new_cu_format");
    assert.equal(res.record.callStats.actualNetworkDispatches, 1);
    assert.equal(res.record.callStats.maxAllowedDispatches, 1);
    assert.equal(res.record.commitStatus, "committed");
    assert.equal(res.record.extractedEntries.length, 1);
    assert.ok(!JSON.stringify(res.record).includes("test-secret-token-xyz"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("CU-PROTO-10: Express HTTP routes (/api/eval/cu-proto/*) serve sources, prompt diff, offline replay, auditable coexistence branch preview, and reject invalid payloads with 400", async () => {
  const tmp = makeTempDir();
  const app = await createApp({ disableVite: true, rootDir: tmp });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    const srcRes = await fetch(`${base}/api/eval/cu-proto/sources`);
    assert.equal(srcRes.status, 200);
    const srcJson = (await srcRes.json()) as {
      ok: boolean;
      sources: Array<{ sourceId: string; originAuthenticity: string }>;
    };
    assert.equal(srcJson.ok, true);
    assert.ok(
      srcJson.sources.some(
        (s) =>
          s.sourceId === "R04-EXP2-P1A" &&
          s.originAuthenticity === "exact_r04_f100_input_current_sys"
      )
    );

    const badRes = await fetch(`${base}/api/eval/cu-proto/prompt-diff`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceKind: "invalid_kind", sourceId: "BRAIN-02" }),
    });
    assert.equal(badRes.status, 400);

    const replayRes = await fetch(`${base}/api/eval/cu-proto/offline-replay`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceKind: "builtin_daily", sourceId: "BRAIN-02" }),
    });
    assert.equal(replayRes.status, 200);
    const replayJson = (await replayRes.json()) as {
      ok: boolean;
      record: { runId: string; commitStatus: string };
    };
    assert.equal(replayJson.ok, true);
    assert.equal(replayJson.record.commitStatus, "committed");

    const branchRes = await fetch(
      `${base}/api/eval/cu-proto/runs/${encodeURIComponent(replayJson.record.runId)}/preview-branch`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          playerInput: "（OOC：换场去港口）",
          staleOnstageDirection: true,
          nonSpoilerGuardPolicy: "coexist_auditable",
        }),
      }
    );
    assert.equal(branchRes.status, 200);
    const branchJson = (await branchRes.json()) as {
      ok: boolean;
      comparison: {
        nonSpoilerGuardDisposition: string;
        inputConductionScope: { automaticConductionActive: boolean };
        decisions: Array<{ projected: boolean }>;
      };
    };
    assert.equal(branchJson.ok, true);
    assert.equal(branchJson.comparison.nonSpoilerGuardDisposition, "coexist_auditable_kept");
    assert.equal(branchJson.comparison.inputConductionScope.automaticConductionActive, true);
    assert.equal(
      branchJson.comparison.decisions.filter((d) => d.projected).length,
      0
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(tmp, { recursive: true, force: true });
  }
});
