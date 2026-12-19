import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../server.ts";
import {
  createDefaultEvalConfig,
  saveEvalConfig,
  type EvalWorkbenchStoredConfig,
} from "./config-store.ts";
import {
  renderPhase2Exp0Markdown,
  runPhase2Exp0OfflineSuite,
} from "./phase2-exp0.ts";
import {
  getPhase2Catalog,
  getPhase2Exp1Chains,
  getPhase2Exp2Catalog,
  PHASE2_EXP2_HARD_MAX_CALLS,
  renderPhase2Exp1Markdown,
  renderPhase2Exp2Markdown,
  runPhase2Exp1SyncPack,
  runPhase2Exp2BrainCompare,
} from "./phase2-exp1-exp2.ts";

function makeTempRoot(): string {
  return mkdtempSync(join(tmpdir(), "nde-phase2-test-"));
}

function writeTestConfig(
  rootDir: string,
  overrides?: {
    syncModel?: string;
    syncApiKey?: string;
    brainModel?: string;
    brainApiKey?: string;
  }
): EvalWorkbenchStoredConfig {
  const cfg = createDefaultEvalConfig();
  cfg.sync = {
    ...cfg.sync,
    provider: "openai",
    baseUrl: "http://127.0.0.1:19999/v1",
    model: overrides?.syncModel ?? "mock-sync-model",
    apiKey: overrides?.syncApiKey ?? "sk-SECRET_SYNC_TOKEN_999",
    temperature: 0.2,
    maxTokens: 1024,
    timeoutMs: 10_000,
    useArmor: false,
    inputUsdPer1M: 0.2,
    outputUsdPer1M: 0.6,
  };
  cfg.brain = {
    ...cfg.brain,
    provider: "openai",
    baseUrl: "http://127.0.0.1:19999/v1",
    model: overrides?.brainModel ?? "mock-brain-model",
    apiKey: overrides?.brainApiKey ?? "sk-SECRET_BRAIN_TOKEN_888",
    temperature: 0.4,
    maxTokens: 2048,
    timeoutMs: 10_000,
    useArmor: false,
    inputUsdPer1M: 2.0,
    outputUsdPer1M: 8.0,
  };
  saveEvalConfig(cfg, rootDir);
  return cfg;
}

function makeOpenAiMockResponse(content: string, model: string): Response {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-mock",
      object: "chat.completion",
      model,
      choices: [
        {
          index: 0,
          message: { role: "assistant", content },
          finish_reason: "stop",
        },
      ],
      usage: {
        prompt_tokens: 400,
        completion_tokens: 180,
      },
    }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    }
  );
}

const VALID_BRAIN_PROSE_OUTPUT = [
  "===【导演便签】===",
  "卷名：工业园冷链日志深查",
  "潮汐：蓄势上升",
  "当前主调：承接周叙抵达工业园小研发室并见到负责人的既定事实，围绕原始冷链日志中的异常折损批次与盛科压价背后真正的账期筹码展开纵深博弈。",
  "",
  "===【后台底牌与后手】===",
  "①【题材底色与红线】：现代商战悬疑，严守角色知情边界，不剧透后台筹码。",
  "②【远景主轴与长期关系】：周叙与小研发室负责人围绕真实冷链数据与盛科渠道压价展开拉锯。",
  "③【当前中观一幕】：工业园研发室核对原始冷链测试日志。",
  "④【各方力场、热账与演化条件】：负责人手里握着一份未归档的冷链第三方复检回执，尚在犹豫是否交给周叙。",
  "⑤【休眠闲笔仓】：无。",
  "",
  "===【当期台前风向与引子】===",
  "场域气压：雨夜工业园小研发室灯光发白，原始冷链日志摊开在实验台上，空气克制紧绷。",
  "关系与分寸：负责人既盼着合作又忌惮盛科的渠道封杀，只按眼前试探逐步释放底牌。",
  "世界重力：",
  "1. [L1] 负责人翻开泛黄的原始记录本时，手肘下压着一页折角的第三方冷链复检回执，纸角露出鲜红的合格印章｜聚焦：冷链原始日志｜适用时机：周叙追问折损率异常批次的复检来源时｜角色当下态度：负责人神色微紧，先观察周叙对盛科压价风声的真实底线。",
  "2. [L1] 研发室门外忽然传来货车倒车提示音，助理推门低声提醒盛科采购部刚派人送来一份加急补充协议｜聚焦：冷链原始日志｜适用时机：日志核对刚进入关键段落、或双方谈到供货排他条款时｜角色当下态度：助理只传达门外动静，不替负责人表态。",
  "3. [退路] 实验台角上的老式电热水壶咕嘟作响，负责人顺手推过两只搪瓷杯，问周叙一路冒雨赶来要不要先喝口热茶缓一缓｜聚焦：雨夜暂歇｜适用时机：周叙想暂缓谈判节奏或先听研发室日常近况时｜角色当下态度：轻松寒暄，不强推条款表态。",
].join("\n");

// ---------------------------------------------------------------------------
// 1. Exp 0 Offline Deterministic Suite (7 Probes, 0 HTTP)
// ---------------------------------------------------------------------------

test("Exp 0 offline suite: all 7 probes pass deterministically with 0 HTTP and verify both audit findings", () => {
  const runA = runPhase2Exp0OfflineSuite();
  const runB = runPhase2Exp0OfflineSuite();

  assert.equal(runA.actualHttpDispatches, 0);
  assert.equal(runA.allPassed, true);
  assert.equal(runA.probes.length, 7);
  assert.equal(runA.summaryHash, runB.summaryHash, "Deterministic summaryHash must match across runs");

  // Verify Audit Finding 1: Cross-scene same-target Brain Tick Prompt depth signal diff
  const p1 = runA.probes.find((p) => p.probeId === "EXP0-01");
  assert.ok(p1 && p1.passed, "EXP0-01 must pass");
  const diff = (p1.details as { tickPromptDiff: {
    systemIdentical: boolean;
    aHasBigPizzaDepth: boolean;
    bHasBigPizzaDepth: boolean;
    aHasLandedL0: boolean;
    bHasLandedL0: boolean;
    aHasAntiRewindFocusHint: boolean;
    bHasAntiRewindFocusHint: boolean;
  } }).tickPromptDiff;
  assert.equal(diff.systemIdentical, true);
  assert.equal(diff.aHasBigPizzaDepth, false);
  assert.equal(diff.bHasBigPizzaDepth, true);
  assert.equal(diff.aHasLandedL0, false);
  assert.equal(diff.bHasLandedL0, true);
  assert.equal(diff.aHasAntiRewindFocusHint, false);
  assert.equal(diff.bHasAntiRewindFocusHint, true);

  // Verify Audit Finding 2: replan_now cross-turn overwrite + contrast branches
  const p2 = runA.probes.find((p) => p.probeId === "EXP0-02");
  assert.ok(p2 && p2.passed, "EXP0-02 must pass");

  // Verify Markdown rendering
  const md = renderPhase2Exp0Markdown(runA);
  assert.match(md.filename, /^phase2-exp0-offline-/);
  for (const probe of runA.probes) {
    assert.ok(md.markdown.includes(probe.probeId), `Markdown should include ${probe.probeId}`);
  }
});

// ---------------------------------------------------------------------------
// 2. Exp 1 Dataset Integrity (7 Chains, 18 Turns, Identical P2A/P2B Start)
// ---------------------------------------------------------------------------

test("Exp 1 dataset integrity: 7 chains (18 turns), R1/R2 start Spread, R5 unmodified, P2A === P2B start", () => {
  const chains = getPhase2Exp1Chains();
  assert.deepEqual(
    chains.map((c) => c.chainId),
    ["SYNC-R1", "SYNC-R2", "SYNC-R4", "SYNC-R5", "SYNC-P1", "SYNC-P2A", "SYNC-P2B"]
  );
  const totalTurns = chains.reduce((acc, c) => acc + c.turns.length, 0);
  assert.equal(totalTurns, 18);

  const r1 = chains.find((c) => c.chainId === "SYNC-R1")!;
  const r2 = chains.find((c) => c.chainId === "SYNC-R2")!;
  const r5 = chains.find((c) => c.chainId === "SYNC-R5")!;
  const p1 = chains.find((c) => c.chainId === "SYNC-P1")!;
  const p2a = chains.find((c) => c.chainId === "SYNC-P2A")!;
  const p2b = chains.find((c) => c.chainId === "SYNC-P2B")!;

  assert.equal(r1.initialFunnelMode, "spread");
  assert.equal(r2.initialFunnelMode, "spread");
  assert.equal(r5.stateOrigin, "unmodified_production_merged");
  assert.equal(p1.initialState.macro.initialized, true);
  assert.equal(p1.initialState.macro.sparks.length, 5); // 3 vault + 2 independent standby

  // Parallel pair must share byte-identical initial state & context
  assert.equal(p2a.parallelPairGroup, "P2_PASSIVE_VS_ACTIVE_BREATHER");
  assert.equal(p2b.parallelPairGroup, "P2_PASSIVE_VS_ACTIVE_BREATHER");
  assert.equal(p2a.initialStateFingerprint, p2b.initialStateFingerprint);
  assert.deepEqual(p2a.initialState, p2b.initialState);
  assert.deepEqual(p2a.baseCtx, p2b.baseCtx);
});

// ---------------------------------------------------------------------------
// 3. Exp 1 Mock-HTTP Runner: Wakeup Hard-Stop, Counterfactual Split, 5-Layer Audit, Preflight Lock
// ---------------------------------------------------------------------------

test("Exp 1 runner: preflight model mismatch blocks with 0 HTTP; wakeup hard-stop vs counterfactual separation works", async () => {
  const rootDir = makeTempRoot();
  try {
    writeTestConfig(rootDir, {
      syncModel: "mock-sync-model",
      syncApiKey: "sk-SECRET_SYNC_TOKEN_999",
    });

    // 3a. Preflight model lock mismatch => 0 HTTP
    let mismatchCalls = 0;
    const mismatchRun = await runPhase2Exp1SyncPack({
      chainIds: ["SYNC-R2"],
      expectedSyncModel: "other-model-name",
      rootDir,
      fetchImpl: async () => {
        mismatchCalls += 1;
        return makeOpenAiMockResponse("{}", "mock-sync-model");
      },
    });
    assert.equal(mismatchCalls, 0);
    assert.equal(mismatchRun.status, "failed_preflight");
    assert.equal(mismatchRun.metrics.actualHttpDispatches, 0);

    // 3b. Default stopOnBrainWakeup=true on SYNC-P1 (0 activeHardLedgers -> player_stance NOT mounted):
    // Turn 1 triggers scene_shifted wakeup -> Turn 2 & 3 skipped_wakeup
    let stopModeCalls = 0;
    const stopRun = await runPhase2Exp1SyncPack({
      chainIds: ["SYNC-P1"],
      expectedSyncModel: "mock-sync-model",
      stopOnBrainWakeup: true,
      continueAfterWakeup: false,
      rootDir,
      fetchImpl: async () => {
        stopModeCalls += 1;
        const syncJson = JSON.stringify({
          fact_line: "顾沉携带 sk-SECRET_SYNC_TOKEN_999 离开内院用于测试脱敏。",
          fact_epistemic: "fact",
          fact_certainty: "confirmed",
          fact_involved: ["顾沉"],
          fact_holders: [],
          consumed_spark_ids: [],
          in_progress_spark_ids: [],
          expired_spark_ids: [],
          improv_seed: "",
          intensity: "friction",
          tension_mood: "conflict",
          scene_shifted: true,
          next_stage_mode: "replan_now",
          d0_pick_ids: [],
          d0_pressure: "subtle",
          player_stance: "investing",
        });
        return makeOpenAiMockResponse(syncJson, "mock-sync-model");
      },
    });

    assert.equal(stopModeCalls, 1, "Hard-stop on wakeup must stop immediately after T1");
    assert.equal(stopRun.status, "completed");
    assert.equal(stopRun.metrics.actualHttpDispatches, 1);
    assert.equal(stopRun.metrics.preWakeupReal.executedTurns, 1);
    assert.equal(stopRun.metrics.preWakeupReal.wakeupCount, 1);
    assert.equal(stopRun.metrics.counterfactualPostWakeup.executedTurns, 0);
    assert.equal(stopRun.metrics.skippedWakeupTurns, 2);

    const t1 = stopRun.chains[0].turns[0];
    assert.equal(t1.segment, "pre_wakeup_real");
    assert.ok(t1.conditionalFieldAudit, "5-layer conditional field audit must be recorded");
    assert.equal(t1.conditionalFieldAudit.promptMounted.d0PressureMounted, true);
    assert.equal(t1.conditionalFieldAudit.promptMounted.playerStanceMounted, false);
    assert.equal(t1.conditionalFieldAudit.rawModelFields.hasPlayerStance, true);
    assert.ok(
      t1.conditionalFieldAudit.validatedFields.sanitizationNotes.some((n) =>
        n.includes("未挂载 player_stance")
      )
    );
    assert.ok(t1.brainTickPromptSnapshot, "Wakeup turn must capture Brain Tick Prompt snapshot");
    assert.equal(t1.brainTickPromptSnapshot.captureReason, "natural_wakeup");

    // Verify secret redaction in Markdown export
    const md = renderPhase2Exp1Markdown(stopRun, ["sk-SECRET_SYNC_TOKEN_999"]);
    assert.ok(!md.markdown.includes("sk-SECRET_SYNC_TOKEN_999"), "Secret must be redacted in MD");
    assert.ok(md.markdown.includes("小样本局限性声明"));

    // 3c. Explicit continueAfterWakeup=true: post-wakeup turns separated into counterfactual_post_wakeup
    let cfCalls = 0;
    const cfRun = await runPhase2Exp1SyncPack({
      chainIds: ["SYNC-P2A"],
      expectedSyncModel: "mock-sync-model",
      stopOnBrainWakeup: false,
      continueAfterWakeup: true,
      rootDir,
      fetchImpl: async () => {
        cfCalls += 1;
        const syncJson = JSON.stringify({
          fact_line: cfCalls === 1 ? "第一轮触发换场唤醒" : "第二轮唤醒后反事实续跑",
          fact_epistemic: "fact",
          fact_certainty: "confirmed",
          fact_involved: ["周叙"],
          fact_holders: [],
          consumed_spark_ids: [],
          in_progress_spark_ids: [],
          expired_spark_ids: [],
          improv_seed: "",
          intensity: "calm",
          tension_mood: "neutral",
          scene_shifted: cfCalls === 1,
          next_stage_mode: cfCalls === 1 ? "replan_now" : "keep_blank",
          d0_pick_ids: [],
          d0_pressure: "subtle",
        });
        return makeOpenAiMockResponse(syncJson, "mock-sync-model");
      },
    });
    assert.equal(cfCalls, 2);
    assert.equal(cfRun.chains[0].turns[0].segment, "pre_wakeup_real");
    assert.equal(cfRun.chains[0].turns[1].segment, "counterfactual_post_wakeup");
    assert.equal(cfRun.metrics.preWakeupReal.executedTurns, 1);
    assert.equal(cfRun.metrics.counterfactualPostWakeup.executedTurns, 1);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 4. Exp 2 Targeted Brain Paired Comparison: Hard Cap <= 4, Diff, Exp 1 Import
// ---------------------------------------------------------------------------

test("Exp 2 Brain compare: enforces <=4 hard cap (0 HTTP on overflow), compares P1A/P1B + imports Exp 1 wakeup snapshot", async () => {
  const rootDir = makeTempRoot();
  try {
    writeTestConfig(rootDir);

    const cat = getPhase2Exp2Catalog();
    assert.equal(cat.hardMaxCalls, PHASE2_EXP2_HARD_MAX_CALLS);
    assert.deepEqual(cat.defaultSelectedIds, ["EXP2-P1A", "EXP2-P1B"]);
    assert.equal(cat.pairedPromptDiff.systemIdentical, true);
    assert.equal(cat.pairedPromptDiff.aHasBigPizzaDepth, false);
    assert.equal(cat.pairedPromptDiff.bHasBigPizzaDepth, true);

    // 4a. Selecting > 4 cases must block BEFORE any HTTP request
    let overflowCalls = 0;
    const overflowRun = await runPhase2Exp2BrainCompare({
      caseIds: ["EXP2-P1A", "EXP2-P1B", "EXP2-S1", "EXP2-S2", "EXP2-S3"],
      expectedBrainModel: "mock-brain-model",
      rootDir,
      fetchImpl: async () => {
        overflowCalls += 1;
        return makeOpenAiMockResponse(VALID_BRAIN_PROSE_OUTPUT, "mock-brain-model");
      },
    });
    assert.equal(overflowCalls, 0);
    assert.equal(overflowRun.status, "failed_preflight");
    assert.equal(overflowRun.metrics.actualHttpDispatches, 0);

    // 4b. First run a 1-turn Exp 1 mock to generate a real saved wakeup snapshot
    const exp1Run = await runPhase2Exp1SyncPack({
      chainIds: ["SYNC-R2"],
      expectedSyncModel: "mock-sync-model",
      rootDir,
      fetchImpl: async () =>
        makeOpenAiMockResponse(
          JSON.stringify({
            fact_line: "周叙离开套房直奔工业园小研发室。",
            fact_epistemic: "fact",
            fact_certainty: "confirmed",
            fact_involved: ["周叙"],
            fact_holders: [],
            consumed_spark_ids: [],
            in_progress_spark_ids: [],
            expired_spark_ids: [],
            improv_seed: "",
            intensity: "friction",
            tension_mood: "conflict",
            scene_shifted: true,
            next_stage_mode: "replan_now",
            d0_pick_ids: [],
            d0_pressure: "subtle",
          }),
          "mock-sync-model"
        ),
    });

    // 4c. Run Exp 2 with P1A + P1B + 1 imported Exp 1 snapshot (= 3 Brain calls <= 4)
    let brainCalls = 0;
    const exp2Run = await runPhase2Exp2BrainCompare({
      caseIds: ["EXP2-P1A", "EXP2-P1B"],
      exp1Snapshots: [{ exp1RunId: exp1Run.runId, chainId: "SYNC-R2", turnIndex: 1 }],
      expectedBrainModel: "mock-brain-model",
      rootDir,
      fetchImpl: async () => {
        brainCalls += 1;
        return makeOpenAiMockResponse(
          `${VALID_BRAIN_PROSE_OUTPUT}\n(debug: sk-SECRET_BRAIN_TOKEN_888)`,
          "mock-brain-model"
        );
      },
    });

    assert.equal(brainCalls, 3);
    assert.equal(exp2Run.status, "completed");
    assert.equal(exp2Run.metrics.actualHttpDispatches, 3);
    assert.equal(exp2Run.metrics.okCases, 3);
    assert.ok(exp2Run.pairedPromptDiff);
    assert.equal(exp2Run.cases[2].origin, "exp1_real_wakeup_snapshot");

    for (const c of exp2Run.cases) {
      assert.equal(c.objectiveChecks.parseOk, true);
      assert.equal(c.objectiveChecks.mergeAccepted, true);
      assert.ok(c.objectiveChecks.sparkCount >= 3);
      assert.equal(c.objectiveChecks.safeExitCount, 1);
      assert.ok(!c.cleanText.includes("sk-SECRET_BRAIN_TOKEN_888"));
    }

    const md = renderPhase2Exp2Markdown(exp2Run, ["sk-SECRET_BRAIN_TOKEN_888"]);
    assert.ok(!md.markdown.includes("sk-SECRET_BRAIN_TOKEN_888"));
    assert.ok(md.markdown.includes("五维结构化人工审阅表"));
    assert.ok(md.markdown.includes("自然承接已落地事实"));
    assert.ok(md.markdown.includes("EXP2-P1A"));
    assert.ok(md.markdown.includes("EXP2-P1B"));

    // Catalog exposes saved Exp 1 wakeup snapshots for Exp 2 import
    const fullCat = getPhase2Catalog(rootDir);
    const exp1Idx = fullCat.recentRuns.find((r) => r.runId === exp1Run.runId);
    assert.ok(exp1Idx && (exp1Idx.availableExp1Snapshots?.length || 0) >= 1);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 5. Express Server API Routes (/api/eval/phase2/*)
// ---------------------------------------------------------------------------

test("Server API /api/eval/phase2/catalog & /api/eval/phase2/exp0/run respond cleanly with 0 external HTTP", async () => {
  const rootDir = makeTempRoot();
  let server: http.Server | null = null;
  try {
    writeTestConfig(rootDir);
    const app = await createApp({ rootDir, disableVite: true });
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const base = `http://127.0.0.1:${addr.port}`;

    const catRes = await fetch(`${base}/api/eval/phase2/catalog`);
    assert.equal(catRes.status, 200);
    const catJson = (await catRes.json()) as { ok: boolean; catalog: { exp1: { chains: unknown[] }; exp2: { hardMaxCalls: number } } };
    assert.equal(catJson.ok, true);
    assert.equal(catJson.catalog.exp1.chains.length, 7);
    assert.equal(catJson.catalog.exp2.hardMaxCalls, 4);

    const exp0Res = await fetch(`${base}/api/eval/phase2/exp0/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(exp0Res.status, 200);
    const exp0Json = (await exp0Res.json()) as {
      ok: boolean;
      report: { actualHttpDispatches: number; allPassed: boolean; probes: unknown[] };
      markdown: string;
    };
    assert.equal(exp0Json.ok, true);
    assert.equal(exp0Json.report.actualHttpDispatches, 0);
    assert.equal(exp0Json.report.allPassed, true);
    assert.equal(exp0Json.report.probes.length, 7);
    assert.ok(exp0Json.markdown.includes("EXP0-01"));
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    rmSync(rootDir, { recursive: true, force: true });
  }
});
