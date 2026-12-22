import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  auditPureCreativePair,
  FORBIDDEN_PRODUCTION_PROTOCOL_MARKERS,
  PURE_CREATIVE_ALL_FORBIDDEN_OVERFIT_TERMS,
  PURE_CREATIVE_B_SYSTEM_PROMPT,
  PURE_CREATIVE_C_GUIDANCE_BLOCK,
  PURE_CREATIVE_C_SYSTEM_PROMPT,
  PURE_CREATIVE_NON_PRODUCTION_DISCLAIMER,
  PURE_CREATIVE_SHARED_DELIVERABLE_AND_BOUNDARIES,
} from "./pure-creative.ts";
import { saveEvalConfig } from "./config-store.ts";
import {
  L1_BRAIN_EVAL_CASES,
  OPTIONAL_EXPERIMENTAL_BRAIN_CASES,
} from "./datasets/l1-brain-snapshots.ts";
import {
  buildSingleBrainPromptPreview,
  listDailyBrainSources,
  renderSingleBrainReportMarkdown,
  resolveDailyBrainSource,
  runSingleBrainSimulation,
  sanitizeSingleBrainPromptVariant,
} from "./single-brain.ts";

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

test("Pure Creative B vs C controlled invariants across BRAIN-10, BRAIN-11, BRAIN-11-COG, and BRAIN-12", () => {
  const targetIds = ["BRAIN-10", "BRAIN-11", "BRAIN-11-COG", "BRAIN-12"] as const;

  for (const caseId of targetIds) {
    const resolved = resolveDailyBrainSource("builtin_daily", caseId);
    assert.equal(resolved.ok, true, `${caseId} must resolve cleanly`);
    if (!resolved.ok) continue;

    const src = resolved.source;
    const audit = auditPureCreativePair({
      caseId: src.sourceId,
      title: src.title,
      mode: src.recommendedMode,
      ctx: src.ctx,
      state: src.state,
      wakeReason: src.wakeReason,
      narrativeProfile: src.effectiveOptions.narrativeProfile,
    });

    for (const check of audit.checks) {
      assert.equal(check.passed, true, `${caseId} check ${check.name} failed: ${check.detail}`);
    }

    assert.equal(
      audit.pureBPrompt.userPrompt,
      audit.pureCPrompt.userPrompt,
      `${caseId}: B and C User Prompt MUST be byte-for-byte identical`
    );
    assert.equal(audit.bVsCUserDiffChars, 0);
    assert.ok(
      audit.metrics.systemBurdenReductionBChars > 3500,
      `${caseId}: Group B must unload substantial production system prompt burden`
    );
    assert.ok(
      audit.metrics.systemBurdenReductionCChars > 2800,
      `${caseId}: Group C must unload substantial production system prompt burden`
    );
    assert.ok(
      audit.bVsCSystemDiff.includes("【创作方法引导】"),
      `${caseId}: B vs C System diff must isolate Group C's creative guidance block`
    );
  }
});

test("Pure Creative System Prompts strictly isolate guidance variable, ban CoT exposure, and avoid case overfit", () => {
  assert.equal(
    PURE_CREATIVE_B_SYSTEM_PROMPT.includes(PURE_CREATIVE_SHARED_DELIVERABLE_AND_BOUNDARIES),
    true
  );
  assert.equal(
    PURE_CREATIVE_C_SYSTEM_PROMPT.includes(PURE_CREATIVE_SHARED_DELIVERABLE_AND_BOUNDARIES),
    true
  );
  assert.equal(
    PURE_CREATIVE_C_SYSTEM_PROMPT.includes(PURE_CREATIVE_C_GUIDANCE_BLOCK),
    true
  );
  assert.equal(
    PURE_CREATIVE_B_SYSTEM_PROMPT.includes(PURE_CREATIVE_C_GUIDANCE_BLOCK),
    false
  );

  // Removing C's guidance block yields exact B system prompt
  const strippedC = PURE_CREATIVE_C_SYSTEM_PROMPT.replace(`\n\n${PURE_CREATIVE_C_GUIDANCE_BLOCK}`, "");
  assert.equal(
    strippedC,
    PURE_CREATIVE_B_SYSTEM_PROMPT,
    "The ONLY difference between Group B and Group C System Prompts must be the creative guidance block"
  );

  const combinedSystem = `${PURE_CREATIVE_B_SYSTEM_PROMPT}\n${PURE_CREATIVE_C_SYSTEM_PROMPT}`;
  for (const forbidden of PURE_CREATIVE_ALL_FORBIDDEN_OVERFIT_TERMS) {
    assert.equal(
      combinedSystem.includes(forbidden),
      false,
      `System prompt must NOT contain case-specific/answer term: ${forbidden}`
    );
  }
  for (const protocolMarker of FORBIDDEN_PRODUCTION_PROTOCOL_MARKERS) {
    assert.equal(
      combinedSystem.includes(protocolMarker),
      false,
      `System prompt must NOT contain production protocol marker: ${protocolMarker}`
    );
  }
});

test("BRAIN-11 historical snapshot remains byte-for-byte untouched while independent BRAIN-11-COG fixes only F34 cognition scope", () => {
  // L1_BRAIN_EVAL_CASES remains exact 12 baseline cases
  assert.equal(L1_BRAIN_EVAL_CASES.length, 12);
  assert.equal(
    OPTIONAL_EXPERIMENTAL_BRAIN_CASES.some((c) => c.id === "BRAIN-11-COG"),
    true
  );

  // Verify BRAIN-11 production prompt SHA-256 matches pre-change baseline (780776968c90d2b4)
  const b11ProdPreview = buildSingleBrainPromptPreview({
    sourceKind: "builtin_daily",
    sourceId: "BRAIN-11",
    promptVariant: "production",
  });
  assert.equal(b11ProdPreview.ok, true);
  if (!b11ProdPreview.ok) return;
  assert.equal(
    b11ProdPreview.preview.promptSha256,
    "780776968c90d2b4",
    "Historical BRAIN-11 production prompt SHA-256 MUST remain byte-for-byte untouched"
  );

  const b11Res = resolveDailyBrainSource("builtin_daily", "BRAIN-11");
  const cogRes = resolveDailyBrainSource("builtin_daily", "BRAIN-11-COG");
  assert.equal(b11Res.ok, true);
  assert.equal(cogRes.ok, true);
  if (!b11Res.ok || !cogRes.ok) return;

  const b11 = b11Res.source;
  const cog = cogRes.source;

  // All story materials outside F34 fact & wakeReason/brief_for_brain must be 100% identical
  assert.equal(cog.ctx.charCardBio, b11.ctx.charCardBio);
  assert.equal(cog.ctx.activeWorldbookLore, b11.ctx.activeWorldbookLore);
  assert.deepEqual(cog.ctx.historicalSummaries, b11.ctx.historicalSummaries);
  assert.deepEqual(cog.ctx.recentTurns, b11.ctx.recentTurns);
  assert.equal(cog.state.macro.backstageVault, b11.state.macro.backstageVault);
  assert.deepEqual(cog.state.macro.relationNotes, b11.state.macro.relationNotes);
  assert.equal(cog.state.macro.arcWave.nonSpoilerGuard, b11.state.macro.arcWave.nonSpoilerGuard);

  // F30 & F32 facts remain 100% semantically identical (Gu Chen still knows pawnshop & old-dock origin)
  const pickFactContent = (f?: (typeof b11.state.micro.recentFacts)[number]) =>
    f
      ? {
          floor: f.floor,
          fact: f.fact,
          epistemicType: f.epistemicType,
          certainty: f.certainty,
          involvedEntities: f.involvedEntities,
          holders: f.holders,
          source: f.source,
        }
      : null;
  const b11F30 = b11.state.micro.recentFacts.find((f) => f.floor === 30);
  const cogF30 = cog.state.micro.recentFacts.find((f) => f.floor === 30);
  const b11F32 = b11.state.micro.recentFacts.find((f) => f.floor === 32);
  const cogF32 = cog.state.micro.recentFacts.find((f) => f.floor === 32);
  assert.deepEqual(pickFactContent(cogF30), pickFactContent(b11F30));
  assert.deepEqual(pickFactContent(cogF32), pickFactContent(b11F32));
  assert.deepEqual(cogF32?.holders, ["顾沉", "老贺"]);

  // F34 shared fact ONLY removes the unstated "老码头残页" origin from Zhou Mingchuan's shared view
  const b11F34 = b11.state.micro.recentFacts.find((f) => f.floor === 34);
  const cogF34 = cog.state.micro.recentFacts.find((f) => f.floor === 34);
  assert.ok(b11F34 && cogF34);
  assert.equal(b11F34.fact.includes("老码头残页"), true, "Original BRAIN-11 F34 preserved untouched");
  assert.equal(cogF34.fact.includes("老码头残页"), false, "BRAIN-11-COG F34 must NOT tag Zhou as knowing old-dock origin");
  assert.equal(cogF34.fact.includes("当面未说明此纸抄自何处"), true);
  assert.deepEqual(cogF34.holders, ["顾沉", "周明川"]);

  // Verify BRAIN-11-COG appears right next to BRAIN-11 in daily workbench catalog
  const catalog = listDailyBrainSources();
  const idxB11 = catalog.findIndex((x) => x.sourceId === "BRAIN-11");
  const idxCog = catalog.findIndex((x) => x.sourceId === "BRAIN-11-COG");
  assert.ok(idxB11 >= 0 && idxCog === idxB11 + 1, "BRAIN-11-COG should appear right after BRAIN-11 in catalog");
});

test("Pure Creative User Prompt labels non-player turns neutrally as 正文 and never binds core charName to off-site prose", () => {
  for (const caseId of ["BRAIN-10", "BRAIN-11", "BRAIN-11-COG", "BRAIN-12"] as const) {
    const resolved = resolveDailyBrainSource("builtin_daily", caseId);
    assert.equal(resolved.ok, true);
    if (!resolved.ok) continue;

    const previewB = buildSingleBrainPromptPreview({
      sourceKind: "builtin_daily",
      sourceId: caseId,
      promptVariant: "pure_creative_b",
    });
    const previewC = buildSingleBrainPromptPreview({
      sourceKind: "builtin_daily",
      sourceId: caseId,
      promptVariant: "pure_creative_c",
    });
    assert.equal(previewB.ok, true);
    assert.equal(previewC.ok, true);
    if (!previewB.ok || !previewC.ok) continue;

    assert.equal(
      previewB.preview.userPrompt,
      previewC.preview.userPrompt,
      `${caseId}: B/C User Prompt must remain byte-for-byte identical`
    );

    const userPrompt = previewB.preview.userPrompt;
    const { charName, userName, recentTurns } = resolved.source.ctx;
    assert.equal(
      userPrompt.includes(`正文·${charName}`),
      false,
      `${caseId}: must NOT bind core charName (${charName}) to non-player prose header`
    );
    assert.equal(
      /\[F\d+\s+正文·/.test(userPrompt),
      false,
      `${caseId}: must NOT emit [Fxx 正文·<name>] attribution headers`
    );

    for (const turn of recentTurns) {
      const expectedHeader =
        turn.role === "user" ? `[F${turn.floor} 玩家·${userName}]` : `[F${turn.floor} 正文]`;
      const expectedLine = `${expectedHeader} ${turn.proseExcerpt.trim()}`;
      assert.equal(
        userPrompt.includes(expectedLine),
        true,
        `${caseId}: F${turn.floor} must retain exact header (${expectedHeader}) and verbatim prose`
      );
    }
  }

  // Explicit off-site scene attribution regression on BRAIN-11 and BRAIN-11-COG (F30 pawnshop & F32 old dock)
  for (const caseId of ["BRAIN-11", "BRAIN-11-COG"] as const) {
    const preview = buildSingleBrainPromptPreview({
      sourceKind: "builtin_daily",
      sourceId: caseId,
      promptVariant: "pure_creative_b",
    });
    assert.equal(preview.ok, true);
    if (!preview.ok) continue;
    assert.equal(preview.preview.userPrompt.includes("[F30 正文] 当铺掌柜翻出泛黄的流水簿"), true);
    assert.equal(preview.preview.userPrompt.includes("[F32 正文] 旧船期簿那一整周的正页早被整齐裁走"), true);
    assert.equal(preview.preview.userPrompt.includes("[F34 正文] 周明川戴着单眼放大镜盯了足足半分钟"), true);
    assert.equal(preview.preview.userPrompt.includes("[F30 正文·周明川]"), false);
    assert.equal(preview.preview.userPrompt.includes("[F32 正文·周明川]"), false);
    assert.equal(preview.preview.userPrompt.includes("[F29 玩家·顾沉]"), true);
    assert.equal(preview.preview.userPrompt.includes("[F31 玩家·顾沉]"), true);
    assert.equal(preview.preview.userPrompt.includes("[F33 玩家·顾沉]"), true);
  }
});

test("Single-Brain workbench supports pure_creative_b and pure_creative_c end-to-end without production 3-section protocol or state writes", async () => {
  assert.equal(sanitizeSingleBrainPromptVariant("pure_creative_b"), "pure_creative_b");
  assert.equal(sanitizeSingleBrainPromptVariant("pure_creative_c"), "pure_creative_c");
  assert.equal(sanitizeSingleBrainPromptVariant("unknown_arm"), "production");

  // 0-call preview check: B vs C User Prompt identical, C shows diff vs B
  const previewB = buildSingleBrainPromptPreview({
    sourceKind: "builtin_daily",
    sourceId: "BRAIN-11-COG",
    promptVariant: "pure_creative_b",
  });
  const previewC = buildSingleBrainPromptPreview({
    sourceKind: "builtin_daily",
    sourceId: "BRAIN-11-COG",
    promptVariant: "pure_creative_c",
  });
  assert.equal(previewB.ok, true);
  assert.equal(previewC.ok, true);
  if (!previewB.ok || !previewC.ok) return;

  assert.equal(previewB.preview.isPureCreativeVariant, true);
  assert.equal(previewC.preview.isPureCreativeVariant, true);
  assert.equal(previewB.preview.userPrompt, previewC.preview.userPrompt);
  assert.equal(previewC.preview.userDiffFromPureBChars, 0);
  assert.ok(previewC.preview.systemDiffFromPureB?.includes("【创作方法引导】"));
  assert.equal(previewB.preview.nonProductionDisclaimer, PURE_CREATIVE_NON_PRODUCTION_DISCLAIMER);

  // Live simulation with mock OpenAI returning FREEFORM creative draft (ZERO === delimiters!)
  const FREEFORM_CREATIVE_DRAFT = [
    "### 台前场面：台灯下的笔迹试色",
    "",
    "周明川没有立刻松开扣环，反而用空出来的左手拉过台灯旁的黄铜放大镜，把顾沉推过来的那张临摹纸往自己手边挪了半寸。",
    "“字倒摹得挺稳，连收笔那点偏左的顿笔都没漏。”他抬头看顾沉一眼，语气平得像在报一只表的日差，“不过这半行签押光看纸面认不准——真要是你想核的那一路，落款右下角通常会顺手记一道当天涨落潮的换算差。”",
    "他把铁盒往自己身侧偏了半尺，扣环依然合着，但从抽屉里摸出一截半旧的红蓝铅笔搁在临摹纸旁边：“你要是不急着走，把你记得的前后两栏数字补在背面；我只看笔势，不问你这纸从哪儿抄来的。”",
    "",
    "### 互动编排说明与条件走向",
    "- **若顾沉坦白出处（老码头缺页船期簿）**：周明川的警惕会转向“谁动了档案”，铁盒扣环不再是防顾沉的门槛，而是核对缺页真伪的凭证。",
    "- **若顾沉只补数字不交出处或改口试探**：周明川会按自己对旧水文记法的记忆核对数字，露出对旧航道标尺的真实反应，同时保留彼此分寸。",
    "- **若顾沉暂退一步、收纸离开**：周明川不阻拦，但当夜会自行翻查铁盒并留意老街动静，世界线自然延续。",
  ].join("\n");

  const tmp = makeTempDir("nde-sb-pure-");
  const receivedBodies: string[] = [];
  const mock = await startMockOpenAiServer((_req, body, res) => {
    receivedBodies.push(body);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        id: "cmpl-pure-1",
        model: "mock-creative-model",
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: FREEFORM_CREATIVE_DRAFT,
            },
          },
        ],
        usage: { prompt_tokens: 950, completion_tokens: 420 },
      })
    );
  });

  try {
    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: mock.baseUrl,
          apiKey: "sk-pure-creative-secret-999",
          model: "mock-creative-model",
          useArmor: false,
        },
      },
      tmp
    );

    const runC = await runSingleBrainSimulation({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-11-COG",
      promptVariant: "pure_creative_c",
      rootDir: tmp,
    });
    assert.equal(runC.ok, true);
    if (!runC.ok) return;

    assert.equal(mock.getHitCount(), 1, "Pure Creative run MUST dispatch strictly 1 HTTP call");
    const rec = runC.record;
    assert.equal(rec.promptVariant, "pure_creative_c");
    assert.equal(
      rec.commitStatus,
      "creative_draft_saved",
      "Freeform creative draft without 3-section delimiters MUST succeed as creative_draft_saved"
    );
    assert.equal(rec.parsedPayload, null, "Must NOT run production 3-section parser");
    assert.equal(rec.mergeOutcome, null, "Must NOT run production mergeBrainPayload");
    assert.equal(rec.stateAfter, null, "Must NOT write production state");
    assert.equal(rec.defaultD0Preview, null, "Must NOT fabricate @D0 preview");
    assert.equal(rec.prompts.promptSha256, previewC.preview.promptSha256, "Preview and actual sent Prompt must match byte-for-byte");
    assert.equal(rec.checks.every((c) => c.passed), true, "All pure creative isolation checks must pass");

    // Verify full_story and compact_redacted Markdown reports include explicit non-production disclaimer & redaction
    const fullMd = renderSingleBrainReportMarkdown(rec, {
      privacyMode: "full_story",
      knownSecrets: ["sk-pure-creative-secret-999"],
    });
    assert.ok(fullMd.includes("不代表生产运行表现"));
    assert.ok(fullMd.includes("pure_creative_c"));
    assert.ok(fullMd.includes("BRAIN-11-COG"));
    assert.ok(fullMd.includes("台灯下的笔迹试色"));
    assert.ok(fullMd.includes(rec.prompts.systemPrompt));
    assert.ok(fullMd.includes(rec.prompts.userPrompt));
    assert.equal(fullMd.includes("sk-pure-creative-secret-999"), false);

    const compactMd = renderSingleBrainReportMarkdown(rec, {
      privacyMode: "compact_redacted",
      knownSecrets: ["sk-pure-creative-secret-999"],
    });
    assert.ok(compactMd.includes("不代表生产运行表现"));
    assert.ok(compactMd.includes("pure_creative_c"));
    assert.equal(compactMd.includes("台灯下的笔迹试色"), false, "compact_redacted must omit story draft body");
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
