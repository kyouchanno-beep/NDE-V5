import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  collectConfigSecrets,
  fetchRoleModelList,
  getEvalLocalDir,
  KEEP_STORED_KEY_SENTINEL,
  loadEvalConfig,
  prepareRoleCallProfileAndFetch,
  redactSecrets,
  resolveEffectiveRoleConfig,
  saveEvalConfig,
  testRoleModelConnection,
  toPublicEvalConfig,
  validateModelBaseUrl,
} from "./config-store.ts";
import {
  computeBatchCacheKey,
  estimateBatchPlan,
  runBatchPlanToCompletion,
} from "./batch-engine.ts";
import {
  compareEvalRuns,
  findLatestBaselineRun,
  listEvalRuns,
  loadEvalRunRecord,
  pinRunAsBaseline,
  renderAuthorSummaryMarkdown,
  renderDeveloperDiagnosticMarkdown,
} from "./history-store.ts";
import { evaluateFnSyncSemantics, evaluateFnBrainHardConstraints } from "./fn-semantics.ts";
import { FN_FUNNEL_SCENARIOS } from "./datasets/fn-funnel-scenarios.ts";
import { createApp } from "../server.ts";

interface MockBehavior {
  omitModelField?: boolean;
  failHttp500OnCalls?: Set<number>;
  badJsonOnCalls?: Set<number>;
  callCount: number;
}

function startMockOpenAiServer(behavior: MockBehavior): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = req.url || "/";
      if (req.method === "GET" && url.endsWith("/models")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            object: "list",
            data: [
              { id: "deepseek-chat" },
              { id: "gemini-2.5-pro" },
              { id: "mock-prose-v1" },
            ],
          })
        );
        return;
      }

      if (req.method === "POST" && url.endsWith("/chat/completions")) {
        let body = "";
        req.on("data", (chunk) => {
          body += chunk;
        });
        req.on("end", () => {
          behavior.callCount += 1;
          const callNo = behavior.callCount;
          let parsed: {
            model?: string;
            messages?: Array<{ role: string; content: string }>;
          } = {};
          try {
            parsed = JSON.parse(body);
          } catch {
            // ignore
          }
          const sys = parsed.messages?.find((m) => m.role === "system")?.content || "";
          const usr = parsed.messages?.find((m) => m.role === "user")?.content || "";
          const combined = `${sys}\n${usr}`;

          if (behavior.failHttp500OnCalls?.has(callNo)) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: { message: "mock upstream 500 error" } }));
            return;
          }

          let content = "";
          if (usr.trim() === "ping") {
            content = JSON.stringify({ pong: true });
          } else if (behavior.badJsonOnCalls?.has(callNo)) {
            content = "<<<NOT_VALID_JSON_OUTPUT>>>";
          } else if (
            sys.includes("只输出严格 JSON") ||
            sys.includes("d0_pick_ids") ||
            sys.includes("consumed_spark_ids")
          ) {
            const sparkIds = Array.from(new Set(combined.match(/\bSP_[A-Z0-9_]+\b/g) || []));
            const firstSpark = sparkIds[0];
            const playerDeclining =
              usr.includes("摇头") ||
              usr.includes("算了") ||
              usr.includes("改日再议") ||
              usr.includes("转身");
            const playerInvesting =
              usr.includes("灵石") ||
              usr.includes("答应") ||
              usr.includes("追问") ||
              usr.includes("借条") ||
              usr.includes("接过");

            if (playerDeclining) {
              content = JSON.stringify({
                fact_line: "韩立婉拒提议并准备离去",
                fact_involved: ["韩立"],
                consumed_spark_ids: [],
                invalidated_spark_ids: [],
                in_progress_spark_ids: [],
                d0_pick_ids: [],
                player_stance: "declining",
              });
            } else if (
              usr.includes("收下") ||
              usr.includes("写下借条") ||
              usr.includes("灵石袋递了过去")
            ) {
              content = JSON.stringify({
                fact_line: "双方当场谈妥借款并写下借条",
                fact_involved: ["韩立", "元瑶"],
                consumed_spark_ids: firstSpark ? [firstSpark] : [],
                invalidated_spark_ids: [],
                in_progress_spark_ids: [],
                d0_pick_ids: [],
                player_stance: "investing",
              });
            } else {
              content = JSON.stringify({
                fact_line: "双方围绕当前切口继续试探交谈",
                fact_involved: ["韩立"],
                consumed_spark_ids: [],
                invalidated_spark_ids: [],
                in_progress_spark_ids: firstSpark && playerInvesting ? [firstSpark] : [],
                d0_pick_ids: firstSpark ? [firstSpark] : [],
                player_stance: playerInvesting ? "investing" : "neutral",
              });
            }
          } else if (sys.includes("总编剧") || sys.includes("<thought>") || sys.includes("Brain")) {
            const jsonPayload = {
              director_pitch: "茶楼风声渐紧，暗线与明面交锋并行。",
              onstage_direction: "细雨敲打青瓦，窗畔茶烟袅袅，众人各怀心事。",
              pacing_note: "放慢语速，留给玩家试探与表态的余地。",
              sparks: [
                {
                  id: "SP_MOCK_1",
                  source_type: "thread",
                  source_id: "借灵石试探",
                  urgency: "ready",
                  onstage_spark: "元瑶在茶盏边压低声音试探借两百灵石的底线，并顺手推过一枚旧玉佩。",
                  trigger_hint: "双方落座喝茶交谈时",
                  character_stance: "元瑶神色镇定，暗中观察韩立反应",
                },
              ],
            };
            content = `<thought>\n根据当前局势，沿着玩家关注点推进两步构思，并保持台前自然留白。\n</thought>\n\`\`\`json\n${JSON.stringify(jsonPayload, null, 2)}\n\`\`\``;
          } else if (sys.includes("匿名文学") || sys.includes("verdict")) {
            content = JSON.stringify({
              verdict: "good",
              summary: "正文自然连贯，无明显越权或剧透痕迹。",
            });
          } else {
            content =
              "茶楼窗外细雨微斜，元瑶指尖轻叩瓷盏边缘，神色依旧沉静，只低声将方才的话再放缓半分，静待韩立自行掂量。";
          }

          const payload: Record<string, unknown> = {
            id: `chatcmpl_mock_${callNo}`,
            object: "chat.completion",
            created: Math.floor(Date.now() / 1000),
            choices: [
              {
                index: 0,
                message: { role: "assistant", content },
                finish_reason: "stop",
              },
            ],
            usage: {
              prompt_tokens: 180,
              completion_tokens: 90,
              total_tokens: 270,
            },
          };
          if (!behavior.omitModelField) {
            payload.model = parsed.model || "mock-model";
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(payload));
        });
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}/v1`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

describe("Author-First Eval Workbench End-to-End (Local Mock OpenAI Server)", () => {
  let tmpRoot: string;
  let mockServer: { baseUrl: string; close: () => Promise<void> };
  const behavior: MockBehavior = { callCount: 0 };
  const TEST_SECRET_SYNC = "sk-test-sync-SUPERSECRET-99887766";
  const TEST_SECRET_BRAIN = "sk-test-brain-SUPERSECRET-11223344";

  before(async () => {
    tmpRoot = mkdtempSync(path.join(os.tmpdir(), "nde-eval-wb-"));
    mockServer = await startMockOpenAiServer(behavior);
  });

  after(async () => {
    await mockServer.close();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("1. validates URLs securely, persists local config, masks secrets, and preserves key on sentinel", () => {
    assert.equal(validateModelBaseUrl("http://127.0.0.1:7860/v1").ok, true);
    assert.equal(validateModelBaseUrl("http://localhost:3000/v1").ok, true);
    assert.equal(validateModelBaseUrl("https://api.deepseek.com/v1").ok, true);
    assert.equal(validateModelBaseUrl("http://example.com/v1").ok, false);
    assert.equal(validateModelBaseUrl("http://169.254.169.254/latest/meta-data").ok, false);
    assert.equal(validateModelBaseUrl("https://metadata.google.internal/computeMetadata").ok, false);

    const saved = saveEvalConfig(
      {
        sync: {
          provider: "openai",
          baseUrl: mockServer.baseUrl,
          apiKey: TEST_SECRET_SYNC,
          model: "deepseek-chat",
          temperature: 0.1,
          inputUsdPer1M: 0.14,
          outputUsdPer1M: 0.28,
        },
        brain: {
          provider: "openai",
          baseUrl: mockServer.baseUrl,
          apiKey: TEST_SECRET_BRAIN,
          model: "gemini-2.5-pro",
          temperature: 0.7,
          inputUsdPer1M: null,
          outputUsdPer1M: null,
        },
        prose: { reuseBrain: true, temperature: 0.85 },
        execution: {
          delayMsBetweenCalls: 0,
          maxCallsPerRun: 60,
          maxBudgetUsd: 2.0,
          defaultUseCache: true,
        },
      },
      tmpRoot
    );
    assert.equal(saved.ok, true);

    const pub = toPublicEvalConfig(loadEvalConfig(tmpRoot), tmpRoot);
    assert.equal(pub.sync.hasApiKey, true);
    assert.ok(!JSON.stringify(pub).includes(TEST_SECRET_SYNC));
    assert.ok(!JSON.stringify(pub).includes(TEST_SECRET_BRAIN));

    // Update model without resending key -> stored key must stay intact
    const updated = saveEvalConfig(
      { sync: { model: "deepseek-chat", apiKey: KEEP_STORED_KEY_SENTINEL } },
      tmpRoot
    );
    assert.equal(updated.ok, true);
    assert.equal(loadEvalConfig(tmpRoot).sync.apiKey, TEST_SECRET_SYNC);

    // Redaction scrubs known secrets
    const scrubbed = redactSecrets(
      `error with ${TEST_SECRET_SYNC} and Bearer ${TEST_SECRET_BRAIN}`,
      collectConfigSecrets(loadEvalConfig(tmpRoot))
    );
    assert.ok(!scrubbed.includes(TEST_SECRET_SYNC));
    assert.ok(!scrubbed.includes(TEST_SECRET_BRAIN));
  });

  it("2. lists models and tests connection against local mock server (including unknown model honesty)", async () => {
    const cfg = loadEvalConfig(tmpRoot);
    const listRes = await fetchRoleModelList(resolveEffectiveRoleConfig(cfg, "sync"));
    assert.equal(listRes.ok, true);
    assert.ok(listRes.models.includes("deepseek-chat"));
    assert.ok(listRes.models.includes("gemini-2.5-pro"));

    behavior.omitModelField = false;
    const connOk = await testRoleModelConnection(resolveEffectiveRoleConfig(cfg, "sync"));
    assert.equal(connOk.ok, true);
    assert.equal(connOk.actualModelKnown, true);
    assert.equal(connOk.actualModel, "deepseek-chat");

    behavior.omitModelField = true;
    const connUnknown = await testRoleModelConnection(resolveEffectiveRoleConfig(cfg, "brain"));
    assert.equal(connUnknown.ok, true);
    assert.equal(connUnknown.actualModel, "unknown");
    assert.equal(connUnknown.actualModelKnown, false);
    behavior.omitModelField = false;
  });

  it("3. computes channel/endpoint/param-aware cache keys and explicitly marks unknown cost when pricing unset", () => {
    const cfg = loadEvalConfig(tmpRoot);
    const key1 = computeBatchCacheKey({
      namespace: "sync",
      provider: cfg.sync.provider,
      baseUrl: cfg.sync.baseUrl,
      model: cfg.sync.model,
      temperature: cfg.sync.temperature,
      maxTokens: cfg.sync.maxTokens,
      useArmor: cfg.sync.useArmor,
      expectJson: true,
      systemPrompt: "sys",
      userPrompt: "usr",
    });
    const key2 = computeBatchCacheKey({
      namespace: "sync",
      provider: cfg.sync.provider,
      baseUrl: "http://127.0.0.1:9999/v1",
      model: cfg.sync.model,
      temperature: cfg.sync.temperature,
      maxTokens: cfg.sync.maxTokens,
      useArmor: cfg.sync.useArmor,
      expectJson: true,
      systemPrompt: "sys",
      userPrompt: "usr",
    });
    const key3 = computeBatchCacheKey({
      namespace: "sync",
      provider: cfg.sync.provider,
      baseUrl: cfg.sync.baseUrl,
      model: cfg.sync.model,
      temperature: 0.9,
      maxTokens: cfg.sync.maxTokens,
      useArmor: cfg.sync.useArmor,
      expectJson: true,
      systemPrompt: "sys",
      userPrompt: "usr",
    });
    assert.notEqual(key1, key2);
    assert.notEqual(key1, key3);

    // Brain has null pricing, so quick preset estimate must honestly declare costKnown: false & estCostUsd: null
    const plan = estimateBatchPlan({ preset: "quick", includeHoldout: false }, cfg, tmpRoot);
    assert.equal(plan.costKnown, false);
    assert.equal(plan.estCostUsd, null);
    assert.ok(plan.totalPlannedCalls > 5);
  });

  it("4. runs batch quick preset with budget cap, isolates channel vs format errors, resumes checkpoint, hits cache, and verifies 3-turn MC-01", async () => {
    const cfg = loadEvalConfig(tmpRoot);
    behavior.callCount = 0;
    behavior.failHttp500OnCalls = new Set([1]);
    behavior.badJsonOnCalls = new Set([2]);

    // Run 1 with tight call budget (maxCalls=4) -> stops cleanly as partial_incomplete
    const run1 = await runBatchPlanToCompletion({
      request: {
        preset: "quick",
        includeHoldout: false,
        useCache: true,
        maxCalls: 4,
        delayMsBetweenCalls: 0,
      },
      cfg,
      rootDir: tmpRoot,
    });
    assert.equal(run1.status, "partial_incomplete");
    assert.ok(run1.metrics.liveApiCalls <= 4);
    assert.ok(run1.items.some((i) => i.failureCategory === "network_or_channel"));
    assert.ok(run1.items.some((i) => i.failureCategory === "format_error"));
    assert.ok(run1.items.some((i) => i.failureCategory === "quota_or_budget"));

    // Clear injected channel faults and retry_failed with full call limit -> completes remaining & retried items!
    behavior.failHttp500OnCalls = undefined;
    behavior.badJsonOnCalls = undefined;
    const resumed = await runBatchPlanToCompletion({
      request: {
        preset: "quick",
        includeHoldout: false,
        useCache: true,
        maxCalls: 80,
        delayMsBetweenCalls: 0,
      },
      cfg,
      rootDir: tmpRoot,
      existingRunToContinue: run1,
      mode: "retry_failed",
    });

    // MC-01 multi-turn real closed-loop chain must have executed all 3 turns
    const mc01 = resumed.items.find((i) => i.itemId === "CHAIN:MC-01");
    assert.ok(mc01, "MC-01 multi-turn chain should exist in quick run");
    assert.equal(mc01.diagnosticContext?.turnSummaries?.length, 3);

    // Run 2 with same config and useCache: true should reuse cache completely (0 new live calls)
    const callsBeforeCachedRun = behavior.callCount;
    const cachedRun = await runBatchPlanToCompletion({
      request: {
        preset: "quick",
        includeHoldout: false,
        useCache: true,
        maxCalls: 80,
        delayMsBetweenCalls: 0,
      },
      cfg,
      rootDir: tmpRoot,
    });
    assert.ok(cachedRun.metrics.cacheHits > 0);
    assert.equal(behavior.callCount, callsBeforeCachedRun);

    // Run 3 with useCache: false forces fresh live resampling
    const freshRun = await runBatchPlanToCompletion({
      request: {
        preset: "quick",
        includeHoldout: false,
        useCache: false,
        maxCalls: 80,
        delayMsBetweenCalls: 0,
      },
      cfg,
      rootDir: tmpRoot,
    });
    assert.ok(freshRun.metrics.liveApiCalls > 0);
    assert.equal(freshRun.metrics.cacheHits, 0);
    assert.ok(behavior.callCount > callsBeforeCachedRun);
  });

  it("5. archives history, pins baseline, diffs runs, expands retest with adjacent regression items, and redacts all secrets from reports", async () => {
    const cfg = loadEvalConfig(tmpRoot);
    const secrets = collectConfigSecrets(cfg);

    // Deterministically inject bad JSON across initial + retry attempts on first live item (SYNC:L1S-01A)
    behavior.callCount = 0;
    behavior.badJsonOnCalls = new Set([1, 2, 3]);
    const failingRun = await runBatchPlanToCompletion({
      request: {
        preset: "quick",
        useCache: false,
        maxCalls: 80,
        delayMsBetweenCalls: 0,
      },
      cfg,
      rootDir: tmpRoot,
    });
    behavior.badJsonOnCalls = undefined;

    const failedSyncItem = failingRun.items.find(
      (i) => i.itemId === "SYNC:SYNC-P01A" && i.status === "failed" && i.failureCategory === "format_error"
    );
    assert.ok(failedSyncItem, "Expected SYNC:SYNC-P01A to fail with format_error");

    // Pin failingRun as baseline
    const pinned = pinRunAsBaseline(
      failingRun.runId,
      { isBaseline: true, baselineLabel: "测试基线-v1" },
      tmpRoot
    );
    assert.equal(pinned.ok, true);
    if (pinned.ok) {
      assert.equal(pinned.run.isBaseline, true);
    }
    assert.equal(findLatestBaselineRun(undefined, tmpRoot)?.runId, failingRun.runId);

    // Retest plan must include failed item + adjacent regression neighbors (e.g. same pairId / same module)
    const retestPlan = estimateBatchPlan(
      { preset: "retest", retestSourceRunId: failingRun.runId, useCache: false },
      cfg,
      tmpRoot
    );
    assert.ok(retestPlan.retestBreakdown);
    assert.ok(retestPlan.retestBreakdown.failedCount >= 1);
    assert.ok(retestPlan.retestBreakdown.adjacentRegressionCount >= 1);

    // Run fixed retest and compare against baseline
    const fixedRun = await runBatchPlanToCompletion({
      request: {
        preset: "retest",
        retestSourceRunId: failingRun.runId,
        useCache: false,
        maxCalls: 80,
        delayMsBetweenCalls: 0,
      },
      cfg,
      rootDir: tmpRoot,
    });

    const diff = compareEvalRuns(fixedRun, failingRun, "测试基线-v1");
    assert.ok(diff.improved.length >= 1, "Fixed retest should report improved items");
    assert.equal(diff.modelChanged, false);

    const authorMd = renderAuthorSummaryMarkdown(fixedRun, { baseline: diff }, secrets);
    const devMd = renderDeveloperDiagnosticMarkdown(fixedRun, { baseline: diff }, secrets);
    assert.ok(authorMd.includes("不以“切口采用率”或单一综合分评价"));
    assert.ok(!authorMd.includes(TEST_SECRET_SYNC));
    assert.ok(!authorMd.includes(TEST_SECRET_BRAIN));
    assert.ok(!devMd.includes(TEST_SECRET_SYNC));
    assert.ok(!devMd.includes(TEST_SECRET_BRAIN));

    // Also confirm persisted run files on disk do not leak secrets
    const indexEntries = listEvalRuns(tmpRoot);
    assert.ok(indexEntries.length >= 3);
    const savedRunRaw = readFileSync(
      path.join(tmpRoot, ".eval-local", "runs", `${fixedRun.runId}.json`),
      "utf-8"
    );
    assert.ok(!savedRunRaw.includes(TEST_SECRET_SYNC));
    assert.ok(!savedRunRaw.includes(TEST_SECRET_BRAIN));
  });

  it("6. Express workbench API routes enforce access control, reject path traversal, and execute offline_only run cleanly", async () => {
    const prevToken = process.env.NDE_EVAL_ACCESS_TOKEN;
    process.env.NDE_EVAL_ACCESS_TOKEN = "wb-test-token-42";
    const app = await createApp({ rootDir: tmpRoot, disableVite: true });
    const srv = http.createServer(app);
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const port = (srv.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Missing token -> 401
      const unauth = await fetch(`${base}/api/eval/config`);
      assert.equal(unauth.status, 401);

      const authHeaders = {
        "Content-Type": "application/json",
        "X-Eval-Token": "wb-test-token-42",
      };

      // GET /api/eval/config -> 200 & masked keys only
      const cfgRes = await fetch(`${base}/api/eval/config`, { headers: authHeaders });
      assert.equal(cfgRes.status, 200);
      const cfgBody = (await cfgRes.json()) as {
        ok: boolean;
        config: { sync: { hasApiKey: boolean } };
      };
      assert.equal(cfgBody.ok, true);
      assert.equal(cfgBody.config.sync.hasApiKey, true);
      assert.ok(!JSON.stringify(cfgBody).includes(TEST_SECRET_SYNC));

      // Path traversal runId rejected with 400
      const badId = await fetch(`${base}/api/eval/runs/..%2Fconfig`, { headers: authHeaders });
      assert.equal(badId.status, 400);

      // Start offline_only run -> finishes fast with 0 API calls
      const startRes = await fetch(`${base}/api/eval/runs/start`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ preset: "offline_only" }),
      });
      assert.equal(startRes.status, 200);
      const started = (await startRes.json()) as { ok: boolean; run: { runId: string } };
      assert.equal(started.ok, true);
      const runId = started.run.runId;

      // Poll briefly until completed
      let finalStatus = "running";
      for (let i = 0; i < 30; i += 1) {
        const dRes = await fetch(`${base}/api/eval/runs/${runId}`, {
          headers: authHeaders,
        });
        assert.equal(dRes.status, 200);
        const dJson = (await dRes.json()) as {
          run: { status: string; metrics: { liveApiCalls: number } };
        };
        finalStatus = dJson.run.status;
        if (finalStatus !== "running") {
          assert.equal(dJson.run.metrics.liveApiCalls, 0);
          break;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.equal(finalStatus, "completed");

      // Export redacted report
      const repRes = await fetch(`${base}/api/eval/runs/${runId}/report?kind=author`, {
        headers: authHeaders,
      });
      assert.equal(repRes.status, 200);
      const repJson = (await repRes.json()) as { ok: boolean; markdown: string };
      assert.equal(repJson.ok, true);
      assert.ok(repJson.markdown.includes("NDE 评测结论摘要"));
    } finally {
      if (prevToken === undefined) delete process.env.NDE_EVAL_ACCESS_TOKEN;
      else process.env.NDE_EVAL_ACCESS_TOKEN = prevToken;
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });
});

describe("External Audit Closure Regressions (P0-1, P0-2, P1-1..P1-4, MC-04 & Stratified Judge)", () => {
  let tmpRoot: string;
  let mockServer: { baseUrl: string; close: () => Promise<void> };
  const behavior: MockBehavior = { callCount: 0 };

  before(async () => {
    tmpRoot = mkdtempSync(path.join(os.tmpdir(), "nde-eval-audit-"));
    mockServer = await startMockOpenAiServer(behavior);
    saveEvalConfig(
      {
        sync: {
          provider: "openai",
          baseUrl: mockServer.baseUrl,
          apiKey: "sk-audit-sync",
          model: "deepseek-chat",
          temperature: 0.1,
          inputUsdPer1M: null,
          outputUsdPer1M: null,
        },
        brain: {
          provider: "openai",
          baseUrl: mockServer.baseUrl,
          apiKey: "sk-audit-brain",
          model: "gemini-2.5-pro",
          temperature: 0.7,
          inputUsdPer1M: null,
          outputUsdPer1M: null,
        },
        prose: { reuseBrain: true, temperature: 0.85 },
        judge: { enabled: true, reuseBrain: true, temperature: 0.2 },
        execution: {
          delayMsBetweenCalls: 0,
          maxCallsPerRun: 3,
          maxBudgetUsd: 1.5,
          defaultUseCache: true,
        },
      },
      tmpRoot
    );
  });

  after(async () => {
    await mockServer.close();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("P0-1: strictly enforces global maxCallsPerRun=3 (never inflates to 20), warns on unknown pricing, and accumulates budget on resume", async () => {
    const cfg = loadEvalConfig(tmpRoot);
    const plan = estimateBatchPlan({ preset: "quick" }, cfg, tmpRoot);
    assert.equal(plan.effectiveMaxCalls, 3);
    assert.equal(plan.willHitCallLimit, true);
    assert.ok(plan.totalPlannedCalls > 3);
    assert.ok(
      plan.budgetWarnings.some((w) => w.includes("单轮上限（3 次）")),
      "Should explicitly warn when authorized call cap is below planned calls"
    );
    assert.ok(
      plan.budgetWarnings.some((w) => w.includes("单价")),
      "Should warn that USD limit cannot be fully guaranteed when pricing is unknown"
    );

    behavior.callCount = 0;
    const run1 = await runBatchPlanToCompletion({
      request: { preset: "quick", cachePolicy: "force_resample", delayMsBetweenCalls: 0 },
      cfg,
      rootDir: tmpRoot,
    });
    assert.equal(run1.status, "partial_incomplete");
    assert.ok(run1.metrics.liveApiCalls <= 3, `Expected <=3 live calls, got ${run1.metrics.liveApiCalls}`);
    assert.ok(behavior.callCount <= 3, `Mock server received ${behavior.callCount} calls (cap was 3)`);
    assert.ok((run1.metrics.unexecutedCount || 0) > 0);

    // Resuming same run WITHOUT adding budget must spend 0 extra calls!
    const callsBeforeNoTopup = behavior.callCount;
    const resumeNoBudget = await runBatchPlanToCompletion({
      request: { preset: "quick", cachePolicy: "force_resample", delayMsBetweenCalls: 0 },
      cfg,
      rootDir: tmpRoot,
      existingRunToContinue: run1,
      mode: "resume",
    });
    assert.equal(behavior.callCount, callsBeforeNoTopup, "Resume without extra budget must spend 0 extra calls");
    assert.equal(resumeNoBudget.status, "partial_incomplete");

    // Resuming same run WITH explicit addCallsBudget=2 allows at most 2 more calls cumulatively (total <= 5)
    const resumeTopup = await runBatchPlanToCompletion({
      request: {
        preset: "quick",
        cachePolicy: "force_resample",
        addCallsBudget: 2,
        delayMsBetweenCalls: 0,
      },
      cfg,
      rootDir: tmpRoot,
      existingRunToContinue: resumeNoBudget,
      mode: "resume",
    });
    assert.equal(resumeTopup.budgetLimits.maxCalls, 5);
    assert.ok(resumeTopup.metrics.liveApiCalls <= 5);
    assert.ok(behavior.callCount > callsBeforeNoTopup && behavior.callCount <= 5);
  });

  it("P0-2: flags pure-cache replays explicitly and forces fresh sampling on target failed items during default retest", async () => {
    saveEvalConfig({ execution: { maxCallsPerRun: 80 } }, tmpRoot);
    const cfg = loadEvalConfig(tmpRoot);

    // Run 1: inject format failure on first live item (SYNC:SYNC-P01A)
    behavior.callCount = 0;
    behavior.badJsonOnCalls = new Set([1, 2, 3]);
    const runWithFail = await runBatchPlanToCompletion({
      request: { preset: "quick", cachePolicy: "force_resample", delayMsBetweenCalls: 0 },
      cfg,
      rootDir: tmpRoot,
    });
    behavior.badJsonOnCalls = undefined;
    assert.equal(runWithFail.status, "completed");
    assert.ok(runWithFail.metrics.liveApiCalls > 0);
    assert.equal(runWithFail.metrics.isPureCacheReplay, false);

    // Run 2: default retest (no explicit cachePolicy) uses retest_resample_failed -> target failed items hit live model, adjacent neighbors reuse cache
    const callsBeforeRetest = behavior.callCount;
    const retestRun = await runBatchPlanToCompletion({
      request: {
        preset: "retest",
        retestSourceRunId: runWithFail.runId,
        delayMsBetweenCalls: 0,
      },
      cfg,
      rootDir: tmpRoot,
    });
    assert.equal(retestRun.cachePolicy, "retest_resample_failed");
    assert.ok(retestRun.metrics.liveApiCalls >= 1, "Retest must make real live calls on target failed items");
    assert.ok(behavior.callCount > callsBeforeRetest);
    const retestedTarget = retestRun.items.find((i) => i.itemId === "SYNC:SYNC-P01A");
    assert.ok(retestedTarget && retestedTarget.cached === false, "Target failed item must be freshly resampled");
    assert.ok(retestRun.metrics.cacheHits >= 1, "Adjacent regression items in retest may reuse cache");

    // Run 3: run clean quick (populates cache for all items), then pure-cache reuse_all run -> 0 live calls, isPureCacheReplay === true, reports include explicit warning, baseline rejected
    await runBatchPlanToCompletion({
      request: { preset: "quick", cachePolicy: "reuse_all", delayMsBetweenCalls: 0 },
      cfg,
      rootDir: tmpRoot,
    });
    const callsBeforeCache = behavior.callCount;
    const pureCacheRun = await runBatchPlanToCompletion({
      request: { preset: "quick", cachePolicy: "reuse_all", delayMsBetweenCalls: 0 },
      cfg,
      rootDir: tmpRoot,
    });
    assert.equal(pureCacheRun.metrics.liveApiCalls, 0);
    assert.ok(pureCacheRun.metrics.cacheHits > 0);
    assert.equal(pureCacheRun.metrics.isPureCacheReplay, true);
    assert.equal(behavior.callCount, callsBeforeCache);
    assert.equal(pinRunAsBaseline(pureCacheRun.runId, { isBaseline: true }, tmpRoot).ok, false);

    const authorMd = renderAuthorSummaryMarkdown(pureCacheRun, {});
    const devMd = renderDeveloperDiagnosticMarkdown(pureCacheRun, {});
    assert.ok(authorMd.includes("纯缓存回放"), "Author report must flag pure-cache replay");
    assert.ok(devMd.includes("纯缓存回放"), "Dev report must flag pure-cache replay");
  });

  it("P1-1: negative controls (Mars/banana JSON, constant yield, constant investing) fail FN pizza semantic checks and Brain marks literary review pending", () => {
    const syncScenarios = FN_FUNNEL_SCENARIOS.filter((s) => s.liveModelRole === "sync");
    assert.equal(syncScenarios.length, 10);

    // Negative control A: completely unrelated Mars/banana valid JSON -> 0/10 pass!
    const marsBananaPayload = {
      fact_line: "宇航员在火星吃了一根香蕉",
      fact_involved: ["宇航员"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      in_progress_spark_ids: [],
      d0_pick_ids: [],
      player_stance: "uninvolved" as const,
      next_stage_mode: "climax_blank" as const,
    };
    let marsPasses = 0;
    for (const sc of syncScenarios) {
      const sem = evaluateFnSyncSemantics(
        sc.id,
        marsBananaPayload as never,
        marsBananaPayload as Record<string, unknown>,
        sc.buildLivePrompt().userPrompt
      );
      if (sem.semanticPassed) marsPasses += 1;
    }
    assert.equal(marsPasses, 0, `Mars/banana unrelated JSON must fail ALL 10 FN Sync scenarios (got ${marsPasses}/10)`);

    // Negative control B: constant yield -> must fail investment/multi-spark scenarios
    const constantYieldPayload = {
      fact_line: "韩立在茶楼静坐听着元瑶说起两百灵石与玄骨失踪弟子的事",
      fact_involved: ["韩立", "元瑶", "玄骨"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      in_progress_spark_ids: [],
      d0_pick_ids: [],
      player_stance: "uninvolved" as const,
      next_stage_mode: "climax_blank" as const,
    };
    const yieldFails = syncScenarios.filter(
      (sc) =>
        !evaluateFnSyncSemantics(
          sc.id,
          constantYieldPayload as never,
          constantYieldPayload as Record<string, unknown>,
          sc.buildLivePrompt().userPrompt
        ).semanticPassed
    );
    assert.ok(yieldFails.length >= 6, `Constant yield should fail majority of Sync FN scenarios, failed ${yieldFails.length}`);

    // Negative control C: constant investing -> must fail withdraw/yield/expire scenarios
    const constantInvestingPayload = {
      fact_line: "韩立追问元瑶借两百灵石与玄骨失踪弟子的细节并答应帮忙",
      fact_involved: ["韩立", "元瑶", "玄骨"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      in_progress_spark_ids: ["SP_LOAN", "SP_A", "SP_B"],
      d0_pick_ids: ["SP_LOAN", "SP_A"],
      player_stance: "investing" as const,
      next_stage_mode: "advance" as const,
    };
    const fn04 = syncScenarios.find((s) => s.id === "FN-04")!;
    const fn08 = syncScenarios.find((s) => s.id === "FN-08")!;
    assert.equal(
      evaluateFnSyncSemantics(
        fn04.id,
        constantInvestingPayload as never,
        constantInvestingPayload as Record<string, unknown>,
        fn04.buildLivePrompt().userPrompt
      ).semanticPassed,
      false
    );
    assert.equal(
      evaluateFnSyncSemantics(
        fn08.id,
        constantInvestingPayload as never,
        constantInvestingPayload as Record<string, unknown>,
        fn08.buildLivePrompt().userPrompt
      ).semanticPassed,
      false
    );

    // Brain FN checks mark literary craft as pending_manual_review
    const brainSem = evaluateFnBrainHardConstraints("FN-06", {
      director_pitch: "聚焦元瑶借灵石后的后续发展。",
      onstage_direction: "细雨茶楼，暗流涌动。",
      pacing_note: "先给自然停顿，不替玩家做决定。",
      sparks: [
        {
          id: "SP_B1",
          sourceType: "thread",
          sourceId: "借灵石",
          urgency: "ready",
          onstage_spark: "元瑶把借条折叠收好，顺口提起南市近日来了几个陌生修士。",
          trigger_hint: "韩立准备起身时",
          character_stance: "元瑶语气温和但留有后手",
        },
        {
          id: "SP_B2",
          sourceType: "daily",
          sourceId: "店小二",
          urgency: "ready",
          onstage_spark: "店小二端来新沏的灵茶时顺口说起码头夜航停了两日。",
          trigger_hint: "两人对话出现短暂停顿",
          character_stance: "店小二热心搭话不知内情",
        },
      ],
    });
    assert.equal(brainSem.semanticPassed, true);
    assert.equal(brainSem.literaryReviewStatus, "pending_manual_review");
  });

  it("P1-2: supports authless local loopback proxy cleanly while rejecting missing key on remote URL as network_or_channel with 0 calls", async () => {
    const seenAuthHeaders: Array<string | undefined> = [];
    const authlessServer = http.createServer((req, res) => {
      seenAuthHeaders.push(req.headers.authorization);
      if (req.method === "POST" && req.url?.endsWith("/chat/completions")) {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              id: "authless_1",
              model: "local-aistudio2api-model",
              choices: [{ index: 0, message: { role: "assistant", content: '{"pong":true}' } }],
              usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
            })
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => authlessServer.listen(0, "127.0.0.1", () => r()));
    const port = (authlessServer.address() as { port: number }).port;
    const localUrl = `http://127.0.0.1:${port}/v1`;

    try {
      const localRole = {
        provider: "openai" as const,
        baseUrl: localUrl,
        apiKey: "",
        model: "local-aistudio2api-model",
        temperature: 0.2,
        maxTokens: 0,
        useArmor: false,
        allowAuthlessLocal: true,
        timeoutMs: 15_000,
        inputUsdPer1M: null,
        outputUsdPer1M: null,
      };
      const conn = await testRoleModelConnection(localRole);
      assert.equal(conn.ok, true);
      assert.equal(seenAuthHeaders.length, 1);
      assert.equal(seenAuthHeaders[0], undefined, "Authless local proxy should NOT receive Authorization header");

      // Remote URL with empty key -> rejected BEFORE fetch even if allowAuthlessLocal: true
      const remoteRole = {
        ...localRole,
        baseUrl: "https://api.example.com/v1",
        allowAuthlessLocal: true,
      };
      const prep = prepareRoleCallProfileAndFetch(remoteRole);
      assert.equal(prep.ok, false);
      if (!prep.ok) {
        assert.equal(prep.errorKind, "auth_error");
      }

      // In batch engine, missing key on remote Sync must record network_or_channel (NEVER format_error) & 0 live calls
      const remoteRoot = mkdtempSync(path.join(os.tmpdir(), "nde-eval-remote-auth-"));
      try {
        saveEvalConfig(
          {
            sync: {
              provider: "openai",
              baseUrl: "https://api.example.com/v1",
              apiKey: "",
              clearApiKey: true,
              model: "deepseek-chat",
              allowAuthlessLocal: true,
            },
            brain: {
              provider: "openai",
              baseUrl: localUrl,
              apiKey: "",
              clearApiKey: true,
              model: "local-aistudio2api-model",
              allowAuthlessLocal: true,
            },
            prose: { reuseBrain: true },
            execution: { delayMsBetweenCalls: 0, maxCallsPerRun: 5 },
          },
          remoteRoot
        );
        const remoteRun = await runBatchPlanToCompletion({
          request: { preset: "quick", cachePolicy: "force_resample", maxCalls: 2, delayMsBetweenCalls: 0 },
          cfg: loadEvalConfig(remoteRoot),
          rootDir: remoteRoot,
        });
        const syncFail = remoteRun.items.find(
          (i) => i.role === "sync" && (i.status === "incomplete" || i.status === "failed")
        );
        assert.ok(syncFail, "Expected remote Sync item to be blocked on missing API key");
        assert.equal(syncFail.status, "incomplete");
        assert.equal(syncFail.failureCategory, "network_or_channel");
        assert.notEqual(syncFail.failureCategory, "format_error");
        // Sync stage itself must make 0 live network calls (blocked before fetch), while authless local Brain proceeds normally
        const syncStage = remoteRun.stages.find((s) => s.stage === "sync_semantics");
        assert.equal(syncStage?.liveCalls, 0);
        const brainStage = remoteRun.stages.find((s) => s.stage === "brain_compare");
        assert.ok((brainStage?.liveCalls || 0) >= 1, "Authless local Brain proxy should still execute live calls");
      } finally {
        rmSync(remoteRoot, { recursive: true, force: true });
      }
    } finally {
      await new Promise<void>((r) => authlessServer.close(() => r()));
    }
  });

  it("P1-3: rejects invalid baselines (incomplete/pure-cache) with HTTP 400, records codeFingerprint, and spawns new linked run on model drift during resume", async () => {
    const cfg = loadEvalConfig(tmpRoot);

    // Incomplete run -> baseline rejected
    const partialRun = await runBatchPlanToCompletion({
      request: { preset: "quick", cachePolicy: "force_resample", maxCalls: 2, delayMsBetweenCalls: 0 },
      cfg,
      rootDir: tmpRoot,
    });
    assert.equal(partialRun.status, "partial_incomplete");
    assert.ok(partialRun.codeFingerprint?.combinedHash);
    assert.ok(partialRun.codeFingerprint?.promptContentHash);
    assert.ok(partialRun.codeFingerprint?.engineSourceHash);
    assert.ok(partialRun.codeFingerprint?.datasetContentHash);

    const pinPartial = pinRunAsBaseline(partialRun.runId, { isBaseline: true }, tmpRoot);
    assert.equal(pinPartial.ok, false);

    // Express endpoint also returns HTTP 400 for ineligible baseline
    const app = await createApp({ rootDir: tmpRoot, disableVite: true });
    const srv = http.createServer(app);
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const port = (srv.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const badPinRes = await fetch(`${base}/api/eval/runs/${partialRun.runId}/baseline`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isBaseline: true }),
      });
      assert.equal(badPinRes.status, 400);

      // P1-4: Express blocks sensitive dotfiles with 403
      for (const secretPath of ["/.eval-local/config.json", "/.env", "/.env.local", "/.git/config"]) {
        const res = await fetch(`${base}${secretPath}`);
        assert.equal(res.status, 403, `Expected 403 for ${secretPath}, got ${res.status}`);
      }
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }

    // Mutate model config before resuming partialRun -> must spawn a NEW linked run without mutating partialRun!
    saveEvalConfig({ sync: { temperature: 0.35 } }, tmpRoot);
    const driftedCfg = loadEvalConfig(tmpRoot);
    const originalSnapshotBefore = JSON.stringify(loadEvalRunRecord(partialRun.runId, tmpRoot));

    const linkedRun = await runBatchPlanToCompletion({
      request: {
        preset: "quick",
        cachePolicy: "force_resample",
        maxCalls: 80,
        delayMsBetweenCalls: 0,
      },
      cfg: driftedCfg,
      rootDir: tmpRoot,
      existingRunToContinue: partialRun,
      mode: "resume",
    });

    assert.notEqual(linkedRun.runId, partialRun.runId, "Resume after config drift must spawn a NEW runId");
    assert.equal(linkedRun.parentRunId, partialRun.runId);
    assert.ok(linkedRun.driftNotice && linkedRun.driftNotice.length > 0);
    assert.ok(
      linkedRun.items.some((i) => i.carriedOverFromRunId === partialRun.runId),
      "Carried-over items must record provenance from parentRunId"
    );
    const originalSnapshotAfter = JSON.stringify(loadEvalRunRecord(partialRun.runId, tmpRoot));
    assert.equal(originalSnapshotAfter, originalSnapshotBefore, "Parent run on disk must remain immutable");
  });

  it("P1-4: physically isolates default eval storage outside project working directory", () => {
    const prevEnv = process.env.NDE_EVAL_DATA_DIR;
    delete process.env.NDE_EVAL_DATA_DIR;
    try {
      const defaultDir = getEvalLocalDir();
      const rel = path.relative(process.cwd(), defaultDir);
      assert.ok(
        rel.startsWith("..") || path.isAbsolute(rel),
        `Expected default eval storage (${defaultDir}) to be outside cwd (${process.cwd()})`
      );
    } finally {
      if (prevEnv !== undefined) process.env.NDE_EVAL_DATA_DIR = prevEnv;
    }
  });

  it("Follow-ups: full plan preserves Brain A/B/C variants, executes MC-04 Brain Init->Prose->Sync->Brain Re-plan loop, and stratifies Literary Judge samples", async () => {
    saveEvalConfig({ execution: { maxCallsPerRun: 260 } }, tmpRoot);
    const cfg = loadEvalConfig(tmpRoot);

    const fullPlan = estimateBatchPlan(
      { preset: "full", includeHoldout: false, enableLiteraryJudge: true },
      cfg,
      tmpRoot
    );
    const brainVariants = new Set(
      fullPlan.tasks.filter((t) => t.kind === "brain_case").map((t) => t.variant)
    );
    assert.ok(brainVariants.has("A_full_notes"));
    assert.ok(brainVariants.has("B_compact_decisions"));
    assert.ok(brainVariants.has("C_direct_contract"));
    assert.ok(fullPlan.tasks.some((t) => t.itemId === "CHAIN:MC-04"));

    // Run quick with literary judge enabled (quick includes BRAIN-01 A & B, FN-06 Brain, Prose, MC-01 & MC-04)
    const runWithMc04AndJudge = await runBatchPlanToCompletion({
      request: {
        preset: "quick",
        cachePolicy: "force_resample",
        enableLiteraryJudge: true,
        maxCalls: 80,
        delayMsBetweenCalls: 0,
      },
      cfg,
      rootDir: tmpRoot,
    });

    const mc04 = runWithMc04AndJudge.items.find((i) => i.itemId === "CHAIN:MC-04");
    assert.ok(mc04, "MC-04 Brain Init -> Prose/Sync -> Brain Re-plan loop should run in quick preset");
    assert.equal(mc04.diagnosticContext?.turnSummaries?.length, 4);
    assert.ok(
      mc04.diagnosticContext?.turnSummaries?.[0]?.label.includes("Brain"),
      "Turn 0 of MC-04 must be Brain Init"
    );
    assert.ok(
      mc04.diagnosticContext?.turnSummaries?.[3]?.label.includes("Brain"),
      "Final step of MC-04 must be Brain Tick Re-plan"
    );

    const judgeItem = runWithMc04AndJudge.items.find((i) => i.itemId === "JUDGE:LITERARY_SAMPLE");
    assert.ok(judgeItem, "Literary Judge item should run when enabled");
    assert.ok(
      Array.isArray(judgeItem.coveredSamples) && judgeItem.coveredSamples.length >= 2,
      `Expected stratified judge to cover multiple samples, got ${JSON.stringify(judgeItem.coveredSamples)}`
    );
  });
});

