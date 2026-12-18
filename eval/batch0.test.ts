import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT,
  getBatch0ProseCases,
  getBatch0SmallPizzaConfig,
  getBatch0SyncReplayChains,
} from "./batch0-datasets.ts";
import {
  createSmallPizzaSession,
  getBatch0Catalog,
  previewBatch0Plan,
  renderBatch0BlindReviewMarkdown,
  renderBatch0ResearchReportMarkdown,
  renderBatch0RevealKeyJson,
  renderSmallPizzaReportMarkdown,
  runBatch0ProseCompare,
  runBatch0SyncReplay,
  stepSmallPizzaSession,
} from "./batch0-runner.ts";
import { saveEvalConfig } from "./config-store.ts";
import { inspectRolePreflight } from "./strict-transport.ts";
import { createApp } from "../server.ts";

interface MockServerHandle {
  baseUrl: string;
  getHits: () => number;
  resetHits: () => void;
  close: () => Promise<void>;
}

async function startMockOpenAiServer(
  handler: (
    reqBody: Record<string, unknown>,
    hitIndex: number,
    req: http.IncomingMessage,
    res: http.ServerResponse
  ) => void
): Promise<MockServerHandle> {
  let hits = 0;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => {
      hits += 1;
      let bodyObj: Record<string, unknown> = {};
      try {
        bodyObj = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as Record<string, unknown>;
      } catch {
        // ignore non-json body
      }
      handler(bodyObj, hits, req, res);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    getHits: () => hits,
    resetHits: () => {
      hits = 0;
    },
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

function sendOpenAiText(res: http.ServerResponse, model: string, content: string): void {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      id: "chatcmpl-mock",
      object: "chat.completion",
      model,
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
      usage: { prompt_tokens: 180, completion_tokens: 95, total_tokens: 275 },
    })
  );
}

function makeTempRoot(): string {
  return mkdtempSync(join(os.tmpdir(), "nde-batch0-test-"));
}

test("Batch 0 datasets: exact builtin_daily frozen samples, d0HeaderText === Arm C, corrected Arm D, and exact natural inputs", () => {
  const cases = getBatch0ProseCases();
  assert.equal(cases.length, 3);

  const byId = new Map(cases.map((c) => [c.caseId, c]));
  const b01 = byId.get("R02_BRAIN_01")!;
  const b02 = byId.get("R01_BRAIN_02")!;
  const b07 = byId.get("R02_BRAIN_07")!;

  assert.equal(b01.sourceKind, "builtin_daily");
  assert.equal(b01.armBText.length, 715);
  assert.equal(b01.armCText.length, 463);
  assert.equal(b01.d0HeaderMatchesArmC, true);
  assert.equal(b01.armDSpoilerAudit.hit, false);
  assert.deepEqual(
    b01.inputs.map((i) => [i.kind, i.text]),
    [
      ["followup", "我把药箱递给她，笑着说，你帮我瞧瞧还能不能修。"],
      ["pivot", "我没接话，只是挨着她坐下来，帮她挑药。"],
    ]
  );

  assert.equal(b02.sourceKind, "builtin_daily");
  assert.equal(b02.armBText.length, 795);
  assert.equal(b02.armCText.length, 552);
  assert.equal(b02.d0HeaderMatchesArmC, true);
  assert.equal(b02.armDSpoilerAudit.hit, false);
  assert.deepEqual(
    b02.inputs.map((i) => [i.kind, i.text]),
    [
      ["followup", "我翻了翻那几页实验记录。许岚，你怎么看？"],
      ["pivot", "我先给研发室负责人打个电话，问问他那边怎么样了。"],
    ]
  );

  assert.equal(b07.sourceKind, "builtin_daily");
  assert.equal(b07.armBText.length, 922);
  assert.equal(b07.armCText.length, 707);
  assert.equal(b07.d0HeaderMatchesArmC, true);
  assert.equal(b07.armDSpoilerAudit.hit, false);
  assert.equal(b07.armDText.includes("被点破来路"), false);
  assert.equal(b07.armDText.includes("老梁已经主动邀请周叙用五分钟谈港口冷链实务"), true);
  assert.deepEqual(
    b07.inputs.map((i) => [i.kind, i.text]),
    [
      ["followup", "我没进去，靠在门边看着他。说吧，你想谈什么？"],
      ["pivot", "门我就不进了。你能不能先让我看看冷库的能耗记录？"],
    ]
  );

  // Real RP system prompt must NOT contain legacy artificial word-count constraints
  assert.equal(/160\s*[~-]\s*320|220\s*[~-]\s*420/.test(BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT), false);

  // Sync chains include SYNC-R1..R4 (core) + SYNC-R5 (extra Converged cross-scene no improv_seed)
  const chains = getBatch0SyncReplayChains();
  assert.deepEqual(
    chains.map((c) => c.chainId),
    ["SYNC-R1", "SYNC-R2", "SYNC-R3", "SYNC-R4", "SYNC-R5"]
  );
  assert.equal(chains[4].category, "extra_research");
  assert.equal(chains[4].initialState.macro.funnel?.mode, "converged");

  // Small-Pizza config has Turn 1 & Turn 2 recommended inputs only; no pre-scripted Turn 3-5 plot artifacts
  const pizza = getBatch0SmallPizzaConfig();
  assert.equal(pizza.maxTurnsBudget, 5);
  assert.deepEqual(
    pizza.recommendedInputs.map((r) => [r.turnIndex, r.text]),
    [
      [1, "坐下来帮妹妹挑药。"],
      [2, "故意把一片好叶子挑出去。"],
    ]
  );
});

test("Batch 0 preflight: detects prose.reuseBrain=true and blocks expectedModel mismatch with 0 HTTP dispatches", async () => {
  const rootDir = makeTempRoot();
  const mock = await startMockOpenAiServer((_body, _hit, _req, res) => {
    sendOpenAiText(res, "mock-expensive-brain", "不应该发出此请求");
  });
  try {
    const saved = saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "",
          model: "mock-expensive-brain",
          allowAuthlessLocal: true,
        },
        prose: {
          reuseBrain: true,
          temperature: 0.75,
        },
      },
      rootDir
    );
    assert.equal(saved.ok, true);

    const prosePre = inspectRolePreflight(saved.config, "prose");
    assert.equal(prosePre.reusedBrain, true);
    assert.equal(prosePre.effectiveModel, "mock-expensive-brain");

    const preview = previewBatch0Plan({
      pack: "prose_pivot_12",
      expectedProseModel: "mock-cheap-prose",
      rootDir,
    });
    assert.equal(preview.blockedByPreflight, true);
    assert.equal(preview.warnings.some((w) => w.includes("prose.reuseBrain = true")), true);

    const run = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      expectedProseModel: "mock-cheap-prose",
      rootDir,
    });
    assert.equal(run.status, "failed_preflight");
    assert.equal(run.metrics.actualHttpDispatches, 0);
    assert.equal(mock.getHits(), 0);
  } finally {
    await mock.close();
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("Batch 0 strict single-dispatch guard: blocks 307 redirect, blocks Armor 500 retry, and never caches empty/failed responses", async () => {
  const rootDir = makeTempRoot();
  let mode: "redirect" | "error500" | "empty" = "redirect";
  const mock = await startMockOpenAiServer((_body, _hit, _req, res) => {
    if (mode === "redirect") {
      res.writeHead(307, { Location: "http://127.0.0.1:9999/hijacked" });
      res.end();
      return;
    }
    if (mode === "error500") {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "upstream boom" } }));
      return;
    }
    sendOpenAiText(res, "mock-prose-v1", "   ");
  });

  try {
    saveEvalConfig(
      {
        prose: {
          reuseBrain: false,
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "",
          model: "mock-prose-v1",
          useArmor: true,
          allowAuthlessLocal: true,
        },
      },
      rootDir
    );

    const singleCell = ["R02_BRAIN_01__B01-IN2__A"];

    // 1. 307 redirect blocked on first attempt
    mode = "redirect";
    const rRedirect = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      onlyCellIds: singleCell,
      rootDir,
    });
    assert.equal(mock.getHits(), 1);
    assert.equal(rRedirect.proseCells![0].status, "failed");
    assert.equal(rRedirect.proseCells![0].blockedRedirect, true);
    assert.equal(rRedirect.proseCells![0].actualNetworkDispatches, 1);

    // 2. 500 error with useArmor=true must NOT trigger Armor fallback retry
    mock.resetHits();
    mode = "error500";
    const r500 = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      onlyCellIds: singleCell,
      rootDir,
    });
    assert.equal(mock.getHits(), 1);
    assert.equal(r500.proseCells![0].status, "failed");
    assert.equal(r500.proseCells![0].actualNetworkDispatches, 1);

    // 3. Empty text fails and is NOT cached as ok
    mock.resetHits();
    mode = "empty";
    const rEmpty = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      onlyCellIds: singleCell,
      rootDir,
    });
    assert.equal(mock.getHits(), 1);
    assert.equal(rEmpty.proseCells![0].status, "failed");

    const pre = previewBatch0Plan({
      pack: "prose_pivot_12",
      onlyCellIds: singleCell,
      cachePolicy: "reuse_cached_ok",
      rootDir,
    });
    assert.equal(pre.cacheHitUnits, 0);
  } finally {
    await mock.close();
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("Batch 0 Prose Compare: Pack 1 (12 pivot) + Pack 2 (12 followup, zero pivot rerun) + Full 24 cache reuse + Blind/Reveal/Research exports + Secret redaction", async () => {
  const rootDir = makeTempRoot();
  const secretKey = "sk-batch0-topsecret-998877665544";
  const mock = await startMockOpenAiServer((body, hit, _req, res) => {
    const msgs = Array.isArray(body.messages) ? body.messages : [];
    const userText = String((msgs[msgs.length - 1] as { content?: string })?.content || "");
    const hasGuidance = userText.includes("<director_guidance");
    sendOpenAiText(
      res,
      "mock-prose-rp",
      `【模拟正文#${hit}】午后光影斜斜落过廊檐，人物顺着玩家方才的动作自然接话，留下从容的互动空间（guidance=${hasGuidance ? "on" : "off"}）。`
    );
  });

  try {
    saveEvalConfig(
      {
        prose: {
          reuseBrain: false,
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: secretKey,
          model: "mock-prose-rp",
          temperature: 0.75,
          maxTokens: 0,
        },
      },
      rootDir
    );

    // Pack 1: 12 pivot cells
    const p1 = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      expectedProseModel: "mock-prose-rp",
      blindSeed: "seed42",
      rootDir,
    });
    assert.equal(p1.status, "completed");
    assert.equal(p1.proseCells?.length, 12);
    assert.equal(p1.proseCells?.every((c) => c.inputKind === "pivot" && c.status === "ok"), true);
    assert.equal(p1.metrics.actualHttpDispatches, 12);
    assert.equal(p1.metrics.brainHttpDispatches, 0);
    assert.equal(p1.metrics.judgeHttpDispatches, 0);
    assert.equal(mock.getHits(), 12);

    // Pack 2: 12 followup cells ONLY (must NOT re-request the 12 pivot cells even with force_resample)
    mock.resetHits();
    const p2 = await runBatch0ProseCompare({
      pack: "prose_followup_12",
      cachePolicy: "force_resample",
      expectedProseModel: "mock-prose-rp",
      blindSeed: "seed43",
      rootDir,
    });
    assert.equal(p2.status, "completed");
    assert.equal(p2.proseCells?.length, 12);
    assert.equal(p2.proseCells?.every((c) => c.inputKind === "followup" && c.status === "ok"), true);
    assert.equal(p2.metrics.actualHttpDispatches, 12);
    assert.equal(mock.getHits(), 12);

    // Full 24 with reuse_cached_ok: 24 cache hits, 0 new HTTP requests
    mock.resetHits();
    const full24 = await runBatch0ProseCompare({
      pack: "prose_full_24",
      cachePolicy: "reuse_cached_ok",
      expectedProseModel: "mock-prose-rp",
      blindSeed: "seed99",
      rootDir,
    });
    assert.equal(full24.status, "completed");
    assert.equal(full24.proseCells?.length, 24);
    assert.equal(full24.metrics.cacheHits, 24);
    assert.equal(full24.metrics.actualHttpDispatches, 0);
    assert.equal(mock.getHits(), 0);

    // Blind review packet neutrality check
    const blind = renderBatch0BlindReviewMarkdown(full24);
    assert.match(blind.filename, /^batch0-blind-packet-B0P_/);
    assert.equal(blind.markdown.includes("候选 #1"), true);
    assert.equal(blind.markdown.includes("候选 #4"), true);
    assert.equal(blind.markdown.includes("我没接话，只是挨着她坐下来，帮她挑药。"), true);
    assert.equal(blind.markdown.includes("Arm A"), false);
    assert.equal(blind.markdown.includes("Arm B"), false);
    assert.equal(blind.markdown.includes("Arm C"), false);
    assert.equal(blind.markdown.includes("Arm D"), false);
    assert.equal(blind.markdown.includes("<director_guidance"), false);
    assert.equal(blind.markdown.includes("backstageVault"), false);
    assert.equal(blind.markdown.includes(secretKey), false);

    // Separate Reveal Key JSON check
    const reveal = renderBatch0RevealKeyJson(full24);
    assert.match(reveal.filename, /^batch0-reveal-key-B0P_/);
    const parsedReveal = JSON.parse(reveal.json) as {
      analyticalAxes: Record<string, string>;
      groups: Array<{ mapping: Array<{ blindLabel: string; arm: string }> }>;
    };
    assert.equal(parsedReveal.groups.length, 6);
    assert.ok(parsedReveal.analyticalAxes.B_vs_A);
    assert.ok(parsedReveal.analyticalAxes.B_vs_C);
    assert.ok(parsedReveal.analyticalAxes.D_vs_C);
    assert.ok(parsedReveal.analyticalAxes.D_vs_B.includes("不能直接推论未来 Brain 自动生成"));
    for (const g of parsedReveal.groups) {
      assert.deepEqual(
        g.mapping.map((m) => m.blindLabel),
        ["#1", "#2", "#3", "#4"]
      );
      assert.deepEqual([...g.mapping.map((m) => m.arm)].sort(), ["A", "B", "C", "D"]);
    }

    // Research report secret redaction check
    const report = renderBatch0ResearchReportMarkdown(full24, [secretKey]);
    assert.equal(report.markdown.includes(secretKey), false);
    assert.equal(report.markdown.includes("Brain=0"), true);
  } finally {
    await mock.close();
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("Batch 0 maxCalls cap & manual AbortSignal stop cleanly", async () => {
  const rootDir = makeTempRoot();
  const abortController = new AbortController();
  const mock = await startMockOpenAiServer((_body, hit, _req, res) => {
    if (hit === 2) {
      // Abort after 2nd request starts finishing in abort test when signal is wired
    }
    sendOpenAiText(res, "mock-prose-cap", `正文#${hit}`);
  });

  try {
    saveEvalConfig(
      {
        prose: {
          reuseBrain: false,
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "",
          model: "mock-prose-cap",
          allowAuthlessLocal: true,
        },
      },
      rootDir
    );

    const capped = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      cachePolicy: "force_resample",
      maxCalls: 3,
      rootDir,
    });
    assert.equal(capped.status, "partial");
    assert.equal(capped.metrics.actualHttpDispatches, 3);
    assert.equal(capped.metrics.okUnits, 3);
    assert.equal(capped.metrics.skippedBudgetUnits, 9);
    assert.equal(mock.getHits(), 3);

    // Abort mid-run via onUpdate callback after 2nd cell finishes
    mock.resetHits();
    const aborted = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      cachePolicy: "force_resample",
      signal: abortController.signal,
      onUpdate: (snap) => {
        if (snap.metrics.actualHttpDispatches >= 2) {
          abortController.abort();
        }
      },
      rootDir,
    });
    assert.equal(aborted.status, "stopped");
    assert.equal(aborted.metrics.actualHttpDispatches, 2);
    assert.equal(aborted.metrics.abortedUnits, 10);
  } finally {
    await mock.close();
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("Batch 0 Sync Replay: hard-stops on natural Brain wakeup (0 Brain), supports counterfactual continue, and observes SYNC-R5 Converged no-improv_seed without fabricating improv_seed", async () => {
  const rootDir = makeTempRoot();
  const mock = await startMockOpenAiServer((body, _hit, _req, res) => {
    const msgs = Array.isArray(body.messages) ? body.messages : [];
    const userText = String((msgs[msgs.length - 1] as { content?: string })?.content || "");

    // For SYNC-R5 (Converged cross-scene without improv_seed): return scene_shifted=true, investing, empty improv_seed, expire tea-room sparks
    if (userText.includes("三号冷库值班亭外")) {
      sendOpenAiText(
        res,
        "mock-sync",
        JSON.stringify({
          consumed_spark_ids: [],
          expired_spark_ids: ["SP_102_1", "SP_102_2", "SP_102_3"],
          in_progress_spark_ids: [],
          intensity: "friction",
          scene_shifted: true,
          player_stance: "investing",
          improv_seed: "",
          next_stage_mode: "play_picks",
          fact_line: "周叙与老梁移步至港口三号冷库值班亭外继续讨论排期与能耗账。",
          fact_epistemic: "fact",
          fact_holders: ["周叙", "老梁"],
          fact_involved: ["周叙", "老梁"],
        })
      );
      return;
    }

    // For SYNC-R1 Turn 1: trigger stage_mode="replan_urgent" to verify natural Brain wakeup hard stop
    sendOpenAiText(
      res,
      "mock-sync",
      JSON.stringify({
        consumed_spark_ids: [],
        expired_spark_ids: [],
        in_progress_spark_ids: [],
        intensity: "friction",
        scene_shifted: true,
        player_stance: "investing",
        improv_seed: "侍应生透露老梁已打车前往港口方向",
        next_stage_mode: "replan_urgent",
        fact_line: "老梁在大堂吧接完电话后往港口方向离开。",
        fact_epistemic: "fact",
        fact_holders: ["周叙"],
        fact_involved: ["老梁"],
      })
    );
  });

  try {
    saveEvalConfig(
      {
        sync: {
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "",
          model: "mock-sync",
          allowAuthlessLocal: true,
        },
      },
      rootDir
    );

    // 1. Default hard stop on first natural wakeup
    const rStop = await runBatch0SyncReplay({
      chainIds: ["SYNC-R1"],
      expectedSyncModel: "mock-sync",
      stopOnBrainWakeup: true,
      rootDir,
    });
    assert.equal(rStop.status, "completed");
    assert.equal(rStop.metrics.syncHttpDispatches, 1);
    assert.equal(rStop.metrics.brainHttpDispatches, 0);
    assert.equal(mock.getHits(), 1);
    const ch1 = rStop.syncChains![0];
    assert.equal(ch1.stoppedOnWakeup, true);
    assert.equal(ch1.stopWakeupFloor, 98);
    assert.equal(ch1.turns.length, 3);
    assert.equal(ch1.turns[0].status, "ok");
    assert.equal(ch1.turns[1].status, "skipped_wakeup");
    assert.equal(ch1.turns[2].status, "skipped_wakeup");

    // 2. Counterfactual continue tags post-wakeup turns explicitly
    mock.resetHits();
    const rCf = await runBatch0SyncReplay({
      chainIds: ["SYNC-R1"],
      stopOnBrainWakeup: false,
      continueAfterWakeup: true,
      rootDir,
    });
    assert.equal(rCf.metrics.syncHttpDispatches, 3);
    assert.equal(rCf.metrics.brainHttpDispatches, 0);
    assert.equal(rCf.syncChains![0].turns[0].counterfactualSkippedBrainReplan, false);
    assert.equal(rCf.syncChains![0].turns[1].counterfactualSkippedBrainReplan, true);
    assert.equal(rCf.syncChains![0].turns[2].counterfactualSkippedBrainReplan, true);

    // 3. SYNC-R5: Converged cross-scene without improv_seed recorded truthfully without requiring fabricated improv_seed
    mock.resetHits();
    const r5 = await runBatch0SyncReplay({
      chainIds: ["SYNC-R5"],
      stopOnBrainWakeup: true,
      rootDir,
    });
    const t1 = r5.syncChains![0].turns[0];
    assert.equal(t1.status, "ok");
    assert.equal(t1.parsedSync?.improv_seed || "", "");
    assert.ok(t1.crossSceneNoImprovSeedObservation);
    assert.equal(t1.crossSceneNoImprovSeedObservation!.improvSeedWasBlank, true);
    assert.equal(t1.crossSceneNoImprovSeedObservation!.triggered, true);
  } finally {
    await mock.close();
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("Batch 0 Small-Pizza interactive session: Turn 1/2 recommended + Turn 3 open, allows natural spark shift, stops on wakeup & 5-turn cap, 0 Brain", async () => {
  const rootDir = makeTempRoot();
  let syncCalls = 0;
  const mockProse = await startMockOpenAiServer((_body, hit, _req, res) => {
    sendOpenAiText(
      res,
      "mock-pizza-prose",
      `【小披萨第${hit}轮正文】沈宁眉眼弯了一下，顺手把竹筛往哥哥这边挪半寸，指尖翻动着晒得暖烘烘的药叶。`
    );
  });
  const mockSync = await startMockOpenAiServer((_body, _hit, _req, res) => {
    syncCalls += 1;
    // Turn 1: naturally consume SP_386_1 and activate SP_386_2 (must be allowed!)
    // Turn 3: trigger urgent_replan to verify wakeup hard stop
    sendOpenAiText(
      res,
      "mock-pizza-sync",
      JSON.stringify({
        consumed_spark_ids: syncCalls === 1 ? ["SP_386_1"] : [],
        expired_spark_ids: [],
        in_progress_spark_ids: syncCalls === 1 ? ["SP_386_2"] : [],
        intensity: syncCalls === 3 ? "friction" : "calm",
        scene_shifted: syncCalls === 3,
        player_stance: "investing",
        improv_seed: "",
        next_stage_mode: syncCalls === 3 ? "replan_urgent" : "play_picks",
        fact_line: `第${syncCalls}轮廊下挑药互动。`,
        fact_epistemic: "fact",
        fact_holders: ["沈舟", "沈宁"],
        fact_involved: ["沈舟", "沈宁"],
      })
    );
  });

  try {
    saveEvalConfig(
      {
        prose: {
          reuseBrain: false,
          provider: "openai",
          baseUrl: mockProse.baseUrl,
          apiKey: "",
          model: "mock-pizza-prose",
          allowAuthlessLocal: true,
        },
        sync: {
          provider: "openai",
          baseUrl: mockSync.baseUrl,
          apiKey: "",
          model: "mock-pizza-sync",
          allowAuthlessLocal: true,
        },
      },
      rootDir
    );

    const session = createSmallPizzaSession(rootDir);
    assert.equal(session.baseFloor, 386);
    assert.equal(session.brainHttpDispatches, 0);

    // Mismatched expectedSyncModel must stop BEFORE prose is even called (0 prose + 0 sync)
    const blocked = await stepSmallPizzaSession({
      sessionId: session.sessionId,
      playerInput: "坐下来帮妹妹挑药。",
      expectedProseModel: "mock-pizza-prose",
      expectedSyncModel: "wrong-sync-model",
      rootDir,
    });
    assert.equal(blocked.ok, false);
    assert.equal(mockProse.getHits(), 0);
    assert.equal(mockSync.getHits(), 0);

    // Turn 1 (recommended input)
    const t1 = await stepSmallPizzaSession({
      sessionId: session.sessionId,
      playerInput: "坐下来帮妹妹挑药。",
      expectedProseModel: "mock-pizza-prose",
      expectedSyncModel: "mock-pizza-sync",
      rootDir,
    });
    assert.equal(t1.ok, true, !t1.ok ? `t1 failed: ${t1.error}` : undefined);
    if (t1.ok) {
      assert.equal(t1.turn.recommendedInputUsed, true, "t1 recommendedInputUsed");
      assert.equal(t1.turn.proseHttpDispatches, 1, "t1 proseHttpDispatches");
      assert.equal(t1.turn.syncHttpDispatches, 1, "t1 syncHttpDispatches");
      assert.equal(t1.session.brainHttpDispatches, 0, "t1 brainHttpDispatches");
      const sp1 = t1.turn.sparksAfter.find((s) => s.id === "SP_386_1");
      assert.equal(sp1?.status, "consumed", "t1 SP_386_1 consumed");
    }

    // Turn 2 (recommended input): real V5.3.3 funnel promotes Candidate -> Converged and triggers natural first-pierce Brain wakeup
    const t2 = await stepSmallPizzaSession({
      sessionId: session.sessionId,
      playerInput: "故意把一片好叶子挑出去。",
      rootDir,
    });
    assert.equal(t2.ok, true, !t2.ok ? `t2 failed: ${t2.error}` : undefined);
    if (t2.ok) {
      assert.equal(t2.turn.recommendedInputUsed, true, "t2 recommendedInputUsed");
      assert.equal(t2.session.stoppedOnWakeup, true, "t2 natural Converged pierce triggers wakeup stop");
      assert.equal(t2.session.brainHttpDispatches, 0, "0 Brain dispatches even on natural wakeup");
    }

    // Turn 3 without allowContinueAfterWakeup must be blocked with 0 new HTTP hits
    const hitsBeforeBlocked = mockProse.getHits();
    const t3Blocked = await stepSmallPizzaSession({
      sessionId: session.sessionId,
      playerInput: "继续聊。",
      rootDir,
    });
    assert.equal(t3Blocked.ok, false, "t3Blocked should be false without allowContinueAfterWakeup");
    assert.equal(mockProse.getHits(), hitsBeforeBlocked, "t3Blocked should send 0 HTTP");

    // Turn 3 (open human input, counterfactual continue) + Turn 4 + Turn 5 reach 5-turn budget cap; Turn 6 blocked
    const t3Cf = await stepSmallPizzaSession({
      sessionId: session.sessionId,
      playerInput: "我笑着把那片好叶子放回她手心。",
      allowContinueAfterWakeup: true,
      rootDir,
    });
    assert.equal(t3Cf.ok, true, !t3Cf.ok ? `t3Cf failed: ${t3Cf.error}` : undefined);
    if (t3Cf.ok) {
      assert.equal(t3Cf.turn.recommendedInputUsed, false, "t3Cf is open human input");
      assert.equal(t3Cf.turn.counterfactualSkippedBrainReplan, true, "t3Cf tagged counterfactual");
    }
    const t4Cf = await stepSmallPizzaSession({
      sessionId: session.sessionId,
      playerInput: "继续陪她坐一会儿。",
      allowContinueAfterWakeup: true,
      rootDir,
    });
    assert.equal(t4Cf.ok, true, !t4Cf.ok ? `t4Cf failed: ${t4Cf.error}` : undefined);
    const t5Cf = await stepSmallPizzaSession({
      sessionId: session.sessionId,
      playerInput: "帮她把竹筛端回廊下阴凉处。",
      allowContinueAfterWakeup: true,
      rootDir,
    });
    assert.equal(t5Cf.ok, true, !t5Cf.ok ? `t5Cf failed: ${t5Cf.error}` : undefined);
    const t6OverBudget = await stepSmallPizzaSession({
      sessionId: session.sessionId,
      playerInput: "第六轮不应被执行。",
      allowContinueAfterWakeup: true,
      rootDir,
    });
    assert.equal(t6OverBudget.ok, false, "t6OverBudget should be false");
    if (t5Cf.ok) {
      const md = renderSmallPizzaReportMarkdown(t5Cf.session);
      assert.equal(md.markdown.includes("Brain=0"), true, "md Brain=0");
      assert.equal(md.markdown.includes("Turn 5"), true, "md Turn 5");
    }
  } finally {
    await mockProse.close();
    await mockSync.close();
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("Batch 0 Express API routes: catalog, preflight, prose run, separated exports, pizza session, and bad-ID validation", async () => {
  const rootDir = makeTempRoot();
  const mock = await startMockOpenAiServer((_body, hit, _req, res) => {
    sendOpenAiText(res, "mock-api-prose", `API 模拟正文输出 #${hit}`);
  });
  const app = await createApp({ rootDir, disableVite: true });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const apiBase = `http://127.0.0.1:${addr.port}`;

  try {
    saveEvalConfig(
      {
        prose: {
          reuseBrain: false,
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "",
          model: "mock-api-prose",
          allowAuthlessLocal: true,
        },
      },
      rootDir
    );

    const catRes = await fetch(`${apiBase}/api/eval/batch0/catalog`);
    assert.equal(catRes.status, 200);
    const catJson = (await catRes.json()) as {
      ok: boolean;
      catalog: ReturnType<typeof getBatch0Catalog>;
    };
    assert.equal(catJson.ok, true);
    assert.equal(catJson.catalog.proseCases.length, 3);

    // Preflight endpoint
    const preRes = await fetch(`${apiBase}/api/eval/batch0/preflight`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pack: "prose_pivot_12",
        expectedProseModel: "mock-api-prose",
      }),
    });
    assert.equal(preRes.status, 200);
    const preJson = (await preRes.json()) as { ok: boolean; preview: { projectedNewHttpCalls: number } };
    assert.equal(preJson.preview.projectedNewHttpCalls, 12);

    // Run 4 cells via API syncWait and export blind + reveal
    const runRes = await fetch(`${apiBase}/api/eval/batch0/prose/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pack: "prose_pivot_12",
        onlyCellIds: [
          "R02_BRAIN_01__B01-IN2__A",
          "R02_BRAIN_01__B01-IN2__B",
          "R02_BRAIN_01__B01-IN2__C",
          "R02_BRAIN_01__B01-IN2__D",
        ],
        expectedProseModel: "mock-api-prose",
        syncWait: true,
      }),
    });
    assert.equal(runRes.status, 200);
    const runJson = (await runRes.json()) as { ok: boolean; run: { runId: string; status: string } };
    assert.equal(runJson.run.status, "completed");
    assert.equal(mock.getHits(), 4);

    const blindRes = await fetch(
      `${apiBase}/api/eval/batch0/runs/${encodeURIComponent(runJson.run.runId)}/export`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "blind_packet" }),
      }
    );
    assert.equal(blindRes.status, 200);
    const blindJson = (await blindRes.json()) as { ok: boolean; filename: string; content: string };
    assert.equal(blindJson.content.includes("Arm A"), false);
    assert.equal(blindJson.content.includes("候选 #1"), true);

    // Path traversal / malformed ID rejection
    const badRes = await fetch(`${apiBase}/api/eval/batch0/runs/..%2Fevil`);
    assert.equal(badRes.status, 400);

    // Create pizza session
    const pzRes = await fetch(`${apiBase}/api/eval/batch0/pizza/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(pzRes.status, 200);
    const pzJson = (await pzRes.json()) as { ok: boolean; session: { sessionId: string } };
    assert.match(pzJson.session.sessionId, /^B0Z_/);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    await mock.close();
    rmSync(rootDir, { recursive: true, force: true });
  }
});
