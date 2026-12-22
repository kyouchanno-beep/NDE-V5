import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseBrainProseOutput, validateBrainCommitPayload } from "../nde-v5/llm.ts";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "../nde-v5/prompts.ts";
import { clonePlain, mergeBrainPayload } from "../nde-v5/state.ts";
import {
  ANTI_OVERFIT_FORBIDDEN_TERMS,
  applyBrainCreativeDraftToPromptPair,
  applyBrainCreativeDraftV2ToPromptPair,
  applyBrainCreativeDraftV3ToPromptPair,
  BRAIN_CREATIVE_DRAFT_V1_ID,
  BRAIN_CREATIVE_DRAFT_V2_ID,
  BRAIN_CREATIVE_DRAFT_V3_ID,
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
  SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V3,
  SYSTEM_STEP2_TARGET_ANCHOR,
  SYSTEM_STEP3_CANDIDATE_REPLACEMENT_V3_INIT,
  SYSTEM_STEP3_CANDIDATE_REPLACEMENT_V3_TICK,
  SYSTEM_STEP3_TARGET_ANCHOR_INIT,
  SYSTEM_STEP3_TARGET_ANCHOR_TICK,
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

test("v3 creative draft prototype passes all invariants on BRAIN-10/11/12 (Init & Tick + rejected-replan), replaces step2+step3 only, and preserves schema & C04", () => {
  const v3Results = runBuiltinCreativeDraftSuite(["BRAIN-10", "BRAIN-11", "BRAIN-12"], {
    version: "v3",
  });
  assert.equal(v3Results.length, 3);

  for (const item of v3Results) {
    assert.equal(item.version, "v3");
    assert.equal(item.draftId, BRAIN_CREATIVE_DRAFT_V3_ID);
    assert.equal(
      item.invariants.allPassed,
      true,
      `${item.caseId} v3 invariants failed: ${JSON.stringify(item.invariants.checks)}`
    );
    assert.equal(item.patches.length, 2);
    assert.equal(item.patches[0].anchorName, "system_step2_creative_core");
    assert.equal(item.patches[1].anchorName, "system_step3_translation_bridge");
    assert.equal(item.systemDiff.changed, true);
    assert.equal(item.userDiff.changed, false);
    assert.equal(item.candidate.userPrompt, item.baseline.userPrompt);
    for (const delimiter of PROTOCOL_DELIMITERS) {
      assert.equal(item.candidate.systemPrompt.includes(delimiter), true);
    }
    assert.equal(item.candidate.userPrompt.trimEnd().endsWith(PROMPT_TAIL_ANCHOR), true);
    assert.equal(item.candidate.systemPrompt.includes(SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V3), true);
    assert.equal(item.candidate.systemPrompt.includes(SYSTEM_STEP2_TARGET_ANCHOR), false);
    if (item.mode === "init") {
      assert.equal(
        item.candidate.systemPrompt.includes(SYSTEM_STEP3_CANDIDATE_REPLACEMENT_V3_INIT),
        true
      );
      assert.equal(item.candidate.systemPrompt.includes(SYSTEM_STEP3_TARGET_ANCHOR_INIT), false);
    } else {
      assert.equal(
        item.candidate.systemPrompt.includes(SYSTEM_STEP3_CANDIDATE_REPLACEMENT_V3_TICK),
        true
      );
      assert.equal(item.candidate.systemPrompt.includes(SYSTEM_STEP3_TARGET_ANCHOR_TICK), false);
    }
  }

  // Rejected-replan branches (both Init and Tick) also match step2 + step3 cleanly in v3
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
      id: `${caseId}-REJECTED-V3`,
      title: `${resolved.source.title}（v3 打回重编分支）`,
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
      version: "v3",
    });

    assert.equal(comp.invariants.allPassed, true);
    assert.equal(comp.patches.length, 2);
    assert.equal(comp.userDiff.changed, false);
  }

  // Direct helper applyBrainCreativeDraftV3ToPromptPair works identically
  const b10Base = buildBrainCreativeDraftComparisonForCase("BRAIN-10", { version: "v3" });
  const directV3 = applyBrainCreativeDraftV3ToPromptPair(b10Base.baseline);
  assert.equal(directV3.draftId, BRAIN_CREATIVE_DRAFT_V3_ID);
  assert.equal(directV3.candidate.systemPrompt, b10Base.candidate.systemPrompt);
  assert.equal(directV3.candidate.userPrompt, b10Base.baseline.userPrompt);
});

test("v2 and v3 creative texts have zero case-specific leaks, zero rigid self-limits, and preserve key method shifts", () => {
  const combined = [
    SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V1,
    SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2,
    SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V3,
    SYSTEM_STEP3_CANDIDATE_REPLACEMENT_V3_TICK,
    SYSTEM_STEP3_CANDIDATE_REPLACEMENT_V3_INIT,
    C04_LENS_CANDIDATE_REPLACEMENT,
  ].join("\n");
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

  // V3 anti-rigid-limit & workflow checks
  const v3Combined = `${SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V3}\n${SYSTEM_STEP3_CANDIDATE_REPLACEMENT_V3_TICK}\n${SYSTEM_STEP3_CANDIDATE_REPLACEMENT_V3_INIT}`;
  assert.equal(/2[~～-]3/.test(v3Combined), false);
  assert.equal(v3Combined.includes("只答三句"), false);
  assert.equal(v3Combined.includes("多方只推一步"), false);
  assert.equal(v3Combined.includes("实际试演"), true);
  assert.equal(v3Combined.includes("遮住后台"), true);
  assert.equal(v3Combined.includes("陪衬废案"), true);
  assert.equal(v3Combined.includes("剧本执行器"), true);
  assert.equal(v3Combined.includes("[前置：L1]"), true);
  assert.equal(v3Combined.includes("绝不普遍取消前置机制"), true);
});

test("v3 rehearsal backstage notes parse cleanly, never leak into onstage sparks or @D0, and preserve [前置：L1] prerequisites", () => {
  const resolved = resolveDailyBrainSource("builtin_daily", "BRAIN-10");
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;

  const stateBefore = clonePlain(resolved.source.state);
  const baseFloor = resolved.source.baseFloor;

  const REHEARSAL_SENTINEL = "SENTINEL_REHEARSAL_DIALOGUE_ONLY_IN_NOTES";
  const OVERTURNED_SENTINEL = "SENTINEL_OVERTURNED_IDEA_NEVER_STAGE";
  const SECRET_SENTINEL = "SENTINEL_BACKSTAGE_SECRET_NEVER_D0";

  const v3SampleOutput = [
    "《幕后编剧手记》",
    "1. 核清此刻真实认知与处境变化：沈执事已从近轮汇报得知玩家核对过台账数字，尚未得知私下约谈内容；这一动向直接抬高了他明天报呈被复核的风险。",
    `2. 构思与初版试演（草稿）：先设想一个旧路子（${OVERTURNED_SENTINEL}），让门房在走廊拦人发问。`,
    `试演片段：门房端着茶盘拦住去路，压低声音说“${REHEARSAL_SENTINEL}”。若玩家追问，则转入盘问；若玩家绕开，则无下文。`,
    "3. 遮住后台真鉴赏与修订：把后台解释遮住后看刚才的试演，拦路发问仍是把人物特质拧成考玩家的门槛，玩家抽身后什么也不剩。推翻该初版，改由执事自己发出一份台面可见的抽检公文，让经手人当场请示，玩家无论拦下、顺势插手还是直接抽身赴约，局势都会自然继续演变。",
    "修订后试演：书吏抱着盖印文书敲门请示是否立刻发出，执事语气平缓却停顿半拍。若玩家不表态直接离开，文书照常送出并在外线发酵；若玩家开口接手，则当场展开新一轮分工。",
    "4. 六类分层转译：一次性载体只放书吏敲门请示这一拍；持续意愿写进角色当下态度；尚未兑现的后续分工与外线发酵留后台；公开规则留世界重力；长期分寸留关系与分寸；秘密留后台底牌。",
    "",
    "===【导演便签】===",
    "卷名：青崖暗账",
    "潮汐：涨潮发酵",
    "当前主调：议事前夜公文先行，台面程序已动。",
    "",
    "===【后台底牌与后手】===",
    `①【题材底色与红线】：门派务实群像，守住规则重力与玩家决定权。`,
    `②【远景主轴与长期关系】：外务堂旧账核验与多方角力。`,
    `③【当前中观一幕与选定局面】：以公开抽检帖为撬点，留开放走向；玩家若抽身赴约，文书仍照常送出独立发展。`,
    `④【各方力场、热账与演化条件】：沈执事暗中隐藏 ${SECRET_SENTINEL}，企图借程序先手保住考评底线；若玩家不拦帖，公文将于明晨抵达库房触发复查。`,
    `⑤【休眠闲笔仓】：- 旧账印泥色差：F40 卷宗角印痕偏暗。`,
    "",
    "===【当期台前风向与引子】===",
    "场域气压：灯火沉静而公文流转提速，每一步台面程序都在改写各方余地。",
    "关系与分寸：沈执事对外务同僚向来客气周全但护着自身考评底线，未见退路前不轻易交实底。",
    "世界重力：宗门季末公文一旦落印发出，须按规复查归档，难以私下撤回。",
    "1. [L1] 廊下书吏抱着刚落印的抽检公文敲门请示，询问是否按方才口谕即刻送出。｜适用时机：室内谈话微顿或准备起身时｜角色当下态度：沈执事神色如常、不急不躁，既守着公事体面，也在留意对方是否会顺势接过这步安排。",
    "2. [L2][前置：L1] 若公文暂缓送出，沈执事顺手推来一卷待核的旧档，提议趁今夜把眼下最烫手的那一栏先对清。｜适用时机：公文去留已有分晓后｜角色当下态度：沈执事态度务实克制，只就事论事，不强求对方立刻表态。",
  ].join("\n");

  const parsed = parseBrainProseOutput(v3SampleOutput);
  assert.ok(parsed, "V3 output with rich rehearsal notes must parse cleanly");
  assert.equal(parsed.brain_notes?.includes(REHEARSAL_SENTINEL), true);
  assert.equal(parsed.brain_notes?.includes(OVERTURNED_SENTINEL), true);
  assert.equal(parsed.sparks?.length, 2);

  // Verify [前置：L1] prerequisite is parsed and preserved (not waived)
  const l2Spark = parsed.sparks?.find((s) => s.funnel_layer === "L2");
  assert.ok(l2Spark, "Expected L2 spark");
  assert.deepEqual(l2Spark.requires_spark_ids, ["L1"]);

  // Verify zero rehearsal / overturned / secret leak into onstage fields or structured ledgers
  const onstageSerialized = JSON.stringify({
    director_pitch: parsed.director_pitch,
    onstage_direction: parsed.onstage_direction,
    relation_notes: parsed.relation_notes,
    hard_ledger_updates: parsed.hard_ledger_updates,
    archived_facts: parsed.archived_facts,
    sparks: parsed.sparks,
  });
  for (const sentinel of [REHEARSAL_SENTINEL, OVERTURNED_SENTINEL, SECRET_SENTINEL]) {
    assert.equal(
      onstageSerialized.includes(sentinel),
      false,
      `Forbidden backstage/rehearsal sentinel leaked into onstage fields: ${sentinel}`
    );
  }

  // Validate & merge through production pipeline
  const validation = validateBrainCommitPayload(parsed, {
    finishReason: "stop",
    existingBackstageVault: stateBefore.macro.backstageVault,
    isInit: false,
  });
  assert.equal(validation.ok, true, `Validation failed: ${validation.reason}`);

  const merged = mergeBrainPayload(stateBefore, parsed, baseFloor, false);
  assert.equal(merged.accepted, true, `Merge failed: ${merged.reason}`);
  assert.ok(merged.state);

  // Verify @D0 preview never receives rehearsal notes, overturned ideas, or backstage secrets
  const d0Preview = previewD0BranchFromMergedState(
    merged.state,
    resolved.source.effectiveOptions,
    "我抬眼看了看那份抽检公文，问他这份帖子现在发出去会不会打草惊蛇。",
    "player_input_branch"
  );
  for (const sentinel of [REHEARSAL_SENTINEL, OVERTURNED_SENTINEL, SECRET_SENTINEL]) {
    assert.equal(
      d0Preview.d0Text.includes(sentinel),
      false,
      `Forbidden sentinel leaked into @D0 text: ${sentinel}`
    );
  }
});

test("single-brain workbench integration: defaults to production, preview matches actual sent bytes across production/v2/v3, keeps 1-HTTP limit, parses/merges/D0-previews, and records variant + full prompt in reports", async () => {
  assert.equal(sanitizeSingleBrainPromptVariant(undefined), "production");
  assert.equal(sanitizeSingleBrainPromptVariant("invalid_option"), "production");
  assert.equal(sanitizeSingleBrainPromptVariant("creative_draft_v2"), "creative_draft_v2");
  assert.equal(
    sanitizeSingleBrainPromptVariant("creative_draft_v3_proto"),
    "creative_draft_v3_proto"
  );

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

    for (const variant of [
      "production",
      "creative_draft_v2",
      "creative_draft_v3_proto",
    ] as const) {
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
        assert.notEqual(previewRes.preview.systemCharDeltaFromProduction, 0);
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
