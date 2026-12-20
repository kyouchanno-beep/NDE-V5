import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { getEvalLocalDir, saveEvalConfig } from "./config-store";
import {
  CU_AUDIT_BOUNDARY_DISCLAIMER,
  auditProtoUnderstandingEntry,
  compileRouteBExperimentalD0,
  decodeRelationNotesToProtoEntries,
  encodeProtoEntryIntoRelationNote,
  getCuProtoRunsDir,
  inferEntryKind,
  inspectCuProtoPromptDiff,
  listCuProtoCatalogSources,
  listCuProtoRuns,
  loadCuProtoRun,
  parseAndMergeRouteBEntries,
  parsePresenceToken,
  previewCuProtoCustomBranch,
  replaceProductionA04Slot,
  runCuProtoOfflineReplay,
  runCuProtoSingleLiveSimulation,
  saveCuProtoRunRecord,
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
    assert.equal(rec.r04BaselineVerification?.inputPayloadExactMatch, true);
    assert.equal(rec.r04BaselineVerification?.userPromptExactMatch, false);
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

test("CU-PROTO-11: Unified 3-part [角色理解退场] contract supports 人物离场/边界/议程/全部 AND protects durable boundary on 2-part missing-scope legacy input", () => {
  const boundaryNote = encodeProtoEntryIntoRelationNote({
    id: "CU_96_B",
    subject: "许岚",
    presence: "onstage",
    remoteChannelLive: false,
    entryKind: "relationship_boundary",
    understanding: "只列核验依据，不越权替周叙拍板",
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
    understanding: "今晚核对完原件折角批注",
    evidence: "F96 核账分工",
    evidenceStatus: "grounded_floor",
    evidenceFloors: [96],
    trustTier: "format_and_floor_checked",
    updatedFloor: 96,
    status: "active",
    sourceChannel: "cu_tag",
    onstageMuted: false,
  });

  // 1) Legacy 2-part missing-scope retirement MUST NOT wipe durable relationship_boundary
  const missingScope = parseAndMergeRouteBEntries({
    rawText: "- [角色理解退场] 许岚｜原件已完成核对。",
    parsedPayload: null,
    existingNotes: [boundaryNote, agendaNote],
    floorNow: 98,
  });
  const decodedMissing = decodeRelationNotesToProtoEntries(missingScope.updatedRelationNotes, 98);
  const bAfterMissing = decodedMissing.find(
    (e) => e.subject === "许岚" && e.entryKind === "relationship_boundary"
  );
  const aAfterMissing = decodedMissing.find(
    (e) => e.subject === "许岚" && e.entryKind === "agenda_or_goal"
  );
  assert.equal(bAfterMissing?.status, "active", "2-part missing-scope MUST preserve durable boundary");
  assert.equal(aAfterMissing?.status, "superseded", "2-part missing-scope should retire temporary agenda");

  // 2) Explicit 3-part 人物离场 keeps durable boundary in backstage (offstage + muted) while retiring agenda
  const charLeft = parseAndMergeRouteBEntries({
    rawText: "- [角色理解退场] 许岚｜人物离场｜先行返回酒店整理材料",
    parsedPayload: null,
    existingNotes: [boundaryNote, agendaNote],
    floorNow: 99,
  });
  const decodedLeft = decodeRelationNotesToProtoEntries(charLeft.updatedRelationNotes, 99);
  const bAfterLeft = decodedLeft.find(
    (e) => e.subject === "许岚" && e.entryKind === "relationship_boundary"
  );
  const aAfterLeft = decodedLeft.find(
    (e) => e.subject === "许岚" && e.entryKind === "agenda_or_goal"
  );
  assert.equal(bAfterLeft?.status, "active");
  assert.equal(bAfterLeft?.presence, "offstage");
  assert.equal(bAfterLeft?.onstageMuted, true);
  assert.equal(aAfterLeft?.status, "superseded");

  // 3) Explicit 3-part 全部 retires BOTH boundary and agenda
  const retireAll = parseAndMergeRouteBEntries({
    rawText: "- [角色理解退场] 许岚｜全部｜彻底解除顾问合作关系",
    parsedPayload: null,
    existingNotes: [boundaryNote, agendaNote],
    floorNow: 100,
  });
  const decodedAll = decodeRelationNotesToProtoEntries(retireAll.updatedRelationNotes, 100);
  assert.equal(
    decodedAll.filter((e) => e.subject === "许岚" && e.status === "active").length,
    0,
    "Explicit 全部 must retire all active entries for subject"
  );
});

test("CU-PROTO-12: Unified per-subject presence syncs across entryKinds when subject transitions offstage and back onstage", () => {
  const boundaryNote = encodeProtoEntryIntoRelationNote({
    id: "CU_96_B",
    subject: "许岚",
    presence: "onstage",
    remoteChannelLive: false,
    entryKind: "relationship_boundary",
    understanding: "不越权替周叙拍板",
    evidence: "F96 核账分工",
    evidenceStatus: "grounded_floor",
    evidenceFloors: [96],
    trustTier: "format_and_floor_checked",
    updatedFloor: 96,
    status: "active",
    sourceChannel: "cu_tag",
    onstageMuted: false,
  });

  // Updating agenda with 离场 must also sync existing onstage boundary to offstage+muted
  const wentOffstage = parseAndMergeRouteBEntries({
    rawText: "- [角色理解] 许岚｜离场｜议程｜留守酒店待命｜依据：F98 离场交接",
    parsedPayload: null,
    existingNotes: [boundaryNote],
    floorNow: 98,
  });
  const decOff = decodeRelationNotesToProtoEntries(wentOffstage.updatedRelationNotes, 98);
  const boundaryOff = decOff.find(
    (e) => e.subject === "许岚" && e.entryKind === "relationship_boundary" && e.status === "active"
  );
  assert.equal(boundaryOff?.presence, "offstage");
  assert.equal(boundaryOff?.onstageMuted, true);

  // When subject returns onstage in a later turn, durable boundary syncs back to onstage+unmuted
  const returnedOnstage = parseAndMergeRouteBEntries({
    rawText: "- [角色理解] 许岚｜在场｜立场｜带着汇总表回到会议室｜依据：F101 重返会场",
    parsedPayload: null,
    existingNotes: wentOffstage.updatedRelationNotes,
    floorNow: 101,
  });
  const decOn = decodeRelationNotesToProtoEntries(returnedOnstage.updatedRelationNotes, 101);
  const boundaryOn = decOn.find(
    (e) => e.subject === "许岚" && e.entryKind === "relationship_boundary" && e.status === "active"
  );
  assert.equal(boundaryOn?.presence, "onstage");
  assert.equal(boundaryOn?.onstageMuted, false);
});

test("CU-PROTO-13: Active-first retention preserves durable relationship_boundary after 12+ consecutive agenda updates", () => {
  let notes = [
    encodeProtoEntryIntoRelationNote({
      id: "CU_10_BOUNDARY",
      subject: "核心合伙人",
      presence: "onstage",
      remoteChannelLive: false,
      entryKind: "relationship_boundary",
      understanding: "涉及大额签字权时坚持双签核验，绝不私自代签",
      evidence: "F10 合伙协议签署",
      evidenceStatus: "grounded_floor",
      evidenceFloors: [10],
      trustTier: "format_and_floor_checked",
      updatedFloor: 10,
      status: "active",
      sourceChannel: "cu_tag",
      onstageMuted: false,
    }),
  ];

  for (let turn = 1; turn <= 14; turn += 1) {
    const floor = 10 + turn;
    const res = parseAndMergeRouteBEntries({
      rawText: `- [角色理解] 临时跟进员｜在场｜议程｜第 ${turn} 轮跟进阶段性物料核对清单｜依据：F${floor} 会议纪要`,
      parsedPayload: null,
      existingNotes: notes,
      floorNow: floor,
    });
    notes = res.updatedRelationNotes;
  }

  const decoded = decodeRelationNotesToProtoEntries(notes, 30);
  const activeBoundary = decoded.find(
    (e) =>
      e.subject === "核心合伙人" &&
      e.entryKind === "relationship_boundary" &&
      e.status === "active"
  );
  assert.ok(
    activeBoundary,
    "Early active durable relationship_boundary must NOT be evicted by 14 superseded agenda records"
  );
  assert.ok(
    decoded.filter((e) => e.status === "superseded").length <= 8,
    "Superseded history should stay bounded (<= 8)"
  );
});

test("CU-PROTO-14: No free-text keyword guessing — missing explicit kind parses as unknown (never relationship_boundary) and yields in quiet scenes", () => {
  assert.equal(inferEntryKind(""), "unknown");
  assert.equal(inferEntryKind("自由文本未标类别"), "unknown");

  const parsed = parseAndMergeRouteBEntries({
    rawText: "- [角色理解] 沈晴｜在场｜她计划今晚争取拍板权｜依据：F96 公开会谈",
    parsedPayload: null,
    existingNotes: [],
    floorNow: 96,
  });
  assert.equal(parsed.entries.length, 1);
  assert.equal(
    parsed.entries[0].entryKind,
    "unknown",
    "Must NOT misclassify free-text containing '拍板' as relationship_boundary"
  );

  // Verify unknown entry yields in quiet climax_blank scene (unlike durable relationship_boundary)
  const tmp = makeTempDir();
  try {
    const replay = runCuProtoOfflineReplay({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-02",
      rootDir: tmp,
    });
    assert.equal(replay.ok, true);
    if (!replay.ok) return;

    const quietComp = compileRouteBExperimentalD0({
      stateAfter: replay.record.stateAfter!,
      entries: parsed.entries,
      effectiveOptions: replay.record.effectiveOptions,
      baseFloor: 96,
      branchLabel: "静场验证 unknown 类别保守退让",
      playerInput: "我安静闭目歇息一会儿。",
      stageModeOverride: "climax_blank",
    });
    assert.equal(quietComp.decisions[0]?.entryKind, "unknown");
    assert.equal(quietComp.decisions[0]?.projected, false);
    assert.equal(quietComp.decisions[0]?.reasonCode, "muted_quiet_scene_agenda_yield");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("CU-PROTO-15: Future-floor contamination hard-blocks prompt diff and runCuProtoSingleLiveSimulation BEFORE any HTTP dispatch (0 fetch calls)", async () => {
  const tmp = makeTempDir();
  try {
    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: "http://127.0.0.1:19999/v1",
          apiKey: "test-secret-blocked",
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

    // 1) Clean case exposes explicit falsePositiveAuditNote
    const cleanDiff = inspectCuProtoPromptDiff({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-02",
      rootDir: tmp,
    });
    assert.equal(cleanDiff.ok, true);
    if (cleanDiff.ok) {
      assert.ok(
        cleanDiff.promptComparison.futureContaminationAudit.falsePositiveAuditNote.includes("F105"),
        "Must preserve explicit falsePositiveAuditNote for conservative F-number scanning"
      );
    }

    // 2) Contaminated wakeReason citing F999 (> baseFloor 96) MUST fail inspectCuProtoPromptDiff
    const badDiff = inspectCuProtoPromptDiff({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-02",
      wakeReasonOverride: "引用尚未发生的 F999 未来剧情结果",
      rootDir: tmp,
    });
    assert.equal(badDiff.ok, false, "Future-floor contamination must fail prompt diff gate");

    // 3) Single live simulation MUST hard-block with 0 HTTP calls
    let fetchCount = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCount += 1;
      throw new Error("Should never dispatch HTTP when future-floor gate fails");
    };
    const simRes = await runCuProtoSingleLiveSimulation({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-02",
      wakeReasonOverride: "引用尚未发生的 F999 未来剧情结果",
      rootDir: tmp,
      fetchImpl: mockFetch,
    });
    assert.equal(simRes.ok, false);
    assert.equal(fetchCount, 0, "Contaminated prompt must NEVER dispatch an HTTP request");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("CU-PROTO-16: Full visible @D0 safety audit catches spoiler/forbidden terms in subject name and fails closed (downstreamUsable=false, unsafe block stripped)", () => {
  const tmp = makeTempDir();
  try {
    const replay = runCuProtoOfflineReplay({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-02",
      rootDir: tmp,
    });
    assert.equal(replay.ok, true);
    if (!replay.ok) return;

    // 1) Forbidden term injected into `subject` name must be blocked at entry audit
    const badSubjectEntry: ProtoCharacterUnderstandingEntry = {
      id: "CU_BAD_SUBJ",
      subject: "八百万暗线联系人",
      presence: "onstage",
      remoteChannelLive: false,
      entryKind: "situational_stance",
      understanding: "基于 F96 公开记录保持克制观察",
      evidence: "F96 公开会谈",
      evidenceStatus: "grounded_floor",
      evidenceFloors: [96],
      trustTier: "format_and_floor_checked",
      updatedFloor: 96,
      status: "active",
      sourceChannel: "cu_tag",
      onstageMuted: false,
    };
    const entryAudit = auditProtoUnderstandingEntry(badSubjectEntry, ["八百万"], 96);
    assert.equal(entryAudit.passedFirewall, false);
    assert.ok(entryAudit.issues.some((i) => i.code === "forbidden_term_leak"));

    // 2) Even if a forbidden term appears in compiled visible @D0 (e.g. via state nonSpoilerGuard),
    // final safety check MUST fail closed (`downstreamUsable=false`, `experimentalBlockBlockedByFinalSafety=true`,
    // and strip the experimental block so unsafe output is never silently usable).
    const safeEntry: ProtoCharacterUnderstandingEntry = {
      id: "CU_SAFE_1",
      subject: "许岚",
      presence: "onstage",
      remoteChannelLive: false,
      entryKind: "relationship_boundary",
      understanding: "只提供公开核验区间，不越权替周叙拍板",
      evidence: "F96 公开会谈",
      evidenceStatus: "grounded_floor",
      evidenceFloors: [96],
      trustTier: "format_and_floor_checked",
      updatedFloor: 96,
      status: "active",
      sourceChannel: "cu_tag",
      onstageMuted: false,
    };
    const poisonedState = structuredClone(replay.record.stateAfter!);
    poisonedState.macro.onstageDirection =
      "套房桌面摊开着标有八百万底价测算的公开传真件，气氛克制。";

    const comp = compileRouteBExperimentalD0({
      stateAfter: poisonedState,
      entries: [safeEntry],
      effectiveOptions: replay.record.effectiveOptions,
      forbiddenOnstageTerms: ["八百万"],
      baseFloor: 96,
      branchLabel: "终检 fail-closed 测试",
      playerInput: "我翻看手里的核对单。",
    });
    assert.equal(comp.experimentalD0SpoilerCheck.passed, false);
    assert.equal(comp.downstreamUsable, false);
    assert.equal(comp.experimentalBlockBlockedByFinalSafety, true);
    assert.equal(comp.experimentalProjectedBlock, "");
    assert.ok(!comp.experimentalD0Text.includes("👥【实验·"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("CU-PROTO-17: Run artifacts isolate inside getEvalLocalDir/cu-proto-runs (never writing to .nde-eval) while keeping legacy .nde-eval records readable", () => {
  const tmp = makeTempDir();
  try {
    // 1) Default path without rootDir must reside under getEvalLocalDir() (outside repo ./.nde-eval)
    const defaultRunsDir = resolve(getCuProtoRunsDir());
    const legacyRepoDir = resolve(process.cwd(), ".nde-eval", "cu-proto-runs");
    assert.notEqual(defaultRunsDir, legacyRepoDir);
    assert.equal(defaultRunsDir, resolve(getEvalLocalDir(), "cu-proto-runs"));

    // 2) With explicit rootDir, new saves go to <rootDir>/.eval-local/cu-proto-runs and NEVER create <rootDir>/.nde-eval
    const replay = runCuProtoOfflineReplay({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-02",
      rootDir: tmp,
    });
    assert.equal(replay.ok, true);
    if (!replay.ok) return;

    const primaryDir = getCuProtoRunsDir(tmp);
    assert.equal(resolve(primaryDir), resolve(tmp, ".eval-local", "cu-proto-runs"));
    assert.ok(existsSync(join(primaryDir, `${replay.record.runId}.json`)));
    assert.equal(
      existsSync(join(tmp, ".nde-eval")),
      false,
      "New cu-proto runs MUST NOT write into project-root .nde-eval/"
    );

    // 3) Existing legacy records under <rootDir>/.nde-eval/cu-proto-runs remain non-destructively readable
    const legacyDir = join(tmp, ".nde-eval", "cu-proto-runs");
    mkdirSync(legacyDir, { recursive: true });
    const legacyId = "CUP_20261220000001_leg1";
    const legacyRecord = { ...structuredClone(replay.record), runId: legacyId, createdAt: "2026-12-20T00:00:01.000Z" };
    writeFileSync(join(legacyDir, `${legacyId}.json`), JSON.stringify(legacyRecord, null, 2), "utf-8");
    writeFileSync(
      join(legacyDir, "index.json"),
      JSON.stringify(
        [
          {
            runId: legacyId,
            createdAt: legacyRecord.createdAt,
            executionMode: legacyRecord.executionMode,
            originAuthenticity: legacyRecord.originAuthenticity,
            outputFormatClassification: legacyRecord.outputFormatSummary.classification,
            sourceKind: legacyRecord.sourceKind,
            sourceId: legacyRecord.sourceId,
            title: legacyRecord.title,
            baseFloor: legacyRecord.baseFloor,
            commitStatus: legacyRecord.commitStatus,
            extractedCount: legacyRecord.extractedEntries.length,
            projectedDefaultCount: 0,
            lifecyclePassed: legacyRecord.lifecycleChecks.filter((c) => c.passed).length,
            lifecycleTotal: legacyRecord.lifecycleChecks.length,
            actualNetworkDispatches: 0,
          },
        ],
        null,
        2
      ),
      "utf-8"
    );

    const listed = listCuProtoRuns(tmp);
    assert.ok(listed.some((e) => e.runId === replay.record.runId), "Primary run must appear in list");
    assert.ok(listed.some((e) => e.runId === legacyId), "Legacy .nde-eval run must remain visible in list");
    const loadedLegacy = loadCuProtoRun(legacyId, tmp);
    assert.equal(loadedLegacy?.runId, legacyId);
    assert.ok(existsSync(join(legacyDir, `${legacyId}.json`)), "Legacy file must NOT be deleted");

    // 4) Saving another run still writes strictly to primaryDir, never mutating legacyDir
    const newId = "CUP_20261220000002_new2";
    saveCuProtoRunRecord({ ...structuredClone(replay.record), runId: newId }, [], tmp);
    assert.ok(existsSync(join(primaryDir, `${newId}.json`)));
    assert.equal(existsSync(join(legacyDir, `${newId}.json`)), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});


