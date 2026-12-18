import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveEvalConfig } from "./config-store.ts";
import {
  deleteImportedSnapshot,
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
import {
  createDefaultApiSettings,
  createDefaultState,
  evaluateBrainWakeup,
  sanitizeNarrativeProfile,
  sanitizeRhythmProfile,
} from "../nde-v5/state.ts";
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

    assert.equal(L1_BRAIN_EVAL_CASES.length, 6);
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
