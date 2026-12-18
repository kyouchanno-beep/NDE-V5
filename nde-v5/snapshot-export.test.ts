import test from "node:test";
import assert from "node:assert/strict";
import { NdeV5Orchestrator, type RuntimeHost } from "./orchestrator";
import {
  EVAL_SNAPSHOT_KIND,
  EVAL_SNAPSHOT_SCHEMA_VERSION,
  validateAndHydrateEvalSnapshotV1,
} from "./snapshot-export";
import { createDefaultApiSettings, createDefaultState } from "./state";

function createTestHost(overrides?: {
  chatId?: string;
  chat?: Array<Record<string, unknown>>;
  worldbookEntries?: Array<Record<string, unknown>>;
  onWorldbookLoad?: () => void;
}) {
  let chatId = overrides?.chatId || "chat_alpha_01";
  const chat = overrides?.chat || [
    { is_user: false, mes: "开场白：暮色压低，客栈檐角铜铃微响。", name: "沈宁", swipe_id: 0 },
    { is_user: true, mes: "我推开木门坐下，把油纸包放在桌上。", name: "沈舟" },
    {
      is_user: false,
      mes: "沈宁抬眼扫过油纸包上的朱砂封口，手指在茶盏沿顿了半寸，没有先开口问。",
      name: "沈宁",
      swipe_id: 0,
    },
  ];
  let fetchCalls = 0;

  const stContext = {
    chatId,
    characterId: 0,
    name1: "沈舟",
    name2: "沈宁",
    characters: [
      {
        name: "沈宁",
        avatar: "shenning.png",
        description: "客栈暗线掌柜，擅辨旧账与暗号。",
        personality: "外冷内细，从不无端施压。",
        scenario: "秋雨夜里的旧渡口客栈。",
      },
    ],
    chat,
    chatMetadata: {},
  };

  const host: RuntimeHost = {
    topWindow: {} as Window & Record<string, unknown>,
    getSTContext: () => ({ ...stContext, chatId }),
    getCharWorldbookNames: () => ({ primary: "wb_test" }),
    getWorldbook: async () => {
      overrides?.onWorldbookLoad?.();
      return (
        overrides?.worldbookEntries || [
          {
            name: "渡口旧规",
            comment: "渡口旧规",
            keys: ["油纸包", "朱砂"],
            content: "凡带朱砂封口的油纸包，须子时前当面核对半枚铜牌。",
            enabled: true,
          },
          {
            name: "无关远方设定",
            comment: "无关远方设定",
            strategy: { type: "selective", keys: ["北境雪原"] },
            keys: ["北境雪原"],
            content:
              "远在千里之外的雪原部族风俗，本场完全未触发。" +
              "雪原细节补充。".repeat(70) +
              "LONG_TAIL_RAW_WB_BODY_BEYOND_CATALOG_PREVIEW",
            enabled: true,
          },
          {
            name: "已禁用词条",
            comment: "已禁用词条",
            keys: ["油纸包"],
            content: "DISABLED_RAW_WB_SECRET_CONTENT",
            enabled: false,
          },
        ]
      );
    },
    fetchImpl: (async () => {
      fetchCalls += 1;
      throw new Error("exportEvalSnapshot must never call LLM/fetch");
    }) as typeof fetch,
  };

  return {
    host,
    stContext,
    setChatId: (next: string) => {
      chatId = next;
    },
    pushFloor: (msg: Record<string, unknown>) => {
      chat.push(msg);
    },
    getFetchCalls: () => fetchCalls,
  };
}

test("exportEvalSnapshot: whitelists current-node fields, strips secrets/vaultPool/logs/rawWB, zero mutation & zero LLM calls", async () => {
  const env = createTestHost();
  const orch = new NdeV5Orchestrator(env.host);
  orch.loadStateFromChat();

  // Populate sensitive & non-whitelisted state + API credentials
  orch.apiSettings = {
    ...createDefaultApiSettings(),
    brainCooldownTurns: 6,
    d0MaxPlotSparks: 2,
    brain: {
      ...createDefaultApiSettings().brain,
      baseUrl: "https://secret-proxy.example.com/v1",
      apiKey: "sk-super-secret-brain-key-999",
      model: "gemini-2.5-pro",
      customHeaders: '{"X-Secret":"top-secret-header"}',
    },
    sync: {
      ...createDefaultApiSettings().sync,
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-super-secret-sync-key-888",
      model: "deepseek-chat",
    },
  };

  orch.state.macro.initialized = true;
  orch.state.macro.lastBrainFloor = 0;
  orch.state.macro.backstageVault = "①底色：慢热悬疑。\n④热账：油纸包里是半张旧盐引。";
  orch.state.macro.latestBrainNotes = "SHOULD_NOT_BE_EXPORTED_OLD_BRAIN_NOTES";
  orch.state.cpVaults = { v_old_1: "HISTORICAL_VAULT_POOL_ITEM_SHOULD_NOT_EXPORT" };
  orch.state.checkpoints.push({
    floor: 2,
    swipeId: 0,
    savedAt: Date.now(),
    macro: orch.state.macro,
    micro: orch.state.micro,
  });
  orch.state.debugLogs.push({
    id: "DBG_1",
    kind: "brain_tick",
    timestamp: Date.now(),
    floor: 2,
    provider: "openai",
    model: "test",
    durationMs: 100,
    ok: true,
    estPromptTokens: 100,
    estCompletionTokens: 50,
    systemPromptPreview: "DEBUG_LOG_MUST_EXCLUDE",
    userPromptPreview: "DEBUG_LOG_MUST_EXCLUDE",
    rawResponsePreview: "DEBUG_LOG_MUST_EXCLUDE",
  });
  orch.state.writersRoom.push({
    id: "WR_1",
    role: "user",
    content: "WRITERS_ROOM_MUST_EXCLUDE",
    timestamp: Date.now(),
  });

  const beforeStateJson = JSON.stringify(orch.state);
  const res = await orch.exportEvalSnapshot();
  assert.equal(res.ok, true, "exportEvalSnapshot should succeed");
  if (!res.ok) return;

  assert.equal(env.getFetchCalls(), 0, "must trigger zero LLM/network calls");
  assert.equal(
    JSON.stringify(orch.state),
    beforeStateJson,
    "must NOT mutate narrative state during snapshot export"
  );

  assert.equal(res.snapshot.schemaVersion, EVAL_SNAPSHOT_SCHEMA_VERSION);
  assert.equal(res.snapshot.kind, EVAL_SNAPSHOT_KIND);
  assert.equal(res.snapshot.nodePurpose, "current_node_replan");
  assert.equal(res.snapshot.recommendedMode, "tick");
  assert.equal(res.snapshot.baseFloor, 2);
  assert.equal(res.snapshot.effectiveOptions.brainCooldownTurns, 6);
  assert.equal(res.snapshot.effectiveOptions.d0MaxPlotSparks, 2);
  assert.equal(typeof res.snapshot.wakeupPreview.shouldWake, "boolean");
  assert.equal(res.snapshot.wakeupPreview.optionsUsed.assistantTurnCount, 1);

  // Strict exclusion checks on serialized JSON
  assert.equal(res.json.includes("sk-super-secret-brain-key-999"), false);
  assert.equal(res.json.includes("sk-super-secret-sync-key-888"), false);
  assert.equal(res.json.includes("top-secret-header"), false);
  assert.equal(res.json.includes("secret-proxy.example.com"), false);
  assert.equal(res.json.includes("HISTORICAL_VAULT_POOL_ITEM_SHOULD_NOT_EXPORT"), false);
  assert.equal(res.json.includes("DEBUG_LOG_MUST_EXCLUDE"), false);
  assert.equal(res.json.includes("WRITERS_ROOM_MUST_EXCLUDE"), false);
  assert.equal(res.json.includes("SHOULD_NOT_BE_EXPORTED_OLD_BRAIN_NOTES"), false);
  assert.equal(res.json.includes("rawWorldbookEntries"), false);
  assert.equal(res.json.includes("cpVaults"), false);
  assert.equal(res.json.includes("checkpoints"), false);
  assert.equal(res.json.includes("debugLogs"), false);
  assert.equal(res.json.includes("chatSessionId"), false);
  assert.equal(res.json.includes("DISABLED_RAW_WB_SECRET_CONTENT"), false, "disabled raw worldbook excluded");
  assert.equal(
    res.json.includes("LONG_TAIL_RAW_WB_BODY_BEYOND_CATALOG_PREVIEW"),
    false,
    "full untriggered raw worldbook body excluded"
  );
  assert.equal(
    res.snapshot.ctx.activeWorldbookLore.includes("无关远方设定"),
    false,
    "untriggered entry must not enter activeWorldbookLore"
  );
  assert.equal(
    res.snapshot.ctx.activeWorldbookLore.includes("渡口旧规"),
    true,
    "active matched worldbook lore preserved"
  );

  // Re-hydration roundtrip strips any injected extra fields
  const tampered = {
    ...JSON.parse(res.json),
    apiKey: "sk-injected-secret",
    state: {
      ...res.snapshot.state,
      cpVaults: { bad: "leak" },
      debugLogs: [{ id: "bad" }],
    },
  };
  const hydrated = validateAndHydrateEvalSnapshotV1(tampered);
  assert.equal(hydrated.ok, true);
  if (hydrated.ok) {
    assert.equal(hydrated.hydratedState.debugLogs.length, 0);
    assert.equal(hydrated.hydratedState.checkpoints.length, 0);
    assert.deepEqual(hydrated.hydratedState.cpVaults || {}, {});
    assert.equal((hydrated.hydratedCtx.rawWorldbookEntries || []).length, 0);
  }
});

test("exportEvalSnapshot: aborts safely when chat identity or floor changes mid-harvest", async () => {
  let switchMode: "none" | "chat" | "floor" = "chat";
  const env = createTestHost({
    onWorldbookLoad: () => {
      if (switchMode === "chat") {
        env.setChatId("chat_beta_switched");
      } else if (switchMode === "floor") {
        env.pushFloor({ is_user: true, mes: "突然插入的新楼层", name: "沈舟" });
      }
    },
  });

  const orch = new NdeV5Orchestrator(env.host);
  orch.loadStateFromChat();

  const resChat = await orch.exportEvalSnapshot();
  assert.equal(resChat.ok, false, "must abort if chat switches mid-export");
  if (!resChat.ok) {
    assert.match(resChat.error, /聊天身份|楼层/);
  }

  const envFloor = createTestHost({
    onWorldbookLoad: () => {
      envFloor.pushFloor({ is_user: true, mes: "突然插入的新楼层", name: "沈舟" });
    },
  });
  const orchFloor = new NdeV5Orchestrator(envFloor.host);
  orchFloor.loadStateFromChat();
  const resFloor = await orchFloor.exportEvalSnapshot();
  assert.equal(resFloor.ok, false, "must abort if floor changes mid-export");
});

test("validateAndHydrateEvalSnapshotV1: rejects unsupported schema versions or malformed payloads", () => {
  const badVer = validateAndHydrateEvalSnapshotV1({
    schemaVersion: 99,
    kind: EVAL_SNAPSHOT_KIND,
    ctx: { recentTurns: [] },
    state: createDefaultState("x"),
  });
  assert.equal(badVer.ok, false);

  const badKind = validateAndHydrateEvalSnapshotV1({
    schemaVersion: 1,
    kind: "other_kind",
    ctx: { recentTurns: [] },
    state: createDefaultState("x"),
  });
  assert.equal(badKind.ok, false);
});
