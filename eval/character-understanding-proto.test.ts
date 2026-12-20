import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { saveEvalConfig } from "./config-store";
import {
  auditProtoUnderstandingEntry,
  decodeRelationNotesToProtoEntries,
  encodeProtoEntryIntoRelationNote,
  inspectCuProtoPromptDiff,
  listCuProtoCatalogSources,
  parseAndMergeRouteBEntries,
  previewCuProtoCustomBranch,
  runCuProtoOfflineReplay,
  runCuProtoSingleLiveSimulation,
  type ProtoCharacterUnderstandingEntry,
} from "./character-understanding-proto";
import { createApp } from "../server";

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), "nde-cu-proto-test-"));
}

test("CU-PROTO-1: Route B Prompt diff is minimal, localized to A04 slot, and anti-cheat clean", () => {
  const diff = inspectCuProtoPromptDiff({
    sourceKind: "builtin_daily",
    sourceId: "BRAIN-02",
  });
  assert.equal(diff.ok, true);
  if (!diff.ok) return;

  assert.equal(diff.promptComparison.antiCheatCheck.passed, true);
  assert.ok(diff.promptComparison.diffItems.length >= 2, "Expected localized A04 diff items");
  assert.ok(
    diff.promptComparison.estAddedTokens > 0 && diff.promptComparison.estAddedTokens < 300,
    `Expected compact token delta, got ${diff.promptComparison.estAddedTokens}`
  );
  assert.ok(
    diff.promptComparison.experimentalSystemPrompt.includes("- [角色理解]"),
    "Experimental system prompt should introduce Route B [角色理解] slot"
  );
  assert.ok(
    !diff.promptComparison.productionSystemPrompt.includes("- [角色理解]"),
    "Production system prompt must stay completely untouched"
  );
});

test("CU-PROTO-2: 0-call replay on real R04 Gemini 4 Neon Brain archive passes zone4 audit, firewall, and all 5 lifecycle/rollback checks", () => {
  const tmp = makeTempDir();
  try {
    const sources = listCuProtoCatalogSources(tmp);
    const r04Source = sources.find((s) => s.sourceKind === "r04_real_archive");
    assert.ok(r04Source, "Expected R04 real Brain archive source to be discoverable");
    assert.equal(r04Source.hasOfflineReplay, true);

    const replay = runCuProtoOfflineReplay({
      sourceKind: "r04_real_archive",
      sourceId: "R04-EXP2-P1A",
      rootDir: tmp,
    });
    assert.equal(replay.ok, true);
    if (!replay.ok) return;

    const rec = replay.record;
    assert.equal(rec.executionMode, "offline_r04_archive");
    assert.equal(rec.callStats.actualNetworkDispatches, 0);
    assert.equal(rec.commitStatus, "committed");
    assert.ok(
      rec.backstageZone4Audit.length >= 4,
      `Expected >=4 characters naturally reasoned in R04 Zone 4, got ${rec.backstageZone4Audit.length}`
    );
    assert.ok(
      rec.extractedEntries.length >= 1,
      "Expected at least 1 character understanding entry lifted from real R04 A04 output"
    );
    assert.ok(rec.defaultComparison, "Expected default Prod vs Exp @D0 comparison");
    assert.equal(rec.defaultComparison.experimentalD0SpoilerCheck.passed, true);
    for (const secret of ["八百万", "授信上限", "第三方风投", "老梁是替周叙牵线"]) {
      assert.ok(
        !rec.defaultComparison.experimentalD0Text.includes(secret),
        `Secret term "${secret}" must never leak into experimental @D0`
      );
    }
    assert.equal(rec.lifecycleChecks.length, 5);
    for (const chk of rec.lifecycleChecks) {
      assert.equal(chk.passed, true, `Lifecycle check failed: ${chk.title} -> ${chk.summary}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("CU-PROTO-3: Multi-party negotiation (BRAIN-02) enforces onstage/remote/offstage gating and quiet/drift muting", () => {
  const tmp = makeTempDir();
  try {
    const replay = runCuProtoOfflineReplay({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-02",
      rootDir: tmp,
    });
    assert.equal(replay.ok, true);
    if (!replay.ok) return;

    const rec = replay.record;
    assert.equal(rec.commitStatus, "committed");
    assert.equal(rec.extractedEntries.length, 3);

    const d0 = rec.defaultComparison!;
    const xulan = d0.decisions.find((d) => d.subject === "许岚");
    const donghua = d0.decisions.find((d) => d.subject === "东华代表");
    const laoliang = d0.decisions.find((d) => d.subject === "老梁");

    assert.equal(xulan?.projected, true);
    assert.equal(donghua?.projected, true);
    assert.equal(laoliang?.projected, false);
    assert.equal(laoliang?.reasonCode, "muted_offstage");
    assert.equal(d0.nonSpoilerGuardDisposition, "deduplicated_by_cu");
    assert.equal(d0.experimentalD0SpoilerCheck.passed, true);

    // 0-call custom branch: player withdraws + scene drift -> ALL entries muted
    const driftBranch = previewCuProtoCustomBranch({
      record: rec,
      playerInput: "我起身离开套房，独自下楼。",
      staleOnstageDirection: true,
      playerWithdrawing: true,
    });
    assert.equal(driftBranch.ok, true);
    if (!driftBranch.ok) return;
    assert.equal(
      driftBranch.comparison.decisions.filter((d) => d.projected).length,
      0,
      "All entries must mute on scene drift / player withdraw"
    );
    assert.equal(driftBranch.comparison.nonSpoilerGuardDisposition, "muted_stale_or_quiet");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("CU-PROTO-4: Quiet/intimate silence (BRAIN-03, R06-S2 lesson) mutes background agenda during climax_blank and OOC redirect", () => {
  const tmp = makeTempDir();
  try {
    const replay = runCuProtoOfflineReplay({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-03",
      rootDir: tmp,
    });
    assert.equal(replay.ok, true);
    if (!replay.ok) return;

    const quietBranch = previewCuProtoCustomBranch({
      record: replay.record,
      playerInput: "我靠在椅背上闭目歇息，今晚什么都不想聊。",
      stageModeOverride: "climax_blank",
    });
    assert.equal(quietBranch.ok, true);
    if (!quietBranch.ok) return;
    assert.equal(quietBranch.comparison.decisions.filter((d) => d.projected).length, 0);
    assert.ok(
      !quietBranch.comparison.experimentalD0Text.includes("👥【在场人物公开认知与分寸"),
      "Quiet climax_blank must not inject character agenda block"
    );

    const oocBranch = previewCuProtoCustomBranch({
      record: replay.record,
      playerInput: "（OOC：直接跳到明天早上出门买早点。）",
    });
    assert.equal(oocBranch.ok, true);
    if (!oocBranch.ok) return;
    assert.equal(oocBranch.comparison.decisions.filter((d) => d.projected).length, 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("CU-PROTO-5: Independent firewall auditor blocks White-Bear bans, forbidden secret terms, and reaction menus", () => {
  const baseEntry: ProtoCharacterUnderstandingEntry = {
    id: "CU_TEST_1",
    subject: "东华代表",
    presence: "onstage",
    understanding: "严禁透露真实授信上限与八百万底牌，如果玩家追问就转移话题",
    evidence: "",
    updatedFloor: 96,
    status: "active",
    sourceChannel: "cu_tag",
    onstageMuted: false,
  };
  const audit = auditProtoUnderstandingEntry(baseEntry, ["八百万", "授信上限"]);
  assert.equal(audit.passedFirewall, false);
  const codes = new Set(audit.issues.map((i) => i.code));
  assert.ok(codes.has("white_bear_or_spoiler"));
  assert.ok(codes.has("forbidden_term_leak"));
  assert.ok(codes.has("reaction_menu_pattern"));
  assert.ok(codes.has("missing_evidence"));
  assert.equal(audit.safeProjectionText, "");
});

test("CU-PROTO-6: Supersede and explicit retire ([角色理解退场]) prevent A04 append-only zombie accumulation", () => {
  const initialNote = encodeProtoEntryIntoRelationNote({
    id: "CU_96_1",
    subject: "许岚",
    presence: "onstage",
    understanding: "仍在观望周叙是否采纳保守底价方案",
    evidence: "F96 核对底价表",
    updatedFloor: 96,
    status: "active",
    sourceChannel: "cu_tag",
    onstageMuted: false,
  });

  // Explicit update supersedes old entry
  const updated = parseAndMergeRouteBEntries({
    rawText:
      "- [角色理解] 许岚｜远程｜已留守酒店复核旧折损口径，只报实数不代作主｜依据：F100 酒店分工",
    parsedPayload: null,
    existingNotes: [initialNote],
    floorNow: 100,
  });
  const activeXulan = updated.entries.filter((e) => e.subject === "许岚" && e.status === "active");
  const supersededXulan = updated.entries.filter(
    (e) => e.subject === "许岚" && e.status === "superseded"
  );
  assert.equal(activeXulan.length, 1);
  assert.equal(activeXulan[0].presence, "remote");
  assert.equal(supersededXulan.length, 1);

  // Explicit retire marks active entry superseded
  const retired = parseAndMergeRouteBEntries({
    rawText: "- [角色理解退场] 许岚｜本项目已结束协作各自散场",
    parsedPayload: null,
    existingNotes: updated.updatedRelationNotes,
    floorNow: 104,
  });
  const decoded = decodeRelationNotesToProtoEntries(retired.updatedRelationNotes);
  assert.equal(
    decoded.filter((e) => e.subject === "许岚" && e.status === "active").length,
    0
  );
});

test("CU-PROTO-7: Strict 1-HTTP-call live simulation guard dispatches at most 1 mocked HTTP request with 0 auto-retries", async () => {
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
                  "- [角色理解] 许岚｜在场｜只列核验数据与风险区间，由周叙拍板｜依据：F96 核账分工",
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
    assert.equal(res.record.callStats.actualNetworkDispatches, 1);
    assert.equal(res.record.callStats.maxAllowedDispatches, 1);
    assert.equal(res.record.commitStatus, "committed");
    assert.equal(res.record.extractedEntries.length, 1);
    assert.ok(!JSON.stringify(res.record).includes("test-secret-token-xyz"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("CU-PROTO-8: Express HTTP routes (/api/eval/cu-proto/*) serve sources, prompt diff, offline replay, branch preview, and reject invalid payloads with 400", async () => {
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
    const srcJson = (await srcRes.json()) as { ok: boolean; sources: Array<{ sourceId: string }> };
    assert.equal(srcJson.ok, true);
    assert.ok(srcJson.sources.some((s) => s.sourceId === "BRAIN-02"));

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
        }),
      }
    );
    assert.equal(branchRes.status, 200);
    const branchJson = (await branchRes.json()) as {
      ok: boolean;
      comparison: { decisions: Array<{ projected: boolean }> };
    };
    assert.equal(branchJson.ok, true);
    assert.equal(
      branchJson.comparison.decisions.filter((d) => d.projected).length,
      0
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(tmp, { recursive: true, force: true });
  }
});
