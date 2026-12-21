import {
  clonePlain,
  createDefaultState,
  NDE_DISPLAY_VERSION,
  resolveEffectiveD0PressureMode,
  resolveEffectiveNarrativeProfile,
  resolveEffectiveRhythmProfile,
  sanitizeD0MaxPlotSparks,
  sanitizeNarrativeProfile,
  sanitizeRhythmProfile,
  type BrainWakeupDecision,
  type BrainWakeupOptions,
} from "./state";
import type {
  ApiSettings,
  D0PressureMode,
  HarvestedContext,
  HarvestedTurn,
  MacroBoard,
  MicroLedger,
  NarrativeProfile,
  NdeV5State,
  PlayerDirective,
  RhythmProfile,
  SessionMeta,
} from "./types";

export const EVAL_SNAPSHOT_SCHEMA_VERSION = 1 as const;
export const EVAL_SNAPSHOT_KIND = "nde_eval_brain_snapshot" as const;

export interface EvalSnapshotEffectiveOptions {
  d0PressureMode: D0PressureMode;
  d0RespectClimaxBlank: boolean;
  d0MaxPlotSparks: 1 | 2 | 3;
  rhythmProfile: RhythmProfile;
  narrativeProfile: NarrativeProfile;
  brainCooldownTurns: number;
  brainTriggerMode: ApiSettings["brainTriggerMode"];
  brainContextTokenBudget: number;
  customStripTags: string;
}

export interface EvalSnapshotWakeupPreview {
  shouldWake: boolean;
  kind: BrainWakeupDecision["kind"];
  reason: string;
  hasNewWorldbookEntries: boolean;
  optionsUsed: {
    isBlankOrMinimalCard: boolean;
    assistantTurnCount: number;
    controllerChanged: boolean;
    controllerChangeReason?: string;
    directiveAutoRetryInBackoff?: boolean;
  };
}

/**
 * Whitelisted HarvestedContext subset — excludes `rawWorldbookEntries`, raw host
 * `chatId`, `charHash`, `chatBindingKey`, and transient token-meter UI structs.
 */
export interface WhitelistedHarvestedContext {
  charName: string;
  userName: string;
  totalFloors: number;
  lastIsUser: boolean;
  assistantTurnCount: number;
  isBlankOrMinimalCard: boolean;
  charCardBio: string;
  activeWorldbookLore: string;
  activeWorldbookKeys: string[];
  worldbookCatalogText: string;
  worldbookCatalogCount: number;
  controllerActiveTitles: string[];
  controllerRenderSig?: string;
  controllerRenderSkeleton?: string;
  mvuSnapshot: string;
  mvuSourceFloor?: number | null;
  recentTurns: HarvestedTurn[];
  historicalSummaries: Array<{ floor: number; summary: string }>;
  latestAssistantTurn: HarvestedTurn | null;
  latestUserText: string;
  recentScanText: string;
  lastFloor: number;
  isBypassMode: boolean;
  hasExplicitDirectorNote: boolean;
  externalMemoryChronicle?: string;
  externalMemoryLedger?: string;
  externalMemorySources?: string[];
}

/**
 * Whitelisted NdeV5State subset for faithful Brain re-planning at the current story node.
 * Explicitly excludes: `cpVaults`, `checkpoints`, `debugLogs`, `writersRoom`, `d0AuditTrail`,
 * `usage`, `chatSessionId`, `chatBindingKey`, `macro.latestBrainNotes`, `macro.backstageVaultRef`,
 * and any connection/API credentials.
 */
export interface WhitelistedSnapshotState {
  enabled: boolean;
  directives: PlayerDirective[];
  narrativeProfileOverride?: NarrativeProfile | null;
  rhythmProfileOverride?: RhythmProfile | null;
  d0PressureModeOverride?: D0PressureMode | null;
  macro: Omit<MacroBoard, "latestBrainNotes" | "backstageVaultRef">;
  micro: Pick<
    MicroLedger,
    | "lastSyncedFloor"
    | "lastSummaryFloor"
    | "turnsSinceBrain"
    | "inWorldTimeAnchor"
    | "mvuSnapshot"
    | "tensionHistory"
    | "recentFacts"
    | "pendingTopologyChange"
    | "topologyChangeReason"
    | "topologyDriftFloor"
    | "topologyDriftReason"
    | "activatedWorldbookKeys"
    | "partnerFieldNote"
    | "partnerFieldNoteFloor"
    | "staleOnstageDirection"
    | "improvSeeds"
    | "lastPartnerWakeDecision"
    | "lastPartnerWakeReason"
    | "nextD0Action"
    | "nextD0PickId"
    | "nextD0PickIds"
    | "nextD0Reason"
    | "nextD0ReasonCode"
    | "nextDecelerateLens"
    | "nextNonEventAnchor"
    | "nextDecelerateReason"
    | "lastD0Pressure"
    | "lastD0PressureReason"
    | "lastControllerRenderSig"
    | "lastControllerTitles"
    | "lastControllerSkeleton"
    | "externalMemorySources"
    | "lastTraceLandedFloor"
    | "pendingConvergePierce"
    | "convergePierceReason"
    | "unreviewedUnlockedSparkIds"
    | "lastEmptyPickDiagnostics"
  >;
  sessionMeta?: Pick<SessionMeta, "avoidanceAnchors">;
}

export interface NdeEvalSnapshotV1 {
  schemaVersion: typeof EVAL_SNAPSHOT_SCHEMA_VERSION;
  kind: typeof EVAL_SNAPSHOT_KIND;
  exportedAt: string;
  engineVersion: string;
  snapshotId: string;
  title: string;
  nodePurpose: "current_node_replan";
  recommendedMode: "init" | "tick";
  baseFloor: number;
  wakeupPreview: EvalSnapshotWakeupPreview;
  effectiveOptions: EvalSnapshotEffectiveOptions;
  ctx: WhitelistedHarvestedContext;
  state: WhitelistedSnapshotState;
}

function pickWhitelistedMacro(macro: MacroBoard): Omit<MacroBoard, "latestBrainNotes" | "backstageVaultRef"> {
  return clonePlain({
    initialized: Boolean(macro.initialized),
    initializedAtFloor: typeof macro.initializedAtFloor === "number" ? macro.initializedAtFloor : -1,
    lastBrainFloor: typeof macro.lastBrainFloor === "number" ? macro.lastBrainFloor : -1,
    genreDNA: macro.genreDNA,
    arcWave: macro.arcWave,
    coldMilestones: Array.isArray(macro.coldMilestones) ? macro.coldMilestones : [],
    threads: Array.isArray(macro.threads) ? macro.threads : [],
    characterArcs: Array.isArray(macro.characterArcs) ? macro.characterArcs : [],
    seeds: Array.isArray(macro.seeds) ? macro.seeds : [],
    clocks: Array.isArray(macro.clocks) ? macro.clocks : [],
    sparks: Array.isArray(macro.sparks) ? macro.sparks : [],
    pacingNote: String(macro.pacingNote || ""),
    directorPitch: String(macro.directorPitch || ""),
    onstageDirection: String(macro.onstageDirection || ""),
    backstageVault: String(macro.backstageVault || ""),
    isolationAxis: macro.isolationAxis || "spatial",
    rejectedDrafts: Array.isArray(macro.rejectedDrafts) ? macro.rejectedDrafts : [],
    ...(typeof macro.pendingRejectedReplan === "boolean"
      ? { pendingRejectedReplan: macro.pendingRejectedReplan }
      : {}),
    ...(typeof macro.appliedDirectivesSig === "string"
      ? { appliedDirectivesSig: macro.appliedDirectivesSig }
      : {}),
    ...(macro.ambientTrace !== undefined ? { ambientTrace: macro.ambientTrace } : {}),
    ...(Array.isArray(macro.plantedTraces) ? { plantedTraces: macro.plantedTraces } : {}),
    ...(typeof macro.volumeStartFloor === "number" ? { volumeStartFloor: macro.volumeStartFloor } : {}),
    ...(typeof macro.consecutiveVaultKeeps === "number"
      ? { consecutiveVaultKeeps: macro.consecutiveVaultKeeps }
      : {}),
    ...(Array.isArray(macro.dormantFacts) ? { dormantFacts: macro.dormantFacts } : {}),
    ...(Array.isArray(macro.relationNotes) ? { relationNotes: macro.relationNotes } : {}),
    ...(macro.funnel ? { funnel: macro.funnel } : {}),
    ...(Array.isArray(macro.hardLedgers) ? { hardLedgers: macro.hardLedgers } : {}),
  });
}

function pickWhitelistedMicro(micro: MicroLedger): WhitelistedSnapshotState["micro"] {
  return clonePlain({
    lastSyncedFloor: typeof micro.lastSyncedFloor === "number" ? micro.lastSyncedFloor : -1,
    lastSummaryFloor: typeof micro.lastSummaryFloor === "number" ? micro.lastSummaryFloor : -1,
    turnsSinceBrain: typeof micro.turnsSinceBrain === "number" ? micro.turnsSinceBrain : 0,
    inWorldTimeAnchor: String(micro.inWorldTimeAnchor || ""),
    mvuSnapshot: String(micro.mvuSnapshot || ""),
    tensionHistory: Array.isArray(micro.tensionHistory) ? micro.tensionHistory : [],
    recentFacts: Array.isArray(micro.recentFacts) ? micro.recentFacts : [],
    pendingTopologyChange: Boolean(micro.pendingTopologyChange),
    topologyChangeReason: String(micro.topologyChangeReason || ""),
    ...(typeof micro.topologyDriftFloor === "number"
      ? { topologyDriftFloor: micro.topologyDriftFloor }
      : {}),
    ...(typeof micro.topologyDriftReason === "string"
      ? { topologyDriftReason: micro.topologyDriftReason }
      : {}),
    activatedWorldbookKeys: Array.isArray(micro.activatedWorldbookKeys)
      ? micro.activatedWorldbookKeys
      : [],
    partnerFieldNote: String(micro.partnerFieldNote || ""),
    ...(typeof micro.partnerFieldNoteFloor === "number"
      ? { partnerFieldNoteFloor: micro.partnerFieldNoteFloor }
      : {}),
    ...(typeof micro.staleOnstageDirection === "boolean"
      ? { staleOnstageDirection: micro.staleOnstageDirection }
      : {}),
    improvSeeds: Array.isArray(micro.improvSeeds) ? micro.improvSeeds : [],
    lastPartnerWakeDecision: micro.lastPartnerWakeDecision || "no",
    lastPartnerWakeReason: String(micro.lastPartnerWakeReason || ""),
    nextD0Action: micro.nextD0Action || "auto",
    nextD0PickId: String(micro.nextD0PickId || ""),
    ...(Array.isArray(micro.nextD0PickIds) ? { nextD0PickIds: micro.nextD0PickIds } : {}),
    nextD0Reason: String(micro.nextD0Reason || ""),
    ...(micro.nextD0ReasonCode ? { nextD0ReasonCode: micro.nextD0ReasonCode } : {}),
    ...(micro.nextDecelerateLens ? { nextDecelerateLens: micro.nextDecelerateLens } : {}),
    ...(typeof micro.nextNonEventAnchor === "string"
      ? { nextNonEventAnchor: micro.nextNonEventAnchor }
      : {}),
    ...(typeof micro.nextDecelerateReason === "string"
      ? { nextDecelerateReason: micro.nextDecelerateReason }
      : {}),
    ...(micro.lastD0Pressure ? { lastD0Pressure: micro.lastD0Pressure } : {}),
    ...(typeof micro.lastD0PressureReason === "string"
      ? { lastD0PressureReason: micro.lastD0PressureReason }
      : {}),
    ...(typeof micro.lastControllerRenderSig === "string"
      ? { lastControllerRenderSig: micro.lastControllerRenderSig }
      : {}),
    ...(Array.isArray(micro.lastControllerTitles)
      ? { lastControllerTitles: micro.lastControllerTitles }
      : {}),
    ...(typeof micro.lastControllerSkeleton === "string"
      ? { lastControllerSkeleton: micro.lastControllerSkeleton }
      : {}),
    ...(Array.isArray(micro.externalMemorySources)
      ? { externalMemorySources: micro.externalMemorySources }
      : {}),
    ...(typeof micro.lastTraceLandedFloor === "number"
      ? { lastTraceLandedFloor: micro.lastTraceLandedFloor }
      : {}),
    ...(typeof micro.pendingConvergePierce === "boolean"
      ? { pendingConvergePierce: micro.pendingConvergePierce }
      : {}),
    ...(typeof micro.convergePierceReason === "string"
      ? { convergePierceReason: micro.convergePierceReason }
      : {}),
    ...(Array.isArray(micro.unreviewedUnlockedSparkIds)
      ? { unreviewedUnlockedSparkIds: micro.unreviewedUnlockedSparkIds }
      : {}),
    ...(Array.isArray(micro.lastEmptyPickDiagnostics) && micro.lastEmptyPickDiagnostics.length > 0
      ? { lastEmptyPickDiagnostics: micro.lastEmptyPickDiagnostics }
      : {}),
  });
}

function pickWhitelistedContext(ctx: HarvestedContext): WhitelistedHarvestedContext {
  return clonePlain({
    charName: String(ctx.charName || "角色"),
    userName: String(ctx.userName || "玩家"),
    totalFloors: typeof ctx.totalFloors === "number" ? ctx.totalFloors : 0,
    lastIsUser: Boolean(ctx.lastIsUser),
    assistantTurnCount: typeof ctx.assistantTurnCount === "number" ? ctx.assistantTurnCount : 0,
    isBlankOrMinimalCard: Boolean(ctx.isBlankOrMinimalCard),
    charCardBio: String(ctx.charCardBio || ""),
    activeWorldbookLore: String(ctx.activeWorldbookLore || ""),
    activeWorldbookKeys: Array.isArray(ctx.activeWorldbookKeys) ? ctx.activeWorldbookKeys : [],
    worldbookCatalogText: String(ctx.worldbookCatalogText || ""),
    worldbookCatalogCount:
      typeof ctx.worldbookCatalogCount === "number" ? ctx.worldbookCatalogCount : 0,
    controllerActiveTitles: Array.isArray(ctx.controllerActiveTitles)
      ? ctx.controllerActiveTitles
      : [],
    ...(typeof ctx.controllerRenderSig === "string"
      ? { controllerRenderSig: ctx.controllerRenderSig }
      : {}),
    ...(typeof ctx.controllerRenderSkeleton === "string"
      ? { controllerRenderSkeleton: ctx.controllerRenderSkeleton }
      : {}),
    mvuSnapshot: String(ctx.mvuSnapshot || ""),
    ...(ctx.mvuSourceFloor !== undefined ? { mvuSourceFloor: ctx.mvuSourceFloor } : {}),
    recentTurns: Array.isArray(ctx.recentTurns) ? ctx.recentTurns : [],
    historicalSummaries: Array.isArray(ctx.historicalSummaries) ? ctx.historicalSummaries : [],
    latestAssistantTurn: ctx.latestAssistantTurn ? ctx.latestAssistantTurn : null,
    latestUserText: String(ctx.latestUserText || ""),
    recentScanText: String(ctx.recentScanText || ""),
    lastFloor: typeof ctx.lastFloor === "number" ? ctx.lastFloor : 0,
    isBypassMode: Boolean(ctx.isBypassMode),
    hasExplicitDirectorNote: Boolean(ctx.hasExplicitDirectorNote),
    ...(typeof ctx.externalMemoryChronicle === "string" && ctx.externalMemoryChronicle
      ? { externalMemoryChronicle: ctx.externalMemoryChronicle }
      : {}),
    ...(typeof ctx.externalMemoryLedger === "string" && ctx.externalMemoryLedger
      ? { externalMemoryLedger: ctx.externalMemoryLedger }
      : {}),
    ...(Array.isArray(ctx.externalMemorySources) && ctx.externalMemorySources.length > 0
      ? { externalMemorySources: ctx.externalMemorySources }
      : {}),
  });
}

export function buildEvalSnapshotV1(params: {
  state: NdeV5State;
  apiSettings: ApiSettings;
  hCtx: HarvestedContext;
  wakeupDecision: BrainWakeupDecision;
  wakeupOptions: BrainWakeupOptions;
  hasNewWorldbookEntries: boolean;
  engineVersion?: string;
  title?: string;
  now?: Date;
}): NdeEvalSnapshotV1 {
  const now = params.now || new Date();
  const baseFloor = Math.max(0, Math.round(params.hCtx.lastFloor || 0));
  const recommendedMode: "init" | "tick" = params.state.macro.initialized ? "tick" : "init";
  const effPressure = resolveEffectiveD0PressureMode(params.state, params.apiSettings);
  const effRhythm = resolveEffectiveRhythmProfile(params.state, params.apiSettings);
  const effNarrative = resolveEffectiveNarrativeProfile(params.state, params.apiSettings);
  const charLabel = String(params.hCtx.charName || "RP角色").trim().slice(0, 32) || "RP角色";
  const stamp = now.toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);

  const snapshotId = `SNAP_${stamp}_F${baseFloor}`;
  const defaultTitle = `${charLabel} · F${baseFloor} (${recommendedMode === "init" ? "开卷" : "续脉"})`;

  const whitelistedState: WhitelistedSnapshotState = {
    enabled: Boolean(params.state.enabled),
    directives: clonePlain(Array.isArray(params.state.directives) ? params.state.directives : []),
    ...(params.state.narrativeProfileOverride !== undefined
      ? { narrativeProfileOverride: clonePlain(params.state.narrativeProfileOverride) }
      : {}),
    ...(params.state.rhythmProfileOverride !== undefined
      ? { rhythmProfileOverride: clonePlain(params.state.rhythmProfileOverride) }
      : {}),
    ...(params.state.d0PressureModeOverride !== undefined
      ? { d0PressureModeOverride: params.state.d0PressureModeOverride }
      : {}),
    macro: pickWhitelistedMacro(params.state.macro),
    micro: pickWhitelistedMicro(params.state.micro),
    ...(params.state.sessionMeta?.avoidanceAnchors &&
    params.state.sessionMeta.avoidanceAnchors.length > 0
      ? {
          sessionMeta: {
            avoidanceAnchors: clonePlain(params.state.sessionMeta.avoidanceAnchors),
          },
        }
      : {}),
  };

  return {
    schemaVersion: EVAL_SNAPSHOT_SCHEMA_VERSION,
    kind: EVAL_SNAPSHOT_KIND,
    exportedAt: now.toISOString(),
    engineVersion: params.engineVersion || NDE_DISPLAY_VERSION,
    snapshotId,
    title: (params.title || defaultTitle).trim().slice(0, 96),
    nodePurpose: "current_node_replan",
    recommendedMode,
    baseFloor,
    wakeupPreview: {
      shouldWake: Boolean(params.wakeupDecision.shouldWake),
      kind: params.wakeupDecision.kind,
      reason: String(params.wakeupDecision.reason || ""),
      hasNewWorldbookEntries: Boolean(params.hasNewWorldbookEntries),
      optionsUsed: {
        isBlankOrMinimalCard: Boolean(params.wakeupOptions.isBlankOrMinimalCard),
        assistantTurnCount:
          typeof params.wakeupOptions.assistantTurnCount === "number"
            ? params.wakeupOptions.assistantTurnCount
            : params.hCtx.assistantTurnCount || 0,
        controllerChanged: Boolean(params.wakeupOptions.controllerChanged),
        ...(params.wakeupOptions.controllerChangeReason
          ? { controllerChangeReason: String(params.wakeupOptions.controllerChangeReason) }
          : {}),
        ...(typeof params.wakeupOptions.directiveAutoRetryInBackoff === "boolean"
          ? { directiveAutoRetryInBackoff: params.wakeupOptions.directiveAutoRetryInBackoff }
          : {}),
      },
    },
    effectiveOptions: {
      d0PressureMode: effPressure.mode,
      d0RespectClimaxBlank: params.apiSettings.d0RespectClimaxBlank !== false,
      d0MaxPlotSparks: sanitizeD0MaxPlotSparks(params.apiSettings.d0MaxPlotSparks),
      rhythmProfile: sanitizeRhythmProfile(effRhythm.profile),
      narrativeProfile: sanitizeNarrativeProfile(effNarrative.profile),
      brainCooldownTurns: Math.max(
        2,
        Math.min(20, Math.round(params.apiSettings.brainCooldownTurns || 5))
      ),
      brainTriggerMode:
        params.apiSettings.brainTriggerMode === "manual" ||
        params.apiSettings.brainTriggerMode === "paused"
          ? params.apiSettings.brainTriggerMode
          : "auto",
      brainContextTokenBudget: Math.max(
        8_000,
        Math.min(250_000, Math.round(params.apiSettings.brainContextTokenBudget || 100_000))
      ),
      customStripTags: String(params.apiSettings.customStripTags || ""),
    },
    ctx: pickWhitelistedContext(params.hCtx),
    state: whitelistedState,
  };
}

/**
 * Validates an untrusted imported JSON payload against NdeEvalSnapshotV1 whitelist,
 * stripping any unrecognized / sensitive properties and hydrating full runtime objects
 * (`HarvestedContext` + `NdeV5State`) ready for production-faithful Brain simulation.
 */
export function validateAndHydrateEvalSnapshotV1(
  raw: unknown
):
  | {
      ok: true;
      snapshot: NdeEvalSnapshotV1;
      hydratedCtx: HarvestedContext;
      hydratedState: NdeV5State;
    }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "快照必须是 JSON 对象。" };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== EVAL_SNAPSHOT_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `不支持的快照版本：${String(obj.schemaVersion ?? "未知")}（当前仅支持 schemaVersion: 1）。`,
    };
  }
  if (obj.kind !== EVAL_SNAPSHOT_KIND) {
    return {
      ok: false,
      error: `快照类型不匹配（期望 kind="${EVAL_SNAPSHOT_KIND}"）。`,
    };
  }
  if (!obj.ctx || typeof obj.ctx !== "object" || Array.isArray(obj.ctx)) {
    return { ok: false, error: "快照缺少有效的 ctx 上下文字段。" };
  }
  if (!obj.state || typeof obj.state !== "object" || Array.isArray(obj.state)) {
    return { ok: false, error: "快照缺少有效的 state 叙事状态字段。" };
  }

  const rawCtx = obj.ctx as Partial<WhitelistedHarvestedContext>;
  const rawState = obj.state as Partial<WhitelistedSnapshotState>;
  if (!Array.isArray(rawCtx.recentTurns)) {
    return { ok: false, error: "快照 ctx.recentTurns 必须是数组。" };
  }

  const rawId =
    typeof obj.snapshotId === "string" && /^[A-Za-z0-9_-]{3,80}$/.test(obj.snapshotId.trim())
      ? obj.snapshotId.trim()
      : `SNAP_IMP_${Date.now().toString(36)}`;
  const rawTitle =
    typeof obj.title === "string" && obj.title.trim()
      ? obj.title.trim().slice(0, 96)
      : `${String(rawCtx.charName || "RP快照").slice(0, 32)} · F${Math.max(0, Math.round(Number(rawCtx.lastFloor) || 0))}`;

  const baseState = createDefaultState(`eval_snapshot::${rawId}`);
  const mergedMacro: MacroBoard = {
    ...baseState.macro,
    ...(rawState.macro && typeof rawState.macro === "object"
      ? pickWhitelistedMacro({ ...baseState.macro, ...(rawState.macro as Partial<MacroBoard>) })
      : {}),
    latestBrainNotes: "",
  };
  const mergedMicro: MicroLedger = {
    ...baseState.micro,
    ...(rawState.micro && typeof rawState.micro === "object"
      ? pickWhitelistedMicro({ ...baseState.micro, ...(rawState.micro as Partial<MicroLedger>) })
      : {}),
  };

  const hydratedState: NdeV5State = {
    ...baseState,
    enabled: rawState.enabled !== false,
    directives: Array.isArray(rawState.directives) ? clonePlain(rawState.directives) : [],
    narrativeProfileOverride:
      rawState.narrativeProfileOverride !== undefined
        ? rawState.narrativeProfileOverride
          ? sanitizeNarrativeProfile(rawState.narrativeProfileOverride)
          : null
        : undefined,
    rhythmProfileOverride:
      rawState.rhythmProfileOverride !== undefined
        ? rawState.rhythmProfileOverride
          ? sanitizeRhythmProfile(rawState.rhythmProfileOverride)
          : null
        : undefined,
    d0PressureModeOverride:
      rawState.d0PressureModeOverride === "auto" ||
      rawState.d0PressureModeOverride === "subtle" ||
      rawState.d0PressureModeOverride === "guided" ||
      rawState.d0PressureModeOverride === "assertive"
        ? rawState.d0PressureModeOverride
        : rawState.d0PressureModeOverride === null
          ? null
          : undefined,
    macro: mergedMacro,
    micro: mergedMicro,
    ...(rawState.sessionMeta &&
    Array.isArray(rawState.sessionMeta.avoidanceAnchors) &&
    rawState.sessionMeta.avoidanceAnchors.length > 0
      ? {
          sessionMeta: {
            avoidanceAnchors: clonePlain(rawState.sessionMeta.avoidanceAnchors),
          },
        }
      : {}),
    // Guarantee zero leaked logs/checkpoints/vault pools
    checkpoints: [],
    debugLogs: [],
    writersRoom: [],
    d0AuditTrail: [],
  };

  const safeCtx = pickWhitelistedContext({
    chatId: rawId,
    charName: String(rawCtx.charName || "角色"),
    charHash: `snap_${rawId}`,
    userName: String(rawCtx.userName || "玩家"),
    chatBindingKey: hydratedState.chatBindingKey,
    totalFloors: typeof rawCtx.totalFloors === "number" ? rawCtx.totalFloors : 0,
    lastIsUser: Boolean(rawCtx.lastIsUser),
    assistantTurnCount:
      typeof rawCtx.assistantTurnCount === "number" ? rawCtx.assistantTurnCount : 0,
    isBlankOrMinimalCard: Boolean(rawCtx.isBlankOrMinimalCard),
    charCardBio: String(rawCtx.charCardBio || ""),
    activeWorldbookLore: String(rawCtx.activeWorldbookLore || ""),
    activeWorldbookKeys: Array.isArray(rawCtx.activeWorldbookKeys)
      ? rawCtx.activeWorldbookKeys.map((k) => String(k))
      : [],
    worldbookCatalogText: String(rawCtx.worldbookCatalogText || ""),
    worldbookCatalogCount:
      typeof rawCtx.worldbookCatalogCount === "number" ? rawCtx.worldbookCatalogCount : 0,
    rawWorldbookEntries: [],
    controllerActiveTitles: Array.isArray(rawCtx.controllerActiveTitles)
      ? rawCtx.controllerActiveTitles.map((k) => String(k))
      : [],
    controllerRenderSig:
      typeof rawCtx.controllerRenderSig === "string" ? rawCtx.controllerRenderSig : undefined,
    controllerRenderSkeleton:
      typeof rawCtx.controllerRenderSkeleton === "string"
        ? rawCtx.controllerRenderSkeleton
        : undefined,
    mvuSnapshot: String(rawCtx.mvuSnapshot || ""),
    mvuSourceFloor:
      typeof rawCtx.mvuSourceFloor === "number" ? rawCtx.mvuSourceFloor : null,
    recentTurns: rawCtx.recentTurns,
    historicalSummaries: Array.isArray(rawCtx.historicalSummaries)
      ? rawCtx.historicalSummaries
      : [],
    latestAssistantTurn: rawCtx.latestAssistantTurn || null,
    latestUserText: String(rawCtx.latestUserText || ""),
    recentScanText: String(rawCtx.recentScanText || ""),
    lastFloor: typeof rawCtx.lastFloor === "number" ? rawCtx.lastFloor : 0,
    isBypassMode: Boolean(rawCtx.isBypassMode),
    hasExplicitDirectorNote: Boolean(rawCtx.hasExplicitDirectorNote),
    externalMemoryChronicle:
      typeof rawCtx.externalMemoryChronicle === "string"
        ? rawCtx.externalMemoryChronicle
        : undefined,
    externalMemoryLedger:
      typeof rawCtx.externalMemoryLedger === "string" ? rawCtx.externalMemoryLedger : undefined,
    externalMemorySources: Array.isArray(rawCtx.externalMemorySources)
      ? rawCtx.externalMemorySources.map((s) => String(s))
      : undefined,
  });

  const hydratedCtx: HarvestedContext = {
    ...safeCtx,
    chatId: rawId,
    charHash: `snap_${rawId}`,
    chatBindingKey: hydratedState.chatBindingKey,
    rawWorldbookEntries: [],
  };

  const rawEff =
    obj.effectiveOptions && typeof obj.effectiveOptions === "object"
      ? (obj.effectiveOptions as Partial<EvalSnapshotEffectiveOptions>)
      : {};
  const effectiveOptions: EvalSnapshotEffectiveOptions = {
    d0PressureMode:
      rawEff.d0PressureMode === "auto" ||
      rawEff.d0PressureMode === "subtle" ||
      rawEff.d0PressureMode === "guided" ||
      rawEff.d0PressureMode === "assertive"
        ? rawEff.d0PressureMode
        : "auto",
    d0RespectClimaxBlank: rawEff.d0RespectClimaxBlank !== false,
    d0MaxPlotSparks: sanitizeD0MaxPlotSparks(rawEff.d0MaxPlotSparks),
    rhythmProfile: sanitizeRhythmProfile(rawEff.rhythmProfile),
    narrativeProfile: sanitizeNarrativeProfile(rawEff.narrativeProfile),
    brainCooldownTurns: Math.max(
      2,
      Math.min(20, Math.round(Number(rawEff.brainCooldownTurns) || 5))
    ),
    brainTriggerMode:
      rawEff.brainTriggerMode === "manual" || rawEff.brainTriggerMode === "paused"
        ? rawEff.brainTriggerMode
        : "auto",
    brainContextTokenBudget: Math.max(
      8_000,
      Math.min(250_000, Math.round(Number(rawEff.brainContextTokenBudget) || 100_000))
    ),
    customStripTags: typeof rawEff.customStripTags === "string" ? rawEff.customStripTags : "",
  };

  const rawWake =
    obj.wakeupPreview && typeof obj.wakeupPreview === "object"
      ? (obj.wakeupPreview as Partial<EvalSnapshotWakeupPreview>)
      : {};
  const rawWakeOpts =
    rawWake.optionsUsed && typeof rawWake.optionsUsed === "object"
      ? rawWake.optionsUsed
      : {
          isBlankOrMinimalCard: safeCtx.isBlankOrMinimalCard,
          assistantTurnCount: safeCtx.assistantTurnCount,
          controllerChanged: false,
        };

  const recommendedMode: "init" | "tick" =
    obj.recommendedMode === "init" || obj.recommendedMode === "tick"
      ? obj.recommendedMode
      : hydratedState.macro.initialized
        ? "tick"
        : "init";

  const sanitizedSnapshot: NdeEvalSnapshotV1 = {
    schemaVersion: EVAL_SNAPSHOT_SCHEMA_VERSION,
    kind: EVAL_SNAPSHOT_KIND,
    exportedAt:
      typeof obj.exportedAt === "string" && obj.exportedAt.trim()
        ? obj.exportedAt.trim()
        : new Date().toISOString(),
    engineVersion:
      typeof obj.engineVersion === "string" && obj.engineVersion.trim()
        ? obj.engineVersion.trim().slice(0, 32)
        : "5.3.3",
    snapshotId: rawId,
    title: rawTitle,
    nodePurpose: "current_node_replan",
    recommendedMode,
    baseFloor: Math.max(0, Math.round(safeCtx.lastFloor || 0)),
    wakeupPreview: {
      shouldWake: Boolean(rawWake.shouldWake),
      kind:
        rawWake.kind === "brain_init" || rawWake.kind === "brain_tick" || rawWake.kind === "none"
          ? rawWake.kind
          : "none",
      reason: typeof rawWake.reason === "string" ? rawWake.reason : "",
      hasNewWorldbookEntries: Boolean(rawWake.hasNewWorldbookEntries),
      optionsUsed: {
        isBlankOrMinimalCard: Boolean(rawWakeOpts.isBlankOrMinimalCard),
        assistantTurnCount:
          typeof rawWakeOpts.assistantTurnCount === "number"
            ? rawWakeOpts.assistantTurnCount
            : safeCtx.assistantTurnCount,
        controllerChanged: Boolean(rawWakeOpts.controllerChanged),
        ...(typeof rawWakeOpts.controllerChangeReason === "string" &&
        rawWakeOpts.controllerChangeReason
          ? { controllerChangeReason: rawWakeOpts.controllerChangeReason }
          : {}),
        ...(typeof rawWakeOpts.directiveAutoRetryInBackoff === "boolean"
          ? { directiveAutoRetryInBackoff: rawWakeOpts.directiveAutoRetryInBackoff }
          : {}),
      },
    },
    effectiveOptions,
    ctx: safeCtx,
    state: {
      enabled: hydratedState.enabled,
      directives: hydratedState.directives,
      ...(hydratedState.narrativeProfileOverride !== undefined
        ? { narrativeProfileOverride: hydratedState.narrativeProfileOverride }
        : {}),
      ...(hydratedState.rhythmProfileOverride !== undefined
        ? { rhythmProfileOverride: hydratedState.rhythmProfileOverride }
        : {}),
      ...(hydratedState.d0PressureModeOverride !== undefined
        ? { d0PressureModeOverride: hydratedState.d0PressureModeOverride }
        : {}),
      macro: pickWhitelistedMacro(hydratedState.macro),
      micro: pickWhitelistedMicro(hydratedState.micro),
      ...(hydratedState.sessionMeta?.avoidanceAnchors
        ? { sessionMeta: { avoidanceAnchors: hydratedState.sessionMeta.avoidanceAnchors } }
        : {}),
    },
  };

  return {
    ok: true,
    snapshot: sanitizedSnapshot,
    hydratedCtx,
    hydratedState,
  };
}
