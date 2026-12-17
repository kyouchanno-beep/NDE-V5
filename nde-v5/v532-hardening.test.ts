import test from "node:test";
import assert from "node:assert/strict";
import {
  applySyncResult,
  createDefaultApiSettings,
  createDefaultState,
  mergeBrainPayload,
} from "./state";
import { compileAdvisoryCompass } from "./firewall";
import { detectChatXmlTags, isPureApiErrorPlaceholder } from "./harvester";
import { NdeV5Orchestrator } from "./orchestrator";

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

  assert.equal(isPureApiErrorPlaceholder(realTlsErr), true, "Real Chinese [API 错误] TLS sample MUST be detected");
  assert.equal(isPureApiErrorPlaceholder(realTimeoutErr), true, "Real Chinese 【API 错误】 timeout sample MUST be detected");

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

  assert.equal(llmCalls, 0, "Real Chinese [API 错误] MUST trigger ZERO Sync/Brain LLM calls");
  assert.equal(orch.state.micro.lastSyncedFloor, 0, "Real Chinese [API 错误] MUST NOT advance lastSyncedFloor");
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

  // Case 4: Genuine shared 4-char object "青铜徽记" across different verbs -> MUST converge
  const c4 = runPair("玩家请沈知微鉴定青铜徽记", "玩家向沈知微追问青铜徽记的来历");
  assert.equal(c4.macro.funnel?.mode, "converged", "Genuine continuation on 青铜徽记 MUST converge");
  assert.equal(c4.micro.pendingConvergePierce, true);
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

  // F34: Player genuinely returns to "青铜徽记" on their own -> F36 Brain converge IS allowed again!
  st.micro.recentFacts.push({ floor: 34, fact: "玩家重新拿出青铜徽记仔细端详，决定去查明它的来历。" });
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
    36,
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
