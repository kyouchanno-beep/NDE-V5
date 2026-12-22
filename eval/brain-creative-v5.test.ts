import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "../nde-v5/prompts.ts";
import { applySyncResult, clonePlain } from "../nde-v5/state.ts";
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
  splitBrainOutputForTraceability,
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

const EXPERIMENTER_META_PHRASES = [
  "研究假设",
  "研究节点",
  "对照节点",
  "与平账后节点",
  "严格区分客观状态",
] as const;

test("creative_draft_v5_proto: sanitizes variant ID and passes zero-overfit, revised fact/history boundaries, protocol syntax, and story-material parity across all 6 focus cases", () => {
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

    // Core V5 screenwriting pillars + revised historical-invention & epistemic boundaries
    assert.equal(
      audit.v5PromptPair.systemPrompt.includes("体验判断与节奏取舍（合理只是底线，值得经历才是目的）"),
      true
    );
    assert.equal(
      audit.v5PromptPair.systemPrompt.includes("玩家不必兼任编剧"),
      true
    );
    assert.equal(
      audit.v5PromptPair.systemPrompt.includes("严守事实、原创历史与知情边界（敢原创兼容过往与幕后真相，严守既成事实与获知渠道）"),
      true
    );
    assert.equal(
      audit.v5PromptPair.systemPrompt.includes("已确认的既有事实与玩家授权边界"),
      true
    );
    assert.equal(
      audit.v5PromptPair.systemPrompt.includes("尚未确定、与已知事实兼容的世界与 NPC 过去"),
      true
    );
    assert.equal(
      audit.v5PromptPair.systemPrompt.includes("新构思的幕后真相、成立条件与揭示边界"),
      true
    );
    assert.equal(
      audit.v5PromptPair.systemPrompt.includes("条件性未来与未采用构想"),
      true
    );
    assert.equal(
      audit.v5PromptPair.systemPrompt.includes("必须作为当下或后续新出现的变化自然接入，不伪装成早已发生的旧史"),
      false,
      `${caseId}: old over-restrictive present/future-only wording must be removed`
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

test("research nodes hygiene: frozen L1_BRAIN_EVAL_CASES untouched, Holdout isolated, natural production ready-clock states preserved, strict F46/F48 awareness split, and zero experimenter wording in model prompts", () => {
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

  // 2. BRAIN-10-SETTLED vs BRAIN-10-PARTIAL: natural production clock state & strict epistemic boundaries
  const settledRes = resolveDailyBrainSource("builtin_daily", "BRAIN-10-SETTLED");
  const partialRes = resolveDailyBrainSource("builtin_daily", "BRAIN-10-PARTIAL");
  assert.equal(settledRes.ok, true);
  assert.equal(partialRes.ok, true);
  if (!settledRes.ok || !partialRes.ok) return;

  const settledState = settledRes.source.state;
  const partialState = partialRes.source.state;

  // Natural production applySyncResult leaves reached clocks at `ready` (NOT manually forced to `resolved`)
  const settledClock = settledState.macro.clocks.find((c) => c.id === "CLK_QUOTA");
  const partialClock = partialState.macro.clocks.find((c) => c.id === "CLK_QUOTA");
  assert.ok(settledClock);
  assert.ok(partialClock);
  assert.equal(settledClock.progress, 4);
  assert.equal(settledClock.status, "ready", "BRAIN-10-SETTLED must preserve natural production ready clock state");
  assert.equal(partialClock.progress, 3);
  assert.equal(partialClock.status, "ticking");

  const settledLedger = (settledState.macro.hardLedgers || []).find((h) => h.id === "HL_MINE_QUOTA");
  const partialLedger = (partialState.macro.hardLedgers || []).find((h) => h.id === "HL_MINE_QUOTA");
  assert.ok(settledLedger);
  assert.ok(partialLedger);
  assert.equal(settledLedger.status, "resolved");
  assert.equal(partialLedger.status, "active");

  // Real user/assistant floor correspondence on BRAIN-10-SETTLED:
  // - recentTurns strictly alternates user(45)->assistant(46)->user(47)->assistant(48)->user(49)->assistant(50)
  // - EVERY applySyncResult floor (recentFacts & post-F42 tensionHistory) sits on a real assistant turn (even floor),
  //   and every floor inside recentTurns (46, 48, 50) maps 1-to-1 to a `role === "assistant"` turn (ZERO Sync on user floors!).
  assert.deepEqual(
    settledRes.source.ctx.recentTurns.map((t) => `${t.floor}:${t.role}`),
    ["45:user", "46:assistant", "47:user", "48:assistant", "49:user", "50:assistant"],
    "BRAIN-10-SETTLED recentTurns must strictly alternate real user/assistant floors"
  );
  assert.equal(settledRes.source.ctx.lastFloor, 50);
  const recentTurnByFloor = new Map(settledRes.source.ctx.recentTurns.map((t) => [t.floor, t]));
  const settledFacts = settledState.micro.recentFacts;
  assert.deepEqual(
    settledFacts.map((f) => f.floor),
    [44, 46, 48, 50],
    "Every BRAIN-10-SETTLED Sync fact must sit on an authentic assistant floor (F44/F46/F48/F50)"
  );
  for (const f of settledFacts) {
    assert.equal(f.floor % 2, 0, `Sync fact floor F${f.floor} must be an assistant floor`);
    const turnInWindow = recentTurnByFloor.get(f.floor);
    if (turnInWindow) {
      assert.equal(
        turnInWindow.role,
        "assistant",
        `Sync floor F${f.floor} inside recentTurns must correspond to an assistant reply`
      );
    }
  }
  const postF42Tensions = (settledState.micro.tensionHistory || []).filter((t) => t.floor > 42);
  assert.deepEqual(
    postF42Tensions.map((t) => t.floor),
    [44, 46, 48, 50],
    "Every post-F42 tensionHistory record must align 1-to-1 with real assistant Sync floors"
  );

  // Strict epistemic hygiene across F44 / F46 / F48 / F50:
  // - F44 (老赵 pledge check + 外务堂 internal accounting/emergency funds): holders strictly 陈墨 & 沈执事
  //   (老赵 / 东街阵器铺掌柜 / 周长老 / 陆明 do NOT inherit 外务堂 internal accounting details)
  // - F46 (morning shop redemption + 坊市库房 warehousing): holders strictly 陈墨 & 沈执事
  //   (东街阵器铺掌柜 / 老赵 do NOT inherit 库房入册 or 外务堂 details; 周长老 / 陆明 unaware)
  // - F48 (public noon meeting settled & adjourned): public facts only; ZERO pledge/shop/internal-account/eaves leaks
  // - F50 (post-meeting private eaves exchange): holders strictly 陈墨 & 沈执事 (departed 周长老 / 陆明 / 老赵 excluded)
  const f44 = settledFacts.find((f) => f.floor === 44);
  const f46 = settledFacts.find((f) => f.floor === 46);
  const f48 = settledFacts.find((f) => f.floor === 48);
  const f50 = settledFacts.find((f) => f.floor === 50);
  assert.ok(f44 && f46 && f48 && f50);
  assert.deepEqual(
    f44.holders,
    ["陈墨", "沈执事"],
    "F44 contains 外务堂 internal accounting/emergency funds; 老赵 and 阵器铺掌柜 must NOT be holders"
  );
  assert.deepEqual(
    f46.holders,
    ["陈墨", "沈执事"],
    "F46 includes 坊市库房入册; 阵器铺掌柜, 老赵, 周长老, and 陆明 must NOT be holders"
  );
  assert.equal(f48.fact.includes("质押"), false, "F48 public meeting fact must not leak private pledge");
  assert.equal(f48.fact.includes("阵器铺"), false, "F48 public meeting fact must not leak array-shop redemption");
  assert.equal(f48.fact.includes("应急"), false, "F48 public meeting fact must not leak internal emergency fund");
  assert.equal(f48.fact.includes("檐下"), false, "F48 public meeting fact must not include post-meeting private eaves talk");
  assert.deepEqual(
    f48.holders,
    ["陈墨", "沈执事", "周长老", "陆明", "老赵"],
    "F48 public meeting fact holders match all meeting participants"
  );
  assert.deepEqual(
    f50.holders,
    ["陈墨", "沈执事"],
    "F50 private eaves talk must only list 陈墨 and 沈执事 as holders"
  );

  const settledAudit = auditBrainCreativeV5ForSnapshot({
    caseId: settledRes.source.sourceId,
    title: settledRes.source.title,
    mode: settledRes.source.recommendedMode,
    ctx: settledRes.source.ctx,
    state: settledState,
    wakeReason: settledRes.source.wakeReason,
    narrativeProfile: settledRes.source.effectiveOptions.narrativeProfile,
    rhythmProfile: settledRes.source.effectiveOptions.rhythmProfile,
  });
  // Record actual natural production router result on the aligned 4-assistant-turn snapshot (without gaming lenses)
  assert.deepEqual(
    settledAudit.mountedLenses,
    ["转向承接与旧案重估", "因果余波与旧痕回收"],
    "BRAIN-10-SETTLED actual production lens routing result"
  );
  assert.equal(
    settledAudit.v5PromptPair.userPrompt.includes("本阶段已结案/失效硬底账"),
    true,
    "BRAIN-10-SETTLED Tick prompt must still surface resolved HL_MINE_QUOTA"
  );
  assert.equal(
    settledAudit.v5PromptPair.userPrompt.includes("CLK_QUOTA"),
    true,
    "BRAIN-10-SETTLED Tick prompt must surface natural ready CLK_QUOTA for Brain to observe/settle"
  );
  for (const forbiddenPastBackfill of ["三号深支道", "漏风", "风槽", "山栗子", "桂花糕"]) {
    assert.equal(
      settledAudit.v5PromptPair.userPrompt.includes(forbiddenPastBackfill),
      false,
      `BRAIN-10-SETTLED must not contain unrelated study props: ${forbiddenPastBackfill}`
    );
  }
  assert.equal(
    settledRes.source.ctx.latestUserText.includes("账既平了，我先透口气再说"),
    true
  );

  // 3. BRAIN-13-EVERYDAY clean everyday post-shared-experience hygiene (preserving natural ready clock!)
  const everydayRes = resolveDailyBrainSource("builtin_daily", "BRAIN-13-EVERYDAY");
  assert.equal(everydayRes.ok, true);
  if (!everydayRes.ok) return;

  const everydayState = everydayRes.source.state;
  const screeningClock = everydayState.macro.clocks.find((c) => c.id === "CLK_SCREENING_WEEK");
  assert.ok(screeningClock);
  assert.equal(screeningClock.progress, 3);
  assert.equal(
    screeningClock.status,
    "ready",
    "BRAIN-13-EVERYDAY must preserve natural production ready clock state"
  );
  assert.equal(
    (everydayState.macro.hardLedgers || []).filter((h) => h.status === "active").length,
    0,
    "BRAIN-13-EVERYDAY must have zero active hard ledgers"
  );
  assert.equal(
    everydayRes.source.ctx.latestUserText.includes("总算全收完了，这三天还挺顺的"),
    true
  );

  const partialTickPrompt = buildBrainTickPrompt(
    partialRes.source.ctx,
    partialState,
    partialRes.source.wakeReason,
    partialRes.source.effectiveOptions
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

  // 4. ZERO experimenter meta wording in ANY actual model-facing prompt of the 3 new research nodes
  for (const [label, userPrompt] of [
    ["BRAIN-10-SETTLED", settledAudit.v5PromptPair.userPrompt],
    ["BRAIN-10-PARTIAL", partialTickPrompt.userPrompt],
    ["BRAIN-13-EVERYDAY", everydayTickPrompt.userPrompt],
  ] as const) {
    for (const metaPhrase of EXPERIMENTER_META_PHRASES) {
      assert.equal(
        userPrompt.includes(metaPhrase),
        false,
        `${label}: model-facing userPrompt must NOT contain experimenter phrase "${metaPhrase}"`
      );
    }
  }
});

test("creative_draft_v5_proto: BRAIN-12 Init mock (matching afternoon pothos scene) explicitly diagnoses all 5 delivery layers (draft -> delivery -> merged box -> 1st-turn @D0 -> subsequent Sync pick)", async () => {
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
    const altIdeaMarker = "留店换土试救";
    const mockInitTwoStageReply = [
      `### 体验判断与眼前一拍（${stage1Sentinel}）`,
      "午后三点半的阳光斜斜照进南街拐角绿植铺，许言刚搬到两条街外、拎着一盆浇水过勤闷着根的发黄小绿萝进店问耐阴省心的盆栽，林知秋已把绿萝放到操作台边并顺口问起对方屋里窗户朝向。",
      "这一拍最值得给玩家的不是硬凑的社区麻烦，而是在明朗松弛的午后小店里，既顺手挑到贴合自家朝向的耐造盆栽，又能感受到林知秋爱救蔫盆栽的那点专业兴致与冷幽默分寸。",
      `若许言顺着聊起窗户朝向和浇水习惯，林知秋便带着看靠墙那排虎皮兰、一叶兰并随口给难伺候的盆栽起外号；若许言觉得这盆发黄小绿萝救不回来打算直接放弃、只买新盆或干脆先走，林知秋也不劝单，而是按自己偏爱救活办公桌蔫绿植的脾性，先征得许言同意，问能不能把这盆「${altIdeaMarker}」——留在最里排空位换透气陶土缓几天，自己顺手试着救一救。`,
      "",
      "===【导演便签】===",
      "卷名：南街窗光",
      "潮汐：蓄水铺垫",
      "当前主调：午后阳光透亮的拐角绿植铺里，店主以专业利落又带点冷幽默的分寸陪新搬来的邻居挑耐阴盆栽，并留出处理发黄小绿萝的自在空间。",
      "",
      "===【后台底牌与后手】===",
      "①【题材底色与红线】：现代社区轻写实日常，严禁空降危机、神秘秘密或擅自替许言补写未确认的搬家原因。",
      "②【远景主轴与长期关系】：许言与林知秋从初搬入南街的邻里顾客与店主，按玩家意愿自然决定是否常来闲逛或顺手寄养盆栽。",
      "③【当前中观一幕与选定局面】：以午后进店挑耐阴盆栽与诊断闷根小绿萝为眼前切面，同时容许顺聊选购、试着救绿萝、放弃旧盆或礼貌离开。",
      `④【各方力场、热账与演化条件】：林知秋对救活别人养蔫的办公桌绿植有安静的成就感，操作台边刚好有刚配好的透气粗陶土与空陶盆；若许言打算放弃这盆绿萝，林知秋会先征得对方同意再问是否愿「${altIdeaMarker}」，若许言带走或婉拒则爽快尊重，不强留。`,
      "⑤【休眠闲笔仓】：",
      "- 最里排挂白牌子的熟客寄养区：几盆带手写外号的小盆栽正在缓气，日后聊熟了自然可提起。",
      "- [权限与分寸] 林知秋：待生客不急不躁、不硬推销，动手处置他人盆栽前必先问过主人意思。",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：午后三点半日光透亮，操作台边飘着潮湿配土的清气，松弛家常、毫无消费压迫感。",
      "关系与分寸：刚搬到附近的邻里新客与绿植铺店主，客气随和、保留各自自在的距离。",
      "世界重力：",
      "1. 林知秋顺着许言答出的窗户朝向，朝靠墙那排虎皮兰和一叶兰抬了抬下巴，顺手拎起一盆叶尖带金边的虎皮兰介绍耐阴省心的养法，顺口调侃这号选手只要别天天勤快灌水就很难养死。｜适用时机：许言回答屋里窗户朝向、继续看耐阴盆栽时｜角色当下态度：温和利落里带点冷幽默，把挑不挑、买不买的主动权完全交给对方。",
      `2. [退路] 林知秋听出许言打算放弃操作台边那盆闷根发黄的小绿萝，并不多劝，只指了指盆底还发白的一截新根，先征得许言同意，问既然原本要丢、能不能把这盆${altIdeaMarker}，放在最里排换盆透气陶土自己试着缓几天。｜适用时机：许言表示放弃这盆发黄绿萝、婉拒救治或准备离开时｜角色当下态度：爽快承接婉拒、毫无强卖或挽留，只是出于爱救蔫盆栽的个人兴致先问过主人意思，答应与否都轻松收尾。`,
    ].join("\n");

    let hitCount = 0;
    const mockFetch: typeof fetch = async () => {
      hitCount += 1;
      return new Response(
        JSON.stringify({
          id: "mock-v5-init-pothos",
          model: "mock-v5-brain",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: mockInitTwoStageReply },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 1700, completion_tokens: 740 },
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
    assert.equal(
      rec.checks.some((c) => c.name === "V5 两阶段结构分离（草稿/落盘可追踪）" && c.passed),
      true
    );

    // Layer 1: 草稿有此构想（且草稿内容绝不泄漏进 @D0）
    const split = splitBrainOutputForTraceability({
      cleanText: rec.rawOutput.cleanText,
      rawText: rec.rawOutput.rawText,
      thinking: rec.rawOutput.thinking,
    });
    assert.equal(split.hasCleanTwoStageSplit, true);
    assert.equal(split.creativeDraftText.includes(stage1Sentinel), true);
    assert.equal(split.creativeDraftText.includes(altIdeaMarker), true);
    assert.equal(rec.defaultD0Preview.d0Text.includes(stage1Sentinel), false);

    // Layer 2: 工程交付中保留此构想
    assert.equal(split.engineeringDeliveryText.includes(altIdeaMarker), true);
    assert.equal(
      (rec.parsedPayload.sparks || []).some((s) => s.onstage_spark.includes(altIdeaMarker)),
      true
    );

    // Layer 3: 合盘后候选卡中存在
    const layers = buildDeliveryLayerBreakdown(rec.parsedPayload, rec.stateAfter);
    assert.ok(layers);
    assert.equal(layers.sparksWithStance.length, 2);
    const altSpark = rec.stateAfter.macro.sparks.find(
      (s) => s.status === "available" && s.onstage_spark.includes(altIdeaMarker)
    );
    assert.ok(altSpark, "Merged spark box must retain the alternative pothos-rescue card as available");

    // Layer 4: 换盒首轮自然婉拒输入下，验证生产真实选卡行为（单卡首轮默认选第 1 张，不强改选卡逻辑！）
    const stateBefore = JSON.stringify(rec.stateAfter);
    const declineFirstTurn = previewD0BranchFromMergedState(
      rec.stateAfter,
      rec.effectiveOptions,
      "屋里朝北光一般，这盆发黄的绿萝估计救不活了我不折腾了，今天先不买了，谢啦。",
      "player_input_branch"
    );
    assert.equal(hitCount, 1);
    assert.equal(JSON.stringify(rec.stateAfter), stateBefore);
    assert.equal(declineFirstTurn.d0Text.includes(stage1Sentinel), false);
    assert.equal(
      declineFirstTurn.d0Text.includes("虎皮兰"),
      true,
      "On first turn after box swap, production default single-card selector delivers primary Spark 1"
    );
    assert.equal(
      declineFirstTurn.d0Text.includes(altIdeaMarker),
      false,
      "Honestly record that a natural decline input on first turn does NOT auto-switch to Spark 2 before Sync picks"
    );

    // Layer 5: 后续 Sync 主动点选该备选切口后，能够 cleanly 递达 @D0
    const afterSyncPick = applySyncResult(
      clonePlain(rec.stateAfter),
      {
        in_world_time: "午后三点四十",
        fact_line: "许言表示屋里朝北、打算放弃这盆发黄绿萝，暂时不买新盆准备离开。",
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: ["许言", "林知秋"],
        fact_holders: ["许言", "林知秋"],
        consumed_spark_ids: [],
        expired_spark_ids: [],
        clock_ticks: [],
        improv_seed: "",
        intensity: "calm",
        tension_mood: "neutral",
        scene_shifted: false,
        next_stage_mode: "play_picks",
        d0_pick_ids: [altSpark.id],
        brief_for_brain: "",
        player_stance: "withdrawing",
      },
      4,
      0,
      5,
      { playerName: "许言" }
    ).state;

    const afterSyncD0 = previewD0BranchFromMergedState(
      afterSyncPick,
      rec.effectiveOptions,
      "我顺手把空手提袋叠起来，准备往门边走。",
      "player_input_branch"
    );
    assert.equal(afterSyncD0.d0Text.includes(stage1Sentinel), false);
    assert.equal(
      afterSyncD0.d0Text.includes(altIdeaMarker),
      true,
      "Once Sync explicitly selects the alternative card, it is cleanly delivered into @D0"
    );

    // Report privacy boundaries
    const fullMd = renderSingleBrainReportMarkdown(rec, {
      privacyMode: "full_story",
      branchPreviews: [declineFirstTurn],
      knownSecrets: ["sk-v5-mock-secret-888"],
    });
    assert.equal(fullMd.includes("sk-v5-mock-secret-888"), false);
    assert.equal(fullMd.includes(stage1Sentinel), true);
    assert.equal(fullMd.includes("## 二、环节 1：可独立审阅的创作草稿"), true);

    const compactMd = renderSingleBrainReportMarkdown(rec, {
      privacyMode: "compact_redacted",
      branchPreviews: [declineFirstTurn],
      knownSecrets: ["sk-v5-mock-secret-888"],
    });
    assert.equal(compactMd.includes("sk-v5-mock-secret-888"), false);
    assert.equal(compactMd.includes(stage1Sentinel), false);
    assert.equal(compactMd.includes(altIdeaMarker), false);
    assert.equal(compactMd.includes("<director_guidance"), false);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("creative_draft_v5_proto: BRAIN-10-SETTLED natural ready-clock comparison separates hard-ledger retirement, clock settlement, and intentional empty box", async () => {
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
    const buildCleanStopReply = (includeExplicitClockSettlement: boolean) =>
      [
        `### 体验判断与收束取舍（${stage1Sentinel}）`,
        "原矿已经赎回入库、午时配额平稳落印，各方都已体面散场；陈墨在檐下只淡淡说了一句「账既平了，我先透口气再说」。",
        "此刻最值得给玩家的不是硬塞下一桩新债或强加一场突发意外，而是让这段亲手平息的风波真正落下地来，享有片刻安静实在的余韵。本次选择「收」：不强开新切口，把后续动向干净留白给玩家。",
        "",
        "===【导演便签】===",
        "卷名：青崖余韵",
        "潮汐：退潮余波",
        "当前主调：配额风波已平账落幕，午后廊下风平浪静，不强行续起新冲突，把歇气与去留空间干净留给玩家。",
        "",
        "===【后台底牌与后手】===",
        "①【题材底色与红线】：仙侠宗门外务与现实人情往来，风波已平则体面收束，不硬凑新阴谋。",
        "②【远景主轴与长期关系】：陈墨经此一事在沈执事与东坑散修处都立住了稳重靠谱的名声，后续去留全随玩家选择。",
        "③【当前中观一幕与选定局面】：本阶段平账收官，选择留白收住，等待玩家自行决定歇息、领酬或开启下一段行程。",
        "④【各方力场、热账与演化条件】：沈执事已安排晚些把酬劳送去客院；周长老回丹阁照常开炉，陆明收队返值；东坑老赵回到矿口安抚散修，各方暂均无迫近动作。",
        "⑤【休眠闲笔仓】：",
        ...(includeExplicitClockSettlement
          ? [
              "- [态势时钟] CLK_QUOTA｜季末配额落印时限｜类型：客观期限｜4/4｜已结算｜条件：每跨越一个明确时段推进1格｜溢出：午时配额已足额平账落印，时限已结算关闭",
            ]
          : []),
        "- [硬底账退场] HL_MINE_QUOTA｜已结案｜青崖灵矿季末配额缺口已随赎矿入库与午时落印彻底平账",
        "- 外务堂待送的客卿酬劳匣：沈执事已言明晚些派人送往客院，无催促时限。",
        "",
        "===【当期台前风向与引子】===",
        "场域气压：午后青石廊道风轻日暖，外头坊市恢复寻常烟火气，全无紧绷催场之感。",
        "关系与分寸：沈执事对陈墨多了一分真切敬重与松弛客气，既感念周旋之劳，也体谅对方刚忙完需要歇气，不拿新差事相缠。",
        "世界重力：",
        "- 暂无新切口",
      ].join("\n");

    const makeMockFetch = (reply: string): typeof fetch => async () =>
      new Response(
        JSON.stringify({
          id: "mock-v5-settled",
          model: "mock-v5-brain",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: reply },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 1850, completion_tokens: 540 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );

    // Case A: Hard ledger retired + intentional empty box, WITHOUT explicit CLK_QUOTA settlement
    const simWithoutClockSettle = await runSingleBrainSimulation({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-10-SETTLED",
      promptVariant: "creative_draft_v5_proto",
      rootDir: tempRoot,
      fetchImpl: makeMockFetch(buildCleanStopReply(false)),
    });
    assert.equal(simWithoutClockSettle.ok, true);
    if (!simWithoutClockSettle.ok) return;
    const recA = simWithoutClockSettle.record;
    assert.ok(recA.parsedPayload && recA.stateAfter && recA.defaultD0Preview);

    // Case B: Identical reply + 1 explicit production clock settlement line (`已结算`)
    const simWithClockSettle = await runSingleBrainSimulation({
      sourceKind: "builtin_daily",
      sourceId: "BRAIN-10-SETTLED",
      promptVariant: "creative_draft_v5_proto",
      rootDir: tempRoot,
      fetchImpl: makeMockFetch(buildCleanStopReply(true)),
    });
    assert.equal(simWithClockSettle.ok, true);
    if (!simWithClockSettle.ok) return;
    const recB = simWithClockSettle.record;
    assert.ok(recB.parsedPayload && recB.stateAfter && recB.defaultD0Preview);

    // Both cleanly retire hard ledger, emit intentional empty box, pass V5 split, and leak zero Stage 1 / HL_MINE_QUOTA
    for (const rec of [recA, recB]) {
      assert.equal(rec.commitStatus, "committed");
      assert.equal(rec.parsedPayload!.sparks?.length ?? 0, 0);
      assert.equal(rec.parsedPayload!.parse_diagnostics?.explicitEmptyBox, true);
      assert.equal(rec.stateAfter!.macro.intentionalEmptyBox, true);
      assert.equal(
        rec.stateAfter!.macro.sparks.filter((s) => s.status === "available").length,
        0
      );
      assert.equal(
        rec.checks.some((c) => c.name === "V5 两阶段结构分离（草稿/落盘可追踪）" && c.passed),
        true
      );
      assert.equal(rec.defaultD0Preview!.d0Text.includes(stage1Sentinel), false);
      assert.equal(rec.defaultD0Preview!.d0Text.includes("HL_MINE_QUOTA"), false);
    }

    // Key behavioral difference on natural ready CLK_QUOTA:
    const clockA = recA.stateAfter.macro.clocks.find((c) => c.id === "CLK_QUOTA");
    const clockB = recB.stateAfter.macro.clocks.find((c) => c.id === "CLK_QUOTA");
    assert.ok(clockA, "Without explicit clock settlement, CLK_QUOTA remains in stateAfter.macro.clocks");
    assert.equal(
      clockA.status,
      "ready",
      "Without explicit clock settlement, CLK_QUOTA stays ready (4/4) even when empty box is emitted"
    );
    assert.equal(
      !clockB || clockB.status === "resolved",
      true,
      "With explicit `[态势时钟] ... 已结算`, mergeBrainPayload cleanly retires/removes CLK_QUOTA"
    );

    const resolvedSrc = resolveDailyBrainSource("builtin_daily", "BRAIN-10-SETTLED");
    assert.equal(resolvedSrc.ok, true);
    if (!resolvedSrc.ok) return;

    const nextTickPromptA = buildBrainTickPrompt(
      resolvedSrc.source.ctx,
      recA.stateAfter,
      "后续轮次核查",
      resolvedSrc.source.effectiveOptions
    );
    const nextTickPromptB = buildBrainTickPrompt(
      resolvedSrc.source.ctx,
      recB.stateAfter,
      "后续轮次核查",
      resolvedSrc.source.effectiveOptions
    );
    assert.equal(
      nextTickPromptA.userPrompt.includes("CLK_QUOTA"),
      true,
      "Next Brain Tick STILL sees unsettled ready CLK_QUOTA in Case A"
    );
    assert.equal(
      nextTickPromptB.userPrompt.includes("CLK_QUOTA"),
      false,
      "Next Brain Tick NO LONGER sees explicitly settled CLK_QUOTA in Case B"
    );

    // Current-turn @D0 comparison between Case A and Case B (both empty-box clean stops; document exact parity)
    assert.equal(
      recA.defaultD0Preview.d0Text,
      recB.defaultD0Preview.d0Text,
      "Current-turn @D0 is identical between unsettled-ready vs explicitly-settled clock when both emit `- 暂无新切口`"
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
