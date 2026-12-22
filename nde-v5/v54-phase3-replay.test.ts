import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { harvestContext } from "./harvester";
import {
  parseBrainProseOutput,
  validateAndSanitizeSyncResult,
  validateBrainCommitPayload,
} from "./llm";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "./prompts";
import {
  applySyncResult,
  buildDiagnosticReportMarkdown,
  buildSlimBackupState,
  clonePlain,
  createDefaultApiSettings,
  createDefaultState,
  evaluateBrainWakeup,
  mergeBrainPayload,
  NDE_DISPLAY_VERSION,
  reconcileLoadedChatState,
  rollbackToFloor,
  saveFloorCheckpoint,
} from "./state";
import { compileAdvisoryCompass } from "./firewall";
import { selectTailConditionalOperators } from "./funnel";
import type { ApiSettings, NdeV5State } from "./types";

/**
 * V5.4 Phase 3 Closeout: Continuous Offline Replay & Conditional Relation Guidance Suite.
 *
 * STRICT EVIDENCE BOUNDARY:
 * - [SIMULATED_INPUT]: Canned player turns, Sync JSON outputs, and Brain prose drafts.
 * - [PRODUCTION_RUNTIME]: Real production code paths (`harvestContext`, `parseBrainProseOutput`,
 *   `validateBrainCommitPayload`, `validateAndSanitizeSyncResult`, `mergeBrainPayload`,
 *   `applySyncResult`, `evaluateBrainWakeup`, `buildBrainInitPrompt`, `buildBrainTickPrompt`,
 *   `compileAdvisoryCompass`, `selectTailConditionalOperators`).
 * - This suite verifies deterministic multi-turn state propagation, wakeup gating,
 *   prompt construction, Brain commit validation, and full `@D0` firewall projection WITHOUT live LLM calls.
 *   It MUST NOT be cited as proof of real LLM creative writing quality.
 */

function makeAutoApi(): ApiSettings {
  const api = createDefaultApiSettings();
  api.brainTriggerMode = "auto";
  api.brainCooldownTurns = 5;
  api.d0PressureMode = "auto";
  api.d0MaxPlotSparks = 1;
  api.d0RespectClimaxBlank = true;
  return api;
}

function runSyncStep(
  state: NdeV5State,
  rawSyncJson: Record<string, unknown>,
  floor: number,
  api: ApiSettings
): NdeV5State {
  // [PRODUCTION_RUNTIME] Validate Sync JSON through the real schema sanitizer
  const knownSparkIds = (state.macro.sparks || []).map((s) => s.id);
  const validated = validateAndSanitizeSyncResult(rawSyncJson, { knownSparkIds });
  assert.equal(validated.ok, true, `Sync payload at F${floor} must pass production validation`);
  if (!validated.ok || !validated.value) throw new Error(validated.reason || "invalid sync");

  // [PRODUCTION_RUNTIME] Settle Sync into state via real state machine
  const applied = applySyncResult(state, validated.value, floor, 0, api.brainCooldownTurns, {
    d0PressureMode: api.d0PressureMode,
    d0RespectClimaxBlank: api.d0RespectClimaxBlank,
    d0MaxPlotSparks: api.d0MaxPlotSparks,
    playerName: "顾宁",
  });
  return applied.state;
}

function commitBrainStep(
  state: NdeV5State,
  rawProse: string,
  floor: number,
  isInit: boolean
): NdeV5State {
  // [PRODUCTION_RUNTIME] Parse + run real Brain commit gate before merging into state
  const parsed = parseBrainProseOutput(rawProse);
  assert.ok(parsed, `Brain prose at F${floor} (isInit=${isInit}) must parse cleanly`);
  const validation = validateBrainCommitPayload(parsed, {
    existingBackstageVault: state.macro.backstageVault,
    isInit,
  });
  assert.equal(
    validation.ok,
    true,
    `Brain payload at F${floor} must pass validateBrainCommitPayload: ${validation.reason || ""}`
  );
  return mergeBrainPayload(state, parsed!, floor, isInit).state;
}

function compileD0(state: NdeV5State, api: ApiSettings) {
  return compileAdvisoryCompass(state, {
    d0PressureMode: api.d0PressureMode,
    d0RespectClimaxBlank: api.d0RespectClimaxBlank,
    d0MaxPlotSparks: api.d0MaxPlotSparks,
  });
}

function countOccurrences(text: string, needle: string): number {
  if (!needle) return 0;
  return text.split(needle).length - 1;
}

test("V5.4-P3-1: relation guidance stays a single concise conditional reference across F4/F6/F8 and Brain NO-OP at F10", () => {
  const api = makeAutoApi();

  // [SIMULATED_INPUT] Initial Brain output at F4 setting an old nickname habit + durable boundary
  const initBrainProse = [
    "===【导演便签】===",
    "卷名：冬夜灯下",
    "潮汐：蓄水铺垫",
    "当前主调：屋里暖灯安静，两人各自收拾旧账。",
    "",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：平实都市日常。",
    "②【远景主轴与长期关系】：慢慢磨合日常分寸。",
    "③【当前中观一幕与选定局面】：冬夜静坐闲聊。",
    "④【各方力场、热账与演化条件】：沈砚习惯在家唤对方小名，同时尊重对方书桌私物边界。",
    "⑤【休眠闲笔仓】：- 旧台灯：灯罩边有一道搬家留下的细裂纹。",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：客厅灯光柔和，适合松弛慢聊。",
    "关系与分寸：在家仍顺口唤阿辞小名，未获明确同意绝不擅自翻看对方锁着的工作笔记本。",
    "1. 桌上的红茶晾得刚好，沈砚顺手把热杯往对方手边推了半寸。｜适用时机：闲聊停顿时｜角色当下态度：放松温和",
  ].join("\n");

  let state = commitBrainStep(createDefaultState("v54_p3_guard_conditional"), initBrainProse, 4, true);

  const assertSingleConciseConditionalRelation = (d0Text: string, suppressionReasons: string[], label: string) => {
    assert.ok(
      d0Text.includes(
        "⚖️【关系与分寸】（参考基线 · 最新明确正文变化优先，既有长期边界继续有效，单次许可不自动外推）"
      ),
      `${label}: ⚖️【关系与分寸】 must carry concise conditional reference`
    );
    assert.equal(
      countOccurrences(d0Text, "最新明确正文变化优先"),
      1,
      `${label}: precedence note must appear exactly ONCE (zero duplicate paragraphs)`
    );
    assert.ok(
      !d0Text.includes("仅守住下方关系与分寸底线"),
      `${label}: 🧭【使用原则】 must NOT treat relation baseline as an absolute hard floor overriding newer prose`
    );
    assert.ok(
      !suppressionReasons.includes("relation_guard_aged_precedence"),
      `${label}: fact-count/turn-count aged-guard heuristic must be completely removed`
    );
  };

  // F4 (immediately after Init)
  const d0F4 = compileD0(state, api);
  assertSingleConciseConditionalRelation(d0F4.d0Text, d0F4.suppressionReasons, "F4 init");
  assert.ok(d0F4.d0Text.includes("未获明确同意绝不擅自翻看对方锁着的工作笔记本"));

  // [SIMULATED_INPUT] F6 (Turn 1): Player switches from nickname to full name; Sync chooses climax_blank
  state = runSyncStep(
    state,
    {
      fact_line: "沈砚答应林辞，此后在家里也改口叫全名“林辞”不再叫小名。",
      intensity: "calm",
      tension_mood: "intimate",
      next_stage_mode: "climax_blank",
      consumed_spark_ids: [],
      d0_pick_ids: [],
      d0_pressure: "subtle",
      d0_pressure_reason: "静坐交心让戏",
      scene_shifted: false,
      player_stance: "investing",
    },
    6,
    api
  );
  assert.equal(evaluateBrainWakeup(state, api, 6, false).shouldWake, false, "F6 climax_blank keeps Brain asleep");

  // Inspect F6 @D0 immediately after nickname -> full name switch (fixes consultant F6 defect!)
  const d0F6 = compileD0(state, api);
  assert.equal(d0F6.stageMode, "climax_blank");
  assertSingleConciseConditionalRelation(d0F6.d0Text, d0F6.suppressionReasons, "F6 immediate switch");
  assert.ok(
    d0F6.d0Text.includes("未获明确同意绝不擅自翻看对方锁着的工作笔记本"),
    "F6 durable boundary remains intact"
  );
  assert.ok(
    d0F6.d0Text.includes("参考下方关系与分寸"),
    "F6 keep_blank policy references relation guidance softly without duplicating precedence wording"
  );

  // [SIMULATED_INPUT] F8 (Turn 2): Second consecutive climax_blank turn; full name in use
  state = runSyncStep(
    state,
    {
      fact_line: "沈砚开口已自然改口叫全名“林辞”，两人隔着茶几继续安安静静聊近况。",
      intensity: "calm",
      tension_mood: "intimate",
      next_stage_mode: "climax_blank",
      consumed_spark_ids: [],
      d0_pick_ids: [],
      d0_pressure: "subtle",
      d0_pressure_reason: "温存延续让戏",
      scene_shifted: false,
      player_stance: "investing",
    },
    8,
    api
  );
  assert.equal(evaluateBrainWakeup(state, api, 8, false).shouldWake, false, "F8 climax_blank keeps Brain asleep");

  // Inspect F8 @D0: still single non-duplicated conditional reference (fixes consultant F8 duplication defect!)
  const d0F8 = compileD0(state, api);
  assert.equal(d0F8.stageMode, "climax_blank");
  assertSingleConciseConditionalRelation(d0F8.d0Text, d0F8.suppressionReasons, "F8 2nd climax_blank");
  assert.ok(d0F8.d0Text.includes("未获明确同意绝不擅自翻看对方锁着的工作笔记本"));

  // [SIMULATED_INPUT] F10: Simulate a Brain NO-OP reply advancing lastBrainFloor to 10 while old nonSpoilerGuard stays
  state = runSyncStep(
    state,
    {
      fact_line: "两人坐在窗边继续闲聊，未再提旧称谓，也未碰书桌上锁着的笔记本。",
      intensity: "calm",
      tension_mood: "intimate",
      next_stage_mode: "climax_blank",
      consumed_spark_ids: [],
      d0_pick_ids: [],
      d0_pressure: "subtle",
      d0_pressure_reason: "安稳相处让戏",
      scene_shifted: false,
      player_stance: "investing",
    },
    10,
    api
  );
  const noopBrainProse = [
    "===【导演便签】===",
    "[NO-OP] 当前节奏平稳，暂无需重写底牌与切口。",
  ].join("\n");
  state = commitBrainStep(state, noopBrainProse, 10, false);
  assert.equal(state.macro.lastBrainFloor, 10, "NO-OP Brain reply advances lastBrainFloor to F10");

  // Inspect F10 @D0 after NO-OP: conditional reference MUST NOT vanish! (fixes consultant NO-OP defect!)
  const d0F10AfterNoop = compileD0(state, api);
  assertSingleConciseConditionalRelation(
    d0F10AfterNoop.d0Text,
    d0F10AfterNoop.suppressionReasons,
    "F10 after Brain NO-OP"
  );
  assert.ok(d0F10AfterNoop.d0Text.includes("未获明确同意绝不擅自翻看对方锁着的工作笔记本"));

  // [SIMULATED_INPUT] F14: Real Brain replan updates nonSpoilerGuard cleanly
  const replanBrainProse = [
    "===【导演便签】===",
    "卷名：冬夜灯下",
    "潮汐：蓄水铺垫",
    "当前主调：屋里安静暖和，彼此更熟络却仍留有体面分寸。",
    "",
    "===【后台底牌与后手】===",
    "[沿用]",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：灯下从容安静。",
    "关系与分寸：在家已自然改口叫全名“林辞”，仍守住不擅动对方锁着的工作笔记本的分寸。",
    "- 暂无新切口",
  ].join("\n");
  state = commitBrainStep(state, replanBrainProse, 14, false);

  const d0F14PostReplan = compileD0(state, api);
  assertSingleConciseConditionalRelation(
    d0F14PostReplan.d0Text,
    d0F14PostReplan.suppressionReasons,
    "F14 post-replan"
  );
  assert.ok(d0F14PostReplan.d0Text.includes("已自然改口叫全名“林辞”"));
  assert.ok(d0F14PostReplan.d0Text.includes("不擅动对方锁着的工作笔记本"));
});

test("V5.4-P3-2: complete 4-branch offline replay with full context, Brain commit validation, and pre/post-replan @D0 inspection", () => {
  const api = makeAutoApi();
  const SECRET_BACKSTAGE_FACT = "去年船坞私下漏报过一笔老旧货驳的船检缺口";

  const sharedCharDescription =
    "青川船坞老调度长，讲究流程与责任留痕，对港务核查格外谨慎；与顾宁是共事多年的老熟人，私下公道但公事分明。";
  const sharedWorldbookEntries = [
    {
      comment: "青川船坞放行规程",
      keys: ["青川船坞", "放行", "船检"],
      content: "出坞驳船需核验船检原件或港务市政豁免回执，潮位窗口按两个班次结算。",
      constant: true,
      enabled: true,
    },
  ];

  // [SIMULATED_INPUT] Shared realistic non-romance dockside opening (F0-F2)
  const baseChat = [
    { is_user: false, mes: "青川船坞的潮风裹着机油味，三号泊位铁门前贴着港务复核倒计时告示。" },
    { is_user: true, mes: "我带着待出港的修船工单走进调度室，询问周慎行今天能不能先放三号泊位的驳船出坞。" },
    { is_user: false, mes: "周慎行翻完台账，指节在桌沿敲了两下：“规矩摆在这里，没见到船检原件我签不了放行。”" },
  ];

  const baseCtx = harvestContext({
    chatId: "v54_p3_replay_shared",
    charName: "周慎行",
    userName: "顾宁",
    charDescription: sharedCharDescription,
    worldbookEntries: sharedWorldbookEntries,
    chat: baseChat,
  });

  // [PRODUCTION_RUNTIME] Verify Init Prompt constructs cleanly & carries clarified relation vs situational contract
  const initPrompt = buildBrainInitPrompt(baseCtx, createDefaultState("v54_p3_replay_init"), "开卷建盘");
  assert.ok(initPrompt.systemPrompt.includes("各方不必互相敌对"), "Phase 3 non-hostile multi-party prompt active");
  assert.ok(
    initPrompt.systemPrompt.includes("临时业务/签字/交易门槛放进 [硬底账] 或当期切口"),
    "Brain output contract keeps temporary business/signing thresholds out of 关系与分寸"
  );
  assert.ok(initPrompt.userPrompt.includes("青川船坞放行规程"), "Init prompt harvests shared worldbook");
  assert.ok(initPrompt.userPrompt.includes("青川船坞老调度长"), "Init prompt harvests shared character card");

  // [SIMULATED_INPUT] Shared Brain Init prose draft:
  // - Cross-scene relational baseline ONLY in `关系与分寸：`
  // - Temporary dockside signing threshold strictly inside `[硬底账] HL_CLEAR`
  const sharedInitBrainProse = [
    "===【导演便签】===",
    "卷名：潮前放行单",
    "潮汐：涨潮发酵",
    "当前主调：潮位窗口紧贴规程门槛，各方按各自职责周旋。",
    "",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：港务写实日常与多方职责摩擦。",
    "②【远景主轴与长期关系】：船坞调度、修船工匠与港务文书之间的信任与协作边界。",
    "③【当前中观一幕与选定局面】：三号泊位放行单交涉与替补凭证博弈。",
    `④【各方力场、热账与演化条件】：周慎行因${SECRET_BACKSTAGE_FACT}，对签字留痕格外谨慎；林小满手头存着旧修船底单；港务办事处下午四点截单。`,
    "⑤【休眠闲笔仓】：- 潮汐旧标尺：修船棚后墙刻着十年前的水位线。",
    "- [态势时钟] CLK_BERTH｜潮位放行截单｜类型：客观期限｜1/2｜推进中｜条件：跨过下午调度班次｜溢出：三号泊位顺延至明早涨潮",
    `- [硬底账] HL_CLEAR｜三号泊位放行签字约束｜关联方：周慎行、顾宁｜诉求：规程留痕免责｜底线：不让${SECRET_BACKSTAGE_FACT}被港务倒查｜筹码：泊位放行签字权｜交换口：补齐原件或合规责任回执｜失效条件：取得合规豁免或分批结清放行｜台前边界：周慎行坚持见船检原件或合规替代凭证才肯落笔签放行单｜台前状态：在场`,
    "",
    "===【当期台前风向与引子】===",
    "场域气压：调度室算盘声与潮风交错，各方按规矩讲条件但不撕破脸。",
    "关系与分寸：周慎行与顾宁保持老同事式的公事分寸，私下客气留余地，公事素来重规程留痕。",
    "1. 周慎行把未签字的放行联推回桌中，顺口提到港务复核科两点半前还收补充回执。｜适用时机：玩家继续留在调度室谈放行条件时｜角色当下态度：按章办事、留出合规窗口",
    "2. 车间外林小满拎着沾油的旧工具箱路过窗边，低头翻看去年留底的检修薄。｜适用时机：对话出现停顿或玩家留意窗外动静时｜角色当下态度：热心帮衬但怕添乱",
    "3. [退路] 码头坡口的老茶摊刚揭开竹蒸笼，水汽漫过石阶，正好能先喘口气再定去留。｜适用时机：玩家想暂离调度室换气或另作打算时｜角色当下态度：摊主随和招呼、不问船务",
  ].join("\n");

  // [PRODUCTION_RUNTIME] Parse + validateBrainCommitPayload + merge shared initial state at F2
  const sharedState = commitBrainStep(createDefaultState("v54_p3_shared"), sharedInitBrainProse, 2, true);
  assert.equal(sharedState.macro.sparks.length, 3, "Shared box has 3 sparks (2 active + 1 safe-exit)");
  assert.equal((sharedState.macro.hardLedgers || []).length, 1, "Shared box registers 1 active A02 hard ledger");

  const sp1Id = sharedState.macro.sparks[0].id;
  const sp2Id = sharedState.macro.sparks[1].id;
  const sp3ExitId = sharedState.macro.sparks[2].id;
  assert.equal(sharedState.macro.sparks[2].isSafeExit, true, "Spark 3 parsed as [退路]");

  // Verify Turn-0 shared @D0 baseline: single-card protection + A02 onstage boundary + zero secret leak
  const d0Shared = compileD0(sharedState, api);
  assert.equal(d0Shared.selectedSparkIds.length, 1, "Turn-0 single-card protection holds");
  assert.ok(d0Shared.d0Text.includes("⚔️【局内行为边界】"), "Shared @D0 projects onstage A02 signing boundary");
  assert.ok(d0Shared.d0Text.includes("⚖️【关系与分寸】"), "Shared @D0 projects cross-scene relation baseline");
  assert.ok(!d0Shared.d0Text.includes(SECRET_BACKSTAGE_FACT), "Backstage secret MUST NEVER leak to @D0");

  // =========================================================================
  // BRANCH A: Normal Engagement -> Candidate (F4) -> Converged (F6) -> Natural Wakeup -> Deepened Box
  // =========================================================================
  {
    let stA = clonePlain(sharedState);
    // [SIMULATED_INPUT] Turn A1 (F3-F4): Player engages with Zhou's clearance ledger -> Candidate focus
    stA = runSyncStep(
      stA,
      {
        fact_line: "顾宁留下来逐项核对三号泊位放行单缺口，周慎行把旧台账摊开对照。",
        intensity: "friction",
        tension_mood: "conflict",
        next_stage_mode: "play_picks",
        consumed_spark_ids: [],
        in_progress_spark_ids: [sp1Id],
        d0_pick_ids: [sp1Id],
        d0_pressure: "subtle",
        d0_pressure_reason: "玩家顺势深谈",
        scene_shifted: false,
        player_stance: "investing",
        focus_signal: {
          focus: "三号泊位放行核验",
          entities: ["周慎行", "三号泊位"],
          engaged: true,
        },
      },
      4,
      api
    );
    assert.equal(stA.macro.funnel?.mode, "candidate", "Branch A Turn 1 enters candidate focus");
    assert.equal(evaluateBrainWakeup(stA, api, 4, false).shouldWake, false, "Branch A Turn 1 respects cooldown");

    // Pre-replan F4 @D0 check: keeps active A02 boundary + in-progress spark
    const d0A_F4 = compileD0(stA, api);
    assert.ok(d0A_F4.d0Text.includes("⚔️【局内行为边界】"), "Branch A F4 keeps active onstage A02 boundary");
    assert.ok(d0A_F4.selectedSparkIds.includes(sp1Id), "Branch A F4 continues picked spark");

    // [SIMULATED_INPUT] Turn A2 (F5-F6): Player keeps digging into the inspection gap -> Converged!
    stA = runSyncStep(
      stA,
      {
        fact_line: "顾宁顺着台账缺页追问去年旧检档，周慎行神色一顿，改口提出可先调码头联签底稿。",
        intensity: "friction",
        tension_mood: "conflict",
        next_stage_mode: "play_picks",
        consumed_spark_ids: [sp1Id],
        d0_pick_ids: [sp2Id],
        d0_pressure: "subtle",
        d0_pressure_reason: "纵深推进",
        scene_shifted: false,
        player_stance: "investing",
        focus_signal: {
          focus: "三号泊位放行核验",
          entities: ["周慎行", "三号泊位"],
          engaged: true,
        },
      },
      6,
      api
    );
    assert.equal(stA.macro.funnel?.mode, "converged", "Branch A Turn 2 converges naturally");

    // Negative contrast (P2 stance hygiene): if Sync outputs invalid enum "engaging" or omits player_stance
    // during unconfirmed unilateral consumption, validation sanitizes it to undefined and MUST NOT converge.
    {
      let stInvalid = clonePlain(sharedState);
      stInvalid = runSyncStep(
        stInvalid,
        {
          fact_line: "周慎行自顾自把三号泊位旧台账摊开，顾宁暂未表态。",
          intensity: "friction",
          tension_mood: "conflict",
          next_stage_mode: "play_picks",
          consumed_spark_ids: [],
          in_progress_spark_ids: [sp1Id],
          d0_pick_ids: [sp1Id],
          d0_pressure: "subtle",
          scene_shifted: false,
          player_stance: "engaging",
        },
        4,
        api
      );
      assert.equal(stInvalid.macro.funnel?.mode, "candidate");
      assert.equal(stInvalid.macro.funnel?.candidate?.hasStructuredHook, false);

      stInvalid = runSyncStep(
        stInvalid,
        {
          fact_line: "周慎行顺手合上旧台账把单方核销收尾，顾宁仍未明确接话。",
          intensity: "friction",
          tension_mood: "conflict",
          next_stage_mode: "play_picks",
          consumed_spark_ids: [sp1Id],
          in_progress_spark_ids: [],
          d0_pick_ids: [sp2Id],
          d0_pressure: "subtle",
          scene_shifted: false,
          player_stance: "engaging",
        },
        6,
        api
      );
      assert.notEqual(
        stInvalid.macro.funnel?.mode,
        "converged",
        "Invalid enum 'engaging' sanitized to undefined MUST NOT promote unconfirmed unilateral consumption"
      );
      assert.equal(
        evaluateBrainWakeup(stInvalid, api, 6, false).shouldWake,
        false,
        "Invalid/missing stance unilateral consumption MUST NOT trigger converge wakeup"
      );
    }

    // Pre-replan F6 @D0 check (before Brain deepens the box)
    const d0BeforeA = compileD0(stA, api);
    assert.ok(d0BeforeA.d0Text.includes("⚔️【局内行为边界】"), "Branch A pre-replan F6 keeps active A02 boundary");
    assert.ok(d0BeforeA.d0Text.includes("林小满"), "Branch A pre-replan F6 surfaces Sync-picked sp2");
    assert.ok(!d0BeforeA.d0Text.includes(SECRET_BACKSTAGE_FACT), "Branch A pre-replan F6 leaks zero secret");

    // [PRODUCTION_RUNTIME] Real evaluateBrainWakeup wakes naturally on first converge pierce
    const wakeA = evaluateBrainWakeup(stA, api, 6, false);
    assert.equal(wakeA.shouldWake, true, "Branch A MUST wake Brain naturally via evaluateBrainWakeup");
    assert.ok(wakeA.reason.includes("收束纵深"), `Wake reason should cite converge pierce: ${wakeA.reason}`);

    // [PRODUCTION_RUNTIME] Complete F0..F6 chat + charDescription + sharedWorldbookEntries
    const ctxA = harvestContext({
      chatId: "v54_p3_replay_a",
      charName: "周慎行",
      userName: "顾宁",
      charDescription: sharedCharDescription,
      worldbookEntries: sharedWorldbookEntries,
      chat: [
        ...baseChat,
        { is_user: true, mes: "我拉过椅子坐下，把工单与旧台账并排摊开，请周慎行一栏栏核对缺漏项。" },
        { is_user: false, mes: "周慎行推了推眼镜，指着去年的复检栏低声提醒我先看编号顺序。" },
        { is_user: true, mes: "我顺着编号翻到缺页处，追问去年那张检验证是不是还压在老档柜里。" },
        { is_user: false, mes: "周慎行顿了顿，把柜门钥匙推到桌角，改口说可以先调码头联签底稿对照。" },
      ],
    });
    assert.equal(ctxA.lastFloor, 6, "Branch A chat context reaches full F6");
    const lensesA = selectTailConditionalOperators(stA, 6, { isInit: false });
    assert.ok(lensesA.some((o) => o.id === "A09_CONVERGE_DEPTH"), "Branch A Tick mounts A09_CONVERGE_DEPTH");
    const tickPromptA = buildBrainTickPrompt(ctxA, stA, wakeA.reason);
    assert.ok(tickPromptA.userPrompt.includes("主轴展开与防倒带"));
    assert.ok(tickPromptA.userPrompt.includes("HL_CLEAR｜活跃"));
    assert.ok(tickPromptA.userPrompt.includes("青川船坞放行规程"), "Branch A Tick includes worldbook");
    assert.ok(tickPromptA.userPrompt.includes("青川船坞老调度长"), "Branch A Tick includes character card");
    assert.ok(tickPromptA.userPrompt.includes("码头联签底稿"), "Branch A Tick includes full F6 dialogue");

    // [SIMULATED_INPUT] Deepened Brain Tick box (L1 / L2[前置：L1] / [退路]) validated through real commit gate
    const brainAProse = [
      "===【导演便签】===",
      "卷名：潮前放行单",
      "潮汐：涨潮发酵",
      "当前主调：联签底稿成为新抓手，双方开始试探彼此底牌。",
      "永久锚点：顾宁察觉三号泊位旧台账存在缺页，周慎行松口允许查验联签底稿。",
      "",
      "===【后台底牌与后手】===",
      "[沿用]",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：档案柜打开后空气更凝实，每翻一页都牵动签字权。",
      "关系与分寸：周慎行愿意在顾宁面前翻旧联签底稿，公事上仍讲明面留痕。",
      "1. [L1] 旧档柜里压着一份盖有船厂与港务双章的联签副本，日期刚好卡在去年梅雨季前。｜适用时机：翻看档案柜时｜角色当下态度：嘴上克制、暗自留意顾宁是否看出端倪",
      "2. [L2][前置：L1] 若顾宁核对出联签日期与现行驳船编号的出入，周慎行会提出由双方共同补签现场验船单。｜适用时机：指出联签日期出入后｜角色当下态度：务实找折中方案",
      "3. [退路] 窗外拖轮汽笛响起，周慎行借口去盯二号泊位系缆，把安静核对的空间留给顾宁。｜适用时机：玩家想暂缓追问单独消化时｜角色当下态度：体面给台阶",
    ].join("\n");
    stA = commitBrainStep(stA, brainAProse, 6, false);

    const d0AfterA = compileD0(stA, api);
    assert.equal(d0AfterA.selectedSparkIds.length, 1, "Branch A post-replan Turn-0 delivers single L1 card");
    assert.ok(d0AfterA.d0Text.includes("双章的联签副本"), "Branch A post-replan L1 card projected to @D0");
    assert.ok(d0AfterA.d0Text.includes("⚔️【局内行为边界】"), "Branch A post-replan preserves active A02 boundary");
    assert.ok(d0AfterA.d0Text.includes("⚖️【关系与分寸】"), "Branch A post-replan updates relation guidance");
    assert.ok(!d0AfterA.d0Text.includes(SECRET_BACKSTAGE_FACT), "Branch A post-replan leaks zero secret");
  }

  // =========================================================================
  // BRANCH B: Changed Approach (Creative Bypass) -> C05_PIVOT_REFRAME + Updated Boundary
  // =========================================================================
  {
    let stB = clonePlain(sharedState);
    // [SIMULATED_INPUT] Turn B1 (F3-F4): Player bypasses paper inspection argument by pulling a municipal digital waiver
    stB = runSyncStep(
      stB,
      {
        fact_line: "顾宁没有继续在调度室争辩原件，而是直接致电港务政务窗调出了市政电子豁免单。",
        intensity: "friction",
        tension_mood: "conflict",
        next_stage_mode: "replan_urgent",
        consumed_spark_ids: [],
        expired_spark_ids: [sp1Id],
        d0_pick_ids: [],
        improv_seed: "玩家绕开原件争执，改用港务市政电子豁免单直接重构放行前提",
        scene_shifted: false,
        player_stance: "investing",
        a02_updates: [
          {
            id: "HL_CLEAR",
            outcome: "creative_bypass",
            backstage_verdict: "玩家用市政电子豁免单绕过原件卡点，周慎行不能再以缺原件拒签，转而要求签署码头现场责任回执",
            onstage_boundary: "周慎行承认市政电子豁免单有效，但坚持在放行前补签一份码头现场责任回执。",
            onstage_present: true,
          },
        ],
      },
      4,
      api
    );

    // Pre-replan F4 @D0 check: already reflects updated creative-bypass A02 boundary while waiting for replan
    const d0BeforeB = compileD0(stB, api);
    assert.equal(d0BeforeB.stageMode, "replan_keep_blank", "Branch B pre-replan holds clean replan_keep_blank");
    assert.ok(
      d0BeforeB.d0Text.includes("周慎行承认市政电子豁免单有效"),
      "Branch B pre-replan @D0 immediately swaps A02 boundary to updated creative-bypass constraint"
    );
    assert.ok(
      !d0BeforeB.d0Text.includes("港务复核科两点半前还收补充回执"),
      "Branch B pre-replan @D0 drops obsolete paper-inspection spark"
    );

    // [PRODUCTION_RUNTIME] Real evaluateBrainWakeup wakes naturally on replan_urgent
    const wakeB = evaluateBrainWakeup(stB, api, 4, false);
    assert.equal(wakeB.shouldWake, true, "Branch B MUST wake Brain naturally on approach pivot");

    // [PRODUCTION_RUNTIME] Complete F0..F4 chat + charDescription + sharedWorldbookEntries
    const ctxB = harvestContext({
      chatId: "v54_p3_replay_b",
      charName: "周慎行",
      userName: "顾宁",
      charDescription: sharedCharDescription,
      worldbookEntries: sharedWorldbookEntries,
      chat: [
        ...baseChat,
        { is_user: true, mes: "我没再争辩原件，直接打给港务值班窗把电子豁免回执发到了调度室邮箱。" },
        { is_user: false, mes: "周慎行盯着屏幕上的电子章看了几秒，收起旧台账：“电子单我认，但码头责任回执得你当面签。”" },
      ],
    });
    assert.equal(ctxB.lastFloor, 4, "Branch B chat context reaches full F4");
    const lensesB = selectTailConditionalOperators(stB, 4, { isInit: false, hasImprovSeeds: true });
    assert.ok(lensesB.some((o) => o.id === "C05_PIVOT_REFRAME"), "Branch B Tick mounts C05_PIVOT_REFRAME");
    const tickPromptB = buildBrainTickPrompt(ctxB, stB, wakeB.reason);
    assert.ok(tickPromptB.userPrompt.includes("市政电子豁免单"), "Branch B Tick surfaces player's changed approach");
    assert.ok(tickPromptB.userPrompt.includes("最新核验："), "Branch B Tick surfaces updated A02 creative_bypass verdict");
    assert.ok(tickPromptB.userPrompt.includes("青川船坞放行规程"), "Branch B Tick includes worldbook");
    assert.ok(tickPromptB.userPrompt.includes("青川船坞老调度长"), "Branch B Tick includes character card");

    // [SIMULATED_INPUT] Adapted Brain Tick box validated through real commit gate
    const brainBProse = [
      "===【导演便签】===",
      "卷名：潮前放行单",
      "潮汐：涨潮发酵",
      "当前主调：电子豁免单改写局面，焦点转为责任回执与互信分工。",
      "永久锚点：顾宁凭港务市政电子豁免单绕过原件僵局，周慎行转而要求当面签收码头责任回执。",
      "",
      "===【后台底牌与后手】===",
      "[沿用]",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：旧僵局已破，桌上只剩最后一道责任划分。",
      "关系与分寸：周慎行对顾宁的办事效率明显高看一眼，公事上仍习惯把责任落到明面。",
      "1. 周慎行打印出两份码头现场责任回执，把其中空白备忘栏朝顾宁转了半圈。｜适用时机：电子豁免单核验完成后｜角色当下态度：爽快认账但守住免责底线",
    ].join("\n");
    stB = commitBrainStep(stB, brainBProse, 4, false);

    const d0AfterB = compileD0(stB, api);
    assert.ok(d0AfterB.d0Text.includes("码头现场责任回执"), "Branch B post-replan @D0 reflects updated A02 & spark");
    assert.ok(!d0AfterB.d0Text.includes("港务复核科两点半前还收补充回执"), "Branch B post-replan drops obsolete carrier");
    assert.ok(!d0AfterB.d0Text.includes(SECRET_BACKSTAGE_FACT), "Branch B post-replan leaks zero secret");
  }

  // =========================================================================
  // BRANCH C: Early Resolution -> Immediate A02 Drop -> Zero Stale Signing Limit in Relation Line -> Clean Aftermath
  // =========================================================================
  {
    let stC = clonePlain(sharedState);
    // [SIMULATED_INPUT] Turn C1 (F3-F4): Player resolves the entire clearance dispute in one decisive settlement
    stC = runSyncStep(
      stC,
      {
        fact_line: "顾宁当场拆批过驳并预缴港务押金，周慎行核对无误后痛快签发了三号泊位放行单，放行纠纷彻底结清。",
        intensity: "calm",
        tension_mood: "aftermath",
        next_stage_mode: "replan_now",
        consumed_spark_ids: [sp1Id],
        expired_spark_ids: [sp2Id],
        d0_pick_ids: [],
        scene_shifted: false,
        player_stance: "investing",
        a02_updates: [
          {
            id: "HL_CLEAR",
            outcome: "breakthrough",
            backstage_verdict: "顾宁以拆批过驳与预缴押金彻底结清放行条件，周慎行当场签发放行单",
            onstage_present: false,
          },
        ],
      },
      4,
      api
    );

    // [PRODUCTION_RUNTIME] Hard ledger is resolved & IMMEDIATELY dropped from @D0; relation line carries ZERO signing threshold!
    assert.equal((stC.macro.hardLedgers || [])[0]?.status, "resolved", "Branch C marks HL_CLEAR resolved");
    const d0ImmediateC = compileD0(stC, api);
    assert.ok(!d0ImmediateC.d0Text.includes("⚔️【局内行为边界】"), "Branch C F4 drops resolved A02 immediately");
    assert.ok(
      !d0ImmediateC.d0Text.includes("签字") && !d0ImmediateC.d0Text.includes("船检原件"),
      "Branch C F4 pre-replan @D0 (including ⚖️【关系与分寸】) carries ZERO temporary signing restriction"
    );
    assert.equal(
      evaluateBrainWakeup(stC, api, 4, false).shouldWake,
      false,
      "Branch C F4 respects WP-A safe-exit reserve hold inside cooldown while already muting resolved A02"
    );

    // [SIMULATED_INPUT] Turn C2 (F5-F6): Player sees the barge out and steps away from the dock -> full wrap
    stC = runSyncStep(
      stC,
      {
        fact_line: "驳船顺利解缆出坞，顾宁收好放行回执走出调度室，准备沿着江堤慢慢散步回城。",
        intensity: "calm",
        tension_mood: "aftermath",
        next_stage_mode: "replan_now",
        consumed_spark_ids: [],
        expired_spark_ids: [sp3ExitId],
        d0_pick_ids: [],
        scene_shifted: true,
        player_stance: "withdrawing",
      },
      6,
      api
    );

    // Pre-replan F6 @D0 check: zero A02 boundary, zero stale dockside atmosphere, zero signing restriction
    const d0PreReplanC = compileD0(stC, api);
    assert.ok(!d0PreReplanC.d0Text.includes("⚔️【局内行为边界】"), "Branch C F6 pre-replan has zero A02 boundary");
    assert.ok(
      !d0PreReplanC.d0Text.includes("签字") && !d0PreReplanC.d0Text.includes("船检原件"),
      "Branch C F6 pre-replan carries zero stale signing restriction"
    );

    // [PRODUCTION_RUNTIME] Real evaluateBrainWakeup wakes naturally
    const wakeC = evaluateBrainWakeup(stC, api, 6, false);
    assert.equal(wakeC.shouldWake, true, "Branch C Turn 2 MUST wake Brain naturally via evaluateBrainWakeup");

    // [PRODUCTION_RUNTIME] Complete F0..F6 chat + charDescription + sharedWorldbookEntries
    const ctxC = harvestContext({
      chatId: "v54_p3_replay_c",
      charName: "周慎行",
      userName: "顾宁",
      charDescription: sharedCharDescription,
      worldbookEntries: sharedWorldbookEntries,
      chat: [
        ...baseChat,
        { is_user: true, mes: "我干脆把货拆成两批先走轻载，并把港务押金单拍在桌上。" },
        { is_user: false, mes: "周慎行爽快落笔盖章，把放行单递回过来，笑说这回省了不少扯皮。" },
        { is_user: true, mes: "目送驳船出坞后，我收好回执走出调度室，打算沿江堤慢慢走回去。" },
        { is_user: false, mes: "午后江风暖和起来，周慎行靠在门框边挥了挥手。" },
      ],
    });
    assert.equal(ctxC.lastFloor, 6, "Branch C chat context reaches full F6");
    const tickPromptC = buildBrainTickPrompt(ctxC, stC, wakeC.reason);
    assert.ok(tickPromptC.userPrompt.includes("本阶段已结案/失效硬底账"));
    assert.ok(tickPromptC.userPrompt.includes("HL_CLEAR｜已解决@F4") && tickPromptC.userPrompt.includes("拆批过驳"));
    assert.ok(tickPromptC.userPrompt.includes("青川船坞放行规程"), "Branch C Tick includes worldbook");
    assert.ok(tickPromptC.userPrompt.includes("青川船坞老调度长"), "Branch C Tick includes character card");

    // [SIMULATED_INPUT] Replanned Brain Tick box validated through real commit gate
    const brainCProse = [
      "===【导演便签】===",
      "卷名：潮前放行单",
      "潮汐：退潮余波",
      "当前主调：放行单已落定，码头风势转缓，可以自然收尾或歇口茶。",
      "永久锚点：三号泊位放行纠纷以拆批过驳与预缴押金顺利结清。",
      "",
      "===【后台底牌与后手】===",
      "[沿用]",
      "- [态势时钟] CLK_BERTH｜潮位放行截单｜类型：客观期限｜2/2｜已结算｜条件：放行单已签发｜溢出：无",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：事毕人松，午后码头阳光正好。",
      "关系与分寸：周慎行与顾宁公事结清后多了几分利落默契，彼此客气随和。",
      "1. 拖轮缓缓带出三号泊位驳船，周慎行顺手拎起搪瓷壶问顾宁要不要在廊下喝口热茶再走。｜适用时机：送船出坞后的轻松空档｜角色当下态度：轻松爽快、不留旧账",
    ].join("\n");
    stC = commitBrainStep(stC, brainCProse, 6, false);

    const d0AfterC = compileD0(stC, api);
    assert.ok(!d0AfterC.d0Text.includes("⚔️【局内行为边界】"), "Branch C post-replan has zero resurrected A02 boundary");
    assert.ok(
      !d0AfterC.d0Text.includes("签字") && !d0AfterC.d0Text.includes("船检原件"),
      "Branch C post-replan carries zero stale signing restriction"
    );
    assert.ok(d0AfterC.d0Text.includes("喝口热茶"), "Branch C post-replan delivers clean aftermath cue");
  }

  // =========================================================================
  // BRANCH D: Rejection / Withdrawal -> Offscreen World Continues, Onstage Muted Immediately, Zero Stale Signing Limit
  // =========================================================================
  {
    let stD = clonePlain(sharedState);
    // [SIMULATED_INPUT] Turn D1 (F3-F4): Player declines to keep negotiating, leaves the dock, and returns home
    stD = runSyncStep(
      stD,
      {
        fact_line: "顾宁决定不再为这班潮位硬耗，向周慎行打了声招呼便离开青川船坞，乘电车回到城北住处。",
        intensity: "calm",
        tension_mood: "calm",
        next_stage_mode: "replan_urgent",
        consumed_spark_ids: [],
        expired_spark_ids: [sp1Id, sp2Id],
        d0_pick_ids: [],
        scene_shifted: true,
        player_stance: "withdrawing",
        a02_updates: [
          {
            id: "HL_CLEAR",
            outcome: "stalled",
            backstage_verdict: "玩家主动撤离船坞回家，三号泊位放行事务仅在后台按潮位时钟自然延续",
            onstage_present: false,
          },
        ],
      },
      4,
      api
    );

    // [PRODUCTION_RUNTIME] Offscreen ledger stays active in world, while onstageMuted=true & staleOnstageDirection=true
    assert.equal((stD.macro.hardLedgers || [])[0]?.status, "active", "Branch D backstage ledger remains active");
    assert.equal((stD.macro.hardLedgers || [])[0]?.onstageMuted, true, "Branch D mutes withdrawn ledger onstage");
    assert.equal(stD.micro.staleOnstageDirection, true, "Branch D marks old dockside direction stale");

    // Pre-replan F4 @D0 check: zero A02 boundary, zero stale dockside direction, ZERO signing restriction
    const d0ImmediateD = compileD0(stD, api);
    assert.ok(!d0ImmediateD.d0Text.includes("⚔️【局内行为边界】"), "Branch D pre-replan drops offscreen A02 boundary");
    assert.ok(!d0ImmediateD.d0Text.includes("调度室算盘声"), "Branch D pre-replan mutes stale dockside atmosphere");
    assert.ok(
      !d0ImmediateD.d0Text.includes("签字") && !d0ImmediateD.d0Text.includes("船检原件"),
      "Branch D pre-replan @D0 (including ⚖️【关系与分寸】) carries ZERO temporary signing restriction"
    );

    // [PRODUCTION_RUNTIME] Real evaluateBrainWakeup wakes naturally on replan_urgent
    const wakeD = evaluateBrainWakeup(stD, api, 4, false);
    assert.equal(wakeD.shouldWake, true, "Branch D MUST wake Brain naturally on withdrawal/scene shift");

    // [PRODUCTION_RUNTIME] Complete F0..F4 chat + charDescription + sharedWorldbookEntries
    const ctxD = harvestContext({
      chatId: "v54_p3_replay_d",
      charName: "周慎行",
      userName: "顾宁",
      charDescription: sharedCharDescription,
      worldbookEntries: sharedWorldbookEntries,
      chat: [
        ...baseChat,
        { is_user: true, mes: "算了，这班潮位我不抢了。我把工单收好，告辞坐电车回了城北公寓。" },
        { is_user: false, mes: "推开公寓门，屋里安静凉爽，阳台的绿植在晚风里轻轻晃着。" },
      ],
    });
    assert.equal(ctxD.lastFloor, 4, "Branch D chat context reaches full F4");
    const tickPromptD = buildBrainTickPrompt(ctxD, stD, wakeD.reason);
    assert.ok(tickPromptD.userPrompt.includes("HL_CLEAR｜活跃·台前暂隐"));
    assert.ok(tickPromptD.userPrompt.includes("青川船坞放行规程"), "Branch D Tick includes worldbook");
    assert.ok(tickPromptD.userPrompt.includes("青川船坞老调度长"), "Branch D Tick includes character card");
    assert.ok(sp3ExitId.length > 0);

    // [SIMULATED_INPUT] Replanned Brain Tick validated through real commit gate
    const brainDProse = [
      "===【导演便签】===",
      "卷名：潮前放行单",
      "潮汐：蓄水铺垫",
      "当前主调：回到城北公寓的安静傍晚，船坞事务退居后台自转。",
      "",
      "===【后台底牌与后手】===",
      "[沿用]",
      "- [硬底账] HL_CLEAR｜三号泊位放行签字约束｜关联方：周慎行、顾宁｜诉求：规程留痕免责｜底线：不让旧案倒查｜筹码：泊位放行签字权｜交换口：补齐原件或合规责任回执｜失效条件：玩家彻底放弃该单｜台前边界：周慎行坚持见船检原件或合规替代凭证才肯落笔签放行单｜台前状态：暂隐",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：傍晚公寓安静松弛，远离码头喧嚣。",
      "关系与分寸：顾宁独自在家休整，暂无外人打扰。",
      "1. 阳台晚风吹得晾衣杆轻响，茶几上摊着上周没看完的旧杂志。｜适用时机：独自在家放松歇息时｜角色当下态度：安静自在、无外部催促",
    ].join("\n");
    stD = commitBrainStep(stD, brainDProse, 4, false);

    assert.equal((stD.macro.hardLedgers || [])[0]?.status, "active", "Branch D keeps offscreen ledger active");
    assert.equal((stD.macro.hardLedgers || [])[0]?.onstageMuted, true, "Branch D keeps offscreen ledger muted onstage");
    const d0AfterD = compileD0(stD, api);
    assert.ok(d0AfterD.d0Text.includes("旧杂志"), "Branch D post-replan delivers calm home cue");
    assert.ok(!d0AfterD.d0Text.includes("⚔️【局内行为边界】"), "Branch D post-replan keeps offscreen A02 silent");
    assert.ok(!d0AfterD.d0Text.includes("周慎行"), "Branch D post-replan does NOT drag withdrawn dispute onstage");
    assert.ok(
      !d0AfterD.d0Text.includes("签字") && !d0AfterD.d0Text.includes("船检原件"),
      "Branch D post-replan carries zero stale signing restriction"
    );
  }
});

test("V5.4-P3-3: V5.4 playtest standalone package integrity, runtime smoke, rollback, V5.3.3 save compatibility, and chronological diagnostics", () => {
  const FROZEN_V533_SHA256 = "2391732b39b4f795f5ea9fdc3c4be11f7441f8d1cdd1d26d6cbb3463d06ff0c2";
  const v533Path = resolve(process.cwd(), "NDE-V5.3.3.json");
  const playtestPath = resolve(process.cwd(), "NDE-V5.4.0-playtest1.json");

  assert.equal(NDE_DISPLAY_VERSION, "5.4.0-playtest1");
  assert.ok(existsSync(v533Path), "Frozen NDE-V5.3.3.json must remain untouched");
  assert.equal(
    createHash("sha256").update(readFileSync(v533Path, "utf-8"), "utf-8").digest("hex"),
    FROZEN_V533_SHA256,
    "NDE-V5.3.3.json SHA-256 must never be overwritten"
  );

  assert.ok(existsSync(playtestPath), "Independent NDE-V5.4.0-playtest1.json must exist");
  const playtestJson = JSON.parse(readFileSync(playtestPath, "utf-8")) as {
    type?: string;
    enabled?: boolean;
    id?: string;
    name?: string;
    info?: string;
    content?: string;
  };
  assert.equal(playtestJson.type, "script");
  assert.equal(playtestJson.enabled, false, "Playtest script must ship disabled by default for safe coexistence");
  assert.equal(playtestJson.id, "nde_v5_story_ecology_engine_beta");
  assert.ok(String(playtestJson.name).includes("5.4.0-playtest1"));
  assert.ok(String(playtestJson.info).includes("NDE V5.4.0-playtest1"));
  assert.ok(String(playtestJson.content).startsWith("/* NDE V5.4.0-playtest1"));

  // Load actual built playtest bundle in isolated Node vm and smoke-check init -> sync -> @D0 -> rollback
  const bundledJs = String(playtestJson.content || "");
  const tailIdx = bundledJs.lastIndexOf("})();");
  assert.ok(tailIdx > 0, "Playtest bundle IIFE tail must exist");
  const instrumented =
    bundledJs.slice(0, tailIdx) +
    "\n;globalThis.__PLAYTEST_EXPORTS__ = { createDefaultApiSettings, createDefaultState, parseBrainProseOutput, mergeBrainPayload, applySyncResult, compileAdvisoryCompass, saveFloorCheckpoint, rollbackToFloor, reconcileLoadedChatState, buildDiagnosticReportMarkdown, NDE_DISPLAY_VERSION };\n" +
    bundledJs.slice(tailIdx);
  const sandbox: Record<string, unknown> = {
    window: { __NDE_V5_DISABLE_AUTOBOOT__: true },
    document: { readyState: "complete", addEventListener() {} },
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    URL,
    TextEncoder,
    TextDecoder,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(instrumented, sandbox, { filename: "NDE-V5.4.0-playtest1.vm.js" });
  const exp = sandbox.__PLAYTEST_EXPORTS__ as {
    createDefaultApiSettings: typeof createDefaultApiSettings;
    createDefaultState: typeof createDefaultState;
    parseBrainProseOutput: typeof parseBrainProseOutput;
    mergeBrainPayload: typeof mergeBrainPayload;
    applySyncResult: typeof applySyncResult;
    compileAdvisoryCompass: typeof compileAdvisoryCompass;
    saveFloorCheckpoint: typeof saveFloorCheckpoint;
    rollbackToFloor: typeof rollbackToFloor;
    reconcileLoadedChatState: typeof reconcileLoadedChatState;
    buildDiagnosticReportMarkdown: typeof buildDiagnosticReportMarkdown;
    NDE_DISPLAY_VERSION: string;
  };
  assert.equal(exp.NDE_DISPLAY_VERSION, "5.4.0-playtest1");

  const defaultApi = exp.createDefaultApiSettings();
  assert.equal(defaultApi.brainTriggerMode, "auto");
  assert.equal(defaultApi.d0PressureMode, "auto");
  assert.equal(defaultApi.d0MaxPlotSparks, 1);

  // Legacy V5.3.3 save compatibility (missing optional V5.4 audit excerpts & older schemaRevision)
  const legacySave = createDefaultState("legacy_v533_chat");
  legacySave.schemaRevision = 533;
  legacySave.macro.initialized = true;
  legacySave.macro.arcWave.volumeTitle = "旧存档卷一";
  legacySave.macro.arcWave.nonSpoilerGuard = "保持体面分寸，不越界。";
  legacySave.d0AuditTrail = [
    {
      generationId: "gen_legacy",
      floor: 2,
      genType: "normal",
      timestamp: 1700000000000,
      stageMode: "normal",
      effectivePressure: "subtle",
      hasExplicitDirectorNote: false,
      plannedIds: [],
      injectedIds: [],
      suppressionReasons: [],
      scopedWorldbookScan: false,
      injectedD0Summary: "mode=advisory_compass, 200字 | 无台前切口",
    },
  ];
  const migrated = exp.reconcileLoadedChatState(legacySave, "legacy_v533_chat", 2).state;
  assert.equal(migrated.macro.initialized, true);
  const migratedD0 = exp.compileAdvisoryCompass(migrated, { d0PressureMode: "auto" });
  assert.ok(
    migratedD0.d0Text.includes("⚖️【关系与分寸】（参考基线 · 最新明确正文变化优先"),
    "Legacy V5.3.3 save immediately benefits from V5.4 conditional relation guidance"
  );

  // Checkpoint + rollback + chronological diagnostic report with userInputExcerpt / d0TextExcerpt / proseExcerpt
  let playState = exp.saveFloorCheckpoint(migrated, 2, 0);
  playState.d0AuditTrail = [
    {
      generationId: "gen_f4",
      floor: 4,
      genType: "normal",
      timestamp: 1700000100000,
      stageMode: "climax_blank",
      effectivePressure: "subtle",
      hasExplicitDirectorNote: false,
      plannedIds: [],
      injectedIds: [],
      suppressionReasons: ["climax_blank"],
      scopedWorldbookScan: false,
      injectedD0Summary: "mode=advisory_compass, 260字, 留白仅保底线 | 无台前切口",
      userInputExcerpt: "我顺手把热茶递过去，笑着说以后在家直接叫全名就好。",
      d0TextExcerpt: migratedD0.d0Text,
      syncOutcome: {
        ok: true,
        floor: 4,
        swipeId: 0,
        consumedIds: [],
        expiredIds: [],
        nextStageMode: "climax_blank",
        factLine: "双方约定在家改叫全名。",
        proseExcerpt: "他接过茶杯顿了半秒，点头应了一声，随即自然改口唤了全名。",
      },
    },
    ...(playState.d0AuditTrail || []),
  ];
  const diagMd = buildDiagnosticReportMarkdown({
    state: playState,
    apiSettings: defaultApi,
    lastD0Text: migratedD0.d0Text,
    charName: "测试角色",
    userName: "作者",
  });
  assert.ok(diagMd.includes("NDE V5.4.0-playtest1"));
  assert.ok(diagMd.includes("玩家输入节选"));
  assert.ok(diagMd.includes("当轮实注 @D0 原文"));
  assert.ok(diagMd.includes("正文节选"));
  assert.ok(diagMd.includes("gen_legacy"), "Legacy audit entry without excerpts still renders cleanly");

  const slim = buildSlimBackupState(playState);
  assert.equal((slim.d0AuditTrail || []).length, 0, "Slim localStorage backup continues stripping d0AuditTrail");

  const rolled = rollbackToFloor(playState, 2);
  assert.equal(rolled.rolledBack, true, "Rollback to F2 checkpoint succeeds cleanly");
  assert.ok(
    !(rolled.state.d0AuditTrail || []).some((e) => e.floor > 2),
    "Rollback prunes post-F2 d0AuditTrail entries cleanly"
  );
});

