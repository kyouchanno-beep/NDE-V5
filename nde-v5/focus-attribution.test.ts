import test from "node:test";
import assert from "node:assert/strict";
import { formatFunnelBoardSummary, selectTailConditionalOperators } from "./funnel";
import { buildBrainTickPrompt, buildSyncPrompt } from "./prompts";
import {
  applySyncResult,
  createDefaultApiSettings,
  createDefaultState,
  evaluateBrainWakeup,
  incrementShownSparks,
  mergeBrainPayload,
  rollbackToFloor,
  saveFloorCheckpoint,
} from "./state";
import type { ApiSettings, HarvestedContext, NdeV5State, SyncCheckResult } from "./types";

function makeAutoWakeSettings(cooldown = 5): ApiSettings {
  const cfg = createDefaultApiSettings();
  cfg.brainTriggerMode = "auto";
  cfg.brainCooldownTurns = cooldown;
  return cfg;
}

function makeCtx(
  floor: number,
  userText: string,
  asstText: string,
  opts: {
    chatId?: string;
    charName?: string;
    userName?: string;
    bio?: string;
    prevAsst?: { floor: number; text: string };
  } = {}
): HarvestedContext {
  const recentTurns: HarvestedContext["recentTurns"] = [];
  if (opts.prevAsst) {
    recentTurns.push({
      floor: opts.prevAsst.floor,
      role: "assistant",
      proseExcerpt: opts.prevAsst.text,
      summary: "",
      rawLength: opts.prevAsst.text.length,
      swipeId: 0,
    });
  }
  recentTurns.push({
    floor: floor - 1,
    role: "user",
    proseExcerpt: userText,
    summary: "",
    rawLength: userText.length,
    swipeId: 0,
  });
  recentTurns.push({
    floor,
    role: "assistant",
    proseExcerpt: asstText,
    summary: "",
    rawLength: asstText.length,
    swipeId: 0,
  });
  const chatId = opts.chatId || "focus_attr_test";
  return {
    chatId,
    charName: opts.charName || "林晚",
    charHash: "h_focus_attr",
    userName: opts.userName || "陈默",
    chatBindingKey: `h_focus_attr::${chatId}`,
    totalFloors: floor,
    lastIsUser: false,
    assistantTurnCount: Math.floor(floor / 2),
    isBlankOrMinimalCard: false,
    charCardBio:
      opts.bio || "同住屋檐下的年轻搭档，家里父母近期不告而别，她正筹备接单拍照补贴家用。",
    activeWorldbookLore: "",
    activeWorldbookKeys: [],
    worldbookCatalogText: "",
    worldbookCatalogCount: 0,
    rawWorldbookEntries: [],
    controllerActiveTitles: [],
    mvuSnapshot: "",
    mvuSourceFloor: 0,
    recentTurns,
    historicalSummaries: [],
    latestAssistantTurn: recentTurns[recentTurns.length - 1],
    latestUserText: userText,
    recentScanText: `${userText}\n${asstText}`,
    lastFloor: floor,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };
}

/**
 * Builds the desensitized F2 -> F4 baseline via production `mergeBrainPayload` + `applySyncResult`:
 * - F2 Brain Init creates SP_2_1 (topic A: booking/shooting, opening with a location condition)
 *   and SP_2_2 (ambient household cue).
 * - F4 Sync reports `in_progress_spark_ids=[spA]`, `consumed_spark_ids=[]`, `improv_seed=""`,
 *   `next_stage_mode="play_picks"`, omitted `player_stance` (as Spread does not mount `player_stance`).
 */
function buildDesensitizedF2ToF4Baseline(sparkTextOverride?: string): {
  state: NdeV5State;
  spA: string;
} {
  let st = createDefaultState("repro_f2_f8");
  st = mergeBrainPayload(
    st,
    {
      arc_wave: { volumeTitle: "余温与账单", tidalPhase: "seeding" },
      onstage_direction: "晚风微凉，便利店灯光柔和。",
      sparks: [
        {
          onstage_spark:
            sparkTextOverride ||
            "在便利店吧台或返家后，林晚顺手递出接单建档问卷与样片清单，想先把拍照流程定下来。",
          trigger_hint: "两人坐下或刚进家门时",
          character_stance: "林晚急着筹备接单补贴房租",
        },
        {
          onstage_spark: "门口信箱露出半截未拆的物业催缴单，提醒家里已空了两周。",
          trigger_hint: "回屋经过玄关时",
          character_stance: "林晚下意识避开不提家里大人",
        },
      ],
    },
    2,
    true
  ).state;

  const spA = st.macro.sparks[0].id;
  st = incrementShownSparks(st, [spA], 4);
  st = applySyncResult(
    st,
    {
      fact_line: "陈默打趣还没签约提议去面馆，林晚分出半份吃食后主动递来建档问卷与拍照样片。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [spA],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "calm",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [spA],
    },
    4,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;

  return { state: st, spA };
}

test("D-1 (Label Misplacement & Target Binding): deriveFocusLabel skips leading location/timing clauses, preserves enumerations & non-framing actions, and buildSyncPrompt binds concrete observed card without breaking Spread L0 gating", () => {
  // 1a) Desensitized F2 -> F4 with location-condition lead clause
  const { state: stF4, spA } = buildDesensitizedF2ToF4Baseline();
  assert.equal(stF4.macro.funnel?.mode, "candidate");
  const focus = stF4.macro.funnel?.candidate?.focus || "";
  assert.ok(
    !focus.includes("便利店吧台或返家后"),
    `Candidate focus must NOT collapse to location condition preamble, got: ${focus}`
  );
  assert.ok(
    focus.includes("接单建档问卷") || focus.includes("建档"),
    `Candidate focus must capture core event, got: ${focus}`
  );
  assert.equal(stF4.macro.funnel?.candidate?.engagedTurns, 1);
  assert.equal(stF4.macro.funnel?.candidate?.hasStructuredHook, false);
  assert.deepEqual(stF4.macro.funnel?.candidate?.sourceSparkIds, [spA]);

  // Board summary honestly reports unconfirmed prose opening instead of "已投入 1/2 轮"
  const board = formatFunnelBoardSummary(stF4.macro.funnel);
  assert.ok(board.detail.includes("正文已起手"), "Board summary must reflect prose-only unconfirmed opening");
  assert.ok(!board.detail.includes("已投入 1/2 轮"), "Unconfirmed prose-only opening must not claim 1/2 invested turns");

  // 1b) Enumeration punctuation `、` stays intact after stripping framing clause
  const enumCase = buildDesensitizedF2ToF4Baseline("便利店吧台或返家后，商量建档、拍照和接单。");
  assert.equal(
    enumCase.state.macro.funnel?.candidate?.focus,
    "商量建档、拍照和接单",
    "Enumeration `、` inside core event clause must remain intact"
  );

  // 1c) Non-framing action clause ending in locative character ("里") is NOT wrongly skipped
  const actionLocative = buildDesensitizedF2ToF4Baseline("玄骨把血玉蜘蛛放进石匣里，神色莫测。");
  assert.equal(
    actionLocative.state.macro.funnel?.candidate?.focus,
    "玄骨把血玉蜘蛛放进石匣里",
    "Action clause ending in locative `里` without framing lead must NOT be misclassified as a setting preamble"
  );

  // 1d) F6 Sync prompt explicitly binds spA + real matter + unconfirmed tag + player input audit + same-table multi-topic rule
  const ctx6 = makeCtx(
    6,
    "我把一半面推回给她，只盯着她的眼睛问：爸妈这次连条消息都没留，他们还会回来吗？",
    "林晚筷子顿了一下，低声说应该过阵子就回，随即又把接单建档表和拍照清单推回桌中。",
    { prevAsst: { floor: 4, text: "林晚分出一半热食，顺手递来建档资料。" } }
  );
  const syncPrompt6 = buildSyncPrompt(ctx6, stF4, { d0PressureMode: "auto" });
  assert.ok(
    syncPrompt6.userPrompt.includes(`绑定观察切口：${spA}`),
    "Sync prompt must explicitly bind Candidate sourceSparkIds to the observed matter"
  );
  assert.ok(
    syncPrompt6.userPrompt.includes("尚未确认玩家本人投入"),
    "Sync prompt must tell Sync when prior Candidate was prose-only unconfirmed"
  );
  assert.ok(
    syncPrompt6.userPrompt.includes("同场认真追问/投入的是另一件事"),
    "Sync prompt user hint must explicitly disambiguate same-table multi-topic split"
  );
  assert.ok(
    syncPrompt6.systemPrompt.includes("核对下方【本轮玩家输入】") &&
      syncPrompt6.systemPrompt.includes("玩家在同场认真投入另一件事"),
    "Sync system player_stance rule must anchor to latest user input and contrast same-table other-topic investment"
  );

  // 1e) Spread L0 sparse gating remains 100% pure (ZERO player_stance tokens in ordinary Spread RP)
  const spreadOnly = createDefaultState("spread_l0_check");
  spreadOnly.macro.initialized = true;
  spreadOnly.macro.sparks = [
    {
      id: "SP_S1",
      sourceType: "thread",
      sourceId: "日常闲谈",
      urgency: "ready",
      onstage_spark: "店员递来菜单询问今晚吃什么。",
      trigger_hint: "坐下时",
      status: "available",
      shownCount: 0,
      createdFloor: 2,
    },
  ];
  const syncSpread = buildSyncPrompt(ctx6, spreadOnly, { d0PressureMode: "auto" });
  assert.ok(
    !syncSpread.systemPrompt.includes("player_stance"),
    "Ordinary Spread RP must keep L0 sparse gating with ZERO player_stance mentions"
  );
});

test("D-2 (Same Scene, Only Change Player Action): NPC pushing A while player probes B does NOT grant A full investment or cross-contaminate inProgressSummary; genuine player engagement in A (even changing venue & carrier) DOES converge cleanly", () => {
  const apiCfg = makeAutoWakeSettings(5);
  const { state: baseF4, spA } = buildDesensitizedF2ToF4Baseline();

  // --- Branch 2a-i: Player probes B (parents), NPC pushes A; Sync marks player_stance="uninvolved" toward A ---
  const ctx6B = makeCtx(
    6,
    "我把一半面推回给她，只问：爸妈这次不告而别，他们还会回来吗？",
    "林晚顿了顿回答应该会回，随即又把接单建档问卷和拍照清单推过来。",
    { prevAsst: { floor: 4, text: "林晚分出食物后顺手递出建档问卷。" } }
  );
  const stUninvolved = applySyncResult(
    baseF4,
    {
      fact_line: "陈默把半份食物分回并只追问父母是否还会回来；林晚简短回应后又把话题拉回建档拍照。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [spA],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "friction",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [spA],
      d0_pressure: "subtle",
      d0_pressure_reason: "玩家试探角色情感防线",
      player_stance: "uninvolved",
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;

  assert.equal(stUninvolved.macro.funnel?.mode, "spread", "Uninvolved player on A dissolves unconfirmed Candidate A back to Spread");
  assert.equal(stUninvolved.micro.pendingConvergePierce, false);
  assert.equal(
    evaluateBrainWakeup(stUninvolved, apiCfg, 6, false).shouldWake,
    false,
    "Must NOT pierce Brain cooldown when player only probed B"
  );
  const brainTickUninv = buildBrainTickPrompt(ctx6B, stUninvolved, "常规刷新");
  assert.ok(
    !brainTickUninv.userPrompt.includes("自然收束焦点"),
    "Next Brain Tick must NOT receive false Converged focus on A"
  );
  assert.ok(
    !selectTailConditionalOperators(stUninvolved, 6).some((o) => o.id === "A09_CONVERGE_DEPTH"),
    "A09_CONVERGE_DEPTH must NOT mount when A was only NPC-pushed"
  );
  assert.ok(
    brainTickUninv.userPrompt.includes("父母是否还会回来"),
    "Topic B remains naturally visible in Brain's recent facts without forced lock-in"
  );

  // --- Branch 2a-ii: Evidence insufficient -> Sync marks player_stance="observing" (even with Topic B improv_seed) ---
  const stObserving = applySyncResult(
    baseF4,
    {
      fact_line: "陈默只追问父母是否还会回来；林晚回应后又把话题拉回建档拍照。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [spA],
      expired_spark_ids: [],
      improv_seed: "陈默在意父母不告而别是否还会回来",
      intensity: "friction",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [spA],
      player_stance: "observing",
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;

  assert.equal(stObserving.macro.funnel?.mode, "candidate", "Observing holds Candidate without promoting");
  assert.equal(stObserving.macro.funnel?.candidate?.engagedTurns, 1, "Observing MUST NOT increment engagedTurns");
  assert.equal(stObserving.macro.funnel?.candidate?.hasStructuredHook, false, "Observing MUST NOT upgrade hasStructuredHook");
  assert.equal(stObserving.micro.pendingConvergePierce, false);
  assert.equal(evaluateBrainWakeup(stObserving, apiCfg, 6, false).shouldWake, false);
  const brainTickObs = buildBrainTickPrompt(ctx6B, stObserving, "常规刷新");
  assert.ok(
    brainTickObs.userPrompt.includes("尚未确认玩家本人投入") &&
      !brainTickObs.userPrompt.includes("自然收束焦点"),
    "Brain Tick must see unconfirmed Candidate observation instead of Converged lock-in"
  );

  // --- Branch 2a-iii (Deterministic TS guard): Cross-topic improv_seed (Topic B) with omitted player_stance MUST NOT confirm or promote Candidate A ---
  const stCrossTopicImprov = applySyncResult(
    baseF4,
    {
      fact_line: "陈默追问父母为何不告而别；林晚含糊带过后再次提起建档拍照。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [spA],
      expired_spark_ids: [],
      improv_seed: "父母不告而别且两周未留音讯",
      intensity: "friction",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [spA],
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;
  assert.equal(
    stCrossTopicImprov.macro.funnel?.mode,
    "candidate",
    "Unrelated Topic B improv_seed with omitted player_stance MUST NOT promote Candidate A to Converged"
  );
  assert.equal(
    stCrossTopicImprov.macro.funnel?.candidate?.hasStructuredHook,
    false,
    "Unrelated Topic B improv_seed MUST NOT flip Candidate A's hasStructuredHook to true"
  );
  assert.equal(stCrossTopicImprov.micro.pendingConvergePierce, false);

  // --- Branch 2a-iv (Deterministic TS guard): Pure Topic B fact_line with SAME NPC must NOT overwrite Topic A's inProgressSummary ---
  const stPureB = applySyncResult(
    baseF4,
    {
      fact_line: "陈默盯着林晚追问父母为什么连消息都没留就离开。",
      fact_involved: ["陈默", "林晚"],
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      consumed_spark_ids: [],
      in_progress_spark_ids: [spA],
      expired_spark_ids: [],
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: [spA],
      player_stance: "observing",
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;
  const spAAfterPureB = stPureB.macro.sparks.find((s) => s.id === spA)!;
  assert.ok(
    !spAAfterPureB.inProgressSummary?.includes("父母"),
    "Same-NPC pure Topic B fact_line MUST NOT pollute Topic A spark's inProgressSummary"
  );

  // --- Branch 2b: Same scene, ONLY change player action -> player genuinely engages A, changing BOTH venue & carrier ---
  const ctx6A = makeCtx(
    6,
    "便利店太吵了，要不改去河边拍外景？定金和分成比例咱们先口头定个底线。",
    "林晚眼睛一亮，收起平板改拿便签记下河边外景时间与三七分成方案。",
    { prevAsst: { floor: 4, text: "林晚分出食物后顺手递出建档问卷。" } }
  );
  const stGenuineA = applySyncResult(
    baseF4,
    {
      fact_line: "陈默提议改去河边拍外景并商定定金分成，林晚欣然改用便签核对拍摄安排与报价。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [spA],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "friction",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [spA],
      d0_pressure: "subtle",
      d0_pressure_reason: "玩家主动改地点并协商拍摄分成",
      player_stance: "investing",
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;

  assert.equal(stGenuineA.macro.funnel?.mode, "converged", "Genuine player investment in A (even after changing venue & carrier) MUST converge");
  assert.ok(
    !stGenuineA.macro.funnel?.converged?.focus.includes("便利店吧台或返家后") &&
      stGenuineA.macro.funnel?.converged?.focus.includes("接单建档问卷"),
    "Converged focus must reflect the actual matter A rather than the old venue"
  );
  assert.equal(stGenuineA.micro.pendingConvergePierce, true);
  const wakeA = evaluateBrainWakeup(stGenuineA, apiCfg, 6, false);
  assert.equal(wakeA.shouldWake, true, "Genuine convergence pierces cooldown once");
  assert.equal(wakeA.kind, "brain_tick");
  assert.ok(wakeA.reason.includes("自然收束"), `Wake reason must report convergence pierce, got: ${wakeA.reason}`);
  const brainTickA = buildBrainTickPrompt(ctx6A, stGenuineA, wakeA.reason);
  assert.ok(brainTickA.userPrompt.includes("自然收束焦点（大披萨纵深模式）"));
  assert.ok(brainTickA.userPrompt.includes("林晚顺手递出接单建档问卷与样片清单"));
  assert.ok(selectTailConditionalOperators(stGenuineA, 6).some((o) => o.id === "A09_CONVERGE_DEPTH"));
});

test("D-3 (F7-F8 Unilateral NPC Closure, Boundary Stances & Single-Inquiry Non-Escalation): unilateral consumption releases unconfirmed Candidate, observing never resets Converged cold counter, and single B inquiry never auto-authorizes a questline", () => {
  const apiCfg = makeAutoWakeSettings(5);
  const { state: baseF4, spA } = buildDesensitizedF2ToF4Baseline();

  // 3a) F7-F8: Player clarifies caring about parents leaving without goodbye; NPC responds earnestly then
  // unilaterally decides a shooting method before leaving. Sync consumes spA to prevent card re-push while
  // accurately reporting player_stance="observing" (not investing).
  const stF8Obs = applySyncResult(
    baseF4,
    {
      fact_line: "陈默澄清自己在意父母走前未见面；林晚认真回应后，临走单方面定下明晚自拍样片的办法。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [spA],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "calm",
      tension_mood: "aftermath",
      scene_shifted: false,
      next_stage_mode: "decelerate",
      decelerate_lens: "air_aftermath",
      d0_pick_ids: [],
      player_stance: "observing",
    },
    8,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;

  assert.equal(stF8Obs.macro.sparks.find((s) => s.id === spA)?.status, "consumed", "Card is still consumed so it will not repeat");
  assert.equal(
    stF8Obs.macro.funnel?.mode,
    "spread",
    "Unilateral NPC closure of an unconfirmed Candidate card with player_stance=observing must release cleanly to Spread (no promotion, no zombie Candidate)"
  );
  assert.equal(stF8Obs.micro.pendingConvergePierce, false);
  assert.equal(evaluateBrainWakeup(stF8Obs, apiCfg, 8, false).shouldWake, false);

  // 3b) Explicit refusal / deferring A (`withdrawing`) immediately releases Candidate cleanly
  const stWithdraw = applySyncResult(
    baseF4,
    {
      fact_line: "陈默把问卷合上推回，表示今晚没心情谈接单。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      player_stance: "withdrawing",
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;
  assert.equal(stWithdraw.macro.funnel?.mode, "spread");
  assert.equal(stWithdraw.micro.pendingConvergePierce, false);

  // 3c) Single inquiry into Topic B from Spread enters only 1-turn Candidate observation, NEVER wakes Brain,
  // and silently dissolves back to Spread if player moves on next turn (single inquiry != long questline authorization)
  let stSingleB = createDefaultState("single_b_non_escalation");
  stSingleB.macro.initialized = true;
  stSingleB.macro.lastBrainFloor = 2;
  stSingleB.micro.turnsSinceBrain = 1;
  stSingleB.macro.sparks = [
    {
      id: "SP_ROOM_1",
      sourceType: "thread",
      sourceId: "日常起居",
      urgency: "casual",
      onstage_spark: "玄关快递箱提醒今晚有新包裹待拆。",
      trigger_hint: "经过玄关时",
      status: "available",
      shownCount: 0,
      createdFloor: 2,
    },
  ];
  stSingleB = applySyncResult(
    stSingleB,
    {
      fact_line: "陈默随口问起父母离家前有没有留下联络方式。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "父母离家前未留联络方式",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_ROOM_1"],
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;
  assert.equal(stSingleB.macro.funnel?.mode, "candidate", "Single inquiry only enters local Candidate buffer");
  assert.equal(stSingleB.micro.pendingConvergePierce, false);
  assert.equal(evaluateBrainWakeup(stSingleB, apiCfg, 6, false).shouldWake, false);

  stSingleB = applySyncResult(
    stSingleB,
    {
      fact_line: "陈默吃完面收拾碗筷，顺手检查门口快递箱。",
      fact_involved: ["陈默"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    8,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;
  assert.equal(
    stSingleB.macro.funnel?.mode,
    "spread",
    "Moving on next turn silently dissolves single-inquiry Candidate back to Spread with zero questline lock-in"
  );

  // 3d) In Converged mode, passive observing while NPC talks about the converged focus MUST NOT reset engagedInCurrentBox/unengagedBoxes
  let stConvObs = createDefaultState("converged_observing_valve");
  stConvObs.macro.initialized = true;
  stConvObs.macro.funnel = {
    mode: "converged",
    candidate: null,
    converged: {
      focus: "接单建档问卷与样片清单",
      entities: ["陈默", "林晚"],
      enteredFloor: 6,
      lastActiveFloor: 6,
      landedL0Summary: "F4-F6 已初步商议拍摄",
      landedL0Floors: [4, 6],
      unengagedBoxes: 1,
      engagedInCurrentBox: false,
      pierceConsumed: true,
    },
    directed: null,
    recentClosedFocuses: [],
  };
  stConvObs = applySyncResult(
    stConvObs,
    {
      fact_line: "林晚独自把建档问卷和样片清单又理了一遍，陈默在旁沉默喝水未接话。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      player_stance: "observing",
    },
    10,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;
  assert.equal(
    stConvObs.macro.funnel?.converged?.engagedInCurrentBox,
    false,
    "Passive observing in Converged must NOT falsely count NPC continuation as active box engagement"
  );
  assert.equal(
    stConvObs.macro.funnel?.converged?.unengagedBoxes,
    1,
    "Passive observing must preserve unengagedBoxes so 2-box painless abortion valve still works"
  );
});

test("D-4 (Cross-Genre Transfer — Wuxia/Mystery Inn): zero domain-keyword coupling; same-NPC multi-topic attribution and venue/carrier-changed investment work identically", () => {
  let st = createDefaultState("wuxia_cross_genre");
  st = mergeBrainPayload(
    st,
    {
      arc_wave: { volumeTitle: "残灯驿站", tidalPhase: "seeding" },
      onstage_direction: "驿站雨声渐密，油灯微晃。",
      sparks: [
        {
          onstage_spark:
            "待更夫打完二更后，老掌柜从柜底摸出半枚带血铜牌推到桌边，商议押镖暗账与交接路线。",
          trigger_hint: "夜深客散、大堂只剩两人时",
          character_stance: "老掌柜急着趁雨夜敲定交接暗账",
        },
      ],
    },
    2,
    true
  ).state;
  const spWuxia = st.macro.sparks[0].id;

  // F4: prose opens A without player_stance
  st = applySyncResult(
    st,
    {
      fact_line: "沈浪笑道雨夜赶路先暖胃，老掌柜斟满烈酒顺手将带血铜牌推到桌边谈押镖暗账。",
      fact_involved: ["沈浪", "老掌柜"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [spWuxia],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [spWuxia],
    },
    4,
    0,
    5,
    { d0PressureMode: "auto", playerName: "沈浪" }
  ).state;

  const focusWuxia = st.macro.funnel?.candidate?.focus || "";
  assert.ok(
    !focusWuxia.includes("待更夫打完二更后"),
    `Wuxia focus must strip temporal preamble, got: ${focusWuxia}`
  );
  assert.ok(
    focusWuxia.includes("带血铜牌"),
    `Wuxia focus must capture concrete event, got: ${focusWuxia}`
  );

  // Branch A: Player asks ONLY about missing senior sister (Topic B) while NPC steers back to escort ledger (Topic A)
  const stProbesSister = applySyncResult(
    st,
    {
      fact_line: "沈浪按住酒杯只追问三年前失散师姐的去向，老掌柜敷衍两句又指着铜牌催定押镖暗账。",
      fact_involved: ["沈浪", "老掌柜"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [spWuxia],
      expired_spark_ids: [],
      improv_seed: "三年前失散师姐曾在北渡口现身",
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: [spWuxia],
      player_stance: "observing",
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "沈浪" }
  ).state;
  assert.equal(stProbesSister.macro.funnel?.mode, "candidate");
  assert.equal(stProbesSister.macro.funnel?.candidate?.engagedTurns, 1);
  assert.equal(stProbesSister.micro.pendingConvergePierce, false);

  // Branch B: Player genuinely negotiates A with changed venue (城外破庙) and carrier (口头改定镖银抽成)
  const stNegotiatesA = applySyncResult(
    st,
    {
      fact_line: "沈浪提议明夜改到城外破庙验货交接，并要求镖银抽成提至四成，老掌柜凝神盘算。",
      fact_involved: ["沈浪", "老掌柜"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [spWuxia],
      expired_spark_ids: [],
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: [spWuxia],
      player_stance: "investing",
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "沈浪" }
  ).state;
  assert.equal(stNegotiatesA.macro.funnel?.mode, "converged");
  assert.ok(stNegotiatesA.macro.funnel?.converged?.focus.includes("带血铜牌"));
  assert.equal(stNegotiatesA.micro.pendingConvergePierce, true);
});

test("D-5 (Preserved Swipe & Rollback Regressions): floor checkpoints, swipe reroll, and rollback atomically restore Candidate attribution state", () => {
  const { state: baseF4, spA } = buildDesensitizedF2ToF4Baseline();
  let st = saveFloorCheckpoint(baseF4, 4, 0);

  // Swipe 0 on F6: converges on genuine A investment
  st = applySyncResult(
    st,
    {
      fact_line: "陈默提出改去河边拍样片并商量定金比例，林晚拿出便签核对细节。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [spA],
      expired_spark_ids: [],
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: [spA],
      player_stance: "investing",
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;
  st = saveFloorCheckpoint(st, 6, 0);
  assert.equal(st.macro.funnel?.mode, "converged");
  assert.equal(st.micro.pendingConvergePierce, true);

  // Player swipes / deletes F6 -> rollback to F4 restores exact Candidate state cleanly
  const rolled = rollbackToFloor(st, 4, 0);
  assert.equal(rolled.rolledBack, true);
  assert.equal(rolled.state.macro.funnel?.mode, "candidate");
  assert.equal(rolled.state.macro.funnel?.candidate?.hasStructuredHook, false);
  assert.equal(rolled.state.macro.funnel?.candidate?.engagedTurns, 1);
  assert.equal(rolled.state.micro.pendingConvergePierce, false);

  // Alternate Swipe 1 on F6: player instead probes B -> Sync outputs uninvolved -> Spread with zero pierce!
  const swipe1 = applySyncResult(
    rolled.state,
    {
      fact_line: "陈默只问父母还会不会回来，林晚答完后又提起建档拍照。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [spA],
      expired_spark_ids: [],
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: [spA],
      player_stance: "uninvolved",
    },
    6,
    1,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;
  assert.equal(swipe1.macro.funnel?.mode, "spread");
  assert.equal(swipe1.micro.pendingConvergePierce, false);
});

test("D-6 (Honest Isomorphism Boundary / Preserved Unguaranteed Counterexample): if a weak Sync model STILL mislabels player_stance='investing' on a pure-B turn, the structured payload is isomorphic to genuine A-investment and TS cannot deterministically override it", () => {
  const { state: baseF4, spA } = buildDesensitizedF2ToF4Baseline();

  // Intent X (misattributed by weak Sync): player asked ONLY about parents (B), NPC pushed shooting (A),
  // yet Sync still emitted `in_progress_spark_ids: [spA]` + `player_stance: "investing"`.
  const weakMisattributedSync: SyncCheckResult = {
    fact_line: "陈默把半份食物分回并只追问父母是否还会回来；林晚简短安抚后又把话题拉回建档拍照。",
    fact_involved: ["陈默", "林晚"],
    consumed_spark_ids: [],
    in_progress_spark_ids: [spA],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "friction",
    tension_mood: "neutral",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: [spA],
    d0_pressure: "subtle",
    d0_pressure_reason: "玩家试探角色情感防线",
    player_stance: "investing",
  };

  // Intent Y (genuine A investment): player actively negotiated shooting venue/fee (A).
  const genuineASync: SyncCheckResult = {
    fact_line: "陈默提议改去河边拍外景并商定定金分成，林晚欣然核对拍摄报价。",
    fact_involved: ["陈默", "林晚"],
    consumed_spark_ids: [],
    in_progress_spark_ids: [spA],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "friction",
    tension_mood: "neutral",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: [spA],
    d0_pressure: "subtle",
    d0_pressure_reason: "玩家主动推动拍摄方案",
    player_stance: "investing",
  };

  // Extract the structured non-free-text fields consumed by advanceFunnelOnSync:
  const projectStructured = (s: SyncCheckResult) => ({
    consumed: s.consumed_spark_ids,
    inProgress: s.in_progress_spark_ids,
    improvSeed: s.improv_seed,
    stageMode: s.next_stage_mode,
    picks: s.d0_pick_ids,
    playerStance: s.player_stance,
    factInvolved: s.fact_involved,
  });
  assert.deepEqual(
    projectStructured(weakMisattributedSync),
    projectStructured(genuineASync),
    "Information loss boundary: once Sync emits player_stance='investing' on spA, both intents arrive at TS as structurally identical payloads"
  );

  // Without open-domain NLP/keyword guessing in TS, both produce Converged — proving why target-bound Sync prompt
  // compliance MUST be verified on real models rather than claimed solved by TS alone.
  const outX = applySyncResult(baseF4, weakMisattributedSync, 6, 0, 5, { d0PressureMode: "auto", playerName: "陈默" }).state;
  const outY = applySyncResult(baseF4, genuineASync, 6, 0, 5, { d0PressureMode: "auto", playerName: "陈默" }).state;
  assert.equal(outX.macro.funnel?.mode, "converged");
  assert.equal(outY.macro.funnel?.mode, "converged");
  assert.equal(outX.micro.pendingConvergePierce, true);
  assert.equal(outY.micro.pendingConvergePierce, true);
});
