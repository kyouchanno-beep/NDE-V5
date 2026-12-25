import type {
  ApiSettings,
  BrainUpdatePayload,
  ContextTokenSnapshot,
  D0PressureLevel,
  D0PressureMode,
  DecelerateLens,
  FloorCheckpoint,
  LongArcPace,
  MacroBoard,
  MicroLedger,
  NarrativeFocusId,
  NarrativeProfile,
  NarrativeToneId,
  NdeV5State,
  PlantedTraceProvenanceStatus,
  PlantedTraceRecord,
  TraceProseSourceRef,
  RhythmProfile,
  ScenePace,
  SparkItem,
  SyncCheckResult,
  TensionMood,
  TidalPhase,
  TurnBeatLength,
  UiConfig,
} from "./types";
import {
  CLOCK_KIND_LABELS,
  CLOCK_STATUS_LABELS,
  V531_SCHEMA_REVISION,
  appendDormantFacts,
  applyIdempotentClockTicks,
  computeBranchSig,
  computeClockTickKey,
  createDefaultSessionMeta,
  formatLedgerFactLine,
  mergeBrainClocksDetailed,
  mergeBrainRelationNotes,
  migrateV531StateFields,
  pruneClockTickedKeysAboveFloor,
  rebindClockTickedKeys,
  resolveClockKind,
  sanitizeEpistemicType,
  sanitizeFactCertainty,
  sanitizeStringList,
  selectLocalAvoidanceAnchors,
  upsertLedgerFact,
} from "./ledger";

import {
  V532_SCHEMA_REVISION,
  V533_SCHEMA_REVISION,
  advanceFunnelOnSync,
  applyTracePayoffs,
  createDefaultFunnelState,
  doesFocusMatch,
  evaluateSparkEventRelevance,
  filterEligibleSparksByPrerequisites,
  formatFunnelBoardSummary,
  isSparkBoundToFocus,
  isSparkPrerequisiteMet,
  migrateV532StateFields,
  migrateV533StateFields,
  reconcileFunnelOnBrainMerge,
  sanitizeFunnelLayer,
} from "./funnel";
import {
  abortDirectedSequence,
  activateDirectedSequence,
  editDirectedRemainingBeats,
  pauseDirectedSequence,
  resumeDirectedSequence,
  sanitizePlayerStance,
} from "./directed";
import {
  applySyncA02Updates,
  mergeBrainHardLedgers,
  reconcileA02StagePresence,
  sanitizeHardLedgers,
} from "./a02";
import type { DirectedSequenceDraft } from "./types";

declare const __NDE_BUILD_VERSION__: string | undefined;
export const NDE_DISPLAY_VERSION =
  typeof __NDE_BUILD_VERSION__ === "string" && __NDE_BUILD_VERSION__.trim()
    ? __NDE_BUILD_VERSION__.trim()
    : "5.4.0-playtest1";

export const NARRATIVE_TONE_LABELS: Record<NarrativeToneId, string> = {
  auto: "跟随原卡",
  light_humor: "轻松幽默",
  slow_healing: "慢热治愈",
  grounded_deep: "写实深沉",
  dark_pressure: "暗黑高压",
};

export const NARRATIVE_FOCUS_LABELS: Record<NarrativeFocusId, string> = {
  intimacy: "暧昧与亲密推进",
  social_depth: "人物关系与组织人情",
  scheme_tactics: "权谋交锋与硬核智斗",
  mystery_loop: "悬疑回环与线索拆解",
};

const VALID_NARRATIVE_TONES = new Set<NarrativeToneId>([
  "auto",
  "light_humor",
  "slow_healing",
  "grounded_deep",
  "dark_pressure",
]);

const VALID_NARRATIVE_FOCUSES = new Set<NarrativeFocusId>([
  "intimacy",
  "social_depth",
  "scheme_tactics",
  "mystery_loop",
]);

export function createDefaultNarrativeProfile(): NarrativeProfile {
  return {
    tone: "auto",
    focuses: [],
    customNote: "",
  };
}

/**
 * Sanitizes an L3 NarrativeProfile.
 * Hardcoded safety lock (Module F): `dark_pressure` is strictly rejected unless
 * `allowDarkPressure: true` is explicitly passed by a direct user-triggered UI/persistence path.
 */
export function sanitizeNarrativeProfile(
  raw: unknown,
  opts?: { allowDarkPressure?: boolean }
): NarrativeProfile {
  const def = createDefaultNarrativeProfile();
  if (!raw || typeof raw !== "object") return def;
  const obj = raw as Record<string, unknown>;
  const rawTone = typeof obj.tone === "string" ? (obj.tone.trim() as NarrativeToneId) : "auto";
  let tone: NarrativeToneId = VALID_NARRATIVE_TONES.has(rawTone) ? rawTone : "auto";
  if (tone === "dark_pressure" && !opts?.allowDarkPressure) {
    tone = "auto";
  }
  const rawFocuses = Array.isArray(obj.focuses) ? obj.focuses : [];
  const focuses: NarrativeFocusId[] = [];
  for (const item of rawFocuses) {
    const f = typeof item === "string" ? (item.trim() as NarrativeFocusId) : ("" as NarrativeFocusId);
    if (VALID_NARRATIVE_FOCUSES.has(f) && !focuses.includes(f)) {
      focuses.push(f);
    }
  }
  const customNote =
    typeof obj.customNote === "string"
      ? obj.customNote.replace(/\r\n/g, "\n").trim().slice(0, 300)
      : "";
  return { tone, focuses, customNote };
}

export function resolveEffectiveNarrativeProfile(
  state?: Partial<NdeV5State> | null,
  apiSettings?: Partial<ApiSettings> | null
): { profile: NarrativeProfile; isChatOverride: boolean } {
  if (state && state.narrativeProfileOverride && typeof state.narrativeProfileOverride === "object") {
    return {
      profile: sanitizeNarrativeProfile(state.narrativeProfileOverride, { allowDarkPressure: true }),
      isChatOverride: true,
    };
  }
  return {
    profile: sanitizeNarrativeProfile(apiSettings?.defaultNarrativeProfile, { allowDarkPressure: true }),
    isChatOverride: false,
  };
}

export function hasActiveNarrativeModules(profile: NarrativeProfile | null | undefined): boolean {
  if (!profile) return false;
  return (
    profile.tone !== "auto" ||
    (Array.isArray(profile.focuses) && profile.focuses.length > 0) ||
    Boolean(String(profile.customNote || "").trim())
  );
}

export function formatNarrativeProfileSummary(profile: NarrativeProfile | null | undefined): string {
  const safe = sanitizeNarrativeProfile(profile, { allowDarkPressure: true });
  const parts: string[] = [NARRATIVE_TONE_LABELS[safe.tone]];
  if (safe.focuses.length > 0) {
    parts.push(safe.focuses.map((f) => NARRATIVE_FOCUS_LABELS[f]).join(" + "));
  }
  if (safe.customNote) {
    parts.push("含自定义附注");
  }
  return parts.join(" · ");
}

export const LONG_ARC_PACE_LABELS: Record<LongArcPace, string> = {
  slow_burn: "慢热",
  balanced: "自适应",
  brisk: "紧凑",
};

export const SCENE_PACE_LABELS: Record<ScenePace, string> = {
  linger: "细品",
  balanced: "自适应",
  crisp: "利落",
};

export const TURN_BEAT_LENGTH_LABELS: Record<TurnBeatLength, string> = {
  leave_space: "多留白",
  standard: "自适应",
  full_beat: "充分展开",
};

export const DECELERATE_LENS_LABELS: Record<DecelerateLens, string> = {
  air_aftermath: "空气余波(A轨)",
  inward_trace: "内在旧痕(B轨)",
  tabletop_profile: "桌面侧写(C轨)",
};

export const DECELERATE_LENS_PLAY_LABELS: Record<DecelerateLens, string> = {
  air_aftermath: "留白与余波",
  inward_trace: "人物留韵与旧痕",
  tabletop_profile: "临场铺垫与侧写",
};

export function createDefaultRhythmProfile(): RhythmProfile {
  return {
    longArcPace: "balanced",
    scenePace: "balanced",
    turnBeatLength: "standard",
  };
}

export function sanitizeRhythmProfile(raw: unknown): RhythmProfile {
  const def = createDefaultRhythmProfile();
  if (!raw || typeof raw !== "object") return def;
  const obj = raw as Partial<RhythmProfile>;
  const longArcPace: LongArcPace =
    obj.longArcPace === "slow_burn" || obj.longArcPace === "brisk" ? obj.longArcPace : "balanced";
  const scenePace: ScenePace =
    obj.scenePace === "linger" || obj.scenePace === "crisp" ? obj.scenePace : "balanced";
  const turnBeatLength: TurnBeatLength =
    obj.turnBeatLength === "leave_space" || obj.turnBeatLength === "full_beat"
      ? obj.turnBeatLength
      : "standard";
  return { longArcPace, scenePace, turnBeatLength };
}

export function hasCustomRhythmProfile(profile: RhythmProfile | null | undefined): boolean {
  const safe = sanitizeRhythmProfile(profile);
  return (
    safe.longArcPace !== "balanced" ||
    safe.scenePace !== "balanced" ||
    safe.turnBeatLength !== "standard"
  );
}

export function formatRhythmProfileSummary(profile: RhythmProfile | null | undefined): string {
  const safe = sanitizeRhythmProfile(profile);
  if (!hasCustomRhythmProfile(safe)) return "自适应（由导演按题材与场面动态拿捏）";
  return `长篇${LONG_ARC_PACE_LABELS[safe.longArcPace]} · 场景${SCENE_PACE_LABELS[safe.scenePace]} · 单轮${TURN_BEAT_LENGTH_LABELS[safe.turnBeatLength]}`;
}

export function resolveEffectiveRhythmProfile(
  state: NdeV5State | null | undefined,
  apiSettings: ApiSettings | null | undefined
): { profile: RhythmProfile; isChatOverride: boolean } {
  if (state && state.rhythmProfileOverride && typeof state.rhythmProfileOverride === "object") {
    return {
      profile: sanitizeRhythmProfile(state.rhythmProfileOverride),
      isChatOverride: true,
    };
  }
  return {
    profile: sanitizeRhythmProfile(apiSettings?.rhythmProfile),
    isChatOverride: false,
  };
}

export function sanitizeD0PressureMode(raw: unknown): D0PressureMode {
  if (raw === "subtle" || raw === "guided" || raw === "assertive" || raw === "auto") {
    return raw;
  }
  return "auto";
}

export function resolveEffectiveD0PressureMode(
  state: NdeV5State | null | undefined,
  apiSettings: ApiSettings | null | undefined
): { mode: D0PressureMode; isChatOverride: boolean } {
  if (
    state &&
    (state.d0PressureModeOverride === "subtle" ||
      state.d0PressureModeOverride === "guided" ||
      state.d0PressureModeOverride === "assertive" ||
      state.d0PressureModeOverride === "auto")
  ) {
    return {
      mode: state.d0PressureModeOverride,
      isChatOverride: true,
    };
  }
  return {
    mode: sanitizeD0PressureMode(apiSettings?.d0PressureMode),
    isChatOverride: false,
  };
}

export function sanitizeD0MaxPlotSparks(raw: unknown): 1 | 2 | 3 {
  if (raw === 2 || raw === "2") return 2;
  if (raw === 3 || raw === "3") return 3;
  return 1;
}

export const SLOT_CAPS = {
  MAX_THREADS: 3,
  MAX_CHARACTER_ARCS: 4,
  MAX_ACTIVE_SEEDS: 4,
  MAX_ACTIVE_CLOCKS: 4,
  /** Separate caps so plot sparks (max 6) and the single portable trace card (max 1) never evict each other. */
  MAX_AVAILABLE_PLOT_SPARKS: 6,
  MAX_AVAILABLE_TRACE_SPARKS: 1,
  MAX_AVAILABLE_SPARKS: 7,
  MAX_COLD_MILESTONES: 36,
  MAX_TENSION_HISTORY: 8,
  MAX_RECENT_FACTS: 48,
  MAX_CHECKPOINTS: 20,
  MAX_DEBUG_LOGS: 16,
  MAX_D0_AUDIT_ENTRIES: 32,
  MAX_WRITERS_MESSAGES: 24,
  MAX_REJECTED_DRAFTS: 6,
  MAX_IMPROV_SEEDS: 10,
  BLUEPRINT_MAX_LIFESPAN: 12,
  MAX_PLANTED_TRACES: 32,
  /** Floor delta after a trace lands in prose (1 dialogue round = user + assistant ≈ +2 floors; 4 floors ≈ 2 rounds). */
  TRACE_COOLDOWN_FLOORS: 4,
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
      maxTokens: 0,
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
      maxTokens: 0,
    },
    brainTriggerMode: "auto",
    brainCooldownTurns: 5,
    maxCallsPerMinute: 6,
    brainContextTokenBudget: 100_000,
    injectDepth: 0,
    injectRole: "system",
    d0PressureMode: "auto",
    d0MaxPlotSparks: 1,
    rhythmProfile: createDefaultRhythmProfile(),
    d0RespectClimaxBlank: true,
    d0WorldbookScan: true,
    defaultNarrativeProfile: createDefaultNarrativeProfile(),
    customProseTags: "",
    customStripTags: "",
    ignoredWorldbooks: [],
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
    sparkInlineEdit: false,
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
      worldGravity: "",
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
    consecutiveVaultKeeps: 0,
    dormantFacts: [],
    relationNotes: [],
    funnel: createDefaultFunnelState(),
    hardLedgers: [],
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

/**
 * Single source of truth for whether the player's enabled directives have changed
 * since the last completed Brain run that actually audited & digested the spark box.
 */
export function hasUnappliedDirectiveChange(state: NdeV5State | null | undefined): boolean {
  if (!state || !state.macro?.initialized) return false;
  const applied =
    typeof state.macro.appliedDirectivesSig === "string"
      ? state.macro.appliedDirectivesSig
      : "";
  return computeDirectivesSig(state.directives) !== applied;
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
    topologyDriftFloor: -1,
    topologyDriftReason: "",
    activatedWorldbookKeys: [],
    partnerFieldNote: "",
    partnerFieldNoteFloor: -1,
    staleOnstageDirection: false,
    improvSeeds: [],
    lastPartnerWakeDecision: "no",
    lastPartnerWakeReason: "",
    nextD0Action: "auto",
    nextD0PickId: "",
    nextD0PickIds: [],
    nextD0Reason: "",
    nextD0ReasonCode: undefined,
    nextDecelerateLens: undefined,
    nextNonEventAnchor: "",
    nextDecelerateReason: "",
    lastD0Pressure: "subtle",
    lastD0PressureReason: "",
    lastControllerRenderSig: "",
    lastControllerTitles: [],
    lastControllerSkeleton: "",
    externalMemorySources: [],
    lastTraceLandedFloor: -1,
    lastTurnCountedFloor: -1,
    clockTickedKeys: {},
    lastBranchSig: "",
    pendingConvergePierce: false,
    convergePierceReason: "",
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
    schemaRevision: V533_SCHEMA_REVISION,
    enabled: true,
    chatBindingKey,
    chatSessionId: deriveChatSessionId(chatBindingKey),
    updatedAt: 0,
    macro: createDefaultMacroBoard(),
    micro: createDefaultMicroLedger(),
    sessionMeta: createDefaultSessionMeta(),
    directives: [],
    narrativeProfileOverride: null,
    checkpoints: [],
    cpVaults: {},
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
    d0AuditTrail: [],
  };
}

export function clonePlain<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj));
}

function hashVaultText(text: string): string {
  const s = String(text || "");
  let h1 = 2166136261;
  let h2 = 33554467;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 16777619);
    h2 ^= c + (i & 255);
    h2 = Math.imul(h2, 2246822519);
  }
  return "v_" + s.length.toString(36) + "_" + (h1 >>> 0).toString(36) + "_" + (h2 >>> 0).toString(36);
}

function resolveCheckpointVault(state: NdeV5State, cp: FloorCheckpoint | undefined): string {
  if (typeof cp?.macro?.backstageVault === "string" && cp.macro.backstageVault.length > 0) {
    return cp.macro.backstageVault;
  }
  const ref = cp?.macro?.backstageVaultRef;
  if (typeof ref === "string" && ref && state?.cpVaults && typeof state.cpVaults[ref] === "string") {
    return state.cpVaults[ref];
  }
  return "";
}

function compactCheckpointVault(pool: Record<string, string>, cpMacro: MacroBoard | undefined): void {
  if (!cpMacro || typeof cpMacro !== "object") return;
  if (typeof cpMacro.backstageVault === "string" && cpMacro.backstageVault.length > 0) {
    const ref = hashVaultText(cpMacro.backstageVault);
    pool[ref] = cpMacro.backstageVault;
    cpMacro.backstageVault = "";
    cpMacro.backstageVaultRef = ref;
  } else if (!cpMacro.backstageVaultRef) {
    delete cpMacro.backstageVaultRef;
  }
}

function gcCheckpointVaults(state: NdeV5State): void {
  const cps = Array.isArray(state?.checkpoints) ? state.checkpoints : [];
  const oldPool = state?.cpVaults && typeof state.cpVaults === "object" ? state.cpVaults : {};
  const nextPool: Record<string, string> = {};
  for (const cp of cps) {
    const ref = cp?.macro?.backstageVaultRef;
    if (typeof ref === "string" && ref && typeof oldPool[ref] === "string") {
      nextPool[ref] = oldPool[ref];
    }
  }
  state.cpVaults = nextPool;
}

/**
 * Produces a lightweight backup mirror for SillyTavern `data/settings.json` (`extensionSettings`)
 * and `localStorage`: keeps the full narrative board, micro ledger, directives, and writers' room,
 * while stripping bulky floor checkpoints and raw debug payloads to prevent bloating settings.json.
 */
export function buildSlimBackupState(state: NdeV5State): NdeV5State {
  return clonePlain({
    ...state,
    macro: {
      ...state.macro,
      latestBrainNotes: "",
    },
    checkpoints: [],
    cpVaults: {},
    debugLogs: [],
    d0AuditTrail: [],
  });
}

/**
 * Returns true when `candidateKey` is a recognized legacy key format for `targetBindingKey`:
 * - Explicitly listed in `legacyBindingKeys` (e.g. solo `${chatId}::${hash(name2)}` -> avatar key)
 * - Legacy group-chat key `${chatId}::${hash(anySpeakerName2)}` migrating to `group:${groupId}::${chatId}`
 */
export function isCompatibleLegacyBindingKey(
  candidateKey: unknown,
  targetBindingKey: string,
  legacyBindingKeys?: string[]
): boolean {
  const cand = typeof candidateKey === "string" ? candidateKey.trim() : "";
  if (!cand || cand === targetBindingKey) return false;
  if (Array.isArray(legacyBindingKeys) && legacyBindingKeys.includes(cand)) {
    return true;
  }
  if (targetBindingKey.startsWith("group:")) {
    const sepIdx = targetBindingKey.indexOf("::");
    const targetChatId = sepIdx >= 0 ? targetBindingKey.slice(sepIdx + 2).trim() : "";
    if (targetChatId && !cand.startsWith("group:") && cand.startsWith(`${targetChatId}::`)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true when `candidateKey` matches `targetBindingKey` directly, is blank/untagged,
 * or is a compatible legacy key format for seamless migration.
 */
export function matchesBindingKeyOrLegacy(
  candidateKey: unknown,
  targetBindingKey: string,
  legacyBindingKeys?: string[]
): boolean {
  const cand = typeof candidateKey === "string" ? candidateKey.trim() : "";
  if (!cand) return true;
  return (
    cand === targetBindingKey ||
    isCompatibleLegacyBindingKey(cand, targetBindingKey, legacyBindingKeys)
  );
}

/**
 * Selects the freshest valid state across SillyTavern's persistence layers:
 * 1) `chatMetadata` (`data/chats/*.jsonl`) — primary authoritative source (with checkpoints & logs)
 * 2) `extensionSettings` (`data/settings.json`) — legacy server-side slim backup
 * 3) `localStorage` — local browser single-slot slim cache
 * Strictly matches exact `bindingKey` (or compatible legacy key formats for smooth key migration)
 * so branches never pull another chat's state, and arbitrates purely by `updatedAt` timestamp so an
 * explicitly reset/emptied chatMetadata is never resurrected by an older backup.
 */
export function selectBestLoadedStateCandidate(params: {
  metaCand: Partial<NdeV5State> | null | undefined;
  extCand: Partial<NdeV5State> | null | undefined;
  localCand: Partial<NdeV5State> | null | undefined;
  bindingKey: string;
  legacyBindingKeys?: string[];
}): Partial<NdeV5State> | null {
  const { metaCand, extCand, localCand, bindingKey, legacyBindingKeys } = params;
  const isValid = (c: unknown): c is Partial<NdeV5State> =>
    Boolean(c && typeof c === "object" && (c as Partial<NdeV5State>).version === "5.0");

  const matchesAcceptedKey = (candKey: unknown): boolean =>
    matchesBindingKeyOrLegacy(candKey, bindingKey, legacyBindingKeys);

  const validMeta = isValid(metaCand) ? metaCand : null;
  const validExt =
    isValid(extCand) && matchesAcceptedKey(extCand.chatBindingKey) ? extCand : null;
  const validLocal =
    isValid(localCand) && matchesAcceptedKey(localCand.chatBindingKey) ? localCand : null;

  // If metaCand belongs to a DIFFERENT chatBindingKey (a freshly forked branch), prefer
  // exact-key backup only if it exists; otherwise return metaCand so reconcileLoadedChatState runs branch isolation!
  const metaMatchesKey = Boolean(validMeta && matchesAcceptedKey(validMeta.chatBindingKey));
  if (validMeta && !metaMatchesKey) {
    if (validExt || validLocal) {
      const backups = [validExt, validLocal].filter((x): x is Partial<NdeV5State> => Boolean(x));
      backups.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
      return backups[0];
    }
    return validMeta;
  }

  // Legacy extension_settings bucket.chats must never resurrect an older state over an existing same-chat chatMetadata
  const eligibleExt =
    validExt &&
    (!validMeta || !metaMatchesKey || Number(validExt.updatedAt || 0) > Number(validMeta.updatedAt || 0))
      ? validExt
      : null;
  const sameChatCands = [validMeta, eligibleExt, validLocal].filter(
    (x): x is Partial<NdeV5State> => Boolean(x)
  );
  if (sameChatCands.length === 0) return null;

  // Pure timestamp arbitration (`updatedAt` desc), with `validMeta` tie-breaker (has full checkpoints/logs/notes).
  // Untouched defaults have `updatedAt === 0`, so any real persisted backup still beats an uninitialized default,
  // while an explicit reset/clear (`updatedAt = Date.now()`) cleanly beats older backups without resurrection.
  sameChatCands.sort((a, b) => {
    const diff = Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
    if (diff !== 0) return diff;
    return (a === validMeta ? -1 : 0) - (b === validMeta ? -1 : 0);
  });

  const winner = clonePlain(sameChatCands[0]);
  // If slim backup won due to a newer timestamp, still preserve full checkpoints/debugLogs from chatMetadata
  if (validMeta && winner !== validMeta) {
    if ((!winner.checkpoints || winner.checkpoints.length === 0) && Array.isArray(validMeta.checkpoints)) {
      winner.checkpoints = clonePlain(validMeta.checkpoints);
      if (validMeta.cpVaults && typeof validMeta.cpVaults === "object") {
        winner.cpVaults = clonePlain(validMeta.cpVaults);
      }
    }
    if ((!winner.debugLogs || winner.debugLogs.length === 0) && Array.isArray(validMeta.debugLogs)) {
      winner.debugLogs = clonePlain(validMeta.debugLogs);
    }
    if ((!winner.d0AuditTrail || winner.d0AuditTrail.length === 0) && Array.isArray(validMeta.d0AuditTrail)) {
      winner.d0AuditTrail = clonePlain(validMeta.d0AuditTrail);
    }
    if (
      winner.macro &&
      !winner.macro.latestBrainNotes &&
      !winner.macro.pendingRejectedReplan &&
      validMeta.macro?.latestBrainNotes &&
      winner.macro.lastBrainFloor === validMeta.macro.lastBrainFloor &&
      winner.macro.directorPitch === validMeta.macro.directorPitch
    ) {
      winner.macro.latestBrainNotes = validMeta.macro.latestBrainNotes;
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

  // A03 Situation Clocks (P1-4): keep up to MAX_ACTIVE_CLOCKS active (ticking/ready) clocks,
  // and automatically downgrade any overflow active clocks to `dormant` instead of silently deleting them
  // so long-running threads can naturally wake back up later.
  const allActiveClocks = next.clocks.filter(
    (c) => c.status === "ticking" || c.status === "ready"
  );
  const keptActiveClocks = allActiveClocks.slice(0, SLOT_CAPS.MAX_ACTIVE_CLOCKS);
  const overflowToDormant = allActiveClocks
    .slice(SLOT_CAPS.MAX_ACTIVE_CLOCKS)
    .map((c) => ({
      ...c,
      status: "dormant" as const,
      dormantReason: c.dormantReason || "超出活跃时钟上限自动转入休眠",
    }));
  const dormantClocks = next.clocks.filter((c) => c.status === "dormant");
  next.clocks = [...keptActiveClocks, ...dormantClocks, ...overflowToDormant];

  // Available sparks capped separately: up to 6 plot sparks + up to 1 portable trace card
  // so an extra plot spark can never silently evict the trace card.
  const rank: Record<SparkItem["urgency"], number> = { ready: 3, brewing: 2, casual: 1 };
  const allAvailablePlots = next.sparks
    .filter((s) => s.status === "available" && s.sourceType !== "trace")
    .sort((a, b) => rank[b.urgency] - rank[a.urgency] || b.createdFloor - a.createdFloor);
  const availablePlots = allAvailablePlots.slice(0, SLOT_CAPS.MAX_AVAILABLE_PLOT_SPARKS);
  const overflowedAvailablePlots = allAvailablePlots.slice(SLOT_CAPS.MAX_AVAILABLE_PLOT_SPARKS);
  const availableTraces = next.sparks
    .filter((s) => s.status === "available" && s.sourceType === "trace")
    .sort((a, b) => b.createdFloor - a.createdFloor)
    .slice(0, SLOT_CAPS.MAX_AVAILABLE_TRACE_SPARKS);
  const available = [...availablePlots, ...availableTraces];
  const availableIdLower = new Set(
    available.map((s) => s.id.trim().toLowerCase()).filter(Boolean)
  );

  // Collect explicit prerequisite IDs referenced by surviving available sparks so expiring,
  // cooling, or slot-cap-evicting an unconsumed prerequisite never deletes its unmet record
  // and silently falsely unlocks a dependent spark.
  const referencedReqIds = new Set<string>();
  for (const s of available) {
    if (!Array.isArray(s.requiresSparkIds)) continue;
    const selfId = s.id.trim().toLowerCase();
    for (const reqId of s.requiresSparkIds) {
      const cleanReq = String(reqId || "").trim().toLowerCase();
      if (cleanReq && cleanReq !== selfId) {
        referencedReqIds.add(cleanReq);
      }
    }
  }

  const expiredTraces = next.sparks
    .filter((s) => s.sourceType === "trace" && s.status === "expired")
    .slice(-1);
  const expiredTraceIdLower = new Set(
    expiredTraces.map((s) => s.id.trim().toLowerCase()).filter(Boolean)
  );

  const allConsumed = next.sparks
    .filter((s) => s.status === "consumed")
    .sort((a, b) => (b.createdFloor || 0) - (a.createdFloor || 0));
  const consumedRecent = allConsumed.slice(0, 6);
  const consumedIdLower = new Set(
    consumedRecent.map((s) => s.id.trim().toLowerCase()).filter(Boolean)
  );
  const referencedExtraConsumed = allConsumed.slice(6).filter((s) => {
    const low = s.id.trim().toLowerCase();
    return Boolean(low && referencedReqIds.has(low) && !consumedIdLower.has(low) && !availableIdLower.has(low));
  });
  for (const s of referencedExtraConsumed) {
    const low = s.id.trim().toLowerCase();
    if (low) consumedIdLower.add(low);
  }

  // Retain unmet prerequisite tombstones (`expired`, `cold`, or slot-cap-evicted `available`)
  // strictly for IDs still referenced by surviving available sparks (garbage-collected once unreferenced).
  const retainedUnmetTombstones: SparkItem[] = [];
  const seenIds = new Set<string>([
    ...availableIdLower,
    ...expiredTraceIdLower,
    ...consumedIdLower,
  ]);
  for (const s of next.sparks) {
    if (s.status !== "expired" && s.status !== "cold") continue;
    const low = s.id.trim().toLowerCase();
    if (!low || !referencedReqIds.has(low) || seenIds.has(low)) continue;
    seenIds.add(low);
    retainedUnmetTombstones.push(s);
  }
  for (const s of overflowedAvailablePlots) {
    const low = s.id.trim().toLowerCase();
    if (!low || !referencedReqIds.has(low) || seenIds.has(low)) continue;
    seenIds.add(low);
    retainedUnmetTombstones.push({
      ...s,
      status: "expired",
      inProgress: false,
      inProgressFloor: undefined,
      inProgressSummary: undefined,
    });
  }

  next.sparks = [
    ...available,
    ...expiredTraces,
    ...consumedRecent,
    ...referencedExtraConsumed,
    ...retainedUnmetTombstones,
  ];

  // Narrative Freedom Principle: permanent coldMilestones and confirmed plantedTraces
  // are NEVER silently dropped by arbitrary FIFO caps — long-running stories retain full history.

  return next;
}

const SPARK_URGENCY_WEIGHT: Record<SparkItem["urgency"], number> = {
  ready: 3,
  brewing: 2,
  casual: 1,
};

const TRACE_PROSE_SINGLE_FLOOR_MAX_CHARS = 800;
const TRACE_PROSE_CATCHUP_FLOOR_MAX_CHARS = 500;

function isUsableRawSettlementProse(prose: string | undefined): boolean {
  const s = String(prose || "").trim();
  if (s.length < 4) return false;
  if (/^\[本轮正文未产出/.test(s)) return false;
  return true;
}

function buildStructuralProseSnapshot(
  prose: string,
  maxChars: number,
  alreadyTruncated = false
): { excerpt: string; truncated: boolean } {
  const clean = prose.trim();
  if (clean.length <= maxChars) {
    return { excerpt: clean, truncated: Boolean(alreadyTruncated) };
  }
  const headLen = Math.floor(maxChars * 0.45);
  const tailLen = Math.max(40, maxChars - headLen);
  return {
    excerpt: `${clean.slice(0, headLen)}\n…[中段省略]…\n${clean.slice(-tailLen)}`,
    truncated: true,
  };
}

/**
 * Pure deterministic trace provenance builder (V2 minimal model):
 * - Captures settlement floor(s), swipe(s), branchSig(s), uncovered catchup gaps, and bounded raw prose snapshots.
 * - Performs ZERO natural-language truth, negation, hearsay, keyword, or semantic equivalence judgment.
 */
export function buildTraceProseProvenance(params: {
  floor: number;
  swipeId: number;
  branchSig?: string;
  floorProse?: string;
  floorProseTruncated?: boolean;
  allowedCatchupFloors?: Array<{
    floor: number;
    swipeId?: number;
    branchSig?: string;
    prose?: string;
    wasTruncated?: boolean;
  }>;
  uncoveredMissedFloors?: number[];
}): {
  provenanceStatus: PlantedTraceProvenanceStatus;
  sourceFloors: number[];
  uncoveredFloors: number[];
  proseRefs: TraceProseSourceRef[];
} {
  const candidateEntries: Array<{
    floor: number;
    swipeId: number;
    branchSig?: string;
    prose?: string;
    wasTruncated?: boolean;
  }> = [];
  const seenFloors = new Set<number>();

  if (Array.isArray(params.allowedCatchupFloors)) {
    for (const item of params.allowedCatchupFloors) {
      if (
        !item ||
        typeof item.floor !== "number" ||
        !Number.isFinite(item.floor) ||
        item.floor < 0 ||
        item.floor >= params.floor
      ) {
        continue;
      }
      const fNum = Math.round(item.floor);
      if (seenFloors.has(fNum)) continue;
      seenFloors.add(fNum);
      candidateEntries.push({
        floor: fNum,
        swipeId:
          typeof item.swipeId === "number" && Number.isFinite(item.swipeId) && item.swipeId >= 0
            ? Math.round(item.swipeId)
            : 0,
        ...(typeof item.branchSig === "string" && item.branchSig.trim()
          ? { branchSig: item.branchSig.trim().slice(0, 48) }
          : {}),
        prose: item.prose,
        wasTruncated: item.wasTruncated,
      });
    }
  }

  const curFloor = Math.round(params.floor);
  if (!seenFloors.has(curFloor)) {
    seenFloors.add(curFloor);
    candidateEntries.push({
      floor: curFloor,
      swipeId:
        typeof params.swipeId === "number" && Number.isFinite(params.swipeId) && params.swipeId >= 0
          ? Math.round(params.swipeId)
          : 0,
      ...(typeof params.branchSig === "string" && params.branchSig.trim()
        ? { branchSig: params.branchSig.trim().slice(0, 48) }
        : {}),
      prose: params.floorProse,
      wasTruncated: params.floorProseTruncated,
    });
  }

  candidateEntries.sort((a, b) => a.floor - b.floor);
  const sourceFloors = candidateEntries.map((c) => c.floor);
  const perFloorCap =
    candidateEntries.length > 1
      ? TRACE_PROSE_CATCHUP_FLOOR_MAX_CHARS
      : TRACE_PROSE_SINGLE_FLOOR_MAX_CHARS;

  const proseRefs: TraceProseSourceRef[] = [];
  for (const entry of candidateEntries) {
    if (!isUsableRawSettlementProse(entry.prose)) continue;
    const snap = buildStructuralProseSnapshot(
      String(entry.prose || ""),
      perFloorCap,
      Boolean(entry.wasTruncated)
    );
    proseRefs.push({
      floor: entry.floor,
      swipeId: entry.swipeId,
      ...(entry.branchSig ? { branchSig: entry.branchSig } : {}),
      excerpt: snap.excerpt,
      ...(snap.truncated ? { truncated: true } : {}),
    });
  }

  const uncoveredFloors = Array.from(
    new Set(
      (Array.isArray(params.uncoveredMissedFloors) ? params.uncoveredMissedFloors : [])
        .filter((f): f is number => typeof f === "number" && Number.isFinite(f) && f >= 0 && f < curFloor)
        .map((f) => Math.round(f))
    )
  ).sort((a, b) => a - b);

  const provenanceStatus: PlantedTraceProvenanceStatus =
    proseRefs.length === 0
      ? "prose_unavailable"
      : uncoveredFloors.length > 0
        ? "prose_partial_gap"
        : "prose_attached";

  return { provenanceStatus, sourceFloors, uncoveredFloors, proseRefs };
}

export function formatPlantedTraceProvenanceBadge(
  record: Pick<PlantedTraceRecord, "provenanceVersion" | "provenanceStatus">
): string {
  if (record.provenanceVersion !== 2) {
    return "旧档历史记录·未经来源留档核验";
  }
  if (record.provenanceStatus === "prose_attached") {
    return "切口已核销防重推·附原始正文留档（未判真伪）";
  }
  if (record.provenanceStatus === "prose_partial_gap") {
    return "切口已核销防重推·漏跑正文有缺口（未判真伪）";
  }
  return "切口已核销防重推·缺正文留档（无法确认）";
}

export function applySyncResult(
  state: NdeV5State,
  sync: SyncCheckResult,
  floor: number,
  swipeId = 0,
  cooldownTurns = 5,
  options: {
    d0PressureMode?: D0PressureMode;
    d0RespectClimaxBlank?: boolean;
    d0MaxPlotSparks?: 1 | 2 | 3;
    branchSig?: string;
    /** P1-3: Strict allowlist of missed assistant floors actually inspected in this Sync call, with their own provenance. */
    allowedCatchupFloors?: Array<{
      floor: number;
      swipeId?: number;
      branchSig?: string;
      prose?: string;
      wasTruncated?: boolean;
    }>;
    /** V2 trace provenance: raw assistant prose of current settlement floor (optional; never semantically judged by TS). */
    floorProse?: string;
    /** V2 trace provenance: true if current floor prose was already truncated by harvester before Sync. */
    floorProseTruncated?: boolean;
    /** V2 trace provenance: missed assistant floors outside the catchup window whose prose could not be captured. */
    uncoveredMissedFloors?: number[];
    /** V5.3.3 true when the user turn had an explicit <<<...>>> director note (Directed yields gracefully). */
    hasExplicitDirectorNote?: boolean;
    /** V5.3.3 player's real character name (excluded from A02 auxiliary party name matching). */
    playerName?: string;
  } = {}
): { state: NdeV5State; retiredColdIds: string[]; trimmedPickIds: string[] } {
  const next = clonePlain(state);
  const effectiveCooldown = Math.max(2, Math.min(20, Math.round(cooldownTurns || 5)));
  const isSameFloorRerun = floor >= 0 && floor === state.micro.lastSyncedFloor;
  const effectiveBranchSig =
    typeof options.branchSig === "string" && options.branchSig.trim()
      ? options.branchSig.trim().slice(0, 48)
      : computeBranchSig({ chatBindingKey: next.chatBindingKey, floor, swipeId });
  const toSafeStringArray = (val: unknown): string[] =>
    Array.isArray(val)
      ? val.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
      : [];
  const consumedSet = new Set(
    toSafeStringArray(sync.consumed_spark_ids).length > 0
      ? toSafeStringArray(sync.consumed_spark_ids)
      : toSafeStringArray(sync.consumed_ids)
  );
  const expiredSet = new Set(
    toSafeStringArray(sync.expired_spark_ids).length > 0
      ? toSafeStringArray(sync.expired_spark_ids)
      : toSafeStringArray(sync.expired_ids)
  );
  // @legacy V5.0 sync compatibility fields (not emitted by V5.2.2 9-field Partner prompt)
  const leakedSet = new Set(toSafeStringArray(sync.leaked_spark_ids));
  const plantedSet = new Set(toSafeStringArray(sync.planted_seed_ids));
  const echoedSet = new Set(toSafeStringArray(sync.echoed_seed_ids));
  const anchoredSet = new Set(toSafeStringArray(sync.anchored_seed_ids));

  // Capture which sparks were ALREADY prerequisite-eligible before this turn's consumption
  // so TS never blindly auto-picks a newly unlocked dependent spark (e.g. L2) that Sync never saw or reviewed.
  const preTurnEligibleSparkIds = new Set(
    filterEligibleSparksByPrerequisites(state.macro.sparks).map((s) => s.id)
  );
  const inProgressSet = new Set(toSafeStringArray(sync.in_progress_spark_ids));
  const normalizedFactEpistemic = sanitizeEpistemicType(sync.fact_epistemic, "fact");
  const normalizedFactCertainty = sanitizeFactCertainty(sync.fact_certainty, "confirmed");
  const normalizedFactHolders = sanitizeStringList(sync.fact_holders, 6, 32);
  const normalizedFactInvolved = sanitizeStringList(sync.fact_involved, 6, 32);
  // P1-2 Dual Gate for `sp.inProgressSummary` -> @D0 onstage continuation:
  // Gate 1 (Public Epistemic Safety): ONLY confirmed, objective, publicly shared facts (no private/scoped holders).
  // Private character cognition still persists intact in backstage `recentFacts`.
  const isFactPublicSafeForD0Progress =
    normalizedFactEpistemic === "fact" &&
    normalizedFactCertainty === "confirmed" &&
    normalizedFactHolders.length === 0;
  const rawSyncFactForProgress =
    typeof sync.fact_line === "string" ? sync.fact_line.trim().slice(0, 140) : "";
  const safeSyncFactForProgress = isFactPublicSafeForD0Progress ? rawSyncFactForProgress : "";
  const matchedInProgressPlotSparks = next.macro.sparks.filter(
    (sp) =>
      inProgressSet.has(sp.id) &&
      !consumedSet.has(sp.id) &&
      !expiredSet.has(sp.id) &&
      sp.status === "available" &&
      sp.sourceType !== "trace"
  );
  // Gate 2 (Event Relevance): verify non-protagonist-only event relevance even when only 1 spark is in-progress
  // (prevents protagonist co-occurrence cross-talk and prevents unrelated scene beats like soup delivery from overwriting a spark).
  const factRelevantToSpark = (sp: SparkItem): boolean => {
    if (!safeSyncFactForProgress) return false;
    const rel = evaluateSparkEventRelevance(sp, {
      factLine: safeSyncFactForProgress,
      factInvolved: normalizedFactInvolved,
      allBoxSparks: next.macro.sparks,
      competingSparks: matchedInProgressPlotSparks,
      playerName: options.playerName,
    });
    return rel.relevant;
  };

  const retiredColdIds: string[] = [];
  const newlyArchivedTraceRecords: PlantedTraceRecord[] = [];
  const traceProvenance = buildTraceProseProvenance({
    floor,
    swipeId,
    branchSig: effectiveBranchSig,
    floorProse: options.floorProse,
    floorProseTruncated: options.floorProseTruncated,
    allowedCatchupFloors: options.allowedCatchupFloors,
    uncoveredMissedFloors: options.uncoveredMissedFloors,
  });

  // 1. Unified card-box reconciliation: consumed (archiving trace provenance into plantedTraces), expired, or in-progress
  for (const sp of next.macro.sparks) {
    sp.engagement = "neutral";
    sp.engagedTurns = 0;
    if (consumedSet.has(sp.id) && sp.status === "available") {
      sp.status = "consumed";
      delete sp.inProgress;
      delete sp.inProgressFloor;
      delete sp.inProgressSummary;
      if (sp.sourceType === "trace") {
        if (!Array.isArray(next.macro.plantedTraces)) next.macro.plantedTraces = [];
        const alreadyLogged = next.macro.plantedTraces.some((p) => p.id === sp.id && p.floor === floor);
        if (!alreadyLogged) {
          const rec: PlantedTraceRecord = {
            id: sp.id,
            focus: sp.sourceId || "暗线埋点",
            // Keep original planned motif strictly for backstage/diagnostic traceability (NEVER copied into echo or fed back as prose fact).
            motif: sp.onstage_spark,
            echo: "",
            floor,
            swipeId,
            status: "planted",
            provenanceVersion: 2,
            branchSig: effectiveBranchSig,
            provenanceStatus: traceProvenance.provenanceStatus,
            sourceFloors: traceProvenance.sourceFloors,
            ...(traceProvenance.uncoveredFloors.length > 0
              ? { uncoveredFloors: traceProvenance.uncoveredFloors }
              : {}),
            ...(traceProvenance.proseRefs.length > 0
              ? { proseRefs: clonePlain(traceProvenance.proseRefs) }
              : {}),
          };
          next.macro.plantedTraces.push(rec);
          newlyArchivedTraceRecords.push(rec);
        }
        next.micro.lastTraceLandedFloor = floor;
      }
      continue;
    }
    if (expiredSet.has(sp.id) && sp.status === "available") {
      sp.status = "expired";
      sp.engagement = "cold";
      delete sp.inProgress;
      delete sp.inProgressFloor;
      delete sp.inProgressSummary;
      retiredColdIds.push(sp.id);
      continue;
    }
    if (inProgressSet.has(sp.id) && sp.status === "available" && sp.sourceType !== "trace") {
      sp.inProgress = true;
      sp.inProgressFloor = floor;
      if (safeSyncFactForProgress && factRelevantToSpark(sp)) {
        sp.inProgressSummary = safeSyncFactForProgress;
      } else {
        // Never recycle an earlier turn's summary as THIS turn's "最新公开进展" when
        // the current turn's fact is private, uncertain, or not reliably attributable to this spark.
        delete sp.inProgressSummary;
      }
    } else if (
      sp.inProgress &&
      sp.status === "available" &&
      sp.inProgressSummary &&
      floor > (sp.inProgressFloor || 0)
    ) {
      // Spark stayed inProgress from an earlier floor without a verified update on this newer floor:
      // clear stale summary so @D0 uses the neutral continuation cue instead of replaying old progress.
      delete sp.inProgressSummary;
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

  // 3. A03 Idempotent Situation Clocks (Write-Scope ACL + Continue-safe binding:floor:swipe lock + deadline/skip/anchor guards)
  const tickKey = computeClockTickKey(next.chatBindingKey, floor, swipeId);
  const clockOutcome = applyIdempotentClockTicks(
    Array.isArray(next.macro.clocks) ? next.macro.clocks : [],
    sync.clock_ticks,
    tickKey,
    next.micro.clockTickedKeys,
    floor,
    {
      swipeId,
      inWorldTimeAnchor:
        typeof sync.in_world_time === "string" && sync.in_world_time.trim()
          ? sync.in_world_time.trim()
          : next.micro.inWorldTimeAnchor,
      chatBindingKey: next.chatBindingKey,
    }
  );
  next.macro.clocks = clockOutcome.clocks;
  next.micro.clockTickedKeys = clockOutcome.clockTickedKeys;

  // 4. Micro ledger & Partner floor observations
  const prevTurnCountedFloor =
    typeof state.micro.lastTurnCountedFloor === "number"
      ? state.micro.lastTurnCountedFloor
      : state.micro.lastSyncedFloor;
  const isNewFloorAdvance = !isSameFloorRerun && floor > prevTurnCountedFloor;
  next.micro.lastSyncedFloor = floor;
  next.micro.lastBranchSig = effectiveBranchSig;
  next.micro.activeSwipeFloor = floor;
  next.micro.activeSwipeId = swipeId;
  delete next.micro.unverifiedSwipeFloor;
  if (isNewFloorAdvance) {
    next.micro.turnsSinceBrain += 1;
    // Advance Session-Scoped avoidance anchor TTL on genuinely new assistant turns
    const ttlStep = selectLocalAvoidanceAnchors(next.sessionMeta, floor, 1);
    next.sessionMeta = ttlStep.sessionMeta;
  }
  next.micro.lastTurnCountedFloor = Math.max(prevTurnCountedFloor, floor);
  if (typeof sync.in_world_time === "string" && sync.in_world_time.trim()) {
    next.micro.inWorldTimeAnchor = sync.in_world_time.trim().slice(0, 80);
  }
  // Multi-floor catch-up facts (P1-3: strictly validated against inspected missed assistant floors + bound to each source floor's own provenance)
  const allowedCatchupMap = new Map<number, { floor: number; swipeId: number; branchSig: string }>();
  if (Array.isArray(options.allowedCatchupFloors)) {
    for (const meta of options.allowedCatchupFloors) {
      if (
        !meta ||
        typeof meta.floor !== "number" ||
        !Number.isFinite(meta.floor) ||
        meta.floor < 0 ||
        meta.floor >= floor
      ) {
        continue;
      }
      const fNum = Math.round(meta.floor);
      const sNum =
        typeof meta.swipeId === "number" && Number.isFinite(meta.swipeId) && meta.swipeId >= 0
          ? Math.round(meta.swipeId)
          : 0;
      const bSig =
        typeof meta.branchSig === "string" && meta.branchSig.trim()
          ? meta.branchSig.trim().slice(0, 48)
          : computeBranchSig({ chatBindingKey: next.chatBindingKey, floor: fNum, swipeId: sNum });
      allowedCatchupMap.set(fNum, { floor: fNum, swipeId: sNum, branchSig: bSig });
    }
  }
  if (Array.isArray(sync.recovered_facts) && sync.recovered_facts.length > 0 && allowedCatchupMap.size > 0) {
    for (const rf of sync.recovered_facts) {
      if (!rf || typeof rf.fact !== "string" || !rf.fact.trim()) continue;
      if (typeof rf.floor !== "number" || !Number.isFinite(rf.floor)) continue;
      const srcMeta = allowedCatchupMap.get(Math.round(rf.floor));
      if (!srcMeta) continue;
      next.micro.recentFacts = upsertLedgerFact(
        next.micro.recentFacts,
        {
          floor: srcMeta.floor,
          swipeId: srcMeta.swipeId,
          fact: rf.fact.trim(),
          epistemicType: sanitizeEpistemicType(rf.epistemic_type, "fact"),
          certainty: sanitizeFactCertainty(rf.certainty, "confirmed"),
          involvedEntities: sanitizeStringList(rf.involved, 6, 32),
          holders: sanitizeStringList(rf.holders, 6, 32),
          ...(typeof rf.evidence === "string" && rf.evidence.trim()
            ? { evidence: rf.evidence.trim().slice(0, 120) }
            : {}),
          branchSig: srcMeta.branchSig,
          source: "catchup",
        },
        { replaceSameFloorSync: false, maxItems: SLOT_CAPS.MAX_RECENT_FACTS }
      );
    }
  }
  if (typeof sync.fact_line === "string" && sync.fact_line.trim()) {
    next.micro.recentFacts = upsertLedgerFact(
      next.micro.recentFacts,
      {
        floor,
        swipeId,
        branchSig: effectiveBranchSig,
        fact: sync.fact_line.trim().slice(0, 180),
        epistemicType: sanitizeEpistemicType(sync.fact_epistemic, "fact"),
        certainty: sanitizeFactCertainty(sync.fact_certainty, "confirmed"),
        involvedEntities: sanitizeStringList(sync.fact_involved, 6, 32),
        holders: sanitizeStringList(sync.fact_holders, 6, 32),
        ...(typeof sync.fact_evidence === "string" && sync.fact_evidence.trim()
          ? { evidence: sync.fact_evidence.trim().slice(0, 120) }
          : {}),
        source: "sync",
      },
      { replaceSameFloorSync: isSameFloorRerun, maxItems: SLOT_CAPS.MAX_RECENT_FACTS }
    );
  }
  if (newlyArchivedTraceRecords.length > 0) {
    const sourceFloorSet = new Set(traceProvenance.sourceFloors);
    const linkedIds = Array.from(
      new Set(
        (next.micro.recentFacts || [])
          .filter(
            (f) =>
              Boolean(f.id) &&
              sourceFloorSet.has(f.floor) &&
              (f.source === "sync" || f.source === "catchup")
          )
          .map((f) => String(f.id))
      )
    );
    if (linkedIds.length > 0) {
      for (const rec of newlyArchivedTraceRecords) {
        rec.relatedFactIds = [...linkedIds];
      }
    }
  }
  if (typeof sync.improv_seed === "string" && sync.improv_seed.trim()) {
    const list = (Array.isArray(next.micro.improvSeeds) ? next.micro.improvSeeds : []).filter(
      (item) => !isSameFloorRerun || item.floor !== floor
    );
    list.push({ floor, detail: sync.improv_seed.trim().slice(0, 160) });
    next.micro.improvSeeds = list.slice(-SLOT_CAPS.MAX_IMPROV_SEEDS);
  }

  if (typeof sync.brief_for_brain === "string" && sync.brief_for_brain.trim()) {
    next.micro.partnerFieldNote = sync.brief_for_brain.trim().slice(0, 260);
    next.micro.partnerFieldNoteFloor = floor;
  }

  if (sync.scene_shifted === true) {
    next.micro.staleOnstageDirection = true;
    next.micro.topologyDriftFloor = floor;
    const safeBrief = typeof sync.brief_for_brain === "string" ? sync.brief_for_brain.trim() : "";
    const safeFact = typeof sync.fact_line === "string" ? sync.fact_line.trim() : "";
    next.micro.topologyDriftReason = (safeBrief || safeFact || "场景或局势已翻篇").slice(0, 140);
  }

  const rawPickList = Array.isArray(sync.d0_pick_ids)
    ? sync.d0_pick_ids.map((x) => String(x || "").trim()).filter(Boolean)
    : typeof sync.d0_pick_id === "string" && sync.d0_pick_id.trim()
      ? [sync.d0_pick_id.trim()]
      : [];

  const level = sync.intensity === "peak" || sync.intensity === "friction" ? sync.intensity : "calm";
  const rawMood = typeof sync.tension_mood === "string" ? sync.tension_mood.trim().toLowerCase() : "";
  const tensionMood: TensionMood | undefined =
    rawMood === "conflict" || rawMood === "intimate" || rawMood === "aftermath" || rawMood === "neutral"
      ? rawMood
      : undefined;
  const lastTension = next.micro.tensionHistory[next.micro.tensionHistory.length - 1];
  if (isSameFloorRerun && lastTension && lastTension.floor === floor) {
    lastTension.level = level;
    if (tensionMood) lastTension.mood = tensionMood;
    else delete lastTension.mood;
  } else {
    next.micro.tensionHistory.push(tensionMood ? { floor, level, mood: tensionMood } : { floor, level });
  }
  if (next.micro.tensionHistory.length > SLOT_CAPS.MAX_TENSION_HISTORY) {
    next.micro.tensionHistory = next.micro.tensionHistory.slice(-SLOT_CAPS.MAX_TENSION_HISTORY);
  }

  next.macro.ambientTrace = null;
  next.macro = enforceSlotCaps(next.macro);

  const lastTraceLanded =
    typeof next.micro.lastTraceLandedFloor === "number" ? next.micro.lastTraceLandedFloor : -1;
  const traceInLandedCooldown =
    lastTraceLanded >= 0 && floor - lastTraceLanded < SLOT_CAPS.TRACE_COOLDOWN_FLOORS;

  // Once a scene shift or replan invalidated the current card box (`staleOnstageDirection === true`),
  // forbid Sync from reviving obsolete plot spark IDs from that box while awaiting Brain replan
  // (valid portable `trace` sparks remain eligible, and player manual picks are handled separately).
  const isStaleBoxPendingReplan = Boolean(next.micro.staleOnstageDirection);

  const maxPlotPicks = sanitizeD0MaxPlotSparks(options.d0MaxPlotSparks);
  const validPickIds: string[] = [];
  const trimmedPickIds: string[] = [];
  const pickFilterDiagnostics: string[] = [];
  const pushPickDiagnostic = (reason: string) => {
    if (reason && !pickFilterDiagnostics.includes(reason)) {
      pickFilterDiagnostics.push(reason);
    }
  };
  let suppressedTraceOnlyPick = false;
  let pickedPlotCount = 0;
  let pickedTraceCount = 0;
  for (const id of rawPickList) {
    const sparkById = next.macro.sparks.find((sp) => sp.id === id);
    if (!sparkById || sparkById.status !== "available" || sparkById.blockedLeak) {
      pushPickDiagnostic(`invalid_or_unavailable_id:${id}`);
      continue;
    }
    if (validPickIds.includes(id)) continue;
    if (!isSparkPrerequisiteMet(sparkById, next.macro.sparks)) {
      pushPickDiagnostic(`prerequisite_blocked:${id}`);
      continue;
    }
    // P2 Unified Prerequisite Review Gate: reject newly unlocked dependent sparks that only became eligible
    // AFTER this turn's consumption (Sync never saw them in this turn's prompt), keeping nextD0PickIds
    // and unreviewedUnlockedSparkIds strictly consistent.
    if (sparkById.sourceType !== "trace" && !preTurnEligibleSparkIds.has(sparkById.id)) {
      trimmedPickIds.push(id);
      pushPickDiagnostic(`unreviewed_unlocked_filtered:${id}`);
      continue;
    }
    if (sparkById.sourceType === "trace") {
      if (
        (sparkById.shownCount || 0) >= 2 ||
        sparkById.lastShownFloor === floor ||
        traceInLandedCooldown
      ) {
        suppressedTraceOnlyPick = true;
        pushPickDiagnostic(`trace_cooldown_or_cap_filtered:${id}`);
        continue;
      }
      if (pickedTraceCount >= 1) {
        trimmedPickIds.push(id);
        pushPickDiagnostic(`trace_cooldown_or_cap_filtered:${id}`);
        continue;
      }
      pickedTraceCount += 1;
    } else {
      if (isStaleBoxPendingReplan) {
        trimmedPickIds.push(id);
        pushPickDiagnostic(`stale_box_filtered:${id}`);
        continue;
      }
      // Respect user-configurable single-turn plot spark cap (default 1, configurable 1/2/3 + optional 1 trace)
      if (pickedPlotCount >= maxPlotPicks) {
        trimmedPickIds.push(id);
        continue;
      }
      pickedPlotCount += 1;
    }
    validPickIds.push(id);
  }
  next.micro.lastTrimmedPickIds = trimmedPickIds;

  const remainingPlotSparks = filterEligibleSparksByPrerequisites(next.macro.sparks)
    .filter((sp) => sp.sourceType !== "trace")
    .sort(
      (a, b) =>
        (SPARK_URGENCY_WEIGHT[b.urgency] || 2) - (SPARK_URGENCY_WEIGHT[a.urgency] || 2) ||
        (a.shownCount || 0) - (b.shownCount || 0)
    );
  // V5.3.4 Safe-Exit Responsibility Separation:
  // `isSafeExit` cards are preserved for explicit Sync selection (e.g. player withdrawal/breather)
  // and user manual control, but MUST NEVER serve as ordinary advancing auto-fallback sparks.
  const remainingOrdinaryPlotSparks = remainingPlotSparks.filter((sp) => !sp.isSafeExit);
  const remainingSafeExitSparks = remainingPlotSparks.filter((sp) => Boolean(sp.isSafeExit));
  // V5.3.3+ P1 Branch-B Guard: TS auto-fallback may ONLY pick ordinary plot sparks that were already prerequisite-met
  // BEFORE this turn's consumption (preventing blind auto-injection of newly unlocked L2/L3 cards or safe-exit cards).
  const autoFallbackPlotSparks = remainingOrdinaryPlotSparks.filter((sp) =>
    preTurnEligibleSparkIds.has(sp.id)
  );
  next.micro.unreviewedUnlockedSparkIds = remainingPlotSparks
    .filter((sp) => !preTurnEligibleSparkIds.has(sp.id))
    .map((sp) => sp.id);
  const pressureMode: D0PressureMode = options.d0PressureMode || "auto";
  const respectClimaxBlank = options.d0RespectClimaxBlank !== false;
  const rawPressure = typeof sync.d0_pressure === "string" ? sync.d0_pressure.trim() : "";
  const normalizedSyncPressure: D0PressureLevel =
    rawPressure === "guided" || rawPressure === "assertive" ? rawPressure : "subtle";
  const normalizedSyncPressureReason =
    rawPressure === "subtle" || rawPressure === "guided" || rawPressure === "assertive"
      ? String(sync.d0_pressure_reason || "").trim().slice(0, 40)
      : "";

  const rawMode = typeof sync.next_stage_mode === "string" ? sync.next_stage_mode.trim() : "";
  const briefText = typeof sync.brief_for_brain === "string" ? sync.brief_for_brain.trim() : "";
  const isUrgentReplan =
    rawMode === "replan_urgent" || (!rawMode && sync.wake_brain === "urgent");
  let stageMode: "play_picks" | "decelerate" | "climax_blank" | "replan_now" | "" =
    rawMode === "play_picks" || rawMode === "decelerate" || rawMode === "climax_blank"
      ? rawMode
      : rawMode === "replan_now" || rawMode === "replan_urgent"
        ? "replan_now"
        : "";

  const rawPickFieldMissing =
    !Array.isArray(sync.d0_pick_ids) &&
    !(typeof sync.d0_pick_id === "string" && sync.d0_pick_id.trim().length > 0);
  const expectsPickList =
    rawMode === "play_picks" || (!rawMode && !sync.wake_brain);
  if (rawPickList.length === 0 && expectsPickList) {
    pushPickDiagnostic("raw_empty");
    if (rawPickFieldMissing) {
      pushPickDiagnostic("missing_pick_field");
    }
  }

  if (!stageMode) {
    if (sync.wake_brain === "urgent" || sync.wake_brain === "soft" || sync.wake_brain === true) {
      stageMode = "replan_now";
    } else if (validPickIds.length === 0) {
      stageMode = level === "peak" ? "climax_blank" : "replan_now";
    } else {
      stageMode = "play_picks";
    }
  }

  // Only fall back from soft replan_now to play_picks when Sync selected a real ordinary (non-trace, non-safe-exit)
  // plot spark and did not signal a scene shift, stale pending replan, or explicit urgent replan.
  const hasOrdinaryPlotPick = validPickIds.some((id) => {
    const sp = next.macro.sparks.find((s) => s.id === id);
    return Boolean(sp && sp.sourceType !== "trace" && !sp.isSafeExit);
  });
  if (
    stageMode === "replan_now" &&
    !isUrgentReplan &&
    hasOrdinaryPlotPick &&
    !sync.scene_shifted &&
    !isStaleBoxPendingReplan
  ) {
    stageMode = "play_picks";
  }

  // Record traceable empty-pick diagnostics whenever Sync's pick list resolved to zero valid IDs
  // (or had explicitly filtered IDs before fallback), preserving ALL mixed causes without discarding them.
  next.micro.lastEmptyPickDiagnostics =
    validPickIds.length === 0 && (expectsPickList || pickFilterDiagnostics.length > 0)
      ? [...pickFilterDiagnostics]
      : [];

  const explicitSyncPickIds = [...validPickIds];
  let holdingForUnreviewedUnlock = false;

  // NEVER interpret `play_picks + []` as intentional active zero-card continuation.
  // When play_picks yields zero valid IDs (e.g. raw empty, invalid/prereq-blocked/unreviewed/cooled-down trace/stale IDs),
  // fall back ONLY to an already-reviewed ordinary (non-safe-exit) plot spark, hold for unreviewed unlocks, or hand off to replan_now.
  if (stageMode === "play_picks" && validPickIds.length === 0) {
    if (level === "peak" && respectClimaxBlank) {
      stageMode = "climax_blank";
    } else if (
      autoFallbackPlotSparks.length > 0 &&
      !isStaleBoxPendingReplan &&
      (suppressedTraceOnlyPick || !sync.scene_shifted)
    ) {
      validPickIds.push(autoFallbackPlotSparks[0].id);
    } else if (
      next.micro.unreviewedUnlockedSparkIds.length > 0 &&
      !isStaleBoxPendingReplan &&
      !sync.scene_shifted
    ) {
      // Fresh box still holds newly unlocked dependent spark(s) awaiting next-turn Sync review:
      // keep this turn blank without poisoning the box as stale (`staleOnstageDirection`) or waking Brain.
      holdingForUnreviewedUnlock = true;
    } else {
      stageMode = "replan_now";
    }
  }

  const pickedPlotSparks = validPickIds
    .map((id) => next.macro.sparks.find((s) => s.id === id))
    .filter((s): s is SparkItem => Boolean(s && s.sourceType !== "trace"));
  const isSafeExitOnlyPick =
    pickedPlotSparks.length > 0 && pickedPlotSparks.every((s) => Boolean(s.isSafeExit));
  const isMixedSafeExitAutoPick =
    !isSafeExitOnlyPick && pickedPlotSparks.some((s) => Boolean(s.isSafeExit));

  if (pressureMode === "auto") {
    if (stageMode === "play_picks" && !holdingForUnreviewedUnlock) {
      if (isSafeExitOnlyPick) {
        // V5.3.4: Safe-exit cards explicitly selected by Sync must never receive auto guided/assertive push.
        next.micro.lastD0Pressure = "subtle";
        next.micro.lastD0PressureReason =
          normalizedSyncPressure === "subtle" && normalizedSyncPressureReason
            ? normalizedSyncPressureReason
            : "退路卡自动降档轻托";
      } else {
        // In mixed auto picks (`[ordinary, safeExit]`), ordinary advancing card retains its legitimate pressure;
        // firewall.ts independently demotes the accompanying safe-exit card to optional low-pressure framing.
        next.micro.lastD0Pressure = normalizedSyncPressure;
        next.micro.lastD0PressureReason =
          isMixedSafeExitAutoPick && normalizedSyncPressure !== "subtle" && !normalizedSyncPressureReason
            ? "主推进保持原档，同轮退路卡单卡轻托"
            : normalizedSyncPressureReason;
      }
    } else {
      next.micro.lastD0Pressure = "subtle";
      next.micro.lastD0PressureReason = "";
    }
  } else {
    next.micro.lastD0Pressure = "subtle";
    next.micro.lastD0PressureReason = "";
  }

  next.micro.nextDecelerateLens = undefined;
  next.micro.nextNonEventAnchor = "";
  next.micro.nextDecelerateReason = "";
  next.micro.nextD0Reason = "";
  next.micro.nextD0ReasonCode = undefined;

  if (stageMode === "replan_now") {
    const safeWakeReason = typeof sync.wake_reason === "string" ? sync.wake_reason.trim() : "";
    const wakeReasonText = (
      briefText ||
      safeWakeReason ||
      "当前卡片盒已无合适切口或局势翻篇，唤醒总编剧换盒"
    ).slice(0, 140);
    const canHoldSoftReplanInsideCooldown =
      !isUrgentReplan &&
      !sync.scene_shifted &&
      !isStaleBoxPendingReplan &&
      next.micro.turnsSinceBrain < effectiveCooldown;
    const softHeldByCooldownWithOrdinary =
      canHoldSoftReplanInsideCooldown && autoFallbackPlotSparks.length > 0;
    const softHeldByCooldownWithReserveCards =
      canHoldSoftReplanInsideCooldown &&
      autoFallbackPlotSparks.length === 0 &&
      (remainingSafeExitSparks.length > 0 || next.micro.unreviewedUnlockedSparkIds.length > 0);

    if (softHeldByCooldownWithOrdinary) {
      if (level === "peak" && respectClimaxBlank) {
        // Climax turn inside cooldown: yield the stage cleanly without dropping an interruptive spark
        next.micro.lastPartnerWakeDecision = "no";
        next.micro.lastPartnerWakeReason = "";
        next.micro.pendingTopologyChange = false;
        next.micro.topologyChangeReason = "";
        next.micro.nextD0PickIds = [];
        next.micro.nextD0PickId = "";
        next.micro.nextD0Action = "keep_blank";
      } else {
        // Soft replan inside cooldown with ordinary advancing ammo remaining: record "soft" (deferred until
        // cooldown elapses or ammo empties) and stage 1 already-reviewed ordinary plot spark.
        next.micro.lastPartnerWakeDecision = "soft";
        next.micro.lastPartnerWakeReason = wakeReasonText;
        next.micro.pendingTopologyChange = false;
        next.micro.topologyChangeReason = "";
        next.micro.nextD0PickIds = [autoFallbackPlotSparks[0].id];
        next.micro.nextD0PickId = autoFallbackPlotSparks[0].id;
        next.micro.nextD0Action = "pick";
        if (level === "peak" && pressureMode === "auto") {
          next.micro.lastD0Pressure = "subtle";
          next.micro.lastD0PressureReason =
            normalizedSyncPressure === "subtle" && normalizedSyncPressureReason
              ? normalizedSyncPressureReason
              : "高潮/温存期降档轻托";
        }
      }
    } else if (softHeldByCooldownWithReserveCards) {
      // V5.3.4 Decoupled State: Inside cooldown with NO scene shift and NO urgent replan, only safe-exit
      // or unreviewed-unlocked cards remain. Do NOT force a safe-exit card onto the stage, do NOT falsely
      // mark `staleOnstageDirection = true` (which would poison valid onstage boundaries/context), and do
      // NOT pierce cooldown prematurely — hold deferred `soft` replan with clean `keep_blank` until cooldown
      // elapses or Sync explicitly selects a valid reserve card.
      next.micro.lastPartnerWakeDecision = "soft";
      next.micro.lastPartnerWakeReason = wakeReasonText;
      next.micro.pendingTopologyChange = false;
      next.micro.topologyChangeReason = "";
      next.micro.nextD0PickIds = [];
      next.micro.nextD0PickId = "";
      next.micro.nextD0Action = "keep_blank";
      next.micro.nextD0Reason = "盒内仅余退路或待审切口，冷静期内暂留白待换盒";
      next.micro.nextD0ReasonCode = "cooldown_reserve_hold";
    } else {
      const prevWakeWasUrgent = state.micro.lastPartnerWakeDecision === "urgent";
      next.micro.lastPartnerWakeDecision = isUrgentReplan || prevWakeWasUrgent ? "urgent" : "soft";
      next.micro.lastPartnerWakeReason =
        wakeReasonText || state.micro.lastPartnerWakeReason || "当前卡片盒已失效，待总编剧换盒";
      next.micro.staleOnstageDirection = true;
      if (sync.scene_shifted === true || isUrgentReplan) {
        next.micro.pendingTopologyChange = true;
        next.micro.topologyChangeReason = wakeReasonText;
        next.micro.topologyDriftFloor = floor;
        next.micro.topologyDriftReason = wakeReasonText;
      }
      next.micro.nextD0PickIds = [];
      next.micro.nextD0PickId = "";
      next.micro.nextD0Action = "keep_blank";
    }
  } else if (stageMode === "decelerate") {
    const rawLens = typeof sync.decelerate_lens === "string" ? sync.decelerate_lens.trim().toLowerCase() : "";
    const normalizedLens: DecelerateLens =
      rawLens === "inward_trace" || rawLens === "tabletop_profile" ? rawLens : "air_aftermath";
    const cleanAnchor =
      typeof sync.non_event_anchor === "string" ? sync.non_event_anchor.trim().slice(0, 180) : "";
    const cleanDecelReason = (
      normalizedSyncPressureReason ||
      briefText ||
      ""
    ).slice(0, 80);
    if (!isStaleBoxPendingReplan) {
      next.micro.lastPartnerWakeDecision = "no";
      next.micro.lastPartnerWakeReason = "";
      next.micro.pendingTopologyChange = false;
      next.micro.topologyChangeReason = "";
    } else if (next.micro.lastPartnerWakeDecision === "no") {
      next.micro.lastPartnerWakeDecision = "soft";
      next.micro.lastPartnerWakeReason =
        next.micro.lastPartnerWakeReason || next.micro.topologyDriftReason || "旧卡盒待总编剧重编";
    }
    next.micro.nextD0PickIds = [];
    next.micro.nextD0PickId = "";
    next.micro.nextD0Action = "decelerate";
    next.micro.nextDecelerateLens = normalizedLens;
    next.micro.nextNonEventAnchor = cleanAnchor;
    next.micro.nextDecelerateReason = cleanDecelReason;
  } else if (stageMode === "climax_blank") {
    if (!respectClimaxBlank && !isStaleBoxPendingReplan && autoFallbackPlotSparks.length > 0) {
      next.micro.lastPartnerWakeDecision = "no";
      next.micro.lastPartnerWakeReason = "";
      next.micro.pendingTopologyChange = false;
      next.micro.topologyChangeReason = "";
      next.micro.nextD0PickIds = [autoFallbackPlotSparks[0].id];
      next.micro.nextD0PickId = autoFallbackPlotSparks[0].id;
      next.micro.nextD0Action = "pick";
      if (pressureMode === "auto") {
        next.micro.lastD0Pressure = "subtle";
        next.micro.lastD0PressureReason =
          normalizedSyncPressure === "subtle" && normalizedSyncPressureReason
            ? normalizedSyncPressureReason
            : "高潮/温存期降档轻托";
      }
    } else if (!respectClimaxBlank) {
      // User disabled climax silence yielding AND no ordinary plot sparks remain: hand off to Brain replenishment
      next.micro.lastPartnerWakeDecision =
        state.micro.lastPartnerWakeDecision === "urgent" ? "urgent" : "soft";
      next.micro.lastPartnerWakeReason =
        briefText ||
        next.micro.lastPartnerWakeReason ||
        "高潮/温存让戏已关闭且盒内无可用切口，唤醒总编剧补卡";
      if (!isStaleBoxPendingReplan) {
        next.micro.pendingTopologyChange = false;
        next.micro.topologyChangeReason = "";
      }
      next.micro.nextD0PickIds = [];
      next.micro.nextD0PickId = "";
      next.micro.nextD0Action = "keep_blank";
    } else {
      if (!isStaleBoxPendingReplan) {
        next.micro.lastPartnerWakeDecision = "no";
        next.micro.lastPartnerWakeReason = "";
        next.micro.pendingTopologyChange = false;
        next.micro.topologyChangeReason = "";
      } else if (next.micro.lastPartnerWakeDecision === "no") {
        next.micro.lastPartnerWakeDecision = "soft";
        next.micro.lastPartnerWakeReason =
          next.micro.lastPartnerWakeReason || next.micro.topologyDriftReason || "旧卡盒待总编剧重编";
      }
      next.micro.nextD0PickIds = [];
      next.micro.nextD0PickId = "";
      next.micro.nextD0Action = "keep_blank";
    }
  } else if (holdingForUnreviewedUnlock) {
    next.micro.lastPartnerWakeDecision = "no";
    next.micro.lastPartnerWakeReason = "";
    next.micro.pendingTopologyChange = false;
    next.micro.topologyChangeReason = "";
    next.micro.nextD0PickIds = [];
    next.micro.nextD0PickId = "";
    next.micro.nextD0Action = "keep_blank";
    next.micro.nextD0Reason = "新解锁切口待下轮场记核验，本轮暂留白";
    next.micro.nextD0ReasonCode = "unreviewed_unlock_hold";
  } else {
    if (!isStaleBoxPendingReplan) {
      next.micro.lastPartnerWakeDecision = "no";
      next.micro.lastPartnerWakeReason = "";
      next.micro.pendingTopologyChange = false;
      next.micro.topologyChangeReason = "";
    } else if (next.micro.lastPartnerWakeDecision === "no") {
      // Stale box still awaiting Brain replan (only valid trace sparks can reach this branch):
      // keep pending replan signals intact so Brain still refreshes the obsolete box.
      next.micro.lastPartnerWakeDecision = "soft";
      next.micro.lastPartnerWakeReason =
        next.micro.lastPartnerWakeReason || next.micro.topologyDriftReason || "旧卡盒待总编剧重编";
    }
    next.micro.nextD0PickIds = validPickIds.slice(0, maxPlotPicks + 1);
    next.micro.nextD0PickId = next.micro.nextD0PickIds[0] || "";
    next.micro.nextD0Action = "pick";
  }

  // Directive-freeze persistence: while new/edited directives have not yet been digested
  // by Brain (appliedDirectivesSig mismatch), Sync still records facts/consumptions/expirations
  // cleanly, but MUST keep old sparks frozen so conflicting pre-directive cards cannot resurrect.
  if (hasUnappliedDirectiveChange(next)) {
    next.micro.nextD0Action = "keep_blank";
    next.micro.nextD0PickIds = [];
    next.micro.nextD0PickId = "";
    next.micro.nextDecelerateLens = undefined;
    next.micro.nextNonEventAnchor = "";
    next.micro.nextDecelerateReason = "";
    next.micro.nextD0Reason = "新钉板方向待重编，暂缓旧切口";
    next.micro.nextD0ReasonCode = "directive_freeze";
  }

  // V5.3.2/V5.3.3 Unified Narrative Funnel (Spread / Candidate / Converged / Directed + sparse player_stance)
  const wasManualPickOrBlank =
    isManualPickReason(state.micro) || isManualBlankReason(state.micro);
  const funnelOutcome = advanceFunnelOnSync({
    funnel: next.macro.funnel,
    sparks: next.macro.sparks,
    consumedIds: Array.from(consumedSet),
    inProgressIds: Array.from(inProgressSet),
    factLine: typeof sync.fact_line === "string" ? sync.fact_line : "",
    factInvolved: sanitizeStringList(sync.fact_involved, 6, 32),
    factEpistemic: sanitizeEpistemicType(sync.fact_epistemic, "fact"),
    factCertainty: sanitizeFactCertainty(sync.fact_certainty, "confirmed"),
    improvSeed: typeof sync.improv_seed === "string" ? sync.improv_seed : "",
    sceneShifted: sync.scene_shifted === true,
    nextStageMode: stageMode || rawMode || "play_picks",
    floor,
    isNewFloorAdvance,
    playerStance: sanitizePlayerStance(sync.player_stance),
    directedStep: sync.directed_step,
    d0PickIds: explicitSyncPickIds,
    playerName: options.playerName,
    recentImprovSeeds: next.micro.improvSeeds,
    hasExplicitDirectorNote: options.hasExplicitDirectorNote,
    isManualOverride: wasManualPickOrBlank,
  });
  next.macro.funnel = funnelOutcome.funnel;
  if (funnelOutcome.convergePierceTriggered) {
    next.micro.pendingConvergePierce = true;
    next.micro.convergePierceReason = funnelOutcome.convergePierceReason;
  } else if (funnelOutcome.softExitTriggered) {
    next.micro.pendingConvergePierce = false;
    next.micro.convergePierceReason = "";
    retireExitedFocusSparks(
      next,
      funnelOutcome.exitedFocus || "",
      funnelOutcome.exitedEntities || [],
      "玩家已取道退路离开旧焦点，暂留白承接当前转向"
    );
  } else if (next.macro.funnel.mode !== "converged" && next.micro.pendingConvergePierce) {
    next.micro.pendingConvergePierce = false;
    next.micro.convergePierceReason = "";
  }

  // V5.3.3 L0 Sparse A02 Two-Column Adjudication + Onstage Camera Presence Reconciliation
  let explicitOnstageA02Ids: string[] = [];
  let explicitOffstageA02Ids: string[] = [];
  let implicitConfrontationA02Ids: string[] = [];
  if (Array.isArray(sync.a02_updates) && sync.a02_updates.length > 0) {
    const a02Res = applySyncA02Updates(next.macro.hardLedgers, sync.a02_updates, floor);
    next.macro.hardLedgers = a02Res.ledgers;
    explicitOnstageA02Ids = a02Res.explicitOnstageIds;
    explicitOffstageA02Ids = a02Res.explicitOffstageIds;
    implicitConfrontationA02Ids = a02Res.implicitConfrontationIds;
  }
  if (Array.isArray(next.macro.hardLedgers) && next.macro.hardLedgers.length > 0) {
    next.macro.hardLedgers = reconcileA02StagePresence(next.macro.hardLedgers, {
      sceneShifted: sync.scene_shifted === true,
      playerStance: sanitizePlayerStance(sync.player_stance),
      factEpistemic: sanitizeEpistemicType(sync.fact_epistemic, "fact"),
      explicitOnstageIds: explicitOnstageA02Ids,
      explicitOffstageIds: explicitOffstageA02Ids,
      implicitConfrontationIds: implicitConfrontationA02Ids,
      factLine: typeof sync.fact_line === "string" ? sync.fact_line : "",
      factInvolved: sanitizeStringList(sync.fact_involved, 6, 32),
      playerName: options.playerName,
      floorNow: floor,
    });
  }

  return { state: next, retiredColdIds, trimmedPickIds };
}

/**
 * Retires obsolete depth/focus sparks belonging to an exited or auto-aborted converged focus so
 * they never resurrect via @D0 auto-pick, empty-pick fallback, or the next Sync candidate pool.
 * Historical ledger facts and planted traces remain 100% intact for future natural reconnection.
 */
function retireExitedFocusSparks(
  next: NdeV5State,
  exitedFocus: string,
  exitedEntities: string[],
  blankReason: string
): void {
  const retiredFocusIds = new Set<string>();
  for (const sp of next.macro.sparks) {
    if (sp.status !== "available") continue;
    if (isSparkBoundToFocus(sp, exitedFocus, exitedEntities)) {
      sp.status = "expired";
      retiredFocusIds.add(sp.id);
    }
  }
  if (retiredFocusIds.size > 0 && Array.isArray(next.micro.nextD0PickIds)) {
    const keptPicks = next.micro.nextD0PickIds.filter((id) => !retiredFocusIds.has(id));
    next.micro.nextD0PickIds = keptPicks;
    next.micro.nextD0PickId = keptPicks[0] || "";
    if (next.micro.nextD0Action === "pick" && keptPicks.length === 0) {
      next.micro.nextD0Action = "keep_blank";
      next.micro.nextD0Reason = blankReason;
      next.micro.nextD0ReasonCode = "focus_exit_blank";
    }
  }
}

export function incrementShownSparks(
  state: NdeV5State,
  shownIds: string[],
  floor = -1
): NdeV5State {
  if (!shownIds.length) return state;
  const set = new Set(shownIds);
  const next = clonePlain(state);
  for (const sp of next.macro.sparks) {
    if (sp.status === "available" && set.has(sp.id)) {
      if (floor >= 0 && sp.lastShownFloor === floor) continue;
      sp.shownCount = (sp.shownCount || 0) + 1;
      if (floor >= 0) sp.lastShownFloor = floor;
    }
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
 * Rejects stale Brain outputs ONLY when a floor-stamped scene/topology drift occurred
 * strictly AFTER baseFloor (prevents sticky-boolean self-interception).
 */
export function mergeBrainPayload(
  currentState: NdeV5State,
  payload: BrainUpdatePayload,
  baseFloor: number,
  isInit: boolean,
  appliedDirectivesSig?: string
): MergeBrainOutcome {
  const driftFloor =
    typeof currentState.micro.topologyDriftFloor === "number"
      ? currentState.micro.topologyDriftFloor
      : -1;
  if (!isInit && driftFloor > baseFloor) {
    const driftReason =
      currentState.micro.topologyDriftReason ||
      currentState.micro.topologyChangeReason ||
      "场景/局势已发生重大转折";
    return {
      accepted: false,
      reason: `基线漂移拦截：大脑基于第 ${baseFloor} 楼推演，期间第 ${driftFloor} 楼已发生重大转折（${driftReason}），已丢弃过期规划避免语义撕裂。`,
      state: currentState,
    };
  }

  const next = clonePlain(currentState);
  const floorNow = Math.max(baseFloor, next.micro.lastSyncedFloor);
  const prevAppliedSig =
    typeof currentState.macro.appliedDirectivesSig === "string"
      ? currentState.macro.appliedDirectivesSig
      : "";
  const snapshotSig =
    typeof appliedDirectivesSig === "string"
      ? appliedDirectivesSig
      : computeDirectivesSig(next.directives);
  const liveSigNow = computeDirectivesSig(next.directives);
  const isDirectiveReplanRun = !isInit && snapshotSig !== prevAppliedSig;
  const directivesChangedMidFlight = liveSigNow !== snapshotSig;
  const hadExistingAvailableSparks = (currentState.macro.sparks || []).some(
    (s) => s.status === "available" && !s.blockedLeak
  );

  // NO-OP right respected cleanly — EXCEPT when unapplied directives are waiting to be digested:
  // never confirm appliedDirectivesSig or unfreeze conflicting old sparks on a NO-OP!
  if (payload.noop && !isInit) {
    if (isDirectiveReplanRun || directivesChangedMidFlight) {
      next.macro.lastBrainFloor = floorNow;
      next.macro.appliedDirectivesSig = prevAppliedSig;
      if (payload.pacing_note) next.macro.pacingNote = String(payload.pacing_note).trim().slice(0, 400);
      if (payload.brain_notes) next.macro.latestBrainNotes = String(payload.brain_notes).trim();
      if (payload.arc_wave) {
        next.macro.arcWave = { ...next.macro.arcWave, ...sanitizeArcWavePatch(payload.arc_wave) };
      }
      next.micro.turnsSinceBrain = Math.max(1, currentState.micro.turnsSinceBrain || 1);
      next.micro.nextD0Action = "keep_blank";
      next.micro.nextD0PickId = "";
      next.micro.nextD0PickIds = [];
      next.micro.nextD0Reason = "新钉板方向待重编，暂缓旧切口";
      next.micro.nextD0ReasonCode = "directive_freeze";
      next.micro.nextDecelerateLens = undefined;
      next.micro.nextNonEventAnchor = "";
      next.micro.nextDecelerateReason = "";
      return {
        accepted: false,
        reason: "新钉板待重编期间总编剧返回 NO-OP，未确认生效并已继续冻结旧切口防冲突复活",
        state: next,
      };
    }

    next.macro.lastBrainFloor = floorNow;
    next.macro.appliedDirectivesSig = snapshotSig;
    next.micro.turnsSinceBrain = 0;
    next.micro.lastTurnCountedFloor = Math.max(
      floorNow,
      typeof next.micro.lastTurnCountedFloor === "number" ? next.micro.lastTurnCountedFloor : -1
    );
    next.micro.pendingTopologyChange = false;
    next.micro.topologyChangeReason = "";
    next.micro.topologyDriftFloor = -1;
    next.micro.topologyDriftReason = "";
    next.micro.lastPartnerWakeDecision = "no";
    next.micro.lastPartnerWakeReason = "";
    next.micro.partnerFieldNote = "";
    next.micro.partnerFieldNoteFloor = -1;
    next.micro.nextD0Action = "auto";
    next.micro.nextD0PickId = "";
    next.micro.nextD0PickIds = [];
    next.micro.nextD0Reason = "";
    next.micro.nextD0ReasonCode = undefined;
    next.micro.nextDecelerateLens = undefined;
    next.micro.nextNonEventAnchor = "";
    next.micro.nextDecelerateReason = "";
    next.micro.lastD0Pressure = "subtle";
    next.micro.lastD0PressureReason = "";
    next.micro.lastEmptyPickDiagnostics = [];
    if (payload.pacing_note) next.macro.pacingNote = String(payload.pacing_note).trim().slice(0, 400);
    if (payload.brain_notes) next.macro.latestBrainNotes = String(payload.brain_notes).trim();
    if (payload.arc_wave) {
      next.macro.arcWave = { ...next.macro.arcWave, ...sanitizeArcWavePatch(payload.arc_wave) };
    }
    return {
      accepted: true,
      reason: `大脑行使留白权（NO-OP）：${payload.noop_reason || "当前节奏良好，不强造新事件"}`,
      state: next,
    };
  }

  const brainDisposedSparks = Array.isArray(payload.sparks);
  const incompleteDirectiveReplan =
    isDirectiveReplanRun && !brainDisposedSparks && hadExistingAvailableSparks;

  // Atomic rejection: if a directive replan failed to review/replace the spark box,
  // abort BEFORE mutating any existing macro planning fields (backstageVault, nonSpoilerGuard,
  // onstageDirection, threads, seeds, clocks, etc.), keeping only the freeze & diagnostic note.
  if (incompleteDirectiveReplan) {
    next.macro.lastBrainFloor = floorNow;
    next.macro.appliedDirectivesSig = prevAppliedSig;
    if (typeof payload.brain_notes === "string" && payload.brain_notes.trim()) {
      next.macro.latestBrainNotes = payload.brain_notes.trim();
    }
    next.micro.turnsSinceBrain = Math.max(1, currentState.micro.turnsSinceBrain || 1);
    next.micro.nextD0Action = "keep_blank";
    next.micro.nextD0PickId = "";
    next.micro.nextD0PickIds = [];
    next.micro.nextD0Reason = "新钉板方向待重编，暂缓旧切口";
    next.micro.nextD0ReasonCode = "directive_freeze";
    next.micro.nextDecelerateLens = undefined;
    next.micro.nextNonEventAnchor = "";
    next.micro.nextDecelerateReason = "";
    return {
      accepted: false,
      reason: "新钉板重编未返回重审后的切口卡盒，已保留原有宏观规划并继续冻结旧切口防冲突复活",
      state: next,
    };
  }

  if (isInit) {
    next.macro.initialized = true;
    next.macro.initializedAtFloor = floorNow;
    next.macro.volumeStartFloor = floorNow;
  }

  next.macro.lastBrainFloor = floorNow;
  next.macro.appliedDirectivesSig = snapshotSig;
  next.micro.turnsSinceBrain = directivesChangedMidFlight
    ? Math.max(1, currentState.micro.turnsSinceBrain || 1)
    : 0;
  next.micro.lastTurnCountedFloor = Math.max(
    floorNow,
    typeof next.micro.lastTurnCountedFloor === "number" ? next.micro.lastTurnCountedFloor : -1
  );
  next.micro.pendingTopologyChange = false;
  next.micro.topologyChangeReason = "";
  next.micro.topologyDriftFloor = -1;
  next.micro.topologyDriftReason = "";
  next.micro.lastPartnerWakeDecision = "no";
  next.micro.lastPartnerWakeReason = "";
  next.micro.partnerFieldNote = "";
  next.micro.partnerFieldNoteFloor = -1;
  if (directivesChangedMidFlight) {
    next.micro.nextD0Action = "keep_blank";
    next.micro.nextD0PickId = "";
    next.micro.nextD0PickIds = [];
    next.micro.nextD0Reason = "新钉板方向待重编，暂缓旧切口";
    next.micro.nextD0ReasonCode = "directive_freeze";
  } else {
    next.micro.nextD0Action = "auto";
    next.micro.nextD0PickId = "";
    next.micro.nextD0PickIds = [];
    next.micro.nextD0Reason = "";
    next.micro.nextD0ReasonCode = undefined;
  }
  next.micro.nextDecelerateLens = undefined;
  next.micro.nextNonEventAnchor = "";
  next.micro.nextDecelerateReason = "";
  next.micro.lastD0Pressure = "subtle";
  next.micro.lastD0PressureReason = "";
  next.micro.unreviewedUnlockedSparkIds = [];
  next.micro.lastEmptyPickDiagnostics = [];

  const existingConsumed = next.macro.sparks.filter((s) => s.status === "consumed");
  const consumedLower = new Set(
    existingConsumed.map((s) => s.id.trim().toLowerCase()).filter(Boolean)
  );
  const usedIds = new Set<string>(next.macro.sparks.map((s) => s.id).filter(Boolean));

  // Unify focus adjudication BEFORE merging onstage framing or minting sparks so a rejected
  // old-focus reactivation NEVER leaks rejected-focus onstage pressure/posture/guardrails or
  // untagged depth cards into Sync / @D0 while still allowing backstage world state to evolve.
  const prevFunnel = next.macro.funnel;
  const prevConverged = prevFunnel?.mode === "converged" ? prevFunnel.converged : null;
  const nextFunnel = reconcileFunnelOnBrainMerge(
    prevFunnel,
    payload.funnel_directive,
    floorNow,
    isInit,
    {
      recentFacts: next.micro.recentFacts,
      consumedSparks: existingConsumed,
    }
  );
  next.macro.funnel = nextFunnel;

  const requestedConvergeFocus =
    !isInit && payload.funnel_directive?.action === "converge"
      ? (payload.funnel_directive.focus || "").trim()
      : "";
  const convergeDirectiveAccepted = Boolean(
    requestedConvergeFocus &&
      nextFunnel.mode === "converged" &&
      nextFunnel.converged &&
      doesFocusMatch(
        nextFunnel.converged.focus,
        nextFunnel.converged.entities || [],
        requestedConvergeFocus,
        nextFunnel.converged.landedL0Summary ? [nextFunnel.converged.landedL0Summary] : []
      )
  );
  const convergeDirectiveRejected = Boolean(requestedConvergeFocus) && !convergeDirectiveAccepted;

  const keepNonRejectedPrevOnstage = (prevText: string): string => {
    const clean = String(prevText || "").trim();
    if (!clean) return "";
    if (requestedConvergeFocus && doesFocusMatch(requestedConvergeFocus, [], clean, [])) {
      return "";
    }
    return clean;
  };

  next.macro.pendingRejectedReplan = false;
  const prevVolumeTitle = normalizeVolumeTitle(next.macro.arcWave.volumeTitle || "");
  const prevVolumeNumber = next.macro.arcWave.volumeNumber || 1;
  const prevDirectorPitch = (next.macro.directorPitch || "").trim();
  const prevOnstageDirection = (next.macro.onstageDirection || "").trim();
  const prevPacingNote = (next.macro.pacingNote || "").trim();
  const prevNonSpoilerGuard = (next.macro.arcWave.nonSpoilerGuard || "").trim();
  const prevWorldGravity = (next.macro.arcWave.worldGravity || "").trim();
  const prevStaleOnstage = Boolean(next.micro.staleOnstageDirection);

  if (convergeDirectiveRejected) {
    // Keep existing onstage presentation (if unrelated to the rejected focus) and preserve
    // staleOnstageDirection so rejected-focus atmosphere/posture never overrides the live scene.
    next.macro.directorPitch = keepNonRejectedPrevOnstage(prevDirectorPitch);
    next.macro.onstageDirection = keepNonRejectedPrevOnstage(prevOnstageDirection);
    next.macro.pacingNote = keepNonRejectedPrevOnstage(prevPacingNote);
    next.macro.arcWave.nonSpoilerGuard = keepNonRejectedPrevOnstage(prevNonSpoilerGuard);
    next.macro.arcWave.worldGravity = keepNonRejectedPrevOnstage(prevWorldGravity);
    next.micro.staleOnstageDirection = prevStaleOnstage;
  } else {
    next.micro.staleOnstageDirection = false;
    next.macro.arcWave.nonSpoilerGuard = "";
    next.macro.arcWave.worldGravity = "";
    if (typeof payload.director_pitch === "string" && payload.director_pitch.trim()) {
      next.macro.directorPitch = payload.director_pitch.trim().slice(0, 400);
    }
    if (typeof payload.onstage_direction === "string" && payload.onstage_direction.trim()) {
      next.macro.onstageDirection = payload.onstage_direction.trim().slice(0, 1000);
    }
  }
  const hasExistingVault = Boolean(String(next.macro.backstageVault || "").trim());
  if (payload.vault_op === "keep" && !isInit && hasExistingVault) {
    // Byte-identical preservation for KV-cache prefix stability; update 3-box Review Valve counter
    next.macro.consecutiveVaultKeeps = payload.vault_reviewed
      ? 0
      : (typeof next.macro.consecutiveVaultKeeps === "number" ? next.macro.consecutiveVaultKeeps : 0) + 1;
  } else if (typeof payload.backstage_vault === "string" && payload.backstage_vault.trim()) {
    next.macro.backstageVault = payload.backstage_vault.trim();
    next.macro.consecutiveVaultKeeps = 0;
  }
  if (typeof payload.brain_notes === "string" && payload.brain_notes.trim()) {
    next.macro.latestBrainNotes = payload.brain_notes.trim();
  }
  if (payload.isolation_axis === "spatial" || payload.isolation_axis === "timeline") {
    next.macro.isolationAxis = payload.isolation_axis;
  }

  if (payload.genre_dna) {
    next.macro.genreDNA = { ...next.macro.genreDNA, ...payload.genre_dna };
  }
  if (payload.arc_wave && !convergeDirectiveRejected) {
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

  if (!isInit && Array.isArray(next.micro.improvSeeds)) {
    next.micro.improvSeeds = next.micro.improvSeeds
      .filter((it) => !it.digested || (it.digestedAtFloor ?? -1) >= floorNow)
      .map((it) => (it.floor <= floorNow ? { ...it, digested: true, digestedAtFloor: floorNow } : it));
  }

  if (!convergeDirectiveRejected && typeof payload.pacing_note === "string" && payload.pacing_note.trim()) {
    next.macro.pacingNote = payload.pacing_note.trim().slice(0, 400);
  }

  if (!isInit && Array.isArray(payload.new_milestones)) {
    for (const m of payload.new_milestones) {
      if (m && typeof m.inscription === "string" && m.inscription.trim()) {
        const insc = m.inscription.trim().slice(0, 140);
        const normInsc = stripPunct(insc);
        // Never use fuzzy character similarity (e.g. bigramDice >= 0.65) to judge plot semantics:
        // opposite-polarity facts ("尚未交出钥匙" vs "已经交出钥匙") share high lexical overlap and must both survive.
        const isDup = next.macro.coldMilestones.some(
          (cm) => cm.inscription === insc || (normInsc.length > 0 && stripPunct(cm.inscription) === normInsc)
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
  if (Array.isArray(payload.clocks) && payload.clocks.length > 0) {
    const validLegacyClocks = payload.clocks.filter((c) => c && c.id && c.title);
    if (validLegacyClocks.length > 0) {
      next.macro.clocks = mergeBrainClocksDetailed(
        next.macro.clocks,
        validLegacyClocks,
        floorNow
      ).clocks;
    }
  }
  if (Array.isArray(payload.clock_updates) && payload.clock_updates.length > 0) {
    next.macro.clocks = mergeBrainClocksDetailed(
      next.macro.clocks,
      payload.clock_updates,
      floorNow
    ).clocks;
  }
  if (Array.isArray(payload.relation_notes) && payload.relation_notes.length > 0) {
    next.macro.relationNotes = mergeBrainRelationNotes(
      next.macro.relationNotes,
      payload.relation_notes,
      floorNow
    );
  }
  if (Array.isArray(payload.archived_facts) && payload.archived_facts.length > 0) {
    const incomingDormant = payload.archived_facts
      .filter((af) => af && typeof af.fact === "string" && af.fact.trim())
      .map((af) => ({
        id: "",
        floor:
          typeof af.floor === "number" && Number.isFinite(af.floor) && af.floor >= 0
            ? Math.round(af.floor)
            : floorNow,
        fact: af.fact.trim(),
        epistemicType: sanitizeEpistemicType(af.epistemicType, "fact"),
        certainty: sanitizeFactCertainty(af.certainty, "confirmed"),
        ...(af.involvedEntities && af.involvedEntities.length > 0
          ? { involvedEntities: sanitizeStringList(af.involvedEntities, 6, 32) }
          : {}),
        ...(af.holders && af.holders.length > 0
          ? { holders: sanitizeStringList(af.holders, 6, 32) }
          : {}),
        ...(af.relatedIds && af.relatedIds.length > 0
          ? { relatedIds: sanitizeStringList(af.relatedIds, 6, 48) }
          : {}),
        ...(typeof af.evidence === "string" && af.evidence.trim()
          ? { evidence: af.evidence.trim().slice(0, 120) }
          : {}),
        source: "brain" as const,
        archivedAtFloor: floorNow,
      }));
    next.macro.dormantFacts = appendDormantFacts(next.macro.dormantFacts, incomingDormant);
  }
  if (Array.isArray(payload.fact_corrections) && payload.fact_corrections.length > 0) {
    for (const corr of payload.fact_corrections) {
      if (!corr || typeof corr.fact !== "string" || !corr.fact.trim()) continue;
      const targetId = typeof corr.id === "string" ? corr.id.trim().toLowerCase() : "";
      const targetFloor = typeof corr.floor === "number" ? corr.floor : -1;
      const idx = next.micro.recentFacts.findIndex(
        (f) =>
          (targetId && f.id && f.id.toLowerCase() === targetId) ||
          (!targetId && targetFloor >= 0 && f.floor === targetFloor)
      );
      if (idx >= 0) {
        const prev = next.micro.recentFacts[idx];
        next.micro.recentFacts[idx] = {
          ...prev,
          fact: corr.fact.trim().slice(0, 220),
          epistemicType: corr.epistemicType
            ? sanitizeEpistemicType(corr.epistemicType, prev.epistemicType || "fact")
            : prev.epistemicType || "fact",
          certainty: sanitizeFactCertainty(corr.certainty, "confirmed"),
          ...(corr.involvedEntities && corr.involvedEntities.length > 0
            ? { involvedEntities: sanitizeStringList(corr.involvedEntities, 6, 32) }
            : {}),
          ...(corr.holders && corr.holders.length > 0
            ? { holders: sanitizeStringList(corr.holders, 6, 32) }
            : {}),
        };
      }
    }
  }

  if (Array.isArray(payload.trace_payoffs) && payload.trace_payoffs.length > 0) {
    next.macro.plantedTraces = applyTracePayoffs(
      next.macro.plantedTraces,
      payload.trace_payoffs,
      floorNow
    );
  }

  // V5.3.3 Brain on-demand legislation for A02 qualitative hard ledgers (also tracks staleBoxes for auto-dormant)
  if (
    (Array.isArray(payload.hard_ledger_updates) && payload.hard_ledger_updates.length > 0) ||
    (Array.isArray(next.macro.hardLedgers) && next.macro.hardLedgers.length > 0)
  ) {
    next.macro.hardLedgers = mergeBrainHardLedgers(
      next.macro.hardLedgers,
      payload.hard_ledger_updates,
      floorNow,
      convergeDirectiveRejected
        ? {
            rejectedFocus: requestedConvergeFocus,
            focusMatcher: (f, t) => doesFocusMatch(f, [], t, []),
          }
        : undefined
    );
  }

  if (Array.isArray(payload.sparks)) {
    const freshSparks: SparkItem[] = [];
    const indexToMintedId = new Map<number, string>();
    const layerToMintedId = new Map<string, string>();
    for (let idx = 0; idx < payload.sparks.length; idx++) {
      const s = payload.sparks[idx];
      if (!s || typeof s.onstage_spark !== "string" || !s.onstage_spark.trim()) continue;
      let id = typeof s.id === "string" ? s.id.trim() : "";
      if (id && consumedLower.has(id.toLowerCase())) {
        continue; // Anti-resurrection: never resurrect an already-consumed spark ID
      }
      if (!id) {
        id = `SP_${floorNow}_${idx + 1}`;
        let rev = 2;
        while (usedIds.has(id) || consumedLower.has(id.toLowerCase())) {
          id = `SP_${floorNow}r${rev++}_${idx + 1}`;
        }
      }
      usedIds.add(id);
      indexToMintedId.set(idx + 1, id);

      const funnelLayer = sanitizeFunnelLayer(s.funnel_layer);
      if (funnelLayer && !layerToMintedId.has(funnelLayer)) {
        layerToMintedId.set(funnelLayer, id);
      }
      const resolvedRequires: string[] = [];
      if (Array.isArray(s.requires_spark_ids)) {
        for (const rawReq of s.requires_spark_ids) {
          const tok = String(rawReq || "").trim();
          if (!tok) continue;
          const idxM = tok.match(/^#?(\d+)$/);
          if (idxM) {
            const mapped = indexToMintedId.get(Number(idxM[1]));
            if (mapped && mapped !== id) resolvedRequires.push(mapped);
            continue;
          }
          const layerTok = sanitizeFunnelLayer(tok);
          if (layerTok) {
            const mapped = layerToMintedId.get(layerTok);
            if (mapped && mapped !== id) resolvedRequires.push(mapped);
            continue;
          }
          if (tok !== id) resolvedRequires.push(tok);
        }
      }
      const explicitFocusTag =
        typeof s.focus_tag === "string" && s.focus_tag.trim()
          ? s.focus_tag.trim().slice(0, 48)
          : "";
      const focusTag = explicitFocusTag
        ? explicitFocusTag
        : !s.is_safe_exit && funnelLayer
          ? convergeDirectiveRejected
            ? requestedConvergeFocus.slice(0, 48)
            : nextFunnel.converged?.focus
              ? nextFunnel.converged.focus.slice(0, 48)
              : undefined
          : undefined;

      freshSparks.push({
        id,
        sourceType: s.sourceType || "thread",
        sourceId: s.sourceId || "",
        urgency: s.urgency === "ready" ? "ready" : "brewing",
        onstage_spark: s.onstage_spark.trim().slice(0, 1000),
        trigger_hint: (s.trigger_hint || "气氛自然契合时").trim().slice(0, 240),
        ...(s.character_stance?.trim()
          ? { characterStance: s.character_stance.trim().slice(0, 800) }
          : {}),
        ...(funnelLayer ? { funnelLayer } : {}),
        ...(resolvedRequires.length > 0
          ? { requiresSparkIds: Array.from(new Set(resolvedRequires)).slice(0, 4) }
          : {}),
        ...(focusTag ? { focusTag } : {}),
        ...(s.is_safe_exit ? { isSafeExit: true } : {}),
        engagement: "neutral",
        engagedTurns: 0,
        shownCount: 0,
        status: "available",
        createdFloor: floorNow,
      });
    }
    const prevSparksSnapshot = next.macro.sparks.slice();
    const freshIdsLower = new Set(
      freshSparks.map((s) => s.id.trim().toLowerCase()).filter(Boolean)
    );
    const freshReferencedReqIds = new Set<string>();
    for (const s of freshSparks) {
      if (!Array.isArray(s.requiresSparkIds)) continue;
      const selfId = s.id.trim().toLowerCase();
      for (const reqId of s.requiresSparkIds) {
        const cleanReq = String(reqId || "").trim().toLowerCase();
        if (cleanReq && cleanReq !== selfId) {
          freshReferencedReqIds.add(cleanReq);
        }
      }
    }

    const baseRetainedConsumed =
      freshSparks.length > 0
        ? existingConsumed
            .filter((s) => (s.createdFloor || 0) >= floorNow - 24)
            .sort((a, b) => (b.createdFloor || 0) - (a.createdFloor || 0))
            .slice(0, 6)
        : existingConsumed
            .slice()
            .sort((a, b) => (b.createdFloor || 0) - (a.createdFloor || 0))
            .slice(0, 6);
    const retainedConsumedIds = new Set(
      baseRetainedConsumed.map((s) => s.id.trim().toLowerCase()).filter(Boolean)
    );
    const extraReferencedConsumed = existingConsumed.filter((s) => {
      const low = s.id.trim().toLowerCase();
      return Boolean(
        low &&
          freshReferencedReqIds.has(low) &&
          !retainedConsumedIds.has(low) &&
          !freshIdsLower.has(low)
      );
    });
    const retainedConsumed = [...baseRetainedConsumed, ...extraReferencedConsumed];
    for (const s of extraReferencedConsumed) {
      const low = s.id.trim().toLowerCase();
      if (low) retainedConsumedIds.add(low);
    }

    // If any newly minted spark explicitly references an unconsumed prerequisite from the
    // previous box (expired, cold, or unconsumed available dropped during replan), carry over
    // a non-available tombstone so cross-box references never falsely unlock.
    const retainedCrossBoxUnmet: SparkItem[] = [];
    const crossBoxSeen = new Set<string>([...freshIdsLower, ...retainedConsumedIds]);
    for (const prev of prevSparksSnapshot) {
      if (prev.status === "consumed") continue;
      const low = prev.id.trim().toLowerCase();
      if (!low || !freshReferencedReqIds.has(low) || crossBoxSeen.has(low) || consumedLower.has(low)) {
        continue;
      }
      crossBoxSeen.add(low);
      retainedCrossBoxUnmet.push({
        ...prev,
        status: prev.status === "cold" ? "cold" : "expired",
        inProgress: false,
        inProgressFloor: undefined,
        inProgressSummary: undefined,
      });
    }

    next.macro.sparks = [...freshSparks, ...retainedConsumed, ...retainedCrossBoxUnmet];
    next.macro.intentionalEmptyBox =
      freshSparks.length === 0 && !convergeDirectiveRejected && !directivesChangedMidFlight;
  }

  // P1-3: Apply exited-focus spark cleanup on Brain cold-abort/exit AND on rejected
  // ungrounded self-reactivation (whether in `spread`, unrelated `candidate`, or another
  // active `converged` focus) so stale depth cards never leak into @D0 or Sync pools.
  if (prevConverged && nextFunnel.mode === "spread") {
    retireExitedFocusSparks(
      next,
      prevConverged.focus,
      prevConverged.entities || [],
      "旧焦点已自动放手退出收束，暂留白承接铺开节奏"
    );
  } else if (convergeDirectiveRejected) {
    retireExitedFocusSparks(
      next,
      requestedConvergeFocus,
      [],
      "已拦截无新玩家投入证据的旧焦点重启，保持当前节奏"
    );
  }
  next.micro.pendingConvergePierce = false;
  next.micro.convergePierceReason = "";

  if (payload.ambient_trace === null) {
    next.macro.sparks = next.macro.sparks.filter(
      (s) => !(s.sourceType === "trace" && s.status === "available")
    );
  } else if (
    payload.ambient_trace &&
    typeof payload.ambient_trace.motif === "string" &&
    payload.ambient_trace.motif.trim() &&
    !(
      convergeDirectiveRejected &&
      doesFocusMatch(
        requestedConvergeFocus,
        [],
        `${payload.ambient_trace.focus || ""} ${payload.ambient_trace.motif}`,
        []
      )
    )
  ) {
    next.macro.sparks = next.macro.sparks.filter(
      (s) => !(s.sourceType === "trace" && s.status === "available")
    );
    let traceId = `TR_${floorNow}_1`;
    let rev = 2;
    while (usedIds.has(traceId) || consumedLower.has(traceId.toLowerCase())) {
      traceId = `TR_${floorNow}r${rev++}_1`;
    }
    usedIds.add(traceId);
    next.macro.sparks.push({
      id: traceId,
      sourceType: "trace",
      sourceId: String(payload.ambient_trace.focus || "暗线埋点").trim().slice(0, 48),
      urgency: "brewing",
      onstage_spark: payload.ambient_trace.motif.trim().slice(0, 600),
      trigger_hint: String(payload.ambient_trace.carrier || "当前场景自然契合时").trim().slice(0, 240),
      engagement: "neutral",
      engagedTurns: 0,
      shownCount: 0,
      status: "available",
      createdFloor: floorNow,
    });
  }
  next.macro.ambientTrace = null;

  // Ensure directorPitch always has a clean spoiler-free fallback for UI Pitch Card
  if (!next.macro.directorPitch) {
    next.macro.directorPitch = (
      next.macro.pacingNote ||
      next.macro.onstageDirection ||
      next.macro.arcWave.volumeTitle ||
      ""
    ).slice(0, 400);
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
    reason: isInit
      ? directivesChangedMidFlight
        ? "开卷编排已完成（推演期间检测到新钉板变更，已暂缓旧切口待下轮重编）"
        : "开卷编排已完成并建立导演便签与生态板"
      : directivesChangedMidFlight
        ? "宏观编排已落盘（推演期间检测到新钉板变更，已保持旧切口冻结待下轮重编）"
        : "宏观动态重编已安全合入生态板",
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
          .filter((s) => s.status === "available" && s.sourceType !== "trace")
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

  // Break anchoring inertia: strip the rejected draft prose while preserving prior long-range backstageVault
  const priorVaultCp = [...(next.checkpoints || [])]
    .reverse()
    .find(
      (cp) =>
        cp.floor < next.macro.lastBrainFloor &&
        resolveCheckpointVault(next, cp).trim().length > 0
    );
  next.macro.latestBrainNotes = "";
  next.macro.backstageVault = priorVaultCp ? resolveCheckpointVault(next, priorVaultCp) : "";
  next.macro.onstageDirection = "";
  next.macro.directorPitch = "";
  if (priorVaultCp?.macro?.arcWave) {
    next.macro.arcWave = {
      ...next.macro.arcWave,
      volumeTitle: priorVaultCp.macro.arcWave.volumeTitle,
      volumeNumber: priorVaultCp.macro.arcWave.volumeNumber,
      nonSpoilerGuard: priorVaultCp.macro.arcWave.nonSpoilerGuard || "",
      worldGravity: priorVaultCp.macro.arcWave.worldGravity || "",
    };
  } else {
    next.macro.arcWave = {
      ...next.macro.arcWave,
      volumeTitle: "",
      nonSpoilerGuard: "",
      worldGravity: "",
    };
  }
  next.macro.sparks = next.macro.sparks.filter((s) => s.status === "consumed");
  next.macro.ambientTrace = null;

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
// A checkpoint belongs to the floor it can actually restore. In older saves
// a slow Tick could capture a later settlement under its original floor.
function fitsCheckpoint(
  state: Pick<NdeV5State, "micro" | "macro">,
  floor: number
): boolean {
  return (state.micro?.lastSyncedFloor ?? -1) <= floor &&
    (state.macro?.lastBrainFloor ?? -1) <= floor &&
    (state.macro?.initializedAtFloor ?? -1) <= floor;
}

export function saveFloorCheckpoint(
  state: NdeV5State,
  floor: number,
  swipeId = 0
): NdeV5State {
  if (!fitsCheckpoint(state, floor)) return state;
  const next = clonePlain(state);
  if (!next.cpVaults || typeof next.cpVaults !== "object") {
    next.cpVaults = {};
  }
  next.micro.activeSwipeFloor = floor;
  next.micro.activeSwipeId = swipeId;
  delete next.micro.unverifiedSwipeFloor;
  const cpMacro = clonePlain(next.macro);
  cpMacro.latestBrainNotes = "";
  compactCheckpointVault(next.cpVaults, cpMacro);
  const cpMicro = clonePlain(next.micro);
  cpMicro.mvuSnapshot = "";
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
    micro: cpMicro,
  };
  const sameFloorOthers = existing
    .filter((c) => c.floor === floor && c.swipeId !== swipeId)
    .sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));
  const earlierByFloor = new Map<number, FloorCheckpoint>();
  for (const c of existing) {
    if (c.floor < floor) {
      const prev = earlierByFloor.get(c.floor);
      if (!prev || (c.savedAt || 0) >= (prev.savedAt || 0)) {
        earlierByFloor.set(c.floor, c);
      }
    }
  }
  const earlierList = [...earlierByFloor.values()]
    .sort((a, b) => a.floor - b.floor)
    .slice(-(SLOT_CAPS.MAX_CHECKPOINTS - 1));
  const merged = [...earlierList, ...sameFloorOthers, cp];
  for (const item of merged) {
    compactCheckpointVault(next.cpVaults, item.macro);
  }
  merged.sort((a, b) => a.floor - b.floor || (a.savedAt || 0) - (b.savedAt || 0));
  next.checkpoints = merged;
  gcCheckpointVaults(next);
  return next;
}

export function rollbackToFloor(
  state: NdeV5State,
  maxValidFloor: number,
  preferredSwipeId?: number,
  preferredSwipeFloor?: number
): { state: NdeV5State; rolledBack: boolean; restoredFloor: number } {
  const next = clonePlain(state);
  // Dual-Timeline Preservation: Session-Scoped feedback metadata MUST survive Timeline-Scoped rollback.
  const preservedSessionMeta = state.sessionMeta
    ? clonePlain(state.sessionMeta)
    : createDefaultSessionMeta();
  const prevLiveNotes = typeof state.macro?.latestBrainNotes === "string" ? state.macro.latestBrainNotes : "";
  const prevLastBrainFloor = state.macro?.lastBrainFloor;
  const prevBackstageVault = typeof state.macro?.backstageVault === "string" ? state.macro.backstageVault : "";
  const rawCheckpoints = Array.isArray(next.checkpoints) ? next.checkpoints : [];
  const valid = rawCheckpoints.filter((c) => c.floor <= maxValidFloor && fitsCheckpoint(c, c.floor));
  const prunedFutureCps = valid.length !== rawCheckpoints.length;
  if (maxValidFloor >= 0) {
    next.debugLogs = (next.debugLogs || []).filter(
      (lg) => typeof lg.floor !== "number" || lg.floor <= maxValidFloor
    );
    next.d0AuditTrail = (next.d0AuditTrail || []).filter(
      (entry) => typeof entry.floor !== "number" || entry.floor <= maxValidFloor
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
      next.sessionMeta = preservedSessionMeta;
      next.checkpoints = [];
      next.cpVaults = {};
      return { state: next, rolledBack: true, restoredFloor: -1 };
    }
    if (prunedFutureCps) {
      next.micro.clockTickedKeys = pruneClockTickedKeysAboveFloor(
        next.micro.clockTickedKeys,
        maxValidFloor
      );
      next.sessionMeta = preservedSessionMeta;
      next.checkpoints = [];
      next.cpVaults = {};
      return { state: next, rolledBack: true, restoredFloor: next.micro.lastSyncedFloor };
    }
    next.micro.clockTickedKeys = pruneClockTickedKeysAboveFloor(
      next.micro.clockTickedKeys,
      maxValidFloor
    );
    next.sessionMeta = preservedSessionMeta;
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
          next.sessionMeta = preservedSessionMeta;
          next.checkpoints = valid;
          gcCheckpointVaults(next);
          return { state: next, rolledBack: true, restoredFloor: -1 };
        }
      }
    }
  }
  if (!target) {
    target = valid[valid.length - 1];
  }

  const restoredMacro: MacroBoard = {
    ...createDefaultMacroBoard(),
    ...clonePlain(target.macro),
  };
  restoredMacro.backstageVault = resolveCheckpointVault(next, target);
  delete restoredMacro.backstageVaultRef;
  if (
    !restoredMacro.latestBrainNotes &&
    prevLiveNotes &&
    restoredMacro.lastBrainFloor === prevLastBrainFloor &&
    (restoredMacro.lastBrainFloor !== matchFloor ||
      restoredMacro.backstageVault === prevBackstageVault)
  ) {
    restoredMacro.latestBrainNotes = prevLiveNotes;
  }
  if (restoredMacro.arcWave && typeof restoredMacro.arcWave.volumeTitle === "string") {
    restoredMacro.arcWave = {
      ...restoredMacro.arcWave,
      volumeTitle: normalizeVolumeTitle(restoredMacro.arcWave.volumeTitle),
    };
  }
  migrateLegacyAmbientTrace(restoredMacro);
  if (Array.isArray(restoredMacro.plantedTraces)) {
    restoredMacro.plantedTraces = restoredMacro.plantedTraces.filter((p) => {
      if (!p || typeof p.floor !== "number" || p.floor > maxValidFloor) return false;
      if (typeof preferredSwipeId === "number" && p.floor === matchFloor && p.swipeId !== preferredSwipeId) {
        return false;
      }
      if (Array.isArray(p.sourceFloors) && p.sourceFloors.some((sf) => sf > maxValidFloor)) {
        return false;
      }
      if (Array.isArray(p.proseRefs)) {
        for (const ref of p.proseRefs) {
          if (!ref || typeof ref.floor !== "number" || ref.floor > maxValidFloor) return false;
          if (typeof preferredSwipeId === "number" && ref.floor === matchFloor && ref.swipeId !== preferredSwipeId) {
            return false;
          }
        }
      }
      return true;
    });
  }
  next.macro = restoredMacro;
  next.micro = {
    ...createDefaultMicroLedger(),
    ...clonePlain(target.micro),
  };
  next.sessionMeta = preservedSessionMeta;
  next.checkpoints = keptCheckpoints;

  // Ensure restoring a legacy V5.2.7/V5.2.8/V5.3.2 checkpoint never regresses schema fields or recentFacts format
  let healed = migrateV531StateFields(next).state;
  healed = migrateV532StateFields(healed).state;
  healed = migrateV533StateFields(healed).state;
  healed.micro.clockTickedKeys = pruneClockTickedKeysAboveFloor(
    healed.micro.clockTickedKeys,
    Math.min(maxValidFloor, target.floor)
  );
  healed.micro.activeSwipeFloor = target.floor;
  healed.micro.activeSwipeId = typeof target.swipeId === "number" ? target.swipeId : 0;
  delete healed.micro.unverifiedSwipeFloor;
  healed.sessionMeta = preservedSessionMeta;
  healed.checkpoints = keptCheckpoints;
  gcCheckpointVaults(healed);
  return { state: healed, rolledBack: true, restoredFloor: target.floor };
}

function migrateLegacyAmbientTrace(macro: MacroBoard): void {
  if (
    macro.ambientTrace &&
    (macro.ambientTrace.status === "pending" || macro.ambientTrace.status === "staged") &&
    typeof macro.ambientTrace.motif === "string" &&
    macro.ambientTrace.motif.trim()
  ) {
    const tr = macro.ambientTrace;
    if (!Array.isArray(macro.sparks)) macro.sparks = [];
    if (
      !macro.sparks.some(
        (s) => s.id === tr.id || (s.sourceType === "trace" && s.status === "available")
      )
    ) {
      macro.sparks.push({
        id: tr.id || `TR_${Math.max(0, macro.lastBrainFloor || 0)}_1`,
        sourceType: "trace",
        sourceId: String(tr.focus || "暗线埋点").trim().slice(0, 48),
        urgency: "brewing",
        onstage_spark: tr.motif.trim().slice(0, 600),
        trigger_hint: String(tr.carrier || "当前场景自然契合时").trim().slice(0, 240),
        engagement: "neutral",
        engagedTurns: 0,
        shownCount: tr.stagedCount || 0,
        status: "available",
        createdFloor: tr.createdFloor ?? Math.max(0, macro.lastBrainFloor || 0),
      });
    }
    macro.ambientTrace = null;
  }
}

export type ActiveSwipeIdentitySource = "explicit" | "ledger" | "checkpoint" | "none";

export interface ActiveSwipeMismatchInfo {
  mismatch: boolean;
  reason: "none" | "different_swipe" | "restore_saved_swipe";
  matchFloor: number;
  recordedSwipeId: number | null;
  identitySource: ActiveSwipeIdentitySource;
  hasMatchFloorCheckpoint: boolean;
  hasTargetCheckpoint: boolean;
}

function extractFloorFactKey(
  micro: Pick<MicroLedger, "recentFacts"> | undefined,
  floor: number
): string {
  const facts = Array.isArray(micro?.recentFacts) ? micro!.recentFacts : [];
  const parts: string[] = [];
  for (const raw of facts) {
    if (!raw || typeof raw !== "object") continue;
    const fObj = raw as { floor?: unknown; fact?: unknown; text?: unknown };
    if (fObj.floor !== floor) continue;
    const txt =
      typeof fObj.fact === "string"
        ? fObj.fact.trim()
        : typeof fObj.text === "string"
          ? fObj.text.trim()
          : "";
    if (txt) parts.push(txt);
  }
  return parts.join("\n");
}

function isUnverifiedLegacySwipeAtFloor(
  state: Pick<NdeV5State, "micro">,
  matchFloor: number,
  options?: { checkpointsFromOlderMeta?: boolean }
): boolean {
  if (options?.checkpointsFromOlderMeta) return true;
  const uvFloor = state.micro?.unverifiedSwipeFloor;
  return typeof uvFloor === "number" && Number.isFinite(uvFloor) && uvFloor >= matchFloor;
}

/**
 * Resolves the active state's committed Swipe identity on `matchFloor` without conflating
 * newer slim-backup active state with older grafted `chatMetadata` checkpoints.
 */
function resolveActiveSwipeIdentity(
  state: Pick<NdeV5State, "macro" | "micro" | "checkpoints">,
  matchFloor: number,
  currentLastFloor: number,
  matchFloorCps: FloorCheckpoint[],
  options?: { checkpointsFromOlderMeta?: boolean }
): { swipeId: number | null; source: ActiveSwipeIdentitySource } {
  // 1) Explicit active Swipe provenance persisted on micro ledger (survives slim backups)
  const expFloor = state.micro?.activeSwipeFloor;
  const expSwipe = state.micro?.activeSwipeId;
  if (
    typeof expFloor === "number" &&
    Number.isFinite(expFloor) &&
    typeof expSwipe === "number" &&
    Number.isFinite(expSwipe) &&
    expSwipe >= 0 &&
    expFloor >= matchFloor &&
    expFloor <= currentLastFloor
  ) {
    return { swipeId: Math.round(expSwipe), source: "explicit" };
  }

  // 2) Existing per-record Swipe provenance inside the active state itself (covers pre-patch V5.3.1+ slim backups)
  const facts = Array.isArray(state.micro?.recentFacts) ? state.micro.recentFacts : [];
  for (let i = facts.length - 1; i >= 0; i--) {
    const f = facts[i];
    if (
      f &&
      f.floor === matchFloor &&
      typeof f.swipeId === "number" &&
      Number.isFinite(f.swipeId) &&
      f.swipeId >= 0
    ) {
      return { swipeId: Math.round(f.swipeId), source: "ledger" };
    }
  }

  const traces = Array.isArray(state.macro?.plantedTraces) ? state.macro.plantedTraces : [];
  for (let i = traces.length - 1; i >= 0; i--) {
    const tr = traces[i];
    if (
      tr &&
      tr.floor === matchFloor &&
      typeof tr.swipeId === "number" &&
      Number.isFinite(tr.swipeId) &&
      tr.swipeId >= 0
    ) {
      return { swipeId: Math.round(tr.swipeId), source: "ledger" };
    }
  }

  const tickKeys =
    state.micro?.clockTickedKeys && typeof state.micro.clockTickedKeys === "object"
      ? Object.keys(state.micro.clockTickedKeys)
      : [];
  if (tickKeys.length > 0) {
    const prefix = `${matchFloor}:`;
    const matchedSwipes = new Set<number>();
    for (const k of tickKeys) {
      if (!k.startsWith(prefix)) continue;
      const rest = k.slice(prefix.length);
      const sep = rest.indexOf(":");
      const rawSwipe = sep >= 0 ? rest.slice(0, sep) : rest;
      if (/^\d+$/.test(rawSwipe)) {
        matchedSwipes.add(Number(rawSwipe));
      }
    }
    if (matchedSwipes.size === 1) {
      return { swipeId: [...matchedSwipes][0], source: "ledger" };
    }
  }

  // 3) Same-source checkpoint fallback (ONLY when checkpoints belong to the same save as active state;
  // NEVER infer a newer/previously-merged unproven slim backup's Swipe identity from older checkpoints!)
  if (!isUnverifiedLegacySwipeAtFloor(state, matchFloor, options) && matchFloorCps.length > 0) {
    let latestMatchCp = matchFloorCps[0];
    for (const cp of matchFloorCps) {
      if ((cp.savedAt || 0) >= (latestMatchCp.savedAt || 0)) {
        latestMatchCp = cp;
      }
    }
    const cpSwipe = typeof latestMatchCp.swipeId === "number" ? latestMatchCp.swipeId : 0;
    return { swipeId: cpSwipe, source: "checkpoint" };
  }

  return { swipeId: null, source: "none" };
}

/**
 * Detects whether the persisted active state disagrees with the live host's currently displayed
 * Swipe on `matchFloor` (without false-positive rollbacks on normal same-Swipe reloads or newer
 * slim backups whose checkpoints were grafted from an older chatMetadata).
 */
export function detectActiveSwipeMismatch(
  state: Pick<NdeV5State, "macro" | "micro" | "checkpoints">,
  currentLastFloor: number,
  preferredSwipeId?: number,
  preferredSwipeFloor?: number,
  options?: { checkpointsFromOlderMeta?: boolean }
): ActiveSwipeMismatchInfo {
  if (
    typeof preferredSwipeId !== "number" ||
    !Number.isFinite(preferredSwipeId) ||
    currentLastFloor < 0
  ) {
    return {
      mismatch: false,
      reason: "none",
      matchFloor: -1,
      recordedSwipeId: null,
      identitySource: "none",
      hasMatchFloorCheckpoint: false,
      hasTargetCheckpoint: false,
    };
  }
  const matchFloor =
    typeof preferredSwipeFloor === "number" && preferredSwipeFloor >= 0
      ? Math.min(preferredSwipeFloor, currentLastFloor)
      : currentLastFloor;
  const cps = Array.isArray(state.checkpoints) ? state.checkpoints : [];
  const matchFloorCps = cps.filter((c) => c && c.floor === matchFloor);
  const hasMatchFloorCheckpoint = matchFloorCps.length > 0;
  const targetCp = matchFloorCps
    .slice()
    .reverse()
    .find((c) => (typeof c.swipeId === "number" ? c.swipeId : 0) === preferredSwipeId);
  const hasTargetCheckpoint = Boolean(targetCp);
  const unverifiedLegacy = isUnverifiedLegacySwipeAtFloor(state, matchFloor, options);
  const identity = resolveActiveSwipeIdentity(
    state,
    matchFloor,
    currentLastFloor,
    matchFloorCps,
    options
  );
  const recordedSwipeId = identity.swipeId;
  const activeMaxFloor = Math.max(
    state.macro?.initializedAtFloor ?? -1,
    state.macro?.lastBrainFloor ?? -1,
    state.micro?.lastSyncedFloor ?? -1
  );

  // Case A: active state holds data at/after matchFloor with a provable DIFFERENT swipe identity
  // (works even when checkpoints came from an older chatMetadata or lack matchFloor).
  if (
    activeMaxFloor >= matchFloor &&
    recordedSwipeId !== null &&
    recordedSwipeId !== preferredSwipeId
  ) {
    return {
      mismatch: true,
      reason: "different_swipe",
      matchFloor,
      recordedSwipeId,
      identitySource: identity.source,
      hasMatchFloorCheckpoint,
      hasTargetCheckpoint,
    };
  }
  // Case A2: unproven legacy V5.2.7/V5.2.8 slim backup merged with older checkpoints, and the host
  // currently displays a Swipe that HAS a saved checkpoint at matchFloor whose committed Sync fact
  // disagrees with the unproven active state -> restore the verified matching Swipe checkpoint so
  // wrong-Swipe facts do not leak into @D0, while preserving same-Swipe manual/Brain edits (same fact)
  // and preserving newer Swipe progress when no target checkpoint exists.
  if (
    unverifiedLegacy &&
    activeMaxFloor >= matchFloor &&
    recordedSwipeId === null &&
    targetCp
  ) {
    const targetFactKey = extractFloorFactKey(targetCp.micro, matchFloor);
    const activeFactKey = extractFloorFactKey(state.micro, matchFloor);
    if (targetFactKey && activeFactKey !== targetFactKey) {
      return {
        mismatch: true,
        reason: "different_swipe",
        matchFloor,
        recordedSwipeId: null,
        identitySource: "none",
        hasMatchFloorCheckpoint,
        hasTargetCheckpoint,
      };
    }
  }
  // Case B: active state was previously rolled back before matchFloor (e.g. while viewing an unsynced
  // swipe), and the host is now displaying a swipe on matchFloor that HAS a valid same-source checkpoint.
  // Skipped when checkpoints were grafted from an older chatMetadata so stale checkpoints never resurrect
  // over a newer rolled-back slim state.
  if (!unverifiedLegacy && activeMaxFloor < matchFloor && targetCp) {
    const targetCpMaxFloor = Math.max(
      targetCp.macro?.initializedAtFloor ?? -1,
      targetCp.macro?.lastBrainFloor ?? -1,
      targetCp.micro?.lastSyncedFloor ?? -1
    );
    if (targetCpMaxFloor >= matchFloor) {
      return {
        mismatch: true,
        reason: "restore_saved_swipe",
        matchFloor,
        recordedSwipeId,
        identitySource: identity.source,
        hasMatchFloorCheckpoint,
        hasTargetCheckpoint,
      };
    }
  }
  return {
    mismatch: false,
    reason: "none",
    matchFloor,
    recordedSwipeId,
    identitySource: identity.source,
    hasMatchFloorCheckpoint,
    hasTargetCheckpoint,
  };
}

export interface ReconcileLoadedResult {
  state: NdeV5State;
  branchDetected: boolean;
  truncated: boolean;
  swipeReconciled?: boolean;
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
  preferredSwipeFloor?: number,
  legacyBindingKeys?: string[],
  options?: { preserveSameChatPrefixWhenNoAvatar?: boolean; checkpointsFromOlderMeta?: boolean }
): ReconcileLoadedResult {
  const def = createDefaultState(bindingKey);
  if (!raw || typeof raw !== "object" || raw.version !== "5.0") {
    return {
      state: def,
      branchDetected: false,
      truncated: false,
      needsPersist: false,
      notice: "",
    };
  }

  const rawBinding = typeof raw.chatBindingKey === "string" ? raw.chatBindingKey.trim() : "";
  const isRealChat = Boolean(bindingKey && !bindingKey.startsWith("default_chat::"));
  const expectedSessionId = isRealChat ? deriveChatSessionId(bindingKey) : def.chatSessionId;
  const rawSessionId = typeof raw.chatSessionId === "string" ? raw.chatSessionId.trim() : "";
  const isLegacyKeyMigration = isCompatibleLegacyBindingKey(
    rawBinding,
    bindingKey,
    legacyBindingKeys
  );
  // Transient 1v1 fallback guard: if host characters/avatar context wasn't ready yet,
  // `bindingKey` temporarily degrades to `${chatId}::${hash(charName)}`. Never treat an
  // existing avatar-anchored key with the same `${chatId}::` prefix inside chatMetadata as a
  // branch fork (which would wipe writersRoom/debugLogs/usage and downgrade the saved key).
  const targetSepIdx = bindingKey.indexOf("::");
  const targetChatPrefix =
    !bindingKey.startsWith("group:") && targetSepIdx > 0
      ? bindingKey.slice(0, targetSepIdx + 2)
      : "";
  const isTransientNoAvatarMatch = Boolean(
    options?.preserveSameChatPrefixWhenNoAvatar &&
      rawBinding &&
      rawBinding !== bindingKey &&
      !isLegacyKeyMigration &&
      targetChatPrefix &&
      !rawBinding.startsWith("group:") &&
      rawBinding.startsWith(targetChatPrefix)
  );
  const branchDetected = Boolean(
    rawBinding && rawBinding !== bindingKey && !isLegacyKeyMigration && !isTransientNoAvatarMatch
  );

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
  // Migrate legacy V5.2.1 ambientTrace into unified sparks card box
  migrateLegacyAmbientTrace(rawMacro);
  const rawMicro = { ...def.micro, ...(raw.micro || {}) };
  const rawMaxFloor = Math.max(
    rawMacro.initializedAtFloor ?? -1,
    rawMacro.lastBrainFloor ?? -1,
    rawMicro.lastSyncedFloor ?? -1
  );
  const hasFutureFloor = currentLastFloor >= 0 && rawMaxFloor > currentLastFloor;

  const sanitizedOverride =
    raw.narrativeProfileOverride && typeof raw.narrativeProfileOverride === "object"
      ? sanitizeNarrativeProfile(raw.narrativeProfileOverride, { allowDarkPressure: true })
      : null;
  const sanitizedRhythmOverride =
    raw.rhythmProfileOverride && typeof raw.rhythmProfileOverride === "object"
      ? sanitizeRhythmProfile(raw.rhythmProfileOverride)
      : null;
  const sanitizedPressureOverride: D0PressureMode | null =
    raw.d0PressureModeOverride === "subtle" ||
    raw.d0PressureModeOverride === "guided" ||
    raw.d0PressureModeOverride === "assertive" ||
    raw.d0PressureModeOverride === "auto"
      ? raw.d0PressureModeOverride
      : null;

  if (branchDetected) {
    let forked: NdeV5State = {
      ...def,
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
      chatBindingKey: bindingKey,
      chatSessionId: expectedSessionId,
      directives: Array.isArray(raw.directives) ? clonePlain(raw.directives) : [],
      narrativeProfileOverride: sanitizedOverride,
      rhythmProfileOverride: sanitizedRhythmOverride,
      d0PressureModeOverride: sanitizedPressureOverride,
      // Parent chat's debugLogs, d0AuditTrail, usage, writersRoom, and Session feedback belong to the parent chat
      sessionMeta: createDefaultSessionMeta(),
      debugLogs: [],
      d0AuditTrail: [],
      writersRoom: [],
      usage: def.usage,
      checkpoints: Array.isArray(raw.checkpoints)
        ? clonePlain(raw.checkpoints)
            .filter(
              (c) => c && typeof c.floor === "number" && fitsCheckpoint(c, c.floor) &&
                (currentLastFloor < 0 || c.floor <= currentLastFloor)
            )
            .map((cp) => ({
              ...cp,
              micro: {
                ...cp.micro,
                clockTickedKeys: rebindClockTickedKeys(
                  cp.micro?.clockTickedKeys,
                  rawBinding,
                  bindingKey,
                  cp.floor
                ),
              },
            }))
        : [],
      cpVaults: raw.cpVaults && typeof raw.cpVaults === "object" ? clonePlain(raw.cpVaults) : {},
      macro: clonePlain(rawMacro),
      micro: {
        ...clonePlain(rawMicro),
        clockTickedKeys: rebindClockTickedKeys(
          rawMicro.clockTickedKeys,
          rawBinding,
          bindingKey,
          currentLastFloor
        ),
      },
    };
    forked = migrateV531StateFields(forked).state;
    forked = migrateV532StateFields(forked).state;
    forked = migrateV533StateFields(forked).state;
    gcCheckpointVaults(forked);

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

    const branchSwipeMismatch = detectActiveSwipeMismatch(
      forked,
      currentLastFloor,
      preferredSwipeId,
      preferredSwipeFloor,
      { checkpointsFromOlderMeta: options?.checkpointsFromOlderMeta }
    );
    if (branchSwipeMismatch.mismatch) {
      const rbMaxFloor =
        branchSwipeMismatch.reason === "different_swipe" && !branchSwipeMismatch.hasMatchFloorCheckpoint
          ? branchSwipeMismatch.matchFloor - 1
          : branchSwipeMismatch.matchFloor;
      const rb = rollbackToFloor(
        forked,
        rbMaxFloor,
        preferredSwipeId,
        branchSwipeMismatch.matchFloor
      );
      return {
        state: rb.state,
        branchDetected: true,
        truncated: false,
        swipeReconciled: true,
        needsPersist: true,
        notice:
          rb.restoredFloor >= 0
            ? `🌿 检测到新分支（F${branchSwipeMismatch.matchFloor} Swipe #${(preferredSwipeId ?? 0) + 1}），已隔离会话并同步至 F${rb.restoredFloor} 快照`
            : `🌿 检测到新分支（F${branchSwipeMismatch.matchFloor} Swipe #${(preferredSwipeId ?? 0) + 1}），已自动隔离会话并清理旧 Swipe 状态`,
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

  // Same chat binding key (or seamless legacy migration / transient no-avatar match) — merge cleanly and self-heal
  const effectiveBindingKey = isTransientNoAvatarMatch ? rawBinding : bindingKey;
  const effectiveExpectedSessionId = isTransientNoAvatarMatch
    ? deriveChatSessionId(rawBinding)
    : expectedSessionId;
  let needsPersist = !rawBinding || !rawSessionId || isLegacyKeyMigration;
  let sessionId = rawSessionId || effectiveExpectedSessionId;
  if (isRealChat && sessionId !== effectiveExpectedSessionId) {
    sessionId = effectiveExpectedSessionId;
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

  const rawAudit = Array.isArray(raw.d0AuditTrail) ? clonePlain(raw.d0AuditTrail) : [];
  const filteredAudit =
    currentLastFloor >= 0
      ? rawAudit.filter((entry) => typeof entry.floor !== "number" || entry.floor <= currentLastFloor)
      : rawAudit;
  if (filteredAudit.length !== rawAudit.length) {
    needsPersist = true;
  }

  let merged: NdeV5State = {
    ...def,
    ...raw,
    chatBindingKey: effectiveBindingKey,
    chatSessionId: sessionId,
    narrativeProfileOverride: sanitizedOverride,
    rhythmProfileOverride: sanitizedRhythmOverride,
    d0PressureModeOverride: sanitizedPressureOverride,
    cpVaults: raw.cpVaults && typeof raw.cpVaults === "object" ? clonePlain(raw.cpVaults) : {},
    macro: rawMacro,
    micro: rawMicro,
    usage: { ...def.usage, ...(raw.usage || {}) },
    debugLogs: filteredLogs,
    d0AuditTrail: filteredAudit,
  };
  if (Array.isArray(merged.checkpoints)) {
    const valid = merged.checkpoints.filter((c) => c && fitsCheckpoint(c, c.floor));
    if (valid.length !== merged.checkpoints.length) {
      merged.checkpoints = valid;
      needsPersist = true;
      gcCheckpointVaults(merged);
    }
  }
  const migratedOutcome = migrateV531StateFields(merged);
  merged = migratedOutcome.state;
  const migrated532 = migrateV532StateFields(merged);
  merged = migrated532.state;
  const migrated533 = migrateV533StateFields(merged);
  merged = migrated533.state;
  if (migratedOutcome.migrated || migrated532.migrated || migrated533.migrated) {
    needsPersist = true;
  }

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

  const swipeMismatch = detectActiveSwipeMismatch(
    merged,
    currentLastFloor,
    preferredSwipeId,
    preferredSwipeFloor,
    { checkpointsFromOlderMeta: options?.checkpointsFromOlderMeta }
  );
  if (swipeMismatch.mismatch) {
    const rbMaxFloor =
      swipeMismatch.reason === "different_swipe" && !swipeMismatch.hasMatchFloorCheckpoint
        ? swipeMismatch.matchFloor - 1
        : swipeMismatch.matchFloor;
    const rb = rollbackToFloor(
      merged,
      rbMaxFloor,
      preferredSwipeId,
      swipeMismatch.matchFloor
    );
    merged = rb.state;
    return {
      state: merged,
      branchDetected: false,
      truncated: false,
      swipeReconciled: true,
      needsPersist: true,
      notice:
        rb.restoredFloor === swipeMismatch.matchFloor
          ? `🔄 检测到 F${swipeMismatch.matchFloor} 切换至 Swipe #${(preferredSwipeId ?? 0) + 1}，已自动恢复对应快照`
          : rb.restoredFloor >= 0
            ? `🔄 检测到 F${swipeMismatch.matchFloor} 切换至未记录的 Swipe #${(preferredSwipeId ?? 0) + 1}，已安全回退至 F${rb.restoredFloor} 快照`
            : `🔄 检测到 F${swipeMismatch.matchFloor} 切换至未记录的 Swipe #${(preferredSwipeId ?? 0) + 1}，已清理旧 Swipe 状态`,
    };
  }

  // When a newer slim backup won over older chatMetadata AND matches the live Swipe on matchFloor,
  // heal its missing target checkpoint while preserving all historical Swipe checkpoints from chatMetadata.
  if (
    options?.checkpointsFromOlderMeta &&
    typeof preferredSwipeId === "number" &&
    swipeMismatch.matchFloor >= 0 &&
    swipeMismatch.recordedSwipeId === preferredSwipeId &&
    !swipeMismatch.hasTargetCheckpoint
  ) {
    const mergedMaxFloor = Math.max(
      merged.macro.initializedAtFloor ?? -1,
      merged.macro.lastBrainFloor ?? -1,
      merged.micro.lastSyncedFloor ?? -1
    );
    if (mergedMaxFloor === swipeMismatch.matchFloor) {
      merged = saveFloorCheckpoint(merged, swipeMismatch.matchFloor, preferredSwipeId);
      needsPersist = true;
    } else if (mergedMaxFloor > swipeMismatch.matchFloor && mergedMaxFloor <= currentLastFloor) {
      merged.micro.activeSwipeFloor = mergedMaxFloor;
      merged.micro.activeSwipeId = preferredSwipeId;
      delete merged.micro.unverifiedSwipeFloor;
      needsPersist = true;
    }
  } else if (
    options?.checkpointsFromOlderMeta &&
    swipeMismatch.matchFloor >= 0 &&
    swipeMismatch.identitySource === "none"
  ) {
    // Legacy V5.2.7/V5.2.8 slim backup without Swipe provenance won over older chatMetadata:
    // persist `unverifiedSwipeFloor` so subsequent reloads and ensureActiveChatSynced() never
    // mistake the older grafted checkpoints for the active state's own Swipe identity!
    const mergedMaxFloor = Math.max(
      merged.macro.initializedAtFloor ?? -1,
      merged.macro.lastBrainFloor ?? -1,
      merged.micro.lastSyncedFloor ?? -1
    );
    if (mergedMaxFloor >= swipeMismatch.matchFloor) {
      merged.micro.unverifiedSwipeFloor = Math.max(
        merged.micro.unverifiedSwipeFloor ?? -1,
        swipeMismatch.matchFloor
      );
      needsPersist = true;
    }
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
  /** True when repeated directive auto-replan attempts are currently in progressive backoff. */
  directiveAutoRetryInBackoff?: boolean;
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
export function isDirectiveFreezeBlankReason(reason?: string | null): boolean {
  const r = String(reason || "");
  return r.includes("新钉板") || r.includes("暂缓旧切口");
}

type D0ReasonFields = Pick<MicroLedger, "nextD0Action" | "nextD0Reason" | "nextD0ReasonCode">;

/**
 * Structured reason predicates: when `nextD0ReasonCode` is populated, decisions rely strictly
 * on the enum code so edits to Chinese display text never affect state machine or firewall logic.
 * When loading legacy saves without `nextD0ReasonCode`, falls back cleanly to historical reason text.
 */
export function isManualBlankReason(micro: D0ReasonFields): boolean {
  if (micro.nextD0Action !== "keep_blank") return false;
  if (micro.nextD0ReasonCode !== undefined) {
    return micro.nextD0ReasonCode === "manual_keep_blank";
  }
  return Boolean(micro.nextD0Reason?.includes("手动"));
}

export function isManualPickReason(micro: D0ReasonFields): boolean {
  if (micro.nextD0Action !== "pick") return false;
  if (micro.nextD0ReasonCode !== undefined) {
    return micro.nextD0ReasonCode === "manual_pick";
  }
  return Boolean(micro.nextD0Reason?.includes("手动"));
}

export function isDirectiveFreezeBlank(micro: D0ReasonFields): boolean {
  if (micro.nextD0Action !== "keep_blank") return false;
  if (micro.nextD0ReasonCode !== undefined) {
    return micro.nextD0ReasonCode === "directive_freeze";
  }
  return isDirectiveFreezeBlankReason(micro.nextD0Reason);
}

export function isCooldownReserveHold(micro: D0ReasonFields): boolean {
  if (micro.nextD0Action !== "keep_blank") return false;
  if (micro.nextD0ReasonCode !== undefined) {
    return micro.nextD0ReasonCode === "cooldown_reserve_hold";
  }
  return Boolean(micro.nextD0Reason?.includes("仅余退路或待审切口"));
}

export function isUnreviewedUnlockHold(micro: D0ReasonFields): boolean {
  if (micro.nextD0Action !== "keep_blank") return false;
  if (micro.nextD0ReasonCode !== undefined) {
    return micro.nextD0ReasonCode === "unreviewed_unlock_hold";
  }
  return Boolean(micro.nextD0Reason?.includes("待下轮场记核验"));
}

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
      reason: `场记紧急硬换盒（replan_urgent）：${state.micro.lastPartnerWakeReason || "当前局面大跨度转场或陷入复读，立即唤醒总编剧改道"}`,
    };
  }
  if (hasUnappliedDirectiveChange(state) && !options.directiveAutoRetryInBackoff) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: "玩家新钉板尚未被总编剧消化，自动穿盾重编卡盒",
    };
  }
  // 2) Cooldown / fermentation lock directly tied to user-configured brainCooldownTurns (default 5)
  const cooldownTurns = Math.max(2, Math.min(20, Math.round(apiSettings.brainCooldownTurns || 5)));
  const maxLifespan = Math.max(cooldownTurns, SLOT_CAPS.BLUEPRINT_MAX_LIFESPAN);

  // Only genuine climax/immersion silence (`lastPartnerWakeDecision === "no"`) holds the stage lock;
  // soft replan requests (`"soft"`) and new-directive stale-spark freezes must pass through so
  // empty-ammo, directive-update, or post-cooldown wakeups never deadlock.
  // When user disabled `d0RespectClimaxBlank`, only Sync climax_blank is bypassed; explicit manual empty still holds.
  const isManualKeepBlank = isManualBlankReason(state.micro);
  const isDirectiveFreezeBlankNow =
    (hasUnappliedDirectiveChange(state) && !isManualKeepBlank) ||
    (!isManualKeepBlank && isDirectiveFreezeBlank(state.micro));
  const isCooldownReserveHoldBlank = isCooldownReserveHold(state.micro);
  if (
    state.micro.nextD0Action === "keep_blank" &&
    state.micro.lastPartnerWakeDecision === "no" &&
    !isDirectiveFreezeBlankNow &&
    !isCooldownReserveHoldBlank &&
    (apiSettings.d0RespectClimaxBlank !== false || isManualKeepBlank)
  ) {
    const latestTension =
      state.micro.tensionHistory?.[state.micro.tensionHistory.length - 1]?.level || "";
    if (state.micro.turnsSinceBrain >= maxLifespan && latestTension !== "peak") {
      return {
        shouldWake: true,
        kind: "brain_tick",
        reason: `静默让戏已历 ${state.micro.turnsSinceBrain}/${maxLifespan} 轮且非白热高潮，后台同步最新关系水位与贴身切口`,
      };
    }
    return {
      shouldWake: false,
      kind: "none",
      reason: "当前处于沉浸静默让戏态（climax_blank），暂缓自动换盒以免打断高潮、温存或日常流淌",
    };
  }

  // V5.3.2 One-Shot First-Convergence Cooldown Pierce (never triggers on 1-turn Candidate; respects climax_blank)
  if (state.micro.pendingConvergePierce) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason:
        state.micro.convergePierceReason ||
        "玩家已持续实质投入当前焦点，自然收束纵深并首次穿盾唤醒总编剧",
    };
  }

  const availableSparks = filterEligibleSparksByPrerequisites(state.macro.sparks).filter(
    (s) => s.sourceType !== "trace"
  );
  // V5.3.4 Decoupled Ammo vs Reserve Check:
  // - Inside cooldown: ONLY genuinely empty boxes (0 ordinary, 0 safe-exit, 0 unreviewed unlocked)
  //   pierce cooldown immediately. Remaining safe-exit or unreviewed cards stay held without panic wakeup.
  // - After cooldown: low-ammo restock counts ONLY ordinary advancing sparks so safe-exit cards NEVER
  //   masquerade as advancing ammo to block normal post-cooldown Brain replenishment.
  const usableTotalSparks = availableSparks.length;
  const usableOrdinarySparks = availableSparks.filter((s) => !s.isSafeExit).length;
  const unreviewedReserveCount = (state.micro.unreviewedUnlockedSparkIds || []).filter((id) =>
    state.macro.sparks.some((s) => s.id === id && s.status === "available" && !s.blockedLeak)
  ).length;
  // Only pierce cooldown on empty box when the box actually had cards that were depleted
  // (NOT when Brain explicitly emitted an intentional whitespace box `- 暂无新切口`).
  if (
    usableTotalSparks === 0 &&
    unreviewedReserveCount === 0 &&
    !state.macro.intentionalEmptyBox &&
    state.micro.turnsSinceBrain >= 1
  ) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `卡片盒内剧情切口已全部用尽（已历 ${state.micro.turnsSinceBrain} 轮），唤醒总编剧补给`,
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
  if (state.micro.lastPartnerWakeDecision === "soft") {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `场记常规换盒（replan_now·已满冷静期 ${state.micro.turnsSinceBrain}/${cooldownTurns} 轮）：${state.micro.lastPartnerWakeReason || "本幕推进已熟或余卡不足，唤醒总编剧换新卡"}`,
    };
  }
  if (state.micro.staleOnstageDirection) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: `场景/时窗已翻篇且已满冷却期（${state.micro.turnsSinceBrain} 轮），唤醒总编剧同步新场景风向与切口`,
    };
  }
  if (usableOrdinarySparks <= 1) {
    return {
      shouldWake: true,
      kind: "brain_tick",
      reason: "可用候选切口余量不足，唤醒总编剧造血",
    };
  }
  if (hasNewWorldbookEntries) {
    return { shouldWake: true, kind: "brain_tick", reason: "检测到新激活的世界书词条，唤醒大脑增量吸收" };
  }

  // 4) Lifespan fallback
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
  tokenSnapshot?: ContextTokenSnapshot | null;
}): string {
  const {
    state,
    apiSettings,
    lastD0Text,
    charName = "",
    userName = "",
    now = new Date(),
    tokenSnapshot = null,
  } = params;
  const m = state.macro;
  const micro = state.micro;
  const wave = m.arcWave;
  const dna = m.genreDNA;
  const stamp = now.toISOString().replace("T", " ").slice(0, 19);

  const ecgStr =
    micro.tensionHistory.length > 0
      ? micro.tensionHistory.map((x) => `F${x.floor}:${x.level}`).join(" → ")
      : "（暂无）";

  const userStripSet = new Set(
    String(apiSettings.customStripTags || "")
      .split(/[,，\s;；]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
  const unstrippedTags = (tokenSnapshot?.detectedTags || []).filter(
    (t) => !t.isBuiltinStripped && !userStripSet.has(t.tag.toLowerCase())
  );
  const unstrippedTagTokens = unstrippedTags.reduce((sum, t) => sum + (t.estTokens || 0), 0);
  const truncatedTurnCount = tokenSnapshot?.truncatedTurnCount || 0;
  const truncatedFloors = tokenSnapshot?.truncatedFloors || [];
  const factGaps: string[] = [];
  for (let i = 1; i < (micro.recentFacts || []).length; i++) {
    const prevF = micro.recentFacts[i - 1].floor;
    const curF = micro.recentFacts[i].floor;
    if (curF - prevF > 2) {
      factGaps.push(`F${prevF}→F${curF}`);
    }
  }

  const lines: string[] = [
    `# ❄️ NDE V${NDE_DISPLAY_VERSION} 动态故事生态引擎 · 全量诊断挑刺包`,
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
    ...(Array.isArray(apiSettings.ignoredWorldbooks) && apiSettings.ignoredWorldbooks.length > 0
      ? [`- **已按本忽略世界书（仅 NDE 后台）**: ${apiSettings.ignoredWorldbooks.join("、")}`]
      : []),
    ...(tokenSnapshot
      ? [
          `- **正文净化与截断体检**: 未剔除标签 ${unstrippedTags.length} 个（~${unstrippedTagTokens} tok）${unstrippedTags.length > 0 ? ` [${unstrippedTags.slice(0, 6).map((t) => `<${t.tag}>~${t.estTokens}`).join("、")}]` : ""} | 触发单楼截断上限 ${truncatedTurnCount} 轮${truncatedFloors.length > 0 ? `（${truncatedFloors.map((f) => `F${f}`).join("、")}）` : ""}`,
        ]
      : []),
    `- **大脑模型**: \`${apiSettings.brain.provider}\` / \`${apiSettings.brain.model || "未填"}\` (proxy=${apiSettings.brain.proxyMode || "auto"}, armor=${apiSettings.brain.antiRefusalMode || "tool_armor"}, max_tokens=${apiSettings.brain.maxTokens > 0 ? apiSettings.brain.maxTokens : "不限"}, 上下文预算=${apiSettings.brainContextTokenBudget || 100000} tok)`,
    `- **核销模型**: \`${apiSettings.sync.provider}\` / \`${apiSettings.sync.model || "未填"}\` (proxy=${apiSettings.sync.proxyMode || "auto"}, armor=${apiSettings.sync.antiRefusalMode || "off"}, max_tokens=${apiSettings.sync.maxTokens > 0 ? apiSettings.sync.maxTokens : "不限"})`,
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
    ...(() => {
      const fs = formatFunnelBoardSummary(m.funnel);
      return [`- **自然收束漏斗状态 (V5.3.2)**: ${fs.modeLabel} — ${fs.detail}`];
    })(),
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
          `### 2.1c 态势时钟台账 (A03 clocks，共 ${m.clocks.length} 条)`,
          ...m.clocks.map(
            (c) =>
              `- **[${c.id} · ${CLOCK_KIND_LABELS[resolveClockKind(c)]} · ${c.progress}/${c.maxSteps}${c.overflowSteps ? `(+${c.overflowSteps}溢出)` : ""} · ${CLOCK_STATUS_LABELS[c.status] || c.status}] ${c.title}**：${c.onstage_sign ? `台前迹象「${c.onstage_sign}」｜` : ""}推进条件「${c.trigger_hint}」${c.spilloverHint || c.secret_consequence ? `｜溢出后果「${c.spilloverHint || c.secret_consequence}」` : ""}${typeof c.lastTickedFloor === "number" ? `（已计锚点：F${c.lastTickedFloor}${c.lastCountedAnchor || c.lastTickReason ? ` · ${c.lastCountedAnchor || c.lastTickReason}` : ""}）` : ""}`
          ),
          ``,
        ]
      : []),
    ...(Array.isArray(m.relationNotes) && m.relationNotes.length > 0
      ? [
          `### 2.1d 人物权限与分寸备注 (A04 relationNotes，共 ${m.relationNotes.length} 条)`,
          ...m.relationNotes.map((n) => `- **[F${n.floor}] ${n.subject}**：${n.note}`),
          ``,
        ]
      : []),
    `### 2.2 卡片盒 / 台前切口与伏笔埋线 (sparks，共 ${m.sparks.length} 条)`,
    ...(m.sparks.length > 0
      ? m.sparks.map(
          (sp) =>
            `- **[${sp.id} · ${sp.sourceType === "trace" ? `🍃伏笔埋线(${sp.sourceId || "暗线"})` : "切口"} · ${sp.status}${sp.status === "expired" ? " · ⏰已过窗" : sp.engagement === "cold" ? " · ❄️已退场" : ""}${sp.blockedLeak ? " · 🚫防漏挂起" : ""} · 已曝光${sp.shownCount}轮]** ${sp.onstage_spark}${sp.characterStance ? `｜姿态指向：${sp.characterStance}` : ""}（适用时机：${sp.trigger_hint}）`
        )
      : [`- （空）`]),
    ``,
    `### 2.2b 已埋伏笔台账（plantedTraces · 核销来源与正文留档分层）`,
    ...(Array.isArray(m.plantedTraces) && m.plantedTraces.length > 0
      ? m.plantedTraces.map((p) => {
          const badge = formatPlantedTraceProvenanceBadge(p);
          const payoffTag =
            p.status === "paid_off" ? ` · 已回收@F${p.payoffFloor ?? p.floor}` : "";
          if (p.provenanceVersion === 2) {
            const floorsTag =
              Array.isArray(p.sourceFloors) && p.sourceFloors.length > 1
                ? `F${p.floor}（覆盖楼层：F${p.sourceFloors.join("/F")}）`
                : `F${p.floor}`;
            const refMeta = [
              `Swipe #${p.swipeId}`,
              p.branchSig ? `branch:${p.branchSig.slice(0, 12)}` : "",
              Array.isArray(p.relatedFactIds) && p.relatedFactIds.length > 0
                ? `场记账本:${p.relatedFactIds.join(",")}`
                : "",
            ]
              .filter(Boolean)
              .join(" · ");
            const proseBody =
              Array.isArray(p.proseRefs) && p.proseRefs.length > 0
                ? p.proseRefs
                    .map(
                      (r) =>
                        `[F${r.floor} Swipe #${r.swipeId}${r.truncated ? "·首尾截断" : ""}] 「${r.excerpt.replace(/\s+/g, " ").trim()}」`
                    )
                    .join(" / ")
                : "（核销时未捕获正文留档）";
            const gapNote =
              Array.isArray(p.uncoveredFloors) && p.uncoveredFloors.length > 0
                ? `｜漏跑缺口：F${p.uncoveredFloors.join("/F")}`
                : "";
            return `- **[${p.id} · ${floorsTag} · ${refMeta} · 焦点：${p.focus} · ${badge}${payoffTag}]** 正文留档：${proseBody}${gapNote}｜后台原案（仅供人工追溯，未当事实传给下游）：${p.motif}${p.payoffNote ? ` → 回收：${p.payoffNote}` : ""}`;
          }
          return `- **[${p.id} · F${p.floor} · 焦点：${p.focus} · ${badge}${payoffTag}]** 历史记录：${p.echo}${p.payoffNote ? ` → 回收：${p.payoffNote}` : ""}`;
        })
      : [`- **已埋伏笔台账**: （暂无）`]),
    ``,
    `### 2.3 导演便签、后台底牌与编剧手记`,
    `- **导演便签（防剧透）**: ${m.directorPitch || "（暂无）"}`,
    `- **当期台前风向**: ${m.onstageDirection || "（暂无）"}${micro.staleOnstageDirection ? "（⚠️ 场景已翻篇，@D0 已自动静音旧风向待重编）" : ""}`,
    ...(m.arcWave.nonSpoilerGuard ? [`- **关系与分寸**: ${m.arcWave.nonSpoilerGuard}`] : []),
    ...(m.arcWave.worldGravity ? [`- **规则与成长重力**: ${m.arcWave.worldGravity}`] : []),
    ...(m.backstageVault
      ? [
          `- **🔒 后台底牌与后手（连续沿用 ${m.consecutiveVaultKeeps || 0} 盒）**:\n\`\`\`text\n${m.backstageVault}\n\`\`\``,
        ]
      : [`- **🔒 后台底牌与后手**: （暂无）`]),
    ...(m.latestBrainNotes
      ? [`- **📝 贵模型编剧手记原文**:\n\`\`\`text\n${m.latestBrainNotes}\n\`\`\``]
      : []),
    ...(Array.isArray(m.rejectedDrafts) && m.rejectedDrafts.length > 0
      ? [
          `- **🚫 玩家已否决废案黑名单 (${m.rejectedDrafts.length})**:`,
          ...m.rejectedDrafts.map((r) => `  - [F${r.floor}] ${r.summary}（否决理由：${r.reason}）`),
        ]
      : []),
    ``,
    `### 2.4 冷层 · 永久锚点碑与无损休眠事实库 (coldMilestones=${m.coldMilestones.length} / dormantFacts=${(m.dormantFacts || []).length})`,
    ...(m.coldMilestones.length > 0
      ? m.coldMilestones.map((ms) => `- **[V${ms.volume} · F${ms.floor}]** ${ms.inscription}`)
      : [`- （暂无永久锚点）`]),
    ...(Array.isArray(m.dormantFacts) && m.dormantFacts.length > 0
      ? [
          ``,
          `#### 休眠事实库最近条目（总计 ${m.dormantFacts.length} 条，冷存储无损不裁切）`,
          ...m.dormantFacts.slice(-16).map((df) => formatLedgerFactLine(df)),
        ]
      : []),
    ``,
    `---`,
    `## 三、微观记账、搭档反馈与玩家钉板`,
    `- **最近核销楼层**: F${micro.lastSyncedFloor} | **距上次大脑推演**: ${micro.turnsSinceBrain} 轮${micro.inWorldTimeAnchor ? ` | **站内时间锚点**: ${micro.inWorldTimeAnchor}` : ""}`,
    ...(Array.isArray(micro.missedSyncFloors) && micro.missedSyncFloors.length > 0
      ? [`- **曾送检补核销卡片/微痕的漏跑楼层**: ${micro.missedSyncFloors.map((f) => `F${f}`).join("、")}`]
      : []),
    ...(Array.isArray(micro.unrecoveredMissedFloors) && micro.unrecoveredMissedFloors.length > 0
      ? [`- **超出补核销窗口未送检楼层**: ${micro.unrecoveredMissedFloors.map((f) => `F${f}`).join("、")}`]
      : []),
    ...(factGaps.length > 0
      ? [`- **事实流水楼层跳跨检测**: ${factGaps.join("、")}`]
      : []),
    `- **搭档唤醒判断**: \`${micro.lastPartnerWakeDecision || "no"}\`${micro.lastPartnerWakeReason ? `（${micro.lastPartnerWakeReason}）` : ""} | **下轮 @D0 路由**: \`${micro.nextD0Action || "auto"}\`${micro.nextD0Action === "decelerate" ? ` (${DECELERATE_LENS_LABELS[micro.nextDecelerateLens || "air_aftermath"]}${micro.nextNonEventAnchor ? ` · 锚点:${micro.nextNonEventAnchor}` : ""})` : Array.isArray(micro.nextD0PickIds) && micro.nextD0PickIds.length > 0 ? ` (${micro.nextD0PickIds.join("、")})` : micro.nextD0PickId ? ` (${micro.nextD0PickId})` : ""}${micro.nextD0Reason ? ` — ${micro.nextD0Reason}` : ""}`,
    ...(Array.isArray(micro.lastTrimmedPickIds) && micro.lastTrimmedPickIds.length > 0
      ? [`- **单轮切口上限裁剪记录**: 已按单轮至多 ${sanitizeD0MaxPlotSparks(apiSettings.d0MaxPlotSparks)} 主切口 + 1 微痕裁剪多余推荐：${micro.lastTrimmedPickIds.join("、")}`]
      : []),
    (() => {
      const effPressure = resolveEffectiveD0PressureMode(state, apiSettings);
      const effRhythm = resolveEffectiveRhythmProfile(state, apiSettings);
      return `- **@D0 侵入度与节奏**: 模式=\`${effPressure.mode}\`${effPressure.isChatOverride ? "（当前存档独立）" : "（继承全局）"} | 单轮主切口上限=\`${sanitizeD0MaxPlotSparks(apiSettings.d0MaxPlotSparks)}张\` | 节奏偏好=${formatRhythmProfileSummary(effRhythm.profile)}${effRhythm.isChatOverride ? "（当前存档独立）" : "（继承全局）"} | 高潮/温存自动让戏=${apiSettings.d0RespectClimaxBlank !== false ? "开启" : "关闭"} | 世界书绿灯扫描=${apiSettings.d0WorldbookScan !== false ? "开启" : "关闭"}${effPressure.mode === "auto" ? ` | 场记当前判定=\`${micro.lastD0Pressure || "subtle"}\`${micro.lastD0PressureReason ? `（${micro.lastD0PressureReason}）` : ""}` : ""}`;
    })(),
    (() => {
      const eff = resolveEffectiveNarrativeProfile(state, apiSettings);
      return `- **叙事基调与重点加强 (L3)**: ${formatNarrativeProfileSummary(eff.profile)}（${eff.isChatOverride ? "当前聊天独立设定" : "默认"}）${eff.profile.customNote ? ` | 附注：${eff.profile.customNote}` : ""}`;
    })(),
    ...(micro.partnerFieldNote
      ? [`- **搭档递交简报${typeof micro.partnerFieldNoteFloor === "number" && micro.partnerFieldNoteFloor >= 0 ? ` (F${micro.partnerFieldNoteFloor})` : ""}**: ${micro.partnerFieldNote}`]
      : []),
    ...(micro.pendingTopologyChange
      ? [`- **重大拓扑变化标记**: 是 (${micro.topologyChangeReason})`]
      : []),
    ...(typeof micro.topologyDriftFloor === "number" && micro.topologyDriftFloor >= 0
      ? [`- **最近场景漂移楼层**: F${micro.topologyDriftFloor}${micro.topologyDriftReason ? `（${micro.topologyDriftReason}）` : ""}`]
      : []),
    `- **近 8 轮张力心电图**: ${ecgStr}`,
    `- **已激活世界书 Key (${micro.activatedWorldbookKeys.length})**: ${micro.activatedWorldbookKeys.join("、") || "（无）"}`,
    ...(micro.mvuSnapshot ? [`- **MVU 变量快照**: ${micro.mvuSnapshot}`] : []),
    ...(() => {
      const anchors = state.sessionMeta?.avoidanceAnchors || [];
      if (anchors.length === 0) return [];
      return [
        `- **Session 局部避雷锚点 (${anchors.length})**: ${anchors
          .map((a) => `[F${a.floor}/${a.confidence}/TTL:${a.turnsElapsed}/${a.ttlTurns}] ${a.reason}`)
          .join("；")}`,
      ];
    })(),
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
    `### 3.3 近期轻量认知事实账本 (recentFacts，共 ${micro.recentFacts.length} 条)`,
    ...(micro.recentFacts.length > 0
      ? micro.recentFacts.map((f) => formatLedgerFactLine(f))
      : [`- （暂无）`]),
    ``,
    `---`,
    `## 四、实时注入给正文 @D0 的最终灵感罗盘（物理零剧透）`,
    "```xml",
    lastD0Text || "（当前未注入 @D0 灵感罗盘 / 本轮留白）",
    "```",
    ``,
    `### 4.1 逐轮 @D0 注入与核销审计流水 (d0AuditTrail，共 ${(state.d0AuditTrail || []).length} 条)`,
    ...(Array.isArray(state.d0AuditTrail) && state.d0AuditTrail.length > 0
      ? state.d0AuditTrail.map((entry) => {
          const planned = entry.plannedIds.length > 0 ? entry.plannedIds.join("、") : "（无）";
          const injected = entry.injectedIds.length > 0 ? entry.injectedIds.join("、") : "（无）";
          const supp =
            entry.suppressionReasons.length > 0 ? entry.suppressionReasons.join(", ") : "无";
          const outcome = entry.syncOutcome
            ? entry.syncOutcome.ok
              ? `OK(F${entry.syncOutcome.floor}·S${entry.syncOutcome.swipeId}, 核销:${entry.syncOutcome.consumedIds.join("、") || "无"}, 过期:${entry.syncOutcome.expiredIds.join("、") || "无"}, 下轮:${entry.syncOutcome.nextStageMode || "auto"}${entry.syncOutcome.factLine ? `, 实绩:${entry.syncOutcome.factLine}` : ""})`
              : `FAIL(${entry.syncOutcome.errorKind || "error"}: ${entry.syncOutcome.error || "未知"})`
            : "待 Sync 核销";
          const extraLines: string[] = [];
          if (entry.userInputExcerpt) {
            extraLines.push(`  - **玩家输入节选**: ${entry.userInputExcerpt.replace(/\s+/g, " ").trim()}`);
          }
          if (entry.d0TextExcerpt) {
            extraLines.push(
              `  - <details><summary>当轮实注 @D0 原文（${entry.d0TextExcerpt.length} 字）</summary>\n\n\`\`\`xml\n${entry.d0TextExcerpt}\n\`\`\`\n</details>`
            );
          }
          if (entry.syncOutcome?.proseExcerpt) {
            extraLines.push(
              `  - **正文节选**: ${entry.syncOutcome.proseExcerpt.replace(/\s+/g, " ").trim()}`
            );
          }
          return `- **F${entry.floor} · \`${entry.generationId}\`** (${entry.genType}) | stageMode=\`${entry.stageMode}\` | 推力=\`${entry.effectivePressure}\`${entry.hasExplicitDirectorNote ? " (含显式指令)" : ""} | 计划:\`${planned}\` → 实注:\`${injected}\` | 抑制:\`${supp}\` | 绿灯分块=${entry.scopedWorldbookScan ? "是" : "否"}\n  - **实注摘要**: ${entry.injectedD0Summary}${extraLines.length > 0 ? `\n${extraLines.join("\n")}` : ""}\n  - **Sync 回执**: ${outcome}`;
        })
      : [`- （暂无逐轮 @D0 审计流水，下次正文生成后自动记录）`]),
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
          `### 6.${idx + 1} [${lg.ok ? "OK" : lg.errorKind ? `FAIL · ${lg.errorKind}` : "FAIL"}] ${lg.kind} · F${lg.floor} · ${lg.model} (${lg.durationMs}ms, ~${lg.estPromptTokens + lg.estCompletionTokens} tok${lg.finishReason ? `, finish=${lg.finishReason}` : ""})`,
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

// === V5.3.3 Pure Directed Sequence State Controls (Timeline-Scoped) ===

/**
 * Refreshes ONLY the anchor floor's checkpoint (preserving its latest active swipeId and leaving
 * all earlier floor checkpoints untouched) so player-confirmed Directed changes (adopt / pause /
 * resume / edit / abort) survive subsequent Swipe/Re-roll of the next floor.
 */
function refreshAnchorFloorCheckpoint(state: NdeV5State, floorNow: number): NdeV5State {
  const floor = Math.max(0, Math.round(floorNow));
  if (
    state.micro?.activeSwipeFloor === floor &&
    typeof state.micro?.activeSwipeId === "number" &&
    Number.isFinite(state.micro.activeSwipeId) &&
    state.micro.activeSwipeId >= 0
  ) {
    return saveFloorCheckpoint(state, floor, Math.round(state.micro.activeSwipeId));
  }
  const cps = Array.isArray(state.checkpoints) ? state.checkpoints : [];
  let swipeId = 0;
  let latestSavedAt = -1;
  for (const c of cps) {
    if (c.floor === floor && (c.savedAt || 0) >= latestSavedAt) {
      latestSavedAt = c.savedAt || 0;
      swipeId = typeof c.swipeId === "number" ? c.swipeId : 0;
    }
  }
  return saveFloorCheckpoint(state, floor, swipeId);
}

export function adoptDirectedDraftState(
  state: NdeV5State,
  draft: DirectedSequenceDraft,
  floorNow: number,
  sourceMessageId?: string
): NdeV5State {
  const next = clonePlain(state);
  next.macro.funnel = activateDirectedSequence(next.macro.funnel, draft, floorNow, sourceMessageId);
  // Immediately suspend conflicting old auto-picked natural sparks so the confirmed Directed beat takes over cleanly
  next.micro.nextD0Action = "auto";
  next.micro.nextD0PickId = "";
  next.micro.nextD0PickIds = [];
  next.micro.nextD0Reason = "已采纳圆桌授权序列，即时切换至第 1 拍";
  next.micro.nextD0ReasonCode = "directed_adopt";
  next.micro.pendingConvergePierce = false;
  next.micro.convergePierceReason = "";
  if (sourceMessageId && Array.isArray(next.writersRoom)) {
    const msg = next.writersRoom.find((m) => m.id === sourceMessageId);
    if (msg?.directedDraft) {
      msg.directedDraft.adopted = true;
      msg.directedDraft.adoptedSequenceId = next.macro.funnel.directed?.id;
    }
  }
  return refreshAnchorFloorCheckpoint(next, floorNow);
}

export function pauseDirectedState(
  state: NdeV5State,
  floorNow: number,
  reason = "玩家手动暂停，已回归自然生态"
): NdeV5State {
  const next = clonePlain(state);
  next.macro.funnel = pauseDirectedSequence(next.macro.funnel, floorNow, reason);
  return refreshAnchorFloorCheckpoint(next, floorNow);
}

export function resumeDirectedState(
  state: NdeV5State,
  floorNow: number,
  beatIndex?: number
): NdeV5State {
  const next = clonePlain(state);
  next.macro.funnel = resumeDirectedSequence(next.macro.funnel, floorNow, beatIndex);
  return refreshAnchorFloorCheckpoint(next, floorNow);
}

export function editDirectedBeatsState(
  state: NdeV5State,
  remainingBeats: Array<{ goal: string; onstageCue?: string }>,
  floorNow: number,
  newTitle?: string
): NdeV5State {
  const next = clonePlain(state);
  next.macro.funnel = editDirectedRemainingBeats(next.macro.funnel, remainingBeats, floorNow, newTitle);
  return refreshAnchorFloorCheckpoint(next, floorNow);
}

export function abortDirectedState(
  state: NdeV5State,
  floorNow: number,
  reason = "玩家中止序列，已回归自然生态"
): NdeV5State {
  const next = clonePlain(state);
  next.macro.funnel = abortDirectedSequence(next.macro.funnel, floorNow, reason);
  return refreshAnchorFloorCheckpoint(next, floorNow);
}

export { sanitizeHardLedgers };

