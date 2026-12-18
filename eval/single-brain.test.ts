import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveEvalConfig } from "./config-store.ts";
import {
  deleteImportedSnapshot,
  importSnapshotJson,
  listDailyBrainSources,
  listSingleBrainRuns,
  loadSingleBrainRun,
  previewD0BranchFromMergedState,
  renderSingleBrainReportMarkdown,
  resolveDailyBrainSource,
  runSingleBrainSimulation,
} from "./single-brain.ts";
import { HOLDOUT_BRAIN_CASES } from "./datasets/holdout.ts";
import { createApp } from "../server.ts";
import { buildEvalSnapshotV1 } from "../nde-v5/snapshot-export.ts";
import { createDefaultApiSettings, createDefaultState, evaluateBrainWakeup } from "../nde-v5/state.ts";
import type { HarvestedContext } from "../nde-v5/types.ts";

const VALID_BRAIN_THREE_SECTION = `《幕后编剧手记》
本场在旧屋雾阵中保持克制，先顺着沈舟陪妹妹的温存感走，不施加催命倒计时。

===【导演便签】===
午后雾阵旧屋里，阳光与草药味暂时留住了久违的兄妹日常，让玩家自行决定多留片刻还是察觉微澜。

===【后台底牌与后手】===
①【底色】：慢热岁月感与自由抉择，不催促、不勒索。
④【热账】：眼前旧屋确为雾阵映照的少年记忆，现实中妹妹早已安稳终老；阵外同道半日后才汇合，暂无即时危险。
⑤【休眠闲笔仓】：- 药箱铜扣上的红绳结；- 门框炭笔身高刻痕。

===【当期台前风向与引子】===
当期风向：午后微温的旧院光影里，顺着晒草药的琐碎闲谈慢慢流淌，给玩家充足呼吸空间。
- [SP_HERB · casual] 沈宁把晒干的艾草捆成小束，抬头顺手替沈舟扶正药箱上磨松的铜扣。（适用时机：日常闲谈自然落点）
- [SP_DOOR · brewing] 院门门槛内侧几道褪色的炭笔刻度被日光斜照出来，最上面一道旁歪歪扭扭标着旧年月份。（适用时机：玩家目光扫过院门或回忆旧事时）
`;

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

async function startMockOpenAiServer(
  handler: (req: IncomingMessage, body: string, res: ServerResponse) => void
): Promise<{ baseUrl: string; close: () => Promise<void>; getHitCount: () => number }> {
  let hits = 0;
  const server = createServer((req, res) => {
    hits += 1;
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString("utf-8");
    });
    req.on("end", () => {
      handler(req, body, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    getHitCount: () => hits,
  };
}

function makeSampleSnapshotV1() {
  const st = createDefaultState("snap_demo");
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 4;
  st.macro.backstageVault = "①底色：江湖悬疑。\n④热账：客栈掌柜暗藏半块盐引。";
  const ctx: HarvestedContext = {
    chatId: "snap_demo",
    charName: "沈宁",
    charHash: "snap_hash",
    userName: "沈舟",
    chatBindingKey: st.chatBindingKey,
    totalFloors: 6,
    lastIsUser: false,
    assistantTurnCount: 3,
    isBlankOrMinimalCard: false,
    charCardBio: "旧渡口客栈掌柜，心思细密。",
    activeWorldbookLore: "【渡口旧规】子时后闭门，持铜牌者方可入后院。",
    activeWorldbookKeys: ["渡口旧规"],
    worldbookCatalogText: "",
    worldbookCatalogCount: 1,
    rawWorldbookEntries: [],
    controllerActiveTitles: [],
    mvuSnapshot: "",
    mvuSourceFloor: null,
    recentTurns: [
      {
        floor: 5,
        role: "user",
        proseExcerpt: "我把油纸包推到柜台边，问掌柜今夜还有没有热茶。",
        summary: "",
        rawLength: 24,
        swipeId: 0,
      },
      {
        floor: 6,
        role: "assistant",
        proseExcerpt: "沈宁拎起紫砂壶斟了半盏，目光停在油纸包一角的朱砂印上。",
        summary: "",
        rawLength: 28,
        swipeId: 0,
      },
    ],
    historicalSummaries: [],
    latestAssistantTurn: {
      floor: 6,
      role: "assistant",
      proseExcerpt: "沈宁拎起紫砂壶斟了半盏，目光停在油纸包一角的朱砂印上。",
      summary: "",
      rawLength: 28,
      swipeId: 0,
    },
    latestUserText: "我把油纸包推到柜台边，问掌柜今夜还有没有热茶。",
    recentScanText: "油纸包 朱砂印",
    lastFloor: 6,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };
  const api = createDefaultApiSettings();
  const wakeOpts = {
    isBlankOrMinimalCard: false,
    assistantTurnCount: 3,
    controllerChanged: false,
  };
  const wakeDecision = evaluateBrainWakeup(st, api, 6, true, wakeOpts);
  return buildEvalSnapshotV1({
    state: st,
    apiSettings: api,
    hCtx: ctx,
    wakeupDecision: wakeDecision,
    wakeupOptions: wakeOpts,
    hasNewWorldbookEntries: true,
    title: "测试导入快照 · 旧渡口",
  });
}

test("Single-Brain strict 1-dispatch guard: HTTP 500 with Armor enabled dispatches ONLY 1 network request and preserves failure scene", async () => {
  const tmp = makeTempDir("nde-sb-armor-");
  const mock = await startMockOpenAiServer((_req, _body, res) => {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "gateway rejected tool_choice" } }));
  });
  try {
    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "sk-test-secret-armor-123",
          model: "mock-gemini-brain",
          useArmor: true,
          temperature: 0.7,
          maxTokens: 2048,
        },
      },
      tmp
    );

    const res = await runSingleBrainSimulation({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-01",
      rootDir: tmp,
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;

    assert.equal(
      mock.getHitCount(),
      1,
      "MUST strictly send at most 1 actual network request even when Armor triggers fallback"
    );
    assert.equal(res.record.callStats.actualNetworkDispatches, 1);
    assert.equal(res.record.callStats.blockedAutoRetry, true);
    assert.equal(res.record.commitStatus, "channel_failed");
    assert.equal(res.record.stateAfter, null, "failed call must NOT fabricate merged state");
    assert.equal(res.record.defaultD0Preview, null, "failed call must NOT fabricate @D0");
    assert.match(res.record.errorReason || "", /500|禁止自动降级重试/);
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Single-Brain full production pipeline + zero-call player input @D0 branch preview + dual-mode redacted reports", async () => {
  const tmp = makeTempDir("nde-sb-ok-");
  const mock = await startMockOpenAiServer((_req, _body, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        id: "cmpl-1",
        model: "gemini-2.5-pro-actual",
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: VALID_BRAIN_THREE_SECTION,
              reasoning_content: "幕后思考：保留余温与自由抉择，绝不催促破阵。",
            },
          },
        ],
        usage: { prompt_tokens: 1200, completion_tokens: 340 },
      })
    );
  });
  try {
    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "sk-live-secret-token-xyz",
          model: "gemini-2.5-pro",
          useArmor: false,
          inputUsdPer1M: 1.25,
          outputUsdPer1M: 5.0,
        },
      },
      tmp
    );

    const runRes = await runSingleBrainSimulation({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-01",
      rootDir: tmp,
    });
    assert.equal(runRes.ok, true);
    if (!runRes.ok) return;

    assert.equal(mock.getHitCount(), 1);
    const rec = runRes.record;
    assert.equal(rec.commitStatus, "committed");
    assert.equal(rec.mergeOutcome?.accepted, true);
    assert.equal(rec.callStats.actualModel, "gemini-2.5-pro-actual");
    assert.equal(rec.callStats.promptTokens, 1200);
    assert.equal(rec.callStats.completionTokens, 340);
    assert.ok(rec.rawOutput.thinking.includes("幕后思考"));
    assert.ok(rec.stateAfter, "committed run must store cloned post-merge state");
    assert.ok(rec.defaultD0Preview, "committed run must compile default @D0 preview");
    assert.equal(rec.defaultD0Preview.previewKind, "default_post_merge");
    assert.match(rec.defaultD0Preview.adoptionDisclaimer, /不代表正文模型已实际采用/);

    // Verify history loading is separate and makes 0 network calls
    const list = listSingleBrainRuns(tmp);
    assert.equal(list.length, 1);
    const loaded = loadSingleBrainRun(rec.runId, tmp);
    assert.ok(loaded);
    assert.equal(mock.getHitCount(), 1);

    // Zero-call player input branch preview (normal vs explicit director note vs OOC strong action)
    const stateBeforeBranchJson = JSON.stringify(rec.stateAfter);
    const normalBranch = previewD0BranchFromMergedState(
      rec.stateAfter,
      rec.effectiveOptions,
      "我顺手接过艾草束，问她药箱铜扣是不是松了。"
    );
    assert.equal(normalBranch.previewKind, "player_input_branch");
    assert.equal(normalBranch.hasExplicitDirectorNote, false);
    assert.equal(normalBranch.detectedStrongOocOverride, false);

    const oocNoteBranch = previewD0BranchFromMergedState(
      rec.stateAfter,
      rec.effectiveOptions,
      "我继续喝茶。\n（OOC：本轮请按玩家指令写一段安静回忆，不要推进外部剧情）"
    );
    assert.equal(oocNoteBranch.previewKind, "player_input_branch");
    assert.equal(oocNoteBranch.hasExplicitDirectorNote, true);
    assert.equal(oocNoteBranch.effectivePressure, "subtle");

    const oocPushBranch = previewD0BranchFromMergedState(
      rec.stateAfter,
      rec.effectiveOptions,
      "[直接推进] 我决定立刻起身探查院门外的动静。"
    );
    assert.equal(oocPushBranch.detectedStrongOocOverride, true);

    assert.equal(
      JSON.stringify(rec.stateAfter),
      stateBeforeBranchJson,
      "branch previews must NOT mutate stored post-merge state"
    );
    assert.equal(mock.getHitCount(), 1, "branch previews must trigger 0 network calls");

    // Dual-mode redacted Markdown report
    const compactMd = renderSingleBrainReportMarkdown(rec, {
      privacyMode: "compact_redacted",
      branchPreviews: [oocNoteBranch],
      knownSecrets: ["sk-live-secret-token-xyz"],
    });
    assert.equal(compactMd.includes("sk-live-secret-token-xyz"), false);
    assert.equal(compactMd.includes("精简外发版"), true);
    assert.equal(compactMd.includes("## 附录 B：发送给 Brain 的完整 Prompt"), false);

    const fullMd = renderSingleBrainReportMarkdown(rec, {
      privacyMode: "full_story",
      branchPreviews: [oocNoteBranch],
      knownSecrets: ["sk-live-secret-token-xyz"],
    });
    assert.equal(fullMd.includes("sk-live-secret-token-xyz"), false);
    assert.equal(fullMd.includes("完整剧情版"), true);
    assert.equal(fullMd.includes("## 附录 B：发送给 Brain 的完整 Prompt"), true);
    assert.equal(fullMd.includes("幕后思考"), true);
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Single-Brain validation failure preserves failure scene and never fakes merged state", async () => {
  const tmp = makeTempDir("nde-sb-trunc-");
  const mock = await startMockOpenAiServer((_req, _body, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        model: "mock-model",
        choices: [
          {
            index: 0,
            finish_reason: "length",
            message: {
              role: "assistant",
              content: "===【导演便签】===\n半截被截断的输出，缺少后两段",
            },
          },
        ],
      })
    );
  });
  try {
    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "sk-test-trunc",
          model: "mock-model",
          useArmor: false,
        },
      },
      tmp
    );
    const res = await runSingleBrainSimulation({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-01",
      rootDir: tmp,
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.record.commitStatus, "validation_failed");
    assert.equal(res.record.stateAfter, null);
    assert.equal(res.record.defaultD0Preview, null);
    assert.equal(res.record.callStats.finishReason, "length");
    assert.ok(res.record.rawOutput.rawText.includes("半截被截断的输出"));
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Holdout strict isolation from daily single-brain catalog & local snapshot import/delete", () => {
  const tmp = makeTempDir("nde-sb-holdout-");
  try {
    const daily = listDailyBrainSources(tmp);
    assert.ok(daily.length >= 6);
    for (const h of HOLDOUT_BRAIN_CASES) {
      assert.equal(
        daily.some((item) => item.sourceId === h.id),
        false,
        `Holdout case ${h.id} must NEVER appear in daily single-brain catalog`
      );
      const resolved = resolveDailyBrainSource("builtin_daily", h.id, tmp);
      assert.equal(resolved.ok, false, `Holdout case ${h.id} must be rejected by daily resolver`);
    }

    const snap = makeSampleSnapshotV1();
    const imp = importSnapshotJson(snap, tmp);
    assert.equal(imp.ok, true);
    if (!imp.ok) return;

    const afterImport = listDailyBrainSources(tmp);
    assert.equal(afterImport[0]?.sourceKind, "imported_snapshot");
    assert.equal(afterImport[0]?.sourceId, snap.snapshotId);

    const deleted = deleteImportedSnapshot(snap.snapshotId, tmp);
    assert.equal(deleted, true);
    assert.equal(
      listDailyBrainSources(tmp).some((s) => s.sourceId === snap.snapshotId),
      false
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Express API end-to-end: snapshot import -> single-brain run (1 hit) -> history read (0 hits) -> preview-d0 (0 hits) -> report", async () => {
  const tmp = makeTempDir("nde-sb-api-");
  const mock = await startMockOpenAiServer((_req, _body, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        model: "mock-gemini-live",
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content: VALID_BRAIN_THREE_SECTION },
          },
        ],
        usage: { prompt_tokens: 900, completion_tokens: 280 },
      })
    );
  });
  const app = await createApp({ rootDir: tmp, disableVite: true });
  const srv = createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const addr = srv.address();
  assert.ok(addr && typeof addr === "object");
  const apiBase = `http://127.0.0.1:${addr.port}`;

  try {
    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "sk-api-e2e-secret",
          model: "mock-gemini-live",
          useArmor: false,
        },
      },
      tmp
    );

    const snap = makeSampleSnapshotV1();
    const impRes = await fetch(`${apiBase}/api/eval/snapshots/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snapshot: snap }),
    });
    assert.equal(impRes.status, 200);

    const srcRes = await fetch(`${apiBase}/api/eval/single-brain/sources`);
    const srcJson = (await srcRes.json()) as {
      ok: boolean;
      sources: Array<{ sourceKind: string; sourceId: string }>;
    };
    assert.equal(srcJson.ok, true);
    assert.equal(srcJson.sources[0]?.sourceId, snap.snapshotId);

    const runRes = await fetch(`${apiBase}/api/eval/single-brain/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceKind: "imported_snapshot",
        sourceId: snap.snapshotId,
      }),
    });
    const runJson = (await runRes.json()) as {
      ok: boolean;
      record: { runId: string; commitStatus: string };
    };
    assert.equal(runRes.status, 200);
    assert.equal(runJson.ok, true);
    assert.equal(runJson.record.commitStatus, "committed");
    assert.equal(mock.getHitCount(), 1);

    // Load history -> 0 additional hits
    const histRes = await fetch(`${apiBase}/api/eval/single-brain/runs/${runJson.record.runId}`);
    assert.equal(histRes.status, 200);
    assert.equal(mock.getHitCount(), 1);

    // Zero-call D0 branch preview -> 0 additional hits
    const brRes = await fetch(
      `${apiBase}/api/eval/single-brain/runs/${runJson.record.runId}/preview-d0`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playerInput: "（OOC：先安静喝茶，暂缓所有剧情推进）",
        }),
      }
    );
    const brJson = (await brRes.json()) as {
      ok: boolean;
      preview: { hasExplicitDirectorNote: boolean; previewKind: string };
    };
    assert.equal(brRes.status, 200);
    assert.equal(brJson.preview.hasExplicitDirectorNote, true);
    assert.equal(brJson.preview.previewKind, "player_input_branch");
    assert.equal(mock.getHitCount(), 1);

    // Report export (compact & full)
    const rptRes = await fetch(
      `${apiBase}/api/eval/single-brain/runs/${runJson.record.runId}/report`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          privacyMode: "compact_redacted",
          branchPreviews: [brJson.preview],
        }),
      }
    );
    const rptJson = (await rptRes.json()) as { ok: boolean; markdown: string };
    assert.equal(rptRes.status, 200);
    assert.equal(rptJson.markdown.includes("sk-api-e2e-secret"), false);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
