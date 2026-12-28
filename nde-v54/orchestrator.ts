import type { RuntimeHost } from "../nde-v5/orchestrator";
import type { Session } from "./atlas";
import { hooks } from "./edition";
import { beginHistoryReview, type CorrectionResolver } from "./history";
import type { Ticket } from "./focus";
import { draftExcerpts, handBackUnopened, type DraftExcerpts } from "./premises";
import { newPlaySinceDraft, plotSupply, sharedPlay } from "./schedule";
import type { Session as LegacyReader } from "../scripts/curator-live/attach";
import { curatorTick } from "./retrieval";
import { describe, forget, onRequest } from "../scripts/curator-live/trace";
import { prepare, attach, type Session as LegacyWorld } from "../scripts/curator-world/runtime";
import {
  compileAdvisoryCompass,
  createScopedBridgePayload,
  getKeepBlankState,
  isDecelerateASuppressedByAssertive,
  selectDefaultFirstTurnSparks,
} from "./firewall";
import {
  computeTextBigramSimilarity,
  resolveWorldbookControllers,
} from "../nde-v5/ejs-controller";
import { harvestExternalMemory } from "../nde-v5/external-memory";
import {
  buildAssistantTimelineSnapshot,
  buildProseFallbackExcerpt,
  buildReadContentPreview,
  computeHarvestBudgets,
  detectChatXmlTags,
  detectExplicitDirectorNote,
  extractGameProse,
  harvestContext,
  hasAssistantTimelineRewritten,
  hashSimple,
  isPureApiErrorPlaceholder,
  normalizeProseForTimelineGuard,
  parseTagList,
  sanitizeMvuVariables,
  stripDormantVaultForWorldbookScan,
  stripNoiseTagsFromUserText,
  stripSillyTavernComments,
  type AssistantTurnTimelineSnapshot,
  type DetectedChatTag,
  type RawChatMessage,
  type WorldbookEntryLike,
} from "./harvester";
import { isHiddenRow } from "../scripts/curator-live/visibility";
import {
  callLlmApi,
  classifyLlmErrorKind,
  estimateTokens,
  fetchAvailableModels,
  LOCAL_API_STORAGE_KEY,
  loadLocalApiSettings,
  mergeApiSettings,
  parseBrainProseOutput,
  safeSetLocalStorageItem,
  saveLocalApiSettings,
  validateAndSanitizeSyncResult,
  validateBrainCommitPayload,
} from "./llm";
import {
  BRAIN_TAIL, buildBrainInitPrompt,
  buildBrainTickPrompt,
  buildSyncPrompt,
  buildWritersRoomPrompt,
  selectCatchupMissedFloors,
} from "./prompts";
import { parseDirectedDraftFromWritersRoom } from "../nde-v5/directed";
import { canReview, collectLateIdeas, reviewLateIdeas, type LateIdeas } from "./late-brain";
import {
  buildEvalSnapshotV1,
  type NdeEvalSnapshotV1,
} from "../nde-v5/snapshot-export";
import {
  abortDirectedState,
  adoptDirectedDraftState,
  applySyncResult,
  buildDiagnosticReportMarkdown,
  buildSlimBackupState,
  checkCircuitBreaker,
  clonePlain,
  computeDirectivesSig,
  createDefaultApiSettings,
  createDefaultState,
  createDefaultUiConfig,
  detectActiveSwipeMismatch,
  editDirectedBeatsState,
  evaluateBrainWakeup,
  formatNarrativeProfileSummary,
  formatRhythmProfileSummary,
  hasUnappliedDirectiveChange,
  incrementShownSparks,
  isCompatibleLegacyBindingKey,
  isDirectiveFreezeBlank, isLiveSceneContinue, isManualBlankReason, isManualPickReason,
  matchesBindingKeyOrLegacy,
  mergeBrainPayload,
  NARRATIVE_FOCUS_LABELS,
  NARRATIVE_TONE_LABELS,
  NDE_DISPLAY_VERSION,
  pauseDirectedState,
  reconcileLoadedChatState,
  recordApiUsage,
  recordRejectedDraft,
  resolveEffectiveD0PressureMode,
  resolveEffectiveNarrativeProfile,
  resolveEffectiveRhythmProfile,
  resumeDirectedState,
  rollbackToFloor,
  sanitizeD0PressureMode,
  sanitizeNarrativeProfile,
  sanitizeRhythmProfile,
  saveFloorCheckpoint,
  selectBestLoadedStateCandidate,
  SLOT_CAPS,
} from "./state";
import { deleteTailSwipe } from "./persistence";
import {
  computeBranchSig,
  recordSessionDelete,
  recordSessionSwipe,
  recordSessionUserTurn,
  recordStrongAvoidance,
} from "./ledger";
import type {
  ApiProfile,
  ApiSettings,
  BrainUpdatePayload,
  ContextTokenSnapshot,
  D0PressureMode,
  DebugRunRecord,
  DetectedWorldbookInfo,
  HarvestedContext,
  NarrativeFocusId,
  NarrativeProfile,
  NarrativeToneId,
  NdeV5State,
  ReadContentPreviewSnapshot,
  RhythmProfile,
  UiConfig,
  WorldbookSourceKind,
} from "./types";

export const PROMPT_D0_ID = "nde_v5_compass_d0";
export const PROMPT_D0_CUES_ID = "nde_v5_compass_d0_cues";
export const BRIDGE_STORAGE_KEY = "NDE_V5_Active_Bridge";
export const UI_CONFIG_STORAGE_KEY = "NDE_V5_UI_CONFIG";
export const METADATA_STATE_KEY = "nde_v5_story_ecology";
export const EXTENSION_SETTINGS_KEY = "nde_v5_ecology";
export const CHAT_SLIM_LOCAL_PREFIX = "NDE_V5_CHAT_SLIM_";
export const LAST_ACTIVE_CHAT_SLIM_KEY = "NDE_V5_LAST_ACTIVE_CHAT_SLIM";

export type { RuntimeHost } from "../nde-v5/orchestrator";

// Auto Rewrite 3.5 queues its work privately until ST finishes saving the
// original. Give that queue a chance to publish its transaction, once per draft.
const REWRITE_GRACE_MS = 2_000;
function mayAutoRewrite(host: RuntimeHost, floor: unknown, type: unknown): boolean {
  if (type !== undefined && type !== "normal" && type !== "regenerate" && type !== "swipe") return false;
  try {
    if (typeof Reflect.get(host.topWindow, Symbol.for("st.auto-rewrite.standalone"))?.disable !== "function") return false;
    const ctx = host.getSTContext();
    const settings = ctx?.extensionSettings;
    if (settings?.rewrite_writer?.auto !== true || ctx?.groupId ||
        settings.disabledExtensions?.includes("third-party/SillyTavern-Auto-Rewrite")) return false;
    const chat = ctx?.chat;
    if (!Array.isArray(chat) || typeof floor !== "number" || floor !== chat.length - 1) return false;
    const row = chat[floor];
    // The plugin's own result is either a native swipe or a reply to a
    // temporary feedback message. Neither needs a second grace period.
    return !!row && !row.is_user && !row.is_system && !row.extra?.auto_rewrite_inplace &&
      !row.extra?.auto_rewrite_revision && !chat[floor - 1]?.extra?.auto_rewrite_temporary;
  } catch {
    return false;
  }
}

// Auto Rewrite records the original swipe before native generation takes
// the host lock. Only yield for the exact draft that still owns both markers.
function hasPendingInPlaceRewrite(chat: unknown): boolean {
  if (!Array.isArray(chat) || !chat.length) return false;
  const index = chat.length - 1;
  const row = chat[index];
  const job = row?.extra?.auto_rewrite_inplace;
  if (job?.id == null || job.index !== index || row.is_user || row.is_system) return false;
  const swipe = row.swipe_id;
  if (!Number.isInteger(swipe) || swipe < 0 || job.swipeId !== swipe ||
      typeof row.mes !== "string" || job.draft?.mes !== row.mes) return false;
  const ref = row.swipe_info?.[swipe]?.extra?.auto_rewrite_inplace;
  return ref?.id === job.id && ref.index === index;
}

export class NdeV5Orchestrator {
  public state: NdeV5State;
  public apiSettings: ApiSettings;
  public uiConfig: UiConfig;
  public lastD0Text = "";
  public lastShownSparkIds: string[] = [];
  private lateIdeas?: LateIdeas;
  public statusBanner = "就绪";
  private _busyKind: "" | "sync" | "brain" | "writers" | "test" = "";
  public get busyKind(): "" | "sync" | "brain" | "writers" | "test" {
    return this._busyKind;
  }
  public set busyKind(val: "" | "sync" | "brain" | "writers" | "test") {
    this._busyKind = val;
    if (!val && this.pendingContinueRefresh) {
      this.schedulePendingContinueFlush();
    }
  }
  public testResultMsg = "";
  public fetchedModels: { brain: string[]; sync: string[] } = { brain: [], sync: [] };

  private host: RuntimeHost;

  // Keep one identity for in-memory read receipts, modal lifetime and
  // edition-specific consent. The reader only accesses the stable V5
  // subset of state and checks host availability at each read.
  public get session(): Session {
    return this as unknown as Session;
  }

  private get reader(): LegacyReader {
    return this.session as LegacyReader;
  }

  public historyReceipt(): string {
    return describe(this.reader);
  }

  private notifyReader(fn: () => void): void {
    try {
      fn();
    } catch {
      // A missing or transitional view must not interrupt settlement.
      console.warn("[NDE] 阅读资料暂不可用");
    }
  }

  private listeners = new Set<() => void>();
  private lastSyncedSignature = "";
  private lastFailedSyncSignature = "";
  private lastFailedSyncSnap: {
    floor: number;
    swipeId: number;
    normLen: number;
    hadTruncatedShell?: boolean;
  } | null = null;
  private lastSyncedProseByFloor = new Map<
    number,
    { swipeId: number; normLen: number; hadTruncatedShell: boolean }
  >();
  private pendingContinueRefresh: {
    chatBindingKey: string;
    msgIdx?: number;
  } | null = null;
  private activeGenerationAuditId = "";
  // A deleted edition's index and entire text may immediately be reused.
  private swipeDeletionEpoch = 0;
  // Native swipe delivered via MESSAGE_RECEIVED or MESSAGE_SWIPE_DELETED. A subsequent
  // save may re-announce that same selection after updating metadata.
  private receivedSwipe?: { key: string; session: string; floor: number; swipe: number; mes: string };
  private generationAttemptSeq = 0;
  private activeGenerationAttempt: {
    seq: number;
    generationId: string;
    chatBindingKey: string;
    genType: string;
    isSameFloorGen: boolean;
    startedChatLength: number;
    startedLastFloor: number;
    startedLastIsUser: boolean;
    startedLatestUserFloor: number;
    startedLatestUserHash: string;
    preAttemptSessionMeta: NdeV5State["sessionMeta"];
    prevLastShownSparkIds: string[];
    compiledUserTurnKey: string;
    reconciledWithNewUserMessage: boolean;
  } | null = null;
  private lastRecordedUserTurnSig = "";
  private activeBrainFloor: number | null = null;
  public lastContextSnapshot: ContextTokenSnapshot | null = null;
  public measuringContext = false;
  private pendingContextRemeasure = false;
  public scanningWorldbooks = false;
  private static readonly HOST_BUSY_WAIT_BANNER =
    "⏳ 检测到酒馆后台生成运行中（如 MVU 额外变量），等待完成后自动续跑…";
  private swipeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private awaitingRewriteEnd?: { until: number };
  private messageUpdatedTimer: ReturnType<typeof setTimeout> | null = null;
  private worldbookCacheKey = "";
  private worldbookCacheEntries: WorldbookEntryLike[] = [];
  private worldbookStatsByName = new Map<
    string,
    { entryCount: number; enabledCount: number; estTokens: number }
  >();
  private cachedTagScanSig = "";
  private cachedTagScanAt = 0;
  private cachedDetectedTags: DetectedChatTag[] = [];
  private disposed = false;
  private writersRoomEpoch = 0;
  private requestEpoch = 0;
  private latestMeter = { brain: 0, sync: 0 };
  private directiveAutoReplanFailures = new Map<
    string,
    {
      count: number;
      lastAttemptFloor: number;
      lastAttemptTurnsSinceBrain: number;
      lastAttemptAt: number;
    }
  >();

  private getDirectiveReplanBackoffState(
    currentFloor: number,
    directiveRetryKey?: string
  ): {
    inBackoff: boolean;
    count: number;
    backoffTurns: number;
    turnsRemaining: number;
    elapsedTurns: number;
    lastAttemptFloor: number;
  } {
    const key =
      directiveRetryKey ||
      `${this.state.chatBindingKey}::${computeDirectivesSig(this.state.directives)}`;
    const rec = this.directiveAutoReplanFailures.get(key);
    if (!rec || rec.count < 2) {
      return {
        inBackoff: false,
        count: rec?.count || 0,
        backoffTurns: 0,
        turnsRemaining: 0,
        elapsedTurns: 0,
        lastAttemptFloor: rec?.lastAttemptFloor ?? -1,
      };
    }
    const backoffTurns = Math.min(12, 3 * Math.pow(2, rec.count - 2));
    const floorAdvance = Math.max(0, currentFloor - rec.lastAttemptFloor);
    const turnsByFloor = Math.floor(floorAdvance / 2);
    const turnsByCounter = Math.max(
      0,
      (this.state.micro.turnsSinceBrain || 0) - rec.lastAttemptTurnsSinceBrain
    );
    const elapsedTurns = Math.max(turnsByFloor, turnsByCounter);
    const turnsRemaining = Math.max(0, backoffTurns - elapsedTurns);
    return {
      inBackoff: elapsedTurns < backoffTurns,
      count: rec.count,
      backoffTurns,
      turnsRemaining,
      elapsedTurns,
      lastAttemptFloor: rec.lastAttemptFloor,
    };
  }
  private boundEvents: Array<{ event: string; fn: (...args: any[]) => void }> = [];
  private lastPreviewContextCache: {
    chatBindingKey: string;
    worldbookEntries: Array<{ title: string; source: string; chars: number; preview: string }>;
    worldbookTotalCount: number;
    externalMemorySummary: string;
    externalMemoryChars: number;
  } | null = null;
  private activeControllers = new Map<"brain" | "sync" | "writers" | "test", AbortController>();

  private refreshBusyKind(): void {
    if (this.activeControllers.has("brain") || this.activeBrainFloor !== null) {
      this.busyKind = "brain";
    } else if (this.activeControllers.has("sync")) {
      this.busyKind = "sync";
    } else if (this.activeControllers.has("writers")) {
      this.busyKind = "writers";
    } else if (this.activeControllers.has("test")) {
      this.busyKind = "test";
    } else {
      this.busyKind = "";
      this.schedulePendingContinueFlush();
    }
  }

  private schedulePendingContinueFlush(): void {
    if (this.disposed || this.busyKind || !this.pendingContinueRefresh) return;
    if (this.messageUpdatedTimer) return;
    const pending = this.pendingContinueRefresh;
    this.pendingContinueRefresh = null;
    const flushDelay = Math.min(120, Math.max(20, this.host.messageUpdatedDebounceMs ?? 900));
    this.messageUpdatedTimer = setTimeout(() => {
      this.messageUpdatedTimer = null;
      if (this.disposed) return;
      this.ensureActiveChatSynced();
      if (this.state.chatBindingKey !== pending.chatBindingKey) return;
      this.evaluateContinueRefresh(pending.msgIdx);
    }, flushDelay);
  }

  private createTaskController(slot: "brain" | "sync" | "writers" | "test"): AbortController {
    const prev = this.activeControllers.get(slot);
    if (prev) {
      try {
        prev.abort();
      } catch {
        // ignore
      }
    }
    const ctrl = new AbortController();
    this.activeControllers.set(slot, ctrl);
    this.refreshBusyKind();
    return ctrl;
  }

  private releaseTaskController(
    slot: "brain" | "sync" | "writers" | "test",
    ctrl: AbortController
  ): void {
    if (this.activeControllers.get(slot) === ctrl) {
      this.activeControllers.delete(slot);
    }
    this.refreshBusyKind();
  }

  private clearPendingPostReceiveTimer(clearWaitBanner = false): boolean {
    this.awaitingRewriteEnd = undefined;
    let clearedBanner = false;
    if (this.swipeDebounceTimer) {
      clearTimeout(this.swipeDebounceTimer);
      this.swipeDebounceTimer = null;
    }
    if (clearWaitBanner && this.statusBanner === NdeV5Orchestrator.HOST_BUSY_WAIT_BANNER) {
      this.statusBanner = "";
      clearedBanner = true;
    }
    return clearedBanner;
  }

  public abortTasks(
    slots: Array<"brain" | "sync" | "writers" | "test"> = ["brain", "sync", "writers", "test"],
    banner?: string
  ): boolean {
    let abortedAny = false;
    let clearedWaitBanner = false;
    if ((slots.includes("brain") || slots.includes("sync")) && this.swipeDebounceTimer) {
      clearedWaitBanner = this.clearPendingPostReceiveTimer(!banner);
      abortedAny = true;
    }
    if (slots.includes("sync")) {
      if (this.messageUpdatedTimer) {
        clearTimeout(this.messageUpdatedTimer);
        this.messageUpdatedTimer = null;
      }
      this.pendingContinueRefresh = null;
    }
    for (const slot of slots) {
      const ctrl = this.activeControllers.get(slot);
      if (ctrl) {
        this.activeControllers.delete(slot);
        try {
          ctrl.abort();
        } catch {
          // ignore
        }
        if (slot === "brain") this.activeBrainFloor = null;
        if (slot === "sync") {
          this.lastSyncedSignature = "";
          this.lastFailedSyncSignature = "";
          this.lastFailedSyncSnap = null;
        }
        abortedAny = true;
      } else if (slot === "brain" && this.activeBrainFloor !== null) {
        this.activeBrainFloor = null;
        abortedAny = true;
      }
    }
    this.refreshBusyKind();
    if (abortedAny && banner) {
      this.statusBanner = banner;
      this.emit();
    } else if (clearedWaitBanner) {
      this.emit();
    }
    return abortedAny;
  }

  public abortActiveTask(): boolean {
    const hadTask = this.abortTasks(["brain", "sync", "writers", "test"], "⏹ 已手动中止当前运行");
    if (!hadTask && this.busyKind) {
      this.busyKind = "";
      this.statusBanner = "⏹ 已手动中止当前运行";
      this.emit();
      return true;
    }
    return hadTask;
  }

  constructor(host: RuntimeHost) {
    this.host = host;
    this.apiSettings = this.loadApiSettings();
    this.uiConfig = this.loadUiConfig();
    this.state = createDefaultState("");
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  public emit(): void {
    if (this.disposed) return;
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // ignore listener errors
      }
    }
  }

  private getStorage(): Storage | null {
    try {
      return this.host.topWindow?.localStorage || null;
    } catch {
      return null;
    }
  }

  private getExtensionBucket(create = false): Record<string, any> | null {
    try {
      const ctx = this.host.getSTContext();
      const topW = this.host.topWindow as Record<string, any> | undefined;
      const extSettings =
        (ctx && ctx.extensionSettings && typeof ctx.extensionSettings === "object"
          ? ctx.extensionSettings
          : null) ||
        (topW && topW.extension_settings && typeof topW.extension_settings === "object"
          ? topW.extension_settings
          : null);
      if (!extSettings) {
        return null;
      }
      if (!extSettings[EXTENSION_SETTINGS_KEY]) {
        if (!create) return null;
        extSettings[EXTENSION_SETTINGS_KEY] = {};
      }
      const bucket = extSettings[EXTENSION_SETTINGS_KEY];
      if (bucket && typeof bucket === "object") {
        return bucket;
      }
      return null;
    } catch {
      return null;
    }
  }

  private saveServerSettingsDebounced(): boolean {
    try {
      const ctx = this.host.getSTContext();
      const topW = this.host.topWindow as Record<string, any> | undefined;
      if (typeof ctx?.saveSettingsDebounced === "function") {
        ctx.saveSettingsDebounced();
        return true;
      }
      if (typeof topW?.saveSettingsDebounced === "function") {
        topW.saveSettingsDebounced();
        return true;
      }
      if (typeof ctx?.saveSettings === "function") {
        ctx.saveSettings();
        return true;
      }
      if (typeof topW?.saveSettings === "function") {
        topW.saveSettings();
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  }

  private hasConfiguredApiCreds(cfg: ApiSettings | null | undefined): boolean {
    if (!cfg) return false;
    return Boolean(
      cfg.brain?.apiKey?.trim() ||
        cfg.brain?.baseUrl?.trim() ||
        cfg.brain?.provider === "st_fallback" ||
        cfg.sync?.apiKey?.trim() ||
        cfg.sync?.baseUrl?.trim()
    );
  }

  private loadApiSettings(): ApiSettings {
    const def = createDefaultApiSettings();
    const storage = this.getStorage();
    const bucket = this.getExtensionBucket(false);
    const serverRaw = bucket?.apiSettings;
    const fromServer = serverRaw ? mergeApiSettings(serverRaw, def) : null;

    let hasLocal = false;
    try {
      hasLocal = Boolean(storage?.getItem(LOCAL_API_STORAGE_KEY));
    } catch {
      hasLocal = false;
    }

    if (hasLocal) {
      const fromLocal = loadLocalApiSettings(storage, def);
      if (fromServer) {
        const serverTs = typeof fromServer.updatedAt === "number" ? fromServer.updatedAt : 0;
        const localTs = typeof fromLocal.updatedAt === "number" ? fromLocal.updatedAt : 0;
        const serverHasCreds = this.hasConfiguredApiCreds(fromServer);
        const localHasCreds = this.hasConfiguredApiCreds(fromLocal);
        // Server wins if strictly newer OR if local has no real credentials while server does!
        if (serverTs > localTs || (!localHasCreds && serverHasCreds)) {
          saveLocalApiSettings(storage, fromServer);
          return fromServer;
        }
        // Local is strictly newer -> push local up to server bucket
        if (localTs > serverTs || (localHasCreds && !serverHasCreds)) {
          const writeBucket = this.getExtensionBucket(true);
          if (writeBucket) {
            writeBucket.apiSettings = JSON.parse(JSON.stringify(fromLocal));
            this.saveServerSettingsDebounced();
          }
        }
        return fromLocal;
      }
      // One-time backfill into SillyTavern data/settings.json if server bucket doesn't have apiSettings yet
      const writeBucket = this.getExtensionBucket(true);
      if (writeBucket) {
        writeBucket.apiSettings = JSON.parse(JSON.stringify(fromLocal));
        this.saveServerSettingsDebounced();
      }
      return fromLocal;
    }

    if (fromServer) {
      // Restored cleanly from SillyTavern data/settings.json (e.g., new browser / cleared WebView cache)
      saveLocalApiSettings(storage, fromServer);
      return fromServer;
    }

    return def;
  }

  /**
   * Re-checks SillyTavern's server-side extensionSettings (handles startup race before APP_READY
   * and pulls newer cross-device API settings saved from another device/browser).
   */
  public syncApiSettingsFromServer(): boolean {
    if (this.disposed) return false;
    const bucket = this.getExtensionBucket(false);
    const serverRaw = bucket?.apiSettings;
    if (!serverRaw || typeof serverRaw !== "object") {
      // If we already have local credentials configured and server bucket became ready later, backfill it!
      if (this.hasConfiguredApiCreds(this.apiSettings)) {
        const writeBucket = this.getExtensionBucket(true);
        if (writeBucket && !writeBucket.apiSettings) {
          writeBucket.apiSettings = JSON.parse(JSON.stringify(this.apiSettings));
          this.saveServerSettingsDebounced();
        }
      }
      return false;
    }
    const def = createDefaultApiSettings();
    const fromServer = mergeApiSettings(serverRaw, def);
    const serverTs = typeof fromServer.updatedAt === "number" ? fromServer.updatedAt : 0;
    const localTs = typeof this.apiSettings.updatedAt === "number" ? this.apiSettings.updatedAt : 0;
    const serverHasCreds = this.hasConfiguredApiCreds(fromServer);
    const localHasCreds = this.hasConfiguredApiCreds(this.apiSettings);
    if (serverTs > localTs || (!localHasCreds && serverHasCreds)) {
      this.apiSettings = fromServer;
      saveLocalApiSettings(this.getStorage(), fromServer);
      this.emit();
      return true;
    }
    return false;
  }

  private loadUiConfig(): UiConfig {
    const def = createDefaultUiConfig();
    const storage = this.getStorage();
    const bucket = this.getExtensionBucket(false);
    const rawServerUi =
      bucket?.uiConfig && typeof bucket.uiConfig === "object" ? bucket.uiConfig : null;
    const serverUi: Partial<UiConfig> | null = rawServerUi ? {} : null;
    if (serverUi && rawServerUi) {
      for (const k of ["theme", "dockMode", "edgeSide", "d0ViewMode", "sparkInlineEdit"] as const) {
        if (rawServerUi[k] !== undefined) {
          (serverUi as Record<string, unknown>)[k] = rawServerUi[k];
        }
      }
    }
    let localUi: Partial<UiConfig> | null = null;
    if (storage) {
      try {
        const raw = storage.getItem(UI_CONFIG_STORAGE_KEY);
        if (raw) localUi = JSON.parse(raw);
      } catch {
        localUi = null;
      }
    }
    return { ...def, ...(serverUi || {}), ...(localUi || {}) };
  }

  public saveUiConfig(patch: Partial<UiConfig>): void {
    if (this.disposed) return;
    const prevUi = this.uiConfig || createDefaultUiConfig();
    this.uiConfig = { ...prevUi, ...patch };
    const storage = this.getStorage();
    if (storage) {
      // Preview-only pages must not strand a four-tab installation on an unknown tab.
      const portable = this.uiConfig.activeTab === "atlas" ? { ...this.uiConfig, activeTab: "play" } : this.uiConfig;
      safeSetLocalStorageItem(storage, UI_CONFIG_STORAGE_KEY, JSON.stringify(portable), true);
    }
    const syncedChanged = (
      ["theme", "dockMode", "edgeSide", "d0ViewMode", "sparkInlineEdit"] as const
    ).some((k) => prevUi[k] !== this.uiConfig[k]);
    if (syncedChanged) {
      const bucket = this.getExtensionBucket(true);
      if (bucket) {
        bucket.uiConfig = {
          theme: this.uiConfig.theme,
          dockMode: this.uiConfig.dockMode,
          edgeSide: this.uiConfig.edgeSide,
          d0ViewMode: this.uiConfig.d0ViewMode,
          sparkInlineEdit: Boolean(this.uiConfig.sparkInlineEdit),
        };
        this.saveServerSettingsDebounced();
      }
    }
    this.emit();
  }

  public updateApiSettings(
    next: ApiSettings,
    opts: { silent?: boolean; forceSync?: boolean } = {}
  ): { syncedServer: boolean; changed: boolean } {
    if (this.disposed) return { syncedServer: false, changed: false };
    const prevComparable = JSON.stringify({ ...this.apiSettings, updatedAt: 0 });
    const nextComparable = JSON.stringify({ ...next, updatedAt: 0 });
    const changed = prevComparable !== nextComparable;
    if (!changed && !opts.forceSync) {
      return { syncedServer: false, changed: false };
    }
    const injectChanged =
      this.apiSettings.injectDepth !== next.injectDepth ||
      this.apiSettings.injectRole !== next.injectRole ||
      (this.apiSettings.d0PressureMode || "auto") !== (next.d0PressureMode || "auto") ||
      (this.apiSettings.d0MaxPlotSparks || 1) !== (next.d0MaxPlotSparks || 1) ||
      JSON.stringify(this.apiSettings.rhythmProfile || null) !==
        JSON.stringify(next.rhythmProfile || null) ||
      (this.apiSettings.d0RespectClimaxBlank !== false) !== (next.d0RespectClimaxBlank !== false) ||
      (this.apiSettings.d0WorldbookScan !== false) !== (next.d0WorldbookScan !== false);
    const stamped: ApiSettings = {
      ...next,
      updatedAt: Date.now(),
    };
    this.apiSettings = stamped;
    saveLocalApiSettings(this.getStorage(), stamped);
    let syncedServer = false;
    const bucket = this.getExtensionBucket(true);
    if (bucket) {
      bucket.apiSettings = JSON.parse(JSON.stringify(stamped));
      syncedServer = this.saveServerSettingsDebounced();
    }
    if (injectChanged) {
      this.syncBridgeToTavern(false);
    }
    if (!opts.silent) {
      this.emit();
    }
    return { syncedServer, changed };
  }

  private resolveLiveChatIdentity(): {
    chatId: string;
    charName: string;
    charAvatar: string;
    groupId: string;
    bindingKey: string;
    legacyBindingKey: string;
    lastFloor: number;
    isReliable: boolean;
  } {
    const ctx = this.host.getSTContext();
    const fromGetter =
      typeof ctx?.getCurrentChatId === "function" ? String(ctx.getCurrentChatId() || "").trim() : "";
    const fromProp = String(ctx?.chatId || "").trim();
    const rawChatId = fromGetter || fromProp;
    const chatId = rawChatId || "default_chat";
    const charName = String(ctx?.name2 || "UnknownChar").trim() || "UnknownChar";

    // Group chat anchor: groupId never changes when speakers rotate (unlike ctx.name2)
    const rawGroupId = ctx?.groupId;
    const groupId =
      rawGroupId != null && String(rawGroupId).trim() && String(rawGroupId).trim() !== "null"
        ? String(rawGroupId).trim()
        : "";

    // Solo card anchor: characters[characterId].avatar is the stable card filename
    // (immune to display-name renames AND prevents cross-character collisions when two cards share chat name "1"/"主线")
    let charAvatar = "";
    if (!groupId && Array.isArray(ctx?.characters)) {
      const rawCharId = ctx.characterId;
      const charIdx =
        typeof rawCharId === "number"
          ? rawCharId
          : typeof rawCharId === "string" && /^\d+$/.test(rawCharId.trim())
            ? Number(rawCharId.trim())
            : -1;
      const activeChar = charIdx >= 0 ? ctx.characters[charIdx] : null;
      if (activeChar && typeof activeChar.avatar === "string" && activeChar.avatar.trim()) {
        charAvatar = activeChar.avatar.trim();
      }
    }

    const legacyBindingKey = `${chatId}::${this.hashMini(charName)}`;
    const bindingKey = groupId
      ? `group:${groupId}::${chatId}`
      : `${chatId}::${this.hashMini(charAvatar || charName)}`;
    const lastFloor = Array.isArray(ctx?.chat) ? ctx.chat.length - 1 : -1;
    const isReliable = Boolean(rawChatId && rawChatId !== "default_chat");
    return {
      chatId,
      charName,
      charAvatar,
      groupId,
      bindingKey,
      legacyBindingKey,
      lastFloor,
      isReliable,
    };
  }

  /**
   * Self-healing live session check: detects chat/branch switches or floor truncations
   * even if TauriTavern / SillyTavern skipped or delayed a CHAT_CHANGED event.
   */
  public ensureActiveChatSynced(options?: { skipSwipeReconcile?: boolean }): boolean {
    if (this.disposed) return false;
    const identity = this.resolveLiveChatIdentity();
    const isTransientNoAvatarSameChat = Boolean(
      !identity.groupId &&
        !identity.charAvatar &&
        this.state.chatBindingKey &&
        !this.state.chatBindingKey.startsWith("group:") &&
        this.state.chatBindingKey.startsWith(`${identity.chatId}::`)
    );
    if (
      identity.isReliable &&
      identity.bindingKey !== this.state.chatBindingKey &&
      !isTransientNoAvatarSameChat
    ) {
      this.worldbookCacheKey = "";
      this.worldbookCacheEntries = [];
      this.loadStateFromChat();
      return true;
    }
    if (identity.lastFloor >= 0) {
      const ahead =
        this.state.macro.initializedAtFloor > identity.lastFloor ||
        this.state.macro.lastBrainFloor > identity.lastFloor ||
        this.state.micro.lastSyncedFloor > identity.lastFloor ||
        this.state.debugLogs.some((lg) => typeof lg.floor === "number" && lg.floor > identity.lastFloor);
      if (ahead) {
        this.loadStateFromChat();
        return true;
      }
      const liveChat = options?.skipSwipeReconcile ? null : this.host.getSTContext()?.chat;
      if (Array.isArray(liveChat) && liveChat.length > 0) {
        const scanFrom = Math.min(identity.lastFloor, liveChat.length - 1);
        for (let i = scanFrom; i >= 0; i--) {
          const m = liveChat[i] as RawChatMessage | undefined;
          if (m && !m.is_user && !isHiddenRow(m)) {
            const liveSwipeId = typeof m.swipe_id === "number" ? m.swipe_id : 0;
            const sw = detectActiveSwipeMismatch(this.state, identity.lastFloor, liveSwipeId, i);
            if (sw.mismatch && sw.reason === "different_swipe") {
              const rbMaxFloor = !sw.hasMatchFloorCheckpoint ? sw.matchFloor - 1 : sw.matchFloor;
              const rb = rollbackToFloor(this.state, rbMaxFloor, liveSwipeId, sw.matchFloor);
              if (rb.rolledBack) {
                this.notifyReader(() => hooks.invalidate?.(this.session, "history_mutated"));
                this.state = rb.state;
                this.lastSyncedSignature = "";
                this.lastFailedSyncSignature = "";
                this.lastSyncedProseByFloor.delete(sw.matchFloor);
                if (identity.isReliable) {
                  this.persistState();
                }
                this.syncBridgeToTavern(false);
                this.emit();
                return true;
              }
            }
            break;
          }
        }
      }
    }
    return false;
  }

  private collectBoundWorldbookQueue(): Array<{ name: string; source: WorldbookSourceKind }> {
    const seenBooks = new Set<string>();
    const queue: Array<{ name: string; source: WorldbookSourceKind }> = [];
    const enqueue = (bookName: unknown, source: WorldbookSourceKind) => {
      const clean = String(bookName || "").trim();
      if (!clean || seenBooks.has(clean)) return;
      seenBooks.add(clean);
      queue.push({ name: clean, source });
    };

    if (this.host.getCharWorldbookNames) {
      try {
        const names = this.host.getCharWorldbookNames();
        if (names?.primary) enqueue(names.primary, "char");
        if (Array.isArray(names?.additional)) {
          for (const b of names.additional.slice(0, 10)) enqueue(b, "extra");
        }
      } catch {
        // ignore
      }
    }

    let chatBook = "";
    if (this.host.getChatWorldbookName) {
      try {
        chatBook = String(this.host.getChatWorldbookName() || "").trim();
      } catch {
        // ignore
      }
    }
    if (!chatBook) {
      try {
        const stCtx = this.host.getSTContext?.();
        chatBook = String(stCtx?.chatMetadata?.world_info || "").trim();
      } catch {
        // ignore
      }
    }
    if (chatBook) enqueue(chatBook, "chat");

    if (this.host.getGlobalWorldbookNames) {
      try {
        const globals = this.host.getGlobalWorldbookNames();
        if (Array.isArray(globals)) {
          for (const g of globals.slice(0, 6)) enqueue(g, "global");
        }
      } catch {
        // ignore
      }
    }

    return queue;
  }

  private computeWorldbookStats(entries: WorldbookEntryLike[]): {
    entryCount: number;
    enabledCount: number;
    estTokens: number;
  } {
    let entryCount = 0;
    let enabledCount = 0;
    let estTokens = 0;
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      entryCount += 1;
      if (entry.enabled === false || entry.disable === true) continue;
      enabledCount += 1;
      const title = String(entry.name || entry.comment || "");
      const body = String(entry.content || "");
      if (title || body) {
        estTokens += estimateTokens(title ? `${title}\n${body}` : body);
      }
    }
    return { entryCount, enabledCount, estTokens };
  }

  private getIgnoredWorldbookSet(): Set<string> {
    const raw = Array.isArray(this.apiSettings.ignoredWorldbooks)
      ? this.apiSettings.ignoredWorldbooks
      : [];
    return new Set(raw.map((s) => String(s || "").trim()).filter(Boolean));
  }

  private static readonly HOST_WORLDBOOK_TIMEOUT_MS = 4_000;

  private withHostTimeout<T>(work: Promise<T> | T, timeoutMs: number): Promise<T> {
    if (!work || typeof (work as PromiseLike<T>).then !== "function") {
      return Promise.resolve(work);
    }
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error("NDE_HOST_TIMEOUT"));
      }, timeoutMs);
      if (typeof (timer as { unref?: () => void }).unref === "function") {
        (timer as { unref: () => void }).unref();
      }
      Promise.resolve(work).then(
        (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  private yieldMacrotask(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  public async loadWorldbookEntries(force = false, signal?: AbortSignal): Promise<WorldbookEntryLike[]> {
    const identity = this.resolveLiveChatIdentity();
    const queue = this.collectBoundWorldbookQueue();
    const ignoredSet = this.getIgnoredWorldbookSet();

    const booksSig = queue.map((q) => `${q.source}:${q.name}`).join("|");
    const ignoredSig = Array.from(ignoredSet).sort().join("|");
    const cacheKey = `${identity.bindingKey}::${booksSig}::ign=${ignoredSig}`;
    if (!force && this.worldbookCacheKey === cacheKey) {
      return this.worldbookCacheEntries;
    }
    const collected: WorldbookEntryLike[] = [];
    try {
      if (this.host.getWorldbook) {
        for (const item of queue) {
          if (signal?.aborted) return [];
          if (ignoredSet.has(item.name)) continue;
          try {
            const entries = await this.withHostTimeout(
              this.host.getWorldbook(item.name),
              NdeV5Orchestrator.HOST_WORLDBOOK_TIMEOUT_MS
            );
            if (Array.isArray(entries)) {
              this.worldbookStatsByName.set(item.name, this.computeWorldbookStats(entries));
              for (const entry of entries) {
                if (entry && typeof entry === "object") {
                  collected.push({ ...entry, __ndeBookSource: item.source });
                }
              }
            }
          } catch {
            // ignore single worldbook error or timeout
          }
        }
      }
    } catch {
      // ignore worldbook fetch errors
    }
    if (signal?.aborted) return [];
    this.worldbookCacheKey = cacheKey;
    this.worldbookCacheEntries = collected;
    return collected;
  }

  public getDetectedWorldbooks(): DetectedWorldbookInfo[] {
    const queue = this.collectBoundWorldbookQueue();
    return queue.map((item) => {
      const stats = this.worldbookStatsByName.get(item.name);
      return {
        name: item.name,
        source: item.source,
        entryCount: stats?.entryCount ?? 0,
        enabledCount: stats?.enabledCount ?? 0,
        estTokens: stats?.estTokens ?? 0,
        measured: Boolean(stats),
      };
    });
  }

  public async rescanDetectedWorldbooks(): Promise<DetectedWorldbookInfo[]> {
    if (this.scanningWorldbooks) return this.getDetectedWorldbooks();
    this.scanningWorldbooks = true;
    this.emit();
    try {
      const queue = this.collectBoundWorldbookQueue();
      const ignoredSet = this.getIgnoredWorldbookSet();
      const collected: WorldbookEntryLike[] = [];
      if (this.host.getWorldbook) {
        for (const item of queue) {
          try {
            const entries = await this.withHostTimeout(
              this.host.getWorldbook(item.name),
              NdeV5Orchestrator.HOST_WORLDBOOK_TIMEOUT_MS
            );
            if (Array.isArray(entries)) {
              this.worldbookStatsByName.set(item.name, this.computeWorldbookStats(entries));
              if (!ignoredSet.has(item.name)) {
                for (const entry of entries) {
                  if (entry && typeof entry === "object") {
                    collected.push({ ...entry, __ndeBookSource: item.source });
                  }
                }
              }
            }
          } catch {
            // ignore single worldbook error or timeout
          }
        }
      }
      const identity = this.resolveLiveChatIdentity();
      const booksSig = queue.map((q) => `${q.source}:${q.name}`).join("|");
      const ignoredSig = Array.from(ignoredSet).sort().join("|");
      this.worldbookCacheKey = `${identity.bindingKey}::${booksSig}::ign=${ignoredSig}`;
      this.worldbookCacheEntries = collected;
      return this.getDetectedWorldbooks();
    } finally {
      this.scanningWorldbooks = false;
      this.emit();
    }
  }

  public toggleIgnoredWorldbook(bookName: string): boolean {
    const clean = String(bookName || "").trim();
    if (!clean) return false;
    const current = Array.isArray(this.apiSettings.ignoredWorldbooks)
      ? this.apiSettings.ignoredWorldbooks.map((s) => String(s || "").trim()).filter(Boolean)
      : [];
    const idx = current.indexOf(clean);
    let ignored = false;
    const next = [...current];
    if (idx >= 0) {
      next.splice(idx, 1);
    } else {
      next.push(clean);
      ignored = true;
    }
    this.worldbookCacheKey = "";
    this.worldbookCacheEntries = [];
    this.updateApiSettings({
      ...this.apiSettings,
      ignoredWorldbooks: next,
    });
    if (this.lastContextSnapshot) {
      void this.measureContextBudget();
    }
    return ignored;
  }

  private readAssistantProse(raw: string): string {
    return extractGameProse(raw, {
      proseTags: parseTagList(this.apiSettings.customProseTags),
      stripTags: parseTagList(this.apiSettings.customStripTags),
    });
  }

  private replyInputs(chat: RawChatMessage[], floor: number, strip: string[]) {
    const floors: number[] = [], inputs: string[] = [];
    for (let i = floor - 1; i >= 0; i--) {
      const message = chat[i];
      if (!message || isHiddenRow(message)) break;
      if (!message.is_user) break;
      floors.push(i);
      inputs.push(stripNoiseTagsFromUserText(String(message.mes || ""), strip));
    }
    return { floors: floors.reverse(), inputs: inputs.reverse() };
  }

  // Only Sync can establish how far a page was actually read. Ordinary
  // saves (including later edits) must never label new prose as settled.
  // Check the full visible prefix, not the short excerpt or the branch key.
  private pageReceipt(floor: number, swipeId: number, size?: number) {
    const chat = this.host.getSTContext()?.chat as RawChatMessage[] | undefined;
    const row = chat?.[floor];
    if (!chat || !row || row.is_user || isHiddenRow(row) || (row.swipe_id ?? 0) !== swipeId) return;
    const clean = this.readAssistantProse(String(row.mes || ""));
    if (!clean || /^\[本轮正文未产出/.test(clean)) return;
    // The host may insert markup or an image between two Chinese words.
    // The timeline normalizer replaces those with spaces.
    const prose = normalizeProseForTimelineGuard(clean).replace(/\s/g, "");
    size ??= prose.length;
    if (!Number.isSafeInteger(size) || size < 1 || size > prose.length) return;
    const { floors, inputs } = this.replyInputs(chat, floor, parseTagList(this.apiSettings.customStripTags));
    return { floor, size, digest: hashSimple(JSON.stringify([floors, inputs, prose.slice(0, size)])) };
  }

  // Freeze the inputs at harvest time, before returning to the async caller.
  // A pair folded out of the prefix is harmless only to a Sync that did not
  // use it. Edits, swipe switches and actual request evidence still invalidate.
  private readonly observations = new WeakMap<HarvestedContext, ReturnType<NdeV5Orchestrator["observe"]>>();

  private observe(ctx: HarvestedContext, chat: RawChatMessage[]) {
    const last = ctx.latestAssistantTurn;
    const page = last && this.pageReceipt(last.floor, last.swipeId);
    const strip = parseTagList(this.apiSettings.customStripTags);
    const sync = Array.isArray(ctx.replyInputFloors);
    const strict = new Set(ctx.replyInputFloors);
    const baseline = this.state.micro.lastSyncedFloor;
    const quotedReplies:number[]=[];
    const assistants = ctx.recentTurns.filter(t => t.role === "assistant");
    const previous = assistants.at(-2)?.floor;
    const first = Math.min(ctx.recentTurns[0]?.floor ?? ctx.lastFloor,
      ctx.replyInputFloors?.[0] ?? ctx.lastFloor);
    const rows = new Map<number, ReturnType<typeof capture>>();
    const capture = (row: RawChatMessage | undefined, wasVisible = false) => {
      if (!row) return null;
      const user = !!row.is_user;
      const hidden = isHiddenRow(row);
      // Ignore previously hidden content. Only validate a row we actually saw.
      const text = hidden && !wasVisible ? "" : user ? stripNoiseTagsFromUserText(String(row.mes ?? ""), strip)
        : normalizeProseForTimelineGuard(this.readAssistantProse(String(row.mes ?? ""))).replace(/\s/g, "");
      return {user, hidden, text, swipe:row.swipe_id ?? 0};
    };
    for (let i = first; i <= ctx.lastFloor; i++) rows.set(i, capture(chat[i]));
    const boundary = ctx.precedingReplyFloor;
    const boundaryRole = (r?:RawChatMessage) => r && !r.is_user && !!r.mes && !isHiddenRow({...r,is_system:false});
    const mayFold = sync && previous !== undefined && rows.get(first)?.user;
    const inspect = () => {
      const live = this.host.getSTContext()?.chat as RawChatMessage[] | undefined;
      if (!live) return "聊天不可用";
      // Only complete old pairs at the moving leading edge may disappear.
      // The previous reply, catch-up, current and any pending input stay strict.
      let edge = first;
      if (mayFold && !rows.get(first)?.hidden && live[first]?.is_system) {
        // Only inspect visibility flags outside the request window.
        // The greeting may remain visible. An interior gap stays strict.
        let end = 1;
        while (end < live.length && live[end]?.is_system &&
            !isHiddenRow({ ...live[end], is_system: false })) end++;
        while (edge + 1 < end && edge + 1 < previous! && edge + 1 <= baseline) {
          const a = rows.get(edge), b = rows.get(edge + 1);
          if (strict.has(edge) || strict.has(edge+1) || !a?.user || !b || b.user || a.hidden || b.hidden) break;
          edge += 2;
        }
      }
      for (const [i, before] of rows) {
        const now = capture(live[i], !!before && !before.hidden);
        if (!before || !now) {
          if (now !== before) return "F"+i+" 楼层增删";
          continue;
        }
        if (now.user !== before.user) return "F"+i+" 发言身份变化";
        if (now.swipe !== before.swipe) return "F"+i+" 选本变化";
        if (now.hidden !== before.hidden && i >= edge) return "F"+i+" 可见性变化";
        if (now.text !== before.text &&
          !(page && i === page.floor && now.text.startsWith(before.text))) {
          return "F"+i+(before.user ? " 玩家原话变化" : " 正文变化");
        }
      }
      if (page && page.digest !== this.pageReceipt(page.floor, last!.swipeId, page.size)?.digest)
        return "F"+page.floor+" 输入归属或正文变化";
      return "";
    };
    const coverage = (missed:number[]=[]) => {
      const list=(ns:number[])=>ns.length ? ns.slice(-10).map(n=>"F"+n).join("、")+(ns.length>10?" 等"+ns.length+"楼":"") : "无";
      const recent=ctx.recentTurns;
      const range=recent.length ? "F"+recent[0].floor+"–F"+recent.at(-1)!.floor+" 共"+recent.length+"楼" : "无";
      const base="近文 "+range+" · 角色回复计数 "+ctx.assistantTurnCount+" · 早期摘要 "+ctx.historicalSummaries.length;
      if (!sync) return base;
      const gaps:number[]=[];
      const covered=selectCatchupMissedFloors(assistants,missed,last?.floor).coveredFloors;
      if(baseline>=0 && last) {
        for(let n=baseline+1;n<last.floor;n++) {
          if(!chat[n] || (!chat[n].is_user && !covered.includes(n)) ||
              (chat[n].is_user && isHiddenRow(chat[n]))) gaps.push(n);
        }
      }
      return base+" · 本轮原话 "+list(ctx.latestUserText?.trim()?ctx.replyInputFloors??[]:[])+
        " · 附原话补核 "+list(quotedReplies)+" · 补核缺原话 "+list(covered.filter(n=>!quotedReplies.includes(n)))+
        " · 未覆盖或隐藏 "+list(gaps);
    };
    return {page, inspect, strict, quotedReplies, coverage};
  }

  private watchTurn(ctx: HarvestedContext) {
    return this.observations.get(ctx) ?? this.observe(ctx, this.host.getSTContext()?.chat || []);
  }

  /**
   * Synchronous O(1) live chat timeline probe (zero worldbook fetch, zero EJS evaluation,
   * zero full-chat or XML-tag scans). Used by latency-critical SillyTavern event hooks
   * (`GENERATION_STARTED`, `MESSAGE_RECEIVED`, `MESSAGE_SWIPED`, `MESSAGE_DELETED`) and
   * post-flight timeline guards so clicking Send / Swipe / Delete never freezes the page.
   */
  private probeLiveChatTimeline(
    options: {
      extractLatestAssistantProse?: boolean;
      countAssistantTurns?: boolean;
      checkExplicitDirectorNote?: boolean;
      checkApiErrorPlaceholder?: boolean;
    } = {}
  ): {
    chatLength: number;
    lastFloor: number;
    lastIsUser: boolean;
    isBypassMode: boolean;
    hasCharCardBio: boolean;
    hasExplicitDirectorNote: boolean;
    latestUserFloor: number;
    latestUserText: string;
    assistantTurnCount: number;
    latestAssistant: {
      floor: number;
      swipeId: number;
      proseExcerpt: string;
      cleanProseLength: number;
      isApiErrorPlaceholder?: boolean;
    } | null;
  } {
    const ctx = this.host.getSTContext() || {};
    const chat: RawChatMessage[] = Array.isArray(ctx.chat) ? ctx.chat : [];
    const chatLength = chat.length;
    const lastFloor = chatLength - 1;
    const lastIsUser = lastFloor >= 0 ? Boolean(chat[lastFloor]?.is_user) : false;
    const oracleMeta = ctx.chatMetadata?.catgod_oracle;
    const isBypassMode = Boolean(oracleMeta?.chatMode || oracleMeta?.offStageMode);

    const charIdx = ctx.characterId;
    const charObj =
      Array.isArray(ctx.characters) && charIdx !== undefined ? ctx.characters[charIdx] : null;
    const hasCharCardBio = Boolean(
      stripSillyTavernComments(String(charObj?.description || "")) ||
        stripSillyTavernComments(String(charObj?.personality || "")) ||
        stripSillyTavernComments(String(charObj?.scenario || ""))
    );

    let latestAssistant: {
      floor: number;
      swipeId: number;
      proseExcerpt: string;
      cleanProseLength: number;
      isApiErrorPlaceholder?: boolean;
    } | null = null;
    for (let i = lastFloor; i >= 0; i--) {
      const m = chat[i];
      if (!m || isHiddenRow(m) || m.is_user) continue;
      const rawMes = String(m.mes || "");
      let proseExcerpt = "";
      let cleanProseLength = 0;
      let isApiErrorPlaceholder = false;
      if (options.extractLatestAssistantProse || options.checkApiErrorPlaceholder) {
        const budgets = computeHarvestBudgets(this.apiSettings.brainContextTokenBudget || 100_000);
        const prose = this.readAssistantProse(rawMes);
        if (options.checkApiErrorPlaceholder) {
          isApiErrorPlaceholder = isPureApiErrorPlaceholder(rawMes, prose);
        }
        if (options.extractLatestAssistantProse) {
          cleanProseLength = normalizeProseForTimelineGuard(prose).length;
          proseExcerpt = buildProseFallbackExcerpt(prose, budgets.assistantProseChars);
        }
      }
      latestAssistant = {
        floor: i,
        swipeId: typeof m.swipe_id === "number" ? m.swipe_id : 0,
        proseExcerpt,
        cleanProseLength,
        ...(options.checkApiErrorPlaceholder ? { isApiErrorPlaceholder } : {}),
      };
      break;
    }

    let hasExplicitDirectorNote = false;
    let latestUserFloor = -1;
    let latestUserText = "";
    if (options.checkExplicitDirectorNote) {
      const stripTags = parseTagList(this.apiSettings.customStripTags);
      for (let i = lastFloor; i >= 0; i--) {
        if (chat[i]?.is_user && !isHiddenRow(chat[i])) {
          latestUserFloor = i;
          latestUserText = stripNoiseTagsFromUserText(String(chat[i].mes || ""), stripTags);
          hasExplicitDirectorNote = detectExplicitDirectorNote(latestUserText);
          break;
        }
      }
    }

    let assistantTurnCount = 0;
    if (options.countAssistantTurns) {
      for (let i = 1; i < chat.length; i++) {
        const m = chat[i];
        if (m && !isHiddenRow(m) && !m.is_user && String(m.mes || "").trim()) {
          assistantTurnCount += 1;
        }
      }
    }

    return {
      chatLength,
      lastFloor,
      lastIsUser,
      isBypassMode,
      hasCharCardBio,
      hasExplicitDirectorNote,
      latestUserFloor,
      latestUserText,
      assistantTurnCount,
      latestAssistant,
    };
  }

  public async harvestCurrentContext(
    forceWb = false,
    includeExternalMemory = false,
    extraPromptScanText = "",
    harvestOptions?: {
      skipTagDetection?: boolean;
      scopeUserToReply?: boolean;
      observeBrain?: boolean;
      signal?: AbortSignal;
      onStage?: (stage: string) => void;
    }
  ): Promise<HarvestedContext> {
    const ctx = this.host.getSTContext() || {};
    const identity = this.resolveLiveChatIdentity();
    const chat: RawChatMessage[] = Array.isArray(ctx.chat) ? ctx.chat : [];
    const charIdx = ctx.characterId;
    const charObj =
      Array.isArray(ctx.characters) && charIdx !== undefined ? ctx.characters[charIdx] : null;
    harvestOptions?.onStage?.("读取世界书");
    const wbEntries = await this.loadWorldbookEntries(forceWb, harvestOptions?.signal);
    harvestOptions?.signal?.throwIfAborted?.();
    harvestOptions?.onStage?.("读取聊天变量");

    const oracleMeta = ctx.chatMetadata?.catgod_oracle;
    const isChatMode = Boolean(oracleMeta?.chatMode);
    const isOffStageMode = Boolean(oracleMeta?.offStageMode);

    // Prioritize real MVU stat_data from latest message variables before chatMetadata.variables
    // (skip empty {} placeholders / style-only objects and track exact source floor for freshness).
    let msgVars: Record<string, unknown> | null = null;
    let mvuSourceFloor: number | null = null;
    for (let i = chat.length - 1; i >= 0; i--) {
      const m = chat[i] as (RawChatMessage & { variables?: unknown }) | undefined;
      if (m && !isHiddenRow(m) && m.variables) {
        let candidate: unknown = null;
        if (Array.isArray(m.variables)) {
          const sid = typeof m.swipe_id === "number" ? m.swipe_id : m.variables.length - 1;
          candidate = m.variables[sid] ?? m.variables[m.variables.length - 1];
        } else if (typeof m.variables === "object") {
          candidate = m.variables;
        }
        const cleaned = sanitizeMvuVariables(candidate);
        if (cleaned) {
          msgVars = cleaned;
          mvuSourceFloor = i;
          break;
        }
      }
    }

    const mvuVariables =
      msgVars ||
      sanitizeMvuVariables(ctx.variables?.local) ||
      sanitizeMvuVariables(ctx.chatMetadata?.variables) ||
      null;

    const contextBudget = this.apiSettings.brainContextTokenBudget || 100_000;
    const budgets = computeHarvestBudgets(contextBudget);
    const recentStartFloor = Math.max(0, chat.length - budgets.recentTurnLimit);
    const extMemoryEnabled =
      includeExternalMemory && this.apiSettings.externalMemoryBridge !== false;

    const enabledDirectivesText = (this.state.directives || [])
      .filter((d) => d.enabled && d.text.trim())
      .map((d) => d.text.trim())
      .join("\n");
    const lastRejected = this.state.macro.rejectedDrafts?.[this.state.macro.rejectedDrafts.length - 1];
    const activeRejectReason =
      lastRejected &&
      (this.state.macro.pendingRejectedReplan || lastRejected.floor >= Math.max(0, chat.length - 2))
        ? String(lastRejected.reason || "").trim()
        : "";
    const extraWorldbookScanText = [
      enabledDirectivesText,
      activeRejectReason,
      String(extraPromptScanText || "").trim(),
    ]
      .filter(Boolean)
      .join("\n");

    const backstageVaultScanText = includeExternalMemory
      ? [
          stripDormantVaultForWorldbookScan(this.state.macro.backstageVault),
          this.state.macro.sparks.find((s) => s.sourceType === "trace" && s.status === "available")
            ?.sourceId || "",
        ]
          .filter(Boolean)
          .join("\n")
      : "";

    const ejsPreScanText = [
      ...chat.slice(recentStartFloor).filter(m => !isHiddenRow(m)).map((m) => String(m?.mes || "")),
      charObj?.description || "",
      charObj?.scenario || "",
      extraWorldbookScanText,
      backstageVaultScanText,
    ]
      .filter(Boolean)
      .join("\n")
      .slice(-64_000);

    harvestOptions?.onStage?.("解析动态世界书");
    const resolvedWb = await resolveWorldbookControllers(
      wbEntries,
      mvuVariables,
      this.host.ejsTemplate,
      { activeScanText: ejsPreScanText }
    );

    harvestOptions?.signal?.throwIfAborted?.();
    harvestOptions?.onStage?.("整理聊天正文");
    let extMem = {
      sources: [] as string[],
      chronicleText: "",
      ledgerText: "",
      replacesEarlySummaries: false,
    };
    if (extMemoryEnabled) {
      const quickRecentScan = [
        ...chat.slice(recentStartFloor).filter(m => !isHiddenRow(m)).map((m) => String(m?.mes || "")),
        extraWorldbookScanText,
      ]
        .filter(Boolean)
        .join("\n")
        .slice(-24_000);
      extMem = await harvestExternalMemory({
        topWindow: this.host.topWindow,
        stContext: ctx,
        beforeFloor: recentStartFloor,
        recentScanText: quickRecentScan,
        maxChronicleChars: Math.min(
          budgets.historicalSummariesChars,
          Math.max(2_400, Math.round(budgets.totalChars * 0.16))
        ),
        maxLedgerChars: Math.max(1_600, Math.min(12_000, Math.round(budgets.totalChars * 0.08))),
        enabled: true,
      });
    }

    const customStripTags = parseTagList(this.apiSettings.customStripTags);
    const harvested: HarvestedContext = harvestContext({
      chatId: identity.chatId,
      charName: String(ctx.name2 || charObj?.name || "UnknownChar"),
      userName: String(ctx.name1 || "Player"),
      chatBindingKey: identity.bindingKey,
      charDescription: charObj?.description || "",
      charPersonality: charObj?.personality || "",
      charScenario: charObj?.scenario || "",
      chat,
      worldbookEntries: resolvedWb.entries,
      controllerActiveTitles: resolvedWb.activeTitles,
      controllerRenderSig: resolvedWb.renderSig,
      controllerRenderSkeleton: resolvedWb.renderSkeleton,
      externalMemorySources: extMem.sources,
      externalMemoryChronicle: extMem.chronicleText,
      externalMemoryLedger: extMem.ledgerText,
      externalMemoryReplacesSummaries: extMem.replacesEarlySummaries,
      externalMemoryBeforeFloor: extMem.chronicleText ? recentStartFloor : undefined,
      mvuVariables,
      mvuSourceFloor,
      isChatMode,
      isOffStageMode,
      contextTokenBudget: contextBudget,
      customProseTags: parseTagList(this.apiSettings.customProseTags),
      customStripTags,
      extraWorldbookScanText,
      backstageVaultChars: includeExternalMemory
        ? String(this.state.macro.backstageVault || "").length
        : 0,
      backstageVaultText: includeExternalMemory
        ? [
            stripDormantVaultForWorldbookScan(this.state.macro.backstageVault),
            this.state.macro.sparks.find((s) => s.sourceType === "trace" && s.status === "available")
              ?.sourceId || "",
          ]
            .filter(Boolean)
            .join("\n")
        : "",
      skipTagDetection: Boolean(harvestOptions?.skipTagDetection),
    });
    // Sync settles one assistant floor. A pending user message belongs to a
    // later reply, and consecutive assistant floors need not have a new input.
    // Use the same live chat as the harvest, not a budgeted recent-turn window.
    if (harvestOptions?.scopeUserToReply && harvested.latestAssistantTurn) {
      const { inputs, floors } = this.replyInputs(chat, harvested.latestAssistantTurn.floor, customStripTags);
      harvested.replyInputFloors = floors;
      harvested.latestUserText = inputs.join("\n").trim();
      harvested.hasExplicitDirectorNote = detectExplicitDirectorNote(harvested.latestUserText);
    }
    if (
      includeExternalMemory &&
      harvested.tokenSnapshot &&
      identity.bindingKey === this.resolveLiveChatIdentity().bindingKey
    ) {
      this.lastContextSnapshot = harvested.tokenSnapshot;
      const wbPreviewLines: Array<{ title: string; source: string; chars: number; preview: string }> = [];
      const activeLoreBlocks = String(harvested.activeWorldbookLore || "")
        .split(/\n{2,}(?=\[|【)/)
        .map((s) => s.trim())
        .filter(Boolean);
      const keys = harvested.activeWorldbookKeys || [];
      for (let idx = 0; idx < activeLoreBlocks.length && wbPreviewLines.length < 18; idx++) {
        const blk = activeLoreBlocks[idx];
        const firstLine = blk.split("\n")[0]?.trim() || keys[idx] || `条目 #${idx + 1}`;
        const title = firstLine.replace(/^[\[#【\s]+|[\]】\s]+$/g, "").slice(0, 48) || `条目 #${idx + 1}`;
        const body = blk.length > firstLine.length ? blk.slice(firstLine.length).trim() : blk;
        wbPreviewLines.push({
          title,
          source: keys[idx] ? "已激活世界书" : "世界书正文",
          chars: blk.length,
          preview: body.slice(0, 320),
        });
      }
      const extParts = [
        harvested.externalMemorySources?.length
          ? `已接入来源：${harvested.externalMemorySources.join("、")}`
          : "",
        harvested.externalMemoryChronicle
          ? `【早段编年摘要】\n${harvested.externalMemoryChronicle.slice(0, 1200)}`
          : "",
        harvested.externalMemoryLedger
          ? `【外部记忆账本】\n${harvested.externalMemoryLedger.slice(0, 1200)}`
          : "",
      ].filter(Boolean);
      this.lastPreviewContextCache = {
        chatBindingKey: identity.bindingKey,
        worldbookEntries: wbPreviewLines,
        worldbookTotalCount: harvested.tokenSnapshot.worldbookActiveCount || wbPreviewLines.length,
        externalMemorySummary: extParts.join("\n\n"),
        externalMemoryChars:
          (harvested.externalMemoryChronicle?.length || 0) +
          (harvested.externalMemoryLedger?.length || 0),
      };
    }
    if (harvestOptions?.observeBrain || harvestOptions?.scopeUserToReply) {
      const previous=(harvested.recentTurns[0]?.floor ?? 0)-1;
      const row=chat[previous];
      if (row && !row.is_user && row.mes && !isHiddenRow({...row,is_system:false})) {
        harvested.precedingReplyFloor=previous;
      }
      this.observations.set(harvested, this.observe(harvested, chat));
    }
    return harvested;
  }

  /**
   * Builds an on-demand preview of what NDE reads from recent messages, plus cached worldbook &
   * external-memory excerpts. Zero LLM calls, zero persistence, and NEVER runs live EJS/worldbook scans.
   */
  public getReadContentPreview(): ReadContentPreviewSnapshot {
    const ctx = this.host.getSTContext();
    const chat = Array.isArray(ctx?.chat) ? (ctx.chat as RawChatMessage[]) : [];
    const budget = this.apiSettings.brainContextTokenBudget || 100_000;
    const recentTurns = buildReadContentPreview(chat, {
      customProseTags: parseTagList(this.apiSettings.customProseTags),
      customStripTags: parseTagList(this.apiSettings.customStripTags),
      contextTokenBudget: budget,
      maxTurns: 12,
    });
    const curKey = this.state.chatBindingKey;
    const cached =
      this.lastPreviewContextCache && this.lastPreviewContextCache.chatBindingKey === curKey
        ? this.lastPreviewContextCache
        : null;
    return {
      generatedAt: Date.now(),
      budgetTokens: budget,
      recentTurns,
      worldbookEntries: cached ? cached.worldbookEntries : [],
      worldbookTotalCount: cached
        ? cached.worldbookTotalCount
        : this.lastContextSnapshot?.chatBindingKey === curKey
          ? this.lastContextSnapshot.worldbookActiveCount || 0
          : 0,
      externalMemorySummary: cached ? cached.externalMemorySummary : "",
      externalMemoryChars: cached ? cached.externalMemoryChars : 0,
    };
  }

  public async measureContextBudget(): Promise<ContextTokenSnapshot | null> {
    if (this.measuringContext) {
      this.pendingContextRemeasure = true;
      return this.lastContextSnapshot;
    }
    this.ensureActiveChatSynced();
    this.measuringContext = true;
    this.emit();
    try {
      do {
        this.pendingContextRemeasure = false;
        const startBindingKey = this.resolveLiveChatIdentity().bindingKey;
        const harvested = await this.harvestCurrentContext(true, true);
        if (this.resolveLiveChatIdentity().bindingKey === startBindingKey) {
          this.lastContextSnapshot = harvested.tokenSnapshot || null;
        } else {
          this.ensureActiveChatSynced();
        }
      } while (this.pendingContextRemeasure && !this.disposed);
      return this.lastContextSnapshot;
    } catch {
      return this.lastContextSnapshot;
    } finally {
      this.measuringContext = false;
      this.pendingContextRemeasure = false;
      this.emit();
    }
  }

  /**
   * Read-only cache accessor for hot UI paths (main panel render / GENERATION_STARTED).
   * NEVER scans chat messages synchronously; only returns already-cached tag discovery results
   * for the active chat binding.
   */
  public getCachedDetectedChatTags(): DetectedChatTag[] {
    const curKey = this.state.chatBindingKey;
    const hasScanCache =
      Boolean(this.cachedTagScanSig) && this.cachedTagScanSig.startsWith(`${curKey}::`);
    const snap =
      this.lastContextSnapshot &&
      this.lastContextSnapshot.chatBindingKey === curKey &&
      Array.isArray(this.lastContextSnapshot.detectedTags)
        ? this.lastContextSnapshot
        : null;
    if (snap && (!hasScanCache || (snap.measuredAt || 0) >= this.cachedTagScanAt)) {
      return snap.detectedTags || [];
    }
    if (hasScanCache) {
      return this.cachedDetectedTags;
    }
    return [];
  }

  public getDetectedChatTags(forceRescan = false): DetectedChatTag[] {
    const ctx = this.host.getSTContext();
    const chat = Array.isArray(ctx?.chat) ? (ctx.chat as RawChatMessage[]) : [];
    if (chat.length === 0) {
      return this.lastContextSnapshot?.detectedTags || [];
    }
    const lastIdx = chat.length - 1;
    const lastLen = String(chat[lastIdx]?.mes || "").length;
    const proseRaw = String(this.apiSettings.customProseTags || "").trim();
    const sig = `${this.resolveLiveChatIdentity().bindingKey}::${chat.length}::${lastLen}::${proseRaw}`;
    if (!forceRescan && sig === this.cachedTagScanSig) {
      return this.cachedDetectedTags;
    }
    const budget = this.apiSettings.brainContextTokenBudget || 100_000;
    const budgets = computeHarvestBudgets(budget);
    const detected = detectChatXmlTags(chat, {
      customProseTags: parseTagList(proseRaw),
      maxMessages: Math.max(16, budgets.recentTurnLimit),
    });
    this.cachedTagScanSig = sig;
    this.cachedTagScanAt = Date.now();
    this.cachedDetectedTags = detected;
    return detected;
  }

  public toggleCustomStripTag(tag: string): boolean {
    const cleanTag = String(tag || "").replace(/^[<\/]+|[>\/]+$/g, "").trim();
    if (!cleanTag || !/^[a-zA-Z_][\w-]{0,31}$/.test(cleanTag)) return false;
    const currentList = parseTagList(this.apiSettings.customStripTags);
    const lowerTarget = cleanTag.toLowerCase();
    const existingIdx = currentList.findIndex((t) => t.toLowerCase() === lowerTarget);
    let added = false;
    if (existingIdx >= 0) {
      currentList.splice(existingIdx, 1);
    } else {
      currentList.push(cleanTag);
      added = true;
    }
    this.updateApiSettings({
      ...this.apiSettings,
      customStripTags: currentList.join(", "),
    });
    if (this.lastContextSnapshot) {
      void this.measureContextBudget();
    }
    return added;
  }

  public stripAllDetectedChatTags(): number {
    const detected = this.getDetectedChatTags(true).filter((d) => !d.isBuiltinStripped);
    if (detected.length === 0) return 0;
    const currentList = parseTagList(this.apiSettings.customStripTags);
    const lowerSet = new Set(currentList.map((t) => t.toLowerCase()));
    let addedCount = 0;
    for (const d of detected) {
      const lower = d.tag.toLowerCase();
      if (!lowerSet.has(lower)) {
        lowerSet.add(lower);
        currentList.push(d.tag);
        addedCount += 1;
      }
    }
    if (addedCount > 0) {
      this.updateApiSettings({
        ...this.apiSettings,
        customStripTags: currentList.join(", "),
      });
      if (this.lastContextSnapshot) {
        void this.measureContextBudget();
      }
    }
    return addedCount;
  }

  public loadStateFromChat(): void {
    if (this.disposed) return;
    this.requestEpoch++;
    this.lateIdeas = undefined;
    const ctx = this.host.getSTContext();
    const identity = this.resolveLiveChatIdentity();
    const legacyKeys =
      identity.legacyBindingKey && identity.legacyBindingKey !== identity.bindingKey
        ? [identity.legacyBindingKey]
        : [];
    const metaCand = ctx?.chatMetadata?.[METADATA_STATE_KEY];
    const bucket = this.getExtensionBucket(false);
    let extCand: Partial<NdeV5State> | null = null;
    if (identity.isReliable && bucket?.chats && typeof bucket.chats === "object") {
      const extPool: Partial<NdeV5State>[] = [];
      if (bucket.chats[identity.bindingKey]) extPool.push(bucket.chats[identity.bindingKey]);
      for (const lk of legacyKeys) {
        if (bucket.chats[lk]) extPool.push(bucket.chats[lk]);
      }
      if (identity.groupId) {
        for (const [k, val] of Object.entries(bucket.chats)) {
          if (val && isCompatibleLegacyBindingKey(k, identity.bindingKey, legacyKeys)) {
            extPool.push(val as Partial<NdeV5State>);
          }
        }
      }
      if (extPool.length > 0) {
        extPool.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
        extCand = extPool[0];
      }
    }
    let localCand: Partial<NdeV5State> | null = null;
    const foundLegacyLocalKeys: string[] = [];
    if (identity.isReliable) {
      const storage = this.getStorage();
      if (storage) {
        const localCandidates: Partial<NdeV5State>[] = [];
        try {
          const rawActive = storage.getItem(LAST_ACTIVE_CHAT_SLIM_KEY);
          if (rawActive) {
            const parsedActive = JSON.parse(rawActive) as Partial<NdeV5State> | null;
            if (
              parsedActive &&
              parsedActive.chatBindingKey &&
              matchesBindingKeyOrLegacy(parsedActive.chatBindingKey, identity.bindingKey, legacyKeys)
            ) {
              localCandidates.push(parsedActive);
            }
          }
        } catch {
          // ignore
        }
        for (const keyToCheck of [identity.bindingKey, ...legacyKeys]) {
          try {
            const rawLegacy = storage.getItem(CHAT_SLIM_LOCAL_PREFIX + keyToCheck);
            if (rawLegacy) {
              foundLegacyLocalKeys.push(keyToCheck);
              const parsed = JSON.parse(rawLegacy) as Partial<NdeV5State> | null;
              if (parsed) localCandidates.push(parsed);
            }
          } catch {
            // ignore
          }
        }
        if (localCandidates.length > 0) {
          localCandidates.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
          localCand = localCandidates[0];
        }
      }
    }

    const liveChat = Array.isArray(ctx?.chat) ? (ctx.chat as RawChatMessage[]) : [];
    let latestAsstSwipeId: number | undefined;
    let latestAsstFloor: number | undefined;
    if (identity.lastFloor >= 0 && liveChat.length > 0) {
      const scanFrom = Math.min(identity.lastFloor, liveChat.length - 1);
      for (let i = scanFrom; i >= 0; i--) {
        const m = liveChat[i];
        if (m && !m.is_user && !isHiddenRow(m)) {
          latestAsstFloor = i;
          latestAsstSwipeId = typeof m.swipe_id === "number" ? m.swipe_id : 0;
          break;
        }
      }
    }
    // The browser mirror may win the save race, or belong to a newer
    // copy of this same chat. A conflicting page cannot recover this reply.
    const checkPage = (candidate: Partial<NdeV5State> | null) => {
      const micro = candidate?.micro;
      const page = micro?.settledPage;
      if (!page || micro?.lastSyncedFloor !== page.floor || micro.activeSwipeFloor !== page.floor) return;
      const row = liveChat[page.floor];
      if (!row || micro.activeSwipeId !== (row.swipe_id ?? 0)) return;
      const seen = this.pageReceipt(page.floor, micro.activeSwipeId, page.size);
      return !!seen && page.digest === seen.digest;
    };
    if (checkPage(localCand) === false) localCand = null;
    if (checkPage(extCand) === false) extCand = null;
    const chosenRaw = selectBestLoadedStateCandidate({
      metaCand,
      extCand,
      localCand,
      bindingKey: identity.bindingKey,
      legacyBindingKeys: legacyKeys,
    });
    const checkpointsFromOlderMeta = Boolean(
      chosenRaw &&
        metaCand &&
        typeof metaCand === "object" &&
        matchesBindingKeyOrLegacy(metaCand.chatBindingKey, identity.bindingKey, legacyKeys) &&
        Array.isArray(metaCand.checkpoints) &&
        metaCand.checkpoints.length > 0 &&
        Number(chosenRaw.updatedAt || 0) > Number(metaCand.updatedAt || 0)
    );
    const reconciled = reconcileLoadedChatState(
      chosenRaw,
      identity.bindingKey,
      identity.lastFloor,
      latestAsstSwipeId,
      latestAsstFloor,
      legacyKeys,
      {
        preserveSameChatPrefixWhenNoAvatar: !identity.groupId && !identity.charAvatar,
        checkpointsFromOlderMeta,
        verifiedSettlement: checkpointsFromOlderMeta && checkPage(chosenRaw),
      }
    );
    this.invalidateActiveGeneration("chat_switch");
    this.state = reconciled.state;
    this.notifyReader(() => hooks.load?.(this.session, (floor, swipe) => this.pageReceipt(floor, swipe)));
    if (
      this.lastContextSnapshot &&
      this.lastContextSnapshot.chatBindingKey !== this.state.chatBindingKey
    ) {
      this.lastContextSnapshot = null;
    }

    // Backfill into chatMetadata + localStorage if branch reconciled, legacy key migrated, missing from chatMetadata, or backup won
    const metaMissingOrStale =
      !metaCand ||
      Number(this.state.updatedAt || 0) > Number(metaCand?.updatedAt || 0);
    if ((reconciled.needsPersist || (this.state.macro.initialized && metaMissingOrStale)) && identity.isReliable) {
      this.persistState();
    } else if (
      foundLegacyLocalKeys.length > 0 &&
      identity.isReliable &&
      metaCand &&
      Number(metaCand.updatedAt || 0) >= Number(localCand?.updatedAt || 0)
    ) {
      for (const k of foundLegacyLocalKeys) {
        try {
          this.getStorage()?.removeItem(CHAT_SLIM_LOCAL_PREFIX + k);
        } catch {
          // ignore
        }
      }
    }

    this.lastSyncedSignature = "";
    this.lastFailedSyncSignature = "";
    this.lastFailedSyncSnap = null;
    this.pendingContinueRefresh = null;
    this.activeGenerationAuditId = "";
    this.lastSyncedProseByFloor.clear();
    // On reload a MESSAGE_UPDATED can be a metadata-only refresh. Start
    // observing the selected, already settled floor where we found it.
    // Only retain its length and shell flag in memory. A fact's wording
    // cannot tell us if the assistant actually continued its answer.
    if (identity.isReliable && this.state.macro.initialized && latestAsstFloor !== undefined &&
        latestAsstSwipeId !== undefined && this.state.micro.lastSyncedFloor === latestAsstFloor) {
      const row = liveChat[latestAsstFloor];
      if (!isHiddenRow(row) && typeof row.mes === "string") {
        const prose = this.readAssistantProse(row.mes);
        const shell = /^\[本轮正文未产出/.test(prose);
        this.lastSyncedProseByFloor.set(latestAsstFloor, {
          swipeId: latestAsstSwipeId,
          normLen: shell ? 0 : normalizeProseForTimelineGuard(prose).length,
          hadTruncatedShell: shell,
        });
      }
    }
    const tideZh: Record<string, string> = {
      seeding: "蓄水铺垫",
      rising: "涨潮发酵",
      peak: "洪峰质变",
      aftermath: "退潮余波",
    };
    this.statusBanner = reconciled.notice
      ? reconciled.notice
      : this.state.macro.initialized
        ? `第${this.state.macro.arcWave.volumeNumber}卷 · ${tideZh[this.state.macro.arcWave.tidalPhase] || this.state.macro.arcWave.tidalPhase}`
        : "待首轮正文后自动开卷（或手动解码）";
    this.syncBridgeToTavern(false);
    this.emit();
  }

  public persistState(): void {
    if (this.disposed) return;
    const ctx = this.host.getSTContext();
    this.state.updatedAt = Date.now();
    const metaClone = JSON.parse(JSON.stringify(this.state)) as NdeV5State;
    const slimMirror = buildSlimBackupState(metaClone);
    const bindingKey = String(metaClone.chatBindingKey || "").trim();
    const isRealChat = Boolean(bindingKey && !bindingKey.startsWith("default_chat::"));

    // 1) Primary full persistence -> data/<user>/chats/<char>/*.jsonl (chatMetadata)
    if (ctx && ctx.chatMetadata && typeof ctx.chatMetadata === "object") {
      ctx.chatMetadata[METADATA_STATE_KEY] = metaClone;
      try {
        if (typeof ctx.saveMetadataDebounced === "function") {
          ctx.saveMetadataDebounced();
        } else if (typeof ctx.saveMetadata === "function") {
          ctx.saveMetadata();
        }
      } catch {
        // ignore
      }
    }

    // 2) Single-slot browser localStorage slim cache (evicts legacy per-chat keys including pre-migration name2 key)
    if (isRealChat) {
      const storage = this.getStorage();
      if (storage) {
        safeSetLocalStorageItem(storage, LAST_ACTIVE_CHAT_SLIM_KEY, JSON.stringify(slimMirror), false);
        const liveIdentity = this.resolveLiveChatIdentity();
        const legacyEvictKeys = Array.from(
          new Set([bindingKey, liveIdentity.legacyBindingKey].filter((k) => k && !k.startsWith("default_chat::")))
        );
        for (const k of legacyEvictKeys) {
          try {
            storage.removeItem(CHAT_SLIM_LOCAL_PREFIX + k);
          } catch {
            // ignore
          }
        }
      }
    }
  }

  private hashMini(s: string): string {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  public syncBridgeToTavern(
    hasExplicitDirectorNote: boolean,
    opts?: {
      fromGenerationStarted?: boolean;
      generationId?: string;
      replaceAuditId?: string;
      currentLastFloor?: number;
      targetFloor?: number;
      genType?: string;
      latestUserInput?: string;
      observedAssistantFloor?: number;
    }
  ): void {
    if (this.disposed) return;
    const effectivePressureMode = this.getEffectiveD0PressureMode().mode;
    const effectiveRhythm = this.getEffectiveRhythmProfile().profile;
    const compiled = compileAdvisoryCompass(this.state, {
      hasExplicitDirectorNote,
      d0PressureMode: effectivePressureMode,
      d0RespectClimaxBlank: this.apiSettings.d0RespectClimaxBlank,
      d0MaxPlotSparks: this.apiSettings.d0MaxPlotSparks,
      rhythmProfile: effectiveRhythm,
      latestUserInput: opts?.latestUserInput,
      observedAssistantFloor: opts?.observedAssistantFloor,
      narrativeProfile: this.getEffectiveNarrativeProfile().profile,
    });
    const { d0Text, d0HeaderText, d0CuesText, selectedSparkIds } = compiled;
    this.lastD0Text = d0Text;
    this.lastShownSparkIds = selectedSparkIds;

    const enableScopedScan =
      this.apiSettings.d0WorldbookScan !== false &&
      Boolean(d0HeaderText) &&
      Boolean(d0CuesText);

    if (opts?.fromGenerationStarted) {
      const generationId =
        (opts.replaceAuditId || opts.generationId || "").trim() ||
        `gen_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const genType = (opts.genType || "normal").trim() || "normal";
      const targetFloor =
        typeof opts.targetFloor === "number" && opts.targetFloor >= 0
          ? opts.targetFloor
          : typeof opts.currentLastFloor === "number" && opts.currentLastFloor >= 0
            ? opts.currentLastFloor + 1
            : 0;
      if (!Array.isArray(this.state.d0AuditTrail)) {
        this.state.d0AuditTrail = [];
      }
      const rawUserInputExcerpt = String(opts.latestUserInput || "").trim();
      const userInputExcerpt =
        rawUserInputExcerpt.length > 280
          ? `${rawUserInputExcerpt.slice(0, 280)}…`
          : rawUserInputExcerpt;
      const rawD0Text = String(d0Text || "").trim();
      const d0TextExcerpt =
        rawD0Text.length > 2200
          ? `${rawD0Text.slice(0, 2200)}\n…[审计截断，共 ${rawD0Text.length} 字]`
          : rawD0Text;
      const nextAuditEntry = {
        generationId,
        floor: targetFloor,
        genType,
        timestamp: Date.now(),
        stageMode: compiled.stageMode,
        effectivePressure: compiled.effectivePressure,
        hasExplicitDirectorNote,
        plannedIds: compiled.plannedSparkIds,
        injectedIds: [...selectedSparkIds],
        brainFloorAtSend: this.state.macro.lastBrainFloor,
        suppressionReasons: compiled.suppressionReasons,
        scopedWorldbookScan: Boolean(d0Text && enableScopedScan),
        injectedD0Summary: compiled.injectedD0Summary,
        ...(userInputExcerpt ? { userInputExcerpt } : {}),
        ...(d0TextExcerpt ? { d0TextExcerpt } : {}),
      };
      const existingIdx = opts.replaceAuditId
        ? this.state.d0AuditTrail.findIndex((e) => e.generationId === opts.replaceAuditId)
        : -1;
      if (existingIdx >= 0) {
        this.state.d0AuditTrail[existingIdx] = nextAuditEntry;
      } else {
        this.state.d0AuditTrail.unshift(nextAuditEntry);
      }
      if (this.state.d0AuditTrail.length > SLOT_CAPS.MAX_D0_AUDIT_ENTRIES) {
        this.state.d0AuditTrail = this.state.d0AuditTrail.slice(0, SLOT_CAPS.MAX_D0_AUDIT_ENTRIES);
      }
      this.activeGenerationAuditId = generationId;
    }

    const payload = createScopedBridgePayload(this.state, d0Text);
    const w = this.host.topWindow;
    if (w) {
      w.__NDE_V5_BRIDGE__ = payload;
      // Clear legacy V4 global to prevent stale interference
      w.__NDE_V4_ACTIVE_GUIDANCE__ = "";
      w.__NDE_V4_COMPANION_RULE__ = "";
      try {
        if (w.localStorage) {
          safeSetLocalStorageItem(w.localStorage, BRIDGE_STORAGE_KEY, JSON.stringify(payload), true);
          w.localStorage.removeItem("NDE_Active_Bridge");
        }
      } catch {
        // ignore
      }
    }

    try {
      this.host.uninjectPrompts?.([
        PROMPT_D0_ID,
        PROMPT_D0_CUES_ID,
        "nde_director_d0",
        "nde_companion_d1",
      ]);
      if (d0Text && this.host.injectPrompts) {
        const depth =
          this.apiSettings.injectDepth === 1 || this.apiSettings.injectDepth === 2
            ? this.apiSettings.injectDepth
            : 0;
        const role = this.apiSettings.injectRole === "user" ? "user" : "system";
        if (enableScopedScan) {
          this.host.injectPrompts([
            {
              id: PROMPT_D0_ID,
              position: "in_chat",
              depth,
              role,
              content: d0HeaderText,
              should_scan: false,
            },
            {
              id: PROMPT_D0_CUES_ID,
              position: "in_chat",
              depth,
              role,
              content: d0CuesText,
              should_scan: true,
            },
          ]);
        } else {
          this.host.injectPrompts([
            {
              id: PROMPT_D0_ID,
              position: "in_chat",
              depth,
              role,
              content: d0Text,
              should_scan: false,
            },
          ]);
        }
      }
    } catch {
      // ignore prompt injection failures outside ST
    }
  }

  public setEnabled(enabled: boolean): void {
    if (this.disposed) return;
    this.state.enabled = enabled;
    if (!enabled) {
      this.receivedSwipe = undefined;
      this.notifyReader(() => hooks.invalidate?.(this.session, "disabled"));
      this.lateIdeas = undefined;
      this.clearPendingPostReceiveTimer(true);
    }
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
  }

  private freezeStaleStageForNewDirective(): boolean {
    if (!this.state.macro.initialized) return false;
    const micro = this.state.micro;
    micro.nextD0Action = "keep_blank";
    micro.nextD0PickIds = [];
    micro.nextD0PickId = "";
    micro.nextDecelerateLens = undefined;
    micro.nextNonEventAnchor = undefined;
    micro.nextDecelerateReason = undefined;
    micro.nextD0Reason = "新钉板方向待重编，暂缓旧切口";
    micro.nextD0ReasonCode = "directive_freeze";
    return true;
  }

  public clearDecelerateMode(): boolean {
    if (this.state.micro.nextD0Action !== "decelerate") return false;
    this.state.micro.nextD0Action = "auto";
    this.state.micro.nextDecelerateLens = undefined;
    this.state.micro.nextNonEventAnchor = undefined;
    this.state.micro.nextDecelerateReason = undefined;
    this.state.micro.nextD0Reason = "玩家手动恢复自然节奏";
    this.state.micro.nextD0ReasonCode = "manual_resume_auto";
    this.statusBanner = "已恢复自然节奏，解除本轮降速建议";
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
    return true;
  }

  private syncDirectiveFreezeState(): boolean {
    if (hasUnappliedDirectiveChange(this.state)) {
      return this.freezeStaleStageForNewDirective();
    }
    const micro = this.state.micro;
    if (isDirectiveFreezeBlank(micro)) {
      micro.nextD0Action = "auto";
      micro.nextD0Reason = "";
      micro.nextD0ReasonCode = undefined;
      return true;
    }
    return false;
  }

  public addDirective(text: string): string {
    const clean = text.trim();
    if (!clean) return "";
    const id = `DIR_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    this.state.directives.push({
      id,
      text: clean,
      enabled: true,
      createdAt: Date.now(),
    });
    const stageChanged = this.syncDirectiveFreezeState();
    this.persistState();
    if (stageChanged) {
      this.syncBridgeToTavern(false);
    }
    this.emit();
    return id;
  }

  public toggleDirective(id: string): void {
    const item = this.state.directives.find((d) => d.id === id);
    if (item) {
      item.enabled = !item.enabled;
      const stageChanged = this.syncDirectiveFreezeState();
      this.persistState();
      if (stageChanged) {
        this.syncBridgeToTavern(false);
      }
      this.emit();
    }
  }

  public updateDirective(id: string, text: string, silent = false): boolean {
    const clean = String(text || "").trim();
    if (!clean) return false;
    const item = this.state.directives.find((d) => d.id === id);
    if (!item || item.text === clean) return false;
    item.text = clean;
    const stageChanged = this.syncDirectiveFreezeState();
    this.persistState();
    if (stageChanged) {
      this.syncBridgeToTavern(false);
    }
    if (!silent) this.emit();
    return true;
  }

  public updateSparkItem(
    id: string,
    patch: { onstage_spark?: string; characterStance?: string; trigger_hint?: string },
    silent = false
  ): boolean {
    if (!id) return false;
    const spark = this.state.macro.sparks.find((s) => s.id === id);
    if (!spark) return false;
    const normalizeInline = (raw: string): string =>
      String(raw || "")
        .replace(/\s*[\r\n]+\s*/g, " ")
        .trim();
    let changed = false;
    if (patch.onstage_spark !== undefined) {
      const clean = normalizeInline(patch.onstage_spark);
      if (clean && clean !== spark.onstage_spark) {
        spark.onstage_spark = clean;
        changed = true;
      }
    }
    if (patch.characterStance !== undefined) {
      const clean = normalizeInline(patch.characterStance);
      if (clean !== normalizeInline(spark.characterStance || "")) {
        spark.characterStance = clean || undefined;
        changed = true;
      }
    }
    if (patch.trigger_hint !== undefined) {
      const clean = normalizeInline(patch.trigger_hint);
      if (clean && clean !== spark.trigger_hint) {
        spark.trigger_hint = clean;
        changed = true;
      }
    }
    if (!changed) return false;
    if (!silent) {
      this.statusBanner = "已微调切口文案并同步台前";
    }
    this.persistState();
    this.syncBridgeToTavern(false);
    if (!silent) this.emit();
    return true;
  }

  public getEffectiveNarrativeProfile(): { profile: NarrativeProfile; isChatOverride: boolean } {
    return resolveEffectiveNarrativeProfile(this.state, this.apiSettings);
  }

  public getEffectiveRhythmProfile(): { profile: RhythmProfile; isChatOverride: boolean } {
    return resolveEffectiveRhythmProfile(this.state, this.apiSettings);
  }

  public getEffectiveD0PressureMode(): { mode: D0PressureMode; isChatOverride: boolean } {
    return resolveEffectiveD0PressureMode(this.state, this.apiSettings);
  }

  public updateChatRhythmProfile(profile: RhythmProfile | null, silent = false): void {
    this.ensureActiveChatSynced();
    if (profile === null) {
      this.state.rhythmProfileOverride = null;
      if (!silent) {
        this.statusBanner = `已恢复继承全局节奏偏好：${formatRhythmProfileSummary(this.getEffectiveRhythmProfile().profile)}`;
      }
    } else {
      const clean = sanitizeRhythmProfile(profile);
      this.state.rhythmProfileOverride = clean;
      if (!silent) {
        this.statusBanner = `已更新当前存档节奏偏好：${formatRhythmProfileSummary(clean)}`;
      }
    }
    this.persistState();
    this.syncBridgeToTavern(false);
    if (!silent) this.emit();
  }

  public updateChatD0PressureMode(mode: D0PressureMode | null, silent = false): void {
    this.ensureActiveChatSynced();
    if (mode === null) {
      this.state.d0PressureModeOverride = null;
      if (!silent) {
        this.statusBanner = "已恢复继承全局导演主动性设置";
      }
    } else {
      const clean = sanitizeD0PressureMode(mode);
      this.state.d0PressureModeOverride = clean;
      if (!silent) {
        this.statusBanner = "已更新当前存档导演主动性设置";
      }
    }
    this.persistState();
    this.syncBridgeToTavern(false);
    if (!silent) this.emit();
  }

  public resetChatPacingOverrides(): void {
    this.ensureActiveChatSynced();
    this.state.rhythmProfileOverride = null;
    this.state.d0PressureModeOverride = null;
    this.statusBanner = "当前存档已恢复继承全局节奏与导演主动性默认";
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
  }

  /**
   * Updates per-chat L3 narrative tone & focus override (`null` clears override and falls back to global default).
   * Explicitly user-triggered, so `allowDarkPressure: true` is permitted here.
   */
  public updateChatNarrativeProfile(
    profile: NarrativeProfile | null,
    triggerReplan = false,
    silent = false
  ): void {
    this.ensureActiveChatSynced();
    if (profile === null) {
      this.state.narrativeProfileOverride = null;
      if (!silent) {
        const eff = this.getEffectiveNarrativeProfile();
        this.statusBanner = `已恢复默认叙事设定：${formatNarrativeProfileSummary(eff.profile)}`;
      }
    } else {
      const clean = sanitizeNarrativeProfile(profile, { allowDarkPressure: true });
      this.state.narrativeProfileOverride = clean;
      if (!silent) {
        this.statusBanner = `已更新本聊天叙事设定：${formatNarrativeProfileSummary(clean)}`;
      }
    }
    this.persistState();
    if (!silent) this.emit();
    if (triggerReplan) {
      const kind = this.state.macro.initialized ? "brain_tick" : "brain_init";
      void this.runBrain(kind, true, "玩家切换叙事基调与重点加强模块，按新设定重编");
    }
  }

  public removeDirective(id: string): void {
    this.state.directives = this.state.directives.filter((d) => d.id !== id);
    this.syncDirectiveFreezeState();
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
  }

  public deleteBoardItem(
    collection:
      | "threads"
      | "characterArcs"
      | "seeds"
      | "clocks"
      | "sparks"
      | "coldMilestones"
      | "plantedTraces",
    id: string
  ): void {
    if (!id) return;
    if (collection === "threads") {
      this.state.macro.threads = this.state.macro.threads.filter((x) => x.id !== id);
    } else if (collection === "characterArcs") {
      this.state.macro.characterArcs = this.state.macro.characterArcs.filter((x) => x.id !== id);
    } else if (collection === "seeds") {
      this.state.macro.seeds = this.state.macro.seeds.filter((x) => x.id !== id);
    } else if (collection === "clocks") {
      this.state.macro.clocks = this.state.macro.clocks.filter((x) => x.id !== id);
    } else if (collection === "sparks") {
      this.state.macro.sparks = this.state.macro.sparks.filter((x) => x.id !== id);
      if (Array.isArray(this.state.micro.nextD0PickIds) && this.state.micro.nextD0PickIds.includes(id)) {
        this.state.micro.nextD0PickIds = this.state.micro.nextD0PickIds.filter((x) => x !== id);
        this.state.micro.nextD0PickId = this.state.micro.nextD0PickIds[0] || "";
        if (this.state.micro.nextD0PickIds.length === 0) {
          const isTurn0 = (this.state.micro.turnsSinceBrain || 0) === 0;
          this.state.micro.nextD0Action = isTurn0 ? "keep_blank" : "auto";
          this.state.micro.nextD0Reason = isTurn0 ? "玩家手动清空下轮预推" : "";
          this.state.micro.nextD0ReasonCode = isTurn0 ? "manual_keep_blank" : undefined;
        }
      } else if (this.state.micro.nextD0PickId === id) {
        const isTurn0 = (this.state.micro.turnsSinceBrain || 0) === 0;
        this.state.micro.nextD0Action = isTurn0 ? "keep_blank" : "auto";
        this.state.micro.nextD0PickId = "";
        this.state.micro.nextD0Reason = isTurn0 ? "玩家手动清空下轮预推" : "";
        this.state.micro.nextD0ReasonCode = isTurn0 ? "manual_keep_blank" : undefined;
      }
    } else if (collection === "coldMilestones") {
      this.state.macro.coldMilestones = this.state.macro.coldMilestones.filter((x) => x.id !== id);
    } else if (collection === "plantedTraces") {
      this.state.macro.plantedTraces = (this.state.macro.plantedTraces || []).filter(
        (x) => `${x.id}@${x.floor}` !== id && x.id !== id
      );
    }
    this.statusBanner = `🗑️ 已删除条目 ${id}`;
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
  }

  public toggleManualPickSpark(sparkId: string): void {
    this.ensureActiveChatSynced();
    if (!sparkId) return;
    if (this.busyKind === "brain" || this.busyKind === "sync") return;
    const spark = this.state.macro.sparks.find(
      (s) => s.id === sparkId && s.status === "available" && !s.blockedLeak
    );
    if (!spark) return;
    const micro = this.state.micro;
    const keepBlankState = getKeepBlankState(this.state, {
      d0RespectClimaxBlank: this.apiSettings.d0RespectClimaxBlank,
    });
    const hasExplicitPicks =
      (Array.isArray(micro.nextD0PickIds) && micro.nextD0PickIds.length > 0) ||
      Boolean(micro.nextD0PickId);
    const isDecelASuppressed = isDecelerateASuppressedByAssertive(
      this.state,
      this.getEffectiveD0PressureMode().mode
    );
    const isActiveDecelerate = micro.nextD0Action === "decelerate" && !isDecelASuppressed;
    const isAutoFallback =
      !hasExplicitPicks &&
      !isActiveDecelerate &&
      !keepBlankState.isKeepBlank &&
      ((micro.turnsSinceBrain || 0) === 0 || keepBlankState.isClimaxBlank || isDecelASuppressed);
    const curPicks = hasExplicitPicks
      ? Array.isArray(micro.nextD0PickIds) && micro.nextD0PickIds.length > 0
        ? [...micro.nextD0PickIds]
        : [micro.nextD0PickId]
      : isAutoFallback
        ? selectDefaultFirstTurnSparks(this.state).map((s) => s.id)
        : [];

    micro.nextDecelerateLens = undefined;
    micro.nextNonEventAnchor = "";
    micro.nextDecelerateReason = "";
    if (curPicks.includes(sparkId)) {
      const nextPicks = curPicks.filter((x) => x !== sparkId);
      micro.nextD0PickIds = nextPicks;
      micro.nextD0PickId = nextPicks[0] || "";
      if (nextPicks.length > 0) {
        micro.nextD0Action = "pick";
        micro.nextD0Reason = "玩家手动下轮预推";
        micro.nextD0ReasonCode = "manual_pick";
      } else if ((micro.turnsSinceBrain || 0) === 0 || keepBlankState.isClimaxBlank) {
        // Turn-0 or overridden climax manual empty must settle to keep_blank so compileAdvisoryCompass doesn't resurrect default fallback
        micro.nextD0Action = "keep_blank";
        micro.nextD0Reason = "玩家手动清空下轮预推";
        micro.nextD0ReasonCode = "manual_keep_blank";
      } else {
        micro.nextD0Action = "auto";
        micro.nextD0Reason = "";
        micro.nextD0ReasonCode = undefined;
      }
      this.statusBanner = `已取消下轮预推 ${sparkId}`;
    } else {
      const nextPicks = [sparkId, ...curPicks.filter((x) => x !== sparkId)].slice(0, 3);
      micro.nextD0PickIds = nextPicks;
      micro.nextD0PickId = nextPicks[0] || "";
      micro.nextD0Action = "pick";
      micro.nextD0Reason = "玩家手动下轮预推";
      micro.nextD0ReasonCode = "manual_pick";
      this.statusBanner = `已加入下轮台前切口 ${nextPicks.join("、")}`;
    }
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
  }

  public deleteDebugLog(id: string): void {
    if (!id) return;
    this.state.debugLogs = this.state.debugLogs.filter((lg) => lg.id !== id);
    this.statusBanner = "🗑️ 已删除该条运行记录";
    this.persistState();
    this.emit();
  }

  public clearDebugLogs(): void {
    this.state.debugLogs = [];
    this.statusBanner = "🗑️ 已清空本聊运行调试记录";
    this.persistState();
    this.emit();
  }

  public clearWritersRoom(): void {
    this.writersRoomEpoch += 1;
    this.state.writersRoom = [];
    this.statusBanner = "🗑️ 已清空编剧圆桌对话";
    this.persistState();
    this.emit();
  }

  /**
   * Resets ALL engine state for the current chat (board, micro ledger, logs, usage, checkpoints, @D0)
   * while keeping local API settings and the chat's fixed session suffix intact.
   */
  public resetChatState(): void {
    this.requestEpoch++;
    this.abortTasks();
    this.writersRoomEpoch += 1;
    const keepBinding = this.state.chatBindingKey;
    const keepSession = this.state.chatSessionId;
    const keepEnabled = this.state.enabled;
    const fresh = createDefaultState(keepBinding);
    fresh.chatSessionId = keepSession || fresh.chatSessionId;
    fresh.enabled = keepEnabled;
    this.state = fresh;
    this.lastSyncedSignature = "";
    this.lastFailedSyncSignature = "";
    this.lastFailedSyncSnap = null;
    this.pendingContinueRefresh = null;
    this.invalidateActiveGeneration("reset");
    this.activeGenerationAuditId = "";
    this.lastSyncedProseByFloor.clear();
    this.lastShownSparkIds = [];

    // Clear slim mirrors (including any legacy name2-hashed keys & cross-speaker group keys) before persisting fresh reset state
    const liveIdentity = this.resolveLiveChatIdentity();
    const legacyKeys =
      liveIdentity.legacyBindingKey && liveIdentity.legacyBindingKey !== liveIdentity.bindingKey
        ? [liveIdentity.legacyBindingKey]
        : [];
    const keysToClear = Array.from(
      new Set(
        [keepBinding, liveIdentity.bindingKey, liveIdentity.legacyBindingKey].filter(
          (k) => k && !k.startsWith("default_chat::")
        )
      )
    );
    if (keysToClear.length > 0) {
      const storage = this.getStorage();
      try {
        for (const k of keysToClear) {
          storage?.removeItem(CHAT_SLIM_LOCAL_PREFIX + k);
        }
        const rawActive = storage?.getItem(LAST_ACTIVE_CHAT_SLIM_KEY);
        if (rawActive) {
          const parsedActive = JSON.parse(rawActive) as { chatBindingKey?: string } | null;
          if (
            parsedActive?.chatBindingKey &&
            (keysToClear.includes(parsedActive.chatBindingKey) ||
              (liveIdentity.isReliable &&
                matchesBindingKeyOrLegacy(parsedActive.chatBindingKey, liveIdentity.bindingKey, legacyKeys)))
          ) {
            storage?.removeItem(LAST_ACTIVE_CHAT_SLIM_KEY);
          }
        }
      } catch {
        // ignore
      }
      const bucket = this.getExtensionBucket(false);
      if (bucket?.chats && typeof bucket.chats === "object") {
        let mutated = false;
        for (const k of Object.keys(bucket.chats)) {
          if (
            keysToClear.includes(k) ||
            (liveIdentity.groupId && isCompatibleLegacyBindingKey(k, liveIdentity.bindingKey, legacyKeys))
          ) {
            delete bucket.chats[k];
            mutated = true;
          }
        }
        if (mutated) this.saveServerSettingsDebounced();
      }
    }

    this.statusBanner = "🗑️ 已清空本聊引擎数据（不影响本机 API 配置）";
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
  }

  // Meter one task at its first transport attempt. A retry belongs to the
  // same task. Never restore a captured state object after an async call.
  private requestMeter(task: "brain_init" | "brain_tick" | "sync", manual: boolean) {
    const kind = task === "sync" ? "sync" : "brain";
    const { chatBindingKey, chatSessionId } = this.state;
    const epoch = this.requestEpoch;
    const serial = ++this.latestMeter[kind];
    const field = kind === "sync" ? "lastSyncStatus" : "lastBrainStatus";
    const profile = this.apiSettings[kind];
    const started = Date.now();
    let prompt = 0;
    let completion = 0;
    let attempts = 0;
    let blocked = "";
    const ownsChat = () => {
      if (this.disposed || epoch !== this.requestEpoch || chatBindingKey !== this.state.chatBindingKey ||
          chatSessionId !== this.state.chatSessionId) return false;
      const live = this.resolveLiveChatIdentity();
      return live.isReliable && live.bindingKey === chatBindingKey;
    };
    const note = (floor: number, message: string, save = false) => {
      if (serial !== this.latestMeter[kind] || !ownsChat()) return;
      this.state.usage[field] = (floor >= 0 ? `F${floor} · ` : "") + message +
        (attempts > 1 ? ` · 尝试 ${attempts} 次` : "");
      if (save) this.persistState();
    };
    // Only keep technical metadata. No text from a withdrawn branch.
    const discard = (floor: number, reason: string) => {
      if (!attempts || !ownsChat()) return;
      note(floor, reason);
      if (floor <= this.resolveLiveChatIdentity().lastFloor) {
        this.pushDebugLog({
          id: `DBG_${kind}_${started.toString(36)}_${serial}`,
          kind: task, timestamp: Date.now(), floor, ok: false, provider: profile.provider,
          model: profile.model || profile.provider, durationMs: Date.now() - started,
          error: reason, estPromptTokens: prompt, estCompletionTokens: completion,
          systemPromptPreview: "", userPromptPreview: "", rawResponsePreview: "",
        });
      }
      this.persistState();
    };
    return {
      ownsChat, note, discard,
      get sent() { return attempts > 0; },
      dispatch: (ctrl: AbortController, floor: number, promptTokens: number,
          observation:ReturnType<NdeV5Orchestrator["watchTurn"]>, missed?:number[]) => {
        if (!ownsChat() || this.activeControllers.get(kind) !== ctrl || ctrl.signal.aborted) {
          ctrl.abort();
          throw new Error("NDE_ABORTED");
        }
        const change=observation.inspect();
        if (change) {
          if (!attempts) note(floor, change+"，未发出", true);
          ctrl.abort();
          throw new Error("NDE_ABORTED");
        }
        if (!attempts && !manual) {
          const gate = checkCircuitBreaker(this.state, this.apiSettings.maxCallsPerMinute);
          if (!gate.allowed) {
            blocked = gate.reason;
            throw new Error("NDE_RATE_LIMIT");
          }
        }
        if (++attempts === 1) {
          prompt = promptTokens;
          this.state = recordApiUsage(this.state, kind, prompt, 0);
          this.state.usage[kind==="sync"?"syncCoverage":"brainCoverage"]=observation.coverage(missed);
        }
        note(floor, "已发起，尚无最终记录", true);
        // Do not run panel listeners in between authorizing and invoking the transport.
        void Promise.resolve().then(() => { if (ownsChat()) this.emit(); });
      },
      finish: (ctrl: AbortController, floor: number, result: Awaited<ReturnType<typeof callLlmApi>>) => {
        if (!ownsChat()) return false;
        if (result.aborted || ctrl.signal.aborted) {
          discard(floor, "已发起，随后中止，未采用结果");
          return false;
        }
        if (!attempts) {
          const message = blocked || "未发出，请检查接口配置和通道";
          note(floor, message, true);
          this.statusBanner = (kind === "sync" ? "场记" : "总编剧") + " · " + message;
          return false;
        }
        completion = Math.max(0, Math.round(result.estCompletionTokens));
        this.state.usage.estimatedCompletionTokens += completion;
        return true;
      },
    };
  }

  private pushDebugLog(record: DebugRunRecord): void {
    this.state.debugLogs.unshift(record);
    if (this.state.debugLogs.length > SLOT_CAPS.MAX_DEBUG_LOGS) {
      this.state.debugLogs = this.state.debugLogs.slice(0, SLOT_CAPS.MAX_DEBUG_LOGS);
    }
  }

  public exportDiagnosticMarkdown(): string {
    this.ensureActiveChatSynced();
    const ctx = this.host.getSTContext();
    return buildDiagnosticReportMarkdown({
      state: this.state,
      apiSettings: this.apiSettings,
      lastD0Text: this.lastD0Text,
      charName: String(ctx?.name2 || ""),
      userName: String(ctx?.name1 || "Player"),
      tokenSnapshot: this.lastContextSnapshot,
    });
  }

  /**
   * Pure on-demand Eval snapshot exporter for the current story node.
   * - Never mutates narrative state (`this.state`) and never calls any LLM.
   * - Uses strict schema v1 field whitelists (excludes cpVaults, checkpoints, debugLogs,
   *   writersRoom, d0AuditTrail, rawWorldbookEntries, and all API credentials).
   * - Verifies chat identity & floor consistency before and after harvesting.
   */
  public async exportEvalSnapshot(): Promise<
    | { ok: true; snapshot: NdeEvalSnapshotV1; json: string }
    | { ok: false; error: string }
  > {
    this.ensureActiveChatSynced();
    const beforeIdentity = this.resolveLiveChatIdentity();
    const beforeProbe = this.probeLiveChatTimeline();
    const beforeFloor = Math.max(0, beforeProbe.lastFloor);
    const stateSnapshot = clonePlain(this.state);

    const hCtx = await this.harvestCurrentContext(false, true, "", {
      skipTagDetection: true,
    });

    const afterIdentity = this.resolveLiveChatIdentity();
    const afterProbe = this.probeLiveChatTimeline();
    const afterFloor = Math.max(0, afterProbe.lastFloor);
    const harvestedFloor = Math.max(0, hCtx.lastFloor);
    if (
      afterIdentity.bindingKey !== beforeIdentity.bindingKey ||
      afterFloor !== beforeFloor ||
      harvestedFloor !== beforeFloor
    ) {
      return {
        ok: false,
        error: "导出期间检测到聊天身份或楼层发生变化，已中止导出以避免快照错位。",
      };
    }

    const prevKeys = new Set(stateSnapshot.micro.activatedWorldbookKeys || []);
    const hasNewWorldbookEntries = hCtx.activeWorldbookKeys.some((k) => !prevKeys.has(k));

    const nextCtrlSig = hCtx.controllerRenderSig || "";
    const nextCtrlTitles = hCtx.controllerActiveTitles || [];
    const nextCtrlSkeleton = hCtx.controllerRenderSkeleton || "";
    const prevCtrlSig = stateSnapshot.micro.lastControllerRenderSig || "";
    const prevCtrlTitles = stateSnapshot.micro.lastControllerTitles || [];
    const prevCtrlSkeleton = stateSnapshot.micro.lastControllerSkeleton || "";
    let controllerChanged = false;
    let controllerChangeReason = "";
    if (prevCtrlSig && nextCtrlSig && nextCtrlSig !== prevCtrlSig) {
      const removed = prevCtrlTitles.filter((t) => !nextCtrlTitles.includes(t));
      const added = nextCtrlTitles.filter((t) => !prevCtrlTitles.includes(t));
      if (removed.length > 0 && added.length > 0) {
        controllerChanged = true;
        controllerChangeReason = `动态世界书阶段/路线切换：${removed.slice(0, 3).join("、")} → ${added.slice(0, 3).join("、")}`;
      } else if (added.length > 0) {
        controllerChanged = true;
        controllerChangeReason = `动态世界书新增生效词条：${added.slice(0, 3).join("、")}`;
      } else if (removed.length > 0) {
        controllerChanged = true;
        controllerChangeReason = `动态世界书移出生效词条：${removed.slice(0, 3).join("、")}`;
      } else {
        const sim =
          prevCtrlSkeleton && nextCtrlSkeleton
            ? computeTextBigramSimilarity(prevCtrlSkeleton, nextCtrlSkeleton)
            : 0;
        if (sim < 0.75) {
          controllerChanged = true;
          controllerChangeReason = "动态世界书控制器生效分支发生切换，唤醒总编剧同步重编";
        }
      }
    }

    const evalFloor =
      hCtx.latestAssistantTurn && typeof hCtx.latestAssistantTurn.floor === "number"
        ? hCtx.latestAssistantTurn.floor
        : afterFloor;
    const directiveBackoff = this.getDirectiveReplanBackoffState(evalFloor);
    const wakeupOptions = {
      isBlankOrMinimalCard: hCtx.isBlankOrMinimalCard,
      assistantTurnCount: hCtx.assistantTurnCount,
      controllerChanged,
      ...(controllerChangeReason ? { controllerChangeReason } : {}),
      directiveAutoRetryInBackoff: directiveBackoff.inBackoff,
    };
    const wakeupDecision = evaluateBrainWakeup(
      stateSnapshot,
      this.apiSettings,
      evalFloor,
      hasNewWorldbookEntries,
      wakeupOptions
    );

    const snapshot = buildEvalSnapshotV1({
      // The V1 exporter whitelists macro/micro fields, skipping reader data.
      state: stateSnapshot as Parameters<typeof buildEvalSnapshotV1>[0]["state"],
      apiSettings: this.apiSettings,
      hCtx,
      wakeupDecision,
      wakeupOptions,
      hasNewWorldbookEntries,
      engineVersion: NDE_DISPLAY_VERSION,
    });
    return {
      ok: true,
      snapshot,
      json: JSON.stringify(snapshot, null, 2),
    };
  }

  public async testApiConnection(target: "brain" | "sync"): Promise<void> {
    if (this.disposed) return;
    const profile: ApiProfile =
      target === "brain" ? this.apiSettings.brain : this.apiSettings.sync;
    const ctrl = this.createTaskController("test");
    this.testResultMsg = `正在测试 ${target === "brain" ? "大脑" : "核销"} 通道连通性…`;
    this.emit();

    let res: Awaited<ReturnType<typeof callLlmApi>>;
    try {
      res = await callLlmApi({
        profile,
        systemPrompt: "你是连通性探针，请严格返回 JSON: {\"ok\": true, \"pong\": \"nde_v5\"}",
        userPrompt: "ping",
        chatSessionId: this.state.chatSessionId,
        expectJson: true,
        timeoutMs: 45_000,
        signal: ctrl.signal,
        fetchImpl: this.host.fetchImpl,
        stGenerateRaw: this.host.generateRaw,
      });
    } finally {
      this.releaseTaskController("test", ctrl);
    }

    if (res.aborted || ctrl.signal.aborted) {
      this.testResultMsg = "⏹ 已中止通道连通性测试";
      this.emit();
      return;
    }

    const probeText = res.cleanText || res.rawText || "";
    const probeParsed =
      res.parsedJson && typeof res.parsedJson === "object"
        ? (res.parsedJson as Record<string, unknown>)
        : null;
    const probeMatched =
      Boolean(probeParsed?.ok === true) ||
      typeof probeParsed?.pong === "string" ||
      /\b(?:pong|nde_v5)\b/i.test(probeText);

    if (res.ok && probeMatched) {
      const routeTag = res.viaStBackend
        ? "经酒馆后端转发"
        : res.viaProxy
          ? "经酒馆 /proxy/ 代理"
          : profile.provider === "st_fallback"
            ? "酒馆主连接"
            : "直连";
      const armorTag =
        profile.provider === "st_fallback"
          ? ""
          : res.armorUsed
            ? " · 🛡️防拒答工具壳已生效"
            : res.armorFallback
              ? " · ⚠️接口不支持工具壳已自动回退原生通道"
              : " · 原生通道";
      this.testResultMsg = `✅ ${target === "brain" ? "大脑" : "核销"} 通道连通成功（${routeTag}${armorTag} · 耗时 ${res.durationMs}ms，模型 ${profile.model || profile.provider}${res.requestUrl ? ` · ${res.requestUrl.replace(/([?&]key=)[^&]+/i, "$1***")}` : ""}）`;
      this.statusBanner = `✅ ${target === "brain" ? "大脑" : "核销"} 通道测通`;
    } else if (res.ok && !probeMatched) {
      const snippet = probeText.replace(/\s+/g, " ").trim().slice(0, 120) || "（空返回）";
      this.testResultMsg = `❌ ${target === "brain" ? "大脑" : "核销"} 通道测试失败：接口未返回探针确认（返回内容：${snippet}）`;
      this.statusBanner = `❌ ${target === "brain" ? "大脑" : "核销"} 测通失败`;
    } else {
      this.testResultMsg = `❌ ${target === "brain" ? "大脑" : "核销"} 通道测试失败：${res.error || "未知错误"}`;
      this.statusBanner = `❌ ${target === "brain" ? "大脑" : "核销"} 测通失败`;
    }
    this.emit();
  }

  public async fetchModelsFor(target: "brain" | "sync"): Promise<void> {
    if (this.disposed) return;
    const profile: ApiProfile =
      target === "brain" ? this.apiSettings.brain : this.apiSettings.sync;
    const label = target === "brain" ? "大脑" : "核销";
    const ctrl = this.createTaskController("test");
    this.testResultMsg = `正在拉取 ${label} 可用模型列表…`;
    this.statusBanner = `🔄 正在拉取 ${label} 模型列表…`;
    this.emit();

    let res: Awaited<ReturnType<typeof fetchAvailableModels>>;
    try {
      res = await fetchAvailableModels(
        profile,
        this.host.fetchImpl,
        this.state.chatSessionId,
        false,
        false,
        ctrl.signal
      );
    } finally {
      this.releaseTaskController("test", ctrl);
    }
    if (res.aborted || ctrl.signal.aborted) {
      this.testResultMsg = `⏹ 已中止拉取 ${label} 模型列表`;
      this.emit();
      return;
    }
    if (res.ok) {
      this.fetchedModels[target] = res.models;
      if (!profile.model?.trim() && res.models.length > 0) {
        const nextApi: ApiSettings =
          target === "brain"
            ? {
                ...this.apiSettings,
                brain: { ...this.apiSettings.brain, model: res.models[0] },
              }
            : {
                ...this.apiSettings,
                sync: { ...this.apiSettings.sync, model: res.models[0] },
              };
        this.updateApiSettings(nextApi, { silent: true });
      }
      const routeTag = res.viaStBackend
        ? "经酒馆后端转发"
        : res.viaProxy
          ? "经酒馆 /proxy/ 代理"
          : "直连";
      this.testResultMsg = `✅ 已拉取 ${label} 模型列表（${routeTag}）：共 ${res.models.length} 个（可在下方下拉框一键点选）`;
      this.statusBanner = `✅ 已拉取 ${res.models.length} 个 ${label} 模型`;
    } else {
      this.testResultMsg = `❌ 拉取 ${label} 模型失败：${res.error || "未知错误"}`;
      this.statusBanner = `❌ 拉取 ${label} 模型失败`;
    }
    this.emit();
  }

  public async runBrain(
    kind: "brain_init" | "brain_tick",
    manual = false,
    wakeReason = "",
    liveFloor?: number,
    excerpts?: DraftExcerpts
  ): Promise<boolean> {
    if (this.disposed) return false;
    this.ensureActiveChatSynced();
    const clearedWaitBanner = this.clearPendingPostReceiveTimer(true);
    if (kind === "brain_init" && !manual && this.state.macro.initialized) {
      if (clearedWaitBanner) this.emit();
      return false;
    }
    if (this.activeBrainFloor !== null || this.activeControllers.has("brain")) {
      this.statusBanner = "大脑正在推演中，已跳过重复请求";
      this.emit();
      return false;
    }

    const meter = this.requestMeter(kind, manual);
    if (!meter.ownsChat()) {
      this.statusBanner = "聊天身份尚未就绪，总编剧未请求模型。";
      this.emit();
      return false;
    }
    const cb = checkCircuitBreaker(this.state, this.apiSettings.maxCallsPerMinute);
    if (!cb.allowed && !manual) {
      meter.note(this.resolveLiveChatIdentity().lastFloor, "未发出，" + cb.reason, true);
      this.statusBanner = cb.reason;
      this.emit();
      return false;
    }

    const startBindingKey = this.state.chatBindingKey;
    const directivesSigSnapshot = computeDirectivesSig(this.state.directives);
    const isAutoDirectiveReplan = !manual && hasUnappliedDirectiveChange(this.state);
    const supply = kind === "brain_tick" ? plotSupply(this.state.macro) : undefined;
    const directiveRetryKey = `${startBindingKey}::${directivesSigSnapshot}`;
    const liveFloorNow = Math.max(
      this.state.micro.lastSyncedFloor || 0,
      this.state.macro.lastBrainFloor || 0,
      Math.max(0, this.probeLiveChatTimeline().lastFloor)
    );
    if (manual) {
      this.directiveAutoReplanFailures.delete(directiveRetryKey);
    } else if (isAutoDirectiveReplan) {
      const backoff = this.getDirectiveReplanBackoffState(liveFloorNow, directiveRetryKey);
      const isMajorWake =
        Boolean(this.state.micro.pendingTopologyChange) ||
        this.state.micro.lastPartnerWakeDecision === "urgent" ||
        wakeReason.includes("动态世界书");
      const progressedSinceLastFail =
        liveFloorNow > backoff.lastAttemptFloor || backoff.elapsedTurns >= 1;
      const allowMajorBypass = isMajorWake && progressedSinceLastFail;
      if (backoff.inBackoff && !allowMajorBypass) {
        meter.note(liveFloorNow, "连续重编失败，暂缓自动重试", true);
        this.statusBanner = `🛡️ 新钉板自动重编已连续 ${backoff.count} 次未完成，暂停密集重试（约 ${backoff.turnsRemaining} 轮后或遇重大转折自动重试，也可点手动刷新立即重试）`;
        this.emit();
        return false;
      }
    }

    this.lateIdeas = undefined;
    const ctrl = this.createTaskController("brain");
    this.activeBrainFloor = Math.max(0, this.state.macro.lastBrainFloor || 0);
    let hCtx: Awaited<ReturnType<typeof this.harvestCurrentContext>>;
    let res: Awaited<ReturnType<typeof callLlmApi>>;
    let systemPrompt = "";
    let userPrompt = "";
    let baseFloor = liveFloorNow;
    let baseAssistantSnap: AssistantTurnTimelineSnapshot | null = null;
    let watched: ReturnType<NdeV5Orchestrator["watchTurn"]>;
    let hasPriorMoves = false;
    let resolveCorrection: CorrectionResolver | undefined;
    let earlyReturnEmit = false;
    const profile = this.apiSettings.brain;

    try {
      this.statusBanner =
        kind === "brain_init"
          ? "🧠 正在读取世界书与上下文，准备开卷编排…"
          : "🧠 正在读取上下文，准备宏观重编…";
      this.emit();
      if (manual) {
        await this.yieldMacrotask();
        if (ctrl.signal.aborted) {
          earlyReturnEmit = true;
          return false;
        }
      }
      hCtx = await this.harvestCurrentContext(true, true, "", {observeBrain:true});
      if (ctrl.signal.aborted) {
        earlyReturnEmit = true;
        return false;
      }
      if (hCtx.isBypassMode && !manual) {
        this.statusBanner = "闲聊/体检模式，后台引擎已自动静默旁路";
        earlyReturnEmit = true;
        return false;
      }
      if (!manual && hCtx.latestAssistantTurn) {
        const liveChat = this.host.getSTContext()?.chat;
        const rawLatest =
          Array.isArray(liveChat) && hCtx.latestAssistantTurn.floor >= 0
            ? String((liveChat[hCtx.latestAssistantTurn.floor] as RawChatMessage | undefined)?.mes || "")
            : hCtx.latestAssistantTurn.proseExcerpt;
        if (isPureApiErrorPlaceholder(rawLatest, hCtx.latestAssistantTurn.proseExcerpt)) {
          this.statusBanner =
            "🛡️ 检测到最新回复为纯 API 报错/空占位，已跳过本次自动总编剧推演（重Roll或续写后恢复）";
          earlyReturnEmit = true;
          return false;
        }
      }

      baseFloor = Math.max(0, hCtx.lastFloor);
      watched = this.watchTurn(hCtx);
      baseAssistantSnap = buildAssistantTimelineSnapshot(hCtx.latestAssistantTurn);
      this.activeBrainFloor = baseFloor;
      this.statusBanner = kind === "brain_init" ? "🧠 正在执行开卷编排…" : "🧠 正在执行宏观重编与续脉…";
      this.emit();

      const resolvedWakeReason =
        wakeReason || (manual ? "玩家手动唤醒总编剧重编" : "");
      const effectiveNarrative = this.getEffectiveNarrativeProfile().profile;
      const effectiveRhythm = this.getEffectiveRhythmProfile().profile;
      const historyReview = kind === "brain_tick" ? beginHistoryReview(hCtx, this.state, this.session) : undefined;
      const preferences = { narrativeProfile: effectiveNarrative, rhythmProfile: effectiveRhythm };
      const request = kind === "brain_init"
        ? buildBrainInitPrompt(hCtx, this.state, wakeReason, preferences)
        : buildBrainTickPrompt(hCtx, this.state, resolvedWakeReason, { ...preferences, historyReview, excerpts });
      ({ systemPrompt, userPrompt } = request);
      if (historyReview) {
        // Existing saves may contain precomputed NPC moves. The read-only
        // path never starts, opts into or attaches a new survey.
        const prior = this.session as LegacyWorld;
        if (prior.state.macro.curatorWorld) {
          const ticket = prepare(prior, hCtx);
          if (ticket && !ticket.enabled && ticket.prior) {
            userPrompt = attach(prior, hCtx, ticket, systemPrompt, userPrompt, BRAIN_TAIL);
            hasPriorMoves = userPrompt !== request.userPrompt;
          }
        }
        userPrompt = curatorTick(this.reader, hCtx, systemPrompt, userPrompt, BRAIN_TAIL);
        resolveCorrection = historyReview.seal(userPrompt);
      }

      res = await callLlmApi({
        compositionDraft: request.compositionDraft,
        onDispatch: tokens => meter.dispatch(ctrl, baseFloor, tokens, watched),
        onCuratorRequest: historyReview ? onRequest(this.reader) : undefined,
        profile,
        systemPrompt,
        userPrompt,
        chatSessionId: this.state.chatSessionId,
        expectJson: false,
        signal: ctrl.signal,
        fetchImpl: this.host.fetchImpl,
        stGenerateRaw: this.host.generateRaw,
      });
    } catch {
      if (!ctrl.signal.aborted && meter.ownsChat() && this.activeControllers.get("brain") === ctrl) {
        const detail = meter.sent ? "请求异常，请核对接口记录" : "读取或组装上下文失败，未请求模型";
        this.statusBanner = "⚠️ 总编剧" + detail;
        meter.note(baseFloor, detail, true);
        earlyReturnEmit = true;
      }
      return false;
    } finally {
      const prevBusy = this.busyKind;
      const isCurrentBrain = this.activeControllers.get("brain") === ctrl;
      this.releaseTaskController("brain", ctrl);
      if (isCurrentBrain || !this.activeControllers.has("brain")) {
        this.activeBrainFloor = null;
        this.refreshBusyKind();
      }
      if (earlyReturnEmit || prevBusy !== this.busyKind) {
        this.emit();
      }
    }

    if (!ctrl.signal.aborted) this.ensureActiveChatSynced({ skipSwipeReconcile: true });
    if (!meter.finish(ctrl, baseFloor, res)) {
      this.emit();
      return false;
    }

    // Timeline rewind / base-floor swipe race guard: if user deleted floors or swiped/rerolled the
    // base floor while the slow Brain call was in flight, discard the stale future branch output!
    // Uses normalized prose similarity instead of rawLength so MVU extra-model / 柏宝绘 post-edits never false-trigger.
    const postProbe = this.probeLiveChatTimeline({
      extractLatestAssistantProse: true,
      checkExplicitDirectorNote: true,
    });
    const postFloor = Math.max(0, postProbe.lastFloor);
    const postAssistantSnap = buildAssistantTimelineSnapshot(postProbe.latestAssistant);
    const changed = watched.inspect();
    if (changed) {
      meter.discard(baseFloor, "输入或选本已变化（" + changed + "），旧回包作废");
      this.statusBanner = "已跳过基于修改前发言的后台回包，未自动重发。";
      this.syncBridgeToTavern(postProbe.hasExplicitDirectorNote);
      this.emit();
      return false;
    }
    if (hasAssistantTimelineRewritten(baseAssistantSnap, postAssistantSnap, baseFloor, postFloor)) {
      meter.discard(baseFloor, "分支已变化，旧回包作废");
      this.statusBanner =
        "🛡️ 推演期间检测到删楼或重Roll切换了时间线，已自动丢弃旧分支推演结果";
      this.syncBridgeToTavern(postProbe.hasExplicitDirectorNote);
      this.emit();
      return false;
    }

    const userPreview = hasPriorMoves ? "本次含幕后推演，已省略输入预览" :
      userPrompt.length > 2800
        ? `${userPrompt.slice(0, 1400)}\n\n... [中段省略 ${userPrompt.length - 2800} 字，总入参 ${userPrompt.length} 字] ...\n\n${userPrompt.slice(-1400)}`
        : userPrompt;

    const parsedPayload: BrainUpdatePayload | null = res.ok
      ? parseBrainProseOutput(res.cleanText || res.rawText, res.thinking) ||
        (res.parsedJson as BrainUpdatePayload | null)
      : null;
    const brainValidation = res.ok
      ? validateBrainCommitPayload(parsedPayload, {
          finishReason: res.finishReason,
          existingBackstageVault: this.state.macro.backstageVault,
          isInit: kind === "brain_init",
        })
      : { ok: false, errorKind: res.errorKind, reason: res.error };

    if (!res.ok || !parsedPayload || !brainValidation.ok) {
      meter.note(baseFloor, "已请求，结果未通过检查，详见运行记录");
      const errKind =
        brainValidation.errorKind ||
        res.errorKind ||
        classifyLlmErrorKind({
          finishReason: res.finishReason,
          rawText: res.cleanText || res.rawText,
          thinking: res.thinking,
          error: brainValidation.reason || res.error,
          expectJson: false,
        }) ||
        "parse_failed";
      const errDetail =
        brainValidation.reason ||
        res.error ||
        (errKind === "safety_refusal"
          ? "模型触发安全审查拒绝（Safety Refusal）"
          : "parse_failed");
      this.statusBanner =
        errKind === "safety_refusal"
          ? "🛡️ 大脑触发安全审查拒绝，可在设置中切换防拒答护甲或更换模型"
          : errKind === "truncated_output"
            ? `⚠️ ${errDetail}`
            : `⚠️ 大脑调用失败：${errDetail}`;
      this.pushDebugLog({
        id: `DBG_${Date.now().toString(36)}`,
        kind,
        timestamp: Date.now(),
        floor: baseFloor,
        provider: profile.provider,
        model: profile.model || profile.provider,
        durationMs: res.durationMs,
        ok: false,
        error: errDetail,
        errorKind: errKind,
        ...(res.finishReason ? { finishReason: res.finishReason } : {}),
        estPromptTokens: res.estPromptTokens,
        estCompletionTokens: res.estCompletionTokens,
        systemPromptPreview: systemPrompt.slice(0, 1200),
        userPromptPreview: userPreview,
        rawResponsePreview:
          res.rawText.length > 2600
            ? `${res.rawText.slice(0, 1300)}\n\n... [中间省略 ${res.rawText.length - 2600} 字] ...\n\n${res.rawText.slice(-1300)}`
            : res.rawText,
        thinkingPreview: res.thinking.slice(0, 1200),
      });
      if (isAutoDirectiveReplan) {
        const prev = this.directiveAutoReplanFailures.get(directiveRetryKey);
        this.directiveAutoReplanFailures.set(directiveRetryKey, {
          count: (prev?.count || 0) + 1,
          lastAttemptFloor: Math.max(baseFloor, liveFloorNow),
          lastAttemptTurnsSinceBrain: this.state.micro.turnsSinceBrain || 0,
          lastAttemptAt: Date.now(),
        });
      }
      this.persistState();
      this.emit();
      return false;
    }

    const advanced = this.state.micro.lastSyncedFloor > baseFloor ||
      (postProbe.latestAssistant?.floor ?? -1) > baseFloor;
    // The first opening has no settled board to protect. If another reply
    // landed meanwhile, its normal post-turn Sync is still owed.
    const catchUpInit = advanced && kind === "brain_init" && !this.state.macro.initialized &&
      this.state.micro.lastSyncedFloor <= baseFloor;
    const late = advanced && !catchUpInit;
    let outcome = mergeBrainPayload(
      this.state,
      parsedPayload,
      baseFloor,
      kind === "brain_init",
      directivesSigSnapshot,
      resolveCorrection
    );
    if (late) {
      if (outcome.accepted && !parsedPayload.noop && kind === "brain_tick") {
        this.lateIdeas = collectLateIdeas(this.state, outcome.state, baseFloor, directivesSigSnapshot);
        if (this.lateIdeas) this.lateIdeas.supply = supply;
      }
      outcome = {
        accepted: false,
        state: this.state,
        reason: !outcome.accepted ? outcome.reason : this.lateIdeas
          ? "重编期间正文已推进，保留最新现场。迟到的候选仅供下一次场记核对"
          : "重编期间正文已推进，保留最新现场，未写回旧规划",
      };
    }
    let keptLiveScene = false;
    if (outcome.accepted && !manual && kind === "brain_tick" && !parsedPayload.noop &&
        liveFloor === baseFloor && liveFloor === this.state.micro.lastSyncedFloor &&
        (this.state.micro.lastPartnerWakeDecision === "soft" ||
          this.state.micro.lastPartnerWakeDecision === "no" && isLiveSceneContinue(this.state.micro)) &&
        !hCtx.hasExplicitDirectorNote &&
        !isManualPickReason(this.state.micro) && !isManualBlankReason(this.state.micro) &&
        outcome.state.micro.nextD0Action === "auto" && outcome.state.macro.funnel?.mode !== "directed") {
      const micro = outcome.state.micro;
      micro.nextD0Action = "keep_blank";
      micro.nextD0ReasonCode = "live_scene_continue";
      micro.nextD0Reason = "现场正在续演，新安排留给场记按实况选用";
      keptLiveScene = true;
    }
    // Merge returns a detached state. Pass the old reference only to this
    // synchronous hook, without making another copy of all checkpoints.
    const before = this.state;
    this.state = outcome.state;
    if (outcome.accepted) {
      this.notifyReader(() => hooks.accepted?.(this.session, before));
      this.state.micro.activatedWorldbookKeys = hCtx.activeWorldbookKeys;
      this.state.micro.mvuSnapshot = hCtx.mvuSnapshot;
      this.state.micro.externalMemorySources = hCtx.externalMemorySources || [];
      this.directiveAutoReplanFailures.delete(directiveRetryKey);
      if (hCtx.controllerRenderSig) {
        this.state.micro.lastControllerRenderSig = hCtx.controllerRenderSig;
        this.state.micro.lastControllerTitles = hCtx.controllerActiveTitles || [];
        this.state.micro.lastControllerSkeleton = hCtx.controllerRenderSkeleton || "";
      }
      this.state = saveFloorCheckpoint(
        this.state,
        Math.max(0, hCtx.lastFloor),
        hCtx.latestAssistantTurn?.swipeId || 0
      );
    } else if (isAutoDirectiveReplan && !late) {
      const prev = this.directiveAutoReplanFailures.get(directiveRetryKey);
      this.directiveAutoReplanFailures.set(directiveRetryKey, {
        count: (prev?.count || 0) + 1,
        lastAttemptFloor: Math.max(baseFloor, liveFloorNow),
        lastAttemptTurnsSinceBrain: this.state.micro.turnsSinceBrain || 0,
        lastAttemptAt: Date.now(),
      });
    }

    const parseDiag = parsedPayload.parse_diagnostics;
    const parseDiagSuffix =
      parseDiag && parseDiag.hasPartialLoss
        ? `｜⚠️ 解析部分异常（候选 ${parseDiag.rawCandidateCount} -> 成功 ${parseDiag.parsedPlotSparkCount}，丢弃 ${parseDiag.droppedCandidates.length}，异常前置 ${parseDiag.invalidPrereqs.length}）：${parseDiag.warnings.slice(0, 2).join("；")}`
        : "";

    meter.note(baseFloor, !outcome.accepted
      ? (this.lateIdeas ? "迟到的候选留待场记核对" : "已收到结果，未合入")
      : keptLiveScene ? "重编已合入，现场继续演出，暂不插入新切口"
      : parsedPayload.noop ? "已返回，沿用原安排" : kind === "brain_init" ? "开卷已合入" : "重编已合入");
    this.statusBanner = outcome.accepted ? `✅ ${outcome.reason}` : `🛡️ ${outcome.reason}`;
    this.pushDebugLog({
      id: `DBG_${Date.now().toString(36)}`,
      kind,
      timestamp: Date.now(),
      floor: baseFloor,
      provider: profile.provider,
      model: profile.model || profile.provider,
      durationMs: res.durationMs,
      ok: outcome.accepted || Boolean(this.lateIdeas),
      error: outcome.accepted || this.lateIdeas ? undefined : outcome.reason,
      estPromptTokens: res.estPromptTokens,
      estCompletionTokens: res.estCompletionTokens,
      systemPromptPreview: systemPrompt.slice(0, 1200),
      userPromptPreview: userPreview,
      rawResponsePreview:
        res.rawText.length > 30_000
          ? `${res.rawText.slice(0, 30_000)}\n\n... [仅日志预览省略剩余 ${res.rawText.length - 30_000} 字，实际数据完整保存，总计 ${res.rawText.length} 字]`
          : res.rawText,
      thinkingPreview:
        res.thinking.length > 10_000
          ? `${res.thinking.slice(0, 10_000)}\n\n... [仅日志预览省略剩余 ${res.thinking.length - 10_000} 字，实际数据完整保存，总计 ${res.thinking.length} 字]`
          : res.thinking,
      parsedSummary: `${outcome.reason}${parseDiagSuffix}`,
    });

    if (catchUpInit && outcome.accepted && this.state.enabled) {
      this.state.micro.nextD0Action = "keep_blank";
      this.state.micro.nextD0ReasonCode = "unreviewed_unlock_hold";
      this.state.micro.nextD0Reason = "开卷期间正文已推进，等待场记核对";
      this.schedulePostReceiveTask(0, async () => {
        if (this.state.enabled && !this.activeControllers.has("sync")) await this.runMicroSync(false);
      });
    }
    this.persistState();
    if (!late) this.syncBridgeToTavern(hCtx.hasExplicitDirectorNote);
    this.emit();
    return outcome.accepted;
  }

  /**
   * Player Director's Pitch rejection intercom:
   * - Records a 1-line summary into `rejectedDrafts` blacklist (prevents amnesia repeats)
   * - Strips rejected draft prose (breaks LLM anchoring inertia)
   * - Immediately triggers a fresh Brain replan (and atomically restores the pre-strip board if the API call fails!)
   */
  public async rejectAndReplan(reason: string): Promise<boolean> {
    this.ensureActiveChatSynced();
    const startBindingKey = this.state.chatBindingKey;
    const startDeletionEpoch = this.swipeDeletionEpoch;
    const startRequestEpoch = this.requestEpoch;
    const preProbe = this.probeLiveChatTimeline({
      extractLatestAssistantProse: true,
      checkExplicitDirectorNote: true,
    });
    const floor = Math.max(0, preProbe.lastFloor);
    const baseAssistantSnap = buildAssistantTimelineSnapshot(preProbe.latestAssistant);
    const fallbackMacro = JSON.parse(
      JSON.stringify(this.state.macro)
    ) as NdeV5State["macro"];

    const prevPitchForAvoidance = this.state.macro.directorPitch || "";
    this.state = recordRejectedDraft(this.state, reason, floor);
    this.state.sessionMeta = recordStrongAvoidance(
      this.state.sessionMeta,
      floor,
      reason,
      prevPitchForAvoidance
    );
    const recordedDrafts = JSON.parse(
      JSON.stringify(this.state.macro.rejectedDrafts || [])
    ) as NdeV5State["macro"]["rejectedDrafts"];

    this.statusBanner = "🔄 已记入退回黑名单并剥离旧稿，正在重编…";
    this.persistState();
    this.syncBridgeToTavern(preProbe.hasExplicitDirectorNote);
    this.emit();

    // Route opening-turn reject (no prior vault/milestones/planted traces/facts after stripping)
    // back to brain_init (with rejected-replan slot) so Init never leaks Tick-only fields.
    const hasEarlierMacroHistory = Boolean(
      this.state.macro.backstageVault.trim() ||
        (this.state.macro.coldMilestones || []).length > 0 ||
        (this.state.macro.plantedTraces || []).length > 0 ||
        (this.state.micro.recentFacts || []).length > 0
    );
    const replanKind =
      this.state.macro.initialized && hasEarlierMacroHistory ? "brain_tick" : "brain_init";
    const ok = await this.runBrain(
      replanKind,
      true,
      `玩家打回旧草案重编：${reason}`
    );

    if (!ok && this.requestEpoch === startRequestEpoch && this.state.chatBindingKey === startBindingKey &&
        this.swipeDeletionEpoch === startDeletionEpoch && this.resolveLiveChatIdentity().bindingKey === startBindingKey) {
      const postProbe = this.probeLiveChatTimeline({
        extractLatestAssistantProse: true,
        checkExplicitDirectorNote: true,
      });
      const postFloor = Math.max(0, postProbe.lastFloor);
      const postAssistantSnap = buildAssistantTimelineSnapshot(postProbe.latestAssistant);
      const timelineChanged =
        this.state.micro.lastSyncedFloor > floor ||
        this.state.macro.lastBrainFloor > floor ||
        hasAssistantTimelineRewritten(baseAssistantSnap, postAssistantSnap, floor, postFloor);
      if (timelineChanged) {
        // Timeline deleted/swiped during rejected replan: keep the rolled-back branch intact, never overwrite with stale floor snapshot
        this.emit();
        return ok;
      }
      // Atomic rollback on API/parse failure or same-floor manual abort: restore previous macro board
      // so the player isn't left with an empty board, while preserving the rejection reason.
      this.state.macro = {
        ...fallbackMacro,
        rejectedDrafts: recordedDrafts,
        pendingRejectedReplan: true,
      };
      this.persistState();
      this.syncBridgeToTavern(postProbe.hasExplicitDirectorNote);
      this.emit();
    }

    return ok;
  }

  private auditForReply(floor: number) {
    const trace = this.state.d0AuditTrail || [];
    // Newest generation first, including same-floor retries. Some hosts
    // append the user row after GENERATION_STARTED without a message_sent.
    const active = trace.find(e => e.generationId === this.activeGenerationAuditId);
    if (active && !active.syncOutcome && active.genType === "normal" &&
        active.floor === floor - 1 && this.host.getSTContext()?.chat?.[floor - 1]?.is_user) {
      return active;
    }
    return trace.find(e => e.floor === floor);
  }

  public async runMicroSync(manual = false): Promise<boolean> {
    if (this.disposed) return false;
    this.ensureActiveChatSynced();
    const clearedWaitBanner = this.clearPendingPostReceiveTimer(true);
    if (!this.state.macro.initialized) {
      if (manual) {
        this.statusBanner = "尚未开卷解码，请先执行开卷解码";
        this.emit();
      } else if (clearedWaitBanner) {
        this.emit();
      }
      return false;
    }

    const meter = this.requestMeter("sync", manual);
    if (!meter.ownsChat()) {
      this.statusBanner = "聊天身份尚未就绪，场记未请求模型。";
      this.emit();
      return false;
    }
    const ctrl = this.createTaskController("sync");
    let hCtx: Awaited<ReturnType<typeof this.harvestCurrentContext>>;
    let latest: NonNullable<HarvestedContext["latestAssistantTurn"]>;
    let sig = "";
    let normProse = "";
    let normProseLen = 0;
    let baseFloor = 0;
    let baseAssistantSnap: AssistantTurnTimelineSnapshot | null = null;
    let watched: ReturnType<NdeV5Orchestrator["watchTurn"]>;
    let isNewAssistantFloor = false;
    let missedAssistantFloors: number[] = [];
    let hasNewWb = false;
    let reviewedChoice: Ticket | undefined;
    let requestedExcerpts: boolean | undefined;
    let excerpts: DraftExcerpts | undefined;
    let prepareAhead = false;
    const offeredPremises = new Map<string, string>();
    let stagedShownIds: string[] = [];
    let auditId: string | undefined;
    let review: LateIdeas | undefined;
    let pendingInitCtrl: { sig: string; titles: string[]; skeleton: string } | null = null;
    let wakeupOpts: {
      isBlankOrMinimalCard: boolean;
      assistantTurnCount: number;
      controllerChanged: boolean;
      controllerChangeReason: string;
    };
    let systemPrompt = "";
    let userPrompt = "";
    const profile = this.apiSettings.sync;
    let res: Awaited<ReturnType<typeof callLlmApi>>;
    let earlyReturnEmit = clearedWaitBanner;
    let stage = "读取聊天上下文";
    let slowRead: ReturnType<typeof setTimeout> | undefined;
    const current = () => !ctrl.signal.aborted && meter.ownsChat() &&
      this.activeControllers.get("sync") === ctrl;
    // Report a slow host read without imposing a deadline on the player or the model.
    const onStage = (next: string) => {
      stage = next;
      if (!manual) return;
      clearTimeout(slowRead);
      slowRead = setTimeout(() => {
        if (!current() || meter.sent) return;
        this.statusBanner = `⚡ 场记正在${stage}，尚未请求模型…`;
        this.emit();
      }, 1500);
    };

    try {
      if (manual) {
        this.statusBanner = "⚡ 正在读取上下文，准备快速核销…";
        this.emit();
        await this.yieldMacrotask();
        if (ctrl.signal.aborted) {
          earlyReturnEmit = true;
          return false;
        }
      }
      // Sync only inspects recent prose + onstage sparks; skip external memory bridge and XML tag discovery for low per-turn overhead
      hCtx = await this.harvestCurrentContext(false, false, "", {
        skipTagDetection: true,
        scopeUserToReply: true,
        signal: ctrl.signal,
        onStage,
      });
      if (!current()) {
        earlyReturnEmit = true;
        return false;
      }
      if (hCtx.isBypassMode && !manual) return false;
      // Hiding the settled reply can expose an older one. Only a real rollback
      // may move the ledger back. Same-floor Continue and manual retries are valid.
      if (!hCtx.latestAssistantTurn || hCtx.latestAssistantTurn.floor < this.state.micro.lastSyncedFloor) {
        if (manual) {
          this.statusBanner = "最近没有可结算的角色回复，场记未请求模型。";
          earlyReturnEmit = true;
        }
        return false;
      }
      stage = "核对楼层和当前进度";
      latest = hCtx.latestAssistantTurn;
      if (!manual) {
        const liveChat = this.host.getSTContext()?.chat;
        const rawLatest =
          Array.isArray(liveChat) && latest.floor >= 0
            ? String((liveChat[latest.floor] as RawChatMessage | undefined)?.mes || "")
            : latest.proseExcerpt;
        if (isPureApiErrorPlaceholder(rawLatest, latest.proseExcerpt)) {
          this.statusBanner =
            "🛡️ 检测到最新回复为纯 API 报错/空占位，已自动跳过核销并保留原楼层进度";
          earlyReturnEmit = true;
          return false;
        }
      }

      normProse = normalizeProseForTimelineGuard(latest.proseExcerpt);
      normProseLen =
        typeof latest.cleanProseLength === "number" ? latest.cleanProseLength : normProse.length;
      const proseHash = hashSimple(normProse);
      sig = `${hCtx.chatBindingKey}::F${latest.floor}::S${latest.swipeId}::H${proseHash}::L${normProseLen}`;
      if (!manual && (sig === this.lastSyncedSignature || sig === this.lastFailedSyncSignature)) {
        return false;
      }

      const cb = checkCircuitBreaker(this.state, this.apiSettings.maxCallsPerMinute);
      if (!cb.allowed && !manual) {
        meter.note(latest.floor, "未发出，" + cb.reason, true);
        this.statusBanner = cb.reason;
        earlyReturnEmit = true;
        return false;
      }

      const preSyncFloor = this.state.micro.lastSyncedFloor;
      const catchupBaselineFloor =
        preSyncFloor >= 0
          ? preSyncFloor
          : this.state.macro.initialized && this.state.macro.lastBrainFloor >= 0
            ? this.state.macro.lastBrainFloor
            : -1;
      isNewAssistantFloor = latest.floor > preSyncFloor;
      if (catchupBaselineFloor >= 0 && latest.floor > catchupBaselineFloor) {
        const seenMissed = new Set<number>();
        for (const turn of hCtx.recentTurns || []) {
          if (
            turn.role === "assistant" &&
            turn.floor > catchupBaselineFloor &&
            turn.floor < latest.floor
          ) {
            seenMissed.add(turn.floor);
          }
        }
        missedAssistantFloors = Array.from(seenMissed).sort((a, b) => a - b);
      }

      // The live preview can change after dispatch. An empty delivery is
      // meaningful, and without a generation record we cannot claim a show.
      const delivery = this.auditForReply(latest.floor);
      auditId = delivery?.generationId;
      if (isNewAssistantFloor && delivery?.injectedIds?.length) {
        stagedShownIds = [...delivery.injectedIds];
      }
      let promptState =
        stagedShownIds.length > 0
          ? incrementShownSparks(this.state, stagedShownIds, latest.floor)
          : this.state;

      const prevKeys = new Set(this.state.micro.activatedWorldbookKeys || []);
      hasNewWb = hCtx.activeWorldbookKeys.some((k) => !prevKeys.has(k));

      const nextCtrlSig = hCtx.controllerRenderSig || "";
      const nextCtrlTitles = hCtx.controllerActiveTitles || [];
      const nextCtrlSkeleton = hCtx.controllerRenderSkeleton || "";
      const prevCtrlSig = this.state.micro.lastControllerRenderSig || "";
      const prevCtrlTitles = this.state.micro.lastControllerTitles || [];
      const prevCtrlSkeleton = this.state.micro.lastControllerSkeleton || "";
      let controllerChanged = false;
      let controllerChangeReason = "";
      if (nextCtrlSig && !prevCtrlSig) {
        pendingInitCtrl = {
          sig: nextCtrlSig,
          titles: nextCtrlTitles,
          skeleton: nextCtrlSkeleton,
        };
      } else if (prevCtrlSig && nextCtrlSig && nextCtrlSig !== prevCtrlSig) {
        const removed = prevCtrlTitles.filter((t) => !nextCtrlTitles.includes(t));
        const added = nextCtrlTitles.filter((t) => !prevCtrlTitles.includes(t));
        if (removed.length > 0 && added.length > 0) {
          controllerChanged = true;
          controllerChangeReason = `动态世界书阶段/路线切换：${removed.slice(0, 3).join("、")} → ${added.slice(0, 3).join("、")}`;
        } else if (added.length > 0) {
          controllerChanged = true;
          controllerChangeReason = `动态世界书新增生效词条：${added.slice(0, 3).join("、")}`;
        } else if (removed.length > 0) {
          controllerChanged = true;
          controllerChangeReason = `动态世界书移出生效词条：${removed.slice(0, 3).join("、")}`;
        } else {
          // Titles unchanged: only pierce cooldown when normalized skeleton similarity drops below 0.75
          // (true inline if/else branch switch), ignoring minor inline label/status tweaks.
          const sim =
            prevCtrlSkeleton && nextCtrlSkeleton
              ? computeTextBigramSimilarity(prevCtrlSkeleton, nextCtrlSkeleton)
              : 0;
          if (sim < 0.75) {
            controllerChanged = true;
            controllerChangeReason = "动态世界书控制器生效分支发生切换，唤醒总编剧同步重编";
          }
        }
      }

      wakeupOpts = {
        isBlankOrMinimalCard: hCtx.isBlankOrMinimalCard,
        assistantTurnCount: hCtx.assistantTurnCount,
        controllerChanged,
        controllerChangeReason,
      };

      baseFloor = latest.floor;
      watched = this.watchTurn(hCtx);
      baseAssistantSnap = buildAssistantTimelineSnapshot(latest);
      this.statusBanner = "⚡ 正在快速核销本轮事实与火种…";
      this.emit();

      stage = "准备场记请求";
      if (controllerChanged || hasNewWb) this.lateIdeas = undefined;
      const projected = reviewLateIdeas(promptState, this.lateIdeas);
      if (projected !== promptState) review = this.lateIdeas;
      else this.lateIdeas = undefined;
      promptState = projected;
      ({ systemPrompt, userPrompt, reviewedChoice, requestedExcerpts } = buildSyncPrompt(hCtx, promptState, {
        // Only a route/stage change already mandates a fresh plan here.
        // An ordinary lorebook hit may be held by cooldown or a quiet scene.
        changingWorld: !manual && isNewAssistantFloor && this.apiSettings.brainTriggerMode === "auto" && controllerChanged,
        offeredPremises,
        offerPreparation: !manual && this.apiSettings.brainTriggerMode === "auto" && !controllerChanged && !hasNewWb,
        d0PressureMode: this.getEffectiveD0PressureMode().mode,
        d0RespectClimaxBlank: this.apiSettings.d0RespectClimaxBlank,
        d0MaxPlotSparks: this.apiSettings.d0MaxPlotSparks,
        rhythmProfile: this.getEffectiveRhythmProfile().profile,
        narrativeProfile: this.getEffectiveNarrativeProfile().profile,
        missedAssistantFloors,
        quotedReplies:watched.quotedReplies,
      }));
      for (const anchor of reviewedChoice?.anchors ?? []) for (const n of anchor.refs) watched.strict.add(n);
      clearTimeout(slowRead);
      if (!current()) return false;
      res = await callLlmApi({
        onDispatch: tokens => meter.dispatch(ctrl, baseFloor, tokens, watched, missedAssistantFloors),
        profile,
        systemPrompt,
        userPrompt,
        chatSessionId: this.state.chatSessionId,
        expectJson: true,
        signal: ctrl.signal,
        fetchImpl: this.host.fetchImpl,
        stGenerateRaw: this.host.generateRaw,
      });
    } catch (error) {
      // A rejected harvest used to leave the reading toast visible after the
      // controller was released. Never print host data or replace a newer task.
      if (current()) {
        const kind = error instanceof TypeError ? "TypeError" : error instanceof RangeError ? "RangeError" :
          error instanceof SyntaxError ? "SyntaxError" : "Error";
        this.statusBanner = meter.sent
          ? `❌ 场记请求异常（${kind}），请先核对接口记录。`
          : `❌ 场记${stage}失败（${kind}），未请求模型。可手动重试。`;
        meter.note(this.resolveLiveChatIdentity().lastFloor,
          meter.sent ? "请求异常，请核对接口记录" : "读取或组装上下文失败，未请求模型", true);
        earlyReturnEmit = true;
      }
      return false;
    } finally {
      clearTimeout(slowRead);
      const prevBusy = this.busyKind;
      this.releaseTaskController("sync", ctrl);
      if (earlyReturnEmit || prevBusy !== this.busyKind) {
        this.emit();
      }
    }

    if (!ctrl.signal.aborted) this.ensureActiveChatSynced({ skipSwipeReconcile: true });
    if (!meter.finish(ctrl, baseFloor, res)) {
      this.emit();
      return false;
    }

    // Timeline rewind / base-floor swipe race guard: if user deleted floors or swiped/rerolled
    // while Sync was in flight, discard stale sync output instead of overwriting rolled-back state!
    // Uses normalized prose similarity instead of rawLength so MVU extra-model / 柏宝绘 post-edits never false-trigger.
    const postProbe = this.probeLiveChatTimeline({
      extractLatestAssistantProse: true,
      checkExplicitDirectorNote: true,
    });
    const postFloor = Math.max(0, postProbe.lastFloor);
    const postAssistantSnap = buildAssistantTimelineSnapshot(postProbe.latestAssistant);
    const baseWasTruncatedShell = /^\[本轮正文未产出/.test(latest.proseExcerpt || "");
    const changed = watched.inspect();
    if (changed) {
      meter.discard(baseFloor, "输入或选本已变化（" + changed + "），旧回包作废，未结算，未判断唤醒");
      this.statusBanner = "已跳过基于修改前发言的后台回包，未自动重发。";
      this.syncBridgeToTavern(postProbe.hasExplicitDirectorNote);
      this.emit();
      return false;
    }
    if (hasAssistantTimelineRewritten(baseAssistantSnap, postAssistantSnap, baseFloor, postFloor)) {
      const isSameFloorInPlaceEdit =
        Boolean(baseAssistantSnap && postAssistantSnap) &&
        baseFloor === postFloor &&
        baseAssistantSnap!.floor === postAssistantSnap!.floor &&
        baseAssistantSnap!.swipeId === postAssistantSnap!.swipeId;
      if (isSameFloorInPlaceEdit && postProbe.latestAssistant) {
        const postIsRealProse =
          !/^\[本轮正文未产出/.test(postProbe.latestAssistant.proseExcerpt || "") &&
          postProbe.latestAssistant.cleanProseLength >= 10;
        const grewViaContinue =
          postProbe.latestAssistant.cleanProseLength >= normProseLen + 60 ||
          (baseWasTruncatedShell && postIsRealProse);
        this.lastFailedSyncSnap = {
          floor: baseAssistantSnap!.floor,
          swipeId: baseAssistantSnap!.swipeId,
          normLen: baseWasTruncatedShell ? 0 : normProseLen,
          hadTruncatedShell: baseWasTruncatedShell,
        };
        if (grewViaContinue) {
          this.pendingContinueRefresh = {
            chatBindingKey: this.state.chatBindingKey,
            msgIdx: postAssistantSnap!.floor,
          };
          this.schedulePendingContinueFlush();
        }
      }
      meter.discard(baseFloor, "分支已变化，旧回包作废，未结算，未判断唤醒");
      this.statusBanner = "🛡️ 核销期间检测到删楼或重Roll切换了时间线，已自动丢弃旧分支结果";
      this.syncBridgeToTavern(postProbe.hasExplicitDirectorNote);
      this.emit();
      return false;
    }

    if (stagedShownIds.length > 0) {
      this.state = incrementShownSparks(this.state, stagedShownIds, latest.floor);
    }
    this.state.micro.activatedWorldbookKeys = hCtx.activeWorldbookKeys;
    this.state.micro.mvuSnapshot = hCtx.mvuSnapshot;
    if (pendingInitCtrl && !this.state.micro.lastControllerRenderSig) {
      this.state.micro.lastControllerRenderSig = pendingInitCtrl.sig;
      this.state.micro.lastControllerTitles = pendingInitCtrl.titles;
      this.state.micro.lastControllerSkeleton = pendingInitCtrl.skeleton;
    }

    let syncLogErrorKind: DebugRunRecord["errorKind"];
    let syncLogErrorDetail: string | undefined = res.error;
    if (review !== this.lateIdeas) review = undefined;
    const knownSparkIds = reviewLateIdeas(this.state, review).macro.sparks
      .filter((s) => s.status === "available")
      .map((s) => s.id);
    const syncValidation =
      res.ok && res.parsedJson
        ? validateAndSanitizeSyncResult(res.parsedJson, {
            finishReason: res.finishReason,
            knownSparkIds,
          })
        : { ok: false as const, errorKind: res.errorKind, reason: res.error };
    const syncCommitted = Boolean(res.ok && syncValidation.ok && syncValidation.value);

    if (syncCommitted && syncValidation.value) {
      const syncObj = syncValidation.value;
      const branchSig = computeBranchSig({
        chatBindingKey: hCtx.chatBindingKey,
        floor: latest.floor,
        swipeId: latest.swipeId,
        proseAnchor: normProse,
      });
      let coveredMissedFloors: number[] = [];
      let uncoveredMissedFloors: number[] = [];
      const allowedCatchupFloors: Array<{
        floor: number;
        swipeId: number;
        branchSig: string;
        prose: string;
        wasTruncated: boolean;
      }> = [];
      if (missedAssistantFloors.length > 0) {
        const assistantTurns = (hCtx.recentTurns || []).filter((t) => t.role === "assistant");
        const catchup = selectCatchupMissedFloors(
          assistantTurns,
          missedAssistantFloors,
          latest.floor
        );
        coveredMissedFloors = catchup.coveredFloors;
        uncoveredMissedFloors = catchup.uncoveredFloors;
        const turnByFloor = new Map(assistantTurns.map((t) => [t.floor, t]));
        for (const mf of catchup.coveredFloors) {
          const turn = turnByFloor.get(mf);
          if (!turn) continue;
          allowedCatchupFloors.push({
            floor: turn.floor,
            swipeId: turn.swipeId,
            branchSig: computeBranchSig({
              chatBindingKey: hCtx.chatBindingKey,
              floor: turn.floor,
              swipeId: turn.swipeId,
              proseAnchor: normalizeProseForTimelineGuard(turn.proseExcerpt),
            }),
            prose: turn.proseExcerpt,
            wasTruncated: Boolean(turn.wasTruncated),
          });
        }
      }
      const settlement = reviewLateIdeas(this.state, review, syncObj);
      if (review) this.lateIdeas = undefined;
      const applied = applySyncResult(
        settlement,
        syncObj,
        latest.floor,
        latest.swipeId,
        this.apiSettings.brainCooldownTurns,
        {
          d0PressureMode: this.getEffectiveD0PressureMode().mode,
          d0RespectClimaxBlank: this.apiSettings.d0RespectClimaxBlank,
          d0MaxPlotSparks: this.apiSettings.d0MaxPlotSparks,
          branchSig,
          allowedCatchupFloors,
          offeredPremises,
          reviewedChoice,
          replyAuditId: isNewAssistantFloor && auditId && auditId === this.activeGenerationAuditId
            ? auditId : undefined,
          replyInputFloors: hCtx.replyInputFloors,
          hasReplyInputText: Boolean(hCtx.latestUserText?.trim()),
          floorProse: latest.proseExcerpt,
          floorProseTruncated: Boolean(latest.wasTruncated),
          uncoveredMissedFloors,
          hasExplicitDirectorNote: hCtx.hasExplicitDirectorNote,
          playerName: hCtx.userName,
        }
      );
      this.lastSyncedSignature = sig;
      this.lastFailedSyncSignature = "";
      this.lastFailedSyncSnap = null;
      this.lastSyncedProseByFloor.set(latest.floor, {
        swipeId: latest.swipeId,
        normLen: baseWasTruncatedShell ? 0 : normProseLen,
        hadTruncatedShell: baseWasTruncatedShell,
      });
      if (this.lastSyncedProseByFloor.size > 10) {
        const oldestKey = this.lastSyncedProseByFloor.keys().next().value;
        if (typeof oldestKey === "number") this.lastSyncedProseByFloor.delete(oldestKey);
      }
      if (coveredMissedFloors.length > 0) {
        applied.state.micro.missedSyncFloors = Array.from(
          new Set([...(applied.state.micro.missedSyncFloors || []), ...coveredMissedFloors])
        )
          .sort((a, b) => a - b)
          .slice(-8);
      }
      if (uncoveredMissedFloors.length > 0) {
        applied.state.micro.unrecoveredMissedFloors = Array.from(
          new Set([
            ...(applied.state.micro.unrecoveredMissedFloors || []),
            ...uncoveredMissedFloors,
          ])
        )
          .sort((a, b) => a - b)
          .slice(-8);
      }
      const settled = applied.state;
      const micro = settled.micro;
      if (requestedExcerpts) {
        excerpts = draftExcerpts(offeredPremises, (res.parsedJson as { carry?: unknown })?.carry);
        handBackUnopened(settled, offeredPremises, excerpts, settlement);
      }
      prepareAhead = !manual && isNewAssistantFloor && !!reviewedChoice?.ongoingIds?.length &&
        !wakeupOpts.controllerChanged && !hasNewWb && !this.state.micro.staleOnstageDirection &&
        !this.state.micro.pendingTopologyChange && !hasUnappliedDirectiveChange(settled) &&
        syncObj.next_stage_mode === "replan_now" && syncObj.scene_shifted === false &&
        micro.lastPartnerWakeDecision === "soft" && !micro.pendingTopologyChange &&
        sharedPlay(settled, hCtx, settled.macro.funnel).some(id => reviewedChoice?.ongoingIds?.includes(id));
      if (prepareAhead) {
        micro.staleOnstageDirection = false;
        micro.nextD0ReasonCode = "live_scene_continue";
        micro.nextD0Reason = "现场仍在续演，其他机会按原条件候场";
        if (this.apiSettings.brainTriggerMode !== "auto") {
          micro.lastPartnerWakeDecision = "no";
          micro.lastPartnerWakeReason = "";
        }
      }
      // The answer may report a shift AND choose to continue the scene.
      // Count what was available to that request, never admit a card
      // just because Sync saw it. Later shifts invalidate this receipt.
      if (syncObj.scene_shifted || wakeupOpts.controllerChanged || hasNewWb) delete micro.lateReview;
      if (review?.supply && isNewAssistantFloor && !wakeupOpts.controllerChanged && !hasNewWb &&
          !micro.staleOnstageDirection && micro.lastPartnerWakeDecision === "no" &&
          canReview(this.state, review) && settled.macro.funnel?.mode !== "directed") {
        micro.lateReview = { turn: micro.turnsSinceBrain, ...review.supply, baseFloor: review.baseFloor };
      }
      if (!manual && isNewAssistantFloor && this.apiSettings.brainTriggerMode === "auto" &&
          !wakeupOpts.controllerChanged && !hasNewWb && newPlaySinceDraft(settled, hCtx)) {
        delete micro.lateReview;
        prepareAhead = true;
      }
      if (watched.page) micro.settledPage = watched.page;
      else delete micro.settledPage;
      this.state = saveFloorCheckpoint(applied.state, latest.floor, latest.swipeId);
      this.notifyReader(() => hooks.settled?.(this.session, latest.floor));
      if (Array.isArray(this.state.d0AuditTrail) && this.state.d0AuditTrail.length > 0) {
        const linkedAudit = this.state.d0AuditTrail.find(e => e.generationId === auditId);
        if (linkedAudit) {
          linkedAudit.floor = latest.floor;
          const rawProseExcerpt = String(latest.proseExcerpt || "").trim();
          const proseExcerpt =
            rawProseExcerpt.length > 320 ? `${rawProseExcerpt.slice(0, 320)}…` : rawProseExcerpt;
          linkedAudit.syncOutcome = {
            ok: true,
            floor: latest.floor,
            swipeId: latest.swipeId,
            consumedIds: applied.settledIds,
            expiredIds: applied.retiredColdIds,
            nextStageMode: syncObj.next_stage_mode,
            factLine: typeof syncObj.fact_line === "string" ? syncObj.fact_line : "",
            ...(proseExcerpt ? { proseExcerpt } : {}),
          };
        }
        if (this.activeGenerationAuditId === auditId) this.activeGenerationAuditId = "";
      }
      const retiredNote =
        applied.retiredColdIds.length > 0
          ? `（已清理过窗切口 ${applied.retiredColdIds.length} 条）`
          : "";
      const catchupNote =
        coveredMissedFloors.length > 0
          ? `（含 ${coveredMissedFloors.map((f) => `F${f}`).join("、")} 补核销）`
          : "";
      this.statusBanner = `✅ F${latest.floor} 核销完成${retiredNote}${catchupNote}`;
    } else {
      // Intentional quiet degradation on Sync failure / invalid schema / truncated JSON:
      // NEVER advance `lastSyncedFloor` on failed Sync — keep it at the last successful floor so
      // the next turn detects the gap and triggers catch-up reconciliation instead of silently losing
      // an entire floor! Guard against infinite same-floor retries via `lastFailedSyncSignature`.
      this.lastFailedSyncSignature = sig;
      this.lastFailedSyncSnap = {
        floor: latest.floor,
        swipeId: latest.swipeId,
        normLen: baseWasTruncatedShell ? 0 : normProseLen,
        hadTruncatedShell: baseWasTruncatedShell,
      };
      const prevCounted =
        typeof this.state.micro.lastTurnCountedFloor === "number"
          ? this.state.micro.lastTurnCountedFloor
          : this.state.micro.lastSyncedFloor;
      if (isNewAssistantFloor && latest.floor > prevCounted) {
        this.state.micro.turnsSinceBrain += 1;
        this.state.micro.lastTurnCountedFloor = latest.floor;
      }
      if (hasUnappliedDirectiveChange(this.state)) {
        this.state.micro.nextD0Action = "keep_blank";
        this.state.micro.nextD0PickIds = [];
        this.state.micro.nextD0PickId = "";
        this.state.micro.nextD0Reason = "新钉板方向待重编，暂缓旧切口";
        this.state.micro.nextD0ReasonCode = "directive_freeze";
        this.state.micro.nextDecelerateLens = undefined;
        this.state.micro.nextNonEventAnchor = undefined;
        this.state.micro.nextDecelerateReason = undefined;
      } else if (
        isNewAssistantFloor ||
        this.state.micro.nextD0Action === "pick" ||
        this.state.micro.nextD0Action === "decelerate"
      ) {
        this.state.micro.nextD0Action = "auto";
        this.state.micro.nextD0PickIds = [];
        this.state.micro.nextD0PickId = "";
        this.state.micro.nextD0Reason = "";
        this.state.micro.nextD0ReasonCode = undefined;
        this.state.micro.nextDecelerateLens = undefined;
        this.state.micro.nextNonEventAnchor = undefined;
        this.state.micro.nextDecelerateReason = undefined;
      }
      this.state.micro.lastD0Pressure = "subtle";
      this.state.micro.lastD0PressureReason = "";
      syncLogErrorDetail = syncValidation.reason || res.error || "解析失败";
      syncLogErrorKind =
        syncValidation.errorKind ||
        res.errorKind ||
        classifyLlmErrorKind({
          finishReason: res.finishReason,
          rawText: res.cleanText || res.rawText,
          thinking: res.thinking,
          error: syncLogErrorDetail,
          expectJson: true,
          parsedJson: res.parsedJson,
        }) ||
        "parse_failed";
      if (Array.isArray(this.state.d0AuditTrail) && this.state.d0AuditTrail.length > 0) {
        const linkedAudit = this.state.d0AuditTrail.find(e => e.generationId === auditId);
        if (linkedAudit) {
          linkedAudit.floor = latest.floor;
          const rawProseExcerpt = String(latest.proseExcerpt || "").trim();
          const proseExcerpt =
            rawProseExcerpt.length > 320 ? `${rawProseExcerpt.slice(0, 320)}…` : rawProseExcerpt;
          linkedAudit.syncOutcome = {
            ok: false,
            floor: latest.floor,
            swipeId: latest.swipeId,
            consumedIds: [],
            expiredIds: [],
            ...(proseExcerpt ? { proseExcerpt } : {}),
            errorKind: syncLogErrorKind,
            error: syncLogErrorDetail,
          };
        }
        if (this.activeGenerationAuditId === auditId) this.activeGenerationAuditId = "";
      }
      this.statusBanner =
        syncLogErrorKind === "safety_refusal"
          ? "🛡️ 核销触发安全审查拒绝，已降级放行不影响正文继续"
          : `⚠️ 核销降级（${syncLogErrorDetail}），不影响正文继续`;
    }

    this.pushDebugLog({
      id: `DBG_${Date.now().toString(36)}`,
      kind: "sync",
      timestamp: Date.now(),
      floor: latest.floor,
      provider: profile.provider,
      model: profile.model || profile.provider,
      durationMs: res.durationMs,
      ok: syncCommitted,
      error: syncCommitted ? undefined : syncLogErrorDetail,
      ...(syncLogErrorKind ? { errorKind: syncLogErrorKind } : {}),
      ...(res.finishReason ? { finishReason: res.finishReason } : {}),
      estPromptTokens: res.estPromptTokens,
      estCompletionTokens: res.estCompletionTokens,
      systemPromptPreview: systemPrompt.slice(0, 1000),
      userPromptPreview: userPrompt.slice(0, 1400),
      rawResponsePreview:
        res.rawText.length > 8_000
          ? `${res.rawText.slice(0, 8_000)}\n\n... [仅日志预览省略剩余 ${res.rawText.length - 8_000} 字，实际数据完整保存，总计 ${res.rawText.length} 字]`
          : res.rawText,
      thinkingPreview:
        res.thinking.length > 4_000
          ? `${res.thinking.slice(0, 4_000)}\n\n... [仅日志预览省略剩余 ${res.thinking.length - 4_000} 字，实际数据完整保存，总计 ${res.thinking.length} 字]`
          : res.thinking,
    });

    const directiveBackoff = this.getDirectiveReplanBackoffState(latest.floor);
    const wake = evaluateBrainWakeup(this.state, this.apiSettings, latest.floor, hasNewWb, {
      ...wakeupOpts,
      directiveAutoRetryInBackoff: directiveBackoff.inBackoff,
    });
    // A proposal delivered while Sync was already in flight was never in
    // its prompt. Give the next ordinary Sync a chance to consider it.
    if (this.lateIdeas && (hasNewWb || wakeupOpts.controllerChanged ||
        reviewLateIdeas(this.state, this.lateIdeas) === this.state)) this.lateIdeas = undefined;
    // A newer received reply already has its own debounce/rewrite wait.
    // Let it settle before running Brain, which clears the pending timer.
    const queued = this.swipeDebounceTimer !== null && (postAssistantSnap?.floor ?? -1) > latest.floor;
    const brainBusy = this.activeControllers.has("brain") || this.activeBrainFloor !== null;
    const shouldRequest = wake.shouldWake && wake.kind !== "none" && !queued && !this.lateIdeas && !brainBusy;
    const decision = queued ? "新回复正在等待场记，结算后再判断"
      : this.lateIdeas ? "等待下一次场记核对迟稿"
      : !wake.shouldWake || wake.kind === "none" ? wake.reason
      : brainBusy ? "总编剧正在处理上一次请求" : "建议唤醒总编剧";
    meter.note(latest.floor, (syncCommitted ? "已结算" : "未结算，请看运行记录") + " · " + decision);
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
    if (shouldRequest && wake.kind !== "none" && meter.ownsChat()) {
      void this.runBrain(wake.kind, false, wake.reason, prepareAhead ? latest.floor : undefined,
        syncCommitted && wake.kind === "brain_tick" ? excerpts : undefined);
    }
    return syncCommitted;
  }

  public async sendWritersRoomMessage(question: string): Promise<void> {
    if (this.disposed) return;
    this.ensureActiveChatSynced();
    if (this.busyKind) return;
    const clean = question.trim();
    if (!clean) return;

    const startBindingKey = this.state.chatBindingKey;
    const startEpoch = this.writersRoomEpoch;
    this.state.writersRoom.push({
      id: `WR_U_${Date.now().toString(36)}`,
      role: "user",
      content: clean,
      timestamp: Date.now(),
    });
    const ctrl = this.createTaskController("writers");
    this.statusBanner = "💬 编剧圆桌思考中…";
    this.emit();
    await this.yieldMacrotask();
    if (ctrl.signal.aborted) {
      this.releaseTaskController("writers", ctrl);
      this.persistState();
      this.emit();
      return;
    }

    const hCtx = await this.harvestCurrentContext(true, true, clean);
    if (ctrl.signal.aborted) {
      this.releaseTaskController("writers", ctrl);
      this.persistState();
      this.emit();
      return;
    }
    const enabledDirectivesSnapshot = (this.state.directives || []).filter((d) => d.enabled);
    const { systemPrompt, userPrompt } = buildWritersRoomPrompt(hCtx, this.state, clean, {
      narrativeProfile: this.getEffectiveNarrativeProfile().profile,
    });
    const profile = this.apiSettings.brain;

    const res = await callLlmApi({
      profile,
      systemPrompt,
      userPrompt,
      chatSessionId: this.state.chatSessionId,
      expectJson: false,
      signal: ctrl.signal,
      fetchImpl: this.host.fetchImpl,
      stGenerateRaw: this.host.generateRaw,
    });

    this.releaseTaskController("writers", ctrl);
    this.ensureActiveChatSynced();
    if (res.aborted || ctrl.signal.aborted) {
      this.persistState();
      this.emit();
      return;
    }
    if (this.state.chatBindingKey !== startBindingKey || this.writersRoomEpoch !== startEpoch) {
      this.emit();
      return;
    }

    this.state = recordApiUsage(
      this.state,
      "writers_room",
      res.estPromptTokens,
      res.estCompletionTokens
    );

    if (res.ok) {
      this.state.micro.externalMemorySources = hCtx.externalMemorySources || [];
      const proposals: Array<{
        id: string;
        text: string;
        adopted?: boolean;
        replacesDirectiveIndices?: number[];
        replacesDirectiveIds?: string[];
      }> = [];
      const l3Suggestions: Array<{
        kind: "tone" | "focus";
        id: NarrativeToneId | NarrativeFocusId;
        label: string;
        applied?: boolean;
      }> = [];
      const currentEffNarrative = this.getEffectiveNarrativeProfile().profile;
      const validToneIds = new Set<string>([
        "light_humor",
        "slow_healing",
        "grounded_deep",
        "dark_pressure",
      ]);
      const validFocusIds = new Set<string>([
        "intimacy",
        "social_depth",
        "scheme_tactics",
        "mystery_loop",
      ]);
      const parsedDirected = parseDirectedDraftFromWritersRoom(res.cleanText);
      const bodyLines: string[] = [];
      for (const line of parsedDirected.bodyText.split("\n")) {
        const l3m = line.match(/^\s*\[SUGGEST_L3\]\s*([a-z_]+)/i);
        if (l3m && l3m[1]) {
          const rawId = l3m[1].trim().toLowerCase();
          if (
            validToneIds.has(rawId) &&
            currentEffNarrative.tone !== rawId &&
            !l3Suggestions.some((s) => s.id === rawId) &&
            l3Suggestions.length < 2
          ) {
            const toneId = rawId as Exclude<NarrativeToneId, "auto">;
            l3Suggestions.push({
              kind: "tone",
              id: toneId,
              label: `基调 · ${NARRATIVE_TONE_LABELS[toneId]}`,
            });
          } else if (
            validFocusIds.has(rawId) &&
            !currentEffNarrative.focuses.includes(rawId as NarrativeFocusId) &&
            !l3Suggestions.some((s) => s.id === rawId) &&
            l3Suggestions.length < 2
          ) {
            const focusId = rawId as NarrativeFocusId;
            l3Suggestions.push({
              kind: "focus",
              id: focusId,
              label: `重点加强 · ${NARRATIVE_FOCUS_LABELS[focusId]}`,
            });
          }
          continue;
        }
        const m = line.match(/^\s*\[PROPOSAL\]\s*(.+)$/i);
        if (m && m[1]) {
          let rawProp = m[1].trim();
          const replaceIndices: number[] = [];
          const preservedTags: string[] = [];
          let sawReplaceTag = false;
          while (rawProp.length > 0) {
            const tagMatch = rawProp.match(/^([\[【(（]\s*[^\]】)）]{1,40}\s*[\]】)）])\s*/);
            if (!tagMatch) break;
            const fullTag = tagMatch[1];
            const repInner = fullTag.match(
              /^[\[【(（]\s*(?:替换钉板|取代钉板|替换规则|replace(?:_directive)?)\s*[:：#＃]?\s*([0-9,，、\s#＃]+)\s*[\]】)）]$/i
            );
            if (repInner) {
              sawReplaceTag = true;
              for (const tok of repInner[1].split(/[,，、\s#＃]+/)) {
                const idx = Number.parseInt(tok, 10);
                if (Number.isFinite(idx) && idx >= 1 && !replaceIndices.includes(idx)) {
                  replaceIndices.push(idx);
                }
              }
            } else {
              preservedTags.push(fullTag.trim());
            }
            rawProp = rawProp.slice(tagMatch[0].length).trim();
          }
          const displayPropText = [...preservedTags, rawProp].filter(Boolean).join(" ").trim();
          if (displayPropText) {
            const replaceIds: string[] = [];
            for (const oneBased of replaceIndices) {
              const target = enabledDirectivesSnapshot[oneBased - 1];
              if (target?.id && !replaceIds.includes(target.id)) {
                replaceIds.push(target.id);
              }
            }
            proposals.push({
              id: `PROP_${Date.now().toString(36)}_${proposals.length + 1}`,
              text: displayPropText,
              ...(replaceIndices.length > 0 ? { replacesDirectiveIndices: replaceIndices } : {}),
              ...(sawReplaceTag ? { replacesDirectiveIds: replaceIds } : {}),
            });
          }
        } else {
          bodyLines.push(line);
        }
      }
      this.state.writersRoom.push({
        id: `WR_A_${Date.now().toString(36)}`,
        role: "assistant",
        content: bodyLines.join("\n").trim() || res.cleanText,
        thinking: res.thinking,
        proposals,
        ...(l3Suggestions.length > 0 ? { l3Suggestions } : {}),
        ...(parsedDirected.draft ? { directedDraft: parsedDirected.draft } : {}),
        timestamp: Date.now(),
      });
      if (this.state.writersRoom.length > SLOT_CAPS.MAX_WRITERS_MESSAGES) {
        this.state.writersRoom = this.state.writersRoom.slice(-SLOT_CAPS.MAX_WRITERS_MESSAGES);
      }
      this.statusBanner = "💬 圆桌回复已送达";
    } else {
      this.state.writersRoom.push({
        id: `WR_E_${Date.now().toString(36)}`,
        role: "assistant",
        content: `调用失败：${res.error || "请检查大脑 API 配置"}`,
        timestamp: Date.now(),
      });
      this.statusBanner = `⚠️ 圆桌调用失败`;
    }

    const writersErrorKind = res.ok
      ? undefined
      : res.errorKind ||
        classifyLlmErrorKind({
          finishReason: res.finishReason,
          rawText: res.cleanText || res.rawText,
          thinking: res.thinking,
          error: res.error,
          expectJson: false,
        });
    this.pushDebugLog({
      id: `DBG_${Date.now().toString(36)}`,
      kind: "writers_room",
      timestamp: Date.now(),
      floor: Math.max(0, hCtx.lastFloor),
      provider: profile.provider,
      model: profile.model || profile.provider,
      durationMs: res.durationMs,
      ok: res.ok,
      error: res.error,
      ...(writersErrorKind ? { errorKind: writersErrorKind } : {}),
      ...(res.finishReason ? { finishReason: res.finishReason } : {}),
      estPromptTokens: res.estPromptTokens,
      estCompletionTokens: res.estCompletionTokens,
      systemPromptPreview: systemPrompt.slice(0, 1000),
      userPromptPreview:
        userPrompt.length > 2400
          ? `${userPrompt.slice(0, 1000)}\n\n... [中段省略 ${userPrompt.length - 2400} 字，总入参 ${userPrompt.length} 字] ...\n\n${userPrompt.slice(-1400)}`
          : userPrompt,
      rawResponsePreview:
        res.rawText.length > 16_000
          ? `${res.rawText.slice(0, 16_000)}\n\n... [仅日志预览省略剩余 ${res.rawText.length - 16_000} 字，实际数据完整保存，总计 ${res.rawText.length} 字]`
          : res.rawText,
      thinkingPreview:
        res.thinking.length > 6_000
          ? `${res.thinking.slice(0, 6_000)}\n\n... [仅日志预览省略剩余 ${res.thinking.length - 6_000} 字，实际数据完整保存，总计 ${res.thinking.length} 字]`
          : res.thinking,
    });

    this.persistState();
    this.emit();
  }

  public adoptWritersProposal(msgId: string, propId: string): void {
    this.ensureActiveChatSynced();
    const msg = this.state.writersRoom.find((m) => m.id === msgId);
    const prop = msg?.proposals?.find((p) => p.id === propId);
    if (!prop) return;

    const cleanDirectiveText =
      prop.text
        .replace(
          /^[\[【(（]\s*(?:方案[一二三四五1-5]|折中方案|混合方案|路线[A-C一二三1-3])\s*[\]】)）]\s*/i,
          ""
        )
        .trim() || prop.text;

    // Toggle off (un-adopt): remove the adopted directive and re-enable any directives it replaced
    if (prop.adopted) {
      prop.adopted = false;
      if (prop.adoptedDirectiveId) {
        this.state.directives = this.state.directives.filter(
          (d) => d.id !== prop.adoptedDirectiveId
        );
      } else {
        for (let i = this.state.directives.length - 1; i >= 0; i--) {
          if (
            this.state.directives[i].text === cleanDirectiveText ||
            this.state.directives[i].text === cleanDirectiveText.slice(0, 160)
          ) {
            this.state.directives.splice(i, 1);
            break;
          }
        }
      }
      prop.adoptedDirectiveId = undefined;

      let restoredCount = 0;
      if (Array.isArray(prop.disabledDirectiveIds) && prop.disabledDirectiveIds.length > 0) {
        const restoreSet = new Set(prop.disabledDirectiveIds);
        for (const d of this.state.directives) {
          if (restoreSet.has(d.id) && !d.enabled) {
            d.enabled = true;
            restoredCount += 1;
          }
        }
      }
      prop.disabledDirectiveIds = undefined;

      const stageChanged = this.syncDirectiveFreezeState();
      const restoreSuffix = restoredCount > 0 ? `（并已恢复 ${restoredCount} 条原规则）` : "";
      this.statusBanner = `↩️ 已取消采纳${restoreSuffix}：${cleanDirectiveText.slice(0, 24)}`;
      this.persistState();
      if (stageChanged) {
        this.syncBridgeToTavern(false);
      }
      this.emit();
      return;
    }

    // Toggle on (adopt)
    prop.adopted = true;
    const disabledNums: number[] = [];
    const disabledIds: string[] = [];
    if (Array.isArray(prop.replacesDirectiveIds)) {
      const idSet = new Set(prop.replacesDirectiveIds);
      for (const d of this.state.directives) {
        if (idSet.has(d.id) && d.enabled) {
          d.enabled = false;
          disabledIds.push(d.id);
        }
      }
    } else if (
      Array.isArray(prop.replacesDirectiveIndices) &&
      prop.replacesDirectiveIndices.length > 0
    ) {
      const enabledDirectives = this.state.directives.filter((d) => d.enabled);
      for (const oneBased of prop.replacesDirectiveIndices) {
        const target = enabledDirectives[oneBased - 1];
        if (target && target.enabled) {
          target.enabled = false;
          disabledNums.push(oneBased);
          disabledIds.push(target.id);
        }
      }
    }

    prop.disabledDirectiveIds = disabledIds;
    prop.adoptedDirectiveId = this.addDirective(cleanDirectiveText);
    const replaceSuffix =
      disabledIds.length > 0 && disabledNums.length === 0
        ? `（并已自动停用 ${disabledIds.length} 条旧规则）`
        : disabledNums.length > 0
          ? `（并已自动停用旧规则 #${disabledNums.join(",#")}）`
          : "";
    this.statusBanner = `✅ 已采纳到玩家钉板${replaceSuffix}：${cleanDirectiveText.slice(0, 24)}`;
    this.persistState();
    this.emit();
  }

  /**
   * 1-click apply for an on-demand Writers' Room L3 suggestion (current chat override only).
   */
  public applyWritersRoomL3Suggestion(
    msgId: string,
    kind: "tone" | "focus",
    id: NarrativeToneId | NarrativeFocusId
  ): boolean {
    this.ensureActiveChatSynced();
    const msg = this.state.writersRoom.find((m) => m.id === msgId);
    const sug = msg?.l3Suggestions?.find((s) => s.kind === kind && s.id === id);
    if (!sug) return false;
    const cur = this.getEffectiveNarrativeProfile().profile;
    const nextProfile: NarrativeProfile =
      kind === "tone"
        ? { ...cur, tone: id as NarrativeToneId }
        : {
            ...cur,
            focuses: cur.focuses.includes(id as NarrativeFocusId)
              ? cur.focuses
              : [...cur.focuses, id as NarrativeFocusId],
          };
    sug.applied = true;
    this.updateChatNarrativeProfile(nextProfile, false, true);
    this.statusBanner = `✅ 已为当前存档启用 ${sug.label}`;
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
    return true;
  }

  /**
   * V5.3.3: Adopt a Writers' Room `[DIRECTED_SEQ]` draft into active Directed mode.
   */
  public adoptWritersDirectedDraft(
    msgId: string,
    overrideTitle?: string,
    overrideBeats?: Array<{ goal: string; onstageCue?: string }>
  ): boolean {
    this.ensureActiveChatSynced();
    const msg = this.state.writersRoom.find((m) => m.id === msgId);
    const rawDraft = msg?.directedDraft;
    if (!rawDraft || !Array.isArray(rawDraft.beats) || rawDraft.beats.length < 2) {
      return false;
    }
    const effectiveDraft = {
      ...rawDraft,
      title: String(overrideTitle || rawDraft.title || "圆桌推进序列").trim().slice(0, 48),
      beats:
        Array.isArray(overrideBeats) && overrideBeats.length >= 2
          ? overrideBeats.map((b) => ({
              goal: b.goal,
              onstageCue: String(b.onstageCue || b.goal || "").trim(),
            }))
          : rawDraft.beats,
    };
    const floorNow = Math.max(0, this.state.micro.lastSyncedFloor || 0);
    this.state = adoptDirectedDraftState(this.state, effectiveDraft, floorNow, msgId);
    this.statusBanner = `🎬 已启用推进序列「${effectiveDraft.title}」（共 ${this.state.macro.funnel?.directed?.beats.length || effectiveDraft.beats.length} 拍）`;
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
    return true;
  }

  public pauseDirectedSequence(): boolean {
    this.ensureActiveChatSynced();
    const cur = this.state.macro.funnel?.directed;
    if (!cur || cur.status !== "active") return false;
    const floorNow = Math.max(0, this.state.micro.lastSyncedFloor || 0);
    this.state = pauseDirectedState(this.state, floorNow);
    this.statusBanner = `⏸️ 已暂停「${cur.title}」，回归自然生态`;
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
    return true;
  }

  public resumeDirectedSequence(beatIndex?: number): boolean {
    this.ensureActiveChatSynced();
    const cur = this.state.macro.funnel?.directed;
    if (!cur || cur.status !== "paused") return false;
    const floorNow = Math.max(0, this.state.micro.lastSyncedFloor || 0);
    this.state = resumeDirectedState(this.state, floorNow, beatIndex);
    this.statusBanner = `▶️ 已继续「${cur.title}」`;
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
    return true;
  }

  public editDirectedRemainingBeats(
    remainingBeats: Array<{ goal: string; onstageCue?: string }>,
    title?: string
  ): boolean {
    this.ensureActiveChatSynced();
    const cur = this.state.macro.funnel?.directed;
    if (!cur || (cur.status !== "active" && cur.status !== "paused")) return false;
    const floorNow = Math.max(0, this.state.micro.lastSyncedFloor || 0);
    this.state = editDirectedBeatsState(this.state, remainingBeats, floorNow, title);
    this.statusBanner = `✏️ 已更新「${this.state.macro.funnel?.directed?.title || cur.title}」剩余节拍`;
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
    return true;
  }

  public abortDirectedSequence(): boolean {
    this.ensureActiveChatSynced();
    const cur = this.state.macro.funnel?.directed;
    if (!cur || (cur.status !== "active" && cur.status !== "paused")) return false;
    const floorNow = Math.max(0, this.state.micro.lastSyncedFloor || 0);
    this.state = abortDirectedState(this.state, floorNow);
    this.statusBanner = `⏹️ 已结束「${cur.title}」，恢复自然生态`;
    this.persistState();
    this.syncBridgeToTavern(false);
    this.emit();
    return true;
  }

  public async replanFromWritersRoom(): Promise<boolean> {
    this.ensureActiveChatSynced();
    const adoptedTexts: string[] = [];
    for (const m of this.state.writersRoom) {
      for (const p of m.proposals || []) {
        if (!p.adopted) continue;
        const clean =
          p.text
            .replace(
              /^[\[【(（]\s*(?:方案[一二三四五1-5]|折中方案|混合方案|路线[A-C一二三1-3])\s*[\]】)）]\s*/i,
              ""
            )
            .trim() || p.text;
        const matchedDir = p.adoptedDirectiveId
          ? this.state.directives.find((d) => d.id === p.adoptedDirectiveId && d.enabled)
          : this.state.directives.find(
              (d) => d.enabled && (d.text === clean || d.text === clean.slice(0, 160))
            );
        const finalText = matchedDir ? matchedDir.text : "";
        if (finalText && !adoptedTexts.includes(finalText)) {
          adoptedTexts.push(finalText);
        }
      }
    }

    const recentAdopted = adoptedTexts.slice(-3).join("；");
    const wakeReason = recentAdopted
      ? `玩家在编剧圆桌拍板新愿望「${recentAdopted}」并请求立即推演：请结合近轮正文上下文与该愿望的时间尺度判断——若属当下或下一回合即可切入的短期目标，请优先将其列为本期【当期台前风向与引子】的近景切口并同步场域气压，以便下一回合立即注入 @D0 生效；若属远期走向或全局基调红线，则归入后台底牌或全局护栏，勿强塞进下一回合台前`
      : "玩家在编剧圆桌更新愿望钉板并请求立即推演：请结合近轮正文上下文与新愿望语义，判断短期目标优先列为近景切口注入 @D0、远期目标留入后台底牌";

    return this.runBrain(
      this.state.macro.initialized ? "brain_tick" : "brain_init",
      true,
      wakeReason
    );
  }

  public retractLastWritersTurn(): string | null {
    const beforeKey = this.state.chatBindingKey;
    this.ensureActiveChatSynced();
    if (beforeKey && this.state.chatBindingKey !== beforeKey) return null;
    if (this.busyKind || this.state.writersRoom.length === 0) return null;
    const last = this.state.writersRoom[this.state.writersRoom.length - 1];
    let restoredText = "";
    if (last.role === "user") {
      this.state.writersRoom.pop();
      restoredText = last.content;
      this.statusBanner = "已撤回上一条提问";
    } else {
      this.state.writersRoom.pop();
      const prev = this.state.writersRoom[this.state.writersRoom.length - 1];
      if (prev && prev.role === "user") {
        this.state.writersRoom.pop();
        restoredText = prev.content;
      }
      this.statusBanner = "已撤回上一轮问答";
    }
    this.persistState();
    this.emit();
    return restoredText;
  }

  public async regenerateLastWritersReply(): Promise<void> {
    const beforeKey = this.state.chatBindingKey;
    this.ensureActiveChatSynced();
    if (beforeKey && this.state.chatBindingKey !== beforeKey) return;
    if (this.busyKind || this.state.writersRoom.length === 0) return;
    const last = this.state.writersRoom[this.state.writersRoom.length - 1];
    let question = "";
    if (last.role === "user") {
      question = last.content;
      this.state.writersRoom.pop();
    } else {
      const prev = this.state.writersRoom[this.state.writersRoom.length - 2];
      if (!prev || prev.role !== "user") return;
      question = prev.content;
      this.state.writersRoom.splice(this.state.writersRoom.length - 2, 2);
    }
    if (!question.trim()) return;
    this.persistState();
    await this.sendWritersRoomMessage(question);
  }

  public get isDisposed(): boolean {
    return this.disposed;
  }

  public destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.invalidateActiveGeneration("reset");
    this.abortTasks(["brain", "sync", "writers", "test"]);
    if (this.swipeDebounceTimer) {
      clearTimeout(this.swipeDebounceTimer);
      this.swipeDebounceTimer = null;
    }
    if (this.messageUpdatedTimer) {
      clearTimeout(this.messageUpdatedTimer);
      this.messageUpdatedTimer = null;
    }
    const evOff = this.host.eventOff;
    for (const { event, fn } of this.boundEvents) {
      try {
        evOff?.(event, fn);
      } catch {
        // ignore host eventOff errors
      }
    }
    this.boundEvents = [];
    this.listeners.clear();
  }

  private registerEvent(event: string, fn: (...args: any[]) => void): void {
    const evOn = this.host.eventOn;
    if (!evOn || !event) return;
    const guarded = (...args: any[]) => {
      if (this.disposed) return;
      return fn(...args);
    };
    evOn(event, guarded);
    this.boundEvents.push({ event, fn: guarded });
  }

  private isHostGenerationBusy(): boolean {
    if (typeof this.host.isHostBusy === "function") {
      try {
        if (this.host.isHostBusy()) return true;
      } catch {
        // ignore
      }
    }
    const win = this.host.topWindow as (Window & Record<string, any>) | undefined;
    if (win && win.is_send_press === true) return true;
    const ctx = this.host.getSTContext?.();
    if (ctx && ctx.is_send_press === true) return true;
    if (hasPendingInPlaceRewrite(ctx?.chat)) return true;
    try {
      const doc = win?.document;
      const stopBtn = doc?.getElementById?.("mes_stop") as HTMLElement | null;
      if (stopBtn) {
        // Prefer computed style when available: it already accounts for inline styles AND CSS overrides
        // like `.displayNone { display: none !important }` or `visibility: hidden`.
        if (typeof win?.getComputedStyle === "function") {
          const cs = win.getComputedStyle(stopBtn);
          if (cs && cs.display) {
            return cs.display !== "none" && cs.visibility !== "hidden";
          }
        }
        const inlineDisplay = stopBtn.style?.display;
        if (inlineDisplay && inlineDisplay !== "none") return true;
      }
    } catch {
      // ignore
    }
    return false;
  }

  /**
   * Schedules post-MESSAGE_RECEIVED background Brain/Sync while politely waiting for
   * SillyTavern's generation lock to clear (e.g. MVU extra-model variable parsing),
   * avoiding `st_fallback` lock collisions and letting NDE read fresh MVU variables.
   * Reuses `swipeDebounceTimer` so Swipe/Regenerate/Delete/Stop/setEnabled(false) cancels it immediately.
   */
  private schedulePostReceiveTask(
    initialDelayMs: number,
    task: () => void | Promise<unknown>,
    allowRewrite = false
  ): void {
    this.clearPendingPostReceiveTimer(false);
    const maxBusyWaitMs = Math.max(0, this.host.postReceiveMaxBusyWaitMs ?? 16_000);
    const pollIntervalMs = Math.max(20, this.host.postReceivePollIntervalMs ?? 600);
    const scheduledAt = Date.now();
    // Use receipt as a fallback for hosts that omit GENERATION_ENDED. Keep
    // the same cancellable timer as ordinary re-rolls, chat switches and Stop.
    const grace = allowRewrite ? { until: scheduledAt + REWRITE_GRACE_MS } : undefined;
    this.awaitingRewriteEnd = grace;
    let announcedWait = false;
    const attempt = async () => {
      this.swipeDebounceTimer = null;
      if (this.disposed) return;
      const now = Date.now();
      if (grace && grace.until > now) {
        this.swipeDebounceTimer = setTimeout(attempt, grace.until - now);
        return;
      }
      const waitedMs = now - scheduledAt;
      if (this.isHostGenerationBusy() && waitedMs < initialDelayMs + maxBusyWaitMs) {
        if (!announcedWait) {
          announcedWait = true;
          this.statusBanner = NdeV5Orchestrator.HOST_BUSY_WAIT_BANNER;
          this.emit();
        }
        this.swipeDebounceTimer = setTimeout(() => {
          void attempt();
        }, pollIntervalMs);
        return;
      }
      this.awaitingRewriteEnd = undefined;
      try {
        await task();
      } finally {
        if (
          announcedWait &&
          !this.disposed &&
          this.statusBanner === NdeV5Orchestrator.HOST_BUSY_WAIT_BANNER
        ) {
          this.statusBanner = "";
          this.emit();
        }
      }
    };
    this.swipeDebounceTimer = setTimeout(() => {
      void attempt();
    }, grace ? REWRITE_GRACE_MS : initialDelayMs);
  }

  private invalidateActiveGeneration(
    reason: "completed" | "cancelled" | "chat_switch" | "history_mutated" | "reset"
  ): void {
    const prev = this.activeGenerationAttempt;
    this.generationAttemptSeq += 1;
    this.activeGenerationAttempt = null;
    if (reason === "chat_switch" || reason === "history_mutated" || reason === "reset") {
      this.receivedSwipe = undefined;
      forget(this.reader);
      this.notifyReader(() => hooks.invalidate?.(this.session, this.disposed ? "destroy" : reason));
      this.lateIdeas = undefined;
      this.lastRecordedUserTurnSig = "";
    }
    if (!prev) return;
    if (reason === "cancelled") {
      if (this.activeGenerationAuditId === prev.generationId) {
        this.activeGenerationAuditId = "";
      }
      const wasProvisionalOnly =
        !prev.reconciledWithNewUserMessage && !prev.startedLastIsUser && !prev.isSameFloorGen;
      if (wasProvisionalOnly) {
        if (Array.isArray(this.state.d0AuditTrail)) {
          this.state.d0AuditTrail = this.state.d0AuditTrail.filter(
            (e) => e.generationId !== prev.generationId
          );
        }
        if (prev.preAttemptSessionMeta) {
          this.state.sessionMeta = clonePlain(prev.preAttemptSessionMeta);
        }
        this.syncBridgeToTavern(false);
      }
      this.lastShownSparkIds = [...prev.prevLastShownSparkIds];
    }
  }

  private recordUserTurnOnce(floor: number, userText: string): boolean {
    const trimmed = String(userText || "").trim();
    if (!trimmed || floor < 0) return false;
    const turnSig = `${this.state.chatBindingKey}:${floor}:${this.hashMini(trimmed)}`;
    if (turnSig === this.lastRecordedUserTurnSig) {
      return false;
    }
    const userTurnMeta = recordSessionUserTurn(
      this.state.sessionMeta,
      Math.max(0, floor),
      trimmed
    );
    this.state.sessionMeta = userTurnMeta.sessionMeta;
    this.lastRecordedUserTurnSig = turnSig;
    return Boolean(userTurnMeta.triggeredAnchor);
  }

  /**
   * Synchronous reconciliation for normal SillyTavern sends where `GENERATION_STARTED` (and
   * `GENERATION_AFTER_COMMANDS`) fire BEFORE `sendMessageAsUser` appends the new user message
   * into `chat`. When `MESSAGE_SENT` / `USER_MESSAGE_RENDERED` (or pre-combine hook) arrives
   * for the active generation attempt, re-compile `@D0` and update `injectPrompts`,
   * `sessionMeta`, and the same `d0AuditTrail` entry in-place before host prompt assembly.
   */
  private reconcileActiveGenerationWithLatestUserMessage(msgIdx?: unknown): void {
    if (this.disposed) return;
    const attempt = this.activeGenerationAttempt;
    if (!attempt || attempt.isSameFloorGen) return;

    this.ensureActiveChatSynced();
    if (this.disposed) return;
    if (
      this.activeGenerationAttempt !== attempt ||
      this.state.chatBindingKey !== attempt.chatBindingKey
    ) {
      return;
    }

    const probe = this.probeLiveChatTimeline({ checkExplicitDirectorNote: true });
    if (this.disposed || probe.latestUserFloor < 0) return;

    const latestUserHash = this.hashMini(probe.latestUserText);
    const hasNewUserMessage =
      probe.latestUserFloor > attempt.startedLatestUserFloor ||
      (probe.chatLength > attempt.startedChatLength && probe.lastIsUser) ||
      (probe.latestUserFloor === attempt.startedLatestUserFloor &&
        probe.lastIsUser &&
        latestUserHash !== attempt.startedLatestUserHash);
    if (!hasNewUserMessage) return;

    if (typeof msgIdx === "number" && msgIdx >= 0 && msgIdx < probe.latestUserFloor) {
      return;
    }

    const compiledKey = `${probe.latestUserFloor}:${latestUserHash}`;
    if (attempt.compiledUserTurnKey === compiledKey) {
      return;
    }

    const triggeredAnchor = this.recordUserTurnOnce(probe.latestUserFloor, probe.latestUserText);
    if (triggeredAnchor) {
      this.persistState();
    }

    const targetFloor = probe.lastFloor >= 0 ? probe.lastFloor + 1 : 0;
    attempt.compiledUserTurnKey = compiledKey;
    attempt.reconciledWithNewUserMessage = true;

    this.syncBridgeToTavern(probe.hasExplicitDirectorNote, {
      fromGenerationStarted: true,
      replaceAuditId: attempt.generationId,
      currentLastFloor: probe.lastFloor,
      targetFloor,
      genType: attempt.genType,
      latestUserInput: probe.latestUserText,
      observedAssistantFloor: probe.latestAssistant?.floor,
    });
    this.emit();
  }

  public bindTavernEvents(): void {
    if (this.disposed) return;
    const ctxEv = (this.host.getSTContext?.()?.eventTypes || {}) as Record<string, string>;
    const tEv: Record<string, string> = { ...ctxEv, ...(this.host.tavernEvents || {}) };
    if (!this.host.eventOn) return;

    const onChatSwitch = () => {
      this.invalidateActiveGeneration("chat_switch");
      this.abortTasks(["brain", "sync", "writers", "test"]);
      this.worldbookCacheKey = "";
      this.worldbookCacheEntries = [];
      this.syncApiSettingsFromServer();
      this.loadStateFromChat();
    };
    const settingsSyncEvents = Array.from(
      new Set(
        [
          tEv.APP_READY || "app_ready",
          "app_ready",
          tEv.SETTINGS_UPDATED || "settings_updated",
          "settings_updated",
        ].filter(Boolean)
      )
    );
    for (const evName of settingsSyncEvents) {
      this.registerEvent(evName, () => {
        this.syncApiSettingsFromServer();
      });
    }
    const chatSwitchEvents = Array.from(
      new Set(
        [
          tEv.CHAT_CHANGED || "chat_id_changed",
          "chat_id_changed",
          "chat_changed",
          tEv.CHAT_CREATED || "chat_created",
        ].filter(Boolean)
      )
    );
    for (const evName of chatSwitchEvents) {
      this.registerEvent(evName, onChatSwitch);
    }

    this.registerEvent(
      tEv.GENERATION_STARTED || "generation_started",
      (genType: unknown, _opts: unknown, dryRun: unknown) => {
        const genStr = typeof genType === "string" ? genType.toLowerCase() : "";
        if (dryRun || genStr === "quiet" || genStr === "impersonate") return;
        this.receivedSwipe = undefined;
        if (genStr === "swipe" || genStr === "regenerate") {
          this.abortTasks(["brain", "sync"], "🛡️ 检测到重Roll，已自动中止旧分支后台运行");
        }
        this.ensureActiveChatSynced();
        const probe = this.probeLiveChatTimeline({ checkExplicitDirectorNote: true });
        if (this.disposed) return;
        // Reconcile if user deleted floors outside MESSAGE_DELETED, or swiped outside MESSAGE_SWIPED
        const asst = probe.latestAssistant;
        const aheadFloor =
          this.state.micro.lastSyncedFloor > probe.lastFloor ||
          this.state.macro.lastBrainFloor > probe.lastFloor;
        const swipeMismatch =
          !aheadFloor &&
          genStr !== "swipe" &&
          genStr !== "regenerate" &&
          asst &&
          asst.floor <= probe.lastFloor
            ? detectActiveSwipeMismatch(this.state, probe.lastFloor, asst.swipeId, asst.floor)
            : null;
        if (aheadFloor || swipeMismatch?.mismatch) {
          this.abortTasks(["brain", "sync"]);
          const rbMaxFloor = aheadFloor
            ? probe.lastFloor
            : swipeMismatch!.reason === "different_swipe" && !swipeMismatch!.hasMatchFloorCheckpoint
              ? swipeMismatch!.matchFloor - 1
              : swipeMismatch!.matchFloor;
          const rb = rollbackToFloor(
            this.state,
            rbMaxFloor,
            asst && asst.floor <= probe.lastFloor ? asst.swipeId : undefined,
            asst && asst.floor <= probe.lastFloor ? asst.floor : undefined
          );
          if (rb.rolledBack) {
            this.state = rb.state;
            this.persistState();
          }
        }
        const isSameFloorGen =
          genStr === "swipe" || genStr === "regenerate" || genStr === "continue";
        const normalizedGenType = genStr || "normal";
        const preAttemptSessionMeta = clonePlain(this.state.sessionMeta);
        const prevLastShownSparkIds = [...this.lastShownSparkIds];
        const generationId = `gen_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const startedLatestUserHash =
          probe.latestUserFloor >= 0 ? this.hashMini(probe.latestUserText) : "";

        // Only record a user turn at GENERATION_STARTED when the chat tail is already a user message
        // (e.g. pre-pushed via /send or legacy harness). In real SillyTavern normal sends,
        // GENERATION_STARTED fires BEFORE sendMessageAsUser pushes the new user message, so
        // probe.lastIsUser is false and recording will happen once when MESSAGE_SENT arrives.
        if (!isSameFloorGen && probe.lastIsUser && probe.latestUserFloor >= 0 && probe.latestUserText.trim()) {
          const triggeredAnchor = this.recordUserTurnOnce(probe.latestUserFloor, probe.latestUserText);
          if (triggeredAnchor) {
            this.persistState();
          }
        }

        const seq = ++this.generationAttemptSeq;
        this.activeGenerationAttempt = {
          seq,
          generationId,
          chatBindingKey: this.state.chatBindingKey,
          genType: normalizedGenType,
          isSameFloorGen,
          startedChatLength: probe.chatLength,
          startedLastFloor: probe.lastFloor,
          startedLastIsUser: probe.lastIsUser,
          startedLatestUserFloor: probe.latestUserFloor,
          startedLatestUserHash,
          preAttemptSessionMeta,
          prevLastShownSparkIds,
          compiledUserTurnKey:
            probe.lastIsUser && probe.latestUserFloor >= 0
              ? `${probe.latestUserFloor}:${startedLatestUserHash}`
              : "",
          reconciledWithNewUserMessage: false,
        };

        const targetFloor = isSameFloorGen
          ? probe.latestAssistant
            ? probe.latestAssistant.floor
            : Math.max(0, probe.lastFloor)
          : probe.lastFloor >= 0
            ? probe.lastFloor + 1
            : 0;
        this.syncBridgeToTavern(probe.hasExplicitDirectorNote, {
          fromGenerationStarted: true,
          generationId,
          currentLastFloor: probe.lastFloor,
          targetFloor,
          genType: normalizedGenType,
          latestUserInput: probe.latestUserText,
          observedAssistantFloor: probe.latestAssistant?.floor,
        });
        this.emit();
      }
    );

    const userMsgArrivalEvents = Array.from(
      new Set(
        [
          tEv.MESSAGE_SENT || "message_sent",
          tEv.USER_MESSAGE_RENDERED || "user_message_rendered",
        ].filter(Boolean)
      )
    );
    for (const evName of userMsgArrivalEvents) {
      this.registerEvent(evName, (msgIdx: unknown) => {
        this.reconcileActiveGenerationWithLatestUserMessage(msgIdx);
      });
    }

    this.registerEvent(
      tEv.GENERATION_AFTER_COMMANDS || "GENERATION_AFTER_COMMANDS",
      (genType: unknown, _opts: unknown, dryRun: unknown) => {
        const genStr = typeof genType === "string" ? genType.toLowerCase() : "";
        if (dryRun || genStr === "quiet" || genStr === "impersonate") return;
        this.reconcileActiveGenerationWithLatestUserMessage();
      }
    );

    this.registerEvent(
      tEv.GENERATE_BEFORE_COMBINE_PROMPTS || "generate_before_combine_prompts",
      () => {
        this.reconcileActiveGenerationWithLatestUserMessage();
      }
    );

    this.registerEvent(tEv.GENERATION_STOPPED || "generation_stopped", () => {
      if (!this.activeGenerationAttempt) return;
      this.invalidateActiveGeneration("cancelled");
      this.emit();
    });

    this.registerEvent(tEv.GENERATION_ENDED || "generation_ended", () => {
      // MESSAGE_RECEIVED has already invalidated activeGenerationAttempt.
      if (this.awaitingRewriteEnd) {
        this.awaitingRewriteEnd.until = Date.now() + REWRITE_GRACE_MS;
        this.awaitingRewriteEnd = undefined;
      }
      if (!this.activeGenerationAttempt) return;
      this.invalidateActiveGeneration("completed");
    });

    this.registerEvent(tEv.MESSAGE_RECEIVED || "message_received", async (msgIdx: unknown, type: unknown) => {
      this.receivedSwipe = undefined;
      this.invalidateActiveGeneration("completed");
      this.ensureActiveChatSynced();
      if (!this.state.enabled) return;
      const probe = this.probeLiveChatTimeline({
        countAssistantTurns: !this.state.macro.initialized,
        checkApiErrorPlaceholder: true,
      });
      if (this.disposed || probe.isBypassMode || !probe.latestAssistant) return;
      if (probe.latestAssistant.isApiErrorPlaceholder) {
        this.statusBanner =
          "🛡️ 检测到最新回复为纯 API 报错/空占位，已自动跳过核销与大脑唤醒（重Roll后恢复）";
        this.emit();
        return;
      }

      if (type === "swipe" && msgIdx === probe.lastFloor && msgIdx === probe.latestAssistant.floor) {
        const row = this.host.getSTContext()?.chat?.[probe.lastFloor];
        if (row && typeof row.swipe_id === "number" && typeof row.mes === "string" && row.mes) {
          this.receivedSwipe = { key: this.state.chatBindingKey, session: this.state.chatSessionId,
            floor: probe.lastFloor, swipe: row.swipe_id, mes: row.mes };
        }
      }
      const allowRewrite = mayAutoRewrite(this.host, msgIdx, type);
      // Turn 0 & Blank-Card 1~2 turn protection
      if (!this.state.macro.initialized) {
        let isBlankOrMinimalCard = false;
        if (
          this.apiSettings.brainTriggerMode === "auto" &&
          probe.latestAssistant.floor >= 2 &&
          !probe.hasCharCardBio &&
          probe.assistantTurnCount < 2
        ) {
          const hCtx = await this.harvestCurrentContext(false, false, "", {
            skipTagDetection: true,
          });
          if (this.disposed || !this.state.enabled || this.state.macro.initialized) return;
          isBlankOrMinimalCard = hCtx.isBlankOrMinimalCard;
        }
        const wake = evaluateBrainWakeup(
          this.state,
          this.apiSettings,
          probe.latestAssistant.floor,
          false,
          {
            isBlankOrMinimalCard,
            assistantTurnCount: probe.assistantTurnCount,
          }
        );
        if (wake.shouldWake && wake.kind === "brain_init") {
          const initDelayMs = this.apiSettings.brain.provider === "st_fallback" ? 1200 : 750;
          this.schedulePostReceiveTask(initDelayMs, async () => {
            if (!this.state.enabled || this.state.macro.initialized) return;
            await this.runBrain("brain_init", false);
          }, allowRewrite);
        } else if (wake.reason) {
          this.statusBanner = wake.reason;
          this.emit();
        }
        return;
      }

      // Non-blocking post-turn sync (debounced + polite wait if MVU extra model holds ST generation lock)
      const syncDelayMs = this.apiSettings.sync.provider === "st_fallback" ? 1100 : 450;
      this.schedulePostReceiveTask(syncDelayMs, async () => {
        if (!this.state.enabled) return;
        await this.runMicroSync(false);
      }, allowRewrite);
    });

    this.registerEvent(tEv.MESSAGE_SWIPE_DELETED || "message_swipe_deleted", event => {
      const { messageId: floor, swipeId: removed, newSwipeId: selected } = event ?? {};
      const id = this.resolveLiveChatIdentity();
      if (!id.isReliable || id.bindingKey !== this.state.chatBindingKey || floor !== id.lastFloor ||
          ![floor, removed, selected].every(i => Number.isSafeInteger(i) && i >= 0)) return;
      const row = this.host.getSTContext()?.chat?.[floor];
      if (!row || row.is_user || isHiddenRow(row) || !Array.isArray(row.swipes) ||
          removed > row.swipes.length || row.swipe_id !== selected || typeof row.swipes[selected] !== "string") return;

      // Do not reconcile the new index against the old checkpoints.
      const rejecting = Boolean(this.state.macro.pendingRejectedReplan && this.activeControllers.has("brain"));
      const { state, movedFrom } = deleteTailSwipe(this.state, floor, removed, selected, rejecting);
      if (movedFrom !== selected) {
        this.swipeDeletionEpoch++;
        this.invalidateActiveGeneration("history_mutated");
        this.abortTasks(["brain", "sync"]);
        this.lastSyncedSignature = "";
        this.lastFailedSyncSignature = "";
        this.lastFailedSyncSnap = null;
        const prev = this.lastSyncedProseByFloor.get(floor);
        if (prev && prev.swipeId === movedFrom) prev.swipeId = selected;
        else this.lastSyncedProseByFloor.delete(floor);
        this.receivedSwipe = { key: id.bindingKey, session: state.chatSessionId,
          floor, swipe: selected, mes: row.swipes[selected] };
      }
      this.state = state;
      this.persistState();
      this.syncBridgeToTavern(false);
      this.emit();
    });

    this.registerEvent(tEv.MESSAGE_SWIPED || "message_swiped", (msgIdx: unknown) => {
      // Compare the entire selected response. A different version with
      // identical text, or one edit at the very end, is a real change.
      const seen = this.receivedSwipe;
      if (seen && seen.floor === msgIdx && seen.key === this.state.chatBindingKey &&
          seen.session === this.state.chatSessionId && this.state.enabled && !this.disposed) {
        const id = this.resolveLiveChatIdentity();
        const row = this.host.getSTContext()?.chat?.[seen.floor];
        if (id.isReliable && id.bindingKey === seen.key && id.lastFloor === seen.floor &&
            row && !isHiddenRow(row) && !row.is_user && row.swipe_id === seen.swipe && row.mes === seen.mes) return;
      }
      this.invalidateActiveGeneration("history_mutated");
      const aborted = this.abortTasks(["brain", "sync"]);
      this.ensureActiveChatSynced();
      const probe = this.probeLiveChatTimeline();
      if (this.disposed) return;
      const targetFloor = typeof msgIdx === "number" && msgIdx >= 0 ? msgIdx : probe.lastFloor;
      const liveChat = this.host.getSTContext()?.chat;
      const targetMsg =
        Array.isArray(liveChat) && targetFloor >= 0 && targetFloor < liveChat.length
          ? (liveChat[targetFloor] as RawChatMessage | undefined)
          : null;
      const swipeId =
        typeof targetMsg?.swipe_id === "number"
          ? targetMsg.swipe_id
          : probe.latestAssistant?.swipeId ?? 0;
      const prevSwipeFact =
        (this.state.micro.recentFacts || []).find((f) => f.floor === targetFloor)?.fact || "";
      const rb = rollbackToFloor(this.state, targetFloor, swipeId, targetFloor);
      if (rb.rolledBack) {
        this.state = rb.state;
        this.lastSyncedSignature = "";
        this.lastFailedSyncSignature = "";
        if (this.lastFailedSyncSnap?.floor === targetFloor) {
          this.lastFailedSyncSnap = null;
        }
        this.lastSyncedProseByFloor.delete(targetFloor);
      }
      // Session-Scoped swipe feedback (1-2 swipes ignored as noise; >= 3 swipes on same floor creates medium avoidance anchor)
      const swipeRes = recordSessionSwipe(
        this.state.sessionMeta,
        targetFloor,
        swipeId,
        prevSwipeFact
      );
      this.state.sessionMeta = swipeRes.sessionMeta;
      if (rb.rolledBack || swipeRes.triggeredAnchor) {
        this.persistState();
      }
      if (aborted) {
        this.statusBanner = "🛡️ 检测到重Roll，已自动中止旧分支后台运行";
      }
      this.syncBridgeToTavern(false);
      this.emit();
    });

    this.registerEvent(tEv.MESSAGE_DELETED || "message_deleted", () => {
      this.invalidateActiveGeneration("history_mutated");
      const aborted = this.abortTasks(["brain", "sync"]);
      this.ensureActiveChatSynced();
      const probe = this.probeLiveChatTimeline();
      if (this.disposed) return;
      const deletedFacts = (this.state.micro.recentFacts || [])
        .filter((f) => f.floor > probe.lastFloor)
        .slice(-2)
        .map((f) => f.fact)
        .join(" / ");
      const asst = probe.latestAssistant;
      const rb = rollbackToFloor(
        this.state,
        probe.lastFloor,
        asst && asst.floor <= probe.lastFloor ? asst.swipeId : undefined,
        asst && asst.floor <= probe.lastFloor ? asst.floor : undefined
      );
      if (rb.rolledBack) {
        this.state = rb.state;
        this.lastSyncedSignature = "";
        this.lastFailedSyncSignature = "";
        if (this.lastFailedSyncSnap && this.lastFailedSyncSnap.floor > probe.lastFloor) {
          this.lastFailedSyncSnap = null;
        }
        for (const f of Array.from(this.lastSyncedProseByFloor.keys())) {
          if (f > probe.lastFloor) this.lastSyncedProseByFloor.delete(f);
        }
      }
      // Session-Scoped delete marker (paired with subsequent substantive user rewrite >= 12 chars)
      this.state.sessionMeta = recordSessionDelete(
        this.state.sessionMeta,
        Math.max(0, probe.lastFloor),
        deletedFacts
      );
      this.persistState();
      if (aborted) {
        this.statusBanner = "🛡️ 检测到删楼，已自动中止旧分支后台运行";
      }
      this.syncBridgeToTavern(false);
      this.emit();
    });

    // Continue / in-place completion refresh: when the latest assistant floor was truncated on
    // initial MESSAGE_RECEIVED, failed Sync before being completed, or grew substantially via
    // Continue / manual completion, re-run an idempotent same-floor Sync using pre-truncation clean
    // prose length while ignoring small MVU/HTML/image post-processor edits.
    // If busy (even for 90~180s Brain runs), queue a lightweight pendingContinueRefresh marker
    // consumed automatically when tasks return to idle instead of giving up after fixed polling!
    const msgUpdatedEvent = tEv.MESSAGE_UPDATED || "message_updated";
    this.registerEvent(msgUpdatedEvent, (msgIdx: unknown) => {
      if (this.disposed || !this.state.enabled || !this.state.macro.initialized) return;
      if (this.messageUpdatedTimer) {
        clearTimeout(this.messageUpdatedTimer);
        this.messageUpdatedTimer = null;
      }
      const debounceMs = Math.max(20, this.host.messageUpdatedDebounceMs ?? 900);
      const numericMsgIdx = typeof msgIdx === "number" && msgIdx >= 0 ? msgIdx : undefined;
      this.messageUpdatedTimer = setTimeout(() => {
        this.messageUpdatedTimer = null;
        this.evaluateContinueRefresh(numericMsgIdx);
      }, debounceMs);
    });
  }

  private evaluateContinueRefresh(msgIdx?: number): void {
    if (this.disposed) return;
    this.ensureActiveChatSynced();
    if (!this.state.enabled || !this.state.macro.initialized) return;
    if (this.busyKind) {
      this.pendingContinueRefresh = {
        chatBindingKey: this.state.chatBindingKey,
        msgIdx,
      };
      return;
    }
    const probe = this.probeLiveChatTimeline({ extractLatestAssistantProse: true });
    if (this.disposed || probe.isBypassMode || !probe.latestAssistant) return;
    const latestAsst = probe.latestAssistant;
    if (typeof msgIdx === "number" && msgIdx >= 0 && msgIdx !== latestAsst.floor) return;

    const floor = latestAsst.floor;
    const prevSnap = this.lastSyncedProseByFloor.get(floor);
    const failedSnap =
      this.lastFailedSyncSnap && this.lastFailedSyncSnap.floor === floor
        ? this.lastFailedSyncSnap
        : null;
    if (!prevSnap && !failedSnap) return;

    // Compare pre-truncation clean prose length so long turns near/above per-turn cap still detect Continue growth
    const nextNormLen = latestAsst.cleanProseLength;
    const isRealProseNow =
      !/^\[本轮正文未产出/.test(latestAsst.proseExcerpt || "") && nextNormLen >= 10;

    let shouldResync = false;
    if (failedSnap) {
      const recoveredFromTruncatedShell = Boolean(failedSnap.hadTruncatedShell) && isRealProseNow;
      shouldResync =
        failedSnap.swipeId !== latestAsst.swipeId ||
        nextNormLen >= failedSnap.normLen + 60 ||
        recoveredFromTruncatedShell;
    } else if (prevSnap) {
      const recoveredFromTruncatedShell = Boolean(prevSnap.hadTruncatedShell) && isRealProseNow;
      shouldResync =
        prevSnap.swipeId === latestAsst.swipeId &&
        (nextNormLen >= prevSnap.normLen + 160 || recoveredFromTruncatedShell);
    }

    if (!shouldResync) return;
    if (failedSnap) {
      this.lastFailedSyncSignature = "";
    }

    const syncDelayMs = this.apiSettings.sync.provider === "st_fallback" ? 900 : 200;
    this.schedulePostReceiveTask(syncDelayMs, async () => {
      if (!this.state.enabled || this.disposed) return;
      await this.runMicroSync(false);
    });
  }
}
