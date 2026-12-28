import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  BATCH0_FROZEN_BASELINE_REL_PATH,
  BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT,
  BATCH0_USES_ARCHIVE,
  buildBatch0FrozenBaselineManifest,
  extractRawVisibleBrainOutputFromRef,
  getBatch0ProseCases,
  getBatch0SmallPizzaConfig,
  getBatch0SyncReplayChains,
  loadFrozenBatch0BaselineManifest,
} from "./batch0-datasets.ts";
import {
  assembleBatch0Full24FromCache,
  createSmallPizzaSession,
  getBatch0Catalog,
  getBatch0FrozenBaseline,
  previewBatch0Plan,
  renderBatch0BlindReviewMarkdown,
  renderBatch0ResearchReportMarkdown,
  renderBatch0RevealKeyJson,
  renderSmallPizzaReportMarkdown,
  retrySmallPizzaSync,
  runBatch0ProseCompare,
  runBatch0SyncReplay,
  stepSmallPizzaSession,
} from "./batch0-runner.ts";
import { saveEvalConfig } from "./config-store.ts";
import { checkActualModelConsistency, inspectRolePreflight } from "./strict-transport.ts";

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

function sendOpenAiText(
  res: http.ServerResponse,
  model: string,
  content: string,
  finishReason = "stop"
): void {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      id: "chatcmpl-mock",
      object: "chat.completion",
      model,
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: finishReason }],
      usage: { prompt_tokens: 180, completion_tokens: 95, total_tokens: 275 },
    })
  );
}

function makeTempRoot(): string {
  return mkdtempSync(join(os.tmpdir(), "nde-batch0-test-"));
}

test("Batch 0 datasets: builtin_daily replays, disambiguated shared context, d0HeaderText === Arm C, corrected Arm D, and SYNC-R5 vs SYNC-R5-CF separation", () => {
  const cases = getBatch0ProseCases();
  assert.equal(cases.length, 3);

  const byId = new Map(cases.map((c) => [c.caseId, c]));
  const b01 = byId.get("R02_BRAIN_01")!;
  const b02 = byId.get("R01_BRAIN_02")!;
  const b07 = byId.get("R02_BRAIN_07")!;

  assert.equal(b01.sourceKind, "builtin_daily");
  assert.equal(b01.armBText.length, BATCH0_USES_ARCHIVE ? 715 : 446);
  assert.equal(b01.armCText.length, BATCH0_USES_ARCHIVE ? 463 : 345);
  assert.equal(b01.d0HeaderMatchesArmC, true);
  assert.equal(b01.armDSpoilerAudit.hit, false);
  assert.equal(b01.sharedContext.playerRole.includes("沈舟"), true);
  assert.equal(b01.sharedContext.presentCharacters.some((s) => s.includes("沈宁")), true);
  assert.deepEqual(
    b01.inputs.map((i) => [i.kind, i.text]),
    [
      ["followup", "我把药箱递给她，笑着说，你帮我瞧瞧还能不能修。"],
      ["pivot", "我没接话，只是挨着她坐下来，帮她挑药。"],
    ]
  );

  assert.equal(b02.sourceKind, "builtin_daily");
  assert.equal(b02.armBText.length, BATCH0_USES_ARCHIVE ? 795 : 481);
  assert.equal(b02.armCText.length, BATCH0_USES_ARCHIVE ? 552 : 372);
  assert.equal(b02.d0HeaderMatchesArmC, true);
  assert.equal(b02.armDSpoilerAudit.hit, false);
  assert.equal(b02.sharedContext.presentCharacters.some((s) => s.includes("许岚")), true);
  assert.deepEqual(
    b02.inputs.map((i) => [i.kind, i.text]),
    [
      ["followup", "我翻了翻那几页实验记录。许岚，你怎么看？"],
      ["pivot", "我先给研发室负责人打个电话，问问他那边怎么样了。"],
    ]
  );

  // BRAIN-07: explicitly present = 周叙 + 老梁; 许岚 is offstage at the hotel!
  assert.equal(b07.sourceKind, "builtin_daily");
  assert.equal(b07.armBText.length, BATCH0_USES_ARCHIVE ? 922 : 552);
  assert.equal(b07.armCText.length, BATCH0_USES_ARCHIVE ? 707 : 462);
  assert.equal(b07.d0HeaderMatchesArmC, true);
  assert.equal(b07.armDSpoilerAudit.hit, false);
  assert.equal(b07.sharedContext.presentCharacters.some((s) => s.includes("老梁")), true);
  assert.equal(b07.sharedContext.presentCharacters.some((s) => s.includes("许岚")), false);
  assert.equal(b07.sharedContext.knownOffstageCharacters.some((s) => s.includes("许岚")), true);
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

  // Sync chains: SYNC-R1..R4 (core) + SYNC-R5 (unmodified merge) + SYNC-R5-CF (controlled counterfactual override)
  const chains = getBatch0SyncReplayChains();
  assert.deepEqual(
    chains.map((c) => c.chainId),
    ["SYNC-R1", "SYNC-R2", "SYNC-R3", "SYNC-R4", "SYNC-R5", "SYNC-R5-CF"]
  );
  const r5 = chains.find((c) => c.chainId === "SYNC-R5")!;
  const r5cf = chains.find((c) => c.chainId === "SYNC-R5-CF")!;
  assert.equal(r5.stateOrigin, BATCH0_USES_ARCHIVE ? "unmodified_production_merged" : "synthetic_brain_fixture");
  assert.deepEqual(r5.initialState, b07.mergedState);
  assert.notDeepEqual(r5.initialState.macro.funnel, r5cf.initialState.macro.funnel);
  assert.equal(r5cf.stateOrigin, "controlled_counterfactual_override");
  assert.equal(r5cf.initialState.macro.funnel?.mode, "converged");

  // Small-Pizza config has Turn 1 & Turn 2 recommended inputs + propagated effectiveOptions
  const pizza = getBatch0SmallPizzaConfig();
  assert.equal(pizza.maxTurnsBudget, 5);
  assert.equal(pizza.refFile, b01.refFile);
  for (const c of cases) {
    assert.equal(c.refFile.startsWith("REF/"), BATCH0_USES_ARCHIVE);
    assert.equal(c.armBText.length, c.expectedArmBChars);
    assert.equal(c.armCText.length, c.expectedArmCChars);
  }
  assert.ok(pizza.effectiveOptions.optionsSource.includes("BRAIN-01"));
  assert.deepEqual(
    pizza.recommendedInputs.map((r) => [r.turnIndex, r.text]),
    [
      [1, "坐下来帮妹妹挑药。"],
      [2, "故意把一片好叶子挑出去。"],
    ]
  );
});

test("Batch 0 baseline export: 0 secrets, 24 reproducible requests, byte-identical shared context across Arms A/B/C/D", () => {
  const persisted = loadFrozenBatch0BaselineManifest();
  const { source, manifest: loaded } = getBatch0FrozenBaseline();
  assert.equal(source, persisted ? "frozen_manifest" : "live_generated");
  const archivedPath = new URL("../" + BATCH0_FROZEN_BASELINE_REL_PATH, import.meta.url);
  if (BATCH0_USES_ARCHIVE && existsSync(archivedPath)) {
    assert.deepEqual(loaded, JSON.parse(readFileSync(archivedPath, "utf-8")));
    assert.equal(source, "frozen_manifest");
  }
  assert.equal(loaded.baselineHash, BATCH0_USES_ARCHIVE ? "2289d0c0e520" : "bb19d1d570a6");
  assert.equal(/sk-[A-Za-z0-9]{12,}|AIza[A-Za-z0-9_-]{16,}/.test(JSON.stringify(loaded)), false);
  assert.equal(loaded.schema, "nde.batch0.frozen_baseline.v1");
  assert.equal(loaded.productionEngineVersion, "V5.3.3");
  assert.equal(loaded.frozenProseRequests.length, 24);

  // Verify Arms A/B/C/D for every (caseId, inputId) share byte-identical context/history/input (only <director_guidance> varies)
  const byGroup = new Map<string, Map<string, string>>();
  for (const req of loaded.frozenProseRequests) {
    const gid = `${req.caseId}__${req.inputId}`;
    if (!byGroup.has(gid)) byGroup.set(gid, new Map());
    byGroup.get(gid)!.set(req.arm, req.userPrompt);
    // Neutral history attribution: never blindly attribute assistant turns to charName
    assert.equal(req.userPrompt.includes("历史正文 / 旁白]"), true);
    assert.equal(req.userPrompt.includes("· 许岚 / 旁白]"), false);
    assert.equal(req.userPrompt.includes("· 沈宁 / 旁白]"), false);
  }
  assert.equal(byGroup.size, 6);
  for (const [, armMap] of byGroup) {
    const promptA = armMap.get("A")!;
    assert.equal(promptA.includes("<director_guidance"), false);
    for (const arm of ["B", "C", "D"] as const) {
      const promptX = armMap.get(arm)!;
      const startIdx = promptX.indexOf("\n\n<director_guidance");
      const endTag = "</director_guidance>";
      const endIdx = promptX.indexOf(endTag);
      assert.ok(startIdx > 0 && endIdx > startIdx, `Arm ${arm} must contain <director_guidance>...</director_guidance>`);
      const stripped = promptX.slice(0, startIdx) + promptX.slice(endIdx + endTag.length);
      assert.equal(stripped, promptA, `Arm ${arm} with <director_guidance> removed must be byte-identical to Arm A`);
    }
  }

  // Preserve archived request hashes when present, and pin the generated matrix independently.
  const rebuilt = buildBatch0FrozenBaselineManifest(loaded.frozenAt);
  assert.equal(rebuilt.baselineHash, loaded.baselineHash);
  assert.equal(rebuilt.frozenProseRequests.length, loaded.frozenProseRequests.length);
  for (let i = 0; i < loaded.frozenProseRequests.length; i += 1) {
    assert.equal(rebuilt.frozenProseRequests[i].cellId, loaded.frozenProseRequests[i].cellId);
    assert.equal(rebuilt.frozenProseRequests[i].requestHash, loaded.frozenProseRequests[i].requestHash);
  }
});

test("Batch 0 archive reader extracts only the visible block and fails on a missing block", () => {
  const dir = makeTempRoot();
  try {
    const path = join(dir, "sample.md");
    const heading = "### 原始可见返回\r\n";
    const appendix = "## 附录\r\n```text\r\n其他内容\r\n```";
    writeFileSync(path, heading + "```text\r\n测试用文\r\n```\r\n" + appendix);
    assert.equal(extractRawVisibleBrainOutputFromRef(path), "测试用文");
    writeFileSync(path, heading + appendix);
    assert.throws(() => extractRawVisibleBrainOutputFromRef(path), /原始可见返回/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Batch 0 manifest loader: absent, exported and incomplete local baselines", () => {
  const dir = makeTempRoot();
  try {
    const path = join(dir, BATCH0_FROZEN_BASELINE_REL_PATH);
    assert.equal(loadFrozenBatch0BaselineManifest(dir), null);
    const fresh = buildBatch0FrozenBaselineManifest();
    mkdirSync(join(dir, "eval"));
    writeFileSync(path, JSON.stringify(fresh));
    assert.deepEqual(loadFrozenBatch0BaselineManifest(dir), JSON.parse(JSON.stringify(fresh)));
    fresh.frozenProseRequests.pop();
    writeFileSync(path, JSON.stringify(fresh));
    assert.equal(loadFrozenBatch0BaselineManifest(dir), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Batch 0 preflight & high-cost guard: blocks prose.reuseBrain=true when expectedModel is empty unless confirmReuseBrain=true (0 HTTP)", async () => {
  const rootDir = makeTempRoot();
  const mock = await startMockOpenAiServer((_body, _hit, _req, res) => {
    sendOpenAiText(res, "mock-expensive-brain", "模拟正文输出");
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

    // Without confirmReuseBrain and without expectedModel -> blocked at preflight (0 HTTP)
    const prosePre = inspectRolePreflight(saved.config, "prose");
    assert.equal(prosePre.reusedBrain, true);
    assert.equal(prosePre.reuseBrainGuardBlocked, true);

    const runBlockedEmptyLock = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      onlyCellIds: ["R02_BRAIN_01__B01-IN2__A"],
      rootDir,
    });
    assert.equal(runBlockedEmptyLock.status, "failed_preflight");
    assert.equal(runBlockedEmptyLock.metrics.actualHttpDispatches, 0);
    assert.equal(mock.getHits(), 0);

    // Mismatched expectedModel -> also blocked (0 HTTP)
    const previewMismatch = previewBatch0Plan({
      pack: "prose_pivot_12",
      expectedProseModel: "mock-cheap-prose",
      rootDir,
    });
    assert.equal(previewMismatch.blockedByPreflight, true);

    const runMismatch = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      expectedProseModel: "mock-cheap-prose",
      rootDir,
    });
    assert.equal(runMismatch.status, "failed_preflight");
    assert.equal(mock.getHits(), 0);

    // With explicit confirmReuseBrain=true -> allowed
    const runConfirmed = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      onlyCellIds: ["R02_BRAIN_01__B01-IN2__A"],
      confirmReuseBrain: true,
      rootDir,
    });
    assert.equal(runConfirmed.status, "completed");
    assert.equal(mock.getHits(), 1);
  } finally {
    await mock.close();
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("Batch 0 pure-local 24-cell assembly: strictly 0 HTTP, reports missing cells when incomplete, assembles cleanly when 24/24 cached", async () => {
  const rootDir = makeTempRoot();
  const mock = await startMockOpenAiServer((_body, hit, _req, res) => {
    sendOpenAiText(res, "mock-prose-assemble", `【纯本地汇总测试正文#${hit}】午后廊檐微风轻拂。`);
  });

  try {
    saveEvalConfig(
      {
        prose: {
          reuseBrain: false,
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "",
          model: "mock-prose-assemble",
          allowAuthlessLocal: true,
        },
      },
      rootDir
    );

    // 1. Empty cache -> pure-local assemble fails cleanly with 24 missing cells and 0 HTTP
    const emptyAssemble = assembleBatch0Full24FromCache({
      expectedProseModel: "mock-prose-assemble",
      rootDir,
    });
    assert.equal(emptyAssemble.ok, false);
    assert.equal(emptyAssemble.actualHttpDispatches, 0);
    assert.equal(emptyAssemble.cachedCount, 0);
    assert.equal(emptyAssemble.missingCount, 24);
    assert.equal(emptyAssemble.missingCellIds.length, 24);
    assert.equal(mock.getHits(), 0);

    // 2. Run Pack 1 (12 pivot) only -> assemble still reports 12 missing and emits 0 HTTP
    await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      expectedProseModel: "mock-prose-assemble",
      rootDir,
    });
    assert.equal(mock.getHits(), 12);
    mock.resetHits();

    const partialAssemble = assembleBatch0Full24FromCache({
      expectedProseModel: "mock-prose-assemble",
      rootDir,
    });
    assert.equal(partialAssemble.ok, false);
    assert.equal(partialAssemble.cachedCount, 12);
    assert.equal(partialAssemble.missingCount, 12);
    assert.equal(mock.getHits(), 0);

    // 3. Run Pack 2 (12 followup) -> now pure-local assemble succeeds with 24/24 and 0 HTTP
    await runBatch0ProseCompare({
      pack: "prose_followup_12",
      expectedProseModel: "mock-prose-assemble",
      rootDir,
    });
    assert.equal(mock.getHits(), 12);
    mock.resetHits();

    const fullAssemble = assembleBatch0Full24FromCache({
      expectedProseModel: "mock-prose-assemble",
      blindSeed: "secret-seed-only-in-reveal",
      rootDir,
    });
    assert.equal(fullAssemble.ok, true);
    assert.equal(fullAssemble.actualHttpDispatches, 0);
    assert.equal(fullAssemble.cachedCount, 24);
    assert.equal(fullAssemble.missingCount, 0);
    assert.equal(fullAssemble.run?.assembledPureLocal, true);
    assert.equal(fullAssemble.run?.metrics.actualHttpDispatches, 0);
    assert.equal(fullAssemble.run?.metrics.cacheHits, 24);
    assert.equal(mock.getHits(), 0);

    // Blind packet neutrality & no blindSeed / no suggestive research labels / includes open subjective question
    const blind = renderBatch0BlindReviewMarkdown(fullAssemble.run!);
    assert.equal(blind.markdown.includes("secret-seed-only-in-reveal"), false);
    assert.equal(blind.markdown.includes("盲评随机种子"), false);
    assert.equal(blind.markdown.includes("BRAIN-01"), false);
    assert.equal(blind.markdown.includes("BRAIN-02"), false);
    assert.equal(blind.markdown.includes("BRAIN-07"), false);
    assert.equal(blind.markdown.includes("FR-109"), false);
    assert.equal(blind.markdown.includes("改名变体"), false);
    assert.equal(blind.markdown.includes("大披萨"), false);
    assert.equal(blind.markdown.includes("纵深重编"), false);
    assert.equal(blind.markdown.includes("给定收束态"), false);
    assert.equal(blind.markdown.includes("读完这一轮，你还想不想继续玩？为什么？"), true);
    assert.equal(blind.markdown.includes("历史正文 / 旁白"), true);
    assert.equal(blind.markdown.includes("旧屋廊下晒药"), true);

    // Reveal key DOES carry blindSeed
    const reveal = renderBatch0RevealKeyJson(fullAssemble.run!);
    assert.equal(reveal.json.includes("secret-seed-only-in-reveal"), true);
  } finally {
    await mock.close();
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("Batch 0 truncation & actual-model consistency: marks incomplete/model_mismatch, preserves text/stats, excludes from cache & blind review, allows legitimate dated aliases", async () => {
  // Unit checks for alias vs mismatch
  assert.equal(checkActualModelConsistency("gpt-4o", "gpt-4o", true).status, "exact");
  assert.equal(checkActualModelConsistency("gpt-4o", "gpt-4o-2024-11-20", true).status, "alias_compatible");
  assert.equal(checkActualModelConsistency("gpt-4o", "gpt-4o-mini", true).status, "mismatch");
  assert.equal(checkActualModelConsistency("gemini-2.5-pro", "gemini-2.5-flash", true).status, "mismatch");
  assert.equal(checkActualModelConsistency("gpt-4o", "unknown", false).status, "unknown");

  const rootDir = makeTempRoot();
  const mock = await startMockOpenAiServer((_body, hit, _req, res) => {
    if (hit === 1) {
      // Cell A: truncated at length
      sendOpenAiText(res, "mock-prose-check", "写到一半突然被截断的正文内容……", "length");
      return;
    }
    if (hit === 2) {
      // Cell B: upstream returned wrong model tier
      sendOpenAiText(res, "mock-prose-check-mini", "这是错误低配模型生成的正文。", "stop");
      return;
    }
    if (hit === 3) {
      // Cell C: legitimate dated alias
      sendOpenAiText(res, "mock-prose-check-20250514", "这是合法日期快照别名返回的完整正文。", "stop");
      return;
    }
    // Cell D: exact normal response
    sendOpenAiText(res, "mock-prose-check", "这是正常完整正文。", "stop");
  });

  try {
    saveEvalConfig(
      {
        prose: {
          reuseBrain: false,
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "",
          model: "mock-prose-check",
          allowAuthlessLocal: true,
        },
      },
      rootDir
    );

    const cells = [
      "R02_BRAIN_01__B01-IN2__A",
      "R02_BRAIN_01__B01-IN2__B",
      "R02_BRAIN_01__B01-IN2__C",
      "R02_BRAIN_01__B01-IN2__D",
    ];
    const run = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      onlyCellIds: cells,
      expectedProseModel: "mock-prose-check",
      rootDir,
    });

    assert.equal(mock.getHits(), 4); // No auto-retry on truncation or mismatch
    assert.equal(run.status, "partial");
    assert.equal(run.metrics.incompleteUnits, 1);
    assert.equal(run.metrics.modelMismatchUnits, 1);
    assert.equal(run.metrics.okUnits, 2);
    // Pricing unconfigured (null): must NOT report estCostUsd === 0
    assert.equal(run.metrics.costKnown, false);
    assert.equal(run.metrics.estCostUsd, null);
    assert.equal(run.metrics.unknownCostDispatches, 4);

    assert.equal(run.proseCells![0].status, "incomplete");
    assert.equal(run.proseCells![0].truncated, true);
    assert.equal(run.proseCells![0].proseText.includes("截断"), true);
    assert.equal(run.proseCells![1].status, "model_mismatch");
    assert.equal(run.proseCells![1].modelConsistency, "mismatch");
    assert.equal(run.proseCells![1].proseText.includes("错误低配模型"), true);
    assert.equal(run.proseCells![2].status, "ok");
    assert.equal(run.proseCells![2].modelConsistency, "alias_compatible");
    assert.equal(run.proseCells![3].status, "ok");
    assert.equal(run.proseCells![3].modelConsistency, "exact");

    // Truncated & mismatched cells must NOT be cached
    const pre = previewBatch0Plan({
      pack: "prose_pivot_12",
      onlyCellIds: cells,
      cachePolicy: "reuse_cached_ok",
      expectedProseModel: "mock-prose-check",
      rootDir,
    });
    assert.equal(pre.cacheHitUnits, 2);

    // Blind review packet must exclude incomplete and model_mismatch texts
    const blind = renderBatch0BlindReviewMarkdown(run);
    assert.equal(blind.markdown.includes("写到一半突然被截断的正文内容"), false);
    assert.equal(blind.markdown.includes("这是错误低配模型生成的正文"), false);
    assert.equal(blind.markdown.includes("已排除出正常文学盲评"), true);
    assert.equal(blind.markdown.includes("这是合法日期快照别名返回的完整正文"), true);
  } finally {
    await mock.close();
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("Batch 0 budget inheritance & maxBudgetUsd hard stop: inherits config.execution limits and stops when priced cost hits cap", async () => {
  const rootDir = makeTempRoot();
  const mock = await startMockOpenAiServer((_body, hit, _req, res) => {
    sendOpenAiText(res, "mock-priced-prose", `计费正文#${hit}`);
  });

  try {
    saveEvalConfig(
      {
        prose: {
          reuseBrain: false,
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "",
          model: "mock-priced-prose",
          // 180 prompt + 95 completion at $500/1M => $0.1375 per call (within config-store <=500 limit)
          inputUsdPer1M: 500,
          outputUsdPer1M: 500,
          allowAuthlessLocal: true,
        },
        execution: {
          maxCallsPerRun: 9,
          maxBudgetUsd: 0.25, // allows 2 calls ($0.275 >= $0.25 -> stops before 3rd call)
        },
      },
      rootDir
    );

    const preview = previewBatch0Plan({
      pack: "prose_pivot_12",
      expectedProseModel: "mock-priced-prose",
      rootDir,
    });
    assert.equal(preview.executionBudget.maxCalls, 9);
    assert.equal(preview.executionBudget.maxCallsSource, "inherited");
    assert.equal(preview.executionBudget.maxBudgetUsd, 0.25);
    assert.equal(preview.executionBudget.maxBudgetUsdSource, "inherited");

    const run = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      cachePolicy: "force_resample",
      expectedProseModel: "mock-priced-prose",
      rootDir,
    });
    assert.equal(run.status, "partial");
    assert.equal(run.metrics.actualHttpDispatches, 2);
    assert.equal(run.metrics.skippedBudgetUnits, 10);
    assert.equal(run.metrics.costKnown, true);
    assert.ok((run.metrics.estCostUsd || 0) >= 0.25);
    assert.equal(mock.getHits(), 2);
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

    mode = "redirect";
    const rRedirect = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      onlyCellIds: singleCell,
      rootDir,
    });
    assert.equal(mock.getHits(), 1);
    assert.equal(rRedirect.proseCells![0].status, "failed");
    assert.equal(rRedirect.proseCells![0].blockedRedirect, true);

    mock.resetHits();
    mode = "error500";
    const r500 = await runBatch0ProseCompare({
      pack: "prose_pivot_12",
      onlyCellIds: singleCell,
      rootDir,
    });
    assert.equal(mock.getHits(), 1);
    assert.equal(r500.proseCells![0].status, "failed");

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

test("Batch 0 maxCalls cap & manual AbortSignal stop cleanly", async () => {
  const rootDir = makeTempRoot();
  const abortController = new AbortController();
  const mock = await startMockOpenAiServer((_body, hit, _req, res) => {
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

test("Batch 0 Sync Replay: hard-stops on natural Brain wakeup (0 Brain), supports counterfactual continue, does NOT fabricate exposure by default, and separates SYNC-R5 vs SYNC-R5-CF", async () => {
  const rootDir = makeTempRoot();
  const mock = await startMockOpenAiServer((body, _hit, _req, res) => {
    const msgs = Array.isArray(body.messages) ? body.messages : [];
    const userText = String((msgs[msgs.length - 1] as { content?: string })?.content || "");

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

    const rStop = await runBatch0SyncReplay({
      chainIds: ["SYNC-R1"],
      expectedSyncModel: "mock-sync",
      stopOnBrainWakeup: true,
      rootDir,
    });
    assert.equal(rStop.status, "completed");
    assert.equal(rStop.metrics.syncHttpDispatches, 1);
    assert.equal(rStop.metrics.brainHttpDispatches, 0);
    assert.equal(rStop.syncChains![0].turns[0].exposureMode, "no_fabricated_exposure");
    assert.equal(rStop.syncChains![0].turns[0].simulatedExposedSparkIds, undefined);
    // Default does NOT fabricate shownCount increments
    const beforeShown = rStop.syncChains![0].turns[0].sparksBeforeSummary.map((s) => s.shownCount || 0);
    const afterShown = rStop.syncChains![0].turns[0].sparksAfterSummary.map((s) => s.shownCount || 0);
    assert.deepEqual(afterShown, beforeShown);

    // Explicit simulateD0Exposure=true marks simulated exposure separately
    mock.resetHits();
    const rSim = await runBatch0SyncReplay({
      chainIds: ["SYNC-R1"],
      expectedSyncModel: "mock-sync",
      stopOnBrainWakeup: true,
      simulateD0Exposure: true,
      rootDir,
    });
    assert.equal(rSim.syncChains![0].turns[0].exposureMode, "simulated_d0_exposure");
    assert.ok(Array.isArray(rSim.syncChains![0].turns[0].simulatedExposedSparkIds));

    // SYNC-R5-CF (controlled counterfactual override) observes Converged cross-scene no improv_seed
    mock.resetHits();
    const r5cf = await runBatch0SyncReplay({
      chainIds: ["SYNC-R5-CF"],
      stopOnBrainWakeup: true,
      rootDir,
    });
    assert.equal(r5cf.syncChains![0].stateOrigin, "controlled_counterfactual_override");
    const t1 = r5cf.syncChains![0].turns[0];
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

test("Batch 0 Small-Pizza: real incrementShownSparks timing, concurrent mutex (0 extra HTTP), Sync failure blocks next turn, explicit retry-sync (0 prose HTTP, no double shownCount)", async () => {
  const rootDir = makeTempRoot();
  let syncCalls = 0;
  let failNextSync = false;
  let proseDelayMs = 0;

  const mockProse = await startMockOpenAiServer((_body, hit, _req, res) => {
    const reply = () =>
      sendOpenAiText(
        res,
        "mock-pizza-prose",
        `【小披萨第${hit}轮正文】沈宁眉眼弯了一下，顺手把竹筛往哥哥这边挪半寸。`
      );
    if (proseDelayMs > 0) {
      setTimeout(reply, proseDelayMs);
    } else {
      reply();
    }
  });
  const mockSync = await startMockOpenAiServer((_body, _hit, _req, res) => {
    syncCalls += 1;
    if (failNextSync) {
      failNextSync = false;
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "sync transient failure" } }));
      return;
    }
    sendOpenAiText(
      res,
      "mock-pizza-sync",
      JSON.stringify({
        consumed_spark_ids: [],
        expired_spark_ids: [],
        in_progress_spark_ids: ["SP_386_2"],
        intensity: "calm",
        scene_shifted: false,
        player_stance: "investing",
        improv_seed: "",
        next_stage_mode: "play_picks",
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

    // 1. Concurrent duplicate step on the same session: second request rejected synchronously with SESSION_BUSY and 0 extra HTTP
    proseDelayMs = 80;
    const [resA, resB] = await Promise.all([
      stepSmallPizzaSession({
        sessionId: session.sessionId,
        playerInput: "坐下来帮妹妹挑药。",
        expectedProseModel: "mock-pizza-prose",
        expectedSyncModel: "mock-pizza-sync",
        rootDir,
      }),
      stepSmallPizzaSession({
        sessionId: session.sessionId,
        playerInput: "并发重复点击测试。",
        expectedProseModel: "mock-pizza-prose",
        expectedSyncModel: "mock-pizza-sync",
        rootDir,
      }),
    ]);
    proseDelayMs = 0;

    assert.equal(resA.ok, true);
    assert.equal(resB.ok, false);
    if (!resB.ok) assert.equal(resB.errorCode, "SESSION_BUSY");
    assert.equal(mockProse.getHits(), 1);
    assert.equal(mockSync.getHits(), 1);

    // Verify incrementShownSparks incremented shownCount for selected sparks on Turn 1
    if (resA.ok) {
      assert.ok(resA.turn.stagedShownSparkIds.length > 0);
      for (const sid of resA.turn.stagedShownSparkIds) {
        const sp = resA.turn.sparksAfter.find((x) => x.id === sid);
        assert.ok(sp && sp.shownCount >= 1, `Spark ${sid} shownCount should increment to >= 1`);
      }
    }

    // 2. Turn 2: Prose succeeds, Sync fails -> must preserve prose, set pendingSyncRetry, block next step, and support Sync-only retry without double-counting shownCount
    failNextSync = true;
    const t2Fail = await stepSmallPizzaSession({
      sessionId: session.sessionId,
      playerInput: "故意把一片好叶子挑出去。",
      expectedProseModel: "mock-pizza-prose",
      expectedSyncModel: "mock-pizza-sync",
      rootDir,
    });
    assert.equal(t2Fail.ok, true);
    if (t2Fail.ok) {
      assert.equal(t2Fail.turn.proseStatus, "ok");
      assert.equal(t2Fail.turn.syncStatus, "failed");
      assert.equal(t2Fail.turn.settled, false);
      assert.ok(t2Fail.session.pendingSyncRetry);
      assert.equal(t2Fail.session.currentFloor, 388); // NOT advanced to 390 while unsettled!
    }
    const proseHitsBeforeRetry = mockProse.getHits();
    const syncHitsBeforeRetry = mockSync.getHits();

    // Attempting Turn 3 while Turn 2 Sync is pending MUST fail with PENDING_SYNC_RETRY and 0 HTTP
    const blockedNext = await stepSmallPizzaSession({
      sessionId: session.sessionId,
      playerInput: "试图跳过未结算轮次继续。",
      rootDir,
    });
    assert.equal(blockedNext.ok, false);
    if (!blockedNext.ok) assert.equal(blockedNext.errorCode, "PENDING_SYNC_RETRY");
    assert.equal(mockProse.getHits(), proseHitsBeforeRetry);
    assert.equal(mockSync.getHits(), syncHitsBeforeRetry);

    // Explicit manual Sync-only retry: 0 Prose HTTP, 1 Sync HTTP, commits floor 390, does NOT double-count shownCount!
    const retried = await retrySmallPizzaSync({
      sessionId: session.sessionId,
      expectedSyncModel: "mock-pizza-sync",
      rootDir,
    });
    assert.equal(retried.ok, true);
    assert.equal(mockProse.getHits(), proseHitsBeforeRetry); // 0 Prose HTTP!
    assert.equal(mockSync.getHits(), syncHitsBeforeRetry + 1); // Exactly 1 Sync HTTP!
    if (retried.ok && resA.ok) {
      assert.equal(retried.turn.settled, true);
      assert.equal(retried.turn.syncStatus, "ok");
      assert.equal(retried.turn.syncRetryCount, 1);
      assert.equal(retried.session.pendingSyncRetry, null);
      assert.equal(retried.session.currentFloor, 390);
      // Verify shownCount only incremented once for floor 390 (not twice!)
      for (const sid of retried.turn.stagedShownSparkIds) {
        const beforeCount: number = resA.turn.sparksAfter.find((x) => x.id === sid)?.shownCount || 0;
        const afterCount: number = retried.turn.sparksAfter.find((x) => x.id === sid)?.shownCount || 0;
        assert.equal(afterCount, beforeCount + 1, `Spark ${sid} shownCount must increment exactly once on retry`);
      }
      const md = renderSmallPizzaReportMarkdown(retried.session);
      assert.equal(md.markdown.includes("Brain=0"), true);
    }
  } finally {
    await mockProse.close();
    await mockSync.close();
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("Batch 0 Express API routes: catalog, frozen baseline export, pure-local assemble, prose run, separated exports, pizza mutex & retry-sync, and bad-ID validation", async () => {
  const { createApp } = await import("../server.ts");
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
    const hasManifest = loadFrozenBatch0BaselineManifest() !== null;
    assert.equal(catJson.catalog.frozenBaseline.present, hasManifest);

    // Frozen baseline export endpoint
    const baseRes = await fetch(`${apiBase}/api/eval/batch0/baseline`);
    assert.equal(baseRes.status, 200);
    const baseJson = (await baseRes.json()) as {
      ok: boolean;
      source: string;
      manifest: { frozenProseRequests: unknown[] };
    };
    assert.equal(baseJson.ok, true);
    assert.equal(baseJson.source, hasManifest ? "frozen_manifest" : "live_generated");
    assert.equal(baseJson.manifest.frozenProseRequests.length, 24);

    // Pure-local assemble endpoint returns missing cells with 0 HTTP
    const asmRes = await fetch(`${apiBase}/api/eval/batch0/prose/assemble`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expectedProseModel: "mock-api-prose" }),
    });
    assert.equal(asmRes.status, 200);
    const asmJson = (await asmRes.json()) as {
      ok: boolean;
      actualHttpDispatches: number;
      missingCount: number;
    };
    assert.equal(asmJson.ok, false);
    assert.equal(asmJson.actualHttpDispatches, 0);
    assert.equal(asmJson.missingCount, 24);
    assert.equal(mock.getHits(), 0);

    // Run 4 cells via API syncWait and export neutral blind packet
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
    assert.equal(blindJson.content.includes("读完这一轮，你还想不想继续玩？为什么？"), true);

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

