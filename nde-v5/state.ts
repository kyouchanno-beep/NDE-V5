import type {
  ApiSettings,
  BrainUpdatePayload,
  FloorCheckpoint,
  MacroBoard,
  MicroLedger,
  NdeV5State,
  SparkItem,
  SyncCheckResult,
  TidalPhase,
  UiConfig,
} from "./types";

export const SLOT_CAPS = {
  MAX_THREADS: 3,
  MAX_CHARACTER_ARCS: 4,
  MAX_ACTIVE_SEEDS: 4,
  MAX_ACTIVE_CLOCKS: 3,
  MAX_AVAILABLE_SPARKS: 6,
  MAX_COLD_MILESTONES: 36,
  MAX_TENSION_HISTORY: 8,
  MAX_RECENT_FACTS: 48,
  MAX_CHECKPOINTS: 20,
  MAX_DEBUG_LOGS: 16,
  MAX_WRITERS_MESSAGES: 24,
  SPARK_COLD_THRESHOLD: 4,
  MAX_REJECTED_DRAFTS: 6,
  MAX_IMPROV_SEEDS: 10,
  FERMENTATION_LOCK_TURNS: 3,
  BLUEPRINT_MAX_LIFESPAN: 12,
  MAX_PLANTED_TRACES: 32,
  /** Floor delta values (1 dialogue round = user + assistant = +2 floors in SillyTavern chat[]) */
  AMBIENT_TRACE_COOLDOWN_TURNS: 4,
  AMBIENT_TRACE_RESTAGE_GAP: 4,
  AMBIENT_TRACE_MAX_STAGINGS: 2,
  AMBIENT_TRACE_ANCHOR_GRACE_TURNS: 4,
} as const;

export function createDefaultApiSettings(): ApiSettings {
  return {
    brain: {
      provider: "openai",
      proxyMode: "auto",
      antiRefusalMode: "tool_armor",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      model: "",
      customHeaders: "",
      temperature: 0.7,
      maxTokens: 24576,
    },
    sync: {
      provider: "openai",
      proxyMode: "auto",
      antiRefusalMode: "off",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      model: "",
      customHeaders: "",
      temperature: 0.15,
      maxTokens: 4096,
    },
    brainTriggerMode: "auto",
    brainCooldownTurns: 5,
    maxCallsPerMinute: 6,
    brainContextTokenBudget: 100_000,
    injectDepth: 0,
    injectRole: "system",
    customProseTags: "",
    customStripTags: "",
    externalMemoryBridge: true,
  };
}

export function createDefaultUiConfig(): UiConfig {
  return {
    dockMode: "edge",
    edgeSide: "right",
    edgeTop: 220,
    panelLeft: null,
    panelTop: null,
    panelOpen: false,
    activeTab: "play",
    theme: "obsidian",
    d0ViewMode: "readable",
    settingsSection: "appearance",
  };
}

/**
 * Generates a deterministic, URL/header-safe 8-char session suffix unique per chat
 * and stable across reloads within the same chat.
 */
export function deriveChatSessionId(chatBindingKey: string): string {
  const src = String(chatBindingKey || "").trim();
  if (!src || src.startsWith("default_chat::")) {
    const rand = Math.floor(Math.random() * 0xffffffff)
      .toString(36)
      .padStart(7, "0")
      .slice(0, 7);
    return `c${rand}`;
  }
  let h1 = 2166136261;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ (c + i), 2246822519);
  }
  const partA = (h1 >>> 0).toString(36).padStart(4, "0").slice(0, 4);
  const partB = (h2 >>> 0).toString(36).padStart(4, "0").slice(0, 4);
  return `${partA}${partB}`;
}

export function createDefaultMacroBoard(): MacroBoard {
  return {
    initialized: false,
    initializedAtFloor: -1,
    lastBrainFloor: -1,
    genreDNA: {
      primaryAxis: "待开卷解码",
      secondaryAxis: "待开卷解码",
      dramaCeiling: "moderate",
      toneGuardrail: "忠于原卡底色与人物生命重力",
      loreRichness: "medium",
    },
    arcWave: {
      volumeNumber: 1,
      volumeTitle: "第一卷（待开卷）",
      dramaticQuestion: "",
      tidalPhase: "seeding",
      readinessNotes: "",
      nextHorizonHint: "",
      nonSpoilerGuard: "",
    },
    coldMilestones: [],
    // @legacy V5.0 structured board compatibility (kept empty in V5.1+ natural-prose protocol; zero runtime overhead)
    threads: [],
    characterArcs: [],
    seeds: [],
    clocks: [],
    sparks: [],
    pacingNote: "",
    directorPitch: "",
    onstageDirection: "",
    backstageVault: "",
    latestBrainNotes: "",
    isolationAxis: "spatial",
    rejectedDrafts: [],
    pendingRejectedReplan: false,
    appliedDirectivesSig: "",
    ambientTrace: null,
    plantedTraces: [],
    volumeStartFloor: -1,
  };
}

export function computeDirectivesSig(directives: NdeV5State["directives"] | undefined): string {
  return (Array.isArray(directives) ? directives : [])
    .filter((d) => d && d.enabled && String(d.text || "").trim())
    .map((d) => String(d.text).trim())
    .sort()
    .join("\n---\n");
}

export function createDefaultMicroLedger(): MicroLedger {
  return {
    lastSyncedFloor: -1,
    lastSummaryFloor: -1,
    turnsSinceBrain: 0,
    inWorldTimeAnchor: "",
    mvuSnapshot: "",
    tensionHistory: [],
    recentFacts: [],
    pendingTopologyChange: false,
    topologyChangeReason: "",
    activatedWorldbookKeys: [],
    partnerFieldNote: "",
    partnerFieldNoteFloor: -1,
    staleOnstageDirection: false,
    improvSeeds: [],
    proseLoopStreak: 0,
    topicShiftStreak: 0,
    lastPartnerWakeDecision: "no",
    lastPartnerWakeReason: "",
    nextD0Action: "auto",
    nextD0PickId: "",
    nextD0PickIds: [],
    nextD0Reason: "",
    lastControllerRenderSig: "",
    lastControllerTitles: [],
    lastControllerSkeleton: "",
    externalMemorySources: [],
    lastTraceLandedFloor: -1,
    ambientTraceReady: false,
  };
}

/**
 * Strips repeated/nested volume prefixes (`第1卷「第1卷「...」`) and unbalanced quotes/brackets
 * while preserving the default uninitialized placeholder `"第一卷（待开卷）"`.
 */
export function normalizeVolumeTitle(raw: string): string {
  let s = String(raw || "").trim();
  if (!s) return "";
  if (s === "第一卷（待开卷）") return s;

  for (let i = 0; i < 6; i++) {
    const prev = s;
    // Strip wrapping or dangling quotes/brackets
    s = s.replace(/^[「『《【"'“”]+\s*/, "").replace(/\s*[」』》】"'“”]+$/, "").trim();
    // Strip leading `新卷：` or `第X卷` prefix when actual title text follows
    const newVolStripped = s.replace(/^(?:[\[【]?\s*新卷\s*[\]】]?\s*[:：·\-]?\s*)/, "").trim();
    if (newVolStripped && newVolStripped !== s) {
      s = newVolStripped;
      continue;
    }
    const volPrefixStripped = s
      .replace(/^第\s*[0-9一二三四五六七八九十百千两]+\s*[卷章幕回部]\s*(?:[:：·\-]\s*)?/, "")
      .trim();
    if (
      volPrefixStripped &&
      volPrefixStripped !== s &&
      !/^[（(]?待开卷[）)]?$/.test(volPrefixStripped)
    ) {
      s = volPrefixStripped;
      continue;
    }
    if (s === prev) break;
  }
  return s.replace(/^[「『《【"'“”]+|[」』》】"'“”]+$/g, "").trim();
}

export function createDefaultState(chatBindingKey = ""): NdeV5State {
  return {
    version: "5.0",
    enabled: true,
    chatBindingKey,
    chatSessionId: deriveChatSessionId(chatBindingKey),
    updatedAt: 0,
    macro: createDefaultMacroBoard(),
    micro: createDefaultMicroLedger(),
    directives: [],
    checkpoints: [],
    writersRoom: [],
    usage: {
      brainCalls: 0,
      syncCalls: 0,
      writersRoomCalls: 0,
      estimatedPromptTokens: 0,
      estimatedCompletionTokens: 0,
      recentCallTimestamps: [],
    },
    debugLogs: [],
  };
}

export function clonePlain<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * Produces a lightweight backup mirror for SillyTavern `data/settings.json` (`extensionSettings`)
 * and `localStorage`: keeps the full narrative board, micro ledger, directives, and writers' room,
 * while stripping bulky floor checkpoints and raw debug payloads to prevent bloating settings.json.
 */
export function buildSlimBackupState(state: NdeV5State): NdeV5State {
  const slim = clonePlain(state);
  slim.checkpoints = [];
  slim.debugLogs = [];
  return slim;
}

/**
 * Selects the freshest valid state across SillyTavern's 3 persistence layers:
 * 1) `chatMetadata` (`data/chats/*.jsonl`) — primary authoritative source (with checkpoints & logs)
 * 2) `extensionSettings` (`data/settings.json`) — server-side slim backup
 * 3) `localStorage` — local browser slim cache
 * Strictly matches exact `bindingKey` for backup layers so branches never pull another chat's state.
 */
export function selectBestLoadedStateCandidate(params: {
  metaCand: Partial<NdeV5State> | null | undefined;
  extCand: Partial<NdeV5State> | null | undefined;
  localCand: Partial<NdeV5State> | null | undefined;
  bindingKey: string;
}): Partial<NdeV5State> | null {
  const { metaCand, extCand, localCand, bindingKey } = params;
  const isValid = (c: unknown): c is Partial<NdeV5State> =>
    Boolean(c && typeof c === "object" && (c as Partial<NdeV5State>).version === "5.0");

  const validMeta = isValid(metaCand) ? metaCand : null;
  const validExt =
    isValid(extCand) && (!extCand.chatBindingKey || extCand.chatBindingKey === bindingKey)
      ? extCand
      : null;
  const validLocal =
    isValid(localCand) && (!localCand.chatBindingKey || localCand.chatBindingKey === bindingKey)
      ? localCand
      : null;

  // If metaCand belongs to a DIFFERENT chatBindingKey (a freshly forked branch), prefer
  // exact-key backup only if it exists; otherwise return metaCand so reconcileLoadedChatState runs branch isolation!
  const metaMatchesKey = Boolean(
    validMeta && (!validMeta.chatBindingKey || validMeta.chatBindingKey === bindingKey)
  );
  if (validMeta && !metaMatchesKey) {
    if (validExt || validLocal) {
      const backups = [validExt, validLocal].filter((x): x is Partial<NdeV5State> => Boolean(x));
      backups.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
      return backups[0];
    }
    return validMeta;
  }

  const sameChatCands = [validMeta, validExt, validLocal].filter(
    (x): x is Partial<NdeV5State> => Boolean(x)
  );
  if (sameChatCands.length === 0) return null;

  // Rank by: initialized/has-data first, then newest updatedAt, then metaCand tie-breaker (has full checkpoints/logs)
  const hasData = (c: Partial<NdeV5State>) =>
    Boolean(
      c.macro?.initialized ||
        (Array.isArray(c.directives) && c.directives.length > 0) ||
        (Array.isArray(c.writersRoom) && c.writersRoom.length > 0)
    );

  sameChatCands.sort((a, b) => {
    const aHas = hasData(a) ? 1 : 0;
    const bHas = hasData(b) ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    const diff = Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
    if (diff !== 0) return diff;
    return (a === validMeta ? -1 : 0) - (b === validMeta ? -1 : 0);
  });

  const winner = clonePlain(sameChatCands[0]);
  // If slim backup won due to a newer timestamp, still preserve full checkpoints/debugLogs from chatMetadata
  if (validMeta && winner !== validMeta) {
    if ((!winner.checkpoints || winner.checkpoints.length === 0) && Array.isArray(validMeta.checkpoints)) {
      winner.checkpoints = clonePlain(validMeta.checkpoints);
    }
    if ((!winner.debugLogs || winner.debugLogs.length === 0) && Array.isArray(validMeta.debugLogs)) {
      winner.debugLogs = clonePlain(validMeta.debugLogs);
    }
  }
  return winner;
}

export function enforceSlotCaps(macro: MacroBoard): MacroBoard {
  const next = clonePlain(macro);

  // @legacy V5.0 compatibility caps (threads/characterArcs/seeds/clocks stay empty on fresh V5.1+ chats)
  // Active threads capped to MAX_THREADS (keep active first, then dormant)
  const activeThreads = next.threads.filter((t) => t.status === "active");
  const dormantThreads = next.threads.filter((t) => t.status === "dormant");
  next.threads = [...activeThreads, ...dormantThreads].slice(0, SLOT_CAPS.MAX_THREADS);

  // Character arcs capped
  next.characterArcs = next.characterArcs.slice(0, SLOT_CAPS.MAX_CHARACTER_ARCS);

  // Active (non-retired, non-anchored) seeds capped
  const liveSeeds = next.seeds.filter((s) => s.stage !== "retired" && s.stage !== "anchored");
  next.seeds = liveSeeds.slice(0, SLOT_CAPS.MAX_ACTIVE_SEEDS);

  // Active (non-resolved) clocks capped
  const liveClocks = next.clocks.filter((c) => c.status !== "resolved");
  next.clocks = liveClocks.slice(0, SLOT_CAPS.MAX_ACTIVE_CLOCKS);

  // Available sparks capped (keep load_bearing first, then ready > brewing > casual, freshest first)
  const rank: Record<SparkItem["urgency"], number> = { ready: 3, brewing: 2, casual: 1 };
  const available = next.sparks
    .filter((s) => s.status === "available")
    .sort(
      (a, b) =>
        (b.engagement === "load_bearing" ? 1 : 0) - (a.engagement === "load_bearing" ? 1 : 0) ||
        rank[b.urgency] - rank[a.urgency] ||
        b.createdFloor - a.createdFloor
    )
    .slice(0, SLOT_CAPS.MAX_AVAILABLE_SPARKS);
  const consumedRecent = next.sparks.filter((s) => s.status === "consumed").slice(-6);
  next.sparks = [...available, ...consumedRecent];

  // Cold milestones capped (keep oldest anchor + latest ones if ever exceeds 24)
  if (next.coldMilestones.length > SLOT_CAPS.MAX_COLD_MILESTONES) {
    next.coldMilestones = next.coldMilestones.slice(-SLOT_CAPS.MAX_COLD_MILESTONES);
  }

  // Confirmed planted ambient traces capped
  if (Array.isArray(next.plantedTraces) && next.plantedTraces.length > SLOT_CAPS.MAX_PLANTED_TRACES) {
    next.plantedTraces = next.plantedTraces.slice(-SLOT_CAPS.MAX_PLANTED_TRACES);
  }

  return next;
}

export function applySyncResult(
  state: NdeV5State,
  sync: SyncCheckResult,
  floor: number,
  swipeId = 0
): { state: NdeV5State; retiredColdIds: string[] } {
  const next = clonePlain(state);
  const isSameFloorRerun = floor >= 0 && floor === state.micro.lastSyncedFloor;
  const consumedSet = new Set(sync.consumed_spark_ids || []);
  const engagedSet = new Set(sync.engaged_spark_ids || []);
  const expiredSet = new Set(sync.expired_spark_ids || []);
  const coldExplicitSet = new Set(sync.cold_spark_ids || []);
  // @legacy V5.0 sync compatibility fields (not emitted by V5.1+ 14-field Partner prompt; retained for V5.0 saves/tests)
  const leakedSet = new Set(sync.leaked_spark_ids || []);
  const plantedSet = new Set(sync.planted_seed_ids || []);
  const echoedSet = new Set(sync.echoed_seed_ids || []);
  const anchoredSet = new Set(sync.anchored_seed_ids || []);
  const hasActiveProgressThisTurn = consumedSet.size > 0 || engagedSet.size > 0;

  const retiredColdIds: string[] = [];

  // 1. Mark consumed, expired (time/scene window passed — overrides even unshown reserves & stale walls),
  //    load-bearing (承重墙), cold (废铁), or @legacy leak-suspended (绝不改字) sparks
  for (const sp of next.macro.sparks) {
    if (consumedSet.has(sp.id)) {
      sp.status = "consumed";
      continue;
    }
    if (expiredSet.has(sp.id) && sp.status === "available") {
      sp.status = "expired";
      sp.engagement = "cold";
      retiredColdIds.push(sp.id);
      continue;
    }
    if (engagedSet.has(sp.id)) {
      const wasAlreadyLoadBearing = sp.engagement === "load_bearing" && (sp.engagedTurns || 0) > 0;
      sp.engagement = "load_bearing";
      if (!isSameFloorRerun || !wasAlreadyLoadBearing) {
        sp.engagedTurns = (sp.engagedTurns || 0) + 1;
      }
    } else {
      if (sp.engagement === "load_bearing") {
        sp.engagement = "neutral";
        sp.engagedTurns = 0;
      }
      if (coldExplicitSet.has(sp.id) && (sp.shownCount || 0) > 0 && !hasActiveProgressThisTurn) {
        sp.engagement = "cold";
        if ((sp.shownCount || 0) >= 2 && sp.status === "available") {
          sp.status = "cold";
          retiredColdIds.push(sp.id);
        }
      }
    }
    if (leakedSet.has(sp.id)) {
      sp.blockedLeak = true;
    }
  }

  // 2. @legacy V5.0 seed 4-state lifecycle (no-op when macro.seeds is empty in V5.1+)
  for (const seed of next.macro.seeds) {
    if (anchoredSet.has(seed.id)) {
      seed.stage = "anchored";
      next.macro.coldMilestones.push({
        id: `MS_${floor}_${seed.id}`,
        volume: next.macro.arcWave.volumeNumber,
        floor,
        inscription: `[锚点] ${seed.onstage_spark.slice(0, 60)}`,
      });
    } else if (echoedSet.has(seed.id) && (seed.stage === "planted" || seed.stage === "latent")) {
      seed.stage = "brewing";
      seed.lastEchoFloor = floor;
      if (seed.plantedFloor === null) seed.plantedFloor = floor;
    } else if (plantedSet.has(seed.id) && seed.stage === "latent") {
      seed.stage = "planted";
      seed.plantedFloor = floor;
    }
  }

  // 3. @legacy V5.0 background clocks (no-op when macro.clocks is empty in V5.1+)
  const tickMap = new Map<string, number>();
  for (const t of sync.clock_ticks || []) {
    if (t && t.id && typeof t.delta === "number" && t.delta > 0) {
      tickMap.set(t.id, Math.min(3, Math.round(t.delta)));
    }
  }
  for (const clk of next.macro.clocks) {
    const d = tickMap.get(clk.id);
    if (d && clk.status === "ticking") {
      clk.progress = Math.min(clk.maxSteps, clk.progress + d);
      if (clk.progress >= clk.maxSteps) {
        clk.status = "ready";
      }
    }
  }

  // 4. Micro ledger & Partner floor observations
  next.micro.lastSyncedFloor = floor;
  if (!isSameFloorRerun) {
    next.micro.turnsSinceBrain += 1;
  }
  if (sync.in_world_time && sync.in_world_time.trim()) {
    next.micro.inWorldTimeAnchor = sync.in_world_time.trim().slice(0, 80);
  }
  if (sync.fact_line && sync.fact_line.trim()) {
    const cleanFact = sync.fact_line.trim().slice(0, 140);
    const existingFactIdx = isSameFloorRerun
      ? next.micro.recentFacts.findIndex((f) => f.floor === floor)
      : -1;
    if (existingFactIdx >= 0) {
      next.micro.recentFacts[existingFactIdx] = { floor, fact: cleanFact };
    } else {
      next.micro.recentFacts.push({ floor, fact: cleanFact });
    }
    if (next.micro.recentFacts.length > SLOT_CAPS.MAX_RECENT_FACTS) {
      next.micro.recentFacts = next.micro.recentFacts.slice(-SLOT_CAPS.MAX_RECENT_FACTS);
    }
  }
  if (sync.improv_seed && sync.improv_seed.trim()) {
    const list = (Array.isArray(next.micro.improvSeeds) ? next.micro.improvSeeds : []).filter(
      (item) => !isSameFloorRerun || item.floor !== floor
    );
    list.push({ floor, detail: sync.improv_seed.trim().slice(0, 160) });
    next.micro.improvSeeds = list.slice(-SLOT_CAPS.MAX_IMPROV_SEEDS);
  }

  // Prose stagnation streak (based ONLY on assistant prose repetition, NEVER player message length!)
  if (sync.prose_stagnant === true) {
    next.micro.proseLoopStreak = isSameFloorRerun
      ? Math.max(1, next.micro.proseLoopStreak || 0)
      : (next.micro.proseLoopStreak || 0) + 1;
  } else if (sync.prose_stagnant === false) {
    next.micro.proseLoopStreak = 0;
  }

  // Consecutive player off-plan / new-topic push streak (requires >=2 for real bite/drift)
  if (sync.player_shift_active === true) {
    next.micro.topicShiftStreak = isSameFloorRerun
      ? Math.max(1, next.micro.topicShiftStreak || 0)
      : (next.micro.topicShiftStreak || 0) + 1;
  } else if (sync.player_shift_active === false) {
    next.micro.topicShiftStreak = 0;
  }

  if (sync.brief_for_brain && sync.brief_for_brain.trim()) {
    next.micro.partnerFieldNote = sync.brief_for_brain.trim().slice(0, 260);
    next.micro.partnerFieldNoteFloor = floor;
  }

  if (sync.scene_shifted === true) {
    next.micro.staleOnstageDirection = true;
  }

  if (sync.wake_brain === "urgent" || sync.wake_brain === "soft" || sync.wake_brain === "no") {
    next.micro.lastPartnerWakeDecision = sync.wake_brain;
    next.micro.lastPartnerWakeReason = (sync.wake_reason || sync.brief_for_brain || "").trim().slice(0, 140);
  }

  const rawPickList = Array.isArray(sync.d0_pick_ids)
    ? sync.d0_pick_ids.map((x) => String(x || "").trim()).filter(Boolean)
    : typeof sync.d0_pick_id === "string" && sync.d0_pick_id.trim()
      ? [sync.d0_pick_id.trim()]
      : [];

  const level = sync.intensity === "peak" || sync.intensity === "friction" ? sync.intensity : "calm";
  const lastTension = next.micro.tensionHistory[next.micro.tensionHistory.length - 1];
  if (isSameFloorRerun && lastTension && lastTension.floor === floor) {
    lastTension.level = level;
  } else {
    next.micro.tensionHistory.push({ floor, level });
  }
  if (next.micro.tensionHistory.length > SLOT_CAPS.MAX_TENSION_HISTORY) {
    next.micro.tensionHistory = next.micro.tensionHistory.slice(-SLOT_CAPS.MAX_TENSION_HISTORY);
  }

  if (sync.major_topology_change || sync.wake_brain === "urgent") {
    next.micro.pendingTopologyChange = true;
    next.micro.topologyChangeReason = (
      sync.topology_reason ||
      sync.brief_for_brain ||
      sync.wake_reason ||
      "检测到场景/关系重大转折"
    ).slice(0, 120);
  }

  // 5. Auto-retire ignored sparks (shownCount >= 4 -> cold, unless protected as load_bearing)
  for (const sp of next.macro.sparks) {
    if (
      sp.status === "available" &&
      sp.engagement !== "load_bearing" &&
      sp.shownCount >= SLOT_CAPS.SPARK_COLD_THRESHOLD
    ) {
      sp.status = "cold";
      sp.engagement = "cold";
      retiredColdIds.push(sp.id);
    }
  }

  // 6. Portable Ambient Trace lifecycle & hard code valves (strictly isolated from sparks pool):
  //    - If staged on the turn that just finished: resolve immediately (landed -> archive, engaged -> archive + promote to load_bearing, else -> withdraw back to pending)
  //    - If pending: only allow staging next turn when Sync says `fit` AND all hard code gates pass (anchor grace, calm intensity, landed cooldown, restage breather)
  const trace = next.macro.ambientTrace || null;
  const rawTraceSig = sync.trace_signal;
  const traceSig: "hold" | "fit" | "landed" | "engaged" =
    rawTraceSig === "fit" || rawTraceSig === "landed" || rawTraceSig === "engaged"
      ? rawTraceSig
      : "hold";
  const traceEcho = typeof sync.trace_echo === "string" ? sync.trace_echo.trim().slice(0, 90) : "";

  const archiveAndResolveTrace = (targetTrace: NonNullable<MacroBoard["ambientTrace"]>, sig: "landed" | "engaged") => {
    if (!Array.isArray(next.macro.plantedTraces)) next.macro.plantedTraces = [];
    const alreadyLogged = next.macro.plantedTraces.some(
      (p) => p.id === targetTrace.id && p.floor === floor
    );
    if (!alreadyLogged) {
      next.macro.plantedTraces.push({
        id: targetTrace.id,
        focus: targetTrace.focus,
        motif: targetTrace.motif,
        echo: traceEcho || targetTrace.motif.slice(0, 60),
        floor,
        swipeId,
      });
    }
    next.micro.lastTraceLandedFloor = floor;
    next.micro.ambientTraceReady = false;
    if (sig === "engaged") {
      targetTrace.status = "promoted";
      const existsInSparks = next.macro.sparks.some((s) => s.id === targetTrace.id);
      if (!existsInSparks) {
        next.macro.sparks.unshift({
          id: targetTrace.id,
          sourceType: "seed",
          sourceId: targetTrace.focus,
          urgency: "ready",
          onstage_spark: traceEcho
            ? `${targetTrace.focus}：${traceEcho}`.slice(0, 260)
            : `${targetTrace.focus}：${targetTrace.motif}`.slice(0, 260),
          trigger_hint: targetTrace.carrier || "玩家正在主动追查",
          engagement: "load_bearing",
          engagedTurns: 1,
          shownCount: 1,
          status: "available",
          createdFloor: floor,
        });
      }
    } else {
      targetTrace.status = "landed";
    }
  };

  if (trace && trace.status === "staged") {
    if (traceSig === "landed" || traceSig === "engaged") {
      archiveAndResolveTrace(trace, traceSig);
    } else {
      // Main model skipped it (e.g. player shifted scene or stayed focused on dialogue): withdraw immediately, never log as planted!
      trace.status = "pending";
      trace.heldTurns = (trace.heldTurns || 0) + 1;
      next.micro.ambientTraceReady = false;
    }
  } else if (trace && trace.status === "pending") {
    // Defensive fallback: if main model organically wrote the pending motif and Sync explicitly reported landed/engaged with a non-empty echo, archive it cleanly
    if ((traceSig === "landed" || traceSig === "engaged") && traceEcho) {
      archiveAndResolveTrace(trace, traceSig);
    } else {
      const anchorFloor =
        typeof next.macro.volumeStartFloor === "number" && next.macro.volumeStartFloor >= 0
          ? next.macro.volumeStartFloor
          : Math.max(0, next.macro.initializedAtFloor);
      const pastAnchorGrace = floor - anchorFloor >= SLOT_CAPS.AMBIENT_TRACE_ANCHOR_GRACE_TURNS;
      const intentionalBlankForClimaxOrWake =
        rawPickList.length === 0 && (level === "peak" || next.micro.lastPartnerWakeDecision !== "no");
      const notClimaxBlank = level !== "peak" && !intentionalBlankForClimaxOrWake;
      const lastLanded =
        typeof next.micro.lastTraceLandedFloor === "number" ? next.micro.lastTraceLandedFloor : -1;
      const cooldownReady =
        lastLanded < 0 || floor - lastLanded >= SLOT_CAPS.AMBIENT_TRACE_COOLDOWN_TURNS;
      const canStageAgain =
        (trace.stagedCount || 0) < SLOT_CAPS.AMBIENT_TRACE_MAX_STAGINGS &&
        (trace.lastStagedFloor < 0 || floor - trace.lastStagedFloor >= SLOT_CAPS.AMBIENT_TRACE_RESTAGE_GAP);

      if (traceSig === "fit" && pastAnchorGrace && notClimaxBlank && cooldownReady && canStageAgain) {
        next.micro.ambientTraceReady = true;
      } else {
        next.micro.ambientTraceReady = false;
        trace.heldTurns = (trace.heldTurns || 0) + 1;
      }
    }
  } else {
    next.micro.ambientTraceReady = false;
  }

  next.macro = enforceSlotCaps(next.macro);

  const validPickIds: string[] = [];
  for (const id of rawPickList) {
    if (
      !validPickIds.includes(id) &&
      next.macro.sparks.some((sp) => sp.id === id && sp.status === "available" && !sp.blockedLeak)
    ) {
      validPickIds.push(id);
    }
  }
  const intentionalBlank =
    rawPickList.length === 0 && (level === "peak" || next.micro.lastPartnerWakeDecision !== "no");
  if (!intentionalBlank) {
    for (const sp of next.macro.sparks) {
      if (
        sp.status === "available" &&
        !sp.blockedLeak &&
        sp.engagement === "load_bearing" &&
        !validPickIds.includes(sp.id)
      ) {
        validPickIds.unshift(sp.id);
      }
    }
  }
  next.micro.nextD0PickIds = validPickIds.slice(0, 3);
  next.micro.nextD0PickId = next.micro.nextD0PickIds[0] || "";
  next.micro.nextD0Action = next.micro.nextD0PickIds.length > 0 ? "pick" : "keep_blank";
  next.micro.nextD0Reason = "";

  return { state: next, retiredColdIds };
}

export function incrementShownSparks(state: NdeV5State, shownIds: string[]): NdeV5State {
  if (!shownIds.length) return state;
  const set = new Set(shownIds);
  const next = clonePlain(state);
  for (const sp of next.macro.sparks) {
    if (sp.status === "available" && set.has(sp.id)) {
      sp.shownCount = (sp.shownCount || 0) + 1;
    }
  }
  return next;
}

/**
 * Transitions a pending ambient trace into `staged` right after a turn finishes in which @D0 included it,
 * so Sync can judge `landed` / `engaged` / `hold` and it is immediately withdrawn from the next turn's @D0.
 */
export function markAmbientTraceStaged(
  state: NdeV5State,
  stagedTraceId: string,
  floor: number
): NdeV5State {
  const trace = state.macro.ambientTrace;
  if (!stagedTraceId || !trace || trace.id !== stagedTraceId) return state;
  const next = clonePlain(state);
  const target = next.macro.ambientTrace;
  if (target && (target.status === "pending" || target.status === "staged")) {
    target.status = "staged";
    target.stagedCount = (target.stagedCount || 0) + 1;
    target.lastStagedFloor = floor;
    next.micro.ambientTraceReady = false;
  }
  return next;
}

export interface MergeBrainOutcome {
  accepted: boolean;
  reason: string;
  state: NdeV5State;
}

/**
 * Concurrency Baseline Drift Guard:
 * Rejects stale Brain outputs if a major topology change occurred AFTER baseFloor
 * while the slow reasoning model was still running (prevents zombie NPCs / stale map hooks).
 */
export function mergeBrainPayload(
  currentState: NdeV5State,
  payload: BrainUpdatePayload,
  baseFloor: number,
  isInit: boolean,
  appliedDirectivesSig?: string
): MergeBrainOutcome {
  // Check baseline drift: did a major topology change happen after baseFloor?
  if (
    !isInit &&
    currentState.micro.pendingTopologyChange &&
    currentState.micro.lastSyncedFloor > baseFloor
  ) {
    return {
      accepted: false,
      reason: `基线漂移拦截：大脑基于第 ${baseFloor} 楼推演，期间第 ${currentState.micro.lastSyncedFloor} 楼已发生重大转折（${currentState.micro.topologyChangeReason}），已丢弃过期规划避免语义撕裂。`,
      state: currentState,
    };
  }

  const next = clonePlain(currentState);
  const floorNow = Math.max(baseFloor, next.micro.lastSyncedFloor);

  if (isInit) {
    next.macro.initialized = true;
    next.macro.initializedAtFloor = floorNow;
    next.macro.volumeStartFloor = floorNow;
  }

  next.macro.lastBrainFloor = floorNow;
  next.macro.appliedDirectivesSig =
    typeof appliedDirectivesSig === "string"
      ? appliedDirectivesSig
      : computeDirectivesSig(next.directives);
  next.micro.turnsSinceBrain = 0;
  next.micro.pendingTopologyChange = false;
  next.micro.topologyChangeReason = "";
  next.micro.proseLoopStreak = 0;
  next.micro.topicShiftStreak = 0;
  next.micro.lastPartnerWakeDecision = "no";
  next.micro.lastPartnerWakeReason = "";
  next.micro.partnerFieldNote = "";
  next.micro.partnerFieldNoteFloor = -1;
  next.micro.nextD0Action = "auto";
  next.micro.nextD0PickId = "";
  next.micro.nextD0PickIds = [];
  next.micro.nextD0Reason = "";

  // NO-OP right respected cleanly
  if (payload.noop && !isInit) {
    if (payload.pacing_note) next.macro.pacingNote = String(payload.pacing_note).slice(0, 160);
    if (payload.brain_notes) next.macro.latestBrainNotes = String(payload.brain_notes).slice(0, 16000);
    if (payload.arc_wave) {
      next.macro.arcWave = { ...next.macro.arcWave, ...sanitizeArcWavePatch(payload.arc_wave) };
    }
    return {
      accepted: true,
      reason: `大脑行使留白权（NO-OP）：${payload.noop_reason || "当前节奏良好，不强造新事件"}`,
      state: next,
    };
  }

  next.micro.staleOnstageDirection = false;
  next.macro.pendingRejectedReplan = false;
  next.macro.arcWave.nonSpoilerGuard = "";
  const prevVolumeTitle = normalizeVolumeTitle(next.macro.arcWave.volumeTitle || "");
  const prevVolumeNumber = next.macro.arcWave.volumeNumber || 1;
  const prevDirectorPitch = (next.macro.directorPitch || "").trim();

  if (typeof payload.director_pitch === "string" && payload.director_pitch.trim()) {
    next.macro.directorPitch = payload.director_pitch.trim().slice(0, 180);
  }
  if (typeof payload.onstage_direction === "string" && payload.onstage_direction.trim()) {
    next.macro.onstageDirection = payload.onstage_direction.trim().slice(0, 320);
  }
  if (typeof payload.backstage_vault === "string" && payload.backstage_vault.trim()) {
    next.macro.backstageVault = payload.backstage_vault.trim().slice(0, 8000);
  }
  if (typeof payload.brain_notes === "string" && payload.brain_notes.trim()) {
    next.macro.latestBrainNotes = payload.brain_notes.trim().slice(0, 16000);
  }
  if (payload.isolation_axis === "spatial" || payload.isolation_axis === "timeline") {
    next.macro.isolationAxis = payload.isolation_axis;
  }

  if (payload.genre_dna) {
    next.macro.genreDNA = { ...next.macro.genreDNA, ...payload.genre_dna };
  }
  if (payload.arc_wave) {
    const patch = sanitizeArcWavePatch(payload.arc_wave);
    const nextTitle = typeof patch.volumeTitle === "string" ? patch.volumeTitle.trim() : "";
    // Only advance volumeNumber & auto-inscribe a chapter milestone when the Brain EXPLICITLY
    // signals a new volume (`新卷：...`) AND we are transitioning from a non-rejected completed volume!
    const hasExplicitNewVolume =
      !isInit &&
      payload.advance_volume === true &&
      Boolean(prevVolumeTitle) &&
      Boolean(prevDirectorPitch) &&
      Boolean(nextTitle) &&
      nextTitle !== prevVolumeTitle &&
      typeof patch.volumeNumber !== "number";
    next.macro.arcWave = { ...next.macro.arcWave, ...patch };
    if (hasExplicitNewVolume) {
      next.macro.arcWave.volumeNumber = prevVolumeNumber + 1;
      next.macro.volumeStartFloor = floorNow;
      const autoInscription = `《${prevVolumeTitle}》阶段收束${prevDirectorPitch ? `：${prevDirectorPitch}` : ""}`.slice(0, 140);
      const alreadyExists = next.macro.coldMilestones.some((cm) => cm.inscription === autoInscription);
      if (!alreadyExists) {
        next.macro.coldMilestones.push({
          id: `MS_${floorNow}_${next.macro.coldMilestones.length + 1}`,
          volume: prevVolumeNumber,
          floor: floorNow,
          inscription: autoInscription,
        });
      }
    }
  }
  const stripPunct = (txt: string) =>
    String(txt || "")
      .replace(/[\s，。！？、：；“”"'（）()【】\[\]—…·\-《》]/g, "")
      .toLowerCase();
  const bigramDice = (a: string, b: string): number => {
    const s1 = stripPunct(a);
    const s2 = stripPunct(b);
    if (s1.length < 4 || s2.length < 4) return 0;
    if (s1.includes(s2) || s2.includes(s1)) return 1;
    const g1 = new Set<string>();
    for (let i = 0; i < s1.length - 1; i++) g1.add(s1.slice(i, i + 2));
    const g2 = new Set<string>();
    for (let i = 0; i < s2.length - 1; i++) g2.add(s2.slice(i, i + 2));
    let inter = 0;
    for (const bi of g1) {
      if (g2.has(bi)) inter++;
    }
    return (2 * inter) / (g1.size + g2.size);
  };

  if (!isInit && Array.isArray(next.micro.improvSeeds)) {
    next.micro.improvSeeds = next.micro.improvSeeds
      .filter((it) => !it.digested || (it.digestedAtFloor ?? -1) >= floorNow)
      .map((it) => (it.floor <= floorNow ? { ...it, digested: true, digestedAtFloor: floorNow } : it));
  }

  if (typeof payload.pacing_note === "string" && payload.pacing_note.trim()) {
    next.macro.pacingNote = payload.pacing_note.trim().slice(0, 180);
  }

  if (Array.isArray(payload.new_milestones)) {
    for (const m of payload.new_milestones) {
      if (m && typeof m.inscription === "string" && m.inscription.trim()) {
        const insc = m.inscription.trim().slice(0, 140);
        const isDup = next.macro.coldMilestones.some(
          (cm) => cm.inscription === insc || bigramDice(cm.inscription, insc) >= 0.65
        );
        if (!isDup) {
          next.macro.coldMilestones.push({
            id: `MS_${floorNow}_${next.macro.coldMilestones.length + 1}`,
            volume: next.macro.arcWave.volumeNumber,
            floor: floorNow,
            inscription: insc,
          });
        }
      }
    }
  }

  if (Array.isArray(payload.threads)) {
    next.macro.threads = payload.threads.filter((t) => t && t.id && t.title);
  }
  if (Array.isArray(payload.character_arcs)) {
    next.macro.characterArcs = payload.character_arcs.filter((c) => c && c.name);
  }
  if (Array.isArray(payload.seeds)) {
    // Preserve already-confirmed planted/brewing floors from micro sync
    const existingById = new Map(next.macro.seeds.map((s) => [s.id, s]));
    next.macro.seeds = payload.seeds
      .filter((s) => s && s.id && s.onstage_spark)
      .map((s) => {
        const prev = existingById.get(s.id);
        return {
          ...s,
          plantedFloor: prev?.plantedFloor ?? s.plantedFloor ?? null,
          lastEchoFloor: prev?.lastEchoFloor ?? s.lastEchoFloor ?? null,
        };
      });
  }
  if (Array.isArray(payload.clocks)) {
    next.macro.clocks = payload.clocks.filter((c) => c && c.id && c.title);
  }

  if (Array.isArray(payload.sparks)) {
    // Preserve already-consumed spark IDs (for explicit legacy IDs) AND handle active load-bearing
    // walls cleanly across freeform replans via:
    //  1) Explicit `[续写:SP_ID]` continuation tag (in-place upgrade to deepened wording),
    //  2) Full-sentence character-bigram Dice similarity (catches rephrased continuations without duplicating),
    //  3) Preserving genuinely untouched active load-bearing walls ahead of new side sparks.
    const consumedIdsLower = new Set(
      next.macro.sparks
        .filter((s) => s.status === "consumed")
        .map((s) => s.id.trim().toLowerCase())
        .filter(Boolean)
    );
    const prevMap = new Map(next.macro.sparks.map((s) => [s.id, s]));
    const activeLoadBearing = !isInit
      ? next.macro.sparks.filter(
          (s) => s.status === "available" && !s.blockedLeak && s.engagement === "load_bearing"
        )
      : [];

    const matchedWallIds = new Set<string>();
    const usedIds = new Set<string>();
    const freshSparks: SparkItem[] = [];
    for (let idx = 0; idx < payload.sparks.length; idx++) {
      const s = payload.sparks[idx];
      if (!s || typeof s.onstage_spark !== "string" || !s.onstage_spark.trim()) continue;
      const explicitId = typeof s.id === "string" ? s.id.trim() : "";
      const contId = typeof s.continues_spark_id === "string" ? s.continues_spark_id.trim() : "";

      // Never allow an already-consumed spark ID to resurrect via either explicit id or [续写:ID]
      if (
        (explicitId && consumedIdsLower.has(explicitId.toLowerCase())) ||
        (contId && consumedIdsLower.has(contId.toLowerCase()))
      ) {
        continue;
      }

      let prev = explicitId ? prevMap.get(explicitId) : undefined;

      // Tier 1: Explicit [续写:SP_ID] continuation match
      if (!prev && contId && activeLoadBearing.length > 0) {
        const exactWall = activeLoadBearing.find(
          (w) => !matchedWallIds.has(w.id) && w.id.toLowerCase() === contId.toLowerCase()
        );
        if (exactWall) {
          prev = exactWall;
          matchedWallIds.add(exactWall.id);
        }
      }

      // Tier 2: Full-sentence bigram similarity match (replaces reworded wall in-place, zero duplicates)
      if (!prev && activeLoadBearing.length > 0) {
        let bestWall: SparkItem | undefined;
        let bestScore = 0;
        for (const w of activeLoadBearing) {
          if (matchedWallIds.has(w.id)) continue;
          const score = bigramDice(w.onstage_spark, s.onstage_spark);
          if (score > bestScore) {
            bestScore = score;
            bestWall = w;
          }
        }
        if (bestWall && bestScore >= 0.3) {
          prev = bestWall;
          matchedWallIds.add(bestWall.id);
        }
      } else if (prev?.engagement === "load_bearing") {
        matchedWallIds.add(prev.id);
      }

      let id = explicitId;
      if (!id && prev?.engagement === "load_bearing" && !usedIds.has(prev.id)) {
        // Keep original load-bearing wall ID stable across in-place deepenings
        id = prev.id;
      }
      if (!id) {
        id = `SP_${floorNow}_${idx + 1}`;
        let rev = 2;
        while (prevMap.has(id) || usedIds.has(id)) {
          id = `SP_${floorNow}r${rev++}_${idx + 1}`;
        }
      }
      usedIds.add(id);

      const isRefreshedWall = prev?.engagement === "load_bearing";
      freshSparks.push({
        id,
        sourceType: s.sourceType || "thread",
        sourceId: s.sourceId || "",
        urgency: s.urgency === "ready" ? "ready" : "brewing",
        onstage_spark: s.onstage_spark.trim().slice(0, 260),
        trigger_hint: (s.trigger_hint || "气氛自然契合时").trim().slice(0, 60),
        ...(s.character_stance?.trim()
          ? { characterStance: s.character_stance.trim().slice(0, 180) }
          : {}),
        engagement: isRefreshedWall ? "load_bearing" : "neutral",
        engagedTurns: isRefreshedWall ? 1 : 0,
        shownCount: 0,
        status: "available",
        createdFloor: isRefreshedWall && prev ? prev.createdFloor : floorNow,
      });
    }

    // Tier 3: Preserve any genuinely untouched active load-bearing wall (< 3 engagedTurns) ahead of fresh sparks;
    // auto-retire aging unmatched walls (>= 3 engagedTurns) so finished arcs don't stick forever.
    const unmatchedWalls = activeLoadBearing.filter(
      (w) => !matchedWallIds.has(w.id) && !usedIds.has(w.id)
    );
    const preservedWalls = unmatchedWalls.filter((w) => (w.engagedTurns || 0) < 3);
    const retiredWalls = unmatchedWalls
      .filter((w) => (w.engagedTurns || 0) >= 3)
      .map((w) => ({
        ...w,
        status: "consumed" as const,
      }));
    next.macro.sparks = [...preservedWalls, ...freshSparks, ...retiredWalls];
  }

  // Update portable ambient trace slot (strictly separate from sparks; Brain choosing silence clears stale candidate,
  // unless an existing trace is currently in `staged` flight awaiting post-turn Sync resolution)
  if (!isInit && currentState.macro.ambientTrace && currentState.macro.ambientTrace.status === "staged") {
    next.macro.ambientTrace = clonePlain(currentState.macro.ambientTrace);
    next.micro.ambientTraceReady = false;
  } else if (
    !isInit &&
    !currentState.macro.pendingRejectedReplan &&
    currentState.macro.ambientTrace &&
    currentState.macro.ambientTrace.status === "pending" &&
    currentState.micro.ambientTraceReady
  ) {
    next.macro.ambientTrace = clonePlain(currentState.macro.ambientTrace);
    next.micro.ambientTraceReady = true;
  } else {
    next.micro.ambientTraceReady = false;
    if (payload.ambient_trace && typeof payload.ambient_trace.motif === "string" && payload.ambient_trace.motif.trim()) {
      const newFocus = String(payload.ambient_trace.focus || "暗线微痕").trim().slice(0, 48);
      const newMotif = payload.ambient_trace.motif.trim().slice(0, 180);
      const newCarrier = String(payload.ambient_trace.carrier || "当前场景自然契合且气氛平缓时")
        .trim()
        .slice(0, 80);
      const prevPending =
        !isInit &&
        currentState.macro.ambientTrace &&
        currentState.macro.ambientTrace.status === "pending"
          ? currentState.macro.ambientTrace
          : null;
      const isCarriedOver = Boolean(
        prevPending &&
          (prevPending.focus === newFocus || bigramDice(prevPending.motif, newMotif) >= 0.35)
      );
      let traceId = isCarriedOver && prevPending ? prevPending.id : `TR_${floorNow}_1`;
      const prevTraceId = currentState.macro.ambientTrace?.id || "";
      if (!isCarriedOver) {
        if (prevTraceId === traceId) {
          traceId = `TR_${floorNow}r2_1`;
        } else if (prevTraceId.startsWith(`TR_${floorNow}r`)) {
          const revM = prevTraceId.match(/^TR_\d+r(\d+)_1$/);
          const nextRev = revM ? Number(revM[1]) + 1 : 2;
          traceId = `TR_${floorNow}r${nextRev}_1`;
        }
      }
      next.macro.ambientTrace = {
        id: traceId,
        focus: newFocus,
        motif: newMotif,
        carrier: newCarrier,
        createdFloor: isCarriedOver && prevPending ? prevPending.createdFloor : floorNow,
        status: "pending",
        heldTurns: isCarriedOver && prevPending ? prevPending.heldTurns || 0 : 0,
        stagedCount: isCarriedOver && prevPending ? prevPending.stagedCount || 0 : 0,
        lastStagedFloor: isCarriedOver && prevPending ? prevPending.lastStagedFloor ?? -1 : -1,
      };
    } else {
      next.macro.ambientTrace = null;
    }
  }

  // Ensure directorPitch always has a clean spoiler-free fallback for UI Pitch Card
  if (!next.macro.directorPitch) {
    next.macro.directorPitch = (
      next.macro.pacingNote ||
      next.macro.onstageDirection ||
      next.macro.arcWave.volumeTitle ||
      ""
    ).slice(0, 180);
  }

  // Record a baseline tension sample from tidalPhase on brain_init / brain_tick when this floor
  // hasn't been sampled by Partner Sync yet (so opening init & single-model mode never leave the tension curve blank).
  if (floorNow >= 0) {
    const history = Array.isArray(next.micro.tensionHistory) ? next.micro.tensionHistory : [];
    const lastEntry = history[history.length - 1];
    if (!lastEntry || lastEntry.floor !== floorNow) {
      const phase = next.macro.arcWave.tidalPhase;
      const level = phase === "peak" ? "peak" : phase === "rising" ? "friction" : "calm";
      history.push({ floor: floorNow, level });
      next.micro.tensionHistory = history.slice(-SLOT_CAPS.MAX_TENSION_HISTORY);
    }
  }

  next.macro = enforceSlotCaps(next.macro);
  return {
    accepted: true,
    reason: isInit ? "开卷编排已完成并建立导演便签与生态板" : "宏观动态重编已安全合入生态板",
    state: next,
  };
}

/**
 * Records a player rejection into a 1-line blacklist summary (prevents amnesia repeats)
 * and strips the rejected full draft prose (breaks LLM anchoring inertia),
 * while strictly preserving load-bearing walls (`load_bearing` sparks & active threads).
 */
export function recordRejectedDraft(
  state: NdeV5State,
  reason: string,
  floor: number
): NdeV5State {
  const next = clonePlain(state);
  const cleanReason = String(reason || "方向不对味，另辟蹊径").trim().slice(0, 160);
  const vol = (next.macro.arcWave.volumeTitle || "").trim();
  const pitch = (next.macro.directorPitch || "").trim();
  const pitchLine = vol && pitch && !pitch.includes(vol) ? `《${vol}》${pitch}` : pitch || vol;
  const summaryParts = [
    pitchLine,
    !pitchLine
      ? next.macro.sparks
          .filter((s) => s.status === "available" && s.engagement !== "load_bearing")
          .slice(0, 2)
          .map((s) => s.onstage_spark.slice(0, 32))
          .join(" / ")
      : "",
  ].filter(Boolean);
  const summary = (summaryParts.join(" — ") || "上一版编排草案").slice(0, 150);

  const existing = Array.isArray(next.macro.rejectedDrafts) ? next.macro.rejectedDrafts : [];
  existing.push({
    summary,
    reason: cleanReason,
    floor,
    timestamp: Date.now(),
  });
  next.macro.rejectedDrafts = existing.slice(-SLOT_CAPS.MAX_REJECTED_DRAFTS);
  next.macro.pendingRejectedReplan = true;

  // Break anchoring inertia: strip the rejected draft prose while preserving:
  // (a) load-bearing sparks and (b) prior long-range backstageVault from before this rejected Brain run.
  const priorVaultCp = [...(next.checkpoints || [])]
    .reverse()
    .find(
      (cp) =>
        cp.floor < next.macro.lastBrainFloor &&
        typeof cp.macro?.backstageVault === "string" &&
        cp.macro.backstageVault.trim().length > 0
    );
  next.macro.latestBrainNotes = "";
  next.macro.backstageVault = priorVaultCp ? priorVaultCp.macro.backstageVault : "";
  next.macro.onstageDirection = "";
  next.macro.directorPitch = "";
  // Also strip/restore arcWave volumeTitle & volumeNumber so a rejected draft title is NEVER
  // left behind to be mistaken for a completed volume or inscribed into coldMilestones!
  if (priorVaultCp?.macro?.arcWave) {
    next.macro.arcWave = {
      ...next.macro.arcWave,
      volumeTitle: priorVaultCp.macro.arcWave.volumeTitle,
      volumeNumber: priorVaultCp.macro.arcWave.volumeNumber,
      nonSpoilerGuard: priorVaultCp.macro.arcWave.nonSpoilerGuard || "",
    };
  } else {
    next.macro.arcWave = {
      ...next.macro.arcWave,
      volumeTitle: "",
      nonSpoilerGuard: "",
    };
  }
  next.macro.sparks = next.macro.sparks.filter(
    (s) => s.engagement === "load_bearing" || s.status === "consumed"
  );
  // Drop unlanded ambient trace from rejected draft, while keeping already-landed plantedTraces from real prose
  next.macro.ambientTrace = null;
  next.micro.ambientTraceReady = false;

  return next;
}

function sanitizeArcWavePatch(patch: Partial<MacroBoard["arcWave"]>): Partial<MacroBoard["arcWave"]> {
  const validPhases: TidalPhase[] = ["seeding", "rising", "peak", "aftermath"];
  const out: Partial<MacroBoard["arcWave"]> = { ...patch };
  if (out.tidalPhase && !validPhases.includes(out.tidalPhase)) {
    delete out.tidalPhase;
  }
  if (typeof out.volumeTitle === "string") {
    out.volumeTitle = normalizeVolumeTitle(out.volumeTitle);
  }
  return out;
}

/**
 * Lightweight Floor Checkpoint Time-Machine (stores ONLY pure macro+micro, zero raw logs).
 */
export function saveFloorCheckpoint(
  state: NdeV5State,
  floor: number,
  swipeId = 0
): NdeV5State {
  const next = clonePlain(state);
  const cpMacro = clonePlain(next.macro);
  cpMacro.latestBrainNotes = "";
  const existing = Array.isArray(next.checkpoints) ? next.checkpoints : [];
  const maxSameSavedAt = existing.reduce(
    (mx, c) => (c.floor === floor ? Math.max(mx, c.savedAt || 0) : mx),
    0
  );
  const cp: FloorCheckpoint = {
    floor,
    swipeId,
    savedAt: Math.max(Date.now(), maxSameSavedAt + 1),
    macro: cpMacro,
    micro: clonePlain(next.micro),
  };
  const sameFloorOthers = existing
    .filter((c) => c.floor === floor && c.swipeId !== swipeId)
    .sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0))
    .slice(-2);
  const earlierByFloor = new Map<number, FloorCheckpoint>();
  for (const c of existing) {
    if (c.floor < floor) {
      const prev = earlierByFloor.get(c.floor);
      if (!prev || (c.savedAt || 0) >= (prev.savedAt || 0)) {
        earlierByFloor.set(c.floor, c);
      }
    }
  }
  const merged = [...earlierByFloor.values(), ...sameFloorOthers, cp];
  merged.sort((a, b) => a.floor - b.floor || (a.savedAt || 0) - (b.savedAt || 0));
  next.checkpoints = merged.slice(-SLOT_CAPS.MAX_CHECKPOINTS);
  return next;
}

export function rollbackToFloor(
  state: NdeV5State,
  maxValidFloor: number,
  preferredSwipeId?: number,
  preferredSwipeFloor?: number
): { state: NdeV5State; rolledBack: boolean; restoredFloor: number } {
  const next = clonePlain(state);
  const prevLiveNotes = typeof state.macro?.latestBrainNotes === "string" ? state.macro.latestBrainNotes : "";
  const prevLastBrainFloor = state.macro?.lastBrainFloor;
  const rawCheckpoints = Array.isArray(next.checkpoints) ? next.checkpoints : [];
  const valid = rawCheckpoints.filter((c) => c.floor <= maxValidFloor);
  const prunedFutureCps = valid.length !== rawCheckpoints.length;
  if (maxValidFloor >= 0) {
    next.debugLogs = (next.debugLogs || []).filter(
      (lg) => typeof lg.floor !== "number" || lg.floor <= maxValidFloor
    );
  }
  const maxRecordedFloor = Math.max(
    next.macro.initializedAtFloor,
    next.macro.lastBrainFloor,
    next.micro.lastSyncedFloor
  );
  if (!valid.length) {
    // If deleted/branched back before any valid checkpoint and recorded state is ahead, reset cleanly
    if (
      (next.macro.initialized && maxRecordedFloor > maxValidFloor) ||
      next.micro.lastSyncedFloor > maxValidFloor
    ) {
      next.macro = createDefaultMacroBoard();
      next.micro = createDefaultMicroLedger();
      next.checkpoints = [];
      return { state: next, rolledBack: true, restoredFloor: -1 };
    }
    if (prunedFutureCps) {
      next.checkpoints = [];
      return { state: next, rolledBack: true, restoredFloor: next.micro.lastSyncedFloor };
    }
    return { state: next, rolledBack: false, restoredFloor: next.micro.lastSyncedFloor };
  }

  let target: FloorCheckpoint | undefined;
  let keptCheckpoints = valid;
  const matchFloor = typeof preferredSwipeFloor === "number" ? preferredSwipeFloor : maxValidFloor;
  if (typeof preferredSwipeId === "number") {
    const hasMatchFloorCp = valid.some((c) => c.floor === matchFloor);
    if (hasMatchFloorCp) {
      target = valid
        .slice()
        .reverse()
        .find((c) => c.floor === matchFloor && c.swipeId === preferredSwipeId);
      if (target) {
        const maxSameSavedAt = valid.reduce(
          (mx, c) => (c.floor === matchFloor ? Math.max(mx, c.savedAt || 0) : mx),
          0
        );
        target.savedAt = Math.max(Date.now(), maxSameSavedAt + 1);
        keptCheckpoints = valid
          .slice()
          .sort((a, b) => a.floor - b.floor || (a.savedAt || 0) - (b.savedAt || 0));
      } else {
        // Swiped to a brand-new swipeId on matchFloor: NEVER reuse the discarded swipe's checkpoint!
        // Roll back cleanly to the latest checkpoint from a strictly earlier floor (< matchFloor),
        // while keeping existing swipe checkpoints on matchFloor so swiping back restores them instantly.
        const earlier = valid.filter((c) => c.floor < matchFloor);
        if (earlier.length > 0) {
          target = earlier[earlier.length - 1];
          keptCheckpoints = valid;
        } else {
          next.macro = createDefaultMacroBoard();
          next.micro = createDefaultMicroLedger();
          next.checkpoints = valid;
          return { state: next, rolledBack: true, restoredFloor: -1 };
        }
      }
    }
  }
  if (!target) {
    target = valid[valid.length - 1];
  }

  const restoredMacro = clonePlain(target.macro);
  if (
    !restoredMacro.latestBrainNotes &&
    prevLiveNotes &&
    restoredMacro.lastBrainFloor === prevLastBrainFloor
  ) {
    restoredMacro.latestBrainNotes = prevLiveNotes;
  }
  if (Array.isArray(restoredMacro.plantedTraces)) {
    restoredMacro.plantedTraces = restoredMacro.plantedTraces.filter(
      (p) =>
        p &&
        typeof p.floor === "number" &&
        p.floor <= maxValidFloor &&
        (typeof preferredSwipeId !== "number" ||
          p.floor !== matchFloor ||
          p.swipeId === preferredSwipeId)
    );
  }
  next.macro = restoredMacro;
  next.micro = clonePlain(target.micro);
  next.checkpoints = keptCheckpoints;
  return { state: next, rolledBack: true, restoredFloor: target.floor };
}

export interface ReconcileLoadedResult {
  state: NdeV5State;
  branchDetected: boolean;
  truncated: boolean;
  needsPersist: boolean;
  notice: string;
}

/**
 * Reconciles `chatMetadata.nde_v5_story_ecology` when loading a chat or branch.
 * - Detects SillyTavern/TauriTavern branches (which copy parent chatMetadata verbatim):
 *   mints a fresh branch-specific chatSessionId, strips parent debugLogs & usage,
 *   and rolls back (or resets) macro/micro when the branch has fewer floors than the parent.
 * - Auto-heals inherited parent chatSessionId and future-floor debugLogs even on already-saved branches.
 */
export function reconcileLoadedChatState(
  raw: Partial<NdeV5State> | null | undefined,
  bindingKey: string,
  currentLastFloor: number,
  preferredSwipeId?: number,
  preferredSwipeFloor?: number
): ReconcileLoadedResult {
  const def = createDefaultState(bindingKey);
  if (!raw || typeof raw !== "object" || raw.version !== "5.0") {
    return {
      state: def,
      branchDetected: false,
      truncated: false,
      needsPersist: true,
      notice: "",
    };
  }

  const rawBinding = typeof raw.chatBindingKey === "string" ? raw.chatBindingKey.trim() : "";
  const isRealChat = Boolean(bindingKey && !bindingKey.startsWith("default_chat::"));
  const expectedSessionId = isRealChat ? deriveChatSessionId(bindingKey) : def.chatSessionId;
  const rawSessionId = typeof raw.chatSessionId === "string" ? raw.chatSessionId.trim() : "";
  const branchDetected = Boolean(rawBinding && rawBinding !== bindingKey);

  const rawMacro = { ...def.macro, ...(raw.macro || {}) };
  if (rawMacro.arcWave && typeof rawMacro.arcWave.volumeTitle === "string") {
    rawMacro.arcWave = {
      ...rawMacro.arcWave,
      volumeTitle: normalizeVolumeTitle(rawMacro.arcWave.volumeTitle),
    };
  }
  if (typeof raw.macro?.appliedDirectivesSig !== "string") {
    rawMacro.appliedDirectivesSig = rawMacro.initialized
      ? computeDirectivesSig(raw.directives)
      : "";
  }
  const rawMicro = { ...def.micro, ...(raw.micro || {}) };
  const rawMaxFloor = Math.max(
    rawMacro.initializedAtFloor ?? -1,
    rawMacro.lastBrainFloor ?? -1,
    rawMicro.lastSyncedFloor ?? -1
  );
  const hasFutureFloor = currentLastFloor >= 0 && rawMaxFloor > currentLastFloor;

  if (branchDetected) {
    const forked: NdeV5State = {
      ...def,
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
      chatBindingKey: bindingKey,
      chatSessionId: expectedSessionId,
      directives: Array.isArray(raw.directives) ? clonePlain(raw.directives) : [],
      // Parent chat's debugLogs, usage, and writersRoom belong to the parent chat, never the new branch
      debugLogs: [],
      writersRoom: [],
      usage: def.usage,
      checkpoints: Array.isArray(raw.checkpoints)
        ? clonePlain(raw.checkpoints).filter(
            (c) => c && typeof c.floor === "number" && (currentLastFloor < 0 || c.floor <= currentLastFloor)
          )
        : [],
      macro: clonePlain(rawMacro),
      micro: clonePlain(rawMicro),
    };

    if (hasFutureFloor) {
      const rb = rollbackToFloor(forked, currentLastFloor, preferredSwipeId, preferredSwipeFloor);
      return {
        state: rb.state,
        branchDetected: true,
        truncated: true,
        needsPersist: true,
        notice:
          rb.restoredFloor >= 0
            ? `🌿 检测到新分支（F${currentLastFloor}），已隔离会话并回滚至 F${rb.restoredFloor} 快照`
            : `🌿 检测到新分支（F${currentLastFloor}），已自动隔离会话并重置超前状态`,
      };
    }

    return {
      state: forked,
      branchDetected: true,
      truncated: false,
      needsPersist: true,
      notice: `🌿 检测到新分支会话，已分配独立后缀 -${forked.chatSessionId} 并隔离日志`,
    };
  }

  // Same chat binding key — merge cleanly and self-heal any inherited sessionId or future-floor remnants
  let needsPersist = !rawBinding || !rawSessionId;
  let sessionId = rawSessionId || expectedSessionId;
  if (isRealChat && sessionId !== expectedSessionId) {
    sessionId = expectedSessionId;
    needsPersist = true;
  }

  const rawLogs = Array.isArray(raw.debugLogs) ? clonePlain(raw.debugLogs) : [];
  const filteredLogs =
    currentLastFloor >= 0
      ? rawLogs.filter((lg) => typeof lg.floor !== "number" || lg.floor <= currentLastFloor)
      : rawLogs;
  if (filteredLogs.length !== rawLogs.length) {
    needsPersist = true;
  }

  let merged: NdeV5State = {
    ...def,
    ...raw,
    chatBindingKey: bindingKey,
    chatSessionId: sessionId,
    macro: rawMacro,
    micro: rawMicro,
    usage: { ...def.usage, ...(raw.usage || {}) },
    debugLogs: filteredLogs,
  };

  if (hasFutureFloor) {
    const rb = rollbackToFloor(merged, currentLastFloor, preferredSwipeId, preferredSwipeFloor);
    merged = rb.state;
    return {
      state: merged,
      branchDetected: false,
      truncated: true,
      needsPersist: true,
      notice:
        rb.restoredFloor >= 0
          ? `⏪ 检测到楼层回退至 F${currentLastFloor}，已自动回滚至 F${rb.restoredFloor} 快照`
          : `⏪ 检测到楼层回退至 F${currentLastFloor}，已自动重置超前状态`,
    };
  }

  return {
    state: merged,
    branchDetected: false,
    truncated: false,
    needsPersist,
    notice: "",
  };
}

export interface BrainWakeupDecision {
  shouldWake: boolean;
  kind: "brain_init" | "brain_tick" | "none";
  reason: string;
}

export interface BrainWakeupOptions {
  isBlankOrMinimalCard?: boolean;
  assistantTurnCount?: number;
  /** True when read-only EJS worldbook controllers switched rendered stage/route entries. */
  controllerChanged?: boolean;
  /** Human-readable diff describing the dynamic worldbook switch. */
  controllerChangeReason?: string;
}

/**
 * Partner-Driven Wakeup Engine with Fermentation Cooldown Lock:
 * - Protects Turn 0 (never auto-fires on greeting card).
 * - Gives blank/minimal cards 1~2 turns of organic breathing room before auto-init.
 * - Enforces fermentation cooldown lock (default 5 turns) against anxious routine wakeups,
 *   while allowing urgent upheaval, dynamic worldbook stage/route switches, or empty-ammo replenishment
 *   (>= min(3, cooldown) turns) to wake.
 * - Uses prose-loop stagnation (NEVER player message brevity!) to detect true stalls.
 */
export function evaluateBrainWakeup(
  state: NdeV5State,
  apiSettings: ApiSettings,
  currentAssistantFloor: number,
  hasNewWorldbookEntries: boolean,
  options: BrainWakeupOptions = {}
): BrainWakeupDecision {
  if (!state.enabled) {
    return { shouldWake: false, kind: "none", reason: "引擎已关闭" };
  }
  if (apiSettings.brainTriggerMode !== "auto") {
    return {
      shouldWake: false,
      kind: "none",
      reason: apiSettings.brainTriggerMode === "paused" ? "后台大脑已暂停" : "当前为仅手动唤醒大脑模式",
    };
  }
  // Turn 0 protection: floor 0 is greeting card; floor 1 is first user msg; floor >= 2 is first AI reply
  if (currentAssistantFloor < 2) {
    return { shouldWake: false, kind: "none", reason: "开场白阶段不自动偷跑大脑（首轮正文落定后自动启动）" };
  }

  if (!state.macro.initialized) {
    // Blank/minimal card cold-start rule: leave first 1~2 turns blank so player + prose establish first brick
    if (options.isBlankOrMinimalCard && (options.assistantTurnCount ?? 1) < 2) {
      return {
        shouldWake: false,
        kind: "none",
        reason: "空白/极简卡前 1~2 轮自然留白，待正文聊出第一块砖后自动开卷（也可随时手动点开卷）",
      };
    }
    return { shouldWake: true, kind: "brain_init", reason: "开局实况已落定，执行宏观开卷编排" };
  }

  // 1) Urgent upheaval & dynamic worldbook stage/route switches ALWAYS pierce the cooldown lock
  if (options.controllerChanged) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: options.controllerChangeReason || "动态世界书阶段/路线词条切换，立即唤醒总编剧同步重编",
    };
  }
  if (state.micro.pendingTopologyChange) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `触发重大拓扑变化：${state.micro.topologyChangeReason || "场景/关系大转折"}`,
    };
  }
  if (state.micro.lastPartnerWakeDecision === "urgent") {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `搭档紧急唤醒：${state.micro.lastPartnerWakeReason || "局势发生重大偏航或掀桌"}`,
    };
  }

  // 2) Cooldown / fermentation lock directly tied to user-configured brainCooldownTurns (default 5)
  const cooldownTurns = Math.max(2, Math.min(20, Math.round(apiSettings.brainCooldownTurns || 5)));

  const availableSparks = state.macro.sparks.filter((s) => s.status === "available" && !s.blockedLeak);
  const usableSparks = availableSparks.length;
  const hasActiveLoadBearing = availableSparks.some((s) => s.engagement === "load_bearing");
  const agingLoadBearing = availableSparks.find(
    (s) => s.engagement === "load_bearing" && (s.engagedTurns || 0) >= 3
  );
  const minWakeGap = Math.min(2, cooldownTurns);
  if (usableSparks === 0 && state.micro.turnsSinceBrain >= 1) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `候选切口已全部用尽（已历 ${state.micro.turnsSinceBrain} 轮），唤醒总编剧补给`,
    };
  }
  const hasPickedSparksForNextTurn =
    Array.isArray(state.micro.nextD0PickIds) && state.micro.nextD0PickIds.length > 0;
  if (state.micro.lastPartnerWakeDecision === "soft") {
    const requiredSoftGap = hasPickedSparksForNextTurn ? cooldownTurns : 1;
    if (state.micro.turnsSinceBrain >= requiredSoftGap) {
      return {
        shouldWake: true,
        kind: "brain_tick",
        reason: `场记请求换弹：${state.micro.lastPartnerWakeReason || "当前候选池切口均不契合最新场面，唤醒总编剧换新切口"}`,
      };
    }
  }
  if (agingLoadBearing && state.micro.turnsSinceBrain >= Math.min(3, cooldownTurns)) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `在途承重墙[${agingLoadBearing.id}]已连续拉锯 ${agingLoadBearing.engagedTurns} 轮，唤醒总编剧刷新阶段措辞或收束转段`,
    };
  }
  if (state.micro.staleOnstageDirection && !hasActiveLoadBearing && state.micro.turnsSinceBrain >= minWakeGap) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `场景/时窗已明显翻篇（已历 ${state.micro.turnsSinceBrain} 轮），唤醒总编剧同步新场景风向与切口`,
    };
  }

  if (state.micro.turnsSinceBrain < cooldownTurns) {
    return {
      shouldWake: false,
      kind: "none",
      reason: `处于冷静发酵保护期（${state.micro.turnsSinceBrain}/${cooldownTurns} 轮）`,
    };
  }

  // 3) Post-cooldown Partner & reserve triggers (only evaluated once cooldownTurns has elapsed)
  if (usableSparks <= 1 && !hasActiveLoadBearing) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: "可用候选切口余量不足，唤醒总编剧造血",
    };
  }
  if ((state.micro.topicShiftStreak || 0) >= 2) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `玩家连续 ${state.micro.topicShiftStreak} 轮主动推进新方向，唤醒总编剧动态接轨`,
    };
  }
  if ((state.micro.proseLoopStreak || 0) >= 2) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `正文连续 ${state.micro.proseLoopStreak} 轮复读停滞，唤醒总编剧注入新变数`,
    };
  }
  if (hasNewWorldbookEntries) {
    return { shouldWake: true, kind: "brain_tick", reason: "检测到新激活的世界书词条，唤醒大脑增量吸收" };
  }

  // 4) Lifespan fallback
  const maxLifespan = Math.max(cooldownTurns, SLOT_CAPS.BLUEPRINT_MAX_LIFESPAN);
  if (state.micro.turnsSinceBrain >= maxLifespan) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `本版沙盘已达保底寿命（${state.micro.turnsSinceBrain}/${maxLifespan} 轮），刷新宏观局势`,
    };
  }

  return { shouldWake: false, kind: "none", reason: "当前戏势自然流动，暂不打扰总编剧" };
}

/**
 * Circuit Breaker: prevents accidental wallet drain from swipe loops or bugs.
 */
export function checkCircuitBreaker(
  state: NdeV5State,
  maxCallsPerMinute: number,
  now = Date.now()
): { allowed: boolean; reason: string } {
  const limit = Math.max(1, maxCallsPerMinute || 6);
  const windowMs = 60_000;
  const recent = (state.usage.recentCallTimestamps || []).filter((ts) => now - ts < windowMs);
  if (recent.length >= limit) {
    return {
      allowed: false,
      reason: `防烧钱熔断已触发：最近 1 分钟已调用 ${recent.length}/${limit} 次，请稍候或调高限额。`,
    };
  }
  return { allowed: true, reason: "ok" };
}

export function recordApiUsage(
  state: NdeV5State,
  kind: "brain" | "sync" | "writers_room",
  estPromptTokens: number,
  estCompletionTokens: number,
  now = Date.now()
): NdeV5State {
  const next = clonePlain(state);
  if (kind === "brain") next.usage.brainCalls += 1;
  else if (kind === "sync") next.usage.syncCalls += 1;
  else next.usage.writersRoomCalls += 1;

  next.usage.estimatedPromptTokens += Math.max(0, Math.round(estPromptTokens));
  next.usage.estimatedCompletionTokens += Math.max(0, Math.round(estCompletionTokens));
  next.usage.recentCallTimestamps = [
    ...(next.usage.recentCallTimestamps || []).filter((ts) => now - ts < 60_000),
    now,
  ];
  return next;
}

/**
 * Generates a full Markdown diagnostic & critique report (like V5.2's export bundle)
 * covering macro board, secret truths, micro ledger, ECG, @D0 compass, writers' room,
 * and recent debug logs (prompts, thinking chains, raw responses).
 * SECURITY: Strictly omits API keys and custom headers.
 */
export function buildDiagnosticReportMarkdown(params: {
  state: NdeV5State;
  apiSettings: ApiSettings;
  lastD0Text: string;
  charName?: string;
  userName?: string;
  now?: Date;
}): string {
  const { state, apiSettings, lastD0Text, charName = "", userName = "", now = new Date() } = params;
  const m = state.macro;
  const micro = state.micro;
  const wave = m.arcWave;
  const dna = m.genreDNA;
  const stamp = now.toISOString().replace("T", " ").slice(0, 19);

  const ecgStr =
    micro.tensionHistory.length > 0
      ? micro.tensionHistory.map((x) => `F${x.floor}:${x.level}`).join(" → ")
      : "（暂无）";

  const lines: string[] = [
    `# ❄️ NDE V5.2.1 动态故事生态引擎 · 全量诊断挑刺包`,
    ``,
    `## 一、基本信息与运行态（已自动剥离 API Key 与自定义请求头）`,
    `- **导出时间**: ${stamp}`,
    `- **角色 / 玩家**: ${charName || "未知角色"} / ${userName || "Player"}`,
    `- **聊天绑定键 / 会话后缀**: \`${state.chatBindingKey}\` / \`-${state.chatSessionId}\``,
    `- **引擎总开关**: ${state.enabled ? "已开启" : "已暂停"} | **已开卷**: ${m.initialized ? `是 (F${m.initializedAtFloor})` : "否"}`,
    ...(micro.lastControllerTitles && micro.lastControllerTitles.length > 0
      ? [`- **当前动态生效世界书词条**: ${micro.lastControllerTitles.join("、")}`]
      : []),
    ...(micro.externalMemorySources && micro.externalMemorySources.length > 0
      ? [`- **外部记忆只读桥接**: 已接入（${micro.externalMemorySources.join("、")}）`]
      : []),
    `- **大脑模型**: \`${apiSettings.brain.provider}\` / \`${apiSettings.brain.model || "未填"}\` (proxy=${apiSettings.brain.proxyMode || "auto"}, armor=${apiSettings.brain.antiRefusalMode || "tool_armor"}, max_tokens=${apiSettings.brain.maxTokens}, 上下文预算=${apiSettings.brainContextTokenBudget || 100000} tok)`,
    `- **核销模型**: \`${apiSettings.sync.provider}\` / \`${apiSettings.sync.model || "未填"}\` (proxy=${apiSettings.sync.proxyMode || "auto"}, armor=${apiSettings.sync.antiRefusalMode || "off"}, max_tokens=${apiSettings.sync.maxTokens})`,
    `- **调用统计**: 大脑 ${state.usage.brainCalls} 次 · 核销 ${state.usage.syncCalls} 次 · 编剧圆桌 ${state.usage.writersRoomCalls} 次（累计估算入 ~${state.usage.estimatedPromptTokens} / 出 ~${state.usage.estimatedCompletionTokens} tok）`,
    ``,
    `---`,
    `## 二、宏观剧作生态板（含幕后底牌全透视）`,
    `### 2.1 本卷潮汐与宏观气压 (arcWave)`,
    `- **第 ${wave.volumeNumber} 卷**: ${wave.volumeTitle || "（空）"}（潮汐相位：\`${wave.tidalPhase}\`）`,
    ...(wave.dramaticQuestion ? [`- **本卷命题**: ${wave.dramaticQuestion}`] : []),
    ...(wave.readinessNotes ? [`- **成熟度笔记**: ${wave.readinessNotes}`] : []),
    ...(wave.nextHorizonHint ? [`- **下一视野线索**: ${wave.nextHorizonHint}`] : []),
    ...(wave.nonSpoilerGuard ? [`- **远景留白护栏**: ${wave.nonSpoilerGuard}`] : []),
    ...(m.pacingNote && m.pacingNote !== m.onstageDirection
      ? [`- **当下宏观气压微调 (pacingNote)**: ${m.pacingNote}`]
      : []),
    ``,
    ...(dna.primaryAxis && dna.primaryAxis !== "待开卷解码"
      ? [
          `### 2.1b 题材基因与烈度天花板 (genreDNA · 兼容字段)`,
          `- **主轴 (A线)**: ${dna.primaryAxis}`,
          ...(dna.secondaryAxis && dna.secondaryAxis !== "待开卷解码"
            ? [`- **副轴 (B线)**: ${dna.secondaryAxis}`]
            : []),
          `- **烈度上限 / 设定丰度**: ${dna.dramaCeiling} / ${dna.loreRichness}`,
          ...(dna.toneGuardrail ? [`- **基调护栏**: ${dna.toneGuardrail}`] : []),
          ``,
        ]
      : []),
    ...(m.threads.length > 0
      ? [
          `### 兼容结构 · 活跃故事线 (threads，共 ${m.threads.length} 条)`,
          ...m.threads.map(
            (t) => `- **[${t.id} · ${t.axis}线 · ${t.status}] ${t.title}**：${t.summary}${t.nextShift ? `（下一变化：${t.nextShift}）` : ""}`
          ),
          ``,
        ]
      : []),
    ...(m.characterArcs.length > 0
      ? [
          `### 兼容结构 · 人物弧光坐标 (characterArcs，共 ${m.characterArcs.length} 条)`,
          ...m.characterArcs.map(
            (c) => `- **${c.name} (${c.id})**：铠甲「${c.armor}」｜裂隙「${c.fracture}」｜现况「${c.shiftEvidence}」｜催化门槛「${c.nextCatalyst}」`
          ),
          ``,
        ]
      : []),
    ...(m.seeds.length > 0
      ? [
          `### 兼容结构 · 四态伏笔管线 (seeds，共 ${m.seeds.length} 条，含幕后真相)`,
          ...m.seeds.map(
            (s) =>
              `- **[${s.id} · ${s.stage}]** 台前切口：${s.onstage_spark}｜语境：${s.trigger_hint}｜🔒幕后真相：${s.secret_truth}`
          ),
          ``,
        ]
      : []),
    ...(m.clocks.length > 0
      ? [
          `### 兼容结构 · 后台时钟 (clocks，共 ${m.clocks.length} 条)`,
          ...m.clocks.map(
            (c) =>
              `- **[${c.id} · ${c.progress}/${c.maxSteps} · ${c.status}] ${c.title}**：台前迹象「${c.onstage_sign}」｜语境「${c.trigger_hint}」｜🔒幕后后果「${c.secret_consequence}」`
          ),
          ``,
        ]
      : []),
    `### 2.2 火种库 / 台前活引子 (sparks，共 ${m.sparks.length} 条)`,
    ...(m.sparks.length > 0
      ? m.sparks.map(
          (sp) =>
            `- **[${sp.id} · ${sp.status} · ${sp.urgency}${sp.engagement === "load_bearing" ? " · 🧱承重墙" : sp.status === "expired" ? " · ⏰已过窗" : sp.engagement === "cold" ? " · ❄️废铁" : ""}${sp.blockedLeak ? " · 🚫防漏挂起" : ""} · 已曝光${sp.shownCount}轮]** ${sp.onstage_spark}${sp.characterStance ? `｜姿态指向：${sp.characterStance}` : ""}（语境：${sp.trigger_hint}）`
        )
      : [`- （空）`]),
    ``,
    `### 2.2b 铺垫微痕与已落草蛇灰线 (ambientTrace / plantedTraces)`,
    ...(m.ambientTrace
      ? [
          `- **当期微痕 [${m.ambientTrace.id} · ${m.ambientTrace.status}${micro.ambientTraceReady ? " · 下轮放行" : ""}]**：焦点「${m.ambientTrace.focus}」｜${m.ambientTrace.motif}（载体：${m.ambientTrace.carrier} · 待命 ${m.ambientTrace.heldTurns} 轮 · 已放行 ${m.ambientTrace.stagedCount} 次）`,
        ]
      : [`- **当期微痕**: （无）`]),
    ...(Array.isArray(m.plantedTraces) && m.plantedTraces.length > 0
      ? m.plantedTraces.map(
          (p) => `- **[F${p.floor} · 焦点：${p.focus}]** 正文实录：${p.echo}`
        )
      : [`- **已落草蛇灰线台账**: （暂无）`]),
    ``,
    `### 2.3 导演便签、后台底牌与编剧手记`,
    `- **导演便签（防剧透）**: ${m.directorPitch || "（暂无）"}`,
    `- **当期台前风向**: ${m.onstageDirection || "（暂无）"}${micro.staleOnstageDirection ? "（⚠️ 场景已翻篇，@D0 已自动静音旧风向待重编）" : ""}`,
    ...(m.arcWave.nonSpoilerGuard ? [`- **关系与分寸**: ${m.arcWave.nonSpoilerGuard}`] : []),
    ...(m.backstageVault
      ? [`- **🔒 后台底牌与后手**:\n\`\`\`text\n${m.backstageVault}\n\`\`\``]
      : [`- **🔒 后台底牌与后手**: （暂无）`]),
    ...(m.latestBrainNotes
      ? [`- **📝 贵模型编剧手记原文**:\n\`\`\`text\n${m.latestBrainNotes.slice(0, 8000)}\n\`\`\``]
      : []),
    ...(Array.isArray(m.rejectedDrafts) && m.rejectedDrafts.length > 0
      ? [
          `- **🚫 玩家已否决废案黑名单 (${m.rejectedDrafts.length})**:`,
          ...m.rejectedDrafts.map((r) => `  - [F${r.floor}] ${r.summary}（否决理由：${r.reason}）`),
        ]
      : []),
    ``,
    `### 2.4 冷层 · 永久锚点碑 (coldMilestones，共 ${m.coldMilestones.length} 条)`,
    ...(m.coldMilestones.length > 0
      ? m.coldMilestones.map((ms) => `- **[V${ms.volume} · F${ms.floor}]** ${ms.inscription}`)
      : [`- （暂无永久锚点）`]),
    ``,
    `---`,
    `## 三、微观记账、搭档反馈与玩家钉板`,
    `- **最近核销楼层**: F${micro.lastSyncedFloor} | **距上次大脑推演**: ${micro.turnsSinceBrain} 轮${micro.inWorldTimeAnchor ? ` | **站内时间锚点**: ${micro.inWorldTimeAnchor}` : ""}`,
    `- **搭档唤醒判断**: \`${micro.lastPartnerWakeDecision || "no"}\`${micro.lastPartnerWakeReason ? `（${micro.lastPartnerWakeReason}）` : ""} | **下轮 @D0 路由**: \`${micro.nextD0Action || "auto"}\`${micro.nextD0PickId ? ` (${micro.nextD0PickId})` : ""}${micro.nextD0Reason ? ` — ${micro.nextD0Reason}` : ""}`,
    `- **正文复读停滞计数**: ${micro.proseLoopStreak || 0} | **玩家连续新方向推进**: ${micro.topicShiftStreak || 0}`,
    ...(micro.partnerFieldNote
      ? [`- **搭档递交简报${typeof micro.partnerFieldNoteFloor === "number" && micro.partnerFieldNoteFloor >= 0 ? ` (F${micro.partnerFieldNoteFloor})` : ""}**: ${micro.partnerFieldNote}`]
      : []),
    ...(micro.pendingTopologyChange
      ? [`- **重大拓扑变化标记**: 是 (${micro.topologyChangeReason})`]
      : []),
    `- **近 8 轮张力心电图**: ${ecgStr}`,
    `- **已激活世界书 Key (${micro.activatedWorldbookKeys.length})**: ${micro.activatedWorldbookKeys.join("、") || "（无）"}`,
    ...(micro.mvuSnapshot ? [`- **MVU 变量快照**: ${micro.mvuSnapshot}`] : []),
    ``,
    `### 3.1 玩家愿望与禁令钉板 (directives，共 ${state.directives.length} 条)`,
    ...(state.directives.length > 0
      ? state.directives.map((d) => `- [${d.enabled ? "启用" : "停用"}] ${d.text}`)
      : [`- （无）`]),
    ``,
    `### 3.2 正文即兴新苗头 (improvSeeds，共 ${(micro.improvSeeds || []).length} 条)`,
    ...(Array.isArray(micro.improvSeeds) && micro.improvSeeds.length > 0
      ? micro.improvSeeds.map((item) => `- **F${item.floor}**: ${item.detail}`)
      : [`- （暂无）`]),
    ``,
    `### 3.3 近期客观事实流水 (recentFacts，共 ${micro.recentFacts.length} 条)`,
    ...(micro.recentFacts.length > 0
      ? micro.recentFacts.map((f) => `- **F${f.floor}**: ${f.fact}`)
      : [`- （暂无）`]),
    ``,
    `---`,
    `## 四、实时注入给正文 @D0 的最终灵感罗盘（物理零剧透）`,
    "```xml",
    lastD0Text || "（当前未注入 @D0 灵感罗盘 / 本轮留白）",
    "```",
    ``,
    `---`,
    `## 五、编剧圆桌讨论记录 (共 ${state.writersRoom.length} 条)`,
    ...(state.writersRoom.length > 0
      ? state.writersRoom.map((msg) => {
          const props = (msg.proposals || [])
            .map((p) => `  - [${p.adopted ? "已采纳" : "待选"}] ${p.text}`)
            .join("\n");
          return `- **${msg.role === "user" ? "玩家" : "总编剧"}**: ${msg.content}${props ? `\n${props}` : ""}`;
        })
      : [`- （暂无编剧圆桌记录）`]),
    ``,
    `---`,
    `## 六、近期后台运行调试记录（含入参、思考链与原始输出，共 ${state.debugLogs.length} 条）`,
    ...(state.debugLogs.length > 0
      ? state.debugLogs.flatMap((lg, idx) => [
          `### 6.${idx + 1} [${lg.ok ? "OK" : "FAIL"}] ${lg.kind} · F${lg.floor} · ${lg.model} (${lg.durationMs}ms, ~${lg.estPromptTokens + lg.estCompletionTokens} tok)`,
          ...(lg.error ? [`- **错误**: ${lg.error}`] : []),
          `<details><summary>User Prompt 预览</summary>`,
          "",
          "```text",
          lg.userPromptPreview || "（空）",
          "```",
          `</details>`,
          ...(lg.thinkingPreview
            ? [
                `<details><summary>思考链预览</summary>`,
                "",
                "```text",
                lg.thinkingPreview,
                "```",
                `</details>`,
              ]
            : []),
          /^\s*[\[{]/.test(lg.rawResponsePreview || "") ? "```json" : "```text",
          lg.rawResponsePreview || "（空）",
          "```",
          ``,
        ])
      : [`- （暂无运行记录）`]),
    ``,
    `---`,
    `## 七、我的挑刺与修改意见（请直接在此补充觉得俗套、出戏或需要调整的地方）`,
    `- `,
  ];

  return lines.join("\n");
}

