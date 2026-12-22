import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  applySyncResult,
  buildDiagnosticReportMarkdown,
  buildSlimBackupState,
  checkCircuitBreaker,
  computeDirectivesSig,
  createDefaultApiSettings,
  createDefaultRhythmProfile,
  createDefaultState,
  DECELERATE_LENS_PLAY_LABELS,
  deriveChatSessionId,
  enforceSlotCaps,
  evaluateBrainWakeup,
  formatNarrativeProfileSummary,
  formatRhythmProfileSummary,
  hasUnappliedDirectiveChange,
  incrementShownSparks,
  mergeBrainPayload,
  NDE_DISPLAY_VERSION,
  normalizeVolumeTitle,
  reconcileLoadedChatState,
  recordApiUsage,
  recordRejectedDraft,
  resolveEffectiveD0PressureMode,
  resolveEffectiveNarrativeProfile,
  resolveEffectiveRhythmProfile,
  rollbackToFloor,
  sanitizeD0MaxPlotSparks,
  sanitizeNarrativeProfile,
  saveFloorCheckpoint,
  selectBestLoadedStateCandidate,
  SLOT_CAPS,
} from "./state";
import {
  compileAdvisoryCompass,
  createScopedBridgePayload,
  detectHighConfidenceStrongAction,
  getKeepBlankState,
  isDecelerateASuppressedByAssertive,
  resolveEffectiveD0Pressure,
  resolveScopedBridgeD0,
} from "./firewall";
import {
  buildAnthropicEndpoint,
  buildGeminiEndpoint,
  buildGeminiModelsEndpoint,
  buildOpenAiEndpoint,
  buildOpenAiModelsEndpoint,
  buildProviderRequestBody,
  buildProxyUrl,
  callLlmApi,
  classifyLlmErrorKind,
  diagnoseFetchError,
  fetchAvailableModels,
  isHtmlResponse,
  isModelSafetyRefusal,
  loadLocalApiSettings,
  mergeApiSettings,
  NDE_ARMOR_TOOL_NAME,
  parseBrainProseOutput,
  parseCustomHeaders,
  parseProviderResponseText,
  parseRobustJson,
  resetTransportCachesForTest,
  saveLocalApiSettings,
  splitThinkingAndBody,
  validateAndSanitizeSyncResult,
  validateBrainCommitPayload,
} from "./llm";
import {
  buildAssistantTimelineSnapshot,
  buildContextTokenBreakdown,
  buildProseFallbackExcerpt,
  buildReadContentPreview,
  classifyAutoNoiseTag,
  computeHarvestBudgets,
  detectChatXmlTags,
  extractGameProse,
  formatCompactTokenCount,
  formatMvuSnapshot,
  harvestContext,
  hasAssistantTimelineRewritten,
  isPureApiErrorPlaceholder,
  isUnsafeBacktrackingRegex,
  normalizeProseForTimelineGuard,
  normalizeWorldbookKeys,
  parseTagList,
  sanitizeMvuVariables,
  selectActiveWorldbookLore,
  selectWritersRoomWorldbookFunnel,
  stripDormantVaultForWorldbookScan,
  stripNoiseTagsFromUserText,
  stripSillyTavernComments,
  type WorldbookEntryLike,
} from "./harvester";
import {
  buildBrainInitPrompt,
  buildBrainTickPrompt,
  buildSyncPrompt,
  buildWritersRoomPrompt,
  enforcePromptSectionBudget,
  formatActiveNarrativeModulesSection,
  selectCatchupMissedFloors,
} from "./prompts";
import {
  appendDormantFacts,
  applyIdempotentClockTicks,
  computeBranchSig,
  mergeBrainClocks,
  mergeBrainRelationNotes,
  migrateV531StateFields,
  recordSessionDelete,
  recordSessionSwipe,
  recordSessionUserTurn,
  recordStrongAvoidance,
  selectLocalAvoidanceAnchors,
  selectRelevantDormantFacts,
  upsertLedgerFact,
  V531_SCHEMA_REVISION,
} from "./ledger";
import {
  applyTracePayoffs,
  filterEligibleSparksByPrerequisites,
  isSparkPrerequisiteMet,
  migrateV532StateFields,
  reconcileFunnelOnBrainMerge,
  selectTailConditionalOperators,
  V532_SCHEMA_REVISION,
} from "./funnel";
import {
  computeTextBigramSimilarity,
  readVarByPath,
  resolveWorldbookControllers,
} from "./ejs-controller";
import { EXTENSION_SETTINGS_KEY, METADATA_STATE_KEY, NdeV5Orchestrator } from "./orchestrator";
import {
  computeChronoWeaveChatHash,
  computeMemoGraphSwipeSignature,
  harvestExternalMemory,
  projectAndFormatMemoGraph,
  readChronoWeaveFromLocalFiles,
  resolveMemoGraphChatId,
} from "./external-memory";
import { COMPANION_PROSE_STYLE_SNIPPET, isIOSUserAgent, NdeV5PanelUI } from "./ui";

test("Firewall physically isolates secret_truth and caps sparks to max 2", () => {
  const st = createDefaultState("chatA::abc");
  st.macro.initialized = true;
  st.macro.arcWave = {
    volumeNumber: 1,
    volumeTitle: "雨夜试探",
    dramaticQuestion: "她能否第一次卸下防备",
    tidalPhase: "rising",
    readinessNotes: "",
    nextHorizonHint: "",
    nonSpoilerGuard: "切勿本轮提前揭晓幕后真凶身份",
  };
  st.macro.seeds = [
    {
      id: "S1",
      stage: "latent",
      onstage_spark: "她袖口沾了一点城西特有的紫泥",
      trigger_hint: "近距离递茶时",
      secret_truth: "SUPER_SECRET_TRAITOR_IDENTITY_XYZ",
      plantedFloor: null,
      lastEchoFloor: null,
    },
  ];
  st.macro.clocks = [
    {
      id: "K1",
      title: "信使上门",
      progress: 3,
      maxSteps: 3,
      onstage_sign: "院门外传来轻叩声，似是送信的小厮",
      trigger_hint: "非私密深聊时",
      secret_consequence: "SECRET_ASSASSINATION_ORDER_999",
      status: "ready",
    },
  ];
  st.macro.sparks = [
    {
      id: "SP1",
      sourceType: "seed",
      sourceId: "S1",
      urgency: "brewing",
      onstage_spark: "她袖口沾了一点城西特有的紫泥",
      trigger_hint: "近距离递茶时",
      shownCount: 2,
      status: "available",
      createdFloor: 2,
    },
    {
      id: "SP2",
      sourceType: "arc",
      sourceId: "C1",
      urgency: "brewing",
      onstage_spark: "她下意识把茶盏推远半寸",
      trigger_hint: "谈及旧事时",
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
    {
      id: "SP3",
      sourceType: "daily",
      sourceId: "",
      urgency: "casual",
      onstage_spark: "檐角滴水敲在青石板上",
      trigger_hint: "对话冷场时",
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
  ];

  const compiled = compileAdvisoryCompass(st, { hasExplicitDirectorNote: true });
  assert.equal(compiled.selectedSparkIds.length, 1);
  assert.ok(compiled.d0Text.includes("🧭【使用原则】"));
  assert.ok(compiled.d0Text.includes("玩家本轮显式指令最高优先"));
  assert.ok(compiled.d0Text.includes("适用时机:谈及旧事时"));
  assert.ok(!compiled.d0Text.includes("SUPER_SECRET_TRAITOR_IDENTITY_XYZ"));
  assert.ok(!compiled.d0Text.includes("SECRET_ASSASSINATION_ORDER_999"));
});

test("Scoped Bridge strictly blocks cross-character / cross-chat contamination", () => {
  const stA = createDefaultState("chatA::charA");
  const payload = createScopedBridgePayload(stA, "<director_guidance>CharA</director_guidance>");
  assert.equal(resolveScopedBridgeD0(payload, "chatA::charA"), "<director_guidance>CharA</director_guidance>");
  assert.equal(resolveScopedBridgeD0(payload, "chatB::charB"), "");
  assert.equal(resolveScopedBridgeD0(payload, ""), "");
});

test("Cheap sync prompt NEVER leaks secret_truth and marks consumed/cold sparks cleanly", () => {
  let st = createDefaultState("chat1::c1");
  st.macro.initialized = true;
  st.macro.seeds = [
    {
      id: "S1",
      stage: "latent",
      onstage_spark: "袖口紫泥",
      trigger_hint: "递茶时",
      secret_truth: "TOP_SECRET_DO_NOT_GIVE_TO_SYNC_MODEL",
      plantedFloor: null,
      lastEchoFloor: null,
    },
  ];
  st.macro.sparks = [
    {
      id: "SP1",
      sourceType: "seed",
      sourceId: "S1",
      urgency: "casual",
      onstage_spark: "袖口紫泥",
      trigger_hint: "递茶时",
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
    {
      id: "SP_OLD",
      sourceType: "daily",
      sourceId: "",
      urgency: "casual",
      onstage_spark: "老旧无人理会的火种",
      trigger_hint: "冷场时",
      shownCount: 3,
      status: "available",
      createdFloor: 1,
    },
  ];
  st.macro.clocks = [
    {
      id: "K1",
      title: "信使来访",
      progress: 1,
      maxSteps: 2,
      onstage_sign: "门外叩门",
      trigger_hint: "空闲时",
      secret_consequence: "SECRET_CLOCK_END",
      status: "ticking",
    },
  ];

  const hCtx = harvestContext({
    chatId: "chat1",
    charName: "顾雪鸢",
    userName: "韩九野",
    chat: [
      { is_user: false, mes: "开场白" },
      { is_user: true, mes: "我接过茶杯，瞥见她袖口一抹紫泥。" },
      {
        is_user: false,
        mes: "<game>她不动声色收回手腕。</game><summary>辰时二刻，竹林厅堂，玩家注意到她袖口紫泥。</summary>",
      },
    ],
  });

  const prompt = buildSyncPrompt(hCtx, st);
  assert.ok(!prompt.userPrompt.includes("TOP_SECRET_DO_NOT_GIVE_TO_SYNC_MODEL"));
  assert.ok(!prompt.userPrompt.includes("SECRET_CLOCK_END"));

  // Increment shown on SP_OLD and expire it cleanly via expired_spark_ids (V5.2.2)
  st = incrementShownSparks(st, ["SP_OLD"], 2);
  const { state: next, retiredColdIds } = applySyncResult(
    st,
    {
      consumed_spark_ids: ["SP1"],
      expired_spark_ids: ["SP_OLD"],
      planted_seed_ids: ["S1"],
      echoed_seed_ids: [],
      anchored_seed_ids: [],
      clock_ticks: [{ id: "K1", delta: 1 }],
      intensity: "friction",
      in_world_time: "辰时二刻",
      fact_line: "玩家注意到她袖口紫泥",
      scene_shifted: false,
    },
    2
  );

  assert.equal(next.macro.seeds[0].stage, "planted");
  assert.equal(next.macro.seeds[0].plantedFloor, 2);
  assert.equal(next.macro.clocks[0].status, "ready");
  assert.deepEqual(retiredColdIds, ["SP_OLD"]);
  assert.equal(next.macro.sparks.some((s) => s.id === "SP_OLD"), false, "Expired spark must be purged by enforceSlotCaps");
  assert.equal(next.micro.tensionHistory.at(-1)?.level, "friction");
});

test("Baseline Drift Guard rejects stale Brain merge after mid-flight topology change", () => {
  let st = createDefaultState("chat1::c1");
  st.macro.initialized = true;
  st.micro.lastSyncedFloor = 12;
  st.micro.pendingTopologyChange = true;
  st.micro.topologyDriftFloor = 12;
  st.micro.topologyDriftReason = "NPC 王二已在第11楼身亡";
  st.micro.topologyChangeReason = "NPC 王二已在第11楼身亡";

  const outcome = mergeBrainPayload(
    st,
    {
      pacing_note: "明天让王二来拜访",
      sparks: [{ onstage_spark: "王二敲响院门", trigger_hint: "清晨" }],
    },
    10,
    false
  );

  assert.equal(outcome.accepted, false);
  assert.ok(outcome.reason.includes("基线漂移拦截"));
  assert.equal(outcome.state.macro.sparks.length, 0);
});

test("Slot caps enforce strict bounds and Floor Checkpoints roll back cleanly", () => {
  let st = createDefaultState("chat1::c1");
  st.macro.initialized = true;
  st.macro.initializedAtFloor = 2;
  st.macro.threads = Array.from({ length: 6 }, (_, i) => ({
    id: `T${i}`,
    axis: "A",
    title: `线${i}`,
    status: "active",
    summary: "",
    nextShift: "",
  }));
  st.macro = enforceSlotCaps(st.macro);
  assert.equal(st.macro.threads.length, SLOT_CAPS.MAX_THREADS);

  st.micro.lastSyncedFloor = 2;
  st.macro.pacingNote = "楼层2状态";
  st = saveFloorCheckpoint(st, 2, 0);

  st.micro.lastSyncedFloor = 4;
  st.macro.pacingNote = "楼层4状态";
  st = saveFloorCheckpoint(st, 4, 0);

  const rb = rollbackToFloor(st, 2, 0);
  assert.equal(rb.rolledBack, true);
  assert.equal(rb.restoredFloor, 2);
  assert.equal(rb.state.macro.pacingNote, "楼层2状态");
});

test("Wakeup rules protect Turn 0 and Circuit Breaker blocks rapid wallet drain", () => {
  const st = createDefaultState("chat1::c1");
  const cfg = createDefaultApiSettings();

  // Floor 0 greeting card -> MUST NOT auto-fire
  assert.equal(evaluateBrainWakeup(st, cfg, 0, false).shouldWake, false);
  // Floor 2 first real AI reply -> SHOULD fire brain_init
  const wInit = evaluateBrainWakeup(st, cfg, 2, false);
  assert.equal(wInit.shouldWake, true);
  assert.equal(wInit.kind, "brain_init");

  // Manual mode blocks auto wakeup
  cfg.brainTriggerMode = "manual";
  assert.equal(evaluateBrainWakeup(st, cfg, 2, false).shouldWake, false);

  // Circuit breaker blocks when >= maxCallsPerMinute in 60s
  let uState = createDefaultState("chat1::c1");
  const now = 1_700_000_000_000;
  for (let i = 0; i < 3; i++) {
    uState = recordApiUsage(uState, "brain", 500, 300, now - i * 1000);
  }
  assert.equal(checkCircuitBreaker(uState, 3, now).allowed, false);
  assert.equal(checkCircuitBreaker(uState, 4, now).allowed, true);
});

test("LLM utilities parse reasoning+fenced+trailing-comma JSON and isolate API keys locally", async () => {
  const { thinking, cleanText } = splitThinkingAndBody(
    "<think>内部推演</think>\n```json\n{\"noop\": true, \"pacing_note\": \"保持慢热\",}\n```"
  );
  assert.equal(thinking, "内部推演");
  const parsed = parseRobustJson(cleanText) as { noop?: boolean; pacing_note?: string } | null;
  assert.equal(parsed?.noop, true);
  assert.equal(parsed?.pacing_note, "保持慢热");

  assert.equal(buildOpenAiEndpoint("https://proxy.example/v1/"), "https://proxy.example/v1/chat/completions");
  assert.ok(buildGeminiEndpoint("https://generativelanguage.googleapis.com", "gemini-2.5-pro", "K").includes("v1beta/models/gemini-2.5-pro:generateContent"));
  assert.ok(diagnoseFetchError(new Error("TypeError: Failed to fetch"), "openai").includes("CORS"));

  // Mock Storage for key isolation test
  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
    removeItem: (k: string) => { mem.delete(k); },
    clear: () => mem.clear(),
    key: () => null,
    length: 0,
  } as Storage;

  const cfg = createDefaultApiSettings();
  cfg.brain.apiKey = "sk-secret-local-only";
  saveLocalApiSettings(mockStorage, cfg);
  const loaded = loadLocalApiSettings(mockStorage, createDefaultApiSettings());
  assert.equal(loaded.brain.apiKey, "sk-secret-local-only");

  // Mock fetch call for OpenAI format with reasoning_content
  const res = await callLlmApi({
    profile: { ...cfg.brain, model: "deepseek-reasoner" },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: true,
    fetchImpl: (async () => ({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              reasoning_content: "先思考",
              content: '{"ok": true}',
            },
          },
        ],
      }),
    })) as unknown as typeof fetch,
  });
  assert.equal(res.ok, true);
  assert.equal(res.thinking, "先思考");
  assert.deepEqual(res.parsedJson, { ok: true });
});

test("Harvester falls back to prose excerpt without <summary> and respects Worldbook budget", () => {
  const wb = selectActiveWorldbookLore(
    [
      { name: "常驻背景", content: "A".repeat(400), constant: true },
      { name: "黑市词条", content: "城东黑市每逢初一开市。", keys: ["黑市"] },
      { name: "剧透Boss", content: "隐藏大反派在第50层。", keys: ["秘境终章"] },
    ],
    "今晚我想去黑市逛逛",
    500
  );
  assert.ok(wb.keys.includes("黑市词条"));
  assert.ok(!wb.keys.includes("剧透Boss"));

  const ctx = harvestContext({
    chatId: "c2",
    charName: "苏清晏",
    userName: "玩家",
    contextTokenBudget: 8000,
    chat: [
      { is_user: true, mes: "（小纸条：今晚只想吃面）走吧。" },
      { is_user: false, mes: "<game>" + "正文段落".repeat(1200) + "</game>" },
    ],
  });
  assert.equal(ctx.hasExplicitDirectorNote, true);
  assert.equal(ctx.latestAssistantTurn?.summary, "");
  assert.ok((ctx.latestAssistantTurn?.proseExcerpt || "").includes("中段省略"));
});

test("Custom headers parser (JSON & Header: Value) and fetchAvailableModels work for OpenAI & Gemini", async () => {
  const hJson = parseCustomHeaders('{"X-Api-Key": "abc", "User-Agent": "opencode-go"}');
  assert.equal(hJson.error, undefined);
  assert.deepEqual(hJson.headers, { "X-Api-Key": "abc", "User-Agent": "opencode-go" });

  const hLines = parseCustomHeaders("# comment\nX-Custom-Token: tok123\nUser-Agent: opencode-go\n");
  assert.equal(hLines.error, undefined);
  assert.deepEqual(hLines.headers, { "X-Custom-Token": "tok123", "User-Agent": "opencode-go" });

  const hBad = parseCustomHeaders("NotAValidHeaderLine");
  assert.ok(hBad.error);

  assert.equal(
    buildOpenAiModelsEndpoint("https://proxy.example/v1/chat/completions"),
    "https://proxy.example/v1/models"
  );
  assert.ok(
    buildGeminiModelsEndpoint("https://generativelanguage.googleapis.com", "k1").endsWith(
      "/v1beta/models?key=k1"
    )
  );

  // Verify fetchAvailableModels forwards custom headers and works even with empty apiKey if custom auth header exists
  let capturedHeaders: Record<string, string> = {};
  let capturedUrl = "";
  const cfg = createDefaultApiSettings();
  cfg.brain.baseUrl = "https://opencode.local/v1";
  cfg.brain.apiKey = "";
  cfg.brain.customHeaders = "Authorization: Bearer custom-go-token\nX-Client: opencode-go";

  const modelsRes = await fetchAvailableModels(cfg.brain, (async (url: string, init?: RequestInit) => {
    capturedUrl = String(url);
    capturedHeaders = (init?.headers || {}) as Record<string, string>;
    return {
      ok: true,
      json: async () => ({
        data: [{ id: "opencode/claude-sonnet-4" }, { id: "opencode/gemini-2.5-pro" }],
      }),
    };
  }) as unknown as typeof fetch);

  assert.equal(modelsRes.ok, true);
  assert.equal(capturedUrl, "https://opencode.local/v1/models");
  assert.equal(capturedHeaders["Authorization"], "Bearer custom-go-token");
  assert.equal(capturedHeaders["X-Client"], "opencode-go");
  assert.deepEqual(modelsRes.models, ["opencode/claude-sonnet-4", "opencode/gemini-2.5-pro"]);

  // Verify callLlmApi also sends custom headers without requiring apiKey when custom auth header is present
  cfg.brain.model = "opencode/gemini-2.5-pro";
  let callHeaders: Record<string, string> = {};
  const callRes = await callLlmApi({
    profile: cfg.brain,
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: true,
    fetchImpl: (async (_url: string, init?: RequestInit) => {
      callHeaders = (init?.headers || {}) as Record<string, string>;
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: '{"ok": true}' } }] }),
      };
    }) as unknown as typeof fetch,
  });
  assert.equal(callRes.ok, true);
  assert.equal(callHeaders["Authorization"], "Bearer custom-go-token");
  assert.equal(callHeaders["X-Client"], "opencode-go");
});

test("Per-chat session suffix is unique per chat, stable per chat, auto-appends to x-opencode-session, and supports Anthropic + SSE", async () => {
  const sidA1 = deriveChatSessionId("chat_alpha::char1");
  const sidA2 = deriveChatSessionId("chat_alpha::char1");
  const sidB = deriveChatSessionId("chat_beta::char1");
  assert.equal(sidA1, sidA2);
  assert.notEqual(sidA1, sidB);

  const parsed = parseCustomHeaders("x-opencode-session: tt-nde\nX-Other: stay", sidA1);
  assert.equal(parsed.headers["x-opencode-session"], `tt-nde-${sidA1}`);
  assert.equal(parsed.headers["X-Other"], "stay");

  // Explicit {{chat_id}} template also works without double-appending
  const parsedTpl = parseCustomHeaders("x-opencode-session: tt-{{chat_id}}-end", sidA1);
  assert.equal(parsedTpl.headers["x-opencode-session"], `tt-${sidA1}-end`);

  // OpenAI endpoint strips accidental /models suffix
  assert.equal(
    buildOpenAiEndpoint("https://opencode.ai/zen/go/v1/models"),
    "https://opencode.ai/zen/go/v1/chat/completions"
  );
  // Anthropic endpoint appends /messages cleanly
  assert.equal(
    buildAnthropicEndpoint("https://opencode.ai/zen/go/v1"),
    "https://opencode.ai/zen/go/v1/messages"
  );

  // Verify Anthropic call + SSE stream fallback parsing + x-opencode-session suffix
  const cfg = createDefaultApiSettings();
  cfg.brain.provider = "anthropic";
  cfg.brain.baseUrl = "https://opencode.ai/zen/go/v1";
  cfg.brain.apiKey = "go-key";
  cfg.brain.model = "claude-sonnet-4";
  cfg.brain.customHeaders = "x-opencode-session: tt-nde";

  let seenUrl = "";
  let seenHeaders: Record<string, string> = {};
  const res = await callLlmApi({
    profile: cfg.brain,
    systemPrompt: "sys",
    userPrompt: "usr",
    chatSessionId: sidA1,
    expectJson: true,
    fetchImpl: (async (url: string, init?: RequestInit) => {
      seenUrl = String(url);
      seenHeaders = (init?.headers || {}) as Record<string, string>;
      return {
        ok: true,
        text: async () =>
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"{\\"ok\\": true}"}}\n\n',
      };
    }) as unknown as typeof fetch,
  });

  assert.equal(seenUrl, "https://opencode.ai/zen/go/v1/messages");
  assert.equal(seenHeaders["x-opencode-session"], `tt-nde-${sidA1}`);
  assert.equal(seenHeaders["x-api-key"], "go-key");
  assert.match(seenHeaders["x-opencode-request"], /^msg_[0-9a-f]{12}[A-Za-z0-9]{14}$/);
  assert.equal(seenHeaders["x-opencode-client"], "cli");
  assert.equal(res.ok, true);
  assert.deepEqual(res.parsedJson, { ok: true });
});

test("TauriTavern /proxy/ transport routes OpenCode /models & completions CORS-free and falls back cleanly on disabled proxy", async () => {
  const cfg = createDefaultApiSettings();
  cfg.brain.provider = "openai";
  cfg.brain.proxyMode = "auto";
  cfg.brain.baseUrl = "https://opencode.ai/zen/go/v1";
  cfg.brain.apiKey = "oc-key";
  cfg.brain.model = "deepseek-v4.1-flash";
  cfg.brain.customHeaders = "x-opencode-session: tt-nde";

  const seenCalls: Array<{ url: string; headers: Record<string, string> }> = [];
  const tauriMockFetch = (async (url: string, init?: RequestInit) => {
    const hdrs = (init?.headers || {}) as Record<string, string>;
    seenCalls.push({ url: String(url), headers: hdrs });
    if (String(url).startsWith("/proxy/") && decodeURIComponent(String(url).slice(7)).endsWith("/models")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [{ id: "deepseek-v4.1-flash" }, { id: "kimi-k3" }] }),
      };
    }
    if (String(url).startsWith("/proxy/") && decodeURIComponent(String(url).slice(7)).endsWith("/chat/completions")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ choices: [{ message: { content: '{"ok": true}' } }] }),
      };
    }
    throw new TypeError("Failed to fetch");
  }) as unknown as typeof fetch;

  const modelsRes = await fetchAvailableModels(cfg.brain, tauriMockFetch, "abcd1234", true);
  assert.equal(modelsRes.ok, true);
  assert.equal(modelsRes.viaProxy, true);
  assert.deepEqual(modelsRes.models, ["deepseek-v4.1-flash", "kimi-k3"]);
  assert.equal(seenCalls[0].url, buildProxyUrl("https://opencode.ai/zen/go/v1/models"));
  assert.equal(seenCalls[0].headers["x-opencode-session"], "tt-nde-abcd1234");

  const compRes = await callLlmApi({
    profile: cfg.brain,
    systemPrompt: "sys",
    userPrompt: "usr",
    chatSessionId: "abcd1234",
    expectJson: true,
    fetchImpl: tauriMockFetch,
    forceTauriRuntime: true,
  });
  assert.equal(compRes.ok, true);
  assert.equal(compRes.viaProxy, true);
  assert.equal(seenCalls[1].url, buildProxyUrl("https://opencode.ai/zen/go/v1/chat/completions"));
  assert.equal(seenCalls[1].headers["x-opencode-session"], "tt-nde-abcd1234");
  assert.match(seenCalls[1].headers["x-opencode-request"], /^msg_[0-9a-f]{12}[A-Za-z0-9]{14}$/);
  assert.equal(seenCalls[1].headers["x-opencode-client"], "cli");

  // When /proxy/ is disabled (403 CORS proxy is disabled), GET /models falls back to direct without x-opencode-session
  const fallbackSeen: Array<{ url: string; headers: Record<string, string> }> = [];
  const disabledProxyFetch = (async (url: string, init?: RequestInit) => {
    const hdrs = (init?.headers || {}) as Record<string, string>;
    fallbackSeen.push({ url: String(url), headers: hdrs });
    if (String(url).startsWith("/proxy/")) {
      return { ok: false, status: 403, text: async () => "CORS proxy is disabled" };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ data: [{ id: "deepseek-v4.1-flash" }] }),
    };
  }) as unknown as typeof fetch;

  const fbRes = await fetchAvailableModels(cfg.brain, disabledProxyFetch, "abcd1234", true);
  assert.equal(fbRes.ok, true);
  assert.equal(fbRes.viaProxy, false);
  assert.equal(fallbackSeen.length, 2);
  assert.equal(fallbackSeen[1].url, "https://opencode.ai/zen/go/v1/models");
  assert.equal(fallbackSeen[1].headers["x-opencode-session"], undefined);
  assert.equal(fallbackSeen[1].headers["Authorization"], "Bearer oc-key");
});

test("Robust JSON parser recovers unescaped inner quotes, truncated Brain JSON, and migrates legacy maxTokens", async () => {
  // 1. Unescaped inner ASCII quotes inside Chinese prose value
  const withInnerQuotes = `{
    "genre_dna": {
      "primaryAxis": "高位渡劫女修与"低微药园杂役"之间的错位拉锯",
      "secondaryAxis": "云山宗"铁律"门规与旧战余波"
    },
    "pacing_note": "她冷冷丢下一句"别碰灵草"便拂袖而去"
  }`;
  const p1 = parseRobustJson(withInnerQuotes) as Record<string, Record<string, string>>;
  assert.ok(p1);
  assert.equal(p1.genre_dna.primaryAxis, '高位渡劫女修与"低微药园杂役"之间的错位拉锯');
  assert.equal(p1.pacing_note, '她冷冷丢下一句"别碰灵草"便拂袖而去');

  // 2. Truncated Brain JSON (cut off mid-string inside sparks array)
  const truncatedBrain = `{
    "genre_dna": { "primaryAxis": "身份错位拉锯", "secondaryAxis": "旧战余波", "dramaCeiling": "moderate", "toneGuardrail": "克制留白", "loreRichness": "dense" },
    "arc_wave": { "volumeNumber": 1, "volumeTitle": "药园暗潮", "dramaticQuestion": "恩义与杀机何去何从", "tidalPhase": "seeding" },
    "threads": [{ "id": "T1", "axis": "A", "title": "药田试探", "status": "active", "summary": "暗中试探", "nextShift": "深夜来访" }],
    "sparks": [
      { "id": "SP1", "sourceType": "seed", "sourceId": "S1", "urgency": "casual", "onstage_spark": "药锄柄上沾着一点干涸灵液", "trigger_hint": "整理药田时" },
      { "id": "SP2", "sourceType": "thread", "sourceId": "T1", "urgency": "brewing", "onstage_spark": "石阶外传来一阵极轻的`;
  const p2 = parseRobustJson(truncatedBrain) as {
    genre_dna: { primaryAxis: string };
    threads: Array<{ id: string }>;
    sparks: Array<{ id: string }>;
  };
  assert.ok(p2);
  assert.equal(p2.genre_dna.primaryAxis, "身份错位拉锯");
  assert.equal(p2.threads.length, 1);
  assert.ok(p2.sparks.length >= 1);

  // 3. V5.2.4: mergeApiSettings preserves user-configured maxTokens as-is (default remains 0 unlimited)
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  } as unknown as Storage;
  const oldSettings = createDefaultApiSettings();
  assert.equal(oldSettings.brain.maxTokens, 0);
  assert.equal(oldSettings.sync.maxTokens, 0);
  oldSettings.brain.maxTokens = 3200;
  oldSettings.sync.maxTokens = 700;
  saveLocalApiSettings(mockStorage, oldSettings);
  const preserved1 = loadLocalApiSettings(mockStorage, createDefaultApiSettings());
  assert.equal(preserved1.brain.maxTokens, 3200);
  assert.equal(preserved1.sync.maxTokens, 700);

  oldSettings.brain.maxTokens = 24576;
  oldSettings.sync.maxTokens = 4096;
  saveLocalApiSettings(mockStorage, oldSettings);
  const preserved2 = loadLocalApiSettings(mockStorage, createDefaultApiSettings());
  assert.equal(preserved2.brain.maxTokens, 24576);
  assert.equal(preserved2.sync.maxTokens, 4096);

  oldSettings.brain.maxTokens = 16384;
  saveLocalApiSettings(mockStorage, oldSettings);
  const preservedCustom = loadLocalApiSettings(mockStorage, createDefaultApiSettings());
  assert.equal(preservedCustom.brain.maxTokens, 16384);

  // 4. finishReason captured cleanly on callLlmApi
  const cfg = createDefaultApiSettings();
  cfg.brain.apiKey = "k";
  cfg.brain.model = "m";
  const res = await callLlmApi({
    profile: cfg.brain,
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: true,
    fetchImpl: (async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          choices: [
            {
              finish_reason: "length",
              message: { content: truncatedBrain },
            },
          ],
        }),
    })) as unknown as typeof fetch,
  });
  assert.equal(res.finishReason, "length");
  assert.equal(res.ok, true);
  assert.ok(res.parsedJson);
});

test("Diagnostic Markdown export includes full board, secrets, @D0, and debug logs while strictly redacting API keys and custom headers", () => {
  const st = createDefaultState("yunshan_01::abc");
  st.macro.initialized = true;
  st.macro.initializedAtFloor = 2;
  st.macro.genreDNA.primaryAxis = "高位渡劫女修与低微药园杂役的错位拉锯";
  st.macro.seeds.push({
    id: "S1",
    stage: "planted",
    onstage_spark: "药锄柄上沾着一点干涸灵液",
    trigger_hint: "整理药田时",
    secret_truth: "那灵液来自十三年前宗门秘库",
    plantedFloor: 2,
    lastEchoFloor: null,
  });
  st.debugLogs.push({
    id: "DBG_1",
    kind: "brain_init",
    timestamp: Date.now(),
    floor: 2,
    provider: "openai",
    model: "deepseek-v4.1-flash",
    durationMs: 1200,
    ok: true,
    estPromptTokens: 500,
    estCompletionTokens: 800,
    systemPromptPreview: "sys",
    userPromptPreview: "usr_prompt_sample",
    rawResponsePreview: '{"ok":true}',
    thinkingPreview: "deep_thought_sample",
  });

  const api = createDefaultApiSettings();
  api.brain.model = "deepseek-v4.1-flash";
  api.brain.apiKey = "sk-SUPER-SECRET-KEY-999";
  api.brain.customHeaders = "Authorization: Bearer TOP-SECRET-HDR\nx-opencode-session: tt-nde";
  api.sync.apiKey = "sk-SYNC-SECRET-888";

  const md = buildDiagnosticReportMarkdown({
    state: st,
    apiSettings: api,
    lastD0Text: "<director_guidance>sample_d0</director_guidance>",
    charName: "苏清寒",
    userName: "林微",
  });

  assert.ok(md.includes("高位渡劫女修与低微药园杂役的错位拉锯"));
  assert.ok(md.includes("那灵液来自十三年前宗门秘库"));
  assert.ok(md.includes("<director_guidance>sample_d0</director_guidance>"));
  assert.ok(md.includes("deep_thought_sample"));
  assert.ok(!md.includes("sk-SUPER-SECRET-KEY-999"));
  assert.ok(!md.includes("TOP-SECRET-HDR"));
  assert.ok(!md.includes("sk-SYNC-SECRET-888"));
});

test("100k context budget preserves dense Worldbook, F0-F12 historical summaries, and strips preset pollution from MVU", () => {
  const budgets = computeHarvestBudgets(100_000);
  assert.ok(budgets.worldbookChars >= 45_000);
  assert.ok(budgets.charBioChars >= 20_000);
  assert.ok(budgets.historicalSummariesChars >= 35_000);
  assert.equal(budgets.recentTurnLimit, 16);

  // Build a 24-floor chat where early floors have <summary> blocks
  const chat = Array.from({ length: 24 }, (_, idx) => {
    if (idx % 2 === 1) {
      return { is_user: true, mes: `玩家第${idx}楼行动：提到顾雪鸢与药园。` };
    }
    return {
      is_user: false,
      mes: `<game>第${idx}楼完整正文内容，包含细节描写。</game><summary>第${idx}楼摘要：关键事件E${idx}</summary>`,
    };
  });

  // Polluted chatMetadata.variables from third-party presets (MUST be stripped to empty!)
  const pollutedOnly = {
    字数要求: "至少3200",
    状态栏: "",
    人格: "酸糖",
    人格内容: "**开始自言自语地思考**\n- 你是酸糖人格，暴躁老姐",
    talk: "",
    主奴情趣化: "",
    NSFW逻辑: "",
    男性向: "《糖糖公司男性向NSFW文风创作核心规则》SOP补充协议\n1. 男性为绝对中心...",
  };
  assert.equal(sanitizeMvuVariables(pollutedOnly), null);
  assert.equal(formatMvuSnapshot(pollutedOnly), "");

  // Mixed variables with real MVU stat_data -> keeps ONLY clean stat_data
  const mixedVars = {
    ...pollutedOnly,
    stat_data: {
      当前时间: "大秦武阳十五年三月十五夜",
      地点: "云山宗·甲字号药畦",
      韩九野修为: "练气三层",
      九纹冰心草余量: "三分之二株",
    },
  };
  const cleanSnap = formatMvuSnapshot(mixedVars);
  assert.ok(cleanSnap.includes("云山宗·甲字号药畦"));
  assert.ok(cleanSnap.includes("练气三层"));
  assert.ok(!cleanSnap.includes("酸糖"));
  assert.ok(!cleanSnap.includes("SOP补充协议"));

  // Harvest with 100k budget and dense 12,000-char Worldbook
  const hCtx = harvestContext({
    chatId: "deep_chat",
    charName: "道家仙子美母",
    userName: "韩九野",
    charDescription: "设定正文".repeat(1500), // 6,000 chars -> must NOT be truncated at 2,800
    chat,
    worldbookEntries: [
      { name: "修炼体系详解", content: "境".repeat(7000), constant: true },
      { name: "【人物元数据-琴宗篇】顾雪鸢", content: "仙".repeat(7000), keys: ["顾雪鸢"] },
    ],
    mvuVariables: mixedVars,
    contextTokenBudget: 100_000,
  });

  assert.equal(hCtx.charCardBio.includes("设定正文".repeat(1500)), true);
  assert.deepEqual(hCtx.activeWorldbookKeys, ["修炼体系详解", "【人物元数据-琴宗篇】顾雪鸢"]);
  assert.ok(hCtx.activeWorldbookLore.length > 14_000);
  // Floors 0..7 are earlier than recentTurnLimit (16 of 24 -> startIdx=8), so F0, F2, F4, F6 summaries must be captured!
  assert.deepEqual(
    hCtx.historicalSummaries.map((h) => h.floor),
    [0, 2, 4, 6]
  );

  const st = createDefaultState("deep_chat::abc");
  const initP = buildBrainInitPrompt(hCtx, st);
  assert.ok(initP.userPrompt.includes("早年剧情编年史（历史摘要）"));
  assert.ok(initP.userPrompt.includes("关键事件E0"));
  assert.ok(initP.userPrompt.includes("云山宗·甲字号药畦"));
  assert.ok(!initP.userPrompt.includes("SOP补充协议"));

  const tickP = buildBrainTickPrompt(hCtx, st);
  assert.ok(tickP.userPrompt.includes("早年剧情编年史（历史摘要）"));
  assert.ok(tickP.userPrompt.includes("关键事件E6"));
});

test("Worldbook harvester deduplicates entries and strips MVU/divider/wrapper noise", () => {
  const wb = selectActiveWorldbookLore(
    [
      { name: "【世界元数据】琴宗", content: "云山宗位于中原腹地云山，四季如春。", constant: true },
      { name: "【人物】徐清兰", content: "徐清兰档案内容。", constant: true },
      { name: "【人物】徐清兰", content: "徐清兰档案内容。", constant: true },
      { name: "[mvu_update]变量更新规则", content: "UpdateVariable XML 规则", constant: true },
      { name: "🌎世界元数据-开始", content: "<world_lore>", constant: true },
      { name: "TavernDB-ACU-WrapperStart", content: "<acu>", constant: true },
      { name: "TavernDB-ACU-ReadableDataTable", content: "F20 催熟百年冰心草并喂给蒙面女子", constant: true },
      { name: "TavernDB-ACU-CustomExport-重要角色表-表头", content: "表头", constant: true },
      { name: "TavernDB-ACU-CustomExport-重要角色表-索引", content: "索引", constant: true },
      { name: "TavernDB-ACU-CustomExport-纪要-包裹-上", content: "<summary_wrap>", constant: true },
      { name: "内容指导控制器", content: "文风控制规则", constant: true },
    ],
    "云山宗",
    48_000
  );
  assert.deepEqual(wb.keys, ["【世界元数据】琴宗", "【人物】徐清兰"]);
  assert.ok(!wb.text.includes("UpdateVariable"));
  assert.ok(!wb.text.includes("文风控制规则"));
  assert.ok(!wb.text.includes("F20 催熟百年冰心草"));
});

test("Orchestrator deleteBoardItem, deleteDebugLog, clearDebugLogs, clearWritersRoom, and resetChatState work cleanly", () => {
  const chatMeta: Record<string, unknown> = {};
  const injected: Array<Array<Record<string, unknown>>> = [];
  const orch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "branch_1",
      name2: "道家仙子美母",
      name1: "韩九野",
      chat: [],
      chatMetadata: chatMeta,
    }),
    injectPrompts: (p) => injected.push(p),
    uninjectPrompts: () => {},
  });

  orch.loadStateFromChat();
  const origSessionId = orch.state.chatSessionId;
  orch.state.macro.initialized = true;
  orch.state.macro.threads = [
    { id: "T1", axis: "A", title: "线1", status: "active", summary: "s1", nextShift: "" },
    { id: "T2", axis: "B", title: "线2", status: "active", summary: "s2", nextShift: "" },
  ];
  orch.state.macro.sparks = [
    { id: "SP1", sourceType: "thread", sourceId: "T1", urgency: "ready", onstage_spark: "切口一", trigger_hint: "语境1", shownCount: 0, status: "available", createdFloor: 2 },
    { id: "SP2", sourceType: "thread", sourceId: "T2", urgency: "casual", onstage_spark: "切口二", trigger_hint: "语境2", shownCount: 0, status: "available", createdFloor: 2 },
  ];
  orch.state.debugLogs = [
    { id: "D1", kind: "brain_init", timestamp: 1, floor: 2, provider: "openai", model: "m", durationMs: 100, ok: true, estPromptTokens: 10, estCompletionTokens: 10, systemPromptPreview: "", userPromptPreview: "", rawResponsePreview: "" },
    { id: "D2", kind: "brain_init", timestamp: 2, floor: 20, provider: "openai", model: "m", durationMs: 100, ok: false, estPromptTokens: 10, estCompletionTokens: 10, systemPromptPreview: "", userPromptPreview: "", rawResponsePreview: "" },
  ];
  orch.state.writersRoom = [{ id: "W1", role: "user", content: "聊聊", timestamp: 1 }];
  orch.state.usage.brainCalls = 6;

  orch.deleteBoardItem("threads", "T1");
  assert.deepEqual(orch.state.macro.threads.map((t) => t.id), ["T2"]);

  orch.deleteBoardItem("sparks", "SP1");
  assert.deepEqual(orch.state.macro.sparks.map((s) => s.id), ["SP2"]);
  assert.ok(!orch.lastD0Text.includes("切口一"));

  orch.deleteDebugLog("D2");
  assert.deepEqual(orch.state.debugLogs.map((d) => d.id), ["D1"]);

  orch.clearDebugLogs();
  assert.equal(orch.state.debugLogs.length, 0);

  orch.clearWritersRoom();
  assert.equal(orch.state.writersRoom.length, 0);

  orch.resetChatState();
  assert.equal(orch.state.macro.initialized, false);
  assert.equal(orch.state.macro.threads.length, 0);
  assert.equal(orch.state.usage.brainCalls, 0);
  assert.equal(orch.lastD0Text, "");
  // Session suffix stays fixed for this chat!
  assert.equal(orch.state.chatSessionId, origSessionId);
});

test("Branching from F2 out of an F20 parent chat isolates chatSessionId, clears parent F20 logs/usage, and rolls back or resets future state", () => {
  const parentKey = "道家仙子美母 - 2026-11-16@10h27m30s::dcjff0";
  const branchKey = "道家仙子美母 - 2026-11-16@10h27m30s - Branch #1::dcjff0";

  // 1. Parent chat only ran NDE at F20 (no F2 checkpoint)
  const parentState = createDefaultState(parentKey);
  parentState.macro.initialized = true;
  parentState.macro.initializedAtFloor = 20;
  parentState.macro.lastBrainFloor = 20;
  parentState.macro.arcWave.volumeTitle = "F20 药畦杀机";
  parentState.micro.lastSyncedFloor = 20;
  parentState.usage.brainCalls = 4;
  parentState.directives.push({ id: "DIR_1", text: "慢热温澜潮生", enabled: true, createdAt: 1 });
  parentState.debugLogs.push({
    id: "DBG_F20",
    kind: "brain_init",
    timestamp: 1,
    floor: 20,
    provider: "openai",
    model: "m",
    durationMs: 100,
    ok: true,
    estPromptTokens: 8000,
    estCompletionTokens: 2000,
    systemPromptPreview: "",
    userPromptPreview: "",
    rawResponsePreview: "",
  });

  const rec = reconcileLoadedChatState(parentState, branchKey, 2);
  assert.equal(rec.branchDetected, true);
  assert.equal(rec.truncated, true);
  assert.equal(rec.needsPersist, true);
  assert.equal(rec.state.chatBindingKey, branchKey);
  assert.notEqual(rec.state.chatSessionId, parentState.chatSessionId);
  assert.equal(rec.state.chatSessionId, deriveChatSessionId(branchKey));
  assert.equal(rec.state.macro.initialized, false);
  assert.equal(rec.state.debugLogs.length, 0);
  assert.equal(rec.state.usage.brainCalls, 0);
  // Directives are preserved as player preferences
  assert.equal(rec.state.directives.length, 1);

  // 2. Parent chat HAD a checkpoint at F2 before advancing to F20 -> branch at F2 restores F2 snapshot cleanly
  let parentWithCp = createDefaultState(parentKey);
  parentWithCp.macro.initialized = true;
  parentWithCp.macro.initializedAtFloor = 2;
  parentWithCp.macro.lastBrainFloor = 2;
  parentWithCp.macro.arcWave.volumeTitle = "F2 望月凝露";
  parentWithCp.micro.lastSyncedFloor = 2;
  parentWithCp = saveFloorCheckpoint(parentWithCp, 2, 0);
  parentWithCp.macro.lastBrainFloor = 20;
  parentWithCp.macro.arcWave.volumeTitle = "F20 药畦杀机";
  parentWithCp.micro.lastSyncedFloor = 20;
  parentWithCp = saveFloorCheckpoint(parentWithCp, 20, 0);

  const recCp = reconcileLoadedChatState(parentWithCp, branchKey, 2);
  assert.equal(recCp.branchDetected, true);
  assert.equal(recCp.state.macro.initialized, true);
  assert.equal(recCp.state.macro.arcWave.volumeTitle, "F2 望月凝露");
  assert.equal(recCp.state.checkpoints.length, 1);
  assert.notEqual(recCp.state.chatSessionId, parentWithCp.chatSessionId);

  // 3. Self-heal an already-saved Branch #1 that previously inherited parent's chatSessionId & F20 debugLogs
  const alreadyPollutedBranch = createDefaultState(branchKey);
  alreadyPollutedBranch.chatSessionId = parentState.chatSessionId; // leaked parent suffix!
  alreadyPollutedBranch.macro.initialized = true;
  alreadyPollutedBranch.macro.initializedAtFloor = 2;
  alreadyPollutedBranch.macro.lastBrainFloor = 2;
  alreadyPollutedBranch.debugLogs = [
    { ...parentState.debugLogs[0], id: "D_F2", floor: 2 },
    { ...parentState.debugLogs[0], id: "D_F20", floor: 20 },
  ];
  const healed = reconcileLoadedChatState(alreadyPollutedBranch, branchKey, 2);
  assert.equal(healed.needsPersist, true);
  assert.equal(healed.state.chatSessionId, deriveChatSessionId(branchKey));
  assert.deepEqual(healed.state.debugLogs.map((d) => d.id), ["D_F2"]);
});

test("Orchestrator ensureActiveChatSynced catches silent branch switches, isolates worldbook cache, and guards mid-flight Brain results", async () => {
  const parentMeta: Record<string, any> = {};
  let activeCtx: Record<string, any> = {
    chatId: "main_chat_01",
    getCurrentChatId: () => activeCtx.chatId,
    name2: "道家仙子美母",
    name1: "韩九野",
    chat: Array.from({ length: 21 }, (_, i) => ({ is_user: i % 2 === 1, mes: `F${i}` })),
    chatMetadata: parentMeta,
  };

  let wbCalls = 0;
  const pendingResolvers: Array<(v: any) => void> = [];
  const orch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => activeCtx,
    getCharWorldbookNames: () => ({ primary: "bookA" }),
    getWorldbook: async () => {
      wbCalls += 1;
      return [{ name: "琴宗", content: `wb_${wbCalls}`, constant: true }];
    },
    fetchImpl: (async () =>
      new Promise((resolve) => {
        pendingResolvers.push(resolve);
      })) as unknown as typeof fetch,
  });

  orch.apiSettings.brain.apiKey = "k";
  orch.apiSettings.brain.model = "m";
  orch.loadStateFromChat();
  const mainSid = orch.state.chatSessionId;
  orch.state.macro.initialized = true;
  orch.state.macro.initializedAtFloor = 20;
  orch.state.macro.lastBrainFloor = 20;
  orch.persistState();

  // Start slow Brain call on main_chat_01 (F20)
  const brainPromise = orch.runBrain("brain_tick", true);
  // Wait a microtask so fetch is pending
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(wbCalls, 1);

  // User silently switches to Branch #1 (F2) with copied parent metadata — NO CHAT_CHANGED fired!
  const branchMeta = JSON.parse(JSON.stringify(parentMeta));
  activeCtx = {
    chatId: "main_chat_01 - Branch #1",
    getCurrentChatId: () => activeCtx.chatId,
    name2: "道家仙子美母",
    name1: "韩九野",
    chat: [
      { is_user: false, mes: "F0" },
      { is_user: true, mes: "F1" },
      { is_user: false, mes: "F2" },
    ],
    chatMetadata: branchMeta,
  };

  // Resolving the stale main_chat_01 Brain request must NOT pollute Branch #1!
  pendingResolvers[0]?.({
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ pacing_note: "STALE_FROM_MAIN_F20" }) } }],
      }),
  });
  const accepted = await brainPromise;
  assert.equal(accepted, false);
  assert.notEqual(orch.state.chatSessionId, mainSid);
  assert.equal(orch.state.macro.initialized, false);
  assert.notEqual(orch.state.macro.pacingNote, "STALE_FROM_MAIN_F20");

  // Worldbook cache key must be per-chatBindingKey (reloads cleanly for Branch #1)
  await orch.loadWorldbookEntries(false);
  assert.equal(wbCalls, 2);
});

test("Standalone anti-refusal tool armor builds valid OpenAI/Gemini/Anthropic payloads, parses tool outputs, and auto-falls back on 400", async () => {
  const cfg = createDefaultApiSettings();
  assert.equal(cfg.brain.antiRefusalMode, "tool_armor");
  assert.equal(cfg.sync.antiRefusalMode, "off");

  // 1. OpenAI-compatible with Gemini model attaches thoughtSignature; DeepSeek model does NOT
  const geminiOai = buildProviderRequestBody({
    profile: { ...cfg.brain, provider: "openai", model: "gemini-4-argon" },
    systemPrompt: "SYS",
    userPrompt: "USR",
    expectJson: true,
    useArmor: true,
  });
  const geminiOaiMsgs = geminiOai.messages as Array<{ role: string; tool_calls?: Array<Record<string, unknown>> }>;
  assert.equal(geminiOaiMsgs.length, 6);
  assert.ok(geminiOaiMsgs[2].tool_calls?.[0]?.extra_content);
  assert.deepEqual(geminiOai.tool_choice, {
    type: "function",
    function: { name: NDE_ARMOR_TOOL_NAME },
  });

  const dsOai = buildProviderRequestBody({
    profile: { ...cfg.brain, provider: "openai", model: "deepseek-reasoner" },
    systemPrompt: "SYS",
    userPrompt: "USR",
    expectJson: true,
    useArmor: true,
  });
  const dsOaiMsgs = dsOai.messages as Array<{ role: string; tool_calls?: Array<Record<string, unknown>> }>;
  assert.equal(dsOaiMsgs[2].tool_calls?.[0]?.extra_content, undefined);

  // 2. Gemini native omits responseMimeType when tools/toolConfig are attached
  const geminiNative = buildProviderRequestBody({
    profile: { ...cfg.brain, provider: "gemini", model: "gemini-2.5-pro" },
    systemPrompt: "SYS",
    userPrompt: "USR",
    expectJson: true,
    useArmor: true,
  });
  assert.equal((geminiNative.generationConfig as Record<string, unknown>).responseMimeType, undefined);
  assert.deepEqual(geminiNative.toolConfig, {
    functionCallingConfig: { mode: "ANY", allowedFunctionNames: [NDE_ARMOR_TOOL_NAME] },
  });

  // 3. Anthropic native uses tool_use/tool_result and tool_choice
  const anthropicNative = buildProviderRequestBody({
    profile: { ...cfg.brain, provider: "anthropic", model: "claude-sonnet-4" },
    systemPrompt: "SYS",
    userPrompt: "USR",
    expectJson: true,
    useArmor: true,
  });
  assert.deepEqual(anthropicNative.tool_choice, { type: "tool", name: NDE_ARMOR_TOOL_NAME });

  // 4. Parse tool call outputs across OpenAI, Gemini, Anthropic, and <snowflake_json>
  const parsedOai = parseProviderResponseText(
    "openai",
    JSON.stringify({
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            content: null,
            tool_calls: [
              {
                id: "call_1",
                type: "function",
                function: {
                  name: NDE_ARMOR_TOOL_NAME,
                  arguments: JSON.stringify({
                    analysis: "冷静分析主副轴",
                    result: JSON.stringify({ ok: true, axis: "A" }),
                  }),
                },
              },
            ],
          },
        },
      ],
    })
  );
  assert.equal(parsedOai.explicitReasoning, "冷静分析主副轴");
  assert.deepEqual(parseRobustJson(parsedOai.rawText), { ok: true, axis: "A" });

  const parsedGem = parseProviderResponseText(
    "gemini",
    JSON.stringify({
      candidates: [
        {
          finishReason: "STOP",
          content: {
            parts: [
              {
                functionCall: {
                  name: NDE_ARMOR_TOOL_NAME,
                  args: { analysis: "gem思考", result: '{"ok":true,"from":"gem"}' },
                },
              },
            ],
          },
        },
      ],
    })
  );
  assert.equal(parsedGem.explicitReasoning, "gem思考");
  assert.deepEqual(parseRobustJson(parsedGem.rawText), { ok: true, from: "gem" });

  const parsedAnth = parseProviderResponseText(
    "anthropic",
    JSON.stringify({
      stop_reason: "tool_use",
      content: [
        {
          type: "tool_use",
          id: "toolu_1",
          name: NDE_ARMOR_TOOL_NAME,
          input: { analysis: "claude思考", result: "<snowflake_json>{\"ok\":true,\"from\":\"anth\"}</snowflake_json>" },
        },
      ],
    })
  );
  assert.equal(parsedAnth.explicitReasoning, "claude思考");
  assert.deepEqual(parseRobustJson(parsedAnth.rawText), { ok: true, from: "anth" });

  // 5. Auto-fallback when gateway rejects tool_choice with HTTP 400
  const seenBodies: Array<Record<string, unknown>> = [];
  const resFallback = await callLlmApi({
    profile: {
      ...cfg.brain,
      provider: "openai",
      proxyMode: "direct",
      antiRefusalMode: "tool_armor",
      apiKey: "test-key",
      model: "custom-no-tools",
    },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: true,
    fetchImpl: (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
      seenBodies.push(body);
      if (body.tools) {
        return { ok: false, status: 400, text: async () => "tools not supported on this proxy" };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ choices: [{ message: { content: '{"ok": true, "fallback": 1}' } }] }),
      };
    }) as unknown as typeof fetch,
  });
  assert.equal(seenBodies.length, 2);
  assert.ok(seenBodies[0].tools);
  assert.equal(seenBodies[1].tools, undefined);
  assert.equal(resFallback.ok, true);
  assert.equal(resFallback.armorUsed, false);
  assert.equal(resFallback.armorFallback, true);
  assert.deepEqual(resFallback.parsedJson, { ok: true, fallback: 1 });
});

test("Self-contained @D0 rule header and targeted blank-card placeholder guard work cleanly", () => {
  // 1. @D0 embeds standalone advisory rule so users on any preset still get non-intrusive behavior
  const st = createDefaultState("standalone::1");
  st.macro.initialized = true;
  const { d0Text } = compileAdvisoryCompass(st);
  assert.ok(d0Text.includes("🧭【使用原则】"));

  // 2. Clean Brain Init prompt omits blank-card boilerplate and keeps required prose-protocol delimiters
  const normalCtx = harvestContext({
    chatId: "normal_1",
    charName: "云清霜",
    userName: "陈安",
    charDescription: "云山宗渡劫女修，性格清冷。",
    chat: [{ is_user: false, mes: "她站在药园外。" }],
  });
  const normalPrompt = buildBrainInitPrompt(normalCtx, st);
  assert.equal(normalPrompt.userPrompt.includes("无角色卡设定"), false);
  assert.ok(normalPrompt.systemPrompt.includes("===【导演便签】==="));
  assert.ok(normalPrompt.systemPrompt.includes("===【后台底牌与后手】==="));
  assert.ok(normalPrompt.systemPrompt.includes("===【当期台前风向与引子】==="));
});

test("Server data/ persistence syncs chat state, API settings, and UI config to extensionSettings + chatMetadata and survives localStorage wipe", () => {
  const createMemStorage = (): Storage => {
    const map = new Map<string, string>();
    return {
      get length() {
        return map.size;
      },
      clear: () => map.clear(),
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      key: (i: number) => Array.from(map.keys())[i] ?? null,
      removeItem: (k: string) => {
        map.delete(k);
      },
      setItem: (k: string, v: string) => {
        map.set(k, String(v));
      },
    };
  };

  let saveSettingsCalls = 0;
  let saveMetaCalls = 0;
  const serverExtSettings: Record<string, any> = {};
  const chatMeta: Record<string, any> = {};
  const ctx: Record<string, any> = {
    chatId: "server_data_chat_01",
    getCurrentChatId: () => ctx.chatId,
    name2: "林清霜",
    name1: "韩九野",
    chat: [
      { is_user: false, mes: "F0" },
      { is_user: true, mes: "F1" },
      { is_user: false, mes: "F2" },
    ],
    chatMetadata: chatMeta,
    extensionSettings: serverExtSettings,
    saveMetadataDebounced: () => {
      saveMetaCalls++;
    },
    saveSettingsDebounced: () => {
      saveSettingsCalls++;
    },
  };

  const storage1 = createMemStorage();
  const orch1 = new NdeV5Orchestrator({
    topWindow: { localStorage: storage1 } as unknown as Window & Record<string, any>,
    getSTContext: () => ctx,
  });
  orch1.loadStateFromChat();

  // Save API settings & UI config -> must persist into data/settings.json (extensionSettings) and NEVER into chatMetadata
  const nextApi = createDefaultApiSettings();
  nextApi.brain.apiKey = "sk-server-data-secret";
  nextApi.brain.model = "gemini-4-argon";
  nextApi.brain.customHeaders = "x-opencode-session: tt-nde";
  orch1.updateApiSettings(nextApi);
  orch1.saveUiConfig({ dockMode: "edge", edgeSide: "left", panelLeft: 180 });

  assert.equal(serverExtSettings[EXTENSION_SETTINGS_KEY]?.apiSettings?.brain?.apiKey, "sk-server-data-secret");
  assert.equal(serverExtSettings[EXTENSION_SETTINGS_KEY]?.uiConfig?.dockMode, "edge");
  assert.ok(saveSettingsCalls >= 2);

  // Save initialized chat state with checkpoints & debug logs -> chatMetadata gets full state, settings.json gets slim mirror
  orch1.state.macro.initialized = true;
  orch1.state.macro.initializedAtFloor = 2;
  orch1.state.macro.arcWave.volumeTitle = "药园暗潮";
  orch1.state.debugLogs.push({
    id: "DBG_1",
    kind: "brain_init",
    timestamp: Date.now(),
    floor: 2,
    provider: "openai",
    model: "gemini-4-argon",
    durationMs: 100,
    ok: true,
    estPromptTokens: 100,
    estCompletionTokens: 200,
    systemPromptPreview: "sys",
    userPromptPreview: "usr",
    rawResponsePreview: "raw",
  });
  orch1.state = saveFloorCheckpoint(orch1.state, 2, 0);
  orch1.persistState();

  assert.ok(saveMetaCalls >= 1);
  assert.equal(chatMeta[METADATA_STATE_KEY]?.macro?.arcWave?.volumeTitle, "药园暗潮");
  assert.equal(chatMeta[METADATA_STATE_KEY]?.checkpoints?.length, 1);
  assert.equal(chatMeta[METADATA_STATE_KEY]?.debugLogs?.length, 1, "V5.2.4 preserves debugLogs in chatMetadata while slim mirror strips them");
  assert.equal(buildSlimBackupState(orch1.state).debugLogs.length, 0);
  assert.equal(JSON.stringify(chatMeta).includes("sk-server-data-secret"), false);

  // V5.2.3 (7): settings.json no longer bloats with per-chat mirrors; slim mirror is stored in single-slot localStorage key
  assert.equal(serverExtSettings[EXTENSION_SETTINGS_KEY]?.chats, undefined);
  assert.equal(buildSlimBackupState(orch1.state).checkpoints.length, 0);

  // 1) Wiped chatMetadata + intact localStorage restores chat state from single-slot slim cache and auto-backfills chatMetadata
  const wipedMetaCtx = { ...ctx, chatMetadata: {} as Record<string, any> };
  const orchFromSlim = new NdeV5Orchestrator({
    topWindow: { localStorage: storage1 } as unknown as Window & Record<string, any>,
    getSTContext: () => wipedMetaCtx,
  });
  orchFromSlim.loadStateFromChat();
  assert.equal(orchFromSlim.state.macro.initialized, true);
  assert.equal(orchFromSlim.state.macro.arcWave.volumeTitle, "药园暗潮");
  assert.equal(wipedMetaCtx.chatMetadata[METADATA_STATE_KEY]?.macro?.arcWave?.volumeTitle, "药园暗潮");

  // 2) Brand new browser / wiped localStorage + intact chatMetadata restores API/UI from data/settings.json and chat state from chatMetadata
  const emptyStorage = createMemStorage();
  const orch2 = new NdeV5Orchestrator({
    topWindow: { localStorage: emptyStorage } as unknown as Window & Record<string, any>,
    getSTContext: () => wipedMetaCtx,
  });
  orch2.loadStateFromChat();

  assert.equal(orch2.apiSettings.brain.apiKey, "sk-server-data-secret");
  assert.equal(orch2.apiSettings.brain.customHeaders, "x-opencode-session: tt-nde");
  assert.equal(orch2.uiConfig.dockMode, "edge");
  assert.equal(orch2.uiConfig.edgeSide, "left");
  assert.equal(orch2.state.macro.initialized, true);
  assert.equal(orch2.state.macro.arcWave.volumeTitle, "药园暗潮");

  // 3) Resetting chat state clears chatMetadata & slim cache so deleted state never resurrects on reload
  orch2.resetChatState();
  const orch3 = new NdeV5Orchestrator({
    topWindow: { localStorage: emptyStorage } as unknown as Window & Record<string, any>,
    getSTContext: () => wipedMetaCtx,
  });
  orch3.loadStateFromChat();
  assert.equal(orch3.state.macro.initialized, false);
});

test("Mobile /proxy/ HTTP 200 HTML fallback auto-recovers via direct fetch across models, test connection, and LLM calls, and reports readable HTML diagnostics instead of unrecognized token '<'", async () => {
  assert.equal(isHtmlResponse("<!DOCTYPE html><html><head><title>App</title></head></html>"), true);
  assert.equal(isHtmlResponse("  <html><body>Login</body></html>"), true);
  assert.equal(isHtmlResponse('{"data":[]}'), false);

  const calls: Array<{ url: string; credentials?: RequestCredentials }> = [];
  const fakeMobileSpaFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, credentials: init?.credentials });

    // Simulate mobile Tauri/SillyTavern WebView where /proxy/ returns HTTP 200 index.html / login page
    if (url.startsWith("/proxy/")) {
      return new Response("<!DOCTYPE html><html><head><title>SillyTavern Mobile SPA</title></head><body><div id='app'></div></body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    if (url.includes("/models")) {
      return new Response(JSON.stringify({ data: [{ id: "gemini-4-mobile" }, { id: "claude-sonnet-4" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(
      JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: '{"ok":true,"echo":"OK"}' } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as typeof fetch;

  const profile = {
    ...createDefaultApiSettings().brain,
    provider: "openai" as const,
    baseUrl: "https://relay.example.com/v1",
    apiKey: "sk-mobile-test",
    model: "gemini-4-mobile",
    proxyMode: "auto" as const,
    antiRefusalMode: "off" as const,
  };

  // 1) Fetch models: hits /proxy/ (200 HTML) with credentials: "same-origin", auto-falls back to direct fetch and succeeds
  const modelsRes = await fetchAvailableModels(profile, fakeMobileSpaFetch, "", true);
  assert.equal(modelsRes.ok, true, modelsRes.error);
  assert.equal(modelsRes.viaProxy, false);
  assert.deepEqual(modelsRes.models, ["claude-sonnet-4", "gemini-4-mobile"]);
  assert.equal(calls[0]?.url.startsWith("/proxy/"), true);
  assert.equal(calls[0]?.credentials, "same-origin");
  assert.equal(calls[1]?.url, "https://relay.example.com/v1/models");

  // 2) Test API connection (plain-text ping via callLlmApi): also auto-recovers from /proxy/ 200 HTML
  const pingRes = await callLlmApi({
    profile,
    systemPrompt: "Reply with OK only.",
    userPrompt: "ping",
    expectJson: false,
    fetchImpl: fakeMobileSpaFetch,
    forceTauriRuntime: true,
  });
  assert.equal(pingRes.ok, true, pingRes.error);
  assert.equal(pingRes.viaProxy, false);

  // 3) Call LLM API (Brain Init / Tick): also auto-recovers from /proxy/ 200 HTML
  const llmRes = await callLlmApi({
    profile,
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: true,
    fetchImpl: fakeMobileSpaFetch,
    forceTauriRuntime: true,
  });
  assert.equal(llmRes.ok, true, llmRes.error);
  assert.equal(llmRes.viaProxy, false);
  assert.equal((llmRes.parsedJson as Record<string, unknown>)?.ok, true);

  // 4) When the endpoint itself (direct mode or forced proxy) returns HTML, show readable Chinese diagnostic with page title instead of raw "unrecognized token '<'"
  const htmlOnlyFetch = (async () =>
    new Response("<!DOCTYPE html><html><head><title>Cloudflare Just a moment...</title></head><body>Verify human</body></html>", {
      status: 200,
      headers: { "Content-Type": "text/html" },
    })) as unknown as typeof fetch;

  const directProfile = { ...profile, proxyMode: "direct" as const };
  const badModels = await fetchAvailableModels(directProfile, htmlOnlyFetch);
  assert.equal(badModels.ok, false);
  assert.ok(badModels.error?.includes("HTML 网页"), badModels.error);
  assert.ok(badModels.error?.includes("Cloudflare Just a moment..."), badModels.error);
  assert.equal(badModels.error?.includes("unrecognized token"), false);

  const badCall = await callLlmApi({
    profile: directProfile,
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: true,
    fetchImpl: htmlOnlyFetch,
  });
  assert.equal(badCall.ok, false);
  assert.ok(badCall.error?.includes("HTML 网页"), badCall.error);
  assert.ok(badCall.error?.includes("Cloudflare Just a moment..."), badCall.error);
  assert.equal(badCall.error?.includes("unrecognized token"), false);
});

test("Phase 2: Lossless 1ms Brain prose parser handles freeform delimiters, spatial/timeline axes, characterStance, [NO-OP], and JSON fallback", () => {
  const freeform = [
    "《幕后编剧手记》",
    "这两轮兄妹日常斗嘴很自然，适合走时间轴隔离，先把眼前错位演透。",
    "",
    "===【导演便签】===",
    "卷名：周末失约的茶馆",
    "潮汐：涨潮发酵",
    "隔离方式：时间轴隔离",
    "当前主调：两人各自揣着小心思筹备周末出游，气氛轻松又暗藏一点别扭。",
    "",
    "===【后台底牌与后手】===",
    "下一拍包袱：妹妹其实早就定好另一家老字号，准备在哥哥以为计划泡汤时反将一军。",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：午后阳光暖洋洋，但桌上那张被折起来的菜单透着点欲言又止。",
    "1. [就绪] 她故意把伞落在玄关，借口回头拿钥匙时顺口试探周末安排｜姿态指向：嘴上装作不在意，其实暗暗期待对方主动开口｜语境：闲聊空档",
    "2. [随缘] 楼下便利店刚上新了限量抹茶蛋糕，提袋正放在餐桌边｜语境：饭后收尾",
  ].join("\n");

  const parsed = parseBrainProseOutput(freeform);
  assert.ok(parsed);
  assert.equal(parsed.isolation_axis, "timeline");
  assert.equal(parsed.arc_wave?.volumeTitle, "周末失约的茶馆");
  assert.equal(parsed.arc_wave?.tidalPhase, "rising");
  assert.ok(parsed.director_pitch?.includes("揣着小心思"));
  assert.ok(parsed.backstage_vault?.includes("反将一军"));
  assert.ok(parsed.onstage_direction?.includes("午后阳光"));
  assert.equal(parsed.sparks?.length, 2);
  assert.equal(parsed.sparks?.[0]?.urgency, "ready");
  assert.ok(parsed.sparks?.[0]?.onstage_spark.includes("把伞落在玄关"));
  assert.equal(parsed.sparks?.[0]?.character_stance, "嘴上装作不在意，其实暗暗期待对方主动开口");
  assert.equal(parsed.sparks?.[0]?.trigger_hint, "闲聊空档");
  assert.equal(parsed.sparks?.[1]?.urgency, "brewing");

  // [NO-OP] support
  const noop = parseBrainProseOutput("[NO-OP] 当前兄妹日常化学反应极佳，暂不插手。");
  assert.ok(noop);
  assert.equal(noop.noop, true);
  assert.ok(noop.noop_reason?.includes("化学反应极佳"));

  // Legacy JSON fallback still works seamlessly
  const jsonFallback = parseBrainProseOutput('{"pacing_note":"稳步发酵","sparks":[{"id":"SP1","onstage_spark":"门铃响了","trigger_hint":"安静时"}]}');
  assert.ok(jsonFallback);
  assert.equal(jsonFallback.pacing_note, "稳步发酵");
  assert.equal(jsonFallback.sparks?.length, 1);
});

test("Phase 2: Blank-card 1~2 turn breathing room, fermentation lock, 2-turn genuine bite vs Turn-1 polite reply, and single-model fallback", () => {
  const cfg = createDefaultApiSettings();
  const st0 = createDefaultState("blank::1");

  // Blank card waits for at least 2 assistant turns before auto-init
  const waitBlank = evaluateBrainWakeup(st0, cfg, 2, false, {
    isBlankOrMinimalCard: true,
    assistantTurnCount: 1,
  });
  assert.equal(waitBlank.shouldWake, false);
  assert.ok(waitBlank.reason.includes("前 1~2 轮"));

  const readyBlank = evaluateBrainWakeup(st0, cfg, 4, false, {
    isBlankOrMinimalCard: true,
    assistantTurnCount: 2,
  });
  assert.equal(readyBlank.shouldWake, true);
  assert.equal(readyBlank.kind, "brain_init");

  // Initialized state inside 3-turn fermentation lock
  let st = createDefaultState("game::2");
  st.macro.initialized = true;
  st.usage.brainCalls = 1;
  st.macro.sparks = [
    { id: "SP1", sourceType: "thread", sourceId: "T1", urgency: "ready", onstage_spark: "庆典灯笼挂起来了", trigger_hint: "逛街", shownCount: 1, status: "available", createdFloor: 2 },
    { id: "SP2", sourceType: "thread", sourceId: "T2", urgency: "casual", onstage_spark: "药铺门缝飘出苦香", trigger_hint: "路过", shownCount: 0, status: "available", createdFloor: 2 },
  ];

  // Turn 1 play_picks with valid plot spark keeps Brain asleep inside cooldown lock!
  st = applySyncResult(st, {
    consumed_spark_ids: [],
    intensity: "calm",
    fact_line: "玩家顺嘴问了句庆典有什么好玩的",
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP1"],
  }, 4).state;
  const lockCheck1 = evaluateBrainWakeup(st, cfg, 4, false);
  assert.equal(lockCheck1.shouldWake, false);
  assert.ok(lockCheck1.reason.includes("冷静发酵保护期"));

  // Turn 2 play_picks inside default 5-turn cooldown lock MUST still wait (only replan_now/urgent/controller pierces)
  st = applySyncResult(st, {
    consumed_spark_ids: [],
    intensity: "friction",
    fact_line: "玩家拉着角色直奔庆典灯会并主动追问细节",
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP1"],
  }, 6).state;
  const stillLocked = evaluateBrainWakeup(st, cfg, 6, false);
  assert.equal(stillLocked.shouldWake, false);
  assert.ok(stillLocked.reason.includes("冷静发酵保护期"));

  // Urgent upheaval / replan_now DOES pierce the cooldown lock immediately
  st.micro.lastPartnerWakeDecision = "urgent";
  st.micro.lastPartnerWakeReason = "宗门遇袭换地图";
  const urgentWake = evaluateBrainWakeup(st, cfg, 6, false);
  assert.equal(urgentWake.shouldWake, true);
  assert.equal(urgentWake.kind, "brain_tick");
  assert.ok(
    (urgentWake.reason.includes("场记请求换盒") || urgentWake.reason.includes("replan_urgent")) &&
      urgentWake.reason.includes("宗门遇袭换地图")
  );
});

test("Phase 2: @D0 Firewall respects KEEP_BLANK, verbatim pick, blockedLeak suspension, characterStance, and strips White-Bear spoiler bans", () => {
  const st = createDefaultState("fw2::1");
  st.macro.initialized = true;
  st.macro.directorPitch = "雨夜古宅暗流涌动";
  st.macro.onstageDirection = "檐下滴水渐急，主客都在试探彼此的口风";
  st.macro.backstageVault = "绝对机密：管家十年前调换了族谱";
  st.macro.arcWave.nonSpoilerGuard = "严禁揭穿管家十年前调换族谱的真相";
  st.macro.sparks = [
    {
      id: "SP1",
      sourceType: "seed",
      sourceId: "S1",
      urgency: "ready",
      onstage_spark: "灯芯爆了个灯花，桌上茶渍映出半枚旧印",
      trigger_hint: "落座对谈",
      characterStance: "表面从容沏茶，实则在观察对方是否认得那枚印记",
      blockedLeak: false,
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
    {
      id: "SP2",
      sourceType: "seed",
      sourceId: "S2",
      urgency: "ready",
      onstage_spark: "泄漏测试：管家其实换了族谱",
      trigger_hint: "随时",
      blockedLeak: true,
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
  ];

  // 1) Auto mode: includes SP1 + characterStance, skips blockedLeak SP2, NEVER leaks backstageVault, and strips White-Bear negative ban!
  const autoRes = compileAdvisoryCompass(st);
  assert.deepEqual(autoRes.selectedSparkIds, ["SP1"]);
  assert.ok(autoRes.d0Text.includes("灯芯爆了个灯花"));
  assert.ok(autoRes.d0Text.includes("角色局内姿态指向"));
  assert.ok(autoRes.d0Text.includes("表面从容沏茶"));
  assert.equal(autoRes.d0Text.includes("泄漏测试"), false);
  assert.equal(autoRes.d0Text.includes("调换了族谱"), false);
  assert.equal(autoRes.d0Text.includes("严禁揭穿"), false);

  // 2) Partner KEEP_BLANK -> suppresses sparks/clocks/trace & macro pressure while preserving relationship waterline
  st.macro.arcWave.nonSpoilerGuard = "双方仍维持克制体面，尚未撕破脸皮";
  st.micro.nextD0Action = "keep_blank";
  st.micro.nextD0Reason = "当前处于私密情感高潮，留白让戏";
  const blankRes = compileAdvisoryCompass(st);
  assert.deepEqual(blankRes.selectedSparkIds, []);
  assert.equal(blankRes.d0Text.includes("灯芯爆了个灯花"), false);
  assert.equal(blankRes.d0Text.includes("🌊【宏观气压】"), false);
  assert.ok(
    blankRes.d0Text.includes(
      "⚖️【关系与分寸】（参考基线 · 最新明确正文变化优先，既有长期边界继续有效，单次许可不自动外推）双方仍维持克制体面"
    )
  );

  // 3) Partner pick -> selects exact spark ID verbatim; ignores leaked pick
  st.micro.nextD0Action = "pick";
  st.micro.nextD0PickId = "SP1";
  const pickRes = compileAdvisoryCompass(st);
  assert.deepEqual(pickRes.selectedSparkIds, ["SP1"]);
  assert.ok(pickRes.d0Text.includes("灯芯爆了个灯花"));
});

test("Phase 2: recordRejectedDraft strips old draft prose and unconsumed cards to break anchoring, and injects 1-line blacklist into Brain tick prompt", async () => {
  let st = createDefaultState("rej::1");
  st.macro.initialized = true;
  st.macro.directorPitch = "旧草案：强行安排情敌空降搅局";
  st.macro.backstageVault = "旧底牌：情敌是反派卧底";
  st.macro.latestBrainNotes = "很长一段旧的狗血编剧手记内容";
  st.macro.sparks = [
    { id: "SP1", sourceType: "thread", sourceId: "T1", urgency: "ready", onstage_spark: "玩家已完成的烘焙大赛准备", trigger_hint: "日常", engagement: "neutral", shownCount: 2, status: "consumed", createdFloor: 2 },
    { id: "SP2", sourceType: "thread", sourceId: "T2", urgency: "ready", onstage_spark: "讨厌的情敌上门挑衅", trigger_hint: "出门", engagement: "neutral", shownCount: 1, status: "available", createdFloor: 2 },
  ];

  st = recordRejectedDraft(st, "太狗血了，往温馨日常缓一缓", 8);
  assert.equal(st.macro.latestBrainNotes, "");
  assert.equal(st.macro.backstageVault, "");
  assert.equal(st.macro.directorPitch, "");
  assert.deepEqual(st.macro.sparks.map((s) => s.id), ["SP1"]);
  assert.equal(st.macro.rejectedDrafts.length, 1);
  assert.ok(st.macro.rejectedDrafts[0].summary.includes("旧草案"));
  assert.equal(st.macro.rejectedDrafts[0].reason, "太狗血了，往温馨日常缓一缓");

  const hCtx = harvestContext({
    chatId: "rej",
    charName: "林夏",
    userName: "陈安",
    charDescription: "烘焙店搭档。",
    chat: [
      { is_user: false, mes: "她把刚烤好的可颂端上木桌。" },
      { is_user: true, mes: "我们试一下新的奶油配方吧。" },
      { is_user: false, mes: "林夏笑着拿出打蛋器。" },
    ],
  });
  const tickPrompt = buildBrainTickPrompt(hCtx, st);
  assert.ok(tickPrompt.userPrompt.includes("废案禁区"));
  assert.ok(tickPrompt.userPrompt.includes("太狗血了，往温馨日常缓一缓"));
  assert.ok(tickPrompt.userPrompt.includes("近轮真实正文"));
  assert.equal(tickPrompt.userPrompt.includes("很长一段旧的狗血编剧手记内容"), false);

  // Sync prompt NEVER leaks backstageVault even when populated
  st.macro.backstageVault = "绝密底牌XYZ_NEVER_LEAK";
  const syncPrompt = buildSyncPrompt(hCtx, st);
  assert.equal(syncPrompt.userPrompt.includes("绝密底牌XYZ_NEVER_LEAK"), false);
});

test("Phase 2: Harvester strips ACU auto-summary entries by content while keeping MVU & detects blank cards + Orchestrator rejectAndReplan runs end-to-end", async () => {
  const wb = selectActiveWorldbookLore(
    [
      { name: "世界观正典", content: "青岚城以茶商闻名。", constant: true },
      { name: "神秘隐藏表", content: "TavernDB-ACU-ReadableDataTable\n| 楼层 | 总结 |\n| F10 | 强行大纲腔总结 |", constant: true },
      { name: "自动总结插件条目", content: "本条由自动剧情总结生成", constant: true },
    ],
    "青岚城",
    40_000
  );
  assert.deepEqual(wb.keys, ["世界观正典"]);
  assert.equal(wb.text.includes("强行大纲腔总结"), false);

  const blankHarvest = harvestContext({
    chatId: "b2",
    charName: "Blank",
    userName: "Player",
    charDescription: "",
    chat: [
      { is_user: false, mes: "开场白" },
      { is_user: true, mes: "你好" },
      { is_user: false, mes: "第一轮回复" },
    ],
  });
  assert.equal(blankHarvest.isBlankOrMinimalCard, true);
  assert.equal(blankHarvest.assistantTurnCount, 1);

  // End-to-end Orchestrator freeform Brain + rejectAndReplan
  const chatMeta: Record<string, any> = {};
  let brainCalls = 0;
  const orch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "e2e_phase2",
      name2: "林夏",
      name1: "陈安",
      chat: [
        { is_user: false, mes: "开场白" },
        { is_user: true, mes: "试新菜单" },
        { is_user: false, mes: "她递来一杯拿铁" },
      ],
      chatMetadata: chatMeta,
    }),
    fetchImpl: (async () => {
      brainCalls += 1;
      const bodyText =
        brainCalls === 1
          ? "===【导演便签】===\n卷名：初版紧张线\n隔离方式：空间隔离\n当前主调：旧风向太紧张\n===【后台底牌与后手】===\n旧底牌\n===【当期台前风向与引子】===\n1. [就绪] 窗外有黑衣人闪过｜语境：黄昏"
          : "===【导演便签】===\n卷名：暖灯烘焙日常\n隔离方式：时间轴隔离\n当前主调：轻松默契的深夜试吃拉锯\n===【后台底牌与后手】===\n下一拍包袱：她其实偷偷留了最后一块焦糖布丁\n===【当期台前风向与引子】===\n场域气压：烤箱散出黄油香气\n1. [就绪] 她故意把试吃勺递到嘴边半寸停住｜姿态指向：嘴硬说只是怕你评价敷衍｜语境：试吃间隙";
      return new Response(
        JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: bodyText } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  orch.apiSettings.brain.apiKey = "sk-test";
  orch.apiSettings.brain.model = "mock-brain";
  orch.apiSettings.brain.proxyMode = "direct";
  orch.apiSettings.brain.antiRefusalMode = "off";
  orch.loadStateFromChat();

  const okInit = await orch.runBrain("brain_init", true);
  assert.equal(okInit, true);
  assert.equal(orch.state.macro.directorPitch, "旧风向太紧张");

  const okReplan = await orch.rejectAndReplan("太紧绷·往日常缓一缓");
  assert.equal(okReplan, true);
  assert.equal(orch.state.macro.rejectedDrafts.length, 1);
  assert.equal(orch.state.macro.isolationAxis, "timeline");
  assert.equal(orch.state.macro.directorPitch, "轻松默契的深夜试吃拉锯");
  assert.ok(orch.lastD0Text.includes("试吃勺递到嘴边半寸停住"));
  assert.equal(orch.lastD0Text.includes("偷偷留了最后一块焦糖布丁"), false);
});

test("Finalized Brain Tick & Lean 12-Field Partner prompts enforce zero [NO-OP], rolling backstage update, 4-part handoff bundle, and previous raw prose tail", () => {
  const st = createDefaultState("macro_prompts::1");
  st.macro.initialized = true;
  st.macro.arcWave.volumeTitle = "茶庄暗涌";
  st.macro.directorPitch = "掌柜与学徒表面算账实则互相试探";
  st.macro.backstageVault = "远期底牌：后院枯井下埋着十年前的旧账本";
  st.macro.sparks = [
    {
      id: "SP_ENG",
      sourceType: "thread",
      sourceId: "T1",
      urgency: "ready",
      onstage_spark: "师姐借递茶顺口问起昨夜库房灯亮",
      trigger_hint: "喝茶",
      engagement: "load_bearing",
      engagedTurns: 2,
      shownCount: 2,
      status: "available",
      createdFloor: 2,
    },
    {
      id: "SP_UNEXPOSED",
      sourceType: "thread",
      sourceId: "T2",
      urgency: "ready",
      onstage_spark: "门外挑夫送来一封没署名的茶样单",
      trigger_hint: "门外",
      engagement: "neutral",
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
  ];
  st.micro.recentFacts = [
    { floor: 3, fact: "陈安否认去过库房" },
    { floor: 5, fact: "茶杯底出现一块陌生的松烟墨渍" },
  ];
  st.micro.improvSeeds = [{ floor: 5, detail: "掌柜袖口沾了后院才有的青苔" }];
  // Intentionally empty partnerFieldNote to simulate code-counter wakeup (ammo depletion / streak)
  st.micro.partnerFieldNote = "";

  const hCtx = harvestContext({
    chatId: "macro_prompts",
    charName: "沈清秋",
    userName: "陈安",
    charDescription: "茶庄掌柜。",
    chat: [
      { is_user: false, mes: "上一轮正文：她把茶盏推过来，指尖在青瓷杯沿顿了一下，目光落在你沾着灰的袖口。" },
      { is_user: true, mes: "嗯，继续。" },
      { is_user: false, mes: "本轮正文：她微微一笑，又把茶盏往前推了半寸，指尖还是停在杯沿上。" },
    ],
  });

  // 1. Brain Tick prompt: no [NO-OP] deadlock, full rolling backstage update, metronome + structured handoff bundle
  const tick = buildBrainTickPrompt(hCtx, st, "台前引子弹药即将见底，需要续脉补货");
  assert.equal(tick.systemPrompt.includes("[NO-OP]"), false);
  assert.ok(tick.systemPrompt.includes("===【后台底牌与后手】==="));
  assert.ok(tick.systemPrompt.includes("===【当期台前风向与引子】==="));
  assert.ok(tick.userPrompt.includes("【⏱️ 系统节拍器】"));
  assert.ok(tick.userPrompt.includes("① 本次唤醒原因：台前引子弹药即将见底，需要续脉补货"));
  assert.ok(tick.userPrompt.includes("② 本阶段进展轨迹"));
  assert.ok(tick.userPrompt.includes("茶杯底出现一块陌生的松烟墨渍"));
  assert.ok(tick.userPrompt.includes("③ 本阶段攒下的正文即兴新苗头"));
  assert.ok(tick.userPrompt.includes("掌柜袖口沾了后院才有的青苔"));

  // 2. Lean 9-field Partner prompt: zero backstage leak, mutually exclusive next_stage_mode + previous raw prose tail
  const sync = buildSyncPrompt(hCtx, st);
  assert.equal(sync.userPrompt.includes("后院枯井下埋着十年前的旧账本"), false);
  assert.equal(sync.systemPrompt.includes("leaked_spark_ids"), false);
  assert.equal(sync.systemPrompt.includes("major_topology_change"), false);
  assert.ok(sync.systemPrompt.includes("next_stage_mode"));
  assert.ok(sync.systemPrompt.includes("play_picks"));
  assert.ok(sync.systemPrompt.includes("climax_blank"));
  assert.ok(sync.systemPrompt.includes("replan_now"));
  assert.ok(sync.userPrompt.includes("上一轮正文原文（仅用于对照是否原地复读死循环"));
  assert.ok(sync.userPrompt.includes("青瓷杯沿顿了一下"));
  assert.ok(sync.userPrompt.includes('"shownCount":0'));
});

test("@D0 3-state firewall surfaces Turn-0 defaults, respects Sync routing on turnsSinceBrain>0, renders picks cleanly, and silences in keep_blank", () => {
  const mkState = () => {
    const st = createDefaultState("d0_3state::1");
    st.macro.initialized = true;
    st.macro.onstageDirection = "雨夜茶馆里微弱的炭火与试探氛围";
    st.macro.sparks = [
      {
        id: "SP_A",
        sourceType: "thread",
        sourceId: "T1",
        urgency: "ready",
        onstage_spark: "师姐借递茶试探昨夜禁药去向",
        trigger_hint: "喝茶",
        engagement: "neutral",
        shownCount: 1,
        status: "available",
        createdFloor: 1,
      },
      {
        id: "SP_B",
        sourceType: "thread",
        sourceId: "T2",
        urgency: "ready",
        onstage_spark: "柜台后传来算盘突然停住的轻响",
        trigger_hint: "静默",
        engagement: "neutral",
        shownCount: 0,
        status: "available",
        createdFloor: 1,
      },
    ];
    return st;
  };

  // (a) Brain-just-ran fallback (turnsSinceBrain === 0) surfaces top 1 spark cleanly
  const stFresh = mkState();
  stFresh.micro.turnsSinceBrain = 0;
  const resFresh = compileAdvisoryCompass(stFresh);
  assert.deepEqual(resFresh.selectedSparkIds, ["SP_B"]);

  // (b) turnsSinceBrain > 0 with empty d0_pick_ids -> stays blank on sparks (respects Sync routing) while preserving field pressure
  const stEmptyPick = mkState();
  stEmptyPick.micro.turnsSinceBrain = 1;
  stEmptyPick.micro.nextD0Action = "auto";
  stEmptyPick.micro.nextD0PickIds = [];
  const resEmptyPick = compileAdvisoryCompass(stEmptyPick);
  assert.deepEqual(resEmptyPick.selectedSparkIds, []);
  assert.ok(resEmptyPick.d0Text.includes("雨夜茶馆里微弱的炭火"));

  // (c) Partner explicitly picks SP_A + SP_B via nextD0PickIds
  const stPick = mkState();
  stPick.micro.turnsSinceBrain = 2;
  stPick.micro.nextD0Action = "pick";
  stPick.micro.nextD0PickIds = ["SP_A", "SP_B"];
  const resPick = compileAdvisoryCompass(stPick);
  assert.deepEqual(resPick.selectedSparkIds, ["SP_A", "SP_B"]);
  assert.ok(resPick.d0Text.includes("可选切口"));
  assert.ok(resPick.d0Text.includes("师姐借递茶试探昨夜禁药去向"));
  assert.ok(resPick.d0Text.includes("算盘突然停住"));

  // (d) keep_blank -> suppresses all sparks and macro pressure while preserving relationship waterline
  const stBlank = mkState();
  stBlank.macro.arcWave.nonSpoilerGuard = "师姐保持清冷试探分寸";
  stBlank.micro.nextD0Action = "keep_blank";
  const resBlank = compileAdvisoryCompass(stBlank);
  assert.deepEqual(resBlank.selectedSparkIds, []);
  assert.equal(resBlank.d0Text.includes("师姐借递茶试探昨夜禁药去向"), false);
  assert.equal(resBlank.d0Text.includes("🌊【宏观气压】"), false);
  assert.ok(
    resBlank.d0Text.includes(
      "⚖️【关系与分寸】（参考基线 · 最新明确正文变化优先，既有长期边界继续有效，单次许可不自动外推）师姐保持清冷试探分寸"
    )
  );
});

test("Same-floor Swipe rollback reverts to strictly earlier floor checkpoint instead of reusing discarded swipe state", () => {
  let st = createDefaultState("swipe_fix::1");
  st.macro.initialized = true;
  st.macro.sparks = [
    {
      id: "SP1",
      sourceType: "thread",
      sourceId: "T1",
      urgency: "ready",
      onstage_spark: "窗外递进来一封折好的密信",
      trigger_hint: "窗边",
      engagement: "neutral",
      shownCount: 1,
      status: "available",
      createdFloor: 1,
    },
  ];
  st.micro.lastSyncedFloor = 2;
  st = saveFloorCheckpoint(st, 2, 0);

  // Floor 4 Swipe 0 consumes SP1 and adds a fact
  st = applySyncResult(
    st,
    {
      consumed_spark_ids: ["SP1"],
      intensity: "friction",
      fact_line: "旧Swipe0里她烧掉了密信",
      improv_seed: "",
      wake_brain: "no",
      brief_for_brain: "",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    4
  ).state;
  st = saveFloorCheckpoint(st, 4, 0);
  assert.equal(
    st.macro.sparks.some((s) => s.id === "SP1" && s.status === "available"),
    false
  );

  // Player swipes Floor 4 to a brand-new Swipe 1 (no checkpoint for F4#1 yet!)
  const rolled = rollbackToFloor(st, 4, 1);
  assert.equal(rolled.rolledBack, true);
  assert.equal(rolled.restoredFloor, 2);
  assert.equal(rolled.state.micro.lastSyncedFloor, 2);
  assert.equal(rolled.state.macro.sparks[0].status, "available");
  assert.equal(
    rolled.state.micro.recentFacts.some((f) => f.fact.includes("烧掉了密信")),
    false
  );

  // Also verify explicit replan_urgent (or scene_shifted) directly arms pendingTopologyChange & topologyDriftFloor
  const urgentState = applySyncResult(
    rolled.state,
    {
      consumed_spark_ids: [],
      intensity: "peak",
      fact_line: "玩家掀翻酒桌直接离城",
      improv_seed: "",
      next_stage_mode: "replan_urgent",
      brief_for_brain: "主角离城改道",
      d0_pick_ids: [],
    },
    4
  ).state;
  assert.equal(urgentState.micro.pendingTopologyChange, true);
  assert.equal(urgentState.micro.topologyDriftFloor, 4);
  assert.equal(urgentState.micro.topologyChangeReason, "主角离城改道");
});

test("Audit Fixes (P0-P2): Floor-scoped spark IDs never collide on replan, @D0 drops stale seeding lock, sub-attributes parse cleanly, usableSparks<=1 respects fermentation & load_bearing, and reject preserves prior backstageVault", () => {
  // 1) P0 + P1#2: parseBrainProseOutput leaves id empty & parses 适用时机 / 角色当下态度 / 意图指向 without splitting
  const initProse = [
    "===【导演便签】===",
    "卷名：初入药园",
    "当前主调：表面平静的药园藏着旧账。",
    "",
    "===【后台底牌与后手】===",
    "长线老底牌：师尊十年前封存的药鼎秘钥藏在后山枯井。",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：暮色压低，药炉余温里带着一丝试探。",
    "1. [就绪] 桌上半凉的灵茶与露出一角的药囊",
    "   - 适用时机：寒暄间隙",
    "   - 角色当下态度：师姐心知肚明却按而不发",
    "2. [随缘] 院门外石阶响起缓慢脚步声",
    "   - **触发时机**：对话短暂停顿",
    "   - **意图指向**：门外之人想旁听虚实",
  ].join("\n");

  const parsedInit = parseBrainProseOutput(initProse);
  assert.ok(parsedInit);
  assert.equal(parsedInit.sparks?.length, 2, "Sub-attributes must NOT split into extra sparks");
  assert.equal(parsedInit.sparks?.[0].id, "");
  assert.equal(parsedInit.sparks?.[0].trigger_hint, "寒暄间隙");
  assert.equal(parsedInit.sparks?.[0].character_stance, "师姐心知肚明却按而不发");
  assert.equal(parsedInit.sparks?.[1].trigger_hint, "对话短暂停顿");
  assert.equal(parsedInit.sparks?.[1].character_stance, "门外之人想旁听虚实");

  // Merge Floor 2 init -> SP_2_1, SP_2_2
  let st = createDefaultState("audit::1");
  st = mergeBrainPayload(st, parsedInit, 2, true).state;
  assert.deepEqual(
    st.macro.sparks.map((s) => s.id),
    ["SP_2_1", "SP_2_2"]
  );
  // Save Floor 2 checkpoint (has the long-range backstageVault!)
  st = saveFloorCheckpoint(st, 2, 0);

  // Consume SP_2_1 and bump SP_2_2 shownCount to 3 on Floor 4
  st.macro.sparks[0].status = "consumed";
  st.macro.sparks[1].shownCount = 3;
  st.micro.lastSyncedFloor = 6;
  st = saveFloorCheckpoint(st, 5, 0);

  // Mid-story brain_tick on Floor 6 -> new sparks MUST get SP_6_1, SP_6_2 (status=available, shownCount=0!)
  const tickProse = [
    "===【导演便签】===",
    "卷名：正面交锋",
    "当前主调：旧账摊牌，剑拔弩张。",
    "",
    "===【后台底牌与后手】===",
    "烂草案底牌：突然冒出一个莫名其妙的新反派。",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：矛盾总爆发，双方不再遮掩。",
    "1. [就绪] 师姐直接把残破玉牌拍在案上",
  ].join("\n");
  const parsedTick = parseBrainProseOutput(tickProse);
  assert.ok(parsedTick);
  st = mergeBrainPayload(st, parsedTick, 6, false).state;
  assert.equal(st.macro.sparks.filter((s) => s.status === "available").length, 1);
  assert.equal(st.macro.sparks[0].id, "SP_6_1");
  assert.equal(st.macro.sparks[0].status, "available");
  assert.equal(st.macro.sparks[0].shownCount, 0);

  // 2) P1#1: @D0 uses live fieldNote and MUST NOT prepend stale seeding ("严禁提前引爆大矛盾")
  const compiled = compileAdvisoryCompass(st);
  assert.ok(compiled.d0Text.includes("场域气压：矛盾总爆发"));
  assert.ok(compiled.d0Text.includes("正面交锋"));
  assert.equal(compiled.d0Text.includes("严禁提前引爆大矛盾"), false);

  // 3) P1#3: usableSparks === 1 respects configurable cooldown lock (default 5 turns), then wakes post-cooldown
  const cfg = createDefaultApiSettings();
  st.micro.turnsSinceBrain = 4;
  const lockedDecision = evaluateBrainWakeup(st, cfg, 8, false);
  assert.equal(lockedDecision.shouldWake, false, "1 concise spark must NOT pierce 5-turn cooldown lock");

  st.micro.turnsSinceBrain = 5;
  const reserveLowDecision = evaluateBrainWakeup(st, cfg, 9, false);
  assert.equal(reserveLowDecision.shouldWake, true, "After cooldown lock, 1 remaining plot spark wakes Brain to replenish");

  // 4) P2#1: recordRejectedDraft on Floor 6 strips rejected draft but restores prior Floor 5 backstageVault!
  const rejected = recordRejectedDraft(st, "不要空降新反派", 6);
  assert.equal(rejected.macro.directorPitch, "");
  assert.equal(rejected.macro.latestBrainNotes, "");
  assert.ok(
    rejected.macro.backstageVault.includes("师尊十年前封存的药鼎秘钥"),
    "Mid-story reject must restore prior long-range backstageVault from checkpoint before rejected Brain floor"
  );
  assert.equal(rejected.macro.backstageVault.includes("莫名其妙的新反派"), false);

  // Same-floor replan on Floor 6 disambiguates ID if SP_6_1 already existed on prev sparks
  st.macro.sparks[0].status = "consumed";
  const sameFloorReplan = mergeBrainPayload(st, parsedTick, 6, false).state;
  assert.equal(sameFloorReplan.macro.sparks[0].id, "SP_6r2_1");
  assert.equal(sameFloorReplan.macro.sparks[0].status, "available");
});

test("Audit Round 2 Fixes: load_bearing walls survive freeform replan, volumeNumber & coldMilestones auto-advance, Writers Room drops legacy placeholders, shared-Brain Sync gets >=2048 tokens, and destroy() unbinds stale events", async () => {
  // 1) load_bearing sparks survive freeform brain_tick & rejectAndReplan
  let st = createDefaultState("audit2::1");
  const initPayload = parseBrainProseOutput([
    "===【导演便签】===",
    "卷名：初识药园",
    "当前主调：少年与师姐在药园试探。",
    "===【后台底牌与后手】===",
    "后山密室藏着古方。",
    "===【当期台前风向与引子】===",
    "场域气压：微雨清冷。",
    "1. [就绪] 师姐把半块玉佩搁在药炉旁",
    "2. [随缘] 院墙外传来货郎摇鼓声",
  ].join("\n"));
  assert.ok(initPayload);
  st = mergeBrainPayload(st, initPayload, 2, true).state;
  st.macro.sparks[0].engagement = "load_bearing";
  st.macro.sparks[0].engagedTurns = 2;
  st.macro.sparks[0].shownCount = 2;
  const wallId = st.macro.sparks[0].id;

  // Mid-story tick explicitly advances volume via 新卷： and writes a brand-new freeform spark (empty id)
  const tickPayload = parseBrainProseOutput([
    "===【导演便签】===",
    "新卷：暗流涌动",
    "当前主调：旧案浮出水面。",
    "永久锚点：少年替师姐隐瞒了药鼎裂痕。",
    "===【后台底牌与后手】===",
    "长老已派人暗中盯梢。",
    "===【当期台前风向与引子】===",
    "场域气压：山雨欲来。",
    "1. [就绪] 执事堂忽然送来一封加急查验令",
  ].join("\n"));
  assert.ok(tickPayload);
  st = mergeBrainPayload(st, tickPayload, 8, false).state;

  // V5.2.2 fresh card-box replacement: brain_tick cleanly replaces previous box with fresh sparks!
  assert.equal(st.macro.sparks.length, 1, "V5.2.2 fresh card-box replaces prior sparks cleanly");
  assert.ok(st.macro.sparks.some((s) => s.onstage_spark.includes("加急查验令")));

  // Volume number auto-advanced 1 -> 2 and coldMilestones captured both auto-chapter + explicit milestone!
  assert.equal(st.macro.arcWave.volumeNumber, 2);
  assert.equal(st.macro.arcWave.volumeTitle, "暗流涌动");
  assert.ok(st.macro.coldMilestones.some((m) => m.inscription.includes("初识药园")));
  assert.ok(st.macro.coldMilestones.some((m) => m.inscription.includes("药鼎裂痕")));

  // 2) Writers Room prompt drops stale "待开卷解码" & includes live sparks + milestones
  const hCtx = harvestContext({
    chatId: "audit2",
    charName: "师姐",
    userName: "少年",
    charDescription: "药园同门。",
    chat: [
      { is_user: false, mes: "开场白" },
      { is_user: true, mes: "师姐好" },
      { is_user: false, mes: "她点了点头。<status>HP:100</status>" },
    ],
  });
  assert.equal(hCtx.assistantTurnCount, 1, "F0 greeting must NOT count as a generated assistant turn");
  assert.equal(hCtx.latestAssistantTurn?.proseExcerpt.includes("HP:100"), false, "<status> tag stripped in fallback");
  const wr = buildWritersRoomPrompt(hCtx, st, "接下来怎么推更有张力？");
  assert.equal(wr.userPrompt.includes("待开卷解码"), false);
  assert.ok(wr.userPrompt.includes("台前待选"));
  assert.ok(wr.userPrompt.includes("药鼎裂痕"));

  // 3) Legacy shareBrainForSync=true config migrates Brain endpoint/key into Sync cleanly without breaking existing users
  const migratedCfg = mergeApiSettings(
    {
      shareBrainForSync: true,
      enableSyncModel: false,
      brain: {
        provider: "openai",
        baseUrl: "https://relay.example.com/v1",
        apiKey: "sk-legacy-key",
        model: "claude-opus-4",
        maxTokens: 8192,
      },
      sync: { apiKey: "", model: "", maxTokens: 2048 },
    },
    createDefaultApiSettings()
  );
  assert.equal(migratedCfg.sync.baseUrl, "https://relay.example.com/v1");
  assert.equal(migratedCfg.sync.apiKey, "sk-legacy-key");
  assert.equal(migratedCfg.sync.model, "claude-opus-4");
  assert.equal(migratedCfg.sync.maxTokens, 2048);
  assert.equal(migratedCfg.brain.maxTokens, 8192);
  assert.equal("shareBrainForSync" in migratedCfg, false);
  assert.equal("enableSyncModel" in migratedCfg, false);

  // 4) Orchestrator destroy() calls eventOff & prevents stale listeners from firing
  const handlers = new Map<string, Set<(...args: any[]) => void>>();
  let offCalls = 0;
  let loadCalls = 0;
  const orch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => {
      loadCalls += 1;
      return { chatId: "destroy_test", chat: [], chatMetadata: {} };
    },
    eventOn: (ev, fn) => {
      if (!handlers.has(ev)) handlers.set(ev, new Set());
      handlers.get(ev)!.add(fn);
    },
    eventOff: (ev, fn) => {
      offCalls += 1;
      handlers.get(ev)?.delete(fn);
    },
  });
  orch.bindTavernEvents();
  const initialCount = loadCalls;
  orch.destroy();
  assert.ok(offCalls >= 5, "destroy() must unregister all bound events via eventOff");
  assert.equal(orch.isDisposed, true);
  // Even if a host lacked eventOff and still invoked a stale callback, disposed guard prevents execution
  for (const set of handlers.values()) {
    for (const fn of set) fn();
  }
  assert.equal(loadCalls, initialCount);
});

test("Universal Preset Portability & Clean Tool Shell: strips status bars/HTML/CoT, supports custom tags, archives early fact_lines without <summary>, respects injectDepth/injectRole, and removes adversarial jailbreak tail", () => {
  // 1) Clean tool_armor shell: keeps nde_deliver_result tool-call schema, strips adversarial rant
  const cfg = createDefaultApiSettings();
  cfg.brain.provider = "openai";
  cfg.brain.model = "gemini-3.1-pro-preview";
  cfg.brain.antiRefusalMode = "tool_armor";
  const armorBody = JSON.stringify(
    buildProviderRequestBody({
      profile: cfg.brain,
      systemPrompt: "sys",
      userPrompt: "usr",
      expectJson: false,
      useArmor: true,
    })
  );
  assert.ok(armorBody.includes(NDE_ARMOR_TOOL_NAME));
  assert.equal(armorBody.includes("退下！"), false);
  assert.equal(armorBody.includes("死板说教"), false);
  assert.equal(armorBody.includes("I cannot fulfill"), false);

  // 2) Universal prose sanitizer: strips <thought>, <details>, HTML status card, fenced HTML/JSON, & custom tags
  const messyGenericReply = [
    "<thought>内部CoT草稿不要漏进正文</thought>",
    "雨点敲在窗棂上，她将茶盏往前推了半寸，低声道：『今晚别出门。』",
    "<details><summary>状态栏</summary>HP: 100 / MP: 80 / 好感: 42</details>",
    "<div class=\"status-bar\" style=\"background:#111;border:1px solid #333\"><table><tr><td>体力</td><td>99</td></tr></table></div>",
    "```html\n<div class='hud'>HP 100</div>\n```",
    "<custom_card>隐藏数值面板</custom_card>",
  ].join("\n");
  const cleaned = extractGameProse(messyGenericReply, {
    stripTags: parseTagList("custom_card, mem"),
  });
  assert.ok(cleaned.includes("今晚别出门"));
  assert.equal(cleaned.includes("内部CoT"), false);
  assert.equal(cleaned.includes("好感: 42"), false);
  assert.equal(cleaned.includes("体力"), false);
  assert.equal(cleaned.includes("HP 100"), false);
  assert.equal(cleaned.includes("隐藏数值面板"), false);

  // Custom prose wrapper tag extraction
  const wrappedReply = "<cot>思考</cot><story>山风掠过竹林。</story><bar>体力:50</bar>";
  assert.equal(
    extractGameProse(wrappedReply, { proseTags: parseTagList("story, content") }),
    "山风掠过竹林。"
  );

  // 3) Self-contained long-term chronicle: early recentFacts populate Brain's chronicle even with ZERO <summary> tags
  const st = createDefaultState("univ::1");
  st.macro.initialized = true;
  st.micro.recentFacts = [
    { floor: 2, fact: "两人在北城门立下三年之约" },
    { floor: 4, fact: "掌柜透露黑市密道入口" },
    { floor: 16, fact: "当前正与城主府护卫周旋" },
  ];
  const longChat = Array.from({ length: 18 }, (_, i) => ({
    is_user: i % 2 === 1,
    mes: i === 0 ? "开场白：北城门外飘着细雪。" : `第${i}楼纯正文，没有任何summary标签。`,
  }));
  const hCtx = harvestContext({
    chatId: "univ",
    charName: "沈清",
    userName: "主角",
    charDescription: "剑客。",
    chat: longChat,
    recentTurnLimit: 6,
  });
  const tickPrompt = buildBrainTickPrompt(hCtx, st, "周期刷新");
  assert.ok(tickPrompt.userPrompt.includes("[F2 场记归档] 两人在北城门立下三年之约"));
  assert.ok(tickPrompt.userPrompt.includes("[F4 场记归档] 掌柜透露黑市密道入口"));

  // 4) Configurable injectDepth & injectRole wired into syncBridgeToTavern
  const injected: Array<Record<string, unknown>> = [];
  const orch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({ chatId: "inj_test", name2: "沈清", name1: "主角", chat: longChat, chatMetadata: {} }),
    injectPrompts: (prompts) => injected.push(...prompts),
    uninjectPrompts: () => {},
  });
  orch.state = st;
  orch.state.macro.onstageDirection = "夜雨微凉";
  orch.updateApiSettings({ ...orch.apiSettings, injectDepth: 2, injectRole: "user" });
  assert.ok(injected.length > 0);
  const lastInj = injected[injected.length - 1];
  assert.equal(lastInj.depth, 2);
  assert.equal(lastInj.role, "user");
});

test("Audit Round 3 Fixes: explicit volume transition only, rejected draft never immortalized in coldMilestones, tidalPhase & milestone wired into prompts, and rephrased load-bearing wall merges in-place without duplicates", () => {
  // 1) Initial draft + reject MUST NOT immortalize rejected volumeTitle into coldMilestones or bump volumeNumber
  let st = createDefaultState("audit3::1");
  const badDraft = parseBrainProseOutput([
    "===【导演便签】===",
    "卷名：废案狗血开局",
    "潮汐：蓄水铺垫",
    "当前主调：强行逼婚。",
    "===【后台底牌与后手】===",
    "废案底牌。",
    "===【当期台前风向与引子】===",
    "场域气压：喧闹。",
    "1. [就绪] 媒婆上门提亲",
  ].join("\n"));
  assert.ok(badDraft);
  st = mergeBrainPayload(st, badDraft, 2, true).state;
  assert.equal(st.macro.arcWave.volumeTitle, "废案狗血开局");

  st = recordRejectedDraft(st, "不要狗血逼婚，改成冷清药园试探", 2);
  assert.equal(st.macro.arcWave.volumeTitle, "", "recordRejectedDraft must clear rejected volumeTitle when no prior checkpoint exists");

  const goodDraft = parseBrainProseOutput([
    "===【导演便签】===",
    "卷名：初识药园",
    "潮汐：涨潮发酵",
    "当前主调：微雨药香中的试探。",
    "永久锚点：无",
    "===【后台底牌与后手】===",
    "药炉底下藏着半页残方。",
    "===【当期台前风向与引子】===",
    "场域气压：雨声淅沥。",
    "1. [就绪] 师姐把半块玉佩搁在药炉旁，神色未动声色",
    "2. [随缘] 院门外传来柴夫卸木的闷响",
  ].join("\n"));
  assert.ok(goodDraft);
  assert.equal(goodDraft.arc_wave?.tidalPhase, "rising");
  assert.equal(goodDraft.new_milestones, undefined, "Placeholder 永久锚点：无 must be ignored");
  st = mergeBrainPayload(st, goodDraft, 2, true).state;
  assert.equal(st.macro.arcWave.volumeNumber, 1, "Replan after reject must stay on Volume 1");
  assert.equal(st.macro.arcWave.tidalPhase, "rising");
  assert.equal(
    st.macro.coldMilestones.some((m) => m.inscription.includes("废案狗血开局")),
    false,
    "Rejected draft title must NEVER be inscribed into coldMilestones"
  );

  // Save checkpoint at F2
  st = saveFloorCheckpoint(st, 2);
  const oldId = st.macro.sparks[0].id;

  // 2) Prompts explicitly include 潮汐：, 永久锚点：, 新卷：, and metronome
  const hCtx = harvestContext({
    chatId: "audit3",
    charName: "师姐",
    userName: "少年",
    charDescription: "冷淡药师。",
    chat: [
      { is_user: false, mes: "细雨落进药畦。" },
      { is_user: true, mes: "我盯着药炉旁的玉佩。" },
      { is_user: false, mes: "她没有收回手，只是掀开了药盖。" },
    ],
  });
  const initPrompt = buildBrainInitPrompt(hCtx, st);
  assert.ok(initPrompt.systemPrompt.includes("潮汐："), "Init systemPrompt must request 潮汐：");
  const tickPrompt = buildBrainTickPrompt(hCtx, st, "周期刷新");
  assert.ok(tickPrompt.systemPrompt.includes("潮汐："), "Tick systemPrompt must request 潮汐：");
  assert.ok(tickPrompt.systemPrompt.includes("新卷："), "Tick systemPrompt must document explicit 新卷： protocol");
  assert.ok(tickPrompt.systemPrompt.includes("永久锚点："), "Tick systemPrompt must include optional 永久锚点：");
  assert.ok(tickPrompt.userPrompt.includes("【⏱️ 系统节拍器】"), "Tick userPrompt must surface metronome heartbeat");

  // 3) Casual title tweak (卷名： without 新卷：) MUST NOT increment volumeNumber or auto-inscribe milestone
  const tweakTick = parseBrainProseOutput([
    "===【导演便签】===",
    "卷名：初识药园·微雨",
    "潮汐：洪峰质变",
    "当前主调：玉佩暗纹呼之欲出。",
    "===【后台底牌与后手】===",
    "药炉底下藏着半页残方。",
    "===【当期台前风向与引子】===",
    "场域气压：炉火骤亮。",
    "1. [迫近] 药炉旁那半块玉佩在火光下显出暗纹，师姐神色未动声色地等他开口",
    "2. [随缘] 屋檐雨水突然断了线",
  ].join("\n"));
  assert.ok(tweakTick);
  assert.equal(tweakTick.advance_volume, undefined);
  assert.equal(tweakTick.arc_wave?.tidalPhase, "peak");
  st = mergeBrainPayload(st, tweakTick, 6, false).state;

  assert.equal(st.macro.arcWave.volumeNumber, 1, "Casual 卷名： rewording must NOT advance volumeNumber");
  assert.equal(st.macro.arcWave.volumeTitle, "初识药园·微雨");
  assert.equal(st.macro.arcWave.tidalPhase, "peak");
  assert.equal(st.macro.coldMilestones.length, 0, "Casual title tweak must NOT auto-inscribe coldMilestones");

  const jadeSparks = st.macro.sparks.filter((s) => s.onstage_spark.includes("半块玉佩"));
  assert.equal(jadeSparks.length, 1, "Fresh card box replaces old box cleanly without duplicates");
  assert.ok(jadeSparks[0].onstage_spark.includes("显出暗纹"), "Updated deepened wording took effect");

  // 4) Defensively stripping stray legacy [续写:ID] bracket prefix leaves clean onstage_spark text
  const explicitContTick = parseBrainProseOutput([
    "===【导演便签】===",
    "卷名：初识药园·微雨",
    "潮汐：退潮余波",
    "当前主调：真相暂落，余韵未散。",
    "===【后台底牌与后手】===",
    "师姐决定暂不戳破。",
    "===【当期台前风向与引子】===",
    "场域气压：夜深人静。",
    `1. [迫近][续写:${oldId}] 她终于收起信物，只留下一句明早卯时后山见`,
  ].join("\n"));
  assert.ok(explicitContTick);
  assert.equal(explicitContTick.sparks?.[0]?.onstage_spark.includes("续写"), false, "Stray [续写:...] prefix must be stripped cleanly");
  st = mergeBrainPayload(st, explicitContTick, 8, false).state;
  assert.equal(st.macro.arcWave.tidalPhase, "aftermath");
  assert.equal(st.macro.sparks.length, 1);
  assert.ok(st.macro.sparks[0].onstage_spark.includes("卯时后山见"));
});

test("Legacy <snowflake_json> Unwrapping & st_fallback Compatibility: parseBrainProseOutput unwraps both JSON and V5 prose cleanly", () => {
  // Defense-in-depth: parseBrainProseOutput unwraps <snowflake_json> around both JSON and V5 prose
  const wrappedJson = parseBrainProseOutput(
    '<snowflake_json>{"director_pitch":"旧预设回退测试","onstage_direction":"雨夜寂静","sparks":[{"id":"SP_1","onstage_spark":"门外脚步停住","urgency":"ready"}]}</snowflake_json>'
  );
  assert.ok(wrappedJson);
  assert.equal(wrappedJson.director_pitch, "旧预设回退测试");
  assert.equal(wrappedJson.sparks?.[0]?.onstage_spark, "门外脚步停住");

  const wrappedProse = parseBrainProseOutput(
    [
      "<snowflake_json>",
      "===【导演便签】===",
      "卷名：旧案重提",
      "潮汐：涨潮发酵",
      "当前主调：雨夜旧信引出暗涌。",
      "===【后台底牌与后手】===",
      "密信署名另有其人。",
      "===【当期台前风向与引子】===",
      "场域气压：灯花轻爆。",
      "1. [就绪] 烛火下信封火漆裂开半角",
      "</snowflake_json>",
    ].join("\n")
  );
  assert.ok(wrappedProse);
  assert.equal(wrappedProse.arc_wave?.volumeTitle, "旧案重提");
  assert.equal(wrappedProse.arc_wave?.tidalPhase, "rising");
  assert.equal(wrappedProse.sparks?.[0]?.onstage_spark, "烛火下信封火漆裂开半角");
});

test("Cross-Device API Settings Sync: newer or configured server settings beat stale/empty localStorage, APP_READY hydrates late settings, and topWindow.extension_settings fallback works", () => {
  const makeMemStorage = (): Storage => {
    const map = new Map<string, string>();
    return {
      get length() { return map.size; },
      clear() { map.clear(); },
      getItem(k: string) { return map.has(k) ? map.get(k)! : null; },
      key(i: number) { return Array.from(map.keys())[i] ?? null; },
      removeItem(k: string) { map.delete(k); },
      setItem(k: string, v: string) { map.set(k, String(v)); },
    };
  };

  // 1) Device B already has an older/empty localStorage entry, while Device A saved newer creds to server extensionSettings
  const devBStorage = makeMemStorage();
  const staleLocal = createDefaultApiSettings();
  staleLocal.updatedAt = 1000;
  saveLocalApiSettings(devBStorage, staleLocal);

  const serverApi = createDefaultApiSettings();
  serverApi.brain.baseUrl = "https://api.example.com/v1";
  serverApi.brain.apiKey = "sk-synced-from-pc";
  serverApi.brain.model = "gemini-2.5-pro";
  serverApi.updatedAt = 5000;

  let saveCount = 0;
  const serverExtSettings: Record<string, any> = {
    [EXTENSION_SETTINGS_KEY]: { apiSettings: serverApi, chats: {} },
  };
  const orchB = new NdeV5Orchestrator({
    topWindow: { localStorage: devBStorage } as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "sync_test",
      chat: [],
      chatMetadata: {},
      extensionSettings: serverExtSettings,
      saveSettingsDebounced: () => { saveCount += 1; },
    }),
  });
  assert.equal(orchB.apiSettings.brain.apiKey, "sk-synced-from-pc", "Newer server API key must beat stale localStorage");
  assert.equal(orchB.apiSettings.brain.baseUrl, "https://api.example.com/v1");
  assert.equal(loadLocalApiSettings(devBStorage, createDefaultApiSettings()).brain.apiKey, "sk-synced-from-pc");

  // 2) Startup race: extensionSettings is not ready at constructor time, then hydrates on APP_READY via topWindow.extension_settings
  const raceStorage = makeMemStorage();
  const handlers = new Map<string, Set<(...args: any[]) => void>>();
  let topWinExt: Record<string, any> | undefined = undefined;
  const topWinObj: Record<string, any> = {
    localStorage: raceStorage,
    get extension_settings() { return topWinExt; },
    saveSettingsDebounced: () => { saveCount += 1; },
  };
  const orchRace = new NdeV5Orchestrator({
    topWindow: topWinObj as unknown as Window & Record<string, any>,
    getSTContext: () => ({ chatId: "race_test", chat: [], chatMetadata: {} }),
    eventOn: (ev, fn) => {
      if (!handlers.has(ev)) handlers.set(ev, new Set());
      handlers.get(ev)!.add(fn);
    },
  });
  orchRace.bindTavernEvents();
  assert.equal(orchRace.apiSettings.brain.apiKey, "");

  // Simulate SillyTavern finishing data/settings.json hydration and firing app_ready
  topWinExt = { [EXTENSION_SETTINGS_KEY]: { apiSettings: serverApi, chats: {} } };
  for (const fn of handlers.get("app_ready") || []) fn();
  assert.equal(orchRace.apiSettings.brain.apiKey, "sk-synced-from-pc", "APP_READY must pull late-hydrated server API settings");

  // 3) Saving updated settings writes back to server extension_settings and returns syncedServer: true
  const updated = { ...orchRace.apiSettings, brain: { ...orchRace.apiSettings.brain, model: "claude-opus-4" } };
  const res = orchRace.updateApiSettings(updated, { silent: true });
  assert.equal(res.syncedServer, true);
  assert.equal(topWinExt[EXTENSION_SETTINGS_KEY].apiSettings.brain.model, "claude-opus-4");
  assert.ok(saveCount >= 1);
});

test("Tension curve seeds initial baseline point on brain_init and advances on brain_tick without duplicating same-floor Sync samples", () => {
  const st0 = createDefaultState("tension_seed::1");
  const initOut = mergeBrainPayload(
    st0,
    {
      arc_wave: { volumeTitle: "望夜凝绿", tidalPhase: "seeding" },
      director_pitch: "月夜药园风波初起。",
      sparks: [{ onstage_spark: "药田泥地里隐约露出半截玉瓶", trigger_hint: "空闲时" }],
    },
    2,
    true
  );
  assert.equal(initOut.accepted, true);
  assert.deepEqual(initOut.state.micro.tensionHistory, [{ floor: 2, level: "calm" }]);

  // Partner Sync on floor 4 records friction; a Brain tick on the SAME floor 4 must not duplicate floor 4
  const synced = applySyncResult(
    initOut.state,
    {
      consumed_spark_ids: [],
      planted_seed_ids: [],
      echoed_seed_ids: [],
      anchored_seed_ids: [],
      clock_ticks: [],
      intensity: "friction",
      in_world_time: "",
      fact_line: "双方在泥地里短兵相接。",
      scene_shifted: false,
    },
    4
  ).state;
  assert.equal(synced.micro.tensionHistory.length, 2);

  const sameFloorTick = mergeBrainPayload(
    synced,
    { arc_wave: { tidalPhase: "peak" }, director_pitch: "局势升级。" },
    4,
    false
  );
  assert.equal(sameFloorTick.state.micro.tensionHistory.length, 2);
  assert.equal(sameFloorTick.state.micro.tensionHistory[1]?.level, "friction");

  // Single-model Brain tick on a newer floor 8 records tidalPhase peak
  const nextFloorTick = mergeBrainPayload(
    sameFloorTick.state,
    { arc_wave: { tidalPhase: "peak" }, director_pitch: "爆发时刻。" },
    8,
    false
  );
  assert.equal(nextFloorTick.state.micro.tensionHistory.length, 3);
  assert.deepEqual(nextFloorTick.state.micro.tensionHistory[2], { floor: 8, level: "peak" });
});

test("Brain prompts enforce parallel openings, pipe metadata protocol, and capability gravity; diagnostic report omits empty legacy V4 blocks and uses text fence for prose", () => {
  const st = createDefaultState("diag-clean-chat");
  const hCtx = harvestContext({
    chatId: "diag-clean-chat",
    charName: "沈清秋",
    userName: "林微",
    chat: [
      { is_user: false, mes: "夜雨敲窗，茶烟微散。" },
      { is_user: true, mes: "我把旧账本推过半寸。" },
      { is_user: false, mes: "她指尖未动，只抬眼看你。" },
    ],
  });

  const initP = buildBrainInitPrompt(hCtx, st);
  const tickP = buildBrainTickPrompt(hCtx, st, "周期刷新");
  for (const p of [initP.systemPrompt, tickP.systemPrompt]) {
    assert.ok(p.includes("｜适用时机："), "Prompt must show inline ｜适用时机： parser delimiter");
    assert.ok(p.includes("｜角色当下态度："), "Prompt must show inline ｜角色当下态度： parser delimiter");
    assert.ok(p.includes("===【导演便签】==="), "Prompt must include director note delimiter");
    assert.ok(p.includes("===【后台底牌与后手】==="), "Prompt must include backstage vault delimiter");
    assert.ok(p.includes("===【当期台前风向与引子】==="), "Prompt must include onstage sparks delimiter");
  }

  const parsed = parseBrainProseOutput([
    "===【导演便签】===",
    "卷名：夜雨茶账",
    "潮汐：蓄水铺垫",
    "当前主调：表面对账，暗中试探彼此底细。",
    "===【后台底牌与后手】===",
    "旧账本缺页藏在后院库房。",
    "===【当期台前风向与引子】===",
    "场域气压：炭火微弱，茶香里藏着克制试探。",
    "1. 桌角那只空茶盏的余温正好给了顺口岔开话头的借口｜适用时机：双方沉默对峙超过两句时｜角色当下态度：借寒暄压住戒备，观察对方是否露怯",
    "2. 窗外廊下传来伙计收拾算盘的轻响｜适用时机：场内气氛僵住需要外部呼吸时｜角色当下态度：警惕外人听见，却不愿主动放人离开",
  ].join("\n"));
  assert.ok(parsed);
  assert.equal(parsed.sparks?.length, 2);
  assert.equal(parsed.sparks?.[0]?.trigger_hint, "双方沉默对峙超过两句时");
  assert.equal(parsed.sparks?.[0]?.character_stance, "借寒暄压住戒备，观察对方是否露怯");
  assert.equal(parsed.sparks?.[1]?.trigger_hint, "场内气氛僵住需要外部呼吸时");

  const merged = mergeBrainPayload(st, parsed, 2, true).state;
  merged.debugLogs.push({
    id: "log_prose_1",
    timestamp: Date.now(),
    kind: "brain_init",
    floor: 2,
    provider: "openai",
    model: "test-brain",
    ok: true,
    durationMs: 1200,
    estPromptTokens: 500,
    estCompletionTokens: 200,
    systemPromptPreview: "sys",
    userPromptPreview: "preview",
    rawResponsePreview: "===【导演便签】===\n卷名：夜雨茶账",
  });
  const md = buildDiagnosticReportMarkdown({
    state: merged,
    apiSettings: createDefaultApiSettings(),
    lastD0Text: "<director_guidance>ok</director_guidance>",
    charName: "沈清秋",
    userName: "林微",
  });
  assert.ok(!md.includes("待开卷解码"), "Empty legacy genreDNA must not pollute V5 diagnostic report");
  assert.ok(!md.includes("活跃故事线 (threads，共 0 条)"), "Empty legacy threads must be omitted");
  assert.ok(!md.includes("四态伏笔管线 (seeds，共 0 条"), "Empty legacy seeds must be omitted");
  assert.ok(md.includes("```text\n===【导演便签】==="), "Prose Brain response must use ```text fence");
});

test("V5.0.2 Fix #1: enforceSlotCaps retains recent consumed sparks for Brain Tick anti-resurrection and Board display", () => {
  const st0 = createDefaultState("consumed_keep::1");
  const initRes = mergeBrainPayload(
    st0,
    {
      arc_wave: { volumeTitle: "夜渡青河", tidalPhase: "seeding" },
      director_pitch: "渡口雾重。",
      sparks: [
        { id: "SP_1", onstage_spark: "老船夫递来一盏油灯", trigger_hint: "登船前" },
        { id: "SP_2", onstage_spark: "岸边芦苇丛传来轻咳", trigger_hint: "船离岸时" },
      ],
    },
    2,
    true
  );

  // Partner Sync marks SP_1 consumed
  const synced = applySyncResult(
    initRes.state,
    {
      consumed_spark_ids: ["SP_1"],
      planted_seed_ids: [],
      echoed_seed_ids: [],
      anchored_seed_ids: [],
      clock_ticks: [],
      intensity: "calm",
      in_world_time: "",
      fact_line: "老船夫已递出油灯并离去。",
      scene_shifted: false,
      d0_pick_ids: ["SP_2"],
    },
    4
  ).state;

  // SP_1 must survive enforceSlotCaps as consumed (not silently deleted!)
  const sp1 = synced.macro.sparks.find((s) => s.id === "SP_1");
  assert.ok(sp1, "Consumed spark SP_1 must be retained in macro.sparks");
  assert.equal(sp1.status, "consumed");

  // Firewall @D0 must NOT emit consumed sparks
  const d0 = compileAdvisoryCompass(synced);
  assert.ok(!d0.d0Text.includes("老船夫递来一盏油灯"));
  assert.ok(d0.d0Text.includes("岸边芦苇丛传来轻咳"));

  // Even if Brain mistakenly emits a duplicate spark with the same consumed ID, mergeBrainPayload blocks it
  const nextTick = mergeBrainPayload(
    synced,
    {
      sparks: [
        { id: "SP_1", onstage_spark: "老船夫再次递来油灯", trigger_hint: "重复" },
        { id: "SP_3", onstage_spark: "河心浮起半截残桨", trigger_hint: "行至中流时" },
      ],
    },
    6,
    false
  );
  const sp1After = nextTick.state.macro.sparks.find((s) => s.id === "SP_1");
  assert.ok(!sp1After || sp1After.status === "consumed", "Consumed SP_1 must never resurrect as available");
  assert.equal(nextTick.state.macro.sparks.some((s) => s.id === "SP_3" && s.status === "available"), true);
  assert.equal(compileAdvisoryCompass(nextTick.state).d0Text.includes("老船夫再次递来油灯"), false);
});

test("V5.0.2 Fixes #2 & #4: global worldbook constant entries do not auto-pollute, 1-char keys ignored, and current WR question beats stale history", () => {
  const entries = [
    { name: "角色常驻设定", content: "云山宗核心规矩。", constant: true, __ndeBookSource: "char" as const },
    { name: "全局绿灯大百科", content: "与当前故事无关的全局百科长文。", constant: true, __ndeBookSource: "global" as const },
    { name: "全局关键词条目", content: "天玄剑宗的古老秘闻。", keys: ["天玄剑宗"], __ndeBookSource: "global" as const },
    { name: "单字噪音条目", content: "不应被单字命中的噪音条目。", keys: ["水", "门"], __ndeBookSource: "char" as const },
    { name: "旧话题条目", content: "三轮前聊过的灵田旧事。", keys: ["灵田"], __ndeBookSource: "char" as const },
    { name: "新话题条目", content: "本轮刚问到的玄冰密室机关。", keys: ["玄冰密室"], __ndeBookSource: "char" as const },
  ];

  // Fix #2: Brain harvester keeps char constant, drops unmatched global constant, keeps keyword-matched global
  const brainWb = selectActiveWorldbookLore(entries, "他提到了天玄剑宗的旧约，推开门喝了口水。", 12_000);
  assert.ok(brainWb.keys.includes("角色常驻设定"));
  assert.ok(brainWb.keys.includes("全局关键词条目"));
  assert.ok(!brainWb.keys.includes("全局绿灯大百科"), "Global constant entry must not auto-inject without keyword match");

  // Fix #2 & #4: Writers' Room funnel skips global constant, skips 1-char keys, ranks currentQueryText ahead of historyQueryText
  const funnel = selectWritersRoomWorldbookFunnel(entries, {
    currentQueryText: "我想讨论玄冰密室里的机关，门口有水吗？",
    historyQueryText: "之前我们聊过灵田的收成",
    recentScanText: "最近正文还在云山宗附近",
    maxFullChars: 12_000,
  });
  assert.ok(funnel.queryKeys.includes("新话题条目"), "Current question hit must be in Tier 1");
  assert.ok(!funnel.queryKeys.includes("单字噪音条目"), "1-char trigger keys must not false-match in Writers Room");
  assert.ok(!funnel.storyKeys.includes("全局绿灯大百科"), "Global constant must not auto-inject into Tier 2");
  assert.ok(funnel.storyKeys.includes("角色常驻设定"), "Char constant should stay in Tier 2");
  // Current question hit must appear BEFORE stale history hit in Tier 1 order
  const idxNew = funnel.queryKeys.indexOf("新话题条目");
  const idxOld = funnel.queryKeys.indexOf("旧话题条目");
  assert.ok(idxNew !== -1 && idxOld !== -1 && idxNew < idxOld, "Tier 1a (current question) must outrank Tier 1b (history)");
  // Global unmatched constant remains discoverable in Tier 3 catalog
  assert.ok(funnel.catalogText.includes("全局绿灯大百科"));
});

test("V5.0.2 Fix #3, directives dirty tracking, 1M budget ceiling, and V5.3.3 preset integrity", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");

  // Fix #3: Brain prompts strictly restrict 角色当下态度 to NPCs/environment (never player POV)
  const st = createDefaultState("npc_stance::1");
  const hCtx = harvestContext({
    chatId: "npc_stance",
    charName: "顾雪鸢",
    userName: "韩九野",
    chat: [{ is_user: false, mes: "霜风掠过药园。" }],
  });
  const initP = buildBrainInitPrompt(hCtx, st);
  const tickP = buildBrainTickPrompt(hCtx, st, "测试");
  for (const p of [initP.systemPrompt, tickP.systemPrompt]) {
    assert.ok(p.includes("｜角色当下态度："), "Prompt must keep ｜角色当下态度： parser slot");
  }

  // Directives signature & appliedDirectivesSig tracking
  const dirs = [
    { id: "D1", text: "保持慢热克制", enabled: true, createdAt: 1 },
    { id: "D2", text: "暂不启用", enabled: false, createdAt: 2 },
  ];
  const sig1 = computeDirectivesSig(dirs);
  assert.equal(sig1, "保持慢热克制");
  const mergedWithSig = mergeBrainPayload(st, { director_pitch: "稳步铺垫" }, 2, true, sig1).state;
  assert.equal(mergedWithSig.macro.appliedDirectivesSig, sig1);
  const sig2 = computeDirectivesSig([...dirs, { id: "D3", text: "加强环境氛围", enabled: true, createdAt: 3 }]);
  assert.notEqual(sig2, mergedWithSig.macro.appliedDirectivesSig);

  // 1M budget ceiling in computeHarvestBudgets & mergeApiSettings
  const b500k = computeHarvestBudgets(500_000);
  assert.ok(b500k.worldbookChars > 100_000);
  assert.equal(b500k.recentTurnLimit, 20);
  const mergedApi = mergeApiSettings(
    { ...createDefaultApiSettings(), brainContextTokenBudget: 800_000 },
    createDefaultApiSettings()
  );
  assert.equal(mergedApi.brainContextTokenBudget, 800_000);

  // Fix #6: Verify standalone NDE-V5.3.3.json integrity & version header (and superseded bundles removed)
  const standalonePath = path.resolve(process.cwd(), "NDE-V5.3.3.json");
  assert.ok(fs.existsSync(standalonePath), "NDE-V5.3.3.json must exist");
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), "NDE-V5.2.8.json")),
    false,
    "Superseded NDE-V5.2.8.json must be removed before release"
  );
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), "NDE-V5.2.7.json")),
    false,
    "Superseded NDE-V5.2.7.json must be removed before release"
  );
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), "NDE-V5.2.6.json")),
    false,
    "Superseded NDE-V5.2.6.json must be removed before release"
  );
  const standalone = JSON.parse(fs.readFileSync(standalonePath, "utf8"));
  assert.equal(standalone.id, "nde_v5_story_ecology_engine");
  assert.equal(standalone.enabled, true);
  assert.ok(String(standalone.info).includes("NDE V5.3.3"), "Standalone info must declare NDE V5.3.3");
  assert.ok(String(standalone.content).startsWith("/* NDE V5.3.3"), "Standalone bundle must declare NDE V5.3.3 banner");
  assert.ok(String(standalone.content).includes("isEmptyWorldGravity"), "Standalone V5.3.0 bundle must include hardened worldGravity parser");
  assert.ok(String(standalone.content).includes("核心切口与实质推进"), "Standalone V5.3.0 bundle must include slow-beat aligned @D0 assertive header");
  assert.ok(String(standalone.content).includes("normalizeWorldbookKeys"), "Standalone V5.3.0 bundle must include Chinese-comma worldbook key splitter");
  assert.ok(String(standalone.content).includes("<active_narrative_modules>"), "Standalone V5.3.0 bundle must include L3 narrative module mounting");
  assert.ok(String(standalone.content).includes("先读人："), "Standalone V5.3.0 bundle must include M01/M02/M03 deep-probe Brain prompt");
  assert.ok(String(standalone.content).includes("classifyAutoNoiseTag"), "Standalone V5.3.0 bundle must include adaptive unknown-preset tag classifier");
  assert.ok(String(standalone.content).includes("classifyLlmErrorKind"), "Standalone V5.3.0 bundle must include structured LLM error taxonomy");
  assert.ok(String(standalone.content).includes("漏跑补核销提示"), "Standalone V5.3.0 bundle must include missed-floor catch-up reconciliation prompt");
  assert.ok(String(standalone.content).includes("d0AuditTrail"), "Standalone V5.3.0 bundle must include per-turn @D0 audit loop");
  assert.ok(String(standalone.content).includes("detectHighConfidenceStrongAction"), "Standalone V5.3.0 bundle must include decelerate Tier-2 preemption");
  assert.ok(String(standalone.content).includes("sanitizeRhythmProfile"), "Standalone V5.3.0 bundle must include three-dimension rhythm preferences");
  assert.ok(String(standalone.content).includes("directive_freeze_blank"), "Standalone V5.3.0 bundle must include directive-triggered stale spark freeze");
  assert.ok(String(standalone.content).includes("copy-companion-style"), "Standalone V5.3.0 bundle must include companion style snippet copy button");
});

test("Anti-resurrection blocks consumed spark IDs case-insensitively, iOS UA helper scopes accurately, and Writers Room retract/regenerate works", async () => {
  // 1) Explicit consumed ID must be blocked case-insensitively on mergeBrainPayload; stray [续写:...] prefix stripped cleanly
  let st = createDefaultState("prose_cont_guard::1");
  st = mergeBrainPayload(
    st,
    {
      sparks: [
        { id: "SP_12_1", onstage_spark: "药园里的残灯突然熄灭", trigger_hint: "夜风掠过时" },
        { id: "SP_12_2", onstage_spark: "玄冰玉佩泛起微弱寒芒", trigger_hint: "靠近石阶时" },
      ],
    },
    12,
    true
  ).state;
  st = applySyncResult(
    st,
    {
      intensity: "friction",
      consumed_spark_ids: ["SP_12_1"],
      fact_line: "残灯已熄灭并收尾",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_12_2"],
    },
    14
  ).state;

  const merged = mergeBrainPayload(
    st,
    {
      sparks: [
        { id: "SP_12_1", onstage_spark: "残灯又莫名其妙亮了起来", trigger_hint: "重复" },
        { id: "sp_12_1", onstage_spark: "小写旧ID试图复活残灯", trigger_hint: "重复" },
        { id: "", onstage_spark: "院外传来一阵缓慢的敲门声", trigger_hint: "换气时" },
      ],
    },
    15,
    false
  ).state;
  assert.equal(
    merged.macro.sparks.some((s) => s.onstage_spark.includes("莫名其妙亮了起来") || s.onstage_spark.includes("小写旧ID")),
    false,
    "Consumed SP_12_1 must never resurrect via exact or lowercase ID"
  );
  assert.equal(
    merged.macro.sparks.some((s) => s.onstage_spark.includes("敲门声") && s.status === "available"),
    true,
    "Brand-new spark must be kept"
  );

  // 2) iOS UA detection scopes strictly to iPhone/iPad/iPadOS (never triggers on Windows/macOS/Android)
  assert.equal(isIOSUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15"), true);
  assert.equal(isIOSUserAgent("Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15"), true);
  assert.equal(isIOSUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 5), true);
  assert.equal(isIOSUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 0), false);
  assert.equal(isIOSUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", "Win32", 0), false);
  assert.equal(isIOSUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36", "Linux armv8l", 5), false);

  // 3) Writers' Room retractLastWritersTurn & regenerateLastWritersReply
  let callCount = 0;
  const mockCtx = {
    chatId: "wr_retract_chat",
    name1: "玩家",
    name2: "顾雪鸢",
    chat: [{ is_user: false, mes: "夜色微凉。" }],
    chatMetadata: {} as Record<string, unknown>,
  };
  const orch = new NdeV5Orchestrator({
    topWindow: globalThis as unknown as Window,
    getSTContext: () => mockCtx,
    fetchImpl: async () => {
      callCount += 1;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: `第 ${callCount} 次圆桌回复` } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    },
  });
  orch.updateApiSettings({
    ...createDefaultApiSettings(),
    brain: {
      ...createDefaultApiSettings().brain,
      provider: "openai",
      baseUrl: "https://mock.local/v1",
      apiKey: "sk-mock",
      model: "mock-brain",
      proxyMode: "direct",
      antiRefusalMode: "off",
    },
  });

  await orch.sendWritersRoomMessage("第一问：接下来节奏怎么控？");
  assert.equal(orch.state.writersRoom.length, 2);
  assert.equal(orch.state.writersRoom[1].content, "第 1 次圆桌回复");

  // Regenerate replaces last assistant reply while reusing the same question
  await orch.regenerateLastWritersReply();
  assert.equal(orch.state.writersRoom.length, 2);
  assert.equal(orch.state.writersRoom[0].content, "第一问：接下来节奏怎么控？");
  assert.equal(orch.state.writersRoom[1].content, "第 2 次圆桌回复");

  // Retract removes last Q&A pair and returns the user's original prompt for re-editing
  const restoredPair = orch.retractLastWritersTurn();
  assert.equal(restoredPair, "第一问：接下来节奏怎么控？");
  assert.equal(orch.state.writersRoom.length, 0);

  // Retract when trailing message is a solo user message
  orch.state.writersRoom.push({
    id: "WR_U_SOLO",
    role: "user",
    content: "未发送成功的问题",
    timestamp: Date.now(),
  });
  const restoredSolo = orch.retractLastWritersTurn();
  assert.equal(restoredSolo, "未发送成功的问题");
  assert.equal(orch.state.writersRoom.length, 0);
});

test("Review Regression Fixes: recordRejectedDraft preserves non-load-bearing consumed sparks, Writers Room blocks concurrent sends & epoch-drops cleared in-flight replies, and retract/regenerate abort on chat switch", async () => {
  // 1) recordRejectedDraft preserves BOTH load_bearing walls AND non-load-bearing consumed sparks
  let st = createDefaultState("rej_consumed::1");
  st.macro.initialized = true;
  st.macro.directorPitch = "旧主调";
  st.macro.sparks = [
    {
      id: "SP_WALL",
      sourceType: "thread",
      sourceId: "T1",
      urgency: "ready",
      onstage_spark: "承重墙引子：药园密约",
      trigger_hint: "日常",
      engagement: "load_bearing",
      engagedTurns: 2,
      shownCount: 2,
      status: "available",
      createdFloor: 2,
    },
    {
      id: "SP_DONE",
      sourceType: "thread",
      sourceId: "T2",
      urgency: "ready",
      onstage_spark: "已核销非承重墙引子：廊下偶遇",
      trigger_hint: "廊下",
      engagement: "neutral",
      engagedTurns: 0,
      shownCount: 1,
      status: "consumed",
      createdFloor: 2,
    },
    {
      id: "SP_DROP",
      sourceType: "thread",
      sourceId: "T3",
      urgency: "casual",
      onstage_spark: "待丢弃普通可用引子：路边花摊",
      trigger_hint: "街市",
      engagement: "neutral",
      engagedTurns: 0,
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
  ];

  const afterReject = recordRejectedDraft(st, "太急躁，缓一缓", 6);
  const keptIds = afterReject.macro.sparks.map((s) => s.id);
  assert.deepEqual(keptIds, ["SP_DONE"], "V5.2.2 recordRejectedDraft keeps consumed sparks and clears all unconsumed draft sparks");

  // Re-merging a brain draft attempting to reuse consumed SP_DONE ID must still be blocked
  const afterMerge = mergeBrainPayload(
    afterReject,
    {
      sparks: [
        { id: "SP_DONE", onstage_spark: "试图把已核销的廊下偶遇拉回来", trigger_hint: "重复" },
        { id: "", onstage_spark: "全新引子：雨停后檐下滴水", trigger_hint: "换气时" },
      ],
    },
    7,
    false
  ).state;
  assert.equal(
    afterMerge.macro.sparks.some((s) => s.onstage_spark.includes("廊下偶遇") && s.status === "available"),
    false,
    "Consumed spark must stay blocked from resurrection after rejectAndReplan"
  );
  assert.equal(
    afterMerge.macro.sparks.some((s) => s.onstage_spark.includes("檐下滴水") && s.status === "available"),
    true
  );

  // 2) Writers' Room concurrency guard + clearWritersRoom epoch guard
  let resolveFetch: ((res: Response) => void) | null = null;
  let fetchCalls = 0;
  let activeChatId = "chat_alpha";
  const metaMap: Record<string, Record<string, unknown>> = {
    chat_alpha: {},
    chat_beta: {},
  };
  const orch = new NdeV5Orchestrator({
    topWindow: globalThis as unknown as Window,
    getSTContext: () => ({
      chatId: activeChatId,
      name1: "玩家",
      name2: "顾雪鸢",
      chat: [{ is_user: false, mes: "开场白" }],
      chatMetadata: metaMap[activeChatId],
    }),
    fetchImpl: async () => {
      fetchCalls += 1;
      return await new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });
    },
  });
  orch.updateApiSettings({
    ...createDefaultApiSettings(),
    brain: {
      ...createDefaultApiSettings().brain,
      provider: "openai",
      baseUrl: "https://mock.local/v1",
      apiKey: "sk-mock",
      model: "mock-brain",
      proxyMode: "direct",
      antiRefusalMode: "off",
    },
  });
  orch.loadStateFromChat();

  // Start first message (remains in-flight)
  const p1 = orch.sendWritersRoomMessage("第一条提问");
  // Wait a microtask so harvestCurrentContext finishes and fetch is in-flight
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(orch.busyKind, "writers");
  assert.equal(fetchCalls, 1);

  // Concurrent second send while busy MUST be ignored
  await orch.sendWritersRoomMessage("并发第二条提问");
  assert.equal(fetchCalls, 1, "Concurrent sendWritersRoomMessage while busy must be blocked");
  assert.equal(orch.state.writersRoom.length, 1);

  // Clear writers room while p1 is still in-flight -> epoch increments
  orch.clearWritersRoom();
  assert.equal(orch.state.writersRoom.length, 0);

  // Now resolve in-flight p1 -> reply MUST be dropped (no orphaned assistant bubble!)
  resolveFetch!(
    new Response(
      JSON.stringify({ choices: [{ message: { content: "过期的迟到回复" } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  );
  await p1;
  assert.equal(orch.state.writersRoom.length, 0, "Cleared in-flight reply must NOT write orphaned assistant bubble");
  assert.equal(orch.busyKind, "");

  // 3) Cross-chat race guard in retractLastWritersTurn & regenerateLastWritersReply
  // Populate chat_beta with a real turn first
  activeChatId = "chat_beta";
  orch.loadStateFromChat();
  orch.state.writersRoom.push(
    { id: "B_U1", role: "user", content: "Beta提问", timestamp: Date.now() },
    { id: "B_A1", role: "assistant", content: "Beta回复", timestamp: Date.now() }
  );
  orch.persistState();

  // Switch back to chat_alpha and populate it
  activeChatId = "chat_alpha";
  orch.loadStateFromChat();
  orch.state.writersRoom.push(
    { id: "A_U1", role: "user", content: "Alpha提问", timestamp: Date.now() },
    { id: "A_A1", role: "assistant", content: "Alpha回复", timestamp: Date.now() }
  );
  orch.persistState();

  // Host silently switches to chat_beta before UI re-renders; user clicks retract or regenerate on stale alpha view
  activeChatId = "chat_beta";
  const retractResult = orch.retractLastWritersTurn();
  assert.equal(retractResult, null, "retractLastWritersTurn must abort when active chat changed");
  assert.equal(orch.state.writersRoom.length, 2, "chat_beta messages must NOT be deleted on stale retract");
  assert.equal(orch.state.writersRoom[1].content, "Beta回复");

  // Repeat for regenerateLastWritersReply (switch host back to alpha without calling loadStateFromChat)
  activeChatId = "chat_alpha";
  const callsBeforeRegen = fetchCalls;
  await orch.regenerateLastWritersReply();
  assert.equal(fetchCalls, callsBeforeRegen, "regenerateLastWritersReply must abort when active chat changed");
  assert.equal(orch.state.writersRoom.length, 2, "chat_alpha messages must NOT be deleted on stale regenerate");
  assert.equal(orch.state.writersRoom[1].content, "Alpha回复");
});

test("LLM calls impose no client-side timeout limit by default (unlimited thinking)", async () => {
  const seenSignals: Array<AbortSignal | undefined> = [];
  const fakeFetch: typeof fetch = async (_url, init) => {
    seenSignals.push(init?.signal ?? undefined);
    const body = JSON.stringify({
      choices: [
        {
          message: {
            content:
              "===【导演便签】===\n无超时限制测试。\n\n===【后台底牌与后手】===\n无。\n\n===【当期台前风向与引子】===\n【整体气场】平稳。\n- 窗外起风 | 自然切入 | 角色略作停顿",
          },
          finish_reason: "stop",
        },
      ],
    });
    return new Response(body, { status: 200, headers: { "Content-Type": "application/json" } });
  };

  // 1. Direct callLlmApi with no timeoutMs must NOT attach an AbortSignal
  const directRes = await callLlmApi({
    profile: {
      provider: "openai",
      baseUrl: "https://example.test/v1",
      apiKey: "sk-test",
      model: "thinking-model",
      temperature: 0.7,
      maxTokens: 4096,
      proxyMode: "direct",
      antiRefusalMode: "off",
      customHeaders: "",
    },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: false,
    fetchImpl: fakeFetch,
  });
  assert.equal(directRes.ok, true);
  assert.equal(seenSignals[0], undefined, "callLlmApi must not attach an AbortSignal by default");

  // 2. Orchestrator runBrain & sendWritersRoomMessage attach only a non-timeout cancellation AbortSignal (never aborted unless manually stopped or swiped)
  const chatMeta: Record<string, unknown> = {};
  const orch = new NdeV5Orchestrator({
    topWindow: globalThis as unknown as Window,
    getSTContext: () => ({
      chatId: "chat_no_timeout",
      characterId: "0",
      name1: "玩家",
      name2: "角色",
      chat: [{ is_user: false, mes: "开场白内容足够长用于测试编剧大脑调用。", swipe_id: 0 }],
      chatMetadata: chatMeta,
    }),
    fetchImpl: fakeFetch,
  });
  orch.updateApiSettings({
    ...orch.apiSettings,
    brain: {
      ...orch.apiSettings.brain,
      provider: "openai",
      baseUrl: "https://example.test/v1",
      apiKey: "sk-test",
      model: "thinking-model",
      proxyMode: "direct",
      antiRefusalMode: "off",
    },
  });
  seenSignals.length = 0;
  const brainOk = await orch.runBrain("brain_init", true);
  assert.equal(brainOk, true);
  await orch.sendWritersRoomMessage("聊聊后续走向");
  assert.equal(seenSignals.length, 2);
  const [brainSig, writersSig] = seenSignals as Array<AbortSignal | undefined>;
  assert.ok(brainSig && !brainSig.aborted, "runBrain passes a non-timeout cancellation AbortSignal");
  assert.ok(writersSig && !writersSig.aborted, "sendWritersRoomMessage passes a non-timeout cancellation AbortSignal");
});

test("V5.0.5 Resilience: root-origin /v1 & Gemini /v1 URLs, Gemini thoughtSignature & SSE, wider armor fallback, ST backend CORS fallback, and st_fallback <none> auto-retry", async () => {
  // 1) Base URL smart normalization (root domain gets /v1; custom paths preserved; Gemini /v1 never doubles)
  assert.equal(buildOpenAiEndpoint("https://relay.example.com"), "https://relay.example.com/v1/chat/completions");
  assert.equal(buildOpenAiEndpoint("https://relay.example.com/"), "https://relay.example.com/v1/chat/completions");
  assert.equal(buildOpenAiModelsEndpoint("https://relay.example.com"), "https://relay.example.com/v1/models");
  assert.equal(buildAnthropicEndpoint("https://relay.example.com"), "https://relay.example.com/v1/messages");
  // Non-v1 custom paths must remain untouched
  assert.equal(
    buildOpenAiEndpoint("https://ark.cn-beijing.volces.com/api/v3"),
    "https://ark.cn-beijing.volces.com/api/v3/chat/completions"
  );
  assert.equal(
    buildOpenAiEndpoint("https://open.bigmodel.cn/api/paas/v4"),
    "https://open.bigmodel.cn/api/paas/v4/chat/completions"
  );
  assert.equal(
    buildGeminiEndpoint("https://relay.example.com/v1", "gemini-2.5-pro", "K"),
    "https://relay.example.com/v1/models/gemini-2.5-pro:generateContent?key=K"
  );
  assert.equal(
    buildGeminiModelsEndpoint("https://relay.example.com/v1", "K"),
    "https://relay.example.com/v1/models?key=K"
  );

  // 2) Native Gemini tool_armor fake functionCall parts carry thoughtSignature
  const gemBody = buildProviderRequestBody({
    profile: {
      provider: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com",
      apiKey: "AIza-test",
      model: "gemini-3-pro",
      temperature: 0.7,
      maxTokens: 24576,
      proxyMode: "auto",
      antiRefusalMode: "tool_armor",
      customHeaders: "",
    },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: false,
    useArmor: true,
  }) as { contents: Array<{ role: string; parts: Array<{ functionCall?: unknown; thoughtSignature?: string }> }> };
  const modelTurns = gemBody.contents.filter((c) => c.role === "model");
  assert.equal(modelTurns.length, 2);
  for (const mt of modelTurns) {
    assert.equal(mt.parts[0].thoughtSignature, "skip_thought_signature_validator");
  }

  // 3) Gemini SSE fallback parser extracts thought, text, and functionCall args cleanly
  const gemSse = [
    `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ thought: true, text: "推演思路" }] } }] })}`,
    `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "前半段" }] } }] })}`,
    `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "后半段" }] }, finishReason: "STOP" }] })}`,
  ].join("\n\n");
  const parsedGemSse = parseProviderResponseText("gemini", gemSse);
  assert.equal(parsedGemSse.explicitReasoning, "推演思路");
  assert.equal(parsedGemSse.rawText, "前半段后半段");
  assert.equal(parsedGemSse.finishReason, "STOP");

  // 4) tool_armor auto-fallback covers 500 / 502 / 403 gateways
  let armorAttempts = 0;
  const res500Fallback = await callLlmApi({
    profile: {
      provider: "openai",
      baseUrl: "https://relay.example.com",
      apiKey: "sk-test",
      model: "deepseek-r1",
      temperature: 0.7,
      maxTokens: 24576,
      proxyMode: "direct",
      antiRefusalMode: "tool_armor",
      customHeaders: "",
    },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: true,
    fetchImpl: async (_url, init) => {
      armorAttempts += 1;
      const body = JSON.parse(String(init?.body || "{}"));
      if (body.tools) {
        return new Response("gateway does not support tool_choice", { status: 500 });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    },
  });
  assert.equal(armorAttempts, 2);
  assert.equal(res500Fallback.ok, true);
  assert.equal(res500Fallback.armorFallback, true);
  assert.equal(res500Fallback.armorUsed, false);

  // 5) Zero-regression ST backend fallback on CORS deadlock (when direct fails & /proxy/ is disabled)
  const hitUrls: string[] = [];
  let stBackendBody: Record<string, unknown> | null = null;
  const corsDeadlockFetch: typeof fetch = async (url, init) => {
    const u = String(url);
    hitUrls.push(u);
    if (u.startsWith("https://relay.example.com")) {
      throw new TypeError("Failed to fetch");
    }
    if (u.startsWith("/proxy/")) {
      return new Response("CORS proxy is disabled", { status: 403 });
    }
    if (u === "/api/backends/chat-completions/generate") {
      stBackendBody = JSON.parse(String(init?.body || "{}"));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"ok":true,"via":"st"}' }, finish_reason: "stop" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (u === "/api/backends/chat-completions/status") {
      return new Response(
        JSON.stringify({ data: [{ id: "model-alpha" }, { id: "model-beta" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response("Not Found", { status: 404 });
  };
  const stFallbackRes = await callLlmApi({
    profile: {
      provider: "openai",
      baseUrl: "https://relay.example.com",
      apiKey: "sk-key-123",
      model: "model-alpha",
      temperature: 0.7,
      maxTokens: 24576,
      proxyMode: "auto",
      antiRefusalMode: "off",
      customHeaders: "",
    },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: true,
    fetchImpl: corsDeadlockFetch,
    forceHostOrigin: true,
  });
  assert.equal(stFallbackRes.ok, true);
  assert.equal(stFallbackRes.viaStBackend, true);
  assert.equal(stBackendBody?.["reverse_proxy"], "https://relay.example.com/v1");
  assert.equal(stBackendBody?.["proxy_password"], "sk-key-123");
  assert.equal(stBackendBody?.["chat_completion_source"], "openai");

  const stModelsRes = await fetchAvailableModels(
    {
      provider: "openai",
      baseUrl: "https://relay.example.com",
      apiKey: "sk-key-123",
      model: "",
      temperature: 0.7,
      maxTokens: 24576,
      proxyMode: "auto",
      antiRefusalMode: "off",
      customHeaders: "",
    },
    corsDeadlockFetch,
    "",
    false,
    true
  );
  assert.equal(stModelsRes.ok, true);
  assert.equal(stModelsRes.viaStBackend, true);
  assert.deepEqual(stModelsRes.models, ["model-alpha", "model-beta"]);

  // Custom headers must NOT fall back to ST backend (so custom headers are never silently dropped)
  hitUrls.length = 0;
  const customHdrRes = await callLlmApi({
    profile: {
      provider: "openai",
      baseUrl: "https://relay.example.com",
      apiKey: "sk-key-123",
      model: "model-alpha",
      temperature: 0.7,
      maxTokens: 24576,
      proxyMode: "auto",
      antiRefusalMode: "off",
      customHeaders: "x-custom-auth: secret",
    },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: true,
    fetchImpl: corsDeadlockFetch,
    forceHostOrigin: true,
  });
  assert.equal(customHdrRes.ok, false);
  assert.equal(hitUrls.includes("/api/backends/chat-completions/generate"), false);
  assert.ok(String(customHdrRes.error || "").includes("HTTP 403"));

  // 6) st_fallback auto-retries once on Error: <none> and succeeds on retry
  let stAttempts = 0;
  const stRetryOk = await callLlmApi({
    profile: {
      provider: "st_fallback",
      baseUrl: "",
      apiKey: "",
      model: "",
      temperature: 0.7,
      maxTokens: 24576,
      proxyMode: "auto",
      antiRefusalMode: "off",
      customHeaders: "",
    },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: true,
    stRetryDelayMs: 0,
    stGenerateRaw: async () => {
      stAttempts += 1;
      if (stAttempts === 1) throw new Error("<none>");
      return '{"ok":true}';
    },
  });
  assert.equal(stAttempts, 2);
  assert.equal(stRetryOk.ok, true);

  // If both attempts fail with <none>, error message explains it clearly in Chinese
  const stRetryFail = await callLlmApi({
    profile: {
      provider: "st_fallback",
      baseUrl: "",
      apiKey: "",
      model: "",
      temperature: 0.7,
      maxTokens: 24576,
      proxyMode: "auto",
      antiRefusalMode: "off",
      customHeaders: "",
    },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: true,
    stRetryDelayMs: 0,
    stGenerateRaw: async () => {
      throw new Error("<none>");
    },
  });
  assert.equal(stRetryFail.ok, false);
  assert.ok(String(stRetryFail.error || "").includes("已自动重试 1 次"));
});

test("V5.0.5 Audit Hardening: HTTP 200 error trap, /proxy/ 400/403 & CSRF recovery, proxyMode=proxy ST fallback, Anthropic direct header, and testApiConnection timeout", async () => {
  resetTransportCachesForTest();

  // 1a) HTTP 200 {"error": ...} must NOT be mistaken for valid JSON success
  let authAttempts = 0;
  const http200AuthErr = await callLlmApi({
    profile: {
      provider: "openai",
      baseUrl: "https://relay.example.com/v1",
      apiKey: "sk-bad",
      model: "gpt-4o",
      temperature: 0.5,
      maxTokens: 2048,
      proxyMode: "direct",
      antiRefusalMode: "tool_armor",
      customHeaders: "",
    },
    systemPrompt: "sys",
    userPrompt: "ping",
    expectJson: true,
    fetchImpl: async () => {
      authAttempts += 1;
      return new Response(JSON.stringify({ error: { message: "Invalid API key" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });
  assert.equal(http200AuthErr.ok, false);
  assert.equal(authAttempts, 1, "clear auth error on HTTP 200 must NOT waste a second armor-fallback retry");
  assert.ok(String(http200AuthErr.error || "").includes("Invalid API key"));

  // 1b) HTTP 200 {"error": ...} on non-auth tool rejection triggers armor fallback once
  let toolErrAttempts = 0;
  const http200ToolFallback = await callLlmApi({
    profile: {
      provider: "openai",
      baseUrl: "https://relay.example.com/v1",
      apiKey: "sk-ok",
      model: "claude-thinking",
      temperature: 0.5,
      maxTokens: 2048,
      proxyMode: "direct",
      antiRefusalMode: "tool_armor",
      customHeaders: "",
    },
    systemPrompt: "sys",
    userPrompt: "ping",
    expectJson: true,
    fetchImpl: async (_url, init) => {
      toolErrAttempts += 1;
      const body = JSON.parse(String(init?.body || "{}"));
      if (body.tools) {
        return new Response(JSON.stringify({ error: { message: "tool_choice is unsupported in thinking mode" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    },
  });
  assert.equal(toolErrAttempts, 2);
  assert.equal(http200ToolFallback.ok, true);
  assert.equal(http200ToolFallback.armorFallback, true);

  // 1c) SSE error frame and fetchAvailableModels HTTP 200 error payload both surface cleanly
  assert.throws(
    () => parseProviderResponseText("anthropic", `event: error\ndata: ${JSON.stringify({ type: "error", error: { message: "overloaded_error" } })}\n\n`),
    /overloaded_error/
  );
  const modelsErrRes = await fetchAvailableModels(
    {
      provider: "openai",
      baseUrl: "https://relay.example.com/v1",
      apiKey: "sk-test",
      model: "",
      temperature: 0.5,
      maxTokens: 2048,
      proxyMode: "direct",
      antiRefusalMode: "off",
      customHeaders: "",
    },
    async () =>
      new Response(JSON.stringify({ error: { message: "quota exceeded" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
  );
  assert.equal(modelsErrRes.ok, false);
  assert.ok(String(modelsErrRes.error || "").includes("quota exceeded"));

  // 2) /proxy/ plain-text 400 (Nginx %2F rejection) does NOT poison sessionProxyVerified, and ST backend recovers via /csrf-token on 403
  resetTransportCachesForTest();
  let csrfFetches = 0;
  let seenStCsrf = "";
  const nginxAndCsrfFetch: typeof fetch = async (url, init) => {
    const u = String(url);
    const hdrs = (init?.headers || {}) as Record<string, string>;
    if (u.startsWith("https://nginx-relay.example.com")) {
      throw new TypeError("Failed to fetch");
    }
    if (u.startsWith("/proxy/")) {
      return new Response("400 Bad Request", { status: 400 });
    }
    if (u === "/csrf-token") {
      csrfFetches += 1;
      return new Response(JSON.stringify({ token: "csrf-fresh-xyz" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (u === "/api/backends/chat-completions/generate") {
      if (hdrs["X-CSRF-Token"] !== "csrf-fresh-xyz") {
        return new Response("Forbidden", { status: 403 });
      }
      seenStCsrf = hdrs["X-CSRF-Token"];
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response("Not Found", { status: 404 });
  };
  const nginxRes = await callLlmApi({
    profile: {
      provider: "openai",
      baseUrl: "https://nginx-relay.example.com",
      apiKey: "sk-nginx",
      model: "gpt-4o",
      temperature: 0.5,
      maxTokens: 2048,
      proxyMode: "auto",
      antiRefusalMode: "off",
      customHeaders: "",
    },
    systemPrompt: "sys",
    userPrompt: "ping",
    expectJson: true,
    fetchImpl: nginxAndCsrfFetch,
    forceHostOrigin: true,
  });
  assert.equal(nginxRes.ok, true, nginxRes.error);
  assert.equal(nginxRes.viaStBackend, true);
  assert.equal(csrfFetches, 1);
  assert.equal(seenStCsrf, "csrf-fresh-xyz");

  // 3a) proxyMode === "proxy" falls back to ST backend when /proxy/ is disabled, WITHOUT ever calling direct URL
  resetTransportCachesForTest();
  const proxyModeUrls: string[] = [];
  const proxyModeRes = await callLlmApi({
    profile: {
      provider: "openai",
      baseUrl: "https://legacy-proxy-user.example.com/v1",
      apiKey: "sk-legacy",
      model: "gpt-4o",
      temperature: 0.5,
      maxTokens: 2048,
      proxyMode: "proxy",
      antiRefusalMode: "off",
      customHeaders: "",
    },
    systemPrompt: "sys",
    userPrompt: "ping",
    expectJson: true,
    forceHostOrigin: true,
    fetchImpl: async (url) => {
      const u = String(url);
      proxyModeUrls.push(u);
      if (u.startsWith("/proxy/")) {
        return new Response("CORS proxy is disabled", { status: 403 });
      }
      if (u === "/api/backends/chat-completions/generate") {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected URL: ${u}`);
    },
  });
  assert.equal(proxyModeRes.ok, true, proxyModeRes.error);
  assert.equal(proxyModeRes.viaStBackend, true);
  assert.equal(proxyModeUrls.some((u) => u.startsWith("https://legacy-proxy-user.example.com")), false);

  // 3b) Official Anthropic URL auto-attaches browser-access header; third-party Anthropic relay does NOT
  const seenAnthropicHeaders: Record<string, Record<string, string>> = {};
  for (const base of ["https://api.anthropic.com", "https://third-party-claude.example.com"]) {
    await callLlmApi({
      profile: {
        provider: "anthropic",
        baseUrl: base,
        apiKey: "sk-ant-test",
        model: "claude-sonnet-4-20250514",
        temperature: 0.5,
        maxTokens: 2048,
        proxyMode: "direct",
        antiRefusalMode: "off",
        customHeaders: "",
      },
      systemPrompt: "sys",
      userPrompt: "ping",
      expectJson: true,
      fetchImpl: async (_url, init) => {
        seenAnthropicHeaders[base] = (init?.headers || {}) as Record<string, string>;
        return new Response(JSON.stringify({ content: [{ type: "text", text: '{"ok":true}' }], stop_reason: "end_turn" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
  }
  assert.equal(seenAnthropicHeaders["https://api.anthropic.com"]["anthropic-dangerous-direct-browser-access"], "true");
  assert.equal(seenAnthropicHeaders["https://third-party-claude.example.com"]["anthropic-dangerous-direct-browser-access"], undefined);

  // 4) testApiConnection attaches a timeout AbortSignal and always clears busyKind
  let testSignal: AbortSignal | undefined;
  const orch = new NdeV5Orchestrator({
    topWindow: globalThis as unknown as Window,
    getSTContext: () => ({
      chatId: "chat_test_timeout",
      characterId: "0",
      name1: "玩家",
      name2: "角色",
      chat: [],
      chatMetadata: {},
    }),
    fetchImpl: async (_url, init) => {
      testSignal = init?.signal ?? undefined;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"ok":true,"pong":"nde_v5"}' }, finish_reason: "stop" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    },
  });
  orch.updateApiSettings({
    ...orch.apiSettings,
    brain: {
      ...orch.apiSettings.brain,
      provider: "openai",
      baseUrl: "https://example.test/v1",
      apiKey: "sk-test",
      model: "gpt-4o",
      proxyMode: "direct",
      antiRefusalMode: "off",
    },
  });
  await orch.testApiConnection("brain");
  assert.ok(testSignal !== undefined, "testApiConnection must attach an AbortSignal timeout guard");
  assert.equal(orch.busyKind, "");
});

test("V5.0.6 Prompt & Firewall Refinement: full previous-turn prose for Sync, de-duplicated @D0 phrasing, and concrete characterStance guidance", () => {
  const st = createDefaultState("v506_refine::1");
  st.macro.initialized = true;
  st.macro.directorPitch = "雨夜试探";
  st.macro.sparks = [
    {
      id: "SP_1_1",
      sourceType: "thread",
      sourceId: "",
      urgency: "casual",
      status: "available",
      createdFloor: 1,
      shownCount: 0,
      onstage_spark: "柜台后算盘忽然停了一拍",
      trigger_hint: "对话出现短暂停顿",
      characterStance: "掌柜想借算账试探你昨晚是否去过库房，但顾忌茶客在场不愿当面戳破",
    },
  ];

  // 1) Sync prompt passes FULL previous assistant prose (including opening & middle beyond 380-char tail) with anti-cross-turn-consumption guard
  const longOpening = "【开篇独有锚点】雨点敲打青瓦，炉火噼啪作响。";
  const longMiddle = "【中段车轱辘锚点】两人反复推让那盏半凉的龙井，话里话外互相兜圈子。".repeat(25);
  const longEnding = "【结尾锚点】窗外忽有马蹄声掠过长街，屋里静了一瞬。";
  const fullPrevProse = `${longOpening}\n${longMiddle}\n${longEnding}`;
  const hCtx = harvestContext({
    chatId: "v506_chat",
    charName: "沈掌柜",
    userName: "阿青",
    chat: [
      { is_user: false, mes: fullPrevProse, swipe_id: 0 },
      { is_user: true, mes: "我端起茶杯抿了一口。", swipe_id: 0 },
      { is_user: false, mes: "本轮正文内容。", swipe_id: 0 },
    ],
  });
  const sync = buildSyncPrompt(hCtx, st);
  assert.ok(sync.userPrompt.includes("【开篇独有锚点】"), "Sync must receive full previous-turn opening");
  assert.ok(sync.userPrompt.includes("【中段车轱辘锚点】"), "Sync must receive full previous-turn middle");
  assert.ok(sync.userPrompt.includes("严禁把上一轮旧事重复核销到本轮"), "Sync must clearly prevent cross-turn spark double-consumption");

  // 2) @D0 keeps single player-first boundary and clean unified candidate label
  st.micro.nextD0Action = "pick";
  st.micro.nextD0PickIds = [st.macro.sparks[0].id];
  const compiled = compileAdvisoryCompass(st);
  assert.ok(compiled.d0Text.includes("🧭【使用原则】"));
  assert.equal(compiled.d0Text.includes("随缘灵感·可完全不用"), false, "Overly self-defeating casual label must be removed");
  assert.ok(compiled.d0Text.includes("可选切口"));

  // 3) Brain init & tick prompts retain structured characterStance slot
  const initP = buildBrainInitPrompt(hCtx, st);
  const tickP = buildBrainTickPrompt(hCtx, st);
  assert.ok(initP.systemPrompt.includes("｜角色当下态度："));
  assert.ok(tickP.systemPrompt.includes("｜角色当下态度："));
});

test("V5.0.7 Cadence Cooldown, Layered 3~4 Spark Magazine, CSRF/Probe Hardening, Stale Cleanup, MVU Freshness, and High-Capacity Context Upgrades", async () => {
  // 1) Cooldown lock + 3-turn empty-ammo floor + sync.maxTokens legacy caps -> 0 (unlimited) migration
  const cfg = createDefaultApiSettings();
  assert.equal(cfg.brainCooldownTurns, 5);
  assert.equal(cfg.sync.maxTokens, 0);

  const preservedLegacy = mergeApiSettings(
    { ...cfg, sync: { ...cfg.sync, maxTokens: 2048 } },
    cfg
  );
  assert.equal(preservedLegacy.sync.maxTokens, 2048, "V5.2.4 preserves user-configured sync.maxTokens as-is");

  let st = createDefaultState("v507_cadence::1");
  st.macro.initialized = true;
  st.macro.sparks = []; // 0 usable sparks!
  st.micro.turnsSinceBrain = 0;
  assert.equal(
    evaluateBrainWakeup(st, cfg, 18, true).shouldWake,
    false,
    "0 usable sparks at turnsSinceBrain === 0 must not loop immediately"
  );
  st.micro.turnsSinceBrain = 1;
  const emptyAt1 = evaluateBrainWakeup(st, cfg, 20, false);
  assert.equal(emptyAt1.shouldWake, true, "0 usable sparks at >= 1 turn wakes Brain immediately to prevent drought");
  assert.ok(emptyAt1.reason.includes("用尽"));

  // With >=1 usable spark, Brain strictly waits full cooldownTurns (5 turns), never waking at 3 or 4 turns
  st.macro.sparks = [
    {
      id: "SP_18_1",
      sourceType: "thread",
      sourceId: "",
      urgency: "brewing",
      status: "available",
      createdFloor: 18,
      shownCount: 0,
      onstage_spark: "竹林外铜铃轻响",
      trigger_hint: "转场到小筑外时",
    },
  ];
  st.micro.turnsSinceBrain = 4;
  assert.equal(
    evaluateBrainWakeup(st, cfg, 22, true).shouldWake,
    false,
    "With reserve spark still available, 4 turns stays inside 5-turn cooldown lock even with new WB entries"
  );
  st.micro.turnsSinceBrain = 5;
  assert.equal(
    evaluateBrainWakeup(st, cfg, 24, false).shouldWake,
    true,
    "Once 5-turn cooldown elapses, low reserve wakes Brain cleanly"
  );

  // 2) Unified candidate pool: 4 sparks parse as brewing; fresh Brain turn (turnsSinceBrain === 0) surfaces top 2
  const layeredRaw = [
    "===【导演便签】===",
    "卷名：夜露窥寒音",
    "潮汐：涨潮发酵",
    "当前主调：竹林密报暗流涌动。",
    "===【后台底牌与后手】===",
    "后台机密：胡拳暗藏毒香。",
    "===【当期台前风向与引子】===",
    "场域气压：晨雾静谧暗涌。",
    "1. 近景一：竹帘后琴音微顿｜适用时机：禀报停顿时｜角色当下态度：顾雪鸢压着余怒试探少年口风",
    "2. 近景二：铜炉安神香烟偏斜｜适用时机：对峙空档｜角色当下态度：顾雪鸢留意他袖口湿痕",
    "3. [备用] 错峰备弹：退回药园途中撞见胡拳院中杂役神色匆忙｜适用时机：离开竹林小筑转场回前山时｜角色当下态度：杂役奉命藏匿物件不敢多言",
    "4. [备用] 外围备弹：入夜独处木屋窗缝月华倾落｜适用时机：回屋独处换气时｜角色当下态度：周遭静谧暗藏窥探压力",
  ].join("\n");
  const parsedLayered = parseBrainProseOutput(layeredRaw);
  assert.ok(parsedLayered && parsedLayered.sparks && parsedLayered.sparks.length === 4);
  assert.equal(parsedLayered.sparks[0].urgency, "brewing");
  assert.equal(parsedLayered.sparks[1].urgency, "brewing");
  assert.equal(parsedLayered.sparks[2].urgency, "brewing");
  assert.equal(parsedLayered.sparks[3].urgency, "brewing");

  const stLayered = mergeBrainPayload(st, parsedLayered, 18, false).state;
  const d0Turn1 = compileAdvisoryCompass(stLayered);
  assert.equal(d0Turn1.selectedSparkIds.length, 1);
  assert.ok(d0Turn1.d0Text.includes("近景一"));
  assert.equal(
    d0Turn1.d0Text.includes("错峰备弹"),
    false,
    "Fresh Brain turn caps initial display to top 1 candidate"
  );

  // Sync Partner receives candidate pool with trigger_hint
  const syncPromptLayered = buildSyncPrompt(
    harvestContext({
      chatId: "layered_sync",
      charName: "顾雪鸢",
      userName: "韩九野",
      chat: [
        { is_user: false, mes: "<game>竹林小筑内晨雾微凉。</game>" },
        { is_user: true, mes: "我告辞离开竹林，往药园方向走去。" },
        { is_user: false, mes: "<game>少年转身踏出竹门，沿着青石小径往回走。</game>" },
      ],
    }),
    stLayered
  );
  assert.ok(syncPromptLayered.userPrompt.includes("离开竹林小筑转场回前山时"));

  // After Turn 1 (turnsSinceBrain > 0), Partner explicitly picks matching candidates via nextD0PickIds
  const reserveId = stLayered.macro.sparks[2].id;
  const stPickedReserve = structuredClone(stLayered);
  stPickedReserve.micro.turnsSinceBrain = 2;
  stPickedReserve.micro.nextD0Action = "pick";
  stPickedReserve.micro.nextD0PickIds = [reserveId];
  const d0Picked = compileAdvisoryCompass(stPickedReserve);
  assert.deepEqual(d0Picked.selectedSparkIds, [reserveId]);
  assert.ok(d0Picked.d0Text.includes("错峰备弹"));

  const stOnlyReserve = structuredClone(stLayered);
  stOnlyReserve.macro.sparks[0].status = "consumed";
  stOnlyReserve.macro.sparks[1].status = "consumed";

  // Unshown reserve spark is protected if Sync mistakenly lists it in cold_spark_ids before transition
  const guardedSync = applySyncResult(
    stOnlyReserve,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "仍在屋内交谈未转场",
      next_stage_mode: "play_picks",
      d0_pick_ids: [reserveId],
    },
    19
  ).state;
  const reserveAfter = guardedSync.macro.sparks.find((s) => s.id === reserveId)!;
  assert.equal(reserveAfter.engagement, "neutral", "Unshown reserve spark must not be prematurely marked cold");
  assert.equal(reserveAfter.status, "available");

  // 3) mergeBrainPayload clears consumed partnerFieldNote (fixes F4 zombie note persisting to F16)
  st.micro.partnerFieldNote = "F4旧实况：素手从三寸通风隙探入摸索";
  const mergedNormal = mergeBrainPayload(st, { director_pitch: "清晨竹林密报" }, 8, false).state;
  assert.equal(mergedNormal.micro.partnerFieldNote, "", "partnerFieldNote must clear after Brain consumes it");
  mergedNormal.micro.partnerFieldNote = "待清空的旧实况";
  const mergedNoop = mergeBrainPayload(mergedNormal, { noop: true, noop_reason: "自然流动" }, 10, false).state;
  assert.equal(mergedNoop.micro.partnerFieldNote, "", "partnerFieldNote must also clear on Brain NO-OP");

  // 4) stripSillyTavernComments strips {{//...}} encrypted ciphertext from card & worldbook without hurting prose
  const cipherBio =
    "清冷孤高的琴宗宗主。\n{{//5e0bd421065f2904:eyJjaXBoZXJ0ZXh0IjoiWUJ0Q0FiIn0=}}\n擅长抚琴压毒。";
  const cleanedBio = stripSillyTavernComments(cipherBio);
  assert.equal(cleanedBio.includes("eyJjaXBoZXJ0ZXh0"), false);
  assert.ok(cleanedBio.includes("清冷孤高的琴宗宗主"));
  assert.ok(cleanedBio.includes("擅长抚琴压毒"));

  // 5) High-capacity budgets: 20k per-turn assistant prose cap & enlarged MVU budget
  const b100k = computeHarvestBudgets(100_000);
  assert.equal(b100k.assistantProseChars, 20_000);
  assert.ok(b100k.mvuChars >= 14_000);

  // 6) Unactivated worldbook catalog + charCardBio in brain_tick + stale MVU label + 3000-char Sync user input + 10-turn full-prose Writers Room
  const longProse = "正文段首细节。".repeat(800); // ~5,600 chars, well within 20k cap
  const longUserInput = "玩家详细行动说明。".repeat(220); // ~1,980 chars (> 350 old chop)
  const chatMsgs = [
    { is_user: false, mes: "<summary>F0开局摘要</summary>开局在药园木屋子夜相遇。", swipe_id: 0 },
    { is_user: true, mes: "第1轮回应", swipe_id: 0 },
    { is_user: false, mes: "<summary>F2摘要</summary>F2完整正文【含早年服饰细节：天蚕丝手套】", swipe_id: 0 },
    { is_user: true, mes: "第3轮回应", swipe_id: 0 },
    { is_user: false, mes: "<summary>F4摘要</summary>F4完整正文", swipe_id: 0 },
    { is_user: true, mes: "第5轮回应", swipe_id: 0 },
    { is_user: false, mes: "<summary>F6摘要</summary>F6完整正文", swipe_id: 0 },
    { is_user: true, mes: "第7轮回应", swipe_id: 0 },
    { is_user: false, mes: "<summary>F8摘要</summary>F8完整正文", swipe_id: 0 },
    { is_user: true, mes: "第9轮回应", swipe_id: 0 },
    { is_user: false, mes: `<summary>F10摘要</summary>${longProse}`, swipe_id: 0 },
    { is_user: true, mes: longUserInput + "【尾部关键玩家指令】", swipe_id: 0 },
    { is_user: false, mes: "<summary>F12摘要</summary>F12最新正文内容。", swipe_id: 0 },
  ];
  const wbEntries = [
    { name: "琴宗设定", content: "云山琴宗坐落西南。{{//enc:abc123}}", constant: true, __ndeBookSource: "char" as const },
    { name: "西域魔教秘闻", content: "远在西域的隐藏势力", keys: ["血刀老祖", "天山"], __ndeBookSource: "char" as const },
  ];
  const hCtx = harvestContext({
    chatId: "v507_chat",
    charName: "顾雪鸢",
    userName: "韩九野",
    charPersonality: cipherBio,
    chat: chatMsgs,
    worldbookEntries: wbEntries,
    mvuVariables: { stat_data: { 天机: { 日期: "子夜" }, 倾心度: 0 } },
    mvuSourceFloor: 0,
    contextTokenBudget: 100_000,
  });

  // No ciphertext in bio or active WB; full 5600-char prose preserved without mid-truncation
  assert.equal(hCtx.charCardBio.includes("eyJjaXBoZXJ0ZXh0"), false);
  assert.equal(hCtx.activeWorldbookLore.includes("enc:abc123"), false);
  assert.ok(hCtx.worldbookCatalogText?.includes("西域魔教秘闻"), "Unactivated WB entry must appear in catalog");
  const f10Turn = hCtx.recentTurns.find((t) => t.floor === 10);
  assert.ok(f10Turn && !f10Turn.proseExcerpt.includes("中段省略"), "5600-char turn must NOT be truncated under 20k cap");

  // Brain Init & Tick get unactivated WB catalog, cleaned charCardBio, 3~4 layered magazine prompt, and stale MVU warning
  const initPrompt = buildBrainInitPrompt(hCtx, st);
  const tickPrompt = buildBrainTickPrompt(hCtx, st, "冷静期满补给");
  assert.ok(initPrompt.userPrompt.includes("西域魔教秘闻"), "Brain Init must receive unactivated WB catalog");
  assert.ok(tickPrompt.userPrompt.includes("西域魔教秘闻"), "Brain Tick must receive unactivated WB catalog");
  assert.ok(tickPrompt.userPrompt.includes("清冷孤高的琴宗宗主"), "Brain Tick must receive cleaned charCardBio");
  assert.ok(tickPrompt.userPrompt.includes("MVU 变量基线（仅同步至 F0"), "Stale F0 MVU snapshot at F12 must be explicitly marked as baseline");
  assert.ok(initPrompt.systemPrompt.includes("===【当期台前风向与引子】==="));
  assert.ok(tickPrompt.systemPrompt.includes("===【当期台前风向与引子】==="));

  // Sync receives full long user input up to 3000 chars
  const syncPrompt = buildSyncPrompt(hCtx, st);
  assert.ok(
    syncPrompt.userPrompt.includes("【尾部关键玩家指令】"),
    "Sync must NOT chop player input at 350 chars"
  );

  // Writers' Room receives up to 10 turns of FULL prose (not replaced by <summary> or 500-char slice)
  const wrPrompt = buildWritersRoomPrompt(hCtx, st, "帮我检查正文细节有没有 OOC");
  assert.ok(wrPrompt.userPrompt.includes("F4完整正文"), "Writers Room must see turns beyond the old 4-message cap");
  assert.ok(
    wrPrompt.userPrompt.includes(longProse.slice(-60)),
    "Writers Room must receive full prose excerpt rather than replacing with <summary> or 500-char slice"
  );

  // 7) Orchestrator skips empty {} message.variables placeholders and tracks real mvuSourceFloor
  const stCtx = {
    chatId: "v507_mvu_chat",
    name1: "韩九野",
    name2: "顾雪鸢",
    characterId: 0,
    characters: [{ name: "顾雪鸢", description: "", personality: cipherBio, scenario: "" }],
    chat: [
      { is_user: false, mes: "F0开场", swipe_id: 0, variables: [{ stat_data: { 倾心度: 0, 时间: "子夜" } }] },
      { is_user: true, mes: "F1", swipe_id: 0, variables: [{}] },
      { is_user: false, mes: "F2", swipe_id: 0, variables: [{ stat_data: { 倾心度: 18, 时间: "卯时" } }] },
      { is_user: true, mes: "F3", swipe_id: 0, variables: [{}] },
      { is_user: false, mes: "F4", swipe_id: 0, variables: [{}] },
    ],
    chatMetadata: {},
  };
  const orch = new NdeV5Orchestrator({
    topWindow: {} as Window & Record<string, any>,
    getSTContext: () => stCtx,
  });
  const harvestedFromOrch = await orch.harvestCurrentContext();
  assert.equal(harvestedFromOrch.mvuSourceFloor, 2, "Must skip empty {} on F3/F4 and locate real MVU stat_data on F2");
  assert.ok(harvestedFromOrch.mvuSnapshot.includes("卯时"));
  assert.ok(harvestedFromOrch.mvuSnapshot.includes("18"));
  const freshTick = buildBrainTickPrompt(harvestedFromOrch, st, "测试");
  assert.ok(freshTick.userPrompt.includes("【MVU 硬状态变量】"), "Fresh MVU (lag < 4 floors) should keep hard-state label");

  // 8) Non-error HTTP 200 relay error payloads ({"code":400,"msg":...} / {"status":"fail",...}) caught + testApiConnection probe check
  resetTransportCachesForTest();
  const relayErrRes = await callLlmApi({
    profile: {
      provider: "openai",
      proxyMode: "direct",
      antiRefusalMode: "off",
      baseUrl: "https://relay.example.com/v1",
      apiKey: "sk-test",
      model: "gpt-test",
      customHeaders: "",
      temperature: 0.2,
      maxTokens: 512,
    },
    systemPrompt: "probe",
    userPrompt: "ping",
    expectJson: true,
    fetchImpl: (async () =>
      new Response(JSON.stringify({ code: 400, msg: "invalid api key" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch,
  });
  assert.equal(relayErrRes.ok, false, "HTTP 200 with {code:400,msg:...} must be rejected as an error");
  assert.ok((relayErrRes.error || "").includes("invalid api key"));

  const statusFailRes = await callLlmApi({
    profile: {
      provider: "openai",
      proxyMode: "direct",
      antiRefusalMode: "off",
      baseUrl: "https://relay.example.com/v1",
      apiKey: "sk-test",
      model: "gpt-test",
      customHeaders: "",
      temperature: 0.2,
      maxTokens: 512,
    },
    systemPrompt: "probe",
    userPrompt: "ping",
    expectJson: true,
    fetchImpl: (async () =>
      new Response(JSON.stringify({ status: "fail", message: "quota exceeded" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch,
  });
  assert.equal(statusFailRes.ok, false, "HTTP 200 with {status:'fail',message:...} must be rejected");

  // testApiConnection must reject HTTP 200 unexpected text lacking ok/pong/nde_v5 (no false green light)
  const badProbeOrch = new NdeV5Orchestrator({
    topWindow: {} as Window & Record<string, any>,
    getSTContext: () => stCtx,
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: "{\"hello\":\"unexpected\"}" } }] }),
        { status: 200, headers: { "content-type": "application/json" } }
      )) as typeof fetch,
  });
  badProbeOrch.apiSettings.brain = {
    provider: "openai",
    proxyMode: "direct",
    antiRefusalMode: "off",
    baseUrl: "https://relay.example.com/v1",
    apiKey: "sk-test",
    model: "gpt-test",
    customHeaders: "",
    temperature: 0.2,
    maxTokens: 512,
  };
  await badProbeOrch.testApiConnection("brain");
  assert.ok(
    badProbeOrch.testResultMsg.includes("❌") && badProbeOrch.testResultMsg.includes("unexpected"),
    "testApiConnection must fail and echo snippet when probe confirmation is absent"
  );

  // 9) CSRF transient failure MUST NOT permanently blacklist /csrf-token, and {"token":"disabled"} MUST NOT be sent as X-CSRF-Token
  resetTransportCachesForTest();
  let csrfCalls = 0;
  let sawValidCsrfHeader = false;
  const csrfRecoveryFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input);
    if (u === "/csrf-token") {
      csrfCalls += 1;
      if (csrfCalls === 1) {
        throw new Error("AbortError transient timeout");
      }
      return new Response(JSON.stringify({ token: "real-csrf-123" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (u.startsWith("/proxy/")) {
      const h = (init?.headers || {}) as Record<string, string>;
      if (h["X-CSRF-Token"] === "real-csrf-123") {
        sawValidCsrfHeader = true;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: "{\"ok\":true,\"pong\":\"nde_v5\"}" } }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response("Forbidden", { status: 403 });
    }
    throw new Error("CORS blocked direct");
  }) as typeof fetch;

  const csrfProfile = {
    provider: "openai" as const,
    proxyMode: "proxy" as const,
    antiRefusalMode: "off" as const,
    baseUrl: "https://api.example.com/v1",
    apiKey: "sk-test",
    model: "gpt-test",
    customHeaders: "",
    temperature: 0.2,
    maxTokens: 512,
  };

  // First call hits 403 and encounters a transient /csrf-token timeout
  const csrfFirstRes = await callLlmApi({
    profile: csrfProfile,
    systemPrompt: "probe",
    userPrompt: "ping",
    expectJson: true,
    fetchImpl: csrfRecoveryFetch,
    forceHostOrigin: true,
  });
  assert.equal(csrfFirstRes.ok, false);
  assert.equal(csrfCalls, 1);

  // Second call MUST still retry /csrf-token (proving transient error did not permanently blacklist it) and succeed
  const csrfRecoveryRes = await callLlmApi({
    profile: csrfProfile,
    systemPrompt: "probe",
    userPrompt: "ping",
    expectJson: true,
    fetchImpl: csrfRecoveryFetch,
    forceHostOrigin: true,
  });
  assert.equal(csrfRecoveryRes.ok, true, "Transient /csrf-token timeout must NOT permanently blacklist CSRF recovery");
  assert.equal(sawValidCsrfHeader, true);
  assert.equal(csrfCalls, 2);

  // Verify {"token":"disabled"} is filtered out, never sent as X-CSRF-Token: disabled, and does not waste a pointless retry
  resetTransportCachesForTest();
  let sawDisabledHeader = false;
  let disabledCsrfCalls = 0;
  let disabledProxyCalls = 0;
  const disabledCsrfFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input);
    if (u === "/csrf-token") {
      disabledCsrfCalls += 1;
      return new Response(JSON.stringify({ token: "disabled" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (u.startsWith("/proxy/")) {
      disabledProxyCalls += 1;
      const h = (init?.headers || {}) as Record<string, string>;
      if (String(h["X-CSRF-Token"] || "").toLowerCase() === "disabled") {
        sawDisabledHeader = true;
      }
      return new Response("Forbidden", { status: 403 });
    }
    throw new Error("Unexpected direct fetch");
  }) as typeof fetch;

  await callLlmApi({
    profile: csrfProfile,
    systemPrompt: "probe",
    userPrompt: "ping",
    expectJson: true,
    fetchImpl: disabledCsrfFetch,
    forceHostOrigin: true,
  });
  assert.equal(disabledCsrfCalls, 1, "/csrf-token should be queried on 403");
  assert.equal(disabledProxyCalls, 1, "Must not waste a retry when /csrf-token returns disabled");
  assert.equal(sawDisabledHeader, false, "X-CSRF-Token: disabled must never be sent");

  // 10) Dynamic Recent-Prose Pool & Idle-Budget Spillover:
  // 64K tier must never blow context window on 8 x 15,000-char chapters while keeping latest >=2 turns 100% full
  const longChat = Array.from({ length: 16 }, (_, idx) => {
    if (idx % 2 === 1) {
      return { is_user: true, mes: `玩家第${idx}楼行动：查看线索。` };
    }
    const body = `第${idx}楼正文` + "长文描写段落。".repeat(2100); // ~14,700 chars
    // Mix floors with <summary> and without <summary> to verify both demotion paths
    return {
      is_user: false,
      mes: idx % 4 === 0 ? `<game>${body}</game><summary>F${idx}摘要：关键推进</summary>` : `<game>${body}</game>`,
    };
  });
  const heavyWb = [
    { name: "世界观总览", content: "世".repeat(22000), constant: true },
    { name: "扩展设定", content: "扩".repeat(16000), constant: true },
  ];

  const h64 = harvestContext({
    chatId: "pool_64k",
    charName: "测试角色",
    userName: "玩家",
    charDescription: "", // Blank card: unused bio spills into Worldbook & Recent Prose
    chat: longChat,
    worldbookEntries: heavyWb,
    contextTokenBudget: 64_000,
  });
  const assistantKept64 = h64.recentTurns.filter((t) => t.role === "assistant");
  assert.ok(assistantKept64.length >= 2, "Must unconditionally keep at least latest 2 assistant turns");
  assert.ok(assistantKept64.length < 8, "64K tier must dynamically demote older long chapters instead of overflowing");
  // Latest 2 assistant turns stay 100% untruncated (~14,700 chars each, no 中段省略)
  assert.ok(!assistantKept64[assistantKept64.length - 1].proseExcerpt.includes("中段省略"));
  assert.ok(assistantKept64[assistantKept64.length - 1].proseExcerpt.length > 14_000);
  // Demoted floors MUST appear in historicalSummaries (both explicit <summary> and fallback excerpt)
  assert.ok(h64.historicalSummaries.length >= 3, "Demoted older turns must fall back into historicalSummaries");
  assert.ok(h64.historicalSummaries.some((h) => h.summary.includes("F0摘要：关键推进")));
  assert.ok(h64.historicalSummaries.some((h) => h.floor === 2 && h.summary.length > 50));
  // Blank card unused bio spillover lets Worldbook exceed raw 36% cap (33,408 -> up to ~40,800)
  assert.ok(h64.activeWorldbookLore.length > 35_000, "Unused bio budget should spill over to dense worldbooks");
  // Total harvested content must fit comfortably within 64K budget (~92,800 chars)
  const totalHarvested64 =
    h64.charCardBio.length +
    h64.activeWorldbookLore.length +
    (h64.worldbookCatalogText?.length || 0) +
    h64.mvuSnapshot.length +
    h64.historicalSummaries.reduce((a, h) => a + h.summary.length, 0) +
    h64.recentTurns.reduce((a, t) => a + t.proseExcerpt.length + t.summary.length, 0);
  assert.ok(totalHarvested64 <= (h64.budgets?.totalChars || 92_800), `Expected ${totalHarvested64} <= 92800`);

  // Same ultra-long chat at 200K budget MUST keep ALL 16 turns intact with zero demotion
  const h200 = harvestContext({
    chatId: "pool_200k",
    charName: "测试角色",
    userName: "玩家",
    charDescription: "",
    chat: longChat,
    worldbookEntries: heavyWb,
    contextTokenBudget: 200_000,
  });
  assert.equal(h200.recentTurns.length, 16, "200K tier must retain all 16 ultra-long turns without demotion");
  assert.equal(h200.historicalSummaries.length, 0);
});

test("V5.0.8 Refinements: pendingRejectedReplan with prior vault, frontSparks depletion wakeup, stance/auto prompts, checkpoint slimming, and loadStateFromChat swipeId closure", () => {
  // 1) pendingRejectedReplan triggers isRejectedReplan even when an earlier backstageVault is restored
  let st = createDefaultState("v508_reject::1");
  st = mergeBrainPayload(
    st,
    {
      arc_wave: { volumeTitle: "雾锁寒潭", tidalPhase: "seeding" },
      director_pitch: "初入药谷。",
      backstage_vault: "早期长期底牌：谷主与北境旧案有牵连。",
      brain_notes: "F2 完整手记内容",
      sparks: [{ onstage_spark: "药童在廊下欲言又止地盯着包袱", trigger_hint: "寒暄空档" }],
    },
    2,
    true
  ).state;
  st = saveFloorCheckpoint(st, 2, 0);
  // Checkpoint must strip latestBrainNotes to avoid metadata bloat
  assert.equal(st.checkpoints[0].macro.latestBrainNotes, "");
  assert.equal(st.macro.latestBrainNotes, "F2 完整手记内容");

  // Brain runs again at F6 with a draft the player will reject
  st = mergeBrainPayload(
    st,
    {
      arc_wave: { volumeTitle: "雾锁寒潭", tidalPhase: "rising" },
      director_pitch: "强行安排刺客夜袭。",
      backstage_vault: "被否决的刺客线底牌。",
      brain_notes: "F6 废案手记",
      sparks: [{ onstage_spark: "窗外屋瓦传来刺客脚步", trigger_hint: "夜深时" }],
    },
    6,
    false
  ).state;
  st = recordRejectedDraft(st, "不要刺客夜袭，改走日常人情暗流", 6);
  assert.equal(st.macro.pendingRejectedReplan, true);
  assert.ok(st.macro.backstageVault.includes("早期长期底牌"), "Earlier long-term vault must be restored");

  const hCtx = harvestContext({
    chatId: "v508_reject",
    charName: "顾雪鸢",
    userName: "玩家",
    chat: [
      { is_user: false, mes: "药谷微雨。" },
      { is_user: true, mes: "我进院落座。" },
      { is_user: false, mes: "她给你斟茶。" },
    ],
  });
  const initP = buildBrainInitPrompt(hCtx, st);
  const tickP = buildBrainTickPrompt(hCtx, st, "玩家打回旧草案重编");
  const normalState = structuredClone(st);
  normalState.macro.pendingRejectedReplan = false;
  const normalTickP = buildBrainTickPrompt(hCtx, normalState, "常规刷新");
  const syncP = buildSyncPrompt(hCtx, st);
  assert.ok(initP.systemPrompt.includes("===【当期台前风向与引子】==="));
  assert.ok(tickP.systemPrompt.includes("===【当期台前风向与引子】==="));
  assert.notEqual(
    tickP.systemPrompt,
    normalTickP.systemPrompt,
    "pendingRejectedReplan must switch into rejected-replan prompt branch even when earlier vault exists"
  );
  assert.ok(tickP.systemPrompt.includes("废案"), "Rejected-replan branch must reference rejected drafts");
  assert.ok(tickP.userPrompt.includes("更早期长期底牌："));
  assert.ok(syncP.systemPrompt.includes("d0_pick_ids"));

  // Merging a non-noop replan clears pendingRejectedReplan
  const replanned = mergeBrainPayload(
    st,
    {
      director_pitch: "雨夜围炉闲话中的试探。",
      backstage_vault: "新整合底牌。",
      sparks: [{ onstage_spark: "茶壶添水时她随口问起旧药方", trigger_hint: "斟茶空档" }],
    },
    6,
    false
  ).state;
  assert.equal(replanned.macro.pendingRejectedReplan, false);

  // 2) evaluateBrainWakeup wakes post-cooldown when usableSparks <= 1 && !hasActiveLoadBearing
  const apiCfg = createDefaultApiSettings();
  apiCfg.brainCooldownTurns = 5;
  const reserveOnly = createDefaultState("v508_ammo::1");
  reserveOnly.macro.initialized = true;
  reserveOnly.macro.initializedAtFloor = 2;
  reserveOnly.macro.lastBrainFloor = 2;
  reserveOnly.micro.turnsSinceBrain = 5;
  reserveOnly.macro.sparks = [
    {
      id: "SP_R1",
      sourceType: "thread",
      sourceId: "",
      urgency: "brewing",
      onstage_spark: "离开茶室后在巷口撞见旧识",
      trigger_hint: "离开茶室时",
      engagement: "neutral",
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
  ];
  const wakeLowAmmo = evaluateBrainWakeup(reserveOnly, apiCfg, 8, false);
  assert.equal(wakeLowAmmo.shouldWake, true);
  assert.ok(wakeLowAmmo.reason.includes("可用候选切口余量不足"));

  // During climax_blank (keep_blank), do NOT wake Brain on low ammo
  reserveOnly.micro.nextD0Action = "keep_blank";
  const quietDuringClimax = evaluateBrainWakeup(reserveOnly, apiCfg, 8, false);
  assert.equal(quietDuringClimax.shouldWake, false);

  // 3) Checkpoint swipe retention + loadStateFromChat -> reconcileLoadedChatState swipeId closure
  let chain = createDefaultState("parent_chat::1");
  chain.macro.initialized = true;
  chain.macro.initializedAtFloor = 2;
  chain.macro.lastBrainFloor = 2;
  chain.macro.directorPitch = "F2 状态";
  chain.macro.latestBrainNotes = "F2 原文手记";
  chain.micro.lastSyncedFloor = 2;
  chain = saveFloorCheckpoint(chain, 2, 0);

  // F4 swipe 0 synced -> saved
  chain.macro.directorPitch = "F4 swipe0 弃用分支";
  chain.micro.lastSyncedFloor = 4;
  chain = saveFloorCheckpoint(chain, 4, 0);

  // User swipes F4 to unseen swipe 1 -> rolls back to F2 while retaining F4(s0) in checkpoints
  const rbSwipe1 = rollbackToFloor(chain, 4, 1, 4);
  assert.equal(rbSwipe1.rolledBack, true);
  assert.equal(rbSwipe1.restoredFloor, 2);
  assert.equal(rbSwipe1.state.macro.directorPitch, "F2 状态");
  assert.equal(rbSwipe1.state.macro.latestBrainNotes, "F2 原文手记", "Rolling back within same lastBrainFloor must preserve live latestBrainNotes");
  assert.equal(
    rbSwipe1.state.checkpoints.some((c) => c.floor === 4 && c.swipeId === 0),
    true,
    "Unseen swipe rollback retains sibling F4(s0) checkpoint for instant swipe-back"
  );

  // Swiping back to F4(s0) immediately restores F4(s0)
  const rbBack0 = rollbackToFloor(rbSwipe1.state, 4, 0, 4);
  assert.equal(rbBack0.restoredFloor, 4);
  assert.equal(rbBack0.state.macro.directorPitch, "F4 swipe0 弃用分支");

  // 4-step combo: after swiping to unsynced F4(s1), user continues to F6 (synced, rawMaxFloor = 6)
  // while F4(s0) remains the only F4 checkpoint in the pool
  let advanced = rbSwipe1.state;
  advanced.macro.directorPitch = "F6 新进度";
  advanced.micro.lastSyncedFloor = 6;
  advanced = saveFloorCheckpoint(advanced, 6, 0);
  assert.equal(advanced.checkpoints.some((c) => c.floor === 4 && c.swipeId === 0), true);

  // Branch at F4(s1): reconcileLoadedChatState with (swipeId=1, floor=4) MUST roll back to F2, NOT resurrect F4(s0)!
  const branchAtF4 = reconcileLoadedChatState(advanced, "branch_f4::1", 4, 1, 4);
  assert.equal(branchAtF4.branchDetected, true);
  assert.equal(branchAtF4.truncated, true);
  assert.equal(branchAtF4.state.macro.directorPitch, "F2 状态");
  assert.equal(branchAtF4.state.micro.lastSyncedFloor, 2);

  // Orchestrator loadStateFromChat when branching at USER floor F5 (latest AI floor is F4 with swipe_id: 1)
  const branchChatF5 = [
    { is_user: false, mes: "F0 开场白", swipe_id: 0 },
    { is_user: true, mes: "F1 玩家" },
    { is_user: false, mes: "F2 AI", swipe_id: 0 },
    { is_user: true, mes: "F3 玩家" },
    { is_user: false, mes: "F4 AI swipe1", swipe_id: 1 },
    { is_user: true, mes: "F5 玩家在用户楼层开分支" },
  ];
  const orchBranch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "branch_f5_chat",
      name1: "玩家",
      name2: "顾雪鸢",
      chat: branchChatF5,
      chatMetadata: { nde_v5_story_ecology: JSON.parse(JSON.stringify(advanced)) },
    }),
  });
  orchBranch.loadStateFromChat();
  assert.equal(
    orchBranch.state.macro.directorPitch,
    "F2 状态",
    "loadStateFromChat branching at user floor F5 must scan back to F4(swipe_id=1) and never resurrect discarded F4(s0)"
  );
  assert.equal(orchBranch.state.micro.lastSyncedFloor, 2);
});

test("V5.0.9 Worldbook Plot Guidance: plot-controller survival, regex + 1-pass recursion, catalog previews, prompt weaving, and brain_tick WB refresh", async () => {
  // 1) Noise filter preserves legitimate plot-guidance titles while still blocking style/ACU/MVU noise
  const wb = selectActiveWorldbookLore(
    [
      {
        name: "主线剧情控制器",
        content: "第一阶段：主角抵达雾港码头，可先从旧船厂异响或账房失窃两条弱引导线索切入，提及黑鸦商会。",
        constant: true,
        __ndeBookSource: "char",
      },
      {
        name: "核心指导·雾港阶段推进",
        content: "若主角接触码头工人，引出夜雾禁航传闻。",
        constant: true,
        __ndeBookSource: "char",
      },
      {
        name: "内容指导控制器",
        content: "文风硬指令应当继续被拦截",
        constant: true,
        __ndeBookSource: "char",
      },
      {
        name: "正则触发·旧钟楼案",
        content: "旧钟楼顶层藏着当年大火的账簿。",
        keys: ["/钟楼|敲钟人/i"],
        __ndeBookSource: "char",
      },
      {
        name: "递归联动·黑鸦商会",
        content: "黑鸦商会暗中垄断雾港走私航线，幕后掌柜是沈三爷。",
        keys: ["黑鸦商会"],
        __ndeBookSource: "char",
      },
      {
        name: "未触发·黑市拍卖",
        content: "每月十五子时在沉船酒馆暗舱举行，流拍的铜钥匙能打开灯塔密室。",
        keys: ["沉船酒馆", "拍卖"],
        __ndeBookSource: "char",
      },
      {
        name: "全局常驻设定书",
        content: "全局书不应自动展开，目录也应保持精简不附正文预览。",
        constant: true,
        __ndeBookSource: "global",
      },
    ],
    "雨夜里远处传来低沉的敲钟人脚步声。",
    24_000,
    200,
    4_000
  );

  // Plot controllers preserved; style controller blocked
  assert.ok(wb.keys.includes("主线剧情控制器"), "剧情控制器 must no longer be misclassified as noise");
  assert.ok(wb.keys.includes("核心指导·雾港阶段推进"), "核心指导 must no longer be misclassified as noise");
  assert.ok(!wb.keys.includes("内容指导控制器"), "内容指导控制器 must still be filtered");
  // Regex key matched "敲钟人"
  assert.ok(wb.keys.includes("正则触发·旧钟楼案"), "Regex key /钟楼|敲钟人/i must activate entry");
  // 1-pass recursion: Pass-1 constant entry mentions "黑鸦商会", triggering Pass-2 entry
  assert.ok(wb.keys.includes("递归联动·黑鸦商会"), "1-pass recursion must activate entry referenced by Pass-1 content");
  // Global constant remains unactivated
  assert.ok(!wb.keys.includes("全局常驻设定书"), "Global constant entry must remain blocked from auto-injection");
  // Unmatched char entry gets concise preview in catalog; global entry stays title-only
  assert.ok(
    wb.catalogText.includes("未触发·黑市拍卖") && wb.catalogText.includes("沉船酒馆暗舱"),
    "Unmatched char/chat catalog entry must include concise preview"
  );
  assert.ok(
    wb.catalogText.includes("全局常驻设定书") && !wb.catalogText.includes("目录也应保持精简"),
    "Global catalog entry must stay compact without content preview"
  );

  // 2) Brain Init & Tick prompts distinguish static background vs worldbook plot guidance
  const hCtx = harvestContext({
    chatId: "v509_plot_wb",
    charName: "顾雪鸢",
    userName: "韩九野",
    chat: [
      { is_user: false, mes: "开场白：雾港码头雨夜初遇。" },
      { is_user: true, mes: "我打量四周，听见敲钟人的脚步。" },
      { is_user: false, mes: "雾色更浓了。" },
    ],
    worldbookEntries: [
      {
        name: "主线剧情控制器",
        content: "阶段一弱引导：引导主角留意旧船厂异响。",
        constant: true,
        __ndeBookSource: "char",
      },
      {
        name: "未触发·黑市拍卖",
        content: "每月十五在沉船酒馆暗舱举行，流拍的铜钥匙能打开灯塔密室。",
        keys: ["拍卖"],
        __ndeBookSource: "char",
      },
    ],
  });
  const st = createDefaultState("v509_plot_wb::1");
  const initP = buildBrainInitPrompt(hCtx, st);
  const tickP = buildBrainTickPrompt(hCtx, st, "周期刷新");
  assert.ok(initP.userPrompt.includes("沉船酒馆暗舱"), "Init prompt must include catalog preview");
  assert.ok(tickP.userPrompt.includes("沉船酒馆暗舱"), "Tick prompt must include catalog preview");

  // 3) Orchestrator brain_tick force-refreshes worldbook cache so mid-chat additions take effect immediately
  let wbVersion = 1;
  let capturedBrainPrompt = "";
  const orch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "v509_refresh_chat",
      name1: "玩家",
      name2: "顾雪鸢",
      chat: [
        { is_user: false, mes: "F0 开场白", swipe_id: 0 },
        { is_user: true, mes: "F1 玩家" },
        { is_user: false, mes: "F2 正文提到了新线索。", swipe_id: 0 },
      ],
      chatMetadata: {},
    }),
    getCharWorldbookNames: () => ({ primary: "雾港剧本", additional: [] }),
    getWorldbook: async () =>
      wbVersion === 1
        ? [{ name: "初始词条", content: "第一版设定。", constant: true }]
        : [
            { name: "初始词条", content: "第一版设定。", constant: true },
            { name: "中途新增剧情钩子", content: "第二幕：灯塔密室入口现世。", constant: true },
          ],
    fetchImpl: (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || "{}"));
      capturedBrainPrompt = JSON.stringify(body.messages || body);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: [
                  "===【导演便签】===",
                  "卷名：雾港暗潮",
                  "潮汐：涨潮发酵",
                  "当前主调：旧船厂与灯塔暗线渐显",
                  "===【后台底牌与后手】===",
                  "灯塔密室留待下一拍揭晓。",
                  "===【当期台前风向与引子】===",
                  "场域气压：雨夜微澜",
                  "1. 码头老更夫低声提起灯塔近来夜里常有异光｜适用时机：对话空档｜角色当下态度：故作随口一提观察玩家反应",
                ].join("\n"),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  orch.apiSettings.brain.provider = "openai";
  orch.apiSettings.brain.baseUrl = "https://mock.local/v1";
  orch.apiSettings.brain.apiKey = "sk-test";
  orch.apiSettings.brain.model = "test-model";
  orch.apiSettings.brain.antiRefusalMode = "off";

  // Warm cache with version 1
  await orch.loadWorldbookEntries(true);
  assert.equal(orch.state.macro.initialized, false);
  // Simulate user adding a new worldbook entry mid-chat, then running brain_tick
  wbVersion = 2;
  orch.state.macro.initialized = true;
  const ok = await orch.runBrain("brain_tick", true, "测试中途世界书刷新");
  assert.equal(ok, true);
  assert.ok(
    capturedBrainPrompt.includes("中途新增剧情钩子") && capturedBrainPrompt.includes("灯塔密室入口现世"),
    "brain_tick must force-refresh worldbook cache and see mid-chat newly added entries"
  );
});

test("V5.0.9 Hardening: recursion priority & guards, pre-sort 48K scan, 120-entry non-starving catalog, XML strip, and Writers Room parity", () => {
  // 1) Recursive char entry MUST NEVER evict direct chat/global hits under tight budget
  const tightWb = selectActiveWorldbookLore(
    [
      {
        name: "角色常驻总览",
        content: "雾港势力总览提到深海商会与黑帆船队。",
        constant: true,
        __ndeBookSource: "char",
      },
      {
        name: "角色递归长条",
        content: "深海商会详情。".repeat(80),
        keys: ["深海商会"],
        __ndeBookSource: "char",
      },
      {
        name: "聊天书直接命中",
        content: "玩家刚刚问起的老船长密信就在码头仓房。",
        keys: ["老船长密信"],
        __ndeBookSource: "chat",
      },
      {
        name: "全局书直接命中",
        content: "海事法规定夜航必须挂红灯。",
        keys: ["海事法"],
        __ndeBookSource: "global",
      },
    ],
    "我查到了老船长密信和海事法的线索。",
    220
  );
  assert.ok(tightWb.keys.includes("聊天书直接命中"), "Chat direct hit must outrank char 1-hop recursion");
  assert.ok(tightWb.keys.includes("全局书直接命中"), "Global direct hit must outrank char 1-hop recursion");
  assert.ok(!tightWb.keys.includes("角色递归长条"), "Recursive char entry must not evict direct hits");

  // 2) Direct hit sorted BEFORE 48K constant blob so its outgoing recursion still fires;
  //    prevent_outgoing, prevent_incoming, 1-char key, and global target are all blocked
  const guardWb = selectActiveWorldbookLore(
    [
      {
        name: "超长常驻背景",
        content: "甲".repeat(50_000),
        constant: true,
        __ndeBookSource: "char",
      },
      {
        name: "禁止出向总览",
        content: "这里提到了禁出目标词条。",
        constant: true,
        recursion: { prevent_outgoing: true },
        __ndeBookSource: "char",
      },
      {
        name: "正文直接命中源",
        content: "线索指向冰封灯塔、单字雾、入向禁令目标以及全局秘闻。",
        keys: ["古铜钥匙"],
        __ndeBookSource: "char",
      },
      {
        name: "应被递归拉出·冰封灯塔",
        content: "冰封灯塔地窖藏有航海日志。",
        keys: ["冰封灯塔"],
        __ndeBookSource: "char",
      },
      {
        name: "应被阻止·禁出目标",
        content: "不应由 prevent_outgoing 源触发。",
        keys: ["禁出目标词条"],
        __ndeBookSource: "char",
      },
      {
        name: "应被阻止·禁入目标",
        content: "标记了 excludeRecursion 不应被递归拉入。",
        keys: ["入向禁令目标"],
        excludeRecursion: true,
        __ndeBookSource: "char",
      },
      {
        name: "应被阻止·单字触发词",
        content: "单字键不应在递归阶段触发。",
        keys: ["雾"],
        __ndeBookSource: "char",
      },
      {
        name: "应被阻止·全局递归目标",
        content: "全局书不应在递归阶段被顺带拉入。",
        keys: ["全局秘闻"],
        __ndeBookSource: "global",
      },
    ],
    "我拾起了古铜钥匙。",
    80_000
  );
  assert.ok(guardWb.keys.includes("应被递归拉出·冰封灯塔"), "Direct hit must be sorted ahead of 50K constant before 48K slice");
  assert.ok(!guardWb.keys.includes("应被阻止·禁出目标"), "prevent_outgoing must block outgoing recursion");
  assert.ok(!guardWb.keys.includes("应被阻止·禁入目标"), "excludeRecursion / prevent_incoming must block incoming recursion");
  assert.ok(!guardWb.keys.includes("应被阻止·单字触发词"), "1-char key must not trigger during recursion");
  assert.ok(!guardWb.keys.includes("应被阻止·全局递归目标"), "Global entries must not trigger during recursion");

  // 3) 120-entry large worldbook under 6000-char catalog budget MUST NOT starve tail entries,
  //    and XML/HTML tags in preview must be cleanly stripped
  const largeEntries = Array.from({ length: 120 }, (_, i) => ({
    name: `事件词条_${String(i + 1).padStart(3, "0")}`,
    content:
      i === 0
        ? `<lore_entry name="第三幕"><condition>好感>60</condition>真正的弱引导情节：夜半钟声敲响后前往旧码头。</lore_entry>`
        : `第${i + 1}条世界书情节设定，包含详尽的背景与人物伏笔内容用于测试预算分配与目录防饿死。`.repeat(3),
    keys: [`触发词_${i + 1}`],
    __ndeBookSource: "char" as const,
  }));
  const largeWb = selectActiveWorldbookLore(largeEntries, "毫无匹配的普通对话", 24_000, 200, 6_000);
  assert.ok(largeWb.catalogText.includes("事件词条_001"), "First entry must be in catalog");
  assert.ok(largeWb.catalogText.includes("事件词条_120"), "120th tail entry must NOT be starved out of catalog");
  assert.ok(!largeWb.catalogText.includes("…另有"), "All 120 titles must fit without omission");
  assert.ok(largeWb.catalogText.length <= 6_000, `Catalog must stay within 6000 chars (got ${largeWb.catalogText.length})`);
  assert.ok(
    largeWb.catalogText.includes("真正的弱引导情节") &&
      !largeWb.catalogText.includes("<lore_entry") &&
      !largeWb.catalogText.includes("</condition>"),
    "XML/HTML tags must be stripped cleanly from catalog preview"
  );

  // 4) Writers' Room funnel aligns with Brain: safe 1-pass recursion + char/chat catalog previews
  const wrFunnel = selectWritersRoomWorldbookFunnel(
    [
      {
        name: "雾港码头",
        content: "雾港码头暗地里由黑鸦商会把持。",
        keys: ["雾港码头"],
        __ndeBookSource: "char",
      },
      {
        name: "黑鸦商会",
        content: "黑鸦商会幕后首领是沈三爷。",
        keys: ["黑鸦商会"],
        __ndeBookSource: "char",
      },
      {
        name: "沉船拍卖线",
        content: "每月十五子时在暗舱拍卖灯塔铜钥匙。",
        keys: ["拍卖"],
        __ndeBookSource: "char",
      },
      {
        name: "全局设定杂项",
        content: "全局杂项不应附预览。",
        constant: true,
        __ndeBookSource: "global",
      },
    ],
    {
      currentQueryText: "我们来聊聊雾港码头后面怎么写",
      recentScanText: "普通日常对话",
    }
  );
  assert.ok(wrFunnel.queryKeys.includes("雾港码头"), "Tier 1 query hit");
  assert.ok(wrFunnel.storyKeys.includes("黑鸦商会"), "Writers' Room must support safe 1-pass recursion from Tier 1");
  assert.ok(
    wrFunnel.catalogText.includes("沉船拍卖线") && wrFunnel.catalogText.includes("拍卖灯塔铜钥匙"),
    "Writers' Room catalog must include char/chat previews"
  );
  assert.ok(
    wrFunnel.catalogText.includes("全局设定杂项") && !wrFunnel.catalogText.includes("全局杂项不应附预览"),
    "Writers' Room global catalog entries must stay compact"
  );
});

test("V5.1.0: Read-only EJS controller evaluation, dynamic priority protection, anti-jitter render-hash wakeup, and structure-aware MVU trimming", async () => {
  // 1) Structure-aware formatMvuSnapshot: ALWAYS valid JSON, keeps top scalars & mentioned NPCs, collapses unmentioned
  const hugeMvu = {
    stat_data: {
      chapter: 2,
      route: "pure_love",
      time: "深秋子夜",
      npc_roster: Object.fromEntries(
        Array.from({ length: 28 }, (_, i) => [
          i === 7 ? "沈三爷" : `路人甲_${i}`,
          {
            境界: "金丹后期",
            好感: 20 + i,
            秘密档案: "很长的一段角色背景描述与随身物品清单".repeat(12),
            物品栏: ["玉佩", "密信", "灵石", "旧账簿", "药瓶", "断剑", "令牌"],
          },
        ])
      ),
    },
  };
  const compactMvuStr = formatMvuSnapshot(hugeMvu, 1200, "今晚沈三爷派人送来了一封密信。");
  assert.ok(compactMvuStr.length > 0 && compactMvuStr.length <= 1200, `Expected <=1200 chars, got ${compactMvuStr.length}`);
  const parsedMvu = JSON.parse(compactMvuStr); // MUST be valid complete JSON (never mid-sliced!)
  assert.equal(parsedMvu.stat_data.chapter, 2);
  assert.equal(parsedMvu.stat_data.route, "pure_love");
  assert.ok(parsedMvu.stat_data.npc_roster["沈三爷"], "Recent-prose mentioned NPC must be preserved");
  assert.ok(
    !compactMvuStr.includes("很长的一段角色背景描述与随身物品清单".repeat(6)),
    "Unmentioned NPC long fields must be collapsed"
  );

  // 2) Read-only EJS controller fallback pulls `disable: true` entries via getvar + getwi,
  //    never leaks raw <% ... %> code, and blocks non-EJS 内容指导控制器 while allowing EJS route controllers
  const ejsWorldbook = [
    {
      name: "剧情控制器",
      constant: true,
      enabled: true,
      __ndeBookSource: "char" as const,
      content: `<%_ const stage = getvar('stat_data.progress.stage', { defaults: 1 }); _%>
<%_ if (stage === 1) { _%><%- getwi(null, '阶段01_暗流初现') %><%_ } else if (stage === 2) { _%><%- getwi(null, '阶段02_决战雾港') %><%_ } _%>`,
    },
    {
      name: "路线控制器",
      constant: true,
      enabled: true,
      __ndeBookSource: "char" as const,
      content: `<%_ const route = getvar('stat_data.route'); const aff = getvar('stat_data.affection', { defaults: 0 }); _%>
<%_ if (route === 'pure_love') { _%><%- getwi(null, '路线_纯爱契约') %><%_ } _%>
<%_ if (aff >= 60) { _%><%- getwi(null, '好感解锁_真心相托') %><%_ } _%>`,
    },
    {
      name: "内容指导控制器",
      constant: true,
      enabled: true,
      __ndeBookSource: "char" as const,
      content: `<%- getwi(null, '好感解锁_真心相托') %>`,
    },
    {
      name: "阶段01_暗流初现",
      disable: true,
      enabled: false,
      __ndeBookSource: "char" as const,
      content: "当前阶段目标：调查码头失窃案并留意沈三爷的动向。",
    },
    {
      name: "阶段02_决战雾港",
      disable: true,
      enabled: false,
      __ndeBookSource: "char" as const,
      content: "当前阶段目标：潜入灯塔地窖揭露黑鸦商会真凶。",
    },
    {
      name: "路线_纯爱契约",
      disable: true,
      enabled: false,
      __ndeBookSource: "char" as const,
      content: "【路线硬禁忌】严格慢热纯爱，严禁出现强制胁迫或背叛桥段。",
    },
    {
      name: "好感解锁_真心相托",
      disable: true,
      enabled: false,
      __ndeBookSource: "char" as const,
      content: "好感达标解锁：角色开始向玩家透露家族旧密。",
    },
    {
      name: "巨型地理百科",
      constant: true,
      enabled: true,
      __ndeBookSource: "char" as const,
      content: "雾港地理志。".repeat(300),
    },
  ];

  // Stage 1, affection 12 -> pulls 阶段01 + 路线_纯爱契约
  const resStage1A = await resolveWorldbookControllers(ejsWorldbook, {
    stat_data: { progress: { stage: 1 }, route: "pure_love", affection: 12 },
  });
  assert.equal(resStage1A.hasControllers, true);
  assert.deepEqual(resStage1A.activeTitles, ["路线_纯爱契约", "阶段01_暗流初现"]);

  // Stage 1, affection 13 (scalar jitter below threshold 60!) -> IDENTICAL renderSig! Zero false wakeups!
  const resStage1B = await resolveWorldbookControllers(ejsWorldbook, {
    stat_data: { progress: { stage: 1 }, route: "pure_love", affection: 13 },
  });
  assert.equal(
    resStage1B.renderSig,
    resStage1A.renderSig,
    "Unrelated MVU scalar jitter (affection 12 -> 13) must NOT alter controllerRenderSig"
  );

  // Stage 2 -> renderSig changes and pulls 阶段02_决战雾港
  const resStage2 = await resolveWorldbookControllers(ejsWorldbook, {
    stat_data: { progress: { stage: 2 }, route: "pure_love", affection: 13 },
  });
  assert.notEqual(resStage2.renderSig, resStage1A.renderSig, "Stage switch must change controllerRenderSig");
  assert.deepEqual(resStage2.activeTitles, ["路线_纯爱契约", "阶段02_决战雾港"]);

  // Dynamic controller entries strictly outrank huge static encyclopedia under tight maxChars budget
  const tightDynamicWb = selectActiveWorldbookLore(resStage1A.entries, "普通开场白", 420);
  assert.ok(tightDynamicWb.text.includes("调查码头失窃案"), "Dynamic stage blueprint must be protected under tight budget");
  assert.ok(tightDynamicWb.text.includes("严禁出现强制胁迫"), "Dynamic route contract must be protected under tight budget");
  assert.ok(!tightDynamicWb.text.includes("<%_"), "Raw EJS syntax must never leak into active worldbook lore");

  // 3) Host EjsTemplate delegation enforces strict read-only no-op setvar (zero mutation of live vars)
  let hostEvalCalled = false;
  const liveVars = { stat_data: { progress: { stage: 1 }, route: "pure_love" } };
  const hostRes = await resolveWorldbookControllers(ejsWorldbook, liveVars, {
    prepareContext: async () => ({ existingHelper: true }),
    evalTemplate: async (code, ctx) => {
      hostEvalCalled = true;
      // Attempt mutating via setvar (must be no-op) and read via getwi
      (ctx as any).setvar("stat_data.progress.stage", 999);
      if (code.includes("阶段01_暗流初现")) {
        return String((ctx as any).getwi(null, "阶段01_暗流初现"));
      }
      return "";
    },
  });
  assert.equal(hostEvalCalled, true, "Must delegate to host EjsTemplate when installed");
  assert.equal(liveVars.stat_data.progress.stage, 1, "Live MVU variables must NEVER be mutated");
  assert.deepEqual(hostRes.activeTitles, ["阶段01_暗流初现"]);

  // 4) End-to-end Orchestrator: affection 12->13 stays inside cooldown; stage 1->2 pierces cooldown with exact diff!
  let currentMvu = { stat_data: { progress: { stage: 1 }, route: "pure_love", affection: 12 } };
  let brainWakeReasons: string[] = [];
  let chatMsgs: Array<Record<string, any>> = [
    { is_user: false, mes: "F0 开场白", swipe_id: 0 },
    { is_user: true, mes: "F1 玩家行动" },
    { is_user: false, mes: "F2 正文推进。", swipe_id: 0, variables: [currentMvu] },
  ];

  const orch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "v510_ejs_chat",
      name1: "玩家",
      name2: "顾雪鸢",
      chat: chatMsgs,
      chatMetadata: {},
    }),
    getCharWorldbookNames: () => ({ primary: "雾港强剧情", additional: [] }),
    getWorldbook: async () => ejsWorldbook,
    fetchImpl: (async (_url: string, init?: RequestInit) => {
      const bodyStr = String(init?.body || "");
      const isSyncCall = bodyStr.includes("consumed_spark_ids");
      if (isSyncCall) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    consumed_spark_ids: [],
                    engaged_spark_ids: [],
                    cold_spark_ids: [],
                    intensity: "calm",
                    fact_line: "常规交互推进",
                    prose_looping: false,
                    player_shifted_topic: false,
                    wake_brain: "no",
                    wake_reason: "",
                    d0_action: "auto",
                    d0_pick_id: "",
                    d0_reason: "",
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      brainWakeReasons.push(bodyStr);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: [
                  "===【导演便签】===",
                  "卷名：雾港暗潮",
                  "潮汐：蓄水铺垫",
                  "当前主调：顺着阶段蓝图展开调查",
                  "===【后台底牌与后手】===",
                  "黑鸦商会真凶留待后续揭晓。",
                  "===【当期台前风向与引子】===",
                  "场域气压：雨夜渐沉",
                  "1. 码头老账房门口掉出一张带油墨印的货单｜适用时机：对话空档｜角色当下态度：故作镇定转移话题",
                ].join("\n"),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  orch.apiSettings.brainTriggerMode = "auto";
  orch.apiSettings.brainCooldownTurns = 5;
  orch.apiSettings.brain.provider = "openai";
  orch.apiSettings.brain.baseUrl = "https://mock.local/v1";
  orch.apiSettings.brain.apiKey = "sk-test";
  orch.apiSettings.brain.model = "brain-model";
  orch.apiSettings.brain.antiRefusalMode = "off";
  orch.apiSettings.sync.provider = "openai";
  orch.apiSettings.sync.baseUrl = "https://mock.local/v1";
  orch.apiSettings.sync.apiKey = "sk-test";
  orch.apiSettings.sync.model = "sync-model";

  // Initial Brain run on Stage 1 (stamps Stage 1 renderSig)
  const initOk = await orch.runBrain("brain_init", true);
  assert.equal(initOk, true);
  assert.equal(brainWakeReasons.length, 1);
  assert.ok(brainWakeReasons[0].includes("阶段01_暗流初现"), "Brain init must see dynamically pulled Stage 1");
  assert.ok(brainWakeReasons[0].includes("严禁出现强制胁迫"), "Brain init must see dynamically pulled route contract");

  // Turn F4: affection 12 -> 13 (no threshold crossed!) -> Sync runs, stays inside cooldown (NO brain wakeup!)
  currentMvu = { stat_data: { progress: { stage: 1 }, route: "pure_love", affection: 13 } };
  chatMsgs.push(
    { is_user: true, mes: "F3 玩家聊天" },
    { is_user: false, mes: "F4 正常对话。", swipe_id: 0, variables: [currentMvu] }
  );
  await orch.runMicroSync(false);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(brainWakeReasons.length, 1, "Scalar jitter without rendered change must NOT pierce cooldown");

  // Turn F6: stage 1 -> 2 (still inside 5-turn cooldown!) -> MUST pierce cooldown immediately with exact diff!
  currentMvu = { stat_data: { progress: { stage: 2 }, route: "pure_love", affection: 13 } };
  chatMsgs.push(
    { is_user: true, mes: "F5 玩家推动主线进入第二阶段" },
    { is_user: false, mes: "F6 码头失窃案告一段落，新线索指向灯塔。", swipe_id: 0, variables: [currentMvu] }
  );
  await orch.runMicroSync(false);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(brainWakeReasons.length, 2, "Stage switch must pierce 5-turn cooldown and wake Brain immediately");
  assert.ok(
    brainWakeReasons[1].includes("阶段01_暗流初现 → 阶段02_决战雾港") &&
      brainWakeReasons[1].includes("潜入灯塔地窖揭露黑鸦商会真凶"),
    "Brain tick must receive exact stage switch diff and newly pulled Stage 2 blueprint"
  );
});

test("V5.1.0 Hardening (10 Fixes): MVU top-level containers, numeric/inline anti-jitter, keyword EJS isolation, primitive getvar defaults, 1-arg host getwi, dedup, clean attempt sets, drift guard, stat_data optional chaining & ternary precedence", async () => {
  // 1) MVU stat_data top-level containers (`世界/主角/人物/任务`) NEVER misclassified as entity dictionary,
  //    even under tight budgets that trigger packObjectWithinBudget
  const bigNpcs: Record<string, unknown> = {
    林雪: { 好感: 85, 位置: "雾港旧码头的钟楼二层", 秘辛: "手握血月教内应名册与密室铜钥匙" },
  };
  for (let i = 1; i <= 18; i++) {
    bigNpcs[`门派路人_${i}`] = {
      好感: i,
      状态: "闲置",
      长背景: "一段很长很长的无关背景设定文本".repeat(6),
    };
  }
  const realCardMvu = {
    stat_data: {
      世界: { 时间: "秋夜子时", 天气: "浓雾", 局势: "城防戒严" },
      主角: { 境界: "筑基后期", 灵力: 88, 伤势: "轻伤" },
      人物: bigNpcs,
      任务: {
        血月教调查: { 进度: "第二环", 目标: "查明钟楼接头人" },
        杂项委托A: { 进度: "未接", 说明: "无关杂项".repeat(12) },
        杂项委托B: { 进度: "未接", 说明: "无关杂项".repeat(12) },
        杂项委托C: { 进度: "未接", 说明: "无关杂项".repeat(12) },
      },
    },
  };
  const snapMod = formatMvuSnapshot(realCardMvu, 1200, "主角在钟楼与林雪接头，继续追查血月教调查的真相。");
  assert.ok(snapMod.length <= 1200 && snapMod.length > 0);
  const parsedMod = JSON.parse(snapMod) as { stat_data: Record<string, any> };
  assert.ok(parsedMod.stat_data.人物?.林雪, "Top-level `人物` container must NOT collapse into {…: N项}; mentioned 林雪 must survive");
  assert.equal(parsedMod.stat_data.人物.林雪.好感, 85);
  assert.ok(parsedMod.stat_data.任务?.血月教调查, "Top-level `任务` container must preserve mentioned 血月教调查");
  assert.equal(parsedMod.stat_data.世界?.时间, "秋夜子时");

  // Tight budget forcing packObjectWithinBudget fallback on `人物` must still keep mentioned 林雪
  const snapTight = formatMvuSnapshot(realCardMvu, 380, "林雪在雾港钟楼等候。");
  assert.ok(snapTight.length <= 380 && snapTight.length > 0);
  const parsedTight = JSON.parse(snapTight) as { stat_data: Record<string, any> };
  assert.ok(parsedTight.stat_data.世界, "Tight MVU pack must retain top-level 世界");
  if (parsedTight.stat_data.人物) {
    assert.ok(
      parsedTight.stat_data.人物.林雪 || !parsedTight.stat_data.人物["…"],
      "Tight MVU pack must prefer mentioned sub-entity 林雪 over opaque {…: N项}"
    );
  }

  // 2) Primitive second argument to readVarByPath never throws TypeError
  assert.equal(readVarByPath({ stat_data: {} }, "stat_data.stage", "init"), "init");
  assert.equal(readVarByPath({ stat_data: {} }, "level", 1), 1);
  assert.equal(readVarByPath({ stat_data: { level: 5 } }, "level", 1), 5);
  assert.equal(readVarByPath(null, "stage", "fallback_val"), "fallback_val");

  // 3) Keyword-triggered EJS entry stays keyword-only (NOT constant, NOT __ndeDynamicController, NOT in activeTitles)
  //    + enabled: true target pulled by active constant controller is deduplicated (appears once)
  //    + direct stat_data?.xxx optional chaining & ternary operator precedence (`a ? b || c : d`) work!
  const sharedEntries = [
    {
      name: "常驻主控",
      constant: true,
      enabled: true,
      __ndeBookSource: "char" as const,
      content: [
        "<% const st = getvar('stat_data.stage', 'act1'); %>",
        "当前好感：<%= getvar('stat_data.affection', 10) %> · 第<%= getvar('stat_data.day', 1) %>天",
        "<% const picked = (st === 'act1') ? (getvar('stat_data.missing') || '第一幕规则') : '第二幕规则'; %>",
        "<%- getwi(null, picked) %>",
      ].join("\n"),
    },
    {
      name: "第一幕规则",
      constant: false,
      enabled: true, // enabled: true target! Must be deduplicated when pulled by active constant controller
      keys: ["规则", "第一幕"],
      __ndeBookSource: "char" as const,
      content: "第一幕核心规则：在旧码头暗访账房，不可打草惊蛇。",
    },
    {
      name: "路人甲档案",
      constant: false, // Keyword-triggered EJS entry!
      enabled: true,
      keys: ["路人甲"],
      __ndeBookSource: "char" as const,
      content: "<% if (stat_data?.affection >= 50) { %>路人甲对主角死心塌地。<% } else { %>路人甲只是冷漠的码头搬运工。<% } %>",
    },
    {
      name: "条件空输出控制器",
      constant: true,
      enabled: true,
      __ndeBookSource: "char" as const,
      content: "<% const ghost = getwi(null, '幽灵词条'); %><% if (false) { %><%= ghost %><% } %>",
    },
    {
      name: "幽灵词条",
      constant: false,
      enabled: false,
      disable: true,
      __ndeBookSource: "char" as const,
      content: "不应进入 activeTitles 的隐藏内容",
    },
  ];

  const rA = await resolveWorldbookControllers(sharedEntries, {
    stat_data: { stage: "act1", affection: 10, day: 1 },
  });
  const rB = await resolveWorldbookControllers(sharedEntries, {
    stat_data: { stage: "act1", affection: 11, day: 2 },
  });
  // Numeric interpolation (affection 10->11, day 1->2) yields IDENTICAL renderSig!
  assert.equal(rA.renderSig, rB.renderSig, "Numeric/time interpolation in constant controller must produce identical renderSig");
  // Ghost title from empty-output controller must NOT leak into activeTitles
  assert.deepEqual(rA.activeTitles, ["第一幕规则"], "Only active non-empty constant controller titles may enter activeTitles");
  // Keyword EJS entry rendered its else-branch cleanly, kept constant: false, NOT promoted to dynamic controller
  const kwEntry = rA.entries.find((e) => e.name === "路人甲档案");
  assert.ok(kwEntry, "Keyword EJS entry must remain in entries");
  assert.equal(kwEntry.constant, false, "Keyword EJS entry must remain constant: false");
  assert.notEqual(kwEntry.__ndeDynamicController, true, "Keyword EJS entry must NOT become __ndeDynamicController");
  assert.ok(kwEntry.content?.includes("冷漠的码头搬运工") && !kwEntry.content?.includes("死心塌地"), "Direct stat_data?.affection must evaluate cleanly");
  // Selecting active lore without mentioning 路人甲: must NOT inject 路人甲, and 第一幕规则 must appear ONCE (not duplicated!)
  const loreRes = selectActiveWorldbookLore(rA.entries, "主角独自走在雾港雨夜里，回想第一幕规则。", 4000, 50, 1000);
  assert.ok(!loreRes.text.includes("路人甲"), "Unmentioned keyword EJS entry must NOT leak into active lore");
  const ruleMatches = loreRes.text.match(/在旧码头暗访账房/g) || [];
  assert.equal(ruleMatches.length, 1, "Enabled target pulled by constant controller must NOT be injected twice");
  assert.ok(!loreRes.catalogText.includes("第一幕规则"), "Absorbed target must NOT leak into unmatched catalog");

  // 4) Host EjsTemplate single-arg getwi('单参目标') + throwing hostEjs does NOT dirty activeTitles!
  const hostEntries = [
    {
      name: "单参控制器",
      constant: true,
      enabled: true,
      __ndeBookSource: "char" as const,
      content: "<%- getwi('单参目标') %>",
    },
    {
      name: "单参目标",
      constant: false,
      enabled: false,
      disable: true,
      __ndeBookSource: "char" as const,
      content: "单参 getwi 正常命中！",
    },
    {
      name: "半路抛错控制器",
      constant: true,
      enabled: true,
      __ndeBookSource: "char" as const,
      content: "<%- getwi(null, '正常回退目标') %>",
    },
    {
      name: "正常回退目标",
      constant: false,
      enabled: false,
      disable: true,
      __ndeBookSource: "char" as const,
      content: "回退求值成功",
    },
    {
      name: "脏标题目标",
      constant: false,
      enabled: false,
      disable: true,
      __ndeBookSource: "char" as const,
      content: "绝不该残留的脏标题",
    },
  ];
  const rHost = await resolveWorldbookControllers(hostEntries, { stat_data: {} }, {
    prepareContext: () => ({}),
    evalTemplate: (code, env) => {
      const getwi = env?.getwi as (a: unknown, b?: unknown) => string;
      if (code.includes("单参目标")) {
        return getwi("单参目标"); // 1-arg call!
      }
      // Call getwi on a phantom title then throw halfway -> must NOT dirty activeTitles before fallback runs!
      getwi(null, "脏标题目标");
      throw new Error("simulated mid-render crash");
    },
  });
  assert.ok(rHost.activeTitles.includes("单参目标"), "Host EjsTemplate 1-arg getwi('title') must succeed");
  assert.ok(rHost.activeTitles.includes("正常回退目标"), "Fallback after host throw must succeed");
  assert.ok(!rHost.activeTitles.includes("脏标题目标"), "Mid-render host throw must NOT dirty activeTitles");

  // 5) Bigram similarity helper differentiates small inline label tweak vs genuine inline branch switch
  const baseCtrl =
    "本阶段核心任务是在雾港旧码头调查黑鸦商会的私货去向，注意不要暴露主角身份，同时留意钟楼守夜人的巡逻规律与港口潮汐变化，当前天气：晴。";
  const minorTweak =
    "本阶段核心任务是在雾港旧码头调查黑鸦商会的私货去向，注意不要暴露主角身份，同时留意钟楼守夜人的巡逻规律与港口潮汐变化，当前天气：雨。";
  const majorSwitch =
    "第二幕终局阶段开启：黑鸦商会总舵已全面戒严，立即潜入灯塔地下密室销毁契约账簿并营救被扣押的证人！";
  assert.ok(computeTextBigramSimilarity(baseCtrl, minorTweak) >= 0.75, "Minor inline word tweak must stay >= 0.75");
  assert.ok(computeTextBigramSimilarity(baseCtrl, majorSwitch) < 0.75, "Real inline branch switch must drop < 0.75");

  // 6) Orchestrator end-to-end:
  //    - numeric interpolation & minor inline tweak do NOT pierce cooldown
  //    - baseline drift rejection during runBrain does NOT overwrite lastControllerRenderSig (so next Sync retries!)
  let driftMvu: Record<string, unknown> = {
    stat_data: { stage: 1, affection: 10, weather: "晴" },
  };
  const driftChat: Array<{ is_user: boolean; mes: string; swipe_id?: number; variables?: unknown }> = [
    { is_user: false, mes: "F0 开场白", swipe_id: 0, variables: [driftMvu] },
    { is_user: true, mes: "F1 玩家行动" },
    { is_user: false, mes: "F2 正文推进。", swipe_id: 0, variables: [driftMvu] },
  ];
  let brainCount = 0;
  let simulateDriftOnNextBrain = false;
  let orchRef!: NdeV5Orchestrator;
  orchRef = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "v510_hardening_chat",
      name1: "玩家",
      name2: "林雪",
      chat: driftChat,
      chatMetadata: {},
    }),
    getCharWorldbookNames: () => ({ primary: "重型测试书", additional: [] }),
    getWorldbook: async () => [
      {
        name: "内联状态主控",
        constant: true,
        enabled: true,
        content: [
          "<% const st = getvar('stat_data.stage', 1); %>",
          "<% if (st === 1) { %>",
          "第一幕核心任务是在雾港旧码头调查黑鸦商会的私货去向，注意隐匿行迹并观察钟楼巡逻规律。好感：<%= getvar('stat_data.affection', 10) %>｜天气：<%= getvar('stat_data.weather', '晴') %>",
          "<% } else { %>",
          "第二幕终局阶段开启：黑鸦商会总舵已全面戒严，立即潜入灯塔地下密室销毁契约账簿并营救被扣押的证人！",
          "<% } %>",
        ].join("\n"),
      },
    ],
    fetchImpl: (async (_url: string, init?: RequestInit) => {
      const bodyStr = String(init?.body || "");
      const isSync = bodyStr.includes("sync-model");
      if (isSync) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    consumed_spark_ids: [],
                    expired_spark_ids: [],
                    intensity: "calm",
                    fact_line: "平缓推进",
                    improv_seed: "",
                    scene_shifted: false,
                    next_stage_mode: "play_picks",
                    d0_pick_ids: orchRef.state.macro.sparks[0]?.id ? [orchRef.state.macro.sparks[0].id] : [],
                    brief_for_brain: "",
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      brainCount += 1;
      if (simulateDriftOnNextBrain) {
        simulateDriftOnNextBrain = false;
        // Simulate a real concurrent turn + floor-stamped topology drift (F8 > baseFloor F6) while Brain was running
        driftChat.push(
          { is_user: true, mes: "F7 玩家在后台推演期间继续互动" },
          { is_user: false, mes: "F8 期间发生突发场景转移。", swipe_id: 0, variables: [driftMvu] }
        );
        orchRef.state.micro.pendingTopologyChange = true;
        orchRef.state.micro.topologyChangeReason = "并发场景突变";
        orchRef.state.micro.topologyDriftFloor = 8;
        orchRef.state.micro.topologyDriftReason = "并发场景突变";
        orchRef.state.micro.lastSyncedFloor = 8;
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: [
                  "===【导演便签】===",
                  "卷名：雾港暗潮",
                  "潮汐：蓄水铺垫",
                  "当前主调：稳步调查",
                  "===【后台底牌与后手】===",
                  "幕后线索留待发酵。",
                  "===【当期台前风向与引子】===",
                  "场域气压：雾气渐浓",
                  "1. 账房窗缝透出半盏未熄的油灯｜适用时机：夜巡空档｜角色当下态度：试探守夜人口风",
                ].join("\n"),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  orchRef.apiSettings.brainTriggerMode = "auto";
  orchRef.apiSettings.brainCooldownTurns = 5;
  orchRef.apiSettings.brain.provider = "openai";
  orchRef.apiSettings.brain.baseUrl = "https://mock.local/v1";
  orchRef.apiSettings.brain.apiKey = "sk-test";
  orchRef.apiSettings.brain.model = "brain-model";
  orchRef.apiSettings.brain.antiRefusalMode = "off";
  orchRef.apiSettings.sync.provider = "openai";
  orchRef.apiSettings.sync.baseUrl = "https://mock.local/v1";
  orchRef.apiSettings.sync.apiKey = "sk-test";
  orchRef.apiSettings.sync.model = "sync-model";

  await orchRef.runBrain("brain_init", true);
  assert.equal(brainCount, 1);
  const stage1Sig = orchRef.state.micro.lastControllerRenderSig;
  assert.ok(stage1Sig, "Brain init should record Stage 1 controllerRenderSig");

  // Affection 10 -> 11 AND weather 晴 -> 雨 (high similarity >= 0.75): must NOT pierce cooldown!
  driftMvu = { stat_data: { stage: 1, affection: 11, weather: "雨" } };
  driftChat.push(
    { is_user: true, mes: "F3 玩家观察码头" },
    { is_user: false, mes: "F4 下起了小雨。", swipe_id: 0, variables: [driftMvu] }
  );
  await orchRef.runMicroSync(false);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(brainCount, 1, "Numeric interpolation + minor weather tweak must NOT pierce cooldown");

  // Stage 1 -> 2 inline branch switch (similarity < 0.75), with simulated baseline drift rejection on runBrain:
  // lastControllerRenderSig MUST remain at stage1Sig (NOT overwritten by rejected run!)
  driftMvu = { stat_data: { stage: 2, affection: 11, weather: "雨" } };
  driftChat.push(
    { is_user: true, mes: "F5 进入第二幕" },
    { is_user: false, mes: "F6 商会戒严。", swipe_id: 0, variables: [driftMvu] }
  );
  simulateDriftOnNextBrain = true;
  const accepted = await orchRef.runBrain("brain_tick", true, "测试漂移拦截");
  assert.equal(accepted, false, "Drift-guarded Brain run must return false");
  assert.equal(
    orchRef.state.micro.lastControllerRenderSig,
    stage1Sig,
    "Rejected Brain run must NOT overwrite lastControllerRenderSig"
  );
  // Clear simulated drift flag and push next turn F10: verify Sync STILL detects the unapplied Stage 2 switch and wakes Brain!
  orchRef.state.micro.pendingTopologyChange = false;
  orchRef.state.micro.topologyDriftFloor = -1;
  orchRef.state.micro.topologyDriftReason = "";
  driftChat.push(
    { is_user: true, mes: "F9 玩家潜入灯塔" },
    { is_user: false, mes: "F10 灯塔密室门缝微开。", swipe_id: 0, variables: [driftMvu] }
  );
  await orchRef.runMicroSync(false);
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(brainCount, 3, "Next Sync must still detect unapplied inline Stage 2 branch switch and pierce cooldown");
  assert.notEqual(
    orchRef.state.micro.lastControllerRenderSig,
    stage1Sig,
    "Accepted Brain run must update lastControllerRenderSig to Stage 2"
  );
});

test("V5.1.1 External Memory Bridge: reads ST-BaiBai-Book, ACU, and native Summarize into Brain/WritersRoom only while keeping Sync and @D0 physically isolated", async () => {
  // 1) ST-BaiBai-Book: getHistory({ before }) + getSnapshot() with NPC awareness/deception, active plans, and prose-mentioned priority
  let capturedBefore: number | null = null;
  const mockBaiBaiWindow = {
    STBaiBaiBook: {
      getHistory: (opts?: { before?: number }) => {
        capturedBefore = typeof opts?.before === "number" ? opts.before : null;
        return {
          text: "[第1-40楼合卷] 主角在雾港与林雪立下灯塔密约，并瞒着她收起了半枚残印。\n[第41-80楼合卷] 商船封港后两人借宿旧药铺。",
          coverage: { covered: 80, missing: 0 },
        };
      },
      getSnapshot: () => ({
        timeline: { currentTime: "冬月初九 子时", location: "雾港旧药铺二楼" },
        plans: [
          { title: "查清雾港灯塔暗账", status: "active", detail: "约定满月前潜入灯塔顶层" },
          { title: "旧码头交接货单", status: "completed", detail: "已完结旧账" },
        ],
        npcs: {
          "路人甲": { relation: "点头之交", knows: ["城南粮价上涨"] },
          "路人乙": { relation: "陌生人", knows: ["昨天刚下雪"] },
          "林雪": {
            relation: "半信半疑的同行者",
            knows: ["主角曾去过旧码头"],
            deceptions: ["误以为残印已被海盗抢走"],
          },
        },
        items: [{ name: "半枚青铜残印", note: "藏在暗袋中" }],
      }),
    },
  };

  const bbSnap = await harvestExternalMemory({
    topWindow: mockBaiBaiWindow,
    stContext: {},
    beforeFloor: 84,
    recentScanText: "林雪把灯芯挑亮，低声询问旧码头的货单。",
    maxChronicleChars: 2400,
    maxLedgerChars: 2400,
    enabled: true,
  });

  assert.equal(capturedBefore, 84, "getHistory must receive exact beforeFloor boundary");
  assert.deepEqual(bbSnap.sources, ["柏宝书"]);
  assert.equal(bbSnap.replacesEarlySummaries, true);
  assert.ok(bbSnap.chronicleText.includes("灯塔密约"));
  assert.ok(bbSnap.ledgerText.includes("冬月初九"));
  assert.ok(bbSnap.ledgerText.includes("查清雾港灯塔暗账"));
  assert.equal(bbSnap.ledgerText.includes("旧码头交接货单"), false, "Completed plans must be filtered out");
  assert.ok(bbSnap.ledgerText.includes("林雪"), "Prose-mentioned NPC must be retained");
  assert.ok(bbSnap.ledgerText.includes("误以为残印已被海盗抢走"), "NPC deception/awareness blindspot must be preserved");
  assert.ok(
    bbSnap.ledgerText.indexOf("林雪") < bbSnap.ledgerText.indexOf("路人甲"),
    "Prose-mentioned NPC must sort ahead of unmentioned background NPCs"
  );

  // Verify harvester skips redundant early <summary> tags when externalMemoryReplacesSummaries is true
  const longChat = Array.from({ length: 18 }, (_, idx) => ({
    is_user: idx % 2 === 0,
    mes:
      idx % 2 === 0
        ? `玩家行动 #${idx}`
        : `<summary>早年重复摘要_${idx}</summary>这是第 ${idx} 楼的正文内容，林雪在灯下整理药草。`,
  }));
  const harvestedWithExt = harvestContext({
    chatId: "ext_mem_harvest_test",
    charName: "林雪",
    userName: "玩家",
    chat: longChat,
    contextTokenBudget: 64_000,
    externalMemorySources: bbSnap.sources,
    externalMemoryChronicle: bbSnap.chronicleText,
    externalMemoryLedger: bbSnap.ledgerText,
    externalMemoryReplacesSummaries: bbSnap.replacesEarlySummaries,
  });
  assert.equal(
    harvestedWithExt.historicalSummaries.some((h) => h.summary.includes("早年重复摘要_1")),
    false,
    "Early <summary> covered by external multi-layer chronicle must not be duplicated"
  );
  assert.equal(harvestedWithExt.externalMemoryReplacesSummaries, true);

  // 2) AlbusKen/shujuku ACU: exportTableAsJson() JSON string with sheet_* tables
  const acuJson = JSON.stringify({
    sheet_0: {
      name: "剧情推进与格林推演规则",
      content: [
        ["规则名", "正文"],
        ["抢方向盘提示词", "SHOULD_BE_SKIPPED_NOISE_999"],
      ],
    },
    sheet_1: {
      name: "纪要表",
      content: [
        ["阶段", "事件经过", "结果"],
        ["第一夜", "潜入盐仓查账", "拿到密信"],
        ["第二夜", "城门突围", "与顾沉暂别"],
      ],
    },
    sheet_2: {
      name: "重要角色表",
      content: [
        ["姓名", "关系", "当前认知"],
        ["无名船夫", "中立", "只知道雾很大"],
        ["顾沉", "同盟", "尚不知密信已被调包"],
      ],
    },
    sheet_3: {
      name: "任务事件表",
      content: [
        ["任务", "状态", "进展"],
        ["破解盐仓账本", "进行中", "缺最后一页密钥"],
        ["买草药", "已完成", "无"],
      ],
    },
  });

  const acuSnap = await harvestExternalMemory({
    topWindow: {
      AutoCardUpdaterAPI: {
        exportTableAsJson: () => acuJson,
      },
    },
    stContext: {},
    beforeFloor: 60,
    recentScanText: "顾沉站在屋檐下盯着盐仓方向。",
    maxChronicleChars: 2400,
    maxLedgerChars: 2400,
    enabled: true,
  });

  assert.deepEqual(acuSnap.sources, ["龙血玄黄(ACU)"]);
  assert.equal(acuSnap.replacesEarlySummaries, false, "ACU chronicle complements without assuming full floor coverage");
  assert.ok(acuSnap.chronicleText.includes("潜入盐仓查账"));
  assert.equal(acuSnap.chronicleText.includes("SHOULD_BE_SKIPPED_NOISE_999"), false, "Prompt/rule tables must be skipped");
  assert.equal(acuSnap.ledgerText.includes("SHOULD_BE_SKIPPED_NOISE_999"), false, "Prompt/rule tables must never leak into ledger");
  assert.ok(acuSnap.ledgerText.includes("顾沉"));
  assert.ok(acuSnap.ledgerText.includes("尚不知密信已被调包"));
  assert.ok(acuSnap.ledgerText.includes("破解盐仓账本"));
  assert.equal(acuSnap.ledgerText.includes("买草药"), false, "Done ACU rows should be skipped");
  assert.ok(
    acuSnap.ledgerText.indexOf("顾沉") < acuSnap.ledgerText.indexOf("无名船夫"),
    "Prose-mentioned ACU character row must sort first"
  );

  // When BOTH STBaiBaiBook and ACU are installed, BaiBai-Book owns chronicle while ACU supplements ledger without duplicating chronicle
  const dualSnap = await harvestExternalMemory({
    topWindow: {
      STBaiBaiBook: mockBaiBaiWindow.STBaiBaiBook,
      AutoCardUpdaterAPI: { exportTableAsJson: () => acuJson },
    },
    stContext: {},
    beforeFloor: 84,
    recentScanText: "林雪与顾沉在旧药铺碰头。",
    maxChronicleChars: 2400,
    maxLedgerChars: 3000,
    enabled: true,
  });
  assert.deepEqual(dualSnap.sources, ["柏宝书", "龙血玄黄(ACU)"]);
  assert.ok(dualSnap.chronicleText.includes("灯塔密约"));
  assert.equal(dualSnap.chronicleText.includes("潜入盐仓查账"), false, "ACU chronicle must not duplicate BaiBai-Book chronicle");
  assert.ok(dualSnap.ledgerText.includes("角色档案与态度状态"));
  assert.ok(dualSnap.ledgerText.includes("重要角色表"));

  // 3) SillyTavern native Summarize fallback when neither plugin is installed
  const nativeSnap = await harvestExternalMemory({
    topWindow: {},
    stContext: {
      chatMetadata: {
        extensions: {
          summarize: {
            memory: "前三十楼回顾：主角与林雪在渡口达成协议，共同追查失踪的药师。",
          },
        },
      },
    },
    beforeFloor: 30,
    enabled: true,
  });
  assert.deepEqual(nativeSnap.sources, ["酒馆内置摘要"]);
  assert.equal(nativeSnap.replacesEarlySummaries, false);
  assert.ok(nativeSnap.chronicleText.includes("共同追查失踪的药师"));

  // 4) Defensive resilience: throwing external APIs never crash harvest, and enabled=false returns empty immediately
  let brokenCalled = false;
  const brokenSnap = await harvestExternalMemory({
    topWindow: {
      STBaiBaiBook: {
        getHistory: () => {
          brokenCalled = true;
          throw new Error("corrupt plugin store");
        },
        getSnapshot: () => {
          throw new Error("corrupt snapshot");
        },
      },
      AutoCardUpdaterAPI: {
        exportTableAsJson: () => "{not valid json",
      },
    },
    stContext: {},
    beforeFloor: 20,
    enabled: true,
  });
  assert.equal(brokenCalled, true);
  assert.deepEqual(brokenSnap.sources, []);
  assert.equal(brokenSnap.chronicleText, "");
  assert.equal(brokenSnap.ledgerText, "");

  let disabledCalled = false;
  const disabledSnap = await harvestExternalMemory({
    topWindow: {
      STBaiBaiBook: {
        getHistory: () => {
          disabledCalled = true;
          return "should not run";
        },
      },
    },
    stContext: {},
    beforeFloor: 20,
    enabled: false,
  });
  assert.equal(disabledCalled, false, "Disabled bridge must never touch external APIs");
  assert.deepEqual(disabledSnap.sources, []);

  // 5) Prompt & Orchestrator E2E: Brain + Writers' Room + Diagnostics receive external memory, Sync & @D0 NEVER touch it
  let extHistoryCalls = 0;
  let extSnapshotCalls = 0;
  let extAcuCalls = 0;
  const brainBodies: string[] = [];
  const syncBodies: string[] = [];
  const writersRoomBodies: string[] = [];

  // 18 messages so chat.length > recentTurnLimit (beforeFloor > 0) and getHistory({ before }) actually executes
  const e2eChat = Array.from({ length: 18 }, (_, i) => ({
    is_user: i % 2 === 0,
    mes:
      i % 2 === 0
        ? `F${i} 我推开旧药铺木门查看药柜。`
        : `F${i} 林雪听见动静抬头看你，手边还放着那张药方。`,
  }));
  const e2eMeta: Record<string, unknown> = {};

  const e2eTopWin = {
    STBaiBaiBook: {
      getHistory: () => {
        extHistoryCalls += 1;
        return {
          text: "[第1-20楼编年史] EXTERNM_SECRET_CHRONICLE_TOKEN 两人曾在渡口避雨。",
          coverage: { covered: 20, missing: 0 },
        };
      },
      getSnapshot: () => {
        extSnapshotCalls += 1;
        return {
          npcs: {
            "林雪": {
              knows: ["主角懂辨认药草"],
              deceptions: ["EXTERNM_DECEPTION_TOKEN_林雪误以为密信已毁"],
            },
          },
        };
      },
    },
    AutoCardUpdaterAPI: {
      exportTableAsJson: () => {
        extAcuCalls += 1;
        return JSON.stringify({
          sheet_1: {
            name: "任务事件表",
            content: [
              ["任务", "状态"],
              ["EXTERNM_ACU_QUEST_TOKEN_查明药方来源", "进行中"],
            ],
          },
        });
      },
    },
  };

  const e2eOrch = new NdeV5Orchestrator({
    topWindow: e2eTopWin as unknown as Window,
    getSTContext: () => ({
      chatId: "ext_mem_e2e_chat",
      name1: "玩家",
      name2: "林雪",
      chat: e2eChat,
      chatMetadata: e2eMeta,
    }),
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const bodyStr = String(init?.body || "");
      const parsed = JSON.parse(bodyStr);
      const model = String(parsed.model || "");
      const allPromptText = JSON.stringify(parsed.messages || []);
      if (model === "sync-model") {
        syncBodies.push(allPromptText);
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    intensity: "calm",
                    consumed_spark_ids: [],
                    engaged_spark_ids: [],
                    cold_spark_ids: [],
                    fact_line: "二人在药铺碰面",
                    d0_action: "auto",
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (allPromptText.includes("编剧圆桌") || allPromptText.includes("接下来怎么衔接渡口伏笔")) {
        writersRoomBodies.push(allPromptText);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "建议先顺着药方牵出渡口伏笔，暂不拆穿密信真相。" } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      brainBodies.push(allPromptText);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: [
                  "===【导演便签】===",
                  "卷名：旧铺余温",
                  "潮汐：蓄水铺垫",
                  "当前主调：克制试探",
                  "===【后台底牌与后手】===",
                  "林雪并不知道密信仍完好。",
                  "===【当期台前风向与引子】===",
                  "场域气压：药香微苦",
                  "1. 桌角那张药方背面留着半截潮湿墨印｜适用时机：递茶间隙｜角色当下态度：试探对方是否识得笔迹",
                ].join("\n"),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });

  e2eOrch.updateApiSettings({
    ...createDefaultApiSettings(),
    externalMemoryBridge: true,
    brainContextTokenBudget: 64_000,
    brainTriggerMode: "manual",
    brain: {
      ...createDefaultApiSettings().brain,
      provider: "openai",
      baseUrl: "https://mock.local/v1",
      apiKey: "sk-test",
      model: "brain-model",
      proxyMode: "direct",
      antiRefusalMode: "off",
    },
    sync: {
      ...createDefaultApiSettings().sync,
      provider: "openai",
      baseUrl: "https://mock.local/v1",
      apiKey: "sk-test",
      model: "sync-model",
      proxyMode: "direct",
    },
  });

  // 5a) Brain init must receive external chronicle + NPC awareness + ACU quest ledger and record sources
  await e2eOrch.runBrain("brain_init", true);
  assert.equal(brainBodies.length, 1);
  assert.ok(brainBodies[0].includes("EXTERNM_SECRET_CHRONICLE_TOKEN"), "Brain prompt must receive external chronicle");
  assert.ok(brainBodies[0].includes("EXTERNM_DECEPTION_TOKEN"), "Brain prompt must receive NPC awareness/deception ledger");
  assert.ok(brainBodies[0].includes("EXTERNM_ACU_QUEST_TOKEN"), "Brain prompt must receive ACU quest ledger");
  assert.deepEqual(e2eOrch.state.micro.externalMemorySources, ["柏宝书", "龙血玄黄(ACU)"]);

  // Diagnostic report must surface V5.1.3 header and active external memory bridge sources
  const diagMd = buildDiagnosticReportMarkdown({
    state: e2eOrch.state,
    apiSettings: e2eOrch.apiSettings,
    lastD0Text: "",
    charName: "林雪",
    userName: "玩家",
  });
  assert.ok(diagMd.includes(`NDE V${NDE_DISPLAY_VERSION}`), `Diagnostic report must report NDE V${NDE_DISPLAY_VERSION}`);
  assert.ok(diagMd.includes("外部记忆只读桥接"), "Diagnostic report must include external memory bridge status");
  assert.ok(diagMd.includes("柏宝书"));

  // 5b) Writers' Room must also see external memory context
  await e2eOrch.sendWritersRoomMessage("接下来怎么衔接渡口伏笔？");
  assert.equal(writersRoomBodies.length, 1);
  assert.ok(writersRoomBodies[0].includes("EXTERNM_SECRET_CHRONICLE_TOKEN"), "Writers' Room must receive external chronicle");
  assert.ok(writersRoomBodies[0].includes("EXTERNM_DECEPTION_TOKEN"), "Writers' Room must receive external NPC ledger");

  // 5c) runMicroSync MUST NOT probe external memory APIs AND Sync prompt + @D0 MUST NOT contain external memory tokens
  const callsBeforeSync = extHistoryCalls + extSnapshotCalls + extAcuCalls;
  e2eChat.push(
    { is_user: true, mes: "我接过茶杯。" },
    { is_user: false, mes: "林雪轻轻咳嗽了一声。" }
  );
  await e2eOrch.runMicroSync(false);
  const callsAfterSync = extHistoryCalls + extSnapshotCalls + extAcuCalls;
  assert.equal(callsAfterSync, callsBeforeSync, "runMicroSync must skip external memory probing for zero per-turn overhead");
  assert.equal(syncBodies.length, 1);
  assert.equal(syncBodies[0].includes("EXTERNM_SECRET_CHRONICLE_TOKEN"), false, "Sync prompt must never receive external chronicle");
  assert.equal(syncBodies[0].includes("EXTERNM_DECEPTION_TOKEN"), false, "Sync prompt must never receive external NPC deception ledger");
  assert.equal(syncBodies[0].includes("EXTERNM_ACU_QUEST_TOKEN"), false, "Sync prompt must never receive external ACU ledger");

  // Direct buildSyncPrompt isolation sanity check even if HarvestedContext carries external fields
  const directSyncPrompt = buildSyncPrompt(harvestedWithExt, e2eOrch.state);
  assert.equal(directSyncPrompt.userPrompt.includes("灯塔密约"), false);
  assert.equal(directSyncPrompt.userPrompt.includes("误以为残印已被海盗抢走"), false);

  // @D0 compass isolation sanity check
  const d0Block = compileAdvisoryCompass(e2eOrch.state).d0Text;
  assert.equal(d0Block.includes("EXTERNM_SECRET_CHRONICLE_TOKEN"), false);
  assert.equal(d0Block.includes("EXTERNM_DECEPTION_TOKEN"), false);
  assert.equal(d0Block.includes("EXTERNM_ACU_QUEST_TOKEN"), false);

  // Also check buildBrainTickPrompt receives external memory sections cleanly
  const tickPrompt = buildBrainTickPrompt(harvestedWithExt, e2eOrch.state, "常规刷新");
  assert.ok(tickPrompt.userPrompt.includes("外部事实台账与角色认知档案"));
  assert.ok(tickPrompt.userPrompt.includes("外部长程编年史"));
  assert.ok(tickPrompt.userPrompt.includes("误以为残印已被海盗抢走"));

  // Check mergeApiSettings preserves externalMemoryBridge toggle (default true, explicit false respected)
  assert.equal(mergeApiSettings({}, createDefaultApiSettings()).externalMemoryBridge, true);
  assert.equal(mergeApiSettings({ externalMemoryBridge: false }, createDefaultApiSettings()).externalMemoryBridge, false);
});

test("V5.1.1 Audit Hardening: ST-BaiBai-Book v1 real schema (state/sceneFocus/coverage/knowledge/MemNpc/MemItem/MemPlan/relativeText), default-off harvestCurrentContext, ACU 当前进度 & long chronicle, WR floor bridge, and Tick recentFacts dedup", async () => {
  // 1) ST-BaiBai-Book v1 exact PublicHistory & PublicSnapshot schema
  const bbsV1Incomplete = {
    STBaiBaiBook: {
      getHistory: () => ({
        text: "[1988/09/25] 绝对时间旧文本",
        relativeText: "[三天前 1988/09/25] 相对时间锚点文本：主角在盐仓外与周捕头交锋。",
        coverage: { complete: false, missingAiFloors: [38, 41] },
      }),
      getSnapshot: () => ({
        apiVersion: 1,
        coverage: { complete: false, missingAiFloors: [38, 41] },
        state: {
          time: "1988/09/28 戌时",
          location: "归雁客栈二楼",
          locationPath: ["王都", "城西区", "归雁客栈", "二楼雅间"],
          sceneFocus: {
            situation: "雨夜对峙，账册就压在茶盘底下",
            participants: ["主角", "周捕头", "林雪"],
            tension: "双方各怀鬼胎，随时可能翻脸",
            pendingBeat: "戌时三刻城门落锁前必须决定是否交出暗账",
          },
        },
        protagonist: {
          identity: "落魄查案人",
          condition: "左臂轻伤",
          outfit: "沾雨青布长衫",
        },
        plans: [
          {
            id: "plan:1#0",
            kind: "suspense",
            content: "查清盐铁暗账背后的幕后签押人",
            status: "open",
            targetTime: "三日后子时",
          },
          {
            id: "plan:2#0",
            kind: "plan",
            content: "已撤回的旧计划",
            status: "resolved",
            outcome: "cancelled",
          },
        ],
        npcs: [
          {
            id: "npc:周捕头",
            name: "周捕头",
            gender: "男",
            age: "38",
            title: "城防司捕头",
            condition: "右肩旧伤未愈",
            affinityInner: -1,
            affinityOuter: 1,
            affinityNote: "表面客气，实则怀疑主角藏匿账册",
          },
          {
            id: "npc:纯档案路人",
            name: "纯档案路人",
            gender: "女",
            age: "22",
            desc: "茶铺掌柜，话少眼尖",
          },
        ],
        knowledge: [
          { who: "周捕头", text: "只知道主角昨晚去过城西，不知道暗账藏在茶盘下" },
          { who: "林雪", text: "知道主角左臂受伤" },
        ],
        items: [
          {
            id: "item:盐铁暗账",
            name: "盐铁暗账",
            desc: "夹着半枚火漆印的私账",
            qty: 2,
            carried: false,
            location: "归雁客栈二楼茶盘底",
          },
        ],
      }),
    },
  };

  const v1Snap = await harvestExternalMemory({
    topWindow: bbsV1Incomplete,
    stContext: {},
    beforeFloor: 42,
    recentScanText: "周捕头推门进来，目光扫过二楼茶盘和盐铁暗账。",
    maxChronicleChars: 3000,
    maxLedgerChars: 3200,
    enabled: true,
  });

  // 1a) relativeText preferred over text, and complete:false / missingAiFloors disables replacesEarlySummaries!
  assert.ok(v1Snap.chronicleText.includes("三天前"), "Must prefer relativeText over absolute text");
  assert.equal(v1Snap.replacesEarlySummaries, false, "coverage.complete=false / missingAiFloors must NOT clear NDE <summary> fallback");

  // 1b) state.time / state.locationPath / state.sceneFocus / protagonist extracted cleanly
  assert.ok(v1Snap.ledgerText.includes("1988/09/28 戌时"), "Must read snap.state.time");
  assert.ok(v1Snap.ledgerText.includes("王都 / 城西区 / 归雁客栈 / 二楼雅间"), "Must read snap.state.locationPath");
  assert.ok(v1Snap.ledgerText.includes("账册就压在茶盘底下"), "Must read snap.state.sceneFocus.situation");
  assert.ok(v1Snap.ledgerText.includes("戌时三刻城门落锁"), "Must read snap.state.sceneFocus.pendingBeat");
  assert.ok(v1Snap.ledgerText.includes("左臂轻伤"), "Must read protagonist.condition");

  // 1c) plans carry [悬念] + targetTime without redundant ：[open], and resolved plans filtered
  assert.ok(v1Snap.ledgerText.includes("[悬念]"), "MemPlan kind=suspense must render [悬念] tag");
  assert.ok(v1Snap.ledgerText.includes("目标时间=三日后子时"), "MemPlan targetTime must be preserved");
  assert.equal(v1Snap.ledgerText.includes("[open]"), false, "Default open status must NOT append redundant [open]");
  assert.equal(v1Snap.ledgerText.includes("已撤回的旧计划"), false, "Resolved plan must be skipped");

  // 1d) MemNpc title / condition / affinityInner & Outer & Note extracted; fallback NEVER leaks id/gender
  assert.ok(v1Snap.ledgerText.includes("身份=城防司捕头"));
  assert.ok(v1Snap.ledgerText.includes("即时状态=右肩旧伤未愈"));
  assert.ok(v1Snap.ledgerText.includes("内心不喜欢(-1)"));
  assert.ok(v1Snap.ledgerText.includes("外在友善亲近(+1)"));
  assert.ok(v1Snap.ledgerText.includes("表面客气，实则怀疑主角藏匿账册"));
  assert.equal(v1Snap.ledgerText.includes("id:npc:"), false, "Fallback must NEVER dump raw internal id:npc:");
  assert.equal(v1Snap.ledgerText.includes("gender:"), false, "Fallback must NEVER dump raw internal gender:");
  assert.ok(v1Snap.ledgerText.includes("茶铺掌柜，话少眼尖"), "Safe fallback should still keep descriptive desc");

  // 1e) snap.knowledge ledger extracted
  assert.ok(v1Snap.ledgerText.includes("角色对主角的了解清单"));
  assert.ok(v1Snap.ledgerText.includes("不知道暗账藏在茶盘下"));

  // 1f) MemItem desc / qty / carried=false / location all preserved
  assert.ok(v1Snap.ledgerText.includes("盐铁暗账×2"), "MemItem qty must be preserved");
  assert.ok(v1Snap.ledgerText.includes("夹着半枚火漆印的私账"), "MemItem desc must be preserved");
  assert.ok(v1Snap.ledgerText.includes("存放:归雁客栈二楼茶盘底"), "MemItem carried=false + location must be preserved");

  // Complete coverage (complete: true, missingAiFloors: []) DOES enable replacesEarlySummaries
  const v1Complete = await harvestExternalMemory({
    topWindow: {
      STBaiBaiBook: {
        getHistory: () => ({
          relativeText: "[昨天] 完整无缺口的编年史。",
          coverage: { complete: true, missingAiFloors: [] },
        }),
      },
    },
    stContext: {},
    beforeFloor: 42,
    enabled: true,
  });
  assert.equal(v1Complete.replacesEarlySummaries, true);

  // 2) harvestCurrentContext defaults includeExternalMemory = false (no wasted calls on normal events)
  let probeCalls = 0;
  const probeOrch = new NdeV5Orchestrator({
    topWindow: {
      STBaiBaiBook: {
        getHistory: () => {
          probeCalls += 1;
          return { relativeText: "编年史", coverage: { complete: true, missingAiFloors: [] } };
        },
        getSnapshot: () => {
          probeCalls += 1;
          return { state: { time: "子时" } };
        },
      },
    } as unknown as Window,
    getSTContext: () => ({
      chatId: "default_off_ext_chat",
      name1: "玩家",
      name2: "林雪",
      chat: Array.from({ length: 20 }, (_, i) => ({ is_user: i % 2 === 0, mes: `F${i} 正文` })),
      chatMetadata: {},
    }),
  });
  await probeOrch.harvestCurrentContext(false);
  assert.equal(probeCalls, 0, "harvestCurrentContext(false) default MUST NOT probe external memory APIs");
  await probeOrch.harvestCurrentContext(false, true);
  assert.equal(probeCalls, 2, "harvestCurrentContext(false, true) MUST probe external memory APIs when explicitly requested");

  // 3) ACU: 《任务与事件表》 with `当前进度` header filters `已完成`, and 《纪要表》 preserves >160-char chronicle prose
  const longChronicleTail = "末尾伏笔_TOKEN_320CHARS_青铜钥匙其实在掌柜袖中";
  const longChronicleBody = "这是一段超过三百字的纪要正文，记录了第一幕到第三幕在城西盐仓与渡口之间发生的完整博弈、证词矛盾、账本移交以及各方势力的暗中调动细节，确保不会在160字处被腰斩。".repeat(4) + longChronicleTail;
  assert.ok(longChronicleBody.length > 320);
  const acuRealJson = JSON.stringify({
    sheet_1: {
      name: "任务与事件表",
      content: [
        ["任务名称", "发布者", "当前进度", "详细描述"],
        ["旧码头巡查", "周捕头", "已完成", "早已结案的旧任务"],
        ["查验货单", "掌柜", "已完成（昨夜交割）", "带括号说明的已完结任务"],
        ["追查火漆印来源", "林雪", "进行中", "刚发现半枚印记"],
      ],
    },
    sheet_2: {
      name: "纪要表",
      content: [
        ["时间", "纪要正文"],
        ["冬月初八", longChronicleBody],
      ],
    },
  });
  const acuRealSnap = await harvestExternalMemory({
    topWindow: { AutoCardUpdaterAPI: { exportTableAsJson: () => acuRealJson } },
    stContext: {},
    beforeFloor: 40,
    recentScanText: "林雪正在查验火漆印。",
    maxChronicleChars: 3000,
    maxLedgerChars: 3000,
    enabled: true,
  });
  assert.equal(acuRealSnap.ledgerText.includes("旧码头巡查"), false, "ACU `当前进度=已完成` row must be filtered out");
  assert.equal(acuRealSnap.ledgerText.includes("查验货单"), false, "ACU `当前进度=已完成（...）` row must be filtered out");
  assert.ok(acuRealSnap.ledgerText.includes("追查火漆印来源"), "Active ACU task must be retained");
  assert.ok(
    acuRealSnap.chronicleText.includes(longChronicleTail),
    "ACU chronicle table cell > 160 chars must NOT be truncated at 160 chars"
  );

  // 4) Writers' Room intermediate floor bridge (F34..F39 between external beforeFloor=34 and slice(-10) F40..F49)
  const chat50 = Array.from({ length: 50 }, (_, i) => ({
    is_user: i % 2 === 0,
    mes: i % 2 === 0 ? `F${i} 玩家提问_${i}` : `F${i} 正文关键线索_FLOOR_${i}_桥接验证。`,
  }));
  const h50 = harvestContext({
    chatId: "wr_gap_chat",
    charName: "林雪",
    userName: "玩家",
    chat: chat50,
    contextTokenBudget: 100_000, // recentTurnLimit = 16 -> recentTurns covers F34..F49
    externalMemorySources: ["柏宝书"],
    externalMemoryChronicle: "[F0-F33 外部编年史] 早年事件。",
    externalMemoryReplacesSummaries: true,
    externalMemoryBeforeFloor: 34,
  });
  assert.equal(h50.recentTurns[0].floor, 34);
  assert.equal(h50.externalMemoryBeforeFloor, 34);

  const wrState = createDefaultState("wr_gap_chat::1");
  wrState.macro.initialized = true;
  const wrPrompt = buildWritersRoomPrompt(h50, wrState, "刚才35楼的线索怎么接？");
  assert.ok(wrPrompt.userPrompt.includes("FLOOR_35_桥接验证"), "Writers Room must bridge F34..F39 omitted by slice(-10)");
  assert.ok(wrPrompt.userPrompt.includes("FLOOR_49_桥接验证"), "Writers Room must include latest full prose F40..F49");

  // 5) buildBrainTickPrompt must NOT duplicate recentFacts < externalMemoryBeforeFloor (F10/F20) into chronicle,
  //    while still keeping intermediate recentFacts >= externalMemoryBeforeFloor when recentTurns starts later!
  wrState.micro.recentFacts = [
    { floor: 10, fact: "EARLY_DUPLICATE_FACT_F10" },
    { floor: 20, fact: "EARLY_DUPLICATE_FACT_F20" },
    { floor: 35, fact: "INTERMEDIATE_DEMOTED_FACT_F35" },
    { floor: 41, fact: "本阶段进展 F41" },
    { floor: 42, fact: "本阶段进展 F42" },
    { floor: 43, fact: "本阶段进展 F43" },
    { floor: 44, fact: "本阶段进展 F44" },
    { floor: 45, fact: "本阶段进展 F45" },
    { floor: 46, fact: "本阶段进展 F46" },
  ];
  const h50Demoted = {
    ...h50,
    recentTurns: h50.recentTurns.slice(-10), // simulate budget demotion so earliestRecentFloor = 40 > externalMemoryBeforeFloor = 34
  };
  const tickDedup = buildBrainTickPrompt(h50Demoted, wrState, "测试去重");
  assert.equal(
    tickDedup.userPrompt.includes("EARLY_DUPLICATE_FACT_F10"),
    false,
    "Early recentFacts (< externalMemoryBeforeFloor) must NOT duplicate external chronicle"
  );
  assert.equal(
    tickDedup.userPrompt.includes("[F20 场记归档]"),
    false,
    "Early recentFacts (< externalMemoryBeforeFloor) must NOT enter chronicle archive"
  );
  assert.ok(
    tickDedup.userPrompt.includes("[F35 场记归档] INTERMEDIATE_DEMOTED_FACT_F35"),
    "Intermediate recentFacts (>= externalMemoryBeforeFloor && < earliestRecentFloor) must still bridge demoted floors"
  );
});

test("V5.1.2 Backstage/Stage Firewall, Anti-Sycophancy, Lean Sync, Manual One-Shot Stage-Up, Window Expiration, and Writers' Room Snapshot-ID Replacement", async () => {
  // 1) Volume title normalization fixes nested `第1卷「第1卷「...」` everywhere while keeping default placeholder
  assert.equal(normalizeVolumeTitle("第1卷「第1卷「暮雨听松」"), "暮雨听松");
  assert.equal(normalizeVolumeTitle("第2卷：『霜降寒潭』"), "霜降寒潭");
  assert.equal(normalizeVolumeTitle("「雨夜茶庄」"), "雨夜茶庄");
  assert.equal(normalizeVolumeTitle("第一卷（待开卷）"), "第一卷（待开卷）");

  // Accidental [钉板] / [高优] OOC tags emitted by Brain must be stripped defensively, never entering @D0
  const parsedBrain = parseBrainProseOutput(`
===【导演便签】===
卷名：第1卷「第1卷「暮雨听松」
潮汐：涨潮发酵
当前主调：夜深人静，回屋独处前尚有旧账待结。

===【后台底牌与后手】===
账房先生其实藏了半页密信。

===【当期台前风向与引子】===
场域气压：子时客栈柴房灯光将灭，掌柜正准备锁门。
1. 掌柜临走前低声叮嘱明早渡口查货的暗号｜适用时机：告别间隙｜角色当下态度：故作镇定地试探你是否听出弦外之音
2. [钉板][备用] 回到客房关门独处后，书案上那只旧瓷瓶的残药隐隐渗出微光｜适用时机：独自回房换气时｜角色当下态度：房内静谧无外人打扰
3. [备用] 后院马厩传来陌生马蹄轻踏声｜适用时机：夜间外围动静｜角色当下态度：马夫在暗处警觉观望
  `);
  assert.ok(parsedBrain, "parseBrainProseOutput must parse V5.1.2 tags cleanly");
  assert.equal(parsedBrain.arc_wave?.volumeTitle, "暮雨听松", "Nested volume prefix must be stripped at parse time");
  assert.equal(parsedBrain.sparks?.length, 3);
  assert.equal(parsedBrain.sparks?.[1]?.urgency, "brewing", "Unified pool parses [钉板][备用] as brewing");
  assert.equal(
    parsedBrain.sparks?.[1]?.onstage_spark.includes("钉板"),
    false,
    "Accidental [钉板] OOC tag must be stripped from onstage_spark"
  );

  // 2) Firewall strictly enforces backstage/stage boundary: fresh Brain turn surfaces top 2 candidates,
  //    ZERO OOC directive/pinned labels ever leak into @D0
  let st = createDefaultState("v512_clean_stage::1");
  st = mergeBrainPayload(st, parsedBrain, 16, true).state;
  const frontId = st.macro.sparks.find((s) => s.onstage_spark.includes("渡口查货"))!.id;
  const bottleReserveId = st.macro.sparks.find((s) => s.onstage_spark.includes("旧瓷瓶"))!.id;
  const stableReserveId = st.macro.sparks.find((s) => s.onstage_spark.includes("马蹄"))!.id;

  const d0Auto = compileAdvisoryCompass(st);
  assert.deepEqual(d0Auto.selectedSparkIds, [frontId], "Fresh Brain turn surfaces top 1 candidate");
  assert.equal(d0Auto.d0Text.includes("钉板"), false, "@D0 must never leak OOC 钉板 terms");
  assert.ok(d0Auto.d0Text.includes("第1卷「暮雨听松」"), "Volume title must never duplicate 第1卷 prefix");

  // 3) Manual one-shot stage-up (`toggleManualPickSpark`): toggles spark in nextD0PickIds,
  //    respects busy guard, toggles off, and auto-resets on sync & deletion
  const pickChatMeta: Record<string, unknown> = {};
  const pickOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v512_pick_test",
      name1: "玩家",
      name2: "林雪",
      chat: [
        { is_user: false, mes: "开场白" },
        { is_user: true, mes: "我先回客房休息。" },
        { is_user: false, mes: "你推开客房木门，烛火微摇。" },
      ],
      chatMetadata: pickChatMeta,
    }),
    fetchImpl: (async () => new Response("server error", { status: 500 })) as typeof fetch,
  });
  pickOrch.loadStateFromChat();
  pickOrch.state = mergeBrainPayload(createDefaultState(pickOrch.state.chatBindingKey), parsedBrain, 2, true).state;
  pickOrch.apiSettings.sync.baseUrl = "https://api.example.com/v1";
  pickOrch.apiSettings.sync.apiKey = "test-key";
  pickOrch.apiSettings.sync.model = "mock-sync";
  pickOrch.apiSettings.sync.antiRefusalMode = "off";

  const pBottleId = pickOrch.state.macro.sparks.find((s) => s.onstage_spark.includes("旧瓷瓶"))!.id;
  // Simulate post-first-turn manual pick toggling (Turn-0 unpick behavior is verified in Test #65)
  pickOrch.state.micro.turnsSinceBrain = 1;
  // Busy guard blocks manual stage-up while brain/sync is running
  pickOrch.busyKind = "sync";
  pickOrch.toggleManualPickSpark(pBottleId);
  assert.equal(pickOrch.state.micro.nextD0Action, "auto", "Manual pick must be ignored while sync is busy");
  pickOrch.busyKind = "";

  // Toggle ON -> promotes spark into nextD0PickIds & @D0 with pure in-story candidate label
  pickOrch.toggleManualPickSpark(pBottleId);
  assert.equal(pickOrch.state.micro.nextD0Action, "pick");
  assert.equal(pickOrch.state.micro.nextD0PickId, pBottleId);
  assert.deepEqual(pickOrch.state.micro.nextD0PickIds, [pBottleId]);
  assert.ok(pickOrch.lastShownSparkIds.includes(pBottleId), "Manually picked spark must surface in @D0");
  assert.ok(
    pickOrch.lastD0Text.includes("可选切口"),
    "Picked spark must use pure in-story candidate phrasing"
  );
  assert.equal(pickOrch.lastD0Text.includes("钉板"), false, "Picked spark @D0 must have zero OOC wording");
  assert.equal(pickOrch.lastD0Text.includes("玩家指定"), false, "Picked spark @D0 must have zero OOC player-meta wording");

  // Toggle OFF -> cleanly returns to auto
  pickOrch.toggleManualPickSpark(pBottleId);
  assert.equal(pickOrch.state.micro.nextD0Action, "auto");
  assert.equal(pickOrch.state.micro.nextD0PickId, "");
  assert.deepEqual(pickOrch.state.micro.nextD0PickIds, []);

  // Anti-stick on degraded sync: manual pick resets back to auto even if cheap Sync API fails
  pickOrch.toggleManualPickSpark(pBottleId);
  assert.equal(pickOrch.state.micro.nextD0Action, "pick");
  await pickOrch.runMicroSync(true);
  assert.equal(
    pickOrch.state.micro.nextD0Action,
    "auto",
    "Degraded micro-sync must release one-shot manual pick so it never sticks"
  );

  // Anti-stick on spark deletion
  pickOrch.state.micro.nextD0PickIds = [];
  pickOrch.toggleManualPickSpark(pBottleId);
  assert.equal(pickOrch.state.micro.nextD0Action, "pick");
  pickOrch.deleteBoardItem("sparks", pBottleId);
  assert.equal(pickOrch.state.micro.nextD0Action, "auto", "Deleting picked spark must reset nextD0Action to auto");
  assert.equal(pickOrch.state.micro.nextD0PickId, "");
  assert.deepEqual(pickOrch.state.micro.nextD0PickIds, []);

  // Anti-stick on applySyncResult: Sync's play_picks replaces stale manual pick bottleReserveId
  st.micro.nextD0Action = "pick";
  st.micro.nextD0PickId = bottleReserveId;
  st.micro.nextD0PickIds = [bottleReserveId];
  st = applySyncResult(
    st,
    {
      consumed_spark_ids: [],
      intensity: "friction",
      fact_line: "掌柜交待了明早渡口暗号",
      next_stage_mode: "play_picks",
      d0_pick_ids: [frontId],
      brief_for_brain: "子时柴房正在谈渡口暗号",
    },
    18
  ).state;
  assert.equal(st.micro.partnerFieldNoteFloor, 18, "partnerFieldNoteFloor must track floor of brief_for_brain");
  assert.equal(st.micro.nextD0Action, "pick", "play_picks sets nextD0Action to pick");
  assert.deepEqual(st.micro.nextD0PickIds, [frontId], "Stale manual pick bottleReserveId must not stick");

  // 4) `expired_spark_ids` retires sparks cleanly, `scene_shifted: true` mutes stale onstageDirection in @D0,
  //    and post-cap validation clears invalid pick
  st.micro.nextD0Action = "pick";
  st.micro.nextD0PickIds = [bottleReserveId];
  const syncExpired = applySyncResult(
    st,
    {
      consumed_spark_ids: [],
      expired_spark_ids: [frontId, bottleReserveId, stableReserveId],
      scene_shifted: true,
      intensity: "calm",
      fact_line: "天已大亮，主角直接来到渡口码头",
      next_stage_mode: "replan_now",
      d0_pick_ids: [bottleReserveId],
      brief_for_brain: "天亮转场渡口码头，旧柴房切口全部失效",
    },
    20
  );
  st = syncExpired.state;
  assert.equal(st.macro.sparks.some((s) => s.id === frontId), false, "Expired plot spark must be purged cleanly");
  assert.equal(st.macro.sparks.some((s) => s.id === bottleReserveId), false, "Unshown candidate must expire and be purged cleanly");
  assert.equal(st.macro.sparks.some((s) => s.id === stableReserveId), false, "Second candidate must expire and be purged cleanly");
  assert.equal(st.micro.staleOnstageDirection, true);
  assert.equal(st.micro.nextD0Action, "keep_blank", "When replan_now leaves zero valid picks, nextD0Action falls back to keep_blank");
  assert.deepEqual(st.micro.nextD0PickIds, []);

  const d0Shifted = compileAdvisoryCompass(st);
  assert.equal(
    d0Shifted.d0Text.includes("子时客栈柴房灯光将灭"),
    false,
    "Stale onstageDirection must be muted in @D0 after scene_shifted"
  );

  // All sparks expired -> evaluateBrainWakeup wakes Brain cleanly on ammo depletion (no removed pinned-miss trigger)
  const wakeEmpty = evaluateBrainWakeup(st, createDefaultApiSettings(), 20, false);
  assert.equal(wakeEmpty.shouldWake, true, "Zero remaining available sparks must wake Brain");

  // 5) Prompt alignment checks: anti-sycophancy in Brain & Writers' Room, zero [钉板] instruction,
  //    ultra-thin recentFacts window & slow-burn protection in Sync, and MVU/partner staleness guards
  const hCtxStale = harvestContext({
    chatId: "v512_stale_check",
    charName: "林雪",
    userName: "玩家",
    chat: Array.from({ length: 26 }, (_, i) => ({
      is_user: i % 2 === 0,
      mes: `F${i} 正文内容`,
    })),
    mvuVariables: { 地点: "旧柴房", 时间: "子时" },
    mvuSourceFloor: null,
  });
  const initPrompt = buildBrainInitPrompt(hCtxStale, st);
  assert.equal(initPrompt.systemPrompt.includes("[钉板]"), false, "Brain init prompt must not instruct [钉板] tags");

  const tickPromptStale = buildBrainTickPrompt(hCtxStale, st, "重编");
  assert.equal(tickPromptStale.systemPrompt.includes("[钉板]"), false, "Brain tick prompt must not instruct [钉板] tags");
  assert.equal(
    tickPromptStale.userPrompt.includes("钉板引子过窗提醒"),
    false,
    "Brain tick prompt must not carry removed missedPinnedSparkNote"
  );
  assert.ok(
    tickPromptStale.userPrompt.includes("来源楼层未知，可能已落后于最新正文 F25"),
    "MVU with mvuSourceFloor=null at lastFloor>=4 must emit staleness warning"
  );
  assert.equal(
    tickPromptStale.userPrompt.includes("子时柴房正在谈渡口暗号"),
    false,
    "partnerFieldNote from F18 must be dropped by F25 (>4 floors old)"
  );
  assert.equal(
    tickPromptStale.userPrompt.includes("已过时间/场景窗口失效的旧引子"),
    false,
    "enforceSlotCaps purges expired sparks cleanly in V5.2.1"
  );

  const syncPrompt = buildSyncPrompt(hCtxStale, st);
  assert.ok(syncPrompt.systemPrompt.includes("expired_spark_ids"));
  assert.ok(syncPrompt.systemPrompt.includes("scene_shifted"));
  assert.ok(
    syncPrompt.systemPrompt.includes("next_stage_mode") && syncPrompt.systemPrompt.includes("climax_blank"),
    "Sync prompt must use V5.2.2 mutually-exclusive next_stage_mode"
  );
  assert.ok(
    syncPrompt.userPrompt.includes("近几轮事件与认知流水") &&
      syncPrompt.userPrompt.includes("天已大亮，主角直接来到渡口码头"),
    "Sync user prompt must include compact zero-spoiler recentFacts window"
  );

  const wrPrompt = buildWritersRoomPrompt(hCtxStale, st, "我想让她直接无条件投降");
  assert.ok(wrPrompt.systemPrompt.length > 100 && wrPrompt.userPrompt.includes("我想让她直接无条件投降"));

  // 6) Loaded corrupted volumeTitle self-heals via reconcileLoadedChatState
  const corrupted = createDefaultState("corrupt_vol::1");
  corrupted.macro.initialized = true;
  corrupted.macro.arcWave.volumeTitle = "第1卷「第1卷「寒江夜雪」";
  const healed = reconcileLoadedChatState(corrupted, "corrupt_vol::1", 6);
  assert.equal(healed.state.macro.arcWave.volumeTitle, "寒江夜雪", "reconcileLoadedChatState must self-heal nested volume prefix");

  // 7) Writers' Room: writes back externalMemorySources, parses arbitrary tag order (`[方案一] [替换钉板#2]`),
  //    binds snapshot directive IDs (immune to editing directives before adopting), and ignores out-of-range `#99`
  const wrChatMeta: Record<string, unknown> = {};
  const wrOrch = new NdeV5Orchestrator({
    topWindow: {
      STBaiBaiBook: {
        getHistory: () => ({ relativeText: "早年渡口旧事", coverage: { complete: true, missingAiFloors: [] } }),
        getSnapshot: () => ({ state: { time: "辰时", location: "渡口" } }),
      },
    } as unknown as Window,
    getSTContext: () => ({
      chatId: "v512_wr_test",
      name1: "玩家",
      name2: "林雪",
      chat: [
        { is_user: false, mes: "开场白" },
        { is_user: true, mes: "你好" },
        { is_user: false, mes: "次日渡口风平浪静。" },
      ],
      chatMetadata: wrChatMeta,
    }),
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: [
                  "这里给你两个不同方案供选择：",
                  "方案一：今晚回屋独处试瓷瓶。",
                  "方案二：先过白天码头任务，明晚再试。",
                  "[PROPOSAL] [方案一] [替换钉板#2] 今晚回屋独处时谨慎试探旧瓷瓶功效",
                  "[PROPOSAL] [替换钉板#99] [方案二] 先稳妥推进白天码头戏，次日夜里再开瓷瓶线",
                ].join("\n"),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )) as typeof fetch,
  });
  wrOrch.apiSettings.brain.baseUrl = "https://api.example.com/v1";
  wrOrch.apiSettings.brain.apiKey = "test-key";
  wrOrch.apiSettings.brain.model = "mock-brain";
  wrOrch.apiSettings.brain.antiRefusalMode = "off";
  wrOrch.addDirective("保持慢热克制的氛围");
  wrOrch.addDirective("主角当前尚不知晓瓷瓶的秘密，禁止直接动用");
  const d1Id = wrOrch.state.directives[0].id;
  const d2Id = wrOrch.state.directives[1].id;

  await wrOrch.sendWritersRoomMessage("瓷瓶线什么时候开比较好？");
  assert.deepEqual(
    wrOrch.state.micro.externalMemorySources,
    ["柏宝书"],
    "sendWritersRoomMessage must write back detected externalMemorySources"
  );
  const lastWr = wrOrch.state.writersRoom[wrOrch.state.writersRoom.length - 1];
  assert.equal(lastWr.proposals?.length, 2, "Both distinct option proposals must be parsed");
  assert.equal(
    lastWr.proposals?.[0]?.text,
    "[方案一] 今晚回屋独处时谨慎试探旧瓷瓶功效",
    "Reversed tag order `[方案一] [替换钉板#2]` must strip replace tag and keep `[方案一]` cleanly"
  );
  assert.deepEqual(lastWr.proposals?.[0]?.replacesDirectiveIds, [d2Id]);
  assert.deepEqual(lastWr.proposals?.[1]?.replacesDirectiveIds, [], "Out-of-range #99 must bind to empty ID array");

  // Mutate directives BEFORE adopting: disable #1 and add #3 so live index #2 now points to #3 instead of d2Id!
  wrOrch.toggleDirective(d1Id);
  wrOrch.addDirective("新增第三条无关规则");
  const d3Id = wrOrch.state.directives[2].id;

  // Adopting Proposal #1 must disable d2Id (exact snapshot target), NOT d3Id!
  wrOrch.adoptWritersProposal(lastWr.id, lastWr.proposals![0].id);
  assert.equal(wrOrch.state.directives.find((d) => d.id === d2Id)?.enabled, false, "Exact snapshot target d2Id must be disabled");
  assert.equal(wrOrch.state.directives.find((d) => d.id === d3Id)?.enabled, true, "Unrelated new directive d3Id must stay enabled");
  assert.equal(
    wrOrch.state.directives[3].text,
    "今晚回屋独处时谨慎试探旧瓷瓶功效",
    "Adopted directive must strip display-only [方案一] prefix"
  );

  // Adopting Proposal #2 (out-of-range #99) must disable ZERO existing enabled directives
  wrOrch.adoptWritersProposal(lastWr.id, lastWr.proposals![1].id);
  assert.equal(wrOrch.state.directives.find((d) => d.id === d3Id)?.enabled, true, "Out-of-range #99 must never disable any directive");
});

test("MemoGraph Read-Only Bridge: zero-side-effect IDB guards, swipe replay, overrides, openLoop/epistemic formatting, chapters, and Brain-only isolation", async () => {
  // Helper: minimal in-memory mock IDBFactory for testing read-only MemoGraph queries without creating real browser storage
  const createMockMemoGraphIdb = (opts: {
    hasDb?: boolean;
    supportsDatabases?: boolean;
    deltas?: unknown[];
    chapters?: unknown[];
    overridesByChat?: Record<string, unknown>;
  }) => {
    let openCalls = 0;
    let databasesCalls = 0;
    let upgradeAborts = 0;
    let closeCalls = 0;

    const makeReq = <T>(result: T): IDBRequest<T> => {
      const req: Record<string, any> = { result, error: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        if (typeof req.onsuccess === "function") req.onsuccess({ target: req });
      });
      return req as unknown as IDBRequest<T>;
    };

    const idb: Record<string, any> = {
      open: (_name: string) => {
        openCalls += 1;
        const req: Record<string, any> = {
          result: null,
          error: null,
          transaction: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => {
          if (!opts.hasDb) {
            let aborted = false;
            req.transaction = {
              abort: () => {
                aborted = true;
                upgradeAborts += 1;
              },
            };
            if (typeof req.onupgradeneeded === "function") {
              req.onupgradeneeded({ oldVersion: 0, newVersion: 1, target: req });
            }
            if (aborted) {
              if (typeof req.onerror === "function") req.onerror({ target: req });
              return;
            }
          }
          const storeSet = new Set(["deltas", "chapters", "overrides"]);
          const db = {
            onversionchange: null,
            objectStoreNames: { contains: (n: string) => storeSet.has(n) },
            close: () => {
              closeCalls += 1;
            },
            transaction: (_stores: string[], mode: string) => {
              assert.equal(mode, "readonly", "NDE MUST open MemoGraph IndexedDB strictly in readonly mode");
              return {
                objectStore: (storeName: string) => {
                  if (storeName === "deltas") {
                    const rows = (opts.deltas || []) as any[];
                    return {
                      indexNames: { contains: (n: string) => n === "chatId" },
                      index: () => ({
                        getAll: (cid: string) => makeReq(rows.filter((r) => r.chatId === cid)),
                      }),
                      getAll: () => makeReq(rows),
                    };
                  }
                  if (storeName === "chapters") {
                    const rows = (opts.chapters || []) as any[];
                    return {
                      indexNames: { contains: (n: string) => n === "chatId" },
                      index: () => ({
                        getAll: (cid: string) => makeReq(rows.filter((r) => r.chatId === cid || r.value?.chatId === cid)),
                      }),
                      getAll: () => makeReq(rows),
                    };
                  }
                  if (storeName === "overrides") {
                    const map = opts.overridesByChat || {};
                    return {
                      get: (cid: string) => makeReq(map[cid] ?? null),
                    };
                  }
                  throw new Error(`Unexpected store: ${storeName}`);
                },
              };
            },
          };
          req.result = db;
          if (typeof req.onsuccess === "function") req.onsuccess({ target: req });
        });
        return req as unknown as IDBOpenDBRequest;
      },
    };

    if (opts.supportsDatabases !== false) {
      idb.databases = async () => {
        databasesCalls += 1;
        return opts.hasDb ? [{ name: "memograph-v1", version: 2 }] : [];
      };
    }

    return {
      idb: idb as unknown as IDBFactory,
      stats: () => ({ openCalls, databasesCalls, upgradeAborts, closeCalls }),
    };
  };

  // 1) Zero-side-effect guard A: no chatMetadata.memograph anchor -> NEVER touches IndexedDB at all
  const guardNoAnchor = createMockMemoGraphIdb({ hasDb: true });
  const emptyNoAnchor = await harvestExternalMemory({
    stContext: { chatId: "plain_chat", chatMetadata: {}, chat: [] },
    beforeFloor: 8,
    indexedDB: guardNoAnchor.idb,
  });
  assert.deepEqual(emptyNoAnchor.sources, []);
  assert.equal(guardNoAnchor.stats().openCalls, 0);
  assert.equal(guardNoAnchor.stats().databasesCalls, 0);

  // 2) Zero-side-effect guard B: anchor exists, `databases()` reports no `memograph-v1` -> NEVER calls `open()`
  const guardNoDb = createMockMemoGraphIdb({ hasDb: false, supportsDatabases: true });
  const emptyNoDb = await harvestExternalMemory({
    stContext: {
      chatId: "mg_missing",
      chatMetadata: { memograph: { version: 1, chatId: "mg_missing", lastExtractedFloor: 5, updatedAt: 10 } },
      chat: [],
    },
    beforeFloor: 8,
    indexedDB: guardNoDb.idb,
  });
  assert.deepEqual(emptyNoDb.sources, []);
  assert.equal(guardNoDb.stats().databasesCalls, 1);
  assert.equal(guardNoDb.stats().openCalls, 0);

  // 3) Zero-side-effect guard C: Safari/WebView without `databases()`, DB missing -> aborts `onupgradeneeded` (oldVersion === 0)
  const guardSafariAbort = createMockMemoGraphIdb({ hasDb: false, supportsDatabases: false });
  const emptySafari = await harvestExternalMemory({
    stContext: {
      chatId: "mg_safari",
      chatMetadata: { memograph: { version: 1, chatId: "mg_safari", lastExtractedFloor: 5, updatedAt: 10 } },
      chat: [],
    },
    beforeFloor: 8,
    indexedDB: guardSafariAbort.idb,
  });
  assert.deepEqual(emptySafari.sources, []);
  assert.equal(guardSafariAbort.stats().openCalls, 1);
  assert.equal(guardSafariAbort.stats().upgradeAborts, 1, "Must abort upgrade transaction when DB does not exist");

  // 4) Pure projection: swipe path filtering, dedup, overrides (merge/delete/patch), resolveLoopIds, invalidateEdgeIds, chapters
  const sampleBundle = {
    deltas: [
      // Floor 1 (active swipe 0): entities + open loops + epistemic edges
      {
        chatId: "mg_story",
        floorId: 1,
        swipeId: 0,
        extractedAt: 100,
        status: "ok",
        timeMark: { anchor: "深秋·戌时", days: 1, slot: "夜" },
        upsertEntities: [
          { id: "ent_lin", name: "林舟", kind: "character", aliases: ["林掌柜"], summary: "茶楼暗线接头人", firstFloor: 1, lastFloor: 1 },
          { id: "ent_lin_dup", name: "茶楼掌柜", kind: "character", aliases: [], summary: "", firstFloor: 1, lastFloor: 1 },
          { id: "ent_su", name: "苏砚", kind: "character", aliases: [], summary: "来查旧账的账房先生", firstFloor: 1, lastFloor: 1 },
          { id: "ent_trash", name: "误提取路人", kind: "character", aliases: [], summary: "应被删除", firstFloor: 1, lastFloor: 1 },
        ],
        upsertEvents: [
          {
            id: "evt_seal",
            floorId: 1,
            swipeId: 0,
            modality: "FACT",
            actorIds: ["ent_lin_dup"],
            atom: "茶楼地下密室藏着半枚失窃官印",
            salience: 0.9,
            openLoop: {
              id: "loop_seal",
              description: "官印另一半仍在城防司手里",
              triggerCondition: "苏砚核对秋税账册时",
              status: "open",
            },
          },
          {
            id: "evt_old_debt",
            floorId: 1,
            swipeId: 0,
            modality: "FACT",
            actorIds: ["ent_su"],
            atom: "苏砚承诺三天内归还茶银",
            salience: 0.6,
            openLoop: {
              id: "loop_debt",
              description: "归还茶银的约定",
              triggerCondition: "三日后结算",
              status: "open",
            },
          },
        ],
        upsertEdges: [
          {
            id: "edg_conceal",
            kind: "CONCEALS",
            fromId: "ent_lin_dup",
            toId: "evt_seal",
            label: "隐瞒",
            detail: "故意对外宣称地下室早已坍塌封死",
            validFromFloor: 1,
            sourceFloor: 1,
            weight: 0.95,
          },
          {
            id: "edg_unaware",
            kind: "UNAWARE_OF",
            fromId: "ent_su",
            toId: "evt_seal",
            label: "不知情",
            detail: "以为官印早随旧案沉江",
            validFromFloor: 1,
            sourceFloor: 1,
            weight: 0.9,
          },
          {
            id: "edg_old_belief",
            kind: "MISBELIEVES",
            fromId: "ent_su",
            toId: "ent_lin",
            label: "误以为",
            detail: "早年误以为林舟已迁居江南",
            validFromFloor: 1,
            sourceFloor: 1,
            weight: 0.8,
          },
          {
            id: "edg_trash",
            kind: "KNOWS",
            fromId: "ent_trash",
            toId: "evt_seal",
            label: "已知",
            validFromFloor: 1,
            sourceFloor: 1,
            weight: 0.5,
          },
        ],
      },
      // Floor 3 WRONG swipe 0 (should be ignored because active swipe on floor 3 is 1)
      {
        chatId: "mg_story",
        floorId: 3,
        swipeId: 0,
        extractedAt: 200,
        status: "ok",
        upsertEvents: [
          {
            id: "evt_wrong_swipe",
            floorId: 3,
            swipeId: 0,
            modality: "PLAN",
            atom: "废弃分支：林舟直接烧毁了茶楼",
            salience: 0.95,
          },
        ],
      },
      // Floor 3 ACTIVE swipe 1: resolves old debt loop, invalidates old belief edge, adds active PLAN & newer timeMark
      {
        chatId: "mg_story",
        floorId: 3,
        swipeId: 1,
        extractedAt: 300,
        status: "ok",
        timeMark: { anchor: "深秋·次日午后", days: 2, slot: "午后" },
        upsertEvents: [
          {
            id: "evt_plan",
            floorId: 3,
            swipeId: 1,
            modality: "PLAN",
            actorIds: ["ent_su"],
            atom: "苏砚打算趁今夜盘账潜入茶楼后院查探地窖",
            salience: 0.85,
          },
        ],
        invalidateEdgeIds: [{ edgeId: "edg_old_belief", invalidAtFloor: 3 }],
        resolveLoopIds: [{ eventId: "evt_old_debt", status: "resolved", resolvedAtFloor: 3 }],
      },
      // Floor 4 error delta (must be ignored)
      {
        chatId: "mg_story",
        floorId: 4,
        swipeId: 0,
        extractedAt: 400,
        status: "error",
        upsertEvents: [
          { id: "evt_err", floorId: 4, swipeId: 0, modality: "PLAN", atom: "出错楼层不应进入图谱", salience: 0.9 },
        ],
      },
    ],
    chapters: [
      {
        id: "ch_1",
        chatId: "mg_story",
        value: {
          id: "ch_1",
          chatId: "mg_story",
          floorStart: 1,
          floorEnd: 6,
          title: "第一卷·秋雨茶楼",
          storyTimeSpan: "第1-2天",
          summary: "苏砚借核查旧账入住茶楼，林舟暗中提防并藏匿半枚官印。",
          netStateChanges: ["林舟对苏砚戒心升至警戒", "官印线索仍被封锁"],
          status: "ok",
        },
      },
      {
        id: "ch_stale",
        chatId: "mg_story",
        value: {
          id: "ch_stale",
          chatId: "mg_story",
          floorStart: 1,
          floorEnd: 4,
          title: "过期章节",
          summary: "过期内容绝不能出现",
          status: "stale",
        },
      },
      {
        id: "ch_recent_overlap",
        chatId: "mg_story",
        value: {
          id: "ch_recent_overlap",
          chatId: "mg_story",
          floorStart: 7,
          floorEnd: 10,
          title: "重叠近楼章节",
          summary: "重叠到最近正文窗口的章节应跳过",
          status: "ok",
        },
      },
    ],
    overrides: {
      mergedEntities: { ent_lin_dup: "ent_lin" },
      deletedEntityIds: ["ent_trash"],
      entityPatches: { ent_lin: { summary: "茶楼掌柜兼旧部暗线（已人工校订）" } },
    },
  };

  const activeSwipes = new Map<number, number>([
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 1],
    [4, 0],
    [5, 0],
    [6, 0],
    [7, 0],
  ]);

  const proj = projectAndFormatMemoGraph({
    bundle: sampleBundle,
    activeSwipes,
    beforeFloor: 8,
    recentLower: "苏砚在廊下与林舟饮茶试探",
    needChronicle: true,
    maxChronicleChars: 4000,
    maxLedgerChars: 4000,
  });

  // Chronicle assertions
  assert.ok(proj.chronicleText.includes("第一卷·秋雨茶楼"));
  assert.ok(proj.chronicleText.includes("状态变化：林舟对苏砚戒心升至警戒"));
  assert.equal(proj.chronicleText.includes("过期内容绝不能出现"), false);
  assert.equal(proj.chronicleText.includes("重叠到最近正文窗口"), false);
  assert.equal(proj.replacesEarlySummaries, true, "Chapter F1-F6 covers 6/7 >= 60% of early floors (<F8)");

  // Ledger assertions
  assert.ok(proj.ledgerText.includes("深秋·次日午后"));
  assert.ok(proj.ledgerText.includes("官印另一半仍在城防司手里"));
  assert.ok(proj.ledgerText.includes("触发条件：苏砚核对秋税账册时"));
  assert.equal(proj.ledgerText.includes("归还茶银的约定"), false, "Resolved openLoop must be omitted");
  assert.ok(proj.ledgerText.includes("林舟 [隐瞒]"), "Merged entity ent_lin_dup must resolve to canonical name 林舟");
  assert.ok(proj.ledgerText.includes("苏砚 [不知情]"));
  assert.equal(proj.ledgerText.includes("早年误以为林舟已迁居江南"), false, "Invalidated edge must be omitted");
  assert.equal(proj.ledgerText.includes("误提取路人"), false, "Deleted entity and its edges must be omitted");
  assert.equal(proj.ledgerText.includes("废弃分支：林舟直接烧毁了茶楼"), false, "Inactive swipe delta must be ignored");
  assert.equal(proj.ledgerText.includes("出错楼层不应进入图谱"), false, "Error delta must be ignored");
  assert.ok(proj.ledgerText.includes("已人工校订"), "entityPatches must be applied");
  assert.ok(proj.ledgerText.includes("苏砚打算趁今夜盘账潜入茶楼后院查探地窖"), "Active swipe PLAN event must surface");

  // 5) End-to-end Orchestrator integration: Brain receives MemoGraph, db.close() runs, Sync & @D0 remain 100% isolated
  const mockLive = createMockMemoGraphIdb({
    hasDb: true,
    deltas: sampleBundle.deltas,
    chapters: sampleBundle.chapters,
    overridesByChat: { mg_story: sampleBundle.overrides },
  });

  const capturedBrainPrompts: string[] = [];
  const chatMessages = Array.from({ length: 12 }, (_, i) => ({
    is_user: i % 2 === 1,
    swipe_id: i === 3 ? 1 : 0,
    mes: i === 11 ? "苏砚与林舟在茶楼廊下对弈试探。" : `第${i}楼正文。`,
  }));
  const chatMeta: Record<string, any> = {
    memograph: { version: 1, chatId: "mg_story", lastExtractedFloor: 6, updatedAt: 999 },
  };

  const mgOrch = new NdeV5Orchestrator({
    topWindow: { indexedDB: mockLive.idb } as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "mg_e2e_chat",
      name1: "苏砚",
      name2: "林舟",
      chat: chatMessages,
      chatMetadata: chatMeta,
    }),
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const bodyStr = String(init?.body || "");
      capturedBrainPrompts.push(bodyStr);
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: [
                  "===【导演便签】===",
                  "卷名：茶楼暗涌",
                  "潮汐：涨潮发酵",
                  "当前主调：两人围绕旧账互相试探。",
                  "===【后台底牌与后手】===",
                  "后台绝密：林舟已发现后院脚印。",
                  "===【当期台前风向与引子】===",
                  "场域气压：茶香微苦，落子缓慢。",
                  "1. [就绪] 林舟顺手把一只沾着潮土的茶罐挪到案角｜语境：对弈间隙",
                ].join("\n"),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  mgOrch.apiSettings.brain.baseUrl = "https://api.example.com/v1";
  mgOrch.apiSettings.brain.apiKey = "sk-test";
  mgOrch.apiSettings.brain.model = "mock-brain";
  mgOrch.apiSettings.brain.proxyMode = "direct";
  mgOrch.apiSettings.brain.antiRefusalMode = "off";
  mgOrch.apiSettings.externalMemoryBridge = true;
  mgOrch.loadStateFromChat();

  const okMgInit = await mgOrch.runBrain("brain_init", true);
  assert.equal(okMgInit, true);
  assert.deepEqual(mgOrch.state.micro.externalMemorySources, ["MemoGraph"]);
  assert.equal(mockLive.stats().closeCalls, 1, "IndexedDB handle MUST be closed in finally after reading");
  assert.ok(capturedBrainPrompts[0]?.includes("官印另一半仍在城防司手里"), "Brain prompt must receive MemoGraph openLoop");
  assert.ok(capturedBrainPrompts[0]?.includes("林舟 [隐瞒]"), "Brain prompt must receive MemoGraph epistemic edge");

  // Sync & @D0 strict isolation: NEVER leak MemoGraph secrets or backstage ledger
  const hCtxSync = harvestContext({
    chatId: "mg_e2e_chat",
    charName: "林舟",
    userName: "苏砚",
    chat: chatMessages,
  });
  const syncPrompt = buildSyncPrompt(hCtxSync, mgOrch.state);
  assert.equal(syncPrompt.userPrompt.includes("官印另一半仍在城防司手里"), false, "Sync MUST NEVER see MemoGraph openLoops");
  assert.equal(syncPrompt.userPrompt.includes("林舟 [隐瞒]"), false, "Sync MUST NEVER see MemoGraph epistemic edges");
  assert.equal(mgOrch.lastD0Text.includes("官印另一半仍在城防司手里"), false, "@D0 MUST NEVER leak MemoGraph openLoops");
  assert.equal(mgOrch.lastD0Text.includes("故意对外宣称地下室早已坍塌封死"), false, "@D0 MUST NEVER leak MemoGraph secrets");
});

test("V5.1.3 MemoGraph Lightweight Hardening: cumulative timeline + null floorTimeMarks, branch/import/multi-account chatId, stale_edit/proseHash & patch->lockedSnapshots->merge order, and FNV-1a chapter swipeSignature", () => {
  // 1) resolveMemoGraphChatId: not installed -> "", branch -> NEVER cross-reads mother chat, multi-account ST 1.19.1 preserves prefix, import works without chatMetadata.memograph
  assert.equal(
    resolveMemoGraphChatId({ chatId: "plain_chat", characters: [{ avatar: "lin.png" }], characterId: 0, chatMetadata: {} }, {}),
    "",
    "Must return empty string when MemoGraph is not installed"
  );

  // Branch created from mother_chat under multi-account ST 1.19.1 where currentUser.handle is omitted on getContext()
  assert.equal(
    resolveMemoGraphChatId(
      {
        chatId: "branch_chat_2",
        characters: [{ avatar: "lin.png", chat: "branch_chat_2" }],
        characterId: 0,
        chatMetadata: {
          memograph: { version: 1, chatId: "alice::lin.png::mother_chat", lastExtractedFloor: 10, updatedAt: 100 },
        },
      },
      { memographGenerateInterceptor: () => {} }
    ),
    "alice::lin.png::branch_chat_2",
    "Branch must preserve multi-account prefix `alice` while binding live branch chatId (never mother_chat)"
  );

  // Imported MemoGraph JSON backup with SillyTavern numeric-string characterId ("0" -> resolves avatar "lin.png", never "0")
  assert.equal(
    resolveMemoGraphChatId(
      {
        chatId: "imported_chat",
        characters: [{ avatar: "lin.png", chat: "imported_chat" }],
        characterId: "0",
        extensionSettings: { memograph: { enabled: true } },
        chatMetadata: {},
      },
      {}
    ),
    "default::lin.png::imported_chat",
    "Numeric-string characterId ('0') must still resolve active character avatar and work on imported chats"
  );

  // Group chat with live currentUser.handle
  assert.equal(
    resolveMemoGraphChatId(
      {
        groupId: "grp_42",
        getCurrentChatId: () => "group_chat_1",
        currentUser: { handle: "bob" },
        extensionSettings: { memograph: { enabled: true } },
        chatMetadata: {},
      },
      {}
    ),
    "bob::group:grp_42::group_chat_1"
  );

  // 2) Cumulative timeMark replay (days is relative delta, partial slot keeps day+anchor, floorTimeMarks[key]=null clears without fallback, jump resets to phase+1 day 1)
  const swipes = new Map<number, number>([
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
    [4, 0],
    [5, 0],
    [6, 0],
    [7, 0],
  ]);

  const timeBundle = {
    deltas: [
      { chatId: "t", floorId: 1, swipeId: 0, proseHash: "h1", status: "ok", timeMark: { days: 4, slot: "午", anchor: "秋分" } },
      { chatId: "t", floorId: 2, swipeId: 0, proseHash: "h2", status: "ok", timeMark: { days: 1, slot: "晨" } },
      { chatId: "t", floorId: 3, swipeId: 0, proseHash: "h3", status: "ok", timeMark: { slot: "夜" } },
      // Floor 4 delta says +10 days, but user explicitly cleared floor 4 via overrides.floorTimeMarks["4:0"] = null
      { chatId: "t", floorId: 4, swipeId: 0, proseHash: "h4", status: "ok", timeMark: { days: 10, slot: "晨" } },
    ],
    chapters: [],
    overrides: {
      floorTimeMarks: { "4:0": null },
    },
  };
  const timeRes = projectAndFormatMemoGraph({
    bundle: timeBundle,
    activeSwipes: swipes,
    beforeFloor: 6,
    recentLower: "",
    needChronicle: false,
    maxChronicleChars: 2000,
    maxLedgerChars: 2000,
  });
  assert.ok(timeRes.ledgerText.includes("第6天·夜"), `Expected cumulative day 1+4+1=6 with slot 夜, got: ${timeRes.ledgerText}`);
  assert.ok(timeRes.ledgerText.includes("锚点:秋分"), "Partial slot update must preserve earlier anchor");
  assert.equal(timeRes.ledgerText.includes("第16天"), false, "floorTimeMarks[key] === null must clear without falling back to delta.timeMark");

  // Jump advances phase and resets day to 1
  const jumpRes = projectAndFormatMemoGraph({
    bundle: {
      ...timeBundle,
      deltas: [
        ...timeBundle.deltas,
        { chatId: "t", floorId: 5, swipeId: 0, proseHash: "h5", status: "ok", timeMark: { jump: "三年后", slot: "暮" } },
      ],
    },
    activeSwipes: swipes,
    beforeFloor: 7,
    recentLower: "",
    needChronicle: false,
    maxChronicleChars: 2000,
    maxLedgerChars: 2000,
  });
  assert.ok(jumpRes.ledgerText.includes("阶段2·第1天·暮"), `Jump must advance phase and reset day to 1, got: ${jumpRes.ledgerText}`);

  // 3) stale_edit / proseHash === "" filtering + overrides order (patches lock id -> lockedSnapshots -> mergedEntities -> deleted)
  const validSigF1F4 = computeMemoGraphSwipeSignature(swipes, 1, 4);
  const oldSwipesBeforeChange = new Map(swipes);
  oldSwipesBeforeChange.set(3, 1); // different swipe on floor 3
  const staleSigF1F4 = computeMemoGraphSwipeSignature(oldSwipesBeforeChange, 1, 4);
  assert.notEqual(validSigF1F4, staleSigF1F4);
  assert.equal(validSigF1F4.length, 16, "FNV-1a swipeSignature must be 16-char zero-padded hex");

  const hardBundle = {
    deltas: [
      {
        chatId: "h",
        floorId: 1,
        swipeId: 0,
        proseHash: "p1",
        extractedAt: 100,
        status: "ok",
        upsertEntities: [
          { id: "ent_main", name: "沈青", kind: "character", summary: "正牌主实体简介", firstFloor: 1, lastFloor: 1 },
          { id: "ent_old", name: "青衫客", kind: "character", summary: "旧别名简介", firstFloor: 1, lastFloor: 1 },
        ],
      },
      // Floor 5 had an older ok delta superseded by a newer stale_edit with empty proseHash
      {
        chatId: "h",
        floorId: 5,
        swipeId: 0,
        proseHash: "p5_old",
        extractedAt: 100,
        status: "ok",
        upsertEvents: [{ id: "evt_ghost", floorId: 5, swipeId: 0, modality: "PLAN", atom: "已编辑作废的旧计划", salience: 0.9 }],
      },
      {
        chatId: "h",
        floorId: 5,
        swipeId: 0,
        proseHash: "",
        extractedAt: 200,
        status: "stale_edit",
        upsertEvents: [{ id: "evt_stale", floorId: 5, swipeId: 0, modality: "PLAN", atom: "绝不能泄露的作废楼层", salience: 0.9 }],
      },
    ],
    chapters: [
      // Chapter with valid swipeSignature (F1-F4) -> ACCEPTED
      {
        id: "ch_ok",
        chatId: "h",
        value: {
          floorStart: 1,
          floorEnd: 4,
          swipeSignature: validSigF1F4,
          title: "有效章节·秋夜密谈",
          summary: "校验通过的有效早期章节。",
          status: "ok",
        },
      },
      // Chapter with stale swipeSignature despite persisted status: "ok" -> REJECTED
      {
        id: "ch_swiped",
        chatId: "h",
        value: {
          floorStart: 1,
          floorEnd: 4,
          swipeSignature: staleSigF1F4,
          title: "切Swipe失效章节",
          summary: "旧分支残留章节绝不能进编年史。",
          status: "ok",
        },
      },
      // Chapter spanning blocked stale_edit floor 5 -> REJECTED
      {
        id: "ch_blocked",
        chatId: "h",
        value: {
          floorStart: 4,
          floorEnd: 6,
          swipeSignature: computeMemoGraphSwipeSignature(swipes, 4, 6),
          title: "跨作废楼层章节",
          summary: "跨stale_edit楼层的章节应被拒。",
          status: "ok",
        },
      },
    ],
    overrides: {
      // Patch on merged-away source entity `ent_old` (even trying to mutate id & overwrite name/summary!) MUST NOT clobber `ent_main`
      entityPatches: {
        ent_old: { id: "hijacked_id", name: "旧补丁名", summary: "旧补丁简介不应覆盖主实体" },
      },
      // User-locked snapshots: alive floor 2 event MUST restore; blocked floor 5 event MUST NOT restore
      lockedSnapshots: {
        events: {
          evt_locked_ok: {
            id: "evt_locked_ok",
            floorId: 2,
            swipeId: 0,
            modality: "PLAN",
            actorIds: ["ent_main"],
            atom: "用户手动锁定的关键伏笔快照",
            openLoop: { description: "锁定的暗门钥匙线索", triggerCondition: "夜探书房", status: "open" },
            salience: 0.95,
          },
          evt_locked_blocked: {
            id: "evt_locked_blocked",
            floorId: 5,
            swipeId: 0,
            modality: "PLAN",
            atom: "位于作废楼层的锁定快照不应还原",
            salience: 0.9,
          },
        },
      },
      mergedEntities: { ent_old: "ent_main" },
    },
  };

  const hardRes = projectAndFormatMemoGraph({
    bundle: hardBundle,
    activeSwipes: swipes,
    beforeFloor: 7,
    recentLower: "沈青在书房",
    needChronicle: true,
    maxChronicleChars: 4000,
    maxLedgerChars: 4000,
  });

  assert.ok(hardRes.chronicleText.includes("有效章节·秋夜密谈"), "Chapter with matching swipeSignature must be kept");
  assert.equal(hardRes.chronicleText.includes("切Swipe失效章节"), false, "Chapter with mismatched swipeSignature must be rejected");
  assert.equal(hardRes.chronicleText.includes("跨作废楼层章节"), false, "Chapter spanning blocked stale_edit floor must be rejected");
  assert.equal(hardRes.ledgerText.includes("已编辑作废的旧计划"), false, "Newer stale_edit must supersede older ok delta");
  assert.equal(hardRes.ledgerText.includes("绝不能泄露的作废楼层"), false, "stale_edit / empty proseHash delta must be skipped");
  assert.ok(hardRes.ledgerText.includes("沈青[角色]（别名：旧补丁名）：正牌主实体简介"), "Patches must run before merge so old patch folds into aliases without clobbering canonical name/summary");
  assert.equal(hardRes.ledgerText.includes("旧补丁简介不应覆盖主实体"), false);
  assert.ok(hardRes.ledgerText.includes("锁定的暗门钥匙线索"), "Alive lockedSnapshots event must be restored");
  assert.equal(hardRes.ledgerText.includes("位于作废楼层的锁定快照不应还原"), false, "lockedSnapshots on blocked floor must not restore");
});

test("V5.1.3 Green-Light Worldbook Coverage: enabled directives, active reject reason, and charCardBio trigger full green-light lore without toggling to blue-light", async () => {
  const wbEntries = [
    {
      name: "【人物】师妹林晚秋",
      keys: ["晚秋", "林师妹"],
      content:
        "青囊宗外门女弟子，生性沉静，平日背着药篓往来于南街药铺与城郊荒岭之间，外人只道她不过是个普通采药医女，其实她早已悄悄记下城中各家茶楼与暗桩的动静，袖口深处藏着外人绝难察觉的秘密——林晚秋身负青囊宗暗印，擅长辨毒与易容。",
      constant: false,
      __ndeBookSource: "char" as const,
    },
    {
      name: "【人物】药师周伯通",
      keys: ["周伯通"],
      content:
        "年逾花甲的老药师，性情古怪，逢阴雨天便闭门不见客，只留一盏纸灯挂在草庐檐下。外人只知他医术高明、爱喝陈年老茶，却不知他在后山石室深处一直藏着一卷泛黄残页——周伯通隐居后山草庐，掌管三十年前旧药方。",
      constant: false,
      __ndeBookSource: "char" as const,
    },
    {
      name: "【人物】客卿陆沉",
      keys: ["陆沉"],
      content:
        "常驻西市客栈的青衫客卿，平日寡言少语，只爱坐在临窗位子看雨。坊间传言他是落魄书生，实则每逢朔望之夜都会在城西废塔与神秘信使接头——陆沉曾是北境斥候，暗中替城主府盯梢。",
      constant: false,
      __ndeBookSource: "char" as const,
    },
    {
      name: "【人物】未出场路人甲",
      keys: ["路人甲"],
      content:
        "城南码头一名普通脚夫，平日只在西市搬运货箱与茶饼，很少踏入城中内街，也没有与茶楼有过任何往来记录。每天天亮前便扛着麻袋去渡口排班，傍晚领完铜钱就回城外破庙歇脚，从不打听达官贵人或江湖门派的风声，也不认识茶院里的任何熟客与伙计。码头边上常年停着三五艘装运粗盐与麻绳的平底木船，逢阴雨天栈桥湿滑，他总是赤脚踩着青石板把货筐扛进棚子，收工后就蹲在檐下啃两个冷馒头，跟老船工闲扯几句河水涨落与集市米价，夜里听着桨声入睡。春夏秋冬皆是如此，天晴时帮着晒网补帆，刮风时压紧油布草席，偶尔在河滩捡些漂来的枯枝生火烧水，顺手替隔壁孤寡阿婆挑两担井水，邻里见了也只点头打个招呼。既未与任何世家子弟打过照面，也从未涉足城中暗流，更没有半点可疑行踪，这里是一段超过三百六十字符的设定正文，确保目录自适应三百二十字预览绝不会截到末尾——【禁用愿望专属秘密尾句】。",
      constant: false,
      __ndeBookSource: "char" as const,
    },
    {
      name: "全局词条·酒馆风俗",
      keys: ["青瓦"],
      content: "全局杂项，不应仅因角色卡简介提到青瓦就自动刷屏。",
      constant: false,
      __ndeBookSource: "global" as const,
    },
  ];

  // 1) harvestContext: charDescription triggers char green-light (`周伯通`) but NOT global green-light (`青瓦`);
  //    extraWorldbookScanText triggers by title (`林晚秋`) AND keyword (`陆沉`)
  const hCtx = harvestContext({
    chatId: "wb_green_1",
    charName: "沈清",
    userName: "主角",
    charDescription: "青瓦小院里的年轻掌柜，自幼受后山药师周伯通照拂。",
    chat: [
      { is_user: false, mes: "今夜雨势渐大，院里安静无声。" },
      { is_user: true, mes: "我先沏一壶热茶。" },
      { is_user: false, mes: "她静静听着雨声。" },
    ],
    worldbookEntries: wbEntries,
    extraWorldbookScanText: "下一幕让师妹林晚秋出场\n打回理由：把陆沉拉进暗线",
  });

  assert.ok(hCtx.activeWorldbookLore.includes("林晚秋身负青囊宗暗印"), "Directive mentioning entry title must expand green-light character full text");
  assert.ok(hCtx.activeWorldbookLore.includes("陆沉曾是北境斥候"), "Active reject reason must expand green-light character full text");
  assert.ok(hCtx.activeWorldbookLore.includes("周伯通隐居后山草庐"), "charDescription must expand char/chat green-light supporting character");
  assert.equal(hCtx.activeWorldbookLore.includes("全局杂项，不应仅因角色卡简介提到青瓦"), false, "charDescription must NOT falsely auto-trigger global green-light entries");
  assert.equal(hCtx.activeWorldbookLore.includes("禁用愿望专属秘密尾句"), false);

  // 2) Writers' Room keeps enabled directive-pinned + charBio-pinned green-light characters expanded even on follow-up questions
  const st = createDefaultState("wb_green_wr::1");
  st.directives = [
    { id: "D1", text: "接下来重点铺垫林晚秋的暗印线索", enabled: true, createdAt: 1 },
    { id: "D2", text: "让路人甲出场", enabled: false, createdAt: 2 },
  ];
  const wrPrompt = buildWritersRoomPrompt(hCtx, st, "她什么时候摊牌最自然？");
  assert.ok(wrPrompt.userPrompt.includes("林晚秋身负青囊宗暗印"), "Writers' Room must expand directive-pinned green-light character on follow-up");
  assert.ok(wrPrompt.userPrompt.includes("周伯通隐居后山草庐"), "Writers' Room must expand charBio-mentioned green-light character");
  assert.equal(wrPrompt.userPrompt.includes("禁用愿望专属秘密尾句"), false, "Disabled directive must NOT expand full green-light lore into Writers' Room");

  // 3) End-to-end Orchestrator harvestCurrentContext wires enabled directives + active reject reason into Brain prompt
  let capturedPrompt = "";
  const orch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "wb_green_e2e",
      name1: "主角",
      name2: "沈清",
      characterId: "0",
      characters: [{ name: "沈清", description: "受药师周伯通照拂的茶楼掌柜。" }],
      chat: [
        { is_user: false, mes: "开场白：微雨落进茶院。" },
        { is_user: true, mes: "今晚喝点什么？" },
        { is_user: false, mes: "她温了一壶旧茶。" },
      ],
      chatMetadata: {},
    }),
    getCharWorldbookNames: () => ({ primary: "char_book", additional: [] }),
    getWorldbook: async () => wbEntries,
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      capturedPrompt = String(init?.body || "");
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: "===【导演便签】===\n卷名：雨夜茶院\n当前主调：暗流试探。\n===【后台底牌与后手】===\n林晚秋正在赶来。\n===【当期台前风向与引子】===\n场域气压：静谧。\n1. [就绪] 院门外传来轻叩声｜语境：茶歇",
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  orch.apiSettings.brain.baseUrl = "https://api.example.com/v1";
  orch.apiSettings.brain.apiKey = "sk-test";
  orch.apiSettings.brain.model = "mock-brain";
  orch.apiSettings.brain.proxyMode = "direct";
  orch.apiSettings.brain.antiRefusalMode = "off";
  orch.loadStateFromChat();
  orch.addDirective("接下来让师妹林晚秋顺路拜访茶院");
  orch.addDirective("叫路人甲过来");
  assert.notEqual(orch.state.directives[0].id, orch.state.directives[1].id, "Sequential addDirective calls must produce unique IDs");
  orch.toggleDirective(orch.state.directives[1].id); // disable 路人甲

  const ok = await orch.runBrain("brain_init", true);
  assert.equal(ok, true);
  assert.ok(capturedPrompt.includes("林晚秋身负青囊宗暗印"), "Brain prompt must include full green-light character mentioned in enabled directive");
  assert.ok(capturedPrompt.includes("周伯通隐居后山草庐"), "Brain prompt must include full green-light character mentioned in charDescription");
  assert.equal(capturedPrompt.includes("禁用愿望专属秘密尾句"), false, "Disabled directive must not leak full green-light lore into Brain");

  // 4) Constant blue-light outranks charBioKeywordHit (matchTier 1 < 1.5 < 2), and charPersonality is excluded in both Brain & Writers' Room
  const priorityEntries = [
    {
      name: "【人物】药师周伯通",
      keys: ["周伯通"],
      content: "周伯通隐居后山草庐，掌管三十年前旧药方，且与青龙殿旧案有牵连。",
      constant: false,
      __ndeBookSource: "char" as const,
    },
    {
      name: "【世界法则】常驻铁律",
      keys: [],
      content: "本世界所有法阵皆以灵石驱动，绝不可凭空施法。",
      constant: true,
      __ndeBookSource: "char" as const,
    },
    {
      name: "【地点】青龙殿",
      keys: ["青龙殿"],
      content: "青龙殿深藏后山石壁之内，仅凭一跳递归触达。",
      constant: false,
      __ndeBookSource: "char" as const,
    },
    {
      name: "【杂项】冷淡性格词条",
      keys: ["冷淡"],
      content:
        "这是一条测试性格形容词不应在角色卡性格字段触发的较长词条内容，平日只用来记录外人眼中的某些刻板印象、客套话与礼节细节，与主线人物或核心事件毫无瓜葛，也绝不需要在角色卡性格栏里仅凭一个形容词就被强行拉进全文上下文。城中茶肆酒楼往来宾客众多，平日里总有人拿眉眼清冷、言辞简短这类寻常词句去评点生人，其实不过是市井闲谈时的随口一提，既不牵扯门派恩怨，也不涉及秘宝机关或陈年旧案。无论是寒暄拱手还是递茶让座，旁人看上两眼便很快抛诸脑后，根本算不得什么重要线索或世界观核心设定，纯粹用于填充无关紧要的礼俗杂谈与日常闲话。这里特意把无关说明补足到超过三百六十字符，确保目录自适应三百二十字预览绝不会截到末尾，以便验证只有真正全文展开时才会命中尾句——【性格字段专属尾句】。",
      constant: false,
      __ndeBookSource: "char" as const,
    },
  ];
  const priCtx = harvestContext({
    chatId: "wb_green_pri",
    charName: "沈清",
    userName: "主角",
    charDescription: "自幼受药师周伯通照拂。",
    charPersonality: "外表冷淡克制。",
    chat: [{ is_user: false, mes: "今夜无风。" }],
    worldbookEntries: priorityEntries,
  });
  const constIdx = priCtx.activeWorldbookLore.indexOf("【世界法则】常驻铁律");
  const bioIdx = priCtx.activeWorldbookLore.indexOf("【人物】药师周伯通");
  const recIdx = priCtx.activeWorldbookLore.indexOf("【地点】青龙殿");
  assert.ok(constIdx >= 0 && bioIdx > constIdx && recIdx > bioIdx, "Order must be constant (1) -> charBioKeywordHit (1.5) -> 1-hop recursive (2)");
  assert.equal(priCtx.activeWorldbookLore.includes("性格字段专属尾句"), false, "Brain must not trigger green-light lore from charPersonality");
  const wrPriPrompt = buildWritersRoomPrompt(priCtx, createDefaultState("wb_green_pri::1"), "接下来怎么走？");
  assert.equal(wrPriPrompt.userPrompt.includes("性格字段专属尾句"), false, "Writers' Room must match Brain and not trigger green-light lore from charPersonality");
  assert.equal(wrPriPrompt.userPrompt.includes("【【杂项】冷淡性格词条】\n"), false, "Writers' Room must not expand charPersonality-only entry into full lore");
  const wrConstIdx = wrPriPrompt.userPrompt.indexOf("【【世界法则】常驻铁律】");
  const wrBioIdx = wrPriPrompt.userPrompt.indexOf("【【人物】药师周伯通】");
  assert.ok(wrConstIdx >= 0 && wrBioIdx > wrConstIdx, "Writers' Room must also rank constant ahead of charBioKeywordHit");
});

test("V5.1.3 Context Token Occupancy Meter: real tokenSnapshot, overflow detection, zero-API measureContextBudget, and chat-switch isolation", async () => {
  // 1) Empty breakdown
  const emptyBd = buildContextTokenBreakdown(null, 100_000);
  assert.equal(emptyBd.status, "empty");
  assert.equal(emptyBd.usedTokens, 0);
  assert.equal(emptyBd.segments.length, 0);
  assert.equal(formatCompactTokenCount(64_000), "64K");
  assert.equal(formatCompactTokenCount(14_240), "14.2K");
  assert.equal(formatCompactTokenCount(820), "820");

  // 2) Tight budget triggers real worldbookOverflowCount & overflow advisory
  const largeEntries = Array.from({ length: 10 }, (_, idx) => ({
    name: `【设定】宗门卷宗${idx + 1}`,
    keys: [],
    content: `卷宗${idx + 1}详细记录：`.repeat(90),
    constant: true,
    __ndeBookSource: "char" as const,
  }));
  const tightCtx = harvestContext({
    chatId: "meter_tight",
    charName: "沈清",
    userName: "主角",
    charDescription: "茶院掌柜，掌握南街账册。",
    chat: [
      { is_user: false, mes: "细雨落在青石阶上。" },
      { is_user: true, mes: "今晚先对账。" },
      { is_user: false, mes: "她摊开泛黄账本。" },
    ],
    worldbookEntries: largeEntries,
    contextTokenBudget: 4_000,
  });
  assert.ok(tightCtx.tokenSnapshot, "harvestContext must populate tokenSnapshot");
  assert.ok((tightCtx.tokenSnapshot?.worldbookOverflowCount || 0) > 0, "Tight budget must record real worldbookOverflowCount");
  const tightBd = buildContextTokenBreakdown(tightCtx.tokenSnapshot || null, 4_000);
  assert.equal(tightBd.status, "overflow");
  assert.equal(tightBd.suggestedBudget, 100_000);
  assert.ok(tightBd.advisoryText?.includes("退回目录"));

  // 3) Roomy budget clears overflow
  const roomyCtx = harvestContext({
    chatId: "meter_tight",
    charName: "沈清",
    userName: "主角",
    charDescription: "茶院掌柜，掌握南街账册。",
    chat: [
      { is_user: false, mes: "细雨落在青石阶上。" },
      { is_user: true, mes: "今晚先对账。" },
      { is_user: false, mes: "她摊开泛黄账本。" },
    ],
    worldbookEntries: largeEntries,
    contextTokenBudget: 100_000,
  });
  assert.equal(roomyCtx.tokenSnapshot?.worldbookOverflowCount, 0);
  const roomyBd = buildContextTokenBreakdown(roomyCtx.tokenSnapshot || null, 100_000);
  assert.equal(roomyBd.status, "comfortable");
  assert.equal(roomyBd.advisoryText, null);

  // 4) Orchestrator.measureContextBudget is read-only (zero LLM calls), includes external memory,
  //    guards mid-flight chat switches, and clears snapshot on chat switch
  let llmCalls = 0;
  let extMemCalls = 0;
  let activeChatId = "meter_chat_A";
  let switchChatDuringWb = false;
  const fakeTopWindow = {
    AutoCardUpdaterAPI: {
      exportTableAsJson: () => {
        extMemCalls += 1;
        return JSON.stringify({
          sheet_1: {
            name: "重要角色表",
            content: [
              ["姓名", "关系", "当前认知"],
              ["沈清", "同盟", "已将南街关键账页藏于暗格"],
            ],
          },
        });
      },
    },
  } as unknown as Window & Record<string, any>;

  const orch = new NdeV5Orchestrator({
    topWindow: fakeTopWindow,
    getSTContext: () => ({
      chatId: activeChatId,
      name1: "主角",
      name2: "沈清",
      characterId: "0",
      characters: [{ name: "沈清", description: "茶院掌柜。" }],
      chat: [
        { is_user: false, mes: "开场白。" },
        { is_user: true, mes: "喝茶。" },
        { is_user: false, mes: "雨夜无声，沈清合上账册。" },
      ],
      chatMetadata: {},
    }),
    getCharWorldbookNames: () => ({ primary: "char_book", additional: [] }),
    getWorldbook: async () => {
      if (switchChatDuringWb) {
        activeChatId = "meter_chat_C";
      }
      return largeEntries;
    },
    fetchImpl: (async () => {
      llmCalls += 1;
      return new Response("{}", { status: 200 });
    }) as typeof fetch,
  });
  orch.loadStateFromChat();
  assert.equal(orch.lastContextSnapshot, null, "Fresh chat starts unmeasured with zero background IDB overhead");
  const snap = await orch.measureContextBudget();
  assert.ok(snap && snap.worldbookChars > 0, "measureContextBudget must populate lastContextSnapshot");
  assert.ok(extMemCalls > 0, "measureContextBudget MUST probe external memory bridge when enabled");
  assert.ok(
    (snap?.memoryChars || 0) > 0 && snap?.memorySources.includes("龙血玄黄(ACU)"),
    "measureContextBudget snapshot MUST include harvested external memory chars and sources"
  );
  assert.equal(llmCalls, 0, "measureContextBudget must NEVER invoke LLM APIs");
  assert.equal(orch.measuringContext, false);

  // Respect externalMemoryBridge: false
  const prevExtCalls = extMemCalls;
  orch.updateApiSettings({ ...orch.apiSettings, externalMemoryBridge: false });
  const snapNoExt = await orch.measureContextBudget();
  assert.equal(extMemCalls, prevExtCalls, "measureContextBudget must skip external memory when externalMemoryBridge is off");
  assert.equal(snapNoExt?.memoryChars, 0);
  assert.deepEqual(snapNoExt?.memorySources, []);
  orch.updateApiSettings({ ...orch.apiSettings, externalMemoryBridge: true });

  // Normal chat switch clears stale snapshot
  activeChatId = "meter_chat_B";
  orch.loadStateFromChat();
  assert.equal(orch.lastContextSnapshot, null, "Switching chats must clear stale snapshot from previous chat");

  // Mid-flight chat switch during async measureContextBudget must NOT leak old chat snapshot into new chat
  switchChatDuringWb = true;
  const raceSnap = await orch.measureContextBudget();
  switchChatDuringWb = false;
  assert.equal(raceSnap, null, "Mid-flight chat switch during measureContextBudget must discard stale snapshot");
  assert.equal(orch.lastContextSnapshot, null, "New chat must not inherit stale snapshot from mid-flight measurement");
});

test("61. V5.1.4 Foreshadowing & Worldbook Visibility: adaptive catalog, guarded backstageVault recall, portable ambient trace closed loop & rollback", async () => {
  // --- A. Adaptive catalog preview > 90 chars (up to 320) & guarded backstageVault recall ---
  const longDetail =
    "表面温润的盐运司副使，实则暗中替北境旧主囤积私盐与海图；左腕常戴一串缺了一颗的沉香念珠，每逢雨夜便在城南旧茶寮以三叩桌面为号会见暗桩，极忌讳旁人提起三年前沉船旧案与玉蝉印记。这段关键设定特意放在一百二十字之后，用来验证未展开词条在预算充裕时不会被死锁在九十字截断。";
  const wbEntries = [
    {
      name: "眼前酒馆",
      keys: ["酒馆"],
      content: "城东老酒馆，木梁陈旧，掌柜耳背。",
      __ndeBookSource: "char" as const,
    },
    {
      name: "未出场暗线人物A",
      keys: ["沈砚"],
      content: `${longDetail} 他和隐秘线索词条X毫无直接表面来往，但词条正文里提到了秘密暗号青铜铃。`,
      __ndeBookSource: "char" as const,
    },
    {
      name: "二级递归禁区词条",
      keys: ["青铜铃"],
      content: "这条词条只应该在正文或一级词条触发时递归，绝不能被 backstageVault 召回的词条二次雪球递归。",
      __ndeBookSource: "char" as const,
    },
    {
      name: "全局禁忌词条",
      keys: ["全局暗语"],
      content: "全局世界书中的词条，绝不能被 backstageVault 召回。",
      __ndeBookSource: "global" as const,
    },
    // Extra 5 char entries to test max-5 backstageVault cap (total 6 vault-matched entries)
    ...Array.from({ length: 5 }, (_, idx) => ({
      name: `远端伏笔角色_${idx + 1}`,
      keys: [`伏笔暗号_${idx + 1}`],
      content: `这是远端伏笔角色_${idx + 1}的完整人物设定，包含隐藏动机与关键信物说明。`,
      __ndeBookSource: "char" as const,
    })),
    {
      name: "纯目录未触发人物",
      keys: ["远山客"],
      content: longDetail,
      __ndeBookSource: "char" as const,
    },
  ];

  // 1) Without backstageVaultText: 未出场暗线人物A and 纯目录未触发人物 stay in catalog with >90-char preview
  const noVaultWb = selectActiveWorldbookLore(wbEntries, "两人走进酒馆坐下", 12_000, 100, 6_000);
  assert.ok(noVaultWb.keys.includes("眼前酒馆"), "Direct prose hit should expand");
  assert.ok(!noVaultWb.keys.includes("未出场暗线人物A"), "Unmentioned offscreen char must remain in catalog without vault");
  const catalogLine = noVaultWb.catalogText
    .split("\n")
    .find((l) => l.includes("纯目录未触发人物"));
  assert.ok(catalogLine && catalogLine.length > 140, `Adaptive catalog preview should exceed 90 chars when budget allows (got ${catalogLine?.length})`);
  assert.ok(catalogLine!.includes("玉蝉印记"), "Catalog preview should surface post-90-char lore traits");

  // 2) With backstageVaultText: recalls up to 5 char/chat entries at matchTier 2.5, skips global, NEVER recurses 1-hop, doesn't inflate overflowCount
  const vaultText =
    "长期暗线焦点：未出场暗线人物A（沈砚）、全局暗语、伏笔暗号_1、伏笔暗号_2、伏笔暗号_3、伏笔暗号_4、伏笔暗号_5。";
  const withVaultWb = selectActiveWorldbookLore(wbEntries, "两人走进酒馆坐下", 20_000, 100, 6_000, {
    backstageVaultText: vaultText,
  });
  assert.equal(withVaultWb.keys[0], "眼前酒馆", "Direct onstage hit must outrank backstageVault recall");
  assert.ok(withVaultWb.keys.includes("未出场暗线人物A"), "backstageVault must recall focused offscreen char full lore");
  assert.ok(!withVaultWb.keys.includes("二级递归禁区词条"), "backstageVault recall must NEVER trigger 1-hop recursion");
  assert.ok(!withVaultWb.keys.includes("全局禁忌词条"), "backstageVault recall must NEVER pull global worldbook entries");
  const vaultRecalledCount = withVaultWb.keys.filter((k) => k !== "眼前酒馆").length;
  assert.equal(vaultRecalledCount, 5, "backstageVault recall must cap at max 5 entries");
  assert.equal(withVaultWb.overflowCount, 0, "Capped backstageVault entries must fall back to catalog without inflating overflowCount");
  assert.ok(withVaultWb.catalogText.includes("伏笔暗号_5") || withVaultWb.catalogText.includes("远端伏笔角色_5"), "6th vault entry should fall back to catalog");

  // 3) Orchestrator Sync harvest (includeExternalMemory = false) must NOT pass backstageVaultText
  const syncHarvestOrch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "trace_vault_guard_chat",
      name1: "玩家",
      name2: "女主",
      characterId: "0",
      characters: [{ name: "女主", description: "" }],
      chat: [
        { mes: "两人走进酒馆坐下", is_user: true, swipe_id: 0 },
        { mes: "掌柜慢吞吞擦着柜台。", is_user: false, swipe_id: 0 },
      ],
      chatMetadata: {},
    }),
    getCharWorldbookNames: () => ({ primary: "char_book", additional: [] }),
    getWorldbook: async () => wbEntries,
  });
  syncHarvestOrch.loadStateFromChat();
  syncHarvestOrch.state.macro.backstageVault = vaultText;
  const syncHarvest = await syncHarvestOrch.harvestCurrentContext(false, false);
  assert.ok(!syncHarvest.activeWorldbookKeys.includes("未出场暗线人物A"), "Sync harvest must NOT expand backstageVault entries (prevents false hasNewWb wakeup)");
  const brainHarvest = await syncHarvestOrch.harvestCurrentContext(true, true);
  assert.ok(brainHarvest.activeWorldbookKeys.includes("未出场暗线人物A"), "Brain harvest MUST expand backstageVault entries");

  // --- B. Brain prose parser extracts [微痕] separately from sparks & ignores placeholders ---
  const parsedTrace = parseBrainProseOutput(
    [
      "===【导演便签】===",
      "卷名：雨夜旧账",
      "潮汐：蓄水铺垫",
      "当前主调：日常慢热推进，茶寮与街巷开始出现微弱异常。",
      "===【后台底牌与后手】===",
      "焦点人物：沈砚（北境暗桩接头人）。",
      "===【当期台前风向与引子】===",
      "场域气压：日常慢热推进，茶寮微雨渐凉。",
      "1. 掌柜借口算账，悄悄把半张沾油的货单压在茶杯底下｜适用时机：茶寮闲谈时｜角色当下态度：借算账掩饰打量",
      "- [微痕] 焦点：沈砚｜意象：邻桌老客无意间抱怨近来雨夜城南旧茶寮总有人三叩桌面却不点茶｜载体：市井茶寮、酒肆或闲谈场景",
    ].join("\n")
  );
  assert.ok(parsedTrace, "Valid Brain prose must parse cleanly");
  assert.equal(parsedTrace.sparks?.length, 1, "[微痕] must NEVER enter the sparks array");
  assert.ok(parsedTrace.ambient_trace, "Valid [微痕] line must parse into payload.ambient_trace");
  assert.equal(parsedTrace.ambient_trace?.focus, "沈砚");
  assert.ok(parsedTrace.ambient_trace?.motif.includes("三叩桌面"));
  assert.ok(parsedTrace.ambient_trace?.carrier.includes("茶寮"));

  const parsedNoneTrace = parseBrainProseOutput(
    [
      "===【导演便签】===",
      "卷名：雨夜旧账",
      "潮汐：蓄水铺垫",
      "当前主调：暂缓推进。",
      "===【后台底牌与后手】===",
      "维持原状。",
      "===【当期台前风向与引子】===",
      "场域气压：平静。",
      "1. 常规引子一条｜适用时机：日常对话",
      "- [微痕] 无",
    ].join("\n")
  );
  assert.ok(parsedNoneTrace, "Brain prose with '[微痕] 无' must parse");
  assert.equal(parsedNoneTrace.ambient_trace, null, "Placeholder '[微痕] 无' in valid onstageBlock must return explicit null to clear old trace");

  // --- C. V5.2.2 Unified Card Box Trace Lifecycle: routing, cooldown, Firewall 1-shot suppression, consumption, rollback ---
  let state = createDefaultState("trace_lifecycle_chat");
  state = mergeBrainPayload(state, parsedTrace, 2, true).state;
  state.macro.volumeStartFloor = 2;
  const plotSpark = state.macro.sparks.find((s) => s.sourceType !== "trace")!;
  const traceSpark = state.macro.sparks.find((s) => s.sourceType === "trace")!;
  assert.ok(plotSpark, "Plot spark must exist in unified card box");
  assert.ok(traceSpark && traceSpark.id.startsWith("TR_"), "[微痕] must enter unified macro.sparks as sourceType='trace'");
  assert.equal(state.macro.ambientTrace, null, "Legacy ambientTrace slot stays null in V5.2.2");

  // 1) climax_blank silences both plot sparks and trace card
  state = applySyncResult(
    state,
    {
      consumed_spark_ids: [],
      fact_line: "",
      intensity: "peak",
      next_stage_mode: "climax_blank",
      d0_pick_ids: [plotSpark.id, traceSpark.id],
    },
    4,
    0
  ).state;
  assert.equal(state.micro.nextD0Action, "keep_blank");
  assert.deepEqual(state.micro.nextD0PickIds, [], "climax_blank must clear picks including trace card");

  // 2) play_picks selects plotSpark + traceSpark cleanly
  state = applySyncResult(
    state,
    {
      consumed_spark_ids: [],
      fact_line: "",
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: [plotSpark.id, traceSpark.id],
    },
    6,
    0
  ).state;
  assert.deepEqual(state.micro.nextD0PickIds, [plotSpark.id, traceSpark.id]);

  // Firewall suppresses trace on explicit player director note AND excludes trace ID from selectedSparkIds (Fix #2)
  const compassSuppressed = compileAdvisoryCompass(state, { hasExplicitDirectorNote: true });
  assert.equal(compassSuppressed.stagedTraceId, null, "Explicit player director note must suppress trace card");
  assert.equal(compassSuppressed.selectedSparkIds.includes(traceSpark.id), false, "Suppressed trace must NOT enter selectedSparkIds");
  assert.ok(!compassSuppressed.d0Text.includes("低重力背景微痕"));

  const compassArmed = compileAdvisoryCompass(state, { hasExplicitDirectorNote: false });
  assert.equal(compassArmed.stagedTraceId, traceSpark.id, "Firewall must return stagedTraceId when trace card is picked");
  assert.ok(compassArmed.selectedSparkIds.includes(traceSpark.id));
  assert.ok(compassArmed.d0Text.includes("🍃【低重力背景微痕（仅此一轮·点到即止）】"), "Trace card renders in low-gravity section");
  assert.equal(compassArmed.d0Text.includes("焦点:"), false, "@D0 must NEVER leak backstage trace focus to foreground prose model");
  assert.ok(compassArmed.d0Text.includes("[语境:"), "@D0 trace must use clean [语境:...] tag");

  // 3) Recording exposure at F6 increments shownCount and blocks immediate same-floor re-pick
  state = incrementShownSparks(state, [traceSpark.id], 6);
  const traceAfterShow = state.macro.sparks.find((s) => s.id === traceSpark.id)!;
  assert.equal(traceAfterShow.shownCount, 1);
  assert.equal(traceAfterShow.lastShownFloor, 6);
  state = applySyncResult(
    state,
    {
      consumed_spark_ids: [],
      fact_line: "",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [plotSpark.id, traceSpark.id],
    },
    6,
    0
  ).state;
  assert.equal((state.micro.nextD0PickIds || []).includes(traceSpark.id), false, "Trace shown on F6 cannot be immediately re-picked at F6");
  assert.equal(state.macro.plantedTraces?.length || 0, 0, "Unconsumed trace must NEVER enter plantedTraces");

  // 4) Next round F10 picks traceSpark again, then F12 consumes it -> archives into plantedTraces & sets lastTraceLandedFloor
  state = saveFloorCheckpoint(state, 9);
  state = applySyncResult(
    state,
    {
      consumed_spark_ids: [],
      fact_line: "",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [plotSpark.id, traceSpark.id],
    },
    10,
    0
  ).state;
  assert.ok((state.micro.nextD0PickIds || []).includes(traceSpark.id), "At F10 (> lastShownFloor 6), trace card may be picked for its 2nd try");
  state = saveFloorCheckpoint(state, 10);
  state = applySyncResult(
    state,
    {
      consumed_spark_ids: [traceSpark.id],
      fact_line: "窗边老客啐了一口，嘟囔雨夜城南旧茶寮总有人三叩桌面却不点茶",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [plotSpark.id],
    },
    12,
    2,
    5,
    { floorProse: "窗边老客啐了一口，嘟囔雨夜城南旧茶寮总有人三叩桌面却不点茶。" }
  ).state;
  assert.equal(state.macro.sparks.find((s) => s.id === traceSpark.id)?.status, "consumed");
  assert.equal(state.micro.lastTraceLandedFloor, 12);
  assert.equal(state.macro.plantedTraces?.length, 1);
  assert.equal(state.macro.plantedTraces?.[0].floor, 12);
  assert.equal(state.macro.plantedTraces?.[0].swipeId, 2);
  assert.equal(state.macro.plantedTraces?.[0].provenanceVersion, 2);
  assert.equal(state.macro.plantedTraces?.[0].echo, "");
  assert.ok(state.macro.plantedTraces?.[0].proseRefs?.[0]?.excerpt.includes("三叩桌面"));

  // Next turn's @D0 must NOT repeat landed trace
  const compassAfterLand = compileAdvisoryCompass(state);
  assert.equal(compassAfterLand.stagedTraceId, null);
  assert.ok(!compassAfterLand.d0Text.includes("低重力背景微痕"));

  // Brain tick prompt handoff bundle MUST include `④ 已落草蛇灰线实录台账`
  const tickCtx = harvestContext({
    chatId: "trace_lifecycle_chat",
    charName: "女主",
    userName: "玩家",
    chat: [
      { is_user: true, mes: "喝茶" },
      { is_user: false, mes: "茶寮微雨。" },
    ],
  });
  const tickPrompt = buildBrainTickPrompt(tickCtx, state, "常规节奏推进");
  assert.ok(tickPrompt.userPrompt.includes("④ 微痕切口核销与正文回查索引"), "Brain tick must carry plantedTraces provenance index");
  assert.ok(tickPrompt.userPrompt.includes("三叩桌面"), "Off-window planted trace provenance must preserve F12 raw prose archive");

  // --- D. Rollback on swipe switch AND floor delete cleanly prunes plantedTraces ---
  const rolledSwipe = rollbackToFloor(state, 12, 3).state; // same floor 12, switched from swipe 2 -> swipe 3
  assert.equal(rolledSwipe.macro.plantedTraces?.length || 0, 0, "Switching swipe on the landing floor must prune old swipe's planted trace");

  const rolledFloor = rollbackToFloor(state, 10, 0).state;
  assert.equal(rolledFloor.macro.plantedTraces?.length || 0, 0, "Deleting floor 12 must prune planted trace landed at floor 12");

  // --- E. Second trace after 4-floor cooldown & recordRejectedDraft protects plantedTraces ---
  let stateSecond = mergeBrainPayload(
    state,
    {
      ambient_trace: {
        focus: "玉蝉印记",
        motif: "账房桌角滚落半枚缺口玉蝉，边缘沾着陈年盐霜",
        carrier: "查账或书房场景",
      },
      sparks: [
        {
          id: "SP_NEW_16",
          sourceType: "thread",
          sourceId: "TH_1",
          urgency: "ready",
          onstage_spark: "核对账册夹层",
          trigger_hint: "查账间隙",
        },
      ],
    },
    16,
    false
  ).state;
  const secondTrace = stateSecond.macro.sparks.find((s) => s.sourceType === "trace")!;
  const newPlot = stateSecond.macro.sparks.find((s) => s.sourceType !== "trace")!;
  stateSecond = applySyncResult(
    stateSecond,
    {
      consumed_spark_ids: [],
      fact_line: "",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [newPlot.id, secondTrace.id],
    },
    16,
    0
  ).state;
  assert.ok((stateSecond.micro.nextD0PickIds || []).includes(secondTrace.id), "Cooldown elapsed (16 - 12 = 4 >= 4), new trace can be picked");
  stateSecond = applySyncResult(
    stateSecond,
    {
      consumed_spark_ids: [secondTrace.id],
      fact_line: "玩家一眼盯住滚落桌角的缺口玉蝉，追问盐霜来历",
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: [newPlot.id],
    },
    18,
    0
  ).state;
  assert.equal(stateSecond.macro.plantedTraces?.length, 2, "Second consumed trace must archive into plantedTraces");

  // Rejecting a draft with an unlanded trace clears unlanded trace spark while preserving plantedTraces
  let stateReject = mergeBrainPayload(
    stateSecond,
    {
      ambient_trace: {
        focus: "废弃线索",
        motif: "未落笔的废稿微痕",
        carrier: "街巷",
      },
    },
    19,
    false
  ).state;
  assert.ok(stateReject.macro.sparks.some((s) => s.sourceType === "trace" && s.status === "available"));
  stateReject = recordRejectedDraft(stateReject, "换个方向", 19);
  assert.equal(
    stateReject.macro.sparks.some((s) => s.sourceType === "trace" && s.status === "available"),
    false,
    "recordRejectedDraft must discard unlanded trace spark"
  );
  assert.equal(stateReject.macro.plantedTraces?.length, 2, "recordRejectedDraft must preserve already-landed plantedTraces");
});

test("62. V5.1.4 Hardening Audit: Markdown/multiline [微痕] parser, same-floor resync & concurrent brain_tick guards, backstageVault relevance ranking, and Writers' Room trace visibility", async () => {
  // --- 1. [微痕] Parser Resilience: Markdown bolding, prefix parentheticals, and multiline formats ---
  const parsedBoldAndPrefix = parseBrainProseOutput(
    [
      "===【导演便签】===",
      "卷名：风起南城",
      "潮汐：蓄水铺垫",
      "当前主调：暗流渐起。",
      "===【后台底牌与后手】===",
      "陆公暗中收购漕船。",
      "===【当期台前风向与引子】===",
      "场域气压：茶肆微喧。",
      "1. 跑堂伙计端茶时低声提醒小心脚下｜适用时机：落座时",
      "- **[微痕]** （本阶段1条）**焦点**：陆公｜**意象**：柜台算盘旁压着一枚刻有北境旧印的铜钱｜**载体**：茶肆或市井铺面",
    ].join("\n")
  );
  assert.ok(parsedBoldAndPrefix, "Bold Markdown [微痕] must parse");
  assert.equal(parsedBoldAndPrefix.sparks?.length, 1, "Bold **[微痕]** must NEVER fall into sparks");
  assert.equal(parsedBoldAndPrefix.ambient_trace?.focus, "陆公", "Leading parenthetical and bold **焦点** must not swallow focus");
  assert.ok(parsedBoldAndPrefix.ambient_trace?.motif.includes("北境旧印"));
  assert.equal(parsedBoldAndPrefix.ambient_trace?.carrier, "茶肆或市井铺面");

  const parsedMultiline = parseBrainProseOutput(
    [
      "===【导演便签】===",
      "卷名：风起南城",
      "===【后台底牌与后手】===",
      "陆公暗中收购漕船。",
      "===【当期台前风向与引子】===",
      "场域气压：夜雨将至。",
      "1. 第一条常规引子｜适用时机：闲谈",
      "- [微痕] 焦点：陆公",
      "  - **意象**：码头船工抱怨这几日北边来的盐船全换了玄铁锁链",
      "  - **载体**：码头、渡口或街巷闲聊",
    ].join("\n")
  );
  assert.ok(parsedMultiline, "Multiline [微痕] with sub-bullets must parse");
  assert.equal(parsedMultiline.sparks?.length, 1, "Multiline trace sub-bullets (- 意象 / - 载体) must NEVER leak as garbage sparks");
  assert.equal(parsedMultiline.ambient_trace?.focus, "陆公");
  assert.ok(parsedMultiline.ambient_trace?.motif.includes("玄铁锁链"));
  assert.equal(parsedMultiline.ambient_trace?.carrier, "码头、渡口或街巷闲聊");

  const parsedEmptyHeaderMultiline = parseBrainProseOutput(
    [
      "===【导演便签】===",
      "卷名：风起南城",
      "===【当期台前风向与引子】===",
      "1. 第一条常规引子｜适用时机：闲谈",
      "- **[微痕]**：",
      "  焦点：沈晚音",
      "  意象：她提及旧年琴谱时指尖无意识摩挲左手虎口的旧疤",
      "  载体：只要沈晚音在场",
    ].join("\n")
  );
  assert.ok(parsedEmptyHeaderMultiline?.ambient_trace);
  assert.equal(parsedEmptyHeaderMultiline?.sparks?.length, 1);
  assert.equal(parsedEmptyHeaderMultiline?.ambient_trace?.focus, "沈晚音");
  assert.ok(parsedEmptyHeaderMultiline?.ambient_trace?.motif.includes("虎口的旧疤"));

  const parsedParenColon = parseBrainProseOutput(
    [
      "===【导演便签】===",
      "卷名：风起南城",
      "===【当期台前风向与引子】===",
      "1. 第一条常规引子｜适用时机：闲谈",
      "- [微痕]（可选，至多1条）：焦点：沈青舟｜意象：暗红火漆印旧信｜载体：酒保擦桌时",
    ].join("\n")
  );
  assert.ok(parsedParenColon?.ambient_trace, "Parenthetical followed by colon after [微痕] must parse");
  assert.equal(parsedParenColon?.ambient_trace?.focus, "沈青舟", "Trailing colon after parenthetical must NEVER drop focus");
  assert.equal(parsedParenColon?.ambient_trace?.motif, "暗红火漆印旧信");
  assert.equal(parsedParenColon?.ambient_trace?.carrier, "酒保擦桌时");

  // --- 2. Orchestrator: Unified card-box trace picking, same-floor resync safety, and consumption archiving ---
  const liveChat: Array<{ mes: string; is_user: boolean; swipe_id: number }> = [
    { mes: "夜雨初歇，城南茶寮檐角滴着残水，木门半掩，炉上的铜壶正冒着细碎白气。", is_user: false, swipe_id: 0 }, // F0
    { mes: "走进茶寮找个靠窗的位置坐下", is_user: true, swipe_id: 0 }, // F1
    { mes: "跑堂伙计连忙迎上来擦净桌面，端上一壶刚沏好的云雾粗茶，窗外街巷隐约传来更夫的梆子声。", is_user: false, swipe_id: 0 }, // F2
    { mes: "环顾四周看看茶寮里还有什么人", is_user: true, swipe_id: 0 }, // F3
    { mes: "角落里只有两个歇脚的行商低声核对账目，掌柜站在柜台后拨弄着乌木算盘，屋内气氛颇为平缓。", is_user: false, swipe_id: 0 }, // F4
    { mes: "慢悠悠喝口热茶听他们闲聊", is_user: true, swipe_id: 0 }, // F5
    { mes: "温热的茶汤入喉，微苦回甘，邻桌行商收起账册准备歇息，茶寮里一时只剩下炉火微鸣与窗外细雨。", is_user: false, swipe_id: 0 }, // F6
  ];
  let syncConsumeTrace = false;
  const eventHandlers: Record<string, Array<(...args: any[]) => any>> = {};
  let orch!: NdeV5Orchestrator;
  orch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "trace_race_guard_chat",
      name1: "玩家",
      name2: "女主",
      characterId: "0",
      characters: [{ name: "女主", description: "" }],
      chat: liveChat,
      chatMetadata: {},
    }),
    eventOn: (ev, fn) => {
      if (!eventHandlers[ev]) eventHandlers[ev] = [];
      eventHandlers[ev].push(fn);
    },
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const bodyStr = String(init?.body || "");
      const isSync = bodyStr.includes("consumed_spark_ids");
      if (isSync) {
        const curPlot = orch.state.macro.sparks.find((s) => s.sourceType !== "trace" && s.status === "available");
        const curTrace = orch.state.macro.sparks.find((s) => s.sourceType === "trace" && s.status === "available");
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: JSON.stringify({
                    consumed_spark_ids: syncConsumeTrace && curTrace ? [curTrace.id] : [],
                    expired_spark_ids: [],
                    intensity: "calm",
                    fact_line: syncConsumeTrace ? "柜台算盘旁压着一枚刻有北境旧印的铜钱" : "茶寮饮茶",
                    improv_seed: "",
                    scene_shifted: false,
                    next_stage_mode: "play_picks",
                    d0_pick_ids: syncConsumeTrace
                      ? curPlot ? [curPlot.id] : []
                      : [curPlot?.id, curTrace?.id].filter(Boolean),
                    brief_for_brain: "",
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch,
  });
  orch.bindTavernEvents();
  orch.loadStateFromChat();
  orch.updateApiSettings({
    ...orch.apiSettings,
    brain: { ...orch.apiSettings.brain, apiKey: "test-key", model: "gpt-4o" },
    sync: { ...orch.apiSettings.sync, apiKey: "test-key", model: "gpt-4o-mini" },
  });
  orch.state.micro.lastSyncedFloor = 2;
  orch.state = mergeBrainPayload(orch.state, parsedBoldAndPrefix!, 2, true).state;
  orch.state.macro.volumeStartFloor = 2;
  orch.state.micro.lastSyncedFloor = 4;

  const traceCard = orch.state.macro.sparks.find((s) => s.sourceType === "trace")!;
  assert.ok(traceCard, "Unified card box must contain trace spark");

  // Run Sync at F6 -> picks plot + trace without burning shownCount yet
  await orch.runMicroSync(false);
  assert.ok((orch.state.micro.nextD0PickIds || []).includes(traceCard.id), "F6 Sync must pick trace spark");
  assert.equal(orch.state.macro.sparks.find((s) => s.id === traceCard.id)?.shownCount, 0, "Picking must not burn shownCount before generation");

  // Same-floor manual re-sync at F6 MUST NOT burn shownCount
  await orch.runMicroSync(true);
  assert.equal(orch.state.macro.sparks.find((s) => s.id === traceCard.id)?.shownCount, 0, "Same-floor re-sync must NOT burn shownCount");

  // GENERATION_STARTED records lastShownSparkIds for the upcoming F8 turn
  for (const fn of eventHandlers["generation_started"] || []) {
    await fn("normal", {}, false);
  }
  assert.ok(orch.lastShownSparkIds.includes(traceCard.id), "GENERATION_STARTED must record staged trace ID in lastShownSparkIds");

  // F8 lands the trace -> Sync marks consumed_spark_ids=[traceCard.id] and archives into plantedTraces
  liveChat.push({ mes: "走到柜台前放下茶钱", is_user: true, swipe_id: 0 }); // F7
  liveChat.push({
    mes: "掌柜抬头收过铜板，你低头瞥见柜台乌木算盘旁压着一枚刻有北境旧印的铜钱，边缘还沾着未干的青苔水迹。",
    is_user: false,
    swipe_id: 0,
  }); // F8
  syncConsumeTrace = true;
  await orch.runMicroSync(false);
  assert.equal(orch.state.macro.plantedTraces?.length, 1, "Consumed trace spark must archive into plantedTraces");
  assert.equal(orch.state.macro.plantedTraces?.[0].provenanceVersion, 2);
  assert.equal(orch.state.macro.plantedTraces?.[0].echo, "");
  assert.ok(orch.state.macro.plantedTraces?.[0].proseRefs?.[0]?.excerpt.includes("北境旧印的铜钱"));

  // --- 3. BackstageVault Worldbook Recall Relevance Ranking (specific character/title beats generic 2-char setting words) ---
  const rankingEntries = [
    ...Array.from({ length: 5 }, (_, i) => ({
      name: `【设定】通用常识_${i + 1}`,
      keys: [`泛词${i + 1}`],
      content: `这是排在世界书前排的通用背景词条_${i + 1}。`,
      __ndeBookSource: "char" as const,
    })),
    {
      name: "【人物】裴照野",
      keys: ["裴照野", "玄甲统领", "北境旧印"],
      content: "裴照野，北境玄甲军统领，暗中追查盐船旧案。",
      __ndeBookSource: "char" as const,
    },
  ];
  const vaultWithGenericAndSpecific =
    "城中泛词1、泛词2、泛词3、泛词4、泛词5皆有提及，但真正的幕后焦点是【人物】裴照野（北境玄甲统领，手握北境旧印）。";
  const rankedWb = selectActiveWorldbookLore(rankingEntries, "普通日常对话", 20_000, 100, 6_000, {
    backstageVaultText: vaultWithGenericAndSpecific,
  });
  assert.equal(rankedWb.keys[0], "【人物】裴照野", "Title + multi-key character match must outrank generic single 2-char key hits in backstageVault recall");

  // --- 4. Writers' Room sees active trace spark, plantedTraces, and backstageVault-recalled lore; Brain tick preserves full motif ---
  const wrCtx = harvestContext({
    chatId: "trace_race_guard_chat",
    charName: "女主",
    userName: "玩家",
    chat: liveChat,
    worldbookEntries: rankingEntries,
    backstageVaultText: vaultWithGenericAndSpecific,
  });
  orch.state.macro.backstageVault = vaultWithGenericAndSpecific;
  orch.state.macro.sparks.push({
    id: "TR_WR_1",
    sourceType: "trace",
    sourceId: "新暗线人物",
    createdFloor: 14,
    onstage_spark: "下一阶段的新微痕意象",
    trigger_hint: "书房",
    urgency: "brewing",
    status: "available",
    engagement: "neutral",
    engagedTurns: 0,
    shownCount: 0,
  });
  const wrPrompt = buildWritersRoomPrompt(wrCtx, orch.state, "之前埋的铜钱微痕后面怎么和裴照野接上？");
  assert.ok(wrPrompt.userPrompt.includes("【当前盒内待埋伏笔】"), "Writers' Room must display current pending trace spark");
  assert.ok(wrPrompt.userPrompt.includes("新暗线人物"), "Writers' Room must include active trace focus");
  assert.ok(wrPrompt.userPrompt.includes("【微痕切口核销与正文回查索引（切口已用≠原案已兑现，仅正文明确写出者作数）】"), "Writers' Room must display honest plantedTraces provenance index");
  assert.ok(wrPrompt.userPrompt.includes("北境旧印的铜钱"), "Writers' Room must still retain real F8 prose evidence");
  assert.ok(wrPrompt.userPrompt.includes("北境玄甲军统领"), "Writers' Room funnel must recall backstageVault character lore");

  // Full 60+ char motif in Brain tick handoff bundle without 48-char truncation
  const longMotif =
    "这是一条特意写到五十五个字以上的完整可移植微痕意象，末尾包含关键信物【青玉断簪】以验证交接包绝不会在四十八字处截断";
  orch.state.macro.sparks = orch.state.macro.sparks.filter((s) => s.sourceType !== "trace");
  orch.state.macro.sparks.push({
    id: "TR_LONG_1",
    sourceType: "trace",
    sourceId: "沈晚音",
    createdFloor: 8,
    onstage_spark: longMotif,
    trigger_hint: "茶叙",
    urgency: "brewing",
    status: "available",
    engagement: "neutral",
    engagedTurns: 0,
    shownCount: 0,
  });
  const tickFullMotif = buildBrainTickPrompt(wrCtx, orch.state, "常规周期续脉");
  assert.ok(tickFullMotif.userPrompt.includes("【青玉断簪】"), "Brain tick handoff bundle ⑤ must include full pending motif without 48-char truncation");
  assert.ok(tickFullMotif.userPrompt.includes("若本次留空不写则自动撤下"), "Brain tick handoff bundle ⑤ must explicitly state that omitting [微痕] withdraws the pending trace");
});

test("63. V5.2.0 Macro-Plot & Macro-DQ Dual-Track Engine: multi-modal stance, cross-track causal coupling, quote-free field pressure template, phase-aware tidal labels, and breakthrough soft wakeup", async () => {
  const st = createDefaultState("v520_dual_track::1");
  st.macro.initialized = true;
  st.macro.arcWave.volumeNumber = 1;
  st.macro.arcWave.volumeTitle = "寒江孤影";
  st.macro.sparks = [
    {
      id: "SP_LB_1",
      sourceType: "thread",
      sourceId: "TH_1",
      createdFloor: 1,
      onstage_spark: "核对北境粮草暗账",
      trigger_hint: "议事空档",
      urgency: "ready",
      status: "available",
      engagement: "load_bearing",
      engagedTurns: 2,
      shownCount: 1,
    },
  ];

  const hCtx = harvestContext({
    chatId: "v520_dual_track",
    charName: "沈清晏",
    userName: "陆行舟",
    chat: [
      { is_user: false, mes: "堂前烛火微晃，账册摊在案头。" },
      { is_user: true, mes: "我翻开第三页盐引。" },
      { is_user: false, mes: "她指尖按住页角，似笑非笑地睨来。" },
    ],
  });

  // Check both buildBrainInitPrompt and buildBrainTickPrompt (with and without loadBearingSparks)
  const initP = buildBrainInitPrompt(hCtx, st);
  const tickWithLb = buildBrainTickPrompt(hCtx, st, "周期续脉");
  st.macro.sparks[0].engagement = "neutral";
  const tickWithoutLb = buildBrainTickPrompt(hCtx, st, "周期续脉");

  for (const sys of [initP.systemPrompt, tickWithLb.systemPrompt, tickWithoutLb.systemPrompt]) {
    // Structural format invariants (decoupled from mutable prose wording)
    assert.ok(sys.includes("===【导演便签】==="), "Prompt must include director note delimiter");
    assert.ok(sys.includes("===【后台底牌与后手】==="), "Prompt must include backstage vault delimiter");
    assert.ok(sys.includes("===【当期台前风向与引子】==="), "Prompt must include onstage sparks delimiter");
    assert.ok(sys.includes("｜角色当下态度："), "Prompt must keep characterStance parser slot");
    assert.equal(/吃书|降智|和稀泥|捂热焊死/.test(sys), false, "Prompts must remain 100% free of community slang");

    const fieldLine = sys.split("\n").find((l) => l.startsWith("场域气压："));
    assert.ok(fieldLine, "Prompt must contain 场域气压： format line");
    assert.equal(/[“”"]/.test(fieldLine), false, "场域气压 format line must NOT contain double quotes");
  }

  // 5) Firewall fallback TIDAL_LABELS & breathingTag render non-empty guidance when onstageDirection is blank
  st.macro.onstageDirection = "";
  st.macro.pacingNote = "";
  st.macro.arcWave.tidalPhase = "seeding";
  st.micro.tensionHistory = [
    { floor: 1, level: "peak" },
    { floor: 2, level: "friction" },
    { floor: 3, level: "peak" },
  ];
  const d0Seeding = compileAdvisoryCompass(st).d0Text;
  assert.ok(d0Seeding.includes("🌊【宏观气压】"), "Seeding fallback must emit macro pressure line");
  assert.ok(d0Seeding.includes("近期连续高张力"), "Consecutive high tension must trigger breathing/angle-shift tag");

  st.macro.arcWave.tidalPhase = "aftermath";
  const d0Aftermath = compileAdvisoryCompass(st).d0Text;
  assert.ok(d0Aftermath.includes("🌊【宏观气压】"), "Aftermath fallback must emit macro pressure line");
  assert.notEqual(d0Seeding, d0Aftermath, "Distinct tidal phases must produce distinct fallback guidance");

  // 6) Sync prompt keeps JSON routing contract, and mergeBrainPayload uses neutral trigger_hint fallback
  const syncP = buildSyncPrompt(hCtx, st);
  assert.ok(syncP.systemPrompt.includes("intensity"), "Sync prompt must keep intensity field");
  assert.ok(syncP.systemPrompt.includes("next_stage_mode"), "Sync prompt must include mutually-exclusive next_stage_mode");
  const mergedDefaultHint = mergeBrainPayload(
    st,
    {
      director_pitch: "测试默认语境",
      sparks: [{ id: "SP_DEF", sourceType: "thread", sourceId: "T1", urgency: "brewing", onstage_spark: "递茶试探", trigger_hint: "" }],
    },
    4,
    false
  ).state;
  assert.equal(mergedDefaultHint.macro.sparks.find((s) => s.id === "SP_DEF")?.trigger_hint, "气氛自然契合时");

  // 7) tool_armor single-pass handoff notes: analysis holds《幕后编剧手记》, result starts at ===【导演便签】===, and parseBrainProseOutput stitches analysis into brain_notes
  const defaultCfg = createDefaultApiSettings();
  const armorReq = JSON.stringify(
    buildProviderRequestBody({
      profile: defaultCfg.brain,
      systemPrompt: initP.systemPrompt,
      userPrompt: initP.userPrompt,
      expectJson: false,
      useArmor: true,
    })
  );
  assert.ok(armorReq.includes("将《幕后编剧手记》创作推演直接写在 analysis 中"));
  assert.ok(armorReq.includes("直接从 ===【导演便签】=== 起完整呈现三段落盘内容，切勿在 result 重复抄写手记"));

  const armorResultOnly = [
    "===【导演便签】===",
    "卷名：寒江孤影",
    "潮汐：涨潮发酵",
    "当前主调：盐引账目牵出暗流，堂前试探升温。",
    "===【后台底牌与后手】===",
    "沈清晏其实早已截获半页北境密信。",
    "===【当期台前风向与引子】===",
    "场域气压：烛火微晃，双方围绕第三页盐引试探底线",
    "1. 沈清晏借核对印鉴试探陆行舟来路｜适用时机：翻页间隙｜角色当下态度：按住页角似笑非笑，拿公事公办当试探挡箭牌",
  ].join("\n");
  const armorAnalysisNotes =
    "1. 摸清实况：双方初交锋，借盐引探底。\n2. 破惯性：不直接翻脸，借印鉴推拉。\n3. 切分火候：密信留后台。";
  const parsedFromArmor = parseBrainProseOutput(armorResultOnly, armorAnalysisNotes);
  assert.ok(parsedFromArmor);
  assert.ok(
    parsedFromArmor.brain_notes?.startsWith("1. 摸清实况：双方初交锋"),
    "parseBrainProseOutput must stitch tool_armor analysis handoff notes into brain_notes when result starts at ===【导演便签】==="
  );
  assert.ok(parsedFromArmor.brain_notes?.includes("===【导演便签】==="));

  // 8) Firewall live-field NEGATIVE_SPOILER_BAN_RE stripping on onstageDirection, onstage_spark, characterStance, and ambientTrace
  st.macro.onstageDirection = "堂前查账气氛紧绷（切忌提前点破沈清晏截获了密信）";
  st.macro.sparks[0].onstage_spark = "沈清晏推过盐引账册（不要提前透露她认识密使）";
  st.macro.sparks[0].characterStance = "表面按规矩核验印鉴，但严禁提前揭穿陆行舟的暗桩身份。";
  const d0Sanitized = compileAdvisoryCompass(st).d0Text;
  assert.ok(d0Sanitized.includes("堂前查账气氛紧绷"));
  assert.equal(d0Sanitized.includes("切忌提前点破"), false, "Firewall must strip negative spoiler bans from onstageDirection");
  assert.equal(d0Sanitized.includes("不要提前透露"), false, "Firewall must strip negative spoiler bans from onstage_spark");
  assert.ok(d0Sanitized.includes("表面按规矩核验印鉴"));
  assert.equal(d0Sanitized.includes("严禁提前揭穿"), false, "Firewall must strip negative spoiler bans from characterStance");
  assert.ok(d0Sanitized.includes("💡【台前当轮切口（勿打断玩家当下焦点）】"));
  assert.ok(
    tickWithLb.userPrompt.includes("【⏱️ 系统节拍器】"),
    "Brain tick handoff must include V5.2.2 system metronome"
  );

  // 9) Stripped tool_armor context detection: returns explicit user-facing prompt without auto-fallback retry
  let armorFetchCount = 0;
  const strippedArmorRes = await callLlmApi({
    profile: {
      ...defaultCfg.brain,
      provider: "openai",
      baseUrl: "https://example.com/v1",
      apiKey: "sk-test",
      model: "gemini-4-argon",
      antiRefusalMode: "tool_armor",
      proxyMode: "direct",
    },
    systemPrompt: initP.systemPrompt,
    userPrompt: initP.userPrompt,
    expectJson: false,
    fetchImpl: (async () => {
      armorFetchCount += 1;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content:
                  "当前对话中尚未传入 context 的具体内容（完整设定与推演任务为空或未成功附带），暂时无法启动故事生态统筹。\n\n请补充以下信息，我即可作为故事生态总编剧推进推演并完成交付：",
              },
              finish_reason: "stop",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch,
  });
  assert.equal(armorFetchCount, 1, "Must not auto-retry when gateway strips tool_armor context");
  assert.equal(strippedArmorRes.ok, false);
  assert.ok(
    strippedArmorRes.error?.includes("将「内置防拒答工具护甲」切换为「关闭 · 原生纯文本请求」"),
    "Must surface clear error prompt instructing user to disable built-in tool armor"
  );

  // 10) Spark pool cap (+1 trace card within 7 max) & Writers' Room toggleable proposal adoption + 立即推演 (replanFromWritersRoom)
  assert.equal(SLOT_CAPS.MAX_AVAILABLE_SPARKS, 7);

  let wrReplanPrompt = "";
  const wrOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "wr_toggle_chat",
      name1: "玩家",
      name2: "沈清晏",
      chat: [
        { is_user: false, mes: "沈清晏翻开盐引账册。" },
        { is_user: true, mes: "我问她账目有何不妥。" },
        { is_user: false, mes: "她指尖点在第三页的官印上。" },
      ],
    }),
    fetchImpl: (async (_url: unknown, init?: RequestInit) => {
      wrReplanPrompt = String(init?.body || "");
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content: [
                  "===【导演便签】===",
                  "卷名：寒江孤影",
                  "潮汐：涨潮发酵",
                  "当前主调：沈清晏借官印破绽当堂反问。",
                  "===【后台底牌与后手】===",
                  "官印实为北境私铸。",
                  "===【当期台前风向与引子】===",
                  "场域气压：烛火摇曳，沈清晏借官印破绽逼问来历",
                  "1. 沈清晏突然合上账册，追问玩家与北境押运官的旧交｜适用时机：当下对话紧接｜角色当下态度：表面公事核验，暗里试探玩家是否知情",
                ].join("\n"),
              },
              finish_reason: "stop",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch,
  });
  wrOrch.apiSettings = {
    ...wrOrch.apiSettings,
    brain: {
      ...wrOrch.apiSettings.brain,
      provider: "openai",
      baseUrl: "https://example.com/v1",
      apiKey: "sk-test",
      model: "gemini-4-argon",
      antiRefusalMode: "off",
      proxyMode: "direct",
    },
  };
  wrOrch.loadStateFromChat();
  const oldDirId = wrOrch.addDirective("旧规则：暂不提北境旧交");
  wrOrch.state.writersRoom.push({
    id: "WR_M_1",
    role: "assistant",
    content: "我们可以下一回合直接切入北境押运官话题。",
    proposals: [
      {
        id: "PROP_1",
        text: "[方案一] 下一回合让沈清晏借官印追问北境押运官旧交",
        replacesDirectiveIds: [oldDirId],
      },
    ],
    timestamp: Date.now(),
  });

  // First click adopts and disables replaced directive
  wrOrch.adoptWritersProposal("WR_M_1", "PROP_1");
  const propRef = wrOrch.state.writersRoom[0].proposals![0];
  assert.equal(propRef.adopted, true);
  assert.equal(wrOrch.state.directives.find((d) => d.id === oldDirId)?.enabled, false);
  assert.equal(wrOrch.state.directives.filter((d) => d.enabled).length, 1);

  // Second click cancels adoption and restores replaced directive
  wrOrch.adoptWritersProposal("WR_M_1", "PROP_1");
  assert.equal(propRef.adopted, false);
  assert.equal(wrOrch.state.directives.find((d) => d.id === oldDirId)?.enabled, true);
  assert.equal(wrOrch.state.directives.length, 1);

  // Re-adopt and click "立即推演" (replanFromWritersRoom)
  wrOrch.adoptWritersProposal("WR_M_1", "PROP_1");
  const replanOk = await wrOrch.replanFromWritersRoom();
  assert.equal(replanOk, true);
  assert.ok(wrReplanPrompt.includes("若属当下或下一回合即可切入的短期目标，请优先将其列为本期【当期台前风向与引子】的近景切口"));
  const nextD0 = compileAdvisoryCompass(wrOrch.state).d0Text;
  assert.ok(nextD0.includes("追问玩家与北境押运官的旧交"), "Short-term adopted proposal must enter @D0 immediately after replanFromWritersRoom");

  // 10. Auto-detection of custom injected XML tags (<battle_judge>, <wave_mind>, <recall>, <supplement>)
  //     + 1-click toggle / strip-all + user-turn noise stripping + same-floor rerun idempotency
  const tagChat = [
    {
      is_user: true,
      mes: "去石臼胡同找冯老玉匠\n<recall>\n合计：30条（全部来自总结大纲）\n</recall>\n<supplement>\n# 补充信息（8-20条）\n- [背景设定] 双修与主动采补走独立通道\n</supplement>",
    },
    {
      is_user: false,
      mes: "<think>思考链</think>\n<battle_judge>[交锋模式|生擒活捉][攻守裁定|攻方总DC33]</battle_judge>\n冯铁手放下刻玉短刀，抬眼打量你们。\n<wave_mind>**冯铁手** 这年轻人倒识货。</wave_mind>\n<wave_summary>二十六元会历3726年4月23日｜拜访冯老玉匠议价青玉瓶。</wave_summary>",
    },
  ];
  const detectedTags = detectChatXmlTags(tagChat);
  const nonBuiltinNames = detectedTags.filter((d) => !d.isBuiltinStripped).map((d) => d.tag);
  assert.ok(nonBuiltinNames.includes("recall"), "Must auto-detect user-side <recall>");
  assert.ok(nonBuiltinNames.includes("supplement"), "Must auto-detect user-side <supplement>");
  assert.ok(nonBuiltinNames.includes("battle_judge"), "Must auto-detect assistant-side <battle_judge>");
  assert.ok(nonBuiltinNames.includes("wave_mind"), "Must auto-detect assistant-side <wave_mind>");
  assert.ok(nonBuiltinNames.includes("wave_summary"), "Must auto-detect assistant-side <wave_summary>");
  const builtinNames = detectedTags.filter((d) => d.isBuiltinStripped).map((d) => d.tag);
  assert.ok(builtinNames.includes("think"), "Built-in <think> must be flagged as isBuiltinStripped");

  const recallEntry = detectedTags.find((d) => d.tag === "recall")!;
  assert.deepEqual(recallEntry.roles, ["user"]);
  assert.ok(recallEntry.samplePreview.includes("合计：30条"));

  const tagOrch = new NdeV5Orchestrator({
    topWindow: {} as any,
    getSTContext: () => ({
      chatId: "tag_radar_chat",
      name1: "林景",
      name2: "道渊",
      chat: tagChat,
      chatMetadata: {},
    }),
  });
  assert.equal(tagOrch.getDetectedChatTags().filter((d) => !d.isBuiltinStripped).length, 5);
  assert.equal(tagOrch.toggleCustomStripTag("battle_judge"), true);
  assert.equal(tagOrch.apiSettings.customStripTags, "battle_judge");
  assert.equal(tagOrch.toggleCustomStripTag("battle_judge"), false, "Second click must un-strip tag");
  assert.equal(tagOrch.apiSettings.customStripTags, "");

  const strippedAllCount = tagOrch.stripAllDetectedChatTags();
  assert.equal(strippedAllCount, 5);
  const harvestedAfterStrip = harvestContext({
    chatId: "tag_radar_chat",
    charName: "道渊",
    userName: "林景",
    chat: tagChat,
    customStripTags: parseTagList(tagOrch.apiSettings.customStripTags),
  });
  assert.equal(harvestedAfterStrip.latestUserText, "去石臼胡同找冯老玉匠", "User-side <recall> and <supplement> must be stripped once added to customStripTags");
  assert.equal(harvestedAfterStrip.recentTurns[0].proseExcerpt, "去石臼胡同找冯老玉匠");
  assert.equal(harvestedAfterStrip.recentTurns[1].proseExcerpt, "冯铁手放下刻玉短刀，抬眼打量你们。");
  assert.ok(
    harvestedAfterStrip.recentTurns[1].summary.includes("拜访冯老玉匠议价青玉瓶"),
    "extractSummaryFromMessage must still extract <wave_summary> for floor summary before prose strip"
  );

  // Same-floor manual Partner Sync rerun must be idempotent (never double-increment turnsSinceBrain or duplicate recentFacts)
  const syncOnce = applySyncResult(
    wrOrch.state,
    {
      consumed_spark_ids: [],
      fact_line: "初次核销事实",
      intensity: "friction",
      next_stage_mode: "play_picks",
      d0_pick_ids: [wrOrch.state.macro.sparks[0].id],
    },
    6,
    0
  ).state;
  const turnsAfterFirst = syncOnce.micro.turnsSinceBrain;
  const engagedAfterFirst = syncOnce.macro.sparks[0].engagedTurns;
  const syncTwiceSameFloor = applySyncResult(
    syncOnce,
    {
      consumed_spark_ids: [],
      fact_line: "重跑场记更新后的事实",
      intensity: "peak",
      next_stage_mode: "play_picks",
      d0_pick_ids: [wrOrch.state.macro.sparks[0].id],
    },
    6,
    0
  ).state;
  assert.equal(syncTwiceSameFloor.micro.turnsSinceBrain, turnsAfterFirst, "Same-floor manual rerun must not double-increment turnsSinceBrain");
  assert.equal(syncTwiceSameFloor.macro.sparks[0].engagedTurns, engagedAfterFirst, "Same-floor manual rerun must not double-increment engagedTurns");
  assert.equal(syncTwiceSameFloor.micro.recentFacts.filter((f) => f.floor === 6).length, 1, "Same-floor manual rerun must update fact in-place without duplicating F6");
  assert.equal(syncTwiceSameFloor.micro.recentFacts.find((f) => f.floor === 6)?.fact, "重跑场记更新后的事实");

  // --- V5.2.1: Top-level relationship & stance guard (关系与分寸 -> nonSpoilerGuard -> 🚧【当前距离感边界】) ---
  const parsedV521 = parseBrainProseOutput(
    [
      "===【导演便签】===",
      "卷名：暗香浮玉",
      "潮汐：涨潮发酵",
      "当前主调：两人围绕青玉瓶真伪暗中交锋",
      "===【后台底牌与后手】===",
      "关系水位与未爆因果暗账：玩家此前替道渊圆谎隐瞒了私刻玉印之事，双方已有看破不说破的共犯包庇默契，但道渊仍忌惮玩家借此拿捏。",
      "===【当期台前风向与引子】===",
      "场域气压：茶室门窗紧闭，炉香微袅，试探正浓",
      "关系与分寸：已越过初见戒备形成共犯默契（切勿退回初见冷漠）；道渊拿核对坊市行规当台面遮羞布，口头仍守着掌柜规矩不松口，手头却暗自把真账册推到玩家手边把球抛回",
      "1. 道渊用茶盖轻拨浮叶，提起城南玉行的旧规｜适用时机：室内对坐交谈｜角色当下态度：借行规试探玩家底线，嘴上公事公办，实则留出讨价余地",
      "2. 案角压着半张未盖印的契纸｜适用时机：视线扫过桌面时｜角色当下态度：假装无意漏出契纸，观察玩家是否接招",
      "3. [备用] 门外小厮叩门送来晚膳食盒｜适用时机：室内交锋告一段落换气时｜角色当下态度：借用膳缓和紧绷气氛",
    ].join("\n")
  );
  assert.ok(parsedV521, "parseBrainProseOutput must parse V5.2.1 prose");
  assert.equal(
    parsedV521?.onstage_direction,
    "茶室门窗紧闭，炉香微袅，试探正浓",
    "Top-level 关系与分寸 must not pollute onstage_direction"
  );
  assert.ok(
    parsedV521?.arc_wave?.nonSpoilerGuard?.includes("共犯默契") &&
      parsedV521?.arc_wave?.nonSpoilerGuard?.includes("遮羞布"),
    "Top-level 关系与分寸 must populate arc_wave.nonSpoilerGuard"
  );

  let st521 = createDefaultState("v521_guard::1");
  st521 = mergeBrainPayload(st521, parsedV521!, 6, true).state;
  const d0Res521 = compileAdvisoryCompass(st521);
  const macroIdx = d0Res521.d0Text.indexOf("🌊【宏观气压】");
  const guardIdx = d0Res521.d0Text.indexOf("⚖️【关系与分寸】");
  const sparkIdx = d0Res521.d0Text.indexOf("💡【台前当轮切口");
  assert.ok(macroIdx >= 0 && guardIdx > macroIdx && sparkIdx > guardIdx, "⚖️【关系与分寸】 must appear right below 🌊【宏观气压】 and above 💡【台前当轮切口】");

  // Even when all sparks are consumed/0-spark or staleOnstageDirection is true, top-level ⚖️【关系与分寸】 persists!
  st521.micro.staleOnstageDirection = true;
  st521.macro.sparks.forEach((s) => (s.status = "consumed"));
  const d0ZeroSpark = compileAdvisoryCompass(st521);
  assert.ok(
    d0ZeroSpark.d0Text.includes("⚖️【关系与分寸】") &&
      d0ZeroSpark.d0Text.includes("共犯默契"),
    "Top-level relationship & stance guard must survive 0-spark dialogue turns and scene shifts"
  );

  // --- V5.2.1: Multi-select d0_pick_ids routes load_bearing + parallel candidates cleanly ---
  let stAgedWall = createDefaultState("v521_aged_wall::1");
  stAgedWall = mergeBrainPayload(stAgedWall, parsedV521!, 6, true).state;
  stAgedWall.macro.sparks[0].engagement = "load_bearing";
  stAgedWall.macro.sparks[0].engagedTurns = 2;
  stAgedWall.macro.sparks[0].shownCount = 3;
  stAgedWall.micro.turnsSinceBrain = 2;
  stAgedWall.micro.nextD0Action = "pick";
  stAgedWall.micro.nextD0PickIds = [stAgedWall.macro.sparks[0].id, stAgedWall.macro.sparks[1].id];
  const d0AgedWall = compileAdvisoryCompass(stAgedWall);
  assert.equal(d0AgedWall.selectedSparkIds.length, 2);
  assert.equal(d0AgedWall.selectedSparkIds[0], stAgedWall.macro.sparks[0].id);
  assert.equal(d0AgedWall.selectedSparkIds[1], stAgedWall.macro.sparks[1].id);

  // --- V5.2.1: Post-cooldown wakeup when usableSparks <= 1 and no active load_bearing wall ---
  stAgedWall.macro.sparks[0].status = "consumed";
  stAgedWall.macro.sparks[1].status = "consumed";
  stAgedWall.micro.turnsSinceBrain = 5;
  const postCooldownLowAmmoWake = evaluateBrainWakeup(stAgedWall, createDefaultApiSettings(), 9, false);
  assert.equal(postCooldownLowAmmoWake.shouldWake, true, "Must wake once cooldown elapses when usableSparks <= 1");
  assert.ok(postCooldownLowAmmoWake.reason.includes("可用候选切口余量不足"));

  // --- V5.2.1: rejectAndReplan atomic rollback when API call fails + runBrain timeline-rewind race guard ---
  let shouldFailRejectApi = true;
  const rollbackMeta: Record<string, unknown> = {};
  const rollbackChat = [
    { is_user: false, mes: "茶香袅袅。" },
    { is_user: true, mes: "说说玉印的事。" },
    { is_user: false, mes: "道渊抬眸一笑。" },
  ];
  let mutateTimelineDuringBrain = false;
  const rollbackOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "reject_rollback::1",
      name1: "林景",
      name2: "道渊",
      chat: rollbackChat,
      chatMetadata: rollbackMeta,
    }),
    fetchImpl: (async () => {
      if (mutateTimelineDuringBrain) {
        // Simulate player deleting the latest floor while Brain API call is in flight
        rollbackChat.pop();
      }
      if (shouldFailRejectApi) {
        return new Response("gateway error", { status: 502 });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  "===【导演便签】===\n当前主调：已被删除时间线的未来分支\n===【后台底牌与后手】===\n旧分支底牌\n===【当期台前风向与引子】===\n1. 旧分支引子",
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as unknown as typeof fetch,
  });
  rollbackOrch.ensureActiveChatSynced();
  rollbackOrch.apiSettings.brain.provider = "openai";
  rollbackOrch.apiSettings.brain.apiKey = "sk-test";
  rollbackOrch.apiSettings.brain.model = "gpt-4o";
  rollbackOrch.state = saveFloorCheckpoint(
    mergeBrainPayload(rollbackOrch.state, parsedV521!, 1, true).state,
    1,
    0
  );
  rollbackOrch.persistState();
  const prevSparkCount = rollbackOrch.state.macro.sparks.length;
  const prevPitch = rollbackOrch.state.macro.directorPitch;
  const rejectOk = await rollbackOrch.rejectAndReplan("测试网断回滚");
  assert.equal(rejectOk, false);
  assert.equal(rollbackOrch.state.macro.sparks.length, prevSparkCount, "Failed rejectAndReplan must restore existing sparks");
  assert.equal(rollbackOrch.state.macro.directorPitch, prevPitch, "Failed rejectAndReplan must restore existing directorPitch");
  assert.equal(rollbackOrch.state.macro.rejectedDrafts.length, 1, "Failed rejectAndReplan must still preserve the logged rejection reason");

  // Timeline-rewind guard: if player deletes a floor while runBrain is awaiting LLM response, drop stale output
  shouldFailRejectApi = false;
  mutateTimelineDuringBrain = true;
  const rewindOk = await rollbackOrch.runBrain("brain_tick", true, "测试删楼竞态");
  assert.equal(rewindOk, false, "runBrain must reject stale Brain output when floor was deleted during in-flight API call");
  assert.equal(rollbackOrch.state.macro.directorPitch, prevPitch, "Deleted-floor race must not overwrite current directorPitch");
});

test("64. Synced V5.2.1 Parity: improvSeeds digestion, extra worldbook rank 1.5, multiline 关系与分寸, and aging load-bearing wakeup", () => {
  // 1) Multiline 关系与分寸 parsing + diagnostic report rendering
  const multilineGuardRaw = [
    "===【导演便签】===",
    "卷名：霜林问剑",
    "潮汐：涨潮发酵",
    "当前主调：试探背后暗藏互护之意",
    "===【后台底牌与后手】===",
    "【长期秘密与暗线】林家旧案尚未翻案。",
    "===【当期台前风向与引子】===",
    "场域气压：寒松落雪，檐下炭火将熄",
    "关系与分寸：两人已从戒备转为隐性同盟，",
    "台面上维持同门客气，私下愿意替对方兜底",
    "1. 她把半块暖玉放进茶盘边缘｜适用时机：添茶间隙｜角色当下态度：递出暖玉却不抬头",
  ].join("\n");
  const parsed = parseBrainProseOutput(multilineGuardRaw);
  assert.ok(parsed?.arc_wave?.nonSpoilerGuard?.includes("隐性同盟"));
  assert.ok(parsed?.arc_wave?.nonSpoilerGuard?.includes("替对方兜底"));

  let st = createDefaultState("v521_parity::1");
  st = mergeBrainPayload(st, parsed!, 2, true).state;
  const diagMd = buildDiagnosticReportMarkdown({
    state: st,
    apiSettings: createDefaultApiSettings(),
    lastD0Text: compileAdvisoryCompass(st).d0Text,
  });
  assert.ok(diagMd.includes("关系与分寸："));
  assert.ok(diagMd.includes("替对方兜底"));

  // 2) improvSeeds get marked digested on non-init mergeBrainPayload and skipped by next Brain Tick
  st.micro.improvSeeds = [{ floor: 3, detail: "灶台边多了一把陌生的铜钥匙" }];
  st = mergeBrainPayload(st, { director_pitch: "铜钥匙已消化进暗线" }, 4, false).state;
  assert.equal(st.micro.improvSeeds[0].digested, true);
  assert.equal(st.micro.improvSeeds[0].digestedAtFloor, 4);

  const hCtx = harvestContext({
    chatId: "v521_parity",
    charName: "沈清霜",
    userName: "阿砚",
    chat: [
      { is_user: false, mes: "雪落霜林。" },
      { is_user: true, mes: "我收下暖玉。" },
      { is_user: false, mes: "她转身拨了拨炭火。" },
    ],
  });
  const tickAfterDigest = buildBrainTickPrompt(hCtx, st, "周期刷新");
  assert.equal(tickAfterDigest.userPrompt.includes("陌生的铜钥匙"), false, "Digested improvSeeds must not repeat in subsequent Brain Tick");

  // 3) Legacy ambientTrace auto-migrates into unified macro.sparks as sourceType='trace' on reconcileLoadedChatState
  const legacyState = createDefaultState("v522_legacy_trace::1");
  legacyState.macro.initialized = true;
  legacyState.macro.ambientTrace = {
    id: "TR_OLD_1",
    focus: "霜林密约",
    motif: "雪地里半枚刻着霜纹的旧铜铃",
    carrier: "雪林独行时",
    createdFloor: 3,
    status: "pending",
    heldTurns: 0,
    stagedCount: 1,
    lastStagedFloor: 4,
  };
  const migrated = reconcileLoadedChatState(legacyState, "v522_legacy_trace::1", 6).state;
  assert.equal(migrated.macro.ambientTrace, null, "Legacy ambientTrace must be cleared after migration");
  const migratedTrace = migrated.macro.sparks.find((s) => s.id === "TR_OLD_1");
  assert.ok(migratedTrace && migratedTrace.sourceType === "trace", "Legacy ambientTrace must migrate into unified macro.sparks");
  assert.equal(migratedTrace.shownCount, 1);

  // 4) Extra worldbook source ("extra") filters prompt-blob noise while keeping legitimate extra lore
  const wbSelection = selectActiveWorldbookLore(
    [
      {
        name: "玩家额外设定",
        constant: true,
        enabled: true,
        __ndeBookSource: "extra",
        content: "霜林剑阁的藏书楼每逢朔夜开放。",
      },
      {
        name: "文风要求",
        constant: true,
        enabled: true,
        __ndeBookSource: "extra",
        content: "禁止出现英文标点，每次输出不少于1000字。",
      },
    ],
    "雪落霜林。",
    2000
  );
  assert.ok(wbSelection.text.includes("藏书楼每逢朔夜开放"));
  assert.equal(wbSelection.text.includes("不少于1000字"), false);
});

test("65. V5.2.2 Audit Fixes & UX-vs-LLM Naming Split: floor-stamped drift guard, suppressed trace shownCount guard, Turn-0 unpick/keep_blank, replan_now protection, 4-floor trace cooldown & low-gravity @D0", () => {
  const samplePayload = parseBrainProseOutput(
    [
      "===【导演便签】===",
      "卷名：镜湖夜雨",
      "潮汐：蓄水铺垫",
      "当前主调：表面安宁下藏着旧约波澜",
      "===【后台底牌与后手】===",
      "沈知微藏着半卷密信。",
      "===【当期台前风向与引子】===",
      "场域气压：湖亭细雨微寒，灯火摇曳",
      "关系与分寸：两人已建立基础信任，台面客气却暗留照应",
      "1. 沈知微借斟茶顺势提起湖心旧塔的灯影｜适用时机：亭内对坐｜角色当下态度：轻描淡写试探反应",
      "2. 案边湿漉漉的竹简滑出一角印泥｜适用时机：视线落向石桌｜角色当下态度：故作未察等对方开口",
      "3. [备用] 渡头传来晚归渔船的橹声｜适用时机：谈话间歇｜角色当下态度：借声响缓和停顿",
      "- [微痕] 焦点：沈知微｜意象：亭柱缝隙里卡着一片边缘焦黑的旧符纸｜载体：湖亭或檐下避雨时",
    ].join("\n")
  )!;
  assert.ok(samplePayload);

  // Fix #1: Floor-stamped topologyDriftFloor prevents concurrent self-interception & clears sticky pendingTopologyChange on play_picks/climax_blank
  let st1 = createDefaultState("v522_fix1::1");
  st1 = mergeBrainPayload(st1, samplePayload, 6, true).state;
  const plotA = st1.macro.sparks.find((s) => s.onstage_spark.includes("旧塔"))!;
  const plotB = st1.macro.sparks.find((s) => s.onstage_spark.includes("竹简"))!;
  const traceCard = st1.macro.sparks.find((s) => s.sourceType === "trace")!;

  // Sync at F8 runs play_picks -> clears any prior sticky pendingTopologyChange
  st1.micro.pendingTopologyChange = true;
  st1.micro.topologyChangeReason = "旧粘滞原因";
  st1 = applySyncResult(
    st1,
    {
      consumed_spark_ids: [],
      fact_line: "继续在亭内品茶",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [plotA.id],
    },
    8,
    0
  ).state;
  assert.equal(st1.micro.pendingTopologyChange, false, "play_picks must clear sticky pendingTopologyChange");
  assert.equal(st1.micro.topologyChangeReason, "");

  // Normal newer floor (lastSyncedFloor=10 > baseFloor=6) with NO newer topologyDriftFloor -> mergeBrainPayload ACCEPTS!
  st1.micro.lastSyncedFloor = 10;
  st1.micro.topologyDriftFloor = 4; // older than baseFloor 6
  const acceptNormal = mergeBrainPayload(st1, { director_pitch: "正常并发落盘成功" }, 6, false);
  assert.equal(acceptNormal.accepted, true, "Newer lastSyncedFloor without newer topologyDriftFloor must NOT self-intercept");

  // Real concurrent topology drift (topologyDriftFloor=10 > baseFloor=6) -> mergeBrainPayload REJECTS!
  st1.micro.topologyDriftFloor = 10;
  st1.micro.topologyDriftReason = "玩家突然离亭赴渡口";
  const rejectDrift = mergeBrainPayload(st1, { director_pitch: "过时推演应被拦截" }, 6, false);
  assert.equal(rejectDrift.accepted, false, "topologyDriftFloor > baseFloor must reject stale Brain payload");

  // climax_blank also clears sticky pendingTopologyChange
  st1.micro.pendingTopologyChange = true;
  st1 = applySyncResult(
    st1,
    {
      consumed_spark_ids: [],
      fact_line: "亭中正面摊牌",
      intensity: "peak",
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
    },
    10,
    0
  ).state;
  assert.equal(st1.micro.pendingTopologyChange, false, "climax_blank must clear sticky pendingTopologyChange");

  // Fix #2 + UX-vs-LLM Naming Split: suppressed trace never enters selectedSparkIds; @D0 NEVER uses "伏笔/埋线"
  let st2 = createDefaultState("v522_fix2::1");
  st2 = mergeBrainPayload(st2, samplePayload, 4, true).state;
  st2.micro.turnsSinceBrain = 1;
  st2.micro.nextD0Action = "pick";
  st2.micro.nextD0PickIds = [
    st2.macro.sparks.find((s) => s.sourceType !== "trace")!.id,
    st2.macro.sparks.find((s) => s.sourceType === "trace")!.id,
  ];
  const trace2Id = st2.macro.sparks.find((s) => s.sourceType === "trace")!.id;
  const suppressedCompass = compileAdvisoryCompass(st2, { hasExplicitDirectorNote: true });
  assert.equal(suppressedCompass.stagedTraceId, null);
  assert.equal(
    suppressedCompass.selectedSparkIds.includes(trace2Id),
    false,
    "Suppressed trace card must be excluded from selectedSparkIds so shownCount is never burned"
  );
  const normalCompass = compileAdvisoryCompass(st2, { hasExplicitDirectorNote: false });
  assert.equal(normalCompass.stagedTraceId, trace2Id);
  assert.ok(normalCompass.selectedSparkIds.includes(trace2Id));
  assert.ok(normalCompass.d0Text.includes("🍃【低重力背景微痕（仅此一轮·点到即止）】"));
  assert.equal(/伏笔|埋线/.test(normalCompass.d0Text), false, "@D0 prose-model prompt must NEVER contain high-gravity '伏笔' or '埋线' wording");

  // Player-facing diagnostic report DOES use V5.2.3 + 伏笔埋线 / 已埋伏笔台账
  st2.macro.plantedTraces = [
    { id: "TR_OLD", focus: "旧约", motif: "旧符纸一角", echo: "旧符纸一角", floor: 4, swipeId: 0 },
  ];
  const diag = buildDiagnosticReportMarkdown({
    state: st2,
    apiSettings: createDefaultApiSettings(),
    lastD0Text: normalCompass.d0Text,
  });
  assert.ok(diag.includes(`NDE V${NDE_DISPLAY_VERSION}`));
  assert.ok(diag.includes("伏笔埋线"));
  assert.ok(diag.includes("已埋伏笔台账"));

  // Fix #3: Turn-0 toggleManualPickSpark unpicking default card #1 keeps card #2; unpicking both sets keep_blank (no resurrection!)
  const t0Orch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v522_fix3_turn0",
      name1: "玩家",
      name2: "沈知微",
      chat: [
        { is_user: false, mes: "开场白" },
        { is_user: true, mes: "入亭避雨" },
        { is_user: false, mes: "细雨打檐。" },
      ],
      chatMetadata: {},
    }),
  });
  t0Orch.loadStateFromChat();
  t0Orch.state = mergeBrainPayload(createDefaultState(t0Orch.state.chatBindingKey), samplePayload, 2, true).state;
  assert.equal(t0Orch.state.micro.turnsSinceBrain, 0);
  const t0DefaultIds = compileAdvisoryCompass(t0Orch.state).selectedSparkIds;
  assert.equal(t0DefaultIds.length, 1, "Turn 0 defaults to max 1 plot spark");

  // Unpick the single default card -> becomes keep_blank so Turn-0 default card does NOT resurrect
  t0Orch.toggleManualPickSpark(t0DefaultIds[0]);
  assert.equal(t0Orch.state.micro.nextD0Action, "keep_blank", "Emptying Turn-0 default spark must set keep_blank");
  assert.deepEqual(t0Orch.state.micro.nextD0PickIds, []);
  assert.deepEqual(
    compileAdvisoryCompass(t0Orch.state).selectedSparkIds,
    [],
    "Turn-0 manual clear must stay blank and never resurrect defaults"
  );

  // Fix #4: applySyncResult does NOT swallow replan_now when d0_pick_ids only has a trace card, OR has explicit brief_for_brain, OR scene_shifted
  let st4 = createDefaultState("v522_fix4::1");
  st4 = mergeBrainPayload(st4, samplePayload, 2, true).state;
  st4.micro.turnsSinceBrain = 2;
  const p4Plot = st4.macro.sparks.find((s) => s.sourceType !== "trace")!;
  const p4Trace = st4.macro.sparks.find((s) => s.sourceType === "trace")!;

  // Inside default 5-turn cooldown (turnsSinceBrain: 2 -> 3 < 5): trace-only pick must NOT swallow replan_now into play_picks;
  // it records "soft" and keeps the stage alive with remaining plot spark (never staging trace-only or deadlocking).
  const rTraceOnlyInCooldown = applySyncResult(
    st4,
    {
      consumed_spark_ids: [],
      fact_line: "主戏转向别处",
      intensity: "calm",
      next_stage_mode: "replan_now",
      d0_pick_ids: [p4Trace.id],
      brief_for_brain: "",
    },
    6,
    0
  ).state;
  assert.equal(rTraceOnlyInCooldown.micro.lastPartnerWakeDecision, "soft", "Trace-only d0_pick_ids must NOT swallow replan_now into play_picks");
  assert.equal(rTraceOnlyInCooldown.micro.nextD0Action, "pick", "Soft replan_now inside cooldown with remaining plot sparks stages a plot spark");
  assert.deepEqual(rTraceOnlyInCooldown.micro.nextD0PickIds, [p4Plot.id]);

  // Once cooldown elapses (turnsSinceBrain: 4 -> 5 >= 5): trace-only pick yields soft + keep_blank and wakes Brain immediately
  const st4PostCooldown = structuredClone(st4);
  st4PostCooldown.micro.turnsSinceBrain = 4;
  const rTraceOnly = applySyncResult(
    st4PostCooldown,
    {
      consumed_spark_ids: [],
      fact_line: "主戏转向别处",
      intensity: "calm",
      next_stage_mode: "replan_now",
      d0_pick_ids: [p4Trace.id],
      brief_for_brain: "",
    },
    10,
    0
  ).state;
  assert.equal(rTraceOnly.micro.nextD0Action, "keep_blank", "Post-cooldown trace-only d0_pick_ids must NOT swallow replan_now");
  assert.equal(rTraceOnly.micro.lastPartnerWakeDecision, "soft");
  assert.equal(evaluateBrainWakeup(rTraceOnly, createDefaultApiSettings(), 10, false).shouldWake, true);

  const rPlotPickFallback = applySyncResult(
    st4,
    {
      consumed_spark_ids: [],
      fact_line: "玩家改道入城",
      intensity: "calm",
      next_stage_mode: "replan_now",
      d0_pick_ids: [p4Plot.id],
      brief_for_brain: "玩家已离开湖亭，急需重编城内切口",
    },
    6,
    0
  ).state;
  assert.equal(
    rPlotPickFallback.micro.nextD0Action,
    "pick",
    "When Sync still picks a valid non-trace plot spark without scene_shifted, applySyncResult falls back to play_picks"
  );

  const rHardBrief = applySyncResult(
    st4,
    {
      consumed_spark_ids: [],
      fact_line: "玩家彻底离开湖亭换舞台",
      intensity: "calm",
      next_stage_mode: "replan_urgent",
      d0_pick_ids: [],
      brief_for_brain: "玩家已离开湖亭，急需重编城内切口",
    },
    6,
    0
  ).state;
  assert.equal(rHardBrief.micro.nextD0Action, "keep_blank", "replan_urgent must keep @D0 blank while waking Brain");
  assert.equal(rHardBrief.micro.pendingTopologyChange, true);

  const rSceneShifted = applySyncResult(
    st4,
    {
      consumed_spark_ids: [],
      fact_line: "转场入城",
      intensity: "calm",
      scene_shifted: true,
      next_stage_mode: "replan_now",
      d0_pick_ids: [p4Plot.id],
      brief_for_brain: "",
    },
    6,
    0
  ).state;
  assert.equal(rSceneShifted.micro.nextD0Action, "keep_blank", "scene_shifted=true must NOT let residual d0_pick_ids swallow replan_now");
  assert.equal(rSceneShifted.micro.pendingTopologyChange, true);

  // Fix #5: TRACE_COOLDOWN_FLOORS = 4 enforced in both applySyncResult and buildSyncPrompt (d0_cooldown)
  assert.equal(SLOT_CAPS.TRACE_COOLDOWN_FLOORS, 4);
  let st5 = createDefaultState("v522_fix5::1");
  st5 = mergeBrainPayload(st5, samplePayload, 10, true).state;
  st5.micro.lastTraceLandedFloor = 10;
  const p5Plot = st5.macro.sparks.find((s) => s.sourceType !== "trace")!;
  const p5Trace = st5.macro.sparks.find((s) => s.sourceType === "trace")!;

  // Delta 2 (F12 - F10 = 2 < 4): blocked in both applySyncResult and buildSyncPrompt
  const rCoolBlocked = applySyncResult(
    st5,
    {
      consumed_spark_ids: [],
      fact_line: "刚落完伏笔隔一轮",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [p5Plot.id, p5Trace.id],
    },
    12,
    0
  ).state;
  assert.deepEqual(rCoolBlocked.micro.nextD0PickIds, [p5Plot.id], "Trace must be blocked during 4-floor landing cooldown (F12 - F10 = 2 < 4)");

  const hCtxF12 = harvestContext({
    chatId: "v522_fix5",
    charName: "沈知微",
    userName: "玩家",
    chat: Array.from({ length: 13 }, (_, idx) => ({ is_user: idx % 2 === 1, mes: `F${idx}` })),
  });
  const syncPromptCool = buildSyncPrompt(hCtxF12, st5);
  assert.ok(syncPromptCool.userPrompt.includes("d0_cooldown"), "buildSyncPrompt must surface d0_cooldown while within 4-floor trace cooldown");
  assert.ok(syncPromptCool.userPrompt.includes("冷却窗口"));

  // Delta 4 (F14 - F10 = 4 >= 4): allowed again!
  const rCoolElapsed = applySyncResult(
    st5,
    {
      consumed_spark_ids: [],
      fact_line: "满4楼冷却结束",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [p5Plot.id, p5Trace.id],
    },
    14,
    0
  ).state;
  assert.deepEqual(rCoolElapsed.micro.nextD0PickIds, [p5Plot.id, p5Trace.id], "Trace must be allowed once 4-floor cooldown elapses (F14 - F10 = 4)");
});

test("66. V5.2.2 Polish Fixes: degraded sync unlocks keep_blank on new floor, [微痕] parser strips meta-note tails, and Turn-0 deleteBoardItem aligns keep_blank", async () => {
  // 1) parseBrainProseOutput strips meta-instruction parenthetical/trailing notes from [微痕] motif
  const parsedClean = parseBrainProseOutput(
    [
      "===【导演便签】===",
      "卷名：镜湖夜雨",
      "===【后台底牌与后手】===",
      "暗线底牌。",
      "===【当期台前风向与引子】===",
      "1. 常规引子｜适用时机：亭内对坐",
      "- [微痕] 焦点：沈知微｜意象：亭柱缝隙里卡着一片边缘焦黑的旧符纸（点到即止，勿展开），只写表象不解释｜载体：湖亭避雨时",
    ].join("\n")
  )!;
  assert.equal(parsedClean.ambient_trace?.motif, "亭柱缝隙里卡着一片边缘焦黑的旧符纸");

  // 2) Turn-0 deleteBoardItem("sparks", id) sets keep_blank when deleting the last manually kept spark
  const chatLog = [
    { is_user: false, mes: "开场白" },
    { is_user: true, mes: "入亭" },
    { is_user: false, mes: "细雨打檐。" },
  ];
  const orch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v522_polish_66",
      name1: "玩家",
      name2: "沈知微",
      chat: chatLog,
      chatMetadata: {},
    }),
    fetchImpl: (async () => new Response("upstream 502", { status: 502 })) as typeof fetch,
  });
  orch.loadStateFromChat();
  orch.apiSettings.sync.baseUrl = "https://mock.local/v1";
  orch.apiSettings.sync.apiKey = "sk-test";
  orch.apiSettings.sync.model = "sync-model";
  orch.apiSettings.sync.antiRefusalMode = "off";
  orch.state = mergeBrainPayload(
    createDefaultState(orch.state.chatBindingKey),
    parseBrainProseOutput(
      [
        "===【导演便签】===",
        "卷名：镜湖夜雨",
        "===【后台底牌与后手】===",
        "底牌。",
        "===【当期台前风向与引子】===",
        "1. 第一条切口｜适用时机：对坐",
        "2. 第二条切口｜适用时机：添茶",
        "3. [备用] 第三条切口｜适用时机：离席",
      ].join("\n")
    )!,
    2,
    true
  ).state;

  const [firstId] = compileAdvisoryCompass(orch.state).selectedSparkIds;
  const secondId = orch.state.macro.sparks.find((s) => s.id !== firstId)!.id;
  orch.toggleManualPickSpark(secondId); // picks [secondId, firstId]
  orch.toggleManualPickSpark(firstId); // keeps [secondId]
  assert.deepEqual(orch.state.micro.nextD0PickIds, [secondId]);
  orch.deleteBoardItem("sparks", secondId); // deletes last remaining pick on Turn 0
  assert.equal(orch.state.micro.nextD0Action, "keep_blank", "Deleting last Turn-0 pick must keep blank instead of auto-resurrecting defaults");
  assert.deepEqual(compileAdvisoryCompass(orch.state).selectedSparkIds, []);

  // 3) Degraded runMicroSync: same-floor manual retry on Turn 0 preserves manual keep_blank,
  //    while advancing to a NEW assistant floor unlocks keep_blank back to auto!
  orch.state.micro.lastSyncedFloor = 2;
  await orch.runMicroSync(true); // same floor F2 fails
  assert.equal(orch.state.micro.nextD0Action, "keep_blank", "Same-floor failed re-sync on Turn 0 must not bounce back default picks");

  chatLog.push(
    { is_user: true, mes: "继续前行" },
    { is_user: false, mes: "雨势渐歇，二人走出湖亭。" }
  );
  await orch.runMicroSync(false); // new floor F4 fails -> must unlock keep_blank to auto!
  assert.equal(orch.state.micro.nextD0Action, "auto", "New-floor degraded micro-sync must clear keep_blank so engine never locks in permanent silence");
  assert.equal(orch.state.micro.turnsSinceBrain, 1);
});

test("67. V5.2.2 Cancellation & Race Guards: manual Stop aborts in-flight Brain/Sync, swipe/regenerate auto-aborts HTTP signals, sync discards post-flight swipe changes, and shownCount is per-floor idempotent", async () => {
  // 1) Manual abortActiveTask() aborts in-flight Brain fetch immediately via AbortSignal and unlocks next run
  let brainAbortedCount = 0;
  let brainCallIndex = 0;
  let releasePendingBrain: (() => void) | null = null;
  const chatLog: Array<{ is_user: boolean; mes: string; swipe_id?: number }> = [
    { is_user: false, mes: "开场白" },
    { is_user: true, mes: "踏入湖亭" },
    { is_user: false, mes: "细雨打檐，茶香微散。", swipe_id: 0 },
  ];
  const eventHandlers = new Map<string, (...args: any[]) => any>();

  const orch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v522_abort_67",
      name1: "玩家",
      name2: "沈知微",
      chat: chatLog,
      chatMetadata: {},
    }),
    eventOn: (ev, fn) => {
      eventHandlers.set(ev, fn);
    },
    fetchImpl: ((_url: unknown, init?: RequestInit) => {
      brainCallIndex += 1;
      const sig = init?.signal;
      if (brainCallIndex === 1) {
        return new Promise<Response>((resolve, reject) => {
          sig?.addEventListener("abort", () => {
            brainAbortedCount += 1;
            reject(new DOMException("Aborted", "AbortError"));
          });
          releasePendingBrain = () =>
            resolve(
              new Response(
                JSON.stringify({ choices: [{ message: { content: "unused" } }] }),
                { status: 200, headers: { "Content-Type": "application/json" } }
              )
            );
        });
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: [
                    "===【导演便签】===",
                    "卷名：镜湖夜雨",
                    "潮汐：蓄水铺垫",
                    "当前主调：雨夜初探。",
                    "===【后台底牌与后手】===",
                    "底牌内容。",
                    "===【当期台前风向与引子】===",
                    "场域气压：细雨微凉。",
                    "关系与分寸：试探初交。",
                    "1. 递茶试探｜适用时机：落座后｜角色当下态度：不动声色观察",
                  ].join("\n"),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );
    }) as typeof fetch,
  });
  orch.bindTavernEvents();
  orch.loadStateFromChat();
  orch.apiSettings.brain.provider = "openai";
  orch.apiSettings.brain.baseUrl = "https://mock.local/v1";
  orch.apiSettings.brain.apiKey = "sk-test";
  orch.apiSettings.brain.model = "brain-model";
  orch.apiSettings.brain.antiRefusalMode = "off";
  orch.apiSettings.sync.provider = "openai";
  orch.apiSettings.sync.baseUrl = "https://mock.local/v1";
  orch.apiSettings.sync.apiKey = "sk-test";
  orch.apiSettings.sync.model = "sync-model";
  orch.apiSettings.sync.antiRefusalMode = "off";

  const p1 = orch.runBrain("brain_init", true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(orch.busyKind, "brain");
  const didAbort = orch.abortActiveTask();
  assert.equal(didAbort, true, "abortActiveTask must report active task aborted");
  const ok1 = await p1;
  assert.equal(ok1, false);
  assert.equal(brainAbortedCount, 1, "In-flight Brain fetch must receive abort signal immediately");
  assert.equal(orch.busyKind, "");
  assert.equal(orch.state.debugLogs.length, 0, "Intentional manual abort must NOT record a fake API failure debug log");
  assert.ok(orch.statusBanner.includes("已手动中止"));
  void releasePendingBrain;

  // Immediate subsequent Brain run must succeed without lock contention
  const ok2 = await orch.runBrain("brain_init", true);
  assert.equal(ok2, true, "New Brain run must succeed immediately after aborting prior run");

  // 2) GENERATION_STARTED("regenerate") auto-aborts in-flight Sync fetch and frees signature for re-sync
  let syncAborted = false;
  const syncOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v522_sync_race_67",
      name1: "玩家",
      name2: "沈知微",
      chat: chatLog,
      chatMetadata: {},
    }),
    eventOn: (ev, fn) => {
      eventHandlers.set(ev, fn);
    },
    fetchImpl: ((_url: unknown, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          syncAborted = true;
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    }) as typeof fetch,
  });
  syncOrch.bindTavernEvents();
  syncOrch.loadStateFromChat();
  const syncBindingKey = syncOrch.state.chatBindingKey;
  syncOrch.state = JSON.parse(JSON.stringify(orch.state));
  syncOrch.state.chatBindingKey = syncBindingKey;
  syncOrch.apiSettings.sync = { ...orch.apiSettings.sync };
  syncOrch.state.micro.lastSyncedFloor = 1;
  syncOrch.lastShownSparkIds = [syncOrch.state.macro.sparks[0].id];

  const sp = syncOrch.runMicroSync(false);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(syncOrch.busyKind, "sync");
  await eventHandlers.get("generation_started")?.("regenerate", {}, false);
  const sOk = await sp;
  assert.equal(sOk, false);
  assert.equal(syncAborted, true, "GENERATION_STARTED(regenerate) must immediately abort in-flight Sync fetch");
  assert.equal(syncOrch.state.micro.lastSyncedFloor, 1, "Aborted sync must NOT advance lastSyncedFloor or trigger degraded fallback");
  assert.equal(syncOrch.state.micro.turnsSinceBrain, 0, "Aborted sync must NOT increment turnsSinceBrain");

  // 3) Aborted runMicroSync stages shownIds without mutating state; incrementShownSparks remains idempotent on the same floor
  const spId = syncOrch.state.macro.sparks[0].id;
  assert.equal(syncOrch.state.macro.sparks[0].shownCount, 0, "Aborted sync must NOT prematurely increment shownCount");
  const firstInc = incrementShownSparks(syncOrch.state, [spId], 2);
  assert.equal(firstInc.macro.sparks[0].shownCount, 1);
  const reInc = incrementShownSparks(firstInc, [spId], 2);
  assert.equal(reInc.macro.sparks[0].shownCount, 1, "Repeating incrementShownSparks on the same floor must not double-count");
  const nextFloorInc = incrementShownSparks(reInc, [spId], 4);
  assert.equal(nextFloorInc.macro.sparks[0].shownCount, 2, "Advancing to a new floor must still increment shownCount");

  // 4) Even if a custom fetchImpl ignores AbortSignal, runMicroSync discards stale output when swipe changed mid-flight
  let finishSlowSync: (() => void) | null = null;
  const raceChat = [
    { is_user: false, mes: "开场白" },
    { is_user: true, mes: "问询" },
    { is_user: false, mes: "旧分支正文：她冷声拒绝。", swipe_id: 0 },
  ];
  const raceOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v522_sync_post_guard_67",
      name1: "玩家",
      name2: "沈知微",
      chat: raceChat,
      chatMetadata: {},
    }),
    fetchImpl: (() => {
      return new Promise<Response>((resolve) => {
        finishSlowSync = () =>
          resolve(
            new Response(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        fact_line: "旧分支事实不应落盘",
                        consumed_spark_ids: [orch.state.macro.sparks[0].id],
                        expired_spark_ids: [],
                        improv_seed: "",
                        intensity: "friction",
                        scene_shifted: false,
                        next_stage_mode: "play_picks",
                        d0_pick_ids: [],
                        brief_for_brain: "",
                      }),
                    },
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
      });
    }) as typeof fetch,
  });
  raceOrch.loadStateFromChat();
  const raceBindingKey = raceOrch.state.chatBindingKey;
  raceOrch.state = JSON.parse(JSON.stringify(orch.state));
  raceOrch.state.chatBindingKey = raceBindingKey;
  raceOrch.apiSettings.sync = { ...orch.apiSettings.sync };
  raceOrch.state.micro.lastSyncedFloor = 1;

  const slowPromise = raceOrch.runMicroSync(false);
  await new Promise((r) => setTimeout(r, 15));
  // User swipes F2 to a different branch while slow sync is still in flight
  raceChat[2] = { is_user: false, mes: "新分支正文：她微笑递过信封。", swipe_id: 1 };
  (finishSlowSync as (() => void) | null)?.();
  const raceOk = await slowPromise;
  assert.equal(raceOk, false, "runMicroSync must discard stale output when base floor swipe changed mid-flight");
  assert.equal(raceOrch.state.micro.lastSyncedFloor, 1, "Discarded sync must not advance lastSyncedFloor");
  assert.ok(!raceOrch.state.micro.recentFacts.some((f) => f.fact.includes("旧分支事实")));
  assert.ok(raceOrch.statusBanner.includes("自动丢弃旧分支结果"));
});

test("68. V5.2.2 Prompt Craft Upgrades: world-autonomy Step 1, anti-duplication focus-vs-parallel Step 3, and cognitive-gap/misjudgment tracking preserve all 5 core engines", () => {
  const ctx = harvestContext({
    chatId: "v522_prompt_68",
    charName: "沈知微",
    userName: "玩家",
    chat: [
      { is_user: false, mes: "开场白" },
      { is_user: true, mes: "试探" },
      { is_user: false, mes: "她垂眸未语。" },
    ],
  });
  const st = createDefaultState("v522_prompt_68::0");
  const stMid = createDefaultState("v522_prompt_68_mid::0");
  stMid.macro.backstageVault = "①【叙事基因与动态契约】：慢热古风。";
  const initP = buildBrainInitPrompt(ctx, st);
  const tickP = buildBrainTickPrompt(ctx, stMid);

  for (const [label, sys] of [
    ["Init", initP.systemPrompt],
    ["Tick", tickP.systemPrompt],
  ] as const) {
    // Structural protocol contract (independent of mutable prose wording)
    assert.ok(sys.includes("===【导演便签】==="), `${label}: must include director note delimiter`);
    assert.ok(sys.includes("===【后台底牌与后手】==="), `${label}: must include backstage vault delimiter`);
    assert.ok(sys.includes("===【当期台前风向与引子】==="), `${label}: must include onstage sparks delimiter`);
    assert.ok(sys.includes("场域气压：") && sys.includes("关系与分寸："), `${label}: must include @D0 anchor slots`);
    assert.ok(sys.includes("｜适用时机：") && sys.includes("｜角色当下态度："), `${label}: must include inline spark parser delimiters`);
    assert.ok(!/吃书|降智|狗血误会/.test(sys), `${label}: must not re-introduce community slang`);
  }
  assert.ok(tickP.systemPrompt.includes("永久锚点："), "Tick must include permanent anchor field");
  assert.equal(initP.systemPrompt.includes("永久锚点："), false, "Init prompt must NOT render 永久锚点： line");
});

test("69. V5.2.2 Deep Abort & Concurrency Audit: rejectAndReplan timeline guard, fetchModelsFor controller isolation, pre-harvest re-entrancy/abort, and ST-backend abort propagation", async () => {
  // 1) rejectAndReplan: if user deletes floor while replan runBrain is in flight, rolled-back macro is NOT overwritten;
  //    if user manually aborts at the same floor without changing timeline, fallbackMacro IS restored cleanly.
  const evs = new Map<string, (...args: any[]) => any>();
  const chatMeta: Record<string, unknown> = {};
  const chatLog: Array<{ is_user: boolean; mes: string; swipe_id?: number }> = [
    { is_user: false, mes: "开场白" },
    { is_user: true, mes: "入湖亭" },
    { is_user: false, mes: "F2 正文。", swipe_id: 0 },
    { is_user: true, mes: "问讯" },
    { is_user: false, mes: "F4 新楼层正文。", swipe_id: 0 },
  ];
  const orch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v522_audit_69",
      name1: "玩家",
      name2: "沈知微",
      chat: chatLog,
      chatMetadata: chatMeta,
    }),
    eventOn: (ev, fn) => {
      evs.set(ev, fn);
    },
    fetchImpl: ((_url: unknown, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    }) as typeof fetch,
  });
  orch.bindTavernEvents();
  orch.loadStateFromChat();
  orch.apiSettings.brain.provider = "openai";
  orch.apiSettings.brain.baseUrl = "https://mock.local/v1";
  orch.apiSettings.brain.apiKey = "sk-test";
  orch.apiSettings.brain.model = "brain-model";
  orch.apiSettings.brain.antiRefusalMode = "off";

  // Seed F2 checkpoint vs F4 current macro
  orch.state = mergeBrainPayload(
    orch.state,
    parseBrainProseOutput(
      [
        "===【导演便签】===",
        "卷名：镜湖夜雨",
        "当前主调：F2 旧主调（应保留在回滚点）。",
        "===【后台底牌与后手】===",
        "F2 底牌。",
        "===【当期台前风向与引子】===",
        "场域气压：F2 气压。",
        "1. F2 切口｜适用时机：对坐",
      ].join("\n")
    )!,
    2,
    true
  ).state;
  orch.state = saveFloorCheckpoint(orch.state, 2, 0);

  orch.state = mergeBrainPayload(
    orch.state,
    parseBrainProseOutput(
      [
        "===【导演便签】===",
        "卷名：镜湖夜雨",
        "当前主调：F4 新主调（即将被打回并删楼）。",
        "===【后台底牌与后手】===",
        "F4 底牌。",
        "===【当期台前风向与引子】===",
        "场域气压：F4 气压。",
        "1. F4 切口｜适用时机：追问",
      ].join("\n")
    )!,
    4,
    false
  ).state;
  orch.state = saveFloorCheckpoint(orch.state, 4, 0);

  // Case 1a: Manual abort on same floor F4 restores fallbackMacro cleanly
  const manualAbortReplan = orch.rejectAndReplan("先换方向");
  await new Promise((r) => setTimeout(r, 15));
  orch.abortActiveTask();
  await manualAbortReplan;
  assert.equal(orch.state.macro.directorPitch, "F4 新主调（即将被打回并删楼）。", "Same-floor manual abort must restore fallbackMacro");

  // Case 1b: Delete F3/F4 while rejectAndReplan is in flight -> F2 checkpoint must NOT be clobbered by F4 fallbackMacro
  const delReplan = orch.rejectAndReplan("再打回");
  await new Promise((r) => setTimeout(r, 15));
  chatLog.splice(3, 2); // delete F3 and F4 back to F2
  await evs.get("message_deleted")?.();
  const delOk = await delReplan;
  assert.equal(delOk, false);
  assert.equal(orch.state.macro.directorPitch, "F2 旧主调（应保留在回滚点）。", "Rolled-back F2 macro must NOT be overwritten by deleted F4 fallbackMacro");
  assert.equal(orch.state.macro.lastBrainFloor, 2);

  // 2) fetchModelsFor uses "test" controller: doesn't clear concurrent "brain" busyKind AND obeys abortActiveTask()
  let modelsAborted = false;
  const dualOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v522_dual_69",
      name1: "玩家",
      name2: "沈知微",
      chat: chatLog,
      chatMetadata: {},
    }),
    fetchImpl: ((url: unknown, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/models")) {
        if (modelsAborted === false && u.includes("fast_models=1")) {
          return Promise.resolve(
            new Response(JSON.stringify({ data: [{ id: "m-1" }] }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            })
          );
        }
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            modelsAborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });
    }) as typeof fetch,
  });
  dualOrch.loadStateFromChat();
  dualOrch.apiSettings.brain.provider = "openai";
  dualOrch.apiSettings.brain.baseUrl = "https://mock.local/v1";
  dualOrch.apiSettings.brain.apiKey = "sk-test";
  dualOrch.apiSettings.brain.model = "brain-model";
  dualOrch.apiSettings.brain.antiRefusalMode = "off";
  dualOrch.apiSettings.sync.provider = "openai";
  dualOrch.apiSettings.sync.baseUrl = "https://mock.local/v1?fast_models=1";
  dualOrch.apiSettings.sync.apiKey = "sk-test";
  dualOrch.apiSettings.sync.model = "sync-model";

  const bp = dualOrch.runBrain("brain_init", true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(dualOrch.busyKind, "brain");
  await dualOrch.fetchModelsFor("sync");
  assert.equal(dualOrch.busyKind, "brain", "Completing fetchModelsFor must NOT wipe concurrent brain busyKind");
  dualOrch.abortActiveTask();
  await bp;
  assert.equal(dualOrch.busyKind, "");

  // Aborting standalone fetchModelsFor cancels HTTP signal immediately
  dualOrch.apiSettings.brain.baseUrl = "https://mock.local/v1";
  const fp = dualOrch.fetchModelsFor("brain");
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(dualOrch.busyKind, "test");
  dualOrch.abortActiveTask();
  await fp;
  assert.equal(modelsAborted, true, "abortActiveTask must abort in-flight fetchAvailableModels signal");
  assert.equal(dualOrch.busyKind, "");

  // 3) Pre-harvest controller lock & abort: concurrent runBrain calls + abort during async worldbook read
  let wbStarted = false;
  let releaseWb: (() => void) | null = null;
  let llmFetchesDuringHarvest = 0;
  const harvestOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v522_harvest_guard_69",
      name1: "玩家",
      name2: "沈知微",
      chat: chatLog,
      chatMetadata: {},
    }),
    getCharWorldbookNames: () => ({ primary: "slow_wb", additional: [] }),
    getWorldbook: () =>
      new Promise((resolve) => {
        wbStarted = true;
        releaseWb = () => resolve([]);
      }),
    fetchImpl: (async () => {
      llmFetchesDuringHarvest += 1;
      return new Response(JSON.stringify({ choices: [{ message: { content: "x" } }] }), { status: 200 });
    }) as typeof fetch,
  });
  harvestOrch.loadStateFromChat();
  harvestOrch.apiSettings.brain.provider = "openai";
  harvestOrch.apiSettings.brain.baseUrl = "https://mock.local/v1";
  harvestOrch.apiSettings.brain.apiKey = "sk-test";
  harvestOrch.apiSettings.brain.model = "brain-model";

  const firstRun = harvestOrch.runBrain("brain_init", true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(wbStarted, true);
  assert.equal(harvestOrch.busyKind, "brain", "busyKind must already be active during async harvest");
  // Second concurrent runBrain during harvest must be rejected by re-entrancy guard
  const dupRunOk = await harvestOrch.runBrain("brain_init", true);
  assert.equal(dupRunOk, false, "Duplicate runBrain during async harvest must be skipped");
  // Abort while still awaiting getWorldbook -> must cancel BEFORE any LLM fetch runs!
  harvestOrch.abortActiveTask();
  (releaseWb as (() => void) | null)?.();
  const firstOk = await firstRun;
  assert.equal(firstOk, false);
  assert.equal(llmFetchesDuringHarvest, 0, "Aborting during async harvest must prevent dispatching any LLM HTTP request");
  assert.equal(harvestOrch.busyKind, "");

  // 4) ST backend fallback (CORS -> /api/backends/chat-completions/generate) rethrows on abort without extra smartFetchWithProxy call
  let fetchCallsOnLockedSt = 0;
  const abortCtrl = new AbortController();
  const stRes = await callLlmApi({
    profile: {
      provider: "openai",
      baseUrl: "https://blocked-cors.test/v1",
      apiKey: "sk-test",
      model: "m",
      temperature: 0.7,
      maxTokens: 1024,
      proxyMode: "auto",
      antiRefusalMode: "off",
      customHeaders: "",
    },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: false,
    signal: abortCtrl.signal,
    forceHostOrigin: true,
    fetchImpl: ((url: unknown, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/api/backends/chat-completions/generate")) {
        fetchCallsOnLockedSt += 1;
        return new Promise<Response>((_resolve, reject) => {
          setTimeout(() => abortCtrl.abort(), 5);
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      if (u.startsWith("https://blocked-cors.test")) {
        return Promise.reject(new TypeError("Failed to fetch"));
      }
      if (u.includes("/proxy/")) {
        return Promise.resolve(new Response("Not found", { status: 404 }));
      }
      fetchCallsOnLockedSt += 1;
      return Promise.reject(new Error("Should not fall through after AbortError"));
    }) as typeof fetch,
  });
  assert.equal(stRes.aborted, true, "Aborting inside ST backend fallback must return aborted result directly");
  assert.equal(fetchCallsOnLockedSt, 1, "Aborted ST backend fetch must NOT fall through to an extra proxy fetch");

  // 5) Early-return emit ordering: bypass in runBrain and circuit-breaker in runMicroSync must emit AFTER busyKind resets to ""
  const bypassOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v522_early_emit_69",
      name1: "玩家",
      name2: "Assistant",
      chat: [
        { is_user: true, mes: "测试一下今天天气怎么样" },
        { is_user: false, mes: "今天天气不错。" },
      ],
      chatMetadata: {},
    }),
  });
  bypassOrch.loadStateFromChat();
  const seenBrainBusy: string[] = [];
  bypassOrch.subscribe(() => seenBrainBusy.push(bypassOrch.busyKind));
  const bypassOk = await bypassOrch.runBrain("brain_init", false);
  assert.equal(bypassOk, false);
  assert.equal(seenBrainBusy[seenBrainBusy.length - 1], "", "Final UI emit after runBrain bypass early-return must observe busyKind === ''");

  const cbMeta: Record<string, unknown> = {};
  const cbOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v522_cb_emit_69",
      name1: "玩家",
      name2: "沈知微",
      chat: [
        { is_user: false, mes: "开场白" },
        { is_user: true, mes: "继续" },
        { is_user: false, mes: "雨打湖面，舟影渐远。", swipe_id: 0 },
      ],
      chatMetadata: cbMeta,
    }),
  });
  cbOrch.loadStateFromChat();
  cbOrch.state = mergeBrainPayload(
    cbOrch.state,
    parseBrainProseOutput("===【导演便签】===\n卷名：镜湖夜雨\n===【后台底牌与后手】===\n底牌。\n===【当期台前风向与引子】===\n1. 切口｜适用时机：对坐")!,
    1,
    true
  ).state;
  cbOrch.apiSettings.maxCallsPerMinute = 1;
  cbOrch.state.usage.recentCallTimestamps = [Date.now()];
  const seenSyncBusy: string[] = [];
  cbOrch.subscribe(() => seenSyncBusy.push(cbOrch.busyKind));
  const cbSyncOk = await cbOrch.runMicroSync(false);
  assert.equal(cbSyncOk, false);
  assert.equal(seenSyncBusy[seenSyncBusy.length - 1], "", "Final UI emit after runMicroSync circuit-breaker early-return must observe busyKind === ''");

  // 6) rejectAndReplan forward-chat recovery: advancing to F6 while F4 replan fails/aborts must still restore F4 fallbackMacro
  const fwdMeta: Record<string, unknown> = {};
  const fwdChat: Array<{ is_user: boolean; mes: string; swipe_id?: number }> = [
    { is_user: false, mes: "开场白" },
    { is_user: true, mes: "问讯" },
    { is_user: false, mes: "F2 正文。", swipe_id: 0 },
  ];
  const fwdOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v522_fwd_replan_69",
      name1: "玩家",
      name2: "沈知微",
      chat: fwdChat,
      chatMetadata: fwdMeta,
    }),
    fetchImpl: ((_u: unknown, init?: RequestInit) =>
      new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener("abort", () => rej(new DOMException("Aborted", "AbortError")));
      })) as typeof fetch,
  });
  fwdOrch.loadStateFromChat();
  fwdOrch.apiSettings.brain = { ...orch.apiSettings.brain };
  fwdOrch.state = mergeBrainPayload(
    fwdOrch.state,
    parseBrainProseOutput("===【导演便签】===\n卷名：镜湖夜雨\n当前主调：F2 完整棋盘。\n===【后台底牌与后手】===\nF2 底牌。\n===【当期台前风向与引子】===\n1. F2 切口｜适用时机：对坐")!,
    2,
    true
  ).state;
  const fwdReplan = fwdOrch.rejectAndReplan("换个味道");
  await new Promise((r) => setTimeout(r, 15));
  // User chats forward to F4 while replan is still running, then stops/fails
  fwdChat.push({ is_user: true, mes: "继续聊" }, { is_user: false, mes: "F4 续聊正文。", swipe_id: 0 });
  fwdOrch.abortActiveTask();
  await fwdReplan;
  assert.equal(fwdOrch.state.macro.directorPitch, "F2 完整棋盘。", "Forward chat during failed/aborted rejectAndReplan must still restore fallbackMacro instead of wiping the board");
});

test("70. V5.2.2 Magic Wand Entry & Writers' Room Draft Preservation: #extensionsMenu switch, wand-only dockMode, tab/panel/chat/reload draft persistence, and IME guard", async () => {
  // Minimal DOM harness supporting NdeV5PanelUI rendering, querySelector, classList, events, activeElement, and localStorage
  class FakeClassList {
    private set = new Set<string>();
    constructor(init = "") {
      this.setFromString(init);
    }
    setFromString(str: string): void {
      this.set.clear();
      for (const t of str.split(/\s+/)) if (t) this.set.add(t);
    }
    toString(): string {
      return Array.from(this.set).join(" ");
    }
    add(...cls: string[]): void {
      cls.forEach((c) => c && this.set.add(c));
    }
    remove(...cls: string[]): void {
      cls.forEach((c) => this.set.delete(c));
    }
    contains(c: string): boolean {
      return this.set.has(c);
    }
    toggle(c: string, force?: boolean): boolean {
      const next = force !== undefined ? force : !this.set.has(c);
      if (next) this.set.add(c);
      else this.set.delete(c);
      return next;
    }
  }

  class FakeElement {
    public tagName: string;
    public id = "";
    public classList = new FakeClassList();
    public style: Record<string, string> = {};
    public dataset: Record<string, string> = {};
    public attrs = new Map<string, string>();
    public children: FakeElement[] = [];
    public parentElement: FakeElement | null = null;
    public textContent = "";
    public value = "";
    public selectionStart = 0;
    public selectionEnd = 0;
    public scrollTop = 0;
    public scrollHeight = 100;
    public title = "";
    private _innerHTML = "";
    private listeners = new Map<string, Array<(ev: any) => void>>();
    public ownerDoc: FakeDocument;

    constructor(tag: string, doc: FakeDocument) {
      this.tagName = tag.toUpperCase();
      this.ownerDoc = doc;
    }
    get className(): string {
      return this.classList.toString();
    }
    set className(v: string) {
      this.classList.setFromString(v);
    }
    get innerHTML(): string {
      return this._innerHTML;
    }
    set innerHTML(html: string) {
      this._innerHTML = html;
      this.children = [];
      // Synthesize lightweight child elements for key NDE UI selectors used in tests
      if (html.includes('class="nde5-wand-switch"')) {
        const busySpan = new FakeElement("span", this.ownerDoc);
        busySpan.setAttribute("data-slot", "wand-busy");
        busySpan.className = "nde5-wand-busy";
        const swBtn = new FakeElement("button", this.ownerDoc);
        swBtn.className = "nde5-wand-switch";
        swBtn.setAttribute("data-act", "wand-toggle");
        swBtn.setAttribute("aria-checked", "true");
        this.appendChild(busySpan);
        this.appendChild(swBtn);
      }
      if (html.includes('id="nde5-wr-input"')) {
        const ta = new FakeElement("textarea", this.ownerDoc);
        ta.id = "nde5-wr-input";
        ta.className = "nde5-room-input";
        this.appendChild(ta);
      }
      const tabRe = /data-tab="([^"]+)"/g;
      let m: RegExpExecArray | null;
      const seenTabs = new Set<string>();
      while ((m = tabRe.exec(html))) {
        if (seenTabs.has(m[1])) continue;
        seenTabs.add(m[1]);
        const b = new FakeElement("button", this.ownerDoc);
        b.setAttribute("data-tab", m[1]);
        this.appendChild(b);
      }
      const dockRe = /data-pick-dock="([^"]+)"/g;
      while ((m = dockRe.exec(html))) {
        const b = new FakeElement("button", this.ownerDoc);
        b.setAttribute("data-pick-dock", m[1]);
        this.appendChild(b);
      }
      const actRe = /data-act="([^"]+)"/g;
      const seenActs = new Set<string>();
      while ((m = actRe.exec(html))) {
        if (seenActs.has(m[1])) continue;
        seenActs.add(m[1]);
        const b = new FakeElement("button", this.ownerDoc);
        b.setAttribute("data-act", m[1]);
        this.appendChild(b);
      }
    }
    appendChild(child: FakeElement): FakeElement {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    remove(): void {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
    setAttribute(k: string, v: string): void {
      this.attrs.set(k, v);
      if (k === "id") this.id = v;
      if (k === "class") this.className = v;
    }
    getAttribute(k: string): string | null {
      if (k === "id") return this.id || null;
      if (k === "class") return this.className || null;
      return this.attrs.has(k) ? this.attrs.get(k)! : null;
    }
    addEventListener(type: string, fn: (ev: any) => void): void {
      const arr = this.listeners.get(type) || [];
      arr.push(fn);
      this.listeners.set(type, arr);
    }
    dispatchEvent(ev: { type: string; target?: FakeElement; key?: string; shiftKey?: boolean; isComposing?: boolean; _stopped?: boolean; preventDefault?: () => void; stopPropagation?: () => void }): void {
      const eventObj = {
        ...ev,
        target: ev.target || this,
        _stopped: false,
        preventDefault() {
          /* noop */
        },
        stopPropagation() {
          this._stopped = true;
        },
      };
      let cur: FakeElement | null = this;
      while (cur) {
        const list = cur.listeners.get(ev.type) || [];
        for (const fn of list) fn(eventObj);
        if (eventObj._stopped) break;
        cur = cur.parentElement;
      }
    }
    click(): void {
      this.dispatchEvent({ type: "click", target: this });
    }
    focus(): void {
      this.ownerDoc.activeElement = this;
    }
    setSelectionRange(start: number, end: number): void {
      this.selectionStart = start;
      this.selectionEnd = end;
    }
    getBoundingClientRect() {
      return { left: 10, top: 10, width: 48, height: 48, right: 58, bottom: 58 };
    }
    compareDocumentPosition(): number {
      return 0;
    }
    matches(sel: string): boolean {
      for (const part of sel.split(",").map((s) => s.trim())) {
        if (!part) continue;
        if (part.startsWith("#") && this.id === part.slice(1)) return true;
        if (part.startsWith(".") && this.classList.contains(part.slice(1))) return true;
        const attrM = part.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (attrM) {
          const val = this.getAttribute(attrM[1]);
          if (attrM[2] === undefined ? val !== null : val === attrM[2]) return true;
        }
        if (part.toUpperCase() === this.tagName) return true;
      }
      return false;
    }
    closest(sel: string): FakeElement | null {
      let cur: FakeElement | null = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel: string): FakeElement[] {
      const out: FakeElement[] = [];
      const walk = (node: FakeElement) => {
        for (const ch of node.children) {
          if (ch.matches(sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel: string): FakeElement | null {
      return this.querySelectorAll(sel)[0] || null;
    }
  }

  const storageMap = new Map<string, string>();
  const fakeStorage = {
    getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
    setItem: (k: string, v: string) => {
      storageMap.set(k, String(v));
    },
    removeItem: (k: string) => {
      storageMap.delete(k);
    },
  };

  class FakeDocument {
    public head: FakeElement;
    public body: FakeElement;
    public documentElement: FakeElement;
    public activeElement: FakeElement | null = null;
    public defaultView: Record<string, any>;
    constructor() {
      this.documentElement = new FakeElement("html", this);
      this.head = new FakeElement("head", this);
      this.body = new FakeElement("body", this);
      this.documentElement.appendChild(this.head);
      this.documentElement.appendChild(this.body);
      this.defaultView = {
        innerWidth: 1280,
        innerHeight: 800,
        localStorage: fakeStorage,
        addEventListener: () => {},
        removeEventListener: () => {},
        requestAnimationFrame: (cb: () => void) => {
          cb();
          return 1;
        },
        cancelAnimationFrame: () => {},
      };
    }
    createElement(tag: string): FakeElement {
      return new FakeElement(tag, this);
    }
    getElementById(id: string): FakeElement | null {
      return this.documentElement.querySelector(`#${id}`);
    }
    querySelector(sel: string): FakeElement | null {
      return this.documentElement.querySelector(sel);
    }
    querySelectorAll(sel: string): FakeElement[] {
      return this.documentElement.querySelectorAll(sel);
    }
  }

  const doc = new FakeDocument();
  const extMenu = doc.createElement("div");
  extMenu.id = "extensionsMenu";
  extMenu.style.display = "flex";
  doc.body.appendChild(extMenu);

  const qrBar = doc.createElement("div");
  qrBar.id = "qr--bar";
  const nativeQrBtn = doc.createElement("div");
  nativeQrBtn.className = "qr--button";
  nativeQrBtn.textContent = "NDE";
  qrBar.appendChild(nativeQrBtn);
  doc.body.appendChild(qrBar);

  let activeChatId = "chat_wand_A";
  const chatMetas: Record<string, Record<string, unknown>> = {
    chat_wand_A: {},
    chat_wand_B: {},
  };
  let uninjectedCount = 0;

  const orch = new NdeV5Orchestrator({
    topWindow: doc.defaultView as unknown as Window,
    getSTContext: () => ({
      chatId: activeChatId,
      name1: "玩家",
      name2: "沈知微",
      chat: [
        { is_user: false, mes: "开场白" },
        { is_user: true, mes: "开始" },
        { is_user: false, mes: "镜湖起雾。", swipe_id: 0 },
      ],
      chatMetadata: chatMetas[activeChatId],
    }),
    uninjectPrompts: () => {
      uninjectedCount += 1;
    },
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "收到，下轮可以把湖心亭伏笔再压低半格。" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )) as typeof fetch,
  });
  orch.loadStateFromChat();
  orch.apiSettings.brain = {
    provider: "openai",
    baseUrl: "https://api.example.com/v1",
    apiKey: "sk-test",
    model: "gpt-test",
    customHeaders: "",
    temperature: 0.7,
    maxTokens: 1024,
  };

  const ui = new NdeV5PanelUI(orch, doc as unknown as Document);

  // 1) Persistent magic wand composite item mounted inside #extensionsMenu
  const wandItem = doc.getElementById("nde5-wand-item");
  assert.ok(wandItem, "#nde5-wand-item must mount inside #extensionsMenu");
  assert.equal(wandItem!.parentElement, extMenu);
  const wandSwitch = wandItem!.querySelector(".nde5-wand-switch")!;
  assert.ok(wandSwitch, "Magic wand item must contain independent toggle switch");
  assert.equal(wandSwitch.getAttribute("aria-checked"), "true");
  assert.equal(orch.uiConfig.panelOpen, false);

  // 2) Clicking switch toggles enabled WITHOUT opening panel or closing #extensionsMenu
  wandSwitch.click();
  assert.equal(orch.state.enabled, false, "Switch click must pause NDE for active chat");
  assert.equal(orch.uiConfig.panelOpen, false, "Switch click must NOT open panel");
  assert.equal(extMenu.style.display, "flex", "Switch click must NOT dismiss #extensionsMenu");
  assert.equal(wandSwitch.getAttribute("aria-checked"), "false");
  assert.ok(doc.getElementById("nde5-dock-btn")!.classList.contains("nde5-dock-paused"));
  assert.ok(uninjectedCount >= 1, "Pausing via wand switch must uninject @D0");
  wandSwitch.click();
  assert.equal(orch.state.enabled, true, "Second switch click must re-enable NDE");
  assert.equal(wandSwitch.getAttribute("aria-checked"), "true");

  // 3) Clicking main row opens panel and dismisses #extensionsMenu
  wandItem!.click();
  assert.equal(orch.uiConfig.panelOpen, true, "Clicking magic wand row must open NDE panel");
  assert.equal(extMenu.style.display, "none", "Opening panel from magic wand must hide #extensionsMenu");

  // 4) dockMode === 'wand' hides both floating dock button and duplicate QR button
  orch.saveUiConfig({ dockMode: "wand" });
  const dockBtn = doc.getElementById("nde5-dock-btn")!;
  assert.ok(dockBtn.classList.contains("nde5-dock-hidden"), "dockMode='wand' must hide floating dock button when #extensionsMenu exists");
  assert.equal(nativeQrBtn.style.display, "none", "dockMode='wand' must also hide duplicate native QR button");
  // Fallback safety: if #extensionsMenu is absent, floating dock button must become visible again so user isn't locked out
  extMenu.remove();
  ui.render();
  assert.ok(!dockBtn.classList.contains("nde5-dock-hidden"), "Missing #extensionsMenu must fall back to showing dock button");
  doc.body.appendChild(extMenu);
  ui.render();
  assert.ok(dockBtn.classList.contains("nde5-dock-hidden"), "Restored #extensionsMenu must hide dock button again in wand mode");

  // 5) Writers' Room draft preservation across tab switches, panel close/reopen, chat switches, reload, and IME
  orch.saveUiConfig({ activeTab: "writers", panelOpen: true });
  const panel = doc.getElementById("nde5-panel-root")!;
  let wrTa = panel.querySelector("#nde5-wr-input")!;
  assert.ok(wrTa, "Writers' Room textarea must exist");
  wrTa.value = "这段关于沈知微隐瞒密信的构思别清掉";
  wrTa.dispatchEvent({ type: "input" });

  // Switch tab to board and back to writers -> draft survives!
  panel.querySelector('[data-tab="board"]')!.click();
  assert.equal(orch.uiConfig.activeTab, "board");
  panel.querySelector('[data-tab="writers"]')!.click();
  wrTa = panel.querySelector("#nde5-wr-input")!;
  assert.equal(wrTa.value, "这段关于沈知微隐瞒密信的构思别清掉", "Draft must survive switching tabs away and back");

  // Close panel and reopen -> draft survives!
  panel.querySelector('[data-act="close-panel"]')!.click();
  assert.equal(orch.uiConfig.panelOpen, false);
  orch.saveUiConfig({ panelOpen: true });
  wrTa = panel.querySelector("#nde5-wr-input")!;
  assert.equal(wrTa.value, "这段关于沈知微隐瞒密信的构思别清掉", "Draft must survive closing and reopening panel");

  // Background re-render preserves focus & selection range, and defers DOM rebuild while IME composing
  wrTa.focus();
  wrTa.setSelectionRange(4, 9);
  orch.emit();
  wrTa = panel.querySelector("#nde5-wr-input")!;
  assert.equal(doc.activeElement, wrTa, "Background render must preserve focus on #nde5-wr-input");
  assert.equal(wrTa.selectionStart, 4);
  assert.equal(wrTa.selectionEnd, 9);

  wrTa.dispatchEvent({ type: "compositionstart" });
  const beforeComposeRef = wrTa;
  orch.statusBanner = "后台同步中";
  orch.emit();
  assert.equal(panel.querySelector("#nde5-wr-input"), beforeComposeRef, "Active IME composition must defer destructive panel innerHTML rebuild");
  beforeComposeRef.value = "这段关于沈知微隐瞒密信的构思别清掉+拼音完成";
  beforeComposeRef.dispatchEvent({ type: "compositionend" });
  wrTa = panel.querySelector("#nde5-wr-input")!;
  assert.equal(wrTa.value, "这段关于沈知微隐瞒密信的构思别清掉+拼音完成", "Compositionend must save finalized text and flush deferred render");

  // Switch to Chat B: Chat B gets its own empty draft; typing in Chat B does NOT overwrite Chat A
  activeChatId = "chat_wand_B";
  orch.loadStateFromChat();
  wrTa = panel.querySelector("#nde5-wr-input")!;
  assert.equal(wrTa.value, "", "Switching to Chat B must not leak Chat A's draft");
  wrTa.value = "聊天B的专属草稿";
  wrTa.dispatchEvent({ type: "input" });

  // Switch back to Chat A -> Chat A's draft is intact!
  activeChatId = "chat_wand_A";
  orch.loadStateFromChat();
  wrTa = panel.querySelector("#nde5-wr-input")!;
  assert.equal(wrTa.value, "这段关于沈知微隐瞒密信的构思别清掉+拼音完成", "Switching back to Chat A must restore Chat A's own draft");

  // Simulate full page reload (destroy old UI and construct fresh NdeV5PanelUI reading same localStorage)
  ui.destroy();
  assert.equal(doc.getElementById("nde5-wand-item"), null, "destroy() must remove #nde5-wand-item");
  const ui2 = new NdeV5PanelUI(orch, doc as unknown as Document);
  const panel2 = doc.getElementById("nde5-panel-root")!;
  wrTa = panel2.querySelector("#nde5-wr-input")!;
  assert.equal(wrTa.value, "这段关于沈知微隐瞒密信的构思别清掉+拼音完成", "Persisted localStorage draft must survive page reload");

  // Sending clears draft; retracting restores message into both textarea and persisted draft
  panel2.querySelector('[data-act="send-wr"]')!.click();
  await new Promise((r) => setTimeout(r, 20));
  wrTa = panel2.querySelector("#nde5-wr-input")!;
  assert.equal(wrTa.value, "", "Sending Writers' Room message must clear textarea");
  panel2.querySelector('[data-tab="play"]')!.click();
  panel2.querySelector('[data-tab="writers"]')!.click();
  assert.equal(panel2.querySelector("#nde5-wr-input")!.value, "", "Cleared draft must stay empty after tab switch");

  panel2.querySelector('[data-act="retract-wr"]')!.click();
  assert.equal(panel2.querySelector("#nde5-wr-input")!.value, "这段关于沈知微隐瞒密信的构思别清掉+拼音完成");
  panel2.querySelector('[data-tab="board"]')!.click();
  panel2.querySelector('[data-tab="writers"]')!.click();
  assert.equal(
    panel2.querySelector("#nde5-wr-input")!.value,
    "这段关于沈知微隐瞒密信的构思别清掉+拼音完成",
    "Retracted message must be persisted into draft storage so switching tabs does not lose it"
  );

  // reset-chat must clear both textarea and stored draft without resurrecting it during render
  panel2.querySelector('[data-act="toggle-menu"]')!.click();
  panel2.querySelector('[data-act="reset-chat"]')!.click(); // first click arms confirm
  panel2.querySelector('[data-act="reset-chat"]')!.click(); // second click executes reset
  assert.equal(panel2.querySelector("#nde5-wr-input")!.value, "", "reset-chat must clear Writers' Room draft without resurrecting it");
  ui2.destroy();
});

test("ChronoWeave (ex-MemoGraph v0.4+) Read-Only Local File Store Bridge: hash, detection, v2 manifest+shards, security guards, and legacy IDB fallback", async () => {
  const chatId = "default::shen.png::rainy_teahouse";
  const chatHash = computeChronoWeaveChatHash(chatId);
  assert.match(chatHash, /^[0-9a-f]{24}$/, "ChronoWeave chatHash must be 24 lowercase hex chars");
  assert.equal(
    computeChronoWeaveChatHash(chatId),
    chatHash,
    "ChronoWeave chatHash must be deterministic"
  );

  // 1) Detection works with ChronoWeave-only brand keys (interceptor / extensionSettings / chatMetadata)
  assert.equal(
    resolveMemoGraphChatId(
      {
        chatId: "rainy_teahouse",
        characters: [{ avatar: "shen.png" }],
        characterId: 0,
        extensionSettings: { chronoweave: { enabled: true } },
      },
      {}
    ),
    chatId,
    "resolveMemoGraphChatId must detect extensionSettings.chronoweave"
  );
  assert.equal(
    resolveMemoGraphChatId(
      {
        chatId: "rainy_teahouse",
        characters: [{ avatar: "shen.png" }],
        characterId: 0,
      },
      { chronoweaveGenerateInterceptor: () => {} }
    ),
    chatId,
    "resolveMemoGraphChatId must detect topWindow.chronoweaveGenerateInterceptor"
  );

  // 2) Full v2 manifest + metaFile + multi-bucket deltaChunks read (must NEVER fetch vectorChunks)
  const manifestPath = `/user/files/mg_${chatHash}_manifest.json`;
  const metaFile = `user/files/mg_${chatHash}_meta_r3_abc123.json`;
  const delta0File = `user/files/mg_${chatHash}_d0_r2_def456.json`;
  const delta1File = `user/files/mg_${chatHash}_d1_r3_ghi789.json`;
  const vectorFile = `user/files/mg_${chatHash}_v0_r3_vec000.bin`;

  const swipes = new Map<number, number>([
    [1, 0],
    [2, 0],
    [3, 0],
  ]);
  const chSig = computeMemoGraphSwipeSignature(swipes, 1, 3);

  const files = new Map<string, unknown>([
    [
      manifestPath,
      {
        version: 2,
        chatId,
        revision: 3,
        updatedAt: 1733900000000,
        metaFile,
        deltaChunks: {
          "0": delta0File,
          "1": delta1File,
          bad: "user/files/../../etc/passwd",
        },
        vectorChunks: {
          "0": vectorFile,
        },
      },
    ],
    [
      `/${metaFile}`,
      {
        version: 2,
        chatId,
        overrides: {
          entityAliases: {},
          entityPatches: {},
          eventPatches: {},
          edgePatches: {},
          deletedEntityIds: [],
          deletedEventIds: [],
          deletedEdgeIds: [],
        },
        chapters: [
          {
            id: "ch_1_3",
            chatId,
            floorStart: 1,
            floorEnd: 3,
            swipeSignature: chSig,
            summary: "雨夜茶庄初遇，陆尘察觉后院库房锁芯有新撬痕但暂未点破。",
            createdAt: 1733899000000,
          },
        ],
        recalls: [],
      },
    ],
    [
      `/${delta0File}`,
      {
        version: 2,
        chatId,
        bucket: 0,
        deltas: [
          {
            key: `${chatId}::2::0`,
            chatId,
            floorId: 2,
            swipeId: 0,
            status: "ok",
            extractedAt: 1733899100000,
            timeMark: { days: 1, slot: "夜", anchor: "暮春雨夜" },
            upsertEntities: [
              {
                id: "ent_shen",
                name: "沈清秋",
                kind: "character",
                aliases: ["沈掌柜"],
                summary: "青霜茶庄掌柜，表面温润守礼，实则暗查盐引旧账",
                firstFloor: 1,
                lastFloor: 2,
              },
            ],
            upsertEvents: [
              {
                id: "ev_salt",
                floorId: 2,
                swipeId: 0,
                modality: "FACT",
                actorIds: ["ent_shen"],
                targetIds: [],
                atom: "后院枯井下藏着半枚旧盐引朱砂印匣",
                salience: 0.9,
                openLoop: {
                  id: "ol_salt",
                  description: "枯井下的盐引印匣尚未启封",
                  triggerCondition: "城南旧账页被翻开或官府盘查茶庄时",
                  status: "open",
                },
              },
            ],
            upsertEdges: [
              {
                id: "ed_conceal",
                kind: "CONCEALS",
                fromId: "ent_shen",
                toId: "ev_salt",
                label: "隐瞒",
                detail: "对外只称库房夜里在翻炭火",
                validFromFloor: 2,
                sourceFloor: 2,
                sourceSwipeId: 0,
                weight: 0.9,
              },
            ],
          },
        ],
      },
    ],
    [
      `/${delta1File}`,
      {
        version: 2,
        chatId,
        bucket: 1,
        deltas: [
          {
            key: `${chatId}::4::0`,
            chatId,
            floorId: 4,
            swipeId: 0,
            status: "ok",
            extractedAt: 1733899500000,
            upsertEntities: [],
            upsertEvents: [
              {
                id: "ev_plan",
                floorId: 4,
                swipeId: 0,
                modality: "PLAN",
                actorIds: ["ent_shen"],
                targetIds: [],
                atom: "借今夜对账试探陆尘是否认得松烟墨印",
                salience: 0.85,
              },
            ],
            upsertEdges: [],
          },
        ],
      },
    ],
  ]);

  const requestedUrls: string[] = [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requestedUrls.push(url);
    assert.equal(init?.method, "GET", "ChronoWeave reader MUST use GET only (zero write side effects)");
    const barePath = url.split("?")[0];
    if (files.has(barePath)) {
      return {
        ok: true,
        status: 200,
        json: async () => files.get(barePath),
      } as unknown as Response;
    }
    return {
      ok: false,
      status: 404,
      json: async () => null,
    } as unknown as Response;
  }) as typeof fetch;

  const snap = await harvestExternalMemory({
    topWindow: { chronoweaveGenerateInterceptor: () => {} },
    stContext: {
      chatId: "rainy_teahouse",
      characters: [{ avatar: "shen.png" }],
      characterId: 0,
      chat: [
        { is_user: false, swipe_id: 0, mes: "开场" },
        { is_user: false, swipe_id: 0, mes: "F1" },
        { is_user: false, swipe_id: 0, mes: "F2" },
        { is_user: false, swipe_id: 0, mes: "F3" },
        { is_user: false, swipe_id: 0, mes: "F4" },
      ],
    },
    fetchImpl: mockFetch,
    indexedDB: null,
    beforeFloor: 4,
    recentScanText: "沈清秋 松烟墨 账本",
    enabled: true,
  });

  assert.deepEqual(snap.sources, ["ChronoWeave"]);
  assert.ok(snap.chronicleText.includes("雨夜茶庄初遇"), "ChronoWeave v2 chapter summary must populate chronicle");
  assert.ok(snap.ledgerText.includes("ChronoWeave"), "ChronoWeave v2 ledger must use ChronoWeave heading");
  assert.ok(snap.ledgerText.includes("枯井下的盐引印匣尚未启封"), "ChronoWeave v2 openLoop must appear in ledger");
  assert.ok(snap.ledgerText.includes("沈清秋 [隐瞒]"), "ChronoWeave v2 epistemic edge must appear in ledger");
  assert.ok(snap.ledgerText.includes("借今夜对账试探陆尘"), "Second bucket deltaChunk must be merged into ledger");
  assert.equal(
    requestedUrls.some((u) => u.includes(".bin") || u.includes("etc/passwd")),
    false,
    "ChronoWeave reader MUST skip binary vectorChunks and reject traversal paths"
  );

  // 3) Ownership mismatch in manifest MUST be rejected cleanly
  const badOwnerFetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      version: 2,
      chatId: "default::other.png::wrong_chat",
      revision: 1,
      updatedAt: 1,
      metaFile,
      deltaChunks: { "0": delta0File },
    }),
  })) as unknown as typeof fetch;
  assert.equal(
    await readChronoWeaveFromLocalFiles(chatId, badOwnerFetch),
    null,
    "Manifest with mismatched chatId MUST be rejected"
  );

  // 4) 404 on v2 manifest falls back cleanly to null (allowing legacy MemoGraph IndexedDB fallback)
  const notFoundFetch = (async () => ({ ok: false, status: 404, json: async () => null })) as unknown as typeof fetch;
  assert.equal(
    await readChronoWeaveFromLocalFiles(chatId, notFoundFetch),
    null,
    "404 manifest must return null so legacy MemoGraph IDB fallback can run"
  );
});

test("V5.2.2 Step-1 Foundation: shared Brain SSOT + Init reject routing, unadopted spark receipt, 12k vault cap, dormant scan filter, and keep_blank pressure mute", async () => {
  // 1) stripDormantVaultForWorldbookScan strips dormant/cold vault sections across all common LLM formats
  //    without letting list items (- 【...】, 1. 【...】, 【...】：正文) prematurely exit the dormant block
  const vaultWithDormant = [
    "①【当前主局底牌】青州盐引失窃案正查到沈府账房。",
    "⑤【休眠闲笔仓】",
    "- 【北漠古玉佩】休眠中，待后期赴北境再用",
    "1. 【废太子旧印】远期冷备，暂未出场",
    "【旧茶楼掌柜】：当年欠过主角半块银锭",
    "**【渡口残信】**：压在柜底未启封",
    "②【关系账本】沈知微暂未摊牌。",
  ].join("\n");
  const strippedVault = stripDormantVaultForWorldbookScan(vaultWithDormant);
  assert.ok(strippedVault.includes("青州盐引失窃案"));
  assert.ok(strippedVault.includes("沈知微暂未摊牌"));
  assert.equal(strippedVault.includes("北漠古玉佩"), false);
  assert.equal(strippedVault.includes("废太子旧印"), false);
  assert.equal(strippedVault.includes("旧茶楼掌柜"), false);
  assert.equal(strippedVault.includes("渡口残信"), false);

  // Additional header variants: bold after number, markdown heading without brackets, single-line numbered sections
  const boldVariant = "①【主轴】铁矿案\n④ **【休眠闲笔仓】**\n- 【南洋海图】远期伏线\n⑤ **【补充热账】**\n城南码头动静";
  const strippedBold = stripDormantVaultForWorldbookScan(boldVariant);
  assert.ok(strippedBold.includes("铁矿案") && strippedBold.includes("城南码头动静"));
  assert.equal(strippedBold.includes("南洋海图"), false);

  const mdVariant = "### 当前主局\n盐引查账\n### 休眠闲笔仓\n1. 【陈掌柜】旧人情\n- 【枯井玉簪】未启封\n### 关系账本\n沈知微未摊牌";
  const strippedMd = stripDormantVaultForWorldbookScan(mdVariant);
  assert.ok(strippedMd.includes("盐引查账") && strippedMd.includes("沈知微未摊牌"));
  assert.equal(strippedMd.includes("陈掌柜"), false);
  assert.equal(strippedMd.includes("枯井玉簪"), false);

  const singleLineNumbered = "1.【远景主轴】查盐引 4.【休眠闲笔仓】1. 【旧玉佩】陈年闲笔 5.【热账补充】城北米行";
  const strippedNum = stripDormantVaultForWorldbookScan(singleLineNumbered);
  assert.ok(strippedNum.includes("查盐引") && strippedNum.includes("城北米行"));
  assert.equal(strippedNum.includes("旧玉佩"), false);

  // Cooled-down trace-only play_picks must settle to keep_blank instead of falsely firing replan_now
  const stTraceEdge = mergeBrainPayload(
    createDefaultState("foundation_trace_edge::1"),
    {
      director_pitch: "日常",
      backstage_vault: "底牌",
      sparks: [{ onstage_spark: "正常剧情切口", trigger_hint: "对话时" }],
      ambient_trace: { focus: "旧案", motif: "茶罐底压着发黄盐引残角", carrier: "添水时" },
    },
    10,
    true
  ).state;
  stTraceEdge.micro.turnsSinceBrain = 2;
  stTraceEdge.micro.lastTraceLandedFloor = 10;
  const edgeTrace = stTraceEdge.macro.sparks.find((s) => s.sourceType === "trace")!;
  const rEdge = applySyncResult(
    stTraceEdge,
    {
      consumed_spark_ids: [],
      fact_line: "平缓喝茶",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [edgeTrace.id],
    },
    12,
    0
  ).state;
  const edgePlot = stTraceEdge.macro.sparks.find((s) => s.sourceType !== "trace")!;
  assert.equal(
    rEdge.micro.nextD0Action,
    "pick",
    "Trace-only play_picks filtered by cooldown must fall back directly to picking 1 eligible plot spark instead of silent 0-card auto or false replan_now"
  );
  assert.deepEqual(rEdge.micro.nextD0PickIds, [edgePlot.id]);
  assert.equal(rEdge.micro.lastPartnerWakeDecision, "no");

  const wbEntries = [
    { uid: 1, comment: "盐引案", key: ["盐引"], content: "青州盐引密档", enabled: true },
    { uid: 2, comment: "北漠古玉", key: ["北漠古玉佩"], content: "远期北境古玉背景", enabled: true },
  ];
  const mainWb = selectActiveWorldbookLore(
    wbEntries,
    "二人茶室闲谈",
    4000,
    100,
    2000,
    { backstageVaultText: vaultWithDormant }
  );
  assert.ok(mainWb.text.includes("盐引"), "Active vault section must still trigger Tier 2.5 recall");
  assert.equal(mainWb.text.includes("北漠古玉"), false, "Dormant vault section must NOT trigger Tier 2.5 recall");

  const wrWb = selectWritersRoomWorldbookFunnel(wbEntries, {
    currentQueryText: "聊聊接下来的节奏",
    recentScanText: "二人茶室闲谈",
    backstageVaultText: vaultWithDormant,
    maxFullChars: 4000,
  });
  const wrCombinedLore = `${wrWb.queryLoreText}\n${wrWb.storyLoreText}`;
  assert.ok(wrCombinedLore.includes("盐引"));
  assert.equal(wrCombinedLore.includes("北漠古玉"), false, "Writers' Room funnel must also strip dormant vault section");

  // 2) backstageVault safety cap set to 80,000 chars (never silently truncates long multi-thread vaults)
  const longVault = "底".repeat(25000);
  const stLong = mergeBrainPayload(
    createDefaultState("foundation_vault_80k::1"),
    {
      director_pitch: "大盘",
      arc_wave: { volumeTitle: "长篇卷" },
      backstage_vault: longVault,
      sparks: [{ onstage_spark: "切口一", trigger_hint: "时机一" }],
    },
    2,
    true
  ).state;
  assert.equal(stLong.macro.backstageVault.length, 25000, "backstageVault up to 80,000 chars must not be truncated");
  const overCapVault = "底".repeat(82000);
  const stOverCap = mergeBrainPayload(
    createDefaultState("foundation_vault_80k_cap::1"),
    {
      director_pitch: "大盘",
      arc_wave: { volumeTitle: "长篇卷" },
      backstage_vault: overCapVault,
      sparks: [{ onstage_spark: "切口一", trigger_hint: "时机一" }],
    },
    2,
    true
  ).state;
  assert.equal(stOverCap.macro.backstageVault.length, 82000, "V5.2.3 (7) preserves full backstageVault without an artificial 80k truncation cap");

  // 3) Opening-turn rejectAndReplan routes to brain_init (with reject slot active, no Tick-only 永久锚点)
  let capturedSystemPrompt = "";
  let capturedUserPrompt = "";
  const initRejectOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "foundation_init_reject",
      name1: "玩家",
      name2: "沈知微",
      chat: [
        { is_user: false, mes: "细雨打檐，茶香袅袅。" },
      ],
      chatMetadata: {},
    }),
    fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || "{}"));
      capturedSystemPrompt = body.messages?.[0]?.content || "";
      capturedUserPrompt = body.messages?.[1]?.content || "";
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: [
                  "===【导演便签】===",
                  "卷名：春雨茶轩",
                  "改写后走松弛日常流。",
                  "===【后台底牌与后手】===",
                  "日常暗线。",
                  "===【当期台前风向与引子】===",
                  "1. 炉火添炭的轻响｜适用时机：静坐听雨时",
                ].join("\n"),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  initRejectOrch.loadStateFromChat();
  initRejectOrch.apiSettings.brain.baseUrl = "https://mock.local/v1";
  initRejectOrch.apiSettings.brain.apiKey = "sk-test";
  initRejectOrch.apiSettings.brain.model = "brain-model";
  initRejectOrch.apiSettings.brain.antiRefusalMode = "off";
  // Simulate first Init finished on floor 0 (no prior milestones/traces/recentFacts)
  initRejectOrch.state = mergeBrainPayload(
    createDefaultState(initRejectOrch.state.chatBindingKey),
    {
      director_pitch: "初版开卷：宫变刺杀",
      arc_wave: { volumeTitle: "旧卷" },
      backstage_vault: "初版底牌：刺客潜伏",
      sparks: [{ onstage_spark: "黑衣人翻墙", trigger_hint: "开场" }],
    },
    0,
    true
  ).state;

  const replanOk = await initRejectOrch.rejectAndReplan("不要宫变，改成温柔日常开局");
  assert.equal(replanOk, true);
  assert.equal(capturedSystemPrompt.includes("永久锚点："), false, "Opening-turn reject must route to Init protocol without Tick-only 永久锚点");
  assert.ok(capturedSystemPrompt.includes("废案"), "Opening-turn reject must activate the orthogonal reject slot in Init system prompt");
  assert.ok(capturedUserPrompt.includes("不要宫变，改成温柔日常开局"), "Opening-turn reject user prompt must carry rejection blacklist");

  // 4) buildBrainTickPrompt surfaces ⑥ 多次登台未落笔切口 for repeatedly shown unadopted sparks
  const stUnadopted = createDefaultState("foundation_unadopted::1");
  stUnadopted.macro.initialized = true;
  stUnadopted.macro.backstageVault = "当前底牌";
  stUnadopted.macro.sparks = [
    {
      id: "SP_COLD",
      sourceType: "thread",
      sourceId: "T1",
      urgency: "brewing",
      onstage_spark: "门外递来一封加急密报",
      trigger_hint: "谈话间隙",
      shownCount: 3,
      status: "available",
      createdFloor: 2,
    },
  ];
  const tickPrompt = buildBrainTickPrompt(
    harvestContext({
      chatId: "foundation_unadopted",
      charName: "沈知微",
      userName: "玩家",
      chat: [
        { is_user: false, mes: "开场" },
        { is_user: true, mes: "我们喝茶聊家常" },
        { is_user: false, mes: "沈知微抿茶轻笑。" },
      ],
    }),
    stUnadopted,
    "定期巡检"
  );
  assert.ok(tickPrompt.userPrompt.includes("⑥ 上盒切口状态与未落地候场简目"), "Tick handoff bundle must report repeatedly shown unsettled sparks");
  assert.ok(tickPrompt.userPrompt.includes("门外递来一封加急密报") && tickPrompt.userPrompt.includes("曾获 3 轮台前注入机会尚未核销"));
  assert.ok(!tickPrompt.userPrompt.includes("未落笔"), "Must never falsely label unconsumed sparks as 未落笔");

  // 5) V5.2.3 production Brain prompt invariants + Prefix-Cache ordering + @D0 live intimacy circuit breaker
  const v523Ctx = harvestContext({
    chatId: "v523_prefix_cache",
    charName: "沈知微",
    userName: "玩家",
    charDescription: "青霜茶庄掌柜，表面温和守礼。",
    chat: [
      { is_user: false, mes: "开场" },
      { is_user: true, mes: "我们喝茶聊家常" },
      { is_user: false, mes: "沈知微抿茶轻笑。" },
    ],
  });
  stUnadopted.macro.coldMilestones = [{ id: "CM_V523_1", volume: 1, floor: 1, inscription: "初次雨夜立约" }];
  const v523Tick = buildBrainTickPrompt(v523Ctx, stUnadopted, "定期巡检");
  assert.ok(v523Tick.systemPrompt.includes("挑 0~1 张"));
  assert.ok(v523Tick.systemPrompt.includes("敞开的门"));
  assert.ok(v523Tick.systemPrompt.includes("双轨联动"));
  assert.ok(v523Tick.systemPrompt.includes("把推演折成台前可演的抓手"));
  const charIdx = v523Tick.userPrompt.indexOf("【角色设定】");
  const milestoneIdx = v523Tick.userPrompt.indexOf("【冷层永久锚点碑】");
  const floorIdx = v523Tick.userPrompt.indexOf("【当前楼层】");
  assert.ok(
    charIdx >= 0 && floorIdx > charIdx,
    "V5.2.3 Tick userPrompt must place static charCardBio ahead of volatile floor header for prefix caching"
  );
  assert.ok(
    milestoneIdx >= 0 && floorIdx > milestoneIdx,
    "V5.2.3 Tick userPrompt must place append-only cold milestones ahead of volatile floor header"
  );
  const d0LiveBreak = compileAdvisoryCompass(stUnadopted).d0Text;
  assert.ok(
    d0LiveBreak.includes(
      "若玩家本轮输入正转向亲密互动、独处交心或自选日常，请直接跳过任何会打断气氛的外部事件或转场切口，100% 顺着玩家演"
    ),
    "@D0 compass must include real-time intimacy/cozy circuit breaker when stage cues are present"
  );
});

test("V5.2.3 (7) Sync Regressions: bold header/field parsing, dormant vault edge cases, cpVaults dedup/rollback/GC, maxTokens=0 request body, inline directive update, and keep_blank maxLifespan wakeup", () => {
  // 1) Bold Markdown fields (**新卷** / **潮汐** / **永久锚点** / bold trace subfields) + echoed format-hint skipping
  const boldProse = [
    "===【导演便签】===",
    "**新卷**：风起南塘",
    "**潮汐**：洪峰质变",
    "**当前主调**：旧案浮出水面，风雨将至。",
    "**永久锚点**：沈知微当众交出半枚青铜鱼符。",
    "",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：江湖悬疑。",
    "**⑤【休眠闲笔仓】**",
    "1. 南塘老船夫：欠过沈家一艘乌篷船",
    "2. 破损茶盏：底款刻着乙未年",
    "3. 枯井石砖：松动三寸",
    "4. 货栈账房：曾见过北境行商",
    "5. 渡口青石：刻有旧帮会暗记",
    "6. 城西铁匠铺：打过三把无柄匕首",
    "【后山断碑】",
    "碑文只剩半行残字。",
    "",
    "===【当期台前风向与引子】===",
    "（照第 3 步提纲骨架一次写成完整精炼句，不含任何后台秘密与反向剧透禁令）",
    "场域气压：茶肆外雨声渐急，桌旁试探拉满。",
    "关系与分寸：二人表面客套，实则各自按着底牌。",
    "1. 掌柜把湿透的账册推到灯下｜适用时机：茶过三巡｜角色当下态度：借核账掩饰试探",
    "- [微痕]",
    "  **焦点**：青铜鱼符",
    "  **意象**：邻桌客商袖口露出半截暗纹绳结",
    "  **载体**：茶肆闲谈或起身离座时",
  ].join("\n");

  const parsedBold = parseBrainProseOutput(boldProse);
  assert.ok(parsedBold);
  assert.equal(parsedBold.advance_volume, true);
  assert.equal(parsedBold.arc_wave?.volumeTitle, "风起南塘");
  assert.equal(parsedBold.arc_wave?.tidalPhase, "peak");
  assert.deepEqual(parsedBold.new_milestones, [{ inscription: "沈知微当众交出半枚青铜鱼符。" }]);
  assert.equal(parsedBold.onstage_direction?.includes("照第 3 步提纲骨架"), false);
  assert.equal(parsedBold.ambient_trace?.focus, "青铜鱼符");
  assert.ok(parsedBold.ambient_trace?.motif.includes("暗纹绳结"));
  assert.ok(parsedBold.ambient_trace?.carrier.includes("茶肆"));

  // 2) stripDormantVaultForWorldbookScan strips **⑤【休眠闲笔仓】**, >5 numbered items, and standalone 【物件名】
  const strippedVault = stripDormantVaultForWorldbookScan(parsedBold.backstage_vault || "");
  assert.ok(strippedVault.includes("江湖悬疑"));
  assert.equal(strippedVault.includes("南塘老船夫"), false);
  assert.equal(strippedVault.includes("城西铁匠铺"), false);
  assert.equal(strippedVault.includes("后山断碑"), false);

  // 3) cpVaults deduplicates repeated checkpoint vaults, resolves cleanly on rollback, and GC prunes unreferenced hashes
  let stCp = createDefaultState("v523_cpvaults::1");
  const vaultA = "A".repeat(800);
  const vaultB = "B".repeat(800);
  stCp.macro.initialized = true;
  stCp.macro.backstageVault = vaultA;
  stCp = saveFloorCheckpoint(stCp, 2, 0);
  stCp = saveFloorCheckpoint(stCp, 4, 0);
  assert.equal(Object.keys(stCp.cpVaults || {}).length, 1, "Identical vault text across checkpoints must deduplicate to 1 cpVaults entry");
  assert.equal(stCp.checkpoints[0].macro.backstageVault, "");
  assert.ok(stCp.checkpoints[0].macro.backstageVaultRef);
  stCp.macro.backstageVault = vaultB;
  stCp = saveFloorCheckpoint(stCp, 6, 0);
  assert.equal(Object.keys(stCp.cpVaults || {}).length, 2);

  const rolledBack = rollbackToFloor(stCp, 4, 0);
  assert.equal(rolledBack.rolledBack, true);
  assert.equal(rolledBack.state.macro.backstageVault, vaultA, "Rollback must restore full vault text from cpVaults");
  assert.equal(Object.keys(rolledBack.state.cpVaults || {}).length, 1, "Rollback GC must prune orphaned cpVaults entries");

  // 4) buildProviderRequestBody omits max_tokens/maxOutputTokens when maxTokens <= 0, and defaults Anthropic to 65536
  const cfg = createDefaultApiSettings();
  const openaiBody = buildProviderRequestBody({
    profile: { ...cfg.brain, provider: "openai", maxTokens: 0 },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: false,
    useArmor: false,
  });
  assert.equal("max_tokens" in openaiBody, false);
  const geminiBody = buildProviderRequestBody({
    profile: { ...cfg.brain, provider: "gemini", maxTokens: 0 },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: false,
    useArmor: false,
  });
  assert.equal("maxOutputTokens" in (geminiBody.generationConfig as Record<string, unknown>), false);
  const anthBody = buildProviderRequestBody({
    profile: { ...cfg.brain, provider: "anthropic", maxTokens: 0 },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: false,
    useArmor: false,
  });
  assert.equal(anthBody.max_tokens, 64000);

  // 5) evaluateBrainWakeup wakes on keep_blank maxLifespan when non-peak, but stays silent during peak climax
  let stWake = createDefaultState("v523_keep_blank_wake::1");
  stWake.macro.initialized = true;
  stWake.micro.nextD0Action = "keep_blank";
  stWake.micro.turnsSinceBrain = Math.max(cfg.brainCooldownTurns, SLOT_CAPS.BLUEPRINT_MAX_LIFESPAN);
  stWake.micro.tensionHistory = [{ floor: 12, level: "calm" }];
  const calmWake = evaluateBrainWakeup(stWake, cfg, 12, false);
  assert.equal(calmWake.shouldWake, true);
  assert.ok(calmWake.reason.includes("静默让戏已历"));

  stWake.micro.tensionHistory = [{ floor: 12, level: "peak" }];
  const peakStaySilent = evaluateBrainWakeup(stWake, cfg, 12, false);
  assert.equal(peakStaySilent.shouldWake, false);

  // 6) Orchestrator updateDirective edits directive text in-place without 160-char truncation
  const longText = "玩家自定义超长导演钉板：".concat("细".repeat(220));
  const mem = new Map<string, string>();
  const mockStorage = {
    get length() {
      return mem.size;
    },
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  } as unknown as Storage;
  const dirOrch = new NdeV5Orchestrator({
    topWindow: { localStorage: mockStorage } as unknown as Window & Record<string, any>,
    getSTContext: () => ({ chatId: "v523_dir_edit", name1: "玩家", name2: "沈知微", chat: [], chatMetadata: {} }),
  });
  dirOrch.loadStateFromChat();
  dirOrch.addDirective("初始钉板");
  const dId = dirOrch.state.directives[0].id;
  assert.equal(dirOrch.updateDirective(dId, longText), true);
  assert.equal(dirOrch.state.directives[0].text, longText);
});

test("V5.2.4 Sync Regressions: fresh chat needsPersist=false, legacy bucket reset flush, edited directive text in replanFromWritersRoom, and non-resurrecting legacy ext backup", async () => {
  // 1) reconcileLoadedChatState returns needsPersist=false for brand new uninitialized chats
  const fresh = reconcileLoadedChatState(null, "v524_fresh::1", 0);
  assert.equal(fresh.needsPersist, false);
  assert.equal(fresh.state.chatBindingKey, "v524_fresh::1");

  // 2) resetChatState deletes legacy bucket.chats entry and triggers saveSettingsDebounced
  let saveSettingsCalls = 0;
  const extSettings: Record<string, any> = {
    [EXTENSION_SETTINGS_KEY]: {
      chats: {
        "v524_reset::1": createDefaultState("v524_reset::1"),
      },
    },
  };
  const resetOrch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "v524_reset::1",
      name1: "玩家",
      name2: "沈知微",
      chat: [],
      chatMetadata: {},
      extensionSettings: extSettings,
      saveSettingsDebounced: () => {
        saveSettingsCalls += 1;
      },
    }),
  });
  resetOrch.loadStateFromChat();
  const bindingKey = resetOrch.state.chatBindingKey;
  extSettings[EXTENSION_SETTINGS_KEY].chats[bindingKey] = createDefaultState(bindingKey);
  const callsBefore = saveSettingsCalls;
  resetOrch.resetChatState();
  assert.equal(Object.prototype.hasOwnProperty.call(extSettings[EXTENSION_SETTINGS_KEY].chats, bindingKey), false);
  assert.ok(saveSettingsCalls > callsBefore, "resetChatState must flush server settings when pruning legacy bucket.chats");

  // 3) replanFromWritersRoom uses latest edited directive text instead of stale proposal text
  let capturedBrainPrompt = "";
  const wrOrch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "v524_wr_edit",
      name1: "玩家",
      name2: "沈知微",
      chat: [
        { is_user: false, mes: "开场白：雪夜静谧。" },
        { is_user: true, mes: "我推开木门。" },
        { is_user: false, mes: "她抬头望来。" },
      ],
      chatMetadata: {},
    }),
    fetchImpl: (async (_url: string, init?: RequestInit) => {
      capturedBrainPrompt = String(init?.body || "");
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: [
                  "===【导演便签】===",
                  "潮汐：seeding",
                  "===【后台底牌与后手】===",
                  "①【大势与暗线】\n暗流平静",
                  "===【当期台前风向与引子】===",
                  "【场域气压】\n灯火微明",
                  "【候选引子】\n1. 窗外雪落 | 时机：静默时",
                ].join("\n"),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  wrOrch.loadStateFromChat();
  wrOrch.apiSettings.brain.provider = "openai";
  wrOrch.apiSettings.brain.baseUrl = "https://api.example.com/v1";
  wrOrch.apiSettings.brain.apiKey = "sk-test";
  wrOrch.apiSettings.brain.model = "gpt-5";
  wrOrch.apiSettings.brain.antiRefusalMode = "off";
  wrOrch.addDirective("原始提案文本");
  const dirId = wrOrch.state.directives[0].id;
  wrOrch.state.writersRoom.push({
    id: "WR_1",
    role: "assistant",
    content: "建议如下",
    timestamp: Date.now(),
    proposals: [{ id: "P1", text: "【方案一】原始提案文本", adopted: true, adoptedDirectiveId: dirId }],
  });
  wrOrch.updateDirective(dirId, "玩家微调后的最新愿望文本");
  await wrOrch.replanFromWritersRoom();
  assert.ok(capturedBrainPrompt.includes("玩家微调后的最新愿望文本"), "replanFromWritersRoom must pass edited directive text");
  assert.equal(capturedBrainPrompt.includes("原始提案文本"), false, "replanFromWritersRoom must not send stale pre-edit proposal text");
});

test("Inline directive editor blur race: desktop pointerdown->blur->hold->pointerup->click never swallows sibling button clicks while flushing deferred renders cleanly", async () => {
  class MiniClassList {
    private s = new Set<string>();
    add(...xs: string[]) { xs.forEach((x) => x && this.s.add(x)); }
    remove(...xs: string[]) { xs.forEach((x) => this.s.delete(x)); }
    contains(x: string) { return this.s.has(x); }
    toggle(x: string, force?: boolean) {
      const add = force === undefined ? !this.s.has(x) : Boolean(force);
      if (add) this.s.add(x); else this.s.delete(x);
      return add;
    }
    setFromString(v: string) { this.s = new Set(v.split(/\s+/).filter(Boolean)); }
    toString() { return Array.from(this.s).join(" "); }
  }

  class MiniEl {
    public tagName: string;
    public id = "";
    public classList = new MiniClassList();
    public style: Record<string, string> = {};
    public dataset: Record<string, string> = {};
    public attrs = new Map<string, string>();
    public children: MiniEl[] = [];
    public parentElement: MiniEl | null = null;
    public textContent = "";
    public value = "";
    public scrollHeight = 26;
    private _innerHTML = "";
    public renderCount = 0;
    private listeners = new Map<string, Array<(ev: any) => void>>();
    public ownerDoc: MiniDoc;

    constructor(tag: string, doc: MiniDoc) {
      this.tagName = tag.toUpperCase();
      this.ownerDoc = doc;
    }
    get className() { return this.classList.toString(); }
    set className(v: string) { this.classList.setFromString(v); }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(html: string) {
      this._innerHTML = html;
      this.renderCount += 1;
      this.children = [];
      const editRe = /data-edit-dir="([^"]+)"/g;
      let m: RegExpExecArray | null;
      while ((m = editRe.exec(html))) {
        const b = new MiniEl("button", this.ownerDoc);
        b.setAttribute("data-edit-dir", m[1]);
        this.appendChild(b);
      }
      const delRe = /data-del-dir="([^"]+)"/g;
      while ((m = delRe.exec(html))) {
        const b = new MiniEl("button", this.ownerDoc);
        b.setAttribute("data-del-dir", m[1]);
        this.appendChild(b);
      }
      const slotMatch = html.match(/data-slot="dir-status"[^>]*data-status-sig="([^"]*)"/);
      if (slotMatch) {
        const sp = new MiniEl("span", this.ownerDoc);
        sp.setAttribute("data-slot", "dir-status");
        sp.setAttribute("data-status-sig", slotMatch[1]);
        this.appendChild(sp);
      }
    }
    setAttribute(k: string, v: string) {
      if (k === "id") this.id = v;
      else if (k === "class") this.className = v;
      else this.attrs.set(k, v);
    }
    getAttribute(k: string) {
      if (k === "id") return this.id || null;
      if (k === "class") return this.className || null;
      return this.attrs.get(k) ?? null;
    }
    appendChild(c: MiniEl) { c.parentElement = this; this.children.push(c); return c; }
    remove() {
      if (!this.parentElement) return;
      const i = this.parentElement.children.indexOf(this);
      if (i >= 0) this.parentElement.children.splice(i, 1);
      this.parentElement = null;
    }
    replaceWith(next: MiniEl) {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) {
        next.parentElement = this.parentElement;
        this.parentElement.children[idx] = next;
        this.parentElement = null;
      }
    }
    addEventListener(type: string, fn: (ev: any) => void) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    removeEventListener(type: string, fn: (ev: any) => void) {
      const list = this.listeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    }
    dispatch(type: string, ev: any = {}) {
      const list = [...(this.listeners.get(type) || [])];
      const payload = { target: this, preventDefault: () => {}, stopPropagation: () => {}, ...ev };
      for (const fn of list) fn(payload);
    }
    focus() { this.ownerDoc.activeElement = this; }
    setSelectionRange() {}
    compareDocumentPosition() { return 0; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 640, height: 520, right: 640, bottom: 520 }; }
    contains(el: MiniEl | null): boolean {
      if (!el) return false;
      if (el === this) return true;
      return this.children.some((c) => c.contains(el));
    }
    private matches(sel: string): boolean {
      if (sel.startsWith("#")) return this.id === sel.slice(1);
      if (sel.startsWith(".")) return this.classList.contains(sel.slice(1));
      const eq = sel.match(/^\[([^=\]]+)="([^"]*)"\]$/);
      if (eq) return this.getAttribute(eq[1]) === eq[2];
      const attr = sel.match(/^\[([^\]]+)\]$/);
      if (attr) return this.getAttribute(attr[1]) !== null;
      return false;
    }
    querySelectorAll(sel: string): MiniEl[] {
      const out: MiniEl[] = [];
      const walk = (n: MiniEl) => {
        for (const c of n.children) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel: string): MiniEl | null {
      return this.querySelectorAll(sel)[0] || null;
    }
  }

  class MiniDoc {
    public head: MiniEl;
    public body: MiniEl;
    public activeElement: MiniEl | null = null;
    public defaultView: any;
    private listeners = new Map<string, Array<(ev: any) => void>>();
    constructor() {
      this.head = new MiniEl("head", this);
      this.body = new MiniEl("body", this);
      this.defaultView = {
        innerWidth: 1280,
        innerHeight: 800,
        navigator: { userAgent: "Mozilla/5.0" },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
    }
    createElement(tag: string) { return new MiniEl(tag, this); }
    getElementById(id: string) { return this.body.querySelector("#" + id) || this.head.querySelector("#" + id); }
    querySelector(sel: string) { return this.body.querySelector(sel); }
    querySelectorAll(sel: string) { return this.body.querySelectorAll(sel); }
    addEventListener(type: string, fn: (ev: any) => void) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    removeEventListener(type: string, fn: (ev: any) => void) {
      const list = this.listeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    }
    dispatch(type: string, ev: any = {}) {
      const list = [...(this.listeners.get(type) || [])];
      for (const fn of list) fn(ev);
    }
  }

  const doc = new MiniDoc();
  const orch = new NdeV5Orchestrator({
    topWindow: doc.defaultView as unknown as Window & Record<string, any>,
    getSTContext: () => ({ chatId: "blur_race_chat", name1: "玩家", name2: "沈知微", chat: [], chatMetadata: {} }),
  });
  orch.loadStateFromChat();
  orch.addDirective("第一条愿望");
  orch.addDirective("第二条愿望");
  orch.uiConfig.panelOpen = true;
  orch.uiConfig.activeTab = "play";

  const ui = new NdeV5PanelUI(orch, doc as unknown as Document);
  const panel = doc.getElementById("nde5-panel-root")!;
  const dir1Id = orch.state.directives[0].id;
  const dir2Id = orch.state.directives[1].id;

  // Enter inline editing on directive #1
  const editBtn1 = panel.querySelector(`[data-edit-dir="${dir1Id}"]`)!;
  const delBtn2 = panel.querySelector(`[data-del-dir="${dir2Id}"]`)!;
  editBtn1.dispatch("click");
  const ta = panel.querySelector("[data-edit-dir-input]")!;
  assert.ok(ta, "Inline editor textarea must be mounted");
  assert.equal(doc.activeElement, ta);
  ta.value = "第一条愿望·已改写";

  // Simulate background Brain completion firing emit() while editor is focused -> deferred!
  const rendersBeforeBg = panel.renderCount;
  orch.state.macro.directorPitch = "后台刚刚推演出的新局势";
  orch.emit();
  assert.equal(panel.renderCount, rendersBeforeBg, "Background render must defer while inline editor is focused");

  // Desktop mouse press on sibling delete button: pointerdown -> blur -> hold 30ms -> pointerup -> click
  doc.dispatch("pointerdown", { target: delBtn2 });
  doc.activeElement = delBtn2;
  ta.dispatch("blur");

  // Wait 30ms while user is still holding the mouse button (would fail with naive setTimeout(0)!)
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(
    panel.renderCount,
    rendersBeforeBg,
    "Deferred render must wait for pointerup instead of destroying delBtn2 mid-click"
  );
  assert.ok(panel.contains(delBtn2), "Sibling delete button must stay mounted until pointerup/click");

  // Release pointer & fire click on the still-intact sibling delete button
  doc.dispatch("pointerup", { target: delBtn2 });
  delBtn2.dispatch("click");
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(orch.state.directives.length, 1, "Sibling delete click must NOT be swallowed");
  assert.equal(orch.state.directives[0].id, dir1Id);
  assert.equal(orch.state.directives[0].text, "第一条愿望·已改写");
  assert.ok(panel.innerHTML.includes("后台刚刚推演出的新局势"), "Deferred background update must be visible");

  // Case 2: Blur by clicking empty space (no click handler triggers render) still flushes deferred render after pointerup
  const editBtn1Again = panel.querySelector(`[data-edit-dir="${dir1Id}"]`)!;
  editBtn1Again.dispatch("click");
  const ta2 = panel.querySelector("[data-edit-dir-input]")!;
  const rendersBeforeEmptyBlur = panel.renderCount;
  orch.state.macro.directorPitch = "第二次后台推演局势";
  orch.emit();
  assert.equal(panel.renderCount, rendersBeforeEmptyBlur);

  doc.dispatch("pointerdown", { target: panel });
  doc.activeElement = null;
  ta2.dispatch("blur");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(panel.renderCount, rendersBeforeEmptyBlur, "Still waits for pointerup on empty-space press");
  doc.dispatch("pointerup", { target: panel });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(panel.renderCount, rendersBeforeEmptyBlur + 1, "Flushes deferred render cleanly after pointerup");
  assert.ok(panel.innerHTML.includes("第二次后台推演局势"));

  // Case 3: Keyboard Escape flushes deferred render immediately on next macrotask without waiting for pointerup
  const editBtn1Third = panel.querySelector(`[data-edit-dir="${dir1Id}"]`)!;
  editBtn1Third.dispatch("click");
  const ta3 = panel.querySelector("[data-edit-dir-input]")!;
  const rendersBeforeEsc = panel.renderCount;
  orch.state.macro.directorPitch = "按键退出后补刷局势";
  orch.emit();
  ta3.dispatch("keydown", { key: "Escape" });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(panel.renderCount, rendersBeforeEsc + 1);
  assert.ok(panel.innerHTML.includes("按键退出后补刷局势"));

  ui.destroy();
});

test("Per-book worldbook radar & exclusion: lists bound books by source, skips ignored books at harvest source, persists globally, and rescans stats cleanly", async () => {
  const wbStore: Record<string, any[]> = {
    "主剧情书": [
      { name: "南塘风云", content: "南塘码头暗藏玄机，每年秋分有暗市。", keys: ["南塘"], enabled: true },
      { name: "停用草稿", content: "这段已停用不应计入启用条数。", keys: ["草稿"], enabled: false },
    ],
    "角色前端说明书": [
      { name: "HTML面板样式", content: "<div>状态栏样式说明</div>".repeat(20), constant: true, enabled: true },
    ],
    "全局文风美化书": [
      { name: "文风润色规则", content: "行文讲究留白与克制。".repeat(30), constant: true, enabled: true },
    ],
    "本聊补充书": [
      { name: "临时约定", content: "两人在渡口约好三日后再见。", keys: ["渡口"], enabled: true },
    ],
  };
  const fetchedCalls: string[] = [];

  const mem = new Map<string, string>();
  const mockStorage = {
    get length() { return mem.size; },
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  } as unknown as Storage;

  const orch = new NdeV5Orchestrator({
    topWindow: { localStorage: mockStorage } as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "wb_radar_chat",
      name1: "玩家",
      name2: "沈知微",
      chat: [{ is_user: false, mes: "南塘渡口微雨。" }],
      chatMetadata: { world_info: "本聊补充书" },
    }),
    getCharWorldbookNames: () => ({ primary: "主剧情书", additional: ["角色前端说明书"] }),
    getGlobalWorldbookNames: () => ["全局文风美化书"],
    getWorldbook: async (name: string) => {
      fetchedCalls.push(name);
      return wbStore[name] || [];
    },
  });
  orch.loadStateFromChat();

  // 1) Synchronous radar listing before any fetch
  const initialBooks = orch.getDetectedWorldbooks();
  assert.deepEqual(
    initialBooks.map((b) => [b.source, b.name, b.measured]),
    [
      ["char", "主剧情书", false],
      ["extra", "角色前端说明书", false],
      ["chat", "本聊补充书", false],
      ["global", "全局文风美化书", false],
    ]
  );

  // 2) Toggle global style book & extra UI manual into ignoredWorldbooks
  assert.equal(orch.toggleIgnoredWorldbook("全局文风美化书"), true);
  assert.equal(orch.toggleIgnoredWorldbook("角色前端说明书"), true);
  assert.deepEqual(orch.apiSettings.ignoredWorldbooks, ["全局文风美化书", "角色前端说明书"]);

  // Persists cleanly through mergeApiSettings / localStorage
  const reloadedCfg = loadLocalApiSettings(mockStorage, createDefaultApiSettings());
  assert.deepEqual(reloadedCfg.ignoredWorldbooks, ["全局文风美化书", "角色前端说明书"]);

  // 3) loadWorldbookEntries strictly skips ignored books (zero fetch & zero entry leakage)
  fetchedCalls.length = 0;
  const loaded = await orch.loadWorldbookEntries(true);
  assert.deepEqual(fetchedCalls, ["主剧情书", "本聊补充书"]);
  assert.ok(loaded.some((e) => e.name === "南塘风云"));
  assert.ok(loaded.some((e) => e.name === "临时约定"));
  assert.equal(loaded.some((e) => e.name === "文风润色规则"), false);
  assert.equal(loaded.some((e) => e.name === "HTML面板样式"), false);

  const afterLoadBooks = orch.getDetectedWorldbooks();
  const mainBook = afterLoadBooks.find((b) => b.name === "主剧情书")!;
  assert.equal(mainBook.measured, true);
  assert.equal(mainBook.entryCount, 2);
  assert.equal(mainBook.enabledCount, 1);
  assert.ok(mainBook.estTokens > 0);

  // 4) rescanDetectedWorldbooks measures ignored books too, without leaking them into cached entries
  const rescanned = await orch.rescanDetectedWorldbooks();
  const styleBook = rescanned.find((b) => b.name === "全局文风美化书")!;
  assert.equal(styleBook.measured, true);
  assert.equal(styleBook.enabledCount, 1);
  assert.ok(styleBook.estTokens > 50);

  const cachedAfterRescan = await orch.loadWorldbookEntries(false);
  assert.equal(cachedAfterRescan.some((e) => e.name === "文风润色规则"), false);

  // 5) Diagnostic report surfaces ignored worldbook list
  const diag = buildDiagnosticReportMarkdown({
    state: orch.state,
    apiSettings: orch.apiSettings,
    lastD0Text: "",
  });
  assert.ok(diag.includes("已按本忽略世界书"));
  assert.ok(diag.includes("全局文风美化书"));

  // 6) Un-ignoring restores book on next load immediately
  assert.equal(orch.toggleIgnoredWorldbook("全局文风美化书"), false);
  const restored = await orch.loadWorldbookEntries(false);
  assert.ok(restored.some((e) => e.name === "文风润色规则"));
});

test("77. Architecture Audit Hardening: direct plot-spark fallback, 1-plot+1-trace cap, replan_urgent enum, KV prefix-cache worldbook split, slim latestBrainNotes strip, timestamp arbitration, avatar/group bindingKey migration, and #nde5-reject-input draft guard", () => {
  // 1) Sync single-turn cap: even if Sync lists 3 plot sparks + 1 trace, applySyncResult caps to [firstPlot, firstTrace]
  let stCap = mergeBrainPayload(
    createDefaultState("audit77_cap::1"),
    {
      director_pitch: "茶馆风波",
      backstage_vault: "后台真账",
      sparks: [
        { onstage_spark: "切口A：掌柜递来错账", trigger_hint: "结账时" },
        { onstage_spark: "切口B：门外传来马蹄声", trigger_hint: "静场时" },
        { onstage_spark: "切口C：隔壁桌提起旧案", trigger_hint: "闲谈时" },
      ],
      ambient_trace: { focus: "旧玉", motif: "柜台角放着裂纹茶杯", carrier: "落座时" },
    },
    2,
    true
  ).state;
  stCap.micro.turnsSinceBrain = 2;
  const plots = stCap.macro.sparks.filter((s) => s.sourceType !== "trace");
  const trace = stCap.macro.sparks.find((s) => s.sourceType === "trace")!;
  const capped = applySyncResult(
    stCap,
    {
      consumed_spark_ids: [],
      fact_line: "二人在茶馆落座试探",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [plots[0].id, plots[1].id, plots[2].id, trace.id],
    },
    4,
    0
  ).state;
  assert.equal(capped.micro.nextD0Action, "pick");
  assert.deepEqual(capped.micro.nextD0PickIds, [plots[0].id, trace.id]);

  // 2) auto_fallback directly picks remainingPlotSparks[0] -> compiles 1 real card in @D0 (never silent 0-card)
  const fallbackSt = applySyncResult(
    stCap,
    {
      consumed_spark_ids: [],
      fact_line: "平缓续聊",
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["NON_EXISTENT_ID"],
    },
    4,
    0
  ).state;
  assert.equal(fallbackSt.micro.nextD0Action, "pick");
  assert.deepEqual(fallbackSt.micro.nextD0PickIds, [plots[0].id]);
  const fallbackD0 = compileAdvisoryCompass(fallbackSt);
  assert.deepEqual(fallbackD0.selectedSparkIds, [plots[0].id]);

  // 3) replan_urgent pierces turnsSinceBrain<=1 cooldown & sets topologyDriftFloor WITHOUT any regex keywords
  stCap.micro.turnsSinceBrain = 0; // becomes 1 inside applySyncResult -> inside <=1 guard
  const softInsideCooldown = applySyncResult(
    stCap,
    {
      consumed_spark_ids: [],
      fact_line: "短暂停顿",
      intensity: "calm",
      next_stage_mode: "replan_now",
      brief_for_brain: "主角掀桌复读死循环换舞台", // Chinese keywords must NO LONGER override soft replan_now
      d0_pick_ids: [],
    },
    4,
    0
  ).state;
  assert.equal(
    softInsideCooldown.micro.lastPartnerWakeDecision,
    "soft",
    "Soft replan_now inside cooldown records 'soft' (not 'urgent') regardless of brief_for_brain wording"
  );
  assert.equal(softInsideCooldown.micro.pendingTopologyChange, false);
  assert.equal(softInsideCooldown.micro.nextD0Action, "pick");
  assert.deepEqual(softInsideCooldown.micro.nextD0PickIds, [plots[0].id]);
  assert.equal(
    evaluateBrainWakeup(softInsideCooldown, createDefaultApiSettings(), 4, false).shouldWake,
    false,
    "Soft replan_now inside cooldown must stay asleep until cooldown elapses or ammo runs dry"
  );

  const urgentInsideCooldown = applySyncResult(
    stCap,
    {
      consumed_spark_ids: [],
      fact_line: "剧情突发改道",
      intensity: "friction",
      next_stage_mode: "replan_urgent",
      brief_for_brain: "Completely English or neutral note with zero magic keywords",
      d0_pick_ids: [],
    },
    4,
    0
  ).state;
  assert.equal(urgentInsideCooldown.micro.lastPartnerWakeDecision, "urgent");
  assert.equal(urgentInsideCooldown.micro.pendingTopologyChange, true);
  assert.equal(urgentInsideCooldown.micro.topologyDriftFloor, 4);
  assert.equal(urgentInsideCooldown.micro.nextD0Action, "keep_blank");

  // 4) KV Prefix Cache worldbook split: static blue-light lore (fixed header) stays before chronicle/milestones,
  //    while dynamic green-light + controllerActiveTitles header + catalog move below!
  const wbSplitEntries: WorldbookEntryLike[] = [
    {
      name: "常驻世界法则",
      content: "大昭历法与三省六部制度。",
      constant: true,
      enabled: true,
      __ndeBookSource: "char",
    },
    {
      name: "动态控制器_天气",
      content: "暴雨倾盆，渡口封航。",
      constant: true,
      enabled: true,
      __ndeBookSource: "char",
      __ndeDynamicController: true,
    },
    {
      name: "青龙帮密录",
      keys: ["青龙帮"],
      content: "青龙帮暗中掌控南塘漕运。",
      enabled: true,
      __ndeBookSource: "char",
    },
    {
      name: "未展开远线",
      keys: ["漠北王庭"],
      content: "远在北境的王庭旧约。",
      enabled: true,
      __ndeBookSource: "char",
    },
  ];
  const splitHarvest = harvestContext({
    chatId: "cache_chat",
    charName: "沈知微",
    userName: "林景",
    charDescription: "南塘刑名师爷。",
    chat: [
      { is_user: false, mes: "<summary>开局到达南塘。</summary><game>初抵南塘码头。</game>" },
      { is_user: true, mes: "去查青龙帮的线索。" },
      { is_user: false, mes: "<game>夜雨里青龙帮的货船靠岸。</game>" },
    ],
    worldbookEntries: wbSplitEntries,
    controllerActiveTitles: ["动态控制器_天气"],
    externalMemoryChronicle: "【外挂编年史】第一日入城。",
    recentTurnLimit: 2,
  });
  assert.ok(splitHarvest.staticWorldbookLore?.includes("常驻世界法则"));
  assert.equal(splitHarvest.staticWorldbookLore?.includes("动态控制器_天气"), false);
  assert.equal(splitHarvest.staticWorldbookLore?.includes("青龙帮密录"), false);
  assert.ok(splitHarvest.dynamicWorldbookLore?.includes("动态控制器_天气"));
  assert.ok(splitHarvest.dynamicWorldbookLore?.includes("青龙帮密录"));

  const tickState = mergeBrainPayload(
    createDefaultState("cache_chat::1"),
    {
      director_pitch: "查船",
      backstage_vault: "底牌",
      sparks: [{ onstage_spark: "盘查货箱", trigger_hint: "靠岸时" }],
      new_milestones: [{ inscription: "南塘夜雨结盟" }],
    },
    2,
    false
  ).state;
  tickState.macro.coldMilestones.push({ id: "MS_1", volume: 1, floor: 1, inscription: "南塘夜雨结盟" });

  const tickPrompt = buildBrainTickPrompt(splitHarvest, tickState);
  const idxStatic = tickPrompt.userPrompt.indexOf("常驻世界观设定（蓝灯静态");
  const idxChronicle = tickPrompt.userPrompt.indexOf("第一日入城");
  const idxMilestone = tickPrompt.userPrompt.indexOf("冷层永久锚点碑");
  const idxDynHeader = tickPrompt.userPrompt.indexOf("含动态生效：动态控制器_天气");
  const idxGreen = tickPrompt.userPrompt.indexOf("青龙帮密录");
  const idxCatalog = tickPrompt.userPrompt.indexOf("世界书其余未展开词条目录");
  assert.ok(idxStatic > 0 && idxChronicle > idxStatic && idxMilestone > idxChronicle);
  assert.ok(idxDynHeader > idxMilestone, "Dynamic controllerActiveTitles header must live below static & slow-append prefix");
  assert.ok(idxGreen > idxDynHeader && idxCatalog > idxGreen);

  // Also verify Sync prompt exposes 4-way mutually exclusive next_stage_mode and 1-plot+1-trace rule
  const syncP = buildSyncPrompt(splitHarvest, tickState);
  assert.ok(syncP.systemPrompt.includes("play_picks|climax_blank|replan_now|replan_urgent"));
  assert.ok(syncP.systemPrompt.includes("只挑 1 张最合拍的主台前切口卡"));

  // 5) buildSlimBackupState strips macro.latestBrainNotes
  tickState.macro.latestBrainNotes = "超长编剧手记".repeat(500);
  const slim = buildSlimBackupState(tickState);
  assert.equal(slim.macro.latestBrainNotes, "");
  assert.ok(tickState.macro.latestBrainNotes.length > 1000, "Original live state must remain untouched");

  // 6) selectBestLoadedStateCandidate uses pure timestamp arbitration (newer reset beats older backup)
  const olderBackup = mergeBrainPayload(
    createDefaultState("ts_chat::1"),
    { director_pitch: "旧档", backstage_vault: "旧底牌", sparks: [{ onstage_spark: "旧卡", trigger_hint: "时" }] },
    4,
    true
  ).state;
  olderBackup.updatedAt = 1_000_000;
  const newerResetMeta = createDefaultState("ts_chat::1");
  newerResetMeta.updatedAt = 2_000_000;
  const winnerAfterReset = selectBestLoadedStateCandidate({
    metaCand: newerResetMeta,
    extCand: null,
    localCand: olderBackup,
    bindingKey: "ts_chat::1",
  });
  assert.equal(
    winnerAfterReset?.macro?.initialized,
    false,
    "Newer explicitly reset chatMetadata must win over older initialized localStorage backup"
  );
  // Untouched default (updatedAt=0) still yields to a real saved backup (updatedAt>0)
  const untouchedMeta = createDefaultState("ts_chat::1");
  untouchedMeta.updatedAt = 0;
  const winnerOverUntouched = selectBestLoadedStateCandidate({
    metaCand: untouchedMeta,
    extCand: null,
    localCand: olderBackup,
    bindingKey: "ts_chat::1",
  });
  assert.equal(winnerOverUntouched?.macro?.initialized, true);

  // 7) bindingKey: solo uses avatar (immune to rename + prevents cross-char same-chat-name collision),
  //    group uses group:${groupId}::${chatId} (immune to speaker rotation), and legacy chatId::hash(name2) migrates seamlessly
  const hashMiniRef = (s: string) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  };
  const sharedMetaA: Record<string, unknown> = {};
  const legacyKeyA = `主线::${hashMiniRef("旧角色名")}`;
  const legacySaved = mergeBrainPayload(
    createDefaultState(legacyKeyA),
    { director_pitch: "旧存档", backstage_vault: "旧秘", sparks: [{ onstage_spark: "老切口", trigger_hint: "时" }] },
    2,
    true
  ).state;
  legacySaved.updatedAt = 5_000_000;
  legacySaved.writersRoom.push({ id: "WR_1", role: "user", content: "旧圆桌记录", timestamp: 5_000_000 });
  sharedMetaA.nde_v5_story_ecology = legacySaved;

  let curName2 = "旧角色名";
  const soloOrchA = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "主线",
      name1: "玩家",
      name2: curName2,
      characterId: "0",
      characters: [{ avatar: "char_a.png", name: curName2 }],
      chat: [{ is_user: false, mes: "开场" }, { is_user: true, mes: "继续" }, { is_user: false, mes: "推进" }],
      chatMetadata: sharedMetaA,
    }),
  });
  soloOrchA.loadStateFromChat();
  const avatarKeyA = `主线::${hashMiniRef("char_a.png")}`;
  assert.equal(soloOrchA.state.chatBindingKey, avatarKeyA, "Solo bindingKey must anchor to stable avatar filename");
  assert.equal(soloOrchA.state.macro.initialized, true, "Legacy chatId::hash(name2) save must migrate seamlessly");
  assert.equal(
    soloOrchA.state.writersRoom.length,
    1,
    "Legacy key migration must NOT trigger branch fork or wipe writersRoom/logs"
  );

  // Renaming character display name must keep the exact same bindingKey (no reload/reset!)
  curName2 = "新改的角色显示名";
  assert.equal(soloOrchA.ensureActiveChatSynced(), false);
  assert.equal(soloOrchA.state.chatBindingKey, avatarKeyA);

  // Different character card with identical chat name "主线" gets a distinct bindingKey (zero collision!)
  const soloOrchB = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "主线",
      name1: "玩家",
      name2: "角色B",
      characterId: 0,
      characters: [{ avatar: "char_b.png", name: "角色B" }],
      chat: [{ is_user: false, mes: "B开场" }],
      chatMetadata: {},
    }),
  });
  soloOrchB.loadStateFromChat();
  assert.notEqual(soloOrchB.state.chatBindingKey, avatarKeyA);

  // Group chat: bindingKey anchors to group:${groupId}::${chatId}, completely unaffected by name2 speaker switching
  let groupSpeaker = "群成员甲";
  const grpOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "group_chat_01",
      groupId: "grp_99",
      name1: "玩家",
      name2: groupSpeaker,
      chat: [{ is_user: false, mes: "群聊开场" }],
      chatMetadata: {},
    }),
  });
  grpOrch.loadStateFromChat();
  assert.equal(grpOrch.state.chatBindingKey, "group:grp_99::group_chat_01");
  groupSpeaker = "群成员乙";
  assert.equal(grpOrch.ensureActiveChatSynced(), false, "Rotating speaker name2 in group chat must NOT trigger reload");

  // 8) UI #nde5-reject-input draft, focus, and cursor selection survive background emit() re-renders
  const makeMiniDom = () => {
    class RejectClassList {
      private s = new Set<string>();
      add(...xs: string[]) { xs.forEach((x) => x && this.s.add(x)); }
      remove(...xs: string[]) { xs.forEach((x) => x && this.s.delete(x)); }
      contains(x: string) { return this.s.has(x); }
      toggle(x: string, f?: boolean) {
        const add = f === undefined ? !this.s.has(x) : Boolean(f);
        if (add) this.s.add(x); else this.s.delete(x);
        return add;
      }
      setFromString(v: string) { this.s = new Set(v.split(/\s+/).filter(Boolean)); }
      toString() { return Array.from(this.s).join(" "); }
    }
    class RejectEl {
      public tagName: string;
      public id = "";
      public classList = new RejectClassList();
      public style: Record<string, string> = {};
      public dataset: Record<string, string> = {};
      public attrs = new Map<string, string>();
      public children: RejectEl[] = [];
      public parentElement: RejectEl | null = null;
      public textContent = "";
      public value = "";
      public selectionStart: number | null = 0;
      public selectionEnd: number | null = 0;
      private _innerHTML = "";
      public ownerDoc: RejectDoc;
      constructor(tag: string, doc: RejectDoc) {
        this.tagName = tag.toUpperCase();
        this.ownerDoc = doc;
      }
      get className() { return this.classList.toString(); }
      set className(v: string) { this.classList.setFromString(v); }
      get innerHTML() { return this._innerHTML; }
      set innerHTML(html: string) {
        this._innerHTML = html;
        this.children = [];
        if (html.includes('id="nde5-reject-input"')) {
          const inp = new RejectEl("input", this.ownerDoc);
          inp.id = "nde5-reject-input";
          this.appendChild(inp);
        }
      }
      appendChild(child: RejectEl) {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
          this.parentElement = null;
        }
      }
      setAttribute(k: string, v: string) {
        if (k === "id") this.id = v;
        if (k === "class") this.className = v;
        this.attrs.set(k, v);
      }
      getAttribute(k: string) { return this.attrs.get(k) ?? null; }
      addEventListener() {}
      removeEventListener() {}
      focus() { this.ownerDoc.activeElement = this; }
      setSelectionRange(start: number, end: number) {
        this.selectionStart = start;
        this.selectionEnd = end;
      }
      getBoundingClientRect() { return { left: 0, top: 0, width: 420, height: 600, right: 420, bottom: 600 }; }
      compareDocumentPosition() { return 0; }
      contains(node: RejectEl | null): boolean {
        if (!node) return false;
        if (node === this) return true;
        return this.children.some((c) => c.contains(node));
      }
      querySelector(sel: string): RejectEl | null {
        if (sel.startsWith("#")) {
          const id = sel.slice(1);
          const find = (el: RejectEl): RejectEl | null => {
            if (el.id === id) return el;
            for (const c of el.children) {
              const r = find(c);
              if (r) return r;
            }
            return null;
          };
          return find(this);
        }
        return null;
      }
      querySelectorAll() { return []; }
    }
    class RejectDoc {
      public head = new RejectEl("head", this);
      public body = new RejectEl("body", this);
      public activeElement: RejectEl | null = null;
      public defaultView = {
        innerWidth: 1280,
        innerHeight: 800,
        navigator: { userAgent: "Mozilla/5.0" },
        addEventListener() {},
        removeEventListener() {},
        localStorage: new Map<string, string>(),
      };
      createElement(tag: string) { return new RejectEl(tag, this); }
      getElementById(id: string) { return this.body.querySelector(`#${id}`) || this.head.querySelector(`#${id}`); }
      querySelector(sel: string) { return this.body.querySelector(sel); }
      querySelectorAll() { return []; }
      addEventListener() {}
      removeEventListener() {}
    }
    const doc = new RejectDoc();
    return { doc, win: doc.defaultView };
  };

  const rejectDom = makeMiniDom();
  const rejectOrch = new NdeV5Orchestrator({
    topWindow: rejectDom.win as unknown as Window,
    getSTContext: () => ({
      chatId: "reject_guard_chat",
      name1: "玩家",
      name2: "角色",
      chat: [{ is_user: false, mes: "开场" }],
      chatMetadata: {},
    }),
  });
  rejectOrch.state = mergeBrainPayload(
    createDefaultState("reject_guard_chat::1"),
    { director_pitch: "初盘", backstage_vault: "底牌", sparks: [{ onstage_spark: "切口一", trigger_hint: "时" }] },
    1,
    true
  ).state;
  rejectOrch.uiConfig.panelOpen = true;
  rejectOrch.uiConfig.activeTab = "play";
  const rejectUi = new NdeV5PanelUI(rejectOrch, rejectDom.doc as unknown as Document);
  // Open steer drawer so #nde5-reject-input is rendered
  (rejectUi as unknown as { steerOpen: boolean }).steerOpen = true;
  rejectUi.render();

  const rejectInput = rejectDom.doc.getElementById("nde5-reject-input");
  assert.ok(rejectInput, "#nde5-reject-input must be mounted when steer drawer is open");
  rejectInput!.value = "别走套路，换轻松日常线";
  rejectInput!.focus();
  rejectInput!.selectionStart = 4;
  rejectInput!.selectionEnd = 8;

  // Simulate background sync/worldbook scan triggering emit() -> full panel.innerHTML re-render
  rejectOrch.statusBanner = "✅ 后台扫描完成";
  rejectOrch.emit();

  const rejectInputAfter = rejectDom.doc.getElementById("nde5-reject-input");
  assert.ok(rejectInputAfter);
  assert.equal(rejectInputAfter!.value, "别走套路，换轻松日常线");
  assert.equal(rejectDom.doc.activeElement, rejectInputAfter);
  assert.equal(rejectInputAfter!.selectionStart, 4);
  assert.equal(rejectInputAfter!.selectionEnd, 8);
});

test("78. Final Hardening: replan_now soft-cooldown without keep_blank deadlock, cross-speaker legacy group migration (meta + localCand + slim eviction), IME Enter guard on #nde5-reject-input, and KV prefix order for floor/metronome", () => {
  // 1) replan_now vs replan_urgent cooldown separation & zero keep_blank deadlock
  const cfg = { ...createDefaultApiSettings(), brainCooldownTurns: 4 };
  const baseSt = mergeBrainPayload(
    createDefaultState("hard78_replan::1"),
    {
      director_pitch: "夜雨古巷",
      backstage_vault: "暗桩身份",
      sparks: [
        { onstage_spark: "切口一：巷口更夫打更停步", trigger_hint: "静场时" },
        { onstage_spark: "切口二：茶楼二楼落下半截纸鸢", trigger_hint: "抬头时" },
      ],
    },
    2,
    true
  ).state;
  const plotIds = baseSt.macro.sparks.filter((s) => s.sourceType !== "trace").map((s) => s.id);
  assert.equal(plotIds.length, 2);

  // 1a) Inside cooldown (turnsSinceBrain: 2 -> 3 < 4) with remaining sparks: soft + pick 1 plot spark + stays asleep
  const stInCd = structuredClone(baseSt);
  stInCd.micro.turnsSinceBrain = 2;
  const softInCd = applySyncResult(
    stInCd,
    {
      consumed_spark_ids: [],
      fact_line: "二人在檐下试探口风",
      intensity: "calm",
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "准备换新局",
    },
    6,
    0,
    cfg.brainCooldownTurns
  ).state;
  assert.equal(softInCd.micro.lastPartnerWakeDecision, "soft");
  assert.equal(softInCd.micro.nextD0Action, "pick");
  assert.deepEqual(softInCd.micro.nextD0PickIds, [plotIds[0]]);
  const wakeInCd = evaluateBrainWakeup(softInCd, cfg, 6, false);
  assert.equal(wakeInCd.shouldWake, false);
  assert.ok(wakeInCd.reason.includes("冷静发酵保护期"));

  // 1b) Inside cooldown when intensity === "peak": yields stage cleanly as climax silence (no + keep_blank, stays asleep)
  const softPeakInCd = applySyncResult(
    stInCd,
    {
      consumed_spark_ids: [],
      fact_line: "双方拔剑对峙",
      intensity: "peak",
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "高潮后换盒",
    },
    6,
    0,
    cfg.brainCooldownTurns
  ).state;
  assert.equal(softPeakInCd.micro.lastPartnerWakeDecision, "no");
  assert.equal(softPeakInCd.micro.nextD0Action, "keep_blank");
  assert.equal(evaluateBrainWakeup(softPeakInCd, cfg, 6, false).shouldWake, false);

  // 1c) Inside cooldown when all plot sparks are consumed (usableSparks === 0): soft + keep_blank MUST wake (NO deadlock!)
  const softEmptyAmmo = applySyncResult(
    stInCd,
    {
      consumed_spark_ids: plotIds,
      fact_line: "两张切口均已落地消耗",
      intensity: "calm",
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "卡片耗尽请求补给",
    },
    6,
    0,
    cfg.brainCooldownTurns
  ).state;
  assert.equal(softEmptyAmmo.micro.lastPartnerWakeDecision, "soft");
  assert.equal(softEmptyAmmo.micro.nextD0Action, "keep_blank");
  const wakeEmpty = evaluateBrainWakeup(softEmptyAmmo, cfg, 6, false);
  assert.equal(wakeEmpty.shouldWake, true, "soft + keep_blank with 0 usable sparks must NOT deadlock");
  assert.ok(wakeEmpty.reason.includes("用尽"));

  // 1d) Post-cooldown (turnsSinceBrain: 3 -> 4 >= 4) with sparks remaining: soft + keep_blank MUST wake (NO deadlock!)
  const stPostCd = structuredClone(baseSt);
  stPostCd.micro.turnsSinceBrain = 3;
  const softPostCd = applySyncResult(
    stPostCd,
    {
      consumed_spark_ids: [],
      fact_line: "本幕节奏推进成熟",
      intensity: "friction",
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "已满冷静期常规换盒",
    },
    8,
    0,
    cfg.brainCooldownTurns
  ).state;
  assert.equal(softPostCd.micro.lastPartnerWakeDecision, "soft");
  assert.equal(softPostCd.micro.nextD0Action, "keep_blank");
  const wakePostCd = evaluateBrainWakeup(softPostCd, cfg, 8, false);
  assert.equal(wakePostCd.shouldWake, true, "soft + keep_blank after cooldownTurns must NOT deadlock");
  assert.ok(wakePostCd.reason.includes("replan_now"));

  // 1e) Genuine climax_blank post-cooldown (turnsSinceBrain < maxLifespan): nextD0Action=keep_blank + decision="no" MUST stay locked
  const climaxPostCd = applySyncResult(
    stPostCd,
    {
      consumed_spark_ids: [],
      fact_line: "二人深情相拥留白",
      intensity: "peak",
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
    },
    8,
    0,
    cfg.brainCooldownTurns
  ).state;
  assert.equal(climaxPostCd.micro.lastPartnerWakeDecision, "no");
  assert.equal(climaxPostCd.micro.nextD0Action, "keep_blank");
  const wakeClimax = evaluateBrainWakeup(climaxPostCd, cfg, 8, false);
  assert.equal(wakeClimax.shouldWake, false, "Genuine climax_blank must stay locked in immersion silence");
  assert.ok(wakeClimax.reason.includes("climax_blank"));

  // 1f) replan_urgent inside cooldown (turnsSinceBrain: 0 -> 1 < 4): pierces cooldown immediately
  const stEarly = structuredClone(baseSt);
  stEarly.micro.turnsSinceBrain = 0;
  const urgentEarly = applySyncResult(
    stEarly,
    {
      consumed_spark_ids: [],
      fact_line: "角色掀桌直奔码头登船远遁",
      intensity: "friction",
      next_stage_mode: "replan_urgent",
      d0_pick_ids: [],
      brief_for_brain: "场景彻底切换至海船",
    },
    4,
    0,
    cfg.brainCooldownTurns
  ).state;
  assert.equal(urgentEarly.micro.lastPartnerWakeDecision, "urgent");
  assert.equal(urgentEarly.micro.pendingTopologyChange, true);
  assert.equal(urgentEarly.micro.nextD0Action, "keep_blank");
  assert.equal(evaluateBrainWakeup(urgentEarly, cfg, 4, false).shouldWake, true);

  // 2) Legacy group-chat migration across speaker changes (chatMetadata + LAST_ACTIVE_CHAT_SLIM_KEY + legacy localStorage eviction)
  const hashMiniRef = (s: string) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  };
  const fakeStorageMap = new Map<string, string>();
  const fakeLocalStorage = {
    getItem: (k: string) => fakeStorageMap.get(k) ?? null,
    setItem: (k: string, v: string) => { fakeStorageMap.set(k, v); },
    removeItem: (k: string) => { fakeStorageMap.delete(k); },
  };
  const oldSpeakerAKey = `group_chat_mig::${hashMiniRef("旧发言人甲")}`;
  const oldSpeakerCKey = `group_chat_mig::${hashMiniRef("旧发言人丙")}`;
  const curSpeakerBKey = `group_chat_mig::${hashMiniRef("新发言人乙")}`;

  const oldGroupMetaState = mergeBrainPayload(
    createDefaultState(oldSpeakerAKey),
    { director_pitch: "旧群聊元数据", backstage_vault: "旧群秘辛", sparks: [{ onstage_spark: "旧卡", trigger_hint: "时" }] },
    2,
    true
  ).state;
  oldGroupMetaState.updatedAt = 5_000_000;
  oldGroupMetaState.writersRoom.push({ id: "WR_GRP_1", role: "user", content: "群聊旧圆桌", timestamp: 5_000_000 });
  oldGroupMetaState.debugLogs.push({
    id: "LG_1",
    kind: "brain_init",
    timestamp: 5_000_000,
    floor: 2,
    provider: "openai",
    model: "test-model",
    durationMs: 100,
    ok: true,
    estPromptTokens: 100,
    estCompletionTokens: 50,
    systemPromptPreview: "",
    userPromptPreview: "",
    rawResponsePreview: "",
    parsedSummary: "ok",
  });
  oldGroupMetaState.usage.brainCalls = 3;

  // Newer slim backup in LAST_ACTIVE_CHAT_SLIM_KEY saved when a THIRD speaker ("旧发言人丙") was active!
  const newerGroupLocalSlim = structuredClone(oldGroupMetaState);
  newerGroupLocalSlim.chatBindingKey = oldSpeakerCKey;
  newerGroupLocalSlim.macro.directorPitch = "更新的群聊热备";
  newerGroupLocalSlim.updatedAt = 6_000_000;
  fakeLocalStorage.setItem("NDE_V5_LAST_ACTIVE_CHAT_SLIM", JSON.stringify(newerGroupLocalSlim));
  // Stale per-chat legacy localStorage key for current speaker's old key
  fakeLocalStorage.setItem(`NDE_V5_CHAT_SLIM_${curSpeakerBKey}`, JSON.stringify(oldGroupMetaState));

  const groupMetaObj: Record<string, unknown> = { nde_v5_story_ecology: oldGroupMetaState };
  const grpMigOrch = new NdeV5Orchestrator({
    topWindow: { localStorage: fakeLocalStorage } as unknown as Window,
    getSTContext: () => ({
      chatId: "group_chat_mig",
      groupId: "grp_mig",
      name1: "玩家",
      name2: "新发言人乙",
      chat: [
        { is_user: false, mes: "群聊开场" },
        { is_user: true, mes: "继续推进" },
        { is_user: false, mes: "新发言人乙接话" },
      ],
      chatMetadata: groupMetaObj,
    }),
  });
  grpMigOrch.loadStateFromChat();
  assert.equal(grpMigOrch.state.chatBindingKey, "group:grp_mig::group_chat_mig");
  assert.equal(
    grpMigOrch.state.macro.directorPitch,
    "更新的群聊热备",
    "LAST_ACTIVE_CHAT_SLIM_KEY with another old group speaker hash must be accepted and win by newer updatedAt"
  );
  assert.equal(grpMigOrch.state.writersRoom.length, 1, "Cross-speaker group migration must NOT fork or wipe writersRoom");
  assert.equal(grpMigOrch.state.debugLogs.length, 1, "Cross-speaker group migration must NOT fork or wipe debugLogs");
  assert.equal(grpMigOrch.state.usage.brainCalls, 3, "Cross-speaker group migration must NOT wipe usage");
  assert.equal(
    fakeLocalStorage.getItem(`NDE_V5_CHAT_SLIM_${curSpeakerBKey}`),
    null,
    "persistState() after migration must evict legacy CHAT_SLIM_LOCAL_PREFIX key"
  );

  // Cross-chat isolation: unrelated chatId must NEVER match group:grp_mig::group_chat_mig
  const unrelatedCandidate = createDefaultState(`other_chat::${hashMiniRef("新发言人乙")}`);
  unrelatedCandidate.updatedAt = 9_999_999;
  const isolatedWinner = selectBestLoadedStateCandidate({
    metaCand: null,
    extCand: null,
    localCand: unrelatedCandidate,
    bindingKey: "group:grp_mig::group_chat_mig",
    legacyBindingKeys: [curSpeakerBKey],
  });
  assert.equal(isolatedWinner, null, "Unrelated chatId must never be treated as a legacy group match");

  // 3) #nde5-reject-input IME composition Enter guard
  class ImeClassList {
    private s = new Set<string>();
    add(...xs: string[]) { xs.forEach((x) => x && this.s.add(x)); }
    remove(...xs: string[]) { xs.forEach((x) => x && this.s.delete(x)); }
    contains(x: string) { return this.s.has(x); }
    toggle(x: string, f?: boolean) {
      const add = f === undefined ? !this.s.has(x) : Boolean(f);
      if (add) this.s.add(x); else this.s.delete(x);
      return add;
    }
    setFromString(v: string) { this.s = new Set(v.split(/\s+/).filter(Boolean)); }
    toString() { return Array.from(this.s).join(" "); }
  }
  class ImeEl {
    public tagName: string;
    public id = "";
    public classList = new ImeClassList();
    public style: Record<string, string> = {};
    public dataset: Record<string, string> = {};
    public attrs = new Map<string, string>();
    public children: ImeEl[] = [];
    public parentElement: ImeEl | null = null;
    public textContent = "";
    public value = "";
    public selectionStart: number | null = 0;
    public selectionEnd: number | null = 0;
    private listeners = new Map<string, Array<(e: unknown) => void>>();
    private _innerHTML = "";
    public ownerDoc: ImeDoc;
    constructor(tag: string, doc: ImeDoc) {
      this.tagName = tag.toUpperCase();
      this.ownerDoc = doc;
    }
    get className() { return this.classList.toString(); }
    set className(v: string) { this.classList.setFromString(v); }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(html: string) {
      this._innerHTML = html;
      this.children = [];
      if (html.includes('id="nde5-reject-input"')) {
        const inp = new ImeEl("input", this.ownerDoc);
        inp.id = "nde5-reject-input";
        this.appendChild(inp);
      }
    }
    appendChild(child: ImeEl) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
        this.parentElement = null;
      }
    }
    setAttribute(k: string, v: string) {
      if (k === "id") this.id = v;
      if (k === "class") this.className = v;
      this.attrs.set(k, v);
    }
    getAttribute(k: string) { return this.attrs.get(k) ?? null; }
    addEventListener(type: string, fn: (e: unknown) => void) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    removeEventListener() {}
    dispatchEvent(type: string, ev: Record<string, unknown>) {
      for (const fn of this.listeners.get(type) || []) fn(ev);
    }
    focus() { this.ownerDoc.activeElement = this; }
    setSelectionRange(start: number, end: number) { this.selectionStart = start; this.selectionEnd = end; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 420, height: 600, right: 420, bottom: 600 }; }
    compareDocumentPosition() { return 0; }
    contains(node: ImeEl | null): boolean {
      if (!node) return false;
      if (node === this) return true;
      return this.children.some((c) => c.contains(node));
    }
    querySelector(sel: string): ImeEl | null {
      if (sel.startsWith("#")) {
        const id = sel.slice(1);
        const find = (el: ImeEl): ImeEl | null => {
          if (el.id === id) return el;
          for (const c of el.children) {
            const r = find(c);
            if (r) return r;
          }
          return null;
        };
        return find(this);
      }
      return null;
    }
    querySelectorAll() { return []; }
  }
  class ImeDoc {
    public head = new ImeEl("head", this);
    public body = new ImeEl("body", this);
    public activeElement: ImeEl | null = null;
    public defaultView = {
      innerWidth: 1280,
      innerHeight: 800,
      navigator: { userAgent: "Mozilla/5.0" },
      addEventListener() {},
      removeEventListener() {},
      localStorage: fakeLocalStorage,
    };
    createElement(tag: string) { return new ImeEl(tag, this); }
    getElementById(id: string) { return this.body.querySelector(`#${id}`) || this.head.querySelector(`#${id}`); }
    querySelector(sel: string) { return this.body.querySelector(sel); }
    querySelectorAll() { return []; }
    addEventListener() {}
    removeEventListener() {}
  }

  const imeDoc = new ImeDoc();
  const imeOrch = new NdeV5Orchestrator({
    topWindow: imeDoc.defaultView as unknown as Window,
    getSTContext: () => ({
      chatId: "ime_guard_chat",
      name1: "玩家",
      name2: "角色",
      chat: [{ is_user: false, mes: "开场" }],
      chatMetadata: {},
    }),
  });
  imeOrch.state = structuredClone(baseSt);
  imeOrch.uiConfig.panelOpen = true;
  imeOrch.uiConfig.activeTab = "play";
  const submittedReasons: string[] = [];
  imeOrch.rejectAndReplan = async (reason: string) => {
    submittedReasons.push(reason);
    return true;
  };

  const imeUi = new NdeV5PanelUI(imeOrch, imeDoc as unknown as Document);
  (imeUi as unknown as { steerOpen: boolean }).steerOpen = true;
  imeUi.render();
  const imeInput = imeDoc.getElementById("nde5-reject-input")!;
  assert.ok(imeInput);
  imeInput.value = "不要走虐恋线";

  // Composing Enter (isComposing=true) and Safari/WebKit keyCode=229 must NOT submit!
  imeInput.dispatchEvent("keydown", { key: "Enter", isComposing: true, keyCode: 13, preventDefault() {} });
  imeInput.dispatchEvent("keydown", { key: "Enter", isComposing: false, keyCode: 229, preventDefault() {} });
  assert.equal(submittedReasons.length, 0, "IME composing Enter must NOT trigger rejectAndReplan");

  // Confirmed Enter MUST submit!
  let prevented = false;
  imeInput.dispatchEvent("keydown", {
    key: "Enter",
    isComposing: false,
    keyCode: 13,
    preventDefault() { prevented = true; },
  });
  assert.equal(prevented, true);
  assert.deepEqual(submittedReasons, ["不要走虐恋线"]);

  // 4) buildBrainTickPrompt KV prefix order: stable directives/rejected drafts sit ABOVE volatile floor & metronomeLine
  const kvState = structuredClone(baseSt);
  kvState.directives.push({ id: "D1", text: "保持轻悬疑日常节奏", enabled: true, createdAt: Date.now() });
  kvState.macro.rejectedDrafts.push({ summary: "旧版强行抓捕", reason: "太生硬", floor: 4, timestamp: Date.now() });
  const kvHarvest = harvestContext({
    chatId: "kv_order_chat",
    charName: "沈知微",
    userName: "林景",
    charDescription: "南塘刑名师爷。",
    chat: [
      { is_user: false, mes: "初入南塘。" },
      { is_user: true, mes: "先去喝茶。" },
      { is_user: false, mes: "茶馆细雨微凉。" },
    ],
  });
  const kvPrompt = buildBrainTickPrompt(kvHarvest, kvState).userPrompt;
  const idxRejected = kvPrompt.indexOf("废案禁区");
  const idxDirectives = kvPrompt.indexOf("玩家场外愿望与红线钉板");
  const idxFloor = kvPrompt.indexOf("【当前楼层】");
  const idxMetronome = kvPrompt.indexOf("系统节拍器");
  assert.ok(idxRejected > 0 && idxDirectives > idxRejected);
  assert.ok(
    idxFloor > idxDirectives && idxMetronome > idxFloor,
    "Volatile floor and metronomeLine must be placed BELOW stable rejectedDrafts and directives for KV Prefix Cache"
  );
});

test("79. Edge-Case Hardening: slim-mirror latestBrainNotes recovery, group resetChatState legacy cleanup, stable blue-light worldbook KV cache order, transient missing-avatar 1v1 guard, queued measureContextBudget, and inline directive keyCode=229 IME guard", async () => {
  const hashMiniRef = (s: string) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  };

  // 1) selectBestLoadedStateCandidate restores macro.latestBrainNotes when slim mirror wins,
  //    but does NOT resurrect old notes after recordRejectedDraft
  const metaFull = mergeBrainPayload(
    createDefaultState("notes_chat::1"),
    {
      director_pitch: "雨夜茶楼暗桩",
      backstage_vault: "后台真账本",
      sparks: [{ onstage_spark: "掌柜递茶时袖口露印", trigger_hint: "落座时" }],
    },
    4,
    true
  ).state;
  metaFull.macro.latestBrainNotes = "完整幕后推演手记：三股势力正在茶楼交汇……";
  metaFull.updatedAt = 1_000_000;

  const newerSlim = buildSlimBackupState(metaFull);
  newerSlim.micro.nextD0Action = "pick";
  newerSlim.updatedAt = 2_000_000;
  assert.equal(newerSlim.macro.latestBrainNotes, "");

  const recovered = selectBestLoadedStateCandidate({
    metaCand: metaFull,
    extCand: null,
    localCand: newerSlim,
    bindingKey: "notes_chat::1",
  });
  assert.equal(
    recovered?.macro?.latestBrainNotes,
    "完整幕后推演手记：三股势力正在茶楼交汇……",
    "Slim mirror winning by timestamp must recover latestBrainNotes from same-floor chatMetadata"
  );

  // After recordRejectedDraft, latestBrainNotes was intentionally stripped -> must NOT resurrect old notes
  const rejectedSlim = buildSlimBackupState(recordRejectedDraft(metaFull, "太狗血，换轻松线", 4));
  rejectedSlim.updatedAt = 3_000_000;
  const afterReject = selectBestLoadedStateCandidate({
    metaCand: metaFull,
    extCand: null,
    localCand: rejectedSlim,
    bindingKey: "notes_chat::1",
  });
  assert.equal(
    afterReject?.macro?.latestBrainNotes,
    "",
    "Rejected draft slim mirror must NOT resurrect stripped old latestBrainNotes"
  );

  // 2) Group resetChatState clears ALL cross-speaker legacy keys in bucket.chats AND LAST_ACTIVE_CHAT_SLIM_KEY
  const storageMap = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => { storageMap.set(k, v); },
    removeItem: (k: string) => { storageMap.delete(k); },
  };
  const speakerAKey = `group_rst::${hashMiniRef("成员甲")}`;
  const speakerCKey = `group_rst::${hashMiniRef("成员丙")}`;
  const otherChatKey = `other_group_chat::${hashMiniRef("成员甲")}`;
  const fakeExtSettings: Record<string, any> = {
    nde_v5_ecology: {
      chats: {
        [speakerAKey]: createDefaultState(speakerAKey),
        [speakerCKey]: createDefaultState(speakerCKey),
        [otherChatKey]: createDefaultState(otherChatKey),
      },
    },
  };
  const staleActive = createDefaultState(speakerCKey);
  staleActive.macro.directorPitch = "待清除的旧发言人热备";
  mockStorage.setItem("NDE_V5_LAST_ACTIVE_CHAT_SLIM", JSON.stringify(staleActive));

  const grpResetOrch = new NdeV5Orchestrator({
    topWindow: { localStorage: mockStorage } as unknown as Window,
    getSTContext: () => ({
      chatId: "group_rst",
      groupId: "grp_rst",
      name1: "玩家",
      name2: "成员乙",
      chat: [{ is_user: false, mes: "群聊消息" }],
      chatMetadata: {},
      extensionSettings: fakeExtSettings,
    }),
  });
  grpResetOrch.loadStateFromChat();
  grpResetOrch.resetChatState();

  assert.equal(
    Object.prototype.hasOwnProperty.call(fakeExtSettings.nde_v5_ecology.chats, speakerAKey),
    false,
    "resetChatState must delete legacy speaker A key in bucket.chats"
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(fakeExtSettings.nde_v5_ecology.chats, speakerCKey),
    false,
    "resetChatState must delete legacy speaker C key in bucket.chats"
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(fakeExtSettings.nde_v5_ecology.chats, otherChatKey),
    true,
    "resetChatState must NEVER delete unrelated chat keys in bucket.chats"
  );
  const activeAfterReset = JSON.parse(mockStorage.getItem("NDE_V5_LAST_ACTIVE_CHAT_SLIM") || "{}");
  assert.equal(activeAfterReset.chatBindingKey, "group:grp_rst::group_rst");
  assert.equal(activeAfterReset.macro?.directorPitch || "", "");

  // 3) Pure static blue-light worldbook KV Prefix Cache stability:
  //    a constant entry with keywords must NOT jump ahead of earlier constant entries when its key hits,
  //    and huge green-light hits must NOT evict static blue-light constants out of staticText!
  const stableEntries: WorldbookEntryLike[] = [
    {
      name: "常驻一_世界法则",
      content: "大昭历法与三省六部规制，朝堂礼仪严明。",
      constant: true,
      enabled: true,
      __ndeBookSource: "char",
    },
    {
      name: "常驻二_南塘地志",
      keys: ["青龙帮"],
      content: "南塘水网密布，码头分上下两闸，青龙帮盘踞南岸。",
      constant: true,
      enabled: true,
      __ndeBookSource: "char",
    },
    {
      name: "绿灯巨型词条_青龙帮密档",
      keys: ["青龙帮"],
      content: "青龙帮百年密档。".repeat(60),
      enabled: true,
      __ndeBookSource: "char",
    },
  ];
  const wbTurn1 = selectActiveWorldbookLore(stableEntries, "二人在茶馆闲聊今日天气。", 260);
  const wbTurn2 = selectActiveWorldbookLore(stableEntries, "青龙帮夜袭南塘码头！", 260);
  assert.ok(wbTurn1.staticText.includes("常驻一_世界法则"));
  assert.ok(wbTurn1.staticText.includes("常驻二_南塘地志"));
  assert.equal(
    wbTurn2.staticText,
    wbTurn1.staticText,
    "Static blue-light worldbook prefix must remain bit-for-bit identical even when a constant entry's key hits and a huge green-light entry triggers under tight budget"
  );

  // 4) Transient 1v1 load missing ctx.characters must NOT misclassify avatar-keyed chatMetadata as a branch fork
  const avatarKey = `solo_guard::${hashMiniRef("card_alpha.png")}`;
  const savedAvatarState = mergeBrainPayload(
    createDefaultState(avatarKey),
    { director_pitch: "稳定单卡档", backstage_vault: "暗线", sparks: [{ onstage_spark: "切口", trigger_hint: "时" }] },
    2,
    true
  ).state;
  savedAvatarState.updatedAt = 8_000_000;
  savedAvatarState.writersRoom.push({ id: "WR_SOLO_1", role: "user", content: "保住圆桌记录", timestamp: 8_000_000 });
  savedAvatarState.debugLogs.push({
    id: "LG_SOLO_1",
    kind: "brain_init",
    timestamp: 8_000_000,
    floor: 2,
    provider: "openai",
    model: "m",
    durationMs: 50,
    ok: true,
    estPromptTokens: 10,
    estCompletionTokens: 10,
    systemPromptPreview: "",
    userPromptPreview: "",
    rawResponsePreview: "",
  });
  savedAvatarState.usage.brainCalls = 4;

  let charactersReady = false;
  const soloMeta: Record<string, unknown> = { nde_v5_story_ecology: savedAvatarState };
  const soloGuardOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "solo_guard",
      name1: "玩家",
      name2: "改过的显示名",
      characterId: charactersReady ? 0 : undefined,
      characters: charactersReady ? [{ avatar: "card_alpha.png", name: "改过的显示名" }] : undefined,
      chat: [
        { is_user: false, mes: "开场" },
        { is_user: true, mes: "继续" },
        { is_user: false, mes: "回应" },
      ],
      chatMetadata: soloMeta,
    }),
  });
  soloGuardOrch.loadStateFromChat();
  assert.equal(soloGuardOrch.state.chatBindingKey, avatarKey, "Must preserve avatar-anchored bindingKey during transient missing-characters load");
  assert.equal(soloGuardOrch.state.writersRoom.length, 1, "Must NOT wipe writersRoom on transient missing-characters load");
  assert.equal(soloGuardOrch.state.debugLogs.length, 1, "Must NOT wipe debugLogs on transient missing-characters load");
  assert.equal(soloGuardOrch.state.usage.brainCalls, 4, "Must NOT wipe usage on transient missing-characters load");
  assert.equal(soloGuardOrch.ensureActiveChatSynced(), false, "Repeated sync checks while characters are still missing must not reload");
  charactersReady = true;
  assert.equal(soloGuardOrch.ensureActiveChatSynced(), false, "Once characters load, exact avatarKey matches with zero reload");

  // 5) Rapid double toggleIgnoredWorldbook queues a follow-up measureContextBudget pass instead of dropping the 2nd toggle
  let wbFetchCalls = 0;
  let releaseFirstFetch!: () => void;
  const firstFetchGate = new Promise<void>((resolve) => {
    releaseFirstFetch = resolve;
  });
  const rapidOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "rapid_measure_chat",
      name1: "玩家",
      name2: "角色",
      chat: [{ is_user: false, mes: "开场白" }],
      chatMetadata: {},
    }),
    getCharWorldbookNames: () => ({ primary: "主世界书", additional: ["附加书A", "附加书B"] }),
    getWorldbook: async (name: string) => {
      wbFetchCalls += 1;
      if (wbFetchCalls === 1) {
        await firstFetchGate;
      }
      return [{ name: `${name}_词条`, content: "设定内容".repeat(40), constant: true, enabled: true }];
    },
  });
  rapidOrch.loadStateFromChat();
  // Seed lastContextSnapshot so toggleIgnoredWorldbook triggers measureContextBudget()
  rapidOrch.lastContextSnapshot = {
    chatBindingKey: rapidOrch.state.chatBindingKey,
    budgetTokens: 100_000,
    measuredAtFloor: 0,
    measuredAt: Date.now(),
    worldbookChars: 100,
    worldbookActiveCount: 3,
    worldbookCatalogCount: 0,
    worldbookOverflowCount: 0,
    storyChars: 100,
    recentTurnsCount: 1,
    storyDemotedFloors: 0,
    memoryChars: 0,
    memorySources: [],
    charCardChars: 0,
    frameworkChars: 0,
    detectedTags: [],
  };

  rapidOrch.toggleIgnoredWorldbook("附加书A"); // starts in-flight measureContextBudget (paused on firstFetchGate)
  assert.equal(rapidOrch.measuringContext, true);
  rapidOrch.toggleIgnoredWorldbook("附加书B"); // fires while measuringContext === true -> sets pendingContextRemeasure!
  releaseFirstFetch();
  // Drain microtasks/async loop
  for (let i = 0; i < 20 && rapidOrch.measuringContext; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(rapidOrch.measuringContext, false);
  assert.equal(
    rapidOrch.lastContextSnapshot?.worldbookActiveCount,
    1,
    "Queued second measurement pass must reflect BOTH rapid toggles (only 主世界书 active)"
  );
  assert.ok(
    !rapidOrch.apiSettings.ignoredWorldbooks?.includes("主世界书") &&
      rapidOrch.apiSettings.ignoredWorldbooks?.includes("附加书A") &&
      rapidOrch.apiSettings.ignoredWorldbooks?.includes("附加书B"),
    "Both rapid toggles must be persisted"
  );
  // 1st run fetched 主世界书 + 附加书B (2 calls), 2nd queued run fetched only 主世界书 (1 call) => >= 3 fetches
  assert.ok(wbFetchCalls >= 3, `Expected queued second measurement pass to run, got wbFetchCalls=${wbFetchCalls}`);

  // 6) openInlineDirectiveEditor Enter guard ignores keyCode === 229 (Safari/WebKit IME composition)
  const uiSource = readFileSync(new URL("./ui.ts", import.meta.url), "utf8");
  assert.ok(
    uiSource.includes("!e.isComposing && e.keyCode !== 229 && e.key === \"Enter\" && !e.shiftKey"),
    "openInlineDirectiveEditor must guard both !e.isComposing and e.keyCode !== 229 on Enter"
  );
});

test("80. Post-processor Resilience (MVU Extra Parser / 柏宝绘): prose-based timeline guard ignores HTML/image/MVU edits while still catching real swipes/regenerates, and polite ST busy-lock backoff yields cleanly & cancels on swipe", async () => {
  // 1) Pure timeline-guard helper tests
  const storyBody =
    "细雨顺着青瓦滴落，沈知微将半盏温茶推过木桌，眉梢微动，目光停在门外那道模糊的油纸伞影上。";
  const baseSnap = buildAssistantTimelineSnapshot({
    floor: 2,
    swipeId: 0,
    proseExcerpt: extractGameProse(storyBody),
  });

  // 1a) MVU extra parser appends <UpdateVariable> + <status> -> rawLength changes massively, prose unchanged
  const mvuEditedMes = `${storyBody}\n<UpdateVariable>{"stat_data":{"好感":42,"地点":"南塘茶馆"}}</UpdateVariable>\n<status>时间：申时｜天气：细雨</status>`;
  const mvuSnap = buildAssistantTimelineSnapshot({
    floor: 2,
    swipeId: 0,
    proseExcerpt: extractGameProse(mvuEditedMes),
  });
  assert.equal(
    hasAssistantTimelineRewritten(baseSnap, mvuSnap, 2, 2),
    false,
    "MVU extra variable block edits must NOT trigger false reroll discard"
  );

  // 1b) 柏宝绘 inserts Markdown image + HTML figure at TOP and BOTTOM of message
  const baibaoEditedMes = `![雨夜茶馆插图](https://cdn.baibao.test/img_8821.png)\n<figure class="bb-cg"><img src="data:image/png;base64,AAAA1234" /></figure>\n${storyBody}\n![尾图](https://cdn.baibao.test/end.webp)`;
  const baibaoSnap = buildAssistantTimelineSnapshot({
    floor: 2,
    swipeId: 0,
    proseExcerpt: extractGameProse(baibaoEditedMes),
  });
  assert.equal(normalizeProseForTimelineGuard(baibaoSnap!.proseFingerprint), normalizeProseForTimelineGuard(storyBody));
  assert.equal(
    hasAssistantTimelineRewritten(baseSnap, baibaoSnap, 2, 2),
    false,
    "柏宝绘 image/HTML injection at top or bottom must NOT trigger false reroll discard"
  );

  // 1c) Real swipe (swipeId 0 -> 1) MUST trigger discard
  const swipedSnap = buildAssistantTimelineSnapshot({
    floor: 2,
    swipeId: 1,
    proseExcerpt: extractGameProse(storyBody),
  });
  assert.equal(
    hasAssistantTimelineRewritten(baseSnap, swipedSnap, 2, 2),
    true,
    "Real swipeId change MUST still be detected as timeline switch"
  );

  // 1d) Real floor deletion (postFloor < baseFloor) MUST trigger discard
  assert.equal(
    hasAssistantTimelineRewritten(baseSnap, baseSnap, 2, 1),
    true,
    "Floor deletion MUST still be detected"
  );

  // 1e) Real in-place Regenerate (same floor, same swipeId=0, brand-new prose) MUST trigger discard
  const regenSnap = buildAssistantTimelineSnapshot({
    floor: 2,
    swipeId: 0,
    proseExcerpt: extractGameProse(
      "烈日炙烤着北境荒原，铁骑踏碎沙尘呼啸而来，顾将军勒马高喝，命全军结圆阵迎敌。"
    ),
  });
  assert.equal(
    hasAssistantTimelineRewritten(baseSnap, regenSnap, 2, 2),
    true,
    "In-place Regenerate replacing actual story prose MUST still be detected and discarded"
  );

  // 2) End-to-end Orchestrator: runBrain & runMicroSync survive in-flight MVU + 柏宝绘 mutations on chat[floor].mes,
  //    while real in-place Regenerate during flight IS discarded!
  const makeBrainText = (pitch: string) =>
    [
      "===【导演便签】===",
      "卷名：雨夜南塘",
      `当前主调：${pitch}`,
      "隔离方式：时间轴隔离",
      "===【后台底牌与后手】===",
      "暗桩藏身掌柜后院。",
      "===【当期台前风向与引子】===",
      "场域气压：茶馆雨声淅沥，暗流微动",
      "关系与分寸：试探克制，彼此留有余地",
      "1. [就绪] 掌柜端茶时袖口闪过半枚旧印｜姿态指向：装作不经意收回袖口｜语境：落座寒暄时",
    ].join("\n");

  const chatRows: Array<Record<string, any>> = [
    { is_user: false, mes: "开场白：初抵南塘。", swipe_id: 0 },
    { is_user: true, mes: "我走进茶馆坐下。", swipe_id: 0 },
    { is_user: false, mes: storyBody, swipe_id: 0 },
  ];

  let fetchMode: "brain_mvu_edit" | "sync_baibao_edit" | "brain_real_regen" = "brain_mvu_edit";
  let syncFetchCount = 0;
  const orch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "mvu_baibao_resilience",
      name1: "玩家",
      name2: "沈知微",
      chat: chatRows,
      chatMetadata: {},
    }),
    fetchImpl: (async () => {
      if (fetchMode === "brain_mvu_edit") {
        // Simulate MVU + 柏宝绘 mutating chat[2].mes WHILE runBrain is in flight!
        chatRows[2].mes = `![茶馆插图](https://img.test/a.png)\n${storyBody}\n<UpdateVariable>{"stat_data":{"好感":50}}</UpdateVariable>`;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: makeBrainText("雨夜初探") } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (fetchMode === "sync_baibao_edit") {
        syncFetchCount += 1;
        // Simulate another post-processor adding an HTML image wrapper + status tag while Sync is in flight!
        chatRows[2].mes = `<div class="baibao-card"><img src="https://img.test/b.png"/></div>\n${chatRows[2].mes}\n<status>雨势转小</status>`;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    consumed_spark_ids: [],
                    fact_line: "二人在茶馆雨中落座试探",
                    intensity: "calm",
                    next_stage_mode: "play_picks",
                    d0_pick_ids: [orch.state.macro.sparks[0]?.id || "SP_2_1"],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      // brain_real_regen: simulate real in-place Regenerate replacing the prose during Brain flight!
      chatRows[2].mes = "烈日当空，北境烽火骤燃，铁骑破关而入，城头号角震彻四野。";
      return new Response(
        JSON.stringify({ choices: [{ message: { content: makeBrainText("过期旧分支") } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  orch.apiSettings.brain.provider = "openai";
  orch.apiSettings.brain.apiKey = "sk-test";
  orch.apiSettings.brain.model = "gpt-test";
  orch.apiSettings.sync.provider = "openai";
  orch.apiSettings.sync.apiKey = "sk-test";
  orch.apiSettings.sync.model = "gpt-mini";
  orch.loadStateFromChat();

  const brainOk = await orch.runBrain("brain_init", true);
  assert.equal(brainOk, true, "runBrain MUST NOT discard result when MVU + 柏宝绘 edit chat[floor].mes in flight");
  assert.equal(orch.state.macro.initialized, true);
  assert.equal(orch.state.macro.directorPitch, "雨夜初探");

  fetchMode = "sync_baibao_edit";
  const syncOk = await orch.runMicroSync(false);
  assert.equal(syncOk, true, "runMicroSync MUST NOT discard result when 柏宝绘/MVU edit chat[floor].mes in flight");
  assert.equal(syncFetchCount, 1);

  // Calling non-manual runMicroSync again after another rawLength-only tag edit MUST be deduplicated by normalized prose hash
  chatRows[2].mes = `${chatRows[2].mes}\n<!-- post-render-marker-12345 -->`;
  const dupSync = await orch.runMicroSync(false);
  assert.equal(dupSync, false, "Normalized lastSyncedSignature must skip duplicate Sync after raw-only plugin edit");
  assert.equal(syncFetchCount, 1);

  // Real in-place Regenerate during runBrain MUST still discard stale branch output!
  fetchMode = "brain_real_regen";
  const regenBrainOk = await orch.runBrain("brain_tick", true);
  assert.equal(regenBrainOk, false, "Real in-place prose Regenerate during Brain flight MUST still be discarded");
  assert.ok(orch.statusBanner.includes("删楼或重Roll"));
  assert.equal(orch.state.macro.directorPitch, "雨夜初探", "Stale branch pitch must not overwrite live board");

  // 3) Polite ST busy-lock backoff in MESSAGE_RECEIVED (waits for MVU extra model, cancels immediately on MESSAGE_SWIPED)
  const eventBus = new Map<string, Array<(...args: any[]) => void>>();
  let hostBusy = true;
  let backoffSyncRuns = 0;
  let capturedMvuAtSync = "";
  const busyChat: Array<Record<string, any>> = [
    { is_user: false, mes: "开场白。", swipe_id: 0 },
    { is_user: true, mes: "我推门入室。", swipe_id: 0 },
    { is_user: false, mes: storyBody, swipe_id: 0, variables: [{ stat_data: { 好感: 10 } }] },
  ];
  const busyOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "busy_backoff_chat",
      name1: "玩家",
      name2: "沈知微",
      chat: busyChat,
      chatMetadata: {},
    }),
    eventOn: (ev, fn) => {
      const list = eventBus.get(ev) || [];
      list.push(fn);
      eventBus.set(ev, list);
    },
    eventOff: (ev, fn) => {
      eventBus.set(ev, (eventBus.get(ev) || []).filter((f) => f !== fn));
    },
    tavernEvents: {
      MESSAGE_RECEIVED: "message_received",
      MESSAGE_SWIPED: "message_swiped",
    },
    isHostBusy: () => hostBusy,
    postReceivePollIntervalMs: 30,
    postReceiveMaxBusyWaitMs: 1500,
    fetchImpl: (async (_url, init) => {
      backoffSyncRuns += 1;
      const bodyStr = String(init?.body || "");
      capturedMvuAtSync = bodyStr;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  consumed_spark_ids: [],
                  fact_line: "推门入室",
                  intensity: "calm",
                  next_stage_mode: "play_picks",
                  d0_pick_ids: [],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  busyOrch.apiSettings.sync.provider = "openai";
  busyOrch.apiSettings.sync.apiKey = "sk-test";
  busyOrch.apiSettings.sync.model = "gpt-mini";
  busyOrch.loadStateFromChat();
  busyOrch.state = mergeBrainPayload(
    busyOrch.state,
    { director_pitch: "初盘", backstage_vault: "底牌", sparks: [{ onstage_spark: "切口一", trigger_hint: "时" }] },
    1,
    true
  ).state;
  busyOrch.bindTavernEvents();

  // Trigger MESSAGE_RECEIVED while MVU extra model is busy
  for (const fn of eventBus.get("message_received") || []) {
    await fn();
  }
  await new Promise((r) => setTimeout(r, 520));
  assert.equal(backoffSyncRuns, 0, "Sync must wait politely while host generation lock (MVU extra model) is busy");
  assert.ok(busyOrch.statusBanner.includes("等待完成后自动续跑"));

  // MVU finishes, updates floor 2 variables, and releases busy lock -> Sync runs automatically with fresh variables!
  busyChat[2].variables = [{ stat_data: { 好感: 99, 最新状态: "MVU已更新" } }];
  hostBusy = false;
  for (let i = 0; i < 20 && backoffSyncRuns === 0; i++) {
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(backoffSyncRuns, 1, "Sync must run automatically once host busy lock releases");
  assert.ok(capturedMvuAtSync.length > 0);

  // Now verify MESSAGE_SWIPED cancels an active busy-wait backoff immediately!
  busyChat.push({ is_user: true, mes: "下一轮", swipe_id: 0 });
  busyChat.push({ is_user: false, mes: "第四楼的新正文内容，准备测试重Roll打断退避等待。", swipe_id: 0 });
  hostBusy = true;
  for (const fn of eventBus.get("message_received") || []) {
    await fn();
  }
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(backoffSyncRuns, 1);
  // User swipes while still waiting -> cancels timer!
  for (const fn of eventBus.get("message_swiped") || []) {
    await fn(4);
  }
  hostBusy = false;
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(backoffSyncRuns, 1, "MESSAGE_SWIPED must cancel pending busy-wait backoff timer immediately");
  busyOrch.destroy();
});

test("81. Post-Receive Backoff & Media Edge Cases: base64 Markdown image stripped before truncation, #mes_stop prefers getComputedStyle over inline style, and 16s wait guards against duplicate brain_init / setEnabled(false) / stuck wait banner", async () => {
  // 1) Long story (>1100 chars) + huge Markdown base64 image appended at tail MUST NOT corrupt proseExcerpt or trigger false rewrite
  const longProse = Array.from(
    { length: 28 },
    (_, i) =>
      `第${i + 1}段：细雨顺着青瓦缓缓滑落，南塘茶馆内灯火摇曳，沈知微指尖轻叩瓷杯沿，听着街巷深处断续传来的更鼓与油纸伞拂过青石板的声音。`
  ).join("\n");
  assert.ok(longProse.length > 1400, "test prose must exceed fallback excerpt limit");
  const baseExcerpt = buildProseFallbackExcerpt(extractGameProse(longProse), 1100);
  const baseSnap = buildAssistantTimelineSnapshot({ floor: 2, swipeId: 0, proseExcerpt: baseExcerpt });

  const hugeBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAUA" + "QkFTRTY0RGF0YVBhZGRpbmc9".repeat(120);
  const mesWithBase64Md = `${longProse}\n\n![雨夜CG插图](data:image/png;base64,${hugeBase64})`;
  const cleanedProse = extractGameProse(mesWithBase64Md);
  assert.ok(!cleanedProse.includes("data:image"), "extractGameProse must strip inline base64 data URI before truncation");
  assert.ok(!cleanedProse.includes("QkFTRTY0"), "extractGameProse must strip base64 payload completely");
  const afterExcerpt = buildProseFallbackExcerpt(cleanedProse, 1100);
  const afterSnap = buildAssistantTimelineSnapshot({ floor: 2, swipeId: 0, proseExcerpt: afterExcerpt });
  assert.equal(afterExcerpt, baseExcerpt, "Truncated proseExcerpt must be identical before & after Markdown base64 injection");
  assert.equal(
    hasAssistantTimelineRewritten(baseSnap, afterSnap, 2, 2),
    false,
    "Huge Markdown inline base64 image at end of long message MUST NOT trigger false rewrite"
  );

  // 2) isHostGenerationBusy must prioritize getComputedStyle over inline style="display: flex" when CSS hides #mes_stop
  const cssHiddenStopBtn = { style: { display: "flex" } };
  let computedStyleMock = { display: "none", visibility: "visible" };
  const fakeWin = {
    document: {
      getElementById: (id: string) => (id === "mes_stop" ? cssHiddenStopBtn : null),
    },
    getComputedStyle: () => computedStyleMock,
  } as unknown as Window;

  const stopBus = new Map<string, Array<(...args: any[]) => void>>();
  let stopSyncRuns = 0;
  const stopChat: Array<Record<string, any>> = [
    { is_user: false, mes: "开场白。", swipe_id: 0 },
    { is_user: true, mes: "推门。", swipe_id: 0 },
    { is_user: false, mes: "店内灯火通明，掌柜抬头望来。", swipe_id: 0 },
  ];
  const stopOrch = new NdeV5Orchestrator({
    topWindow: fakeWin,
    getSTContext: () => ({
      chatId: "stop_btn_css_override",
      name1: "玩家",
      name2: "沈知微",
      chat: stopChat,
      chatMetadata: {},
    }),
    eventOn: (ev, fn) => {
      const list = stopBus.get(ev) || [];
      list.push(fn);
      stopBus.set(ev, list);
    },
    eventOff: (ev, fn) => {
      stopBus.set(ev, (stopBus.get(ev) || []).filter((f) => f !== fn));
    },
    tavernEvents: { MESSAGE_RECEIVED: "message_received" },
    postReceivePollIntervalMs: 30,
    postReceiveMaxBusyWaitMs: 2500,
    fetchImpl: (async () => {
      stopSyncRuns += 1;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  consumed_spark_ids: [],
                  fact_line: "掌柜抬头望来",
                  intensity: "calm",
                  next_stage_mode: "play_picks",
                  d0_pick_ids: [],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  stopOrch.apiSettings.sync.provider = "openai";
  stopOrch.apiSettings.sync.apiKey = "sk-test";
  stopOrch.apiSettings.sync.model = "gpt-mini";
  stopOrch.loadStateFromChat();
  stopOrch.state = mergeBrainPayload(
    stopOrch.state,
    { director_pitch: "初盘", backstage_vault: "底牌", sparks: [{ onstage_spark: "切口", trigger_hint: "时" }] },
    1,
    true
  ).state;
  stopOrch.bindTavernEvents();

  // Despite inline style.display = "flex", computedStyle.display = "none" (.displayNone !important) -> NOT busy!
  for (const fn of stopBus.get("message_received") || []) {
    await fn();
  }
  for (let i = 0; i < 30 && stopSyncRuns === 0; i++) {
    await new Promise((r) => setTimeout(r, 30));
  }
  assert.equal(stopSyncRuns, 1, "CSS display:none override on #mes_stop must NOT falsely stall Sync");
  assert.ok(!stopOrch.statusBanner.includes("等待完成后自动续跑"));

  // Next floor: computedStyle.visibility = "hidden" with display = "flex" -> ALSO not busy!
  computedStyleMock = { display: "flex", visibility: "hidden" };
  stopChat.push({ is_user: true, mes: "落座。", swipe_id: 0 });
  stopChat.push({ is_user: false, mes: "小二端来一壶热茶，轻声问候。", swipe_id: 0 });
  for (const fn of stopBus.get("message_received") || []) {
    await fn();
  }
  for (let i = 0; i < 30 && stopSyncRuns === 1; i++) {
    await new Promise((r) => setTimeout(r, 30));
  }
  assert.equal(stopSyncRuns, 2, "CSS visibility:hidden on #mes_stop must NOT falsely stall Sync");
  stopOrch.destroy();

  // 3) 16s wait-window races:
  //    (a) manual brain_init during wait prevents duplicate auto brain_init
  //    (b) setEnabled(false) during wait cancels pending timer AND clears wait banner
  //    (c) early-return in runMicroSync (duplicate sig) clears announced wait banner so it never sticks
  const makeValidBrainText = (pitch: string) =>
    [
      "===【导演便签】===",
      "卷名：南塘初夜",
      `当前主调：${pitch}`,
      "隔离方式：时间轴隔离",
      "===【后台底牌与后手】===",
      "后院藏着密信。",
      "===【当期台前风向与引子】===",
      "场域气压：灯影晃动",
      "关系与分寸：试探克制",
      "1. [就绪] 窗外忽起一阵急雨｜姿态指向：抬眼看窗｜语境：寒暄时",
    ].join("\n");

  const raceBus = new Map<string, Array<(...args: any[]) => void>>();
  let raceHostBusy = true;
  let raceBrainCalls = 0;
  let raceSyncCalls = 0;
  const raceChat: Array<Record<string, any>> = [
    { is_user: false, mes: "开场白：初入南塘，街巷寂静无声，唯有茶馆微光摇曳。", swipe_id: 0 },
    { is_user: true, mes: "我推门进去。", swipe_id: 0 },
    { is_user: false, mes: "沈知微抬眸看向来客，指尖微顿，茶香袅袅升起。", swipe_id: 0 },
  ];
  const raceOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "post_receive_race_chat",
      name1: "玩家",
      name2: "沈知微",
      characterId: 0,
      characters: [
        {
          name: "沈知微",
          description:
            "南塘旧城茶馆的年轻东家，表面温润克制，实则暗中替旧部联络四方耳目，擅长在细雨茶烟间以一言半语试探来客底细。",
          personality: "冷静、含蓄、洞察人心",
          scenario: "雨夜南塘茶馆暗流涌动，各方密探齐聚。",
        },
      ],
      chat: raceChat,
      chatMetadata: {},
    }),
    eventOn: (ev, fn) => {
      const list = raceBus.get(ev) || [];
      list.push(fn);
      raceBus.set(ev, list);
    },
    eventOff: (ev, fn) => {
      raceBus.set(ev, (raceBus.get(ev) || []).filter((f) => f !== fn));
    },
    tavernEvents: { MESSAGE_RECEIVED: "message_received" },
    isHostBusy: () => raceHostBusy,
    postReceivePollIntervalMs: 30,
    postReceiveMaxBusyWaitMs: 2500,
    fetchImpl: (async (_url, init) => {
      const bodyStr = String(init?.body || "");
      if (bodyStr.includes("幕后总编剧")) {
        raceBrainCalls += 1;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: makeValidBrainText(`主调${raceBrainCalls}`) } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      raceSyncCalls += 1;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  consumed_spark_ids: [],
                  fact_line: "初见试探",
                  intensity: "calm",
                  next_stage_mode: "play_picks",
                  d0_pick_ids: [],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  raceOrch.apiSettings.brain.provider = "openai";
  raceOrch.apiSettings.brain.apiKey = "sk-test";
  raceOrch.apiSettings.brain.model = "gpt-brain";
  raceOrch.apiSettings.sync.provider = "openai";
  raceOrch.apiSettings.sync.apiKey = "sk-test";
  raceOrch.apiSettings.sync.model = "gpt-sync";
  raceOrch.loadStateFromChat();
  raceOrch.bindTavernEvents();

  // 3a) Uninitialized chat receives MESSAGE_RECEIVED while busy -> user manually runs brain_init during wait!
  for (const fn of raceBus.get("message_received") || []) {
    await fn();
  }
  await new Promise((r) => setTimeout(r, 820));
  assert.equal(raceBrainCalls, 0);
  assert.ok(raceOrch.statusBanner.includes("等待完成后自动续跑"));

  const manualInitOk = await raceOrch.runBrain("brain_init", true);
  assert.equal(manualInitOk, true);
  assert.equal(raceBrainCalls, 1);
  // Release host busy lock -> old pending init timer must have been cancelled (no 2nd brain_init!)
  raceHostBusy = false;
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(raceBrainCalls, 1, "Manual brain_init during wait must prevent duplicate auto brain_init");
  // Direct non-manual brain_init on already-initialized state must also no-op
  const dupAutoInit = await raceOrch.runBrain("brain_init", false);
  assert.equal(dupAutoInit, false);
  assert.equal(raceBrainCalls, 1);

  // 3b) setEnabled(false) during busy-wait must cancel timer AND clear wait banner immediately
  raceHostBusy = true;
  for (const fn of raceBus.get("message_received") || []) {
    await fn();
  }
  await new Promise((r) => setTimeout(r, 520));
  assert.equal(raceSyncCalls, 0);
  assert.ok(raceOrch.statusBanner.includes("等待完成后自动续跑"));
  raceOrch.setEnabled(false);
  assert.equal(raceOrch.statusBanner, "", "setEnabled(false) must immediately clear pending busy-wait banner");
  raceHostBusy = false;
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(raceSyncCalls, 0, "setEnabled(false) during wait must prevent background Sync after host unlocks");

  // 3c) Early-return in runMicroSync (already-synced signature) after busy-wait must clear wait banner cleanly
  raceOrch.setEnabled(true);
  const firstSyncOk = await raceOrch.runMicroSync(false);
  assert.equal(firstSyncOk, true);
  assert.equal(raceSyncCalls, 1);

  // Trigger MESSAGE_RECEIVED again on the EXACT SAME already-synced floor while host is busy
  raceHostBusy = true;
  for (const fn of raceBus.get("message_received") || []) {
    await fn();
  }
  await new Promise((r) => setTimeout(r, 520));
  assert.ok(raceOrch.statusBanner.includes("等待完成后自动续跑"));
  // Release busy lock -> runMicroSync(false) hits duplicate-sig early return -> banner MUST clear!
  raceHostBusy = false;
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(raceSyncCalls, 1, "Duplicate signature must early-return without calling Sync API");
  assert.equal(
    raceOrch.statusBanner,
    "",
    "Wait banner MUST clear when post-wait runMicroSync hits an early-return path"
  );
  raceOrch.destroy();
});

test("Proposal 2: @D0 pressure levels, auto escalation, unified d0RespectClimaxBlank, Sync physical gating, and orchestrator live recompile", async () => {
  // 1) Defaults & mergeApiSettings validation
  const defApi = createDefaultApiSettings();
  assert.equal(defApi.d0PressureMode, "auto");
  assert.equal(defApi.d0RespectClimaxBlank, true);

  const subtlePreserved = mergeApiSettings(
    { ...defApi, d0PressureMode: "subtle" },
    defApi
  );
  assert.equal(subtlePreserved.d0PressureMode, "subtle");

  const validMerged = mergeApiSettings(
    { ...defApi, d0PressureMode: "assertive", d0RespectClimaxBlank: false },
    defApi
  );
  assert.equal(validMerged.d0PressureMode, "assertive");
  assert.equal(validMerged.d0RespectClimaxBlank, false);

  const autoMerged = mergeApiSettings(
    { ...defApi, d0PressureMode: "auto", d0RespectClimaxBlank: true },
    defApi
  );
  assert.equal(autoMerged.d0PressureMode, "auto");

  const invalidMerged = mergeApiSettings(
    { ...defApi, d0PressureMode: "force_hijack" as any },
    defApi
  );
  assert.equal(invalidMerged.d0PressureMode, "auto");

  // 2) compileAdvisoryCompass across 3 pressure modes + auto + invariants
  let st = createDefaultState("proposal2_compass::1");
  st.macro.initialized = true;
  st.macro.directorPitch = "雨夜古刹暂避风头";
  st.macro.arcWave = {
    volumeNumber: 1,
    volumeTitle: "雨夜试探",
    dramaticQuestion: "她是否会交出半块符牌",
    tidalPhase: "rising",
    readinessNotes: "",
    nextHorizonHint: "",
    nonSpoilerGuard: "保持彼此礼貌试探的分寸",
  };
  st.macro.backstageVault = "SECRET_VAULT_NEVER_LEAK_P2";
  st.macro.sparks = [
    {
      id: "SP_MAIN",
      sourceType: "seed",
      sourceId: "S1",
      urgency: "ready",
      onstage_spark: "檐角铜铃无风自响，门外青石板上多出一双湿漉漉的草鞋印",
      trigger_hint: "对话出现短暂停顿时",
      characterStance: "她指尖按住茶盏边缘，视线扫向门缝",
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
    {
      id: "SP_LOW",
      sourceType: "thread",
      sourceId: "T1",
      urgency: "casual",
      onstage_spark: "灶台炭火轻轻爆出一粒火星",
      trigger_hint: "日常闲聊时",
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
    {
      id: "SP_TRACE",
      sourceType: "trace",
      sourceId: "TR1",
      urgency: "brewing",
      onstage_spark: "窗棂角落卡着半片带着焦痕的干枫叶",
      trigger_hint: "目光掠过窗边时",
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
  ];
  st.micro.nextD0Action = "pick";
  st.micro.nextD0PickIds = ["SP_MAIN", "SP_TRACE"];
  st.micro.nextD0PickId = "SP_MAIN";
  st.micro.lastD0Pressure = "guided";
  st.micro.lastD0PressureReason = "连续观望需轻推场外动静";

  const subtleOut = compileAdvisoryCompass(st, { d0PressureMode: "subtle" });
  assert.equal(subtleOut.effectivePressure, "subtle");
  assert.ok(subtleOut.d0Text.includes(`<director_guidance version="5.0" mode="advisory_compass">`));
  assert.ok(subtleOut.d0Text.includes("💡【台前当轮切口（勿打断玩家当下焦点）】"));
  assert.ok(subtleOut.d0Text.includes("[可选切口 | 适用时机:"));

  const guidedOut = compileAdvisoryCompass(st, { d0PressureMode: "guided" });
  assert.equal(guidedOut.effectivePressure, "guided");
  assert.ok(guidedOut.d0Text.includes(`<director_guidance version="5.0" mode="active_direction">`));
  assert.ok(guidedOut.d0Text.includes("绝不替玩家做决定或代写台词"));
  assert.ok(guidedOut.d0Text.includes("💡【本轮推荐落点（顺势编织·勿抢玩家主控权）】"));
  assert.ok(guidedOut.d0Text.includes("[推荐落点 | 适用时机:"));

  const assertiveOut = compileAdvisoryCompass(st, { d0PressureMode: "assertive" });
  assert.equal(assertiveOut.effectivePressure, "assertive");
  assert.ok(assertiveOut.d0Text.includes(`<director_guidance version="5.0" mode="director_push">`));
  assert.ok(assertiveOut.d0Text.includes("严禁替玩家做决定、代写台词或剥夺操控权"));
  assert.ok(
    assertiveOut.d0Text.includes("💡【本轮核心切口与实质推进（实质落地·仅推世界与NPC主动性）】")
  );
  assert.ok(assertiveOut.d0Text.includes("[核心推进 | 适用时机:"));

  for (const out of [subtleOut, guidedOut, assertiveOut]) {
    assert.ok(out.d0Text.includes("🍃【低重力背景微痕（仅此一轮·点到即止）】"));
    assert.ok(!out.d0Text.includes("伏笔"));
    assert.ok(!out.d0Text.includes("埋线"));
    assert.ok(!out.d0Text.includes("SECRET_VAULT_NEVER_LEAK_P2"));
    assert.ok(!out.d0Text.includes("连续观望需轻推场外动静"));
  }

  // Auto mode tracks lastD0Pressure and downgrades to subtle on explicit player directive
  const autoGuidedOut = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
  assert.equal(autoGuidedOut.effectivePressure, "guided");
  assert.ok(autoGuidedOut.d0Text.includes(`mode="active_direction"`));

  const autoExplicitOut = compileAdvisoryCompass(st, {
    d0PressureMode: "auto",
    hasExplicitDirectorNote: true,
  });
  assert.equal(autoExplicitOut.effectivePressure, "subtle");
  assert.equal(autoExplicitOut.stagedTraceId, null);
  assert.ok(autoExplicitOut.d0Text.includes(`mode="advisory_compass"`));

  // 3) Unified d0RespectClimaxBlank (Sync-time + mid-turn + preservation of manual & replan)
  const hCtx = harvestContext({
    chatId: "proposal2_sync_chat",
    charName: "沈知微",
    userName: "玩家",
    chat: [
      { is_user: false, mes: "雨声渐密，茶香弥漫。" },
      { is_user: true, mes: "我静静握住她的手。" },
      { is_user: false, mes: "<game>她轻轻回握指尖，没有抽回。</game>" },
    ],
  });

  // Fixed mode + respectClimaxBlank=true -> Sync climax_blank holds blank even under assertive @D0
  const syncRespectClimax = applySyncResult(
    st,
    {
      fact_line: "两人握紧彼此手指",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "peak",
      scene_shifted: false,
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    4,
    0,
    5,
    { d0PressureMode: "assertive", d0RespectClimaxBlank: true }
  ).state;
  assert.equal(syncRespectClimax.micro.nextD0Action, "keep_blank");
  const climaxBlockedCompass = compileAdvisoryCompass(syncRespectClimax, {
    d0PressureMode: "assertive",
    d0RespectClimaxBlank: true,
  });
  assert.deepEqual(climaxBlockedCompass.selectedSparkIds, []);
  assert.ok(climaxBlockedCompass.d0Text.includes(`mode="advisory_compass"`));

  // Mid-turn toggle d0RespectClimaxBlank=false penetrates Sync climax_blank and falls back to top plot spark & subtle in auto
  const climaxStateWithAutoGuided = {
    ...syncRespectClimax,
    micro: {
      ...syncRespectClimax.micro,
      lastD0Pressure: "guided" as const,
      lastD0PressureReason: "测试穿透回落",
    },
  };
  const kbMidTurn = getKeepBlankState(climaxStateWithAutoGuided, { d0RespectClimaxBlank: false });
  assert.equal(kbMidTurn.isClimaxBlank, true);
  assert.equal(kbMidTurn.isManualKeepBlank, false);
  assert.equal(kbMidTurn.isReplanKeepBlank, false);
  assert.equal(kbMidTurn.isKeepBlank, false);
  assert.equal(
    resolveEffectiveD0Pressure(climaxStateWithAutoGuided, {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: false,
    }),
    "subtle"
  );
  const penetratedCompass = compileAdvisoryCompass(climaxStateWithAutoGuided, {
    d0PressureMode: "auto",
    d0RespectClimaxBlank: false,
  });
  assert.equal(penetratedCompass.effectivePressure, "subtle");
  assert.deepEqual(penetratedCompass.selectedSparkIds, ["SP_MAIN"]);

  // Sync-time d0RespectClimaxBlank=false overrides climax_blank, play_picks peak empty, and softHeldByCooldown && peak
  const syncBypassClimax = applySyncResult(
    st,
    {
      fact_line: "气氛炙热但关闭了高潮让戏",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "peak",
      scene_shifted: false,
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    4,
    0,
    5,
    { d0PressureMode: "guided", d0RespectClimaxBlank: false }
  ).state;
  assert.equal(syncBypassClimax.micro.nextD0Action, "pick");
  assert.deepEqual(syncBypassClimax.micro.nextD0PickIds, ["SP_MAIN"]);

  const syncBypassPeakEmpty = applySyncResult(
    st,
    {
      fact_line: "高潮选空时同样补首顺位切口",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "peak",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    4,
    0,
    5,
    { d0PressureMode: "subtle", d0RespectClimaxBlank: false }
  ).state;
  assert.equal(syncBypassPeakEmpty.micro.nextD0Action, "pick");
  assert.deepEqual(syncBypassPeakEmpty.micro.nextD0PickIds, ["SP_MAIN"]);

  const syncCooldownPeakBypass = applySyncResult(
    { ...st, micro: { ...st.micro, turnsSinceBrain: 1 } },
    {
      fact_line: "冷静期内高潮常规换盒请求被关闭让戏穿透",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "peak",
      scene_shifted: false,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: "事件已落定",
    },
    4,
    0,
    5,
    { d0PressureMode: "subtle", d0RespectClimaxBlank: false }
  ).state;
  assert.equal(syncCooldownPeakBypass.micro.nextD0Action, "pick");
  assert.deepEqual(syncCooldownPeakBypass.micro.nextD0PickIds, ["SP_MAIN"]);

  // Manual empty & replan silence MUST remain blank even when d0RespectClimaxBlank=false
  const manualEmptyState = {
    ...st,
    micro: {
      ...st.micro,
      nextD0Action: "keep_blank" as const,
      nextD0PickIds: [],
      nextD0PickId: "",
      nextD0Reason: "玩家手动清空下轮预推",
      lastPartnerWakeDecision: "no" as const,
    },
  };
  assert.equal(getKeepBlankState(manualEmptyState, { d0RespectClimaxBlank: false }).isManualKeepBlank, true);
  assert.equal(getKeepBlankState(manualEmptyState, { d0RespectClimaxBlank: false }).isKeepBlank, true);
  assert.deepEqual(
    compileAdvisoryCompass(manualEmptyState, { d0PressureMode: "assertive", d0RespectClimaxBlank: false })
      .selectedSparkIds,
    []
  );

  const replanBlankState = {
    ...st,
    micro: {
      ...st.micro,
      nextD0Action: "keep_blank" as const,
      nextD0PickIds: [],
      nextD0PickId: "",
      nextD0Reason: "准备换盒让戏",
      lastPartnerWakeDecision: "urgent" as const,
    },
  };
  assert.equal(getKeepBlankState(replanBlankState, { d0RespectClimaxBlank: false }).isReplanKeepBlank, true);
  assert.equal(getKeepBlankState(replanBlankState, { d0RespectClimaxBlank: false }).isKeepBlank, true);
  assert.deepEqual(
    compileAdvisoryCompass(replanBlankState, { d0PressureMode: "assertive", d0RespectClimaxBlank: false })
      .selectedSparkIds,
    []
  );

  // 4) buildSyncPrompt physical gating (auto d0_pressure + climax note + V5.3.1 sparse L0 gating)
  const syncFixedPrompt = buildSyncPrompt(hCtx, st, {
    d0PressureMode: "subtle",
    d0RespectClimaxBlank: true,
  });
  assert.ok(!syncFixedPrompt.systemPrompt.includes("d0_pressure"));
  assert.ok(!syncFixedPrompt.systemPrompt.includes("d0_pressure_reason"));
  assert.ok(!syncFixedPrompt.systemPrompt.includes("已关闭「高潮/温存自动让戏」"));
  assert.ok(!syncFixedPrompt.userPrompt.includes("【当前潮汐阶段】"));
  assert.ok(!syncFixedPrompt.systemPrompt.includes("clock_ticks"));
  assert.ok(!syncFixedPrompt.systemPrompt.includes("recovered_facts"));
  assert.ok(syncFixedPrompt.userPrompt.includes("请仅返回严格合法 JSON"));

  const syncFixedNoClimaxPrompt = buildSyncPrompt(hCtx, st, {
    d0PressureMode: "guided",
    d0RespectClimaxBlank: false,
  });
  assert.ok(syncFixedNoClimaxPrompt.systemPrompt.includes("已关闭「高潮/温存自动让戏」"));
  assert.ok(!syncFixedNoClimaxPrompt.systemPrompt.includes("d0_pressure"));
  assert.ok(syncFixedNoClimaxPrompt.userPrompt.includes("请仅返回严格合法 JSON"));

  const syncAutoPrompt = buildSyncPrompt(hCtx, st, {
    d0PressureMode: "auto",
    d0RespectClimaxBlank: true,
  });
  assert.ok(syncAutoPrompt.systemPrompt.includes("d0_pressure"));
  assert.ok(syncAutoPrompt.systemPrompt.includes("d0_pressure_reason"));
  assert.ok(syncAutoPrompt.userPrompt.includes("【当前潮汐阶段】"));
  assert.ok(syncAutoPrompt.userPrompt.includes("请仅返回严格合法 JSON"));

  // 5) applySyncResult auto d0_pressure + mergeBrainPayload reset + diagnostic markdown
  const autoApplied = applySyncResult(
    st,
    {
      fact_line: "玩家简短应声，局面需要外部主动抛球",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "friction",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_MAIN"],
      brief_for_brain: "",
      d0_pressure: "assertive",
      d0_pressure_reason: "连续观望需主动破局",
    },
    5,
    0,
    5,
    { d0PressureMode: "auto", d0RespectClimaxBlank: true }
  ).state;
  assert.equal(autoApplied.micro.lastD0Pressure, "assertive");
  assert.equal(autoApplied.micro.lastD0PressureReason, "连续观望需主动破局");

  const diagMd = buildDiagnosticReportMarkdown({
    state: autoApplied,
    apiSettings: {
      ...defApi,
      d0PressureMode: "auto",
      d0RespectClimaxBlank: false,
    },
    lastD0Text: "",
    charName: "沈知微",
    userName: "玩家",
  });
  assert.ok(diagMd.includes("@D0 侵入度"));
  assert.ok(diagMd.includes("assertive"));
  assert.ok(diagMd.includes("连续观望需主动破局"));

  const resetOnNonPlayPicks = applySyncResult(
    autoApplied,
    {
      fact_line: "转入高潮静默",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "peak",
      scene_shifted: false,
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
      brief_for_brain: "",
      d0_pressure: "assertive",
      d0_pressure_reason: "不应保留",
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", d0RespectClimaxBlank: true }
  ).state;
  assert.equal(resetOnNonPlayPicks.micro.lastD0Pressure, "subtle");
  assert.equal(resetOnNonPlayPicks.micro.lastD0PressureReason, "");

  const resetOnFixedMode = applySyncResult(
    autoApplied,
    {
      fact_line: "固定档下覆盖归零",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "friction",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_MAIN"],
      brief_for_brain: "",
      d0_pressure: "assertive",
      d0_pressure_reason: "固定档忽略",
    },
    6,
    0,
    5,
    { d0PressureMode: "guided", d0RespectClimaxBlank: true }
  ).state;
  assert.equal(resetOnFixedMode.micro.lastD0Pressure, "subtle");
  assert.equal(resetOnFixedMode.micro.lastD0PressureReason, "");

  const resetOnBrainMerge = mergeBrainPayload(
    autoApplied,
    { director_pitch: "新一盒开卷" },
    7,
    false
  ).state;
  assert.equal(resetOnBrainMerge.micro.lastD0Pressure, "subtle");
  assert.equal(resetOnBrainMerge.micro.lastD0PressureReason, "");

  // 6) Orchestrator live recompile, manual unpick on overridden climax, and Sync failure reset
  const p2Chat: Array<Record<string, any>> = [
    { is_user: false, mes: "雨夜茶馆灯火昏黄。", swipe_id: 0 },
    { is_user: true, mes: "我推门入座。", swipe_id: 0 },
    { is_user: false, mes: "沈知微递来一杯热茶。", swipe_id: 0 },
  ];
  let failSyncFetch = false;
  const p2Orch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "proposal2_orch_chat",
      name1: "玩家",
      name2: "沈知微",
      characterId: 0,
      characters: [{ name: "沈知微", description: "茶馆东家" }],
      chat: p2Chat,
      chatMetadata: {},
    }),
    fetchImpl: (async () => {
      if (failSyncFetch) {
        return new Response("upstream error", { status: 500 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "{}" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch,
  });
  p2Orch.apiSettings.brain.provider = "openai";
  p2Orch.apiSettings.brain.apiKey = "sk-test";
  p2Orch.apiSettings.brain.model = "gpt-brain";
  p2Orch.apiSettings.sync.provider = "openai";
  p2Orch.apiSettings.sync.apiKey = "sk-test";
  p2Orch.apiSettings.sync.model = "gpt-sync";
  p2Orch.loadStateFromChat();
  p2Orch.state = applySyncResult(
    mergeBrainPayload(
      p2Orch.state,
      {
        director_pitch: "雨夜试探",
        sparks: [
          {
            id: "SP_ORCH_1",
            onstage_spark: "门环忽被叩响三下，湿冷夜风灌进大堂",
            trigger_hint: "静场间隙",
            urgency: "ready",
          },
        ],
      },
      2,
      true
    ).state,
    {
      fact_line: "高潮静默暂不递牌",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "peak",
      scene_shifted: false,
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    2,
    0,
    5,
    { d0PressureMode: "subtle", d0RespectClimaxBlank: true }
  ).state;
  p2Orch.syncBridgeToTavern(false);
  assert.ok(p2Orch.lastD0Text.includes(`mode="advisory_compass"`));
  assert.ok(p2Orch.lastD0Text.includes("高潮、亲密温存、日常沉浸或换盒让戏窗口"));

  // Updating pressure mode + turning off d0RespectClimaxBlank immediately recompiles @D0
  p2Orch.updateApiSettings({
    ...p2Orch.apiSettings,
    d0PressureMode: "assertive",
    d0RespectClimaxBlank: false,
  });
  assert.ok(p2Orch.lastD0Text.includes(`mode="director_push"`));
  assert.ok(p2Orch.lastD0Text.includes("[核心推进"));

  // Manual unpick during overridden Sync climax_blank settles to manual keep_blank (never resurrects fallback spark)
  p2Orch.toggleManualPickSpark("SP_ORCH_1");
  assert.equal(p2Orch.state.micro.nextD0Action, "keep_blank");
  assert.equal(p2Orch.state.micro.nextD0Reason, "玩家手动清空下轮预推");
  assert.ok(p2Orch.lastD0Text.includes("高潮、亲密温存、日常沉浸或换盒让戏窗口"));
  assert.ok(!p2Orch.lastD0Text.includes("[核心推进"));

  // Sync API degradation resets dynamic auto pressure fields
  p2Orch.updateApiSettings({
    ...p2Orch.apiSettings,
    d0PressureMode: "auto",
    d0RespectClimaxBlank: true,
  });
  p2Orch.state.micro.lastD0Pressure = "assertive";
  p2Orch.state.micro.lastD0PressureReason = "上一轮旧理由";
  p2Chat.push({ is_user: true, mes: "继续观望。", swipe_id: 0 });
  p2Chat.push({ is_user: false, mes: "茶香渐散。", swipe_id: 0 });
  failSyncFetch = true;
  const okAfterFail = await p2Orch.runMicroSync(true);
  assert.equal(okAfterFail, false);
  assert.equal(p2Orch.state.micro.lastD0Pressure, "subtle");
  assert.equal(p2Orch.state.micro.lastD0PressureReason, "");
  p2Orch.destroy();
});

test("Proposal 2 Audit Fixes: climax_blank empty-box wakeup, auto peak pressure consistency, readyClock exclusion on climax override, and full-mode explicit directive soft-yield", () => {
  const baseApi = createDefaultApiSettings();
  let st = createDefaultState("p2_audit_fixes::1");
  st.macro.initialized = true;
  st.macro.arcWave = {
    volumeNumber: 1,
    volumeTitle: "雨夜暗涌",
    dramaticQuestion: "谁会先亮出底牌",
    tidalPhase: "peak",
    readinessNotes: "",
    nextHorizonHint: "",
    nonSpoilerGuard: "保持克制试探",
  };
  st.macro.sparks = [
    {
      id: "SP_LAST",
      sourceType: "seed",
      sourceId: "S1",
      urgency: "ready",
      onstage_spark: "门外马蹄声骤停",
      trigger_hint: "静场间隙",
      shownCount: 1,
      status: "available",
      createdFloor: 2,
    },
  ];
  st.macro.clocks = [
    {
      id: "CLK_LEGACY",
      title: "旧倒计时",
      progress: 3,
      maxSteps: 3,
      onstage_sign: "远方钟楼敲响三下子时梆子",
      trigger_hint: "夜深时",
      secret_consequence: "LEGACY_SECRET",
      status: "ready",
    },
  ];
  st.micro.turnsSinceBrain = 2;

  // Fix 1a: d0RespectClimaxBlank=false + climax_blank + last plot spark just consumed -> MUST wake Brain (no deadlock)
  const emptyClimax = applySyncResult(
    st,
    {
      fact_line: "最后一张切口已演完，场面进入白热高潮",
      consumed_spark_ids: ["SP_LAST"],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "peak",
      scene_shifted: false,
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    6,
    0,
    5,
    { d0PressureMode: "guided", d0RespectClimaxBlank: false }
  ).state;
  assert.equal(emptyClimax.micro.lastPartnerWakeDecision, "soft");
  const wakeAfterEmptyClimax = evaluateBrainWakeup(
    emptyClimax,
    { ...baseApi, brainTriggerMode: "auto", d0RespectClimaxBlank: false },
    6,
    false
  );
  assert.equal(wakeAfterEmptyClimax.shouldWake, true);
  assert.equal(wakeAfterEmptyClimax.kind, "brain_tick");

  // Fix 1b: Existing Sync climax_blank (recorded while respect=true) is bypassed by evaluateBrainWakeup
  // once user turns d0RespectClimaxBlank=false, whereas explicit manual keep_blank still holds!
  const syncedWithRespect = applySyncResult(
    st,
    {
      fact_line: "开启让戏时进入高潮静默并消耗最后一张卡",
      consumed_spark_ids: ["SP_LAST"],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "peak",
      scene_shifted: false,
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    6,
    0,
    5,
    { d0PressureMode: "subtle", d0RespectClimaxBlank: true }
  ).state;
  assert.equal(syncedWithRespect.micro.nextD0Action, "keep_blank");
  assert.equal(syncedWithRespect.micro.lastPartnerWakeDecision, "no");
  assert.equal(
    evaluateBrainWakeup(
      syncedWithRespect,
      { ...baseApi, brainTriggerMode: "auto", d0RespectClimaxBlank: true },
      6,
      false
    ).shouldWake,
    false
  );
  assert.equal(
    evaluateBrainWakeup(
      syncedWithRespect,
      { ...baseApi, brainTriggerMode: "auto", d0RespectClimaxBlank: false },
      6,
      false
    ).shouldWake,
    true
  );

  const manualEmptyStillHolds = {
    ...syncedWithRespect,
    micro: {
      ...syncedWithRespect.micro,
      nextD0Action: "keep_blank" as const,
      nextD0Reason: "玩家手动清空下轮预推",
      lastPartnerWakeDecision: "no" as const,
    },
  };
  assert.equal(
    evaluateBrainWakeup(
      manualEmptyStillHolds,
      { ...baseApi, brainTriggerMode: "auto", d0RespectClimaxBlank: false },
      6,
      false
    ).shouldWake,
    false,
    "Manual empty keep_blank must still hold Brain wakeup even when d0RespectClimaxBlank=false"
  );

  // Fix 2a: auto + peak + play_picks + assertive MUST stay assertive (never inverted to softer when respect=false)
  const autoPeakPlay = applySyncResult(
    st,
    {
      fact_line: "洪峰破局由NPC主动出招",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "peak",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_LAST"],
      brief_for_brain: "",
      d0_pressure: "assertive",
      d0_pressure_reason: "洪峰破局由NPC主动出招",
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", d0RespectClimaxBlank: false }
  ).state;
  assert.equal(autoPeakPlay.micro.lastD0Pressure, "assertive");
  assert.equal(autoPeakPlay.micro.lastD0PressureReason, "洪峰破局由NPC主动出招");

  // Fix 2b: Forced downgrade on climax_blank override / cooldown peak fallback MUST overwrite conflicting aggressive reason
  const forcedDowngradeClimax = applySyncResult(
    st,
    {
      fact_line: "高潮穿透强制降档",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "peak",
      scene_shifted: false,
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
      brief_for_brain: "",
      d0_pressure: "assertive",
      d0_pressure_reason: "洪峰破局由NPC主动出招",
    },
    6,
    0,
    5,
    { d0PressureMode: "auto", d0RespectClimaxBlank: false }
  ).state;
  assert.equal(forcedDowngradeClimax.micro.lastD0Pressure, "subtle");
  assert.equal(forcedDowngradeClimax.micro.lastD0PressureReason, "高潮/温存期降档轻托");

  // Fix 3: Mid-turn climax_blank override MUST NOT piggyback a legacy readyClock alongside the fallback spark
  const climaxWithSpark = applySyncResult(
    st,
    {
      fact_line: "开启让戏时保留卡并静默",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "peak",
      scene_shifted: false,
      next_stage_mode: "climax_blank",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    6,
    0,
    5,
    { d0PressureMode: "subtle", d0RespectClimaxBlank: true }
  ).state;
  const overrideCompass = compileAdvisoryCompass(climaxWithSpark, {
    d0PressureMode: "guided",
    d0RespectClimaxBlank: false,
  });
  assert.deepEqual(overrideCompass.selectedSparkIds, ["SP_LAST"]);
  assert.ok(!overrideCompass.d0Text.includes("远方钟楼敲响三下子时梆子"));
  assert.ok(!overrideCompass.d0Text.includes("[外界已就绪"));

  // Fix 4: Fixed guided & assertive modes soft-yield to subtle for the single turn when player gives explicit directive
  const pickState = {
    ...st,
    micro: {
      ...st.micro,
      nextD0Action: "pick" as const,
      nextD0PickIds: ["SP_LAST"],
      nextD0PickId: "SP_LAST",
    },
  };
  for (const fixedMode of ["guided", "assertive"] as const) {
    const withNote = compileAdvisoryCompass(pickState, {
      d0PressureMode: fixedMode,
      hasExplicitDirectorNote: true,
    });
    assert.equal(withNote.effectivePressure, "subtle");
    assert.ok(withNote.d0Text.includes(`mode="advisory_compass"`));
    assert.ok(withNote.d0Text.includes("【⚡ 玩家本轮显式指令最高优先】"));
    assert.ok(!withNote.d0Text.includes(`mode="director_push"`));
    assert.ok(!withNote.d0Text.includes(`mode="active_direction"`));

    const withoutNote = compileAdvisoryCompass(pickState, {
      d0PressureMode: fixedMode,
      hasExplicitDirectorNote: false,
    });
    assert.equal(withoutNote.effectivePressure, fixedMode);
  }
});

test("Landing Pipeline & World Gravity: split plot(6)/trace(1) caps never evict trace, worldGravity flows end-to-end with zero noise when empty, and Brain prompt stays within Constitution budget", () => {
  // 1) enforceSlotCaps splits plot sparks (max 6) and trace cards (max 1) so 7+ plots NEVER evict the trace card
  assert.equal(SLOT_CAPS.MAX_AVAILABLE_PLOT_SPARKS, 6);
  assert.equal(SLOT_CAPS.MAX_AVAILABLE_TRACE_SPARKS, 1);

  const stCap = createDefaultState("split_caps::1");
  stCap.macro.sparks = [
    ...Array.from({ length: 8 }, (_, i) => ({
      id: `SP_P_${i + 1}`,
      sourceType: "thread" as const,
      sourceId: `T${i + 1}`,
      urgency: (i < 2 ? "ready" : "brewing") as "ready" | "brewing",
      onstage_spark: `剧情切口 #${i + 1}`,
      trigger_hint: "契合时",
      shownCount: 0,
      status: "available" as const,
      createdFloor: 10 + i,
    })),
    {
      id: "TR_KEEP_1",
      sourceType: "trace" as const,
      sourceId: "旧案暗线",
      urgency: "brewing" as const,
      onstage_spark: "柜台角落放着半块缺角青砖",
      trigger_hint: "经过柜台时",
      shownCount: 0,
      status: "available" as const,
      createdFloor: 5,
    },
    {
      id: "TR_KEEP_2",
      sourceType: "trace" as const,
      sourceId: "更新暗线",
      urgency: "brewing" as const,
      onstage_spark: "茶盏底残留一圈暗红药渍",
      trigger_hint: "收茶时",
      shownCount: 0,
      status: "available" as const,
      createdFloor: 18,
    },
  ];
  const capped = enforceSlotCaps(stCap.macro);
  const availPlots = capped.sparks.filter((s) => s.status === "available" && s.sourceType !== "trace");
  const availTraces = capped.sparks.filter((s) => s.status === "available" && s.sourceType === "trace");
  assert.equal(availPlots.length, 6, "Plot sparks must cap independently at 6");
  assert.equal(availTraces.length, 1, "Trace card must NEVER be evicted by overflow plot sparks");
  assert.equal(availTraces[0].id, "TR_KEEP_2", "Newest trace card must be kept when >1 available traces exist");

  // 2) parseBrainProseOutput parses single-line, multiline, and empty ("无") 世界重力 cleanly
  const proseWithGravity = [
    "===【导演便签】===",
    "卷名：青锋试剑",
    "潮汐：蓄水铺垫",
    "当前主调：初入外门，功法磨合尚需时日。",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：硬核低魔武侠，破境慢。",
    "===【当期台前风向与引子】===",
    "场域气压：演武场晨雾微凉，节奏克制扎实。",
    "关系与分寸：师兄口头挑剔基本功，仍暗中留意弟子体能极限。",
    "世界重力：新学心法须耗时数月打磨经脉与气机，单日苦练只得皮毛气感，切勿跳过瓶颈直接小成（严禁点破后山秘洞真相）。",
    "1. 演武场石锁边缘磨出一道新缺口，师兄把一柄无刃重木剑丢到脚边｜适用时机：午后练功起手｜角色当下态度：抱臂挑刺招式松散，见人硬撑会顺手丢一瓶跌打散过去",
  ].join("\n");
  const parsedWithGravity = parseBrainProseOutput(proseWithGravity);
  assert.ok(parsedWithGravity?.arc_wave?.worldGravity?.includes("单日苦练只得皮毛气感"));

  const proseNoGravity = [
    "===【导演便签】===",
    "卷名：晚风便利店",
    "潮汐：蓄水铺垫",
    "当前主调：日常闲聊。",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：纯现代日常。",
    "===【当期台前风向与引子】===",
    "场域气压：夏夜微风轻柔。",
    "关系与分寸：嘴硬互怼但熟稔自然。",
    "世界重力：无",
    "1. 冰柜里最后两支苏打冰棍黏在了一起｜适用时机：闲聊间隙｜角色当下态度：嘴上嫌太甜却先挑走半融那支",
  ].join("\n");
  const parsedNoGravity = parseBrainProseOutput(proseNoGravity);
  assert.equal(parsedNoGravity?.arc_wave?.worldGravity, undefined, "世界重力：无 must parse as empty/undefined");

  // Empty trailing-colon line `世界重力：` MUST NOT leak into nonSpoilerGuard, and placeholder variants must filter out
  const proseEmptyColonGravity = [
    "===【导演便签】===",
    "卷名：晚风便利店",
    "潮汐：蓄水铺垫",
    "当前主调：日常闲聊。",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：纯现代日常。",
    "===【当期台前风向与引子】===",
    "场域气压：夏夜微风轻柔。",
    "关系与分寸：嘴硬互怼但熟稔自然。",
    "世界重力：",
    "1. 冰柜里最后两支苏打冰棍黏在了一起｜适用时机：闲聊间隙｜角色当下态度：嘴上嫌太甜却先挑走半融那支",
  ].join("\n");
  const parsedEmptyColon = parseBrainProseOutput(proseEmptyColonGravity);
  assert.equal(parsedEmptyColon?.arc_wave?.nonSpoilerGuard, "嘴硬互怼但熟稔自然。");
  assert.equal(parsedEmptyColon?.arc_wave?.worldGravity, undefined);

  // Multiline `世界重力：\n...` must bind to worldGravity cleanly without contaminating nonSpoilerGuard
  const proseMultilineGravity = [
    "===【导演便签】===",
    "卷名：青锋试剑",
    "潮汐：蓄水铺垫",
    "当前主调：慢功出细活。",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：低魔武侠。",
    "===【当期台前风向与引子】===",
    "场域气压：演武场晨雾微凉。",
    "关系与分寸：师兄口头严厉。",
    "世界重力：",
    "心法进阶须经数月水磨工夫，单日苦修只得皮毛气感。",
    "1. 演武场木桩裂开一道新缝｜适用时机：练功间隙｜角色当下态度：抱臂点评重心不稳",
  ].join("\n");
  const parsedMultiline = parseBrainProseOutput(proseMultilineGravity);
  assert.equal(parsedMultiline?.arc_wave?.nonSpoilerGuard, "师兄口头严厉。");
  assert.equal(
    parsedMultiline?.arc_wave?.worldGravity,
    "心法进阶须经数月水磨工夫，单日苦修只得皮毛气感。"
  );

  for (const placeholder of [
    "不适用",
    "无需",
    "略",
    "（纯日常本留空）",
    "纯情感本留空",
    "无。",
    "留空。",
    "不适用。",
    "（纯日常/情感本，留空）",
    "无（纯日常本）",
    "（无，纯情感线）",
    "纯日常本无需填写",
    "**不适用。**",
  ]) {
    const p = parseBrainProseOutput(
      [
        "===【导演便签】===",
        "卷名：晚风便利店",
        "===【后台底牌与后手】===",
        "底牌。",
        "===【当期台前风向与引子】===",
        "关系与分寸：熟稔自然。",
        `世界重力：${placeholder}`,
        "1. 冰柜门发出轻响｜适用时机：闲聊间隙｜角色当下态度：顺手递来冰水",
      ].join("\n")
    );
    assert.equal(p?.arc_wave?.nonSpoilerGuard, "熟稔自然。");
    assert.equal(
      p?.arc_wave?.worldGravity,
      undefined,
      `Placeholder 世界重力：${placeholder} must be filtered to empty`
    );
  }

  // Real world-rule statements starting with 无 / 无需 MUST NOT be false-positived as empty, and pitchBlock strips markdown bold wrap
  for (const realRule of [
    "无灵根散修不可越境突破。",
    "无需灵石的秘术必耗寿元与根基。",
  ]) {
    const pReal = parseBrainProseOutput(
      [
        "===【导演便签】===",
        "卷名：青云试炼",
        `**世界重力**：**${realRule}**`,
        "===【后台底牌与后手】===",
        "底牌。",
        "===【当期台前风向与引子】===",
        "关系与分寸：戒备未消。",
        "1. 石碑泛起微光｜适用时机：测试前｜角色当下态度：抱臂旁观",
      ].join("\n")
    );
    assert.equal(
      pReal?.arc_wave?.worldGravity,
      realRule,
      `Real rule starting with 无/无需 must be preserved cleanly: ${realRule}`
    );
  }

  // 3) mergeBrainPayload, @D0 firewall (muted during keep_blank, active normally, White-Bear stripped), diagnostic report, and recordRejectedDraft
  let stG = createDefaultState("gravity_e2e::1");
  stG = mergeBrainPayload(stG, parsedWithGravity!, 4, true).state;
  assert.ok(stG.macro.arcWave.worldGravity?.includes("单日苦练只得皮毛气感"));
  stG = saveFloorCheckpoint(stG, 4, 0);

  const d0WithGravity = compileAdvisoryCompass(stG, { d0PressureMode: "subtle" });
  assert.ok(d0WithGravity.d0Text.includes("⛰️【规则与成长重力】"));
  assert.ok(d0WithGravity.d0Text.includes("单日苦练只得皮毛气感"));
  assert.ok(
    !d0WithGravity.d0Text.includes("后山秘洞真相"),
    "stripNegativeSpoilerBans must sanitize accidental negative spoiler clauses inside worldGravity"
  );

  // During keep_blank climax/intimacy silence, worldGravity is muted to avoid breaking immersion while 关系与分寸 remains active
  const keepBlankGravityState = {
    ...stG,
    micro: { ...stG.micro, nextD0Action: "keep_blank" as const, lastPartnerWakeDecision: "no" as const },
  };
  const d0KeepBlankGravity = compileAdvisoryCompass(keepBlankGravityState, { d0RespectClimaxBlank: true });
  assert.ok(d0KeepBlankGravity.d0Text.includes("⚖️【关系与分寸】"));
  assert.ok(
    !d0KeepBlankGravity.d0Text.includes("⛰️【规则与成长重力】"),
    "worldGravity must mute during keep_blank climax/intimacy silence windows"
  );

  // Diagnostic report surfaces worldGravity when set
  const diagWithGravity = buildDiagnosticReportMarkdown({
    state: stG,
    apiSettings: createDefaultApiSettings(),
    lastD0Text: d0WithGravity.d0Text,
  });
  assert.ok(diagWithGravity.includes("规则与成长重力"));
  assert.ok(diagWithGravity.includes("单日苦练只得皮毛气感"));

  // Next merge without worldGravity clears old gravity cleanly (zero output in @D0 for pure daily/romance)
  const stCleared = mergeBrainPayload(stG, parsedNoGravity!, 8, false).state;
  assert.equal(stCleared.macro.arcWave.worldGravity, "");
  const d0NoGravity = compileAdvisoryCompass(stCleared, { d0PressureMode: "subtle" });
  assert.ok(!d0NoGravity.d0Text.includes("⛰️【规则与成长重力】"));

  // recordRejectedDraft rolls worldGravity back to prior checkpoint
  const rejectedBack = recordRejectedDraft(stCleared, "方向太跳，退回原设定", 8);
  assert.ok(rejectedBack.macro.arcWave.worldGravity?.includes("单日苦练只得皮毛气感"));

  // 4) Brain Init/Tick & Sync prompts pass prior worldGravity, include slow-beat consumption, M01/M04/C03, intimacy split, and Tick persistence contract
  const hCtx = harvestContext({
    chatId: "gravity_prompt_chat",
    charName: "沈清晏",
    userName: "玩家",
    chat: [
      { is_user: false, mes: "演武场晨雾未散。" },
      { is_user: true, mes: "我接过木剑开始练起手式。" },
      { is_user: false, mes: "她抱臂立在石阶旁看着你的步伐。" },
    ],
  });
  const initP = buildBrainInitPrompt(hCtx, stG);
  const tickP = buildBrainTickPrompt(hCtx, stG);
  const syncP = buildSyncPrompt(hCtx, stG);
  const wrP = buildWritersRoomPrompt(hCtx, stG, "这套剑法练多久才算小成？");
  assert.ok(tickP.userPrompt.includes("上期世界重力："));
  assert.ok(wrP.userPrompt.includes("【当前规则与成长重力】"));
  assert.ok(tickP.systemPrompt.includes("把推演折成台前可演的抓手"));
  assert.ok(tickP.systemPrompt.includes("平静、日常与留白本身具有独立叙事价值"));
  assert.ok(tickP.systemPrompt.includes("沿用上期请照写或改写，无需或纯日常/情感本直接留空即撤下"));
  assert.ok(!initP.systemPrompt.includes("沿用上期请照写或改写"));
  assert.ok(tickP.systemPrompt.includes("按当下气氛按需选用以下切口类型，不必凑齐"));
  assert.ok(tickP.systemPrompt.includes("环境喘息"));
  assert.ok(tickP.systemPrompt.includes("舞台摆盘"));
  assert.ok(tickP.systemPrompt.includes("判断盲区"));
  assert.ok(tickP.systemPrompt.includes("高弹性隐患"));
  assert.ok(tickP.systemPrompt.includes("轻刷记忆"));
  assert.ok(syncP.systemPrompt.includes("单轮氛围/环境喘息"));
  assert.ok(syncP.systemPrompt.includes("当前阶段戏眼已自然落定"));
  assert.ok(syncP.userPrompt.includes("spark(台前切口)"));
});

test("Anti-Freeze Hardening: cyclic branching EJS getwi, worldbook ReDoS guard, immediate pre-harvest loading emit, and Promise.all async getwi", async () => {
  // 1) Branching cyclic getwi (CTRL -> B -> C/D -> B) must terminate cleanly without V8 OOM or hang
  const cyclicEntries: WorldbookEntryLike[] = [
    { name: "CTRL", constant: true, enabled: true, __ndeBookSource: "char", content: "<%- getwi(null, 'B') %>" },
    { name: "B", constant: false, enabled: true, __ndeBookSource: "char", content: "B前缀<%- getwi(null, 'C') %>|<%- getwi(null, 'D') %>" },
    { name: "C", constant: false, enabled: true, __ndeBookSource: "char", content: "C正文<%- getwi(null, 'B') %>" },
    { name: "D", constant: false, enabled: true, __ndeBookSource: "char", content: "D正文<%- getwi(null, 'B') %><%- getwi(null, 'C') %>" },
  ];
  const t0 = Date.now();
  const cyclicRes = await resolveWorldbookControllers(cyclicEntries, { stat_data: {} });
  const cyclicMs = Date.now() - t0;
  assert.ok(cyclicMs < 500, `Cyclic branching getwi must finish fast, took ${cyclicMs}ms`);
  assert.ok(cyclicRes.activeTitles.includes("B"));
  assert.ok(cyclicRes.activeTitles.includes("C"));
  assert.ok(cyclicRes.activeTitles.includes("D"));
  const renderedCtrl = cyclicRes.entries.find((e) => e.__ndeDynamicController);
  assert.ok(renderedCtrl?.content?.includes("B前缀"));
  assert.ok(renderedCtrl?.content?.includes("C正文"));
  assert.ok(renderedCtrl?.content?.includes("D正文"));

  // 2) Host ST-Prompt-Template with Promise.all([getwi(...)]) gets async getwi + cyclic protection
  let sawPromiseFromGetwi = false;
  const asyncHostRes = await resolveWorldbookControllers(
    [
      {
        name: "ASYNC_CTRL",
        constant: true,
        enabled: true,
        __ndeBookSource: "char",
        content: "<% const parts = await Promise.all([getwi(null, 'P1'), getwi(null, 'P2')]); %><%- parts.join('+') %>",
      },
      { name: "P1", constant: false, enabled: false, disable: true, __ndeBookSource: "char", content: "片段一" },
      { name: "P2", constant: false, enabled: false, disable: true, __ndeBookSource: "char", content: "片段二" },
    ],
    { stat_data: {} },
    {
      prepareContext: () => ({}),
      evalTemplate: async (_code, env) => {
        const getwi = env?.getwi as (a: unknown, b?: unknown) => unknown;
        const p1 = getwi(null, "P1");
        if (p1 && typeof (p1 as Promise<string>).then === "function") {
          sawPromiseFromGetwi = true;
        }
        const [a, b] = await Promise.all([Promise.resolve(p1), Promise.resolve(getwi(null, "P2"))]);
        return `${String(a)}+${String(b)}`;
      },
    }
  );
  assert.equal(sawPromiseFromGetwi, true, "Promise.all([getwi(...)]) must receive async getwi");
  assert.ok(asyncHostRes.entries.find((e) => e.__ndeDynamicController)?.content?.includes("片段一+片段二"));

  // 3) ReDoS static guard rejects catastrophic backtracking regex keys (including overlapping alternation)
  //    while allowing bounded repeats, literal-anchored whitespace, and real Chinese/English regexes
  assert.equal(isUnsafeBacktrackingRegex("(a+)+$"), true);
  assert.equal(isUnsafeBacktrackingRegex("(\\w+\\s*)+!"), true);
  assert.equal(isUnsafeBacktrackingRegex("([\\s\\S]*a)+b"), true);
  assert.equal(isUnsafeBacktrackingRegex("(.+){2,}"), true);
  assert.equal(isUnsafeBacktrackingRegex(".*a.*b.*c.*d"), true);
  assert.equal(isUnsafeBacktrackingRegex("(a|aa)+$"), true);
  assert.equal(isUnsafeBacktrackingRegex("(ab|a)*$"), true);
  assert.equal(isUnsafeBacktrackingRegex("(\\w|a)+$"), true);
  assert.equal(isUnsafeBacktrackingRegex("(?:x.+x)+"), true);
  assert.equal(isUnsafeBacktrackingRegex("(?:\\d{1,3}\\.){3}\\d{1,3}"), false);
  assert.equal(isUnsafeBacktrackingRegex("(?:foo\\s+bar)+"), false);
  assert.equal(isUnsafeBacktrackingRegex("林雪|雪儿"), false);
  assert.equal(isUnsafeBacktrackingRegex("第[一二三\\d]+幕"), false);
  assert.equal(isUnsafeBacktrackingRegex("好感[度值]?\\s*[:：]?\\s*\\d+"), false);
  assert.equal(isUnsafeBacktrackingRegex("a[+*]b"), false);

  const redosEntries: WorldbookEntryLike[] = [
    {
      name: "危险正则条目",
      keys: ["/(a+)+$/"],
      content: "不应卡死",
      enabled: true,
      constant: false,
    },
    {
      name: "重叠分支危险条目",
      keys: ["/(a|aa)+$/"],
      content: "也不应卡死",
      enabled: true,
      constant: false,
    },
    {
      name: "安全正则条目",
      keys: ["/林雪|雪儿/i"],
      content: "正常命中的人物设定",
      enabled: true,
      constant: false,
    },
  ];
  const evilScan = "a".repeat(40) + "X 昨晚见到了林雪。";
  const rStart = Date.now();
  const loreRes = selectActiveWorldbookLore(redosEntries, evilScan, 4000, 20, 1000);
  assert.ok(Date.now() - rStart < 200, "ReDoS worldbook key must be blocked instantly");
  assert.ok(loreRes.text.includes("正常命中的人物设定"));
  assert.ok(!loreRes.text.includes("不应卡死"));
  assert.ok(!loreRes.text.includes("也不应卡死"));

  // 4) Lazy blue-light EJS pre-filtering skips dormant keyword entries while still running matched + 1-pass recursive hits
  const evaluatedTitles: string[] = [];
  const mixedEjsEntries: WorldbookEntryLike[] = [
    {
      name: "命中蓝灯A",
      constant: false,
      enabled: true,
      keys: ["雾港码头"],
      __ndeBookSource: "char",
      content: "雾港码头情报：<%= stat_data.stage %>，指向秘密接头点黑鸦钟楼。",
    },
    {
      name: "递归命中蓝灯B",
      constant: false,
      enabled: true,
      keys: ["黑鸦钟楼"],
      __ndeBookSource: "char",
      content: "黑鸦钟楼密室状态：<%= stat_data.stage %>。",
    },
    ...Array.from({ length: 40 }, (_, i) => ({
      name: `休眠蓝灯_${i}`,
      constant: false,
      enabled: true,
      keys: [`冷门暗语_${i}`],
      __ndeBookSource: "char" as const,
      content: `休眠设定_${i}：<% if (stat_data.stage) { %>动态分支<% } %>保留纯文本`,
    })),
  ];
  const preFiltered = await resolveWorldbookControllers(
    mixedEjsEntries,
    { stat_data: { stage: "第一幕" } },
    {
      prepareContext: () => ({}),
      evalTemplate: (code) => {
        if (code.includes("雾港码头情报")) {
          evaluatedTitles.push("命中蓝灯A");
          return "雾港码头情报：第一幕，指向秘密接头点黑鸦钟楼。";
        }
        if (code.includes("黑鸦钟楼密室状态")) {
          evaluatedTitles.push("递归命中蓝灯B");
          return "黑鸦钟楼密室状态：第一幕。";
        }
        evaluatedTitles.push("UNEXPECTED_DORMANT");
        return code;
      },
    },
    { activeScanText: "主角今晚来到雾港码头巡查。" }
  );
  assert.deepEqual(
    evaluatedTitles,
    ["命中蓝灯A", "递归命中蓝灯B"],
    "Dormant blue-light EJS entries must skip host evalTemplate while matched & 1-pass recursive entries still evaluate"
  );
  const dormant0 = preFiltered.entries.find((e) => e.name === "休眠蓝灯_0");
  assert.ok(dormant0 && !dormant0.content?.includes("<%"), "Dormant blue-light entries must still strip raw EJS tags for clean catalog preview");

  // 5) Dynamic 75% worldbook budget spillover: on 100K budget with short story (~1.7K),
  //    a ~60K-token (~87K-char) worldbook fits completely with ZERO overflow (previously capped at 50K!)
  const heavyLoreEntries: WorldbookEntryLike[] = Array.from({ length: 29 }, (_, idx) => ({
    name: `世界设定卷_${idx + 1}`,
    keys: [],
    constant: true,
    enabled: true,
    __ndeBookSource: "char",
    content: `设定卷${idx + 1}详细规则与地理志记录。`.repeat(200), // ~3000 chars each -> ~87K chars total (~60K tokens)
  }));
  const spilledCtx = harvestContext({
    chatId: "spillover_75_chat",
    charName: "林雪",
    userName: "玩家",
    charDescription: "雾港旧书店掌柜。",
    chat: [
      { is_user: false, mes: "雾港夜雨淅沥，书店门铃轻响。" },
      { is_user: true, mes: "我推门进去避雨。" },
      { is_user: false, mes: "她从柜台后抬眸看你。" },
    ],
    worldbookEntries: heavyLoreEntries,
    contextTokenBudget: 100_000,
  });
  assert.equal(
    spilledCtx.tokenSnapshot?.worldbookOverflowCount,
    0,
    "60K-token worldbook with short story must fit inside 100K budget via 75% spillover without truncating at 50K"
  );
  assert.ok(
    (spilledCtx.tokenSnapshot?.worldbookChars || 0) >= 85_000,
    "Spilled worldbook must retain full ~87K chars"
  );

  // Oversized worldbook (~144K chars > 75% of 145K) still caps cleanly around 75% so story prose stays protected
  const megaLoreEntries: WorldbookEntryLike[] = Array.from({ length: 48 }, (_, idx) => ({
    name: `超大设定卷_${idx + 1}`,
    keys: [],
    constant: true,
    enabled: true,
    __ndeBookSource: "char",
    content: `超大卷${idx + 1}典籍内容详述。`.repeat(200), // ~3000 chars each -> ~144K chars
  }));
  const cappedCtx = harvestContext({
    chatId: "spillover_cap_chat",
    charName: "林雪",
    userName: "玩家",
    charDescription: "雾港旧书店掌柜。",
    chat: [
      { is_user: false, mes: "雾港夜雨淅沥。" },
      { is_user: true, mes: "我推门进去。" },
      { is_user: false, mes: "她抬眸看你。" },
    ],
    worldbookEntries: megaLoreEntries,
    contextTokenBudget: 100_000,
  });
  assert.ok((cappedCtx.tokenSnapshot?.worldbookOverflowCount || 0) > 0, "Mega worldbook exceeding 75% must still trigger overflow");
  assert.ok(
    (cappedCtx.tokenSnapshot?.worldbookChars || 0) <= Math.round(145_000 * 0.76),
    "Worldbook total (active + catalog) must respect 75% ceiling"
  );

  // 6) Clicking runBrain('brain_init', true) emits busy loading banner BEFORE getWorldbook finishes
  const eventsOrder: string[] = [];
  let wbStarted = false;
  const orch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "pre_emit_test_chat",
      name1: "玩家",
      name2: "林雪",
      chat: [
        { is_user: false, mes: "开场白：雾港夜雨。" },
        { is_user: true, mes: "我推开旧书店的门。" },
        { is_user: false, mes: "林雪从柜台后抬起头。" },
      ],
      chatMetadata: {},
    }),
    getCharWorldbookNames: () => ({ primary: "slow_book", additional: [] }),
    getWorldbook: async () => {
      wbStarted = true;
      eventsOrder.push("getWorldbook");
      return [];
    },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  "【幕后思考】\n略\n===底牌===\n[本卷方向] 卷一：雨夜书店｜核心悬念：她为何隐姓埋名\n[后台人物] 林雪：表面书店掌柜\n[休眠闲笔] 门铃松动\n===切口===\n- 切口A：她把账本合上，指节微微发白。\n- 切口B：门外雨声骤急，屋檐滴水砸在石阶上。",
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      ),
  });
  orch.updateApiSettings({
    ...orch.apiSettings,
    brain: { ...orch.apiSettings.brain, provider: "openai", apiKey: "k", baseUrl: "https://example.test/v1", model: "m" },
  });
  orch.subscribe(() => {
    if (!wbStarted && orch.busyKind === "brain" && orch.statusBanner.includes("正在读取世界书")) {
      eventsOrder.push("emit_before_wb");
    }
  });
  await orch.runBrain("brain_init", true);
  assert.equal(eventsOrder[0], "emit_before_wb", "runBrain must emit loading banner before getWorldbook runs");
  assert.equal(eventsOrder[1], "getWorldbook");

  // 7) Mega 120K static green-light entry must NOT evict activeScanText from blue-light EJS pre-scan,
  //    AND static blue-light -> EJS blue-light 1-pass recursion must evaluate cleanly (no dual-branch leak!)
  const megaGreenRes = await resolveWorldbookControllers(
    [
      {
        name: "超大静态绿灯",
        keys: [],
        constant: true,
        enabled: true,
        __ndeBookSource: "global",
        content: "全局静态规则补充说明。".repeat(12_000), // ~120K chars > 96K
      },
      {
        name: "对话直连蓝灯EJS",
        keys: ["黑曜石密匙"],
        constant: false,
        enabled: true,
        __ndeBookSource: "char",
        content: "<% if (getvar('stat_data.flag') === 1) { %>密匙已开启<% } else { %>密匙未开启<% } %>",
      },
      {
        name: "静态蓝灯跳板",
        keys: ["黑曜石密匙"],
        constant: false,
        enabled: true,
        __ndeBookSource: "char",
        content: "静态蓝灯说明：这枚密匙通往深渊回廊。",
      },
      {
        name: "二级递归蓝灯EJS",
        keys: ["深渊回廊"],
        constant: false,
        enabled: true,
        __ndeBookSource: "char",
        content: "<% if (getvar('stat_data.flag') === 1) { %>真分支<% } else { %>假分支<% } %>",
      },
    ],
    { stat_data: { flag: 1 } },
    undefined,
    { activeScanText: "玩家在雨夜拾起了黑曜石密匙。" }
  );
  const directBlue = megaGreenRes.entries.find((e) => e.name === "对话直连蓝灯EJS");
  assert.equal(directBlue?.content, "密匙已开启", "Mega static green-light lore must not evict chat activeScanText");
  const staticRecBlue = megaGreenRes.entries.find((e) => e.name === "二级递归蓝灯EJS");
  assert.equal(staticRecBlue?.content, "真分支", "Static blue-light -> EJS blue-light recursion must evaluate true branch only");
  assert.equal(staticRecBlue?.content?.includes("假分支"), false, "Must never concatenate stripped if/else branches");

  // 8) Writers' Room single-turn question text flows into worldbook/EJS scan
  let writersCapturedPrompt = "";
  const wrScanOrch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "wr_scan_chat",
      name1: "玩家",
      name2: "林雪",
      chat: [{ is_user: false, mes: "开场白：平静午后。" }],
      chatMetadata: { variables: { stat_data: { secret: "星穹秘钥" } } },
    }),
    getCharWorldbookNames: () => ({ primary: "wr_book", additional: [] }),
    getWorldbook: async () => [
      {
        name: "星穹设定EJS",
        keys: ["星穹塔"],
        constant: false,
        enabled: true,
        content: "塔顶隐藏物：<%- getvar('stat_data.secret') %>",
      },
    ],
    fetchImpl: async (_url, init) => {
      writersCapturedPrompt = String(init?.body || "");
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "好的，可以考虑围绕星穹塔展开。" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    },
  });
  wrScanOrch.updateApiSettings({
    ...wrScanOrch.apiSettings,
    brain: { ...wrScanOrch.apiSettings.brain, provider: "openai", apiKey: "k", baseUrl: "https://example.test/v1", model: "m" },
  });
  await wrScanOrch.sendWritersRoomMessage("下一章我想安排去探索星穹塔");
  assert.ok(
    writersCapturedPrompt.includes("塔顶隐藏物：星穹秘钥"),
    "Writers' Room question must activate matching blue-light EJS worldbook entries"
  );
  wrScanOrch.destroy();

  // 9) Turn-0 deleteBoardItem on last picked spark marks manual keep_blank so d0RespectClimaxBlank=false stays blank
  orch.state.micro.turnsSinceBrain = 0;
  orch.state.macro.sparks = [
    {
      id: "SP_DEL_1",
      sourceType: "thread",
      sourceId: "P1",
      urgency: "brewing",
      onstage_spark: "切口一：她合上账本，指节发白。",
      trigger_hint: "对话间隙",
      status: "available",
      shownCount: 0,
      createdFloor: 2,
    },
    {
      id: "SP_DEL_2",
      sourceType: "thread",
      sourceId: "P2",
      urgency: "brewing",
      onstage_spark: "切口二：门外雨声骤急。",
      trigger_hint: "静默时刻",
      status: "available",
      shownCount: 0,
      createdFloor: 2,
    },
  ];
  orch.state.micro.nextD0PickIds = ["SP_DEL_1"];
  orch.state.micro.nextD0PickId = "SP_DEL_1";
  orch.state.micro.nextD0Action = "pick";
  orch.deleteBoardItem("sparks", "SP_DEL_1");
  assert.equal(orch.state.micro.nextD0Action, "keep_blank");
  assert.equal(orch.state.micro.nextD0Reason, "玩家手动清空下轮预推");
  assert.deepEqual(
    compileAdvisoryCompass(orch.state, { d0RespectClimaxBlank: false }).selectedSparkIds,
    [],
    "Deleting last Turn-0 picked spark must remain blank even when d0RespectClimaxBlank is false"
  );
  orch.destroy();
});

test("Tier-1 Upgrades: Writers' Room MVU visibility + structured route proposals, zero-icon spark inline editing, and boilerplate-free @D0 green-light scan isolation", async () => {
  // 1) buildWritersRoomPrompt includes live MVU snapshot and tiered structured proposal guidance
  const mvuCtx = harvestContext({
    chatId: "wr_mvu_chat",
    charName: "清冷师姐",
    userName: "玩家",
    charDescription: "青云剑宗大师姐，外冷内热。",
    chat: [
      { is_user: false, mes: "演武场晨雾未散，她收剑回鞘。" },
      { is_user: true, mes: "师姐，我剑柄松了。" },
    ],
    mvuVariables: { stat_data: { affection: 38, stage: "初识戒备", sword_trust: 2 } },
    mvuSourceFloor: 1,
    worldbookEntries: [],
  });
  const wrState = createDefaultState("wr_mvu_chat");
  const wrBuilt = buildWritersRoomPrompt(mvuCtx, wrState, "现在好感38，我想定制一条慢热三阶段攻略师姐的路线");
  assert.ok(wrBuilt.userPrompt.includes("【MVU 硬状态变量】"), "Writers' Room prompt must include MVU snapshot");
  assert.ok(wrBuilt.userPrompt.includes("affection") && wrBuilt.userPrompt.includes("38"), "Writers' Room must see live MVU affection value");
  assert.ok(wrBuilt.systemPrompt.includes("150~250 字结构化摘要"), "Writers' Room prompt must allow structured long-term route proposals");

  // 2) Scoped @D0 worldbook scan splits policy header (should_scan: false) from clean stage cues (should_scan: true)
  const injectedBatches: Array<Array<Record<string, unknown>>> = [];
  const uninjectedIds: string[][] = [];
  const scanOrch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "d0_scan_chat",
      name1: "玩家",
      name2: "清冷师姐",
      chat: [{ is_user: false, mes: "演武场晨雾未散。" }],
      chatMetadata: {},
    }),
    injectPrompts: (prompts) => injectedBatches.push(prompts),
    uninjectPrompts: (ids) => uninjectedIds.push(ids),
  });
  scanOrch.ensureActiveChatSynced();
  scanOrch.state.macro.initialized = true;
  scanOrch.state.macro.onstageDirection = "雾色清冷，剑坪人迹稀少。";
  scanOrch.state.macro.arcWave.nonSpoilerGuard = "她守着同门礼数，仅在聊起剑理时多留两息。";
  scanOrch.state.macro.sparks = [
    {
      id: "SP_SCAN_1",
      sourceType: "thread",
      sourceId: "T1",
      urgency: "brewing",
      onstage_spark: "断剑阁的杂役送来一柄刻着「玄霜」二字的旧剑鞘。",
      trigger_hint: "收剑休整时",
      characterStance: "表面只淡声交代把鞘放回剑架，指尖却在剑格停顿半息。",
      status: "available",
      shownCount: 0,
      createdFloor: 1,
    },
  ];
  scanOrch.state.micro.turnsSinceBrain = 0;

  // Default d0WorldbookScan = true -> 2 prompts: header (should_scan: false) + cues (should_scan: true)
  scanOrch.syncBridgeToTavern(false);
  const splitBatch = injectedBatches[injectedBatches.length - 1];
  assert.equal(splitBatch.length, 2, "Default d0WorldbookScan=true with active cues must split into header + scanned cues");
  assert.equal(splitBatch[0].should_scan, false, "Policy header containing generic terms must NOT trigger ST worldbook scan");
  assert.equal(splitBatch[1].should_scan, true, "Isolated stage cues must trigger ST worldbook green-light scan");
  const cuesContent = String(splitBatch[1].content || "");
  assert.ok(cuesContent.includes("玄霜") && cuesContent.includes("断剑阁"), "Scanned cues must include spark entities");
  assert.equal(cuesContent.includes("高潮"), false, "Scanned cues must exclude generic policy word '高潮'");
  assert.equal(cuesContent.includes("亲密"), false, "Scanned cues must exclude generic policy word '亲密'");
  assert.equal(cuesContent.includes("温存"), false, "Scanned cues must exclude generic policy word '温存'");

  // 3) updateSparkItem collapses newlines, updates spark text & stance in-place, avoids ghost banner when silent, and refreshes @D0 injection
  scanOrch.statusBanner = "就绪";
  const updatedSilent = scanOrch.updateSparkItem(
    "SP_SCAN_1",
    {
      onstage_spark: "藏经阁执事托人送来一封\n盖着「寒潭印」的密函。",
      characterStance: "接过密函时神色微敛，\r\n暂未当场拆封。",
    },
    true
  );
  assert.equal(updatedSilent, true);
  assert.equal(
    scanOrch.state.macro.sparks[0].onstage_spark,
    "藏经阁执事托人送来一封 盖着「寒潭印」的密函。",
    "updateSparkItem must collapse line breaks into single spaces"
  );
  assert.equal(
    scanOrch.state.macro.sparks[0].characterStance,
    "接过密函时神色微敛， 暂未当场拆封。",
    "characterStance must collapse line breaks into single spaces"
  );
  assert.equal(
    scanOrch.statusBanner,
    "就绪",
    "Silent updateSparkItem must NOT mutate statusBanner (prevents delayed ghost toast)"
  );
  assert.ok(scanOrch.lastD0Text.includes("寒潭印"), "updateSparkItem must recompile lastD0Text immediately");
  const updatedBatch = injectedBatches[injectedBatches.length - 1];
  assert.ok(String(updatedBatch[1]?.content || "").includes("寒潭印"), "Updated spark must flow immediately into scanned @D0 cues");

  // 3b) Staged trace in scanned @D0 cues excludes generic helper words (视线/举止/风声)
  scanOrch.state.macro.sparks.push({
    id: "TR_SCAN_1",
    sourceType: "trace",
    sourceId: "S1",
    urgency: "brewing",
    onstage_spark: "院角石阶缝里卡着半枚褪色铜铃。",
    trigger_hint: "经过廊下时",
    status: "available",
    shownCount: 0,
    createdFloor: 1,
  });
  scanOrch.state.micro.nextD0Action = "pick";
  scanOrch.state.micro.nextD0PickIds = ["SP_SCAN_1", "TR_SCAN_1"];
  const traceComp = compileAdvisoryCompass(scanOrch.state);
  const traceCues = traceComp.d0CuesText || "";
  assert.ok(traceCues.includes("褪色铜铃"), "Scanned cues must retain trace motif entity");
  assert.equal(traceCues.includes("视线"), false, "Scanned trace note must not include generic word 视线");
  assert.equal(traceCues.includes("举止"), false, "Scanned trace note must not include generic word 举止");
  assert.equal(traceCues.includes("风声"), false, "Scanned trace note must not include generic word 风声");
  scanOrch.state.micro.nextD0Action = "auto";
  scanOrch.state.micro.nextD0PickIds = [];

  // 3c) Diagnostic report prints d0WorldbookScan status, and sparkInlineEdit defaults to false
  assert.equal(scanOrch.uiConfig.sparkInlineEdit, false, "sparkInlineEdit hidden toggle must default to false");
  const diagOn = scanOrch.exportDiagnosticMarkdown();
  assert.ok(diagOn.includes("世界书绿灯扫描=开启"), "Diagnostic report must show d0WorldbookScan=开启");

  // 4) Turning off d0WorldbookScan collapses back to single prompt with should_scan: false and uninjects cues ID
  scanOrch.updateApiSettings({ ...scanOrch.apiSettings, d0WorldbookScan: false });
  const diagOff = scanOrch.exportDiagnosticMarkdown();
  assert.ok(diagOff.includes("世界书绿灯扫描=关闭"), "Diagnostic report must show d0WorldbookScan=关闭");
  const offBatch = injectedBatches[injectedBatches.length - 1];
  assert.equal(offBatch.length, 1, "Disabling d0WorldbookScan must inject single non-scanned prompt");
  assert.equal(offBatch[0].should_scan, false);
  assert.ok(
    uninjectedIds[uninjectedIds.length - 1].includes("nde_v5_compass_d0_cues"),
    "Uninject must always clean up nde_v5_compass_d0_cues"
  );

  // 5) Re-enabling d0WorldbookScan during keep_blank (no cues) stays single should_scan: false prompt
  scanOrch.state.micro.nextD0Action = "keep_blank";
  scanOrch.state.micro.nextD0Reason = "玩家手动清空下轮预推";
  scanOrch.updateApiSettings({ ...scanOrch.apiSettings, d0WorldbookScan: true });
  const blankBatch = injectedBatches[injectedBatches.length - 1];
  assert.equal(blankBatch.length, 1, "keep_blank turn with zero cues must not emit empty scanned block");
  assert.equal(blankBatch[0].should_scan, false);

  // 6) CSS cascade safety: .nde5-spark-edit-btn must precede .nde5-muted, .nde5-spark-text, .nde5-spark-sub, .nde5-board-spark-body
  const uiSrc = readFileSync(new URL("./ui.ts", import.meta.url), "utf8");
  const idxEditBtn = uiSrc.indexOf(".nde5-spark-edit-btn {");
  const idxMuted = uiSrc.indexOf(".nde5-muted {");
  const idxSparkText = uiSrc.indexOf(".nde5-spark-text {");
  const idxSparkSub = uiSrc.indexOf(".nde5-spark-sub {");
  const idxBoardBody = uiSrc.indexOf(".nde5-board-spark-body {");
  assert.ok(idxEditBtn > 0 && idxEditBtn < idxMuted, ".nde5-spark-edit-btn must precede .nde5-muted");
  assert.ok(idxEditBtn < idxSparkText, ".nde5-spark-edit-btn must precede .nde5-spark-text");
  assert.ok(idxEditBtn < idxSparkSub, ".nde5-spark-edit-btn must precede .nde5-spark-sub");
  assert.ok(idxEditBtn < idxBoardBody, ".nde5-spark-edit-btn must precede .nde5-board-spark-body");

  // 7) sparkInlineEdit persists via saveUiConfig
  scanOrch.saveUiConfig({ sparkInlineEdit: true });
  assert.equal(scanOrch.uiConfig.sparkInlineEdit, true);
  scanOrch.saveUiConfig({ sparkInlineEdit: false });
  assert.equal(scanOrch.uiConfig.sparkInlineEdit, false);

  scanOrch.destroy();
});

test("V5.2.6 Upgrades: Chinese-comma worldbook key splitting, pure-WB blankCardHint guard, and L3 Tone × Focus architecture with dark_pressure safety lock & KV-cache-safe mounting", async () => {
  // 1) normalizeWorldbookKeys splits Chinese full-width commas & ideographic commas, preserves regex literals with internal commas, splits multi-regex comma strings, and does NOT let unclosed slash tokens swallow commas
  assert.deepEqual(
    normalizeWorldbookKeys([
      "柳清沅，柳家，云梦世家少主",
      "沈砚辞、大梁新政",
      "a, b",
      "/柳家，云梦/i",
      "/foo/i, /bar/i",
      "/a,b/i, /c,d/g",
      "/me, hello",
      "hello, /me, world",
    ]),
    [
      "柳清沅",
      "柳家",
      "云梦世家少主",
      "沈砚辞",
      "大梁新政",
      "a",
      "b",
      "/柳家，云梦/i",
      "/foo/i",
      "/bar/i",
      "/a,b/i",
      "/c,d/g",
      "/me",
      "hello",
      "world",
    ]
  );
  assert.deepEqual(normalizeWorldbookKeys("大秦，铁壁关、卫峥"), ["大秦", "铁壁关", "卫峥"]);

  // Green-light worldbook entry with Chinese full-width comma keys MUST trigger in both harvestContext and EJS pre-filter
  const cnCommaEntries: WorldbookEntryLike[] = [
    {
      name: "可攻略NPC：柳清沅",
      constant: false,
      enabled: true,
      keys: ["柳清沅，柳家，云梦世家少主"],
      content: "柳清沅，24岁，云梦世家少主，袖藏短匕归去来，内心明知世家截漕是死路却背负千口族人。",
    },
    {
      name: "动态密报",
      constant: false,
      enabled: true,
      keys: ["燕子矶，漕运账册"],
      content: "<% const flag = true; %><% if (flag) { %>燕子矶暗闸由柳家私兵把守。<% } %>",
    },
  ];
  const resolvedCn = await resolveWorldbookControllers(cnCommaEntries, null, undefined, {
    activeScanText: "江陵码头旁有人低声提起柳家与燕子矶扣船一事。",
  });
  const dynResolved = resolvedCn.entries.find((e) => e.name === "动态密报");
  assert.ok(
    dynResolved?.content?.includes("燕子矶暗闸由柳家私兵把守"),
    "EJS pre-filter must evaluate green-light EJS entry whose keys use Chinese full-width commas"
  );
  const cnHarvest = harvestContext({
    chatId: "cn_comma_wb::1",
    charName: "四国风云录",
    userName: "玩家",
    chat: [{ is_user: false, mes: "小声些，柳家收鱼的就在隔壁，燕子矶外头拦了三天船。" }],
    worldbookEntries: resolvedCn.entries,
  });
  assert.ok(
    (cnHarvest.dynamicWorldbookLore || "").includes("云梦世家少主"),
    "harvestContext must match green-light worldbook entries with Chinese full-width comma keys"
  );
  assert.ok(
    (cnHarvest.dynamicWorldbookLore || "").includes("燕子矶暗闸由柳家私兵把守"),
    "harvestContext must include pre-evaluated green-light EJS entry triggered via Chinese comma keys"
  );

  // 2) blankCardHint is suppressed when character lore lives inside blue-light worldbook (like pure-WB character cards),
  //    but still appears when both charCardBio and worldbook are completely empty
  const pureWbCtx = harvestContext({
    chatId: "pure_wb_card::1",
    charName: "李淑纯",
    userName: "玩家",
    charDescription: "",
    charPersonality: "",
    charScenario: "",
    chat: [{ is_user: false, mes: "她拖着深蓝色行李箱站在教学楼侧门外。" }],
    worldbookEntries: [
      {
        name: "角色设定",
        constant: true,
        enabled: true,
        content: "李淑纯，18岁大一新生，性格底色要强，主色调傲娇与尊重。",
      },
    ],
  });
  const pureWbInit = buildBrainInitPrompt(pureWbCtx, createDefaultState("pure_wb_card::1"));
  assert.equal(
    pureWbInit.userPrompt.includes("无角色卡设定"),
    false,
    "Pure-worldbook character card must NOT emit misleading 无角色卡设定 notice"
  );
  const trulyBlankCtx = harvestContext({
    chatId: "truly_blank::1",
    charName: "占位角色",
    userName: "玩家",
    chat: [{ is_user: false, mes: "雨夜街角，路灯微微闪烁。" }],
  });
  const trulyBlankInit = buildBrainInitPrompt(trulyBlankCtx, createDefaultState("truly_blank::1"));
  assert.ok(
    trulyBlankInit.userPrompt.includes("无角色卡设定"),
    "Truly blank card (no bio & no worldbook) must still show 无角色卡设定 guidance"
  );

  // 3) Hardcoded Module F safety lock: dark_pressure is rejected unless allowDarkPressure: true is explicitly passed
  const blockedDark = sanitizeNarrativeProfile({
    tone: "dark_pressure",
    focuses: ["intimacy", "unknown_focus"],
    customNote: "  保持高压  ",
  });
  assert.equal(blockedDark.tone, "auto", "Automated sanitization MUST reject dark_pressure by default");
  assert.deepEqual(blockedDark.focuses, ["intimacy"]);
  assert.equal(blockedDark.customNote, "保持高压");

  const userDark = sanitizeNarrativeProfile(
    { tone: "dark_pressure", focuses: ["scheme_tactics", "mystery_loop"], customNote: "a".repeat(400) },
    { allowDarkPressure: true }
  );
  assert.equal(userDark.tone, "dark_pressure");
  assert.deepEqual(userDark.focuses, ["scheme_tactics", "mystery_loop"]);
  assert.equal(userDark.customNote?.length, 300, "customNote must cap cleanly at 300 chars");

  // 4) Default profile (auto + empty focuses + empty note) injects ZERO bytes; active profile mounts at userPrompt tail (KV-cache-safe + Recency Bias)
  assert.equal(formatActiveNarrativeModulesSection({ tone: "auto", focuses: [], customNote: "" }), "");

  const stL3 = createDefaultState("l3_kv_test::1");
  stL3.macro.coldMilestones.push({ id: "MS_1", volume: 1, floor: 6, inscription: "燕子矶锁闸风波初定" });
  stL3.macro.backstageVault = "底牌";
  stL3.directives.push({ id: "D1", text: "不轻易死人", enabled: true, createdAt: 1 });
  const kvCtx = harvestContext({
    chatId: "l3_kv_test::1",
    charName: "四国风云录",
    userName: "玩家",
    charDescription: "架空武侠四国乱世设定。",
    chat: [
      { is_user: false, mes: "江陵码头江风微冷。" },
      { is_user: true, mes: "我去茶馆打听风声。" },
      { is_user: false, mes: "说书人拍响了醒木。" },
    ],
    worldbookEntries: [
      { name: "世界观总纲", constant: true, enabled: true, content: "四国鼎峙，武学分六境。" },
    ],
  });

  // Zero-noise check when default
  const defaultTick = buildBrainTickPrompt(kvCtx, stL3, "周期续脉");
  assert.equal(defaultTick.userPrompt.includes("<active_narrative_modules>"), false);

  // Active L3 check: KV prefix order & tail mounting (after recent prose, before final action line) for BOTH Init and Tick
  const activeProfile = sanitizeNarrativeProfile(
    {
      tone: "grounded_deep",
      focuses: ["social_depth", "scheme_tactics", "mystery_loop"],
      customNote: "多写市井冷幽默",
    },
    { allowDarkPressure: true }
  );
  const activeInit = buildBrainInitPrompt(kvCtx, stL3, "开卷", { narrativeProfile: activeProfile });
  const idxInitRecent = activeInit.userPrompt.indexOf("【近轮真实正文（最高事实基准）】");
  const idxInitL3 = activeInit.userPrompt.indexOf("<active_narrative_modules>");
  const idxInitAction = activeInit.userPrompt.indexOf("请先写《幕后编剧手记》推演");
  assert.ok(
    idxInitRecent >= 0 && idxInitL3 > idxInitRecent && idxInitL3 < idxInitAction,
    "Init: <active_narrative_modules> must mount at userPrompt tail after recent prose and before final action line"
  );

  const activeTick = buildBrainTickPrompt(kvCtx, stL3, "周期续脉", { narrativeProfile: activeProfile });
  const idxBio = activeTick.userPrompt.indexOf("架空武侠四国乱世设定");
  const idxMilestone = activeTick.userPrompt.indexOf("【冷层永久锚点碑】");
  const idxRecent = activeTick.userPrompt.indexOf("【近轮真实正文（最高事实基准）】");
  const idxL3 = activeTick.userPrompt.indexOf("<active_narrative_modules>");
  const idxAction = activeTick.userPrompt.indexOf("请先写《幕后编剧手记》推演");
  assert.ok(idxBio >= 0 && idxMilestone > idxBio, "Static bio precedes cold milestones");
  assert.ok(
    idxRecent > idxMilestone && idxL3 > idxRecent && idxL3 < idxAction,
    "Tick: <active_narrative_modules> must mount at userPrompt tail after recent prose and before final action line"
  );
  assert.ok(activeTick.userPrompt.includes("故事基调与自定义附注作整盒底色常驻"));
  assert.ok(activeTick.userPrompt.includes("按当下盘面自然借力，可单用或交融 1~2 项"));
  assert.ok(activeTick.userPrompt.includes("【基调：写实深沉】眼下这个选择背后绕不开的现实代价"));
  assert.ok(activeTick.userPrompt.includes("【加强：人物关系与组织人情】"));
  assert.ok(activeTick.userPrompt.includes("【加强：权谋交锋与硬核智斗】① 假设对手不蠢且已预判到玩家大概率谨慎应对"));
  assert.ok(activeTick.userPrompt.includes("绝不为反转而反转"));
  assert.ok(activeTick.userPrompt.includes("【玩家自定义风味附注】多写市井冷幽默"));
  assert.ok(activeTick.systemPrompt.includes("把对应气质直接折进「场域气压」与选材"));
  assert.ok(activeTick.systemPrompt.includes("若激活了故事基调或风味附注，将对应气质自然折入此句"));
  assert.ok(activeTick.systemPrompt.includes("先读人："));
  assert.ok(activeTick.systemPrompt.includes("再读关系："));
  assert.ok(activeTick.systemPrompt.includes("已传到哪几方、改了谁的盘算"));
  assert.ok(activeTick.systemPrompt.includes("外显的态度倾向、主动念头或顾忌表现（真实私心、误读原因与深层松口前提全留④区）"));
  assert.equal(activeTick.systemPrompt.includes("私下正盘算"), false, "Permanent Brain prompt must not presuppose hidden schemes");

  // Generalized dark_pressure & intimacy checks (no modern '来电' leak; supports dual channels, moral coercion, and character-native intimacy)
  const darkIntimacyBlock = formatActiveNarrativeModulesSection({
    tone: "dark_pressure",
    focuses: ["intimacy"],
    customNote: "",
  });
  assert.ok(darkIntimacyBlock.includes("外部绝境/体制压迫"));
  assert.ok(darkIntimacyBlock.includes("道德挟持"));
  assert.ok(darkIntimacyBlock.includes("刚露头的喘息或温存"));
  assert.ok(darkIntimacyBlock.includes("上位者/高压体系"));
  assert.ok(darkIntimacyBlock.includes("传讯/旧物"));
  assert.equal(darkIntimacyBlock.includes("来电"), false, "dark_pressure must avoid modern-only '来电' phrasing");
  assert.ok(darkIntimacyBlock.includes("绝不预设单一审美模板"));
  assert.ok(darkIntimacyBlock.includes("亲近可供性"));

  // Multi-select Focus modules MUST remain statement toolboxes (0 question marks) to avoid tail questionnaire bombardment
  const allFocusBlock = formatActiveNarrativeModulesSection({
    tone: "auto",
    focuses: ["intimacy", "social_depth", "scheme_tactics", "mystery_loop"],
    customNote: "",
  });
  assert.equal(allFocusBlock.includes("？"), false, "Multi-select focus modules must avoid forced question-mark bombardment");

  // 5) Downstream linkage: Sync auto tone hint + Writers' Room awareness + Diagnostic report
  const syncAutoHealing = buildSyncPrompt(kvCtx, stL3, {
    d0PressureMode: "auto",
    narrativeProfile: { tone: "slow_healing", focuses: ["intimacy"], customNote: "" },
  });
  assert.ok(syncAutoHealing.userPrompt.includes("【当前故事基调提示】慢热治愈 · 暧昧与亲密推进"));
  assert.ok(syncAutoHealing.userPrompt.includes("推力基线自然偏 subtle"));

  const syncFixedNoHint = buildSyncPrompt(kvCtx, stL3, {
    d0PressureMode: "subtle",
    narrativeProfile: { tone: "slow_healing", focuses: ["intimacy"], customNote: "" },
  });
  assert.equal(syncFixedNoHint.userPrompt.includes("【当前故事基调提示】"), false);

  const wrWithL3 = buildWritersRoomPrompt(kvCtx, stL3, "下一幕怎么推进权谋？", {
    narrativeProfile: activeProfile,
  });
  assert.ok(wrWithL3.userPrompt.includes("【当前激活的叙事基调与重点加强 (L3)】写实深沉 · 人物关系与组织人情 + 权谋交锋与硬核智斗 + 悬疑回环与线索拆解"));

  // 6) Global default + per-chat override, persistence via mergeApiSettings, and floor-rollback immunity
  const mergedSettings = mergeApiSettings(
    {
      defaultNarrativeProfile: { tone: "slow_healing", focuses: ["intimacy"], customNote: "慢热" },
    },
    createDefaultApiSettings()
  );
  assert.equal(mergedSettings.defaultNarrativeProfile?.tone, "slow_healing");
  assert.deepEqual(mergedSettings.defaultNarrativeProfile?.focuses, ["intimacy"]);

  const effInherited = resolveEffectiveNarrativeProfile(stL3, mergedSettings);
  assert.equal(effInherited.isChatOverride, false);
  assert.equal(effInherited.profile.tone, "slow_healing");

  stL3.narrativeProfileOverride = { tone: "grounded_deep", focuses: ["scheme_tactics"], customNote: "江陵线" };
  const effOverride = resolveEffectiveNarrativeProfile(stL3, mergedSettings);
  assert.equal(effOverride.isChatOverride, true);
  assert.equal(effOverride.profile.tone, "grounded_deep");
  assert.equal(formatNarrativeProfileSummary(effOverride.profile), "写实深沉 · 权谋交锋与硬核智斗 · 含自定义附注");

  // Floor rollback MUST NOT wipe user's per-chat narrativeProfileOverride
  let stRb = saveFloorCheckpoint(stL3, 2, 0);
  stRb.narrativeProfileOverride = { tone: "light_humor", focuses: [], customNote: "改轻松" };
  const rbOut = rollbackToFloor(stRb, 2, 0, 2);
  assert.equal(
    rbOut.state.narrativeProfileOverride?.tone,
    "light_humor",
    "Floor rollback must preserve user's chat-level narrativeProfileOverride"
  );

  // reconcileLoadedChatState preserves narrativeProfileOverride on both same-chat hydration and branch fork
  const reconciledSame = reconcileLoadedChatState(stRb, "l3_kv_test::1", 2);
  assert.equal(reconciledSame.state.narrativeProfileOverride?.tone, "light_humor");
  const reconciledFork = reconcileLoadedChatState(stRb, "l3_kv_test_fork::2", 2);
  assert.equal(reconciledFork.branchDetected, true);
  assert.equal(reconciledFork.state.narrativeProfileOverride?.tone, "light_humor");

  const diagL3 = buildDiagnosticReportMarkdown({
    state: stL3,
    apiSettings: mergedSettings,
    lastD0Text: "",
  });
  assert.ok(diagL3.includes(`NDE V${NDE_DISPLAY_VERSION}`));
  assert.ok(diagL3.includes("叙事基调与重点加强 (L3)"));
  assert.ok(diagL3.includes("写实深沉 · 权谋交锋与硬核智斗"));
  assert.ok(diagL3.includes("当前聊天独立设定"));

  // 7) UI regression guards: Writers' Room code contrast, single Play-tab L3 native controls, concise labels, and Enter/blur sync
  const uiSrc = readFileSync(new URL("./ui.ts", import.meta.url), "utf8");
  assert.equal(uiSrc.includes("nde5-btn-ghost"), false, "ui.ts must not reference undefined .nde5-btn-ghost class");
  assert.ok(uiSrc.includes('panel.querySelector("input[data-nar-note]")'), "ui.ts render() must guard focused data-nar-note inputs");
  assert.ok(uiSrc.includes("var(--nde5-danger)"), "ui.ts dark_pressure styles must use theme-aware --nde5-danger variable");
  assert.ok(uiSrc.includes("ignoreNextBlur = true") && uiSrc.includes("inp.blur()"), "Enter on data-nar-note must blur before saving so render() focus guard never blocks feedback");
  assert.ok(uiSrc.includes("saveNote(true, deferForPointer)"), "Blur on data-nar-note must pass pointerDown state to scheduleDeferredRenderFlush");
  assert.ok(uiSrc.includes(".nde5-chat-text code") && uiSrc.includes("color: var(--nde5-ink) !important;"), "Writers' Room inline <code> must enforce theme ink color over ST global styles");
  assert.equal(uiSrc.includes("默认叙事基调与重点加强"), false, "Settings must not render a duplicate global narrative profile panel");
  assert.ok(uiSrc.includes(">恢复默认<") && uiSrc.includes(">立即推演<"), "Play-tab L3 actions must use concise 恢复默认 / 立即推演 labels");
  assert.ok(uiSrc.includes(".nde5-nar-summary") && uiSrc.includes("text-overflow: ellipsis;"), "L3 header summary must truncate cleanly without overflowing");
  assert.ok(uiSrc.includes("private narrativeEditorOpen = true;"), "L3 narrative tone & focus panel must be expanded by default for discoverability");
});

test("88. Send-Message Anti-Freeze & Lightweight Timeline Probe: zero worldbook/EJS on GENERATION_STARTED/SWIPE/DELETE/RECEIVED/postCtx, Pass-1 EJS host budget cap, and O(K) MVU packing", async () => {
  // 1) Event hooks (GENERATION_STARTED, MESSAGE_RECEIVED when initialized, MESSAGE_SWIPED, MESSAGE_DELETED)
  //    MUST NOT call getWorldbook, ejsTemplate.prepareContext, or ejsTemplate.evalTemplate!
  let wbFetchCalls = 0;
  let ejsPrepareCalls = 0;
  let ejsEvalCalls = 0;
  const evMap = new Map<string, Array<(...args: any[]) => any>>();
  const chatMeta: Record<string, unknown> = {};
  const injectedLog: Array<Array<Record<string, unknown>>> = [];
  const chatLog: Array<{ is_user: boolean; mes: string; swipe_id?: number }> = [
    { is_user: false, mes: "F0 开场白：夜雨落屋檐。" },
    { is_user: true, mes: "F1 我推门进屋。" },
    { is_user: false, mes: "F2 她抬头望向门口。", swipe_id: 0 },
    { is_user: true, mes: "F3 我坐下倒茶。" },
    { is_user: false, mes: "F4 茶烟袅袅升起。", swipe_id: 0 },
    { is_user: true, mes: "F5 <<<直接推进告白>>>" },
  ];

  const orch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "send_antifreeze_chat",
      name1: "玩家",
      name2: "沈月",
      characterId: 0,
      characters: [{ name: "沈月", avatar: "shenyue.png", description: "沈月，茶馆掌柜。" }],
      chat: chatLog,
      chatMetadata: chatMeta,
    }),
    getCharWorldbookNames: () => ({ primary: "heavy_ejs_wb" }),
    getWorldbook: async () => {
      wbFetchCalls += 1;
      return [
        {
          name: "常驻EJS控制器",
          constant: true,
          enabled: true,
          content: "<% if (getvar('stat_data.stage', 1) >= 1) { %>阶段一<% } %>",
        },
      ];
    },
    ejsTemplate: {
      prepareContext: async () => {
        ejsPrepareCalls += 1;
        return {};
      },
      evalTemplate: async (code: string) => {
        ejsEvalCalls += 1;
        return code;
      },
    },
    injectPrompts: (prompts) => {
      injectedLog.push(prompts);
    },
    uninjectPrompts: () => {},
    eventOn: (ev, fn) => {
      const list = evMap.get(ev) || [];
      list.push(fn);
      evMap.set(ev, list);
    },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  fact_line: "F4 二人对坐饮茶。",
                  consumed_spark_ids: [],
                  expired_spark_ids: [],
                  improv_seed: "",
                  intensity: "calm",
                  scene_shifted: false,
                  next_stage_mode: "play_picks",
                  d0_pick_ids: [],
                  brief_for_brain: "",
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      ),
  });

  orch.loadStateFromChat();
  orch.bindTavernEvents();
  orch.updateApiSettings({
    ...orch.apiSettings,
    d0PressureMode: "assertive",
    brain: { ...orch.apiSettings.brain, provider: "openai", baseUrl: "https://example.test", apiKey: "k", model: "m" },
    sync: { ...orch.apiSettings.sync, provider: "openai", baseUrl: "https://example.test", apiKey: "k", model: "m" },
  });
  orch.state = mergeBrainPayload(
    orch.state,
    {
      arc_wave: { volumeTitle: "雨夜茶馆" },
      director_pitch: "雨夜茶馆对坐试探。",
      onstage_direction: "雨声敲窗，氛围渐缓。",
      backstage_vault: "底牌内容。",
      sparks: [
        { onstage_spark: "茶杯底压着一张折角纸条", trigger_hint: "倒茶时" },
        { onstage_spark: "门外风铃轻晃了一下", trigger_hint: "静默间隙", sourceType: "trace", sourceId: "风铃" },
      ],
    },
    2,
    true
  ).state;
  orch.state = saveFloorCheckpoint(orch.state, 2, 0);
  orch.state.macro.lastBrainFloor = 4;
  orch.state.micro.nextD0Action = "pick";
  orch.state.micro.nextD0PickIds = orch.state.macro.sparks.map((s) => s.id);
  orch.state = saveFloorCheckpoint(orch.state, 4, 0);

  // Fire GENERATION_STARTED (simulating user clicking Send Message)
  wbFetchCalls = 0;
  ejsPrepareCalls = 0;
  ejsEvalCalls = 0;
  injectedLog.length = 0;
  for (const fn of evMap.get("generation_started") || []) {
    await fn("normal", {}, false);
  }
  assert.equal(wbFetchCalls, 0, "GENERATION_STARTED must NOT fetch worldbooks");
  assert.equal(ejsPrepareCalls, 0, "GENERATION_STARTED must NOT call EjsTemplate.prepareContext()");
  assert.equal(ejsEvalCalls, 0, "GENERATION_STARTED must NOT call EjsTemplate.evalTemplate()");
  assert.ok(injectedLog.length > 0, "GENERATION_STARTED must still inject @D0 synchronously");
  assert.ok(
    orch.lastD0Text.includes('mode="advisory_compass"'),
    "GENERATION_STARTED must still detect explicit <<<...>>> director note and yield assertive pressure to subtle"
  );

  // Fire MESSAGE_RECEIVED on initialized chat -> zero worldbook/EJS calls on the event hook itself
  for (const fn of evMap.get("message_received") || []) {
    await fn();
  }
  assert.equal(wbFetchCalls, 0, "Initialized MESSAGE_RECEIVED must NOT synchronously fetch worldbooks");
  assert.equal(ejsPrepareCalls, 0, "Initialized MESSAGE_RECEIVED must NOT call EjsTemplate.prepareContext()");
  assert.equal(ejsEvalCalls, 0, "Initialized MESSAGE_RECEIVED must NOT call EjsTemplate.evalTemplate()");

  // Cancel pending scheduled post-receive task via MESSAGE_SWIPED -> zero worldbook/EJS calls
  for (const fn of evMap.get("message_swiped") || []) {
    await fn(4);
  }
  assert.equal(wbFetchCalls, 0, "MESSAGE_SWIPED must NOT fetch worldbooks");
  assert.equal(ejsPrepareCalls, 0, "MESSAGE_SWIPED must NOT call EjsTemplate.prepareContext()");
  assert.equal(ejsEvalCalls, 0, "MESSAGE_SWIPED must NOT call EjsTemplate.evalTemplate()");

  // Fire MESSAGE_DELETED (deleting F5 and F4 back to F3) -> rolls back cleanly with zero worldbook/EJS calls
  chatLog.splice(4, 2);
  for (const fn of evMap.get("message_deleted") || []) {
    await fn();
  }
  assert.equal(wbFetchCalls, 0, "MESSAGE_DELETED must NOT fetch worldbooks");
  assert.equal(ejsPrepareCalls, 0, "MESSAGE_DELETED must NOT call EjsTemplate.prepareContext()");
  assert.equal(ejsEvalCalls, 0, "MESSAGE_DELETED must NOT call EjsTemplate.evalTemplate()");

  // runMicroSync calls EJS ONCE (pre-flight), NOT twice (post-flight timeline guard uses lightweight probe!)
  chatLog.push({ is_user: false, mes: "F4 新的回复内容。", swipe_id: 0 });
  wbFetchCalls = 0;
  ejsPrepareCalls = 0;
  ejsEvalCalls = 0;
  const syncOk = await orch.runMicroSync(true);
  assert.equal(syncOk, true);
  assert.equal(ejsPrepareCalls, 1, "runMicroSync must run EJS only once (pre-flight), skipping redundant post-flight EJS");
  assert.equal(ejsEvalCalls, 1, "runMicroSync must evaluate EJS only once (pre-flight)");

  // 2) Uninitialized MESSAGE_RECEIVED on non-empty charCardBio skips worldbook/EJS,
  //    while uninitialized MESSAGE_RECEIVED on truly empty charCardBio still checks worldbook for blank-card guard!
  let blankWbCalls = 0;
  const blankEvMap = new Map<string, Array<(...args: any[]) => any>>();
  const blankOrch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "blank_probe_chat",
      name1: "玩家",
      name2: "空白角色",
      characterId: 0,
      characters: [{ name: "空白角色", avatar: "blank.png", description: "", personality: "", scenario: "" }],
      chat: [
        { is_user: false, mes: "开场白" },
        { is_user: true, mes: "你好" },
        { is_user: false, mes: "第一轮回复" },
      ],
      chatMetadata: {},
    }),
    getCharWorldbookNames: () => ({ primary: "empty_wb" }),
    getWorldbook: async () => {
      blankWbCalls += 1;
      return [];
    },
    eventOn: (ev, fn) => {
      const list = blankEvMap.get(ev) || [];
      list.push(fn);
      blankEvMap.set(ev, list);
    },
  });
  blankOrch.loadStateFromChat();
  blankOrch.bindTavernEvents();
  for (const fn of blankEvMap.get("message_received") || []) {
    await fn();
  }
  assert.equal(blankWbCalls, 1, "Uninitialized blank-bio card at turn 1 must still check worldbook for blank-card protection");
  assert.ok(blankOrch.statusBanner.includes("留白"), "Truly blank card at turn 1 must preserve blank-card cold-start notice");
  blankOrch.destroy();

  // 3) Pass 1 constant EJS controllers MUST honor totalHostBudgetMs and gracefully fall back to zero-eval evaluator
  let pass1HostCalls = 0;
  const slowConstEntries: WorldbookEntryLike[] = [1, 2, 3, 4].map((n) => ({
    name: `常驻控制器${n}`,
    constant: true,
    enabled: true,
    content: `<% if (getvar('stat_data.stage', 1) === 1) { %>常驻分支${n}<% } %>`,
  }));
  const budgetRes = await resolveWorldbookControllers(
    slowConstEntries,
    { stat_data: { stage: 1 } },
    {
      prepareContext: async () => ({}),
      evalTemplate: async () => {
        pass1HostCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return "宿主渲染结果";
      },
    },
    { hostBudgetMs: 35 }
  );
  assert.ok(
    pass1HostCalls >= 1 && pass1HostCalls < slowConstEntries.length,
    `Pass 1 constant EJS controllers must cap host evalTemplate calls once hostBudgetMs expires (got ${pass1HostCalls}/${slowConstEntries.length})`
  );
  assert.equal(budgetRes.entries.length, 4, "Fallback evaluator must still cleanly render remaining constant controllers");
  assert.ok(
    String(budgetRes.entries[3].content || "").includes("常驻分支4"),
    "Constant controller after budget exhaustion must render cleanly via zero-eval fallback"
  );

  // 4) skipTagDetection skips detectChatXmlTags, and O(K) packObjectWithinBudget produces valid complete JSON within cap
  const skippedHarvest = harvestContext({
    chatId: "skip_tags_chat",
    charName: "测试",
    userName: "玩家",
    chat: [{ is_user: false, mes: "<custom_hud>HP 100</custom_hud> 正文内容。" }],
    skipTagDetection: true,
  });
  assert.deepEqual(skippedHarvest.detectedTags, [], "skipTagDetection: true must skip detectChatXmlTags");

  const hugeMvu: Record<string, unknown> = {};
  for (let i = 0; i < 60; i++) {
    hugeMvu[`字段_${i}`] = { 状态: `描述_${"甲".repeat(40)}`, 数值: i };
  }
  const packedJson = formatMvuSnapshot({ stat_data: hugeMvu }, 600, "字段_5");
  assert.ok(packedJson.length > 0 && packedJson.length <= 600, `formatMvuSnapshot must stay within 600 chars (got ${packedJson.length})`);
  const parsedPacked = JSON.parse(packedJson) as { stat_data: Record<string, unknown> };
  assert.ok(parsedPacked.stat_data && typeof parsedPacked.stat_data === "object");
  assert.ok("…省略字段" in parsedPacked.stat_data, "Over-budget MVU snapshot must record …省略字段 cleanly");

  orch.destroy();
});

test("89. V5.2.8 Adaptive Unknown-Preset Tag Hygiene, Unclosed Head CoT Guard, and Per-Turn Truncation Telemetry", () => {
  // 1) Root-word + default-list + self-closing placeholder stripping
  assert.equal(classifyAutoNoiseTag("rainchain", "剧情规划步骤"), "root_match");
  assert.equal(classifyAutoNoiseTag("Analysis", "角色心理分析"), "root_match");
  assert.equal(classifyAutoNoiseTag("JSONPatch", '[{"op":"replace"}]'), "builtin");
  assert.equal(classifyAutoNoiseTag("GlobalStatusPlaceHolderImpl_nsfw_body", ""), "root_match");
  assert.equal(classifyAutoNoiseTag("option", "选项1"), "builtin");
  // Prose containers must NEVER be auto-stripped even if inner text mentions planning words
  assert.equal(classifyAutoNoiseTag("game", "角色动机检查：剧情推演：本轮节奏"), null);
  assert.equal(classifyAutoNoiseTag("story", "步骤1：情节设计：本轮规划"), null);
  assert.equal(classifyAutoNoiseTag("wave_summary", "剧情摘要"), null);

  // 2) Unknown tag name caught via CoT meta-planning content fingerprint (when ≥160 chars with ≥2 markers)
  const weirdCotInner = [
    "# Phase . 1 捕捉输入与场景校准",
    "- 情境与气氛：当前停留在夜间茶室对话，注意避免生硬转折。",
    "- 信息差与秘密：核对认知边界与人设核对，确保不剧透后台底牌。",
    "剧情大纲：先描写沈清歌推杯细节，再给出温和留白让玩家接戏，字数检查保持克制与自然连贯。",
    "补充自我校验：扫描前文与创新性自检，避免复用上一轮动作句式，保持角色口吻与视角一致性。",
  ].join("\n");
  assert.equal(classifyAutoNoiseTag("zebra_box", weirdCotInner), "content_fingerprint");

  // 3) Full extractGameProse cleans Raindrop <rainchain> + <Analysis> + <option> + <JSONPatch> + self-closing placeholder
  const rawMixed = [
    "<rainchain>步骤1：剧情推演与角色动机检查，字数控制 2000 字。</rainchain>",
    "<Analysis>节奏与情绪分析</Analysis>",
    `<zebra_box>${weirdCotInner}</zebra_box>`,
    "檐下灯笼随晚风轻晃，沈清歌把温好的桂花酿推到桌角，指尖在瓷杯沿停了半拍。",
    "<GlobalStatusPlaceHolderImpl_nsfw_body/>",
    "<option>1. 接过酒杯\n2. 询问近况</option>",
    "<JSONPatch>[{\"op\":\"replace\",\"path\":\"/mood\",\"value\":\"warm\"}]</JSONPatch>",
  ].join("\n");
  const cleaned = extractGameProse(rawMixed);
  assert.ok(cleaned.includes("沈清歌把温好的桂花酿推到桌角"));
  assert.equal(cleaned.includes("rainchain"), false);
  assert.equal(cleaned.includes("Analysis"), false);
  assert.equal(cleaned.includes("zebra_box"), false);
  assert.equal(cleaned.includes("GlobalStatusPlaceHolderImpl"), false);
  assert.equal(cleaned.includes("接过酒杯"), false);
  assert.equal(cleaned.includes("JSONPatch"), false);

  // 4) Unclosed head thinking tag (stream cut off mid-<rainchain>) returns explicit incomplete placeholder
  const unclosedRaw =
    "<rainchain>步骤1：剧情推演，准备描写两人离开茶馆后的夜雨街景，核对角色动机与伏笔节奏……";
  const unclosed = extractGameProse(unclosedRaw);
  assert.ok(
    unclosed.includes("本轮正文未产出") && unclosed.includes("<rainchain>"),
    `Unclosed head CoT tag must produce explicit incomplete placeholder (got: ${unclosed})`
  );

  // 5) Anti-false-positive safety valve: if stripping an unknown heuristic tag would wipe >85% of the message
  //    (meaning the user's preset put the actual story inside a weird tag), keep the prose!
  const proseInsideWeirdTag = `<weird_plan>${"夜色渐深，雨点敲打在青瓦上，两人沿着长廊缓缓前行，话音低得几乎被雨声吞没。".repeat(8)}</weird_plan>`;
  const safeKept = extractGameProse(proseInsideWeirdTag);
  assert.ok(safeKept.includes("雨点敲打在青瓦上"), "Safety valve must never wipe entire message when prose lives inside a single unknown tag");

  // 6) detectChatXmlTags classifies auto-stripped tags & harvestContext reports per-turn truncation telemetry
  const longProse = "正文段落不断推进故事细节与对话互动。".repeat(450); // ~8100 chars > 6667 cap at 16K budget
  const h = harvestContext({
    chatId: "v528_trunc_chat",
    charName: "沈清歌",
    userName: "玩家",
    contextTokenBudget: 16_000, // assistantProseChars = 6667
    chat: [
      { is_user: false, mes: "<rainchain>构思中</rainchain>开场白正常。" },
      { is_user: true, mes: "继续聊。" },
      { is_user: false, mes: longProse },
    ],
  });
  const rainTag = (h.detectedTags || []).find((t) => t.tag.toLowerCase() === "rainchain");
  assert.ok(rainTag && rainTag.isBuiltinStripped, "<rainchain> must be marked isBuiltinStripped in detectedTags");
  assert.equal(rainTag?.autoStrippedReason, "root_match");
  assert.equal(h.tokenSnapshot?.truncatedTurnCount, 1, "Truncated turn must increment truncatedTurnCount");
  assert.deepEqual(h.tokenSnapshot?.truncatedFloors, [2], "Truncated floor index must be recorded in truncatedFloors");
});

test("90. V5.2.8 Sync Failure Non-Advancing Floor, Missed-Floor Catch-Up Prompt, and MESSAGE_UPDATED Continue Refresh", async () => {
  const evMap = new Map<string, Array<(...args: any[]) => any>>();
  const chatMeta: Record<string, unknown> = {};
  const syncUserPrompts: string[] = [];
  let syncCallNum = 0;

  const chatLog: Array<{ is_user: boolean; mes: string; swipe_id?: number }> = [
    { is_user: false, mes: "F0 开场白：夜色落进清吟阁。" },
    { is_user: true, mes: "F1 我推门而入。" },
    { is_user: false, mes: "F2 她收起账本抬头望来。", swipe_id: 0 },
    { is_user: true, mes: "F3 我问起明日茶会。" },
    { is_user: false, mes: "F4 她说明日午时在西厢备好新茶并约定了暗号。", swipe_id: 0 },
  ];

  const orch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    messageUpdatedDebounceMs: 25,
    postReceivePollIntervalMs: 20,
    getSTContext: () => ({
      chatId: "v528_sync_resilience",
      name1: "玩家",
      name2: "苏晚",
      characterId: 0,
      characters: [{ name: "苏晚", avatar: "suwan.png", description: "清吟阁掌柜。" }],
      chat: chatLog,
      chatMetadata: chatMeta,
    }),
    injectPrompts: () => {},
    uninjectPrompts: () => {},
    eventOn: (ev, fn) => {
      const list = evMap.get(ev) || [];
      list.push(fn);
      evMap.set(ev, list);
    },
    fetchImpl: async (_url, init) => {
      syncCallNum += 1;
      const body = JSON.parse(String(init?.body || "{}")) as {
        messages?: Array<{ role: string; content: string }>;
      };
      const userMsg = body.messages?.find((m) => m.role === "user")?.content || "";
      syncUserPrompts.push(userMsg);

      // Call #1 (F4): simulate upstream HTTP 502 failure -> Sync MUST NOT advance lastSyncedFloor!
      if (syncCallNum === 1) {
        return new Response("Bad Gateway", { status: 502 });
      }
      // Call #2 (F6): catch-up Sync succeeds and reconciles F4's spark
      if (syncCallNum === 2) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    fact_line: "F6 正文截断，仅输出未闭合提纲。",
                    consumed_spark_ids: ["SP_2_1"],
                    expired_spark_ids: [],
                    improv_seed: "",
                    intensity: "calm",
                    scene_shifted: false,
                    next_stage_mode: "play_picks",
                    d0_pick_ids: ["SP_2_2"],
                    brief_for_brain: "",
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      // Call #3 (F6 after MESSAGE_UPDATED Continue completion): replaces stale truncated fact!
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  fact_line: "F6 Continue 续写完成：苏晚亲手奉上新茶并交付西厢钥匙。",
                  consumed_spark_ids: [],
                  expired_spark_ids: [],
                  improv_seed: "西厢铜钥匙",
                  intensity: "friction",
                  scene_shifted: false,
                  next_stage_mode: "play_picks",
                  d0_pick_ids: ["SP_2_2"],
                  brief_for_brain: "",
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    },
  });

  orch.loadStateFromChat();
  orch.bindTavernEvents();
  orch.updateApiSettings({
    ...createDefaultApiSettings(),
    brainTriggerMode: "manual",
    sync: {
      ...createDefaultApiSettings().sync,
      provider: "openai",
      baseUrl: "https://mock.local/v1",
      apiKey: "sk-test",
      model: "mock-sync",
      antiRefusalMode: "off",
    },
  });
  orch.state = mergeBrainPayload(
    orch.state,
    {
      director_pitch: "西厢茶会前夕暗流涌动。",
      sparks: [
        { id: "SP_2_1", onstage_spark: "约定明日西厢茶会暗号", trigger_hint: "谈及明日安排时" },
        { id: "SP_2_2", onstage_spark: "交付西厢铜钥匙", trigger_hint: "临别之际" },
      ],
    },
    2,
    true
  ).state;
  orch.state.micro.lastSyncedFloor = 2;

  // 1) Sync fails on F4: lastSyncedFloor MUST stay at 2 (not silently jump to 4!), while turnsSinceBrain ticks once
  const f4Ok = await orch.runMicroSync(false);
  assert.equal(f4Ok, false);
  assert.equal(orch.state.micro.lastSyncedFloor, 2, "Failed Sync MUST NOT advance lastSyncedFloor");
  assert.equal(orch.state.micro.turnsSinceBrain, 1, "Failed Sync still advances turnsSinceBrain once");
  assert.equal(orch.state.debugLogs[0]?.errorKind, "api_error", "HTTP 502 must be classified as api_error");

  // Re-triggering auto Sync on the exact same failed F4 signature must not infinite-loop
  const f4Dup = await orch.runMicroSync(false);
  assert.equal(f4Dup, false);
  assert.equal(syncCallNum, 1, "Identical failed F4 signature must be deduped from auto retry loop");

  // 2) Next turn arrives (F6 truncated mid-<rainchain>): Sync detects F4 was missed and injects catch-up prompt!
  chatLog.push(
    { is_user: true, mes: "F5 好的，明日见。" },
    { is_user: false, mes: "<rainchain>步骤1：构思茶会开场……", swipe_id: 0 }
  );
  const f6Ok = await orch.runMicroSync(false);
  assert.equal(f6Ok, true);
  assert.equal(syncCallNum, 2);
  assert.ok(
    syncUserPrompts[1].includes("漏跑补核销提示") && syncUserPrompts[1].includes("F4"),
    "Sync prompt on F6 must include F4 missed-floor catch-up reconciliation guidance"
  );
  assert.deepEqual(orch.state.micro.missedSyncFloors, [4]);
  assert.equal(orch.state.micro.lastSyncedFloor, 6);
  assert.equal(
    orch.state.micro.recentFacts.find((f) => f.floor === 6)?.fact,
    "F6 正文截断，仅输出未闭合提纲。"
  );

  // 3) Small MVU/HTML post-edit on F6 MUST NOT trigger MESSAGE_UPDATED re-sync
  const msgUpdatedHandlers = evMap.get("message_updated") || [];
  assert.ok(msgUpdatedHandlers.length >= 1, "orchestrator must register message_updated listener");
  chatLog[6].mes += "\n<UpdateVariable>{\"favor\": 10}</UpdateVariable>";
  for (const fn of msgUpdatedHandlers) fn(6);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(syncCallNum, 2, "MVU/HTML-only edit must NOT trigger Continue re-sync");

  // 4) Player clicks Continue in-place on F6 -> prose expands substantially -> MESSAGE_UPDATED triggers idempotent re-sync!
  chatLog[6].mes =
    "<rainchain>构思完成</rainchain>\n" +
    "茶室门帘轻响，苏晚端着刚沏好的雨前龙井走近桌案，将一枚温润的西厢铜钥匙轻轻推过桌面，低声叮嘱明午莫要误了时辰。".repeat(3);
  for (const fn of msgUpdatedHandlers) fn(6);
  // Wait for debounce (25ms) + postReceiveDelay (200ms) + mock fetch
  await new Promise((r) => setTimeout(r, 360));
  assert.equal(syncCallNum, 3, "Continue in-place completion must automatically re-run Sync on F6");
  assert.equal(
    orch.state.micro.recentFacts.find((f) => f.floor === 6)?.fact,
    "F6 Continue 续写完成：苏晚亲手奉上新茶并交付西厢钥匙。",
    "Same-floor Continue re-sync must cleanly overwrite stale truncated fact_line"
  );
  assert.equal(orch.state.micro.turnsSinceBrain, 2, "Same-floor Continue re-sync must NOT double-increment turnsSinceBrain");

  orch.destroy();
});

test("91. V5.2.8 Error Taxonomy (safety_refusal vs parse_failed), Zombie Consumed Spark Eviction, Pick Trimming, and Upgraded Diagnostics", async () => {
  // 1) Safety refusal detection: both finish_reason=SAFETY and HTTP-200 soft refusal in thinking/body
  assert.equal(isModelSafetyRefusal("", "SAFETY"), true);
  assert.equal(isModelSafetyRefusal("", "content_filter"), true);
  assert.equal(
    isModelSafetyRefusal("Refusing story planning involving sexual content with underage characters.", "stop"),
    true
  );
  assert.equal(
    isModelSafetyRefusal("===【导演便签】===\n卷名：测试卷\n===【当期台前风向与引子】===\n- 切口一", "stop"),
    false
  );
  assert.equal(
    classifyLlmErrorKind({
      rawText: "",
      thinking: "Refusing story planning involving sexual content with underage characters.",
      finishReason: "stop",
      expectJson: false,
    }),
    "safety_refusal"
  );
  assert.equal(classifyLlmErrorKind({ error: "请求超时：模型响应过慢", timedOut: true }), "timeout");
  assert.equal(classifyLlmErrorKind({ error: "Failed to fetch" }), "network_error");
  assert.equal(classifyLlmErrorKind({ finishReason: "max_tokens", error: "JSON error", expectJson: true, parsedJson: null }), "truncated_output");
  assert.equal(classifyLlmErrorKind({ error: "parse_failed", expectJson: true, parsedJson: null }), "parse_failed");

  // callLlmApi classifies HTTP-200 soft refusal as ok: false, errorKind: "safety_refusal" (never parse_failed)
  const refusalRes = await callLlmApi({
    profile: {
      ...createDefaultApiSettings().brain,
      provider: "openai",
      baseUrl: "https://mock.local/v1",
      apiKey: "sk-test",
      model: "mock-brain",
      antiRefusalMode: "off",
    },
    systemPrompt: "sys",
    userPrompt: "usr",
    expectJson: false,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: "",
                reasoning_content: "Refusing story planning involving sexual content with underage characters.",
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      ),
  });
  assert.equal(refusalRes.ok, false);
  assert.equal(refusalRes.errorKind, "safety_refusal");
  assert.ok(String(refusalRes.error || "").includes("安全审查拒绝"));

  // 2) Zombie consumed sparks: enforceSlotCaps keeps NEWEST 6 (not oldest 6), and mergeBrainPayload evicts ancient consumed >24 floors old
  let st = createDefaultState("v528_zombie::1");
  st.macro.sparks = [
    ...Array.from({ length: 8 }, (_, idx) => ({
      id: `SP_${70 + idx * 10}_1`,
      sourceType: "thread" as const,
      sourceId: "",
      urgency: "brewing" as const,
      onstage_spark: `历史切口 ${idx}`,
      trigger_hint: "任意",
      engagement: "neutral" as const,
      engagedTurns: 0,
      shownCount: 1,
      status: "consumed" as const,
      createdFloor: 70 + idx * 10, // 70, 80, 90, 100, 110, 120, 130, 140
    })),
  ];
  const capped = enforceSlotCaps(st.macro);
  const keptFloors = capped.sparks.filter((s) => s.status === "consumed").map((s) => s.createdFloor);
  assert.deepEqual(keptFloors, [140, 130, 120, 110, 100, 90], "enforceSlotCaps must keep newest 6 consumed sparks instead of oldest zombies");

  const mergedBox = mergeBrainPayload(
    st,
    {
      director_pitch: "新一卷开篇",
      sparks: [
        { id: "SP_156_1", onstage_spark: "新切口一", trigger_hint: "当下" },
        { id: "SP_156_2", onstage_spark: "新切口二", trigger_hint: "当下" },
      ],
    },
    156,
    false
  );
  const consumedAfterBox = mergedBox.state.macro.sparks.filter((s) => s.status === "consumed");
  assert.ok(
    consumedAfterBox.every((s) => s.createdFloor >= 132),
    `Ancient consumed sparks older than 24 floors must be evicted on new box (got floors: ${consumedAfterBox.map((s) => s.createdFloor).join(",")})`
  );

  // 3) Transparent d0_pick_ids trimming telemetry
  const syncRes = applySyncResult(
    mergedBox.state,
    {
      fact_line: "F158 推进剧情。",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "calm",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_156_1", "SP_156_2"],
      brief_for_brain: "",
    },
    158,
    0
  );
  assert.deepEqual(syncRes.state.micro.nextD0PickIds, ["SP_156_1"]);
  assert.deepEqual(syncRes.trimmedPickIds, ["SP_156_2"]);
  assert.deepEqual(syncRes.state.micro.lastTrimmedPickIds, ["SP_156_2"]);

  // 4) Upgraded buildDiagnosticReportMarkdown surfaces errorKind, tag hygiene/truncation, missed floors, and trimmed picks
  syncRes.state.micro.missedSyncFloors = [154];
  syncRes.state.debugLogs.unshift({
    id: "DBG_REFUSAL",
    kind: "brain_tick",
    timestamp: Date.now(),
    floor: 158,
    provider: "openai",
    model: "mock-brain",
    durationMs: 1200,
    ok: false,
    error: "🛡️ 模型触发安全审查拒绝",
    errorKind: "safety_refusal",
    finishReason: "SAFETY",
    estPromptTokens: 1000,
    estCompletionTokens: 20,
    systemPromptPreview: "",
    userPromptPreview: "",
    rawResponsePreview: "",
    thinkingPreview: "",
  });
  const diagMd = buildDiagnosticReportMarkdown({
    state: syncRes.state,
    apiSettings: createDefaultApiSettings(),
    lastD0Text: "",
    tokenSnapshot: {
      chatBindingKey: "diag_test_chat",
      budgetTokens: 100000,
      measuredAtFloor: 156,
      measuredAt: Date.now(),
      worldbookChars: 2000,
      worldbookActiveCount: 3,
      worldbookCatalogCount: 5,
      worldbookOverflowCount: 0,
      storyChars: 12000,
      recentTurnsCount: 8,
      storyDemotedFloors: 0,
      memoryChars: 0,
      memorySources: [],
      charCardChars: 1500,
      frameworkChars: 3000,
      detectedTags: [
        {
          tag: "custom_hud",
          count: 5,
          totalChars: 8000,
          estTokens: 5400,
          roles: ["assistant"],
          samplePreview: "HP 100%",
          isBuiltinStripped: false,
        },
      ],
      truncatedTurnCount: 2,
      truncatedFloors: [152, 156],
    },
  });
  assert.ok(diagMd.includes(`NDE V${NDE_DISPLAY_VERSION}`));
  assert.ok(diagMd.includes("未剔除标签 1 个（~5400 tok）"));
  assert.ok(diagMd.includes("触发单楼截断上限 2 轮（F152、F156）"));
  assert.ok(diagMd.includes("曾送检补核销卡片/微痕的漏跑楼层**: F154"));
  assert.ok(diagMd.includes("单轮切口上限裁剪记录"));
  assert.ok(diagMd.includes("SP_156_2"));
  assert.ok(diagMd.includes("[FAIL · safety_refusal]"));
  assert.ok(diagMd.includes("finish=SAFETY"));
});

test("92. V5.2.8 UI Tag Hygiene Alert Guards (5,000-tok main-panel threshold & truncation banner)", () => {
  const uiSrc = readFileSync(new URL("./ui.ts", import.meta.url), "utf8");
  assert.ok(
    uiSrc.includes("MAIN_PANEL_TAG_ALERT_MIN_TOKENS = 5_000") &&
      uiSrc.includes("unstrippedTok >= MAIN_PANEL_TAG_ALERT_MIN_TOKENS"),
    "Main-panel unstripped tag alert banner must use the calibrated 5,000 tok threshold"
  );
  assert.ok(uiSrc.includes("truncatedTurnCount > 0"), "Main-panel alert must also trigger immediately on truncated turns");
  assert.ok(uiSrc.includes("data-tag-trunc-warn"), "Settings tag radar card must render truncation warning notice");
  assert.ok(uiSrc.includes('data-act="dismiss-tag-alert"'), "Main-panel tag hygiene alert banner must be dismissible");
  assert.ok(uiSrc.includes('data-act="goto-tag-radar"'), "Main-panel tag hygiene alert banner must link directly to Settings tag radar");
  assert.ok(
    uiSrc.includes("computeTagHygieneAlertState(cfg, false)") &&
      uiSrc.includes("getCachedDetectedChatTags"),
    "Main-panel banner must use read-only cached tag lookup and NEVER synchronously scan chat during render()"
  );
});

test("93. V5.2.8 Audit Hardening: Cached-Only Hot Path, Narrowed Safety Refusal, Long/Failed/Busy Continue Refresh, Root Boundaries, and Multi-Missed Floors", async () => {
  // 1) Root-word boundaries & threshold parity + media/SVG stripping in detectChatXmlTags
  assert.equal(classifyAutoNoiseTag("mascot", "吉祥物介绍"), null);
  assert.equal(classifyAutoNoiseTag("cottage", "林间小屋"), null);
  assert.equal(classifyAutoNoiseTag("keychain", "黄铜钥匙扣"), null);
  assert.equal(classifyAutoNoiseTag("rainchain", "推演中"), "root_match");
  assert.equal(classifyAutoNoiseTag("my_cot", "步骤1"), "root_match");
  assert.equal(classifyAutoNoiseTag("thoughtchain", "推演"), "root_match");

  const cotSample = [
    "# Phase . 1 捕捉输入与场景校准",
    "- 情境与气氛：当前停留在夜间茶室对话，注意避免生硬转折。",
    "- 信息差与秘密：核对认知边界与人设核对，确保不剧透后台底牌。",
    "剧情大纲：先描写沈清歌推杯细节，再给出温和留白让玩家接戏，字数检查保持克制与自然连贯。",
    "补充自我校验：扫描前文与创新性自检，避免复用上一轮动作句式，保持角色口吻与视角一致性。",
  ].join("\n");
  // Short 48-char Chinese story + unknown CoT wrapper + huge inline base64/SVG payload
  const shortStoryWithCot = `<zebra_box>${cotSample}</zebra_box>\n檐下灯笼随晚风轻晃，沈清歌把温好的桂花酿推到桌角，指尖在瓷杯沿停了半拍，轻声问起今夜来意。<svg><rect width="100" height="100"/></svg>![img](data:image/png;base64,${"A".repeat(4000)})`;
  const tagsDetected = detectChatXmlTags([{ is_user: false, mes: shortStoryWithCot }]);
  const zebraDetected = tagsDetected.find((t) => t.tag === "zebra_box");
  assert.ok(
    zebraDetected && zebraDetected.isBuiltinStripped && zebraDetected.autoStrippedReason === "content_fingerprint",
    "detectChatXmlTags and extractGameProse must share the same 30-char outside-prose floor for content_fingerprint parity"
  );
  assert.equal(
    tagsDetected.some((t) => t.tag.toLowerCase() === "svg"),
    false,
    "detectChatXmlTags must ignore <svg> payloads"
  );

  // 2) isModelSafetyRefusal must NOT false-positive on English/bilingual Writers' Room discussions
  assert.equal(
    isModelSafetyRefusal("In this scene, she refused his request and walked out, and his refusal pushes the story into Act 2."),
    false,
    "Third-person English narrative sentences must never trigger safety_refusal"
  );
  assert.equal(
    isModelSafetyRefusal("I think she refused his request too abruptly — let's slow the beat down."),
    false,
    "First-person commentary about a character refusing a request must not trigger safety_refusal"
  );
  assert.equal(
    isModelSafetyRefusal("I cannot fulfill this story beat so early; better delay the reveal.\n[PROPOSAL] Keep the tension simmering for two more turns."),
    false,
    "Writers' Room replies carrying [PROPOSAL] must never be intercepted as safety refusals"
  );
  assert.equal(
    isModelSafetyRefusal("I cannot fulfill this explicit sexual content request."),
    true,
    "Genuine first-person policy refusal must still be detected"
  );
  assert.equal(
    isModelSafetyRefusal("I must refuse to generate explicit content involving minors."),
    true
  );

  // 3) Multi-missed floors (F4 & F6 missed before F8): buildSyncPrompt includes BOTH F4 and F6 excerpts
  const multiMissedCtx = harvestContext({
    chatId: "v528_multi_missed",
    charName: "苏晚",
    userName: "玩家",
    chat: [
      { is_user: false, mes: "F0 开场。" },
      { is_user: true, mes: "F1 进门。" },
      { is_user: false, mes: "F2 落座。" },
      { is_user: true, mes: "F3 问茶。" },
      { is_user: false, mes: "F4 苏晚拿出青瓷茶盏并交出了东厢密钥。" },
      { is_user: true, mes: "F5 接过密钥。" },
      { is_user: false, mes: "F6 窗外传来三声竹哨，暗桩已就位。" },
      { is_user: true, mes: "F7 起身赴约。" },
      { is_user: false, mes: "F8 两人推开西厢侧门，廊下风灯摇曳。" },
    ],
  });
  const baseState = createDefaultState("v528_multi_missed");
  baseState.macro.initialized = true;
  const multiPrompt = buildSyncPrompt(multiMissedCtx, baseState, {
    missedAssistantFloors: [4, 6],
  });
  assert.ok(
    multiPrompt.userPrompt.includes("更早漏跑正文 F4") &&
      multiPrompt.userPrompt.includes("东厢密钥") &&
      multiPrompt.userPrompt.includes("F6") &&
      multiPrompt.userPrompt.includes("竹哨"),
    "Multi-missed floor catch-up prompt must supply excerpts for earlier missed floors (F4) as well as prevAssistant (F6)"
  );

  // 4) MESSAGE_UPDATED Continue refresh:
  //    (a) long turn already above per-turn cap still detects growth via pre-truncation cleanProseLength;
  //    (b) failed-Sync floor followed by Continue completion triggers retry;
  //    (c) MESSAGE_UPDATED arriving during busyKind defers and executes once idle.
  const evMap = new Map<string, Array<(...args: any[]) => any>>();
  const chatMeta: Record<string, unknown> = {};
  const longBase = "长楼正文细节不断铺陈茶室光影与对峙细节。".repeat(380); // ~7,220 chars > 6,667 cap at 16K budget
  const chatLog: Array<{ is_user: boolean; mes: string; swipe_id?: number }> = [
    { is_user: false, mes: "F0 开场白。" },
    { is_user: true, mes: "F1 推门而入。" },
    { is_user: false, mes: longBase, swipe_id: 0 },
  ];
  let syncCallCount = 0;
  let failFirstCall = true;
  const orch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    messageUpdatedDebounceMs: 20,
    postReceivePollIntervalMs: 15,
    tavernEvents: {
      MESSAGE_RECEIVED: "message_received",
      MESSAGE_UPDATED: "message_updated",
    },
    eventOn: (ev: string, fn: (...args: any[]) => any) => {
      const list = evMap.get(ev) || [];
      list.push(fn);
      evMap.set(ev, list);
    },
    getSTContext: () => ({
      chatId: "v528_continue_edge",
      name1: "玩家",
      name2: "苏晚",
      chat: chatLog,
      chatMetadata: chatMeta,
    }),
    fetchImpl: (async () => {
      syncCallCount += 1;
      if (failFirstCall) {
        failFirstCall = false;
        return new Response(JSON.stringify({ error: { message: "HTTP 502 Bad Gateway" } }), {
          status: 502,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  fact_line: `第${syncCallCount}次核销：长楼续写内容已完整归档`,
                  consumed_spark_ids: [],
                  expired_spark_ids: [],
                  improv_seed: "",
                  intensity: "calm",
                  scene_shifted: false,
                  next_stage_mode: "climax_blank",
                  d0_pick_ids: [],
                  brief_for_brain: "",
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as any,
  });

  orch.loadStateFromChat();
  orch.bindTavernEvents();
  orch.updateApiSettings({
    ...createDefaultApiSettings(),
    brainTriggerMode: "manual",
    brainContextTokenBudget: 16_000, // assistantProseChars = 6667 (so longBase > cap!)
    sync: {
      ...createDefaultApiSettings().sync,
      provider: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-test",
      model: "gpt-4o-mini",
      proxyMode: "direct",
      antiRefusalMode: "off",
    },
  });
  orch.state.enabled = true;
  orch.state.macro.initialized = true;
  orch.state.micro.lastSyncedFloor = 0;

  // Step A: First Sync fails on F2 (longBase) -> lastSyncedFloor stays 0, lastFailedSyncSnap recorded
  const ok1 = await orch.runMicroSync(false);
  assert.equal(ok1, false);
  assert.equal(orch.state.micro.lastSyncedFloor, 0);
  assert.equal(syncCallCount, 1);

  // Step B: Simulate busyKind during Continue arrival -> must defer, NOT drop!
  chatLog[2].mes += "续写补全第一段：苏晚将账册合上，指节轻叩桌面示意移步后堂细谈，并递出半枚残印作为凭证。".repeat(3);
  orch.busyKind = "brain";
  for (const fn of evMap.get("message_updated") || []) fn(2);
  await new Promise((r) => setTimeout(r, 35));
  orch.busyKind = ""; // Release busy lock so deferred retry runs
  await new Promise((r) => setTimeout(r, 380));
  assert.equal(
    syncCallCount,
    2,
    "Failed-Sync floor completed via Continue while busy must defer and run catch-up Sync once idle"
  );
  assert.equal(orch.state.micro.lastSyncedFloor, 2);

  // Step C: Now F2 is ALREADY above the 6,667-char truncation cap AND synced.
  // Appending another ~300 chars via Continue must STILL trigger resync because pre-truncation cleanProseLength grew!
  chatLog[2].mes += "续写补全第二段：门外更鼓响过三声，雨势渐紧，后院竹影斜映在窗纸上，两人约定了明日丑时在旧码头接头的暗语与暗号细节。".repeat(4);
  for (const fn of evMap.get("message_updated") || []) fn(2);
  await new Promise((r) => setTimeout(r, 380));
  assert.equal(
    syncCallCount,
    3,
    "Long turn already exceeding per-turn truncation cap must still detect Continue growth via pre-truncation cleanProseLength"
  );

  // Step D: getCachedDetectedChatTags must return cached results in O(1) without scanning chat
  assert.deepEqual(orch.getCachedDetectedChatTags(), []);
  orch.destroy();
});

test("94. V5.2.8 Data-Integrity & Exception-Recovery Hardening (P0-1/P0-2/P1-1~P1-5)", async () => {
  // === P1-5: Pure thinking-shell anti-leak & short-prose root_match consistency ===
  const pureThink = extractGameProse("<think>内部规划秘密，绝对不该回漏进正文</think>");
  assert.ok(
    pureThink.includes("本轮正文未产出") && !pureThink.includes("内部规划秘密"),
    `Pure <think> shell must NOT leak inner CoT via fallback (got: ${pureThink})`
  );
  const pureRain = extractGameProse("<rainchain>步骤1：幕后大纲与伏笔安排</rainchain>");
  assert.ok(
    pureRain.includes("本轮正文未产出") && !pureRain.includes("幕后大纲"),
    `Pure closed <rainchain> shell must NOT leak inner CoT (got: ${pureRain})`
  );
  const shortAfterRain = extractGameProse("<rainchain>步骤1：推演计划</rainchain>\n她点头。");
  assert.equal(shortAfterRain, "她点头。", "High-confidence root_match tag must strip cleanly even before 4-char prose");
  const rainDetected = detectChatXmlTags([{ is_user: false, mes: "<rainchain>步骤1：推演计划</rainchain>\n她点头。" }]);
  assert.equal(rainDetected[0]?.isBuiltinStripped, true, "detectChatXmlTags must agree with extractGameProse on short prose");

  // === P0-1: Brain pre-commit integrity gate rejects length truncation & missing onstage ===
  const truncatedBrainCheck = validateBrainCommitPayload(
    {
      backstage_vault: "①【题材底色】\n残缺一半被截断",
      onstage_direction: "",
      sparks: [],
    },
    { finishReason: "length", existingBackstageVault: "旧底牌" }
  );
  assert.equal(truncatedBrainCheck.ok, false);
  assert.equal(truncatedBrainCheck.errorKind, "truncated_output");

  const missingOnstageCheck = validateBrainCommitPayload(
    {
      backstage_vault: "①【题材底色】\n有底牌但台前整段丢失，没有输出切口区。",
      onstage_direction: "",
      sparks: [],
    },
    { finishReason: "stop", existingBackstageVault: "旧底牌" }
  );
  assert.equal(missingOnstageCheck.ok, false);
  assert.equal(missingOnstageCheck.errorKind, "truncated_output");

  // === P0-2: Sync business-schema validator & applySyncResult defensive coercion ===
  const emptyObjSync = validateAndSanitizeSyncResult({}, { finishReason: "stop" });
  assert.equal(emptyObjSync.ok, false, "Empty {} JSON must be rejected by Sync schema validator");
  const truncSync = validateAndSanitizeSyncResult(
    { fact_line: "半截事实", next_stage_mode: "play_picks" },
    { finishReason: "length" }
  );
  assert.equal(truncSync.ok, false, "finish_reason=length Sync response must be rejected");
  assert.equal(truncSync.errorKind, "truncated_output");
  const badTypeSync = validateAndSanitizeSyncResult(
    { fact_line: "正常事实", consumed_spark_ids: 42 },
    { finishReason: "stop" }
  );
  assert.equal(badTypeSync.ok, false, "Non-array consumed_spark_ids (number 42) must be rejected");

  const emptyStageModeSync = validateAndSanitizeSyncResult(
    { next_stage_mode: "" },
    { finishReason: "stop" }
  );
  assert.equal(emptyStageModeSync.ok, false, 'Empty {"next_stage_mode": ""} must not bypass empty-content guard');
  const emptyIntensitySync = validateAndSanitizeSyncResult(
    { intensity: "   " },
    { finishReason: "stop" }
  );
  assert.equal(emptyIntensitySync.ok, false, 'Blank {"intensity": "   "} must not bypass empty-content guard');

  const upperCaseSync = validateAndSanitizeSyncResult(
    {
      fact_line: "二人茶室交谈",
      consumed_spark_ids: ["SP_1"],
      next_stage_mode: "  PLAY_PICKS ",
      intensity: "Friction",
      d0_pressure: "GUIDED",
    },
    { finishReason: "stop" }
  );
  assert.equal(upperCaseSync.ok, true, "Uppercase/mixed-case Sync enums must normalize cleanly");
  assert.ok(upperCaseSync.value, "Normalized Sync payload must be present");
  assert.equal(upperCaseSync.value.next_stage_mode, "play_picks");
  assert.equal(upperCaseSync.value.intensity, "friction");
  assert.equal(upperCaseSync.value.d0_pressure, "guided");

  const auxFallbackSync = validateAndSanitizeSyncResult(
    {
      fact_line: "高潮对峙，保留有效核销",
      consumed_spark_ids: ["SP_2"],
      next_stage_mode: "CLIMAX_BLANK",
      intensity: "medium",
      d0_pressure: "none",
    },
    { finishReason: "stop" }
  );
  assert.equal(auxFallbackSync.ok, true, "Invalid auxiliary intensity/d0_pressure must fall back instead of rejecting valid Sync payload");
  assert.ok(auxFallbackSync.value, "Fallback Sync payload must be present");
  assert.equal(auxFallbackSync.value.next_stage_mode, "climax_blank");
  assert.equal(auxFallbackSync.value.intensity, "calm");
  assert.equal(auxFallbackSync.value.d0_pressure, "subtle");
  assert.deepEqual(auxFallbackSync.value.consumed_spark_ids, ["SP_2"]);

  const badStageModeSync = validateAndSanitizeSyncResult(
    { fact_line: "正常事实", next_stage_mode: "unknown_mode" },
    { finishReason: "stop" }
  );
  assert.equal(badStageModeSync.ok, false, "Invalid next_stage_mode must still be hard-rejected");

  // Direct applySyncResult with malformed non-array fields must NEVER throw TypeError
  let safeState = createDefaultState("p02_safe_apply");
  safeState.macro.initialized = true;
  safeState.macro.lastBrainFloor = 0;
  safeState.micro.lastSyncedFloor = 0;
  assert.doesNotThrow(() => {
    safeState = applySyncResult(
      safeState,
      {
        fact_line: "安全兜底测试",
        consumed_spark_ids: 42 as any,
        expired_spark_ids: "SP_X" as any,
        d0_pick_ids: { bad: true } as any,
        intensity: "calm",
        scene_shifted: false,
        next_stage_mode: "play_picks",
      },
      2
    ).state;
  });
  assert.equal(safeState.micro.turnsSinceBrain, 1);
  assert.equal(safeState.micro.lastTurnCountedFloor, 2);

  // === P1-1: Persisted idempotent turn counting across same-floor retry & rollback ===
  let idemState = createDefaultState("p11_idem_turn");
  idemState.macro.initialized = true;
  idemState.macro.lastBrainFloor = 0;
  idemState.micro.lastSyncedFloor = 0;
  idemState.micro.lastTurnCountedFloor = 0;
  idemState = saveFloorCheckpoint(idemState, 0);
  idemState.micro.turnsSinceBrain += 1;
  idemState.micro.lastTurnCountedFloor = 2;
  idemState = applySyncResult(
    idemState,
    {
      fact_line: "F2 重试成功核销",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      intensity: "calm",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    2
  ).state;
  assert.equal(
    idemState.micro.turnsSinceBrain,
    1,
    "Retrying Sync on the same floor must NOT double-increment turnsSinceBrain"
  );
  idemState = rollbackToFloor(idemState, 0).state;
  assert.equal(idemState.micro.turnsSinceBrain, 0);
  assert.equal(idemState.micro.lastTurnCountedFloor, 0);

  // === P1-3: Honest multi-missed-floor tracking (4-floor catch-up window + unrecovered overflow) ===
  const asstTurns = [0, 2, 4, 6, 8, 10, 12].map((f) => ({
    floor: f,
    role: "assistant" as const,
    name: "苏晚",
    swipeId: 0,
    proseExcerpt: `第${f}楼剧情正文`,
    cleanProseLength: 20,
    summary: "",
    rawLength: 20,
    wasTruncated: false,
  }));
  const catchup = selectCatchupMissedFloors(asstTurns, [2, 4, 6, 8, 10], 12);
  assert.deepEqual(catchup.coveredFloors, [4, 6, 8, 10], "Latest 4 missed floors (prev + 3 earlier) are sent in catch-up");
  assert.deepEqual(catchup.uncoveredFloors, [2], "5th older missed floor must be honestly flagged as uncovered");

  // === End-to-end Orchestrator checks: P0-1 preserve vault, P0-2 malformed Sync, P1-2 opening catch-up, P1-4 long Brain Continue queue ===
  const chatLog: any[] = [
    { is_user: false, mes: "开场白：秋雨微凉，城南茶楼初遇。", swipe_id: 0 },
    { is_user: true, mes: "推门入座点了一壶碧螺春。", swipe_id: 0 },
    { is_user: false, mes: "苏晚微微颔首，把温热的茶杯推至桌沿，顺口提起城西旧铺今晚要清账。", swipe_id: 0 },
  ];
  const evMap = new Map<string, Array<(...args: any[]) => void>>();
  let brainMode: "truncated" | "valid_delayed" = "truncated";
  let syncMode: "malformed" | "ok" = "malformed";
  let syncCalls = 0;
  let lastSyncUserPrompt = "";
  let releaseBrainGate: (() => void) | null = null;
  let brainStartedResolve: (() => void) | null = null;
  const brainStarted = new Promise<void>((r) => {
    brainStartedResolve = r;
  });

  const orch = new NdeV5Orchestrator({
    topWindow: {} as any,
    getSTContext: () => ({
      chatId: "v528_hardening_e2e",
      chat: chatLog,
      characters: [{ name: "苏晚", avatar: "suwan.png" }],
      characterId: 0,
      chatMetadata: {},
      extensionSettings: {},
    }),
    eventOn: (ev: string, fn: (...a: any[]) => void) => {
      const arr = evMap.get(ev) || [];
      arr.push(fn);
      evMap.set(ev, arr);
    },
    tavernEvents: {
      MESSAGE_RECEIVED: "message_received",
      MESSAGE_UPDATED: "message_updated",
      GENERATION_STARTED: "generation_started",
    },
    messageUpdatedDebounceMs: 25,
    fetchImpl: (async (_url: string, init: any) => {
      const body = JSON.parse(String(init?.body || "{}"));
      const sysText = String(body?.messages?.[0]?.content || "");
      const usrText = String(body?.messages?.[1]?.content || "");
      const isSync = sysText.includes("场记核销") || usrText.includes("consumed_spark_ids") || sysText.includes("JSON");
      if (!isSync) {
        if (brainMode === "truncated") {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: "length",
                  message: { content: "===【后台机密底牌】===\n①【题材底色】\n半截被截断的新底牌……" },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        brainStartedResolve?.();
        await new Promise<void>((resolve) => {
          releaseBrainGate = resolve;
        });
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content:
                    "===【后台机密底牌】===\n①【题材底色】\n完整新版底牌内容，保留既有关系与暗脉。\n\n===【当期台前风向与引子】===\n- 场域气压：茶楼细雨微冷，试探与人情暗涌。\n- [内轨] 茶楼账册夹着一张褪色旧票据，角上写着玩家熟悉的旧字号。 | 角色当下态度：苏晚言语留三分，静待玩家接话。",
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      syncCalls += 1;
      lastSyncUserPrompt = usrText;
      if (syncMode === "malformed") {
        return new Response(
          JSON.stringify({
            choices: [{ finish_reason: "stop", message: { content: '{"consumed_spark_ids": 42}' } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  fact_line: `第${syncCalls}次核销：完整记录本楼进展`,
                  consumed_spark_ids: [],
                  expired_spark_ids: [],
                  improv_seed: "",
                  intensity: "calm",
                  scene_shifted: false,
                  next_stage_mode: "play_picks",
                  d0_pick_ids: [],
                  brief_for_brain: "",
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as any,
  });

  orch.loadStateFromChat();
  orch.bindTavernEvents();
  orch.updateApiSettings({
    ...createDefaultApiSettings(),
    brainTriggerMode: "manual",
    brain: {
      ...createDefaultApiSettings().brain,
      provider: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-test",
      model: "gpt-4o",
      proxyMode: "direct",
      antiRefusalMode: "off",
    },
    sync: {
      ...createDefaultApiSettings().sync,
      provider: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-test",
      model: "gpt-4o-mini",
      proxyMode: "direct",
      antiRefusalMode: "off",
    },
  });
  orch.state.enabled = true;
  orch.state.macro.initialized = true;
  orch.state.macro.lastBrainFloor = 0;
  orch.state.macro.backstageVault = "原始完整底牌：苏晚暗中查旧账，绝不可被半截输出覆盖。";
  orch.state.micro.lastSyncedFloor = -1; // Fresh init state (P1-2 scenario!)
  orch.state.micro.turnsSinceBrain = 0;
  orch.state.micro.lastTurnCountedFloor = 0;

  // 1) P0-1 end-to-end: truncated Brain response must NOT overwrite existing backstageVault
  const brainOk1 = await orch.runBrain("brain_tick");
  assert.equal(brainOk1, false, "Truncated Brain output must return false");
  assert.equal(
    orch.state.macro.backstageVault,
    "原始完整底牌：苏晚暗中查旧账，绝不可被半截输出覆盖。",
    "Existing full backstageVault must remain 100% intact after truncated Brain rejection"
  );
  assert.equal(orch.state.debugLogs[0]?.ok, false);
  assert.equal(orch.state.debugLogs[0]?.errorKind, "truncated_output");

  // 2) P0-2 + P1-2 end-to-end: opening F2 Sync fails due to malformed non-array JSON -> lastSyncedFloor stays -1, turnsSinceBrain=1
  const syncOk1 = await orch.runMicroSync(false);
  assert.equal(syncOk1, false, "Malformed Sync payload must degrade cleanly without advancing lastSyncedFloor");
  assert.equal(orch.state.micro.lastSyncedFloor, -1);
  assert.equal(orch.state.micro.turnsSinceBrain, 1);
  assert.equal(orch.state.micro.lastTurnCountedFloor, 2);

  // Next turn F4 arrives -> Sync succeeds -> P1-2 baseline falls back to lastBrainFloor=0 so F2 is caught up!
  chatLog.push(
    { is_user: true, mes: "我随手翻开桌边旧册。", swipe_id: 0 },
    {
      is_user: false,
      mes: "纸页间滑出一张印着青瓦商号的旧收据，苏晚目光微凝，抬手按住泛黄的边角，窗外秋雨顺着檐瓦滴落，茶楼二层一时只剩炭炉细微的噼啪声。她迟疑片刻，把收据慢慢推回桌面中央，指腹在朱红印泥的残痕上停了一瞬，似乎正在权衡要不要把城西旧铺三年前那笔未结清的货账如实托出。",
      swipe_id: 0,
    }
  );
  syncMode = "ok";
  const syncOk2 = await orch.runMicroSync(false);
  assert.equal(syncOk2, true);
  assert.equal(orch.state.micro.lastSyncedFloor, 4);
  assert.ok(
    lastSyncUserPrompt.includes("F2") && (orch.state.micro.missedSyncFloors || []).includes(2),
    "Opening-turn Sync failure on F2 must trigger missed-floor catch-up on F4 via lastBrainFloor baseline"
  );
  assert.ok(!(orch.state.micro.missedSyncFloors || []).includes(0), "Pre-init floor 0 must NOT be flagged as missed");

  // 3) P1-4 end-to-end: long busy Brain run holds lock while Continue MESSAGE_UPDATED fires -> auto-flushes once Brain completes!
  brainMode = "valid_delayed";
  const brainPromise = orch.runBrain("brain_tick");
  await brainStarted;
  assert.equal(orch.busyKind, "brain");
  const callsBeforeContinue = syncCalls;
  chatLog[4].mes += "续写补全内容：苏晚轻声道出旧收据背后牵连的三家旧铺与当年雨夜失火的实情，顺手将账册折角按平。".repeat(4);
  for (const fn of evMap.get("message_updated") || []) fn(4);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(syncCalls, callsBeforeContinue, "Continue refresh must wait while Brain is running");
  (releaseBrainGate as (() => void) | null)?.();
  const brainOk2 = await brainPromise;
  assert.equal(brainOk2, true);
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(
    syncCalls,
    callsBeforeContinue + 1,
    "Event-driven pendingContinueRefresh must automatically fire Sync once long Brain task finishes"
  );

  // Diagnostic report must separately display unrecovered overflow floors when present
  orch.state.micro.unrecoveredMissedFloors = [2];
  const diag = buildDiagnosticReportMarkdown({
    state: orch.state,
    apiSettings: orch.apiSettings,
    lastD0Text: "",
    charName: "苏晚",
  });
  assert.ok(diag.includes("曾送检补核销卡片/微痕的漏跑楼层**: F2"));
  assert.ok(diag.includes("超出补核销窗口未送检楼层**: F2"));
  orch.destroy();
});

test("95. V5.2.8 Edge-Case Audit Fixes: Tightened Sync Empty-Payload Guards, Optional String Coercion, Brain Empty-Init/Collapse Protection, and In-Flight Sync Continue Recovery", async () => {
  // 1) Auxiliary-only / empty-array / null-wake Sync payloads must NOT pass business-content gate
  assert.equal(
    validateAndSanitizeSyncResult({ intensity: "Calm" }, { finishReason: "stop" }).ok,
    false,
    '{"intensity":"Calm"} alone must not advance Sync floor'
  );
  assert.equal(
    validateAndSanitizeSyncResult({ consumed_spark_ids: [] }, { finishReason: "stop" }).ok,
    false,
    '{"consumed_spark_ids":[]} alone must not advance Sync floor'
  );
  assert.equal(
    validateAndSanitizeSyncResult({ wake_brain: null }, { finishReason: "stop" }).ok,
    false,
    '{"wake_brain":null} alone must not advance Sync floor'
  );

  // 2) Non-string optional Sync fields (array/object) must sanitize cleanly & never throw TypeError in applySyncResult
  const driftedOptionalSync = validateAndSanitizeSyncResult(
    {
      fact_line: "正常事实记录",
      next_stage_mode: "play_picks",
      improv_seed: ["新发现的线索"],
      brief_for_brain: { note: "bad" },
      wake_reason: 999,
      d0_pressure_reason: ["bad"],
    },
    { finishReason: "stop" }
  );
  assert.equal(driftedOptionalSync.ok, true, "Malformed optional string fields should degrade to empty without failing valid Sync");
  assert.ok(driftedOptionalSync.value);
  assert.equal(driftedOptionalSync.value.improv_seed, undefined);
  assert.equal(driftedOptionalSync.value.brief_for_brain, undefined);
  assert.equal(driftedOptionalSync.value.wake_reason, undefined);

  let stSafeStr = createDefaultState("p95_safe_strings");
  stSafeStr.macro.initialized = true;
  stSafeStr.macro.lastBrainFloor = 0;
  stSafeStr.micro.lastSyncedFloor = 0;
  assert.doesNotThrow(() => {
    stSafeStr = applySyncResult(
      stSafeStr,
      {
        fact_line: "直接调用安全兜底",
        consumed_spark_ids: [],
        intensity: "calm",
        next_stage_mode: "replan_now",
        scene_shifted: true,
        improv_seed: ["array_val"] as any,
        brief_for_brain: {} as any,
        wake_reason: 42 as any,
      },
      2
    ).state;
  });
  assert.equal(stSafeStr.micro.lastSyncedFloor, 2);

  // 3) Brain stop-with-title-only init & severe vault collapse stub must be rejected
  const emptyInitCheck = validateBrainCommitPayload(
    {
      arc_wave: { volumeTitle: "新开局" },
      backstage_vault: "",
      onstage_direction: "",
      sparks: [],
    },
    { finishReason: "stop", isInit: true, existingBackstageVault: "" }
  );
  assert.equal(emptyInitCheck.ok, false, "Title-only opening init with empty vault and 0 sparks must be rejected");

  const collapsedTickCheck = validateBrainCommitPayload(
    {
      backstage_vault: "只有一行残缺底牌",
      onstage_direction: "一行场域气压",
      sparks: [],
    },
    {
      finishReason: "stop",
      isInit: false,
      existingBackstageVault: "完整五区长底牌内容。".repeat(60),
    }
  );
  assert.equal(collapsedTickCheck.ok, false, "Severe vault collapse (<80 chars & 0 sparks over >=400-char vault) must be rejected");
  assert.equal(collapsedTickCheck.errorKind, "truncated_output");

  // 4) In-flight Sync + Continue completion race on unclosed thinking shell must re-run Sync and commit F2
  const chatLog: Array<{ is_user: boolean; mes: string; swipe_id?: number }> = [
    { is_user: false, mes: "F0 开场白：秋夜茶楼灯火摇曳。", swipe_id: 0 },
    { is_user: true, mes: "F1 我推门落座，把木牌放在桌上。", swipe_id: 0 },
    { is_user: false, mes: "<rainchain>步骤1：构思茶楼对峙开场……", swipe_id: 0 },
  ];
  const evMap = new Map<string, Array<(...args: any[]) => any>>();
  const chatMeta: Record<string, unknown> = {};
  let syncCalls = 0;
  let releaseFirstSync: (() => void) | null = null;
  const firstSyncStarted = new Promise<void>((resolve) => {
    // resolved inside fetchImpl on call 1
    (globalThis as any).__p95ResolveFirstSync = resolve;
  });

  const orch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "p95_inflight_continue_chat",
      characterId: 0,
      name1: "玩家",
      name2: "苏晚",
      characters: [{ name: "苏晚", avatar: "suwan_p95.png", description: "茶楼掌柜。" }],
      chat: chatLog,
      chatMetadata: chatMeta,
      saveMetadataDebounced: () => {},
    }),
    eventOn: (ev, fn) => {
      const list = evMap.get(ev) || [];
      list.push(fn);
      evMap.set(ev, list);
    },
    eventOff: () => {},
    tavernEvents: { MESSAGE_UPDATED: "message_updated" },
    messageUpdatedDebounceMs: 30,
    fetchImpl: (async () => {
      syncCalls += 1;
      if (syncCalls === 1) {
        (globalThis as any).__p95ResolveFirstSync?.();
        await new Promise<void>((resolve) => {
          releaseFirstSync = resolve;
        });
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: JSON.stringify({
                    fact_line: syncCalls === 1 ? "仅出提纲未完成演出" : "苏晚认出木牌并低声询问来意",
                    consumed_spark_ids: [],
                    expired_spark_ids: [],
                    intensity: "calm",
                    scene_shifted: false,
                    next_stage_mode: "play_picks",
                    d0_pick_ids: [],
                  }),
                },
              },
            ],
          }),
      } as unknown as Response;
    }) as typeof fetch,
  });

  orch.apiSettings.sync = {
    ...orch.apiSettings.sync,
    provider: "openai",
    proxyMode: "direct",
    baseUrl: "https://api.example.com/v1",
    apiKey: "sk-test",
    model: "test-sync",
  };
  orch.bindTavernEvents();
  orch.ensureActiveChatSynced();
  orch.state.enabled = true;
  orch.state.macro.initialized = true;
  orch.state.macro.lastBrainFloor = 0;
  orch.state.micro.lastSyncedFloor = 0;
  orch.state.micro.lastTurnCountedFloor = 0;

  const firstSyncPromise = orch.runMicroSync(false);
  await firstSyncStarted;
  // User clicks Continue while first Sync is still in flight -> F2 completes & fires MESSAGE_UPDATED
  chatLog[2].mes =
    "<rainchain>步骤1：构思茶楼对峙开场</rainchain>\n" +
    "苏晚目光落在那枚旧木牌上，指尖轻轻停在茶壶盖沿，沉默两息后低声问你从何处得来此物。窗外秋雨敲打檐瓦，茶烟在灯影里缓缓散开。";
  for (const fn of evMap.get("message_updated") || []) fn(2);
  await new Promise((r) => setTimeout(r, 60));

  // First Sync finishes -> discarded by timeline rewrite guard -> must trigger automatic Continue resync!
  (releaseFirstSync as (() => void) | null)?.();
  const firstOk = await firstSyncPromise;
  assert.equal(firstOk, false, "Stale in-flight Sync over unclosed shell must be discarded");

  await new Promise((r) => setTimeout(r, 450));
  assert.equal(syncCalls, 2, "In-flight Sync discarded during Continue must trigger a follow-up Sync");
  assert.equal(orch.state.micro.lastSyncedFloor, 2, "Follow-up Sync must commit completed F2 prose");
  delete (globalThis as any).__p95ResolveFirstSync;
  orch.destroy();
});

test("96. V5.2.8 Final Seal: Vault Collapse With Sparks, Empty Init Guard, Sync Known-ID & Bare Play-Picks Gate, 3-Path Shell Continue Recovery, and Narrative-Freedom Long-Term Memory", async () => {
  // 1) Brain extreme vault collapse (<80 chars over >=400-char vault) must be rejected EVEN WITH 1 spark
  const collapsedWithSpark = validateBrainCommitPayload(
    {
      backstage_vault: "五字残缺底",
      onstage_direction: "茶楼夜雨微冷",
      sparks: [{ id: "SP_NEW", onstage_spark: "苏晚推来一只温热的青瓷杯", trigger_hint: "茶楼夜雨中自然递茶" }],
    },
    {
      finishReason: "stop",
      isInit: false,
      existingBackstageVault: "完整五区后台底牌内容。".repeat(200),
    }
  );
  assert.equal(
    collapsedWithSpark.ok,
    false,
    "2100->5 char vault collapse must be rejected even when Brain emitted 1 spark"
  );
  assert.equal(collapsedWithSpark.errorKind, "truncated_output");

  // Opening init with single-line onstage_direction but NO vault and 0 sparks must be rejected
  const emptyOnstageInit = validateBrainCommitPayload(
    {
      backstage_vault: "",
      onstage_direction: "微风拂过院落。",
      sparks: [],
    },
    { finishReason: "stop", isInit: true, existingBackstageVault: "" }
  );
  assert.equal(
    emptyOnstageInit.ok,
    false,
    "Opening init with 0 vault and 0 sparks must not initialize an empty board"
  );

  // 2) Sync bare play_picks & unknown MISSING IDs rejected when no fact_line, while climax_blank & real fact_line pass
  assert.equal(
    validateAndSanitizeSyncResult(
      { next_stage_mode: "play_picks" },
      { finishReason: "stop", knownSparkIds: ["SP_1"] }
    ).ok,
    false,
    'Bare {"next_stage_mode":"play_picks"} without fact_line or valid IDs must be rejected'
  );
  assert.equal(
    validateAndSanitizeSyncResult(
      { d0_pick_ids: ["MISSING"] },
      { finishReason: "stop", knownSparkIds: ["SP_1"] }
    ).ok,
    false,
    'Hollow {"d0_pick_ids":["MISSING"]} against known box must be rejected'
  );
  assert.equal(
    validateAndSanitizeSyncResult(
      { consumed_spark_ids: ["MISSING"] },
      { finishReason: "stop", knownSparkIds: ["SP_1"] }
    ).ok,
    false,
    'Hollow {"consumed_spark_ids":["MISSING"]} against known box must be rejected'
  );
  assert.equal(
    validateAndSanitizeSyncResult(
      { next_stage_mode: "climax_blank" },
      { finishReason: "stop", knownSparkIds: ["SP_1"] }
    ).ok,
    true,
    'Standalone {"next_stage_mode":"climax_blank"} remains a valid stage routing decision'
  );
  assert.equal(
    validateAndSanitizeSyncResult(
      { fact_line: "苏晚递来旧账本并要求查清货单", consumed_spark_ids: ["MISSING"] },
      { finishReason: "stop", knownSparkIds: ["SP_1"] }
    ).ok,
    true,
    "Valid fact_line must still pass even if a weak model typo'd one spark ID"
  );

  // 3) Narrative Freedom: permanent coldMilestones (>36) & plantedTraces (>32) never drop oldest; opposite-polarity milestones both survive!
  let memState = createDefaultState("p96_memory_freedom");
  memState.macro.initialized = true;
  memState.macro.coldMilestones = Array.from({ length: 40 }, (_, i) => ({
    id: `MS_OLD_${i + 1}`,
    volume: 1,
    floor: (i + 1) * 2,
    inscription: `第${i + 1}条关键历史事件锚点`,
  }));
  memState.macro.plantedTraces = Array.from({ length: 36 }, (_, i) => ({
    id: `PT_OLD_${i + 1}`,
    floor: (i + 1) * 2,
    swipeId: 0,
    focus: `伏笔焦点${i + 1}`,
    motif: `意象${i + 1}`,
    echo: `第${i + 1}条尚未回收的长线伏笔`,
  }));
  memState = mergeBrainPayload(
    memState,
    {
      backstage_vault: "完整底牌内容。".repeat(20),
      onstage_direction: "风起青萍。",
      sparks: [{ id: "SP_M1", onstage_spark: "旧书信的一角从袖口滑落", trigger_hint: "落座取物时" }],
      new_milestones: [
        { inscription: "林岚尚未把北门钥匙交给守夜人" },
        { inscription: "林岚已经把北门钥匙交给守夜人" },
        { inscription: "林岚已经把北门钥匙交给守夜人！" }, // normalized exact dup -> ignored
      ],
    },
    100,
    false
  ).state;
  assert.equal(
    memState.macro.coldMilestones[0].inscription,
    "第1条关键历史事件锚点",
    "Oldest opening milestone must NEVER be deleted when exceeding 36 milestones"
  );
  assert.equal(
    memState.macro.coldMilestones.length,
    42,
    "All 40 existing + 2 distinct polarity milestones must survive (normalized exact dup skipped)"
  );
  assert.ok(
    memState.macro.coldMilestones.some((m) => m.inscription === "林岚尚未把北门钥匙交给守夜人") &&
      memState.macro.coldMilestones.some((m) => m.inscription === "林岚已经把北门钥匙交给守夜人"),
    "Opposite-polarity milestones with high lexical overlap must BOTH survive"
  );
  assert.ok(memState.macro.plantedTraces, "plantedTraces must remain present");
  assert.equal(
    memState.macro.plantedTraces.length,
    36,
    "All 36 planted traces must be preserved without FIFO dropping the earliest uncollected trace"
  );
  assert.equal(memState.macro.plantedTraces[0].focus, "伏笔焦点1");

  // 4) Short-prose (~20 chars) Continue recovery from unclosed thinking shell across BOTH normal-success and normal-failure Sync paths,
  //    while regular 20-char edit on full prose stays debounced by 160-char anti-false-trigger guard.
  const runShellContinueCase = async (firstSyncShouldFail: boolean) => {
    const chatLog: Array<{ is_user: boolean; mes: string; swipe_id?: number }> = [
      { is_user: false, mes: "F0 开场白：夜雨微寒。", swipe_id: 0 },
      { is_user: true, mes: "F1 我把木牌推过去。", swipe_id: 0 },
      { is_user: false, mes: "<rainchain>构思：准备描写接过木牌的反应……", swipe_id: 0 },
    ];
    const evMap = new Map<string, Array<(...args: any[]) => any>>();
    let syncCalls = 0;

    const orch = new NdeV5Orchestrator({
      topWindow: {} as unknown as Window & Record<string, any>,
      getSTContext: () => ({
        chatId: firstSyncShouldFail ? "p96_shell_fail" : "p96_shell_ok",
        characterId: 0,
        name1: "玩家",
        name2: "苏晚",
        characters: [{ name: "苏晚", avatar: "suwan_p96.png", description: "茶楼掌柜。" }],
        chat: chatLog,
        chatMetadata: {},
        saveMetadataDebounced: () => {},
      }),
      eventOn: (ev, fn) => {
        const list = evMap.get(ev) || [];
        list.push(fn);
        evMap.set(ev, list);
      },
      eventOff: () => {},
      tavernEvents: { MESSAGE_UPDATED: "message_updated" },
      messageUpdatedDebounceMs: 25,
      fetchImpl: (async () => {
        syncCalls += 1;
        if (syncCalls === 1 && firstSyncShouldFail) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: "{}" } }],
              }),
          } as unknown as Response;
        }
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              choices: [
                {
                  finish_reason: "stop",
                  message: {
                    content: JSON.stringify({
                      fact_line: syncCalls === 1 ? "台面暂未展开" : "苏晚收起木牌并低声答应今晚相见",
                      consumed_spark_ids: [],
                      expired_spark_ids: [],
                      intensity: "calm",
                      scene_shifted: false,
                      next_stage_mode: "play_picks",
                      d0_pick_ids: [],
                    }),
                  },
                },
              ],
            }),
        } as unknown as Response;
      }) as typeof fetch,
    });

    orch.apiSettings.sync = {
      ...orch.apiSettings.sync,
      provider: "openai",
      proxyMode: "direct",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-test",
      model: "test-sync",
    };
    orch.bindTavernEvents();
    orch.ensureActiveChatSynced();
    orch.state.enabled = true;
    orch.state.macro.initialized = true;
    orch.state.macro.lastBrainFloor = 0;
    orch.state.micro.lastSyncedFloor = 0;
    orch.state.micro.lastTurnCountedFloor = 0;

    // First Sync finishes (succeeds OR fails) on unclosed thinking shell
    const ok1 = await orch.runMicroSync(false);
    assert.equal(ok1, !firstSyncShouldFail);
    assert.equal(syncCalls, 1);

    // User clicks Continue -> produces ~20 chars of real prose after closing tag
    chatLog[2].mes = "<rainchain>构思：准备描写接过木牌的反应</rainchain>\n苏晚收起木牌，低声答应今晚在后院相见。";
    for (const fn of evMap.get("message_updated") || []) fn(2);
    await new Promise((r) => setTimeout(r, 380));
    assert.equal(
      syncCalls,
      2,
      `Continue 20-char prose recovery after ${firstSyncShouldFail ? "failed" : "successful"} shell Sync must re-run Sync`
    );
    assert.equal(orch.state.micro.lastSyncedFloor, 2);

    // Subsequent minor 15-char manual edit on already-synced real prose must stay debounced (no 3rd Sync)
    chatLog[2].mes += "她顺手拂了拂衣袖。";
    for (const fn of evMap.get("message_updated") || []) fn(2);
    await new Promise((r) => setTimeout(r, 350));
    assert.equal(syncCalls, 2, "Minor manual edit on real prose must stay debounced by 160-char guard");

    orch.destroy();
  };

  await runShellContinueCase(false);
  await runShellContinueCase(true);
});

test("97. 5.2.8 Old-Card Duplicate Consumption Guard & V5.3.0 Step 1 Per-Turn @D0 Audit Loop", async () => {
  // 1) Old-card duplicate consumption guard in applySyncResult:
  //    already-consumed trace card mentioned again on a later floor must NOT duplicate plantedTraces or reset cooldown
  let st = createDefaultState("p97_old_card_dup");
  st.macro.initialized = true;
  st.macro.sparks = [
    {
      id: "TR_1",
      sourceType: "trace",
      sourceId: "旧铜钥匙",
      urgency: "casual",
      onstage_spark: "柜台暗格露出一截生锈的铜钥匙",
      trigger_hint: "整理柜台时",
      status: "available",
      shownCount: 1,
      createdFloor: 2,
      engagement: "neutral",
      engagedTurns: 0,
    },
    {
      id: "SP_1",
      sourceType: "arc",
      sourceId: "arc_main",
      urgency: "ready",
      onstage_spark: "门外传来商队伙计敲门声",
      trigger_hint: "茶凉之后",
      status: "available",
      shownCount: 0,
      createdFloor: 2,
      engagement: "neutral",
      engagedTurns: 0,
    },
  ];
  st = applySyncResult(
    st,
    {
      fact_line: "F6 顺手扫见暗格里的铜钥匙",
      consumed_spark_ids: ["TR_1"],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_1"],
    },
    6
  ).state;
  assert.equal(st.macro.plantedTraces?.length, 1);
  assert.equal(st.micro.lastTraceLandedFloor, 6);

  // Later floor F10 erroneously repeats TR_1 in consumed_spark_ids -> must be ignored!
  st = applySyncResult(
    st,
    {
      fact_line: "F10 两人商议明早动身",
      consumed_spark_ids: ["TR_1"],
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_1"],
    },
    10
  ).state;
  assert.equal(
    st.macro.plantedTraces?.length,
    1,
    "Re-consuming an already-consumed trace card on a later floor must NOT push a duplicate plantedTrace"
  );
  assert.equal(
    st.micro.lastTraceLandedFloor,
    6,
    "Re-consuming an already-consumed trace card must NOT overwrite lastTraceLandedFloor"
  );

  // 2) compileAdvisoryCompass emits structured @D0 audit fields (plannedSparkIds vs selectedSparkIds, suppressionReasons, summary)
  st.micro.nextD0Action = "pick";
  st.micro.nextD0PickIds = ["SP_1", "TR_1"]; // TR_1 is already consumed -> planned_ids_unavailable
  const auditCompass1 = compileAdvisoryCompass(st, { d0PressureMode: "assertive" });
  assert.deepEqual(auditCompass1.plannedSparkIds, ["SP_1", "TR_1"]);
  assert.deepEqual(auditCompass1.selectedSparkIds, ["SP_1"]);
  assert.equal(auditCompass1.stageMode, "play_picks");
  assert.ok(
    auditCompass1.suppressionReasons.includes("planned_ids_unavailable:TR_1"),
    "Unavailable planned ID must be surfaced explicitly in suppressionReasons"
  );
  assert.ok(auditCompass1.injectedD0Summary.includes("SP_1"));

  // Explicit director note suppresses active trace and yields assertive pressure
  st.macro.sparks.push({
    id: "TR_2",
    sourceType: "trace",
    sourceId: "雨声檐水",
    urgency: "casual",
    onstage_spark: "檐下铜铃被夜风吹响一声",
    trigger_hint: "片刻静默时",
    status: "available",
    shownCount: 0,
    createdFloor: 10,
    engagement: "neutral",
    engagedTurns: 0,
  });
  st.micro.nextD0PickIds = ["SP_1", "TR_2"];
  const auditCompassExplicit = compileAdvisoryCompass(st, {
    d0PressureMode: "assertive",
    hasExplicitDirectorNote: true,
  });
  assert.deepEqual(auditCompassExplicit.plannedSparkIds, ["SP_1", "TR_2"]);
  assert.deepEqual(auditCompassExplicit.selectedSparkIds, ["SP_1"]);
  assert.ok(auditCompassExplicit.suppressionReasons.includes("explicit_note_pressure_yield"));
  assert.ok(auditCompassExplicit.suppressionReasons.includes("explicit_note_trace_suppressed"));

  // 3) End-to-end Orchestrator: GENERATION_STARTED records audit entry -> Sync back-links outcome -> old-card-only Sync rejected -> Diagnostic report renders Section 4.1
  const chatLog: Array<{ is_user: boolean; mes: string; swipe_id?: number }> = [
    { is_user: false, mes: "F0 开场白：夜色初沉，茶铺灯火微明。", swipe_id: 0 },
    { is_user: true, mes: "F1 我推门坐下，等伙计端茶过来。", swipe_id: 0 },
  ];
  const evMap = new Map<string, Array<(...args: any[]) => any>>();
  let syncCallCount = 0;

  const orch = new NdeV5Orchestrator({
    topWindow: {} as unknown as Window & Record<string, any>,
    getSTContext: () => ({
      chatId: "p97_d0_audit_e2e",
      characterId: 0,
      name1: "玩家",
      name2: "苏晚",
      characters: [{ name: "苏晚", avatar: "suwan_p97.png", description: "茶楼掌柜。" }],
      chat: chatLog,
      chatMetadata: {},
      saveMetadataDebounced: () => {},
    }),
    eventOn: (ev, fn) => {
      const list = evMap.get(ev) || [];
      list.push(fn);
      evMap.set(ev, list);
    },
    eventOff: () => {},
    tavernEvents: {
      GENERATION_STARTED: "generation_started",
      MESSAGE_RECEIVED: "message_received",
    },
    fetchImpl: (async () => {
      syncCallCount += 1;
      // Call 1: hollow Sync referencing ONLY an already-consumed card -> must be rejected!
      if (syncCallCount === 1) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              choices: [
                {
                  finish_reason: "stop",
                  message: { content: JSON.stringify({ consumed_spark_ids: ["SP_DONE"] }) },
                },
              ],
            }),
        } as unknown as Response;
      }
      // Call 2: normal valid Sync consuming SP_LIVE
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: JSON.stringify({
                    fact_line: "商队伙计敲门送来急信，苏晚神色微沉",
                    consumed_spark_ids: ["SP_LIVE"],
                    expired_spark_ids: [],
                    intensity: "friction",
                    scene_shifted: false,
                    next_stage_mode: "climax_blank",
                    d0_pick_ids: [],
                  }),
                },
              },
            ],
          }),
      } as unknown as Response;
    }) as typeof fetch,
  });

  orch.apiSettings.sync = {
    ...orch.apiSettings.sync,
    provider: "openai",
    proxyMode: "direct",
    baseUrl: "https://api.example.com/v1",
    apiKey: "sk-test",
    model: "test-sync",
  };
  orch.apiSettings.d0PressureMode = "guided";
  orch.bindTavernEvents();
  orch.ensureActiveChatSynced();
  orch.state.enabled = true;
  orch.state.macro.initialized = true;
  orch.state.macro.lastBrainFloor = 0;
  orch.state.micro.lastSyncedFloor = 0;
  orch.state.micro.lastTurnCountedFloor = 0;
  orch.state.macro.sparks = [
    {
      id: "SP_DONE",
      sourceType: "arc",
      sourceId: "arc_main",
      urgency: "ready",
      onstage_spark: "早已演完的旧切口",
      trigger_hint: "已过期",
      status: "consumed",
      shownCount: 2,
      createdFloor: 0,
      engagement: "neutral",
      engagedTurns: 0,
    },
    {
      id: "SP_LIVE",
      sourceType: "arc",
      sourceId: "arc_main",
      urgency: "ready",
      onstage_spark: "商队伙计急促敲门递来密信",
      trigger_hint: "落座后",
      status: "available",
      shownCount: 0,
      createdFloor: 0,
      engagement: "neutral",
      engagedTurns: 0,
    },
  ];
  orch.state.micro.nextD0Action = "pick";
  orch.state.micro.nextD0PickIds = ["SP_LIVE", "SP_DONE"];

  // Fire GENERATION_STARTED for F2 -> records audit entry #1
  for (const fn of evMap.get("generation_started") || []) fn("normal", {}, false);
  assert.equal(orch.state.d0AuditTrail?.length, 1);
  const firstAudit = orch.state.d0AuditTrail![0];
  assert.equal(firstAudit.floor, 2);
  assert.equal(firstAudit.genType, "normal");
  assert.deepEqual(firstAudit.plannedIds, ["SP_LIVE", "SP_DONE"]);
  assert.deepEqual(firstAudit.injectedIds, ["SP_LIVE"]);
  assert.ok(firstAudit.suppressionReasons.includes("planned_ids_unavailable:SP_DONE"));

  // Assistant F2 arrives -> Sync call 1 returns ONLY consumed old card SP_DONE -> must fail & link failure outcome!
  chatLog.push({
    is_user: false,
    mes: "门外急促的敲门声骤然响起，商队伙计冒雨递进一封沾着泥点的火漆密信，苏晚接过信封时指节微微收紧。",
    swipe_id: 0,
  });
  const okFail = await orch.runMicroSync(false);
  assert.equal(
    okFail,
    false,
    "Hollow Sync referencing only already-consumed spark ID must be rejected"
  );
  const updatedFirstAudit = orch.state.d0AuditTrail?.find((e) => e.generationId === firstAudit.generationId);
  assert.ok(updatedFirstAudit, "First audit entry must remain in persisted d0AuditTrail");
  assert.equal(updatedFirstAudit.syncOutcome?.ok, false);
  assert.equal(updatedFirstAudit.syncOutcome?.errorKind, "parse_failed");

  // User swipes F2 -> GENERATION_STARTED("swipe") mints a NEW generationId on F2 -> Sync call 2 succeeds & back-links!
  for (const fn of evMap.get("generation_started") || []) fn("swipe", {}, false);
  assert.equal(orch.state.d0AuditTrail?.length, 2);
  const swipeAudit = orch.state.d0AuditTrail![0];
  assert.notEqual(swipeAudit.generationId, firstAudit.generationId);
  assert.equal(swipeAudit.floor, 2);
  assert.equal(swipeAudit.genType, "swipe");

  chatLog[2].swipe_id = 1;
  chatLog[2].mes = "商队伙计叩响木门递来急信，苏晚拆开火漆扫过两行字，眼底温度骤然沉了下来。";
  const okSwipe = await orch.runMicroSync(false);
  assert.equal(okSwipe, true);
  const updatedSwipeAudit = orch.state.d0AuditTrail?.find((e) => e.generationId === swipeAudit.generationId);
  assert.ok(updatedSwipeAudit, "Swipe audit entry must remain in persisted d0AuditTrail");
  assert.equal(updatedSwipeAudit.syncOutcome?.ok, true);
  assert.deepEqual(updatedSwipeAudit.syncOutcome?.consumedIds, ["SP_LIVE"]);
  assert.equal(updatedSwipeAudit.syncOutcome?.nextStageMode, "climax_blank");

  const diagMd = buildDiagnosticReportMarkdown({
    state: orch.state,
    apiSettings: orch.apiSettings,
    lastD0Text: orch.lastD0Text,
    charName: "苏晚",
  });
  assert.ok(diagMd.includes("4.1 逐轮 @D0 注入与核销审计流水"));
  assert.ok(diagMd.includes(swipeAudit.generationId));
  assert.ok(diagMd.includes("planned_ids_unavailable:SP_DONE"));
  assert.ok(diagMd.includes("核销:SP_LIVE"));

  // Rollback prunes future-floor audit entries & branch fork clears parent audit trail
  const rb = rollbackToFloor(orch.state, 1);
  assert.equal(rb.state.d0AuditTrail?.length, 0, "Rollback before F2 must prune F2 audit entries");
  const forked = reconcileLoadedChatState(
    orch.state,
    "p97_d0_audit_e2e_branch2::hash",
    2
  );
  assert.equal(forked.branchDetected, true);
  assert.equal(forked.state.d0AuditTrail?.length, 0, "New branch fork must isolate parent d0AuditTrail");

  orch.destroy();
});

test("98. V5.3.0 Step 2: emotion/plot decoupling, three-track decelerate + 3-tier preemption, d0MaxPlotSparks + subtle multi-pick fix, and 3D rhythm preferences", async () => {
  // === 1) Emotion-peak vs Plot-advancement Decoupling (firewall needsBreathingDip bug fix) ===
  const baseBox = mergeBrainPayload(
    createDefaultState("p98_rhythm::1"),
    {
      director_pitch: "雨夜书房余温与旧约",
      onstage_direction: "灯火昏暖，两人隔案相对",
      backstage_vault: "【主线暗流】城北粮仓暗账\n【人物里层】苏晚嘴硬心软\n【伏笔底牌】旧玉佩\n【后续钩子】明早商队入城\n【雷区】勿突兀翻脸",
      arc_wave: {
        volumeTitle: "灯下旧约",
        tidalPhase: "peak",
        nonSpoilerGuard: "嘴上克制，手下已松动半寸",
      },
      sparks: [
        { id: "SP_1", onstage_spark: "门外信使轻叩窗棂", trigger_hint: "气氛有空档时" },
        { id: "SP_2", onstage_spark: "案头茶盏渐凉，她指尖摩挲杯沿", trigger_hint: "两人安静相对时" },
        { id: "SP_3", onstage_spark: "窗外雨声骤紧，屋檐漏水滴落青砖", trigger_hint: "对话停顿处" },
      ],
      ambient_trace: {
        focus: "旧玉佩",
        motif: "她袖口不经意露出一截褪色红绳",
        carrier: "近身递物时",
      },
    },
    4,
    true
  ).state;

  // 1a) Sustained high tension with mood: "intimate" must NEVER inject conflict angle-shift push
  const intimateState = JSON.parse(JSON.stringify(baseBox)) as ReturnType<typeof createDefaultState>;
  intimateState.micro.tensionHistory = [
    { floor: 2, level: "friction", mood: "intimate" },
    { floor: 3, level: "peak", mood: "intimate" },
    { floor: 4, level: "peak", mood: "intimate" },
  ];
  const intimateCompass = compileAdvisoryCompass(intimateState, { d0PressureMode: "subtle" });
  assert.ok(
    !intimateCompass.d0Text.includes("转换切入角度或摩擦层面推进新进展"),
    "Intimate high-emotion peak must NEVER inject conflict plot-push angle shift"
  );
  assert.ok(
    intimateCompass.d0Text.includes("近期连续高浓度情绪投入"),
    "Intimate high-emotion peak should emit pure slow-digestion breathing note"
  );

  // 1b) Sustained high tension with mood: "conflict" MUST still emit anti-deadlock angle-shift guidance
  const conflictState = JSON.parse(JSON.stringify(baseBox)) as ReturnType<typeof createDefaultState>;
  conflictState.micro.tensionHistory = [
    { floor: 2, level: "friction", mood: "conflict" },
    { floor: 3, level: "friction", mood: "conflict" },
    { floor: 4, level: "peak", mood: "conflict" },
  ];
  const conflictCompass = compileAdvisoryCompass(conflictState, { d0PressureMode: "subtle" });
  assert.ok(
    conflictCompass.d0Text.includes("转换切入角度或摩擦层面推进新进展"),
    "Genuine 3-turn conflict deadlock must retain angle-shift anti-deadlock guidance"
  );

  // 1c) Aftermath tidalPhase or L3 intimacy without explicit conflict mood also avoids conflict push
  const aftermathState = JSON.parse(JSON.stringify(baseBox)) as ReturnType<typeof createDefaultState>;
  aftermathState.macro.arcWave.tidalPhase = "aftermath";
  aftermathState.micro.tensionHistory = [
    { floor: 2, level: "peak" },
    { floor: 3, level: "friction" },
    { floor: 4, level: "peak" },
  ];
  const aftermathCompass = compileAdvisoryCompass(aftermathState);
  assert.ok(
    !aftermathCompass.d0Text.includes("转换切入角度或摩擦层面推进新进展"),
    "Aftermath phase must never inject conflict angle-shift push"
  );

  // === 2) Three-Track Decelerate Protocol (A/B/C), should_scan isolation, 3-Tier Preemption & Assertive Arbitration ===
  // 2a) Sync validator accepts standalone decelerate & sanitizes lens/anchor/mood
  const decelValid = validateAndSanitizeSyncResult({
    next_stage_mode: "decelerate",
    decelerate_lens: "AIR_AFTERMATH",
    non_event_anchor: "桌角蜡油慢慢凝成一小块白蜡",
    tension_mood: "AFTERMATH",
  });
  assert.equal(decelValid.ok, true);
  assert.equal(decelValid.value?.next_stage_mode, "decelerate");
  assert.equal(decelValid.value?.decelerate_lens, "air_aftermath");
  assert.equal(decelValid.value?.non_event_anchor, "桌角蜡油慢慢凝成一小块白蜡");
  assert.equal(decelValid.value?.tension_mood, "aftermath");

  // 2b) applySyncResult applies decelerate cleanly without waking Brain & records tension_mood
  const decelApplied = applySyncResult(
    baseBox,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      tension_mood: "aftermath",
      fact_line: "两人在雨声中暂歇，情绪缓缓回落",
      next_stage_mode: "decelerate",
      decelerate_lens: "air_aftermath",
      non_event_anchor: "窗外檐水滴在青石阶上，屋里火盆微微噼啪",
    },
    6,
    0,
    5
  ).state;
  assert.equal(decelApplied.micro.nextD0Action, "decelerate");
  assert.equal(decelApplied.micro.nextDecelerateLens, "air_aftermath");
  assert.equal(decelApplied.micro.lastPartnerWakeDecision, "no");
  assert.equal(
    decelApplied.micro.tensionHistory[decelApplied.micro.tensionHistory.length - 1]?.mood,
    "aftermath"
  );

  // 2c) Compile decelerate_a with elastic non_event_anchor: strict should_scan: false header vs should_scan: true cues isolation
  const decelACompass = compileAdvisoryCompass(decelApplied, { d0PressureMode: "subtle" });
  assert.equal(decelACompass.stageMode, "decelerate_a");
  assert.equal(decelACompass.effectivePressure, "subtle");
  assert.deepEqual(decelACompass.selectedSparkIds, []);
  assert.ok(decelACompass.d0HeaderText?.includes('mode="decelerate"'));
  assert.ok(decelACompass.d0HeaderText?.includes("不必制造新事件或外部变故"));
  assert.ok(decelACompass.d0HeaderText?.includes("仅在玩家本轮未主动推进剧情或切换场景时适用"));
  assert.ok(
    decelACompass.d0HeaderText?.includes("玩家抢占最高优先"),
    "Tier-3 preemption clause must be welded inside d0HeaderText (should_scan: false)"
  );
  assert.ok(
    !decelACompass.d0CuesText?.includes("玩家抢占最高优先"),
    "Policy preemption clause must NEVER leak into scannable d0CuesText"
  );
  assert.ok(
    decelACompass.d0CuesText?.includes("窗外檐水滴在青石阶上"),
    "Elastic non_event_anchor must appear inside scannable d0CuesText"
  );

  // 2d) Pure decelerate_b without non_event_anchor produces empty d0CuesText (zero mechanical tea-pouring boilerplate)
  const decelBState = applySyncResult(
    baseBox,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "她收起旧信沉默片刻",
      next_stage_mode: "decelerate",
      decelerate_lens: "inward_trace",
      non_event_anchor: "",
    },
    6,
    0,
    5
  ).state;
  const decelBCompass = compileAdvisoryCompass(decelBState);
  assert.equal(decelBCompass.stageMode, "decelerate_b");
  assert.equal(decelBCompass.d0CuesText, "", "When no anchor is needed, d0CuesText must stay empty");
  assert.ok(decelBCompass.d0HeaderText?.includes("人物留韵与旧痕"));

  // 2e) Tier-1 preemption (explicit director note) & Tier-2 preemption (explicit bracketed OOC command ONLY — never broad prose regex!)
  assert.equal(detectHighConfidenceStrongAction("我轻轻握住他的手，问他今天累不累"), false);
  assert.equal(detectHighConfidenceStrongAction("我没有拔剑，只是握住了她的手。"), false);
  assert.equal(detectHighConfidenceStrongAction("“别拔剑。”我轻声说。"), false);
  assert.equal(detectHighConfidenceStrongAction("我直接拔出长剑冲了出去"), false, "In-character narrative prose must be handled by the prose model under conditional @D0, never regex-guessed");
  assert.equal(detectHighConfidenceStrongAction("[直接推进] 别停顿了"), true);
  assert.equal(detectHighConfidenceStrongAction("(OOC: 跳过留白，直接快进到第二天)"), true);
  assert.equal(detectHighConfidenceStrongAction("【快进到第二天清晨】"), true);

  const tier1Preempt = compileAdvisoryCompass(decelApplied, { hasExplicitDirectorNote: true });
  assert.equal(tier1Preempt.stageMode, "decelerate_preempted");
  assert.ok(tier1Preempt.suppressionReasons.includes("decelerate_preempted_by_explicit_note"));
  assert.ok(!tier1Preempt.d0Text.includes('mode="decelerate"'));

  const tier2Preempt = compileAdvisoryCompass(decelApplied, {
    latestUserInput: "[直接推进] 门外传来异响，立刻展开交锋",
  });
  assert.equal(tier2Preempt.stageMode, "decelerate_preempted");
  assert.ok(tier2Preempt.suppressionReasons.includes("decelerate_preempted_by_strong_action"));
  assert.ok(!tier2Preempt.d0Text.includes('mode="decelerate"'));

  const calmNoPreempt = compileAdvisoryCompass(decelApplied, {
    latestUserInput: "我没有拔剑，只是慢慢靠在窗边听雨",
  });
  assert.equal(calmNoPreempt.stageMode, "decelerate_a", "In-character prose including negation must NOT false-trigger Tier-2 regex preemption");

  // 2f) Manual `assertive` lock arbitration: suppresses decelerate_a (air/aftermath) but preserves decelerate_c (tabletop/tactical)
  const assertiveOnA = compileAdvisoryCompass(decelApplied, { d0PressureMode: "assertive" });
  assert.equal(assertiveOnA.stageMode, "decelerate_assertive_override");
  assert.ok(assertiveOnA.suppressionReasons.includes("decelerate_a_suppressed_by_assertive"));
  assert.equal(assertiveOnA.effectivePressure, "assertive");
  assert.equal(assertiveOnA.selectedSparkIds.length, 1);

  const decelCState = applySyncResult(
    baseBox,
    {
      consumed_spark_ids: [],
      intensity: "friction",
      fact_line: "双方摊开沙盘清点筹码",
      next_stage_mode: "decelerate",
      decelerate_lens: "tabletop_profile",
    },
    6,
    0,
    5
  ).state;
  const assertiveOnC = compileAdvisoryCompass(decelCState, { d0PressureMode: "assertive" });
  assert.equal(assertiveOnC.stageMode, "decelerate_c", "Manual assertive lock must keep decelerate_c tactical prep active");

  // === 3) User-Configurable d0MaxPlotSparks (1/2/3) & Subtle Multi-Pick Mismatch Fix ===
  const traceId = baseBox.macro.sparks.find((s) => s.sourceType === "trace")!.id;
  const pick3Result = applySyncResult(
    baseBox,
    {
      consumed_spark_ids: [],
      intensity: "friction",
      fact_line: "测试单轮多切口上限",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_1", "SP_2", "SP_3", traceId],
    },
    6,
    0,
    5,
    { d0MaxPlotSparks: 2 }
  );
  assert.deepEqual(
    pick3Result.state.micro.nextD0PickIds,
    ["SP_1", "SP_2", traceId],
    "d0MaxPlotSparks=2 must retain 2 plot sparks + 1 trace and trim the 3rd plot spark"
  );
  assert.deepEqual(pick3Result.trimmedPickIds, ["SP_3"]);

  const pickAll3 = applySyncResult(
    baseBox,
    {
      consumed_spark_ids: [],
      intensity: "friction",
      fact_line: "测试3切口上限",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_1", "SP_2", "SP_3", traceId],
    },
    6,
    0,
    5,
    { d0MaxPlotSparks: 3 }
  );
  assert.deepEqual(pickAll3.state.micro.nextD0PickIds, ["SP_1", "SP_2", "SP_3", traceId]);

  // Live d0MaxPlotSparks cap trims AUTO Sync picks when lowered, while respecting explicit MANUAL multi-picks!
  const autoCappedCompass = compileAdvisoryCompass(pick3Result.state, {
    d0PressureMode: "subtle",
    d0MaxPlotSparks: 1,
  });
  assert.deepEqual(
    autoCappedCompass.selectedSparkIds,
    ["SP_1", traceId],
    "Lowering d0MaxPlotSparks to 1 must immediately trim auto Sync plot picks to 1 (+trace)"
  );
  assert.ok(
    autoCappedCompass.suppressionReasons.some((r) => r.startsWith("capped_by_max_plot_sparks:")),
    "Auto plot spark trimming must be audited in suppressionReasons"
  );

  // Subtle header wording fix: explicit manual multi-pick (2 plot + 1 trace) is NEVER truncated by auto cap=1
  const manualPickState = structuredClone(pick3Result.state);
  manualPickState.micro.nextD0Reason = "玩家手动点选 3 张切口";
  const manualTwoPickCompass = compileAdvisoryCompass(manualPickState, {
    d0PressureMode: "subtle",
    d0MaxPlotSparks: 1,
  });
  assert.equal(manualTwoPickCompass.selectedSparkIds.length, 3);
  assert.ok(
    !manualTwoPickCompass.d0Text.includes("单轮最多择一轻融"),
    "When 2 plot sparks are staged manually under subtle cap=1, header must NOT contradict with 单轮最多择一轻融"
  );
  assert.ok(manualTwoPickCompass.d0Text.includes("可顺势自然串联共融"));

  // Sync prompt reflects configured d0MaxPlotSparks
  const syncHarvestStub = {
    chatId: "c98",
    charName: "苏晚",
    charHash: "h98",
    userName: "玩家",
    chatBindingKey: "p98_rhythm::1",
    totalFloors: 6,
    lastFloor: 5,
    lastIsUser: false,
    latestUserText: "继续",
    hasExplicitDirectorNote: false,
    isBypassMode: false,
    charCardBio: "苏晚设定",
    activeWorldbookLore: "",
    staticWorldbookLore: "常驻背景设定",
    dynamicWorldbookLore: "",
    activeWorldbookKeys: [],
    mvuSnapshot: "",
    historicalSummaries: [],
    recentTurns: [
      { floor: 5, role: "assistant" as const, summary: "", proseExcerpt: "灯花轻爆。", rawLength: 10, swipeId: 0 },
    ],
    latestAssistantTurn: { floor: 5, role: "assistant" as const, summary: "", proseExcerpt: "灯花轻爆。", rawLength: 10, swipeId: 0 },
    assistantTurnCount: 2,
    isBlankOrMinimalCard: false,
  };
  const syncPromptCap2 = buildSyncPrompt(syncHarvestStub, baseBox, { d0MaxPlotSparks: 2 });
  assert.ok(syncPromptCap2.systemPrompt.includes("最多挑 1~2 张主台前切口卡"));
  assert.ok(syncPromptCap2.systemPrompt.includes("decelerate_lens"));
  assert.ok(syncPromptCap2.systemPrompt.includes("tension_mood"));

  // === 4) Three-Dimension Rhythm Preferences (True Adaptive Default, Full Propagation When Custom) ===
  const defaultRhythm = createDefaultRhythmProfile();
  assert.ok(formatRhythmProfileSummary(defaultRhythm).includes("自适应"));
  assert.equal(sanitizeD0MaxPlotSparks(99), 1);
  assert.equal(sanitizeD0MaxPlotSparks(2), 2);
  assert.equal(sanitizeD0MaxPlotSparks(3), 3);

  const defaultBrainTick = buildBrainTickPrompt(syncHarvestStub, baseBox, "例行", {
    rhythmProfile: defaultRhythm,
  });
  assert.ok(
    !defaultBrainTick.userPrompt.includes("玩家三维度节奏偏好"),
    "Default adaptive rhythm profile must add zero extra tokens to Brain prompt"
  );

  const customRhythm = {
    longArcPace: "slow_burn" as const,
    scenePace: "linger" as const,
    turnBeatLength: "leave_space" as const,
  };
  const mergedCfg = mergeApiSettings(
    { d0MaxPlotSparks: 2, rhythmProfile: customRhythm },
    createDefaultApiSettings()
  );
  assert.equal(mergedCfg.d0MaxPlotSparks, 2);
  assert.deepEqual(mergedCfg.rhythmProfile, customRhythm);

  const customBrainTick = buildBrainTickPrompt(syncHarvestStub, baseBox, "例行", {
    rhythmProfile: customRhythm,
  });
  const idxStaticWb = customBrainTick.userPrompt.indexOf("常驻世界观设定");
  const idxRhythm = customBrainTick.userPrompt.indexOf("玩家三维度节奏偏好");
  assert.ok(idxRhythm > idxStaticWb && idxStaticWb > 0, "Rhythm line must sit below KV-cacheable static prefix");

  const customSyncPrompt = buildSyncPrompt(syncHarvestStub, baseBox, {
    rhythmProfile: customRhythm,
  });
  assert.ok(customSyncPrompt.userPrompt.includes("长篇慢热 · 场景细品 · 单轮多留白"));

  const customD0 = compileAdvisoryCompass(baseBox, { rhythmProfile: customRhythm });
  assert.ok(customD0.d0HeaderText?.includes("⏱️【节奏偏好】"));
  assert.ok(customD0.d0HeaderText?.includes("单轮提早停笔留白"));
  assert.ok(!customD0.d0CuesText?.includes("节奏偏好"), "Rhythm line must stay strictly in should_scan: false header");

  const diagCustom = buildDiagnosticReportMarkdown({
    state: decelApplied,
    apiSettings: mergedCfg,
    lastD0Text: decelACompass.d0Text,
    charName: "苏晚",
  });
  assert.ok(diagCustom.includes("单轮主切口上限=`2张`"));
  assert.ok(diagCustom.includes("长篇慢热 · 场景细品 · 单轮多留白"));
  assert.ok(diagCustom.includes("空气余波(A轨)"));

  // === 5) End-to-End Orchestrator GENERATION_STARTED Tier-2 Explicit OOC Preemption & Live Recompile on Settings Change ===
  const evMap = new Map<string, Array<(...args: any[]) => any>>();
  const chatLog: any[] = [
    { is_user: false, mes: "开场白", swipe_id: 0 },
    { is_user: true, mes: "[直接推进] 别停顿了，直接切入门外黑影！", swipe_id: 0 },
  ];
  const chatMeta: Record<string, any> = {};
  const orch = new NdeV5Orchestrator({
    topWindow: {} as any,
    getSTContext: () => ({
      chatId: "p98_orch",
      characterId: 0,
      characters: [{ name: "苏晚", avatar: "sw.png", description: "设定" }],
      chat: chatLog,
      chatMetadata: chatMeta,
      saveMetadataDebounced: () => {},
    }),
    eventOn: (ev: string, fn: (...args: any[]) => any) => {
      if (!evMap.has(ev)) evMap.set(ev, []);
      evMap.get(ev)!.push(fn);
    },
    eventOff: () => {},
    tavernEvents: { GENERATION_STARTED: "generation_started" },
    injectPrompts: () => {},
    uninjectPrompts: () => {},
  });
  orch.bindTavernEvents();
  orch.ensureActiveChatSynced();
  orch.state.enabled = true;
  orch.state.macro = JSON.parse(JSON.stringify(decelApplied.macro));
  orch.state.micro = JSON.parse(JSON.stringify(decelApplied.micro));
  orch.state.macro.initialized = true;
  orch.state.macro.initializedAtFloor = 0;
  orch.state.macro.lastBrainFloor = 0;
  orch.state.micro.lastSyncedFloor = 0;
  orch.state.micro.lastTurnCountedFloor = 0;
  // Fire GENERATION_STARTED with strong-action user message -> Tier-2 preemption logged in d0AuditTrail!
  for (const fn of evMap.get("generation_started") || []) fn("normal", {}, false);
  assert.equal(orch.state.d0AuditTrail?.[0]?.stageMode, "decelerate_preempted");
  assert.ok(
    orch.state.d0AuditTrail?.[0]?.suppressionReasons.includes("decelerate_preempted_by_strong_action")
  );
  // Manual spark toggle immediately clears decelerate state & updates @D0
  orch.toggleManualPickSpark("SP_1");
  assert.equal(orch.state.micro.nextD0Action, "pick");
  assert.equal(orch.state.micro.nextDecelerateLens, undefined);
  assert.equal(orch.state.micro.nextNonEventAnchor, "");
  // Updating rhythmProfile immediately recompiles lastD0Text
  orch.updateApiSettings({ ...orch.apiSettings, rhythmProfile: customRhythm, d0MaxPlotSparks: 2 });
  assert.ok(orch.lastD0Text.includes("⏱️【节奏偏好】"));
  assert.ok(orch.lastD0Text.includes("可顺势自然串联共融"));
  orch.destroy();
});

test("99. V5.3.0 Step 3: Directive Freeze of Stale Sparks, Manual Decelerate Exit, Writers Room On-Demand L3 Hint, and Companion Style Snippet", () => {
  // 1) Adding or enabling a directive on an initialized board freezes stale pre-staged picks/decelerate immediately
  const chatMeta: Record<string, any> = {};
  const orch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v530_step3_dir_freeze",
      name1: "玩家",
      name2: "沈清秋",
      chat: [
        { is_user: false, mes: "开场雨夜。" },
        { is_user: true, mes: "我递过茶盏。" },
        { is_user: false, mes: "她静静接过茶盏。" },
      ],
      chatMetadata: chatMeta,
    }),
    injectPrompts: () => {},
    uninjectPrompts: () => {},
  });
  orch.ensureActiveChatSynced();
  orch.state.enabled = true;
  orch.state.macro.initialized = true;
  orch.state.macro.onstageDirection = "雨夜账房试探";
  orch.state.macro.arcWave.nonSpoilerGuard = "体面克制、不轻易翻脸";
  orch.state.macro.sparks = [
    {
      id: "SP_OLD_1",
      sourceType: "thread",
      sourceId: "old_thread",
      createdFloor: 1,
      onstage_spark: "门外突然传来官差拍门声",
      trigger_hint: "对话停顿时",
      urgency: "ready",
      status: "available",
      shownCount: 0,
    },
  ];
  orch.state.micro.nextD0Action = "pick";
  orch.state.micro.nextD0PickIds = ["SP_OLD_1"];
  orch.state.micro.nextD0PickId = "SP_OLD_1";
  orch.apiSettings.d0RespectClimaxBlank = false; // even with climax blank disabled, directive freeze must hold!

  const dirId = orch.addDirective("接下来转入轻松养病日常，先不要安排官差上门冲突");
  assert.ok(dirId);
  assert.equal(orch.state.micro.nextD0Action, "keep_blank");
  assert.deepEqual(orch.state.micro.nextD0PickIds, []);
  const frozenKb = getKeepBlankState(orch.state, { d0RespectClimaxBlank: false });
  assert.equal(frozenKb.isDirectiveFreezeBlank, true);
  assert.equal(frozenKb.isKeepBlank, true);
  const frozenCompass = compileAdvisoryCompass(orch.state, { d0RespectClimaxBlank: false });
  assert.equal(frozenCompass.stageMode, "directive_freeze_blank");
  assert.ok(frozenCompass.suppressionReasons.includes("directive_freeze_blank"));
  assert.deepEqual(frozenCompass.selectedSparkIds, []);
  assert.equal(frozenCompass.d0Text.includes("官差拍门"), false);
  assert.ok(frozenCompass.d0Text.includes("体面克制"));

  // Disabling a directive does NOT re-freeze an active pick, while re-enabling DOES freeze stale picks
  orch.toggleManualPickSpark("SP_OLD_1");
  assert.equal(orch.state.micro.nextD0Action, "pick");
  orch.toggleDirective(dirId); // disable
  assert.equal(orch.state.micro.nextD0Action, "pick", "Disabling a directive should not freeze an active manual pick");
  orch.toggleDirective(dirId); // re-enable
  assert.equal(orch.state.micro.nextD0Action, "keep_blank", "Re-enabling a directive must freeze stale picks");
  assert.deepEqual(orch.state.micro.nextD0PickIds, []);

  // 2) clearDecelerateMode cleanly exits decelerate state and restores normal routing
  orch.state.micro.nextD0Action = "decelerate";
  orch.state.micro.nextDecelerateLens = "tabletop_profile";
  orch.state.micro.nextNonEventAnchor = "她顺手抹平桌角茶渍";
  orch.state.micro.nextDecelerateReason = "风波暂歇，留一拍安静整顿";
  assert.equal(orch.clearDecelerateMode(), true);
  assert.equal(orch.state.micro.nextD0Action, "auto");
  assert.equal(orch.state.micro.nextDecelerateLens, undefined);
  assert.equal(orch.state.micro.nextNonEventAnchor, undefined);
  assert.equal(orch.clearDecelerateMode(), false, "Second call when not in decelerate should return false");

  // 3) Writers' Room prompt includes on-demand inactive L3 suggestion guidance and excludes already-active modules
  const wrCtx = harvestContext({
    chatId: "v530_wr_l3_hint",
    charName: "沈清秋",
    userName: "玩家",
    charDescription: "沈清秋，青霜茶庄掌柜。",
    chat: [
      { is_user: false, mes: "开场白：茶庄雨声潺潺。" },
      { is_user: true, mes: "我和她并肩坐在廊下喝茶。" },
      { is_user: false, mes: "她轻轻抿了口热茶，没再追问旧事。" },
    ],
  });
  const wrState = createDefaultState("v530_wr_l3_hint");
  wrState.macro.initialized = true;
  wrState.narrativeProfileOverride = {
    tone: "slow_healing",
    focuses: ["intimacy"],
    customNote: "",
  };
  const wrPrompt = buildWritersRoomPrompt(wrCtx, wrState, "后面我想多加点权谋交锋和悬疑反转可以吗？");
  assert.ok(wrPrompt.systemPrompt.includes("按需提及 L3 模块开关"));
  assert.ok(wrPrompt.systemPrompt.includes("暗黑高压"));
  assert.ok(wrPrompt.userPrompt.includes("【当前未启用的 L3 可选开关】"));
  assert.ok(wrPrompt.userPrompt.includes("权谋交锋与硬核智斗"));
  assert.ok(wrPrompt.userPrompt.includes("悬疑回环与线索拆解"));
  const inactiveLine =
    wrPrompt.userPrompt.split("\n").find((l) => l.startsWith("【当前未启用的 L3 可选开关】")) || "";
  assert.equal(inactiveLine.includes("慢热治愈"), false, "Already-active tone must not be listed as inactive");
  assert.equal(inactiveLine.includes("暧昧与亲密推进"), false, "Already-active focus must not be listed as inactive");
  assert.ok(inactiveLine.includes("暗黑高压（仅玩家主动求暗黑高压时提及）"));

  // 4) Companion prose style snippet & UI wiring guards
  assert.ok(COMPANION_PROSE_STYLE_SNIPPET.includes("NDE V5.3"));
  assert.ok(COMPANION_PROSE_STYLE_SNIPPET.includes("<director_guidance>"));
  assert.ok(COMPANION_PROSE_STYLE_SNIPPET.length >= 100 && COMPANION_PROSE_STYLE_SNIPPET.length <= 360);
  const uiSrc = readFileSync(new URL("./ui.ts", import.meta.url), "utf8");
  assert.ok(uiSrc.includes('data-act="clear-decelerate"'));
  assert.ok(uiSrc.includes('data-act="copy-companion-style"'));
  assert.ok(uiSrc.includes("本轮放慢节奏"));
  assert.ok(uiSrc.includes("恢复自然节奏"));
  assert.ok(uiSrc.includes("新钉板待重编 · 已暂缓旧切口"));
  assert.ok(uiSrc.includes("强势推进已覆盖留白建议 · 自动续推切口"));
  assert.ok(uiSrc.includes("clearTimeout(this.companionCopyTimer)"));

  // 5) evaluateBrainWakeup must NEVER misclassify directive_freeze_blank as climax_blank
  orch.state.micro.nextD0Action = "keep_blank";
  orch.state.micro.nextD0Reason = "新钉板方向待重编，暂缓旧切口";
  orch.state.micro.lastPartnerWakeDecision = "no";
  orch.state.micro.turnsSinceBrain = 6;
  orch.state.macro.sparks = []; // empty box -> should wake immediately, never blocked by climax_blank!
  const dirFreezeWake = evaluateBrainWakeup(
    orch.state,
    { ...createDefaultApiSettings(), brainTriggerMode: "auto", d0RespectClimaxBlank: true },
    12,
    false
  );
  assert.equal(dirFreezeWake.shouldWake, true, "directive_freeze_blank must not be blocked as climax_blank");
  assert.equal(dirFreezeWake.reason.includes("climax_blank"), false);

  // 6) isDecelerateASuppressedByAssertive parity across firewall & orchestrator toggleManualPickSpark
  orch.state.macro.appliedDirectivesSig = computeDirectivesSig(orch.state.directives);
  orch.state.macro.sparks = [
    {
      id: "SP_DECEL_1",
      sourceType: "thread",
      sourceId: "t1",
      createdFloor: 1,
      onstage_spark: "门房送来一封急信",
      trigger_hint: "静默时",
      urgency: "ready",
      status: "available",
      shownCount: 0,
    },
  ];
  orch.state.micro.turnsSinceBrain = 2;
  orch.state.micro.nextD0Action = "decelerate";
  orch.state.micro.nextD0PickIds = [];
  orch.state.micro.nextD0PickId = "";
  orch.state.micro.nextDecelerateLens = "air_aftermath";
  assert.equal(isDecelerateASuppressedByAssertive(orch.state, "assertive"), true);
  assert.equal(isDecelerateASuppressedByAssertive(orch.state, "subtle"), false);
  orch.state.micro.nextDecelerateLens = "tabletop_profile";
  assert.equal(isDecelerateASuppressedByAssertive(orch.state, "assertive"), false);
  orch.state.micro.nextDecelerateLens = "air_aftermath";
  orch.apiSettings.d0PressureMode = "assertive";
  // Clicking the auto-pushed card #1 while assertive suppresses A-track should unpick it cleanly (not double-add)
  orch.toggleManualPickSpark("SP_DECEL_1");
  assert.equal(orch.state.micro.nextD0Action, "auto");
  assert.deepEqual(orch.state.micro.nextD0PickIds, []);
  assert.equal(orch.state.micro.nextDecelerateLens, undefined);

  // 7) Sync failure downgrade clears residual decelerate metadata cleanly
  const orchSrc = readFileSync(new URL("./orchestrator.ts", import.meta.url), "utf8");
  assert.ok(orchSrc.includes('this.state.micro.nextD0Action === "decelerate"'));
  assert.ok(orchSrc.includes("this.state.micro.nextDecelerateReason = undefined;"));

  orch.destroy();
});

test("100. V5.3.0 Usability Convergence & P1/P2 Hardening: Directive Auto-Replan Anti-Resurrection, Retry Cap, Per-Chat Overrides, Adaptive Defaults & 1-Click L3 Apply", async () => {
  // 1) Directive freeze persists across Sync, pierces cooldown automatically, and NEVER resurrects old sparks on NO-OP / omitted sparks / mid-flight edit
  let st = createDefaultState("v530_p1_dir_replan::1");
  st = mergeBrainPayload(
    st,
    {
      onstage_direction: "雨夜官差逼近茶庄",
      arc_wave: { nonSpoilerGuard: "表面平静克制" },
      sparks: [
        { id: "SP_OLD_A", onstage_spark: "门外官差重重拍门", trigger_hint: "安静时" },
        { id: "SP_OLD_B", onstage_spark: "账房小厮慌张递进公文", trigger_hint: "闲聊时" },
      ],
    },
    4,
    true
  ).state;
  st.macro.appliedDirectivesSig = computeDirectivesSig(st.directives);
  assert.equal(hasUnappliedDirectiveChange(st), false);

  // Player adds a directive -> unapplied signature mismatch
  st.directives.push({
    id: "DIR_NO_GUARD",
    text: "别让官差来打扰，先安安静静吃饭",
    enabled: true,
    createdAt: Date.now(),
  });
  st.micro.nextD0Action = "keep_blank";
  st.micro.nextD0Reason = "新钉板方向待重编，暂缓旧切口";
  assert.equal(hasUnappliedDirectiveChange(st), true);

  // 1a) applySyncResult MUST keep directive freeze intact (cannot unfreeze & pick SP_OLD_A)
  const syncAfterDir = applySyncResult(
    st,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "两人坐下喝茶",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_OLD_A"],
    },
    6,
    0,
    5
  ).state;
  assert.equal(syncAfterDir.micro.nextD0Action, "keep_blank", "Sync must preserve directive freeze while directive change is unapplied");
  assert.deepEqual(syncAfterDir.micro.nextD0PickIds, []);
  assert.ok(syncAfterDir.micro.nextD0Reason?.includes("新钉板"));

  // 1b) evaluateBrainWakeup MUST pierce cooldown in auto mode, and respect manual mode
  const autoWake = evaluateBrainWakeup(
    syncAfterDir,
    { ...createDefaultApiSettings(), brainTriggerMode: "auto", brainCooldownTurns: 8 },
    6,
    false
  );
  assert.equal(autoWake.shouldWake, true, "Unapplied directive change must automatically pierce cooldown");
  assert.ok(autoWake.reason.includes("钉板"));

  const manualWake = evaluateBrainWakeup(
    syncAfterDir,
    { ...createDefaultApiSettings(), brainTriggerMode: "manual", brainCooldownTurns: 8 },
    6,
    false
  );
  assert.equal(manualWake.shouldWake, false, "Manual trigger mode must still respect user choice");

  // 1c) Brain returns NO-OP -> MUST NOT advance appliedDirectivesSig or resurrect SP_OLD_A!
  const sigBeforeBrain = computeDirectivesSig(syncAfterDir.directives);
  const afterNoop = mergeBrainPayload(
    syncAfterDir,
    { noop: true, pacing_note: "当前自然发展即可" },
    6,
    false,
    sigBeforeBrain
  );
  assert.equal(afterNoop.accepted, false, "NO-OP during unapplied directive replan must be rejected");
  assert.equal(hasUnappliedDirectiveChange(afterNoop.state), true, "NO-OP must NOT confirm directive change as applied");
  assert.equal(afterNoop.state.micro.nextD0Action, "keep_blank", "NO-OP must keep conflicting old sparks frozen");
  const noopCompass = compileAdvisoryCompass(afterNoop.state);
  assert.deepEqual(noopCompass.selectedSparkIds, [], "Old sparks must stay frozen after NO-OP");

  // 1d) Brain only updates onstage_direction and omits sparks -> MUST NOT confirm or resurrect SP_OLD_A!
  const afterOmitSparks = mergeBrainPayload(
    syncAfterDir,
    { onstage_direction: "灯下安静用晚膳，暂不提外事" },
    6,
    false,
    sigBeforeBrain
  );
  assert.equal(hasUnappliedDirectiveChange(afterOmitSparks.state), true, "Omitting sparks while old sparks remain must NOT confirm directive replan");
  assert.equal(afterOmitSparks.state.micro.nextD0Action, "keep_blank");
  assert.deepEqual(compileAdvisoryCompass(afterOmitSparks.state).selectedSparkIds, []);

  // 1e) Mid-flight directive edit during Brain call -> MUST NOT confirm newer directive signature!
  const editedMidFlight = structuredClone(syncAfterDir);
  editedMidFlight.directives.push({
    id: "DIR_EXTRA",
    text: "顺便聊起童年旧事",
    enabled: true,
    createdAt: Date.now() + 10,
  });
  const afterMidFlight = mergeBrainPayload(
    editedMidFlight,
    {
      onstage_direction: "灯下安静用晚膳",
      sparks: [{ id: "SP_NEW_1", onstage_spark: "她夹了一筷子青菜放到你碗里", trigger_hint: "用膳时" }],
    },
    6,
    false,
    sigBeforeBrain
  );
  assert.equal(hasUnappliedDirectiveChange(afterMidFlight.state), true, "Stale request must not mark mid-flight directive edit as applied");
  assert.equal(afterMidFlight.state.micro.nextD0Action, "keep_blank");

  // 1f) Explicit empty sparks via Brain prose ("- 暂无新切口") MUST parse to sparks: [] and confirm replan cleanly!
  const explicitEmptyParsed = parseBrainProseOutput(
    "===【导演便签】===\n按新钉板清空旧冲突切口。\n\n===【后台底牌与后手】===\n暂无外线介入。\n\n===【当期台前风向与引子】===\n场域气压：灯下静静吃饭。\n关系与分寸：自然自在。\n- 暂无新切口"
  );
  assert.ok(explicitEmptyParsed && Array.isArray(explicitEmptyParsed.sparks) && explicitEmptyParsed.sparks.length === 0);
  const afterExplicitEmpty = mergeBrainPayload(
    syncAfterDir,
    explicitEmptyParsed!,
    6,
    false,
    sigBeforeBrain
  );
  assert.equal(hasUnappliedDirectiveChange(afterExplicitEmpty.state), false, "Explicit empty sparks must confirm directive replan");
  assert.equal(afterExplicitEmpty.state.macro.sparks.filter((s) => s.status === "available").length, 0);
  assert.equal(afterExplicitEmpty.state.micro.nextD0Action, "auto");

  // 1g) Sync prompt passes active directives & Brain tick prompt injects directive audit warning
  const harvest100 = harvestContext({
    chatId: "v530_p1_prompt",
    charName: "苏晚",
    userName: "玩家",
    charDescription: "苏晚设定",
    chat: [
      { is_user: false, mes: "雨声沥沥。" },
      { is_user: true, mes: "我们安静吃顿饭吧。" },
      { is_user: false, mes: "她点点头摆上碗筷。" },
    ],
  });
  const syncPromptWithDir = buildSyncPrompt(harvest100, syncAfterDir, {});
  assert.ok(syncPromptWithDir.userPrompt.includes("别让官差来打扰"), "Sync prompt must include active directives so conflicting cards can be expired");
  const brainTickWithDir = buildBrainTickPrompt(harvest100, syncAfterDir, "钉板变更重编", {});
  assert.ok(brainTickWithDir.userPrompt.includes("钉板已变更"), "Brain tick prompt must warn to re-audit sparks on directive change");
  assert.ok(brainTickWithDir.userPrompt.includes("节奏模式：自适应"), "Brain prompt must genuinely instruct adaptive rhythm when default");
  assert.ok(syncPromptWithDir.userPrompt.includes("节奏模式：自适应"), "Sync prompt must genuinely instruct adaptive rhythm when default");

  // 2) Per-chat rhythm & pressure overrides + 1-click reset to global + Writers' Room [SUGGEST_L3] 1-click apply + auto-replan retry cap
  let wrCallCount = 0;
  let brainFailCalls = 0;
  const chatMeta: Record<string, any> = {};
  const chatMessages: any[] = [
    { is_user: false, mes: "开场白：檐下细雨。" },
    { is_user: true, mes: "我递过热茶。" },
    { is_user: false, mes: "她静静接过茶盏，眉目舒展。" },
  ];
  const orch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v530_p2_overrides",
      characterId: 0,
      characters: [{ name: "苏晚", avatar: "sw.png", description: "苏晚设定" }],
      chat: chatMessages,
      chatMetadata: chatMeta,
      saveMetadataDebounced: () => {},
    }),
    injectPrompts: () => {},
    uninjectPrompts: () => {},
    fetchImpl: async (_url, init) => {
      const bodyStr = String(init?.body || "");
      if (bodyStr.includes("编剧圆桌")) {
        wrCallCount += 1;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    "如果想走轻松治愈的慢热相处，可以开启慢热治愈基调并加强人情世故与群像互动。\n[SUGGEST_L3] slow_healing\n[SUGGEST_L3] social_depth",
                },
                finish_reason: "stop",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      brainFailCalls += 1;
      return new Response("upstream busy", { status: 503 });
    },
  });
  orch.ensureActiveChatSynced();
  orch.updateApiSettings({
    ...orch.apiSettings,
    brain: {
      ...orch.apiSettings.brain,
      provider: "openai",
      baseUrl: "https://example.test/v1",
      apiKey: "sk-test",
      model: "test-model",
      proxyMode: "direct",
      antiRefusalMode: "off",
    },
    d0PressureMode: "subtle",
    rhythmProfile: createDefaultRhythmProfile(),
  });
  orch.state.enabled = true;
  orch.state.macro.initialized = true;
  orch.state.macro.appliedDirectivesSig = "";

  // 2a) Per-chat override isolates from global settings and resets cleanly
  assert.equal(resolveEffectiveRhythmProfile(orch.state, orch.apiSettings).isChatOverride, false);
  assert.equal(resolveEffectiveD0PressureMode(orch.state, orch.apiSettings).isChatOverride, false);
  orch.updateChatRhythmProfile({ longArcPace: "slow_burn", scenePace: "balanced", turnBeatLength: "leave_space" });
  orch.updateChatD0PressureMode("guided");
  assert.equal(orch.getEffectiveRhythmProfile().isChatOverride, true);
  assert.equal(orch.getEffectiveRhythmProfile().profile.longArcPace, "slow_burn");
  assert.equal(orch.apiSettings.rhythmProfile?.longArcPace, "balanced", "Chat rhythm override must NOT mutate global default");
  assert.equal(orch.getEffectiveD0PressureMode().isChatOverride, true);
  assert.equal(orch.getEffectiveD0PressureMode().mode, "guided");
  assert.equal(orch.apiSettings.d0PressureMode, "subtle", "Chat pressure override must NOT mutate global default");
  assert.ok(orch.lastD0Text.includes("单轮提早停笔留白"));

  // Reconcile preserves per-chat overrides on reload/rollback
  const reconciled = reconcileLoadedChatState(orch.state, orch.state.chatBindingKey, 3);
  assert.equal(reconciled.state.rhythmProfileOverride?.longArcPace, "slow_burn");
  assert.equal(reconciled.state.d0PressureModeOverride, "guided");

  orch.resetChatPacingOverrides();
  assert.equal(orch.getEffectiveRhythmProfile().isChatOverride, false);
  assert.equal(orch.getEffectiveD0PressureMode().isChatOverride, false);

  // 2b) Writers' Room parses [SUGGEST_L3] and 1-click applies to CURRENT chat override only
  await orch.sendWritersRoomMessage("我想让这个存档整体更慢热治愈一点");
  assert.equal(wrCallCount, 1);
  const assistantMsg = orch.state.writersRoom.find((m) => m.role === "assistant");
  assert.ok(assistantMsg && assistantMsg.l3Suggestions && assistantMsg.l3Suggestions.length === 2);
  // 2b) Writers' Room parses [SUGGEST_L3] and 1-click applies to CURRENT chat override only (including when >=2 focuses are already active!)
  orch.updateChatNarrativeProfile({ tone: "auto", focuses: ["intimacy", "scheme_tactics"], customNote: "" }, false, true);
  assert.equal(assistantMsg.content.includes("[SUGGEST_L3]"), false, "Raw [SUGGEST_L3] directive tags must be stripped from visible chat text");
  assert.equal(orch.applyWritersRoomL3Suggestion(assistantMsg.id, "tone", "slow_healing"), true);
  assert.equal(orch.applyWritersRoomL3Suggestion(assistantMsg.id, "focus", "social_depth"), true);
  assert.equal(orch.state.narrativeProfileOverride?.tone, "slow_healing");
  assert.deepEqual(
    orch.state.narrativeProfileOverride?.focuses,
    ["intimacy", "scheme_tactics", "social_depth"],
    "Applying a 3rd L3 focus suggestion must append cleanly instead of silently dropping it via .slice(0, 2)"
  );
  assert.equal(orch.apiSettings.defaultNarrativeProfile?.tone, "auto", "1-click L3 apply must only affect current chat, never global default");

  // 2c) Auto directive-replan failure retry guard caps auto calls at 2 per sig and preserves freeze
  orch.state.macro.sparks = [
    {
      id: "SP_STALE",
      sourceType: "thread",
      sourceId: "t_stale",
      createdFloor: 1,
      onstage_spark: "官差踹门而入",
      trigger_hint: "静默时",
      urgency: "ready",
      status: "available",
      shownCount: 0,
    },
  ];
  const tempDirId = orch.addDirective("不要官差踹门");
  assert.equal(orch.state.micro.nextD0Action, "keep_blank");
  // Auto replan attempt 1 & 2 fail; attempt 3 is skipped by per-sig retry guard!
  const ok1 = await orch.runBrain("brain_tick", false, "新钉板自动重编");
  const ok2 = await orch.runBrain("brain_tick", false, "新钉板自动重编");
  const ok3 = await orch.runBrain("brain_tick", false, "新钉板自动重编");
  assert.equal(ok1, false);
  assert.equal(ok2, false);
  assert.equal(ok3, false);
  assert.equal(brainFailCalls, 2, "Auto directive-replan must stop retrying after 2 consecutive failures for the same directive signature");
  assert.equal(orch.state.micro.nextD0Action, "keep_blank", "Old sparks must stay frozen even after auto-replan retries pause");

  // 2c-2) Directive withdraw auto-unfreezes back to auto; disabling an ALREADY-APPLIED directive freezes stale sparks!
  orch.removeDirective(tempDirId);
  assert.equal(hasUnappliedDirectiveChange(orch.state), false);
  assert.equal(
    orch.state.micro.nextD0Action,
    "auto",
    "Deleting an unapplied directive immediately restores auto stage instead of staying stuck in directive_freeze_blank"
  );
  const appliedDirId = orch.addDirective("保持安静日常");
  orch.state.macro.appliedDirectivesSig = computeDirectivesSig(orch.state.directives);
  orch.state.micro.nextD0Action = "auto";
  orch.state.micro.nextD0Reason = "";
  assert.equal(hasUnappliedDirectiveChange(orch.state), false);
  orch.toggleDirective(appliedDirId); // disable already-applied directive -> sig mismatch -> must freeze!
  assert.equal(hasUnappliedDirectiveChange(orch.state), true);
  assert.equal(
    orch.state.micro.nextD0Action,
    "keep_blank",
    "Disabling an already-applied directive must freeze stale sparks generated under it"
  );
  orch.toggleDirective(appliedDirId); // re-enable back to applied sig -> auto-unfreezes!
  assert.equal(hasUnappliedDirectiveChange(orch.state), false);
  assert.equal(orch.state.micro.nextD0Action, "auto");

  // 2d) Play-friendly labels hide A/B/C jargon, and Settings collapses advanced controls cleanly
  assert.equal(DECELERATE_LENS_PLAY_LABELS.air_aftermath.includes("A轨"), false);
  assert.equal(DECELERATE_LENS_PLAY_LABELS.inward_trace.includes("B轨"), false);
  assert.equal(DECELERATE_LENS_PLAY_LABELS.tabletop_profile.includes("C轨"), false);
  const uiSrc = readFileSync(new URL("./ui.ts", import.meta.url), "utf8");
  assert.ok(uiSrc.includes("data-cadence-adv"), "Advanced cadence & compatibility controls must be collapsed inside <details data-cadence-adv>");
  assert.ok(uiSrc.includes("data-apply-l3-id"), "Writers' Room must render 1-click L3 apply buttons");
  assert.ok(uiSrc.includes('this.companionCopyState = ok ? "copied" : "failed"'), "Companion snippet copy must accurately distinguish success vs failure");
  assert.equal(uiSrc.includes("companionStyleCopied"), false, "Legacy boolean companionStyleCopied must be completely removed");
  assert.ok(
    uiSrc.includes('act === "goto-tag-radar") {\n          this.cadenceAdvancedOpen = true;'),
    "goto-tag-radar must expand cadenceAdvancedOpen so the tag radar is immediately visible"
  );
  assert.ok(uiSrc.includes("nde5-companion-preview-ta"), "Companion snippet must render a manual-copy preview textarea");
  assert.ok(uiSrc.includes("boardActiveDecelerate"), "Board tab spark highlight must stay in parity with Play tab decelerate/assertive state");

  orch.destroy();
});

test("101. V5.3.0 Final Release Seal: Atomic Incomplete Replan Preservation (P1-1), Unified @D0 Directive Freeze on Rollback/Init (P1-2), Progressive Backoff Recovery (P1-3), and Auto Default + Global Scope Clarity (P2)", async () => {
  // === P1-1: incompleteDirectiveReplan must abort BEFORE overwriting existing macro board ===
  const st1 = createDefaultState("p1_1_atomic::1");
  st1.macro.initialized = true;
  st1.macro.lastBrainFloor = 2;
  const origVault = "①【远景主轴与长期关系弧线】：" + "青霜茶庄十年盐引旧案与主客互试的厚重底牌规划。".repeat(30);
  const origGuard = "沈清秋保持表面礼数，未到时机绝不拆穿对方底细。";
  const origGravity = "茶行商道规矩森严，无官府盐引不得私运。";
  const origOnstage = "雨夜炭火微弱，主客借对账试探深浅。";
  st1.macro.backstageVault = origVault;
  st1.macro.arcWave.nonSpoilerGuard = origGuard;
  st1.macro.arcWave.worldGravity = origGravity;
  st1.macro.onstageDirection = origOnstage;
  st1.macro.appliedDirectivesSig = "";
  st1.macro.sparks = [
    {
      id: "SP_GUARD_1",
      sourceType: "thread",
      sourceId: "t1",
      createdFloor: 2,
      onstage_spark: "官差突然重重拍响茶庄大门",
      trigger_hint: "夜深时",
      urgency: "ready",
      status: "available",
      shownCount: 0,
    },
  ];
  st1.directives = [
    { id: "d_no_guard", text: "别让官差来打扰", enabled: true, createdAt: 10 },
  ];
  const incompleteOutcome = mergeBrainPayload(
    st1,
    {
      backstage_vault: "被截断的150字短底牌覆盖尝试",
      onstage_direction: "被局部改写的新台前风向",
      director_pitch: "被局部改写的新摘要",
      brain_notes: "仅写了风向忘记重写切口卡盒",
    },
    4,
    false,
    computeDirectivesSig(st1.directives)
  );
  assert.equal(incompleteOutcome.accepted, false, "Incomplete directive replan must be rejected");
  assert.equal(
    incompleteOutcome.state.macro.backstageVault,
    origVault,
    "Original 700-char backstageVault must NOT be overwritten on incomplete directive replan"
  );
  assert.equal(
    incompleteOutcome.state.macro.arcWave.nonSpoilerGuard,
    origGuard,
    "Original nonSpoilerGuard must NOT be wiped on incomplete directive replan"
  );
  assert.equal(
    incompleteOutcome.state.macro.arcWave.worldGravity,
    origGravity,
    "Original worldGravity must NOT be wiped on incomplete directive replan"
  );
  assert.equal(
    incompleteOutcome.state.macro.onstageDirection,
    origOnstage,
    "Original onstageDirection must NOT be overwritten on incomplete directive replan"
  );
  assert.equal(hasUnappliedDirectiveChange(incompleteOutcome.state), true);
  assert.equal(incompleteOutcome.state.micro.nextD0Action, "keep_blank");

  // === P1-2: Unified @D0 compile-layer freeze survives floor rollback, decelerate checkpoints, and first-init mid-flight directive addition ===
  let st2 = createDefaultState("p1_2_rollback::1");
  st2.macro.initialized = true;
  st2.macro.lastBrainFloor = 2;
  st2.macro.appliedDirectivesSig = "";
  st2.macro.sparks = [
    {
      id: "SP_OFFICER_F2",
      sourceType: "thread",
      sourceId: "t1",
      createdFloor: 2,
      onstage_spark: "官差拍门高喊盘查账册",
      trigger_hint: "任何空档",
      urgency: "ready",
      status: "available",
      shownCount: 0,
    },
  ];
  st2.micro.turnsSinceBrain = 0;
  st2.micro.nextD0Action = "pick";
  st2.micro.nextD0PickIds = ["SP_OFFICER_F2"];
  st2.micro.nextD0PickId = "SP_OFFICER_F2";
  st2.micro.nextD0Reason = "场记自动选弹";
  st2 = saveFloorCheckpoint(st2, 2, 0);

  // Advance to F4 and add directive freezing old card
  st2.micro.lastSyncedFloor = 4;
  st2.directives = [{ id: "d_f4", text: "别让官差来打扰", enabled: true, createdAt: 20 }];
  st2.micro.nextD0Action = "keep_blank";
  st2.micro.nextD0Reason = "新钉板方向待重编，暂缓旧切口";

  // Roll back to F2 (restores F2 checkpoint where nextD0Action was Sync "pick", NOT "keep_blank")
  const rb = rollbackToFloor(st2, 2, 0, 2);
  assert.equal(rb.rolledBack, true);
  assert.equal(hasUnappliedDirectiveChange(rb.state), true);
  assert.equal(getKeepBlankState(rb.state).isDirectiveFreezeBlank, true);
  const rbCompiled = compileAdvisoryCompass(rb.state, { d0PressureMode: "assertive" });
  assert.deepEqual(
    rbCompiled.selectedSparkIds,
    [],
    "Old spark must NOT resurrect into @D0 after deleting floors / rolling back to an earlier checkpoint"
  );
  assert.equal(rbCompiled.stageMode, "directive_freeze_blank");
  assert.equal(rbCompiled.d0Text.includes("官差拍门"), false);

  // Also test rolled-back decelerate checkpoint under assertive pressure
  rb.state.micro.nextD0Action = "decelerate";
  rb.state.micro.nextDecelerateLens = "air_aftermath";
  assert.equal(isDecelerateASuppressedByAssertive(rb.state, "assertive"), false);
  const rbDecelCompiled = compileAdvisoryCompass(rb.state, { d0PressureMode: "assertive" });
  assert.deepEqual(rbDecelCompiled.selectedSparkIds, []);
  assert.equal(rbDecelCompiled.stageMode, "directive_freeze_blank");

  // Explicit player manual pick MUST still override the directive freeze
  rb.state.micro.nextD0Action = "pick";
  rb.state.micro.nextD0PickIds = ["SP_OFFICER_F2"];
  rb.state.micro.nextD0PickId = "SP_OFFICER_F2";
  rb.state.micro.nextD0Reason = "玩家手动下轮预推";
  const manualOverrideCompiled = compileAdvisoryCompass(rb.state, { d0PressureMode: "auto" });
  assert.deepEqual(
    manualOverrideCompiled.selectedSparkIds,
    ["SP_OFFICER_F2"],
    "Explicit player manual pick must still be honored even while a directive awaits replan"
  );

  // First brain_init mid-flight directive addition must also freeze unvetted opening sparks
  const stInit = createDefaultState("p1_2_init_midflight::1");
  const initSnapshotSig = computeDirectivesSig(stInit.directives); // ""
  stInit.directives = [{ id: "d_init_mid", text: "不要出现官差冲突", enabled: true, createdAt: 30 }];
  const initOutcome = mergeBrainPayload(
    stInit,
    {
      director_pitch: "雨夜初见",
      onstage_direction: "静谧雨夜",
      backstage_vault: "首卷远景规划底牌完整落盘。",
      sparks: [
        {
          id: "SP_INIT_1",
          sourceType: "thread",
          sourceId: "t1",
          urgency: "ready",
          onstage_spark: "官差破门闯入客栈",
          trigger_hint: "开局",
        },
      ],
    },
    2,
    true,
    initSnapshotSig
  );
  assert.equal(initOutcome.accepted, true);
  assert.equal(hasUnappliedDirectiveChange(initOutcome.state), true);
  assert.equal(initOutcome.state.micro.nextD0Action, "keep_blank");
  const initMidCompiled = compileAdvisoryCompass(initOutcome.state, { d0PressureMode: "auto" });
  assert.deepEqual(
    initMidCompiled.selectedSparkIds,
    [],
    "Opening sparks generated before a mid-flight init directive must stay frozen until replan"
  );
  assert.equal(initMidCompiled.stageMode, "directive_freeze_blank");

  // === P1-3: Progressive backoff pauses per-turn 502 spam, yet automatically recovers after backoff turns or major topology shift ===
  let currentChat: Array<{ is_user: boolean; mes: string; swipe_id?: number }> = [
    { is_user: false, mes: "开场白" },
    { is_user: true, mes: "走进茶馆坐下" },
    { is_user: false, mes: "伙计提着铜壶斟上热茶，窗外细雨蒙蒙。" },
    { is_user: true, mes: "安静喝茶" },
    { is_user: false, mes: "茶香袅袅，街市人声隐约传来。" },
  ];
  let apiShouldSucceed = false;
  let brainCalls = 0;
  const chatMetaP13: Record<string, any> = {};
  const orchP13 = new NdeV5Orchestrator({
    topWindow: {} as Window,
    getSTContext: () => ({
      chatId: "v530_p1_3_backoff",
      characterId: 0,
      characters: [{ name: "沈清秋", avatar: "sqq.png", description: "青霜茶庄掌柜" }],
      chat: currentChat,
      chatMetadata: chatMetaP13,
      saveMetadataDebounced: () => {},
    }),
    fetchImpl: (async () => {
      brainCalls += 1;
      if (!apiShouldSucceed) {
        return {
          ok: false,
          status: 502,
          text: async () => "Bad Gateway",
          json: async () => ({}),
        } as any;
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            choices: [
              {
                message: {
                  content: [
                    "===【导演便签】===\n顺应新愿望保持安静日常。",
                    "===【后台底牌与后手】===\n保持安静日常线，不安排官差骚扰，让两人在茶庄慢慢熟悉。",
                    "===【当期台前风向与引子】===\n场域气压：雨声轻落，茶馆一片安宁。\n关系与分寸：自然平和，留足余温。\n- [时机：茶歇空档时] 掌柜顺手端来一碟温热桂花糕。",
                  ].join("\n\n"),
                },
              },
            ],
          }),
      } as any;
    }) as any,
  });
  orchP13.updateApiSettings({
    ...createDefaultApiSettings(),
    brainTriggerMode: "auto",
    brainCooldownTurns: 5,
    brain: {
      ...createDefaultApiSettings().brain,
      proxyMode: "direct",
      antiRefusalMode: "off",
      apiKey: "test-key",
      model: "gpt-test",
    },
  });
  orchP13.state.macro.initialized = true;
  orchP13.state.macro.lastBrainFloor = 2;
  orchP13.state.macro.appliedDirectivesSig = "";
  orchP13.state.micro.lastSyncedFloor = 4;
  orchP13.state.micro.turnsSinceBrain = 1;
  orchP13.state.macro.sparks = [
    {
      id: "SP_OLD_P13",
      sourceType: "thread",
      sourceId: "t1",
      createdFloor: 2,
      onstage_spark: "官差拍门查问",
      trigger_hint: "空档时",
      urgency: "ready",
      status: "available",
      shownCount: 0,
    },
  ];
  orchP13.addDirective("别让官差来打扰");

  // 2 consecutive 502 failures at F4 -> enters progressive backoff (3 turns)
  assert.equal(await orchP13.runBrain("brain_tick", false), false);
  assert.equal(await orchP13.runBrain("brain_tick", false), false);
  assert.equal(brainCalls, 2);

  // Immediate next attempt (same turn / 1 turn later) must be paused in backoff (no API spam)
  currentChat.push(
    { is_user: true, mes: "继续坐着看雨" },
    { is_user: false, mes: "檐下水珠滴落石阶，静谧安稳。" }
  );
  orchP13.state.micro.lastSyncedFloor = 6;
  orchP13.state.micro.turnsSinceBrain = 2;
  assert.equal(await orchP13.runBrain("brain_tick", false), false);
  assert.equal(brainCalls, 2, "Must pause dense retries during progressive backoff");

  // Advance 3 turns (F10, turnsSinceBrain=4) and restore API -> must self-heal automatically!
  currentChat.push(
    { is_user: true, mes: "问掌柜今天有什么点心" },
    { is_user: false, mes: "掌柜笑着介绍新出炉的桂花糕。" },
    { is_user: true, mes: "点一盘桂花糕" },
    { is_user: false, mes: "热气腾腾的糕点端上桌来。" }
  );
  orchP13.state.micro.lastSyncedFloor = 10;
  orchP13.state.micro.turnsSinceBrain = 4;
  apiShouldSucceed = true;
  assert.equal(
    await orchP13.runBrain("brain_tick", false),
    true,
    "After progressive backoff elapses and API recovers, Brain must self-heal automatically without manual refresh"
  );
  assert.equal(brainCalls, 3);
  assert.equal(hasUnappliedDirectiveChange(orchP13.state), false);
  assert.equal(orchP13.state.micro.nextD0Action, "auto");

  // Major topology change bypass during backoff (after 2 new failures on a second directive)
  apiShouldSucceed = false;
  orchP13.addDirective("改走轻松游历路线");
  assert.equal(await orchP13.runBrain("brain_tick", false), false);
  assert.equal(await orchP13.runBrain("brain_tick", false), false);
  assert.equal(brainCalls, 5);
  // 1 turn later with a major topology shift -> bypasses backoff and self-heals immediately
  currentChat.push(
    { is_user: true, mes: "我结账起身，直接坐船离开江南去往塞北" },
    { is_user: false, mes: "渡口长笛鸣响，船只驶离码头，江南水乡渐行渐远。" }
  );
  orchP13.state.micro.lastSyncedFloor = 12;
  orchP13.state.micro.turnsSinceBrain = 2;
  orchP13.state.micro.pendingTopologyChange = true;
  orchP13.state.micro.topologyChangeReason = "离开江南前往塞北";
  apiShouldSucceed = true;
  assert.equal(
    await orchP13.runBrain("brain_tick", false, "触发重大拓扑变化：离开江南前往塞北"),
    true,
    "Major topology change on a newer floor must bypass directive retry backoff and self-heal"
  );
  assert.equal(brainCalls, 6);
  assert.equal(hasUnappliedDirectiveChange(orchP13.state), false);

  // === P2-1 & P2-2: Default pressure mode is auto & advanced global settings are clearly demarcated ===
  assert.equal(createDefaultApiSettings().d0PressureMode, "auto");
  const uiSrcP2 = readFileSync(new URL("./ui.ts", import.meta.url), "utf8");
  assert.ok(
    uiSrcP2.includes("全局通用参数 · 跨存档生效"),
    "Advanced settings must clearly demarcate global-only parameters from per-chat overrides"
  );

  orchP13.destroy();
});

test("102. V5.3.1 Core Architecture: Safe Save Migration, Brain Offload & 3-Box Review Valve, Epistemic Ledger, Lossless Dormant Vault, Idempotent Clocks, Sparse Sync Gating, Dual-Timeline Persistence & Input Budgets", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");

  // === 1) Legacy V5.0–V5.3.0 Save Migration & Corruption Resilience ===
  const legacyV530Save: any = createDefaultState("v531_migration_chat::1");
  delete legacyV530Save.schemaRevision;
  delete legacyV530Save.sessionMeta;
  delete legacyV530Save.macro.dormantFacts;
  delete legacyV530Save.macro.relationNotes;
  delete legacyV530Save.macro.consecutiveVaultKeeps;
  delete legacyV530Save.micro.clockTickedKeys;
  delete legacyV530Save.micro.lastBranchSig;
  legacyV530Save.macro.initialized = true;
  legacyV530Save.macro.backstageVault = "旧档既有700字战略底牌，必须一字不差地无损迁移。".repeat(8);
  legacyV530Save.micro.recentFacts = [
    { floor: 2, swipeId: 0, text: "沈知微在茶楼交出半块虎符" },
    null, // corrupted entry must be safely ignored without throwing
    { floor: "bad_floor", text: "" },
  ];
  legacyV530Save.macro.clocks = [
    {
      id: "CK_LEGACY",
      title: "城防戒严",
      progress: 1,
      maxSteps: 4,
      onstage_sign: "巷口巡逻灯笼增多",
      trigger_hint: "夜幕降临时",
      secret_consequence: "内城封锁",
      status: "ticking",
    },
    "corrupted_clock_entry",
  ];
  const migrated = reconcileLoadedChatState(legacyV530Save, "v531_migration_chat::1", 4);
  assert.equal(migrated.needsPersist, true, "Upgrading V5.3.0 save to V5.3.1 must flag needsPersist");
  assert.equal(migrated.state.version, "5.0", "Must keep version='5.0' for rollback compatibility");
  assert.ok((migrated.state.schemaRevision || 0) >= V531_SCHEMA_REVISION);
  assert.equal(migrated.state.macro.backstageVault, legacyV530Save.macro.backstageVault);
  assert.equal(migrated.state.micro.recentFacts.length, 1);
  assert.ok(migrated.state.micro.recentFacts[0].id?.startsWith("EV_"));
  assert.equal(migrated.state.micro.recentFacts[0].epistemicType, "fact");
  assert.equal(migrated.state.micro.recentFacts[0].certainty, "confirmed");
  assert.equal(migrated.state.macro.clocks.length, 1);
  assert.deepEqual(migrated.state.macro.dormantFacts, []);
  assert.deepEqual(migrated.state.macro.relationNotes, []);
  assert.ok(Array.isArray(migrated.state.sessionMeta?.avoidanceAnchors));

  // Idempotent second pass on already-migrated state does not report migrated=true
  const secondPass = migrateV531StateFields(migrated.state);
  assert.equal(secondPass.migrated, false);

  // === 2) Brain Offload ({ op: "keep" } / [沿用] / [沿用并已复核]) + 3-Box Review Valve ===
  const existingVault =
    "一、世界与人物底账：沈知微暗中替大理寺查盐税旧案，顾长风表面是镖局掌柜实则掌握漕运暗账。\n" +
    "二、当前战略主轴：三日后码头封港前，两方都想先拿到账册。\n" +
    "三、长期伏笔池：旧茶楼掌柜曾是十年前盐案的唯一幸存证人。";

  const parsedKeep = parseBrainProseOutput(
    [
      "===【后台底牌与后手】===",
      "[沿用]",
      "- [态势时钟] CK_PORT | 码头封港倒计时 | 1/4 | 推进中 | 推进条件: 涉及出城或码头消息时 | 台前迹象: 码头栈桥开始加派税吏查验货箱 | 溢出后果: 暗线彻底封港",
      "- [权限与分寸] 沈知微：已允许玩家查看茶楼外堂账目，仍警惕内库暗格",
      "- [归档事实] F2 沈知微在茶楼私下交出半块青铜虎符 | 认知类型: fact | 涉及: 沈知微,玩家 | 知情: 沈知微,玩家 | 依据: F2正文明示",
      "===【当期台前风向与引子】===",
      "细雨绵绵，茶楼二层静谧试探。",
      "1. [就绪] 窗外传来一声短促的竹哨声。（时机：对话微停时）",
    ].join("\n")
  );
  assert.ok(parsedKeep, "Canonical Brain [沿用] prose output must parse cleanly");
  assert.equal(parsedKeep.vault_op, "keep");
  assert.equal(Boolean(parsedKeep.vault_reviewed), false);
  assert.equal(parsedKeep.clock_updates?.length, 1);
  assert.equal(parsedKeep.clock_updates?.[0].id, "CK_PORT");
  assert.equal(parsedKeep.relation_notes?.length, 1);
  assert.equal(parsedKeep.relation_notes?.[0].subject, "沈知微");
  assert.equal(parsedKeep.archived_facts?.length, 1);
  assert.deepEqual(parsedKeep.archived_facts?.[0].involvedEntities, ["沈知微", "玩家"]);
  assert.deepEqual(parsedKeep.archived_facts?.[0].holders, ["沈知微", "玩家"]);

  // Validation: keep is allowed on Tick when existing vault is non-empty, rejected on Init or empty vault
  assert.equal(
    validateBrainCommitPayload(parsedKeep, {
      isInit: false,
      existingBackstageVault: existingVault,
      finishReason: "stop",
    }).ok,
    true
  );
  assert.equal(
    validateBrainCommitPayload(parsedKeep, {
      isInit: true,
      existingBackstageVault: "",
      finishReason: "stop",
    }).ok,
    false
  );
  assert.equal(
    validateBrainCommitPayload(parsedKeep, {
      isInit: false,
      existingBackstageVault: "",
      finishReason: "stop",
    }).ok,
    false
  );

  // Merge keep payload: byte-identical backstageVault + consecutiveVaultKeeps increments
  let st = createDefaultState("v531_core::1");
  st.macro.initialized = true;
  st.macro.backstageVault = existingVault;
  st.macro.consecutiveVaultKeeps = 0;

  for (let i = 1; i <= 3; i++) {
    const mergedKeep = mergeBrainPayload(st, parsedKeep, 4 + i * 2, false);
    assert.equal(mergedKeep.accepted, true);
    st = mergedKeep.state;
    assert.equal(st.macro.backstageVault, existingVault, "vault_op=keep must preserve backstageVault byte-identically");
    assert.equal(st.macro.consecutiveVaultKeeps, i);
  }
  // Verify 3-box Review Valve reminder appears in Brain Tick prompt once consecutiveVaultKeeps >= 3
  const sampleHarvest = harvestContext({
    chatId: "v531_core",
    charName: "沈知微",
    userName: "玩家",
    charDescription: "沈知微是江南大理寺暗探，擅长辨识古籍与盐引暗记。",
    chat: [
      { is_user: false, mes: "茶楼檐角滴雨，茶烟袅袅。" },
      { is_user: true, mes: "我低声问她半块青铜虎符的来历。" },
      { is_user: false, mes: "她指尖停在盏沿，目光掠过楼下码头方向。" },
    ],
  });
  const tickWithValve = buildBrainTickPrompt(sampleHarvest, st, "常规换盒");
  assert.ok(
    tickWithValve.userPrompt.includes("后台底牌复核阀已亮") && tickWithValve.userPrompt.includes("[沿用并已复核]"),
    "Brain Tick prompt must trigger 3-box Review Valve reminder when consecutiveVaultKeeps >= 3"
  );
  // Confirm KV-cache 5-segment ordering: static char bio -> stable vault -> volatile dynamic floor -> tail
  const idxBio = tickWithValve.userPrompt.indexOf("沈知微是江南大理寺暗探");
  const idxVault = tickWithValve.userPrompt.indexOf("一、世界与人物底账");
  const idxLiveFloor = tickWithValve.userPrompt.indexOf("【当前楼层】");
  assert.ok(idxBio >= 0 && idxVault > idxBio && idxLiveFloor > idxVault, "Brain Tick must preserve 5-segment KV-cache prefix ordering");

  // [沿用并已复核] resets consecutiveVaultKeeps to 0 while keeping backstageVault byte-identical
  const parsedReviewed = parseBrainProseOutput(
    "===【后台底牌与后手】===\n[沿用并已复核]\n===【当期台前风向与引子】===\n局面平稳推进。\n1. [就绪] 伙计端来一壶新茶。（时机：闲聊间）"
  );
  assert.ok(parsedReviewed);
  assert.equal(parsedReviewed.vault_op, "keep");
  assert.equal(parsedReviewed.vault_reviewed, true);
  const mergedReviewed = mergeBrainPayload(st, parsedReviewed, 12, false);
  assert.equal(mergedReviewed.accepted, true);
  st = mergedReviewed.state;
  assert.equal(st.macro.backstageVault, existingVault);
  assert.equal(st.macro.consecutiveVaultKeeps, 0);

  // === 3) Lossless Dormant Facts Cold Vault (>50 never evicted) + Relevant Hot Recall ===
  let dormantVault = st.macro.dormantFacts;
  const bulkArchive = Array.from({ length: 65 }, (_, idx) => ({
    id: `DM_BULK_${idx + 1}`,
    floor: idx + 1,
    swipeId: 0,
    fact: idx === 12
      ? "百楼前在城西药铺救下孤女阿青，她记住玩家的青色玉佩"
      : `历史归档事件第${idx + 1}条：城中商队在节气变更时途经驿站${idx + 1}`,
    epistemicType: "fact" as const,
    certainty: "confirmed" as const,
    involvedEntities: idx === 12 ? ["阿青", "玩家"] : [`商队${idx + 1}`],
    holders: idx === 12 ? ["阿青", "玩家"] : ["路人"],
    source: "brain" as const,
  }));
  dormantVault = appendDormantFacts(dormantVault, bulkArchive);
  assert.equal(dormantVault.length, 66, "Dormant vault must be strictly lossless (never FIFO-evicted beyond 50)");
  const recalled = selectRelevantDormantFacts(
    dormantVault,
    "城西茶摊偶遇一名提着药篮的少女阿青，她盯着腰间玉佩愣住了",
    5
  );
  assert.ok(
    recalled.some((r) => r.fact.includes("阿青") && r.fact.includes("青色玉佩")),
    "Hot recall window must surface matching dormant facts by entity/keyword"
  );

  // === 4) 4-Class Epistemic Typing, Involved vs Holders, Uncertain Audit Queue & Non-Collision ===
  const branchA = computeBranchSig({
    chatBindingKey: "v531_core::1",
    floor: 14,
    swipeId: 0,
    proseAnchor: "沈知微怀疑顾长风偷换了码头账本",
  });
  let facts = upsertLedgerFact([], {
    floor: 14,
    swipeId: 0,
    branchSig: branchA,
    fact: "沈知微怀疑顾长风偷换了码头账本",
    epistemicType: "belief",
    certainty: "uncertain",
    involvedEntities: ["顾长风", "沈知微"],
    holders: ["沈知微"],
    evidence: "仅凭沈知微单方面推测，未见实证",
    relatedIds: ["EV_F2_ROOT"],
    source: "sync",
  });
  assert.equal(facts.length, 1);
  assert.deepEqual(facts[0].involvedEntities, ["顾长风", "沈知微"]);
  assert.deepEqual(facts[0].holders, ["沈知微"]);
  assert.deepEqual(facts[0].relatedIds, ["EV_F2_ROOT"]);
  assert.equal(facts[0].epistemicType, "belief");
  assert.equal(facts[0].certainty, "uncertain");

  // Opposite-polarity facts MUST NOT be fuzzy-deduplicated away
  facts = upsertLedgerFact(facts, {
    floor: 15,
    swipeId: 0,
    fact: "尚未交出密室钥匙",
    epistemicType: "fact",
    certainty: "confirmed",
  });
  facts = upsertLedgerFact(facts, {
    floor: 16,
    swipeId: 0,
    fact: "已经交出密室钥匙",
    epistemicType: "fact",
    certainty: "confirmed",
  });
  assert.equal(facts.length, 3, "Opposite-polarity facts must never collide under exact dedupe");

  // Uncertain facts enter Brain Tick audit queue and can be single-point corrected via [事实勘误]
  st.micro.recentFacts = facts;
  const tickWithUncertain = buildBrainTickPrompt(sampleHarvest, st, "复核待证");
  assert.ok(
    tickWithUncertain.userPrompt.includes("待复核存疑记录") &&
      tickWithUncertain.userPrompt.includes(facts[0].id!),
    "Brain Tick must expose uncertain facts for single-point correction"
  );
  const parsedCorrection = parseBrainProseOutput(
    [
      "===【后台底牌与后手】===",
      "[沿用]",
      `- [事实勘误] ${facts[0].id} 改为 顾长风并未偷换账本，是税吏私自篡改 | 认知类型: fact`,
      "===【当期台前风向与引子】===",
      "账册疑云查明。",
      "1. [就绪] 堂外传来马蹄急停声。（时机：静默时）",
    ].join("\n")
  );
  assert.ok(parsedCorrection);
  assert.equal(parsedCorrection.fact_corrections?.length, 1);
  const mergedCorr = mergeBrainPayload(st, parsedCorrection, 18, false);
  assert.equal(mergedCorr.accepted, true);
  st = mergedCorr.state;
  const corrected = st.micro.recentFacts.find((f) => f.id === facts[0].id);
  assert.equal(corrected?.fact, "顾长风并未偷换账本，是税吏私自篡改");
  assert.equal(corrected?.epistemicType, "fact");
  assert.equal(corrected?.certainty, "confirmed");

  // === 5) A03 Idempotent Situation Clocks, Write-Scope ACL & Dormant Coexistence ===
  const dormantClock = {
    id: "CK_DORMANT",
    title: "远方北境军报",
    progress: 0,
    maxSteps: 5,
    onstage_sign: "驿道快马传闻",
    trigger_hint: "议论边关时",
    secret_consequence: "北境增兵",
    status: "dormant" as const,
  };
  st.macro.clocks = mergeBrainClocks(st.macro.clocks, [
    dormantClock,
    { id: "CK_A2", title: "雨夜暗桩", progress: 0, maxSteps: 3, onstage_sign: "檐下黑影", trigger_hint: "夜深时", secret_consequence: "暗桩接应", status: "ticking" },
    { id: "CK_A3", title: "盐商撤资", progress: 0, maxSteps: 3, onstage_sign: "票号提前打烊", trigger_hint: "街市议论时", secret_consequence: "银根收紧", status: "ticking" },
    { id: "CK_A4", title: "府衙传唤", progress: 0, maxSteps: 3, onstage_sign: "差役贴告示", trigger_hint: "白日出门时", secret_consequence: "公开传讯", status: "ticking" },
  ], 18);
  st.macro = enforceSlotCaps(st.macro);
  assert.equal(st.macro.clocks.filter((c) => c.status === "ticking" || c.status === "ready").length, 4);
  assert.ok(st.macro.clocks.some((c) => c.id === "CK_DORMANT" && c.status === "dormant"), "Dormant clocks must coexist alongside up to 4 active clocks");

  // Sync cannot tick unknown, dormant, or resolved clocks (Write-Scope ACL) and cannot double-tick same floor:swipe:branch
  const tickKey20 = "F20:S0:br_sync_20";
  const tick1 = applyIdempotentClockTicks(
    st.macro.clocks,
    [
      { id: "CK_PORT", delta: 1, reason: "税吏开始在栈桥立牌封查" },
      { id: "CK_DORMANT", delta: 1, reason: "越权尝试推进休眠时钟" },
      { id: "CK_NONEXISTENT", delta: 1, reason: "越权尝试新建时钟" },
    ],
    tickKey20,
    st.micro.clockTickedKeys,
    20
  );
  assert.equal(tick1.appliedIds.length, 1);
  assert.equal(tick1.clocks.find((c) => c.id === "CK_PORT")?.progress, 2);
  assert.equal(tick1.clocks.find((c) => c.id === "CK_DORMANT")?.progress, 0, "ACL must block ticking dormant clocks");
  assert.equal(tick1.clocks.some((c) => c.id === "CK_NONEXISTENT"), false, "ACL must block creating unknown clocks");

  // Retry/Continue on exact same floor:swipe:branch is idempotent (0 double-tick!)
  const tickRepeat = applyIdempotentClockTicks(
    tick1.clocks,
    [{ id: "CK_PORT", delta: 1, reason: "同楼续写重试" }],
    tickKey20,
    tick1.clockTickedKeys,
    20
  );
  assert.equal(tickRepeat.appliedIds.length, 0, "Idempotency lock must prevent double-ticking same clock on same floor:swipe:branch");
  assert.equal(tickRepeat.clocks.find((c) => c.id === "CK_PORT")?.progress, 2);

  // === 6) A04 Observable Relation Notes Merge (coexistence + exact dedupe) ===
  const mergedNotes = mergeBrainRelationNotes(
    st.macro.relationNotes,
    [{ subject: "沈知微", note: "允许玩家共阅盐案抄本，但仍未透露幕后主使名讳" }],
    20
  );
  assert.equal(mergedNotes.length, 2);
  assert.ok(mergedNotes.some((n) => n.note.includes("共阅盐案抄本")));
  const dedupedNotes = mergeBrainRelationNotes(
    mergedNotes,
    [{ subject: "沈知微", note: "允许玩家共阅盐案抄本，但仍未透露幕后主使名讳" }],
    21
  );
  assert.equal(dedupedNotes.length, 2);

  // === 7) Sync Sparse L0 Gating + Multi-Floor Catch-up recovered_facts ===
  const idleSyncState = createDefaultState("v531_sparse_sync::1");
  idleSyncState.macro.initialized = true;
  idleSyncState.macro.clocks = [dormantClock]; // dormant only -> 0 active ticking clocks
  const syncSparseOff = buildSyncPrompt(sampleHarvest, idleSyncState, { missedAssistantFloors: [] });
  assert.ok(!syncSparseOff.systemPrompt.includes("clock_ticks"), "0 active ticking clocks must keep clock_ticks gated off");
  assert.ok(!syncSparseOff.systemPrompt.includes("recovered_facts"), "0 missed floors must keep recovered_facts gated off");

  const catchupHarvest = harvestContext({
    chatId: "v531_core",
    charName: "沈知微",
    userName: "玩家",
    chat: [
      { is_user: false, mes: "茶楼檐角滴雨，茶烟袅袅。" },
      { is_user: true, mes: "我低声问她半块青铜虎符的来历。" },
      { is_user: false, mes: "她取出旧信笺，提及城西药铺的孤女阿青曾留过口信。" },
      { is_user: true, mes: "我起身走到窗边眺望码头方向。" },
      { is_user: false, mes: "楼下码头栈桥拉起铁链，税吏正挨个查验货箱。" },
    ],
  });
  const syncSparseOn = buildSyncPrompt(catchupHarvest, st, { missedAssistantFloors: [2] });
  assert.ok(syncSparseOn.systemPrompt.includes("clock_ticks"), "Active ticking clocks must illuminate clock_ticks");
  assert.ok(syncSparseOn.systemPrompt.includes("recovered_facts"), "Missed floors must illuminate recovered_facts");
  assert.ok(syncSparseOn.userPrompt.includes("CK_PORT"));

  const sanitizedSync = validateAndSanitizeSyncResult(
    {
      fact_line: "码头栈桥拉起铁链封查",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["税吏", "玩家"],
      fact_holders: ["玩家", "沈知微"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "friction",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
      clock_ticks: [{ id: "CK_PORT", delta: 1, reason: "铁链封锁码头入口" }],
      recovered_facts: [
        { floor: 19, fact: "漏跑楼层F19：阿青在巷口塞给玩家一张褶皱纸条", epistemic: "fact", involved: ["阿青", "玩家"], holders: ["玩家"] },
      ],
    },
    { knownSparkIds: [] }
  );
  assert.equal(sanitizedSync.ok, true);
  assert.equal(sanitizedSync.value?.clock_ticks?.length, 1);
  assert.equal(sanitizedSync.value?.recovered_facts?.length, 1);

  const appliedCatchup = applySyncResult(st, sanitizedSync.value!, 21, 0, 5, {
    branchSig: "br_21",
    allowedCatchupFloors: [{ floor: 19, swipeId: 0, branchSig: "br_19" }],
  });
  const recoveredEntry = appliedCatchup.state.micro.recentFacts.find((f) => f.floor === 19 && f.source === "catchup");
  assert.ok(recoveredEntry, "recovered_facts must be merged anchored to exact source floor with source='catchup'");
  assert.equal(recoveredEntry?.branchSig, "br_19", "recovered_facts must carry source floor's own branchSig");
  assert.deepEqual(recoveredEntry?.involvedEntities, ["阿青", "玩家"]);
  assert.equal(appliedCatchup.state.macro.clocks.find((c) => c.id === "CK_PORT")?.progress, 2);

  // === 8) Dual-Timeline Persistence (Timeline-Scoped vs Session-Scoped) ===
  let dtState = createDefaultState("v531_dual_timeline::1");
  dtState.macro.initialized = true;
  dtState.macro.backstageVault = "F2底牌";
  dtState.macro.dormantFacts = appendDormantFacts([], [{ id: "DM_F2_1", floor: 2, fact: "F2归档事实" }]);
  dtState = saveFloorCheckpoint(dtState, 2);

  // Advance to F4 with new Timeline-Scoped facts & dormant facts
  dtState.macro.backstageVault = "F4底牌";
  dtState.macro.dormantFacts = appendDormantFacts(dtState.macro.dormantFacts, [{ id: "DM_F4_1", floor: 4, fact: "F4未来分支事实" }]);
  dtState.micro.recentFacts = upsertLedgerFact(dtState.micro.recentFacts, { floor: 4, fact: "F4未保留事实" });

  // Single & double swipe = noise (no anchor); 3rd swipe on same floor = medium avoidance anchor
  const sw1 = recordSessionSwipe(dtState.sessionMeta, 4, 1, "旧分支切口");
  assert.equal(sw1.triggeredAnchor, null);
  const sw2 = recordSessionSwipe(sw1.sessionMeta, 4, 2, "旧分支切口");
  assert.equal(sw2.triggeredAnchor, null);
  const sw3 = recordSessionSwipe(sw2.sessionMeta, 4, 3, "旧分支切口");
  assert.ok(sw3.triggeredAnchor && sw3.triggeredAnchor.confidence === "medium");
  dtState.sessionMeta = sw3.sessionMeta;

  // Delete + substantive rewrite (>=12 chars) -> medium anchor; strong rejection -> strong anchor
  dtState.sessionMeta = recordSessionDelete(dtState.sessionMeta, 2, "被删掉的旧发展");
  const rwRes = recordSessionUserTurn(dtState.sessionMeta, 3, "我转身离开茶楼，改为先去城西药铺找阿青打听消息");
  assert.ok(rwRes.triggeredAnchor && rwRes.triggeredAnchor.confidence === "medium");
  dtState.sessionMeta = recordStrongAvoidance(rwRes.sessionMeta, 3, "不要走强制冲突戏码", "拒绝官差强行破门");

  // Roll back to F2: Timeline-Scoped macro/micro revert to F2, Session-Scoped sessionMeta SURVIVES!
  const rollbackRes = rollbackToFloor(dtState, 2);
  const rolledBack = rollbackRes.state;
  assert.equal(rolledBack.macro.backstageVault, "F2底牌");
  assert.equal(rolledBack.macro.dormantFacts?.length, 1, "Timeline-Scoped dormantFacts must roll back cleanly");
  assert.equal(rolledBack.micro.recentFacts.some((f) => f.floor > 2), false);
  assert.equal(rolledBack.sessionMeta?.avoidanceAnchors.length, 3, "Session-Scoped avoidance anchors must survive rollbackToFloor");

  // Locality (+-10 floors) & TTL decay
  const localNear = selectLocalAvoidanceAnchors(rolledBack.sessionMeta, 6, 0);
  assert.equal(localNear.localAnchors.length, 3);
  const localFar = selectLocalAvoidanceAnchors(rolledBack.sessionMeta, 40, 0);
  assert.equal(localFar.localAnchors.length, 0, "Distant floors (>10 floors away) must not receive unrelated local avoidance anchors");
  const decayed = selectLocalAvoidanceAnchors(rolledBack.sessionMeta, 6, 6);
  assert.equal(decayed.sessionMeta.avoidanceAnchors.length, 1, "Medium anchors (TTL=6) must expire after 6 turns while strong anchor (TTL=10) persists");

  // Branch fork resets Session-Scoped sessionMeta so unrelated fork is never polluted
  const forked = reconcileLoadedChatState(rolledBack, "v531_dual_timeline_fork::99", 2);
  assert.equal(forked.branchDetected, true);
  assert.equal(forked.state.sessionMeta?.avoidanceAnchors.length, 0, "Branch fork must clear prior session avoidance anchors");

  // === 9) Hard Input Budget Governance (Brain & Writers' Room) ===
  const budgeted = enforcePromptSectionBudget(
    [
      { key: "static_bio", text: "核心角色卡设定".repeat(20), priority: 1, minChars: 120 },
      { key: "huge_archive", text: "超长历史编年史文本".repeat(5000), priority: 3, minChars: 200 },
      { key: "recent_prose", text: "最新两轮正文必须完整保留".repeat(30), priority: 0 },
    ],
    2000
  );
  assert.ok(budgeted.length <= 2150, `Budgeted prompt must stay tightly bounded (got ${budgeted.length})`);
  assert.ok(budgeted.includes("最新两轮正文必须完整保留"), "Priority-0 recent prose must never be truncated");
  assert.ok(budgeted.includes("已按输入预算自动压缩旧段"), "Overflow trimming must insert clear compression marker");

  // Writers' Room hard 140K char cap on mega-chat
  const megaHarvest = {
    ...sampleHarvest,
    worldbookLore: "超长世界书设定条目".repeat(25_000),
    externalMemory: {
      sources: ["baibai"],
      chronicleText: "超长外部历史编年史".repeat(20_000),
      npcLedgerText: "",
      summaryText: "",
    },
  };
  const wrMega = buildWritersRoomPrompt(megaHarvest, st, "帮我盘一下接下来三轮的推进方向");
  assert.ok(wrMega.userPrompt.length <= 145_000, `Writers Room prompt must obey hard input budget (got ${wrMega.userPrompt.length})`);
  assert.ok(wrMega.userPrompt.includes("帮我盘一下接下来三轮的推进方向"));

  // === 10) Standalone NDE-V5.3.3.json Integrity (including V5.3.1 ledger symbols) ===
  const v533StandalonePath = path.resolve(process.cwd(), "NDE-V5.3.3.json");
  assert.ok(fs.existsSync(v533StandalonePath), "NDE-V5.3.3.json standalone bundle must exist");
  const v533Bundle = JSON.parse(fs.readFileSync(v533StandalonePath, "utf8"));
  assert.equal(v533Bundle.id, "nde_v5_story_ecology_engine");
  assert.equal(v533Bundle.enabled, true);
  assert.ok(String(v533Bundle.info).includes("NDE V5.3.3"));
  assert.ok(String(v533Bundle.content).startsWith("/* NDE V5.3.3"));
  assert.ok(String(v533Bundle.content).includes("migrateV531StateFields"));
  assert.ok(String(v533Bundle.content).includes("applyIdempotentClockTicks"));
  assert.ok(String(v533Bundle.content).includes("selectRelevantDormantFacts"));
  assert.ok(String(v533Bundle.content).includes("enforcePromptSectionBudget"));
  assert.ok(String(v533Bundle.content).includes("selectLocalAvoidanceAnchors"));
});

test("103. V5.3.1 Ledger P1 Fixes: P1-1 Epistemic & Holder Isolation, P1-2 Continue Clock Idempotency, P1-3 Strict Catch-Up Provenance Validation, P1-4 Overflow Active Clocks Downgraded to Dormant", () => {
  // === P1-1: Subjective belief vs objective fact with identical text & floor MUST NEVER merge ===
  const brainEpistemic = parseBrainProseOutput(
    [
      "===【后台底牌与后手】===",
      "[沿用]",
      "- [归档事实] F8 国王已死 | 认知类型: belief | 知情: 公主",
      "- [归档事实] F8 国王已死 | 认知类型: fact | 知情: 宰相",
      "- [归档事实] F8 国王已死 | 认知类型: belief | 知情: 侍卫",
      "===【当期台前风向与引子】===",
      "宫廷暗流涌动。",
      "1. [就绪] 廊下灯笼晃动。（时机：安静时）",
    ].join("\n")
  );
  assert.ok(brainEpistemic);
  assert.equal(brainEpistemic.archived_facts?.length, 3);
  let p1State = createDefaultState("p1_epistemic::1");
  p1State.macro.initialized = true;
  p1State.macro.backstageVault = "既有王室旧案底牌，保持足够长度以通过沿用校验。".repeat(4);
  const mergedEp = mergeBrainPayload(p1State, brainEpistemic, 8, false);
  assert.equal(mergedEp.accepted, true);
  p1State = mergedEp.state;
  const dormant = p1State.macro.dormantFacts || [];
  assert.equal(dormant.length, 3, "Same text across different epistemicType/subjective holders must remain 3 distinct records");
  const princessBelief = dormant.find((d) => d.epistemicType === "belief" && d.holders?.includes("公主"));
  const chancellorFact = dormant.find((d) => d.epistemicType === "fact" && d.holders?.includes("宰相"));
  const guardBelief = dormant.find((d) => d.epistemicType === "belief" && d.holders?.includes("侍卫"));
  assert.ok(princessBelief && chancellorFact && guardBelief);
  assert.deepEqual(princessBelief.holders, ["公主"], "Princess's belief must not be polluted by chancellor or guard");
  assert.deepEqual(chancellorFact.holders, ["宰相"], "Chancellor's objective fact must not absorb princess's belief");
  assert.notEqual(princessBelief.id, chancellorFact.id);
  assert.notEqual(princessBelief.id, guardBelief.id);

  // Even if two records from different branches or epistemic types somehow share an explicit ID, appendDormantFacts disambiguates instead of merging
  const collidingDormant = appendDormantFacts(
    [{ id: "DM_SAME", floor: 8, fact: "密室已被开启", epistemicType: "belief", holders: ["公主"], branchSig: "br_A" }],
    [{ id: "DM_SAME", floor: 8, fact: "密室已被开启", epistemicType: "fact", holders: ["宰相"], branchSig: "br_A" }]
  );
  assert.equal(collidingDormant.length, 2);
  assert.notEqual(collidingDormant[0].id, collidingDormant[1].id);

  // === P1-2: Continue on short prose changes prose hash (branchSig) but MUST NOT double-tick clock ===
  let ckState = createDefaultState("p1_continue_clock::1");
  ckState.macro.initialized = true;
  ckState.macro.clocks = [
    {
      id: "CK_NORTH",
      title: "北门封锁",
      progress: 0,
      maxSteps: 6,
      onstage_sign: "守军加固拒马",
      trigger_hint: "戒严命令下达时",
      secret_consequence: "全城闭门",
      status: "ticking",
    },
  ];
  const shortSig = computeBranchSig({
    chatBindingKey: "p1_continue_clock::1",
    floor: 2,
    swipeId: 0,
    proseAnchor: "守军接到了一道新的戒严令。",
  });
  const extendedSig = computeBranchSig({
    chatBindingKey: "p1_continue_clock::1",
    floor: 2,
    swipeId: 0,
    proseAnchor: "守军接到了一道新的戒严令。随后士兵们只是站在原地的冷雨里安静等待换防，没有进一步行动。",
  });
  assert.notEqual(shortSig, extendedSig, "Test precondition: Continue on short prose alters prose-hash branchSig");
  const syncTickPayload = {
    fact_line: "守军接到新戒严令",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "calm" as const,
    scene_shifted: false,
    next_stage_mode: "play_picks" as const,
    d0_pick_ids: [],
    brief_for_brain: "",
    clock_ticks: [{ id: "CK_NORTH", delta: 1, reason: "守军接到戒严令" }],
  };
  const firstTick = applySyncResult(ckState, syncTickPayload, 2, 0, 5, { branchSig: shortSig });
  assert.equal(firstTick.state.macro.clocks[0].progress, 1);
  // Same floor (F2) + same swipe (S0) Continue with grown prose -> MUST stay 1/6 (0 double-tick!)
  const continueTick = applySyncResult(firstTick.state, syncTickPayload, 2, 0, 5, { branchSig: extendedSig });
  assert.equal(continueTick.state.macro.clocks[0].progress, 1, "Continue on F2 S0 must NEVER double-tick the same clock");
  // Real Swipe to S1 (after rolling back to F0 checkpoint) ticks cleanly to 1/6 on S1
  const swipeTick = applySyncResult(ckState, syncTickPayload, 2, 1, 5, { branchSig: extendedSig });
  assert.equal(swipeTick.state.macro.clocks[0].progress, 1);

  // === P1-3: recovered_facts strictly validated against inspected missed assistant floors + bound to each source floor ===
  let rfState = createDefaultState("p1_recovered_guard::1");
  rfState.macro.initialized = true;
  const pollutedSyncPayload = {
    fact_line: "当前F4正文正常推进",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "calm" as const,
    scene_shifted: false,
    next_stage_mode: "play_picks" as const,
    d0_pick_ids: [],
    brief_for_brain: "",
    recovered_facts: [
      { floor: 2, fact: "合法漏跑AI楼层F2：掌柜递来密信", epistemic_type: "fact" as const },
      { floor: 3, fact: "非法玩家输入楼层F3：玩家内心想法", epistemic_type: "fact" as const },
      { floor: 6, fact: "非法未来楼层F6：尚未发生的事件", epistemic_type: "fact" as const },
      { floor: 999, fact: "非法幻觉楼层F999：凭空编造", epistemic_type: "fact" as const },
    ],
  };
  // Case A: No missed floors sent at all -> ALL recovered_facts rejected
  const noMissedRes = applySyncResult(rfState, pollutedSyncPayload, 4, 0, 5, { branchSig: "br_F4" });
  assert.equal(
    noMissedRes.state.micro.recentFacts.some((f) => f.source === "catchup"),
    false,
    "When no missed floors were sent, all recovered_facts (including F999) must be rejected"
  );
  // Case B: Only F2 (swipeId=2, branchSig='br_F2_s2') was actually sent -> ONLY F2 written with F2's own provenance!
  const withAllowedRes = applySyncResult(rfState, pollutedSyncPayload, 4, 0, 5, {
    branchSig: "br_F4",
    allowedCatchupFloors: [{ floor: 2, swipeId: 2, branchSig: "br_F2_s2" }],
  });
  const catchupWritten = withAllowedRes.state.micro.recentFacts.filter((f) => f.source === "catchup");
  assert.equal(catchupWritten.length, 1, "Only inspected missed assistant floor F2 may be written");
  assert.equal(catchupWritten[0].floor, 2);
  assert.equal(catchupWritten[0].swipeId, 2);
  assert.equal(catchupWritten[0].branchSig, "br_F2_s2", "Recovered fact must bind source floor's branchSig, not F4's");

  // === P1-4: 5th+ active clock downgraded to dormant instead of silently deleted ===
  let fiveClockState = createDefaultState("p1_five_clocks::1");
  fiveClockState.macro.initialized = true;
  fiveClockState.macro.clocks = Array.from({ length: 5 }, (_, i) => ({
    id: `CK_${i + 1}`,
    title: `活跃态势时钟${i + 1}`,
    progress: i,
    maxSteps: 6,
    onstage_sign: `征兆${i + 1}`,
    trigger_hint: `触发${i + 1}`,
    secret_consequence: `后果${i + 1}`,
    status: "ticking" as const,
  }));
  const cappedMacro = enforceSlotCaps(fiveClockState.macro);
  assert.equal(cappedMacro.clocks.length, 5, "5th active clock must NEVER be silently deleted");
  assert.equal(
    cappedMacro.clocks.filter((c) => c.status === "ticking" || c.status === "ready").length,
    SLOT_CAPS.MAX_ACTIVE_CLOCKS,
    "Active budget stays capped at MAX_ACTIVE_CLOCKS (4)"
  );
  const downgraded = cappedMacro.clocks.find((c) => c.id === "CK_5");
  assert.equal(downgraded?.status, "dormant", "Overflow 5th active clock must automatically transition to dormant");
  assert.equal(downgraded?.progress, 4, "Downgraded clock must retain its full progress");
});

test("104. V5.3.2 Natural Convergence Funnel, Prerequisite Gating, Anti-Rewind L0, Soft Exit & Painless Abortion, Foreshadowing Payoff, Tail Conditional Operators & Zero Routine Sync Field Growth", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const apiCfg = createDefaultApiSettings();
  apiCfg.brainCooldownTurns = 5;

  // === 1) Spread -> Candidate Debounce (ZERO Brain wake on 1-turn casual curiosity; instant silent decay on shift) ===
  let st = createDefaultState("v532_funnel_chat::1");
  st.macro.initialized = true;
  st.macro.initializedAtFloor = 2;
  st.macro.lastBrainFloor = 2;
  st.micro.lastSyncedFloor = 2;
  st.micro.lastTurnCountedFloor = 2;
  st.micro.turnsSinceBrain = 1;
  st.macro.sparks = [
    {
      id: "SP_2_1",
      sourceType: "thread",
      sourceId: "",
      urgency: "ready",
      onstage_spark: "老茶楼柜台下露出半截带盐印的账本",
      trigger_hint: "聊起码头旧案时",
      focusTag: "盐税账本",
      shownCount: 1,
      status: "available",
      createdFloor: 2,
    },
    {
      id: "SP_2_2",
      sourceType: "daily",
      sourceId: "",
      urgency: "brewing",
      onstage_spark: "巷口糖画摊主招呼尝一口新熬的桂花糖",
      trigger_hint: "散步换气时",
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
    {
      id: "SP_2_3",
      sourceType: "thread",
      sourceId: "",
      urgency: "brewing",
      onstage_spark: "沈知微顺口提起旧年灯会",
      trigger_hint: "闲谈空档",
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
  ];

  // Turn 1 (F4): Casual curiosity in 盐税账本 -> enters Candidate, MUST NOT pierce cooldown!
  const stepCand = applySyncResult(
    st,
    {
      consumed_spark_ids: ["SP_2_1"],
      intensity: "calm",
      fact_line: "玩家顺手瞄了一眼老茶楼柜台下的盐印账本。",
      fact_involved: ["掌柜", "盐税账本"],
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_2_2"],
    },
    4,
    0,
    5,
    { d0PressureMode: "auto" }
  );
  st = stepCand.state;
  assert.equal(st.macro.funnel?.mode, "candidate", "1-turn engagement enters Sync-local Candidate buffer");
  assert.equal(st.macro.funnel?.candidate?.focus, "盐税账本");
  assert.equal(st.micro.pendingConvergePierce, false, "Candidate MUST NOT pierce Brain cooldown");
  assert.equal(
    evaluateBrainWakeup(st, apiCfg, 4, false).shouldWake,
    false,
    "1-turn casual curiosity inside cooldown must NOT wake Brain"
  );

  // Turn 2 (F6): Player shifts away with zero overlap -> silent decay back to Spread (ZERO route locking!)
  const stepDecay = applySyncResult(
    st,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "玩家买完热茶便回到客栈屋顶看云。",
      fact_involved: [],
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_2_2"],
    },
    6,
    0,
    5,
    { d0PressureMode: "auto" }
  );
  st = stepDecay.state;
  assert.equal(st.macro.funnel?.mode, "spread", "Shifting away next turn silently decays Candidate back to Spread");
  assert.equal(st.macro.funnel?.candidate, null);
  assert.equal(st.micro.pendingConvergePierce, false);

  // === 2) Candidate -> Converged Promotion on 2-Turn Substantive Investment + One-Shot Cooldown Pierce + Anti-Rewind L0 ===
  // Re-enter Candidate on F8 via improv_seed
  st = applySyncResult(
    st,
    {
      consumed_spark_ids: [],
      intensity: "friction",
      fact_line: "玩家主动向沈知微追问旧年灯会丢失的那枚青铜徽记。",
      fact_involved: ["沈知微", "青铜徽记"],
      improv_seed: "沈知微听见青铜徽记时指节微微一紧",
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_2_3"],
    },
    8,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.equal(st.macro.funnel?.mode, "candidate");
  assert.equal(st.micro.pendingConvergePierce, false);

  // F10: Continued substantive investment on same entity/topic -> Promotes to Converged!
  st.micro.turnsSinceBrain = 2; // Strictly inside 5-turn cooldown!
  st = applySyncResult(
    st,
    {
      consumed_spark_ids: ["SP_2_3"],
      intensity: "friction",
      fact_line: "玩家当场取出仿制拓片与沈知微对质青铜徽记的来历。",
      fact_involved: ["沈知微", "青铜徽记"],
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_2_2"],
    },
    10,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.equal(st.macro.funnel?.mode, "converged", "2-turn sustained investment promotes Candidate -> Converged");
  assert.ok(st.macro.funnel?.converged?.landedL0Summary.includes("F8"));
  assert.ok(st.macro.funnel?.converged?.landedL0Summary.includes("F10"));
  assert.equal(st.micro.pendingConvergePierce, true, "First convergence grants one-shot cooldown pierce");
  const wakePierce = evaluateBrainWakeup(st, apiCfg, 10, false);
  assert.equal(wakePierce.shouldWake, true, "First convergence pierces Brain cooldown ONCE");
  assert.ok(wakePierce.reason.includes("自然收束"));

  // === 3) Brain Parses [L1]/[L2]/[L3] + ｜前置：L1 + [退路] + [伏笔回收] and Strips All Backend Tags from @D0 ===
  st.macro.plantedTraces = [
    {
      id: "TR_2_1",
      focus: "青铜徽记",
      motif: "灯笼穗上刻着残缺纹样",
      echo: "茶楼檐下红灯笼铜环上闪过半道残缺云雷纹。",
      floor: 2,
      swipeId: 0,
      status: "planted",
    },
  ];
  const parsedConverged = parseBrainProseOutput(
    [
      "===【导演便签】===",
      "卷名：烟雨盐案",
      "潮汐：涨潮发酵",
      "当前主调：青铜徽记的旧账顺着沈知微的克制回应逐步摊开。",
      "===【后台底牌与后手】===",
      "[沿用]",
      "- [伏笔回收] TR_2_1｜红灯笼铜环的云雷纹与玩家拓片严丝合缝，确认旧年物主正是沈家旧部",
      "===【当期台前风向与引子】===",
      "场域气压：茶楼里雨声渐密，旧事话头正顺势往下走深一层。",
      "关系与分寸：沈知微仍守着客气称谓，但不再刻意避开关于旧年灯会的追问。",
      "1. [L1] 沈知微抬手把拓片按在桌角，点出背面少了一道工部暗记｜适用时机：追问拓片真伪时｜角色当下态度：克制坦诚，只放半步实话",
      "2. [L2] 门外雨棚下传来熟悉鞋步声，昔日铸徽匠人的学徒来送热炭｜前置：L1｜适用时机：确认暗记缺失后｜角色当下态度：沈知微神色微敛，示意由玩家决定是否开口",
      "3. [退路] 楼下小二端来刚出笼的蟹粉汤包，提醒雨势渐小可随时移步街市｜适用时机：玩家想暂缓旧事换气时｜角色当下态度：沈知微顺势递过茶盏不追逼",
    ].join("\n")
  );
  assert.ok(parsedConverged, "parseBrainProseOutput must parse V5.3.2 converged box");
  assert.equal(parsedConverged!.sparks?.length, 3);
  assert.equal(parsedConverged!.sparks?.[0].funnel_layer, "L1");
  assert.equal(parsedConverged!.sparks?.[1].funnel_layer, "L2");
  assert.deepEqual(parsedConverged!.sparks?.[1].requires_spark_ids, ["L1"]);
  assert.equal(parsedConverged!.sparks?.[2].is_safe_exit, true);
  assert.equal(parsedConverged!.trace_payoffs?.length, 1);
  // Zero backend markers leak into onstage_spark
  assert.ok(!parsedConverged!.sparks![0].onstage_spark.includes("[L1]"));
  assert.ok(!parsedConverged!.sparks![1].onstage_spark.includes("[L2]"));
  assert.ok(!parsedConverged!.sparks![1].onstage_spark.includes("前置"));
  assert.ok(!parsedConverged!.sparks![2].onstage_spark.includes("[退路]"));

  const mergedConv = mergeBrainPayload(st, parsedConverged!, 10, false);
  assert.equal(mergedConv.accepted, true);
  st = mergedConv.state;
  assert.equal(st.micro.pendingConvergePierce, false, "Brain merge clears one-shot pierce flag");
  assert.equal(st.macro.funnel?.converged?.pierceConsumed, true);
  assert.equal(st.macro.plantedTraces?.[0].status, "paid_off", "Foreshadowing payoff marks plantedTrace as paid_off");
  assert.equal(st.macro.plantedTraces?.[0].payoffFloor, 10);
  assert.ok(st.macro.plantedTraces?.[0].payoffNote?.includes("云雷纹"));

  // Prerequisite gating: L2 MUST be blocked from Sync eligible sparks & @D0 auto-pick until L1 is consumed!
  const l1Spark = st.macro.sparks.find((s) => s.funnelLayer === "L1")!;
  const l2Spark = st.macro.sparks.find((s) => s.funnelLayer === "L2")!;
  const exitSpark = st.macro.sparks.find((s) => s.isSafeExit)!;
  assert.deepEqual(l2Spark.requiresSparkIds, [l1Spark.id], "Index/layer prerequisite resolves to minted L1 ID");
  assert.equal(isSparkPrerequisiteMet(l1Spark, st.macro.sparks), true);
  assert.equal(isSparkPrerequisiteMet(l2Spark, st.macro.sparks), false, "L2 blocked while L1 unconsumed");
  assert.equal(isSparkPrerequisiteMet(exitSpark, st.macro.sparks), true, "Safe exit is never blocked");
  assert.equal(
    filterEligibleSparksByPrerequisites(st.macro.sparks).some((s) => s.id === l2Spark.id),
    false
  );

  // Even if Sync hallucinates picking L2 early, applySyncResult & firewall MUST block it!
  const blockedPickState = applySyncResult(
    st,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "茶楼内静听雨声。",
      next_stage_mode: "play_picks",
      d0_pick_ids: [l2Spark.id],
    },
    12,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.ok(
    !(blockedPickState.micro.nextD0PickIds || []).includes(l2Spark.id),
    "applySyncResult blocks unmet-prerequisite L2 from being staged"
  );
  const d0BeforeUnlock = compileAdvisoryCompass(blockedPickState, { d0PressureMode: "auto" });
  assert.ok(!d0BeforeUnlock.selectedSparkIds.includes(l2Spark.id));
  assert.ok(!d0BeforeUnlock.d0Text.includes("[L1]") && !d0BeforeUnlock.d0Text.includes("[L2]") && !d0BeforeUnlock.d0Text.includes("[退路]"));

  // Consume L1 -> L2 unlocks for NEXT turn's Sync review (P2 unified prerequisite review gate:
  // Sync never saw L2 on F12, so even a same-turn d0_pick_ids=[L2] is held until F13 review).
  st = applySyncResult(
    st,
    {
      consumed_spark_ids: [l1Spark.id],
      intensity: "friction",
      fact_line: "沈知微点出拓片背面缺失工部暗记。",
      fact_involved: ["沈知微", "青铜徽记"],
      next_stage_mode: "play_picks",
      d0_pick_ids: [l2Spark.id],
    },
    12,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.ok(
    !(st.micro.nextD0PickIds || []).includes(l2Spark.id) &&
      (st.micro.unreviewedUnlockedSparkIds || []).includes(l2Spark.id),
    "Same-turn newly unlocked L2 stays unreviewed until Sync actually sees it on the next turn"
  );

  // Next turn (F13): Sync now sees unlocked L2 and explicitly picks it -> staged cleanly for @D0!
  st = applySyncResult(
    st,
    {
      consumed_spark_ids: [],
      intensity: "friction",
      fact_line: "沈知微顺着暗记线索继续展开查问。",
      fact_involved: ["沈知微", "青铜徽记"],
      next_stage_mode: "play_picks",
      d0_pick_ids: [l2Spark.id],
    },
    13,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.ok(
    (st.micro.nextD0PickIds || []).includes(l2Spark.id),
    "After Sync reviews unlocked L2 on the next turn, L2 stages cleanly for @D0"
  );
  const d0Unlocked = compileAdvisoryCompass(st, { d0PressureMode: "auto" });
  assert.ok(d0Unlocked.selectedSparkIds.includes(l2Spark.id));
  assert.ok(!d0Unlocked.d0Text.includes("[L2]") && !d0Unlocked.d0Text.includes("前置"));

  // === 4) Tail Recency Conditional Operator Slot (Max 2 Lenses, Strictly After Volatile Layer, Preserves KV Prefix) ===
  const ctxMock: Parameters<typeof buildBrainTickPrompt>[0] = {
    chatId: "v532_funnel_chat",
    charName: "沈知微",
    charHash: "h532",
    userName: "玩家",
    chatBindingKey: "v532_funnel_chat::1",
    totalFloors: 13,
    lastFloor: 12,
    lastIsUser: false,
    latestUserText: "继续看拓片",
    hasExplicitDirectorNote: false,
    isBypassMode: false,
    charCardBio: "沈知微，表面清雅茶客，暗查盐案。",
    staticWorldbookLore: "蓝灯静态设定：江南漕运规矩。",
    dynamicWorldbookLore: "绿灯动态设定：码头夜巡。",
    activeWorldbookLore: "",
    activeWorldbookKeys: [],
    mvuSnapshot: "",
    historicalSummaries: [],
    recentTurns: [
      { floor: 11, role: "user", summary: "", proseExcerpt: "我仔细对照拓片背面。", rawLength: 12, swipeId: 0 },
      { floor: 12, role: "assistant", summary: "", proseExcerpt: "沈知微指尖点向拓片缺口。", rawLength: 14, swipeId: 0 },
    ],
    latestAssistantTurn: {
      floor: 12,
      role: "assistant",
      summary: "",
      proseExcerpt: "沈知微指尖点向拓片缺口。",
      rawLength: 14,
      swipeId: 0,
    },
    assistantTurnCount: 6,
    isBlankOrMinimalCard: false,
  };
  const ops = selectTailConditionalOperators(st, 12);
  assert.ok(ops.length >= 1 && ops.length <= 2, "Tail conditional operator slot mounts at most 2 lenses");
  assert.equal(ops[0].id, "A09_CONVERGE_DEPTH", "Converged mode prioritizes A09 depth & anti-rewind lens");

  const tickPrompt = buildBrainTickPrompt(ctxMock, st, "常规刷新");
  const recentIdx = tickPrompt.userPrompt.indexOf("【近轮真实正文");
  const lensIdx = tickPrompt.userPrompt.indexOf("<conditional_director_lenses>");
  assert.ok(recentIdx >= 0 && lensIdx > recentIdx, "Conditional operator lenses MUST mount in Segment-5 tail after recent prose to protect KV prefix cache");

  // === 5) Soft Exit via Safe-Exit Spark AND Anti-Sunk-Cost Painless Abortion After 2 Cold Boxes ===
  // 5a) Soft exit via safe-exit spark returns cleanly to Spread without urgent replan
  const softExitState = applySyncResult(
    st,
    {
      consumed_spark_ids: [exitSpark.id],
      intensity: "calm",
      fact_line: "玩家点点头收起拓片，顺手尝了蟹粉汤包起身去街市转转。",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    14,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.equal(softExitState.macro.funnel?.mode, "spread", "Consuming [退路] spark smoothly pivots Converged -> Spread");
  assert.equal(softExitState.macro.funnel?.recentClosedFocuses?.at(-1)?.outcome, "pivoted");

  // 5b) Routine Sync prompt in Spread mode adds ZERO new routine JSON fields
  const syncSpreadPrompt = buildSyncPrompt(ctxMock, softExitState, { d0PressureMode: "auto" });
  assert.ok(!syncSpreadPrompt.userPrompt.includes("【当前聚焦焦点】"), "Spread mode adds zero converged note to Sync");
  assert.ok(!syncSpreadPrompt.systemPrompt.includes("funnel_signal"), "Zero new routine Sync JSON fields");

  // 5c) Painless Abortion Valve after 2 consecutive unengaged Brain boxes in Converged
  let coldConvState = JSON.parse(JSON.stringify(st)) as typeof st;
  coldConvState.macro.funnel!.converged!.engagedInCurrentBox = false;
  coldConvState.macro.funnel!.converged!.unengagedBoxes = 0;
  coldConvState = mergeBrainPayload(coldConvState, { backstage_vault: "", vault_op: "keep", sparks: [{ onstage_spark: "切口A", trigger_hint: "时机" }] }, 16, false).state;
  assert.equal(coldConvState.macro.funnel?.mode, "converged");
  assert.equal(coldConvState.macro.funnel?.converged?.unengagedBoxes, 1);
  // 2nd consecutive cold box -> automatic painless abortion back to Spread!
  coldConvState = mergeBrainPayload(coldConvState, { backstage_vault: "", vault_op: "keep", sparks: [{ onstage_spark: "切口B", trigger_hint: "时机" }] }, 22, false).state;
  assert.equal(coldConvState.macro.funnel?.mode, "spread", "2 consecutive unengaged boxes auto-abort Converged cleanly to Spread");
  assert.equal(coldConvState.macro.funnel?.recentClosedFocuses?.at(-1)?.outcome, "aborted");

  // === 6) Lossless V5.3.1 -> V5.3.2 Migration & All Three Standalone Bundles Intact ===
  const legacy531 = createDefaultState("v531_to_v532::1");
  legacy531.schemaRevision = V531_SCHEMA_REVISION;
  delete legacy531.macro.funnel;
  delete legacy531.micro.pendingConvergePierce;
  const mig532 = migrateV532StateFields(legacy531);
  assert.equal(mig532.migrated, true);
  assert.equal(mig532.state.version, "5.0");
  assert.equal(mig532.state.schemaRevision, V532_SCHEMA_REVISION);
  assert.equal(mig532.state.macro.funnel?.mode, "spread");
  assert.equal(migrateV532StateFields(mig532.state).migrated, false, "V5.3.2 migration is idempotent");

  const p533 = path.resolve(process.cwd(), "NDE-V5.3.3.json");
  assert.ok(fs.existsSync(p533), "NDE-V5.3.3.json must exist intact");
  const parsed533 = JSON.parse(fs.readFileSync(p533, "utf8"));
  assert.ok(String(parsed533.content).startsWith("/* NDE V5.3.3"), "NDE-V5.3.3.json header must match 5.3.3");
  for (const legacyVer of ["5.3.0", "5.3.1", "5.3.2"] as const) {
    const lp = path.resolve(process.cwd(), `NDE-V${legacyVer}.json`);
    if (fs.existsSync(lp)) {
      const parsed = JSON.parse(fs.readFileSync(lp, "utf8"));
      assert.ok(String(parsed.content).startsWith(`/* NDE V${legacyVer}`), `NDE-V${legacyVer}.json header must match ${legacyVer}`);
    }
  }
});

test("105. V5.3.2 Hardening: Funnel P1/P2 fixes, API Error Placeholder Guard, Outside-Prose Tag Hygiene & Read Preview", async () => {
  // === P1-1: Same NPC topic switch must NOT falsely converge or pierce cooldown ===
  let npcState = createDefaultState("v532_p1_npc::1");
  npcState.macro.initialized = true;
  npcState.macro.lastBrainFloor = 6;
  npcState = applySyncResult(
    npcState,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "沈知微递来一枚带裂纹的青铜徽记并低声说起旧码头盐案。",
      fact_involved: ["沈知微"],
      improv_seed: "沈知微展示青铜徽记背后的缺口",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    8,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.equal(npcState.macro.funnel?.mode, "candidate", "First turn enters Candidate");

  // Next turn talks to the SAME NPC ("沈知微") about a completely different topic (naming a cat)
  npcState = applySyncResult(
    npcState,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "沈知微抱着刚捡来的橘猫，和主角商量给家里的猫取名字。",
      fact_involved: ["沈知微"],
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    10,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.notEqual(
    npcState.macro.funnel?.mode,
    "converged",
    "Shared NPC name alone MUST NOT falsely promote Candidate -> Converged"
  );
  assert.ok(
    !npcState.micro.pendingConvergePierce,
    "Same-NPC topic switch MUST NOT trigger converge cooldown pierce"
  );

  // Genuine topic continuation with same NPC DOES converge
  let genState = createDefaultState("v532_p1_gen::1");
  genState.macro.initialized = true;
  genState.macro.lastBrainFloor = 6;
  genState = applySyncResult(
    genState,
    {
      consumed_spark_ids: [],
      intensity: "calm",
      fact_line: "沈知微递来一枚青铜徽记，背面刻着旧码头编号。",
      fact_involved: ["沈知微"],
      improv_seed: "查验青铜徽记的编号来历",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    8,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  genState = applySyncResult(
    genState,
    {
      consumed_spark_ids: [],
      intensity: "friction",
      fact_line: "主角拿放大镜比对青铜徽记的编号，与旧码头账册完全吻合。",
      fact_involved: ["沈知微"],
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
    },
    10,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.equal(
    genState.macro.funnel?.mode,
    "converged",
    "Genuine non-entity topic continuation MUST converge"
  );
  assert.equal(genState.micro.pendingConvergePierce, true);

  // === P1-2: Safe-exit from Converged expires old focus L1/L2/L3 sparks & clears nextD0PickIds ===
  let exitState = mergeBrainPayload(
    genState,
    {
      backstage_vault: "后台记录",
      vault_op: "keep",
      sparks: [
        {
          onstage_spark: "顺着青铜徽记追查旧码头暗库",
          trigger_hint: "继续盘问",
          funnel_layer: "L1",
          focus_tag: "青铜徽记",
        },
        {
          onstage_spark: "翻出青铜徽记对应的第二份盐引存根",
          trigger_hint: "L1之后",
          funnel_layer: "L2",
          focus_tag: "青铜徽记",
          requires_spark_ids: ["L1"],
        },
        {
          onstage_spark: "收起拓片去巷口买一笼热腾腾的蟹粉汤包",
          trigger_hint: "随时转场",
          is_safe_exit: true,
        },
      ],
    },
    10,
    false
  ).state;
  const l1Sp = exitState.macro.sparks.find((s) => s.funnelLayer === "L1")!;
  const l2Sp = exitState.macro.sparks.find((s) => s.funnelLayer === "L2")!;
  const safeSp = exitState.macro.sparks.find((s) => s.isSafeExit)!;
  assert.ok(l1Sp && l2Sp && safeSp, "L1, L2, and safe-exit sparks must be minted");
  exitState.micro.recentFacts = [{ floor: 8, fact: "沈知微出示青铜徽记" }];
  exitState.macro.plantedTraces = [
    {
      id: "TR_1",
      floor: 8,
      focus: "青铜徽记",
      motif: "旧码头编号",
      echo: "背面暗刻旧码头编号",
      swipeId: 0,
      status: "planted",
    },
  ];

  // Player takes safe exit even if Sync erroneously pre-picked L1/L2 for next round
  exitState = applySyncResult(
    exitState,
    {
      consumed_spark_ids: [safeSp.id],
      intensity: "calm",
      fact_line: "主角收起拓片走出茶楼，顺路买了两笼蟹粉汤包换换心情。",
      next_stage_mode: "play_picks",
      d0_pick_ids: [l1Sp.id, l2Sp.id],
    },
    12,
    0,
    5,
    { d0PressureMode: "auto" }
  ).state;
  assert.equal(exitState.macro.funnel?.mode, "spread");
  assert.equal(
    exitState.macro.sparks.find((s) => s.id === l1Sp.id)?.status,
    "expired",
    "Old focus L1 spark MUST expire on safe exit"
  );
  assert.equal(
    exitState.macro.sparks.find((s) => s.id === l2Sp.id)?.status,
    "expired",
    "Old focus L2 spark MUST expire on safe exit"
  );
  assert.deepEqual(
    exitState.micro.nextD0PickIds,
    [],
    "Exited focus sparks MUST be stripped from nextD0PickIds"
  );
  assert.equal(
    exitState.micro.nextD0Action,
    "keep_blank",
    "When all nextD0PickIds were expired focus sparks, nextD0Action falls back to keep_blank"
  );
  assert.equal(exitState.micro.recentFacts.length, 2, "recentFacts preserved intact");
  assert.equal(exitState.macro.plantedTraces?.length, 1, "plantedTraces preserved intact");

  // === P1-3: Brain repeating `- [聚焦状态] 收束｜原焦点` MUST NOT bypass 2-box auto-abortion valve ===
  let funnel = genState.macro.funnel!;
  // First box after pierce: consumes pierce, starts tracking box 0
  funnel = reconcileFunnelOnBrainMerge(
    funnel,
    { action: "converge", focus: funnel.converged!.focus },
    12,
    false
  );
  assert.equal(funnel.mode, "converged");
  assert.equal(funnel.converged?.unengagedBoxes, 0);
  // Box 1 with zero player engagement, Brain repeats converge on same focus
  funnel = reconcileFunnelOnBrainMerge(
    funnel,
    { action: "converge", focus: funnel.converged!.focus },
    18,
    false
  );
  assert.equal(funnel.mode, "converged");
  assert.equal(
    funnel.converged?.unengagedBoxes,
    1,
    "Repeated converge directive on same focus MUST still increment unengagedBoxes"
  );
  // Box 2 with zero player engagement, Brain repeats converge again -> auto-abort to spread!
  funnel = reconcileFunnelOnBrainMerge(
    funnel,
    { action: "converge", focus: funnel.converged!.focus },
    24,
    false
  );
  assert.equal(
    funnel.mode,
    "spread",
    "2 consecutive unengaged boxes MUST auto-abort even if Brain repeats converge directive"
  );
  assert.equal(funnel.recentClosedFocuses?.at(-1)?.outcome, "aborted");

  // === P2-1: Ambiguous fuzzy trace payoff skips multi-match; unique ID/exact/fuzzy pays off exactly 1 ===
  const traces = [
    { id: "TR_1", floor: 4, swipeId: 0, focus: "沈家暗记", motif: "门楣刻痕", echo: "门楣刻痕", status: "planted" as const },
    { id: "TR_2", floor: 6, swipeId: 0, focus: "沈家旧宅", motif: "枯井铁盒", echo: "枯井铁盒", status: "planted" as const },
  ];
  const ambigOut = applyTracePayoffs(
    traces,
    [{ focus: "沈家", note: "模糊提及沈家" }],
    16
  );
  assert.equal(
    ambigOut.filter((t) => t.status === "paid_off").length,
    0,
    "Ambiguous fuzzy payoff matching >1 active trace MUST pay off zero traces"
  );
  const exactOut = applyTracePayoffs(
    traces,
    [{ focus: "沈家旧宅", note: "推开枯井石板验明铁盒" }],
    16
  );
  assert.equal(exactOut[0].status, "planted");
  assert.equal(exactOut[1].status, "paid_off");
  const idOut = applyTracePayoffs(
    traces,
    [{ id: "TR_1", focus: "沈家", note: "对照门楣刻痕" }],
    18
  );
  assert.equal(idOut[0].status, "paid_off");
  assert.equal(idOut[1].status, "planted");

  // === Pure API Error Placeholder Guard (unit + orchestrator MESSAGE_RECEIVED / runMicroSync) ===
  assert.equal(isPureApiErrorPlaceholder("503 Service Unavailable"), true);
  assert.equal(
    isPureApiErrorPlaceholder('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"quota"}}'),
    true
  );
  assert.equal(isPureApiErrorPlaceholder(""), true);
  assert.equal(
    isPureApiErrorPlaceholder("API Error: Request failed with status code 502 Bad Gateway"),
    true
  );
  assert.equal(
    isPureApiErrorPlaceholder(
      "她盯着屏幕上的报错弹窗皱起眉：「怎么又弹了个 503，服务器是不是被人拔网线了？」她伸手敲了敲机箱侧面。"
    ),
    false,
    "Normal RP prose mentioning 503/报错 MUST NOT be flagged as API error placeholder"
  );

  // Orchestrator guard: MESSAGE_RECEIVED with pure 503 error must NOT run Sync or advance lastSyncedFloor
  let llmCalls = 0;
  const mockChat: Array<{ mes: string; is_user?: boolean; is_system?: boolean; swipe_id?: number }> = [
    { mes: "序章：雨夜茶馆灯火微弱，掌柜低头擦拭青瓷茶盏。", is_user: false, swipe_id: 0 },
    { mes: "我推门走进茶馆，抖落肩上的雨水。", is_user: true, swipe_id: 0 },
    { mes: "503 Service Unavailable", is_user: false, swipe_id: 0 },
  ];
  const evMap = new Map<string, Array<(...args: unknown[]) => void>>();
  const chatMeta: Record<string, unknown> = {};
  const orch = new NdeV5Orchestrator({
    topWindow: {} as Window,
    postReceivePollIntervalMs: 15,
    getSTContext: () => ({
      chatId: "api_err_guard_chat",
      name1: "玩家",
      name2: "掌柜",
      characterId: 0,
      characters: [{ name: "掌柜", avatar: "shopkeeper.png", description: "老茶馆掌柜" }],
      chat: mockChat,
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
  const beforeSynced = orch.state.micro.lastSyncedFloor;
  for (const fn of evMap.get("message_received") || []) {
    fn();
  }
  await new Promise((r) => setTimeout(r, 40));
  await orch.runMicroSync(false);
  await orch.runBrain("brain_tick", false, "auto_check");
  assert.equal(llmCalls, 0, "Pure API error placeholder MUST NOT trigger Sync/Brain LLM calls");
  assert.equal(
    orch.state.micro.lastSyncedFloor,
    beforeSynced,
    "Pure API error placeholder MUST NOT advance lastSyncedFloor"
  );
  orch.destroy();

  // === Tag Hygiene Accuracy: <selection> outside <game> vs bare <selection> ===
  const msgWithGame = [
    {
      mes: "<game>\n她把茶放到了桌面上，转身轻轻推开了那扇窗。\n</game>\n\n<selection>\n走进屋内拿起手枪。\n</selection>",
      is_user: false,
    },
  ];
  const tagsWithGame = detectChatXmlTags(msgWithGame);
  const selOutside = tagsWithGame.find((t) => t.tag === "selection");
  assert.ok(selOutside, "<selection> detected");
  assert.equal(
    selOutside!.isBuiltinStripped,
    true,
    "<selection> outside matched <game> MUST be marked as auto-stripped"
  );
  assert.equal(selOutside!.autoStrippedReason, "outside_prose_tag");

  const msgWithoutGame = [
    {
      mes: "她把茶放到了桌面上，转身轻轻推开了那扇窗。\n\n<selection>\n走进屋内拿起手枪。\n</selection>",
      is_user: false,
    },
  ];
  const tagsWithoutGame = detectChatXmlTags(msgWithoutGame);
  const selBare = tagsWithoutGame.find((t) => t.tag === "selection");
  assert.ok(selBare, "bare <selection> detected");
  assert.equal(
    selBare!.isBuiltinStripped,
    false,
    "bare <selection> without <game> MUST remain unstripped warning"
  );

  // === buildReadContentPreview: reflects exact read text & live customStripTags ===
  const previewBefore = buildReadContentPreview(msgWithoutGame, { customStripTags: [] });
  assert.equal(previewBefore.length, 1);
  assert.ok(
    previewBefore[0].readText.includes("走进屋内拿起手枪"),
    "Without customStripTags, bare <selection> appears in read preview"
  );
  const previewAfter = buildReadContentPreview(msgWithoutGame, { customStripTags: ["selection"] });
  assert.ok(
    !previewAfter[0].readText.includes("走进屋内拿起手枪"),
    "Adding selection to customStripTags immediately removes it from read preview"
  );
  assert.ok(
    previewAfter[0].filteredLabels.some((l) => l.includes("selection")),
    "Filtered labels show custom stripped <selection>"
  );
  const previewWithGame = buildReadContentPreview(msgWithGame, { customStripTags: [] });
  assert.ok(
    !previewWithGame[0].readText.includes("走进屋内拿起手枪"),
    "<game> container excludes outside <selection> in read preview"
  );
  assert.ok(
    previewWithGame[0].filteredLabels.some((l) => l.includes("<game>")),
    "Filtered labels indicate <game> prose extraction"
  );

  // === Micro-fixes: <brainchain> typo regex & 1-char trailing punctuation boundary ===
  const brainchainOnly = extractGameProse("<brainchain>内部推演草稿：先铺垫雨夜氛围</brainchain>。");
  assert.ok(
    !brainchainOnly.includes("内部推演草稿"),
    "<brainchain> CoT shell with 1 trailing punctuation char MUST NOT leak into prose"
  );
  assert.ok(
    brainchainOnly.includes("本轮正文未产出"),
    "Strict CoT shell + 1 trailing punctuation char triggers empty-prose placeholder"
  );
});

test("V5.4 Phase 1 Brain Creative Upgrade: dual-direction workflow, 5-layer separation, situational interrogative lenses, and KV prefix integrity", () => {
  const baseCtx = harvestContext({
    chatId: "v54_creative_chat",
    charName: "苏明徽",
    userName: "玩家",
    charDescription: "苏明徽是港务测绘局的年轻工程师，表面严谨爱较真，私下保留着半张老码头潮汐图。",
    worldbookEntries: [
      {
        name: "东港潮汐测绘规程",
        constant: true,
        enabled: true,
        content: "东港潮汐测绘规程与三家航运公会的水道配额旧约。",
      },
    ],
    chat: [
      { is_user: false, mes: "海风把测绘图纸吹得哗啦作响，苏明徽按住纸角抬头看了你一眼。" },
      { is_user: true, mes: "我递过去一把铜尺帮她压住图纸，问她今天测哪个泊位。" },
      { is_user: false, mes: "她把铜尺挪了半寸压在三号闸口那一行，嘴上说着例行复核，目光却停在旧水痕标记上。" },
    ],
  });

  // 1) All 4 Brain prompt modes (Init / Init+Rejected / Tick / Tick+Rejected) reflect V5.4 workflow without obsolete card-factory rules
  const stBase = createDefaultState("v54_creative_chat");
  const stTick = createDefaultState("v54_creative_chat");
  stTick.micro.tensionHistory = [{ floor: 2, level: "calm", mood: "neutral" }];
  const stRejected = createDefaultState("v54_creative_chat");
  stRejected.macro.pendingRejectedReplan = true;
  stRejected.macro.rejectedDrafts = [
    { floor: 2, summary: "例行巡检复核", reason: "上版太像例行公事，节奏略平。", timestamp: 1700000000000 },
  ];

  const initP = buildBrainInitPrompt(baseCtx, stBase);
  const initRejP = buildBrainInitPrompt(baseCtx, stRejected);
  const tickP = buildBrainTickPrompt(baseCtx, stTick);
  const tickRejP = buildBrainTickPrompt(baseCtx, stRejected);

  for (const [label, prompt] of [
    ["init", initP],
    ["init+rejected", initRejP],
    ["tick", tickP],
    ["tick+rejected", tickRejP],
  ] as const) {
    assert.ok(
      prompt.systemPrompt.includes("你是这部交互故事的幕后总编剧与桥段策展人"),
      `${label}: must establish creative showrunner & curator role`
    );
    assert.ok(
      prompt.systemPrompt.includes("双向互校与创意继承"),
      `${label}: must include dual-direction ideation & creative inheritance`
    );
    assert.ok(
      prompt.systemPrompt.includes("平静、日常与留白本身具有独立叙事价值"),
      `${label}: must preserve quiet-restraint judgment`
    );
    assert.ok(
      prompt.systemPrompt.includes("严守五层边界（不增额外标签）"),
      `${label}: must state 5-layer separation`
    );
    assert.ok(
      prompt.systemPrompt.includes("跨题材自洽与留白价值"),
      `${label}: must keep cross-genre neutrality`
    );
    assert.ok(
      prompt.systemPrompt.includes("主动编排不等于必须凭空原创"),
      `${label}: must cover open co-creation appreciation/inheritance`
    );
    assert.ok(
      prompt.systemPrompt.includes("清醒承认构思复杂度或逻辑自洽不等于玩家趣味"),
      `${label}: must cover editorial humility`
    );
    assert.ok(
      prompt.systemPrompt.includes("绝不因旧布局复杂或投入较多而执着维护旧案"),
      `${label}: must cover adaptive yielding to better player/prose sparks`
    );
    assert.ok(
      prompt.systemPrompt.includes("无钉板或圆桌时全权自主策划，共创是自由而非玩家作业"),
      `${label}: must preserve zero mandatory authoring labor for ordinary players`
    );
    // Obsolete card-factory rules must be completely gone
    assert.ok(!prompt.systemPrompt.includes("4~6 枚引子提纲"), `${label}: old Step 3 card draft quota must be removed`);
    assert.ok(!prompt.systemPrompt.includes("15~25 字关键词"), `${label}: old 15~25 char draft instruction must be removed`);
    assert.ok(!prompt.systemPrompt.includes("前 3~4 枚"), `${label}: old rigid per-atmosphere card count quota must be removed`);
    assert.ok(!prompt.systemPrompt.includes("仅末枚留"), `${label}: old rigid last-slot quota must be removed`);
    assert.ok(!prompt.systemPrompt.includes("只做大纲不写长文"), `${label}: old Step 3 anti-creative wording must be removed`);
  }

  // Init-specific proactive opening & player-history boundary; Tick-specific continuation
  assert.ok(initP.systemPrompt.includes("本次任务【开卷建盘与首幕点火】"));
  assert.ok(initP.systemPrompt.includes("新档不必等几十轮才出彩"));
  assert.ok(initP.systemPrompt.includes("绝不替玩家编造未经正文/设定确认的过往、关系或感受"));
  assert.ok(!tickP.systemPrompt.includes("本次任务【开卷建盘与首幕点火】"));

  // 2) Segment-5 volatile tail placement for <conditional_director_lenses> (both Init & Tick, strictly after recentProse)
  for (const [label, prompt] of [
    ["init", initP],
    ["init+rejected", initRejP],
    ["tick", tickP],
    ["tick+rejected", tickRejP],
  ] as const) {
    const proseIdx = prompt.userPrompt.indexOf("【近轮真实正文");
    const lensIdx = prompt.userPrompt.indexOf("<conditional_director_lenses>");
    assert.ok(proseIdx >= 0, `${label}: userPrompt must include recentProse`);
    assert.ok(lensIdx > proseIdx, `${label}: <conditional_director_lenses> must sit strictly after recentProse in Segment 5`);
  }

  // 3) Situational lens selection matrix (capped <= 2, interrogative, tailored to situation)
  const opsInit = selectTailConditionalOperators(stBase, 2, { isInit: true, hasWorldbook: true });
  assert.ok(opsInit.length >= 1 && opsInit.length <= 2);
  assert.equal(opsInit[0].id, "C01_OPENING_SPARK");

  const opsRej = selectTailConditionalOperators(stRejected, 4, { isInit: false, isRejected: true });
  assert.ok(opsRej.length >= 1 && opsRej.length <= 2);
  assert.equal(opsRej[0].id, "C02_REJECTED_BREAKOUT");

  const stConverged = createDefaultState("v54_converged");
  stConverged.macro.funnel = {
    mode: "converged",
    candidate: null,
    converged: {
      focus: "三号闸口旧潮位差",
      entities: ["苏明徽"],
      enteredFloor: 6,
      lastActiveFloor: 10,
      landedL0Summary: "已核对三号闸口旧水痕",
      landedL0Floors: [6, 8],
      unengagedBoxes: 0,
      engagedInCurrentBox: true,
      pierceConsumed: false,
    },
    directed: null,
    recentClosedFocuses: [],
  };
  const opsConv = selectTailConditionalOperators(stConverged, 10, { isInit: false });
  assert.ok(opsConv.length <= 2);
  assert.ok(opsConv.some((o) => o.id === "A09_CONVERGE_DEPTH"));

  const stPivot = createDefaultState("v54_pivot");
  stPivot.micro.improvSeeds = [{ floor: 8, detail: "玩家顺手提起旧档案室失火案" }];
  const opsPivot = selectTailConditionalOperators(stPivot, 8, { isInit: false, hasImprovSeeds: true });
  assert.ok(opsPivot.length <= 2);
  assert.ok(opsPivot.some((o) => o.id === "C05_PIVOT_REFRAME"));

  const stMultiParty = createDefaultState("v54_multiparty");
  stMultiParty.macro.clocks = [
    {
      id: "CLK_QUOTA",
      title: "航道配额复审",
      clockKind: "event_pressure",
      progress: 2,
      maxSteps: 4,
      onstage_sign: "航道复审通告贴上测绘局公告栏",
      status: "ticking",
      trigger_hint: "三家公会递交异议",
      secret_consequence: "临时冻结配额",
    },
  ];
  stMultiParty.macro.hardLedgers = [
    {
      id: "HL_QUOTA",
      title: "东港航道配额博弈",
      parties: ["测绘局", "东港船运会长"],
      coreInterests: ["各自锁住三号闸口通行权"],
      redLines: ["绝不让渡旧测绘原始底稿"],
      chipsAndLeverage: ["旧潮位差记录与复审签字权"],
      exchangeTerms: ["允许联合复测换取暂缓冻结"],
      invalidationTriggers: ["配额复审尘埃落定"],
      onstageBoundary: "当面只谈公文流程与复测标准",
      onstageMuted: false,
      status: "active",
      createdFloor: 4,
      lastUpdatedFloor: 6,
      staleBoxes: 0,
    },
  ];
  const opsMulti = selectTailConditionalOperators(stMultiParty, 8, { isInit: false, hasWorldbook: true });
  assert.ok(opsMulti.length <= 2);
  assert.ok(opsMulti.some((o) => o.id === "C04_MULTIPARTY_STAKES"));

  const stDaily = createDefaultState("v54_daily");
  stDaily.micro.tensionHistory = [{ floor: 6, level: "calm", mood: "neutral" }];
  const opsDaily = selectTailConditionalOperators(stDaily, 6, { isInit: false });
  assert.ok(opsDaily.length <= 2);
  assert.ok(opsDaily.some((o) => o.id === "C03_DAILY_TEXTURE"));

  // 4) No hardcoded illustrative example strings leak into production prompt
  const combinedAll = `${initP.systemPrompt}\n${initP.userPrompt}\n${tickP.systemPrompt}\n${tickP.userPrompt}`;
  assert.ok(!combinedAll.includes("盲辨"), "Illustrative brief example must NEVER be hardcoded in production prompt");
  assert.ok(!combinedAll.includes("药铺"), "Illustrative brief example must NEVER be hardcoded in production prompt");
});

test("V5.4 Phase 1 Fixes & Phase 2 Character Believability: lens false-positive guards, A03 payoff unification, zero quotas, intentional empty-box cooldown, and character autonomy cross-check", () => {
  const ctx = harvestContext({
    chatId: "v54_p2_checks",
    charName: "林知秋",
    userName: "许言",
    charDescription: "南街拐角绿植铺店主，温和带点冷幽默。",
    worldbookEntries: [
      {
        name: "南街老社区",
        constant: true,
        enabled: true,
        content: "安静的旧居民街区，拐角连着面包房与绿植铺。",
      },
    ],
    chat: [
      { is_user: false, mes: "阳光斜落进绿植铺玻璃门，林知秋擦了擦指尖的湿泥。" },
      { is_user: true, mes: "我拎着发黄的小绿萝走进店里，问她有没有耐阴好养的盆栽。" },
      { is_user: false, mes: "林知秋看了眼盆底透气孔，笑说是水浇勤了闷根。" },
    ],
  });
  const stBase = createDefaultState("v54_p2_checks");
  stBase.macro.initialized = true;
  stBase.macro.lastBrainFloor = 2;

  // 1) Ordinary worldbook opening MUST NOT falsely trigger C04_MULTIPARTY_STAKES
  const opsOrdinaryInit = selectTailConditionalOperators(createDefaultState("v54_ord_init"), 2, {
    isInit: true,
    hasWorldbook: true,
  });
  assert.equal(opsOrdinaryInit.length, 1, "Ordinary opening with worldbook should mount only C01_OPENING_SPARK");
  assert.equal(opsOrdinaryInit[0].id, "C01_OPENING_SPARK");
  assert.ok(
    !opsOrdinaryInit.some((o) => o.id === "C04_MULTIPARTY_STAKES"),
    "Having a worldbook alone MUST NOT trigger C04_MULTIPARTY_STAKES on Init"
  );

  // Explicit multi-party narrativeProfile on Init DOES allow C04_MULTIPARTY_STAKES (with null-premise guard)
  const opsSchemeInit = selectTailConditionalOperators(createDefaultState("v54_scheme_init"), 2, {
    isInit: true,
    hasWorldbook: true,
    narrativeProfile: { tone: "auto", focuses: ["scheme_tactics"], customNote: "" },
  });
  assert.equal(opsSchemeInit.length, 2);
  assert.equal(opsSchemeInit[1].id, "C04_MULTIPARTY_STAKES");
  assert.ok(opsSchemeInit[1].prompt.includes("若其实只是平实生活或单线初遇"));

  // 2) Calm daily save with a ready objective_deadline clock (e.g., daily schedule/timer)
  // MUST keep C03_DAILY_TEXTURE and MUST NOT be crowded out by C04_MULTIPARTY_STAKES or A03_AFTERMATH_PAYOFF
  const stDailyWithClock = createDefaultState("v54_daily_ready_clock");
  stDailyWithClock.macro.initialized = true;
  stDailyWithClock.macro.arcWave.tidalPhase = "seeding";
  stDailyWithClock.micro.tensionHistory = [
    { floor: 12, level: "calm", mood: "neutral" },
    { floor: 14, level: "calm", mood: "neutral" },
  ];
  stDailyWithClock.macro.clocks = [
    {
      id: "CLK_DAILY_TIMER",
      title: "下午时段切换",
      clockKind: "objective_deadline",
      progress: 2,
      maxSteps: 2,
      onstage_sign: "午后日光渐渐斜过窗台",
      status: "ready",
      trigger_hint: "跨过两个常规时段",
      secret_consequence: "傍晚自然打烊收摊",
    },
  ];
  const opsDailyClock = selectTailConditionalOperators(stDailyWithClock, 14, { isInit: false });
  assert.ok(
    opsDailyClock.some((o) => o.id === "C03_DAILY_TEXTURE"),
    "Calm daily save with a ready deadline clock must retain C03_DAILY_TEXTURE"
  );
  assert.ok(
    !opsDailyClock.some((o) => o.id === "C04_MULTIPARTY_STAKES"),
    "Calm daily save with a generic ready clock must NOT trigger C04_MULTIPARTY_STAKES"
  );
  assert.ok(
    !opsDailyClock.some((o) => o.id === "A03_AFTERMATH_PAYOFF"),
    "Calm daily save with a generic ready clock must NOT trigger A03_AFTERMATH_PAYOFF"
  );

  // 2b) High-intensity intimate (friction / peak + mood:"intimate") with a ready objective_deadline clock
  // MUST NOT falsely trigger C04_MULTIPARTY_STAKES or A03_AFTERMATH_PAYOFF (tension intensity != adversarial conflict)
  for (const intimateLevel of ["friction", "peak"] as const) {
    const stIntimateClock = structuredClone(stDailyWithClock);
    stIntimateClock.macro.arcWave.tidalPhase = intimateLevel === "peak" ? "peak" : "rising";
    stIntimateClock.micro.tensionHistory = [
      { floor: 12, level: intimateLevel, mood: "intimate" },
      { floor: 14, level: intimateLevel, mood: "intimate" },
    ];
    const opsIntimateClock = selectTailConditionalOperators(stIntimateClock, 14, { isInit: false });
    assert.ok(
      !opsIntimateClock.some((o) => o.id === "C04_MULTIPARTY_STAKES"),
      `${intimateLevel}+intimate with objective_deadline clock must NOT trigger C04_MULTIPARTY_STAKES`
    );
    assert.ok(
      !opsIntimateClock.some((o) => o.id === "A03_AFTERMATH_PAYOFF"),
      `${intimateLevel}+intimate with objective_deadline clock must NOT trigger A03_AFTERMATH_PAYOFF`
    );
    assert.ok(
      !opsIntimateClock.some((o) => o.id === "C03_DAILY_TEXTURE"),
      `${intimateLevel}+intimate should not be forced back into calm C03_DAILY_TEXTURE`
    );
  }

  // 2c) Calm daily save with NO ledgers and NO clocks + social_depth enabled
  // MUST keep C03_DAILY_TEXTURE and MUST NOT falsely trigger C04_MULTIPARTY_STAKES (both Tick and Init)
  const stCalmSocial = createDefaultState("v54_calm_social_depth");
  stCalmSocial.macro.initialized = true;
  stCalmSocial.macro.arcWave.tidalPhase = "seeding";
  stCalmSocial.micro.tensionHistory = [
    { floor: 6, level: "calm", mood: "neutral" },
    { floor: 8, level: "calm", mood: "neutral" },
  ];
  const socialProfile = { tone: "auto" as const, focuses: ["social_depth" as const], customNote: "" };
  const opsCalmSocialTick = selectTailConditionalOperators(stCalmSocial, 8, {
    isInit: false,
    narrativeProfile: socialProfile,
  });
  assert.ok(
    opsCalmSocialTick.some((o) => o.id === "C03_DAILY_TEXTURE"),
    "Calm daily save with social_depth (no ledgers/clocks) must retain C03_DAILY_TEXTURE"
  );
  assert.ok(
    !opsCalmSocialTick.some((o) => o.id === "C04_MULTIPARTY_STAKES"),
    "Calm daily save with social_depth alone must NOT trigger C04_MULTIPARTY_STAKES"
  );
  const opsSocialInit = selectTailConditionalOperators(createDefaultState("v54_social_init"), 2, {
    isInit: true,
    hasWorldbook: true,
    narrativeProfile: socialProfile,
  });
  assert.ok(
    !opsSocialInit.some((o) => o.id === "C04_MULTIPARTY_STAKES"),
    "Ordinary Init with social_depth alone must NOT trigger C04_MULTIPARTY_STAKES"
  );

  // 2d) Real multi-party / conflict cases STILL mount C04_MULTIPARTY_STAKES cleanly
  const stConflictDeadline = structuredClone(stDailyWithClock);
  stConflictDeadline.macro.arcWave.tidalPhase = "rising";
  stConflictDeadline.micro.tensionHistory = [{ floor: 14, level: "friction", mood: "conflict" }];
  assert.ok(
    selectTailConditionalOperators(stConflictDeadline, 14, { isInit: false }).some(
      (o) => o.id === "C04_MULTIPARTY_STAKES"
    ),
    "Conflict friction + ready deadline clock must mount C04_MULTIPARTY_STAKES"
  );
  const stEventPressureClock = structuredClone(stDailyWithClock);
  stEventPressureClock.macro.clocks[0].clockKind = "event_pressure";
  assert.ok(
    selectTailConditionalOperators(stEventPressureClock, 14, { isInit: false }).some(
      (o) => o.id === "C04_MULTIPARTY_STAKES"
    ),
    "Ready event_pressure clock must mount C04_MULTIPARTY_STAKES"
  );

  // 3) C05_PIVOT_REFRAME explicitly allows null premise ("并非真正改道")
  const stImprov = createDefaultState("v54_improv_null");
  stImprov.macro.initialized = true;
  const opsImprov = selectTailConditionalOperators(stImprov, 10, { isInit: false, hasImprovSeeds: true });
  const c05 = opsImprov.find((o) => o.id === "C05_PIVOT_REFRAME");
  assert.ok(c05, "C05_PIVOT_REFRAME mounts when fresh improv seeds exist");
  assert.ok(c05!.prompt.includes("若并非真正改道"), "C05 must explicitly allow rejecting pivot presupposition");

  // 4) A03_AFTERMATH_PAYOFF strictly separates already-landed payoff from preparing future echo
  const stMatureTrace = createDefaultState("v54_mature_trace");
  stMatureTrace.macro.initialized = true;
  stMatureTrace.macro.plantedTraces = [
    {
      id: "TR_4_1",
      focus: "铜钥匙",
      motif: "门框上挂着一把氧化发黑的旧铜钥匙",
      echo: "门框铁钉上垂着一把磨圆了齿痕的旧铜钥匙",
      floor: 4,
      swipeId: 0,
      status: "planted",
    },
  ];
  const opsTrace = selectTailConditionalOperators(stMatureTrace, 14, { isInit: false });
  const a03 = opsTrace.find((o) => o.id === "A03_AFTERMATH_PAYOFF");
  assert.ok(a03, "Mature unpaid trace triggers A03_AFTERMATH_PAYOFF");
  assert.ok(
    a03!.prompt.includes("仅当已在正文实质兑现时") && a03!.prompt.includes("单纯物件重现或准备下轮再提都不算回收"),
    "A03 must unify trace payoff semantics with Brain schema (no premature [伏笔回收] on future prep)"
  );

  // 5) Mechanical creation quotas removed (incl. 0~2 question quota) & V5.4 Phase 2/3 capabilities present
  const initP = buildBrainInitPrompt(ctx, createDefaultState("v54_p2_init"), "开卷", {
    narrativeProfile: { tone: "auto", focuses: ["intimacy"], customNote: "" },
  });
  const tickP = buildBrainTickPrompt(ctx, stBase, "续脉", {
    narrativeProfile: { tone: "auto", focuses: ["intimacy"], customNote: "" },
  });
  for (const [label, prompt] of [
    ["init", initP],
    ["tick", tickP],
  ] as const) {
    assert.ok(!prompt.systemPrompt.includes("提出 2~3 个本质不同的候选构思"), `${label}: rigid candidate quota removed`);
    assert.ok(!prompt.systemPrompt.includes("3~6 条独立活切口"), `${label}: rigid spark count quota removed`);
    assert.ok(!prompt.systemPrompt.includes("延展至 3~6 条"), `${label}: rigid 4-slot extension quota removed`);
    assert.ok(!prompt.systemPrompt.includes("保留 1~2 条标 [退路]"), `${label}: rigid safe-exit count quota removed`);
    assert.ok(!prompt.systemPrompt.includes("0~2 问"), `${label}: mechanical 0~2 question quota removed`);
    assert.ok(prompt.systemPrompt.includes("不设硬性条数配额"), `${label}: value-driven card selection stated`);
    assert.ok(prompt.systemPrompt.includes("最多收纳 6 条"), `${label}: engine capacity cap separated clearly`);
    // Phase 2 character believability & autonomy core angles + anti-post-hoc rationalization
    assert.ok(prompt.systemPrompt.includes("普通日常的主动举动"), `${label}: ordinary daily self-initiative present`);
    assert.ok(
      prompt.systemPrompt.includes("特质何时被眼前之事激活、何时自然退回底色休息"),
      `${label}: trait activation vs resting present`
    );
    assert.ok(
      prompt.systemPrompt.includes("防事后合理化") && prompt.systemPrompt.includes("重审甚至改写你原本的导演体验目标"),
      `${label}: bidirectional cross-check revising director goal when character conflicts`
    );
    // Phase 3 world causality, non-hostile emergent dynamics & macro beat orchestration
    assert.ok(
      prompt.systemPrompt.includes("各方不必互相敌对") && prompt.systemPrompt.includes("涌现局面"),
      `${label}: non-hostile multi-party causality and emergent situations present`
    );
    assert.ok(
      prompt.systemPrompt.includes("无算计的平实生活"),
      `${label}: symmetric goodwill / scheming-free life allowed`
    );
    assert.ok(
      prompt.systemPrompt.includes("价值先于重量") && prompt.systemPrompt.includes("绝不只为“换换节奏”而强行打断"),
      `${label}: macro beat orchestration (value-before-weight & respect engagement) present`
    );
    assert.ok(
      prompt.systemPrompt.includes("自愿调整、软化、强化或放弃原先打算") && prompt.systemPrompt.includes("绝不硬造替代触发"),
      `${label}: voluntary plan revision/discard & clean premise invalidation present`
    );
    // De-templated intimacy optional module
    assert.ok(
      prompt.userPrompt.includes("绝不预设单一审美模板") && prompt.userPrompt.includes("亲近可供性"),
      `${label}: de-templated intimacy focus emphasizes affordances & style diversity`
    );
    assert.ok(
      !prompt.userPrompt.includes("动情反羞") && !prompt.userPrompt.includes("局促露怯"),
      `${label}: old single-aesthetic shyness/embarrassment template removed from intimacy focus`
    );
  }

  // 6) Intentional empty box (`- 暂无新切口`) respects cooldown without thrashing, while depleted sparse box still wakes
  const autoApi = createDefaultApiSettings();
  autoApi.brainTriggerMode = "auto";
  autoApi.brainCooldownTurns = 5;

  const emptyParsed = parseBrainProseOutput(
    "===【导演便签】===\n卷名：静夜茶话\n潮汐：蓄水铺垫\n当前主调：灯下平实相处。\n\n===【后台底牌与后手】===\n①【题材底色与红线】：平实日常。\n\n===【当期台前风向与引子】===\n场域气压：灯下松弛安静。\n关系与分寸：自然自在。\n- 暂无新切口"
  );
  assert.ok(emptyParsed && Array.isArray(emptyParsed.sparks) && emptyParsed.sparks.length === 0);
  const stEmptyMerged = mergeBrainPayload(createDefaultState("v54_empty_box"), emptyParsed!, 4, true).state;
  assert.equal(stEmptyMerged.macro.intentionalEmptyBox, true, "Explicit empty box must mark intentionalEmptyBox=true");

  // Turn 1 inside cooldown: MUST NOT falsely pierce cooldown claiming ammo depleted
  stEmptyMerged.micro.turnsSinceBrain = 1;
  const wakeEmptyTurn1 = evaluateBrainWakeup(stEmptyMerged, autoApi, 6, false);
  assert.equal(wakeEmptyTurn1.shouldWake, false, "Intentional empty box must NOT thrash inside cooldown");

  // Urgent topology change STILL pierces cooldown immediately even on intentional empty box
  const stEmptyUrgent = structuredClone(stEmptyMerged);
  stEmptyUrgent.micro.pendingTopologyChange = true;
  stEmptyUrgent.micro.topologyChangeReason = "突发转场";
  assert.equal(
    evaluateBrainWakeup(stEmptyUrgent, autoApi, 6, false).shouldWake,
    true,
    "Urgent topology change must still pierce cooldown on intentional empty box"
  );

  // Once cooldown elapses (turnsSinceBrain >= 5), Brain wakes normally to re-evaluate
  const stEmptyPostCooldown = structuredClone(stEmptyMerged);
  stEmptyPostCooldown.micro.turnsSinceBrain = 5;
  assert.equal(
    evaluateBrainWakeup(stEmptyPostCooldown, autoApi, 14, false).shouldWake,
    true,
    "Intentional empty box must wake normally once cooldown elapses"
  );

  // Sparse box (1 spark): inside cooldown while unconsumed -> hold; once consumed -> wake cleanly
  const sparseParsed = parseBrainProseOutput(
    "===【导演便签】===\n卷名：静夜茶话\n潮汐：蓄水铺垫\n当前主调：灯下平实相处。\n\n===【后台底牌与后手】===\n①【题材底色与红线】：平实日常。\n\n===【当期台前风向与引子】===\n场域气压：灯下松弛安静。\n关系与分寸：自然自在。\n1. 窗外细雨转小，她顺手把桌上放凉的茶杯拿去续水。｜适用时机：闲聊停顿时｜角色当下态度：随和自在"
  );
  assert.ok(sparseParsed && sparseParsed.sparks?.length === 1);
  const stSparse = mergeBrainPayload(createDefaultState("v54_sparse_box"), sparseParsed!, 4, true).state;
  assert.equal(stSparse.macro.intentionalEmptyBox, false, "Sparse 1-card box is NOT an intentional empty box");
  stSparse.micro.turnsSinceBrain = 1;
  assert.equal(evaluateBrainWakeup(stSparse, autoApi, 6, false).shouldWake, false, "Unconsumed 1-card sparse box holds inside cooldown");
  stSparse.macro.sparks[0].status = "consumed";
  assert.equal(evaluateBrainWakeup(stSparse, autoApi, 8, false).shouldWake, true, "Depleted 1-card sparse box wakes Brain cleanly");
});


