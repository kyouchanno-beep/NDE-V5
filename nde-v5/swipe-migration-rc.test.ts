import test from "node:test";
import assert from "node:assert/strict";
import {
  EXTENSION_SETTINGS_KEY,
  LAST_ACTIVE_CHAT_SLIM_KEY,
  METADATA_STATE_KEY,
  NdeV5Orchestrator,
} from "./orchestrator";
import {
  applySyncResult,
  buildSlimBackupState,
  createDefaultState,
  detectActiveSwipeMismatch,
  mergeBrainPayload,
  reconcileLoadedChatState,
  rollbackToFloor,
  saveFloorCheckpoint,
} from "./state";
import { compileAdvisoryCompass } from "./firewall";
import type {
  BrainUpdatePayload,
  NdeV5State,
  SyncCheckResult,
} from "./types";

interface MockChatMessage {
  is_user?: boolean;
  is_system?: boolean;
  mes?: string;
  swipe_id?: number;
}

function makeFiveZoneVault(marker: string): string {
  return [
    `①【叙事基因与动态契约】：冷峻都市悬疑，克制写实，${marker}。`,
    `②【活跃局面与多方张力】：城西仓储竞标进入最后四十八小时，各方互相掣肘（${marker}）。`,
    `③【关键人物图谱与主观认知】：沈知微对外声称资金已到位，实则仍在等董事会复核（${marker}）。`,
    `④【暗线潜流与未爆雷区】：旧物流单据藏着三年前的转包痕迹（${marker}）。`,
    `⑤【后手备选与禁忌边界】：绝不替玩家做最终签约决定（${marker}）。`,
  ].join("\n");
}

function makeRichFloorState(params: {
  bindingKey: string;
  floor: number;
  swipeId: number;
  tag: string;
  signed: boolean;
}): NdeV5State {
  const { bindingKey, floor, swipeId, tag, signed } = params;
  const st = createDefaultState(bindingKey);
  st.schemaRevision = 533;
  st.updatedAt = Date.now();
  st.directives = [
    {
      id: "DIR_1",
      text: "保持写实商业谈判节奏，不强行替玩家签字",
      enabled: true,
      createdAt: 1700000000000,
    },
  ];
  st.narrativeProfileOverride = {
    tone: "grounded_deep",
    focuses: ["scheme_tactics", "mystery_loop"],
    customNote: "写实都市商战节奏",
  };
  st.rhythmProfileOverride = {
    longArcPace: "slow_burn",
    scenePace: "linger",
    turnBeatLength: "leave_space",
  };
  st.d0PressureModeOverride = "guided";
  st.sessionMeta = {
    avoidanceAnchors: [
      {
        id: "AV_1",
        floor: 2,
        reason: "连续跳过酒吧搭讪线",
        summary: "玩家此前两次跳过酒吧搭讪线",
        confidence: "strong",
        createdAt: 1700000000000,
        ttlTurns: 6,
        turnsElapsed: 1,
      },
    ],
    swipeStreak: {
      floor: 2,
      count: 2,
      lastSwipeId: 1,
      updatedAt: 1700000000000,
    },
    recentUserInputLengths: [42, 68],
  };

  st.macro.initialized = true;
  st.macro.initializedAtFloor = 2;
  st.macro.lastBrainFloor = floor;
  st.macro.directorPitch = signed
    ? `【${tag}】双方已完成初步签约，进入违约条款拉锯。`
    : `【${tag}】合同尚未签字，沈知微仍在桌面试探底价。`;
  st.macro.onstageDirection = signed
    ? "签字室墨迹未干，气氛骤紧。"
    : "会议室灯影偏冷，茶杯未动。";
  st.macro.backstageVault = makeFiveZoneVault(tag);
  st.macro.latestBrainNotes = signed
    ? `Brain内部笔记：${tag}已签约线，盯紧履约审计。`
    : `Brain内部笔记：${tag}未签约线，保留观望余地。`;
  st.macro.sparks = [
    {
      id: signed ? "SP_SIGNED_1" : "SP_UNSIGNED_1",
      sourceType: "thread",
      sourceId: signed ? "签约后审计" : "未签底价试探",
      urgency: "ready",
      onstage_spark: signed
        ? "沈知微合上已签合同，顺口提起首笔监管账户的核验人选。"
        : "沈知微把未签字的合同推回半寸，淡淡问你对首付款账期是否另有条件。",
      trigger_hint: "对话继续时自然切入",
      characterStance: signed ? "已经落笔，转入盯防履约细节" : "合同未签，保留随时撤桌的余地",
      engagement: "neutral",
      engagedTurns: 0,
      shownCount: 1,
      status: "available",
      createdFloor: floor,
    },
    {
      id: signed ? "TR_SIGNED_1" : "TR_UNSIGNED_1",
      sourceType: "trace",
      sourceId: signed ? "已签印章暗纹" : "未签批注铅字",
      urgency: "brewing",
      onstage_spark: signed
        ? "合同尾页骑缝章边缘沾着一点异色印泥。"
        : "文件夹夹层露出半张铅笔标注的旧仓储报价单。",
      trigger_hint: "翻动文件时自然映入眼帘",
      engagement: "neutral",
      engagedTurns: 0,
      shownCount: 0,
      status: "available",
      createdFloor: floor,
    },
  ];
  st.macro.clocks = [
    {
      id: "CLK_BID",
      title: signed ? "履约验资倒计时" : "竞标截标倒计时",
      progress: signed ? 4 : 2,
      maxSteps: 6,
      status: "ticking",
      clockKind: "objective_deadline",
      onstage_sign: signed ? "银行监管函即将截止复核" : "标书封箱仅剩最后窗口",
      trigger_hint: "按客观谈判时间推进",
      secret_consequence: signed ? "监管账户自动冻结" : "竞标窗口正式关闭",
      spilloverHint: signed ? "第三方银行撤回授信" : "对手方直接中标",
    },
  ];
  st.macro.hardLedgers = [
    {
      id: signed ? "HL_SIGNED" : "HL_UNSIGNED",
      title: signed ? "已签合同履约底账" : "未签合同底价底账",
      parties: ["沈知微"],
      coreInterests: [signed ? "确保首笔款按期入账" : "压低对方首付比例而不惊动第三方"],
      redLines: [
        signed
          ? "合同已签字生效，撤约需付违约金"
          : "合同尚未签字，沈知微无权单方面改账期",
      ],
      chipsAndLeverage: [
        signed
          ? "沈知微掌握监管账户核验权"
          : "沈知微急需在今晚前拿到意向回执",
      ],
      exchangeTerms: [signed ? "按期打款换取仓储交接" : "缩短验收周期换取首付分期"],
      invalidationTriggers: ["竞标取消或双方彻底撤桌"],
      onstageBoundary: signed
        ? "对方已拿到签字凭证，说话更注重核验流程与履约节点。"
        : "合同未签前对方保持礼貌试探，不会主动让渡核心账期。",
      backstageVerdict: signed ? "已签约分支核验通过" : "未签约分支维持对峙",
      status: "active",
      createdFloor: floor,
      lastUpdatedFloor: floor,
      staleBoxes: 0,
    },
  ];
  st.macro.funnel = {
    mode: signed ? "directed" : "spread",
    candidate: null,
    converged: signed
      ? {
          focus: "履约验资",
          entities: ["沈知微", "监管账户"],
          enteredFloor: floor,
          lastActiveFloor: floor,
          landedL0Summary: "双方已在F4签字，焦点转入监管账户核验。",
          landedL0Floors: [floor],
          unengagedBoxes: 0,
          engagedInCurrentBox: true,
          pierceConsumed: true,
        }
      : null,
    directed: signed
      ? {
          id: "DIR_SEQ_SIGNED",
          title: "签约后验资三拍",
          status: "active",
          beats: [
            {
              id: "B1",
              index: 1,
              goal: "核对监管账户授权函",
              onstageCue: "沈知微翻开附件核对签字印鉴。",
              status: "active",
            },
            {
              id: "B2",
              index: 2,
              goal: "第三方银行来电确认",
              onstageCue: "桌面内线响起银行复核提示。",
              status: "pending",
            },
          ],
          currentBeatIndex: 0,
          createdFloor: floor,
          activatedFloor: floor,
          lastUpdatedFloor: floor,
          deferCount: 0,
        }
      : null,
    recentClosedFocuses: [],
  };
  st.macro.plantedTraces = [
    {
      id: signed ? "PT_SIGNED" : "PT_UNSIGNED",
      focus: signed ? "已签印泥细节" : "未签茶杯冷热",
      motif: signed ? "骑缝章印泥微偏" : "茶水已经凉透",
      echo: signed ? "合同骑缝章边缘印泥微偏" : "桌上两盏茶一直未动",
      floor,
      swipeId,
      status: "planted",
    },
  ];
  st.macro.dormantFacts = [
    {
      id: signed ? "DM_SIGNED" : "DM_UNSIGNED",
      floor,
      fact: signed ? "已签约分支归档事实：法务已留底。" : "未签约分支归档事实：仅交换名片。",
      epistemicType: "fact",
      certainty: "confirmed",
    },
  ];

  st.micro.lastSyncedFloor = floor;
  st.micro.turnsSinceBrain = 1;
  st.micro.nextD0Action = "pick";
  st.micro.nextD0PickId = signed ? "SP_SIGNED_1" : "SP_UNSIGNED_1";
  st.micro.nextD0PickIds = [signed ? "SP_SIGNED_1" : "SP_UNSIGNED_1"];
  st.micro.recentFacts = [
    {
      id: `EV_F2_${tag}`,
      floor: 2,
      fact: "双方在城西会客室初次坐下核对仓储竞标框架。",
      epistemicType: "fact",
      certainty: "confirmed",
    },
    {
      id: signed ? "EV_F4_SIGNED" : "EV_F4_UNSIGNED",
      floor,
      fact: signed
        ? "【已签约】玩家在F4落笔签署了意向合同，沈知微随即收走正本。"
        : "【合同未签】玩家在F4暂缓签字，仅要求先复核首付款账期。",
      epistemicType: signed ? "fact" : "belief",
      certainty: signed ? "confirmed" : "uncertain",
      holders: signed ? undefined : ["沈知微"],
    },
  ];
  st.micro.clockTickedKeys = {
    [`${floor}:${swipeId}:sig_${tag}`]: ["CLK_BID"],
  };

  return st;
}

function createHostHarness(params: {
  chatId: string;
  chat: MockChatMessage[];
  chatMetadata: Record<string, unknown>;
  extensionSettings?: Record<string, unknown>;
  eventHandlers?: Map<string, (...args: any[]) => any>;
  storageMap?: Map<string, string>;
}) {
  const { chatId, chat, chatMetadata, extensionSettings = {}, eventHandlers, storageMap } = params;
  const mockLocalStorage = storageMap
    ? {
        getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
        setItem: (k: string, v: string) => {
          storageMap.set(k, String(v));
        },
        removeItem: (k: string) => {
          storageMap.delete(k);
        },
      }
    : undefined;
  const orch = new NdeV5Orchestrator({
    topWindow: (mockLocalStorage ? { localStorage: mockLocalStorage } : {}) as unknown as Window,
    getSTContext: () => ({
      chatId,
      name1: "玩家",
      name2: "沈知微",
      characterId: 0,
      characters: [{ name: "沈知微", avatar: "shen_zhiwei.png" }],
      chat,
      chatMetadata,
      extensionSettings,
      saveMetadataDebounced: () => {},
      saveSettingsDebounced: () => {},
    }),
    eventOn: eventHandlers
      ? (ev, fn) => {
          eventHandlers.set(ev, fn);
        }
      : undefined,
  });
  return orch;
}

function resolveBindingKeyForHarness(chatId: string, chat: MockChatMessage[]): string {
  const probe = createHostHarness({ chatId, chat, chatMetadata: {} });
  probe.loadStateFromChat();
  return probe.state.chatBindingKey;
}

function buildSwipe0AndSwipe1PersistedState(bindingKey: string): {
  persistedSwipe1: NdeV5State;
  f2State: NdeV5State;
  f4Swipe0State: NdeV5State;
  f4Swipe1State: NdeV5State;
} {
  const f2State = makeRichFloorState({
    bindingKey,
    floor: 2,
    swipeId: 0,
    tag: "F2基线",
    signed: false,
  });
  let acc = saveFloorCheckpoint(f2State, 2, 0);

  const f4Swipe0State = makeRichFloorState({
    bindingKey,
    floor: 4,
    swipeId: 0,
    tag: "F4_Swipe0_未签",
    signed: false,
  });
  f4Swipe0State.checkpoints = acc.checkpoints;
  f4Swipe0State.cpVaults = acc.cpVaults;
  acc = saveFloorCheckpoint(f4Swipe0State, 4, 0);

  const f4Swipe1State = makeRichFloorState({
    bindingKey,
    floor: 4,
    swipeId: 1,
    tag: "F4_Swipe1_已签",
    signed: true,
  });
  f4Swipe1State.checkpoints = acc.checkpoints;
  f4Swipe1State.cpVaults = acc.cpVaults;
  const persistedSwipe1 = saveFloorCheckpoint(f4Swipe1State, 4, 1);

  return { persistedSwipe1, f2State, f4Swipe0State, f4Swipe1State };
}

test("RC-Swipe-1: Exact F4 Swipe 1 -> Swipe 0 loadStateFromChat repro restores Swipe 0 with ZERO cross-Swipe leakage across all subsystems and @D0", () => {
  const chatId = "rc_swipe_exact_repro";
  const chat: MockChatMessage[] = [
    { is_user: false, mes: "开场白：城西会客室。" },
    { is_user: true, mes: "先看框架。" },
    { is_user: false, mes: "F2：双方核对竞标框架。", swipe_id: 0 },
    { is_user: true, mes: "关于签字我再看看。" },
    { is_user: false, mes: "F4 Swipe0：合同未签，沈知微把文件推回半寸。", swipe_id: 0 },
  ];
  const bindingKey = resolveBindingKeyForHarness(chatId, chat);
  const { persistedSwipe1 } = buildSwipe0AndSwipe1PersistedState(bindingKey);
  const chatMetadata: Record<string, unknown> = {
    [METADATA_STATE_KEY]: persistedSwipe1,
  };

  // Host displays F4 Swipe 0 WITHOUT having emitted MESSAGE_SWIPED; loadStateFromChat() must reconcile cleanly.
  const orch = createHostHarness({ chatId, chat, chatMetadata });
  orch.loadStateFromChat();

  const st = orch.state;
  assert.equal(st.micro.lastSyncedFloor, 4);
  // 1) recentFacts + epistemic fields must reflect Swipe 0 ("合同未签") with zero Swipe 1 ("已签约") leakage
  assert.ok(
    st.micro.recentFacts.some((f) => f.fact.includes("合同未签")),
    "Restored Swipe 0 must contain '合同未签' fact"
  );
  assert.ok(
    !st.micro.recentFacts.some((f) => f.fact.includes("已签约")),
    "Restored Swipe 0 must NOT leak Swipe 1 '已签约' fact"
  );
  const f4Fact = st.micro.recentFacts.find((f) => f.floor === 4);
  assert.equal(f4Fact?.epistemicType, "belief");
  assert.equal(f4Fact?.certainty, "uncertain");
  assert.deepEqual(f4Fact?.holders, ["沈知微"]);

  // 2) Clocks, Directed, HardLedgers (A02), Funnel, PlantedTraces, LatestBrainNotes must all reflect Swipe 0
  assert.equal(st.macro.clocks[0]?.title, "竞标截标倒计时");
  assert.equal(st.macro.clocks[0]?.progress, 2);
  assert.equal(st.macro.funnel?.directed ?? null, null, "Swipe 1 Directed sequence must not leak into Swipe 0");
  assert.equal(st.macro.funnel?.mode, "spread");
  assert.equal(st.macro.hardLedgers?.[0]?.id, "HL_UNSIGNED");
  assert.ok(!JSON.stringify(st.macro.hardLedgers).includes("已签合同"));
  assert.ok((st.macro.plantedTraces || []).every((p) => p.id === "PT_UNSIGNED"));
  assert.ok(!st.macro.latestBrainNotes.includes("已签约线"), "Swipe 1 latestBrainNotes must not leak into Swipe 0");
  assert.ok(st.macro.backstageVault.includes("F4_Swipe0_未签"));

  // 3) @D0 compiled advisory compass must reflect Swipe 0 and contain ZERO Swipe 1 strings
  const d0 = compileAdvisoryCompass(st).d0Text;
  assert.ok(d0.includes("未签") || d0.includes("账期"), "Compiled @D0 should reflect Swipe 0 spark/A02 context");
  assert.ok(!d0.includes("已签合同"), "@D0 must NOT leak Swipe 1 spark/A02");
  assert.ok(!d0.includes("监管账户"), "@D0 must NOT leak Swipe 1 Directed/spark cue");
  assert.ok(!d0.includes("违约金"), "@D0 must NOT leak Swipe 1 A02 constraint");

  // 4) Session-Scoped sessionMeta & user/chat overrides MUST survive Swipe reload rollback
  assert.equal(st.sessionMeta?.swipeStreak?.count, 2);
  assert.equal(st.sessionMeta?.avoidanceAnchors.length, 1);
  assert.equal(st.directives.length, 1);
  assert.equal(st.narrativeProfileOverride?.tone, "grounded_deep");
  assert.equal(st.rhythmProfileOverride?.longArcPace, "slow_burn");
  assert.equal(st.d0PressureModeOverride, "guided");

  // 5) Persisted metadata updated so a SECOND reload on Swipe 0 does NOT re-rollback and preserves post-load edits
  const savedAfterFirstLoad = chatMetadata[METADATA_STATE_KEY] as NdeV5State;
  savedAfterFirstLoad.macro.directorPitch = "手动微调后的未签约主调";
  savedAfterFirstLoad.macro.latestBrainNotes = "手动补充备注_保留验证";
  const secondCheck = reconcileLoadedChatState(savedAfterFirstLoad, bindingKey, 4, 0, 4);
  assert.equal(secondCheck.swipeReconciled, undefined, "Second reload on same Swipe 0 must NOT trigger rollback");
  assert.equal(secondCheck.state.macro.directorPitch, "手动微调后的未签约主调");
  assert.equal(secondCheck.state.macro.latestBrainNotes, "手动补充备注_保留验证");
});

test("RC-Swipe-2: Normal same-Swipe reload NEVER rolls back and preserves post-checkpoint Brain updates and manual edits", () => {
  const bindingKey = "rc_same_swipe_reload::0";
  const { persistedSwipe1 } = buildSwipe0AndSwipe1PersistedState(bindingKey);

  // Simulate post-checkpoint manual edits & Brain note update on the SAME F4 Swipe 1
  persistedSwipe1.macro.directorPitch = "用户在F4 Swipe1手动改写的新主调";
  persistedSwipe1.macro.latestBrainNotes = "F4 Swipe1 后续补跑的 Brain 笔记";
  persistedSwipe1.directives.push({
    id: "DIR_MANUAL_2",
    text: "追加手动钉板：加强第三方审计细节",
    enabled: true,
    createdAt: 1700000100000,
  });

  const mismatch = detectActiveSwipeMismatch(persistedSwipe1, 4, 1, 4);
  assert.equal(mismatch.mismatch, false);
  assert.equal(mismatch.reason, "none");

  const res = reconcileLoadedChatState(persistedSwipe1, bindingKey, 4, 1, 4);
  assert.equal(res.swipeReconciled, undefined);
  assert.equal(res.truncated, false);
  assert.equal(res.state.macro.directorPitch, "用户在F4 Swipe1手动改写的新主调");
  assert.equal(res.state.macro.latestBrainNotes, "F4 Swipe1 后续补跑的 Brain 笔记");
  assert.equal(res.state.directives.length, 2);
});

test("RC-Swipe-3: Unseen brand-new F4 Swipe 2 rolls back to F2, keeps F4 Swipe 0/1 checkpoints, is idempotent on re-reload, and restores Swipe 0 when swiping back", () => {
  const chatId = "rc_swipe_unseen_2";
  const chat: MockChatMessage[] = [
    { is_user: false, mes: "开场白" },
    { is_user: true, mes: "先看框架" },
    { is_user: false, mes: "F2基线", swipe_id: 0 },
    { is_user: true, mes: "再看看" },
    { is_user: false, mes: "F4 Swipe2 全新抽卡：门外突然响起警笛。", swipe_id: 2 },
  ];
  const bindingKey = resolveBindingKeyForHarness(chatId, chat);
  const { persistedSwipe1 } = buildSwipe0AndSwipe1PersistedState(bindingKey);
  const chatMetadata: Record<string, unknown> = {
    [METADATA_STATE_KEY]: persistedSwipe1,
  };

  // 1) Load while host displays brand-new unseen Swipe 2 -> rollback to F2, keeping F4 Swipe 0 & 1 checkpoints
  const orch = createHostHarness({ chatId, chat, chatMetadata });
  orch.loadStateFromChat();
  assert.equal(orch.state.micro.lastSyncedFloor, 2, "Unseen Swipe 2 must roll back to F2 baseline");
  assert.ok(!orch.state.micro.recentFacts.some((f) => f.floor === 4));
  assert.ok(
    orch.state.checkpoints.some((c) => c.floor === 4 && c.swipeId === 0),
    "F4 Swipe 0 checkpoint must be retained for later swipe-back"
  );
  assert.ok(
    orch.state.checkpoints.some((c) => c.floor === 4 && c.swipeId === 1),
    "F4 Swipe 1 checkpoint must be retained for later swipe-back"
  );

  // 2) Reload AGAIN on unsynced Swipe 2 after manual edit -> idempotent, must NOT re-rollback
  orch.state.macro.directorPitch = "在未核销Swipe2上编辑的临时备忘";
  orch.persistState();
  const reloadAgain = reconcileLoadedChatState(
    chatMetadata[METADATA_STATE_KEY] as NdeV5State,
    bindingKey,
    4,
    2,
    4
  );
  assert.equal(reloadAgain.swipeReconciled, undefined, "Repeated reload on unsynced Swipe 2 must be idempotent");
  assert.equal(reloadAgain.state.macro.directorPitch, "在未核销Swipe2上编辑的临时备忘");

  // 3) User swipes BACK to F4 Swipe 0 while script is off, then reloads -> restores F4 Swipe 0!
  chat[4] = { is_user: false, mes: "F4 Swipe0：合同未签。", swipe_id: 0 };
  const orchBack = createHostHarness({ chatId, chat, chatMetadata });
  orchBack.loadStateFromChat();
  assert.equal(orchBack.state.micro.lastSyncedFloor, 4, "Swiping back to saved Swipe 0 must restore F4 Swipe 0");
  assert.ok(orchBack.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));
  assert.ok(!orchBack.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));
});

test("RC-Swipe-4: Tail user message F5, delete floor, Continue, same-floor branch fork on different Swipe, and GENERATION_STARTED missed-event guard", async () => {
  const chatId = "rc_swipe_edges";
  const baseChat: MockChatMessage[] = [
    { is_user: false, mes: "开场白" },
    { is_user: true, mes: "F1" },
    { is_user: false, mes: "F2", swipe_id: 0 },
    { is_user: true, mes: "F3" },
    { is_user: false, mes: "F4 Swipe0 未签", swipe_id: 0 },
    { is_user: true, mes: "F5 用户新发言：我再考虑一下。" },
  ];
  const bindingKey = resolveBindingKeyForHarness(chatId, baseChat);
  const { persistedSwipe1 } = buildSwipe0AndSwipe1PersistedState(bindingKey);

  // Add a stale F5 debugLog & d0AuditEntry belonging to Swipe 1 era
  persistedSwipe1.debugLogs.push({
    id: "LG_F5_STALE",
    kind: "brain_tick",
    floor: 5,
    timestamp: Date.now(),
    provider: "openai",
    ok: true,
    durationMs: 100,
    model: "test",
    estPromptTokens: 10,
    estCompletionTokens: 10,
    systemPromptPreview: "",
    userPromptPreview: "",
    rawResponsePreview: "",
  });
  persistedSwipe1.d0AuditTrail = [
    {
      generationId: "GEN_F5",
      floor: 5,
      genType: "normal",
      timestamp: Date.now(),
      stageMode: "play_picks",
      effectivePressure: "guided",
      hasExplicitDirectorNote: false,
      plannedIds: ["SP_SIGNED_1"],
      injectedIds: ["SP_SIGNED_1"],
      suppressionReasons: [],
      scopedWorldbookScan: true,
      injectedD0Summary: "SP_SIGNED_1",
    },
  ];

  // (a) Tail user message F5 with F4 Swipe 1 -> Swipe 0 drift: prunes F5 logs/audit and restores F4 Swipe 0
  const tailDrift = reconcileLoadedChatState(persistedSwipe1, bindingKey, 5, 0, 4);
  assert.equal(tailDrift.swipeReconciled, true);
  assert.equal(tailDrift.state.micro.lastSyncedFloor, 4);
  assert.ok(tailDrift.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));
  assert.equal(tailDrift.state.debugLogs.length, 0, "Stale F5 debugLog from Swipe 1 must be pruned");
  assert.equal(tailDrift.state.d0AuditTrail?.length, 0, "Stale F5 d0AuditTrail from Swipe 1 must be pruned");

  // (b) Tail user message F5 on SAME Swipe 1 with F5 Brain run: MUST NOT roll back
  const sameSwipeF5 = JSON.parse(JSON.stringify(persistedSwipe1)) as NdeV5State;
  sameSwipeF5.macro.lastBrainFloor = 5;
  sameSwipeF5.macro.directorPitch = "F5同Swipe推演结果";
  const tailSame = reconcileLoadedChatState(sameSwipeF5, bindingKey, 5, 1, 4);
  assert.equal(tailSame.swipeReconciled, undefined);
  assert.equal(tailSame.state.macro.lastBrainFloor, 5);
  assert.equal(tailSame.state.macro.directorPitch, "F5同Swipe推演结果");

  // (c) Same-floor branch fork where parent was on F4 Swipe 1 and branch opens on F4 Swipe 0
  const branchRes = reconcileLoadedChatState(
    persistedSwipe1,
    "rc_swipe_edges_branch::0",
    4,
    0,
    4
  );
  assert.equal(branchRes.branchDetected, true);
  assert.equal(branchRes.swipeReconciled, true);
  assert.notEqual(branchRes.state.chatSessionId, persistedSwipe1.chatSessionId);
  assert.ok(branchRes.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));
  assert.ok(!branchRes.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));
  assert.equal(branchRes.state.debugLogs.length, 0);

  // (d) Delete floor (F4 -> F2) rolls back cleanly to F2
  const delRes = reconcileLoadedChatState(persistedSwipe1, bindingKey, 2, 0, 2);
  assert.equal(delRes.truncated, true);
  assert.equal(delRes.state.micro.lastSyncedFloor, 2);
  assert.ok(!delRes.state.micro.recentFacts.some((f) => f.floor === 4));

  // (e) Continue on same Swipe 0 (after loading Swipe 0) stays on Swipe 0 without rollback
  const continueCheck = reconcileLoadedChatState(tailDrift.state, bindingKey, 4, 0, 4);
  assert.equal(continueCheck.swipeReconciled, undefined);
  assert.equal(continueCheck.state.micro.lastSyncedFloor, 4);

  // (f) GENERATION_STARTED("normal") missed-MESSAGE_SWIPED guard reconciles before @D0 injection
  const eventHandlers = new Map<string, (...args: any[]) => any>();
  const liveChat: MockChatMessage[] = [
    { is_user: false, mes: "开场白" },
    { is_user: true, mes: "F1" },
    { is_user: false, mes: "F2", swipe_id: 0 },
    { is_user: true, mes: "F3" },
    { is_user: false, mes: "F4 Swipe1 已签", swipe_id: 1 },
  ];
  const liveMeta: Record<string, unknown> = {
    [METADATA_STATE_KEY]: JSON.parse(JSON.stringify(persistedSwipe1)),
  };
  const liveOrch = createHostHarness({
    chatId,
    chat: liveChat,
    chatMetadata: liveMeta,
    eventHandlers,
  });
  liveOrch.bindTavernEvents();
  liveOrch.loadStateFromChat();
  assert.ok(liveOrch.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));

  // Host silently flips F4 to Swipe 0 without firing MESSAGE_SWIPED, then user sends F5 and triggers generation
  liveChat[4] = { is_user: false, mes: "F4 Swipe0 未签", swipe_id: 0 };
  liveChat.push({ is_user: true, mes: "那我们先谈账期。" });
  await eventHandlers.get("generation_started")?.("normal", {}, false);
  assert.ok(
    liveOrch.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")),
    "GENERATION_STARTED must catch silent missed MESSAGE_SWIPED before compiling @D0"
  );
  assert.ok(!liveOrch.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));
});

type LegacyVersionTag = "V5.2.7" | "V5.2.8" | "V5.3.2" | "V5.3.3";

function buildHistoricalSaveFixture(
  version: LegacyVersionTag,
  bindingKey: string
): Record<string, any> {
  const { persistedSwipe1 } = buildSwipe0AndSwipe1PersistedState(bindingKey);
  const raw: Record<string, any> = JSON.parse(JSON.stringify(persistedSwipe1));

  const stripToVersion = (target: any, isCheckpoint: boolean) => {
    if (version !== "V5.3.3") {
      delete target.micro.activeSwipeFloor;
      delete target.micro.activeSwipeId;
    }
    if (version === "V5.2.7") {
      // V5.2.7: no schemaRevision, no dormantFacts, no relationNotes, no funnel, no hardLedgers,
      // no clockTickedKeys, no sessionMeta, no rhythm/d0Pressure overrides, legacy { floor, text } facts, legacy ambientTrace
      if (!isCheckpoint) {
        delete target.schemaRevision;
        delete target.sessionMeta;
        delete target.rhythmProfileOverride;
        delete target.d0PressureModeOverride;
        delete target.d0AuditTrail;
      }
      delete target.macro.dormantFacts;
      delete target.macro.relationNotes;
      delete target.macro.consecutiveVaultKeeps;
      delete target.macro.funnel;
      delete target.macro.hardLedgers;
      target.macro.clocks = [];
      target.macro.sparks = (target.macro.sparks || []).filter((s: any) => s.sourceType !== "trace");
      target.macro.ambientTrace = {
        id: "AMB_527_1",
        focus: "旧仓储单据",
        motif: "桌面边缘露出一角盖着旧章的物流单",
        carrier: "移开茶杯时自然瞥见",
        status: "pending",
        stagedCount: 1,
        createdFloor: 2,
      };
      delete target.micro.clockTickedKeys;
      delete target.micro.pendingConvergePierce;
      delete target.micro.convergePierceReason;
      target.micro.recentFacts = (target.micro.recentFacts || []).map((f: any, idx: number) =>
        idx === 0 ? { floor: f.floor, text: f.fact } : { floor: f.floor, fact: f.fact }
      );
    } else if (version === "V5.2.8") {
      // V5.2.8: has rhythmProfileOverride & d0PressureModeOverride & clocks (without clockKind),
      // plantedTraces (without status), no schemaRevision/funnel/hardLedgers/dormantFacts/relationNotes
      if (!isCheckpoint) {
        delete target.schemaRevision;
        delete target.sessionMeta;
      }
      delete target.macro.dormantFacts;
      delete target.macro.relationNotes;
      delete target.macro.consecutiveVaultKeeps;
      delete target.macro.funnel;
      delete target.macro.hardLedgers;
      if (Array.isArray(target.macro.clocks)) {
        for (const c of target.macro.clocks) delete c.clockKind;
      }
      if (Array.isArray(target.macro.plantedTraces)) {
        for (const p of target.macro.plantedTraces) delete p.status;
      }
      delete target.micro.clockTickedKeys;
      delete target.micro.pendingConvergePierce;
      delete target.micro.convergePierceReason;
      target.micro.recentFacts = (target.micro.recentFacts || []).map((f: any) => ({
        floor: f.floor,
        fact: f.fact,
      }));
    } else if (version === "V5.3.2") {
      // V5.3.2: schemaRevision 532, has funnel (without directed), dormantFacts, relationNotes, clocks,
      // missing hardLedgers
      if (!isCheckpoint) {
        target.schemaRevision = 532;
      }
      delete target.macro.hardLedgers;
      if (target.macro.funnel) {
        target.macro.funnel.mode = target.macro.funnel.converged ? "converged" : "spread";
        delete target.macro.funnel.directed;
      }
    }
    // V5.3.3 keeps full structure intact
  };

  stripToVersion(raw, false);
  if (Array.isArray(raw.checkpoints)) {
    for (const cp of raw.checkpoints) {
      stripToVersion(cp, true);
    }
  }
  return raw;
}

const VERSIONS: LegacyVersionTag[] = ["V5.2.7", "V5.2.8", "V5.3.2", "V5.3.3"];

for (const ver of VERSIONS) {
  test(`RC-Migration-${ver}: Upgrade to V5.3.3 RC preserves data/settings, handles Swipe/Continue/Delete/Branch, and runs post-rollback Sync/Brain/@D0 cleanly`, () => {
    const chatId = `rc_mig_${ver.replace(/\./g, "_")}`;
    const chat: MockChatMessage[] = [
      { is_user: false, mes: "开场白：城西会客室。" },
      { is_user: true, mes: "先看框架。" },
      { is_user: false, mes: "F2基线", swipe_id: 0 },
      { is_user: true, mes: "再看看。" },
      { is_user: false, mes: "F4 Swipe1 已签约。", swipe_id: 1 },
    ];
    const extensionSettings: Record<string, unknown> = {
      [EXTENSION_SETTINGS_KEY]: {
        apiSettings: {
          brain: { provider: "openai", baseUrl: "https://example.invalid/v1", apiKey: "sk-keep", model: "brain-x" },
          sync: { provider: "openai", baseUrl: "https://example.invalid/v1", apiKey: "sk-keep", model: "sync-x" },
          brainCooldownTurns: 6,
          d0MaxPlotSparks: 2,
          updatedAt: Date.now(),
        },
      },
    };

    const bindingKey = resolveBindingKeyForHarness(chatId, chat);
    const legacyFixture = buildHistoricalSaveFixture(ver, bindingKey);
    const chatMetadata: Record<string, unknown> = {
      [METADATA_STATE_KEY]: legacyFixture,
    };

    // 1) Load & forward-migrate on same F4 Swipe 1
    const orch = createHostHarness({ chatId, chat, chatMetadata, extensionSettings });
    orch.loadStateFromChat();
    const st = orch.state;

    // Schema & safe new-field initialization
    assert.equal(st.version, "5.0");
    assert.equal(st.schemaRevision, 533);
    assert.ok(Array.isArray(st.macro.hardLedgers));
    assert.ok(st.macro.funnel && typeof st.macro.funnel.mode === "string");
    assert.ok(Array.isArray(st.macro.dormantFacts));
    assert.ok(Array.isArray(st.macro.relationNotes));
    assert.ok(st.micro.clockTickedKeys && typeof st.micro.clockTickedKeys === "object");
    assert.ok(st.sessionMeta && Array.isArray(st.sessionMeta.avoidanceAnchors));
    assert.ok(Array.isArray(st.d0AuditTrail));

    // Facts & history preserved and upgraded to LedgerFactRecord
    assert.ok(st.micro.recentFacts.length >= 2);
    assert.ok(st.micro.recentFacts.every((f) => typeof f.id === "string" && typeof f.fact === "string"));
    assert.ok(st.micro.recentFacts.some((f) => f.fact.includes("仓储竞标框架")));
    assert.ok(st.micro.recentFacts.some((f) => f.fact.includes("已签约")));

    // 5-zone vault, sparks, traces (including V5.2.7 ambientTrace -> trace spark), directives preserved
    assert.ok(st.macro.backstageVault.includes("①【叙事基因与动态契约】"));
    assert.ok(st.macro.backstageVault.includes("⑤【后手备选与禁忌边界】"));
    assert.ok(st.macro.sparks.some((s) => s.id === "SP_SIGNED_1"));
    assert.ok(
      st.macro.sparks.some((s) => s.sourceType === "trace" && s.status === "available"),
      `${ver}: trace spark (or migrated ambientTrace) must be available`
    );
    assert.equal(st.macro.ambientTrace, null);
    assert.ok((st.macro.plantedTraces || []).every((p) => Boolean(p.status)));
    assert.equal(st.directives.length, 1);
    assert.equal(st.directives[0].text, "保持写实商业谈判节奏，不强行替玩家签字");

    // User settings & chat-level overrides preserved
    assert.equal(orch.apiSettings.brain.model, "brain-x");
    assert.equal(orch.apiSettings.brainCooldownTurns, 6);
    assert.equal(st.narrativeProfileOverride?.tone, "grounded_deep");
    if (ver !== "V5.2.7") {
      assert.equal(st.rhythmProfileOverride?.longArcPace, "slow_burn");
      assert.equal(st.d0PressureModeOverride, "guided");
    }

    // 2) Swipe load consistency on historical save: switch host to F4 Swipe 0 and reload
    chat[4] = { is_user: false, mes: "F4 Swipe0：合同未签。", swipe_id: 0 };
    const swipeOrch = createHostHarness({ chatId, chat, chatMetadata, extensionSettings });
    swipeOrch.loadStateFromChat();
    assert.equal(swipeOrch.state.schemaRevision, 533, `${ver}: restoring historical checkpoint must NOT regress schemaRevision`);
    assert.ok(Array.isArray(swipeOrch.state.macro.hardLedgers));
    assert.ok(swipeOrch.state.macro.funnel);
    assert.ok(
      swipeOrch.state.micro.recentFacts.every((f) => typeof f.id === "string" && typeof f.fact === "string"),
      `${ver}: restoring historical checkpoint must keep upgraded LedgerFactRecord format`
    );
    assert.ok(swipeOrch.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));
    assert.ok(!swipeOrch.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));
    assert.equal(swipeOrch.state.macro.ambientTrace, null);

    // 3) Continue on F4 Swipe 0 (same Swipe reload) stays intact
    const contRes = reconcileLoadedChatState(swipeOrch.state, bindingKey, 4, 0, 4);
    assert.equal(contRes.swipeReconciled, undefined);
    assert.equal(contRes.state.micro.lastSyncedFloor, 4);

    // 4) Branch isolation on historical save
    const branchRes = reconcileLoadedChatState(
      buildHistoricalSaveFixture(ver, bindingKey),
      `${chatId}_branch::0`,
      4,
      0,
      4
    );
    assert.equal(branchRes.branchDetected, true);
    assert.equal(branchRes.swipeReconciled, true);
    assert.equal(branchRes.state.schemaRevision, 533);
    assert.ok(branchRes.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));

    // 5) Delete-floor rollback (F4 -> F2) + post-rollback Sync, Brain, and @D0 execution!
    const rb = rollbackToFloor(swipeOrch.state, 2, 0, 2);
    assert.equal(rb.rolledBack, true);
    assert.equal(rb.restoredFloor, 2);
    assert.equal(rb.state.schemaRevision, 533);
    assert.ok(Array.isArray(rb.state.macro.hardLedgers));
    assert.ok(rb.state.macro.funnel);
    assert.ok(rb.state.micro.recentFacts.every((f) => typeof f.id === "string" && typeof f.fact === "string"));

    // Post-rollback applySyncResult
    const syncPayload: SyncCheckResult = {
      fact_line: "F4新时间线：玩家提出先查验旧仓储消防验收记录再谈签字。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "消防验收旧档",
      intensity: "friction",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: rb.state.macro.sparks
        .filter((s) => s.status === "available")
        .slice(0, 1)
        .map((s) => s.id),
      brief_for_brain: "玩家绕过直接签约，先查消防验收记录。",
    };
    const synced = applySyncResult(rb.state, syncPayload, 4, 0, 5);
    assert.equal(synced.state.micro.lastSyncedFloor, 4);
    assert.ok(synced.state.micro.recentFacts.some((f) => f.fact.includes("消防验收记录")));

    // Post-rollback mergeBrainPayload
    const brainPayload: BrainUpdatePayload = {
      director_pitch: "玩家转向查验消防档案，谈判焦点移至历史合规隐患。",
      backstage_vault: makeFiveZoneVault(`${ver}_post_rollback_brain`),
      vault_op: "replace",
      onstage_direction: "档案室纸灰浮动，空气沉静。",
      sparks: [
        {
          id: "SP_POST_RB_1",
          sourceType: "thread",
          sourceId: "档案管理员提示",
          urgency: "ready",
          onstage_spark: "管理员翻出前年整改回执，顺口提到经手人已经调离城西。",
          trigger_hint: "查阅消防档案时自然出现",
          character_stance: "照章办事，不主动多言",
        },
      ],
      clock_updates: [
        {
          id: "CLK_FIRE",
          title: "档案室闭馆倒计时",
          progress: 1,
          maxSteps: 4,
          status: "ticking",
          clockKind: "objective_deadline",
          onstage_sign: "窗外天色转暗，前台开始催收借阅单",
          trigger_hint: "按查阅耗时推进",
          secret_consequence: "档案室清场闭馆",
        },
      ],
    };
    const mergedOutcome = mergeBrainPayload(synced.state, brainPayload, 4, false);
    assert.equal(mergedOutcome.state.macro.lastBrainFloor, 4);
    assert.ok(mergedOutcome.state.macro.sparks.some((s) => s.id === "SP_POST_RB_1"));
    assert.ok(mergedOutcome.state.macro.clocks.some((c) => c.id === "CLK_FIRE"));

    // Post-rollback compileAdvisoryCompass (@D0)
    const d0After = compileAdvisoryCompass(mergedOutcome.state).d0Text;
    assert.ok(typeof d0After === "string" && d0After.length > 0);
    assert.ok(!d0After.includes("已签约"), `${ver}: post-rollback @D0 must never contain rolled-back Swipe 1 data`);
  });
}

test("RC-Swipe-5: Multi-storage slim-backup merge (older Swipe 0 chatMetadata + newer Swipe 1 LAST_ACTIVE_CHAT_SLIM_KEY) resolves accurately for BOTH Swipe 0 and Swipe 1 and persists cleanly across re-reloads", () => {
  const chatId = "rc_slim_merge_swipe_repro";
  const baseChat: MockChatMessage[] = [
    { is_user: false, mes: "开场白：城西会客室。" },
    { is_user: true, mes: "先看框架。" },
    { is_user: false, mes: "F2：双方到场核对竞标框架。", swipe_id: 0 },
    { is_user: true, mes: "关于签字怎么定？" },
    { is_user: false, mes: "F4 Swipe0：合同未签，沈知微把文件推回半寸。", swipe_id: 0 },
  ];
  const bindingKey = resolveBindingKeyForHarness(chatId, baseChat);

  // Build older Swipe 0 full state (with F2 & F4 Swipe 0 checkpoints) via production applySyncResult + saveFloorCheckpoint + persistState
  const storageBuild = new Map<string, string>();
  const metaBuild: Record<string, unknown> = {};
  const writerOrch = createHostHarness({
    chatId,
    chat: baseChat,
    chatMetadata: metaBuild,
    storageMap: storageBuild,
  });
  let st = makeRichFloorState({
    bindingKey,
    floor: 2,
    swipeId: 0,
    tag: "F2双方到场",
    signed: false,
  });
  st.directives = [];
  st.macro.hardLedgers = [];
  st.micro.recentFacts = [
    {
      id: "EV_F2_ARRIVE",
      floor: 2,
      swipeId: 0,
      fact: "双方到场核对城西仓储竞标框架。",
      epistemicType: "fact",
      certainty: "confirmed",
    },
  ];
  st.macro.sparks = [
    {
      id: "SP_NEGOTIATE",
      sourceType: "thread",
      sourceId: "合同签字节点",
      urgency: "ready",
      onstage_spark: "沈知微把合同推到桌中，静候你决定是否落笔。",
      trigger_hint: "继续谈判时",
      characterStance: "保留底价，观察对方是否签约",
      engagement: "neutral",
      engagedTurns: 0,
      shownCount: 1,
      status: "available",
      createdFloor: 2,
    },
  ];
  st = saveFloorCheckpoint(st, 2, 0);

  // Sync F4 Swipe 0 ("合同未签") & persist to chatMetadata
  const syncSwipe0: SyncCheckResult = {
    fact_line: "【合同未签】F4 Swipe0 玩家暂缓签字，仅要求先复核账期。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "friction",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_NEGOTIATE"],
    in_progress_spark_ids: ["SP_NEGOTIATE"],
    brief_for_brain: "",
  };
  st = applySyncResult(st, syncSwipe0, 4, 0, 5).state;
  st = saveFloorCheckpoint(st, 4, 0);
  writerOrch.state = st;
  writerOrch.persistState();
  // Capture older server chatMetadata snapshot (Swipe 0, timestamp T1)
  const olderMetaSwipe0 = JSON.parse(JSON.stringify(metaBuild[METADATA_STATE_KEY])) as NdeV5State;
  olderMetaSwipe0.updatedAt = 1_700_000_001_000;

  // Now simulate Swipe 1 ("已签约") synced & persisted to browser slim cache (timestamp T2 > T1),
  // while server chatMetadata save was delayed and still holds olderMetaSwipe0!
  let stSwipe1 = rollbackToFloor(st, 2, 0, 2).state;
  stSwipe1.macro.sparks = [
    {
      id: "SP_POST_SIGN",
      sourceType: "thread",
      sourceId: "已签约监管账户核验",
      urgency: "ready",
      onstage_spark: "沈知微收起已签合同正本，顺势催问首笔监管账户的打款回执。",
      trigger_hint: "签字落笔后",
      characterStance: "已拿到签字凭证，盯紧履约节点",
      engagement: "neutral",
      engagedTurns: 0,
      shownCount: 0,
      status: "available",
      createdFloor: 4,
    },
  ];
  const syncSwipe1: SyncCheckResult = {
    fact_line: "【已签约】F4 Swipe1 玩家落笔签署意向合同，沈知微收走正本。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "friction",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_POST_SIGN"],
    in_progress_spark_ids: ["SP_POST_SIGN"],
    brief_for_brain: "",
  };
  stSwipe1 = applySyncResult(stSwipe1, syncSwipe1, 4, 1, 5).state;
  stSwipe1 = saveFloorCheckpoint(stSwipe1, 4, 1);
  writerOrch.state = stSwipe1;
  writerOrch.persistState();
  const newerSlimSwipe1 = JSON.parse(
    storageBuild.get(LAST_ACTIVE_CHAT_SLIM_KEY)!
  ) as NdeV5State;
  newerSlimSwipe1.updatedAt = 1_700_000_002_000;
  assert.equal(newerSlimSwipe1.checkpoints.length, 0, "Slim backup must strip checkpoints by design");
  assert.equal(newerSlimSwipe1.micro.activeSwipeFloor, 4);
  assert.equal(newerSlimSwipe1.micro.activeSwipeId, 1);

  // === Scenario A: Host currently displays F4 Swipe 0 ("合同未签") ===
  const chatA: MockChatMessage[] = [
    ...baseChat.slice(0, 4),
    { is_user: false, mes: "F4 Swipe0：合同未签。", swipe_id: 0 },
  ];
  const metaA: Record<string, unknown> = {
    [METADATA_STATE_KEY]: JSON.parse(JSON.stringify(olderMetaSwipe0)),
  };
  const storageA = new Map<string, string>([
    [LAST_ACTIVE_CHAT_SLIM_KEY, JSON.stringify(newerSlimSwipe1)],
  ]);
  const orchA = createHostHarness({
    chatId,
    chat: chatA,
    chatMetadata: metaA,
    storageMap: storageA,
  });
  orchA.loadStateFromChat();

  assert.equal(orchA.state.micro.lastSyncedFloor, 4, "Scenario A must stay on F4 Swipe 0");
  assert.equal(orchA.state.micro.activeSwipeId, 0);
  assert.ok(
    orchA.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")),
    "Scenario A must restore Swipe 0 '合同未签' fact"
  );
  assert.ok(
    !orchA.state.micro.recentFacts.some((f) => f.fact.includes("已签约")),
    "Scenario A must NOT leak Swipe 1 '已签约' fact"
  );
  const d0A = compileAdvisoryCompass(orchA.state).d0Text;
  assert.ok(!d0A.includes("已签") && !d0A.includes("监管账户"), "Scenario A @D0 must contain ZERO Swipe 1 leakage");

  // Re-reload Scenario A -> must remain cleanly on Swipe 0 (persisted both chatMetadata and slim cache)
  const slimAfterA = JSON.parse(storageA.get(LAST_ACTIVE_CHAT_SLIM_KEY)!) as NdeV5State;
  assert.equal(slimAfterA.micro.activeSwipeId, 0);
  assert.ok(!slimAfterA.micro.recentFacts.some((f) => f.fact.includes("已签约")));
  const orchAReload = createHostHarness({
    chatId,
    chat: chatA,
    chatMetadata: metaA,
    storageMap: storageA,
  });
  orchAReload.loadStateFromChat();
  assert.equal(orchAReload.state.micro.lastSyncedFloor, 4);
  assert.ok(orchAReload.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));
  assert.ok(!orchAReload.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));

  // === Scenario B (Regression Guard): Host currently displays F4 Swipe 1 ("已签约") ===
  const chatB: MockChatMessage[] = [
    ...baseChat.slice(0, 4),
    { is_user: false, mes: "F4 Swipe1：已签约。", swipe_id: 1 },
  ];
  const metaB: Record<string, unknown> = {
    [METADATA_STATE_KEY]: JSON.parse(JSON.stringify(olderMetaSwipe0)),
  };
  const storageB = new Map<string, string>([
    [LAST_ACTIVE_CHAT_SLIM_KEY, JSON.stringify(newerSlimSwipe1)],
  ]);
  const orchB = createHostHarness({
    chatId,
    chat: chatB,
    chatMetadata: metaB,
    storageMap: storageB,
  });
  orchB.loadStateFromChat();

  assert.equal(
    orchB.state.micro.lastSyncedFloor,
    4,
    "Scenario B MUST preserve newer slim-backup F4 Swipe 1 progress and NEVER falsely roll back to F2"
  );
  assert.equal(orchB.state.micro.activeSwipeId, 1);
  assert.ok(
    orchB.state.micro.recentFacts.some((f) => f.fact.includes("已签约")),
    "Scenario B must keep Swipe 1 '已签约' fact"
  );
  assert.ok(
    !orchB.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")),
    "Scenario B must NOT overwrite Swipe 1 with Swipe 0 '合同未签'"
  );
  const d0B = compileAdvisoryCompass(orchB.state).d0Text;
  assert.ok(d0B.includes("已签") || d0B.includes("监管账户"), "Scenario B @D0 must reflect preserved Swipe 1 progress");
  // Checkpoints in chatMetadata must now be healed with BOTH F4 Swipe 0 and F4 Swipe 1
  const persistedMetaB = metaB[METADATA_STATE_KEY] as NdeV5State;
  assert.ok(persistedMetaB.checkpoints.some((c) => c.floor === 4 && c.swipeId === 0));
  assert.ok(persistedMetaB.checkpoints.some((c) => c.floor === 4 && c.swipeId === 1));

  // Re-reload Scenario B on Swipe 1 -> stays cleanly on F4 Swipe 1
  const orchBReload = createHostHarness({
    chatId,
    chat: chatB,
    chatMetadata: metaB,
    storageMap: storageB,
  });
  orchBReload.loadStateFromChat();
  assert.equal(orchBReload.state.micro.lastSyncedFloor, 4);
  assert.ok(orchBReload.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));

  // And subsequently switching host back to Swipe 0 & reloading still restores preserved F4 Swipe 0 checkpoint!
  chatB[4] = { is_user: false, mes: "F4 Swipe0：合同未签。", swipe_id: 0 };
  const orchBSwipeBack = createHostHarness({
    chatId,
    chat: chatB,
    chatMetadata: metaB,
    storageMap: storageB,
  });
  orchBSwipeBack.loadStateFromChat();
  assert.equal(orchBSwipeBack.state.micro.lastSyncedFloor, 4);
  assert.ok(orchBSwipeBack.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));
  assert.ok(!orchBSwipeBack.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));
});

test("RC-Swipe-6: Pre-patch slim backup ledger-provenance fallback, legacy unproven slim backup non-regression, and missing matchFloor checkpoint rollback", () => {
  const chatId = "rc_slim_compat_edges";
  const chat: MockChatMessage[] = [
    { is_user: false, mes: "开场白" },
    { is_user: true, mes: "F1" },
    { is_user: false, mes: "F2", swipe_id: 0 },
    { is_user: true, mes: "F3" },
    { is_user: false, mes: "F4 Swipe1", swipe_id: 1 },
  ];
  const bindingKey = resolveBindingKeyForHarness(chatId, chat);

  // Build older Swipe 0 chatMetadata (F2 + F4 s0) and pre-patch V5.3.3 slim backup (Swipe 1 WITHOUT activeSwipeFloor/activeSwipeId, ONLY recentFacts[F4].swipeId = 1)
  let base = makeRichFloorState({ bindingKey, floor: 2, swipeId: 0, tag: "F2", signed: false });
  base = saveFloorCheckpoint(base, 2, 0);
  const olderMeta = saveFloorCheckpoint(
    applySyncResult(
      base,
      {
        fact_line: "【合同未签】旧Swipe0事实",
        consumed_spark_ids: [],
        expired_spark_ids: [],
        intensity: "calm",
      },
      4,
      0,
      5
    ).state,
    4,
    0
  );
  olderMeta.updatedAt = 1_700_000_001_000;

  const prePatchSwipe1Full = applySyncResult(
    base,
    {
      fact_line: "【已签约】旧版轻量缓存Swipe1事实",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      intensity: "friction",
    },
    4,
    1,
    5
  ).state;
  const prePatchSlim = buildSlimBackupState(prePatchSwipe1Full);
  delete prePatchSlim.micro.activeSwipeFloor;
  delete prePatchSlim.micro.activeSwipeId;
  prePatchSlim.updatedAt = 1_700_000_002_000;

  // (a) Pre-patch slim backup on Swipe 1: ledger provenance detects swipeId=1 -> preserves F4 Swipe 1!
  const meta1: Record<string, unknown> = { [METADATA_STATE_KEY]: JSON.parse(JSON.stringify(olderMeta)) };
  const store1 = new Map<string, string>([[LAST_ACTIVE_CHAT_SLIM_KEY, JSON.stringify(prePatchSlim)]]);
  const orch1 = createHostHarness({ chatId, chat, chatMetadata: meta1, storageMap: store1 });
  orch1.loadStateFromChat();
  assert.equal(orch1.state.micro.lastSyncedFloor, 4);
  assert.ok(orch1.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));

  // (b) Pre-patch slim backup on Swipe 0: ledger provenance detects mismatch (1 !== 0) -> restores F4 Swipe 0!
  const chatS0: MockChatMessage[] = [...chat.slice(0, 4), { is_user: false, mes: "F4 Swipe0", swipe_id: 0 }];
  const meta0: Record<string, unknown> = { [METADATA_STATE_KEY]: JSON.parse(JSON.stringify(olderMeta)) };
  const store0 = new Map<string, string>([[LAST_ACTIVE_CHAT_SLIM_KEY, JSON.stringify(prePatchSlim)]]);
  const orch0 = createHostHarness({ chatId, chat: chatS0, chatMetadata: meta0, storageMap: store0 });
  orch0.loadStateFromChat();
  assert.equal(orch0.state.micro.lastSyncedFloor, 4);
  assert.ok(orch0.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));
  assert.ok(!orch0.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));

  // (c) Truly legacy V5.2.7 slim backup with ZERO Swipe provenance (no activeSwipeId, no recentFacts.swipeId, no plantedTraces.swipeId, no clockTickedKeys)
  // winning over older chatMetadata -> MUST NOT be blindly rolled back by older chatMetadata checkpoints!
  const unprovenLegacySlim = JSON.parse(JSON.stringify(prePatchSlim)) as NdeV5State;
  unprovenLegacySlim.macro.plantedTraces = [];
  unprovenLegacySlim.micro.clockTickedKeys = {};
  unprovenLegacySlim.micro.recentFacts = unprovenLegacySlim.micro.recentFacts.map((f) => ({
    floor: f.floor,
    fact: f.fact,
  }));
  const mergedUnproven = JSON.parse(JSON.stringify(unprovenLegacySlim)) as NdeV5State;
  mergedUnproven.checkpoints = JSON.parse(JSON.stringify(olderMeta.checkpoints));
  const unprovenCheck = detectActiveSwipeMismatch(mergedUnproven, 4, 1, 4, {
    checkpointsFromOlderMeta: true,
  });
  assert.equal(unprovenCheck.mismatch, false, "Unproven legacy slim backup must not trigger unverified forced rollback");
  assert.equal(unprovenCheck.identitySource, "none");

  // (d) Newer slim backup at F4 Swipe 1 when chatMetadata only had F2 checkpoint (NO F4 checkpoint at all),
  // and host displays F4 Swipe 0 -> detects mismatch via explicit/ledger provenance and cleanly rolls back to F2!
  const metaOnlyF2 = JSON.parse(JSON.stringify(base)) as NdeV5State;
  metaOnlyF2.updatedAt = 1_700_000_001_000;
  const slimWithExplicit = buildSlimBackupState(prePatchSwipe1Full);
  slimWithExplicit.updatedAt = 1_700_000_002_000;
  const metaD: Record<string, unknown> = { [METADATA_STATE_KEY]: metaOnlyF2 };
  const storeD = new Map<string, string>([[LAST_ACTIVE_CHAT_SLIM_KEY, JSON.stringify(slimWithExplicit)]]);
  const orchD = createHostHarness({ chatId, chat: chatS0, chatMetadata: metaD, storageMap: storeD });
  orchD.loadStateFromChat();
  assert.equal(orchD.state.micro.lastSyncedFloor, 2, "Missing F4 checkpoint on Swipe 0 must cleanly roll back to F2");
  assert.ok(!orchD.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));
});

for (const legacyVer of ["V5.2.7", "V5.2.8"] as const) {
  test(`RC-Swipe-7-${legacyVer}: Full lifecycle (load -> persist -> reload -> ensureActiveChatSynced -> GENERATION_STARTED) for unproven ${legacyVer} slim cache vs older chatMetadata`, async () => {
    const chatId = `rc_legacy_unproven_${legacyVer.replace(/\./g, "_")}`;
    const baseChat: MockChatMessage[] = [
      { is_user: false, mes: "开场白：城西会客室。" },
      { is_user: true, mes: "先看框架。" },
      { is_user: false, mes: "F2：双方到场。", swipe_id: 0 },
      { is_user: true, mes: "关于签字怎么定？" },
      { is_user: false, mes: "F4 Swipe0：合同未签。", swipe_id: 0 },
    ];
    const bindingKey = resolveBindingKeyForHarness(chatId, baseChat);

    // Strip a state down to authentic V5.2.7 or V5.2.8 shape (ZERO activeSwipeFloor/Id, ZERO fact swipeId, ZERO traces/clockTickedKeys)
    const toAuthenticLegacy = (src: NdeV5State, isCheckpoint = false): Record<string, any> => {
      const obj = JSON.parse(JSON.stringify(src)) as Record<string, any>;
      if (!isCheckpoint) {
        delete obj.schemaRevision;
        delete obj.sessionMeta;
        delete obj.d0AuditTrail;
        if (legacyVer === "V5.2.7") {
          delete obj.rhythmProfileOverride;
          delete obj.d0PressureModeOverride;
        }
      }
      delete obj.macro.dormantFacts;
      delete obj.macro.relationNotes;
      delete obj.macro.consecutiveVaultKeeps;
      delete obj.macro.funnel;
      delete obj.macro.hardLedgers;
      obj.macro.plantedTraces = [];
      delete obj.micro.activeSwipeFloor;
      delete obj.micro.activeSwipeId;
      delete obj.micro.unverifiedSwipeFloor;
      delete obj.micro.clockTickedKeys;
      delete obj.micro.pendingConvergePierce;
      delete obj.micro.convergePierceReason;
      delete obj.micro.lastBranchSig;
      obj.micro.recentFacts = (obj.micro.recentFacts || []).map((f: any) =>
        legacyVer === "V5.2.7"
          ? { floor: f.floor, text: f.fact ?? f.text }
          : { floor: f.floor, fact: f.fact ?? f.text }
      );
      if (!isCheckpoint && Array.isArray(obj.checkpoints)) {
        obj.checkpoints = obj.checkpoints.map((cp: any) => {
          const stripped = toAuthenticLegacy({ ...src, macro: cp.macro, micro: cp.micro, checkpoints: [] }, true);
          return {
            floor: cp.floor,
            swipeId: cp.swipeId,
            savedAt: cp.savedAt,
            macro: stripped.macro,
            micro: stripped.micro,
          };
        });
      }
      return obj;
    };

    // Build authentic older chatMetadata (F2 + F4 Swipe 0 "合同未签") and newer slim cache (F4 Swipe 1 "已签约")
    let f2 = makeRichFloorState({ bindingKey, floor: 2, swipeId: 0, tag: "F2", signed: false });
    f2.directives = [];
    f2.macro.hardLedgers = [];
    f2.micro.recentFacts = [
      { id: "EV_F2", floor: 2, fact: "双方到场核对框架。", epistemicType: "fact", certainty: "confirmed" },
    ];
    f2.macro.sparks = [
      {
        id: "SP_S0",
        sourceType: "thread",
        sourceId: "未签底价试探",
        urgency: "ready",
        onstage_spark: "沈知微把未签合同推回半寸，询问账期条件。",
        trigger_hint: "对话继续时",
        engagement: "neutral",
        engagedTurns: 0,
        shownCount: 1,
        status: "available",
        createdFloor: 2,
      },
    ];
    f2 = saveFloorCheckpoint(f2, 2, 0);

    const f4s0 = saveFloorCheckpoint(
      applySyncResult(
        f2,
        {
          fact_line: "【合同未签】F4 Swipe0 暂缓签字，复核账期。",
          consumed_spark_ids: [],
          expired_spark_ids: [],
          intensity: "friction",
          next_stage_mode: "play_picks",
          d0_pick_ids: ["SP_S0"],
        },
        4,
        0,
        5
      ).state,
      4,
      0
    );
    const olderLegacyMeta = toAuthenticLegacy(f4s0, false);
    olderLegacyMeta.updatedAt = 1_700_000_001_000;

    const f4s1Base = rollbackToFloor(f4s0, 2, 0, 2).state;
    f4s1Base.macro.sparks = [
      {
        id: "SP_S1",
        sourceType: "thread",
        sourceId: "已签监管账户核验",
        urgency: "ready",
        onstage_spark: "沈知微收起已签合同正本，催问监管账户打款回执。",
        trigger_hint: "签约完成后",
        engagement: "neutral",
        engagedTurns: 0,
        shownCount: 0,
        status: "available",
        createdFloor: 4,
      },
    ];
    const f4s1 = applySyncResult(
      f4s1Base,
      {
        fact_line: "【已签约】F4 Swipe1 落笔签字，沈知微收走正本。",
        consumed_spark_ids: [],
        expired_spark_ids: [],
        intensity: "friction",
        next_stage_mode: "play_picks",
        d0_pick_ids: ["SP_S1"],
      },
      4,
      1,
      5
    ).state;
    const newerLegacySlim = toAuthenticLegacy(buildSlimBackupState(f4s1), false);
    newerLegacySlim.updatedAt = 1_700_000_002_000;
    assert.equal(newerLegacySlim.checkpoints.length, 0);
    assert.equal(newerLegacySlim.micro.activeSwipeFloor, undefined);
    assert.equal(newerLegacySlim.micro.activeSwipeId, undefined);

    // === (1) Host displays Swipe 0 ("合同未签"): must NOT leak Swipe 1 into state or @D0, and must stay stable on reload & ensureActiveChatSynced ===
    const chatS0: MockChatMessage[] = [
      ...baseChat.slice(0, 4),
      { is_user: false, mes: "F4 Swipe0：合同未签。", swipe_id: 0 },
    ];
    const metaS0: Record<string, unknown> = {
      [METADATA_STATE_KEY]: JSON.parse(JSON.stringify(olderLegacyMeta)),
    };
    const storeS0 = new Map<string, string>([
      [LAST_ACTIVE_CHAT_SLIM_KEY, JSON.stringify(newerLegacySlim)],
    ]);
    const orchS0 = createHostHarness({ chatId, chat: chatS0, chatMetadata: metaS0, storageMap: storeS0 });
    orchS0.loadStateFromChat();
    assert.equal(orchS0.state.micro.lastSyncedFloor, 4);
    assert.ok(orchS0.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));
    assert.ok(!orchS0.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));
    assert.equal(orchS0.state.micro.unverifiedSwipeFloor, undefined);
    const d0S0 = compileAdvisoryCompass(orchS0.state).d0Text;
    assert.ok(!d0S0.includes("已签") && !d0S0.includes("监管账户"), `${legacyVer} Swipe 0 @D0 must not leak Swipe 1`);
    assert.equal(orchS0.ensureActiveChatSynced(), false);

    // Second loadStateFromChat() on Swipe 0 stays stably on Swipe 0
    const orchS0Reload = createHostHarness({ chatId, chat: chatS0, chatMetadata: metaS0, storageMap: storeS0 });
    orchS0Reload.loadStateFromChat();
    assert.equal(orchS0Reload.state.micro.lastSyncedFloor, 4);
    assert.ok(orchS0Reload.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));
    assert.ok(!orchS0Reload.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));

    // === (2) Host displays Swipe 1 ("已签约"): 1st load, 2nd load, ensureActiveChatSynced(), and GENERATION_STARTED MUST ALL preserve F4 Swipe 1 without rolling back to F2 ===
    const eventHandlers = new Map<string, (...args: any[]) => any>();
    const chatS1: MockChatMessage[] = [
      ...baseChat.slice(0, 4),
      { is_user: false, mes: "F4 Swipe1：已签约。", swipe_id: 1 },
    ];
    const metaS1: Record<string, unknown> = {
      [METADATA_STATE_KEY]: JSON.parse(JSON.stringify(olderLegacyMeta)),
    };
    const storeS1 = new Map<string, string>([
      [LAST_ACTIVE_CHAT_SLIM_KEY, JSON.stringify(newerLegacySlim)],
    ]);
    const orchS1 = createHostHarness({
      chatId,
      chat: chatS1,
      chatMetadata: metaS1,
      storageMap: storeS1,
      eventHandlers,
    });
    orchS1.bindTavernEvents();
    orchS1.loadStateFromChat();
    assert.equal(orchS1.state.micro.lastSyncedFloor, 4, `${legacyVer} Swipe 1 first load must keep F4`);
    assert.equal(orchS1.state.micro.unverifiedSwipeFloor, 4);
    assert.ok(orchS1.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));
    assert.ok(orchS1.state.checkpoints.some((c) => c.floor === 4 && c.swipeId === 0), "Historical Swipe 0 checkpoint must remain recoverable");
    const d0S1 = compileAdvisoryCompass(orchS1.state).d0Text;
    assert.ok(d0S1.includes("监管账户") || d0S1.includes("已签"), `${legacyVer} Swipe 1 @D0 must preserve Swipe 1`);

    // Runtime self-check ensureActiveChatSynced() must NOT roll back to F2!
    assert.equal(orchS1.ensureActiveChatSynced(), false, `${legacyVer} ensureActiveChatSynced() must NOT roll back preserved Swipe 1 to F2`);
    assert.equal(orchS1.state.micro.lastSyncedFloor, 4);
    assert.ok(orchS1.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));

    // Second loadStateFromChat() after persistence must STILL preserve F4 Swipe 1 (NEVER roll back to F2!)
    const orchS1Reload = createHostHarness({
      chatId,
      chat: chatS1,
      chatMetadata: metaS1,
      storageMap: storeS1,
      eventHandlers,
    });
    orchS1Reload.bindTavernEvents();
    orchS1Reload.loadStateFromChat();
    assert.equal(orchS1Reload.state.micro.lastSyncedFloor, 4, `${legacyVer} 2nd loadStateFromChat() must NOT roll back Swipe 1 to F2`);
    assert.ok(orchS1Reload.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));
    assert.equal(orchS1Reload.ensureActiveChatSynced(), false, `${legacyVer} post-reload ensureActiveChatSynced() must NOT roll back Swipe 1`);

    // GENERATION_STARTED("normal") after user sends F5 must ALSO preserve F4 Swipe 1!
    chatS1.push({ is_user: true, mes: "F5：先核对银行回执吧。" });
    await eventHandlers.get("generation_started")?.("normal", {}, false);
    assert.equal(orchS1Reload.state.micro.lastSyncedFloor, 4, `${legacyVer} GENERATION_STARTED must NOT roll back Swipe 1`);
    assert.ok(orchS1Reload.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));

    // If user later switches back to Swipe 0 without having synced Swipe 1, reloading cleanly recovers historical F4 Swipe 0!
    chatS1.pop();
    chatS1[4] = { is_user: false, mes: "F4 Swipe0：合同未签。", swipe_id: 0 };
    const orchS1BackToS0 = createHostHarness({
      chatId,
      chat: chatS1,
      chatMetadata: metaS1,
      storageMap: storeS1,
    });
    orchS1BackToS0.loadStateFromChat();
    assert.equal(orchS1BackToS0.state.micro.lastSyncedFloor, 4);
    assert.ok(orchS1BackToS0.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));
    assert.ok(!orchS1BackToS0.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));
    assert.equal(orchS1BackToS0.state.micro.unverifiedSwipeFloor, undefined);

    // === (3) Same-Swipe-0 manual edit in legacy slim cache (same F4 fact, newer directorPitch) MUST be preserved across 1st load, 2nd load, and ensureActiveChatSynced ===
    const editedSameS0Slim = toAuthenticLegacy(buildSlimBackupState(f4s0), false);
    editedSameS0Slim.macro.directorPitch = "用户在Swipe0手动改写的导演主调";
    editedSameS0Slim.updatedAt = 1_700_000_003_000;
    const metaSame: Record<string, unknown> = {
      [METADATA_STATE_KEY]: JSON.parse(JSON.stringify(olderLegacyMeta)),
    };
    const storeSame = new Map<string, string>([
      [LAST_ACTIVE_CHAT_SLIM_KEY, JSON.stringify(editedSameS0Slim)],
    ]);
    const orchSame1 = createHostHarness({ chatId, chat: chatS0, chatMetadata: metaSame, storageMap: storeSame });
    orchSame1.loadStateFromChat();
    assert.equal(orchSame1.state.macro.directorPitch, "用户在Swipe0手动改写的导演主调");
    assert.equal(orchSame1.ensureActiveChatSynced(), false);
    const orchSame2 = createHostHarness({ chatId, chat: chatS0, chatMetadata: metaSame, storageMap: storeSame });
    orchSame2.loadStateFromChat();
    assert.equal(orchSame2.state.macro.directorPitch, "用户在Swipe0手动改写的导演主调");
  });
}


