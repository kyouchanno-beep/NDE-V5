import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "../nde-v5/prompts.ts";
import { clonePlain } from "../nde-v5/state.ts";
import {
  applyBrainCreativeDraftV4ToPromptPair,
  auditBrainCreativeV4ForSnapshot,
  BRAIN_CREATIVE_DRAFT_V4_ID,
  buildDeliveryLayerBreakdown,
  splitBrainOutputForTraceability,
  V4_ALL_FORBIDDEN_OVERFIT_TERMS,
  V4_TWO_STAGE_SYSTEM_BLOCK,
  V4_USER_PROMPT_TAIL_REPLACEMENT,
} from "./brain-creative-v4.ts";
import {
  applyBrainCreativeDraftV2ToPromptPair,
  applyBrainCreativeDraftV3ToPromptPair,
  computePromptPairSha256,
  PROMPT_TAIL_ANCHOR,
  PROTOCOL_DELIMITERS,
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

const THREE_AUDIT_CASE_IDS = ["BRAIN-11-COG", "BRAIN-10", "BRAIN-12"] as const;

test("creative_draft_v4_proto: sanitizes variant ID and preserves zero-overfit, protocol syntax, and story materials across BRAIN-11-COG / BRAIN-10 / BRAIN-12", () => {
  assert.equal(sanitizeSingleBrainPromptVariant("creative_draft_v4_proto"), BRAIN_CREATIVE_DRAFT_V4_ID);

  for (const caseId of THREE_AUDIT_CASE_IDS) {
    const resolved = resolveDailyBrainSource("builtin_daily", caseId);
    assert.equal(resolved.ok, true, `${caseId}: should resolve cleanly`);
    if (!resolved.ok) continue;
    const src = resolved.source;
    const audit = auditBrainCreativeV4ForSnapshot({
      caseId: src.sourceId,
      title: src.title,
      mode: src.recommendedMode,
      ctx: src.ctx,
      state: src.state,
      wakeReason: src.wakeReason,
      narrativeProfile: src.effectiveOptions.narrativeProfile,
      rhythmProfile: src.effectiveOptions.rhythmProfile,
    });

    assert.equal(audit.allProtocolDelimitersIntact, true, `${caseId}: all 3 production delimiters must stay intact`);
    assert.equal(
      audit.storyMaterialsIdenticalToProductionAndV3,
      true,
      `${caseId}: story materials, facts, recent turns, vault, and C04 lenses must remain byte-identical to Production and V3`
    );
    assert.deepEqual(
      audit.overfitHitsInV4System,
      [],
      `${caseId}: V4 System Prompt must contain zero case-specific overfit terms`
    );

    // Must preserve production ledger & scheduling syntaxes (respecting Init zero-nonexistent-field rule)
    for (const marker of ["[沿用]", "[态势时钟]", "[权限与分寸]", "[硬底账]", "[前置：L1]", "[微痕]"]) {
      assert.equal(
        audit.v4PromptPair.systemPrompt.includes(marker),
        true,
        `${caseId}: V4 System Prompt must retain production syntax marker ${marker}`
      );
    }
    const tickOnlyMarkers = ["[硬底账退场]", "[伏笔回收]"];
    for (const marker of tickOnlyMarkers) {
      assert.equal(
        audit.v4PromptPair.systemPrompt.includes(marker),
        audit.mode === "tick",
        `${caseId} (${audit.mode}): tick-only marker ${marker} presence must match mode`
      );
    }

    // Must contain creative-first Stage 1 (bidirectional creation + player right to overturn plans) & 4-layer anti-redundancy Stage 2 guidance
    assert.equal(
      audit.v4PromptPair.systemPrompt.includes("【第一阶段：先直接交付可独立审阅的互动剧情创作草稿"),
      true
    );
    assert.equal(
      audit.v4PromptPair.systemPrompt.includes("自下而上与自上而下双向激发"),
      true
    );
    assert.equal(
      audit.v4PromptPair.systemPrompt.includes("反向补齐使其真实成立的人物动机、现实条件、幕后关联与具体过程"),
      true
    );
    assert.equal(
      audit.v4PromptPair.systemPrompt.includes("彻底打翻你的构想"),
      true
    );
    assert.equal(
      audit.v4PromptPair.systemPrompt.includes("绝不先预设好一个谜底再反推"),
      false,
      `${caseId}: must NOT suppress legitimate top-down reverse-engineering craft`
    );
    assert.equal(
      audit.v4PromptPair.systemPrompt.includes("【第二阶段：再基于创作草稿完成忠实、各司其职的工程落盘"),
      true
    );
    assert.equal(
      audit.v4PromptPair.systemPrompt.includes("避免跨栏重复强化同一判断"),
      true
    );
    assert.equal(
      audit.v4PromptPair.userPrompt.endsWith(V4_USER_PROMPT_TAIL_REPLACEMENT),
      true,
      `${caseId}: User Prompt must end with V4 two-stage handoff line`
    );
    assert.equal(
      audit.v4PromptPair.userPrompt.includes(PROMPT_TAIL_ANCHOR),
      false,
      `${caseId}: old Screenwriter Notebook handoff line must be cleanly replaced`
    );

    // Must NOT mutate production or V2/V3 outputs
    const v2Pair = applyBrainCreativeDraftV2ToPromptPair(audit.productionPromptPair).candidate;
    const v3Pair = applyBrainCreativeDraftV3ToPromptPair(audit.productionPromptPair).candidate;
    assert.equal(computePromptPairSha256(v3Pair), audit.v3Sha256);
    assert.notEqual(audit.v4Sha256, audit.v3Sha256);
    assert.notEqual(audit.v4Sha256, audit.productionSha256);
    assert.notEqual(computePromptPairSha256(v2Pair), audit.v4Sha256);
  }
});

test("creative_draft_v4_proto: supports Init mode and rejected-replan branch cleanly", () => {
  const resolved = resolveDailyBrainSource("builtin_daily", "BRAIN-11-COG");
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  const { ctx, state } = resolved.source;

  const initBase = buildBrainInitPrompt(ctx, clonePlain(state), "开卷测试");
  const initV4 = applyBrainCreativeDraftV4ToPromptPair(initBase);
  assert.equal(initV4.systemAnchorMatched, true);
  assert.equal(initV4.userTailAnchorMatched, true);
  for (const delim of PROTOCOL_DELIMITERS) {
    assert.equal(initV4.candidate.systemPrompt.includes(delim), true);
  }
  assert.deepEqual(
    V4_ALL_FORBIDDEN_OVERFIT_TERMS.filter((t) =>
      `${V4_TWO_STAGE_SYSTEM_BLOCK}\n${V4_USER_PROMPT_TAIL_REPLACEMENT}`.includes(t)
    ),
    []
  );

  const rejectedState = clonePlain(state);
  rejectedState.macro.pendingRejectedReplan = true;
  rejectedState.macro.rejectedDrafts = [
    {
      floor: 34,
      reason: "旧草案原地重复盘问",
      summary: "旧便签｜旧风向｜旧切口",
      timestamp: Date.now(),
    },
  ];
  const rejectedBase = buildBrainTickPrompt(ctx, rejectedState, "打回重编");
  const rejectedV4 = applyBrainCreativeDraftV4ToPromptPair(rejectedBase);
  assert.equal(rejectedV4.systemAnchorMatched, true);
  assert.equal(rejectedV4.candidate.systemPrompt.includes("本次任务【中盘改道重编】"), true);
});

test("splitBrainOutputForTraceability: structurally separates Stage 1 draft from Stage 2 3-section commit without quality heuristics", () => {
  const cleanTwoStage = splitBrainOutputForTraceability({
    cleanText: [
      "### 眼前的一拍",
      "周明川把台灯拨亮半寸，先从零件盒里摸出一块旧表盖放在柜台边。",
      "",
      "===【导演便签】===",
      "卷名：雾港旧钟",
      "潮汐：涨潮发酵",
      "当前主调：旧铺灯下，双方各执一端线索试着拼出轮廓。",
    ].join("\n"),
  });
  assert.equal(cleanTwoStage.hasCleanTwoStageSplit, true);
  assert.equal(cleanTwoStage.creativeDraftSource, "pre_delimiter");
  assert.equal(cleanTwoStage.creativeDraftText.includes("周明川把台灯拨亮半寸"), true);
  assert.equal(cleanTwoStage.creativeDraftText.includes("===【导演便签】==="), false);
  assert.equal(cleanTwoStage.engineeringDeliveryText.startsWith("===【导演便签】==="), true);

  // Tool-armor thinking fallback: cleanText starts directly at ===【导演便签】=== while Stage 1 landed in thinking
  const armorSplit = splitBrainOutputForTraceability({
    cleanText: "===【导演便签】===\n卷名：测试\n潮汐：蓄水铺垫\n当前主调：平缓推进",
    thinking: "一段位于思考链中的创作草稿内容",
  });
  assert.equal(armorSplit.hasCleanTwoStageSplit, true);
  assert.equal(armorSplit.creativeDraftSource, "thinking_fallback");
  assert.equal(armorSplit.creativeDraftText, "一段位于思考链中的创作草稿内容");
  assert.equal(armorSplit.engineeringDeliveryText.startsWith("===【导演便签】==="), true);

  // Unsplit fallback (no delimiter)
  const unsplit = splitBrainOutputForTraceability({
    cleanText: "仅有自由文本，无分隔符",
  });
  assert.equal(unsplit.hasCleanTwoStageSplit, false);
  assert.equal(unsplit.creativeDraftSource, "unsplit_full_output");
  assert.equal(unsplit.engineeringDeliveryText, "");
});

test("creative_draft_v4_proto: 0-call preview exposes V4-vs-V3 diffs, and 1-call mock simulation passes production parse/merge/@D0 firewall + 5-link Markdown report", async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "nde-v4-proto-"));
  try {
    // 1. 0-call preview check
    const previewRes = buildSingleBrainPromptPreview({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-11-COG",
      promptVariant: "creative_draft_v4_proto",
      rootDir: tempRoot,
    });
    assert.equal(previewRes.ok, true);
    if (!previewRes.ok) return;
    assert.equal(previewRes.preview.promptVariant, "creative_draft_v4_proto");
    assert.ok(previewRes.preview.systemDiffFromV3 && previewRes.preview.systemDiffFromV3.length > 0);
    assert.ok(previewRes.preview.userDiffFromV3 && previewRes.preview.userDiffFromV3.length > 0);
    assert.equal(previewRes.preview.isPureCreativeVariant, false);

    // 2. Configure local mock Brain model (zero real network calls!)
    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: "http://127.0.0.1:1/v1",
          apiKey: "sk-v4-mock-secret-999",
          model: "mock-v4-brain",
          temperature: 0.7,
          maxTokens: 2400,
          useArmor: false,
          timeoutMs: 15000,
        },
      },
      tempRoot
    );

    const stage1Sentinel = "V4_STAGE1_DRAFT_ONLY_MARKER_NEVER_IN_D0";
    const mockTwoStageReply = [
      `### 眼前场面与人物办法（${stage1Sentinel}）`,
      "周明川听完顾沉的话，没有把铁盒推回抽屉，也没有再追问外头打听来的事。他先把台灯压低半寸，抬手把桌上那块待修的旧怀表拨到自己眼前，顺口道：「你既然把字抄回来了，顺手帮我听一耳——这块表主子前几天催得紧，机芯里却带着一股不该在民用表里出现的重油味。」",
      "",
      "如果顾沉顺势凑近细看，两人便从彼此各握的一角切进同一桩异常；如果顾沉收起话题转而打量屋里别处或告辞离开，周明川也会在店里记下这笔反常，等晚间打烊后自己去码头修船棚核对。",
      "",
      "===【导演便签】===",
      "卷名：港雾旧钟",
      "潮汐：涨潮发酵",
      "当前主调：旧铺灯下，老钟表匠借手头异样表芯主动搭出合作切口，不再原地逼问交底。",
      "",
      "===【后台底牌与后手】===",
      "①【题材底色与红线】：港口悬疑查证与人物相处并重；严守周明川认知边界，当前他仅凭自己拆表的手头发现起疑，不知顾沉在当铺与老码头查到的具体记录。",
      "②【远景主轴与长期关系】：顾沉与周明川从互相试探逐步转向各凭本事核对港务异常的谨慎搭档。",
      "③【当前中观一幕与选定局面】：周明川不再被动守盒等交底，而是用自己验表发现的油渍异常作引，既护住旧表匣深层来历，又试探顾沉是否愿互通有用线索。",
      "④【各方力场、热账与演化条件】：周明川手头拆出一块带重油气味的旧怀表（推测可能与港区机修线有关，属角色主观推测而非已证实客观事实）；若顾沉暂不交底或先行离开，周明川将在打烊后自行去修船棚核对机油来源。",
      "⑤【休眠闲笔仓】：",
      "- 旧铺柜台边的黄铜放大镜：周明川顺手递给熟客看字时才会拿出来。",
      "- [权限与分寸] 周明川：对旧表匣来历仍守着谨慎边界，但已愿意就手头修表异常与顾沉平等交流核对。",
      "- [硬底账] HL_BOX_01｜旧铁盒来历与线索互通｜关联方：周明川、顾沉｜诉求：核清旧表反常来源并护住旧友嘱托｜底线：未见对等诚意前不轻交表匣内层底细｜筹码：修表发现的机芯油渍与港务修船熟人门路｜交换口：若顾沉分享自身查证方向，周明川可提供自己核对出的技术线索｜失效条件：双方彻底摊牌或表匣已另行处置｜台前边界：谈及铁盒深层旧事时只点到为止，把话头自然落在眼前待修表芯的实物细节上｜台前状态：在场",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：旧表铺灯影安静而紧凑，空气里既有老匠人的克制试探，也有各自手握半截线索即将碰头的微张力。",
      "关系与分寸：周明川嘴硬护短、做事重实据，对旧友遗物守着一贯分寸，但在确认来客并非空口套话后，愿意把对方当能说正事的人对待。",
      "世界重力：",
      "1. 周明川把台灯拨亮半寸，推过那块拆开半边后盖的旧怀表，示意顾沉留意摆轮边淡淡的暗色油迹，问他跑港务这阵子有没有在别处闻过类似气味。｜适用时机：两人刚在柜台前停住话头时｜角色当下态度：手头活计不歇，顾忌未消但确有自己想核清的疑点，语气温和克制、不催着逼问，愿拿眼前实物换一句实在判断。",
      "2. [退路] 柜台里侧的茶壶水开了，周明川顺手给两人续上热茶，把铁盒往灯影外推开半寸，只聊起最近港里潮湿天气对老机芯的折腾。｜适用时机：玩家绕开旧铁盒或想放缓节奏转谈日常时｜角色当下态度：顺着玩家把话题放轻，不再把铁盒摆在台面正中施压。",
      "- [微痕] 焦点：周明川的修表案｜意象：案头那只旧铜盒盖沿沾着一点极淡的暗色油渍，在暖黄台灯光下泛出一丝哑光。｜载体：顾沉目光扫过修表工作台时自然可见",
    ].join("\n");

    let hitCount = 0;
    const mockFetch: typeof fetch = async () => {
      hitCount += 1;
      return new Response(
        JSON.stringify({
          id: "mock-v4-cmpl",
          model: "mock-v4-brain",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: mockTwoStageReply },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 1800, completion_tokens: 680 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const simRes = await runSingleBrainSimulation({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-11-COG",
      promptVariant: "creative_draft_v4_proto",
      rootDir: tempRoot,
      fetchImpl: mockFetch,
    });

    assert.equal(simRes.ok, true);
    if (!simRes.ok) return;
    const rec = simRes.record;

    // Strict 1-dispatch & full production compatibility
    assert.equal(hitCount, 1);
    assert.equal(rec.callStats.actualNetworkDispatches, 1);
    assert.equal(rec.commitStatus, "committed");
    assert.ok(rec.parsedPayload);
    assert.ok(rec.stateAfter);
    assert.ok(rec.defaultD0Preview);

    // Stage 1 creative draft MUST NEVER leak into @D0!
    assert.equal(
      rec.defaultD0Preview.d0Text.includes(stage1Sentinel),
      false,
      "Stage 1 creative draft must NEVER leak into compiled @D0"
    );
    assert.equal(
      rec.checks.some((c) => c.name === "V4 两阶段结构分离（草稿/落盘可追踪）" && c.passed),
      true,
      "V4 structural two-stage check must pass"
    );

    // Layer duty breakdown inspection
    const layers = buildDeliveryLayerBreakdown(rec.parsedPayload, rec.stateAfter);
    assert.ok(layers);
    assert.equal(layers.worldGravity, "");
    assert.ok(layers.relationBaseline.includes("重实据"));
    assert.ok(layers.activeHardLedgers.length >= 1);
    assert.ok(layers.sparksWithStance.length >= 2);

    // 0-call natural player input branch preview (bypassing original carrier)
    const stateSnapshotBeforeBranch = JSON.stringify(rec.stateAfter);
    const bypassBranch = previewD0BranchFromMergedState(
      rec.stateAfter,
      rec.effectiveOptions,
      "我没有接那块怀表，反而收起话题问起店里挂着的旧钟怎么修。",
      "player_input_branch"
    );
    const leaveBranch = previewD0BranchFromMergedState(
      rec.stateAfter,
      rec.effectiveOptions,
      "我把临摹纸叠好收回袖袋，起身告辞先去码头别处转转。",
      "player_input_branch"
    );
    assert.equal(hitCount, 1, "branch previews must make 0 extra HTTP calls");
    assert.equal(JSON.stringify(rec.stateAfter), stateSnapshotBeforeBranch);
    assert.equal(bypassBranch.d0Text.includes(stage1Sentinel), false);
    assert.equal(leaveBranch.d0Text.includes(stage1Sentinel), false);

    // 5-Link full_story Markdown report verification
    const fullMd = renderSingleBrainReportMarkdown(rec, {
      privacyMode: "full_story",
      branchPreviews: [bypassBranch, leaveBranch],
      knownSecrets: ["sk-v4-mock-secret-999"],
    });
    assert.equal(fullMd.includes("sk-v4-mock-secret-999"), false, "secrets must be redacted");
    assert.equal(fullMd.includes("## 二、环节 1：可独立审阅的创作草稿"), true);
    assert.equal(fullMd.includes(stage1Sentinel), true, "Link 1 must preserve Stage 1 creative draft verbatim");
    assert.equal(fullMd.includes("## 三、环节 2：实际生产工程交付原文"), true);
    assert.equal(fullMd.includes("## 四、环节 3：解析与合并后的结构及各层职责落位"), true);
    assert.equal(fullMd.includes("### 各层职责落位对照（排查跨栏重复强化）"), true);
    assert.equal(fullMd.includes("## 五、环节 4：最终默认合盘后 @D0"), true);
    assert.equal(fullMd.includes("## 六、环节 5：自然玩家输入分支 @D0 离线编译结果"), true);
    assert.equal(fullMd.includes("我没有接那块怀表"), true);
    assert.equal(fullMd.includes("我把临摹纸叠好收回袖袋"), true);

    // Compact redacted privacy boundary MUST remain strictly story-free!
    const compactMd = renderSingleBrainReportMarkdown(rec, {
      privacyMode: "compact_redacted",
      branchPreviews: [bypassBranch, leaveBranch],
      knownSecrets: ["sk-v4-mock-secret-999"],
    });
    assert.equal(compactMd.includes("sk-v4-mock-secret-999"), false);
    assert.equal(compactMd.includes(stage1Sentinel), false, "compact report must omit Stage 1 draft");
    assert.equal(compactMd.includes("我没有接那块怀表"), false, "compact report must omit player branch input");
    assert.equal(compactMd.includes("周明川把台灯拨亮半寸"), false, "compact report must omit spark prose");
    assert.equal(compactMd.includes("<director_guidance"), false, "compact report must omit @D0 XML");
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
