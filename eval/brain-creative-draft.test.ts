import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "../nde-v5/prompts.ts";
import { clonePlain } from "../nde-v5/state.ts";
import {
  ANTI_OVERFIT_FORBIDDEN_TERMS,
  applyBrainCreativeDraftToPromptPair,
  applyBrainCreativeDraftV2ToPromptPair,
  BRAIN_CREATIVE_DRAFT_V1_ID,
  BRAIN_CREATIVE_DRAFT_V2_ID,
  buildBrainCreativeDraftComparisonForCase,
  buildBrainCreativeDraftComparisonFromInputs,
  C04_LENS_CANDIDATE_REPLACEMENT,
  C04_LENS_HEADER_ANCHOR,
  computeReadableLineDiff,
  formatCaseComparisonReport,
  formatSuiteSummaryReport,
  PROMPT_TAIL_ANCHOR,
  PROTOCOL_DELIMITERS,
  replaceUniqueAnchor,
  runBuiltinCreativeDraftSuite,
  SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V1,
  SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2,
  SYSTEM_STEP2_TARGET_ANCHOR,
} from "./brain-creative-draft.ts";
import { saveEvalConfig } from "./config-store.ts";
import {
  buildSingleBrainPromptPreview,
  previewD0BranchFromMergedState,
  renderSingleBrainReportMarkdown,
  resolveDailyBrainSource,
  runSingleBrainSimulation,
  sanitizeSingleBrainPromptVariant,
} from "./single-brain.ts";

test("replaceUniqueAnchor throws explicitly when anchor is missing, empty, or ambiguous", () => {
  assert.throws(
    () => replaceUniqueAnchor("hello world", "", "x", "empty_test"),
    /Target anchor is empty/i
  );

  assert.throws(
    () => replaceUniqueAnchor("hello world", "not_found", "x", "missing_test"),
    /Required anchor missing \(missing_test\)/i
  );

  assert.throws(
    () => replaceUniqueAnchor("foo bar foo", "foo", "baz", "ambiguous_test"),
    /Anchor match is ambiguous \(ambiguous_test\): expected 1 occurrence, found 2/i
  );

  assert.equal(
    replaceUniqueAnchor("prefix [ANCHOR] suffix", "[ANCHOR]", "REPLACED", "ok_test"),
    "prefix REPLACED suffix"
  );
});

test("conditional C04 anchor throws in v1 mode if C04 header exists but exact target text drifted or duplicated", () => {
  const baseline = {
    systemPrompt: `head\n${SYSTEM_STEP2_TARGET_ANCHOR}\ntail`,
    userPrompt: `prefix\n${C04_LENS_HEADER_ANCHOR}已被上游改写的旧文本\n${PROMPT_TAIL_ANCHOR}`,
  };

  assert.throws(
    () => applyBrainCreativeDraftToPromptPair(baseline, { version: "v1" }),
    /Required anchor missing \(user_lens_c04_multiparty_stakes\)/i
  );

  const duplicatedHeader = {
    systemPrompt: `head\n${SYSTEM_STEP2_TARGET_ANCHOR}\ntail`,
    userPrompt: `${C04_LENS_HEADER_ANCHOR}a\n${C04_LENS_HEADER_ANCHOR}b`,
  };
  assert.throws(
    () => applyBrainCreativeDraftToPromptPair(duplicatedHeader, { version: "v1" }),
    /Conditional lens header ambiguous/i
  );

  // v2 intentionally leaves User Prompt and C04 untouched
  const v2Applied = applyBrainCreativeDraftV2ToPromptPair(baseline);
  assert.equal(v2Applied.candidate.userPrompt, baseline.userPrompt);
});

test("baseline prompts remain byte-identical to production builders on BRAIN-10/11/12 and inputs are never mutated", () => {
  for (const caseId of ["BRAIN-10", "BRAIN-11", "BRAIN-12"] as const) {
    const resolved = resolveDailyBrainSource("builtin_daily", caseId);
    assert.equal(resolved.ok, true, `Expected ${caseId} to resolve`);
    if (!resolved.ok) continue;

    const src = resolved.source;
    const beforeStateSnapshot = JSON.stringify(src.state);
    const beforeCtxSnapshot = JSON.stringify(src.ctx);

    const directPrompt =
      src.recommendedMode === "init"
        ? buildBrainInitPrompt(clonePlain(src.ctx), clonePlain(src.state), src.wakeReason, {
            narrativeProfile: src.effectiveOptions.narrativeProfile,
            rhythmProfile: src.effectiveOptions.rhythmProfile,
          })
        : buildBrainTickPrompt(clonePlain(src.ctx), clonePlain(src.state), src.wakeReason, {
            narrativeProfile: src.effectiveOptions.narrativeProfile,
            rhythmProfile: src.effectiveOptions.rhythmProfile,
          });

    const comparison = buildBrainCreativeDraftComparisonFromInputs({
      id: src.sourceId,
      title: src.title,
      genre: src.genre,
      mode: src.recommendedMode,
      baseFloor: src.baseFloor,
      ctx: src.ctx,
      state: src.state,
      wakeReason: src.wakeReason,
      options: {
        narrativeProfile: src.effectiveOptions.narrativeProfile,
        rhythmProfile: src.effectiveOptions.rhythmProfile,
      },
      version: "v2",
    });

    assert.equal(comparison.baseline.systemPrompt, directPrompt.systemPrompt);
    assert.equal(comparison.baseline.userPrompt, directPrompt.userPrompt);
    assert.equal(JSON.stringify(src.state), beforeStateSnapshot);
    assert.equal(JSON.stringify(src.ctx), beforeCtxSnapshot);
  }
});

test("v2 creative draft suite passes all 10 invariants on BRAIN-10/11/12, leaves C04 & User Prompt untouched, and preserves v1 for offline comparison", () => {
  const v2Results = runBuiltinCreativeDraftSuite(["BRAIN-10", "BRAIN-11", "BRAIN-12"], {
    version: "v2",
  });
  assert.equal(v2Results.length, 3);

  for (const item of v2Results) {
    assert.equal(item.version, "v2");
    assert.equal(item.draftId, BRAIN_CREATIVE_DRAFT_V2_ID);
    assert.equal(
      item.invariants.allPassed,
      true,
      `${item.caseId} v2 invariants failed: ${JSON.stringify(item.invariants.checks)}`
    );
    assert.equal(item.systemDiff.changed, true);
    assert.equal(item.userDiff.changed, false);
    assert.equal(item.candidate.userPrompt, item.baseline.userPrompt);
    assert.equal(item.metrics.totalCharDelta <= 0, true);
    for (const delimiter of PROTOCOL_DELIMITERS) {
      assert.equal(item.candidate.systemPrompt.includes(delimiter), true);
    }
    assert.equal(item.candidate.userPrompt.trimEnd().endsWith(PROMPT_TAIL_ANCHOR), true);
    assert.equal(item.candidate.systemPrompt.includes(SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2), true);
    assert.equal(item.candidate.systemPrompt.includes(SYSTEM_STEP2_TARGET_ANCHOR), false);
  }

  // Preserved v1 still runs cleanly for offline回查
  const v1B10 = buildBrainCreativeDraftComparisonForCase("BRAIN-10", { version: "v1" });
  assert.equal(v1B10.version, "v1");
  assert.equal(v1B10.draftId, BRAIN_CREATIVE_DRAFT_V1_ID);
  assert.equal(v1B10.invariants.allPassed, true);
  assert.equal(v1B10.candidate.systemPrompt.includes(SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V1), true);
  assert.equal(v1B10.userDiff.changed, true);
});

test("rejected-replan branches (both Init and Tick) match the shared anchor cleanly in v2", () => {
  for (const caseId of ["BRAIN-10", "BRAIN-12"] as const) {
    const resolved = resolveDailyBrainSource("builtin_daily", caseId);
    assert.equal(resolved.ok, true);
    if (!resolved.ok) continue;

    const st = clonePlain(resolved.source.state);
    st.macro.pendingRejectedReplan = true;
    st.macro.rejectedDrafts = [
      {
        floor: resolved.source.baseFloor,
        summary: "旧草案示例",
        reason: "换一个切角",
        timestamp: 0,
      },
    ];

    const comp = buildBrainCreativeDraftComparisonFromInputs({
      id: `${caseId}-REJECTED`,
      title: `${resolved.source.title}（打回重编分支）`,
      genre: resolved.source.genre,
      mode: resolved.source.recommendedMode,
      baseFloor: resolved.source.baseFloor,
      ctx: resolved.source.ctx,
      state: st,
      wakeReason: "玩家打回旧草案重编",
      options: {
        narrativeProfile: resolved.source.effectiveOptions.narrativeProfile,
        rhythmProfile: resolved.source.effectiveOptions.rhythmProfile,
      },
      version: "v2",
    });

    assert.equal(comp.invariants.allPassed, true);
    assert.equal(comp.systemDiff.changed, true);
    assert.equal(comp.userDiff.changed, false);
  }
});

test("v2 creative text has zero case-specific leaks, zero fixed 2~3 candidate quota, and preserves key method shifts", () => {
  const combined = `${SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2}\n${SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V1}\n${C04_LENS_CANDIDATE_REPLACEMENT}`;
  for (const term of ANTI_OVERFIT_FORBIDDEN_TERMS) {
    assert.equal(
      combined.includes(term),
      false,
      `Found forbidden case-specific term "${term}" in general creative draft text`
    );
  }
  assert.equal(/2[~～-]3/.test(SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2), false);
  assert.equal(SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2.includes("自上而下"), true);
  assert.equal(SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2.includes("自下而上"), true);
  assert.equal(SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2.includes("平静、愉快、出人意料的相处"), true);
  assert.equal(SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2.includes("并不自动取消"), true);
  assert.equal(SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2.includes("独立发展"), true);
  assert.equal(SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2.includes("主动调整"), true);
  assert.equal(SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2.includes("真正失效"), true);
  assert.equal(SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2.includes("绝不默认玩家已同意"), true);
});

test("single-brain workbench integration: defaults to production, preview matches actual sent bytes, keeps 1-HTTP limit, parses/merges/D0-previews, and records variant + full prompt in reports", async () => {
  assert.equal(sanitizeSingleBrainPromptVariant(undefined), "production");
  assert.equal(sanitizeSingleBrainPromptVariant("invalid_option"), "production");
  assert.equal(sanitizeSingleBrainPromptVariant("creative_draft_v2"), "creative_draft_v2");

  const tempRoot = mkdtempSync(join(tmpdir(), "nde-sb-v2-test-"));
  try {
    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: "http://127.0.0.1:9999/v1",
          apiKey: "sk-local-test-secret-do-not-leak",
          model: "mock-brain-model",
          useArmor: false,
          maxTokens: 1200,
          temperature: 0.7,
        },
      },
      tempRoot
    );

    const validBrainReply = [
      "《幕后编剧手记》",
      "玩家刚核对完东坑出矿实数，明午配额议事临近。先核清各方真实视野与渠道，让外务堂走一步台面可见的程序举动。",
      "",
      "===【导演便签】===",
      "卷名：青崖暗账",
      "潮汐：涨潮发酵",
      "当前主调：明午议事前夜风声渐紧，各方围绕出矿成色与季末盘点各自出招。",
      "",
      "===【后台底牌与后手】===",
      "[沿用]",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：灯火沉静而暗潮暗涌，明午议事前每一份核验帖都在改写各方盘算。",
      "关系与分寸：沈执事对陈墨客气倚重但仍护着外务堂体面与考评底线，未见退路前不轻易交实底。",
      "世界重力：青崖宗外务配额须在季末午时落印入册，私漏坐实将由巡察队封坑复查。",
      "1. 廊下外务书吏抱着刚盖好章的《季末库房盘点与品阶抽检帖》敲门请示，询问是否按沈执事方才口谕即刻发往丹阁与货栈。｜适用时机：外务堂内谈话微顿或准备起身时｜角色当下态度：沈执事神色沉稳如常，眼神却悄悄留意陈墨是否打算借机拦帖或顺水插手。",
    ].join("\n");

    for (const variant of ["production", "creative_draft_v2"] as const) {
      const previewRes = buildSingleBrainPromptPreview({
        sourceKind: "builtin_daily",
        sourceId: "BRAIN-10",
        promptVariant: variant,
        rootDir: tempRoot,
      });
      assert.equal(previewRes.ok, true);
      if (!previewRes.ok) continue;

      if (variant === "production") {
        assert.equal(previewRes.preview.systemCharDeltaFromProduction, 0);
        assert.equal(previewRes.preview.systemDiffFromProduction, null);
      } else {
        assert.equal(previewRes.preview.systemCharDeltaFromProduction < 0, true);
        assert.equal(typeof previewRes.preview.systemDiffFromProduction, "string");
      }

      let dispatchedCount = 0;
      let capturedSystem = "";
      let capturedUser = "";

      const mockFetch: typeof fetch = async (_input, init) => {
        dispatchedCount += 1;
        const body = JSON.parse(String(init?.body || "{}")) as {
          messages?: Array<{ role: string; content: string }>;
        };
        capturedSystem = body.messages?.find((m) => m.role === "system")?.content || "";
        capturedUser = body.messages?.find((m) => m.role === "user")?.content || "";
        return new Response(
          JSON.stringify({
            id: "mock-resp",
            model: "mock-brain-model",
            choices: [
              {
                finish_reason: "stop",
                message: { role: "assistant", content: validBrainReply },
              },
            ],
            usage: { prompt_tokens: 1500, completion_tokens: 320 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      };

      const simRes = await runSingleBrainSimulation({
        sourceKind: "builtin_daily",
        sourceId: "BRAIN-10",
        promptVariant: variant === "production" ? undefined : variant, // verifies default === production
        rootDir: tempRoot,
        fetchImpl: mockFetch,
      });

      assert.equal(simRes.ok, true, `Simulation failed for ${variant}`);
      if (!simRes.ok) continue;

      const rec = simRes.record;
      assert.equal(dispatchedCount, 1, "Strict 1-HTTP dispatch guard must hold");
      assert.equal(rec.callStats.actualNetworkDispatches, 1);
      assert.equal(rec.callStats.maxAllowedDispatches, 1);
      assert.equal(rec.promptVariant, variant);
      assert.equal(rec.commitStatus, "committed");
      assert.equal(rec.prompts.promptSha256, previewRes.preview.promptSha256);

      // Exact byte-for-byte consistency: preview === actual sent === saved record
      assert.equal(capturedSystem, previewRes.preview.systemPrompt);
      assert.equal(capturedUser, previewRes.preview.userPrompt);
      assert.equal(rec.prompts.systemPrompt, previewRes.preview.systemPrompt);
      assert.equal(rec.prompts.userPrompt, previewRes.preview.userPrompt);

      // Zero-call @D0 branch preview works on merged post-state
      assert.ok(rec.stateAfter);
      const branch = previewD0BranchFromMergedState(
        rec.stateAfter,
        rec.effectiveOptions,
        "我先不拦那份抽检帖，直接告辞去赴老赵今夜的私约。",
        "player_input_branch"
      );
      assert.equal(branch.previewKind, "player_input_branch");

      // Both compact and full reports record exact variant + SHA256; full report embeds exact full prompts
      const compactMd = renderSingleBrainReportMarkdown(rec, {
        privacyMode: "compact_redacted",
        branchPreviews: [branch],
      });
      assert.equal(compactMd.includes(`\`${variant}\``), true);
      assert.equal(compactMd.includes(`\`${previewRes.preview.promptSha256}\``), true);

      const fullMd = renderSingleBrainReportMarkdown(rec, {
        privacyMode: "full_story",
        branchPreviews: [branch],
      });
      assert.equal(fullMd.includes(`\`${variant}\``), true);
      assert.equal(fullMd.includes(`\`${previewRes.preview.promptSha256}\``), true);
      assert.equal(fullMd.includes(previewRes.preview.systemPrompt), true);
      assert.equal(fullMd.includes(previewRes.preview.userPrompt), true);
      assert.equal(fullMd.includes("sk-local-test-secret"), false);
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("readable diff & markdown report formatters emit full System/User comparison when requested", () => {
  const noDiff = computeReadableLineDiff("a\nb", "a\nb");
  assert.equal(noDiff.changed, false);
  assert.equal(noDiff.unifiedText, "（无改动）");

  const b10 = buildBrainCreativeDraftComparisonForCase("BRAIN-10", { version: "v2" });
  const fullReport = formatCaseComparisonReport(b10, { includeFullPrompts: true });
  assert.equal(fullReport.includes("### [FULL] Baseline System Prompt"), true);
  assert.equal(fullReport.includes("### [FULL] Candidate System Prompt"), true);
  assert.equal(fullReport.includes("### [FULL] Baseline User Prompt"), true);
  assert.equal(fullReport.includes("### [FULL] Candidate User Prompt"), true);
  assert.equal(fullReport.includes("```diff"), true);

  const summary = formatSuiteSummaryReport([b10]);
  assert.equal(summary.includes("| BRAIN-10 | v2 | tick | F42 |"), true);
});
