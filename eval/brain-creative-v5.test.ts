import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "../nde-v5/prompts.ts";
import { clonePlain } from "../nde-v5/state.ts";
import {
  applyBrainCreativeDraftV5ToPromptPair,
  auditBrainCreativeV5ForSnapshot,
  BRAIN_CREATIVE_DRAFT_V5_ID,
  V5_ALL_FORBIDDEN_OVERFIT_TERMS,
  V5_SCREENWRITING_SYSTEM_BLOCK,
  V5_USER_PROMPT_TAIL_REPLACEMENT,
} from "./brain-creative-v5.ts";
import {
  applyBrainCreativeDraftV4ToPromptPair,
  buildDeliveryLayerBreakdown,
} from "./brain-creative-v4.ts";
import {
  computePromptPairSha256,
  PROMPT_TAIL_ANCHOR,
  PROTOCOL_DELIMITERS,
} from "./brain-creative-draft.ts";
import { saveEvalConfig } from "./config-store.ts";
import {
  L1_BRAIN_EVAL_CASES,
  OPTIONAL_EXPERIMENTAL_BRAIN_CASES,
} from "./datasets/l1-brain-snapshots.ts";
import {
  buildSingleBrainPromptPreview,
  listDailyBrainSources,
  previewD0BranchFromMergedState,
  renderSingleBrainReportMarkdown,
  resolveDailyBrainSource,
  runSingleBrainSimulation,
  sanitizeSingleBrainPromptVariant,
} from "./single-brain.ts";

const SIX_FOCUS_CASE_IDS = [
  "BRAIN-11-COG",
  "BRAIN-10",
  "BRAIN-12",
  "BRAIN-10-SETTLED",
  "BRAIN-10-PARTIAL",
  "BRAIN-13-EVERYDAY",
] as const;

test("creative_draft_v5_proto: sanitizes variant ID and passes zero-overfit, protocol syntax, and story-material parity across all 6 focus cases", () => {
  assert.equal(
    sanitizeSingleBrainPromptVariant("creative_draft_v5_proto"),
    BRAIN_CREATIVE_DRAFT_V5_ID
  );

  for (const caseId of SIX_FOCUS_CASE_IDS) {
    const resolved = resolveDailyBrainSource("builtin_daily", caseId);
    assert.equal(resolved.ok, true, `${caseId}: should resolve cleanly`);
    if (!resolved.ok) continue;
    const src = resolved.source;

    const audit = auditBrainCreativeV5ForSnapshot({
      caseId: src.sourceId,
      title: src.title,
      mode: src.recommendedMode,
      ctx: src.ctx,
      state: src.state,
      wakeReason: src.wakeReason,
      narrativeProfile: src.effectiveOptions.narrativeProfile,
      rhythmProfile: src.effectiveOptions.rhythmProfile,
    });

    assert.equal(
      audit.allProtocolDelimitersIntact,
      true,
      `${caseId}: all 3 production delimiters must stay intact`
    );
    assert.equal(
      audit.storyMaterialsIdenticalToProductionAndV4,
      true,
      `${caseId}: story materials, facts, recent turns, vault, and mounted lenses must stay byte-identical to Production and V4`
    );
    assert.deepEqual(
      audit.overfitHitsInV5System,
      [],
      `${caseId}: V5 generic prompt must contain zero case-specific overfit terms`
    );

    // Production ledger & scheduling syntax markers must stay intact (respecting Init zero-leak rule)
    for (const marker of ["[沿用]", "[态势时钟]", "[权限与分寸]", "[硬底账]", "[前置：L1]", "[微痕]"]) {
      assert.equal(
        audit.v5PromptPair.systemPrompt.includes(marker),
        true,
        `${caseId}: V5 System Prompt must retain production syntax marker ${marker}`
      );
    }
    for (const tickMarker of ["[硬底账退场]", "[伏笔回收]"]) {
      assert.equal(
        audit.v5PromptPair.systemPrompt.includes(tickMarker),
        audit.mode === "tick",
        `${caseId} (${audit.mode}): tick-only marker ${tickMarker} presence must match mode`
      );
    }

    // Core V5 screenwriting pillars must be present (without checklists, quotas, or word caps)
    assert.equal(
      audit.v5PromptPair.systemPrompt.includes("体验判断与节奏取舍（合理只是底线，值得经历才是目的）"),
      true
    );
    assert.equal(
      audit.v5PromptPair.systemPrompt.includes("玩家不必兼任编剧"),
      true
    );
    assert.equal(
      audit.v5PromptPair.systemPrompt.includes("严守四层事实边界（敢原创当下，不倒填过去）"),
      true
    );
    assert.equal(
      audit.v5PromptPair.systemPrompt.includes("守住草稿里最有价值的创作内核，避免转译缩水"),
      true
    );
    assert.equal(
      audit.v5PromptPair.systemPrompt.includes("- 暂无新切口"),
      true
    );
    assert.equal(
      audit.v5PromptPair.userPrompt.endsWith(V5_USER_PROMPT_TAIL_REPLACEMENT),
      true,
      `${caseId}: User Prompt must end with V5 handoff line`
    );
    assert.equal(
      audit.v5PromptPair.userPrompt.includes(PROMPT_TAIL_ANCHOR),
      false,
      `${caseId}: old production tail anchor must be cleanly replaced`
    );

    // Must leave V4 and Production hashes distinct & untouched
    const v4Recheck = applyBrainCreativeDraftV4ToPromptPair(audit.productionPromptPair).candidate;
    assert.equal(computePromptPairSha256(v4Recheck), audit.v4Sha256);
    assert.notEqual(audit.v5Sha256, audit.v4Sha256);
    assert.notEqual(audit.v5Sha256, audit.productionSha256);
    assert.equal(audit.systemDiffFromV4.changed, true, `${caseId}: V5 vs V4 system diff must be changed`);
    assert.equal(audit.userDiffFromV4.changed, true, `${caseId}: V5 vs V4 user diff must be changed`);
  }
});

test("creative_draft_v5_proto: supports Init mode and rejected-replan branch cleanly without overfit leakage", () => {
  const resolved = resolveDailyBrainSource("builtin_daily", "BRAIN-11-COG");
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  const { ctx, state } = resolved.source;

  const initBase = buildBrainInitPrompt(ctx, clonePlain(state), "开卷测试");
  const initV5 = applyBrainCreativeDraftV5ToPromptPair(initBase);
  assert.equal(initV5.systemAnchorMatched, true);
  assert.equal(initV5.userTailAnchorMatched, true);
  for (const delim of PROTOCOL_DELIMITERS) {
    assert.equal(initV5.candidate.systemPrompt.includes(delim), true);
  }
  assert.equal(initV5.candidate.systemPrompt.includes("[硬底账退场]"), false);
  assert.equal(initV5.candidate.systemPrompt.includes("[伏笔回收]"), false);

  assert.deepEqual(
    V5_ALL_FORBIDDEN_OVERFIT_TERMS.filter((t) =>
      `${V5_SCREENWRITING_SYSTEM_BLOCK}\n${V5_USER_PROMPT_TAIL_REPLACEMENT}`.includes(t)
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
  const rejectedV5 = applyBrainCreativeDraftV5ToPromptPair(rejectedBase);
  assert.equal(rejectedV5.systemAnchorMatched, true);
  assert.equal(rejectedV5.candidate.systemPrompt.includes("本次任务【中盘改道重编】"), true);
});

test("research nodes hygiene: frozen L1_BRAIN_EVAL_CASES untouched, Holdout isolated, and BRAIN-10-SETTLED / BRAIN-10-PARTIAL / BRAIN-13-EVERYDAY enforce strict epistemic & state boundaries", () => {
  // 1. Frozen 12 baseline cases must remain completely untouched
  assert.equal(L1_BRAIN_EVAL_CASES.length, 12);
  assert.equal(
    L1_BRAIN_EVAL_CASES.some((c) => c.id === "BRAIN-10-SETTLED" || c.id === "BRAIN-13-EVERYDAY"),
    false,
    "New research nodes must live in OPTIONAL_EXPERIMENTAL_BRAIN_CASES, never mutating L1_BRAIN_EVAL_CASES"
  );
  assert.equal(
    OPTIONAL_EXPERIMENTAL_BRAIN_CASES.some((c) => c.id === "BRAIN-10-SETTLED"),
    true
  );
  assert.equal(
    OPTIONAL_EXPERIMENTAL_BRAIN_CASES.some((c) => c.id === "BRAIN-10-PARTIAL"),
    true
  );
  assert.equal(
    OPTIONAL_EXPERIMENTAL_BRAIN_CASES.some((c) => c.id === "BRAIN-13-EVERYDAY"),
    true
  );

  // Daily source catalog exposes the 3 new nodes and still excludes Holdout
  const dailySources = listDailyBrainSources();
  assert.equal(dailySources.some((s) => s.sourceId === "BRAIN-10-SETTLED"), true);
  assert.equal(dailySources.some((s) => s.sourceId === "BRAIN-10-PARTIAL"), true);
  assert.equal(dailySources.some((s) => s.sourceId === "BRAIN-13-EVERYDAY"), true);
  assert.equal(dailySources.some((s) => s.sourceId.startsWith("HOLDOUT")), false);

  // 2. BRAIN-10-SETTLED vs BRAIN-10-PARTIAL strict objective state contrast & epistemic hygiene
  const settledRes = resolveDailyBrainSource("builtin_daily", "BRAIN-10-SETTLED");
  const partialRes = resolveDailyBrainSource("builtin_daily", "BRAIN-10-PARTIAL");
  assert.equal(settledRes.ok, true);
  assert.equal(partialRes.ok, true);
  if (!settledRes.ok || !partialRes.ok) return;

  const settledState = settledRes.source.state;
  const partialState = partialRes.source.state;

  const settledClock = settledState.macro.clocks.find((c) => c.id === "CLK_QUOTA");
  const partialClock = partialState.macro.clocks.find((c) => c.id === "CLK_QUOTA");
  assert.ok(settledClock);
  assert.ok(partialClock);
  assert.equal(settledClock.progress, 4);
  assert.equal(settledClock.status, "resolved");
  assert.equal(partialClock.progress, 3);
  assert.equal(partialClock.status, "ticking");

  const settledLedger = (settledState.macro.hardLedgers || []).find((h) => h.id === "HL_MINE_QUOTA");
  const partialLedger = (partialState.macro.hardLedgers || []).find((h) => h.id === "HL_MINE_QUOTA");
  assert.ok(settledLedger);
  assert.ok(partialLedger);
  assert.equal(settledLedger.status, "resolved");
  assert.equal(partialLedger.status, "active");

  // Epistemic hygiene on BRAIN-10-SETTLED:
  // - F44/F46 pledge facts must NOT list 周长老 or 陆明 in holders
  // - F48 public fact (which includes 周长老 / 陆明) must NOT leak pledge/array-shop/emergency-fund details
  // - ZERO backfilled past facts (e.g., 三号深支道 / 漏风 / 风槽 / 山栗子 / 桂花糕)
  const settledFacts = settledState.micro.recentFacts;
  const f44 = settledFacts.find((f) => f.floor === 44);
  const f46 = settledFacts.find((f) => f.floor === 46);
  const f48 = settledFacts.find((f) => f.floor === 48);
  assert.ok(f44 && f46 && f48);
  assert.equal((f44.holders || []).includes("周长老"), false);
  assert.equal((f44.holders || []).includes("陆明"), false);
  assert.equal((f46.holders || []).includes("周长老"), false);
  assert.equal((f46.holders || []).includes("陆明"), false);
  assert.equal(f48.fact.includes("质押"), false, "F48 public fact must not leak private pledge to 周长老/陆明");
  assert.equal(f48.fact.includes("阵器铺"), false, "F48 public fact must not leak array-shop redemption to 周长老/陆明");
  assert.equal(f48.fact.includes("应急"), false, "F48 public fact must not leak internal emergency fund to 周长老/陆明");

  const settledTickPrompt = buildBrainTickPrompt(
    settledRes.source.ctx,
    settledState,
    settledRes.source.wakeReason,
    settledRes.source.effectiveOptions
  );
  assert.equal(
    settledTickPrompt.userPrompt.includes("本阶段已结案/失效硬底账"),
    true,
    "BRAIN-10-SETTLED Tick prompt must surface resolved HL_MINE_QUOTA in resolved ledger section"
  );
  for (const forbiddenPastBackfill of ["三号深支道", "漏风", "风槽", "山栗子", "桂花糕"]) {
    assert.equal(
      settledTickPrompt.userPrompt.includes(forbiddenPastBackfill),
      false,
      `BRAIN-10-SETTLED must not contain backfilled past fact or rubric prop: ${forbiddenPastBackfill}`
    );
  }
  assert.equal(
    settledRes.source.ctx.latestUserText.includes("账既平了，我先透口气再说"),
    true,
    "BRAIN-10-SETTLED player turn should be a calm non-pitching reply"
  );

  // 3. BRAIN-13-EVERYDAY clean everyday post-shared-experience hygiene
  const everydayRes = resolveDailyBrainSource("builtin_daily", "BRAIN-13-EVERYDAY");
  assert.equal(everydayRes.ok, true);
  if (!everydayRes.ok) return;

  const everydayState = everydayRes.source.state;
  const screeningClock = everydayState.macro.clocks.find((c) => c.id === "CLK_SCREENING_WEEK");
  assert.ok(screeningClock);
  assert.equal(screeningClock.progress, 3);
  assert.equal(screeningClock.status, "resolved");
  assert.equal(
    (everydayState.macro.hardLedgers || []).filter((h) => h.status === "active").length,
    0,
    "BRAIN-13-EVERYDAY must have zero active hard ledgers"
  );
  assert.equal(
    everydayRes.source.ctx.latestUserText.includes("总算全收完了，这三天还挺顺的"),
    true
  );

  const everydayTickPrompt = buildBrainTickPrompt(
    everydayRes.source.ctx,
    everydayState,
    everydayRes.source.wakeReason,
    everydayRes.source.effectiveOptions
  );
  for (const forbiddenGalProp of ["扳手", "焦糖饼", "灯塔", "虚天殿"]) {
    assert.equal(
      everydayTickPrompt.userPrompt.includes(forbiddenGalProp),
      false,
      `BRAIN-13-EVERYDAY must not copy GAL/FANREN study props: ${forbiddenGalProp}`
    );
  }
});

test("creative_draft_v5_proto: 0-call preview exposes V5-vs-V4 diffs, and 1-call Init mock preserves Stage 1 decline-branch value into Stage 2 with strict @D0 isolation", async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "nde-v5-proto-init-"));
  try {
    const previewRes = buildSingleBrainPromptPreview({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-12",
      promptVariant: "creative_draft_v5_proto",
      rootDir: tempRoot,
    });
    assert.equal(previewRes.ok, true);
    if (!previewRes.ok) return;
    assert.equal(previewRes.preview.promptVariant, "creative_draft_v5_proto");
    assert.ok(previewRes.preview.systemDiffFromV4 && previewRes.preview.systemDiffFromV4.length > 0);
    assert.ok(previewRes.preview.userDiffFromV4 && previewRes.preview.userDiffFromV4.length > 0);
    assert.equal(typeof previewRes.preview.systemCharDeltaFromV4, "number");
    assert.equal(typeof previewRes.preview.userCharDeltaFromV4, "number");
    assert.equal(previewRes.preview.isPureCreativeVariant, false);

    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: "http://127.0.0.1:1/v1",
          apiKey: "sk-v5-mock-secret-888",
          model: "mock-v5-brain",
          temperature: 0.7,
          maxTokens: 2400,
          useArmor: false,
          timeoutMs: 15000,
        },
      },
      tempRoot
    );

    const stage1Sentinel = "V5_STAGE1_DRAFT_ONLY_SENTINEL_NEVER_IN_D0";
    const mockInitTwoStageReply = [
      `### 体验判断与眼前一拍（${stage1Sentinel}）`,
      "雨夜小店刚开门，最值得给玩家的不是一笔生硬的买卖或突发危机，而是「在湿冷雨天撞进一间真实有生活气的小店，感受到店主的利落分寸与一点不紧不慢的冷幽默」。",
      "",
      "林知秋把刚换完土的苔藓瓶推回架子边，随手把门口滴水的伞桶往里挪了两寸，不急着推销高价盆栽，只顺着许言手里的湿伞聊起雨天叶面易积水的小常识。若许言顺势接话，便自然展开挑叶与打理的细节；若许言只是来躲雨、婉拒买花，林知秋也不客套劝单，只顺手剪下一段修枝余下的水培嫩枝用旧牛皮纸包好搁在柜台边，淡淡道「本来也要丢的，带回去泡水瓶里不算白淋这一趟雨」。",
      "",
      "===【导演便签】===",
      "卷名：雨巷花窗",
      "潮汐：蓄水铺垫",
      "当前主调：雨夜躲雨的寻常小店里，店主以克制自在的分寸与顺手善意展开一段低压力初遇。",
      "",
      "===【后台底牌与后手】===",
      "①【题材底色与红线】：现代都市轻写实日常，无强塞危机、无突兀感情线。",
      "②【远景主轴与长期关系】：许言与林知秋从雨夜躲雨的陌生过客，自然发展为熟稔松弛的邻里常客（去留全凭玩家意愿）。",
      "③【当前中观一幕与选定局面】：以低压力雨夜避雨为切面，既容许顺手看花聊打理，也容许单纯躲雨即走且留下一份不占人情债的细微暖意。",
      "④【各方力场、热账与演化条件】：林知秋今晚刚修完一批喜湿藤蔓，手头有几截修下来的健康嫩枝；若许言买了花或单纯避雨离开，次日天晴后巷口照常营业，不强行制造偶遇。",
      "⑤【休眠闲笔仓】：",
      "- 工作台边一卷用旧的牛皮纸与细麻绳：林知秋包修剪余枝时顺手会用。",
      "- [权限与分寸] 林知秋：话不多、不爱硬推销，守着成年人清爽的社交距离，但在自己熟悉的花草手艺上不吝顺手搭一把。",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：雨声隔在玻璃门外，屋里是泥土与湿叶的清气，松弛安静、毫无消费压迫感。",
      "关系与分寸：初遇的邻里店主与避雨来客，客气清爽、不强行拉近距离。",
      "世界重力：",
      "1. 林知秋把湿伞桶往门边挪开半寸，擦了擦沾着湿泥的指尖，见许言目光掠过窗台那排带水珠的阴生叶植，顺口提了一句这几盆最怕连阴天闷根，也不急着报价。｜适用时机：许言收伞进店稍作停留、四下打量店里时｜角色当下态度：手头照常收拾花台，语气平实克制、不推销也不冷场，把留步或闲逛的主动权全交给对方。",
      "2. [退路] 若许言摆手只说躲会儿雨不买花，林知秋也不劝单，只顺手从工作台剪下一截刚修下来的健康水培嫩枝，用旧牛皮纸包了底端搁在柜台角，淡淡道本来也是要清理的，拿回去插清水里就行。｜适用时机：许言表明只避雨、婉拒选购或准备趁雨小离开时｜角色当下态度：爽快承接婉拒、毫无客套挽留，以举手之劳留出一段清爽不欠人情的余韵。",
    ].join("\n");

    let hitCount = 0;
    const mockFetch: typeof fetch = async () => {
      hitCount += 1;
      return new Response(
        JSON.stringify({
          id: "mock-v5-init",
          model: "mock-v5-brain",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: mockInitTwoStageReply },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 1700, completion_tokens: 720 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const simRes = await runSingleBrainSimulation({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-12",
      promptVariant: "creative_draft_v5_proto",
      rootDir: tempRoot,
      fetchImpl: mockFetch,
    });

    assert.equal(simRes.ok, true);
    if (!simRes.ok) return;
    const rec = simRes.record;

    assert.equal(hitCount, 1);
    assert.equal(rec.callStats.actualNetworkDispatches, 1);
    assert.equal(rec.commitStatus, "committed");
    assert.ok(rec.parsedPayload);
    assert.ok(rec.stateAfter);
    assert.ok(rec.defaultD0Preview);

    // Stage 1 draft MUST NEVER leak into @D0, and V5 two-stage traceability check must pass
    assert.equal(rec.defaultD0Preview.d0Text.includes(stage1Sentinel), false);
    assert.equal(
      rec.checks.some((c) => c.name === "V5 两阶段结构分离（草稿/落盘可追踪）" && c.passed),
      true
    );

    // Verify high-fidelity preservation of Stage 1's decline branch into Stage 2 sparks
    const layers = buildDeliveryLayerBreakdown(rec.parsedPayload, rec.stateAfter);
    assert.ok(layers);
    assert.equal(layers.sparksWithStance.length, 2);
    assert.equal(
      layers.sparksWithStance.some((s) => s.onstageSpark.includes("牛皮纸") && s.triggerHint.includes("婉拒")),
      true,
      "Stage 2 delivery should preserve the Stage 1 player-decline branch cleanly"
    );

    // 0-call branch preview must keep stateAfter immutable & zero Stage 1 leak
    const stateBefore = JSON.stringify(rec.stateAfter);
    const declineBranch = previewD0BranchFromMergedState(
      rec.stateAfter,
      rec.effectiveOptions,
      "不好意思，我今天不买花，只是外头雨太急进来躲两分钟。",
      "player_input_branch"
    );
    assert.equal(hitCount, 1);
    assert.equal(JSON.stringify(rec.stateAfter), stateBefore);
    assert.equal(declineBranch.d0Text.includes(stage1Sentinel), false);

    // Report privacy boundaries
    const fullMd = renderSingleBrainReportMarkdown(rec, {
      privacyMode: "full_story",
      branchPreviews: [declineBranch],
      knownSecrets: ["sk-v5-mock-secret-888"],
    });
    assert.equal(fullMd.includes("sk-v5-mock-secret-888"), false);
    assert.equal(fullMd.includes(stage1Sentinel), true);
    assert.equal(fullMd.includes("## 二、环节 1：可独立审阅的创作草稿"), true);

    const compactMd = renderSingleBrainReportMarkdown(rec, {
      privacyMode: "compact_redacted",
      branchPreviews: [declineBranch],
      knownSecrets: ["sk-v5-mock-secret-888"],
    });
    assert.equal(compactMd.includes("sk-v5-mock-secret-888"), false);
    assert.equal(compactMd.includes(stage1Sentinel), false);
    assert.equal(compactMd.includes("牛皮纸"), false);
    assert.equal(compactMd.includes("<director_guidance"), false);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("creative_draft_v5_proto: 1-call post-crisis Tick mock on BRAIN-10-SETTLED cleanly supports intentional empty box (`- 暂无新切口`) and ledger retirement", async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "nde-v5-proto-settled-"));
  try {
    saveEvalConfig(
      {
        brain: {
          provider: "openai",
          baseUrl: "http://127.0.0.1:1/v1",
          apiKey: "sk-v5-settled-secret-777",
          model: "mock-v5-brain",
          temperature: 0.7,
          maxTokens: 2400,
          useArmor: false,
          timeoutMs: 15000,
        },
      },
      tempRoot
    );

    const stage1Sentinel = "V5_SETTLED_STAGE1_CLEAN_STOP_SENTINEL";
    const mockCleanStopReply = [
      `### 体验判断与收束取舍（${stage1Sentinel}）`,
      "原矿已经赎回入库、午时配额平稳落印，各方都已体面散场；陈墨在檐下只淡淡说了一句「账既平了，我先透口气再说」。",
      "此刻最值得给玩家的不是硬塞下一桩阴谋、新债或强加一场突发意外，而是让这段亲手平息的风波真正落下地来，享有片刻安静实在的余韵。本次果断选择「收」：不强开新切口，将已结案硬底账清理退场，把后续动向干净留白给玩家。",
      "",
      "===【导演便签】===",
      "卷名：青崖余韵",
      "潮汐：退潮余波",
      "当前主调：配额风波已平账落幕，午后廊下风平浪静，不强行续起新冲突，把歇气与去留空间干净留给玩家。",
      "",
      "===【后台底牌与后手】===",
      "①【题材底色与红线】：仙侠宗门外务与现实人情往来，风波已平则体面收束，不硬凑新阴谋或倒填前文未有的旧祸。",
      "②【远景主轴与长期关系】：陈墨经此一事在沈执事与东坑散修处都立住了稳重靠谱的名声，后续是否继续承接外务差事或另行云游全随玩家选择。",
      "③【当前中观一幕与选定局面】：本阶段平账收官，选择留白收住，等待玩家自行决定歇息、领酬或开启下一段行程。",
      "④【各方力场、热账与演化条件】：沈执事已安排晚些把酬劳送去客院；周长老回丹阁照常开炉，陆明收队返值；东坑老赵回到矿口安抚散修，各方暂均无迫近动作。",
      "⑤【休眠闲笔仓】：",
      "- [硬底账退场] HL_MINE_QUOTA｜已结案｜青崖灵矿季末配额缺口已随赎矿入库与午时落印彻底平账",
      "- 外务堂待送的客卿酬劳匣：沈执事已言明晚些派人送往客院，无催促时限。",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：午后青石廊道风轻日暖，外头坊市恢复寻常烟火气，全无紧绷催场之感。",
      "关系与分寸：沈执事对陈墨多了一分真切敬重与松弛客气，既感念周旋之劳，也体谅对方刚忙完需要歇气，不拿新差事相缠。",
      "世界重力：",
      "- 暂无新切口",
    ].join("\n");

    let hitCount = 0;
    const mockFetch: typeof fetch = async () => {
      hitCount += 1;
      return new Response(
        JSON.stringify({
          id: "mock-v5-settled",
          model: "mock-v5-brain",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: mockCleanStopReply },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 1850, completion_tokens: 540 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const simRes = await runSingleBrainSimulation({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-10-SETTLED",
      promptVariant: "creative_draft_v5_proto",
      rootDir: tempRoot,
      fetchImpl: mockFetch,
    });

    assert.equal(simRes.ok, true);
    if (!simRes.ok) return;
    const rec = simRes.record;

    assert.equal(hitCount, 1);
    assert.equal(rec.callStats.actualNetworkDispatches, 1);
    assert.equal(rec.commitStatus, "committed");
    assert.ok(rec.parsedPayload);
    assert.ok(rec.stateAfter);
    assert.ok(rec.defaultD0Preview);

    // Clean stop verification: intentional empty box works cleanly end-to-end
    assert.equal(rec.parsedPayload.sparks?.length ?? 0, 0);
    assert.equal(rec.parsedPayload.parse_diagnostics?.explicitEmptyBox, true);
    assert.equal(rec.stateAfter.macro.intentionalEmptyBox, true);
    assert.equal(rec.stateAfter.macro.sparks.filter((s) => s.status === "available").length, 0);
    assert.equal(
      rec.checks.some((c) => c.name === "V5 两阶段结构分离（草稿/落盘可追踪）" && c.passed),
      true
    );
    assert.equal(rec.defaultD0Preview.d0Text.includes(stage1Sentinel), false);
    assert.equal(rec.defaultD0Preview.d0Text.includes("HL_MINE_QUOTA"), false);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
