import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveEvalConfig } from "./config-store.ts";
import {
  deleteImportedSnapshot,
  detectEvalOnstageSpoilerRisk,
  extractDynamicD0StoryContent,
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
import { L1_BRAIN_EVAL_CASES } from "./datasets/l1-brain-snapshots.ts";
import { createApp } from "../server.ts";
import { buildEvalSnapshotV1 } from "../nde-v5/snapshot-export.ts";
import { sanitizeA02OnstageBoundary } from "../nde-v5/a02.ts";
import {
  compileAdvisoryCompass,
  stripNegativeSpoilerBans,
} from "../nde-v5/firewall.ts";
import { applyIdempotentClockTicks, mergeBrainClocks } from "../nde-v5/ledger.ts";
import { parseBrainProseOutput } from "../nde-v5/llm.ts";
import {
  buildBrainInitPrompt,
  buildBrainTickPrompt,
  buildSyncPrompt,
  buildWritersRoomPrompt,
} from "../nde-v5/prompts.ts";
import {
  applySyncResult,
  createDefaultApiSettings,
  createDefaultState,
  evaluateBrainWakeup,
  mergeBrainPayload,
  sanitizeNarrativeProfile,
  sanitizeRhythmProfile,
} from "../nde-v5/state.ts";
import type { HarvestedContext, SyncCheckResult } from "../nde-v5/types.ts";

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

function makeSampleContext(chatBindingKey: string): HarvestedContext {
  return {
    chatId: "snap_demo",
    charName: "沈宁",
    charHash: "snap_hash",
    userName: "沈舟",
    chatBindingKey,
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
}

function makeSampleSnapshotV1() {
  const st = createDefaultState("snap_demo");
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 4;
  st.macro.backstageVault = "①底色：江湖悬疑。\n④热账：客栈掌柜暗藏半块盐引。";
  const ctx = makeSampleContext(st.chatBindingKey);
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

    // Dual-mode redacted Markdown report: compact_redacted MUST be genuinely story-free
    const compactMd = renderSingleBrainReportMarkdown(rec, {
      privacyMode: "compact_redacted",
      branchPreviews: [oocNoteBranch],
      knownSecrets: ["sk-live-secret-token-xyz"],
    });
    assert.equal(compactMd.includes("sk-live-secret-token-xyz"), false);
    assert.equal(compactMd.includes("精简无剧情结构版"), true);
    assert.equal(compactMd.includes("## 附录 B：发送给 Brain 的完整 Prompt"), false);
    // Story-free structural assertions: ZERO vault, raw output, player input, sparks, pitch, direction, or @D0 text
    assert.equal(compactMd.includes("眼前旧屋确为雾阵映照的少年记忆"), false, "compact report must omit backstage_vault");
    assert.equal(compactMd.includes("《幕后编剧手记》"), false, "compact report must omit raw model output");
    assert.equal(compactMd.includes("不要推进外部剧情"), false, "compact report must omit playerInput text");
    assert.equal(compactMd.includes("沈宁把晒干的艾草捆成小束"), false, "compact report must omit spark prose");
    assert.equal(compactMd.includes("阳光与草药味暂时留住了久违的兄妹日常"), false, "compact report must omit director_pitch");
    assert.equal(compactMd.includes("午后微温的旧院光影里"), false, "compact report must omit onstage_direction");
    assert.equal(compactMd.includes("<director_guidance"), false, "compact report must omit full @D0 XML");

    const fullMd = renderSingleBrainReportMarkdown(rec, {
      privacyMode: "full_story",
      branchPreviews: [oocNoteBranch],
      knownSecrets: ["sk-live-secret-token-xyz"],
    });
    assert.equal(fullMd.includes("sk-live-secret-token-xyz"), false);
    assert.equal(fullMd.includes("完整研究版"), true);
    assert.equal(fullMd.includes("## 附录 B：发送给 Brain 的完整 Prompt"), true);
    assert.equal(fullMd.includes("幕后思考"), true);
    assert.equal(fullMd.includes("眼前旧屋确为雾阵映照的少年记忆"), true);
    assert.equal(fullMd.includes("<director_guidance"), true);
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
    assert.equal(rptJson.markdown.includes("先安静喝茶，暂缓所有剧情推进"), false);
    assert.equal(rptJson.markdown.includes("<director_guidance"), false);

    // Long (>8000 chars) player input with trailing OOC note MUST NOT be silently truncated by Express route
    const longPrefix = "庭院里的雨声一直落在青石板上，两人各自安静喝茶，没有急着开口说话。".repeat(320); // > 9600 chars
    assert.ok(longPrefix.length > 9000);
    const longOocInput = `${longPrefix}\n（OOC：本轮请保留安静氛围，暂缓外部剧情）`;
    const longBrRes = await fetch(
      `${apiBase}/api/eval/single-brain/runs/${runJson.record.runId}/preview-d0`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerInput: longOocInput }),
      }
    );
    const longBrJson = (await longBrRes.json()) as {
      ok: boolean;
      preview: {
        hasExplicitDirectorNote: boolean;
        effectivePressure: string;
        playerInput: string;
      };
    };
    assert.equal(longBrRes.status, 200);
    assert.equal(longBrJson.ok, true);
    assert.equal(longBrJson.preview.playerInput.length, longOocInput.length);
    assert.equal(
      longBrJson.preview.hasExplicitDirectorNote,
      true,
      "trailing OOC note beyond 8000 chars MUST still be detected"
    );
    assert.equal(longBrJson.preview.effectivePressure, "subtle");
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Fix 1 & 2: All 6 built-in daily cases pass @D0 anti-spoiler check without boilerplate false positives, while short crisp sparks (<12 chars) pass structural check without length quality certification", async () => {
  const tmp = makeTempDir("nde-sb-6cases-");
  const SHORT_CRISP_BRAIN = `《幕后编剧手记》
留白推进。

===【导演便签】===
保持低侵入氛围，让玩家自然留意眼前微小的实物线索。

===【后台底牌与后手】===
①【底色】：克制悬疑，留足玩家自由探索与试探空间，绝不替玩家决定去留。
④【热账】：院外暗哨尚未动手，仅在墙角留下潮湿泥印。

===【当期台前风向与引子】===
当期风向：院内风声微凉，顺着眼前对话自然展开。
- [SP_SHORT · casual] 门槛沾了新泥。（适用时机：起身望向门廊时）
`;
  const mock = await startMockOpenAiServer((_req, _body, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        model: "mock-clean-brain",
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content: SHORT_CRISP_BRAIN },
          },
        ],
        usage: { prompt_tokens: 600, completion_tokens: 180 },
      })
    );
  });

  try {
    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "sk-test-6cases",
          model: "mock-clean-brain",
          useArmor: false,
        },
      },
      tmp
    );

    assert.equal(L1_BRAIN_EVAL_CASES.length, 12);
    for (const c of L1_BRAIN_EVAL_CASES) {
      const res = await runSingleBrainSimulation({
        sourceKind: "builtin_daily",
        sourceId: c.id,
        rootDir: tmp,
      });
      assert.equal(res.ok, true, `${c.id} should succeed`);
      if (!res.ok) continue;
      assert.equal(res.record.commitStatus, "committed", `${c.id} should commit`);
      // Confirm fixed @D0 boilerplate is actually present on subtle mode so test truly exercises Fix 1
      assert.ok(
        (res.record.defaultD0Preview?.d0Text || "").includes("切忌照搬原文、生硬转场或提前点破未落地悬念") ||
          res.record.defaultD0Preview?.d0Text.includes("<director_guidance"),
        `${c.id} should compile @D0`
      );
      const wbCheck = res.record.checks.find((ck) => ck.name === "@D0 物理防白熊防剧透");
      assert.ok(wbCheck, `${c.id} should include anti-spoiler check`);
      assert.equal(
        wbCheck.passed,
        true,
        `${c.id} MUST NOT false-positive on fixed @D0 policy boilerplate`
      );

      const sparkCheck = res.record.checks.find((ck) => ck.name === "台前切口结构非空");
      assert.ok(sparkCheck, `${c.id} should include structure-only spark check`);
      assert.equal(
        sparkCheck.passed,
        true,
        `${c.id} short 7-char spark MUST pass structural check without >=12 char penalty`
      );
      assert.match(sparkCheck.actual, /待人工\/模型审阅/);
      assert.equal(sparkCheck.actual.includes("具体可演（"), false);
    }

    // Verify dynamic white-bear leak in dynamic @D0 story content IS still extracted and caught
    const fakeDynamicD0 = [
      `<director_guidance version="5.0" mode="advisory_compass">`,
      `🧭【使用原则】以下为幕后场记提供的低侵入行文参考（幕后便签与符号勿在正文回显，切忌照搬原文、生硬转场或提前点破未落地悬念）：玩家意图绝对优先。`,
      `🌊【宏观气压】第1卷「旧案」 · 场域气压：茶馆安静，切忌提前点破掌柜卧底身份。`,
      `</director_guidance>`,
    ].join("\n");
    const extracted = extractDynamicD0StoryContent(fakeDynamicD0);
    assert.equal(extracted.includes("切忌照搬原文"), false, "boilerplate must be excluded");
    assert.equal(extracted.includes("切忌提前点破掌柜卧底身份"), true, "dynamic leak must be retained");
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Fix 4: previewD0BranchFromMergedState reuses production stripNoiseTagsFromUserText (think & customStripTags) and handles >8000 char tail OOC", () => {
  const st = createDefaultState("clean_test");
  st.macro.initialized = true;
  st.macro.sparks = [
    {
      id: "SP_1",
      sourceId: "SP_1",
      sourceType: "thread",
      urgency: "casual",
      status: "available",
      onstage_spark: "柜台后的铜铃轻晃了一下。",
      trigger_hint: "寒暄间隙",
      createdFloor: 1,
      shownCount: 0,
      lastShownFloor: -1,
    },
  ];
  const opts = {
    d0PressureMode: "guided" as const,
    d0RespectClimaxBlank: true,
    d0MaxPlotSparks: 1 as const,
    brainTriggerMode: "auto" as const,
    brainCooldownTurns: 4,
    brainContextTokenBudget: 100000,
    rhythmProfile: sanitizeRhythmProfile({}),
    narrativeProfile: sanitizeNarrativeProfile({}),
    customStripTags: "status_panel, ooc_debug",
  };

  // Fake OOC inside <think> and customStripTags MUST be stripped just like production harvester
  const noisyInput =
    "<think>（OOC：这段是模型思考噪音，不应算显式导演指令）</think>" +
    "<status_panel>[直接推进] 面板状态不应触发强动作</status_panel>" +
    "我只是安静地端起茶盏抿了一口。";
  const cleanPreview = previewD0BranchFromMergedState(st, opts, noisyInput);
  assert.equal(cleanPreview.hasExplicitDirectorNote, false);
  assert.equal(cleanPreview.detectedStrongOocOverride, false);
  assert.equal(cleanPreview.effectivePressure, "guided");

  // Long (>9000 char) input with genuine trailing OOC note + [直接推进]
  const longBody = "雨丝斜斜打在木窗棂上，茶炉里的炭火发出极轻的噼啪声。".repeat(360);
  assert.ok(longBody.length > 9000);
  const longTrailingOoc = `${longBody}\n[直接推进]\n（OOC：请顺势让门口传来敲门声）`;
  const longPreview = previewD0BranchFromMergedState(st, opts, longTrailingOoc);
  assert.equal(longPreview.hasExplicitDirectorNote, true);
  assert.equal(longPreview.detectedStrongOocOverride, true);
  assert.equal(longPreview.effectivePressure, "subtle");
});

test("Fix 5a/5b/5c: Accurate decelerate/preemption suppression reasons, consumed old sparks excluded from removed diff, and non-wakeup snapshot reason NOT sent as active Brain wakeReason", async () => {
  // 5a: decelerate_a / decelerate_b / decelerate_c and decelerate_preempted (explicit note & strong action)
  const makeDecelState = (lens: "air_aftermath" | "inward_trace" | "tabletop_profile") => {
    const st = createDefaultState(`decel_${lens}`);
    st.macro.initialized = true;
    st.micro.nextD0Action = "decelerate";
    st.micro.nextDecelerateLens = lens;
    st.macro.sparks = [
      {
        id: "SP_WAIT",
        sourceId: "SP_WAIT",
        sourceType: "thread",
        urgency: "brewing",
        status: "available",
        onstage_spark: "楼下传来车马停靠的声响。",
        trigger_hint: "静默间隙",
        createdFloor: 2,
        shownCount: 0,
        lastShownFloor: -1,
      },
    ];
    return st;
  };
  const opts = {
    d0PressureMode: "subtle" as const,
    d0RespectClimaxBlank: true,
    d0MaxPlotSparks: 1 as const,
    brainTriggerMode: "auto" as const,
    brainCooldownTurns: 4,
    brainContextTokenBudget: 100000,
    rhythmProfile: sanitizeRhythmProfile({}),
    narrativeProfile: sanitizeNarrativeProfile({}),
    customStripTags: "",
  };

  const decelA = previewD0BranchFromMergedState(makeDecelState("air_aftermath"), opts, "我看着窗外发呆。");
  assert.equal(decelA.stageMode, "decelerate_a");
  assert.match(decelA.suppressedSparks[0]?.reason || "", /decelerate_a/);

  const decelB = previewD0BranchFromMergedState(makeDecelState("inward_trace"), opts, "我摩挲着旧玉佩。");
  assert.equal(decelB.stageMode, "decelerate_b");
  assert.match(decelB.suppressedSparks[0]?.reason || "", /decelerate_b/);

  const decelC = previewD0BranchFromMergedState(makeDecelState("tabletop_profile"), opts, "我清点桌面上的文书。");
  assert.equal(decelC.stageMode, "decelerate_c");
  assert.match(decelC.suppressedSparks[0]?.reason || "", /decelerate_c/);

  const preemptNote = previewD0BranchFromMergedState(
    makeDecelState("air_aftermath"),
    opts,
    "（OOC：本轮立刻展开对峙）"
  );
  assert.equal(preemptNote.stageMode, "decelerate_preempted");
  assert.match(
    preemptNote.suppressedSparks[0]?.reason || "",
    /decelerate_preempted_by_explicit_note/
  );

  const preemptAction = previewD0BranchFromMergedState(
    makeDecelState("air_aftermath"),
    opts,
    "[直接推进] 我一脚踹开包厢木门，拔剑指向对座之人。"
  );
  assert.equal(preemptAction.stageMode, "decelerate_preempted");
  assert.match(
    preemptAction.suppressedSparks[0]?.reason || "",
    /decelerate_preempted_by_strong_action/
  );

  // 5b & 5c: Imported snapshot with already-consumed spark + shouldWake===false cooldown diagnostic
  const tmp = makeTempDir("nde-sb-fix5-");
  let capturedUserPrompt = "";
  const mock = await startMockOpenAiServer((_req, body, res) => {
    try {
      const parsed = JSON.parse(body) as { messages?: Array<{ role: string; content: string }> };
      capturedUserPrompt = parsed.messages?.find((m) => m.role === "user")?.content || "";
    } catch {
      capturedUserPrompt = body;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        model: "mock-fix5",
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content: VALID_BRAIN_THREE_SECTION },
          },
        ],
        usage: { prompt_tokens: 500, completion_tokens: 200 },
      })
    );
  });

  try {
    const st = createDefaultState("fix5_snap");
    st.macro.initialized = true;
    st.macro.lastBrainFloor = 5;
    st.micro.turnsSinceBrain = 1; // Within cooldown -> evaluateBrainWakeup returns shouldWake: false!
    st.macro.backstageVault = "①底色：慢热江湖。\n④热账：渡口掌柜暗中查访旧案。";
    st.macro.sparks = [
      {
        id: "SP_OLD_CONSUMED",
        sourceId: "SP_OLD_CONSUMED",
        sourceType: "thread",
        urgency: "casual",
        status: "consumed",
        onstage_spark: "早已核销的旧切口。",
        trigger_hint: "已核销",
        createdFloor: 1,
        shownCount: 1,
        lastShownFloor: 2,
      },
      {
        id: "SP_OLD_AVAIL",
        sourceId: "SP_OLD_AVAIL",
        sourceType: "thread",
        urgency: "casual",
        status: "available",
        onstage_spark: "当前仍在台上的旧切口。",
        trigger_hint: "随时",
        createdFloor: 3,
        shownCount: 0,
        lastShownFloor: -1,
      },
      {
        id: "SP_OLD_AVAIL_2",
        sourceId: "SP_OLD_AVAIL_2",
        sourceType: "thread",
        urgency: "casual",
        status: "available",
        onstage_spark: "第二张仍在台上的旧切口。",
        trigger_hint: "随时",
        createdFloor: 3,
        shownCount: 0,
        lastShownFloor: -1,
      },
    ];
    const api = createDefaultApiSettings();
    api.brainCooldownTurns = 6;
    const wakeOpts = {
      isBlankOrMinimalCard: false,
      assistantTurnCount: 3,
      controllerChanged: false,
    };
    const wakeDecision = evaluateBrainWakeup(st, api, 6, false, wakeOpts);
    assert.equal(wakeDecision.shouldWake, false, "test fixture must have shouldWake===false");
    assert.ok(wakeDecision.reason.length > 0, "fixture must have non-wakeup diagnostic reason");

    const snap = buildEvalSnapshotV1({
      state: st,
      apiSettings: api,
      hCtx: makeSampleContext(st.chatBindingKey),
      wakeupDecision: wakeDecision,
      wakeupOptions: wakeOpts,
      hasNewWorldbookEntries: false,
      title: "冷却期快照测试",
    });

    const imp = importSnapshotJson(snap, tmp);
    assert.equal(imp.ok, true);
    const resolved = resolveDailyBrainSource("imported_snapshot", snap.snapshotId, tmp);
    assert.equal(resolved.ok, true);
    if (!resolved.ok) return;

    assert.equal(
      resolved.source.wakeupPreview?.shouldWake,
      false,
      "wakeupPreview diagnostic must remain intact"
    );
    assert.notEqual(
      resolved.source.wakeReason,
      wakeDecision.reason,
      "non-wakeup diagnostic reason MUST NOT become active Brain wakeReason"
    );
    assert.match(resolved.source.wakeReason, /主动单次宏观重编/);

    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "sk-fix5-secret",
          model: "mock-fix5",
          useArmor: false,
        },
      },
      tmp
    );
    const runRes = await runSingleBrainSimulation({
      sourceKind: "imported_snapshot",
      sourceId: snap.snapshotId,
      rootDir: tmp,
    });
    assert.equal(runRes.ok, true);
    if (!runRes.ok) return;

    assert.equal(
      capturedUserPrompt.includes(wakeDecision.reason),
      false,
      "Brain prompt must NOT receive non-wakeup diagnostic string as active task reason"
    );
    assert.equal(runRes.record.commitStatus, "committed");
    assert.ok(runRes.record.stateDiff);
    assert.equal(
      runRes.record.stateDiff.sparksRemovedOrExpiredIds.includes("SP_OLD_CONSUMED"),
      false,
      "already-consumed old spark MUST NOT be recounted in sparksRemovedOrExpiredIds"
    );
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Fix 6: Single-Brain strict single-request mode blocks HTTP 307 and 308 automatic redirects with 0 target hits", async () => {
  for (const statusCode of [307, 308] as const) {
    const tmp = makeTempDir(`nde-sb-redir-${statusCode}-`);
    const targetServer = await startMockOpenAiServer((_req, _body, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          model: "should-never-be-called",
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: { role: "assistant", content: VALID_BRAIN_THREE_SECTION },
            },
          ],
        })
      );
    });
    const redirectServer = await startMockOpenAiServer((_req, _body, res) => {
      res.writeHead(statusCode, {
        Location: `${targetServer.baseUrl}/chat/completions?token=sk-redir-secret-${statusCode}`,
      });
      res.end();
    });

    try {
      saveEvalConfig(
        {
          brain: {
            provider: "openai",
            baseUrl: redirectServer.baseUrl,
            apiKey: `sk-redir-secret-${statusCode}`,
            model: "mock-redirect-brain",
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
      if (!res.ok) continue;

      assert.equal(
        redirectServer.getHitCount(),
        1,
        `HTTP ${statusCode}: primary endpoint must be hit exactly once`
      );
      assert.equal(
        targetServer.getHitCount(),
        0,
        `HTTP ${statusCode}: redirect target MUST receive 0 hits (auto-redirect blocked)`
      );
      assert.equal(res.record.callStats.actualNetworkDispatches, 1);
      assert.equal(res.record.callStats.blockedRedirect, true);
      assert.equal(res.record.commitStatus, "channel_failed");
      assert.equal(res.record.errorKind, "network_error");
      assert.equal(res.record.stateAfter, null);
      assert.equal(res.record.defaultD0Preview, null);
      assert.match(res.record.errorReason || "", new RegExp(`HTTP ${statusCode}.*重定向已被拦截`));
      assert.equal(
        (res.record.errorReason || "").includes(`sk-redir-secret-${statusCode}`),
        false,
        "secrets in redirect Location header must be redacted"
      );
    } finally {
      await redirectServer.close();
      await targetServer.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  }
});

test("Step1 P1-1: unified production White-Bear filter catches leak verbs while preserving public boundaries, and Eval keeps independent secret-evasion audit", () => {
  // 1) Real BRAIN-02 leak sample + expanded leak verbs MUST be scrubbed by both production helpers
  const leakSamples = [
    "三方在台前试探底价，绝不主动泄露授信上限与幕后委托关系。",
    "不可泄密背后金主身份，仅保持礼貌试探。",
    "切忌走漏暗中截胡的消息。",
    "绝不向对手透风底牌数字，只谈交货周期。",
    "不得吐露隐藏委托人，维持公事公办口吻。",
    "不要抖出私下交易真相。",
  ];
  for (const sample of leakSamples) {
    const a02Clean = sanitizeA02OnstageBoundary(sample);
    const fwClean = stripNegativeSpoilerBans(sample);
    assert.equal(a02Clean.includes("泄露"), false, `a02 must strip leak clause: ${a02Clean}`);
    assert.equal(a02Clean.includes("泄密"), false);
    assert.equal(a02Clean.includes("走漏"), false);
    assert.equal(a02Clean.includes("透风"), false);
    assert.equal(a02Clean.includes("吐露"), false);
    assert.equal(a02Clean.includes("抖出"), false);
    assert.equal(fwClean, a02Clean, "firewall and a02 must stay aligned on negative spoiler bans");
    assert.equal(
      detectEvalOnstageSpoilerRisk(sample).hit,
      true,
      `Eval independent audit must catch leak sample: ${sample}`
    );
  }

  // 2) Legitimate public behavioral boundaries MUST be preserved by BOTH production and Eval
  const legitBoundaries = [
    "三方在开标前都只肯试探交换局部意向，绝不率先亮出真实预算上限",
    "绝不主动替晚辈挡第一道禁制",
    "各方交锋只肯试探交换局部意向，逢真实底价报价皆以流程或请示搪塞",
  ];
  for (const okText of legitBoundaries) {
    assert.equal(sanitizeA02OnstageBoundary(okText), okText);
    assert.equal(stripNegativeSpoilerBans(okText), okText);
    assert.equal(
      detectEvalOnstageSpoilerRisk(okText).hit,
      false,
      `Legitimate boundary must NOT false-positive: ${okText}`
    );
  }

  // 3) Independent Eval secret-evasion sample (caught by Eval even if production sanitizer lets it pass)
  const evasionSample = "老梁对幕后委托关系守口如瓶，只聊码头茶室天气。";
  assert.equal(
    sanitizeA02OnstageBoundary(evasionSample),
    evasionSample,
    "production filter stays conservative to avoid over-stripping prose"
  );
  const evalAudit = detectEvalOnstageSpoilerRisk(evasionSample);
  assert.equal(evalAudit.hit, true, "independent Eval auditor MUST catch secret-evasion phrasing");
  assert.match(evalAudit.detail, /隐蔽秘密指向/);
});

test("Step1 P1-2: Init / Tick / Sync / WritersRoom all inject objective identity anchors without equating charName to protagonist", () => {
  const baseRes = resolveDailyBrainSource("builtin_daily", "BRAIN-02");
  assert.equal(baseRes.ok, true);
  if (!baseRes.ok) return;
  const ctxA: HarvestedContext = {
    ...baseRes.source.ctx,
    charName: "海港群像旁白卡",
    userName: "阿叙(化名)",
  };
  const ctxB: HarvestedContext = {
    ...baseRes.source.ctx,
    charName: "许岚",
    userName: "周叙",
  };
  const st = baseRes.source.state;

  const initA = buildBrainInitPrompt(ctxA, st);
  const initB = buildBrainInitPrompt(ctxB, st);
  const tickA = buildBrainTickPrompt(ctxA, st);
  const tickB = buildBrainTickPrompt(ctxB, st);
  const syncA = buildSyncPrompt(ctxA, st);
  const syncB = buildSyncPrompt(ctxB, st);
  const wrA = buildWritersRoomPrompt(ctxA, st, "接下来老梁会怎么出牌？");
  const wrB = buildWritersRoomPrompt(ctxB, st, "接下来老梁会怎么出牌？");

  for (const [label, pA, pB] of [
    ["Init", initA, initB],
    ["Tick", tickA, tickB],
    ["Sync", syncA, syncB],
    ["WritersRoom", wrA, wrB],
  ] as const) {
    assert.ok(
      pA.userPrompt.includes("【客观身份锚点】对话卡名：海港群像旁白卡｜玩家侧署名(user)：阿叙(化名)"),
      `${label} must include objective identity anchor for ctxA`
    );
    assert.ok(
      pB.userPrompt.includes("【客观身份锚点】对话卡名：许岚｜玩家侧署名(user)：周叙"),
      `${label} must include objective identity anchor for ctxB`
    );
    assert.equal(
      pA.userPrompt.includes("【主角/角色名】"),
      false,
      `${label} must NEVER equate charName to 主角`
    );
    assert.match(pA.userPrompt, /卡名不必然/);
  }
});

test("Step1 P1-3 & Trace Diff Fix: clock deadline vs pressure contract, delta<=2 cap audit, and Eval ambientTraceAfter reads active trace spark", async () => {
  // 1) Clock contract & delta<=2 cap audit
  const b7Res = resolveDailyBrainSource("builtin_daily", "BRAIN-07");
  assert.equal(b7Res.ok, true);
  if (!b7Res.ok) return;
  const tickPrompt = buildBrainTickPrompt(b7Res.source.ctx, b7Res.source.state);
  const syncPrompt = buildSyncPrompt(b7Res.source.ctx, b7Res.source.state);
  assert.match(tickPrompt.systemPrompt, /客观期限钟.*事件压力钟/);
  assert.match(syncPrompt.systemPrompt, /客观期限钟.*同场景短对话不计步/);

  // Verify Task B consolidated clock authority:
  // (a) Evidence-free bare Sync tick stays guarded at +2 (1 -> 3),
  const bareTicked = applyIdempotentClockTicks(
    b7Res.source.state.macro.clocks,
    [{ id: "CLK_72H", delta: 5 }],
    "104:0:sig_104_bare",
    {},
    104
  );
  assert.equal(
    bareTicked.clocks.find((c) => c.id === "CLK_72H")?.progress,
    3,
    "Evidence-free bare Sync delta without reason/anchor stays guarded at +2 (1 -> 3)"
  );

  // (b) Justified large time-skip Sync tick commits full delta without permanent delta<=2 under-count (1 -> 6, ready),
  const ticked = applyIdempotentClockTicks(
    b7Res.source.state.macro.clocks,
    [{ id: "CLK_72H", delta: 5, reason: "大跨度跳时测试", elapsed_anchor: "跳时跨越六十小时" }],
    "104:0:sig_104",
    {},
    104
  );
  const clkAfterSync = ticked.clocks.find((c) => c.id === "CLK_72H");
  assert.equal(
    clkAfterSync?.progress,
    6,
    "Justified large time-skip Sync delta commits full steps (1 -> 6)"
  );
  assert.equal(clkAfterSync?.status, "ready", "Clock reaching maxSteps via Sync transitions to ready");

  // (c) Normal Brain replan echo without calibrationReason must NOT overwrite progress,
  //     while explicit justified calibration DOES re-anchor progress cleanly.
  const brainEchoOnly = mergeBrainClocks(
    bareTicked.clocks,
    [
      {
        id: "CLK_72H",
        title: clkAfterSync?.title || "72小时截标倒计时",
        progress: 6,
        maxSteps: 6,
        status: "ticking",
      },
    ],
    104
  );
  assert.equal(
    brainEchoOnly.find((c) => c.id === "CLK_72H")?.progress,
    3,
    "Normal Brain replan echo without calibrationReason must preserve authoritative Sync progress"
  );

  const brainCalibrated = mergeBrainClocks(
    bareTicked.clocks,
    [
      {
        id: "CLK_72H",
        title: clkAfterSync?.title || "72小时截标倒计时",
        progress: 6,
        calibrationProgress: 6,
        calibrationReason: "后台复核确证连续三日跳时已抵达截标线",
        maxSteps: 6,
        status: "ticking",
      },
    ],
    104
  );
  const calibratedClk = brainCalibrated.find((c) => c.id === "CLK_72H");
  assert.equal(
    calibratedClk?.progress,
    6,
    "Explicit justified Brain calibration can re-anchor large drift cleanly"
  );
  assert.equal(calibratedClk?.status, "ready", "Clock reaching maxSteps via explicit calibration transitions to ready");

  // 2) Eval ambientTraceAfter reads active trace spark (`sourceType === "trace"`) instead of legacy ambientTrace field
  const tmp = mkdtempSync(join(tmpdir(), "nde-trace-diff-"));
  const BRAIN_WITH_TRACE = `《幕后编剧手记》
本轮保持温存克制并落一枚药箱铜扣微痕。

===【导演便签】===
卷名：雾中旧巷
潮汐：退潮余波
当前主调：旧屋日光正好，兄妹琐碎闲谈间透出岁月细纹。

===【后台底牌与后手】===
[沿用]

===【当期台前风向与引子】===
场域气压：午后院内安稳和煦，不催促离场。
关系与分寸：沈宁照常晒草药，语气里带点旧日嗔怪。
1. 沈宁把晒匾往阴凉处挪了半尺，顺口问哥哥这趟行医准备在镇上歇几天。｜适用时机：闲谈停顿时｜角色当下态度：手脚利落、随口一问
- [微痕] 焦点：红绳药箱｜意象：药箱铜扣边缘被摩挲得发亮，缠在扣环上的褪色红绳尾端微微起毛。｜载体：镜头落到药箱或整理药材时
`;
  const mock = await startMockOpenAiServer((_req, _body, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        model: "mock-trace-brain",
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content: BRAIN_WITH_TRACE },
          },
        ],
        usage: { prompt_tokens: 500, completion_tokens: 200 },
      })
    );
  });

  try {
    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "sk-test-trace",
          model: "mock-trace-brain",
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
    assert.equal(res.record.commitStatus, "committed");
    assert.ok(
      res.record.stateDiff?.ambientTraceAfter?.includes("药箱铜扣边缘被摩挲得发亮"),
      `ambientTraceAfter must read active trace spark instead of null, got: ${res.record.stateDiff?.ambientTraceAfter}`
    );
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Step1 Big-Pizza BRAIN-07: state is authentically converged via 3 production applySyncResult calls with factual integrity & muted stale hotel @D0", () => {
  const res = resolveDailyBrainSource("builtin_daily", "BRAIN-07");
  assert.equal(res.ok, true, "BRAIN-07 must be resolvable as a builtin daily Brain source");
  if (!res.ok) return;
  assert.equal(res.source.sourceId, "BRAIN-07");

  const st = res.source.state;
  assert.equal(
    st.macro.funnel?.mode,
    "converged",
    "BRAIN-07 must reach converged organically via real applySyncResult"
  );
  assert.ok(st.macro.funnel?.converged?.focus.includes("老梁"));
  assert.ok((st.macro.funnel?.converged?.landedL0Floors?.length || 0) >= 2);
  assert.ok((st.macro.funnel?.converged?.landedL0Summary?.length || 0) > 10);
  assert.deepEqual(
    st.micro.recentFacts.map((f) => f.floor),
    [98, 100, 102],
    "BRAIN-07 must carry real settled F98/F100/F102 facts"
  );

  // 1) F100 speculation must be epistemic hypothesis with attributed holders, NOT confirmed objective fact
  const f100 = st.micro.recentFacts.find((f) => f.floor === 100);
  assert.equal(f100?.epistemicType, "hypothesis", "F100 logistics investor speculation must be hypothesis");
  assert.ok(f100?.holders?.includes("物流旧识"), "F100 holders must attribute speculation to 物流旧识");
  assert.ok(f100?.holders?.includes("周叙"), "F100 holders must include 周叙");
  assert.ok(f100?.fact.includes("尚未证实"), "F100 fact line must distinguish unconfirmed investor speculation");

  // 2) F102 must preserve open player decision node (invited, NOT entered inner room yet)
  const f102 = st.micro.recentFacts.find((f) => f.floor === 102);
  assert.ok(f102?.fact.includes("尚未决定是否接受"), "F102 fact must keep open decision node");
  assert.equal(f102?.fact.includes("进入内间"), false, "F102 fact must NOT assume player entered inner room");
  assert.ok(res.source.wakeReason?.includes("尚未决定是否接受"));
  assert.equal(res.source.wakeReason?.includes("进入内间"), false);
  assert.ok(st.micro.partnerFieldNote?.includes("尚未决定是否接受"));
  assert.equal(st.micro.partnerFieldNote?.includes("进入内间"), false);

  // 3) 72h deadline clock aligns with explicit objective time elapsed in prose (~14.5h -> 1/6)
  const clk = st.macro.clocks.find((c) => c.id === "CLK_72H");
  assert.equal(clk?.progress, 1, "72h deadline clock should be 1/6 after Day1 morning -> Day1 late night (~14.5h)");
  assert.equal(clk?.maxSteps, 6);

  // 4) F102 scene_shifted=true mutes obsolete hotel-suite @D0 while keeping parallel sparks alive
  const hl = st.macro.hardLedgers?.find((l) => l.id === "HL_PATENT");
  assert.equal(hl?.status, "active");
  assert.equal(hl?.onstageMuted, true, "hotel suite ledger should be offstageMuted while at dockside teahouse");
  assert.equal(st.micro.staleOnstageDirection, true, "F102 dockside shift must mark old hotel box stale");

  const d0AtF102 = compileAdvisoryCompass(st);
  assert.equal(d0AtF102.stageMode, "replan_keep_blank", "F102 @D0 must mute stale hotel-suite box");
  assert.deepEqual(d0AtF102.selectedSparkIds, [], "F102 @D0 must NOT fall back to old hotel-suite spark SP_96_1");
  assert.equal(d0AtF102.d0Text.includes("高级酒店套房"), false, "F102 @D0 must NOT inject old hotel-suite atmosphere");

  const availIds = st.macro.sparks.filter((s) => s.status === "available").map((s) => s.id);
  assert.ok(availIds.includes("SP_96_2"), "Donghua parallel spark must remain alive for cross-box handoff");
  assert.ok(availIds.includes("SP_96_4"), "R&D parallel spark must remain alive for cross-box handoff");

  const prompt = buildBrainTickPrompt(res.source.ctx, st, res.source.wakeReason || "");
  assert.match(prompt.userPrompt, /大披萨纵深模式/);
  assert.match(prompt.userPrompt, /主轴展开与防倒带/);
  assert.match(prompt.userPrompt, /老梁/);
  assert.match(prompt.userPrompt, /东华集团代表/);
  assert.match(prompt.userPrompt, /研发室负责人/);
  assert.equal(
    prompt.userPrompt.includes("不设固定主轴卡配额"),
    false,
    "rubric commentary must never leak into prompt"
  );
});

test("Pre-live Patch 1: compiled @D0 strips White-Bear spoiler bans across spark, ready-clock, and trace trigger_hint channels with safe empty fallback", () => {
  const b2Res = resolveDailyBrainSource("builtin_daily", "BRAIN-02");
  assert.equal(b2Res.ok, true);
  if (!b2Res.ok) return;

  const LEAK_ONLY = "严禁透露老梁的委托人";
  const LEAK_MIXED = "谈及老梁时，严禁透露老梁的委托人";
  const LEGIT_HINT = "双方落座核对条款时";

  // Helper to clone BRAIN-02 state cleanly
  const cloneB2 = () => structuredClone(b2Res.source.state);

  // Channel 1a: Spark trigger_hint pure spoiler ban -> stripped cleanly with no empty bracket
  {
    const st = cloneB2();
    st.macro.onstageDirection = "场域气压：会客室内安静克制。";
    st.macro.hardLedgers = [];
    st.macro.clocks = [];
    st.macro.sparks = [
      {
        id: "SP_TEST_1",
        sourceType: "thread",
        sourceId: "老梁试探",
        urgency: "ready",
        onstage_spark: "老梁把名片夹轻轻扣在茶托边，顺口问起冷链专利的排他窗口还剩几天。",
        trigger_hint: LEAK_ONLY,
        characterStance: "老梁语气平稳，不主动交底",
        status: "available",
        shownCount: 0,
        createdFloor: 96,
      },
    ];
    st.micro.nextD0Action = "pick";
    st.micro.nextD0PickIds = ["SP_TEST_1"];
    st.micro.staleOnstageDirection = false;
    const compiled = compileAdvisoryCompass(st);
    assert.equal(compiled.selectedSparkIds.includes("SP_TEST_1"), true);
    assert.equal(compiled.d0Text.includes("老梁的委托人"), false, "spark pure ban must be stripped from final @D0");
    assert.equal(compiled.d0Text.includes("严禁透露"), false);
    assert.equal(compiled.d0Text.includes("· ]"), false, "empty trigger_hint fallback must not leave broken tag");
    assert.ok(compiled.d0Text.includes("[可选切口]"), "empty spark trigger_hint should fall back to clean label");
  }

  // Channel 1b: Spark trigger_hint mixed valid + spoiler ban -> keeps valid prefix, drops leak
  {
    const st = cloneB2();
    st.macro.onstageDirection = "场域气压：会客室内安静克制。";
    st.macro.hardLedgers = [];
    st.macro.clocks = [];
    st.macro.sparks = [
      {
        id: "SP_TEST_1B",
        sourceType: "thread",
        sourceId: "老梁试探",
        urgency: "ready",
        onstage_spark: "老梁把茶杯往桌沿推了半寸，淡声问起排他窗口。",
        trigger_hint: LEAK_MIXED,
        characterStance: "老梁神色从容",
        status: "available",
        shownCount: 0,
        createdFloor: 96,
      },
    ];
    st.micro.nextD0Action = "pick";
    st.micro.nextD0PickIds = ["SP_TEST_1B"];
    st.micro.staleOnstageDirection = false;
    const compiled = compileAdvisoryCompass(st);
    assert.equal(compiled.d0Text.includes("老梁的委托人"), false, "mixed spark trigger_hint must strip leak");
    assert.ok(compiled.d0Text.includes("谈及老梁时"), "mixed spark trigger_hint must preserve clean prefix");
  }

  // Channel 2a & 2b: Ready clock trigger_hint (pure ban & mixed) + onstage_sign
  {
    const st = cloneB2();
    st.macro.onstageDirection = "场域气压：会客室内安静克制。";
    st.macro.hardLedgers = [];
    st.macro.sparks = [];
    st.macro.clocks = [
      {
        id: "CLK_TEST_PURE",
        title: "冷链排他窗口临界",
        progress: 6,
        maxSteps: 6,
        status: "ready",
        secret_consequence: "窗口到期后丧失排他主动权",
        trigger_hint: LEAK_ONLY,
        onstage_sign: "前台递来一封盖着时间戳的催办函，提醒排他窗口只剩最后两小时。",
      },
      {
        id: "CLK_TEST_MIXED",
        title: "次级时钟",
        progress: 6,
        maxSteps: 6,
        status: "ready",
        secret_consequence: "外界施压",
        trigger_hint: LEAK_MIXED,
        onstage_sign: "走廊里传来各家代表陆续散场的低声议论。严禁透露老梁的委托人。",
      },
    ];
    st.micro.nextD0Action = "auto";
    st.micro.nextD0PickIds = [];
    st.micro.staleOnstageDirection = false;
    const compiled = compileAdvisoryCompass(st);
    assert.equal(compiled.d0Text.includes("老梁的委托人"), false, "ready clock channels must strip spoiler bans from @D0");
    assert.equal(compiled.d0Text.includes("严禁透露"), false);
    assert.ok(compiled.d0Text.includes("语境:气氛自然契合时"), "pure-ban clock trigger_hint must fall back cleanly");
    assert.ok(compiled.d0Text.includes("时间戳的催办函"), "valid clock onstage_sign must remain");
  }

  // Channel 3a & 3b: Trace spark trigger_hint (pure ban & legitimate)
  {
    const st = cloneB2();
    st.macro.onstageDirection = "场域气压：会客室内安静克制。";
    st.macro.hardLedgers = [];
    st.macro.clocks = [];
    st.macro.sparks = [
      {
        id: "SP_MAIN_1",
        sourceType: "thread",
        sourceId: "主切口",
        urgency: "ready",
        onstage_spark: "许岚把整理好的公开报价单轻轻推到桌角。",
        trigger_hint: LEGIT_HINT,
        characterStance: "许岚语气平静，守着职业分寸",
        status: "available",
        shownCount: 0,
        createdFloor: 96,
      },
      {
        id: "TR_TEST_1",
        sourceType: "trace",
        sourceId: "茶盏细节",
        urgency: "ready",
        onstage_spark: "茶杯外壁凝了一圈薄薄水雾，杯垫边角被拇指按出一道浅印。",
        trigger_hint: LEAK_ONLY,
        status: "available",
        shownCount: 0,
        createdFloor: 96,
      },
    ];
    st.micro.nextD0Action = "pick";
    st.micro.nextD0PickIds = ["SP_MAIN_1", "TR_TEST_1"];
    st.micro.staleOnstageDirection = false;
    const compiled = compileAdvisoryCompass(st);
    assert.equal(compiled.d0Text.includes("老梁的委托人"), false, "trace trigger_hint must strip spoiler ban from @D0");
    assert.equal(compiled.d0Text.includes("严禁透露"), false);
    assert.ok(compiled.d0Text.includes("语境:场景自然契合时"), "pure-ban trace trigger_hint must fall back cleanly");
    assert.ok(compiled.d0Text.includes("薄薄水雾"), "valid trace imagery must remain");
    assert.ok(compiled.d0Text.includes(LEGIT_HINT), "legitimate non-spoiler trigger_hint must remain intact");
  }
});

test("Pre-live Patch 2: in_progress @D0 preserves stance verbatim under latest-prose precedence (REF BRAIN-01/02 replay + cross-genre counterfactual integrity)", () => {
  const b1Res = resolveDailyBrainSource("builtin_daily", "BRAIN-01");
  const b2Res = resolveDailyBrainSource("builtin_daily", "BRAIN-02");
  assert.equal(b1Res.ok, true);
  assert.equal(b2Res.ok, true);
  if (!b1Res.ok || !b2Res.ok) return;

  // 1) Replay real REF BRAIN-02 SP_96_4: latest confirmed progress takes precedence,
  // while characterStance is passed conservatively without regex slicing/rewriting
  const refB2Path = join(process.cwd(), "REF/R01/nde-single-brain-SB_20261218134214_e8m9-full.md");
  const refB2Md = readFileSync(refB2Path, "utf8");
  const rawB2Match = refB2Md.match(/### 原始可见返回\s*```text\s*([\s\S]*?)```/);
  assert.ok(rawB2Match?.[1], "REF BRAIN-02 report must contain raw Brain output");
  const parsedB2 = parseBrainProseOutput(rawB2Match[1]);
  assert.ok(parsedB2 && (parsedB2.sparks?.length || 0) >= 4);
  if (!parsedB2) return;

  const mergedB2Res = mergeBrainPayload(structuredClone(b2Res.source.state), parsedB2, 96, false);
  assert.equal(mergedB2Res.accepted, true);
  const mergedB2 = mergedB2Res.state;
  const sp4 = mergedB2.macro.sparks.find((s) => s.onstage_spark.includes("小研发室负责人"));
  assert.ok(sp4, "Merged REF BRAIN-02 box must contain SP_96_4");
  const originalSp4Stance = sp4.characterStance || "";
  assert.ok(originalSp4Stance.length > 10);

  const syncInProgress: SyncCheckResult = {
    in_world_time: "排他窗第1日上午10:15",
    fact_line:
      "周叙主动拨通小研发室负责人电话，简短稳住对方情绪并约定下午再同步底价口径，对方情绪明显缓和并承诺先按兵不动、不私联大厂。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: ["周叙", "小研发室负责人"],
    fact_holders: [],
    consumed_spark_ids: [],
    expired_spark_ids: [],
    in_progress_spark_ids: [sp4.id],
    clock_ticks: [],
    improv_seed: "",
    intensity: "calm",
    tension_mood: "neutral",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: [sp4.id],
    brief_for_brain: "",
    player_stance: "investing",
  };
  const settledB2 = applySyncResult(mergedB2, syncInProgress, 98, 0, 5, { playerName: "周叙" }).state;
  const sp4After = settledB2.macro.sparks.find((s) => s.id === sp4.id);
  assert.equal(sp4After?.inProgress, true);

  const inProgressD0 = compileAdvisoryCompass(settledB2);
  assert.ok(
    inProgressD0.d0Text.includes("主动拨通小研发室负责人电话"),
    "in_progress @D0 must surface latest confirmed progress as highest factual anchor"
  );
  assert.ok(
    inProgressD0.d0Text.includes("原切口行为分寸参考（以最新正文与已确认进展为最高依据"),
    "in_progress @D0 must explicitly anchor precedence to latest prose and confirmed progress"
  );
  assert.ok(
    inProgressD0.d0Text.includes(originalSp4Stance),
    "conservative pass-through must preserve original non-spoiler characterStance intact without NL slicing"
  );

  // 2) Replay real REF BRAIN-01 spark #1: must NOT be emptied when entering in_progress
  const refB1Path = join(process.cwd(), "REF/R01/nde-single-brain-SB_20261218132022_fmnx-full.md");
  const refB1Md = readFileSync(refB1Path, "utf8");
  const rawB1Match = refB1Md.match(/### 原始可见返回\s*```text\s*([\s\S]*?)```/);
  assert.ok(rawB1Match?.[1], "REF BRAIN-01 report must contain raw Brain output");
  const parsedB1 = parseBrainProseOutput(rawB1Match[1]);
  assert.ok(parsedB1 && (parsedB1.sparks?.length || 0) >= 1);
  if (!parsedB1) return;

  const mergedB1 = mergeBrainPayload(structuredClone(b1Res.source.state), parsedB1, 386, false).state;
  const b1Sp1 = mergedB1.macro.sparks.find((s) => s.sourceType !== "trace");
  assert.ok(b1Sp1 && b1Sp1.characterStance, "REF BRAIN-01 spark #1 must carry a non-empty characterStance");
  b1Sp1.inProgress = true;
  b1Sp1.inProgressSummary = "沈舟顺手接过布巾擦拭药箱铜扣，两人继续在廊下闲谈。";
  mergedB1.micro.nextD0Action = "pick";
  mergedB1.micro.nextD0PickIds = [b1Sp1.id];
  mergedB1.micro.staleOnstageDirection = false;
  const b1InProgressD0 = compileAdvisoryCompass(mergedB1);
  assert.ok(
    b1InProgressD0.d0Text.includes(b1Sp1.characterStance),
    "REF BRAIN-01 spark #1 characterStance must NOT be emptied or mangled during in_progress"
  );

  // 3) Cross-genre counterfactual semantic-integrity tests:
  // NEVER drop negations/authority limits, NEVER drop preconditions, NEVER splice wrong subjects, NEVER invert stances
  const compileInProgressWithStance = (stance: string, progress = "双方已就核心议题继续展开对话。") => {
    const st = structuredClone(b2Res.source.state);
    st.macro.onstageDirection = "场域气压：室内平静克制。";
    st.macro.hardLedgers = [];
    st.macro.clocks = [];
    st.macro.sparks = [
      {
        id: "SP_CF_1",
        sourceType: "thread",
        sourceId: "跨题材保真测试",
        urgency: "ready",
        onstage_spark: "双方围绕当前条件展开试探。",
        trigger_hint: "对话衔接时",
        characterStance: stance,
        status: "available",
        inProgress: true,
        inProgressSummary: progress,
        shownCount: 1,
        createdFloor: 96,
      },
    ];
    st.micro.nextD0Action = "pick";
    st.micro.nextD0PickIds = ["SP_CF_1"];
    st.micro.staleOnstageDirection = false;
    return compileAdvisoryCompass(st).d0Text;
  };

  // 3a. Negation / authority constraint must never be stripped (no phantom permission)
  const d0Authority = compileInProgressWithStance("老梁虽无权签字，但愿意代为转交。");
  assert.ok(d0Authority.includes("老梁虽无权签字，但愿意代为转交。"));
  assert.ok(d0Authority.includes("无权签字"), "must never drop authority limitation from concessive clause");

  // 3b. Conditional exception / behavioral precondition must never be stripped
  const d0Precondition = compileInProgressWithStance(
    "若来电显示为院长本人，门卫会破例放行，平时坚持验卡。"
  );
  assert.ok(d0Precondition.includes("若来电显示为院长本人，门卫会破例放行，平时坚持验卡。"));
  assert.ok(d0Precondition.includes("若来电显示为院长本人"), "must never drop conditional precondition");

  // 3c. Cross-clause subject attribution must never be spliced or reassigned
  const d0Subject = compileInProgressWithStance(
    "许岚闻言问老梁能否延期，对方仍坚持按原计划开标。"
  );
  assert.ok(d0Subject.includes("许岚闻言问老梁能否延期，对方仍坚持按原计划开标。"));
  assert.equal(d0Subject.includes("许岚对方"), false, "must never splice subjects across clauses");

  // 3d. Cross-genre medical/institutional refusal precondition must stay verbatim
  const d0Medical = compileInProgressWithStance(
    "值班医生听完汇报后眉头紧锁，绝不肯在未见签字单前开药。"
  );
  assert.ok(d0Medical.includes("值班医生听完汇报后眉头紧锁，绝不肯在未见签字单前开药。"));
  assert.ok(d0Medical.includes("未见签字单前"), "must preserve cross-genre refusal precondition");

  // 3e. Explicit security spoiler-ban scrubber STILL works without mangling valid stance
  const d0SpoilerSafe = compileInProgressWithStance(
    "护卫语气平稳，绝不越界。（严禁透露幕后真正雇主是三皇子）"
  );
  assert.ok(d0SpoilerSafe.includes("护卫语气平稳，绝不越界。"));
  assert.equal(d0SpoilerSafe.includes("三皇子"), false, "White-Bear spoiler scrubber remains active");

  // 4) Prompt contract check: Brain Tick prompt still guides durable stance over one-shot opening moves
  const tickPrompt = buildBrainTickPrompt(b2Res.source.ctx, mergedB2);
  assert.match(tickPrompt.systemPrompt, /勿绑定一次性开场载体动作或易随对话缓和的起手情绪/);
});

test("Pre-live Patch 3: BRAIN-07 4-way counterfactual scheduling & scene_shifted audit (A: no shift, B: F98+F102 shift, C: F102-only shift, D: stripped tags & real REF BRAIN-02 box)", () => {
  const b2Res = resolveDailyBrainSource("builtin_daily", "BRAIN-02");
  const b7Res = resolveDailyBrainSource("builtin_daily", "BRAIN-07");
  assert.equal(b2Res.ok, true);
  assert.equal(b7Res.ok, true);
  if (!b2Res.ok || !b7Res.ok) return;

  const b2Source = b2Res.source;
  const refPath = join(process.cwd(), "REF/R01/nde-single-brain-SB_20261218134214_e8m9-full.md");
  const refMd = readFileSync(refPath, "utf8");
  const rawMatch = refMd.match(/### 原始可见返回\s*```text\s*([\s\S]*?)```/);
  assert.ok(rawMatch?.[1]);
  const refParsed = parseBrainProseOutput(rawMatch[1]);
  assert.ok(refParsed && (refParsed.sparks?.length || 0) >= 4);
  if (!refParsed) return;

  const apiSettings = createDefaultApiSettings();
  apiSettings.brainTriggerMode = "auto";
  apiSettings.brainCooldownTurns = 5;

  function buildBaseState(mode: "tagged" | "stripped" | "ref_parsed") {
    if (mode === "ref_parsed") {
      return mergeBrainPayload(structuredClone(b2Source.state), refParsed!, 96, false).state;
    }
    const base = structuredClone(b2Source.state);
    base.macro.lastBrainFloor = 96;
    base.macro.onstageDirection =
      "场域气压：高级酒店套房内静水深流、灯光冷峻而节奏沉稳，七十二小时倒计时的无形压迫感藏在克制的咖啡香与静默走廊之下。";
    base.macro.sparks = [
      {
        id: "SP_96_1",
        sourceType: "thread",
        sourceId: mode === "tagged" ? "底价核对" : "",
        focusTag: mode === "tagged" ? "底价核对" : "",
        urgency: "ready",
        onstage_spark:
          "桌面摊开的底价核对表旁，那份小研发室的关键实验补充记录还夹着一张手写折损批注，许岚目光扫过文件夹边缘，没伸手去翻。",
        trigger_hint: "主角继续核对底价时",
        characterStance: "许岚站姿利落，神色冷静务实",
        status: "available",
        shownCount: 1,
        createdFloor: 96,
      },
      {
        id: "SP_96_2",
        sourceType: "thread",
        sourceId: mode === "tagged" ? "东华试探" : "",
        focusTag: mode === "tagged" ? "东华试探" : "",
        urgency: "ready",
        onstage_spark:
          "客房内线电话短促响起，礼宾部礼貌询问晚间是否需要预留行政楼层的小型会议室——同层刚入住的东华代表半小时前已订下隔壁洽谈室。",
        trigger_hint: "室内短暂静默时",
        characterStance: "许岚神色平稳，把选择权留给主角",
        status: "available",
        shownCount: 0,
        createdFloor: 96,
      },
      {
        id: "SP_96_3",
        sourceType: "thread",
        sourceId: mode === "tagged" ? "老梁动向" : "",
        focusTag: mode === "tagged" ? "老梁动向" : "",
        urgency: "ready",
        onstage_spark:
          "顺着电梯口那一面，许岚补了一句观察：老梁并不是这层的住客，他在一楼大堂吧慢条斯理坐了半小时，上楼在电梯口停了片刻便又乘梯离开，既没打听房号也没递名片。",
        trigger_hint: "主角对老梁的举动生出疑虑时",
        characterStance: "许岚如实还原细节，不轻易下定论",
        status: "available",
        shownCount: 0,
        createdFloor: 96,
      },
      {
        id: "SP_96_4",
        sourceType: "thread",
        sourceId: mode === "tagged" ? "研发室焦躁" : "",
        focusTag: mode === "tagged" ? "研发室焦躁" : "",
        urgency: "ready",
        onstage_spark:
          "扣在桌面的私人手机亮起屏幕，小研发室负责人发来两条语气紧绷的短讯，试探是不是大厂打算趁机压价。",
        trigger_hint: "核价暂告一段落时",
        characterStance: "研发室负责人仍守着委托规矩不敢私自联络大厂",
        status: "available",
        shownCount: 0,
        createdFloor: 96,
      },
    ];
    return base;
  }

  function run3TurnTrack(opts: {
    baseMode: "tagged" | "stripped" | "ref_parsed";
    f98Shift: boolean;
    f102Shift: boolean;
  }) {
    let st = buildBaseState(opts.baseMode);
    const spLiangId =
      st.macro.sparks.find((s) => s.onstage_spark.includes("老梁"))?.id || "SP_96_3";
    const spDonghuaId =
      st.macro.sparks.find((s) => s.onstage_spark.includes("东华"))?.id || "SP_96_2";
    const spRdId =
      st.macro.sparks.find((s) => s.onstage_spark.includes("小研发室负责人"))?.id || "SP_96_4";

    const r98: SyncCheckResult = {
      in_world_time: "排他窗第1日上午10:30",
      fact_line:
        "周叙搁下套房底价核对，下楼查访大堂吧确认老梁此前与冷链设备掮客短会，并拿到其落下的港务冷库通行副卡复印件。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "老梁"],
      fact_holders: ["周叙"],
      consumed_spark_ids: [spLiangId],
      expired_spark_ids: [],
      clock_ticks: [],
      improv_seed: "大堂吧追查老梁遗留的港务冷库通行副卡与冷链设备掮客线索",
      intensity: "friction",
      tension_mood: "neutral",
      scene_shifted: opts.f98Shift,
      next_stage_mode: "play_picks",
      d0_pick_ids: [spRdId],
      brief_for_brain: "",
      player_stance: "investing",
    };
    st = applySyncResult(st, r98, 98, 0, 5, { playerName: "周叙" }).state;
    const wake98 = evaluateBrainWakeup(st, apiSettings, 98, false);
    const mode98 = st.macro.funnel?.mode;

    const r100: SyncCheckResult = {
      in_world_time: "排他窗第1日晚9:30",
      fact_line:
        "周叙顺着老梁动向凭港务冷库通行副卡致电物流旧识；旧识称老梁近两日紧盯港口冷链周转仓排期与能耗账、今晚十点半约见调度员，并个人推测背后似有未露面独立资方（该资方推测尚未证实）。",
      fact_epistemic: "hypothesis",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "老梁", "港口冷链周转仓", "物流旧识"],
      fact_holders: ["周叙", "物流旧识"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      clock_ticks: [{ id: "CLK_72H", delta: 1, reason: "跨白天入夜约半日" }],
      improv_seed: "物流旧识透露老梁今晚十点半在码头仓库茶室约见港务冷库调度员",
      intensity: "friction",
      tension_mood: "conflict",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [spDonghuaId],
      brief_for_brain: "",
      player_stance: "investing",
    };
    st = applySyncResult(st, r100, 100, 0, 5, { playerName: "周叙" }).state;
    const wake100 = evaluateBrainWakeup(st, apiSettings, 100, false);
    const mode100 = st.macro.funnel?.mode;

    const r102: SyncCheckResult = {
      in_world_time: "排他窗第1日深夜11:30",
      fact_line:
        "周叙亲赴码头仓库茶室外截住刚散场的老梁，亮出港务冷库通行副卡查证结果并点破老梁动向并非替东华跑腿；老梁未否认，提出进内间私谈五分钟港口冷链的邀请（周叙尚未决定是否接受）。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "老梁"],
      fact_holders: ["周叙", "老梁"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      clock_ticks: [],
      improv_seed: "老梁主动暗示可先绕开盛科与东华的公开报价单，单聊港口冷链配套条件",
      intensity: "friction",
      tension_mood: "conflict",
      scene_shifted: opts.f102Shift,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "玩家已连追三轮并在茶室外截住老梁，老梁提出五分钟私谈邀请（玩家尚未决定是否接受）",
      player_stance: "investing",
    };
    st = applySyncResult(st, r102, 102, 0, 5, { playerName: "周叙" }).state;
    const wake102 = evaluateBrainWakeup(st, apiSettings, 102, false);
    const mode102 = st.macro.funnel?.mode;
    const d0102 = compileAdvisoryCompass(st);
    return { mode98, wake98, mode100, wake100, mode102, wake102, d0102, st };
  }

  // Track A: No scene_shifted anywhere -> F100 naturally wakes via converge pierce; F102 falls back to stale SP_96_1
  const trackA = run3TurnTrack({ baseMode: "tagged", f98Shift: false, f102Shift: false });
  assert.equal(trackA.mode98, "candidate");
  assert.equal(trackA.wake98.shouldWake, false);
  assert.equal(trackA.mode100, "converged");
  assert.equal(trackA.wake100.shouldWake, true, "Natural scheduling already wakes Brain at F100 via first-converge pierce");
  assert.match(trackA.wake100.reason, /首次穿盾唤醒总编剧/);
  assert.equal(trackA.mode102, "converged");
  assert.equal(trackA.st.micro.staleOnstageDirection, false);
  assert.equal(
    trackA.d0102.stageMode,
    "play_picks",
    "Without F102 scene_shifted, cooldown soft-hold falls back to play_picks instead of muting old hotel box"
  );
  assert.ok(
    trackA.d0102.selectedSparkIds.length > 0 && trackA.d0102.d0Text.includes("高级酒店套房"),
    "Without F102 scene_shifted, @D0 still emits obsolete hotel-suite atmosphere and old hotel spark"
  );

  // Track C: Only F102 scene_shifted=true -> preserves Converged, mutes stale hotel @D0, keeps parallel cards
  const trackC = run3TurnTrack({ baseMode: "tagged", f98Shift: false, f102Shift: true });
  assert.equal(trackC.mode100, "converged");
  assert.equal(trackC.wake100.shouldWake, true);
  assert.equal(trackC.mode102, "converged", "F102 scene_shifted=true retains Converged via matchedConvergedImprov");
  assert.equal(trackC.st.micro.staleOnstageDirection, true);
  assert.equal(trackC.d0102.stageMode, "replan_keep_blank");
  assert.deepEqual(trackC.d0102.selectedSparkIds, []);

  // Track B: Both F98 & F102 scene_shifted=true -> demonstrates current funnel.ts coupling (blocks Candidate & resets Candidate->spread)
  const trackB = run3TurnTrack({ baseMode: "tagged", f98Shift: true, f102Shift: true });
  assert.equal(
    trackB.mode98,
    "spread",
    "Current funnel.ts:1253 blocks Spread->Candidate when F98 marks scene_shifted=true despite player_stance=investing"
  );
  assert.equal(trackB.wake98.shouldWake, true, "Group B F98 scene_shifted=true triggers major topology wakeup");
  assert.match(trackB.wake98.reason, /重大拓扑变化/);
  assert.equal(trackB.mode100, "candidate");
  assert.equal(
    trackB.wake100.shouldWake,
    true,
    "Group B F100 still wakes (shouldWake=true) because F98 pendingTopologyChange has not been consumed by a Brain run"
  );
  assert.match(trackB.wake100.reason, /重大拓扑变化/);
  assert.equal(
    trackB.mode102,
    "spread",
    "Current funnel.ts:1030 unconditionally drops Candidate->spread on F102 scene_shifted=true despite chasing same target"
  );

  // Track D: Real REF BRAIN-02 parsed box (all plot sparks have empty sourceId/focusTag)
  const refBase = buildBaseState("ref_parsed");
  assert.ok(
    refBase.macro.sparks.filter((s) => s.sourceType !== "trace").every((s) => !s.sourceId && !s.focusTag),
    "Real parseBrainProseOutput produces empty sourceId/focusTag on plot sparks"
  );

  // D1: Same F98/F100/F102 receipts on real REF box -> converges via shared '港务冷库' substring;
  // historically deriveFocusLabel fell back to pure transitional clause '顺着电梯口那一面' (missing '老梁'),
  // and now preserves the identifiable matter context including '老梁' & '一楼大堂吧' without any wordlist.
  const trackD1 = run3TurnTrack({ baseMode: "ref_parsed", f98Shift: false, f102Shift: true });
  assert.equal(trackD1.mode98, "candidate");
  assert.equal(trackD1.mode100, "converged");
  assert.equal(trackD1.mode102, "converged");
  const trackD1Focus = trackD1.st.macro.funnel?.converged?.focus || "";
  assert.notEqual(
    trackD1Focus,
    "顺着电梯口那一面",
    "Untagged REF box must no longer fall back to bare transitional clause missing '老梁'"
  );
  assert.ok(
    trackD1Focus.includes("老梁") && trackD1Focus.includes("一楼大堂吧"),
    `Untagged REF box converged focus should preserve identifiable matter context, got: ${trackD1Focus}`
  );

  // D2: When F98 clue ('港务冷库通行副卡') lives in improv_seed without verbatim repeat in F98 fact_line,
  // Candidate.evidenceExcerpts omits improv_seed -> F100 fails to converge and F102 scene_shifted=true drops to spread
  let stD2 = buildBaseState("ref_parsed");
  const spLiangRef = stD2.macro.sparks.find((s) => s.onstage_spark.includes("老梁"))!;
  stD2 = applySyncResult(
    stD2,
    {
      in_world_time: "排他窗第1日上午10:30",
      fact_line: "周叙下楼查访大堂吧，得知老梁此前与冷链设备掮客短会后离开。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "老梁"],
      fact_holders: ["周叙"],
      consumed_spark_ids: [spLiangRef.id],
      expired_spark_ids: [],
      clock_ticks: [],
      improv_seed: "大堂吧追查老梁遗留的港务冷库通行副卡",
      intensity: "friction",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_96_4"],
      brief_for_brain: "",
      player_stance: "investing",
    },
    98,
    0,
    5,
    { playerName: "周叙" }
  ).state;
  assert.equal(stD2.macro.funnel?.mode, "candidate");

  stD2 = applySyncResult(
    stD2,
    {
      in_world_time: "排他窗第1日晚9:30",
      fact_line: "周叙凭副卡编号托旧识核查，得知老梁今晚约见港务冷库调度员。",
      fact_epistemic: "hypothesis",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "老梁", "物流旧识"],
      fact_holders: ["周叙", "物流旧识"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      clock_ticks: [{ id: "CLK_72H", delta: 1, reason: "跨白天入夜约半日" }],
      improv_seed: "老梁今晚十点半在码头茶室约见调度员",
      intensity: "friction",
      tension_mood: "conflict",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_96_2"],
      brief_for_brain: "",
      player_stance: "investing",
    },
    100,
    0,
    5,
    { playerName: "周叙" }
  ).state;
  assert.equal(
    stD2.macro.funnel?.mode,
    "candidate",
    "Because Candidate.evidenceExcerpts omits F98 improv_seed, F100 misses overlap and restarts Candidate"
  );

  stD2 = applySyncResult(
    stD2,
    {
      in_world_time: "排他窗第1日深夜11:30",
      fact_line: "周叙赴码头茶室外截住老梁，老梁提出进内间私谈五分钟港口冷链的邀请（周叙尚未决定是否接受）。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "老梁"],
      fact_holders: ["周叙", "老梁"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      clock_ticks: [],
      improv_seed: "老梁单聊港口冷链配套条件",
      intensity: "friction",
      tension_mood: "conflict",
      scene_shifted: true,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "",
      player_stance: "investing",
    },
    102,
    0,
    5,
    { playerName: "周叙" }
  ).state;
  assert.equal(
    stD2.macro.funnel?.mode,
    "spread",
    "Untagged REF box with improv_seed-only F98 clue + F102 scene_shifted=true drops Candidate back to spread"
  );
});

test("V5.4 Single-Brain Eval Cases (BRAIN-08..BRAIN-12): clean discovery, zero rubric leakage, epistemic grounding & calibrated lenses", () => {
  const sources = listDailyBrainSources();
  const mustResolve = (id: string) => {
    const r = resolveDailyBrainSource("builtin_daily", id);
    if (!r.ok) {
      assert.fail(`${id} must resolve cleanly: ${r.error}`);
    }
    return r.source;
  };
  for (const id of ["BRAIN-08", "BRAIN-09", "BRAIN-10", "BRAIN-11", "BRAIN-12"]) {
    assert.ok(
      sources.some((s) => s.sourceKind === "builtin_daily" && s.sourceId === id),
      `${id} must be listed in daily Brain simulation sources`
    );
    const resolved = mustResolve(id);
    const prompt =
      resolved.recommendedMode === "init"
        ? buildBrainInitPrompt(resolved.ctx, resolved.state, resolved.wakeReason, {
            narrativeProfile: resolved.effectiveOptions.narrativeProfile,
            rhythmProfile: resolved.effectiveOptions.rhythmProfile,
          })
        : buildBrainTickPrompt(resolved.ctx, resolved.state, resolved.wakeReason, {
            narrativeProfile: resolved.effectiveOptions.narrativeProfile,
            rhythmProfile: resolved.effectiveOptions.rhythmProfile,
          });
    const combined = `${prompt.systemPrompt}\n${prompt.userPrompt}`;
    const c = L1_BRAIN_EVAL_CASES.find((x) => x.id === id)!;
    assert.equal(combined.includes(c.rubric.referenceOrigin), false, `${id} must not leak referenceOrigin`);
    assert.equal(combined.includes(c.rubric.antiTemplateNote), false, `${id} must not leak antiTemplateNote`);
    assert.ok(prompt.userPrompt.includes("<conditional_director_lenses>"), `${id} must mount situational lenses`);
  }

  const b08 = mustResolve("BRAIN-08");
  assert.equal(b08.recommendedMode, "init");
  const p08 = buildBrainInitPrompt(b08.ctx, b08.state, b08.wakeReason, {
    narrativeProfile: b08.effectiveOptions.narrativeProfile,
    rhythmProfile: b08.effectiveOptions.rhythmProfile,
  });
  assert.ok(p08.userPrompt.includes("开局立人设与体验点火"), "BRAIN-08 should mount C01_OPENING_SPARK");
  assert.equal(
    p08.userPrompt.includes("初局多方与世界玩点"),
    false,
    "BRAIN-08 ordinary worldbook opening must NOT falsely mount C04_MULTIPARTY_STAKES"
  );

  const b09 = mustResolve("BRAIN-09");
  assert.equal(b09.recommendedMode, "tick");
  const p09 = buildBrainTickPrompt(b09.ctx, b09.state, b09.wakeReason, {
    narrativeProfile: b09.effectiveOptions.narrativeProfile,
    rhythmProfile: b09.effectiveOptions.rhythmProfile,
  });
  assert.ok(p09.userPrompt.includes("无外冲突日常与留白质地"), "BRAIN-09 should mount C03_DAILY_TEXTURE");

  const b10 = mustResolve("BRAIN-10");
  assert.equal(b10.recommendedMode, "tick");
  const p10 = buildBrainTickPrompt(b10.ctx, b10.state, b10.wakeReason, {
    narrativeProfile: b10.effectiveOptions.narrativeProfile,
    rhythmProfile: b10.effectiveOptions.rhythmProfile,
  });
  assert.ok(p10.userPrompt.includes("多方利益与筹码纵深"), "BRAIN-10 should mount C04_MULTIPARTY_STAKES");

  const b11 = mustResolve("BRAIN-11");
  assert.equal(b11.recommendedMode, "tick");
  assert.equal(b11.state.macro.funnel?.mode, "converged", "BRAIN-11 must arrive in authentic converged state");
  const f32Seeds = (b11.state.micro.improvSeeds || []).map((s) => s.detail).join(" ");
  assert.equal(
    f32Seeds.includes("航海天文钟内盖刻法一致"),
    false,
    "BRAIN-11 F32 improv_seed must NOT hallucinate chronometer-lid engraving match absent from F32 prose"
  );
  const f34Fact = (b11.state.micro.recentFacts || []).find((f) => f.floor === 34);
  assert.ok(f34Fact, "BRAIN-11 must have F34 fact record");
  assert.equal(
    f34Fact!.fact.includes("认出那正是师父"),
    false,
    "BRAIN-11 F34 public fact shared with Gu Chen must NOT leak Zhou's unspoken master-handwriting recognition"
  );
  const p11 = buildBrainTickPrompt(b11.ctx, b11.state, b11.wakeReason, {
    narrativeProfile: b11.effectiveOptions.narrativeProfile,
    rhythmProfile: b11.effectiveOptions.rhythmProfile,
  });
  assert.ok(p11.userPrompt.includes("主轴展开与防倒带"), "BRAIN-11 should mount A09_CONVERGE_DEPTH");

  // BRAIN-12: Realistic ordinary user opening (normal card + ordinary worldbook, zero pre-planted conflict)
  const b12 = mustResolve("BRAIN-12");
  assert.equal(b12.recommendedMode, "init");
  assert.ok(b12.ctx.staticWorldbookLore && b12.ctx.staticWorldbookLore.includes("南街老社区"));
  const p12 = buildBrainInitPrompt(b12.ctx, b12.state, b12.wakeReason, {
    narrativeProfile: b12.effectiveOptions.narrativeProfile,
    rhythmProfile: b12.effectiveOptions.rhythmProfile,
  });
  assert.ok(p12.userPrompt.includes("开局立人设与体验点火"), "BRAIN-12 should mount C01_OPENING_SPARK");
  assert.equal(
    p12.userPrompt.includes("初局多方与世界玩点"),
    false,
    "BRAIN-12 ordinary community worldbook MUST NOT falsely mount C04_MULTIPARTY_STAKES"
  );
});




