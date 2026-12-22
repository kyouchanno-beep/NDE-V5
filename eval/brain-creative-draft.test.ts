import assert from "node:assert/strict";
import test from "node:test";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "../nde-v5/prompts.ts";
import { clonePlain } from "../nde-v5/state.ts";
import {
  ANTI_OVERFIT_FORBIDDEN_TERMS,
  applyBrainCreativeDraftToPromptPair,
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
  SYSTEM_STEP2_CANDIDATE_REPLACEMENT,
  SYSTEM_STEP2_TARGET_ANCHOR,
} from "./brain-creative-draft.ts";
import { resolveDailyBrainSource } from "./single-brain.ts";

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

test("conditional C04 anchor throws if C04 header exists but exact target text drifted or duplicated", () => {
  const baseline = {
    systemPrompt: `head\n${SYSTEM_STEP2_TARGET_ANCHOR}\ntail`,
    userPrompt: `prefix\n${C04_LENS_HEADER_ANCHOR}已被上游改写的旧文本\n${PROMPT_TAIL_ANCHOR}`,
  };

  assert.throws(
    () => applyBrainCreativeDraftToPromptPair(baseline),
    /Required anchor missing \(user_lens_c04_multiparty_stakes\)/i
  );

  const duplicatedHeader = {
    systemPrompt: `head\n${SYSTEM_STEP2_TARGET_ANCHOR}\ntail`,
    userPrompt: `${C04_LENS_HEADER_ANCHOR}a\n${C04_LENS_HEADER_ANCHOR}b`,
  };
  assert.throws(
    () => applyBrainCreativeDraftToPromptPair(duplicatedHeader),
    /Conditional lens header ambiguous/i
  );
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
    });

    assert.equal(
      comparison.baseline.systemPrompt,
      directPrompt.systemPrompt,
      `${caseId} baseline systemPrompt must match production byte-for-byte`
    );
    assert.equal(
      comparison.baseline.userPrompt,
      directPrompt.userPrompt,
      `${caseId} baseline userPrompt must match production byte-for-byte`
    );
    assert.equal(
      JSON.stringify(src.state),
      beforeStateSnapshot,
      `${caseId} state must not be mutated`
    );
    assert.equal(
      JSON.stringify(src.ctx),
      beforeCtxSnapshot,
      `${caseId} ctx must not be mutated`
    );
  }
});

test("BRAIN-10/11/12 suite exercises Init + Tick, mounts C04 only on BRAIN-10, keeps daily/deepening User Prompts untouched, and passes all invariants", () => {
  const results = runBuiltinCreativeDraftSuite();
  assert.equal(results.length, 3);

  const [b10, b11, b12] = results;

  // BRAIN-10 (Tick, multiparty): both system_step2 and conditional C04 lens apply
  assert.equal(b10.caseId, "BRAIN-10");
  assert.equal(b10.mode, "tick");
  assert.equal(b10.mountedLenses.includes("多方利益与筹码纵深"), true);
  assert.equal(b10.patches.find((p) => p.anchorName === "system_step2_creative_core")?.status, "applied");
  assert.equal(
    b10.patches.find((p) => p.anchorName === "user_lens_c04_multiparty_stakes")?.status,
    "applied"
  );
  assert.equal(b10.systemDiff.changed, true);
  assert.equal(b10.userDiff.changed, true);
  assert.equal(
    b10.metrics.totalCharDelta <= 0,
    true,
    `Expected non-bloating total delta on BRAIN-10, got ${b10.metrics.totalCharDelta}`
  );

  // BRAIN-11 (Tick, 2-person deepening): C04 must NOT mount; User Prompt byte-identical
  assert.equal(b11.caseId, "BRAIN-11");
  assert.equal(b11.mode, "tick");
  assert.equal(b11.mountedLenses.includes("多方利益与筹码纵深"), false);
  assert.equal(
    b11.patches.find((p) => p.anchorName === "user_lens_c04_multiparty_stakes")?.status,
    "not_mounted"
  );
  assert.equal(b11.systemDiff.changed, true);
  assert.equal(b11.userDiff.changed, false);
  assert.equal(b11.candidate.userPrompt, b11.baseline.userPrompt);

  // BRAIN-12 (Init, ordinary daily plant shop): C04 must NOT mount; User Prompt byte-identical
  assert.equal(b12.caseId, "BRAIN-12");
  assert.equal(b12.mode, "init");
  assert.deepEqual(b12.mountedLenses, ["开局立人设与体验点火"]);
  assert.equal(
    b12.patches.find((p) => p.anchorName === "user_lens_c04_multiparty_stakes")?.status,
    "not_mounted"
  );
  assert.equal(b12.systemDiff.changed, true);
  assert.equal(b12.userDiff.changed, false);
  assert.equal(b12.candidate.userPrompt, b12.baseline.userPrompt);

  // Invariants & protocol markers across all 3 cases
  for (const item of results) {
    assert.equal(
      item.invariants.allPassed,
      true,
      `${item.caseId} invariants failed: ${JSON.stringify(item.invariants.checks)}`
    );
    for (const delimiter of PROTOCOL_DELIMITERS) {
      assert.equal(item.candidate.systemPrompt.includes(delimiter), true);
    }
    assert.equal(item.candidate.userPrompt.trimEnd().endsWith(PROMPT_TAIL_ANCHOR), true);
    assert.equal(item.candidate.systemPrompt.includes(SYSTEM_STEP2_CANDIDATE_REPLACEMENT), true);
    assert.equal(item.candidate.systemPrompt.includes(SYSTEM_STEP2_TARGET_ANCHOR), false);
  }
});

test("rejected-replan branches (both Init and Tick) also match the shared anchor cleanly", () => {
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
    });

    assert.equal(comp.invariants.allPassed, true);
    assert.equal(comp.systemDiff.changed, true);
  }
});

test("system-only mode leaves BRAIN-10 User Prompt untouched for isolated A/B attribution", () => {
  const b10SystemOnly = buildBrainCreativeDraftComparisonForCase("BRAIN-10", {
    includeC04LensPatch: false,
  });
  assert.equal(b10SystemOnly.systemDiff.changed, true);
  assert.equal(b10SystemOnly.userDiff.changed, false);
  assert.equal(b10SystemOnly.candidate.userPrompt, b10SystemOnly.baseline.userPrompt);
  assert.equal(b10SystemOnly.invariants.allPassed, true);
});

test("candidate creative text contains zero case proper nouns, props, or case answers", () => {
  const combined = `${SYSTEM_STEP2_CANDIDATE_REPLACEMENT}\n${C04_LENS_CANDIDATE_REPLACEMENT}`;
  for (const term of ANTI_OVERFIT_FORBIDDEN_TERMS) {
    assert.equal(
      combined.includes(term),
      false,
      `Found forbidden case-specific term "${term}" in general creative draft text`
    );
  }
  assert.equal(combined.includes("直接把事情办好"), true);
  assert.equal(combined.includes("安静继续"), true);
});

test("readable diff & markdown report formatters emit full System/User comparison when requested", () => {
  const noDiff = computeReadableLineDiff("a\nb", "a\nb");
  assert.equal(noDiff.changed, false);
  assert.equal(noDiff.unifiedText, "（无改动）");

  const b10 = buildBrainCreativeDraftComparisonForCase("BRAIN-10");
  const fullReport = formatCaseComparisonReport(b10, { includeFullPrompts: true });
  assert.equal(fullReport.includes("### [FULL] Baseline System Prompt"), true);
  assert.equal(fullReport.includes("### [FULL] Candidate System Prompt"), true);
  assert.equal(fullReport.includes("### [FULL] Baseline User Prompt"), true);
  assert.equal(fullReport.includes("### [FULL] Candidate User Prompt"), true);
  assert.equal(fullReport.includes("```diff"), true);

  const summary = formatSuiteSummaryReport([b10]);
  assert.equal(summary.includes("| BRAIN-10 | tick | F42 |"), true);
});
