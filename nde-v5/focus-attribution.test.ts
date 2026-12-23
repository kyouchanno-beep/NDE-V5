import test from "node:test";
import assert from "node:assert/strict";
import { compileAdvisoryCompass } from "./firewall";
import {
  formatFunnelBoardSummary,
  migrateV533StateFields,
  sanitizeFunnelState,
  selectTailConditionalOperators,
} from "./funnel";
import { validateAndSanitizeSyncResult } from "./llm";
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
 * - F2 Brain Init creates spA (topic A: booking/shooting, opening with a location condition)
 *   and spB (ambient household cue).
 * - F4 Sync reports `in_progress_spark_ids=[spA]`, `consumed_spark_ids=[]`, `improv_seed=""`,
 *   `next_stage_mode="play_picks"`, omitted `player_stance` (Spread L0 does not mount `player_stance`).
 */
function buildDesensitizedF2ToF4Baseline(
  sparkTextOverride?: string,
  extraSparkOpts?: { focusTag?: string }
): {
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
          ...(extraSparkOpts?.focusTag ? { focus_tag: extraSparkOpts.focusTag } : {}),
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

test("D-1 (Wordlist-Free Focus Context & Target Binding): preserves identifiable matter for condition-leading and action-leading cards without wordlists, prefers structured focusTag, and binds concrete observed card in Sync without breaking Spread L0 gating", () => {
  // 1a) Condition-leading card (desensitized F2 -> F4): must preserve the concrete matter rather than collapsing to location only
  const { state: stF4, spA } = buildDesensitizedF2ToF4Baseline();
  assert.equal(stF4.macro.funnel?.mode, "candidate");
  const focus = stF4.macro.funnel?.candidate?.focus || "";
  assert.notEqual(
    focus,
    "在便利店吧台或返家后",
    "Candidate focus MUST NOT collapse to location condition only"
  );
  assert.ok(
    focus.includes("接单建档问卷") && focus.includes("拍照流程"),
    `Candidate focus must retain identifiable matter context, got: ${focus}`
  );
  assert.equal(stF4.macro.funnel?.candidate?.engagedTurns, 1);
  assert.equal(stF4.macro.funnel?.candidate?.hasStructuredHook, false);
  assert.deepEqual(stF4.macro.funnel?.candidate?.sourceSparkIds, [spA]);

  // Board summary honestly reports unconfirmed prose opening instead of "已投入 1/2 轮"
  const board = formatFunnelBoardSummary(stF4.macro.funnel);
  assert.ok(board.detail.includes("正文已起手"), "Board summary must reflect prose-only unconfirmed opening");
  assert.ok(!board.detail.includes("已投入 1/2 轮"), "Unconfirmed prose-only opening must not claim 1/2 invested turns");

  // 1b) Advisor's exact action-leading counterexample starting with "借" ("借款人终于答应提前还款，林晚却迟迟不肯收钱"):
  //     Wordlist-free context preservation MUST keep BOTH the repayment promise and the hesitation!
  const loanCase = buildDesensitizedF2ToF4Baseline("借款人终于答应提前还款，林晚却迟迟不肯收钱。");
  const loanFocus = loanCase.state.macro.funnel?.candidate?.focus || "";
  assert.ok(
    loanFocus.includes("借款人终于答应提前还款") && loanFocus.includes("林晚却迟迟不肯收钱"),
    `Action-leading clause starting with '借' must NEVER be skipped, got: ${loanFocus}`
  );

  // 1c) Compact enumeration & non-framing action clauses stay completely identifiable
  const enumCase = buildDesensitizedF2ToF4Baseline("便利店吧台或返家后，商量建档、拍照和接单。");
  assert.ok(
    (enumCase.state.macro.funnel?.candidate?.focus || "").includes("商量建档、拍照和接单"),
    `Enumeration inside matter must remain intact, got: ${enumCase.state.macro.funnel?.candidate?.focus}`
  );
  const actionLocative = buildDesensitizedF2ToF4Baseline("玄骨把血玉蜘蛛放进石匣里，神色莫测。");
  assert.ok(
    (actionLocative.state.macro.funnel?.candidate?.focus || "").includes("玄骨把血玉蜘蛛放进石匣里"),
    `Action clause ending in locative must remain intact, got: ${actionLocative.state.macro.funnel?.candidate?.focus}`
  );

  // 1d) Structured `focusTag` takes priority over raw prose context when present
  const taggedCase = buildDesensitizedF2ToF4Baseline(
    "在便利店吧台或返家后，林晚顺手递出接单建档问卷与样片清单。",
    { focusTag: "筹备接单与拍照方案" }
  );
  assert.equal(
    taggedCase.state.macro.funnel?.candidate?.focus,
    "筹备接单与拍照方案",
    "Reliable structured focusTag must take priority over raw prose fallback"
  );

  // 1e) Shared location + same NPC in next turn's fact_line MUST NOT count as player investment proof
  const stSameVenuePureB = applySyncResult(
    stF4,
    {
      fact_line: "在便利店吧台，陈默把面推回给林晚，只追问父母为什么不告而别。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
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
    stSameVenuePureB.macro.funnel?.mode,
    "candidate",
    "Shared venue text ('便利店吧台') + co-occurring NPC MUST NOT promote unconfirmed Candidate A to Converged"
  );
  assert.equal(stSameVenuePureB.macro.funnel?.candidate?.engagedTurns, 1);
  assert.equal(stSameVenuePureB.macro.funnel?.candidate?.hasStructuredHook, false);
  assert.equal(stSameVenuePureB.micro.pendingConvergePierce, false);

  // 1f) F6 Sync prompt explicitly binds spA + concrete matter + unconfirmed tag + player input audit + same-table multi-topic rule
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

  // 1g) Spread L0 sparse gating remains 100% pure (ZERO player_stance tokens in ordinary Spread RP)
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
    stGenuineA.macro.funnel?.converged?.focus.includes("接单建档问卷") &&
      stGenuineA.macro.funnel?.converged?.focus.includes("拍照流程"),
    "Converged focus must retain the actual matter A"
  );
  assert.equal(stGenuineA.micro.pendingConvergePierce, true);
  const wakeA = evaluateBrainWakeup(stGenuineA, apiCfg, 6, false);
  assert.equal(wakeA.shouldWake, true, "Genuine convergence pierces cooldown once");
  assert.equal(wakeA.kind, "brain_tick");
  assert.ok(wakeA.reason.includes("自然收束"), `Wake reason must report convergence pierce, got: ${wakeA.reason}`);
  const brainTickA = buildBrainTickPrompt(ctx6A, stGenuineA, wakeA.reason);
  assert.ok(brainTickA.userPrompt.includes("自然收束焦点（大披萨纵深模式）"));
  assert.ok(brainTickA.userPrompt.includes("接单建档问卷"));
  assert.ok(selectTailConditionalOperators(stGenuineA, 6).some((o) => o.id === "A09_CONVERGE_DEPTH"));
});

test("D-3 (Rework Core — Consumption != Confirmed Investment): full validateAndSanitizeSyncResult -> applySyncResult -> evaluateBrainWakeup -> buildBrainTickPrompt matrix across decelerate & normal play_picks, Spread unilateral consumption, and prior-evidence retention", () => {
  const apiCfg = makeAutoWakeSettings(5);
  const { state: baseF4, spA } = buildDesensitizedF2ToF4Baseline();
  const knownSparkIds = baseF4.macro.sparks.map((s) => s.id);
  const ctx6Unilateral = makeCtx(
    6,
    "我只是在意爸妈走前连面都没见。",
    "林晚认真听完，叹了口气，临走前还是顺手定下了明晚自拍样片的办法。",
    { prevAsst: { floor: 4, text: "林晚分出食物后顺手递出建档问卷。" } }
  );

  // --- 3a) Advisor's exact F6 unilateral consumption matrix across BOTH `decelerate` and normal `play_picks` ---
  for (const stageMode of ["decelerate", "play_picks"] as const) {
    const basePayload = {
      fact_line: "陈默澄清自己在意父母走前未见面；林晚认真回应后，临走单方面定下明晚自拍样片的办法。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [spA],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "calm",
      tension_mood: "aftermath",
      scene_shifted: false,
      next_stage_mode: stageMode,
      ...(stageMode === "decelerate" ? { decelerate_lens: "air_aftermath" } : {}),
      d0_pick_ids: [],
    };

    // (i) observing & uninvolved -> release cleanly to Spread, zero converge pierce
    for (const stance of ["observing", "uninvolved"] as const) {
      const val = validateAndSanitizeSyncResult({ ...basePayload, player_stance: stance }, { knownSparkIds });
      assert.equal(val.ok, true);
      assert.equal(val.value?.player_stance, stance);
      const stAfter = applySyncResult(baseF4, val.value!, 6, 0, 5, {
        d0PressureMode: "auto",
        playerName: "陈默",
      }).state;
      assert.equal(stAfter.macro.sparks.find((s) => s.id === spA)?.status, "consumed", `stage=${stageMode} stance=${stance}: card must still consume`);
      assert.ok(stAfter.micro.recentFacts.some((f) => f.fact.includes("单方面定下明晚自拍样片")), "Fact must be recorded");
      assert.equal(stAfter.macro.funnel?.mode, "spread", `stage=${stageMode} stance=${stance}: must return to Spread`);
      assert.equal(stAfter.micro.pendingConvergePierce, false);
      assert.equal(evaluateBrainWakeup(stAfter, apiCfg, 6, false).shouldWake, false);
      assert.ok(!selectTailConditionalOperators(stAfter, 6).some((o) => o.id === "A09_CONVERGE_DEPTH"));
    }

    // (ii) Omitted player_stance AND invalid player_stance ("engaging" / "unsure") ->
    //      validateAndSanitizeSyncResult strips invalid to undefined -> MUST consume card & record fact,
    //      MUST NOT confirm investment, increment engagedTurns, promote to Converged, pierce cooldown,
    //      claim continuous investment to Brain, or mount A09_CONVERGE_DEPTH!
    for (const rawStance of [undefined, "engaging", "unsure_stance"] as const) {
      const rawObj: Record<string, unknown> = { ...basePayload };
      if (rawStance !== undefined) rawObj.player_stance = rawStance;
      const val = validateAndSanitizeSyncResult(rawObj, { knownSparkIds });
      assert.equal(val.ok, true, `Sanitizer must accept omitted/invalid stance (${String(rawStance)}) without crashing`);
      assert.equal(val.value?.player_stance, undefined, `Sanitizer must strip invalid stance (${String(rawStance)}) to undefined`);

      const stAfter = applySyncResult(baseF4, val.value!, 6, 0, 5, {
        d0PressureMode: "auto",
        playerName: "陈默",
      }).state;

      // Card retired & fact preserved
      assert.equal(stAfter.macro.sparks.find((s) => s.id === spA)?.status, "consumed");
      assert.ok(stAfter.micro.recentFacts.some((f) => f.fact.includes("单方面定下明晚自拍样片")));

      // Never confirms investment, never increments engagedTurns, never promotes, never pierces cooldown
      assert.notEqual(
        stAfter.macro.funnel?.mode,
        "converged",
        `stage=${stageMode} rawStance=${String(rawStance)}: unilateral consumption with missing stance MUST NOT promote to Converged`
      );
      if (stageMode === "decelerate") {
        assert.equal(stAfter.macro.funnel?.mode, "spread", "decelerate without confirmed investment cleanly returns to Spread");
      } else {
        // Normal play_picks: missing stance is NOT treated as explicit refusal or turn-swallow; stays unconfirmed Candidate at 1 turn
        assert.equal(stAfter.macro.funnel?.mode, "candidate", "play_picks with missing stance holds unconfirmed observation without treating omission as refusal");
        assert.equal(stAfter.macro.funnel?.candidate?.engagedTurns, 1, "Must NOT accumulate effective investment turns");
        assert.equal(stAfter.macro.funnel?.candidate?.hasStructuredHook, false, "Must NOT flip hasStructuredHook to true");
      }
      assert.equal(stAfter.micro.pendingConvergePierce, false);
      assert.equal(evaluateBrainWakeup(stAfter, apiCfg, 6, false).shouldWake, false, "Must NOT pierce Brain cooldown");

      // Next ordinary Brain Tick does NOT claim continuous investment or mount A09_CONVERGE_DEPTH
      const tickPrompt = buildBrainTickPrompt(ctx6Unilateral, stAfter, "常规刷新");
      assert.ok(!tickPrompt.userPrompt.includes("自然收束焦点"), "Brain Tick must NOT claim converged investment");
      assert.ok(!tickPrompt.userPrompt.includes("连续实质推进"), "Brain Tick must NOT claim continuous progress");
      assert.ok(!selectTailConditionalOperators(stAfter, 6).some((o) => o.id === "A09_CONVERGE_DEPTH"));
      if (stageMode === "play_picks") {
        assert.ok(
          tickPrompt.userPrompt.includes("尚未确认玩家本人投入"),
          "Brain Tick on unconfirmed consumed Candidate must state player investment is still unconfirmed"
        );
      }

      // Must NOT block legitimate wakeups (e.g., cooldown expiry)
      const stCooled = JSON.parse(JSON.stringify(stAfter)) as NdeV5State;
      stCooled.micro.turnsSinceBrain = 6;
      assert.equal(
        evaluateBrainWakeup(stCooled, apiCfg, 6, false).shouldWake,
        true,
        "Guarding false converge pierce MUST NOT block normal cooldown-based Brain wakeup"
      );
    }
  }

  // --- 3b) Spread-start unilateral consumption MUST NOT pre-store `hasStructuredHook = true` for the next turn ---
  let stSpread = createDefaultState("spread_unilateral_consume");
  stSpread = mergeBrainPayload(
    stSpread,
    {
      arc_wave: { volumeTitle: "余温与账单", tidalPhase: "seeding" },
      onstage_direction: "晚风微凉，便利店灯光柔和。",
      sparks: [
        {
          onstage_spark: "在便利店吧台或返家后，林晚顺手递出接单建档问卷与样片清单，想先把拍照流程定下来。",
          trigger_hint: "两人坐下时",
          character_stance: "林晚急着筹备接单补贴房租",
        },
        {
          onstage_spark: "玄关信箱里露出物业催缴单，提醒家里已空了两周。",
          trigger_hint: "经过玄关时",
          character_stance: "林晚避谈家人",
        },
      ],
    },
    2,
    true
  ).state;
  const spreadSpA = stSpread.macro.sparks[0].id;
  // Turn 1 from Spread (player_stance omitted as in Spread L0): NPC unilaterally finishes & consumes spA
  stSpread = applySyncResult(
    stSpread,
    {
      fact_line: "林晚单方面把接单拍照的建档流程念完并自己拍板明晚试拍，陈默在一旁没表态。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [spreadSpA],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    4,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;
  assert.equal(stSpread.macro.sparks.find((s) => s.id === spreadSpA)?.status, "consumed");
  assert.equal(stSpread.macro.funnel?.mode, "candidate");
  assert.equal(
    stSpread.macro.funnel?.candidate?.hasStructuredHook,
    false,
    "Spread-start unilateral consumption with omitted player_stance MUST NOT pre-store hasStructuredHook=true"
  );

  // Turn 2a: next turn omits player_stance while mentioning the same venue/topic -> MUST NOT promote or pierce!
  const stSpreadT2NoStance = applySyncResult(
    stSpread,
    {
      fact_line: "陈默在便利店吧台收拾餐具，林晚又嘀咕了一句明天拍照流程，双方各顾各的。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;
  assert.notEqual(stSpreadT2NoStance.macro.funnel?.mode, "converged", "Unconfirmed Spread consumption MUST NOT promote on next turn without investing");
  assert.equal(stSpreadT2NoStance.macro.funnel?.candidate?.engagedTurns, 1);
  assert.equal(stSpreadT2NoStance.micro.pendingConvergePierce, false);

  // Turn 2b: if player DOES genuinely invest on Turn 2 (even changing venue & carrier), it DOES converge cleanly!
  const stSpreadT2Invest = applySyncResult(
    stSpread,
    {
      fact_line: "陈默主动提议改去河边拍外景并把拍照流程和分成先敲定，林晚立刻记在便签上。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      player_stance: "investing",
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;
  assert.equal(stSpreadT2Invest.macro.funnel?.mode, "converged", "Genuine investing on Turn 2 after Spread consumption MUST converge cleanly");
  assert.equal(stSpreadT2Invest.micro.pendingConvergePierce, true);

  // --- 3c) Existing confirmed investment evidence MUST NOT be wiped by one missing player_stance ---
  const stConfirmedPrior = JSON.parse(JSON.stringify(baseF4)) as NdeV5State;
  stConfirmedPrior.macro.funnel!.candidate!.hasStructuredHook = true;
  const stKeepPriorDecel = applySyncResult(
    stConfirmedPrior,
    {
      fact_line: "陈默和林晚核完建档问卷最后一栏，各自喘口气收好材料。",
      fact_involved: ["陈默", "林晚"],
      consumed_spark_ids: [spA],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "calm",
      next_stage_mode: "decelerate",
      decelerate_lens: "air_aftermath",
      d0_pick_ids: [],
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "陈默" }
  ).state;
  assert.equal(
    stKeepPriorDecel.macro.funnel?.mode,
    "candidate",
    "Prior confirmed investment MUST NOT be wiped back to Spread by a single missing player_stance during decelerate"
  );
  assert.equal(stKeepPriorDecel.macro.funnel?.candidate?.hasStructuredHook, true);

  // --- 3d) Explicit refusal (`withdrawing`), single B inquiry non-escalation, and Converged observing valve ---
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

  // Single inquiry into Topic B from Spread enters only 1-turn local Candidate and dissolves on move-on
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

  // In Converged mode, passive observing while NPC talks about the converged focus MUST NOT reset engagedInCurrentBox/unengagedBoxes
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
  assert.equal(stConvObs.macro.funnel?.converged?.engagedInCurrentBox, false);
  assert.equal(stConvObs.macro.funnel?.converged?.unengagedBoxes, 1);
});

test("D-4 (Cross-Genre Transfer — Wuxia/Mystery Inn): zero wordlists; preserves full matter context, same-NPC multi-topic attribution, unilateral consumption guard, and venue/carrier-changed investment work identically", () => {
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
    focusWuxia.includes("带血铜牌") && focusWuxia.includes("押镖暗账与交接路线"),
    `Wuxia focus must preserve identifiable matter context without wordlists, got: ${focusWuxia}`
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

  // Branch B: NPC unilaterally closes & consumes spWuxia with omitted stance -> MUST NOT promote
  const stWuxiaUnilateral = applySyncResult(
    st,
    {
      fact_line: "老掌柜见沈浪只问师姐，便自行把交接时辰定在三更后收起铜牌转身离去。",
      fact_involved: ["沈浪", "老掌柜"],
      consumed_spark_ids: [spWuxia],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", playerName: "沈浪" }
  ).state;
  assert.equal(stWuxiaUnilateral.macro.sparks[0].status, "consumed");
  assert.notEqual(stWuxiaUnilateral.macro.funnel?.mode, "converged");
  assert.equal(stWuxiaUnilateral.macro.funnel?.candidate?.hasStructuredHook, false);
  assert.equal(stWuxiaUnilateral.micro.pendingConvergePierce, false);

  // Branch C: Player genuinely negotiates A with changed venue (城外破庙) and carrier (口头改定镖银抽成)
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

test("D-5 (Legacy Save Compatibility, Swipe & Rollback Regressions): V5.3.2/V5.3.3 saves migrate losslessly, and floor checkpoints, swipe reroll, and rollback atomically restore Candidate attribution state", () => {
  // 5a) Legacy V5.3.2 save without `hasStructuredHook` field migrates & sanitizes losslessly
  const legacyState = createDefaultState("legacy_compat");
  legacyState.schemaRevision = 532;
  (legacyState.macro as unknown as Record<string, unknown>).funnel = {
    mode: "candidate",
    candidate: {
      focus: "盐税账本",
      entities: ["掌柜"],
      originFloor: 4,
      lastActiveFloor: 4,
      engagedTurns: 1,
      evidenceExcerpts: ["F4: 留意到盐税账本"],
      sourceSparkIds: ["SP_2_1"],
    },
    converged: null,
    recentClosedFocuses: [],
  };
  const sanitizedLegacy = sanitizeFunnelState(legacyState.macro.funnel);
  assert.equal(sanitizedLegacy.mode, "candidate");
  assert.equal(sanitizedLegacy.candidate?.focus, "盐税账本");
  assert.equal(sanitizedLegacy.candidate?.hasStructuredHook, true);
  const migrated = migrateV533StateFields(legacyState);
  assert.equal(migrated.state.macro.funnel?.candidate?.focus, "盐税账本");

  // 5b) Swipe reroll & rollback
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

// ============================================================================
// D-7: P1 收尾 — 续演、事实归属与玩家投入三层分离（全链校验→结算→@D0）
// ============================================================================
test("D-7 (P1 End-to-End @D0 Attribution): separates continuation, matter-level progress attribution, stale-summary cleanup, and multi-spark anti-hijack", () => {
  // --- 7a) Same person, two matters (L0-10 "密谈开价"): wound bleeding vs ambiguous opening vs matter-anchored progress ---
  const runL010Variant = (factLine: string, factInvolved?: string[]) => {
    let st = createDefaultState("d7_l010");
    st.macro.initialized = true;
    st.macro.lastBrainFloor = 8;
    st.macro.sparks = [
      {
        id: "SP_TALK",
        sourceType: "thread",
        sourceId: "密谈开价",
        focusTag: "密谈开价",
        urgency: "ready",
        onstage_spark: "玄骨突然传音开价，试探是否联手夺取虚天鼎。",
        trigger_hint: "经过冰阶时",
        characterStance: "玄骨语带老谋深算试探",
        status: "available",
        shownCount: 0,
        createdFloor: 8,
      },
    ];
    st.macro.funnel = {
      mode: "candidate",
      candidate: {
        focus: "密谈开价",
        entities: ["玄骨"],
        originFloor: 10,
        lastActiveFloor: 10,
        engagedTurns: 1,
        evidenceExcerpts: ["F10: 留意玄骨异动"],
        sourceSparkIds: ["SP_TALK"],
        hasStructuredHook: true,
      },
      converged: null,
      directed: null,
      recentClosedFocuses: [],
    };
    st.micro.nextD0Action = "pick";
    st.micro.nextD0PickIds = ["SP_TALK"];

    const d0First = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
    st = incrementShownSparks(st, d0First.selectedSparkIds, 11);

    const validated = validateAndSanitizeSyncResult(
      {
        fact_line: factLine,
        ...(factInvolved ? { fact_involved: factInvolved } : {}),
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        consumed_spark_ids: [],
        in_progress_spark_ids: ["SP_TALK"],
        expired_spark_ids: [],
        intensity: "friction",
        next_stage_mode: "play_picks",
        d0_pick_ids: ["SP_TALK"],
        player_stance: "observing",
      },
      { knownSparkIds: ["SP_TALK"] }
    );
    assert.equal(validated.ok, true);
    st = applySyncResult(st, validated.value!, 11).state;
    const d0Next = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
    return { st, d0Next };
  };

  // Negative: same person ("玄骨"), completely different matter (old wound bleeding)
  for (const involved of [undefined, ["玄骨"]]) {
    const wound = runL010Variant("玄骨腿上旧伤又渗血了。", involved);
    assert.ok(
      wound.st.micro.recentFacts.some((f) => f.fact.includes("旧伤又渗血")),
      "Fact ledger MUST still faithfully record the bleeding wound"
    );
    assert.equal(wound.st.macro.sparks[0].inProgress, true, "Negotiation card remains inProgress for continuation");
    assert.equal(
      wound.st.macro.sparks[0].inProgressSummary,
      undefined,
      "Old wound bleeding MUST NOT be attributed into negotiation inProgressSummary merely by shared character name"
    );
    assert.equal(wound.st.macro.funnel?.mode, "candidate");
    assert.equal(wound.st.macro.funnel?.candidate?.engagedTurns, 1);
    assert.ok(!wound.d0Next.d0Text.includes("旧伤又渗血"), "@D0 MUST NOT label wound bleeding as negotiation progress");
    assert.ok(!wound.d0Next.d0Text.includes("试探是否联手夺取虚天鼎"), "@D0 MUST still suppress stale opening");
    assert.ok(wound.d0Next.d0Text.includes("进行中承接"), "@D0 MUST preserve neutral continuation capability");
  }

  // Honest degradation: original L0-10 fact shares ONLY character name "玄骨" with SP_TALK (protocol lacks matter link)
  const ambigTalk = runL010Variant("玄骨刚抛出合作话头，玩家暂未表态仅静观其变。");
  assert.ok(ambigTalk.st.micro.recentFacts.some((f) => f.fact.includes("抛出合作话头")));
  assert.equal(ambigTalk.st.macro.sparks[0].inProgress, true);
  assert.equal(
    ambigTalk.st.macro.sparks[0].inProgressSummary,
    undefined,
    "Without matter-level evidence linking fact_line to SP_TALK, summary degrades conservatively instead of relying on person name"
  );
  assert.ok(!ambigTalk.d0Next.d0Text.includes("试探是否联手夺取虚天鼎"), "Degraded continuation MUST NOT replay opening");
  assert.ok(
    ambigTalk.d0Next.d0Text.includes("沿前文已起手的「密谈开价」互动继续顺势推进一步或自然收尾"),
    "Degraded continuation reuses existing neutral continuation branch"
  );
  assert.equal(ambigTalk.st.macro.funnel?.mode, "candidate");
  assert.equal(ambigTalk.st.macro.funnel?.candidate?.engagedTurns, 1);

  // Positive: clear matter-level evidence (explicit structured label OR >=2 disjoint matter spans) DOES pass progress into @D0
  const posByMatter = runL010Variant("玄骨传音开价提出联手夺取虚天鼎的初步条件，玩家暂未表态仅静观其变。", ["玄骨"]);
  assert.equal(
    posByMatter.st.macro.sparks[0].inProgressSummary,
    "玄骨传音开价提出联手夺取虚天鼎的初步条件，玩家暂未表态仅静观其变。"
  );
  assert.ok(posByMatter.d0Next.d0Text.includes("最新公开进展：玄骨传音开价提出联手夺取虚天鼎的初步条件"));
  assert.ok(!posByMatter.d0Next.d0Text.includes("试探是否联手夺取虚天鼎"));
  assert.equal(posByMatter.st.macro.funnel?.mode, "candidate", "Observing with valid progress still MUST NOT claim player agreed");

  const posByLabel = runL010Variant("玄骨围绕密谈开价亮出第一份条件，玩家暂未表态。", ["玄骨"]);
  assert.equal(posByLabel.st.macro.sparks[0].inProgressSummary, "玄骨围绕密谈开价亮出第一份条件，玩家暂未表态。");
  assert.ok(posByLabel.d0Next.d0Text.includes("最新公开进展：玄骨围绕密谈开价亮出第一份条件"));

  // --- 7b) Stale inProgressSummary across turns & legacy saves MUST NOT present old progress as this turn's new change ---
  const staleCheckTurn2 = validateAndSanitizeSyncResult(
    {
      fact_line: "玄骨腿上旧伤又渗血了。",
      fact_involved: ["玄骨"],
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      consumed_spark_ids: [],
      in_progress_spark_ids: ["SP_TALK"],
      expired_spark_ids: [],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_TALK"],
      player_stance: "observing",
    },
    { knownSparkIds: ["SP_TALK"] }
  );
  assert.equal(staleCheckTurn2.ok, true);
  const stAfterStaleTurn = applySyncResult(posByMatter.st, staleCheckTurn2.value!, 12).state;
  assert.equal(
    stAfterStaleTurn.macro.sparks[0].inProgressSummary,
    undefined,
    "Prior floor's inProgressSummary MUST be cleared when newer floor has no verified attributable fact for this spark"
  );
  const d0AfterStaleTurn = compileAdvisoryCompass(stAfterStaleTurn, { d0PressureMode: "auto" });
  assert.ok(
    !d0AfterStaleTurn.d0Text.includes("最新公开进展"),
    "@D0 MUST NOT present previous floor's progress as current turn's latest public progress"
  );
  assert.ok(d0AfterStaleTurn.d0Text.includes("进行中承接"));

  // Legacy-save staleness guard directly inside compileAdvisoryCompass
  const legacyStale = JSON.parse(JSON.stringify(posByMatter.st)) as NdeV5State;
  legacyStale.micro.lastSyncedFloor = 14;
  legacyStale.macro.sparks[0].inProgressFloor = 11;
  const d0LegacyStale = compileAdvisoryCompass(legacyStale, { d0PressureMode: "auto" });
  assert.ok(
    !d0LegacyStale.d0Text.includes("最新公开进展"),
    "firewall.ts MUST ignore stale inProgressSummary from an older floor even on legacy saves"
  );
  assert.ok(d0LegacyStale.d0Text.includes("沿前文已起手的「密谈开价」互动"));

  // --- 7c) Same sentence-head, two matters (门房收房租 vs 海面升起大雾) across ALL variants ---
  const fogVariants = [
    {
      label: "A1 此时+此时",
      sparkText: "此时门房来收下个月的房租。",
      stanceText: "此时只想把账结清。",
      factLine: "此时海面升起了大雾。",
    },
    {
      label: "A2 此时+这会儿",
      sparkText: "此时门房来收下个月的房租。",
      stanceText: "此时只想把账结清。",
      factLine: "这会儿海面升起了大雾。",
    },
    {
      label: "A3 此时+无句头",
      sparkText: "此时门房来收下个月的房租。",
      stanceText: "此时只想把账结清。",
      factLine: "海面升起了大雾。",
    },
    {
      label: "B 这时候+门房姿态",
      sparkText: "这时候门房来收下个月的房租。",
      stanceText: "门房只想把账结清。",
      factLine: "这时候海面升起了大雾。",
    },
    {
      label: "B2 就在这时候(长句头)",
      sparkText: "就在这时候门房来收下个月的房租。",
      stanceText: "门房只想把账结清。",
      factLine: "就在这时候海面升起了大雾。",
    },
  ];
  for (const fv of fogVariants) {
    let st = createDefaultState(`d7_fog_${fv.label}`);
    st.macro.initialized = true;
    st.macro.lastBrainFloor = 8;
    st.macro.sparks = [
      {
        id: "SP_RENT",
        sourceType: "thread",
        sourceId: "",
        urgency: "ready",
        onstage_spark: fv.sparkText,
        trigger_hint: "门前",
        characterStance: fv.stanceText,
        status: "available",
        shownCount: 1,
        createdFloor: 8,
      },
      {
        id: "SP_CAPTAIN",
        sourceType: "thread",
        sourceId: "",
        urgency: "casual",
        onstage_spark: "邻桌的船长在谈出海时刻。",
        trigger_hint: "桌边",
        characterStance: "船长神色匆忙",
        status: "available",
        shownCount: 0,
        createdFloor: 8,
      },
    ];
    const v = validateAndSanitizeSyncResult(
      {
        fact_line: fv.factLine,
        fact_involved: [],
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        consumed_spark_ids: [],
        in_progress_spark_ids: ["SP_RENT"],
        expired_spark_ids: [],
        intensity: "calm",
        next_stage_mode: "play_picks",
        d0_pick_ids: ["SP_RENT"],
      },
      { knownSparkIds: ["SP_RENT", "SP_CAPTAIN"] }
    );
    assert.equal(v.ok, true);
    st = applySyncResult(st, v.value!, 11).state;
    assert.ok(
      st.micro.recentFacts.some((f) => f.fact === fv.factLine),
      `${fv.label}: fog fact MUST be logged into recentFacts`
    );
    const spRent = st.macro.sparks.find((s) => s.id === "SP_RENT")!;
    assert.equal(spRent.inProgress, true, `${fv.label}: SP_RENT remains inProgress`);
    assert.equal(
      spRent.inProgressSummary,
      undefined,
      `${fv.label}: sea fog MUST NOT be written as rent-collection progress`
    );
    const d0 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
    assert.ok(!d0.d0Text.includes("大雾"), `${fv.label}: @D0 MUST NOT attach fog to rent spark`);
    assert.ok(!d0.d0Text.includes("下个月的房租"), `${fv.label}: @D0 MUST still suppress stale opening`);
    assert.ok(d0.d0Text.includes("进行中承接"), `${fv.label}: @D0 keeps neutral continuation`);
  }

  // Positive case on SP_RENT: genuine matter-anchored rent progress DOES flow into @D0
  {
    let st = createDefaultState("d7_rent_positive");
    st.macro.initialized = true;
    st.macro.lastBrainFloor = 8;
    st.macro.sparks = [
      {
        id: "SP_RENT",
        sourceType: "thread",
        sourceId: "",
        urgency: "ready",
        onstage_spark: "这时候门房来收下个月的房租。",
        trigger_hint: "门前",
        characterStance: "门房只想把账结清。",
        status: "available",
        shownCount: 1,
        createdFloor: 8,
      },
      {
        id: "SP_CAPTAIN",
        sourceType: "thread",
        sourceId: "",
        urgency: "casual",
        onstage_spark: "邻桌的船长在谈出海时刻。",
        trigger_hint: "桌边",
        characterStance: "船长神色匆忙",
        status: "available",
        shownCount: 0,
        createdFloor: 8,
      },
    ];
    const v = validateAndSanitizeSyncResult(
      {
        fact_line: "门房报出下个月房租数额催着结清，玩家暂未答复。",
        fact_involved: ["门房"],
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        consumed_spark_ids: [],
        in_progress_spark_ids: ["SP_RENT"],
        expired_spark_ids: [],
        intensity: "calm",
        next_stage_mode: "play_picks",
        d0_pick_ids: ["SP_RENT"],
      },
      { knownSparkIds: ["SP_RENT", "SP_CAPTAIN"] }
    );
    assert.equal(v.ok, true);
    st = applySyncResult(st, v.value!, 11).state;
    const spRent = st.macro.sparks.find((s) => s.id === "SP_RENT")!;
    assert.equal(spRent.inProgressSummary, "门房报出下个月房租数额催着结清，玩家暂未答复。");
    const d0 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
    assert.ok(d0.d0Text.includes("最新公开进展：门房报出下个月房租数额催着结清"));
  }

  // --- 7d) Multi-spark anti-hijack: non-relevant candidate MUST NEVER win via d0_pick_ids bonus or array order ---
  for (const order of ["AB", "BA"] as const) {
    let st = createDefaultState(`d7_no_pick_hijack_${order}`);
    st.macro.initialized = true;
    st.macro.lastBrainFloor = 8;
    const spRent = {
      id: "SP_RENT",
      sourceType: "thread" as const,
      sourceId: "收房租",
      urgency: "ready" as const,
      onstage_spark: "这时候门房来收下个月的房租。",
      trigger_hint: "门前",
      characterStance: "门房只想把账结清。",
      status: "available" as const,
      shownCount: 1,
      createdFloor: 8,
    };
    const spCaptain = {
      id: "SP_CAPTAIN",
      sourceType: "thread" as const,
      sourceId: "出海时刻",
      urgency: "ready" as const,
      onstage_spark: "邻桌的船长在谈出海时刻。",
      trigger_hint: "桌边",
      characterStance: "船长神色匆忙",
      status: "available" as const,
      shownCount: 1,
      createdFloor: 8,
    };
    st.macro.sparks = order === "AB" ? [spRent, spCaptain] : [spCaptain, spRent];
    st = applySyncResult(
      st,
      {
        fact_line: "这时候海面升起了大雾。",
        fact_involved: [],
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        consumed_spark_ids: [],
        in_progress_spark_ids: ["SP_RENT", "SP_CAPTAIN"],
        expired_spark_ids: [],
        intensity: "calm",
        next_stage_mode: "play_picks",
        d0_pick_ids: ["SP_RENT"],
      },
      11
    ).state;
    assert.equal(
      st.macro.funnel?.mode,
      "spread",
      `order=${order}: d0_pick_ids MUST NOT let non-relevant SP_RENT win multi-spark attribution`
    );
    assert.equal(st.macro.sparks.find((s) => s.id === "SP_RENT")!.inProgressSummary, undefined);
    assert.equal(st.macro.sparks.find((s) => s.id === "SP_CAPTAIN")!.inProgressSummary, undefined);
  }
});

// ============================================================================
// B-1 ~ B-3: 玩家追的是新消息，别把功劳记给旧人（码头原组、无卡组、已有混合摘录、换载体追原事与最小缺口）
// ============================================================================
test("B-1 (Harbour Repro — Original & No-Card Groups, Pre-Existing Mixed Excerpt, Scene-Swapped Rewrite, Independent Wakeup): unrelated new event B in same floor MUST NOT grant old Candidate A a structured hook, borrow mixed excerpts, converge on A, or wake Brain", () => {
  const cfg = makeAutoWakeSettings(5);

  function buildHarbourBox(chatId: string) {
    const s = mergeBrainPayload(
      createDefaultState(chatId),
      {
        arc_wave: { volumeTitle: "归港", tidalPhase: "seeding" },
        sparks: [
          {
            onstage_spark: "船坞里老许把修好的罗盘交还，等人验货。",
            trigger_hint: "取件时",
            character_stance: "老许还赶着收工。",
          },
          {
            onstage_spark: "大副带人上楼核对夜航预算。",
            trigger_hint: "准备开会时",
            character_stance: "大副想谈清工钱。",
          },
          {
            onstage_spark: "厨师等人来吃夜宵。",
            trigger_hint: "饿了时",
            character_stance: "厨师盼大家早点休息。",
          },
        ],
      },
      8,
      true
    ).state;
    const [a, c, z] = s.macro.sparks.map((p) => p.id);
    return { s, a, c, z, knownSparkIds: [a, c, z] };
  }

  function settleHarbour(
    st: NdeV5State,
    floor: number,
    shownIds: string[],
    consumedIds: string[],
    pickIds: string[],
    knownSparkIds: string[],
    pkt: Record<string, unknown>
  ): NdeV5State {
    const raw: Record<string, unknown> = {
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["陆河", "阿岚"],
      consumed_spark_ids: consumedIds,
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      scene_shifted: false,
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pressure: "guided",
      d0_pick_ids: pickIds,
      ...pkt,
    };
    const v = validateAndSanitizeSyncResult(raw, { knownSparkIds });
    assert.equal(v.ok, true, `Sync validation failed at F${floor}: ${v.ok ? "" : v.reason}`);
    const afterShown = shownIds.length > 0 ? incrementShownSparks(st, shownIds, floor) : st;
    return applySyncResult(afterShown, v.value!, floor, 0, 5, {
      playerName: "陆河",
      d0PressureMode: "auto",
    }).state;
  }

  const radioEvent = "船队电台收到陌生呼号。";

  // --- 1a) Harbour Original Group (12-cell matrix: keepB x seed x stance) + comma-joined F10 fact check ---
  for (const sep of ["。", "，"] as const) {
    for (const keepB of [true, false]) {
      for (const seed of [true, false]) {
        for (const stance of ["investing", undefined, "uninvolved"] as const) {
          const tag = `orig(sep=${sep},keepB=${keepB},seed=${seed},stance=${String(stance)})`;
          const { s, a, c, z, knownSparkIds } = buildHarbourBox(`harbour_${tag}`);
          const f10Fact = `老许交还罗盘后告辞${sep}${keepB ? radioEvent : ""}`;
          const n = settleHarbour(s, 10, [a], [a], [c], knownSparkIds, {
            fact_line: f10Fact,
            improv_seed: seed ? radioEvent : "",
          });

          // Shown & consumed bookkeeping + facts & seeds preserved intact
          assert.equal(n.macro.sparks.find((p) => p.id === a)?.shownCount, 1, `${tag}: A shownCount`);
          assert.equal(n.macro.sparks.find((p) => p.id === a)?.status, "consumed", `${tag}: A consumed`);
          assert.ok(n.micro.recentFacts.some((f) => f.fact === f10Fact), `${tag}: F10 full world fact preserved`);
          assert.equal(n.micro.improvSeeds.length, seed ? 1 : 0, `${tag}: improvSeed preserved`);

          // Candidate A must NOT borrow unrelated radio seed as structured investment proof
          assert.equal(n.macro.funnel?.mode, "candidate", `${tag}: F10 enters local Candidate A`);
          assert.equal(
            n.macro.funnel?.candidate?.hasStructuredHook,
            false,
            `${tag}: unrelated improv_seed MUST NOT set hasStructuredHook=true on spark-seeded Candidate A`
          );

          // Actual @D0 selection check via compileAdvisoryCompass
          const cue = compileAdvisoryCompass(n, { latestUserInput: "我听听是谁。" });
          assert.deepEqual(cue.selectedSparkIds, [c], `${tag}: original group compiles Card C`);

          // F12: show & consume C while player listens to radio B
          const end = settleHarbour(n, 12, cue.selectedSparkIds, [c], [z], knownSparkIds, {
            fact_line: "陆河收听陌生呼号，随后大副领人去开会。",
            ...(stance !== undefined ? { player_stance: stance } : {}),
          });
          const wake = evaluateBrainWakeup(end, cfg, 12, false);

          assert.equal(end.macro.sparks.find((p) => p.id === c)?.status, "consumed", `${tag}: C consumed`);
          assert.notEqual(
            end.macro.funnel?.mode,
            "converged",
            `${tag}: listening to radio B MUST NOT converge onto departed Lao Xu (A); got converged=${end.macro.funnel?.converged?.focus}`
          );
          assert.equal(end.macro.funnel?.converged, null, `${tag}: converged must stay null`);
          assert.equal(
            wake.shouldWake,
            false,
            `${tag}: MUST NOT wake Brain via false convergence pierce; reason=${wake.reason}`
          );
          if (stance === "uninvolved") {
            assert.equal(end.macro.funnel?.mode, "spread", `${tag}: uninvolved returns to spread`);
          } else {
            // Pivoted from A to newly consumed C with unconfirmed hook (F12 player_stance targeted old A, NOT C!)
            assert.equal(end.macro.funnel?.mode, "candidate", `${tag}: old A replaced by fresh 1-turn Candidate C`);
            assert.ok(
              end.macro.funnel?.candidate?.focus.includes("核对夜航预算"),
              `${tag}: fresh Candidate must belong to C, not A; got ${end.macro.funnel?.candidate?.focus}`
            );
            assert.equal(
              end.macro.funnel?.candidate?.hasStructuredHook,
              false,
              `${tag}: old A's player_stance MUST NOT pre-confirm investment on pivoted spark C`
            );
          }
        }
      }
    }
  }

  // --- 1b) Harbour No-Card Group (production decelerate path: cue.selectedSparkIds === [], F12 consumed === []) ---
  for (const keepB of [true, false]) {
    for (const seed of [true, false]) {
      for (const stance of ["investing", undefined, "uninvolved"] as const) {
        const tag = `nocard(keepB=${keepB},seed=${seed},stance=${String(stance)})`;
        const { s, a, z, knownSparkIds } = buildHarbourBox(`harbour_${tag}`);
        const f10Fact = `老许交还罗盘后告辞。${keepB ? radioEvent : ""}`;
        const n = settleHarbour(s, 10, [a], [a], [], knownSparkIds, {
          next_stage_mode: "decelerate",
          decelerate_lens: "air_aftermath",
          d0_pressure: "subtle",
          d0_pick_ids: [],
          fact_line: f10Fact,
          improv_seed: seed ? radioEvent : "",
        });

        assert.equal(
          n.macro.funnel?.candidate?.hasStructuredHook,
          false,
          `${tag}: F10 Candidate A hasStructuredHook must stay false`
        );

        const cue = compileAdvisoryCompass(n, { latestUserInput: "我听听是谁。" });
        assert.deepEqual(cue.selectedSparkIds, [], `${tag}: no-card group must compile ZERO cards`);

        const end = settleHarbour(n, 12, [], [], [z], knownSparkIds, {
          fact_line: "陆河收听陌生呼号。",
          ...(stance !== undefined ? { player_stance: stance } : {}),
        });
        const wake = evaluateBrainWakeup(end, cfg, 12, false);

        assert.equal(end.macro.funnel?.mode, "spread", `${tag}: old Candidate A dissolves cleanly to spread`);
        assert.equal(end.macro.funnel?.converged, null, `${tag}: converged must stay null`);
        assert.equal(
          wake.shouldWake,
          false,
          `${tag}: no-card group MUST NOT wake Brain; reason=${wake.reason}`
        );
      }
    }
  }

  // --- 1c) Pre-existing save loaded WITH already-mixed evidenceExcerpts (must NOT rewrite old history) ---
  for (const legacyHook of [false, true]) {
    for (const hasLegacySeed of [true, false]) {
      for (const sep of ["。", "，"] as const) {
        for (const stance of ["investing", undefined] as const) {
          const tag = `legacy(hook=${legacyHook},seed=${hasLegacySeed},sep=${sep},stance=${String(stance)})`;
          const { s, a, z, knownSparkIds } = buildHarbourBox(`harbour_${tag}`);
          const loaded = JSON.parse(JSON.stringify(s)) as NdeV5State;
          const spA = loaded.macro.sparks.find((p) => p.id === a)!;
          spA.status = "consumed";
          spA.shownCount = 1;
          loaded.micro.lastSyncedFloor = 10;
          loaded.micro.lastTurnCountedFloor = 10;
          loaded.micro.turnsSinceBrain = 1;
          const mixedExcerpt = `F10: 老许交还罗盘后告辞${sep}${radioEvent}`;
          loaded.micro.recentFacts = [{ floor: 10, fact: mixedExcerpt.replace(/^F10:\s*/, "") }];
          loaded.micro.improvSeeds = hasLegacySeed ? [{ floor: 10, detail: radioEvent }] : [];
          loaded.macro.funnel = {
            mode: "candidate",
            candidate: {
              focus: "船坞里老许把修好的罗盘交还，等人验货",
              entities: ["陆河", "阿岚"],
              originFloor: 10,
              lastActiveFloor: 10,
              engagedTurns: 1,
              evidenceExcerpts: [mixedExcerpt],
              sourceSparkIds: [a],
              hasStructuredHook: legacyHook,
            },
            converged: null,
            directed: null,
            recentClosedFocuses: [],
          };

          const end = settleHarbour(loaded, 12, [], [], [z], knownSparkIds, {
            fact_line: "陆河收听陌生呼号。",
            ...(stance !== undefined ? { player_stance: stance } : {}),
          });
          const wake = evaluateBrainWakeup(end, cfg, 12, false);

          // Old loaded state history untouched
          assert.equal(loaded.macro.funnel.candidate?.evidenceExcerpts[0], mixedExcerpt, `${tag}: input history untouched`);
          assert.notEqual(
            end.macro.funnel?.mode,
            "converged",
            `${tag}: pre-existing mixed excerpt MUST NOT promote A on unrelated radio turn`
          );
          assert.equal(end.macro.funnel?.converged, null);
          assert.equal(wake.shouldWake, false, `${tag}: MUST NOT wake Brain; reason=${wake.reason}`);
        }
      }
    }
  }

  // --- 1d) Scene-swapped rewrite (完全不同题材：药铺掌柜交药告辞 + 门外驿卒送来加急密信) ---
  {
    const st = mergeBrainPayload(
      createDefaultState("scene_swapped_apothecary"),
      {
        arc_wave: { volumeTitle: "雨夜回春堂", tidalPhase: "seeding" },
        sparks: [
          {
            onstage_spark: "药铺掌柜把抓好的安神散递上柜台，催人清点药包。",
            trigger_hint: "抓药时",
            character_stance: "掌柜赶着关铺回后院。",
          },
          {
            onstage_spark: "账房先生抱来季度药材单催着核账。",
            trigger_hint: "算账时",
            character_stance: "账房急着对清欠款。",
          },
          {
            onstage_spark: "学徒端来热姜茶招呼歇脚。",
            trigger_hint: "歇息时",
            character_stance: "学徒盼大家早些散去。",
          },
        ],
      },
      8,
      true
    ).state;
    const [spMed, spAcct, spTea] = st.macro.sparks.map((p) => p.id);
    const known = [spMed, spAcct, spTea];
    const letterEvent = "门外驿卒塞进一封加急密信。";

    for (const noCard of [false, true]) {
      for (const stance of ["investing", undefined] as const) {
        const afterF10 = settleHarbour(st, 10, [spMed], [spMed], noCard ? [] : [spAcct], known, {
          ...(noCard
            ? { next_stage_mode: "decelerate", decelerate_lens: "air_aftermath", d0_pressure: "subtle" }
            : {}),
          fact_involved: ["顾青", "阿宁"],
          fact_line: `药铺掌柜交出安神散后回后院歇息。${letterEvent}`,
          improv_seed: letterEvent,
        });
        assert.equal(afterF10.macro.funnel?.candidate?.hasStructuredHook, false);
        const cue = compileAdvisoryCompass(afterF10, { latestUserInput: "我拆开密信看看。" });
        assert.deepEqual(cue.selectedSparkIds, noCard ? [] : [spAcct]);

        const afterF12 = settleHarbour(
          afterF10,
          12,
          cue.selectedSparkIds,
          noCard ? [] : [spAcct],
          [spTea],
          known,
          {
            fact_involved: ["顾青", "阿宁"],
            fact_line: noCard
              ? "顾青拆开加急密信细看落款。"
              : "顾青拆开加急密信，随后账房先生拉人去核账。",
            ...(stance !== undefined ? { player_stance: stance } : {}),
          }
        );
        const wake = evaluateBrainWakeup(afterF12, cfg, 12, false);
        assert.notEqual(afterF12.macro.funnel?.mode, "converged", `scene-swap(noCard=${noCard},stance=${String(stance)}) must NOT converge on apothecary`);
        assert.equal(wake.shouldWake, false);
      }
    }
  }

  // --- 1e) Independent wakeup reasons (clock ready + replan_urgent / cooldown elapsed) STILL fire cleanly ---
  {
    const { s, a, c, z, knownSparkIds } = buildHarbourBox("harbour_independent_clock_wake");
    s.macro.clocks = [
      {
        id: "CLK_TIDE",
        title: "退潮封港倒计时",
        progress: 2,
        maxSteps: 3,
        onstage_sign: "港务灯塔拉响封港长笛。",
        trigger_hint: "潮位逼近警戒线时",
        secret_consequence: "港湾航道关闭，船只无法离泊",
        status: "ticking",
        clockKind: "event_pressure",
      },
    ];
    const n = settleHarbour(s, 10, [a], [a], [c], knownSparkIds, {
      fact_line: `老许交还罗盘后告辞。${radioEvent}`,
      improv_seed: radioEvent,
    });
    const endClock = settleHarbour(n, 12, [c], [c], [z], knownSparkIds, {
      fact_line: "陆河收听陌生呼号，同时港务灯塔拉响封港长笛。",
      clock_ticks: [{ id: "CLK_TIDE", delta: 1, reason: "潮位到达警戒线，封港钟满格" }],
      next_stage_mode: "replan_urgent",
      brief_for_brain: "退潮封港倒计时已满格，需重编出港应对",
      player_stance: "investing",
    });
    const wakeClock = evaluateBrainWakeup(endClock, cfg, 12, false);
    assert.equal(endClock.macro.clocks[0].status, "ready", "Clock still advances to ready");
    assert.notEqual(endClock.macro.funnel?.mode, "converged", "Must NOT falsely converge onto departed Lao Xu");
    assert.equal(wakeClock.shouldWake, true, "Independent urgent clock replan MUST still wake Brain");
    assert.ok(!wakeClock.reason.includes("自然收束"), `Wake reason must be independent, not false convergence: ${wakeClock.reason}`);
  }
});

test("B-2 (Positive Carrier-Switch Continuation & Behavioral Contrasts): switching person/carrier to pursue the original compass matter DOES converge cleanly and feeds Brain Tick, while refusal, case-closure, NPC unilateral action, and normal pivot all behave accurately", () => {
  const cfg = makeAutoWakeSettings(5);

  function buildHarbourState(chatId: string, focusTagA?: string) {
    const s = mergeBrainPayload(
      createDefaultState(chatId),
      {
        arc_wave: { volumeTitle: "归港", tidalPhase: "seeding" },
        sparks: [
          {
            onstage_spark: "船坞里老许把修好的罗盘交还，等人验货。",
            trigger_hint: "取件时",
            character_stance: "老许还赶着收工。",
            ...(focusTagA ? { focus_tag: focusTagA } : {}),
          },
          {
            onstage_spark: "大副带人上楼核对夜航预算。",
            trigger_hint: "准备开会时",
            character_stance: "大副想谈清工钱。",
          },
          {
            onstage_spark: "厨师等人来吃夜宵。",
            trigger_hint: "饿了时",
            character_stance: "厨师盼大家早点休息。",
          },
        ],
      },
      8,
      true
    ).state;
    const [a, c, z] = s.macro.sparks.map((p) => p.id);
    return { s, a, c, z, known: [a, c, z] };
  }

  // --- 2a) Positive carrier-switch: Lao Xu already departed; radio asks who tampered with the compass; player asks shipowner to investigate ---
  const positiveVariants = [
    {
      label: "flipped-order-disjoint-spans-no-laoxu",
      f12Fact: "陆河听出无线电在追查交还的罗盘究竟被谁拆开过，主动托船主查清底细。",
      f12Improv: "无线电追查交还罗盘曾被拆开的旧事，船主答应暗中核对工坊台账",
    },
    {
      label: "contiguous-matter-phrase-with-shipowner",
      f12Fact: "陆河听出呼号打听的是那块修好的罗盘，主动找船主核对罗盘被谁动过。",
      f12Improv: "船主指出修好的罗盘底盖螺丝曾被换过",
    },
  ];

  for (const pv of positiveVariants) {
    const { s, a, z, known } = buildHarbourState(`harbour_pos_${pv.label}`);
    // F10: Lao Xu hands back compass & departs; mixed fact with radio callsign; no-card decelerate
    const v10 = validateAndSanitizeSyncResult(
      {
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: ["陆河", "阿岚"],
        consumed_spark_ids: [a],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        scene_shifted: false,
        intensity: "calm",
        next_stage_mode: "decelerate",
        decelerate_lens: "air_aftermath",
        d0_pressure: "subtle",
        d0_pick_ids: [],
        fact_line: "老许交还罗盘后告辞。船队电台收到陌生呼号。",
        improv_seed: "船队电台收到陌生呼号。",
      },
      { knownSparkIds: known }
    );
    assert.equal(v10.ok, true);
    const after10 = applySyncResult(incrementShownSparks(s, [a], 10), v10.value!, 10, 0, 5, {
      playerName: "陆河",
      d0PressureMode: "auto",
    }).state;
    assert.equal(after10.macro.funnel?.mode, "candidate");
    assert.equal(after10.macro.funnel?.candidate?.hasStructuredHook, false);

    // F12: player switches person (船主) & carrier (无线电) to investigate the SAME compass matter (NO hand-filled Converged!)
    const v12 = validateAndSanitizeSyncResult(
      {
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: ["陆河", "船主"],
        consumed_spark_ids: [],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        scene_shifted: false,
        intensity: "friction",
        next_stage_mode: "play_picks",
        d0_pressure: "subtle",
        d0_pick_ids: [z],
        fact_line: pv.f12Fact,
        improv_seed: pv.f12Improv,
        player_stance: "investing",
      },
      { knownSparkIds: known }
    );
    assert.equal(v12.ok, true);
    const after12 = applySyncResult(after10, v12.value!, 12, 0, 5, {
      playerName: "陆河",
      d0PressureMode: "auto",
    }).state;

    assert.equal(
      after12.macro.funnel?.mode,
      "converged",
      `${pv.label}: pursuing the same compass matter via shipowner & radio MUST converge cleanly`
    );
    assert.ok(
      after12.macro.funnel?.converged?.focus.includes("罗盘"),
      `${pv.label}: converged focus must preserve original compass matter`
    );
    assert.equal(after12.micro.pendingConvergePierce, true);

    const wake = evaluateBrainWakeup(after12, cfg, 12, false);
    assert.equal(wake.shouldWake, true, `${pv.label}: genuine convergence MUST wake Brain`);
    assert.ok(wake.reason.includes("自然收束"), `${pv.label}: wake reason must report natural convergence`);

    // Check downstream Brain replan prompt receives converged focus, A09 lens, and concrete L0 evidence
    const ctx12 = makeCtx(
      12,
      "先别散，我拿着电台刚说的线索去找船主，查清楚老许交还的那块罗盘到底被谁动过。",
      "船主接过罗盘翻看底盖，神色一沉，说这批黄铜螺钉只有外港修船厂用过。",
      { charName: "船主", userName: "陆河", chatId: `harbour_pos_${pv.label}` }
    );
    const tickPrompt = buildBrainTickPrompt(ctx12, after12, wake.reason);
    assert.ok(tickPrompt.userPrompt.includes("自然收束焦点（大披萨纵深模式）"), `${pv.label}: Brain Tick receives converged handoff`);
    assert.ok(tickPrompt.userPrompt.includes("罗盘"), `${pv.label}: Brain Tick sees compass focus`);
    assert.ok(tickPrompt.userPrompt.includes("船主"), `${pv.label}: Brain Tick sees new carrier/person in L0/facts`);
    assert.ok(
      selectTailConditionalOperators(after12, 12).some((o) => o.id === "A09_CONVERGE_DEPTH"),
      `${pv.label}: A09_CONVERGE_DEPTH mounts for Brain replan`
    );
  }

  // --- 2b) Behavioral contrasts: explicit refusal, just-close-case, NPC unilateral action, and normal pivot ---
  {
    const { s, a, c, z, known } = buildHarbourState("harbour_contrasts");
    const v10 = validateAndSanitizeSyncResult(
      {
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: ["陆河", "老许"],
        consumed_spark_ids: [a],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        scene_shifted: false,
        intensity: "calm",
        next_stage_mode: "play_picks",
        d0_pick_ids: [c],
        fact_line: "老许交还修好的罗盘后告辞。",
      },
      { knownSparkIds: known }
    );
    const after10 = applySyncResult(incrementShownSparks(s, [a], 10), v10.value!, 10, 0, 5, {
      playerName: "陆河",
      d0PressureMode: "auto",
    }).state;

    // (i) Explicit refusal (withdrawing) -> spread, zero wake
    const vRefuse = validateAndSanitizeSyncResult(
      {
        fact_line: "陆河把修好的罗盘锁进抽屉，明确表示这桩旧事到此为止不再查了。",
        fact_involved: ["陆河"],
        consumed_spark_ids: [],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        scene_shifted: false,
        intensity: "calm",
        next_stage_mode: "play_picks",
        d0_pick_ids: [z],
        player_stance: "withdrawing",
      },
      { knownSparkIds: known }
    );
    const stRefuse = applySyncResult(after10, vRefuse.value!, 12, 0, 5, { playerName: "陆河" }).state;
    assert.equal(stRefuse.macro.funnel?.mode, "spread");
    assert.equal(evaluateBrainWakeup(stRefuse, cfg, 12, false).shouldWake, false);

    // (ii) Just closing the case (observing + decelerate) -> spread/unconverged, zero wake
    const vClose = validateAndSanitizeSyncResult(
      {
        fact_line: "陆河随手收起修好的罗盘签收单，没再多问，转身去歇息。",
        fact_involved: ["陆河"],
        consumed_spark_ids: [],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        scene_shifted: false,
        intensity: "calm",
        next_stage_mode: "decelerate",
        decelerate_lens: "air_aftermath",
        d0_pick_ids: [],
        player_stance: "observing",
      },
      { knownSparkIds: known }
    );
    const stClose = applySyncResult(after10, vClose.value!, 12, 0, 5, { playerName: "陆河" }).state;
    assert.notEqual(stClose.macro.funnel?.mode, "converged");
    assert.equal(evaluateBrainWakeup(stClose, cfg, 12, false).shouldWake, false);

    // (iii) NPC unilateral action (uninvolved) -> spread, zero wake
    const vNpcOnly = validateAndSanitizeSyncResult(
      {
        fact_line: "大副自己把修好的罗盘拎去甲板校准，陆河在一旁看书未理会。",
        fact_involved: ["陆河", "大副"],
        consumed_spark_ids: [],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        scene_shifted: false,
        intensity: "calm",
        next_stage_mode: "play_picks",
        d0_pick_ids: [z],
        player_stance: "uninvolved",
      },
      { knownSparkIds: known }
    );
    const stNpcOnly = applySyncResult(after10, vNpcOnly.value!, 12, 0, 5, { playerName: "陆河" }).state;
    assert.equal(stNpcOnly.macro.funnel?.mode, "spread");
    assert.equal(evaluateBrainWakeup(stNpcOnly, cfg, 12, false).shouldWake, false);

    // (iv) Normal pivot to a genuinely new direction via improv_seed -> starts fresh Candidate on new direction, zero premature wake
    const vPivot = validateAndSanitizeSyncResult(
      {
        fact_line: "陆河放下罗盘改去厨房帮厨师清点明天补给清单。",
        fact_involved: ["陆河", "厨师"],
        consumed_spark_ids: [z],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        scene_shifted: false,
        intensity: "calm",
        next_stage_mode: "play_picks",
        d0_pick_ids: [c],
      },
      { knownSparkIds: known }
    );
    const stPivot = applySyncResult(incrementShownSparks(after10, [z], 12), vPivot.value!, 12, 0, 5, {
      playerName: "陆河",
    }).state;
    assert.equal(stPivot.macro.funnel?.mode, "candidate");
    assert.ok(stPivot.macro.funnel?.candidate?.focus.includes("夜宵"), "Pivot cleanly moves Candidate to new spark Z");
    assert.equal(stPivot.macro.funnel?.candidate?.hasStructuredHook, false);
    assert.equal(evaluateBrainWakeup(stPivot, cfg, 12, false).shouldWake, false);
  }
});

test("B-3 (Minimal Structural Gap & Foreign Seed Excerpt Guard): documents single 2-char untagged span boundary honestly without wordlists, and blocks foreign improv_seed borrowing even on confirmed F10 turns", () => {
  const cfg = makeAutoWakeSettings(5);

  // 3a) Foreign improv_seed exclusion even when F10 had confirmed player_stance='investing' AND F12 mentions Lao Xu
  {
    const s = mergeBrainPayload(
      createDefaultState("b3_foreign_seed_confirmed_f10"),
      {
        arc_wave: { volumeTitle: "归港", tidalPhase: "seeding" },
        sparks: [
          {
            onstage_spark: "船坞里老许把修好的罗盘交还，等人验货。",
            trigger_hint: "取件时",
            character_stance: "老许还赶着收工。",
          },
          {
            onstage_spark: "厨师等人来吃夜宵。",
            trigger_hint: "饿了时",
            character_stance: "厨师盼大家早点休息。",
          },
        ],
      },
      8,
      true
    ).state;
    const [a, z] = s.macro.sparks.map((p) => p.id);
    const known = [a, z];
    const foreignSeed = "船队电台收到陌生呼号。";

    // F10: player genuinely invested in A (hasStructuredHook=true), yet an unrelated radio event B also occurred in the same turn
    const v10 = validateAndSanitizeSyncResult(
      {
        fact_line: `陆河当场核对老许交还的罗盘后老许告辞。${foreignSeed}`,
        fact_involved: ["陆河", "老许"],
        consumed_spark_ids: [a],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        improv_seed: foreignSeed,
        intensity: "calm",
        next_stage_mode: "play_picks",
        d0_pick_ids: [z],
        player_stance: "investing",
      },
      { knownSparkIds: known }
    );
    const after10 = applySyncResult(incrementShownSparks(s, [a], 10), v10.value!, 10, 0, 5, {
      playerName: "陆河",
    }).state;
    assert.equal(after10.macro.funnel?.candidate?.hasStructuredHook, true, "Explicit investing at F10 sets hasStructuredHook=true");

    // F12: player listens to the foreign radio event while casually noting Lao Xu already left (shares counterparty name '老许' + foreign '陌生呼号'!)
    const v12 = validateAndSanitizeSyncResult(
      {
        fact_line: "陆河听说老许早已回宿舍，自己转身去收听陌生呼号。",
        fact_involved: ["陆河", "老许"],
        consumed_spark_ids: [],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        intensity: "calm",
        next_stage_mode: "play_picks",
        d0_pick_ids: [z],
        player_stance: "investing",
      },
      { knownSparkIds: known }
    );
    const after12 = applySyncResult(after10, v12.value!, 12, 0, 5, { playerName: "陆河" }).state;
    assert.notEqual(
      after12.macro.funnel?.mode,
      "converged",
      "Foreign improv_seed ('陌生呼号') MUST NOT act as excerpt bridge for Candidate A even when F10 was confirmed investing and F12 mentions '老许'"
    );
    assert.equal(evaluateBrainWakeup(after12, cfg, 12, false).shouldWake, false);
  }

  // 3b) Minimal structural gap (honest pending vs structured focusTag):
  //     When Spark A is untagged and F12 shares ONLY ONE 2-char span ('罗盘', structurally isomorphic to '此时' without a noun dictionary),
  //     the engine refuses to guess via wordlist; supplying focus_tag='罗盘' resolves the gap deterministically.
  for (const withTag of [false, true]) {
    const s = mergeBrainPayload(
      createDefaultState(`b3_gap_tag_${withTag}`),
      {
        arc_wave: { volumeTitle: "归港", tidalPhase: "seeding" },
        sparks: [
          {
            onstage_spark: "船坞里老许把修好的罗盘交还，等人验货。",
            trigger_hint: "取件时",
            character_stance: "老许还赶着收工。",
            ...(withTag ? { focus_tag: "罗盘" } : {}),
          },
          {
            onstage_spark: "厨师等人来吃夜宵。",
            trigger_hint: "饿了时",
            character_stance: "厨师盼大家早点休息。",
          },
        ],
      },
      8,
      true
    ).state;
    const [a, z] = s.macro.sparks.map((p) => p.id);
    const known = [a, z];
    const v10 = validateAndSanitizeSyncResult(
      {
        fact_line: "老许交还罗盘后告辞。",
        fact_involved: ["陆河", "阿岚"],
        consumed_spark_ids: [a],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        intensity: "calm",
        next_stage_mode: "play_picks",
        d0_pick_ids: [z],
      },
      { knownSparkIds: known }
    );
    const after10 = applySyncResult(incrementShownSparks(s, [a], 10), v10.value!, 10, 0, 5, {
      playerName: "陆河",
    }).state;
    const v12 = validateAndSanitizeSyncResult(
      {
        fact_line: "陆河托船主暗中打听罗盘被谁动过。",
        fact_involved: ["陆河", "船主"],
        consumed_spark_ids: [],
        in_progress_spark_ids: [],
        expired_spark_ids: [],
        intensity: "friction",
        next_stage_mode: "play_picks",
        d0_pick_ids: [z],
        player_stance: "investing",
      },
      { knownSparkIds: known }
    );
    const after12 = applySyncResult(after10, v12.value!, 12, 0, 5, { playerName: "陆河" }).state;
    if (withTag) {
      assert.equal(after12.macro.funnel?.mode, "converged", "With structured focus_tag='罗盘', single 2-char object continuation converges cleanly");
    } else {
      assert.notEqual(
        after12.macro.funnel?.mode,
        "converged",
        "Without focus_tag or >=2 disjoint spans / >=3-char span, single 2-char overlap stays honestly pending rather than using a noun wordlist"
      );
    }
  }
});


