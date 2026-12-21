import assert from "node:assert/strict";
import test from "node:test";
import { NdeV5Orchestrator } from "./orchestrator";
import { compileAdvisoryCompass } from "./firewall";
import { parseBrainProseOutput } from "./llm";
import {
  applySyncResult,
  buildSlimBackupState,
  computeDirectivesSig,
  createDefaultApiSettings,
  createDefaultState,
  detectSwipeMismatchAtFloor,
  mergeBrainPayload,
  pauseDirectedState,
  reconcileLoadedChatState,
  rollbackToFloor,
  saveFloorCheckpoint,
  selectBestLoadedStateCandidate,
} from "./state";
import { V532_SCHEMA_REVISION, V533_SCHEMA_REVISION } from "./funnel";
import type { NdeV5State, SyncCheckResult } from "./types";

const FIVE_SECTION_VAULT = [
  "一、世界与人物底账：老梁掌管研发室实测排期，林致远负责采购压价，双方都在试探对方真实底线。",
  "二、当前战略主轴：正式签字前必须确认低温工况复测数据，否则任何口头折扣都存在违约风险。",
  "三、长期伏笔池：研发室上季度现金流吃紧，急需预付款周转但绝不愿在明面上露怯。",
  "四、禁忌与防倒带锚点：绝不替玩家拍板签约，也不在台前直白剧透现金流底牌。",
  "五、当前余波与未决线：若合同未签，双方将围绕下周二六小时实测窗口展开二次拉锯。",
].join("\n");

type LegacyVersionTag = "V5.2.7" | "V5.2.8" | "V5.3.2" | "V5.3.3_PRE" | "V5.3.3_RC";

function stripFieldsForLegacyVersion(rawState: NdeV5State, version: LegacyVersionTag): any {
  const s: any = JSON.parse(JSON.stringify(rawState));

  const stripMacroMicro = (macro: any, micro: any) => {
    if (version !== "V5.3.3_RC") {
      delete micro.activeSwipeFloor;
      delete micro.activeSwipeId;
    }
    if (version === "V5.3.2") {
      delete macro.hardLedgers;
      if (macro.funnel) delete macro.funnel.directed;
    }
    if (version === "V5.2.7" || version === "V5.2.8") {
      delete macro.funnel;
      delete macro.hardLedgers;
      delete macro.dormantFacts;
      delete macro.relationNotes;
      delete macro.consecutiveVaultKeeps;
      delete micro.clockTickedKeys;
      delete micro.lastBranchSig;
      delete micro.pendingConvergePierce;
      delete micro.convergePierceReason;
      delete micro.unreviewedUnlockedSparkIds;
      if (Array.isArray(micro.recentFacts)) {
        micro.recentFacts = micro.recentFacts.map((f: any) => ({
          floor: f.floor,
          fact: f.fact,
        }));
      }
      if (Array.isArray(macro.clocks)) {
        macro.clocks = macro.clocks.map((c: any) => {
          const copy = { ...c };
          delete copy.clockKind;
          delete copy.lastTickedFloor;
          delete copy.lastTickedSwipeId;
          delete copy.lastProgressSource;
          return copy;
        });
      }
      if (Array.isArray(macro.plantedTraces)) {
        macro.plantedTraces = macro.plantedTraces.map((tr: any) => {
          const copy = { ...tr };
          delete copy.status;
          delete copy.payoffFloor;
          delete copy.payoffNote;
          return copy;
        });
      }
    }
  };

  stripMacroMicro(s.macro, s.micro);
  if (Array.isArray(s.checkpoints)) {
    for (const cp of s.checkpoints) {
      if (cp?.macro && cp?.micro) {
        stripMacroMicro(cp.macro, cp.micro);
      }
    }
  }

  if (version === "V5.2.7") {
    delete s.schemaRevision;
    delete s.sessionMeta;
    delete s.d0AuditTrail;
    delete s.rhythmProfileOverride;
    delete s.d0PressureModeOverride;
    delete s.micro.missedSyncFloors;
    delete s.micro.unrecoveredMissedFloors;
    delete s.micro.lastTurnCountedFloor;
  } else if (version === "V5.2.8") {
    delete s.schemaRevision;
    delete s.sessionMeta;
    delete s.d0AuditTrail;
    delete s.d0PressureModeOverride;
  } else if (version === "V5.3.2") {
    s.schemaRevision = V532_SCHEMA_REVISION;
  } else {
    s.schemaRevision = V533_SCHEMA_REVISION;
  }

  return s;
}

/**
 * Builds a realistic production state where F2 is synced (Swipe 0), F4 has TWO valid swipe checkpoints:
 * - F4 Swipe 0: "合同未签" (spark SP_NEG available, clock progress 1/4, A02 active, Directed beat 0 active)
 * - F4 Swipe 1: "已签约" (spark SP_NEG consumed, clock progress 2/4, A02 resolved, Directed beat 1 active, belief epistemic fact)
 * The active state sits on F4 Swipe 1, matching the independent audit's exact reproduction scenario.
 */
function buildDualSwipeProductionFixture(version: LegacyVersionTag, chatId = "swipe_audit_chat") {
  const bindingKey = `${chatId}::a1b2c3d4`;
  let base = createDefaultState(bindingKey);
  base.updatedAt = 1760000001000;
  base.macro.initialized = true;
  base.macro.initializedAtFloor = 2;
  base.macro.lastBrainFloor = 2;
  base.macro.arcWave.volumeNumber = 1;
  base.macro.arcWave.volumeTitle = "冷室签约局";
  base.macro.arcWave.tidalPhase = "rising";
  base.macro.directorPitch = "F2 谈判前夜：双方尚未落笔。";
  base.macro.onstageDirection = "会议室茶香未散，合同草案摊在桌角。";
  base.macro.backstageVault = FIVE_SECTION_VAULT;
  base.macro.latestBrainNotes = "F2 开卷手记（基线）";
  base.macro.coldMilestones = [
    { id: "CM_1", volume: 1, floor: 2, inscription: "双方首次在茶室坐下谈底价。" },
  ];
  base.macro.dormantFacts = [
    {
      id: "DM_F2_1",
      floor: 2,
      fact: "三年前曾因低温测试失利闹过纠纷",
      epistemicType: "fact",
      certainty: "confirmed",
      source: "brain",
    },
  ];
  base.macro.relationNotes = [
    {
      id: "RN_1",
      subject: "老梁",
      note: "允许查看样品外观，但未放行原始实验日志",
      floor: 2,
      status: "active",
    },
  ];
  base.macro.plantedTraces = [
    {
      id: "PT_2_1",
      focus: "现金流压力",
      motif: "文件夹夹缝露出半张催款通知边角",
      echo: "老梁合上文件夹时，一角淡红回执贴纸一闪而过。",
      floor: 2,
      swipeId: 0,
      status: "planted",
    },
  ];
  base.macro.clocks = [
    {
      id: "CK_DEAL",
      title: "签约截止窗",
      progress: 1,
      maxSteps: 4,
      onstage_sign: "秘书在门外轻敲表盘提示时间",
      trigger_hint: "每次实质报价或签约节点推进时",
      secret_consequence: "过时后另一家竞标方将接盘",
      status: "ticking",
      clockKind: "event_pressure",
    },
  ];
  base.macro.hardLedgers = [
    {
      id: "HL_PRICE",
      title: "研发室供货底价博弈",
      parties: ["老梁", "林致远"],
      coreInterests: ["守住低温验收条款", "拿到首期预付款"],
      redLines: ["不接受无复测直接免责签字"],
      chipsAndLeverage: ["下周二六小时实测窗口", "原始日志样本"],
      exchangeTerms: ["开放复测窗口换取首付比例上调"],
      invalidationTriggers: ["正式签字生效或谈判破裂"],
      onstageBoundary: "老梁嘴上松动但未放行签字，仍盯着验收条款细节。",
      status: "active",
      createdFloor: 2,
      lastUpdatedFloor: 2,
      staleBoxes: 0,
    },
  ];
  base.macro.funnel = {
    mode: "directed",
    candidate: null,
    converged: null,
    directed: {
      id: "DIR_NEG_1",
      title: "签字前最终拉锯",
      beats: [
        {
          id: "BEAT_1",
          index: 0,
          goal: "试探合同核心条款",
          onstageCue: "老梁把签字笔推到合同边沿，却用指节压住附件页。",
          status: "active",
        },
        {
          id: "BEAT_2",
          index: 1,
          goal: "敲定签字或延后复测",
          onstageCue: "走廊脚步声渐近，公章盒放在桌心。",
          status: "pending",
        },
      ],
      currentBeatIndex: 0,
      status: "active",
      createdFloor: 2,
      activatedFloor: 2,
      lastUpdatedFloor: 2,
      deferCount: 0,
    },
    recentClosedFocuses: [],
  };
  base.macro.sparks = [
    {
      id: "SP_NEG",
      sourceType: "thread",
      sourceId: "NEG_MAIN",
      urgency: "ready",
      onstage_spark: "老梁把补充条款推到桌心，提醒合同未签前仍可改验收口径。",
      trigger_hint: "玩家追问条款或犹豫是否落笔时",
      characterStance: "老梁想尽快落袋为安，但对免责条款寸步不让",
      funnelLayer: "L1",
      focusTag: "供货合同条款",
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
    {
      id: "SP_FOLLOW",
      sourceType: "thread",
      sourceId: "NEG_MAIN",
      urgency: "brewing",
      onstage_spark: "秘书端来续杯热茶，低声汇报法务部已在隔壁等候盖章。",
      trigger_hint: "签约落定后",
      funnelLayer: "L2",
      requiresSparkIds: ["SP_NEG"],
      focusTag: "供货合同条款",
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
    {
      id: "TR_2_1",
      sourceType: "trace",
      sourceId: "现金流",
      urgency: "brewing",
      onstage_spark: "老梁手机震动，屏保一闪而过银行对公短信提醒。",
      trigger_hint: "场内短暂沉默时",
      shownCount: 0,
      status: "available",
      createdFloor: 2,
    },
  ];
  base.directives = [
    {
      id: "D_PIN_1",
      text: "保持写实商战张力，不要强行替玩家签字",
      enabled: true,
      createdAt: 1760000000500,
    },
  ];
  base.macro.appliedDirectivesSig = computeDirectivesSig(base.directives);
  base.narrativeProfileOverride = {
    tone: "grounded_deep",
    focuses: ["scheme_tactics"],
    customNote: "克制留白，重视潜台词",
  };
  base.rhythmProfileOverride = {
    longArcPace: "slow_burn",
    scenePace: "linger",
    turnBeatLength: "leave_space",
  };
  base.d0PressureModeOverride = "guided";
  base.sessionMeta = {
    swipeStreak: { floor: 4, count: 1, lastSwipeId: 1, updatedAt: 1760000001500 },
    avoidanceAnchors: [
      {
        id: "AV_1",
        floor: 2,
        reason: "玩家不希望NPC替其强行签约",
        confidence: "strong",
        createdAt: 1760000000800,
        ttlTurns: 8,
        turnsElapsed: 1,
      },
    ],
    recentUserInputLengths: [42, 68],
  };
  base.micro.lastSyncedFloor = 2;
  base.micro.turnsSinceBrain = 0;
  base.micro.inWorldTimeAnchor = "周一下午三点";
  base.micro.recentFacts = [
    {
      id: "EV_F2_1",
      floor: 2,
      swipeId: 0,
      fact: "双方在茶室展开首轮底价试探",
      epistemicType: "fact",
      certainty: "confirmed",
      source: "sync",
    },
  ];
  base = saveFloorCheckpoint(base, 2, 0);

  // Branch A: F4 Swipe 0 ("合同未签") via production applySyncResult + saveFloorCheckpoint
  const syncSwipe0: SyncCheckResult = {
    fact_line: "F4 双方暂停落笔，合同未签，约定先核对低温附件。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    intensity: "friction",
    tension_mood: "conflict",
    in_world_time: "周一下午三点二十分",
    consumed_spark_ids: [],
    in_progress_spark_ids: ["SP_NEG"],
    expired_spark_ids: [],
    planted_seed_ids: [],
    clock_ticks: [],
    next_stage_mode: "play",
    d0_pick_ids: ["SP_NEG"],
    player_stance: "investing",
    directed_step: {
      action: "in_progress",
      reason: "合同未签，仍在试探条款",
    },
    a02_updates: [
      {
        id: "HL_PRICE",
        outcome: "unchanged",
        backstage_verdict: "合同未签，双方继续围绕验收口径拉锯。",
        onstage_boundary: "合同未签，老梁坚持先过低温条款再谈落笔。",
        onstage_present: true,
      },
    ],
  };
  const s0Applied = applySyncResult(base, syncSwipe0, 4, 0, 5);
  const s0Checkpointed = saveFloorCheckpoint(s0Applied.state, 4, 0);

  // Branch B: User swipes F4 -> Swipe 1 ("已签约"), rolls back to F2 first (production path), then Syncs Swipe 1
  const rbBeforeS1 = rollbackToFloor(s0Checkpointed, 4, 1, 4);
  assert.equal(rbBeforeS1.restoredFloor, 2);

  const syncSwipe1: SyncCheckResult = {
    fact_line: "F4 玩家在会议室当场落笔，已签约并加盖公章。",
    fact_epistemic: "belief",
    fact_certainty: "confirmed",
    fact_holders: ["老梁"],
    intensity: "peak",
    tension_mood: "conflict",
    in_world_time: "周一下午三点半",
    consumed_spark_ids: ["SP_NEG"],
    expired_spark_ids: [],
    planted_seed_ids: [],
    clock_ticks: [{ id: "CK_DEAL", delta: 1, reason: "当场已签约" }],
    next_stage_mode: "play",
    d0_pick_ids: ["SP_FOLLOW"],
    player_stance: "investing",
    directed_step: {
      action: "completed",
      reason: "正式签约完成第一拍",
    },
    a02_updates: [
      {
        id: "HL_PRICE",
        outcome: "breakthrough",
        status: "resolved",
        backstage_verdict: "已签约落定，底账结案。",
        onstage_boundary: "正式合同已签约生效，博弈底账结案。",
        onstage_present: true,
      },
    ],
  };
  const s1Applied = applySyncResult(rbBeforeS1.state, syncSwipe1, 4, 1, 5);
  const s1Checkpointed = saveFloorCheckpoint(s1Applied.state, 4, 1);
  s1Checkpointed.updatedAt = 1760000005000;
  s1Checkpointed.d0AuditTrail = [
    {
      generationId: "GEN_F4_S1",
      floor: 4,
      genType: "swipe",
      timestamp: 1760000004900,
      stageMode: "play",
      effectivePressure: "guided",
      hasExplicitDirectorNote: false,
      plannedIds: ["SP_NEG"],
      injectedIds: ["SP_NEG"],
      suppressionReasons: [],
      scopedWorldbookScan: false,
      injectedD0Summary: "F4 S1 注入",
    },
  ];

  assert.equal(s1Checkpointed.checkpoints.some((c) => c.floor === 4 && c.swipeId === 0), true);
  assert.equal(s1Checkpointed.checkpoints.some((c) => c.floor === 4 && c.swipeId === 1), true);

  return {
    bindingKey,
    rawState: stripFieldsForLegacyVersion(s1Checkpointed, version),
  };
}

function createSimulatedHost(params: {
  chatId: string;
  chat: Array<{ is_user: boolean; is_system?: boolean; mes: string; swipe_id?: number }>;
  metaState: any;
  extraStorage?: Map<string, string>;
}) {
  const storage = params.extraStorage || new Map<string, string>();
  const handlers = new Map<string, Array<(...args: any[]) => any>>();
  let injectedPrompt = "";
  const ctx: Record<string, any> = {
    chatId: params.chatId,
    name1: "玩家",
    name2: "老梁",
    characterId: 0,
    characters: [{ avatar: "laoliang.png", name: "老梁", description: "研发室负责人" }],
    chat: params.chat,
    chatMetadata: { nde_v5_story_ecology: params.metaState },
    extensionSettings: {},
    saveMetadata: () => {},
    saveSettingsDebounced: () => {},
    setExtensionPrompt: (_id: string, val: string) => {
      injectedPrompt = val;
    },
    eventSource: {
      on: (ev: string, fn: (...args: any[]) => any) => {
        const list = handlers.get(ev) || [];
        list.push(fn);
        handlers.set(ev, list);
      },
      removeListener: (ev: string, fn: (...args: any[]) => any) => {
        const list = handlers.get(ev) || [];
        handlers.set(
          ev,
          list.filter((x) => x !== fn)
        );
      },
    },
    eventTypes: {
      GENERATION_STARTED: "generation_started",
      MESSAGE_RECEIVED: "message_received",
      MESSAGE_SWIPED: "message_swiped",
      MESSAGE_DELETED: "message_deleted",
      MESSAGE_UPDATED: "message_updated",
      CHAT_CHANGED: "chat_changed",
    },
  };
  const topWin: any = {
    localStorage: {
      getItem: (k: string) => (storage.has(k) ? storage.get(k)! : null),
      setItem: (k: string, v: string) => {
        storage.set(k, v);
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
    },
    SillyTavern: { getContext: () => ctx },
    eventSource: ctx.eventSource,
    event_types: ctx.eventTypes,
  };
  const orch = new NdeV5Orchestrator({
    topWindow: topWin,
    getSTContext: () => ctx,
    tavernEvents: ctx.eventTypes,
    eventOn: ctx.eventSource.on,
    eventRemoveListener: ctx.eventSource.removeListener,
    injectPrompts: (prompts: Array<{ content?: string }>) => {
      injectedPrompt = (prompts || []).map((p) => String(p?.content || "")).join("\n");
    },
    uninjectPrompts: () => {
      injectedPrompt = "";
    },
  });
  const resolveBindingKey = (): string => (orch as any).resolveLiveChatIdentity().bindingKey;
  return {
    orch,
    ctx,
    handlers,
    resolveBindingKey,
    getInjectedPrompt: () => injectedPrompt,
    emitEvent: async (ev: string, ...args: any[]) => {
      for (const fn of handlers.get(ev) || []) {
        await fn(...args);
      }
    },
  };
}

function makeChatAtF4(swipeId: number, trailingUserMessage?: string) {
  const msgs: Array<{ is_user: boolean; mes: string; swipe_id?: number }> = [
    { is_user: false, mes: "F0 开场白：冷室会议厅。", swipe_id: 0 },
    { is_user: true, mes: "F1 先看供货合同草案。" },
    { is_user: false, mes: "F2 老梁推过合同草案，两人初步交锋。", swipe_id: 0 },
    { is_user: true, mes: "F3 关于低温条款我要先核实。" },
    {
      is_user: false,
      mes:
        swipeId === 0
          ? "F4 Swipe 0：合同未签，老梁同意先过低温附件。"
          : swipeId === 1
            ? "F4 Swipe 1：双方当场落笔，已签约并盖章。"
            : `F4 Swipe ${swipeId}：全新分支回复，尚未核销。`,
      swipe_id: swipeId,
    },
  ];
  if (trailingUserMessage) {
    msgs.push({ is_user: true, mes: trailingUserMessage });
  }
  return msgs;
}

// =============================================================================
// 1) Independent Audit Reproduction Across V5.2.7 / V5.2.8 / V5.3.2 / V5.3.3
// =============================================================================
test("Swipe Reload Consistency: V5.2.7 / V5.2.8 / V5.3.2 / V5.3.3 saves reconcile F4 Swipe 1 -> Swipe 0 on loadStateFromChat() with zero cross-swipe leakage", () => {
  const versions: LegacyVersionTag[] = ["V5.2.7", "V5.2.8", "V5.3.2", "V5.3.3_PRE", "V5.3.3_RC"];

  for (const ver of versions) {
    const { rawState } = buildDualSwipeProductionFixture(ver, `audit_${ver}`);
    const host = createSimulatedHost({
      chatId: `audit_${ver}`,
      chat: makeChatAtF4(0), // Host currently displays F4 Swipe 0 while saved active state was F4 Swipe 1!
      metaState: rawState,
    });
    // Force exact same chatBindingKey as host computes so this tests SAME-CHAT reload (not branch fork)
    rawState.chatBindingKey = host.resolveBindingKey();

    host.orch.loadStateFromChat();

    const st = host.orch.state;
    const factTexts = (st.micro.recentFacts || []).map((f) => f.fact).join(" | ");
    assert.ok(
      factTexts.includes("合同未签"),
      `[${ver}] recentFacts must restore F4 Swipe 0 ("合同未签"), got: ${factTexts}`
    );
    assert.ok(
      !factTexts.includes("已签约"),
      `[${ver}] recentFacts must NOT leak F4 Swipe 1 ("已签约"), got: ${factTexts}`
    );
    // Epistemic check: Swipe 1's belief record must NOT remain
    assert.equal(
      st.micro.recentFacts.some((f) => f.epistemicType === "belief"),
      false,
      `[${ver}] Epistemic belief from Swipe 1 must not leak into Swipe 0`
    );

    // Spark status must be restored to Swipe 0 (SP_NEG available, NOT consumed)
    const spNeg = st.macro.sparks.find((s) => s.id === "SP_NEG");
    assert.equal(spNeg?.status, "available", `[${ver}] SP_NEG must be available on Swipe 0`);

    // World clock must be restored to Swipe 0 (progress 1, NOT Swipe 1's progress 2)
    const ck = st.macro.clocks.find((c) => c.id === "CK_DEAL");
    assert.equal(ck?.progress, 1, `[${ver}] CK_DEAL progress must be 1 (Swipe 0), not 2 (Swipe 1)`);

    // @D0 compiled advisory compass must reflect Swipe 0 (SP_NEG / 合同未签), NEVER Swipe 1 (已签约 / 法务盖章)
    const d0 = compileAdvisoryCompass(st, createDefaultApiSettings(), false);
    assert.ok(
      !d0.d0Text.includes("已签约") && !d0.d0Text.includes("法务部"),
      `[${ver}] @D0 must NOT leak Swipe 1 ("已签约"/"法务部"), got:\n${d0.d0Text}`
    );
    assert.ok(
      d0.d0Text.includes("合同未签") || d0.d0Text.includes("补充条款") || d0.d0Text.includes("附件页"),
      `[${ver}] @D0 must reflect Swipe 0 onstage direction/cues, got:\n${d0.d0Text}`
    );

    // V5.3.3-specific states (Directed & A02) must be cleanly restored on V5.3.3 saves & safely initialized on older saves
    if (ver === "V5.3.3_PRE" || ver === "V5.3.3_RC") {
      assert.equal(st.macro.funnel?.directed?.currentBeatIndex, 0, `[${ver}] Directed beat must roll back to 0`);
      assert.equal(st.macro.hardLedgers?.[0]?.status, "active", `[${ver}] A02 ledger must roll back to active`);
      assert.ok(
        st.macro.hardLedgers?.[0]?.onstageBoundary.includes("合同未签"),
        `[${ver}] A02 onstageBoundary must reflect Swipe 0`
      );
    } else {
      assert.ok(st.macro.funnel && typeof st.macro.funnel.mode === "string", `[${ver}] funnel safely initialized post-rollback`);
      assert.ok(Array.isArray(st.macro.hardLedgers), `[${ver}] hardLedgers safely initialized post-rollback`);
    }

    // Session-Scoped metadata & player directives/overrides MUST survive Swipe reload!
    assert.equal(st.directives.length, 1, `[${ver}] Pinned directives must survive Swipe reload`);
    assert.equal(st.directives[0].text, "保持写实商战张力，不要强行替玩家签字");
    assert.equal(st.narrativeProfileOverride?.tone, "grounded_deep");
    if (ver !== "V5.2.7") {
      assert.equal(st.rhythmProfileOverride?.longArcPace, "slow_burn");
    }
    if (ver === "V5.3.2" || ver === "V5.3.3_PRE" || ver === "V5.3.3_RC") {
      assert.equal(st.d0PressureModeOverride, "guided");
      assert.equal(
        st.sessionMeta?.avoidanceAnchors.length,
        1,
        `[${ver}] Session-Scoped avoidance anchors must survive Swipe reload`
      );
    }
    assert.equal(st.micro.activeSwipeFloor, 4);
    assert.equal(st.micro.activeSwipeId, 0);
  }
});

// =============================================================================
// 2) Normal Same-Swipe Reload Must Preserve Post-Checkpoint Edits (No Blind Rollback)
// =============================================================================
test("Swipe Reload Guard: normal same-swipe reload MUST NOT roll back post-checkpoint manual edits or Brain updates", () => {
  for (const ver of ["V5.2.7", "V5.3.2", "V5.3.3_RC"] as LegacyVersionTag[]) {
    const { rawState } = buildDualSwipeProductionFixture(ver, `same_swipe_${ver}`);
    // Simulate legitimate post-checkpoint edits on F4 Swipe 1 (without saving a new checkpoint)
    rawState.macro.onstageDirection = "【手动微调后的台前风向】签字后会议室气氛骤缓。";
    rawState.macro.sparks.push({
      id: "SP_MANUAL_EDIT",
      sourceType: "daily",
      sourceId: "MANUAL",
      urgency: "ready",
      onstage_spark: "玩家手动新增的会后闲聊切口",
      trigger_hint: "任何时候",
      shownCount: 0,
      status: "available",
      createdFloor: 4,
    });
    rawState.directives.push({
      id: "D_NEW_PIN",
      text: "接下来转入庆功晚宴轻松节奏",
      enabled: true,
      createdAt: 1760000009000,
    });

    const host = createSimulatedHost({
      chatId: `same_swipe_${ver}`,
      chat: makeChatAtF4(1), // STILL on F4 Swipe 1!
      metaState: rawState,
    });
    rawState.chatBindingKey = host.resolveBindingKey();

    host.orch.loadStateFromChat();

    const st = host.orch.state;
    assert.equal(
      st.macro.onstageDirection,
      "【手动微调后的台前风向】签字后会议室气氛骤缓。",
      `[${ver}] Same-swipe reload must preserve post-checkpoint onstageDirection edit`
    );
    assert.ok(
      st.macro.sparks.some((s) => s.id === "SP_MANUAL_EDIT"),
      `[${ver}] Same-swipe reload must preserve post-checkpoint manually added spark`
    );
    assert.ok(
      st.directives.some((d) => d.id === "D_NEW_PIN"),
      `[${ver}] Same-swipe reload must preserve newly pinned directive`
    );
    assert.ok(
      st.micro.recentFacts.some((f) => f.fact.includes("已签约")),
      `[${ver}] Same-swipe reload must stay on Swipe 1`
    );
  }
});

// =============================================================================
// 3) Brand-New Unseen Swipe, Trailing User Message, Branching, Continue & GENERATION_STARTED
// =============================================================================
test("Swipe Reload Edge Matrix: brand-new Swipe 2 rollback to F2, swipe-back recovery, trailing user floor F5, same-floor branch fork, Continue, and missed MESSAGE_SWIPED at GENERATION_STARTED", async () => {
  // 3A) Brand-new unseen Swipe 2 on reload -> rolls back to F2 (prior floor), zero Swipe 1 leakage
  const { rawState: sUnseen } = buildDualSwipeProductionFixture("V5.3.3_RC", "unseen_s2");
  const hostS2 = createSimulatedHost({
    chatId: "unseen_s2",
    chat: makeChatAtF4(2), // Swipe 2 has NO checkpoint yet
    metaState: sUnseen,
  });
  sUnseen.chatBindingKey = hostS2.resolveBindingKey();
  hostS2.orch.loadStateFromChat();

  assert.equal(hostS2.orch.state.micro.lastSyncedFloor, 2, "Brand-new Swipe 2 must roll back to prior floor F2");
  assert.ok(
    !hostS2.orch.state.micro.recentFacts.some((f) => f.fact.includes("已签约") || f.fact.includes("合同未签")),
    "Brand-new Swipe 2 must have zero F4 facts from Swipe 0 or Swipe 1"
  );
  assert.equal(
    hostS2.orch.state.checkpoints.some((c) => c.floor === 4 && c.swipeId === 0),
    true,
    "Sibling F4 Swipe 0 checkpoint retained for instant swipe-back"
  );

  // 3B) Reloading again STILL on unsynced Swipe 2 must NOT spuriously roll back manual F2 edits
  hostS2.orch.state.macro.onstageDirection = "【F2等待Swipe2】保留手动风向";
  hostS2.ctx.chatMetadata.nde_v5_story_ecology = JSON.parse(JSON.stringify(hostS2.orch.state));
  hostS2.orch.loadStateFromChat();
  assert.equal(
    hostS2.orch.state.macro.onstageDirection,
    "【F2等待Swipe2】保留手动风向",
    "Reloading on already-rolled-back unseen Swipe 2 must not trigger redundant rollback"
  );

  // 3C) Switching offline from unsynced Swipe 2 BACK to F4 Swipe 0 restores F4 Swipe 0 checkpoint cleanly!
  hostS2.ctx.chat = makeChatAtF4(0);
  hostS2.orch.loadStateFromChat();
  assert.equal(hostS2.orch.state.micro.lastSyncedFloor, 4);
  assert.equal(hostS2.orch.state.micro.activeSwipeId, 0);
  assert.ok(hostS2.orch.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));

  // 3D-1) Trailing user message at F5 (latest AI floor F4 < lastFloor F5): restores F4 Swipe 0 directly!
  const { rawState: sTrailNormal } = buildDualSwipeProductionFixture("V5.3.3_RC", "trailing_f5_normal");
  const hostTrailNormal = createSimulatedHost({
    chatId: "trailing_f5_normal",
    chat: makeChatAtF4(0, "F5 玩家：那我们明天先复测低温曲线。"),
    metaState: sTrailNormal,
  });
  sTrailNormal.chatBindingKey = hostTrailNormal.resolveBindingKey();
  hostTrailNormal.orch.loadStateFromChat();
  assert.equal(hostTrailNormal.orch.state.micro.activeSwipeFloor, 4);
  assert.equal(hostTrailNormal.orch.state.micro.activeSwipeId, 0);
  assert.ok(hostTrailNormal.orch.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));
  assert.ok(!hostTrailNormal.orch.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));

  // 3D-2) Trailing user message F5 WITH a stale F5 Swipe 1 Brain checkpoint (where F4 S0 was compacted out):
  // MUST prune stale F5 Swipe 1 checkpoint and roll back cleanly to F2 with zero Swipe 1 leakage!
  const { rawState: sTrailBrain } = buildDualSwipeProductionFixture("V5.3.3_RC", "trailing_f5_brain");
  const withTrailingBrainCp = saveFloorCheckpoint(sTrailBrain, 5, 1);
  const hostTrailBrain = createSimulatedHost({
    chatId: "trailing_f5_brain",
    chat: makeChatAtF4(0, "F5 玩家：那我们明天先复测低温曲线。"),
    metaState: withTrailingBrainCp,
  });
  withTrailingBrainCp.chatBindingKey = hostTrailBrain.resolveBindingKey();
  hostTrailBrain.orch.loadStateFromChat();
  assert.equal(hostTrailBrain.orch.state.micro.activeSwipeFloor, 2);
  assert.ok(!hostTrailBrain.orch.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));
  assert.equal(
    hostTrailBrain.orch.state.checkpoints.some((c) => c.floor > 4),
    false,
    "Stale F5 Swipe 1 trailing checkpoint must be pruned when rolling back F4 to Swipe 0"
  );

  // 3E) Chat branch at SAME floor count F4 (parent on F4 Swipe 1, forked branch displays F4 Swipe 0)
  const { rawState: parentMeta } = buildDualSwipeProductionFixture("V5.3.3_RC", "parent_chat");
  const forkedRes = reconcileLoadedChatState(parentMeta, "forked_child_chat::9999", 4, 0, 4);
  assert.equal(forkedRes.branchDetected, true);
  assert.equal(forkedRes.swipeReconciled, true);
  assert.equal(forkedRes.needsPersist, true);
  assert.notEqual(forkedRes.state.chatSessionId, parentMeta.chatSessionId);
  assert.equal(forkedRes.state.sessionMeta?.avoidanceAnchors.length, 0, "Branch fork must isolate parent sessionMeta");
  assert.ok(forkedRes.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));
  assert.ok(!forkedRes.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));

  // 3F) Missed MESSAGE_SWIPED in live session -> GENERATION_STARTED reconciles F4 Swipe 1 -> Swipe 0 BEFORE @D0 compile
  const { rawState: sGen } = buildDualSwipeProductionFixture("V5.3.3_RC", "gen_missed_swipe");
  const hostGen = createSimulatedHost({
    chatId: "gen_missed_swipe",
    chat: makeChatAtF4(1),
    metaState: sGen,
  });
  sGen.chatBindingKey = hostGen.resolveBindingKey();
  hostGen.orch.loadStateFromChat();
  hostGen.orch.bindTavernEvents();
  assert.ok(hostGen.orch.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));

  // Host switches F4 to Swipe 0 silently (NO MESSAGE_SWIPED event!) and user sends F5
  hostGen.ctx.chat = makeChatAtF4(0, "F5 玩家：请把低温曲线附件拿过来我看一眼。");
  await hostGen.emitEvent("generation_started", "normal", {}, false);

  assert.equal(hostGen.orch.state.micro.activeSwipeId, 0, "GENERATION_STARTED must reconcile missed Swipe 0");
  assert.ok(hostGen.orch.state.micro.recentFacts.some((f) => f.fact.includes("合同未签")));
  assert.ok(!hostGen.orch.state.micro.recentFacts.some((f) => f.fact.includes("已签约")));
  const liveInjectedD0 = hostGen.getInjectedPrompt();
  assert.ok(
    !liveInjectedD0.includes("已签约") && !liveInjectedD0.includes("法务部"),
    `Injected @D0 after missed MESSAGE_SWIPED must NOT leak Swipe 1, got:\n${liveInjectedD0}`
  );
  hostGen.orch.destroy();

  // 3G) Continue on same Swipe 1: detectSwipeMismatchAtFloor returns mismatch=false
  const { rawState: sCont } = buildDualSwipeProductionFixture("V5.3.3_RC", "continue_s1");
  const contDiag = detectSwipeMismatchAtFloor(sCont, 4, 1, 4);
  assert.equal(contDiag.mismatch, false, "Continue on active Swipe 1 must not trigger rollback");
});

// =============================================================================
// 4) Full Multi-Version Migration Matrix (V5.2.7 / V5.2.8 / V5.3.2 / V5.3.3 -> V5.3.3 RC)
//    + Post-Rollback Continuation (Sync + Brain Merge + @D0 Compile) + Backup Restore
// =============================================================================
test("Legacy Save Migration Matrix: V5.2.7 / V5.2.8 / V5.3.2 / V5.3.3 -> V5.3.3 RC preserves all data, handles delete/branch/backup/reload, and continues Sync+Brain+@D0 cleanly", () => {
  const matrix: LegacyVersionTag[] = ["V5.2.7", "V5.2.8", "V5.3.2", "V5.3.3_PRE", "V5.3.3_RC"];

  for (const ver of matrix) {
    const { rawState, bindingKey } = buildDualSwipeProductionFixture(ver, `mig_${ver}`);

    // 4A) Forward migration on same-swipe load (F4 Swipe 1)
    const loaded = reconcileLoadedChatState(rawState, bindingKey, 4, 1, 4);
    const st = loaded.state;
    assert.equal(st.version, "5.0", `[${ver}] Must preserve version='5.0'`);
    assert.equal(st.schemaRevision, V533_SCHEMA_REVISION, `[${ver}] Must stamp schemaRevision=${V533_SCHEMA_REVISION}`);
    assert.equal(st.macro.backstageVault, FIVE_SECTION_VAULT, `[${ver}] 5-section backstageVault preserved verbatim`);
    assert.equal(st.macro.coldMilestones.length, 1, `[${ver}] coldMilestones preserved`);
    assert.equal(st.macro.plantedTraces?.length, 1, `[${ver}] plantedTraces preserved`);
    assert.equal(st.macro.plantedTraces?.[0].status, "planted", `[${ver}] plantedTrace status defaulted safely`);
    assert.equal(st.directives.length, 1, `[${ver}] directives preserved`);
    assert.equal(st.narrativeProfileOverride?.tone, "grounded_deep", `[${ver}] narrativeProfileOverride preserved`);
    assert.ok(st.macro.funnel && typeof st.macro.funnel.mode === "string", `[${ver}] funnel initialized`);
    assert.ok(Array.isArray(st.macro.hardLedgers), `[${ver}] hardLedgers initialized`);
    assert.ok(Array.isArray(st.macro.dormantFacts), `[${ver}] dormantFacts initialized`);
    assert.ok(Array.isArray(st.macro.relationNotes), `[${ver}] relationNotes initialized`);
    assert.ok(Array.isArray(st.sessionMeta?.avoidanceAnchors), `[${ver}] sessionMeta initialized`);
    assert.ok(Array.isArray(st.d0AuditTrail), `[${ver}] d0AuditTrail initialized`);
    assert.ok(st.micro.recentFacts.every((f) => Boolean(f.id && f.epistemicType && f.certainty)), `[${ver}] recentFacts upgraded to LedgerFactRecord`);

    // 4B) Floor deletion rollback (simulate chat deleted back to F2) -> restores F2 legacy checkpoint cleanly!
    const deletedRes = reconcileLoadedChatState(rawState, bindingKey, 2, 0, 2);
    assert.equal(deletedRes.truncated, true, `[${ver}] Floor deletion to F2 must truncate`);
    assert.equal(deletedRes.state.micro.lastSyncedFloor, 2);
    assert.equal(deletedRes.state.macro.backstageVault, FIVE_SECTION_VAULT, `[${ver}] Vault resolved from cpVaults on F2 rollback`);
    assert.ok(deletedRes.state.macro.funnel && Array.isArray(deletedRes.state.macro.hardLedgers), `[${ver}] Restored legacy checkpoint has V5.3.3 fields`);
    assert.ok(deletedRes.state.micro.recentFacts.every((f) => Boolean(f.id && f.epistemicType)), `[${ver}] Restored legacy checkpoint facts upgraded`);

    // 4C) Post-rollback continuation: run real Sync -> real parseBrainProseOutput + mergeBrainPayload -> real @D0 compile!
    const postRbSync: SyncCheckResult = {
      fact_line: "F4 新线：双方约定明早八点去冷室联调。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      intensity: "calm",
      tension_mood: "neutral",
      in_world_time: "周一下午四点",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      planted_seed_ids: [],
      clock_ticks: [{ id: "CK_DEAL", delta: 1, reason: "排期窗口推进" }],
      next_stage_mode: "play",
      d0_pick_ids: ["SP_NEG"],
      player_stance: "investing",
      wake_brain: "soft",
      wake_reason: "新排期确立，可补充冷室切口",
    };
    const syncedAfterRb = applySyncResult(deletedRes.state, postRbSync, 4, 0, 5);
    assert.equal(syncedAfterRb.state.micro.lastSyncedFloor, 4);
    assert.equal(syncedAfterRb.state.micro.activeSwipeFloor, 4);
    assert.equal(syncedAfterRb.state.micro.activeSwipeId, 0);
    assert.ok(syncedAfterRb.state.micro.recentFacts.some((f) => f.fact.includes("冷室联调")));

    const brainText = [
      "===【后台底牌与后手】===",
      "[沿用]",
      "===【当期台前风向与引子】===",
      "冷室走廊透着寒气，联调前双方各怀心思。",
      "1. [L1][就绪] 技术员抱出一叠低温校准表，封皮贴着黄色待复核标签。（时机：刚踏入冷室走廊时）",
      "2. [L2][前置：L1][酝酿] 老梁顺手扣住校准表最后一页，提到预算审批仍差关键签名。（时机：查看校准表后）",
    ].join("\n");
    const parsedBrain = parseBrainProseOutput(brainText);
    assert.ok(parsedBrain, `[${ver}] Real Brain prose must parse cleanly post-rollback`);
    assert.equal(parsedBrain.sparks?.length, 2, `[${ver}] L1 + L2 sparks parsed cleanly`);
    const mergedBrain = mergeBrainPayload(syncedAfterRb.state, parsedBrain, 4, false);
    assert.equal(mergedBrain.accepted, true, `[${ver}] mergeBrainPayload must accept post-rollback`);

    const d0After = compileAdvisoryCompass(mergedBrain.state, createDefaultApiSettings(), false);
    if (mergedBrain.state.macro.funnel?.mode === "directed") {
      assert.ok(
        d0After.d0Text.includes("附件页") || d0After.d0Text.includes("合同"),
        `[${ver}] Active Directed sequence must render current beat cleanly`
      );
      const paused = pauseDirectedState(mergedBrain.state, "验收切换为铺开态");
      const d0Spread = compileAdvisoryCompass(paused, createDefaultApiSettings(), false);
      assert.ok(d0Spread.d0Text.includes("校准表"), `[${ver}] After pausing Directed, @D0 must compile new L1 spark cleanly`);
      assert.ok(!d0Spread.d0Text.includes("预算审批"), `[${ver}] @D0 must still gate locked L2 behind L1`);
    } else {
      assert.ok(d0After.d0Text.includes("校准表"), `[${ver}] @D0 must compile new L1 spark cleanly`);
      assert.ok(!d0After.d0Text.includes("预算审批"), `[${ver}] @D0 must still gate locked L2 behind L1`);
    }

    // 4D) Slim backup restore arbitration (localStorage slim backup newer than chatMetadata still preserves checkpoints/cpVaults/logs)
    const slimNewer = buildSlimBackupState(st);
    slimNewer.updatedAt = (st.updatedAt || 0) + 5000;
    slimNewer.macro.onstageDirection = "【来自本地备份的新风向】";
    const winner = selectBestLoadedStateCandidate({
      metaCand: rawState,
      extCand: null,
      localCand: slimNewer,
      bindingKey,
    });
    assert.ok(winner, `[${ver}] Backup restore arbitration must return a winner`);
    assert.equal(winner?.macro?.onstageDirection, "【来自本地备份的新风向】");
    assert.ok(
      Array.isArray(winner?.checkpoints) && winner.checkpoints.length >= 2,
      `[${ver}] Slim backup winner must still retain checkpoints from chatMetadata`
    );
  }
});

// =============================================================================
// 5) Standalone NDE-V5.3.3.json Release-Candidate Consistency Check
// =============================================================================
test("V5.3.3 RC Standalone Bundle Consistency: NDE-V5.3.3.json matches latest source (P0 L2 parser + parse_diagnostics + Swipe reload fix)", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const bundlePath = path.resolve(process.cwd(), "NDE-V5.3.3.json");
  assert.ok(fs.existsSync(bundlePath), "NDE-V5.3.3.json must exist");
  const parsed = JSON.parse(fs.readFileSync(bundlePath, "utf8"));
  const content = String(parsed.content || "");
  assert.ok(String(parsed.info || "").includes("NDE V5.3.3"), "info must declare NDE V5.3.3");
  assert.ok(content.startsWith("/* NDE V5.3.3"), "bundle banner must declare NDE V5.3.3");
  assert.ok(content.includes("parseBrainPrereqExpression"), "bundle must include P0 L2 parser fix");
  assert.ok(content.includes("parse_diagnostics"), "bundle must include structural parse_diagnostics");
  assert.ok(content.includes("[L2][前置：L1]"), "bundle must include unified L2 prerequisite prompt format");
  assert.ok(content.includes("detectSwipeMismatchAtFloor"), "bundle must include Swipe reload mismatch detector");
  assert.ok(content.includes("activeSwipeFloor"), "bundle must include activeSwipeFloor tracking");
  assert.ok(content.includes("swipeReconciled"), "bundle must include swipeReconciled reconciliation path");
});
