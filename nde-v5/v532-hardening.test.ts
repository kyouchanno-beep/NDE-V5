import test from "node:test";
import assert from "node:assert/strict";
import {
  applySyncResult,
  createDefaultApiSettings,
  createDefaultState,
  mergeBrainPayload,
} from "./state";
import { compileAdvisoryCompass } from "./firewall";
import { detectChatXmlTags, extractGameProse, isPureApiErrorPlaceholder } from "./harvester";
import { NdeV5Orchestrator } from "./orchestrator";
import { buildSyncPrompt } from "./prompts";

test("P1-1: Real Chinese [API 错误] templates are blocked on MESSAGE_RECEIVED while status JSON is NOT falsely blocked", async () => {
  // Real sanitized user diagnostic samples
  const realTlsErr = [
    "[API 错误]",
    "安全连接失败：证书校验、系统时间、代理拦截或网络环境可能异常。",
    "",
    "请检查网络连接、VPN、代理或自定义接口地址，然后重试。",
    "",
    "请求地址: https://proxy.example.invalid/v1/chat/completions",
  ].join("\n");
  const realTimeoutErr = [
    "【API 错误】",
    "连接超时：上游服务器长时间未返回响应，请检查网络代理或稍后重试。",
    "请求地址: https://api.example.invalid/v1/messages",
  ].join("\n");
  const realStreamAbortErr = [
    "[API 错误]",
    "响应读取中断：网络连接可能不稳定，或目标服务提前断开了连接。",
    "",
    "请检查网络连接、VPN、代理或自定义接口地址，然后重试。",
    "",
    "请求地址: https://proxy.example.invalid/v1/chat/completions",
  ].join("\n");

  assert.equal(isPureApiErrorPlaceholder(realTlsErr), true, "Real Chinese [API 错误] TLS sample MUST be detected");
  assert.equal(isPureApiErrorPlaceholder(realTimeoutErr), true, "Real Chinese 【API 错误】 timeout sample MUST be detected");
  assert.equal(
    isPureApiErrorPlaceholder(realStreamAbortErr, extractGameProse(realStreamAbortErr)),
    true,
    "Real Chinese [API 错误] 响应读取中断 (>28 CJK chars) MUST be detected without brittle char thresholds"
  );

  // Tightened JSON error check: plain status/character JSON MUST NOT be falsely flagged
  assert.equal(
    isPureApiErrorPlaceholder('{"status":"健康","name":"小明"}'),
    false,
    'Plain RPG status JSON {"status":"健康","name":"小明"} MUST NOT be flagged as API error'
  );
  assert.equal(
    isPureApiErrorPlaceholder('{"status":"ok","hp":100,"mood":"calm"}'),
    false,
    "Healthy JSON payload MUST NOT be flagged"
  );
  assert.equal(
    isPureApiErrorPlaceholder('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"quota"}}'),
    true,
    "Standard JSON error payload MUST still be flagged"
  );
  assert.equal(
    isPureApiErrorPlaceholder('{"code":502,"message":"Bad Gateway"}'),
    true,
    "HTTP 5xx JSON error payload MUST still be flagged"
  );

  // Full MESSAGE_RECEIVED simulation with real Chinese [API 错误] sample
  let llmCalls = 0;
  const chatLog: Array<{ mes: string; is_user?: boolean; is_system?: boolean; swipe_id?: number }> = [
    { mes: "序章：老茶馆雨声渐密。", is_user: false, swipe_id: 0 },
    { mes: "我落座点了一壶雨前龙井。", is_user: true, swipe_id: 0 },
    { mes: realTlsErr, is_user: false, swipe_id: 0 },
  ];
  const evMap = new Map<string, Array<(...args: unknown[]) => void>>();
  const chatMeta: Record<string, unknown> = {};
  const orch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    postReceivePollIntervalMs: 15,
    getSTContext: () => ({
      chatId: "real_cn_api_err_chat",
      name1: "玩家",
      name2: "沈知微",
      characterId: 0,
      characters: [{ name: "沈知微", avatar: "shen.png", description: "茶馆掌柜" }],
      chat: chatLog,
      chatMetadata: chatMeta,
      saveMetadataDebounced: () => {},
    }),
    injectPrompts: () => {},
    uninjectPrompts: () => {},
    eventOn: (ev, fn) => {
      const list = evMap.get(ev) || [];
      list.push(fn);
      evMap.set(ev, list);
    },
    eventOff: () => {},
    fetchImpl: async () => {
      llmCalls += 1;
      return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  orch.loadStateFromChat();
  orch.bindTavernEvents();
  orch.updateApiSettings({
    ...createDefaultApiSettings(),
    sync: {
      ...createDefaultApiSettings().sync,
      provider: "openai",
      proxyMode: "direct",
      baseUrl: "https://example.invalid/v1",
      apiKey: "sk-test",
      model: "gpt-test",
    },
    brain: {
      ...createDefaultApiSettings().brain,
      provider: "openai",
      proxyMode: "direct",
      baseUrl: "https://example.invalid/v1",
      apiKey: "sk-test",
      model: "gpt-test",
    },
  });
  orch.state.enabled = true;
  orch.state.macro.initialized = true;
  orch.state.macro.lastBrainFloor = 0;
  orch.state.micro.lastSyncedFloor = 0;

  for (const fn of evMap.get("message_received") || []) {
    fn();
  }
  await new Promise((r) => setTimeout(r, 40));
  await orch.runMicroSync(false);
  await orch.runBrain("brain_tick", false, "auto_check");

  assert.equal(llmCalls, 0, "Real Chinese [API 错误] TLS MUST trigger ZERO Sync/Brain LLM calls");
  assert.equal(orch.state.micro.lastSyncedFloor, 0, "Real Chinese [API 错误] TLS MUST NOT advance lastSyncedFloor");

  // Also test real 响应读取中断 sample end-to-end on MESSAGE_RECEIVED
  chatLog.push({ mes: "继续推进下一轮测试。", is_user: true, swipe_id: 0 });
  chatLog.push({ mes: realStreamAbortErr, is_user: false, swipe_id: 0 });
  for (const fn of evMap.get("message_received") || []) {
    fn();
  }
  await new Promise((r) => setTimeout(r, 40));
  await orch.runMicroSync(false);
  await orch.runBrain("brain_tick", false, "auto_check");
  assert.equal(llmCalls, 0, "Real Chinese [API 错误] 响应读取中断 MUST trigger ZERO Sync/Brain LLM calls");
  assert.equal(orch.state.micro.lastSyncedFloor, 0, "Real Chinese [API 错误] 响应读取中断 MUST NOT advance lastSyncedFloor");
  orch.destroy();
});

test("P1-2: Sentence-scaffold repetition does NOT falsely converge, while genuine shared topic object DOES converge", () => {
  const runPair = (turn1Fact: string, turn2Fact: string) => {
    let st = createDefaultState("p12_pair::1");
    st.macro.initialized = true;
    st.macro.lastBrainFloor = 4;
    st = applySyncResult(
      st,
      {
        consumed_spark_ids: [],
        intensity: "calm",
        fact_line: turn1Fact,
        fact_involved: ["沈知微"],
        next_stage_mode: "play_picks",
        d0_pick_ids: [],
      },
      6,
      0,
      5,
      { d0PressureMode: "auto" }
    ).state;
    st = applySyncResult(
      st,
      {
        consumed_spark_ids: [],
        intensity: "calm",
        fact_line: turn2Fact,
        fact_involved: ["沈知微"],
        next_stage_mode: "play_picks",
        d0_pick_ids: [],
      },
      8,
      0,
      5,
      { d0PressureMode: "auto" }
    ).state;
    return st;
  };

  // Case 1: Same "玩家向沈知微询问..." frame, unrelated topics -> MUST NOT converge
  const c1 = runPair("玩家向沈知微询问青铜徽记的来历", "玩家向沈知微询问晚饭去哪里吃");
  assert.notEqual(c1.macro.funnel?.mode, "converged", "Repeated '询问' frame must NOT converge");
  assert.ok(!c1.micro.pendingConvergePierce);

  // Case 2: Same "玩家向沈知微打听..." frame, unrelated topics -> MUST NOT converge
  const c2 = runPair("玩家向沈知微打听码头上的失踪案", "玩家向沈知微打听街角新开的小吃店");
  assert.notEqual(c2.macro.funnel?.mode, "converged", "Repeated '打听' frame must NOT converge");
  assert.ok(!c2.micro.pendingConvergePierce);

  // Case 3: Same "沈知微点了点头，..." gesture frame, unrelated topics -> MUST NOT converge
  const c3 = runPair("沈知微点了点头，给玩家看了青铜徽记", "沈知微点了点头，端来一碗鸡汤");
  assert.notEqual(c3.macro.funnel?.mode, "converged", "Repeated '点了点头' gesture frame must NOT converge");
  assert.ok(!c3.micro.pendingConvergePierce);

  const runPairWithOpts = (
    turn1Fact: string,
    turn2Fact: string,
    opts?: { turn1Improv?: string; turn2SceneShifted?: boolean; turn2StageMode?: "play_picks" | "decelerate" | "climax_blank" }
  ) => {
    let st = createDefaultState("p12_pair_opts::1");
    st.macro.initialized = true;
    st.macro.lastBrainFloor = 4;
    st = applySyncResult(
      st,
      {
        consumed_spark_ids: [],
        intensity: "calm",
        fact_line: turn1Fact,
        fact_involved: ["沈知微"],
        improv_seed: opts?.turn1Improv || "",
        next_stage_mode: "play_picks",
        d0_pick_ids: [],
      },
      6,
      0,
      5,
      { d0PressureMode: "auto" }
    ).state;
    st = applySyncResult(
      st,
      {
        consumed_spark_ids: [],
        intensity: "calm",
        fact_line: turn2Fact,
        fact_involved: ["沈知微"],
        scene_shifted: Boolean(opts?.turn2SceneShifted),
        next_stage_mode: opts?.turn2StageMode || "play_picks",
        d0_pick_ids: [],
      },
      8,
      0,
      5,
      { d0PressureMode: "auto" }
    ).state;
    return st;
  };

  // Case 4a: Genuine structured hook (improv_seed) + shared 4-char object "青铜徽记" -> MUST converge & pierce
  const c4Structured = runPairWithOpts(
    "玩家请沈知微鉴定青铜徽记",
    "玩家向沈知微追问青铜徽记的来历",
    { turn1Improv: "鉴定青铜徽记来历" }
  );
  assert.equal(c4Structured.macro.funnel?.mode, "converged", "Structured hook + 青铜徽记 continuation MUST converge");
  assert.equal(c4Structured.micro.pendingConvergePierce, true);

  // Case 4b: Pure free-text overlap without spark or improv_seed -> observes in Candidate, NEVER pierces cooldown unilaterally
  const c4FreeText = runPair("玩家请沈知微鉴定青铜徽记", "玩家向沈知微追问青铜徽记的来历");
  assert.equal(c4FreeText.macro.funnel?.mode, "candidate", "Pure free-text overlap stays in Candidate observation");
  assert.equal(c4FreeText.macro.funnel?.candidate?.engagedTurns, 2);
  assert.equal(c4FreeText.micro.pendingConvergePierce, false, "Pure free-text overlap MUST NOT pierce Brain cooldown");
});

test("P1-3: Brain 2-box cold abort retires obsolete focus depth cards from @D0 and blocks ungrounded F32 reactivation until player re-engages", () => {
  let st = createDefaultState("p13_cold_abort::1");
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 8;

  // Enter converged on "青铜徽记" via F14 Brain merge
  st = mergeBrainPayload(
    st,
    {
      backstage_vault: "后台底牌记录",
      vault_op: "keep",
      funnel_directive: { action: "converge", focus: "青铜徽记", reason: "继续查徽记" },
      sparks: [
        { onstage_spark: "翻查青铜徽记背后的工部刻字", trigger_hint: "继续追问", funnel_layer: "L1", focus_tag: "青铜徽记" },
        { onstage_spark: "老匠人学徒送来青铜徽记旧模", trigger_hint: "L1之后", funnel_layer: "L2", focus_tag: "青铜徽记", requires_spark_ids: ["L1"] },
        { onstage_spark: "街口茶摊传来一阵桂花糕香气", trigger_hint: "随意换气", is_safe_exit: true },
      ],
    },
    14,
    false
  ).state;
  assert.equal(st.macro.funnel?.mode, "converged");
  assert.equal(st.macro.funnel?.converged?.unengagedBoxes, 0);

  // F20: Player ignores arc -> Brain insists converge again -> unengagedBoxes becomes 1
  st = mergeBrainPayload(
    st,
    {
      backstage_vault: "后台底牌记录",
      vault_op: "keep",
      funnel_directive: { action: "converge", focus: "青铜徽记", reason: "再次坚持" },
      sparks: [
        { onstage_spark: "再探青铜徽记刻痕", trigger_hint: "追问", funnel_layer: "L1", focus_tag: "青铜徽记" },
      ],
    },
    20,
    false
  ).state;
  assert.equal(st.macro.funnel?.mode, "converged");
  assert.equal(st.macro.funnel?.converged?.unengagedBoxes, 1);

  // F26: 2nd unengaged box -> auto-abort to Spread! Old depth cards minted in F26 MUST be expired & excluded from @D0!
  st = mergeBrainPayload(
    st,
    {
      backstage_vault: "后台底牌记录",
      vault_op: "keep",
      funnel_directive: { action: "converge", focus: "青铜徽记", reason: "第三次坚持" },
      sparks: [
        { onstage_spark: "顺着青铜徽记深挖旧盐案", trigger_hint: "追问", funnel_layer: "L1", focus_tag: "青铜徽记" },
        { onstage_spark: "城南夜市的灯笼摊热闹开张", trigger_hint: "闲逛时" },
      ],
    },
    26,
    false
  ).state;
  assert.equal(st.macro.funnel?.mode, "spread", "F26 auto-aborts back to Spread");
  const f26Depth = st.macro.sparks.find((s) => s.funnelLayer === "L1");
  const f26Breadth = st.macro.sparks.find((s) => s.onstage_spark.includes("城南夜市"));
  assert.ok(
    !f26Depth || f26Depth.status === "expired",
    "Auto-aborted focus depth card MUST be retired or evicted immediately"
  );
  assert.equal(f26Breadth?.status, "available", "Unrelated breadth card MUST remain available");
  const d0F26 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
  if (f26Depth) {
    assert.ok(!d0F26.selectedSparkIds.includes(f26Depth.id), "Retired depth card MUST NOT enter @D0");
  }
  assert.ok(!d0F26.d0Text.includes("青铜徽记"), "Retired depth card text MUST NOT leak into @D0");

  // F32: Player still hasn't engaged "青铜徽记"; Brain stubbornly repeats converge -> MUST stay in Spread & expire stale depth card!
  st = mergeBrainPayload(
    st,
    {
      backstage_vault: "后台底牌记录",
      vault_op: "keep",
      funnel_directive: { action: "converge", focus: "青铜徽记", reason: "单方面强行重启" },
      sparks: [
        { onstage_spark: "强行重提青铜徽记来历", trigger_hint: "追问", funnel_layer: "L1", focus_tag: "青铜徽记" },
        { onstage_spark: "酒楼说书人开讲新段子", trigger_hint: "落座时" },
      ],
    },
    32,
    false
  ).state;
  assert.equal(
    st.macro.funnel?.mode,
    "spread",
    "Without post-exit player evidence, Brain MUST NOT self-reactivate freshly aborted focus"
  );
  const f32Depth = st.macro.sparks.find((s) => s.funnelLayer === "L1");
  assert.ok(
    !f32Depth || f32Depth.status === "expired",
    "Depth card from rejected self-reactivation MUST also expire or be evicted"
  );
  const d0F32 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
  if (f32Depth) {
    assert.ok(!d0F32.selectedSparkIds.includes(f32Depth.id), "Rejected depth card MUST NOT enter @D0");
  }
  assert.ok(!d0F32.d0Text.includes("青铜徽记"), "Rejected depth card text MUST NOT leak into @D0");

  // F33a: NPC unconfirmed rumor about old focus MUST NOT seed Candidate or unlock reactivation
  st = applySyncResult(
    st,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "极阴听说青铜徽记背后藏着旧盐库线索，消息未证实",
      fact_epistemic: "hypothesis",
      fact_certainty: "uncertain",
      fact_involved: ["极阴", "青铜徽记"],
      fact_holders: ["极阴"],
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    33,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.equal(st.macro.funnel?.mode, "spread", "Unconfirmed NPC rumor MUST NOT seed Candidate");
  st = mergeBrainPayload(
    st,
    {
      backstage_vault: "后台底牌记录",
      vault_op: "keep",
      funnel_directive: { action: "converge", focus: "青铜徽记", reason: "借NPC传闻强行重启" },
      sparks: [
        { onstage_spark: "顺着极阴传闻重提青铜徽记", trigger_hint: "追问", funnel_layer: "L1", focus_tag: "青铜徽记" },
      ],
    },
    34,
    false
  ).state;
  assert.equal(st.macro.funnel?.mode, "spread", "NPC rumor MUST NOT reactivate aborted focus");

  // F35: Player explicitly destroys/abandons item -> MUST NOT unlock reactivation (even if fact mentions focus)
  st = applySyncResult(
    st,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "玩家把青铜徽记扔进炉中，明确放弃继续调查",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["玩家"],
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    35,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  st = mergeBrainPayload(
    st,
    {
      backstage_vault: "后台底牌记录",
      vault_op: "keep",
      funnel_directive: { action: "converge", focus: "青铜徽记", reason: "误把销毁放弃当重提" },
      sparks: [
        { onstage_spark: "炉灰里仍留着青铜徽记残片", trigger_hint: "查验", funnel_layer: "L1", focus_tag: "青铜徽记" },
      ],
    },
    36,
    false
  ).state;
  assert.notEqual(st.macro.funnel?.mode, "converged", "1-turn item destruction/abandonment MUST NOT reactivate focus");

  // F37: Unrelated daily Candidate (chatting with family) MUST NOT bypass aborted-focus guard!
  st = applySyncResult(
    st,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "玩家回到老宅陪妹妹一起包饺子聊起家常琐事",
      fact_involved: ["玩家", "妹妹"],
      improv_seed: "陪妹妹包饺子聊家常",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    37,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.equal(st.macro.funnel?.mode, "candidate", "Unrelated daily interaction enters its own Candidate");
  st = mergeBrainPayload(
    st,
    {
      backstage_vault: "后台底牌记录",
      vault_op: "keep",
      funnel_directive: { action: "converge", focus: "青铜徽记", reason: "借无关Candidate绕过保护" },
      sparks: [
        { onstage_spark: "强行在餐桌上重提青铜徽记", trigger_hint: "闲聊时", funnel_layer: "L1", focus_tag: "青铜徽记" },
        { onstage_spark: "妹妹端来一盘刚出锅的热饺子", trigger_hint: "用餐时" },
      ],
    },
    38,
    false
  ).state;
  assert.equal(
    st.macro.funnel?.mode,
    "candidate",
    "Unrelated Candidate MUST NOT allow Brain to resurrect aborted old focus"
  );
  const f38Depth = st.macro.sparks.find((s) => s.funnelLayer === "L1");
  assert.ok(
    !f38Depth || f38Depth.status === "expired",
    "Stale depth card from rejected reactivation during unrelated Candidate MUST also be retired"
  );
  const d0F38 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
  assert.ok(!d0F38.d0Text.includes("青铜徽记"), "Rejected depth card MUST NOT leak into @D0 during unrelated Candidate");

  // F40: Player genuinely returns to "青铜徽记" on their own (structured hook) -> F42 Brain converge IS allowed again!
  st = applySyncResult(
    st,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "玩家重新拿出青铜徽记拓片仔细端详，决定去查明它的来历。",
      fact_involved: ["玩家"],
      improv_seed: "重查青铜徽记来历",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    40,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  st = mergeBrainPayload(
    st,
    {
      backstage_vault: "后台底牌记录",
      vault_op: "keep",
      funnel_directive: { action: "converge", focus: "青铜徽记", reason: "玩家主动重提" },
      sparks: [
        { onstage_spark: "顺着玩家重提的青铜徽记展开新线索", trigger_hint: "查验时", funnel_layer: "L1", focus_tag: "青铜徽记" },
      ],
    },
    42,
    false
  ).state;
  assert.equal(
    st.macro.funnel?.mode,
    "converged",
    "Genuine player re-engagement after exit MUST allow natural return without permanent ban"
  );
  assert.equal(
    st.macro.sparks.find((s) => s.funnelLayer === "L1")?.status,
    "available",
    "Re-engaged focus spark stays available"
  );
});

test("P2: Mixed-floor tag stats count ONLY live-leaked footprint and never inflate with outside-<game> blocks", () => {
  const hugeOutsidePayload = "这是一段位于正文容器外部的巨型选项面板历史数据。".repeat(320); // ~7,680 chars (~5,300 tok)
  const tinyLiveLeak = "走进屋内。"; // ~28 chars including tags (~19 tok)
  const chat = [
    {
      is_user: false,
      mes: `<game>她轻轻推开了那扇雕花木窗。</game>\n<selection>${hugeOutsidePayload}</selection>`,
    },
    {
      is_user: false,
      mes: `桌上的烛火摇曳了两下。\n<selection>${tinyLiveLeak}</selection>`,
    },
  ];
  const tags = detectChatXmlTags(chat);
  const sel = tags.find((t) => t.tag === "selection");
  assert.ok(sel, "<selection> should be detected");
  assert.equal(sel!.isBuiltinStripped, false, "Floor 2 had a real live leak so tag is still unstripped");
  assert.equal(sel!.count, 1, "Count should reflect only the 1 live-leaked occurrence");
  assert.ok(
    sel!.estTokens < 50,
    `Unstripped token footprint must reflect ONLY the ~20 tok live leak, NOT the ~5300 tok outside-<game> block (got ${sel!.estTokens})`
  );
  assert.ok(
    sel!.samplePreview.includes("走进屋内"),
    "Sample preview should prioritize the actual live-leaked content"
  );
});

test("P1-A: Sync recentFactsBrief preserves epistemic tags, uncertainty, and holders via formatLedgerFactLine", () => {
  const st = createDefaultState("p1a_sync_epistemic::1");
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 10;
  st.micro.recentFacts = [
    {
      id: "EV_F10_hyp",
      floor: 10,
      fact: "星宫双圣已无法离开元磁神山",
      epistemicType: "hypothesis",
      certainty: "uncertain",
      involvedEntities: ["星宫双圣"],
      holders: ["极阴"],
      source: "sync",
    },
    {
      id: "EV_F12_bel",
      floor: 12,
      fact: "青易居士怀疑玄骨另有后手",
      epistemicType: "belief",
      certainty: "confirmed",
      involvedEntities: ["青易居士", "玄骨"],
      holders: ["青易居士"],
      source: "sync",
    },
  ];
  const latestTurn = {
    floor: 14,
    role: "assistant" as const,
    proseExcerpt: "殿外寒风呼啸，众人各自戒备，未再多言。",
    summary: "",
    rawLength: 18,
    swipeId: 0,
  };
  const prompt = buildSyncPrompt(
    {
      chatId: "p1a_sync_epistemic",
      charName: "极阴",
      charHash: "jiyin_hash",
      userName: "玩家",
      chatBindingKey: "p1a_sync_epistemic::1",
      totalFloors: 15,
      lastFloor: 14,
      lastIsUser: false,
      latestUserText: "我按兵不动，继续观察殿门动静。",
      hasExplicitDirectorNote: false,
      isBypassMode: false,
      charCardBio: "",
      activeWorldbookLore: "",
      activeWorldbookKeys: [],
      mvuSnapshot: "",
      historicalSummaries: [],
      recentTurns: [latestTurn],
      latestAssistantTurn: latestTurn,
      assistantTurnCount: 7,
      isBlankOrMinimalCard: false,
    },
    st
  );

  assert.ok(
    prompt.userPrompt.includes("近几轮事件与认知流水") &&
      prompt.userPrompt.includes("勿当客观定论"),
    "Sync prompt heading must distinguish epistemic records from objective facts"
  );
  assert.ok(
    prompt.userPrompt.includes("[推测][待复核]") &&
      prompt.userPrompt.includes("（知情/持有者：极阴）"),
    "Sync recentFactsBrief MUST preserve [推测][待复核] and holder attribution"
  );
  assert.ok(
    prompt.userPrompt.includes("[主观]") &&
      prompt.userPrompt.includes("（知情/持有者：青易居士）"),
    "Sync recentFactsBrief MUST preserve [主观] belief badge and holder attribution"
  );
  assert.ok(
    prompt.systemPrompt.includes("明确放弃、撤离当前目标"),
    "Sync systemPrompt scene_shifted guidance must cover explicit player withdrawal"
  );
});

test("P1-B: Counterfactual observation-then-withdrawal NEVER falsely converges or pierces Brain cooldown", () => {
  // Subcase 1: Pure free-text observation -> explicit withdrawal (even when scene_shifted=false & sharing "隐匿阵")
  let st1 = createDefaultState("p1b_withdraw_freetext::1");
  st1.macro.initialized = true;
  st1.macro.lastBrainFloor = 4;
  st1 = applySyncResult(
    st1,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "玩家在虚天殿外围布下隐匿阵，观察入殿修士",
      fact_involved: ["玩家"],
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    6,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  st1 = applySyncResult(
    st1,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "玩家撤去隐匿阵，明确放弃入殿，准备返回洞府",
      fact_involved: ["玩家"],
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    8,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.notEqual(
    st1.macro.funnel?.mode,
    "converged",
    "Counterfactual withdrawal sharing '隐匿阵' MUST NOT promote to Converged"
  );
  assert.equal(
    st1.micro.pendingConvergePierce,
    false,
    "Counterfactual withdrawal MUST NOT pierce Brain cooldown"
  );

  // Subcase 2: Structured Turn 1 -> explicit withdrawal with scene_shifted=true -> cleanly decays to Spread
  let st2 = createDefaultState("p1b_withdraw_shifted::1");
  st2.macro.initialized = true;
  st2.macro.lastBrainFloor = 4;
  st2 = applySyncResult(
    st2,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "玩家在虚天殿外围布下隐匿阵，观察入殿修士",
      fact_involved: ["玩家"],
      improv_seed: "外围隐匿阵观察虚天殿",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    6,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  st2 = applySyncResult(
    st2,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "玩家撤去隐匿阵，明确放弃入殿，准备返回洞府",
      fact_involved: ["玩家"],
      scene_shifted: true,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    8,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.equal(st2.macro.funnel?.mode, "spread", "Explicit withdrawal with scene_shifted=true MUST return to Spread");
  assert.equal(st2.macro.funnel?.candidate, null);
  assert.equal(st2.micro.pendingConvergePierce, false);

  // Subcase 3: Structured Turn 1 -> Turn 2 decelerate breather without new spark/improv -> cleanly decays to Spread
  let st3 = createDefaultState("p1b_withdraw_decelerate::1");
  st3.macro.initialized = true;
  st3.macro.lastBrainFloor = 4;
  st3 = applySyncResult(
    st3,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "玩家在虚天殿外围布下隐匿阵，观察入殿修士",
      fact_involved: ["玩家"],
      improv_seed: "外围隐匿阵观察虚天殿",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    6,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  st3 = applySyncResult(
    st3,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "玩家撤去隐匿阵，独自盘膝调息暂缓行动",
      fact_involved: ["玩家"],
      scene_shifted: false,
      next_stage_mode: "decelerate",
      d0_pick_ids: [],
    },
    8,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.equal(st3.macro.funnel?.mode, "spread", "Decelerate breather without new hook MUST decay Candidate to Spread");
  assert.equal(st3.micro.pendingConvergePierce, false);
});

test("P1-C: Converged focus cleanly exits on scene_shifted abandonment even when prose mentions old focus, while preserving intra-arc room shift", () => {
  const buildConvergedState = (key: string) => {
    let st = createDefaultState(key);
    st.macro.initialized = true;
    st.macro.lastBrainFloor = 10;
    st = mergeBrainPayload(
      st,
      {
        backstage_vault: "虚天殿外围博弈底牌",
        vault_op: "keep",
        funnel_directive: { action: "converge", focus: "虚天殿", reason: "连续观察入殿局势" },
        sparks: [
          { onstage_spark: "借隐匿阵观察进入虚天殿的结丹修士动向", trigger_hint: "继续潜伏", funnel_layer: "L1", focus_tag: "虚天殿" },
          { onstage_spark: "趁乱混入虚天殿内殿寒冰长廊", trigger_hint: "入殿后", funnel_layer: "L2", focus_tag: "虚天殿", requires_spark_ids: ["L1"] },
          { onstage_spark: "转身折返坊市添置炼丹灵草", trigger_hint: "随时退场", is_safe_exit: true },
        ],
      },
      10,
      false
    ).state;
    assert.equal(st.macro.funnel?.mode, "converged");
    return st;
  };

  // Subcase 1: Explicit abandonment with scene_shifted=true mentioning "虚天殿" & "隐匿阵" -> MUST exit Converged & retire stale cards
  let stAbort = buildConvergedState("p1c_converged_abandon::1");
  stAbort = applySyncResult(
    stAbort,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "韩立撤去虚天殿外的隐匿阵，放弃入殿，准备回洞府。",
      fact_involved: ["韩立"],
      scene_shifted: true,
      next_stage_mode: "play_picks",
      d0_pick_ids: stAbort.macro.sparks.filter((s) => s.funnelLayer === "L1").map((s) => s.id),
    },
    12,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.equal(stAbort.macro.funnel?.mode, "spread", "Explicit abandonment with scene_shifted=true MUST exit Converged");
  assert.equal(stAbort.macro.funnel?.converged, null);
  const retiredL1 = stAbort.macro.sparks.find((s) => s.funnelLayer === "L1");
  assert.equal(retiredL1?.status, "expired", "Obsolete Converged L1 depth card MUST retire immediately on abandonment");
  const d0AfterAbort = compileAdvisoryCompass(stAbort, { d0PressureMode: "auto" });
  assert.ok(!d0AfterAbort.d0Text.includes("结丹修士动向"), "Retired Converged card MUST NOT enter @D0");

  // Subcase 2: Intra-arc scene shift (outside hall -> inside hall) WITH consumed converged spark -> MUST stay Converged!
  let stAdvance = buildConvergedState("p1c_converged_intra_arc::1");
  const l1Id = stAdvance.macro.sparks.find((s) => s.funnelLayer === "L1")!.id;
  stAdvance = applySyncResult(
    stAdvance,
    {
      consumed_spark_ids: [l1Id],
      intensity: "friction",
      fact_line: "韩立收起外围隐匿阵，随散修队伍踏入虚天殿内殿。",
      fact_involved: ["韩立"],
      scene_shifted: true,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    12,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.equal(
    stAdvance.macro.funnel?.mode,
    "converged",
    "Intra-arc scene shift consuming a converged spark MUST stay Converged"
  );
  assert.equal(stAdvance.macro.funnel?.converged?.engagedInCurrentBox, true);

  // Subcase 3: Intra-arc scene shift WITH related improv_seed (even without consuming a spark) -> MUST stay Converged!
  let stImprov = buildConvergedState("p1c_converged_improv_shift::1");
  stImprov = applySyncResult(
    stImprov,
    {
      consumed_spark_ids: [],
      intensity: "friction",
      fact_line: "韩立绕开正门禁制，从侧翼裂隙潜入虚天殿内殿。",
      fact_involved: ["韩立"],
      improv_seed: "从侧翼裂隙潜入虚天殿内殿",
      scene_shifted: true,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    12,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.equal(
    stImprov.macro.funnel?.mode,
    "converged",
    "Intra-arc scene shift with matching improv_seed MUST stay Converged"
  );
});

test("P2-Continue: Real story prose appended via Continue after [API 错误] recovers cleanly while pure [API 错误] stays blocked", () => {
  const pureErr = [
    "[API 错误]",
    "安全连接失败……",
    "请检查网络连接……",
  ].join("\n");
  const mixedContinue = [
    "[API 错误]",
    "安全连接失败……",
    "请检查网络连接……",
    "",
    "韩立撤去隐匿阵，沿着原路返回洞府。",
    "天色已经暗了，洞门旁却多了几行脚印，",
    "一直通向山腰的松林。",
  ].join("\n");

  assert.equal(
    isPureApiErrorPlaceholder(pureErr, extractGameProse(pureErr)),
    true,
    "Pure [API 错误] message MUST remain blocked"
  );
  const extractedMixed = extractGameProse(mixedContinue);
  assert.equal(
    isPureApiErrorPlaceholder(mixedContinue, extractedMixed),
    false,
    "Mixed [API 错误] + Continue story prose MUST NOT be blocked as pure API error"
  );
  assert.equal(
    isPureApiErrorPlaceholder(mixedContinue),
    false,
    "Raw mixed [API 错误] + Continue story prose MUST also pass placeholder guard"
  );
  assert.ok(
    !extractedMixed.includes("[API 错误]") &&
      !extractedMixed.includes("安全连接失败") &&
      extractedMixed.includes("韩立撤去隐匿阵") &&
      extractedMixed.includes("一直通向山腰的松林"),
    `extractGameProse MUST strip leading [API 错误] prefix and keep clean Continue prose (got: ${extractedMixed})`
  );

  // Subcase 2: Single-newline Continue prose
  const singleNewlineContinue = [
    "[API 错误]",
    "安全连接失败……",
    "请检查网络连接……",
    "韩立撤去隐匿阵，沿着原路返回洞府。",
  ].join("\n");
  const extSingle = extractGameProse(singleNewlineContinue);
  assert.equal(isPureApiErrorPlaceholder(singleNewlineContinue, extSingle), false);
  assert.equal(isPureApiErrorPlaceholder(singleNewlineContinue), false);
  assert.equal(extSingle, "韩立撤去隐匿阵，沿着原路返回洞府。");

  // Subcase 3: Short Chinese Continue sentence after blank line ("她转过身。")
  const shortChineseContinue = [
    "[API 错误]",
    "响应读取中断：网络连接可能不稳定，或目标服务提前断开了连接。",
    "",
    "她转过身。",
  ].join("\n");
  const extShort = extractGameProse(shortChineseContinue);
  assert.equal(isPureApiErrorPlaceholder(shortChineseContinue, extShort), false);
  assert.equal(isPureApiErrorPlaceholder(shortChineseContinue), false);
  assert.equal(extShort, "她转过身。");

  // Subcase 4: English Continue prose after blank line
  const englishContinue = [
    "[API 错误]",
    "安全连接失败：证书校验异常。",
    "",
    "She turned around and stepped quietly into the rain.",
  ].join("\n");
  const extEnglish = extractGameProse(englishContinue);
  assert.equal(isPureApiErrorPlaceholder(englishContinue, extEnglish), false);
  assert.equal(isPureApiErrorPlaceholder(englishContinue), false);
  assert.equal(extEnglish, "She turned around and stepped quietly into the rain.");
});

test("P1-D: Rejected old-focus converge cards NEVER inherit another active converged focus or leak into Sync/@D0", () => {
  let st = createDefaultState("p1d_cross_focus_hijack::1");
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 20;

  // Stage 1: "虚天殿" was already aborted at F14, and player is now legitimately converged on "家宴失窃"
  st.macro.funnel = {
    mode: "converged",
    candidate: null,
    converged: {
      focus: "家宴失窃",
      entities: ["玩家", "妹妹"],
      enteredFloor: 18,
      lastActiveFloor: 20,
      landedL0Summary: "F18: 查验家宴银器失窃线索；F20: 盘问厨房帮工",
      landedL0Floors: [18, 20],
      unengagedBoxes: 0,
      engagedInCurrentBox: true,
      pierceConsumed: true,
    },
    recentClosedFocuses: [{ focus: "虚天殿", floor: 14, outcome: "aborted" }],
  };

  // Stage 2: Brain tries to hijack back to "虚天殿" with UNTAGGED [L1]/[L2] cards + normal daily & safe-exit cards
  st = mergeBrainPayload(
    st,
    {
      backstage_vault: "后台底牌记录",
      vault_op: "keep",
      funnel_directive: { action: "converge", focus: "虚天殿", reason: "入殿探查" },
      sparks: [
        { onstage_spark: "一名修士在虚天殿门前举起残图。", trigger_hint: "路过时", funnel_layer: "L1" },
        { onstage_spark: "又一名同门迈入殿门。", trigger_hint: "L1之后", funnel_layer: "L2", requires_spark_ids: ["L1"] },
        { onstage_spark: "妹妹端来一壶热茶，低声说起家宴账房的异样。", trigger_hint: "回房后" },
        { onstage_spark: "庭院桂树下传来晚风拂叶的沙沙声。", trigger_hint: "换气", is_safe_exit: true },
      ],
    },
    22,
    false
  ).state;

  assert.equal(st.macro.funnel?.mode, "converged", "Active unrelated converged focus MUST stay intact");
  assert.equal(st.macro.funnel?.converged?.focus, "家宴失窃", "Rejected old focus MUST NOT overwrite 家宴失窃");

  const l1 = st.macro.sparks.find((s) => s.funnelLayer === "L1");
  const l2 = st.macro.sparks.find((s) => s.funnelLayer === "L2");
  const daily = st.macro.sparks.find((s) => s.onstage_spark.includes("家宴账房"));
  const safeExit = st.macro.sparks.find((s) => s.isSafeExit);

  assert.ok(!l1 || (l1.focusTag !== "家宴失窃" && l1.status === "expired"), "Rejected [L1] MUST NOT inherit 家宴失窃 and MUST expire");
  assert.ok(!l2 || (l2.focusTag !== "家宴失窃" && l2.status === "expired"), "Rejected [L2] MUST NOT inherit 家宴失窃 and MUST expire");
  assert.equal(daily?.status, "available", "Normal unrelated card MUST remain available");
  assert.equal(safeExit?.status, "available", "Safe-exit card MUST remain available");

  const d0 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
  assert.ok(!d0.d0Text.includes("虚天殿") && !d0.d0Text.includes("迈入殿门"), "Rejected old-focus cards MUST NOT leak into @D0");

  const latestTurn = {
    floor: 22,
    role: "assistant" as const,
    proseExcerpt: "厨房帮工吞吞吐吐地交出了一枚沾着油渍的铜钥匙。",
    summary: "",
    rawLength: 24,
    swipeId: 0,
  };
  const syncPrompt = buildSyncPrompt(
    {
      chatId: "p1d_cross_focus_hijack",
      charName: "妹妹",
      charHash: "sister_hash",
      userName: "玩家",
      chatBindingKey: "p1d_cross_focus_hijack::1",
      totalFloors: 23,
      lastFloor: 22,
      lastIsUser: false,
      latestUserText: "我接过铜钥匙，继续追问是谁交给他保管的。",
      hasExplicitDirectorNote: false,
      isBypassMode: false,
      charCardBio: "",
      activeWorldbookLore: "",
      activeWorldbookKeys: [],
      mvuSnapshot: "",
      historicalSummaries: [],
      recentTurns: [latestTurn],
      latestAssistantTurn: latestTurn,
      assistantTurnCount: 11,
      isBlankOrMinimalCard: false,
    },
    st
  );
  assert.ok(
    !syncPrompt.userPrompt.includes("虚天殿门前举起残图") && !syncPrompt.userPrompt.includes("又一名同门迈入殿门"),
    "Rejected old-focus depth cards MUST NOT enter Sync candidate pool"
  );
  assert.ok(
    syncPrompt.userPrompt.includes("家宴账房的异样"),
    "Valid unrelated card MUST remain visible in Sync candidate pool"
  );
});

test("P1-E: Rejected old-focus reactivation NEVER leaks onstageDirection/nonSpoilerGuard/worldGravity/ambientTrace while backstage world continues evolving", () => {
  let st = createDefaultState("p1e_onstage_boundary::1");
  st.macro.initialized = true;
  st.macro.lastBrainFloor = 20;
  st.macro.directorPitch = "家宴银器失窃案暗流涌动";
  st.macro.onstageDirection = "家宴后院灯火微暗，宾客各自试探口风。";
  st.macro.pacingNote = "家宴查案保持低声试探与慢热留白";
  st.macro.arcWave.nonSpoilerGuard = "妹妹对账房管事仍存戒心，未见实证前不会当面发难";
  st.macro.arcWave.worldGravity = "家宅之内不便动武，需凭人证物证周旋";
  st.macro.funnel = {
    mode: "converged",
    candidate: null,
    converged: {
      focus: "家宴失窃",
      entities: ["玩家", "妹妹"],
      enteredFloor: 18,
      lastActiveFloor: 20,
      landedL0Summary: "F18: 查验家宴银器失窃线索",
      landedL0Floors: [18],
      unengagedBoxes: 0,
      engagedInCurrentBox: true,
      pierceConsumed: true,
    },
    recentClosedFocuses: [{ focus: "虚天殿", floor: 14, outcome: "aborted" }],
  };

  st = mergeBrainPayload(
    st,
    {
      backstage_vault: "后台世界演进：极阴与玄骨已在虚天殿内殿爆发暗战，与玩家当前家宴并行。",
      vault_op: "replace",
      director_pitch: "虚天殿冰火道夺宝白热化",
      onstage_direction: "虚天殿寒气压顶，各路元婴修士杀气暗涌。",
      pacing_note: "虚天殿气氛骤紧，随时爆发夺宝混战",
      arc_wave: {
        tidalPhase: "peak",
        nonSpoilerGuard: "玄骨对玩家保持杀意与虚与委蛇，随时在虚天殿背后发难",
        worldGravity: "虚天殿内禁制重重，元婴威压不可硬抗",
      },
      clocks: [
        {
          id: "CLK_XUTIAN",
          title: "虚天殿内殿开启",
          progress: 3,
          maxSteps: 4,
          onstage_sign: "远方传闻乱星海异象频生",
          secret_consequence: "内殿禁制将彻底松动",
          trigger_hint: "自然听闻风声时",
          status: "ticking",
        },
      ],
      funnel_directive: { action: "converge", focus: "虚天殿", reason: "继续虚天殿夺宝" },
      ambient_trace: {
        focus: "虚天殿",
        motif: "远空掠过一道属于虚天殿传讯符的寒光。",
        carrier: "抬头时",
      },
      sparks: [
        { onstage_spark: "虚天殿寒雾漫过石阶。", trigger_hint: "入殿时", funnel_layer: "L1" },
        { onstage_spark: "妹妹端来热茶，轻声汇报账房查到的银器账目。", trigger_hint: "室内交谈时" },
      ],
    },
    22,
    false
  ).state;

  assert.ok(
    st.macro.backstageVault.includes("极阴与玄骨已在虚天殿内殿爆发暗战"),
    "Backstage vault MUST preserve independent world evolution"
  );
  assert.equal(st.macro.clocks.length, 1, "Backstage world clock MUST still update normally");
  assert.equal(st.macro.clocks[0].id, "CLK_XUTIAN");

  assert.equal(st.macro.onstageDirection, "家宴后院灯火微暗，宾客各自试探口风。");
  assert.equal(st.macro.pacingNote, "家宴查案保持低声试探与慢热留白");
  assert.equal(st.macro.arcWave.nonSpoilerGuard, "妹妹对账房管事仍存戒心，未见实证前不会当面发难");
  assert.equal(st.macro.arcWave.worldGravity, "家宅之内不便动武，需凭人证物证周旋");

  const d0 = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
  assert.ok(
    !d0.d0Text.includes("虚天殿") && !d0.d0Text.includes("玄骨") && !d0.d0Text.includes("元婴"),
    `Rejected focus onstage atmosphere/posture/trace MUST NOT appear in @D0:\n${d0.d0Text}`
  );
  assert.ok(
    d0.d0Text.includes("家宴") && d0.d0Text.includes("妹妹对账房管事仍存戒心"),
    "Live 家宴 onstage framing MUST remain intact in @D0"
  );
});

test("P1-F: Continue prose after [API 错误] containing everyday words like 不稳定/重试/代理/超时 is NEVER swallowed as a technical error line", () => {
  const errThenProse = [
    "[API 错误]",
    "响应读取中断：网络连接可能不稳定，或目标服务提前断开了连接。",
    "",
    "请检查网络连接、VPN、代理或自定义接口地址，然后重试。",
    "",
    "请求地址: https://proxy.example.com/v1/chat/completions",
    "",
    "他体内的灵力气息仍极不稳定，按住发痛的胸口打算明日再重试一次破阵。",
  ].join("\n");

  const extracted = extractGameProse(errThenProse);
  assert.equal(
    isPureApiErrorPlaceholder(errThenProse, extracted),
    false,
    "Continue prose with 不稳定/重试 after API error MUST NOT be misclassified as pure API error"
  );
  assert.ok(
    extracted.includes("他体内的灵力气息仍极不稳定") && extracted.includes("重试一次破阵"),
    `Continue prose with 不稳定/重试 MUST survive extraction intact (got: ${extracted})`
  );
  assert.ok(
    !extracted.includes("请求地址") && !extracted.includes("响应读取中断"),
    "Leading API error template MUST still be stripped cleanly"
  );

  const singleNlVariant = [
    "[API 错误]",
    "响应读取中断：网络连接可能不稳定，或目标服务提前断开了连接。",
    "那位代理管事看着已经超时的沙漏，摇了摇头决定明日重试。",
  ].join("\n");
  const extractedSingle = extractGameProse(singleNlVariant);
  assert.equal(isPureApiErrorPlaceholder(singleNlVariant, extractedSingle), false);
  assert.ok(
    extractedSingle.includes("那位代理管事看着已经超时的沙漏"),
    `Single-newline prose containing 代理/超时/重试 MUST survive extraction (got: ${extractedSingle})`
  );

  const pureErr = [
    "[API 错误]",
    "响应读取中断：网络连接可能不稳定，或目标服务提前断开了连接。",
    "",
    "请检查网络连接、VPN、代理或自定义接口地址，然后重试。",
    "",
    "请求地址: https://proxy.example.com/v1/chat/completions",
  ].join("\n");
  assert.equal(isPureApiErrorPlaceholder(pureErr, extractGameProse(pureErr)), true);
});



