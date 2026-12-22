import test from "node:test";
import assert from "node:assert/strict";
import {
  NdeV5Orchestrator,
  PROMPT_D0_CUES_ID,
  PROMPT_D0_ID,
  METADATA_STATE_KEY,
} from "./orchestrator";
import { applySyncResult, mergeBrainPayload, saveFloorCheckpoint } from "./state";
import type { RawChatMessage } from "./harvester";

interface SimInjection {
  id: string;
  position?: string;
  depth?: number;
  role?: string;
  content: string;
  should_scan?: boolean;
}

interface SimChatSession {
  chatId: string;
  charName: string;
  charAvatar: string;
  chat: RawChatMessage[];
  chatMetadata: Record<string, any>;
}

/**
 * Faithful offline SillyTavern + Tavern Helper host simulator.
 * Reproduces exact SillyTavern `Generate()` / `sendMessageAsUser()` event order:
 *   Normal send:
 *     GENERATION_STARTED("normal") -> GENERATION_AFTER_COMMANDS("normal")
 *     -> chat.push(userMsg) -> MESSAGE_SENT(idx) -> USER_MESSAGE_RENDERED(idx)
 *     -> GENERATE_BEFORE_COMBINE_PROMPTS -> assemblePrompt() [reads active injectPrompts]
 *   Regenerate / Swipe / Continue:
 *     GENERATION_STARTED(type) -> GENERATION_AFTER_COMMANDS(type)
 *     -> GENERATE_BEFORE_COMBINE_PROMPTS -> assemblePrompt() [no sendMessageAsUser]
 */
function createSimulatedSillyTavernHost(initialSessions?: SimChatSession[]) {
  const sessions = new Map<string, SimChatSession>();
  const defaultSession: SimChatSession = {
    chatId: "sim_chat_main",
    charName: "掌柜",
    charAvatar: "innkeeper.png",
    chat: [
      { is_user: false, mes: "雨夜茶馆灯火昏黄，檐角滴水声连成一线。", swipe_id: 0 },
      { is_user: true, mes: "我推门落座，点了一壶粗茶，静静观察四周。", swipe_id: 0 },
      { is_user: false, mes: "掌柜拎着铜壶走近，为你斟满热茶，目光却在你腰间停了一瞬。", swipe_id: 0 },
    ],
    chatMetadata: {},
  };
  for (const s of initialSessions || [defaultSession]) {
    sessions.set(s.chatId, s);
  }
  let activeSession = sessions.get((initialSessions?.[0] || defaultSession).chatId)!;

  const handlers = new Map<string, Array<(...args: any[]) => any>>();
  const activeInjections = new Map<string, SimInjection>();
  const injectHistory: Array<{ type: "inject" | "uninject"; ids: string[]; snapshot: Record<string, string> }> = [];
  const tavernEvents = {
    APP_READY: "app_ready",
    SETTINGS_UPDATED: "settings_updated",
    CHAT_CHANGED: "chat_id_changed",
    CHAT_CREATED: "chat_created",
    GENERATION_STARTED: "generation_started",
    GENERATION_AFTER_COMMANDS: "GENERATION_AFTER_COMMANDS",
    MESSAGE_SENT: "message_sent",
    USER_MESSAGE_RENDERED: "user_message_rendered",
    GENERATE_BEFORE_COMBINE_PROMPTS: "generate_before_combine_prompts",
    GENERATION_STOPPED: "generation_stopped",
    GENERATION_ENDED: "generation_ended",
    MESSAGE_RECEIVED: "message_received",
    MESSAGE_SWIPED: "message_swiped",
    MESSAGE_DELETED: "message_deleted",
    MESSAGE_UPDATED: "message_updated",
  };

  let nextSyncResponse: Record<string, unknown> = {
    fact_line: "新回合落地。",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "calm",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: [],
    brief_for_brain: "",
  };
  let syncFetchGate: (() => Promise<void>) | null = null;
  let syncAbortedCount = 0;

  const snapshotInjections = (): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [k, v] of activeInjections.entries()) {
      out[k] = String(v.content || "");
    }
    return out;
  };

  const emit = async (event: string, ...args: any[]) => {
    const list = [...(handlers.get(event) || [])];
    for (const fn of list) {
      await fn(...args);
    }
  };

  const orch = new NdeV5Orchestrator({
    topWindow: {} as any,
    getSTContext: () => ({
      chatId: activeSession.chatId,
      characterId: 0,
      characters: [
        {
          name: activeSession.charName,
          avatar: activeSession.charAvatar,
          description: "雨夜茶馆旧案背景设定。",
        },
      ],
      chat: activeSession.chat,
      chatMetadata: activeSession.chatMetadata,
      eventTypes: tavernEvents,
      saveMetadataDebounced: () => {},
    }),
    eventOn: (ev, fn) => {
      const list = handlers.get(ev) || [];
      list.push(fn);
      handlers.set(ev, list);
    },
    eventOff: (ev, fn) => {
      const list = handlers.get(ev) || [];
      handlers.set(
        ev,
        list.filter((item) => item !== fn)
      );
    },
    tavernEvents,
    injectPrompts: (prompts) => {
      const ids: string[] = [];
      for (const p of prompts) {
        const id = String(p.id || "");
        ids.push(id);
        activeInjections.set(id, {
          id,
          position: typeof p.position === "string" ? p.position : undefined,
          depth: typeof p.depth === "number" ? p.depth : undefined,
          role: typeof p.role === "string" ? p.role : undefined,
          content: String(p.content || ""),
          should_scan: Boolean(p.should_scan),
        });
      }
      injectHistory.push({ type: "inject", ids, snapshot: snapshotInjections() });
    },
    uninjectPrompts: (ids) => {
      for (const id of ids) {
        activeInjections.delete(id);
      }
      injectHistory.push({ type: "uninject", ids: [...ids], snapshot: snapshotInjections() });
    },
    fetchImpl: async (_url, init) => {
      if (syncFetchGate) {
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            syncAbortedCount += 1;
            const err = new Error("Aborted");
            (err as any).name = "AbortError";
            reject(err);
          };
          if (init?.signal?.aborted) {
            onAbort();
            return;
          }
          init?.signal?.addEventListener("abort", onAbort, { once: true });
          syncFetchGate!().then(() => {
            init?.signal?.removeEventListener("abort", onAbort);
            resolve();
          });
        });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(nextSyncResponse) } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    },
  });

  orch.loadStateFromChat();
  orch.bindTavernEvents();
  orch.updateApiSettings({
    ...orch.apiSettings,
    d0PressureMode: "assertive",
    d0WorldbookScan: true,
    brain: {
      ...orch.apiSettings.brain,
      provider: "openai",
      baseUrl: "https://offline.test/v1",
      apiKey: "offline-key",
      model: "offline-brain",
    },
    sync: {
      ...orch.apiSettings.sync,
      provider: "openai",
      baseUrl: "https://offline.test/v1",
      apiKey: "offline-key",
      model: "offline-sync",
    },
  });

  const seedInitializedBoard = (opts?: {
    decelerate?: boolean;
    lastSyncedFloor?: number;
  }) => {
    const floor = opts?.lastSyncedFloor ?? 2;
    orch.state = mergeBrainPayload(
      orch.state,
      {
        arc_wave: { volumeTitle: "雨夜茶馆旧账" },
        director_pitch: "雨夜茶馆暗流涌动，掌柜与旧账线索交错。",
        onstage_direction: "雨声密布，茶馆灯光摇曳，各方试探渐紧。",
        backstage_vault: "掌柜袖内藏着暗红旧账页，门外黑影正待动手。",
        sparks: [
          {
            onstage_spark: "掌柜斟茶时袖口滑出一角暗红旧账页",
            trigger_hint: "续茶或试探时",
          },
          {
            onstage_spark: "门外屋檐下有人轻叩三下木窗",
            trigger_hint: "静默间隙",
            sourceType: "trace",
            sourceId: "窗外暗记",
          },
        ],
      },
      floor,
      true
    ).state;
    orch.state.micro.lastSyncedFloor = floor;
    orch.state.micro.lastTurnCountedFloor = floor;
    const sparkId = orch.state.macro.sparks[0].id;
    if (opts?.decelerate) {
      orch.state.micro.nextD0Action = "decelerate";
      orch.state.micro.nextD0PickIds = [];
      orch.state.micro.nextD0PickId = "";
      orch.state.micro.nextDecelerateLens = "air_aftermath";
      orch.state.micro.nextNonEventAnchor = "热茶氤氲与屋檐雨声里的短暂松弛";
      orch.state.micro.nextDecelerateReason = "上一轮冲突落定，暂留呼吸感";
    } else {
      orch.state.micro.nextD0Action = "pick";
      orch.state.micro.nextD0PickIds = [sparkId];
      orch.state.micro.nextD0PickId = sparkId;
    }
    orch.state = saveFloorCheckpoint(orch.state, floor, 0);
    orch.persistState();
    orch.syncBridgeToTavern(false);
    return { sparkId, traceId: orch.state.macro.sparks[1].id };
  };

  /**
   * Simulates host prompt assembly reading active `injectPrompts` payloads.
   */
  const assemblePromptAtHost = () => {
    const header = activeInjections.get(PROMPT_D0_ID)?.content || "";
    const cues = activeInjections.get(PROMPT_D0_CUES_ID)?.content || "";
    const combined = [header, cues].filter(Boolean).join("\n");
    return {
      header,
      cues,
      combined,
      activeIds: Array.from(activeInjections.keys()).sort(),
      entries: Array.from(activeInjections.values()),
    };
  };

  /**
   * Real SillyTavern normal send sequence:
   *   GENERATION_STARTED("normal") -> GENERATION_AFTER_COMMANDS("normal")
   *   -> sendMessageAsUser (chat.push -> MESSAGE_SENT -> USER_MESSAGE_RENDERED)
   *   -> GENERATE_BEFORE_COMBINE_PROMPTS -> prompt assembly!
   */
  const sendNormalUserMessage = async (
    userText: string,
    options?: {
      omitMessageSent?: boolean;
      omitUserRendered?: boolean;
      omitBeforeCombine?: boolean;
    }
  ) => {
    await emit(tavernEvents.GENERATION_STARTED, "normal", {}, false);
    await emit(tavernEvents.GENERATION_AFTER_COMMANDS, "normal", {}, false);
    activeSession.chat.push({ is_user: true, mes: userText, swipe_id: 0 });
    const userIdx = activeSession.chat.length - 1;
    if (!options?.omitMessageSent) {
      await emit(tavernEvents.MESSAGE_SENT, userIdx);
    }
    if (!options?.omitUserRendered) {
      await emit(tavernEvents.USER_MESSAGE_RENDERED, userIdx);
    }
    if (!options?.omitBeforeCombine) {
      await emit(tavernEvents.GENERATE_BEFORE_COMBINE_PROMPTS, {});
    }
    return {
      userFloor: userIdx,
      assembled: assemblePromptAtHost(),
    };
  };

  const triggerSameFloorGeneration = async (
    genType: "regenerate" | "swipe" | "continue"
  ) => {
    await emit(tavernEvents.GENERATION_STARTED, genType, {}, false);
    await emit(tavernEvents.GENERATION_AFTER_COMMANDS, genType, {}, false);
    await emit(tavernEvents.GENERATE_BEFORE_COMBINE_PROMPTS, {});
    return assemblePromptAtHost();
  };

  const landAssistantMessage = async (
    assistantText: string,
    opts?: { replaceFloor?: number; swipeId?: number; runSyncNow?: boolean }
  ) => {
    if (typeof opts?.replaceFloor === "number" && opts.replaceFloor < activeSession.chat.length) {
      activeSession.chat[opts.replaceFloor] = {
        is_user: false,
        mes: assistantText,
        swipe_id: opts.swipeId ?? 0,
      };
    } else {
      activeSession.chat.push({
        is_user: false,
        mes: assistantText,
        swipe_id: opts?.swipeId ?? 0,
      });
    }
    const asstFloor =
      typeof opts?.replaceFloor === "number" ? opts.replaceFloor : activeSession.chat.length - 1;
    await emit(tavernEvents.MESSAGE_RECEIVED, asstFloor);
    await emit(tavernEvents.GENERATION_ENDED, activeSession.chat.length);
    if (opts?.runSyncNow) {
      await orch.runMicroSync(false);
    }
    return asstFloor;
  };

  const switchChat = async (chatId: string) => {
    const target = sessions.get(chatId);
    assert.ok(target, `Unknown simulated chatId: ${chatId}`);
    activeSession = target;
    await emit(tavernEvents.CHAT_CHANGED, chatId);
  };

  return {
    orch,
    tavernEvents,
    getActiveSession: () => activeSession,
    activeInjections,
    injectHistory,
    emit,
    seedInitializedBoard,
    assemblePromptAtHost,
    sendNormalUserMessage,
    triggerSameFloorGeneration,
    landAssistantMessage,
    switchChat,
    setNextSyncResponse: (obj: Record<string, unknown>) => {
      nextSyncResponse = obj;
    },
    setSyncFetchGate: (gate: (() => Promise<void>) | null) => {
      syncFetchGate = gate;
    },
    getSyncAbortedCount: () => syncAbortedCount,
  };
}

test("P0-1. Normal send: GENERATION_STARTED precedes sendMessageAsUser; injectPrompts, sessionMeta, d0AuditTrail & shownCount align to the current turn with zero double-counting", async () => {
  const sim = createSimulatedSillyTavernHost();
  const { sparkId } = sim.seedInitializedBoard();
  sim.setNextSyncResponse({
    fact_line: "F4 玩家试探账本，掌柜袖口微露暗红账页。",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "calm",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: [sparkId],
    brief_for_brain: "",
  });

  const f3Text = "我轻敲桌面，低声问掌柜这壶茶是不是从城西老仓运来的。";
  const { userFloor, assembled } = await sim.sendNormalUserMessage(f3Text);
  assert.equal(userFloor, 3);

  // Inspect ACTUAL payload handed to injectPrompts at host prompt assembly time
  assert.ok(assembled.activeIds.includes(PROMPT_D0_ID), "Host prompt assembly must receive @D0 header");
  assert.ok(assembled.activeIds.includes(PROMPT_D0_CUES_ID), "Host prompt assembly must receive @D0 cues");
  assert.ok(
    assembled.header.includes('mode="director_push"'),
    "Normal turn without <<<...>>> under assertive mode must inject director_push header"
  );
  assert.ok(
    assembled.cues.includes("暗红旧账页"),
    "Actual injectPrompts cues must contain the staged spark"
  );

  // Audit trail: EXACTLY 1 entry for this turn, updated in-place to floor 4 & F3 text
  assert.equal(sim.orch.state.d0AuditTrail?.length, 1, "Must NOT duplicate d0AuditTrail entry across GENERATION_STARTED + MESSAGE_SENT + USER_MESSAGE_RENDERED");
  const audit = sim.orch.state.d0AuditTrail![0];
  assert.equal(audit.floor, 4, "Target assistant floor must be F4 (not stale F3)");
  assert.equal(audit.genType, "normal");
  assert.equal(audit.userInputExcerpt, f3Text, "Audit must capture F3 actual player input, not stale F1");
  assert.equal(audit.hasExplicitDirectorNote, false);

  // Session user turn length: recorded ONCE for F3 (NOT stale F1, NOT doubled)
  assert.deepEqual(
    sim.orch.state.sessionMeta?.recentUserInputLengths,
    [f3Text.length],
    "recordSessionUserTurn must record F3 length exactly once"
  );

  // Assistant F4 lands and Sync runs -> shownCount increments ONCE on F4 and links to the single audit entry
  await sim.landAssistantMessage(
    "掌柜手腕微微一顿，壶嘴垂下细线般的水流，袖口下露出一角暗红账页。",
    { runSyncNow: true }
  );
  const sparkAfter = sim.orch.state.macro.sparks.find((s) => s.id === sparkId)!;
  assert.equal(sparkAfter.shownCount, 1, "Spark shownCount must increment exactly once for F4");
  assert.equal(sim.orch.state.d0AuditTrail?.length, 1);
  assert.equal(sim.orch.state.d0AuditTrail![0].syncOutcome?.ok, true);
  assert.equal(sim.orch.state.d0AuditTrail![0].syncOutcome?.floor, 4);
  sim.orch.destroy();
});

test("P0-2. Two consecutive turns with different player inputs: zero 1-turn lag across F4 and F6 in actual injectPrompts, audit, sessionMeta & shownCount", async () => {
  const sim = createSimulatedSillyTavernHost();
  const { sparkId } = sim.seedInitializedBoard();
  sim.setNextSyncResponse({
    fact_line: "F4 试探继续。",
    consumed_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "calm",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: [sparkId],
    brief_for_brain: "",
  });

  // Turn 1 (F3 -> F4): Explicit director note <<<...>>> -> yields to subtle advisory_compass in injectPrompts
  const f3Text = "<<<让掌柜先露出破绽>>>我把铜钱拍在柜台上。";
  const turn1 = await sim.sendNormalUserMessage(f3Text);
  assert.equal(turn1.userFloor, 3);
  assert.ok(
    turn1.assembled.header.includes('mode="advisory_compass"'),
    "Turn 1 injectPrompts must immediately reflect F3 <<<...>>> by yielding to advisory_compass"
  );
  assert.ok(!turn1.assembled.header.includes('mode="director_push"'));
  assert.equal(sim.orch.state.d0AuditTrail?.length, 1);
  assert.equal(sim.orch.state.d0AuditTrail![0].floor, 4);
  assert.equal(sim.orch.state.d0AuditTrail![0].userInputExcerpt, f3Text);
  assert.equal(sim.orch.state.d0AuditTrail![0].hasExplicitDirectorNote, true);

  await sim.landAssistantMessage("掌柜脸色微变，下意识按住了袖口里的暗红账页。", { runSyncNow: true });
  assert.equal(sim.orch.state.macro.sparks.find((s) => s.id === sparkId)?.shownCount, 1);

  // Turn 2 (F5 -> F6): Plain normal input WITHOUT <<<...>>> -> MUST NOT inherit stale F3 <<<...>>>!
  const f5Text = "我不动声色地收回手，继续听雨声。";
  const turn2 = await sim.sendNormalUserMessage(f5Text);
  assert.equal(turn2.userFloor, 5);
  assert.ok(
    turn2.assembled.header.includes('mode="director_push"'),
    "Turn 2 injectPrompts must immediately use F5 normal input (director_push), NOT stale F3 <<<...>>>"
  );
  assert.equal(sim.orch.state.d0AuditTrail?.length, 2);
  assert.equal(sim.orch.state.d0AuditTrail![0].floor, 6);
  assert.equal(sim.orch.state.d0AuditTrail![0].userInputExcerpt, f5Text);
  assert.equal(sim.orch.state.d0AuditTrail![0].hasExplicitDirectorNote, false);
  assert.deepEqual(
    sim.orch.state.sessionMeta?.recentUserInputLengths,
    [f3Text.length, f5Text.length],
    "Consecutive turns must record each turn's length once in order"
  );

  await sim.landAssistantMessage("雨声更急，窗外竹影轻晃，掌柜悄悄退回柜台后。", { runSyncNow: true });
  assert.equal(sim.orch.state.macro.sparks.find((s) => s.id === sparkId)?.shownCount, 2);
  sim.orch.destroy();
});

test("P0-3. Explicit director note (<<<...>>>) on current turn immediately overrides assertive pressure in actual injectPrompts payload", async () => {
  const sim = createSimulatedSillyTavernHost();
  sim.seedInitializedBoard();

  // F1 in chat has NO <<<...>>>; F3 introduces <<<...>>>
  const f3Note = "<<<本轮别让掌柜逃走，直接把旧账本摆上台面>>>我伸手拦住他的去路。";
  const { assembled } = await sim.sendNormalUserMessage(f3Note);

  assert.ok(
    assembled.header.includes('mode="advisory_compass"'),
    "Actual injectPrompts header must switch to subtle advisory_compass when F3 contains <<<...>>>"
  );
  assert.ok(
    !assembled.header.includes('mode="director_push"'),
    "Actual injectPrompts header must NOT remain stale director_push from F1"
  );
  assert.equal(sim.orch.state.d0AuditTrail?.length, 1);
  assert.equal(sim.orch.state.d0AuditTrail![0].hasExplicitDirectorNote, true);
  assert.equal(sim.orch.state.d0AuditTrail![0].effectivePressure, "subtle");
  assert.equal(sim.orch.state.d0AuditTrail![0].floor, 4);
  sim.orch.destroy();
});

test("P0-4. Strong action (Tier-2 preemption) on current turn preempts staged decelerate in actual injectPrompts payload before prompt assembly", async () => {
  const sim = createSimulatedSillyTavernHost();
  sim.orch.updateApiSettings({ ...sim.orch.apiSettings, d0PressureMode: "subtle" });
  sim.seedInitializedBoard({ decelerate: true });

  // Before send, staged decelerate is active; F1 was calm ("我推门落座...")
  const beforeSend = sim.assemblePromptAtHost();
  assert.ok(
    beforeSend.header.includes('mode="decelerate"'),
    "Pre-send baseline must carry staged decelerate guidance"
  );
  assert.ok(
    beforeSend.activeIds.includes(PROMPT_D0_CUES_ID),
    "Pre-send decelerate baseline carries staged cues anchor"
  );

  // Now player sends a strong-action preemption message on F3
  const f3Strong = "[直接推进] 别停顿了，直接切入门外黑影撞门闯入！";
  const { assembled } = await sim.sendNormalUserMessage(f3Strong);

  // Under decelerate_preempted, injectPrompts MUST replace mode="decelerate" with preemption advisory_compass
  // and uninject stale PROMPT_D0_CUES_ID before host prompt assembly!
  assert.deepEqual(
    assembled.activeIds,
    [PROMPT_D0_ID],
    "Actual injectPrompts must uninject stale decelerate cues and keep only the preempted advisory header"
  );
  assert.ok(
    assembled.header.includes('mode="advisory_compass"') &&
      assembled.header.includes("原降速建议已自动退让失效"),
    "Actual injectPrompts header must reflect Tier-2 strong-action preemption of F3"
  );
  assert.ok(
    !assembled.header.includes('mode="decelerate"'),
    "Actual injectPrompts must NOT retain stale F1 decelerate mode"
  );
  assert.equal(sim.orch.state.d0AuditTrail?.length, 1);
  const audit = sim.orch.state.d0AuditTrail![0];
  assert.equal(audit.floor, 4);
  assert.equal(audit.stageMode, "decelerate_preempted");
  assert.ok(audit.suppressionReasons.includes("decelerate_preempted_by_strong_action"));
  assert.equal(audit.userInputExcerpt, f3Strong);
  sim.orch.destroy();
});

test("P0-5. Regenerate (genType='regenerate'): no MESSAGE_SENT, aborts in-flight Sync, compiles on existing user message, injects @D0 without duplicating sessionMeta", async () => {
  const sim = createSimulatedSillyTavernHost();
  sim.seedInitializedBoard();

  // Start an in-flight Sync on F2 and hold it open
  let releaseGate!: () => void;
  sim.setSyncFetchGate(
    () =>
      new Promise<void>((resolve) => {
        releaseGate = resolve;
      })
  );
  const inFlightSync = sim.orch.runMicroSync(true);
  await new Promise((r) => setTimeout(r, 10));

  const assembled = await sim.triggerSameFloorGeneration("regenerate");
  releaseGate?.();
  await inFlightSync;

  assert.equal(sim.getSyncAbortedCount(), 1, "Regenerate must immediately abort in-flight Sync");
  assert.ok(assembled.activeIds.includes(PROMPT_D0_ID), "Regenerate must inject @D0 before prompt assembly");
  assert.ok(assembled.cues.includes("暗红旧账页"));
  assert.equal(sim.orch.state.d0AuditTrail?.length, 1);
  assert.equal(sim.orch.state.d0AuditTrail![0].genType, "regenerate");
  assert.equal(sim.orch.state.d0AuditTrail![0].floor, 2, "Regenerate targets existing assistant floor F2");
  assert.deepEqual(
    sim.orch.state.sessionMeta?.recentUserInputLengths || [],
    [],
    "Regenerate must NOT record a new user turn in sessionMeta"
  );
  sim.orch.destroy();
});

test("P0-6. Swipe (genType='swipe'): no MESSAGE_SENT, preserves same-floor target, mints distinct generationId and injects @D0 cleanly", async () => {
  const sim = createSimulatedSillyTavernHost();
  sim.seedInitializedBoard();

  // First normal turn F3 -> F4
  await sim.sendNormalUserMessage("我把茶钱放在桌上，问他昨夜谁来过。");
  await sim.landAssistantMessage("掌柜摇了摇头，说昨夜无人登门。", { runSyncNow: true });
  assert.equal(sim.orch.state.d0AuditTrail?.length, 1);
  const f4Gen1Id = sim.orch.state.d0AuditTrail![0].generationId;
  const userLengthsAfterF3 = [...(sim.orch.state.sessionMeta?.recentUserInputLengths || [])];

  // Now user swipes F4 -> GENERATION_STARTED("swipe"), NO MESSAGE_SENT
  const swipeAssembled = await sim.triggerSameFloorGeneration("swipe");
  assert.ok(swipeAssembled.activeIds.includes(PROMPT_D0_ID), "Swipe must inject @D0 before prompt assembly");
  assert.equal(sim.orch.state.d0AuditTrail?.length, 2, "Swipe mints a distinct attempt entry");
  const swipeAudit = sim.orch.state.d0AuditTrail![0];
  assert.notEqual(swipeAudit.generationId, f4Gen1Id);
  assert.equal(swipeAudit.genType, "swipe");
  assert.equal(swipeAudit.floor, 4, "Swipe must target existing assistant floor F4");
  assert.deepEqual(
    sim.orch.state.sessionMeta?.recentUserInputLengths,
    userLengthsAfterF3,
    "Swipe must NOT double-record user input length"
  );

  // Land Swipe 1 and verify Sync back-links to swipeAudit (not f4Gen1Id)
  await sim.landAssistantMessage("掌柜神色一凛，压低声音提起昨夜戴斗笠的访客。", {
    replaceFloor: 4,
    swipeId: 1,
    runSyncNow: true,
  });
  const linkedSwipe = sim.orch.state.d0AuditTrail!.find((e) => e.generationId === swipeAudit.generationId);
  assert.equal(linkedSwipe?.syncOutcome?.ok, true);
  assert.equal(linkedSwipe?.syncOutcome?.swipeId, 1);
  sim.orch.destroy();
});

test("P0-7. Native Continue (genType='continue'): no MESSAGE_SENT, targets same assistant floor, injects @D0, zero user-turn accounting", async () => {
  const sim = createSimulatedSillyTavernHost();
  sim.seedInitializedBoard();

  const assembled = await sim.triggerSameFloorGeneration("continue");
  assert.ok(assembled.activeIds.includes(PROMPT_D0_ID), "Native Continue must inject @D0");
  assert.equal(sim.orch.state.d0AuditTrail?.length, 1);
  assert.equal(sim.orch.state.d0AuditTrail![0].genType, "continue");
  assert.equal(sim.orch.state.d0AuditTrail![0].floor, 2, "Native Continue targets existing assistant floor F2");
  assert.deepEqual(
    sim.orch.state.sessionMeta?.recentUserInputLengths || [],
    [],
    "Native Continue must NOT record a user turn"
  );
  sim.orch.destroy();
});

test("P0-8. Manual typed '继续': treated as a real normal send (not native continue), reconciles away prior turn's <<<...>>> in actual injectPrompts", async () => {
  const sim = createSimulatedSillyTavernHost();
  sim.seedInitializedBoard();

  // Suppose F1 had <<<...>>> so stale F1 would wrongly force subtle advisory_compass!
  sim.getActiveSession().chat[1].mes = "<<<不要推进冲突>>>我静坐喝茶。";

  const { userFloor, assembled } = await sim.sendNormalUserMessage("继续");
  assert.equal(userFloor, 3);
  assert.ok(
    assembled.header.includes('mode="director_push"'),
    "Manual typed '继续' must reconcile to F3 ('继续') and NOT inherit stale F1 <<<...>>>"
  );
  assert.equal(sim.orch.state.d0AuditTrail?.length, 1);
  const audit = sim.orch.state.d0AuditTrail![0];
  assert.equal(audit.genType, "normal", "Manual typed '继续' is a normal send, NOT genType='continue'");
  assert.equal(audit.floor, 4, "Manual typed '继续' advances to F4");
  assert.equal(audit.hasExplicitDirectorNote, false);
  assert.equal(audit.userInputExcerpt, "继续");
  assert.deepEqual(
    sim.orch.state.sessionMeta?.recentUserInputLengths,
    [2],
    "Manual typed '继续' must record length 2 exactly once"
  );
  sim.orch.destroy();
});

test("P0-9. Cancelled generation (GENERATION_STOPPED): pre-send & mid-stream cancellations cannot pollute or overwrite a subsequent generation", async () => {
  const sim = createSimulatedSillyTavernHost();
  const { sparkId } = sim.seedInitializedBoard();

  // Make F1 carry <<<...>>> so provisional GENERATION_STARTED would see stale subtle mode
  sim.getActiveSession().chat[1].mes = "<<<旧轮纸条>>>旧轮发言";

  // (9a) Cancel BEFORE sendMessageAsUser: GENERATION_STARTED -> GENERATION_STOPPED
  await sim.emit(sim.tavernEvents.GENERATION_STARTED, "normal", {}, false);
  await sim.emit(sim.tavernEvents.GENERATION_STOPPED);

  // Provisional un-sent audit entry must be cleaned, sessionMeta untouched, baseline injectPrompts restored
  assert.equal(sim.orch.state.d0AuditTrail?.length || 0, 0, "Pre-send cancelled generation must not leave phantom stale-F1 audit entry");
  assert.deepEqual(sim.orch.state.sessionMeta?.recentUserInputLengths || [], []);
  assert.ok(
    sim.assemblePromptAtHost().header.includes('mode="director_push"'),
    "Baseline injectPrompts should be restored after pre-send abort"
  );

  // A stray late MESSAGE_SENT after GENERATION_STOPPED must be ignored completely!
  sim.getActiveSession().chat.push({ is_user: true, mes: "<<<迟到幽灵消息>>>", swipe_id: 0 });
  await sim.emit(sim.tavernEvents.MESSAGE_SENT, 3);
  assert.equal(sim.orch.state.d0AuditTrail?.length || 0, 0, "Stray MESSAGE_SENT after GENERATION_STOPPED must NOT create or mutate audit");
  // Remove that hypothetical stray message before testing (9b)
  sim.getActiveSession().chat.pop();

  // (9b) Cancel AFTER sendMessageAsUser (mid-stream stop), then user sends a brand-new message F4
  const cancelledTurn = await sim.sendNormalUserMessage("<<<取消轮指令>>>我刚开口又停下。");
  assert.equal(cancelledTurn.userFloor, 3);
  assert.ok(cancelledTurn.assembled.header.includes('mode="advisory_compass"'));
  assert.equal(sim.orch.state.d0AuditTrail?.length, 1);
  const cancelledAuditId = sim.orch.state.d0AuditTrail![0].generationId;
  await sim.emit(sim.tavernEvents.GENERATION_STOPPED);

  // Now user sends a brand-new F4 normal message (without <<<...>>>)
  const freshTurn = await sim.sendNormalUserMessage("我直接推开后厨木门往里看去。");
  assert.equal(freshTurn.userFloor, 4);
  assert.ok(
    freshTurn.assembled.header.includes('mode="director_push"'),
    "Subsequent normal generation must use F4's actual input and NOT be overwritten by cancelled F3"
  );
  assert.equal(sim.orch.state.d0AuditTrail?.length, 2);
  const freshAudit = sim.orch.state.d0AuditTrail![0];
  assert.notEqual(freshAudit.generationId, cancelledAuditId);
  assert.equal(freshAudit.floor, 5);
  assert.equal(freshAudit.hasExplicitDirectorNote, false);
  assert.equal(freshAudit.userInputExcerpt, "我直接推开后厨木门往里看去。");
  // F3 was recorded once, F4 recorded once — zero double-counting of F3 on F4's GENERATION_STARTED!
  assert.deepEqual(
    sim.orch.state.sessionMeta?.recentUserInputLengths,
    ["<<<取消轮指令>>>我刚开口又停下。".length, "我直接推开后厨木门往里看去。".length]
  );

  // F5 assistant lands -> Sync back-links to freshAudit (NOT cancelledAuditId), shownCount increments ONCE
  await sim.landAssistantMessage("后厨灯火未灭，掌柜正匆忙收起桌上的暗红账页。", { runSyncNow: true });
  assert.equal(sim.orch.state.macro.sparks.find((s) => s.id === sparkId)?.shownCount, 1);
  assert.equal(
    sim.orch.state.d0AuditTrail!.find((e) => e.generationId === cancelledAuditId)?.syncOutcome,
    undefined,
    "Cancelled generation audit must NOT receive Sync outcome from the subsequent turn"
  );
  assert.equal(
    sim.orch.state.d0AuditTrail!.find((e) => e.generationId === freshAudit.generationId)?.syncOutcome?.ok,
    true
  );
  sim.orch.destroy();
});

test("P0-10. Chat switch (CHAT_CHANGED) mid-lifecycle: stray MESSAGE_SENT / USER_MESSAGE_RENDERED from Chat A cannot pollute Chat B", async () => {
  const sessionA: SimChatSession = {
    chatId: "chat_A_tea",
    charName: "掌柜",
    charAvatar: "tea.png",
    chat: [
      { is_user: false, mes: "茶馆开场。", swipe_id: 0 },
      { is_user: true, mes: "坐下喝茶。", swipe_id: 0 },
      { is_user: false, mes: "掌柜斟茶。", swipe_id: 0 },
    ],
    chatMetadata: {},
  };
  const sessionB: SimChatSession = {
    chatId: "chat_B_harbor",
    charName: "船长",
    charAvatar: "harbor.png",
    chat: [
      { is_user: false, mes: "雾港码头开场。", swipe_id: 0 },
      { is_user: true, mes: "登上旧货轮。", swipe_id: 0 },
      { is_user: false, mes: "船长靠在船舷边打量你。", swipe_id: 0 },
    ],
    chatMetadata: {},
  };
  const sim = createSimulatedSillyTavernHost([sessionA, sessionB]);
  sim.seedInitializedBoard();

  // Initialize Chat B separately and save to Chat B metadata
  await sim.switchChat("chat_B_harbor");
  sim.orch.state = mergeBrainPayload(
    sim.orch.state,
    {
      arc_wave: { volumeTitle: "雾港旧船" },
      director_pitch: "雾港货轮走私疑云。",
      onstage_direction: "海雾沉沉，汽笛低鸣。",
      backstage_vault: "船舱暗格藏着密封铁箱。",
      sparks: [{ onstage_spark: "水手匆忙抬过一只滴水的密封铁箱", trigger_hint: "甲板交谈时" }],
    },
    2,
    true
  ).state;
  sim.orch.state.micro.lastSyncedFloor = 2;
  sim.orch.state.micro.nextD0Action = "pick";
  sim.orch.state.micro.nextD0PickIds = [sim.orch.state.macro.sparks[0].id];
  sim.orch.state = saveFloorCheckpoint(sim.orch.state, 2, 0);
  sim.orch.persistState();

  // Switch back to Chat A and begin a normal generation (before sendMessageAsUser)
  await sim.switchChat("chat_A_tea");
  await sim.emit(sim.tavernEvents.GENERATION_STARTED, "normal", {}, false);

  // User switches to Chat B BEFORE MESSAGE_SENT fires!
  await sim.switchChat("chat_B_harbor");
  const chatBAuditBefore = sim.orch.state.d0AuditTrail?.length || 0;
  const chatBInjectBefore = sim.assemblePromptAtHost().combined;
  assert.ok(chatBInjectBefore.includes("密封铁箱"), "Chat B baseline injectPrompts must reflect Chat B's own spark");

  // Stray MESSAGE_SENT + USER_MESSAGE_RENDERED arrive after switching to Chat B
  sessionB.chat.push({ is_user: true, mes: "<<<跨聊幽灵输入>>>", swipe_id: 0 });
  await sim.emit(sim.tavernEvents.MESSAGE_SENT, 3);
  await sim.emit(sim.tavernEvents.USER_MESSAGE_RENDERED, 3);

  assert.equal(
    sim.orch.state.d0AuditTrail?.length || 0,
    chatBAuditBefore,
    "Stray MESSAGE_SENT after CHAT_CHANGED must NOT write an audit entry into Chat B"
  );
  assert.equal(
    sim.assemblePromptAtHost().combined,
    chatBInjectBefore,
    "Chat B injectPrompts must remain completely untouched by Chat A's invalidated generation"
  );
  assert.deepEqual(
    sim.orch.state.sessionMeta?.recentUserInputLengths || [],
    [],
    "Chat B sessionMeta must not record stray cross-chat input"
  );
  sim.orch.destroy();
});

test("P0-Bonus: Delete-floor rewrite uses NEW F3 text for AV_RW anchor, USER_MESSAGE_RENDERED-only host still reconciles, and missed-swipe guard on GENERATION_STARTED still holds", async () => {
  // 1) Delete F3/F4 then normal-send a rewrite F3 -> AV_RW anchor must use F3 (not stale F1!)
  const sim = createSimulatedSillyTavernHost();
  sim.seedInitializedBoard();
  sim.getActiveSession().chat.push(
    { is_user: true, mes: "旧分支行动", swipe_id: 0 },
    { is_user: false, mes: "旧分支结果", swipe_id: 0 }
  );
  // Simulate deleting F3 and F4 back to F2
  sim.getActiveSession().chat.splice(3, 2);
  await sim.emit(sim.tavernEvents.MESSAGE_DELETED);
  assert.equal(sim.orch.state.sessionMeta?.lastDeletedFloor, 2);

  // Send rewrite F3 using USER_MESSAGE_RENDERED-only (simulating a host without MESSAGE_SENT)
  const rewriteText = "我改主意不进茶馆了，转身沿小巷去城西药铺打听账房下落。";
  const res = await sim.sendNormalUserMessage(rewriteText, { omitMessageSent: true });
  assert.equal(res.userFloor, 3);
  assert.equal(sim.orch.state.d0AuditTrail?.length, 1);
  assert.equal(sim.orch.state.d0AuditTrail![0].userInputExcerpt, rewriteText);
  assert.equal(sim.orch.state.d0AuditTrail![0].floor, 4);
  assert.equal(
    sim.orch.state.sessionMeta?.lastDeletedFloor,
    undefined,
    "lastDeletedFloor must be consumed by the actual F3 rewrite (not stale F1)"
  );
  assert.ok(
    (sim.orch.state.sessionMeta?.avoidanceAnchors || []).some((a) => a.id.startsWith("AV_RW_3_")),
    "Avoidance anchor must be stamped on F3 (the real rewrite floor), not stale F2/F1"
  );
  assert.deepEqual(sim.orch.state.sessionMeta?.recentUserInputLengths, [rewriteText.length]);

  // 2) Silent missed MESSAGE_SWIPED rollback at GENERATION_STARTED + real F3 send afterward
  sim.orch.state = applySyncResult(
    sim.orch.state,
    {
      fact_line: "F2 Swipe0 掌柜沉默不语",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "calm",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    2,
    0
  ).state;
  sim.orch.state = saveFloorCheckpoint(sim.orch.state, 2, 0);
  sim.orch.state = applySyncResult(
    sim.orch.state,
    {
      fact_line: "F2 Swipe1 掌柜当场摊牌",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      intensity: "calm",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    2,
    1
  ).state;
  sim.orch.state = saveFloorCheckpoint(sim.orch.state, 2, 1);
  // Pop F3 so chat ends at F2, and silently flip F2 swipe_id back to 0 without MESSAGE_SWIPED
  sim.getActiveSession().chat.pop();
  sim.getActiveSession().chat[2].swipe_id = 0;
  sim.getActiveSession().chatMetadata[METADATA_STATE_KEY] = JSON.parse(JSON.stringify(sim.orch.state));

  const afterSilentSwipe = await sim.sendNormalUserMessage("<<<轻描淡写>>>我继续喝茶不追问。");
  assert.ok(
    sim.orch.state.micro.recentFacts.some((f) => f.fact.includes("Swipe0")),
    "GENERATION_STARTED must still catch silent swipe mismatch and roll back to Swipe 0"
  );
  assert.ok(!sim.orch.state.micro.recentFacts.some((f) => f.fact.includes("Swipe1")));
  assert.ok(
    afterSilentSwipe.assembled.header.includes('mode="advisory_compass"'),
    "After silent-swipe rollback on GENERATION_STARTED, MESSAGE_SENT must still reconcile F3's <<<...>>> into injectPrompts"
  );
  sim.orch.destroy();
});
