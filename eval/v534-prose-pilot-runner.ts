import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { RoleModelFingerprint } from "../src/utils/evalWorkbenchClient.ts";
import {
  collectConfigSecrets,
  computeCodeFingerprint,
  getEvalLocalDir,
  loadEvalConfig,
  redactSecrets,
  resolveEffectiveRoleConfig,
  type EvalCodeFingerprint,
  type EvalWorkbenchStoredConfig,
} from "./config-store.ts";
import {
  executeStrictSingleDispatch,
  inspectRolePreflight,
  type ActualModelConsistencyStatus,
  type RolePreflightSummary,
} from "./strict-transport.ts";
import {
  buildPilotCells,
  getPilotDatasetFingerprint,
  getPilotScenarios,
  PILOT_ARM_LABELS,
  PILOT_ARM_ORDER,
  type PilotArmId,
  type PilotCellSpec,
  type PilotPackId,
  type PilotScenarioId,
  type PilotScenarioSpec,
} from "./v534-prose-pilot-datasets.ts";

export type PilotCachePolicy = "reuse_cached_ok" | "force_resample";

export interface PilotCellResult {
  cellId: string;
  scenarioId: PilotScenarioId;
  shortCode: "S1" | "S2";
  scenarioTitle: string;
  neutralSceneTitle: string;
  arm: PilotArmId;
  armLabel: string;
  status:
    | "ok"
    | "incomplete"
    | "model_mismatch"
    | "failed"
    | "skipped_budget"
    | "aborted";
  fromCache: boolean;
  cacheKey: string;
  actualNetworkDispatches: number;
  blockedAutoRetry: boolean;
  blockedRedirect: boolean;
  blockedPreFlight: boolean;
  httpStatus: number | null;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  modelConsistency: ActualModelConsistencyStatus;
  modelConsistencyNote?: string;
  finishReason: string;
  truncated: boolean;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  proseText: string;
  proseChars: number;
  thinkingText: string;
  error?: string;
  errorKind?: string;
  guidanceChars: number;
  sharedPromptHash: string;
  fullPromptHash: string;
  systemPrompt: string;
  userPrompt: string;
  guidanceBlock: string;
  createdAt: string;
}

export interface PilotBlindGroup {
  groupId: string;
  scenarioId: PilotScenarioId;
  shortCode: "S1" | "S2";
  neutralSceneTitle: string;
  playerInputText: string;
  slots: Array<{
    blindLabel: string;
    arm: PilotArmId;
    cellId: string;
  }>;
}

export interface PilotRunMetrics {
  totalUnits: number;
  completedUnits: number;
  okUnits: number;
  incompleteUnits: number;
  modelMismatchUnits: number;
  failedUnits: number;
  skippedBudgetUnits: number;
  abortedUnits: number;
  cacheHits: number;
  actualHttpDispatches: number;
  proseHttpDispatches: number;
  brainHttpDispatches: 0;
  syncHttpDispatches: 0;
  judgeHttpDispatches: 0;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  knownCostUsd: number;
  unknownCostDispatches: number;
  estCostUsd: number | null;
  costKnown: boolean;
  totalDurationMs: number;
}

export interface PilotRunRecord {
  runId: string;
  schema: "nde.v534.prose_pilot.v1";
  pack: PilotPackId;
  packLabel: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  status: "running" | "completed" | "stopped" | "failed_preflight" | "partial";
  stopReason?: string;
  cachePolicy: PilotCachePolicy;
  maxCalls: number;
  maxBudgetUsd: number;
  expectedModel?: string;
  confirmReuseBrain: boolean;
  datasetFingerprint: string;
  codeFingerprint: EvalCodeFingerprint;
  modelFingerprintHash: string;
  rolePreflight: RolePreflightSummary;
  roleFingerprint: RoleModelFingerprint;
  blindSeed: string;
  blindGroups: PilotBlindGroup[];
  cells: PilotCellResult[];
  metrics: PilotRunMetrics;
}

export interface PilotRunIndexEntry {
  runId: string;
  pack: PilotPackId;
  packLabel: string;
  createdAt: string;
  updatedAt: string;
  status: PilotRunRecord["status"];
  effectiveModel: string;
  reusedBrain: boolean;
  okUnits: number;
  failedUnits: number;
  incompleteUnits: number;
  modelMismatchUnits: number;
  totalUnits: number;
  actualHttpDispatches: number;
  cacheHits: number;
}

export interface PilotRunOptions {
  pack?: PilotPackId;
  cachePolicy?: PilotCachePolicy;
  maxCalls?: number;
  maxBudgetUsd?: number;
  expectedModel?: string;
  confirmReuseBrain?: boolean;
  blindSeed?: string;
  delayMsBetweenCalls?: number;
  rootDir?: string;
  /** @deprecated alias for rootDir kept for isolated unit tests */
  localDir?: string;
  configOverride?: EvalWorkbenchStoredConfig;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onUpdate?: (record: PilotRunRecord) => void;
}

export const PILOT_PACK_LABELS: Record<PilotPackId, string> = {
  pilot_all_14: "全量先导 14 次（S1 × 7 臂 + S2 × 7 臂）",
  pilot_s1_7: "单场景 S1 · 7 次（长期关系日常 × 7 臂）",
  pilot_s2_7: "单场景 S2 · 7 次（多人局面转向 × 7 臂）",
};

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function sha12(text: string): string {
  return sha256Hex(text).slice(0, 12);
}

function nowIso(): string {
  return new Date().toISOString();
}

function makePilotRunId(): string {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  const rand = randomBytes(2).toString("hex");
  return `P534_${stamp}_${rand}`;
}

function getPilotDirs(rootDir?: string) {
  const baseDir = getEvalLocalDir(rootDir);
  const root = join(baseDir, "v534-prose-pilot");
  const runsDir = join(root, "runs");
  const cacheDir = join(root, "cache");
  mkdirSync(runsDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  return { root, runsDir, cacheDir };
}

function savePilotRun(record: PilotRunRecord, rootDir?: string): void {
  const { runsDir } = getPilotDirs(rootDir);
  writeFileSync(join(runsDir, `${record.runId}.json`), JSON.stringify(record, null, 2), "utf-8");
}

export function loadPilotRun(runId: string, rootDir?: string): PilotRunRecord | null {
  if (!/^P534_[A-Za-z0-9_-]+$/.test(runId)) return null;
  const { runsDir } = getPilotDirs(rootDir);
  const file = join(runsDir, `${runId}.json`);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf-8")) as PilotRunRecord;
  } catch {
    return null;
  }
}

export function listPilotRuns(rootDir?: string): PilotRunIndexEntry[] {
  const { runsDir } = getPilotDirs(rootDir);
  const entries: PilotRunIndexEntry[] = [];
  for (const name of readdirSync(runsDir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const rec = JSON.parse(readFileSync(join(runsDir, name), "utf-8")) as PilotRunRecord;
      if (!rec?.runId || rec.schema !== "nde.v534.prose_pilot.v1") continue;
      entries.push({
        runId: rec.runId,
        pack: rec.pack,
        packLabel: rec.packLabel,
        createdAt: rec.createdAt,
        updatedAt: rec.updatedAt,
        status: rec.status,
        effectiveModel: rec.rolePreflight?.effectiveModel || rec.roleFingerprint?.model || "",
        reusedBrain: Boolean(rec.rolePreflight?.reusedBrain),
        okUnits: rec.metrics?.okUnits || 0,
        failedUnits: rec.metrics?.failedUnits || 0,
        incompleteUnits: rec.metrics?.incompleteUnits || 0,
        modelMismatchUnits: rec.metrics?.modelMismatchUnits || 0,
        totalUnits: rec.metrics?.totalUnits || 0,
        actualHttpDispatches: rec.metrics?.actualHttpDispatches || 0,
        cacheHits: rec.metrics?.cacheHits || 0,
      });
    } catch {
      // ignore corrupted run files
    }
  }
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function buildRoleFingerprint(config: EvalWorkbenchStoredConfig): RoleModelFingerprint {
  const eff = resolveEffectiveRoleConfig(config, "prose");
  let host = eff.baseUrl;
  try {
    host = new URL(eff.baseUrl).host;
  } catch {
    // keep raw
  }
  return {
    role: "prose",
    provider: eff.provider,
    endpointHost: host,
    model: eff.model,
    temperature: eff.temperature,
    maxTokens: eff.maxTokens,
    useArmor: eff.useArmor,
    reusedBrain: Boolean(config.prose.reuseBrain),
  };
}

function computePilotCellCacheKey(
  cell: PilotCellSpec,
  roleFingerprint: RoleModelFingerprint
): string {
  return sha256Hex(
    JSON.stringify({
      schema: "nde.v534.prose_pilot.cache.v1",
      cellId: cell.cellId,
      fullPromptHash: cell.fullPromptHash,
      provider: roleFingerprint.provider,
      endpointHost: roleFingerprint.endpointHost,
      model: roleFingerprint.model,
      temperature: roleFingerprint.temperature,
      maxTokens: roleFingerprint.maxTokens,
      useArmor: roleFingerprint.useArmor,
    })
  ).slice(0, 24);
}

function readCachedCell(cacheKey: string, rootDir?: string): PilotCellResult | null {
  const { cacheDir } = getPilotDirs(rootDir);
  const path = join(cacheDir, `${cacheKey}.json`);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf-8")) as PilotCellResult;
    if (
      parsed &&
      parsed.status === "ok" &&
      !parsed.truncated &&
      parsed.modelConsistency !== "mismatch" &&
      parsed.proseText.trim().length > 0
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedCell(result: PilotCellResult, rootDir?: string): void {
  if (
    result.status !== "ok" ||
    result.truncated ||
    result.modelConsistency === "mismatch" ||
    !result.proseText.trim()
  ) {
    return;
  }
  const { cacheDir } = getPilotDirs(rootDir);
  writeFileSync(join(cacheDir, `${result.cacheKey}.json`), JSON.stringify(result, null, 2), "utf-8");
}

function deterministicShuffle<T>(items: T[], seed: string): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const hash = createHash("sha256").update(`${seed}::${i}`).digest();
    const j = hash.readUInt32BE(0) % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function buildBlindGroups(
  cells: PilotCellResult[],
  scenarios: PilotScenarioSpec[],
  seed: string
): PilotBlindGroup[] {
  const scenarioMap = new Map(scenarios.map((s) => [s.scenarioId, s]));
  const byScenario = new Map<PilotScenarioId, PilotCellResult[]>();
  for (const cell of cells) {
    if (cell.status !== "ok" || cell.truncated || cell.modelConsistency === "mismatch") continue;
    const list = byScenario.get(cell.scenarioId) || [];
    list.push(cell);
    byScenario.set(cell.scenarioId, list);
  }

  const groups: PilotBlindGroup[] = [];
  for (const [scenarioId, list] of byScenario.entries()) {
    const sc = scenarioMap.get(scenarioId);
    if (!sc || list.length === 0) continue;
    const shuffled = deterministicShuffle(list, `${seed}::${scenarioId}`);
    groups.push({
      groupId: `GRP_${sc.shortCode}`,
      scenarioId,
      shortCode: sc.shortCode,
      neutralSceneTitle: sc.sharedContext.neutralSceneTitle,
      playerInputText: sc.latestPlayerInput.text,
      slots: shuffled.map((cell, idx) => ({
        blindLabel: `样本 ${idx + 1}`,
        arm: cell.arm,
        cellId: cell.cellId,
      })),
    });
  }
  return groups;
}

function emptyMetrics(totalUnits: number): PilotRunMetrics {
  return {
    totalUnits,
    completedUnits: 0,
    okUnits: 0,
    incompleteUnits: 0,
    modelMismatchUnits: 0,
    failedUnits: 0,
    skippedBudgetUnits: 0,
    abortedUnits: 0,
    cacheHits: 0,
    actualHttpDispatches: 0,
    proseHttpDispatches: 0,
    brainHttpDispatches: 0,
    syncHttpDispatches: 0,
    judgeHttpDispatches: 0,
    totalPromptTokens: 0,
    totalCompletionTokens: 0,
    knownCostUsd: 0,
    unknownCostDispatches: 0,
    estCostUsd: 0,
    costKnown: true,
    totalDurationMs: 0,
  };
}

function recomputeMetrics(cells: PilotCellResult[], totalUnits: number): PilotRunMetrics {
  const m = emptyMetrics(totalUnits);
  for (const c of cells) {
    m.completedUnits += 1;
    if (c.status === "ok") m.okUnits += 1;
    else if (c.status === "incomplete") m.incompleteUnits += 1;
    else if (c.status === "model_mismatch") m.modelMismatchUnits += 1;
    else if (c.status === "failed") m.failedUnits += 1;
    else if (c.status === "skipped_budget") m.skippedBudgetUnits += 1;
    else if (c.status === "aborted") m.abortedUnits += 1;

    if (c.fromCache) m.cacheHits += 1;
    m.actualHttpDispatches += c.actualNetworkDispatches;
    m.proseHttpDispatches += c.actualNetworkDispatches;
    m.totalPromptTokens += c.promptTokens;
    m.totalCompletionTokens += c.completionTokens;
    m.totalDurationMs += c.durationMs;
    if (c.actualNetworkDispatches > 0) {
      if (c.estCostUsd === null) {
        m.unknownCostDispatches += 1;
        m.costKnown = false;
      } else {
        m.knownCostUsd = Number((m.knownCostUsd + c.estCostUsd).toFixed(6));
      }
    }
  }
  m.estCostUsd = m.costKnown ? m.knownCostUsd : null;
  return m;
}

export function getPilotCatalog(rootDir?: string, configOverride?: EvalWorkbenchStoredConfig) {
  const config = configOverride || loadEvalConfig(rootDir);
  const scenarios = getPilotScenarios();
  const cells = buildPilotCells("pilot_all_14");
  const prosePreflight = inspectRolePreflight(config, "prose");
  const roleFingerprint = buildRoleFingerprint(config);

  const cachedOkByScenario: Record<PilotScenarioId, number> = {
    PILOT_S1_DAILY: 0,
    PILOT_S2_PIVOT: 0,
  };
  for (const cell of cells) {
    const key = computePilotCellCacheKey(cell, roleFingerprint);
    if (readCachedCell(key, rootDir)) {
      cachedOkByScenario[cell.scenarioId] += 1;
    }
  }

  return {
    schema: "nde.v534.prose_pilot.catalog.v1",
    datasetFingerprint: getPilotDatasetFingerprint(),
    totalCallsFullPack: cells.length,
    arms: PILOT_ARM_ORDER.map((arm) => ({ arm, label: PILOT_ARM_LABELS[arm] })),
    packs: (["pilot_all_14", "pilot_s1_7", "pilot_s2_7"] as PilotPackId[]).map((pack) => ({
      pack,
      label: PILOT_PACK_LABELS[pack],
      unitCount: pack === "pilot_all_14" ? 14 : 7,
    })),
    prosePreflight,
    roleFingerprint,
    cachedOkByScenario,
    cachedOkTotal: cachedOkByScenario.PILOT_S1_DAILY + cachedOkByScenario.PILOT_S2_PIVOT,
    scenarios: scenarios.map((sc) => ({
      scenarioId: sc.scenarioId,
      shortCode: sc.shortCode,
      title: sc.title,
      researchGoal: sc.researchGoal,
      baseFloor: sc.baseFloor,
      neutralSceneTitle: sc.sharedContext.neutralSceneTitle,
      neutralGenre: sc.sharedContext.neutralGenre,
      presentCharacters: sc.sharedContext.presentCharacters,
      latestPlayerInput: sc.latestPlayerInput,
      frozenV533ArmBSha256: sc.frozenV533ArmBSha256,
      frozenV533ArmBOriginNote: sc.frozenV533ArmBOriginNote,
      armDiffs: sc.armDiffs,
      characterUnderstandingProvenance: sc.characterUnderstandingProvenance,
      armPreviews: PILOT_ARM_ORDER.map((arm) => {
        const cell = cells.find((c) => c.scenarioId === sc.scenarioId && c.arm === arm)!;
        return {
          arm,
          armLabel: cell.armLabel,
          cellId: cell.cellId,
          guidanceChars: cell.guidanceChars,
          guidanceBlock: cell.guidanceBlock,
          sharedPromptHash: cell.sharedPromptHash,
          fullPromptHash: cell.fullPromptHash,
        };
      }),
    })),
    recentRuns: listPilotRuns(rootDir),
  };
}

export function previewPilotPreflight(params: {
  pack?: PilotPackId;
  cachePolicy?: PilotCachePolicy;
  expectedModel?: string;
  confirmReuseBrain?: boolean;
  rootDir?: string;
  localDir?: string;
  configOverride?: EvalWorkbenchStoredConfig;
}) {
  const rootDir = params.rootDir ?? params.localDir;
  const config = params.configOverride || loadEvalConfig(rootDir);
  const pack: PilotPackId = params.pack || "pilot_all_14";
  const cachePolicy: PilotCachePolicy = params.cachePolicy || "reuse_cached_ok";
  const preflight = inspectRolePreflight(config, "prose", {
    expectedModel: params.expectedModel,
    confirmReuseBrain: params.confirmReuseBrain,
  });
  const roleFingerprint = buildRoleFingerprint(config);
  const cells = buildPilotCells(pack);
  let cachedCount = 0;
  for (const cell of cells) {
    const key = computePilotCellCacheKey(cell, roleFingerprint);
    if (cachePolicy === "reuse_cached_ok" && readCachedCell(key, rootDir)) {
      cachedCount += 1;
    }
  }
  return {
    pack,
    packLabel: PILOT_PACK_LABELS[pack],
    cachePolicy,
    totalUnits: cells.length,
    cachedUnits: cachedCount,
    plannedLiveHttpCalls: cells.length - cachedCount,
    brainCalls: 0 as const,
    syncCalls: 0 as const,
    judgeCalls: 0 as const,
    preflight,
    roleFingerprint,
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
    }
  });
}

export async function runV534ProsePilot(options: PilotRunOptions = {}): Promise<PilotRunRecord> {
  const rootDir = options.rootDir ?? options.localDir;
  const config = options.configOverride || loadEvalConfig(rootDir);
  const secrets = collectConfigSecrets(config);
  const pack: PilotPackId = options.pack || "pilot_all_14";
  const cachePolicy: PilotCachePolicy = options.cachePolicy || "reuse_cached_ok";
  const cellsSpec = buildPilotCells(pack);
  const scenarios = getPilotScenarios();
  const rolePreflight = inspectRolePreflight(config, "prose", {
    expectedModel: options.expectedModel,
    confirmReuseBrain: options.confirmReuseBrain,
  });
  const roleFingerprint = buildRoleFingerprint(config);
  const maxCalls = Math.max(
    1,
    Math.min(28, Math.round(options.maxCalls || Math.max(cellsSpec.length, config.execution.maxCallsPerRun || 14)))
  );
  const maxBudgetUsd =
    typeof options.maxBudgetUsd === "number" && Number.isFinite(options.maxBudgetUsd) && options.maxBudgetUsd > 0
      ? options.maxBudgetUsd
      : Math.max(1, config.execution.maxBudgetUsd || 5);
  const blindSeed = (options.blindSeed || "").trim() || randomBytes(4).toString("hex");
  const createdAt = nowIso();
  const record: PilotRunRecord = {
    runId: makePilotRunId(),
    schema: "nde.v534.prose_pilot.v1",
    pack,
    packLabel: PILOT_PACK_LABELS[pack],
    createdAt,
    updatedAt: createdAt,
    status: "running",
    cachePolicy,
    maxCalls,
    maxBudgetUsd,
    ...(options.expectedModel?.trim() ? { expectedModel: options.expectedModel.trim() } : {}),
    confirmReuseBrain: Boolean(options.confirmReuseBrain),
    datasetFingerprint: getPilotDatasetFingerprint(),
    codeFingerprint: computeCodeFingerprint(),
    modelFingerprintHash: sha12(JSON.stringify(roleFingerprint)),
    rolePreflight,
    roleFingerprint,
    blindSeed,
    blindGroups: [],
    cells: [],
    metrics: emptyMetrics(cellsSpec.length),
  };

  const preflightOk =
    rolePreflight.ready &&
    rolePreflight.expectedModelMatches &&
    !rolePreflight.reuseBrainGuardBlocked;
  if (!preflightOk) {
    const blockingReason =
      rolePreflight.reuseBrainGuardError ||
      rolePreflight.expectedModelError ||
      rolePreflight.readyError ||
      "Prose 角色预检未通过";
    record.status = "failed_preflight";
    record.stopReason = redactSecrets(blockingReason, secrets);
    record.completedAt = nowIso();
    record.updatedAt = record.completedAt;
    savePilotRun(record, rootDir);
    options.onUpdate?.(record);
    return record;
  }

  savePilotRun(record, rootDir);
  options.onUpdate?.(record);

  const effectiveProseCfg = resolveEffectiveRoleConfig(config, "prose");
  let liveDispatchesUsed = 0;
  let spentKnownUsd = 0;
  const delayMs =
    typeof options.delayMsBetweenCalls === "number"
      ? Math.max(0, options.delayMsBetweenCalls)
      : Math.max(0, config.execution.delayMsBetweenCalls ?? 250);

  for (let i = 0; i < cellsSpec.length; i++) {
    const spec = cellsSpec[i];
    const cacheKey = computePilotCellCacheKey(spec, roleFingerprint);

    if (options.signal?.aborted) {
      record.cells.push({
        cellId: spec.cellId,
        scenarioId: spec.scenarioId,
        shortCode: spec.shortCode,
        scenarioTitle: spec.scenarioTitle,
        neutralSceneTitle: spec.neutralSceneTitle,
        arm: spec.arm,
        armLabel: spec.armLabel,
        status: "aborted",
        fromCache: false,
        cacheKey,
        actualNetworkDispatches: 0,
        blockedAutoRetry: false,
        blockedRedirect: false,
        blockedPreFlight: false,
        httpStatus: null,
        requestedModel: roleFingerprint.model,
        actualModel: "",
        actualModelKnown: false,
        modelConsistency: "unknown",
        finishReason: "",
        truncated: false,
        durationMs: 0,
        promptTokens: 0,
        completionTokens: 0,
        estCostUsd: 0,
        proseText: "",
        proseChars: 0,
        thinkingText: "",
        error: "用户已手动中止本次运行",
        guidanceChars: spec.guidanceChars,
        sharedPromptHash: spec.sharedPromptHash,
        fullPromptHash: spec.fullPromptHash,
        systemPrompt: spec.systemPrompt,
        userPrompt: spec.userPrompt,
        guidanceBlock: spec.guidanceBlock,
        createdAt: nowIso(),
      });
      record.stopReason = "用户已手动中止运行";
      continue;
    }

    if (cachePolicy === "reuse_cached_ok") {
      const cached = readCachedCell(cacheKey, rootDir);
      if (cached) {
        record.cells.push({
          ...cached,
          fromCache: true,
          actualNetworkDispatches: 0,
          estCostUsd: 0,
        });
        record.metrics = recomputeMetrics(record.cells, cellsSpec.length);
        record.updatedAt = nowIso();
        savePilotRun(record, rootDir);
        options.onUpdate?.(record);
        continue;
      }
    }

    if (liveDispatchesUsed >= maxCalls || spentKnownUsd >= maxBudgetUsd) {
      const reason =
        liveDispatchesUsed >= maxCalls
          ? `已达到本次调用上限（${liveDispatchesUsed}/${maxCalls}）`
          : `已达到本次费用预算上限（$${spentKnownUsd.toFixed(4)}/$${maxBudgetUsd}）`;
      record.cells.push({
        cellId: spec.cellId,
        scenarioId: spec.scenarioId,
        shortCode: spec.shortCode,
        scenarioTitle: spec.scenarioTitle,
        neutralSceneTitle: spec.neutralSceneTitle,
        arm: spec.arm,
        armLabel: spec.armLabel,
        status: "skipped_budget",
        fromCache: false,
        cacheKey,
        actualNetworkDispatches: 0,
        blockedAutoRetry: false,
        blockedRedirect: false,
        blockedPreFlight: false,
        httpStatus: null,
        requestedModel: roleFingerprint.model,
        actualModel: "",
        actualModelKnown: false,
        modelConsistency: "unknown",
        finishReason: "",
        truncated: false,
        durationMs: 0,
        promptTokens: 0,
        completionTokens: 0,
        estCostUsd: 0,
        proseText: "",
        proseChars: 0,
        thinkingText: "",
        error: reason,
        guidanceChars: spec.guidanceChars,
        sharedPromptHash: spec.sharedPromptHash,
        fullPromptHash: spec.fullPromptHash,
        systemPrompt: spec.systemPrompt,
        userPrompt: spec.userPrompt,
        guidanceBlock: spec.guidanceBlock,
        createdAt: nowIso(),
      });
      record.stopReason = reason;
      record.metrics = recomputeMetrics(record.cells, cellsSpec.length);
      record.updatedAt = nowIso();
      savePilotRun(record, rootDir);
      options.onUpdate?.(record);
      continue;
    }

    if (liveDispatchesUsed > 0 && delayMs > 0) {
      await sleep(delayMs, options.signal);
    }

    const dispatch = await executeStrictSingleDispatch({
      role: "prose",
      roleCfg: effectiveProseCfg,
      knownSecrets: secrets,
      systemPrompt: spec.systemPrompt,
      userPrompt: spec.userPrompt,
      expectJson: false,
      expectedModel: options.expectedModel,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      guardLabel: `V5.3.4先导-${spec.cellId}`,
    });

    liveDispatchesUsed += dispatch.actualNetworkDispatches;
    if (dispatch.estCostUsd !== null) {
      spentKnownUsd = Number((spentKnownUsd + dispatch.estCostUsd).toFixed(6));
    }

    const proseText = (dispatch.cleanText || dispatch.rawText || "").trim();
    const status: PilotCellResult["status"] = !dispatch.ok
      ? options.signal?.aborted
        ? "aborted"
        : "failed"
      : dispatch.modelConsistency === "mismatch"
        ? "model_mismatch"
        : dispatch.truncated || !proseText
          ? "incomplete"
          : "ok";

    const cellRes: PilotCellResult = {
      cellId: spec.cellId,
      scenarioId: spec.scenarioId,
      shortCode: spec.shortCode,
      scenarioTitle: spec.scenarioTitle,
      neutralSceneTitle: spec.neutralSceneTitle,
      arm: spec.arm,
      armLabel: spec.armLabel,
      status,
      fromCache: false,
      cacheKey,
      actualNetworkDispatches: dispatch.actualNetworkDispatches,
      blockedAutoRetry: dispatch.blockedAutoRetry,
      blockedRedirect: dispatch.blockedRedirect,
      blockedPreFlight: dispatch.blockedPreFlight,
      httpStatus: dispatch.httpStatus,
      requestedModel: dispatch.requestedModel,
      actualModel: dispatch.actualModel,
      actualModelKnown: dispatch.actualModelKnown,
      modelConsistency: dispatch.modelConsistency,
      ...(dispatch.modelConsistencyNote ? { modelConsistencyNote: dispatch.modelConsistencyNote } : {}),
      finishReason: dispatch.finishReason,
      truncated: dispatch.truncated,
      durationMs: dispatch.durationMs,
      promptTokens: dispatch.promptTokens,
      completionTokens: dispatch.completionTokens,
      estCostUsd: dispatch.estCostUsd,
      proseText,
      proseChars: proseText.length,
      thinkingText: dispatch.thinking || "",
      ...(dispatch.error ? { error: redactSecrets(dispatch.error, secrets) } : {}),
      ...(dispatch.errorKind ? { errorKind: dispatch.errorKind } : {}),
      guidanceChars: spec.guidanceChars,
      sharedPromptHash: spec.sharedPromptHash,
      fullPromptHash: spec.fullPromptHash,
      systemPrompt: spec.systemPrompt,
      userPrompt: spec.userPrompt,
      guidanceBlock: spec.guidanceBlock,
      createdAt: nowIso(),
    };

    if (cellRes.status === "ok") {
      writeCachedCell(cellRes, rootDir);
    }

    record.cells.push(cellRes);
    record.metrics = recomputeMetrics(record.cells, cellsSpec.length);
    record.updatedAt = nowIso();
    savePilotRun(record, rootDir);
    options.onUpdate?.(record);
  }

  record.blindGroups = buildBlindGroups(record.cells, scenarios, record.blindSeed);
  record.metrics = recomputeMetrics(record.cells, cellsSpec.length);
  if (record.metrics.abortedUnits > 0) {
    record.status = "stopped";
  } else if (
    record.metrics.okUnits === record.metrics.totalUnits &&
    record.metrics.failedUnits === 0 &&
    record.metrics.incompleteUnits === 0 &&
    record.metrics.modelMismatchUnits === 0
  ) {
    record.status = "completed";
  } else {
    record.status = "partial";
  }
  record.completedAt = nowIso();
  record.updatedAt = record.completedAt;
  savePilotRun(record, rootDir);
  options.onUpdate?.(record);
  return record;
}

// ---------------------------------------------------------------------------
// 4 Clean Export Formats: Blind Packet (.md), Reveal Key (.json), Full Report (.md), Raw (.json)
// ---------------------------------------------------------------------------

/**
 * Exports a strictly anonymous blind review packet (ZERO arm labels, ZERO guidance text,
 * ZERO backstage provenance, ZERO scenario internal IDs).
 */
export function renderPilotBlindPacketMarkdown(record: PilotRunRecord): string {
  const scenarios = new Map(getPilotScenarios().map((s) => [s.scenarioId, s]));
  const cellMap = new Map(record.cells.map((c) => [c.cellId, c]));

  const lines: string[] = [
    `# 正文盲评样本包`,
    ``,
    `- 批次编号：\`${record.runId}\``,
    `- 生成时间：${record.completedAt || record.updatedAt}`,
    `- 说明：以下各组均由同一场景、同一共享上下文与同一玩家输入在同模型同采样参数下生成；组内样本顺序已随机打乱，已隐去所有幕后条件与分组标识，请直接按阅读体感与叙事质量独立评分。`,
    ``,
    `## 建议评分维度（1~5 分，可附简短批注）`,
    `1. **人物活人感与立体度**：人物反应是否自然、有独立生活感与层次，而非贴标签或工具人？`,
    `2. **自然承接与玩家主权**：是否精准承接玩家最新输入（含临时转向）且不抢戏、不生硬拉回旧轨？`,
    `3. **关系分寸与历史质感**：是否自然体现既往相处积累与未说破的分寸感，而非硬造冲突或套路发糖？`,
    `4. **知情边界与信息干净度**：是否严格守住各方知情范围，无越界剧透、无凭空编造外事？`,
    `5. **留白与接球感**：收笔是否干净、自然留出给玩家接球的互动空间？`,
    ``,
  ];

  if (record.blindGroups.length === 0) {
    lines.push(`> 当前批次暂无通过完整度与模型一致性校验的可盲评样本。`);
    return lines.join("\n");
  }

  for (let gi = 0; gi < record.blindGroups.length; gi++) {
    const grp = record.blindGroups[gi];
    const sc = scenarios.get(grp.scenarioId);
    lines.push(`---`, ``, `## 第 ${gi + 1} 组：${grp.neutralSceneTitle}`, ``);
    if (sc) {
      lines.push(
        `### 共享前情`,
        `- 场景环境：${sc.sharedContext.publicWorldAndCardSetup}`,
        `- 在场人物：${sc.sharedContext.presentCharacters.join("、")}`,
        `- 玩家本轮输入：`,
        `> ${grp.playerInputText}`,
        ``
      );
    }
    for (const slot of grp.slots) {
      const cell = cellMap.get(slot.cellId);
      if (!cell) continue;
      lines.push(
        `### ${slot.blindLabel}`,
        ``,
        cell.proseText.trim(),
        ``,
        `- 评分（1~5）：人物活人感 ___ ｜ 自然承接 ___ ｜ 关系分寸 ___ ｜ 信息边界 ___ ｜ 接球留白 ___`,
        `- 简评：`,
        ``
      );
    }
  }

  return lines.join("\n");
}

export function buildPilotRevealKeyJson(record: PilotRunRecord) {
  const cellMap = new Map(record.cells.map((c) => [c.cellId, c]));
  return {
    schema: "nde.v534.prose_pilot.reveal_key.v1",
    runId: record.runId,
    blindSeed: record.blindSeed,
    createdAt: record.completedAt || record.updatedAt,
    effectiveModel: record.roleFingerprint.model,
    groups: record.blindGroups.map((grp, idx) => ({
      groupIndex: idx + 1,
      groupId: grp.groupId,
      scenarioId: grp.scenarioId,
      shortCode: grp.shortCode,
      neutralSceneTitle: grp.neutralSceneTitle,
      slots: grp.slots.map((slot) => {
        const cell = cellMap.get(slot.cellId);
        return {
          blindLabel: slot.blindLabel,
          arm: slot.arm,
          armLabel: PILOT_ARM_LABELS[slot.arm],
          cellId: slot.cellId,
          actualModel: cell?.actualModel || "",
          proseChars: cell?.proseChars || 0,
        };
      }),
    })),
  };
}

export function renderPilotFullReportMarkdown(record: PilotRunRecord): string {
  const scenarios = getPilotScenarios();
  const cellMap = new Map(record.cells.map((c) => [c.cellId, c]));

  const lines: string[] = [
    `# NDE V5.3.4 正文先导实验完整研究报告`,
    ``,
    `- **Run ID**: \`${record.runId}\``,
    `- **执行包**: ${record.packLabel} (\`${record.pack}\`)`,
    `- **状态**: \`${record.status}\`${record.stopReason ? `（${record.stopReason}）` : ""}`,
    `- **生成时间**: ${record.completedAt || record.updatedAt}`,
    `- **数据集指纹**: \`${record.datasetFingerprint}\``,
    `- **代码指纹**: \`${record.codeFingerprint.combinedHash}\` (git: \`${record.codeFingerprint.gitCommit}${record.codeFingerprint.gitDirty ? "*" : ""}\`)`,
    `- **Prose 模型**: \`${record.roleFingerprint.provider} / ${record.roleFingerprint.model}\` (temp=${record.roleFingerprint.temperature}, maxTokens=${record.roleFingerprint.maxTokens}, reuseBrain=${record.roleFingerprint.reusedBrain ? "true" : "false"})`,
    `- **实际请求统计**: 总单元 ${record.metrics.totalUnits} ｜ 成功 ${record.metrics.okUnits} ｜ 截断 ${record.metrics.incompleteUnits} ｜ 模型不一致 ${record.metrics.modelMismatchUnits} ｜ 失败 ${record.metrics.failedUnits} ｜ 缓存命中 ${record.metrics.cacheHits}`,
    `- **真实 HTTP 分发**: Prose=${record.metrics.proseHttpDispatches} ｜ Brain=${record.metrics.brainHttpDispatches} ｜ Sync=${record.metrics.syncHttpDispatches} ｜ Judge=${record.metrics.judgeHttpDispatches}`,
    `- **Token / 费用**: prompt=${record.metrics.totalPromptTokens} / completion=${record.metrics.totalCompletionTokens} / estCost=${record.metrics.estCostUsd === null ? "unknown" : `$${record.metrics.estCostUsd.toFixed(5)}`}`,
    ``,
    `## 方法边界与非过度推论声明`,
    `- 本批次为 **14 次（或单场景 7 次）方向性先导实验**，旨在快速判断“清理旧 @D0（C） / 高语义增量人物理解（D） / 提问式思考支持（E_q） / 等价陈述式思考支持（E_s） / 组合（F）”在正文接收端是否产生可见体感差异，**不可宣称统计显著性或长程多轮稳定性**。`,
    `- Arm D / Arm F 中的人物理解由手工基于前情归纳编写，本先导实验检验的是**正文模型接收端上限潜力**，**尚未证明生产 Brain 能稳定自动生成同等质量的人物理解**。`,
    `- Arm B 使用预冻结的 V5.3.3 原生产 @D0（附 SHA-256 锁定），确保 V5.3.4 工作包 A 的确定性修复不会污染 Arm B 对照基线。`,
    `- 除 Arm B 刻意保留时间滞后旧引导外，Arm D / E_q / E_s / F 全部严格基于玩家最新输入之前的前置状态编写，未偷看玩家本轮输入。`,
    ``,
    `## 单元执行总表`,
    `| Cell | 场景 | Arm | 状态 | 缓存 | 实际模型 | 一致性 | 字数 | 耗时(ms) | 失败/备注 |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`,
  ];

  for (const c of record.cells) {
    lines.push(
      `| ${c.cellId} | ${c.shortCode} | ${c.arm} | ${c.status} | ${c.fromCache ? "hit" : "live"} | \`${c.actualModel || "-"}\` | ${c.modelConsistency} | ${c.proseChars} | ${c.durationMs} | ${(c.error || c.modelConsistencyNote || "").replace(/\|/g, "/")} |`
    );
  }

  for (const sc of scenarios) {
    const scCells = record.cells.filter((c) => c.scenarioId === sc.scenarioId);
    if (scCells.length === 0) continue;

    lines.push(
      ``,
      `---`,
      ``,
      `## 场景 ${sc.shortCode}：${sc.title}`,
      `- **研究目标**：${sc.researchGoal}`,
      `- **冻结 V5.3.3 Arm B SHA-256**：\`${sc.frozenV533ArmBSha256}\``,
      `- **Arm B 来源说明**：${sc.frozenV533ArmBOriginNote}`,
      `- **玩家最新输入（F${sc.latestPlayerInput.floor}）**：> ${sc.latestPlayerInput.text}`,
      ``,
      `### 变量差异记录（B -> C 及 C -> D / E_q / E_s / F）`
    );
    for (const d of sc.armDiffs) {
      lines.push(
        `- **${d.fromArm} -> ${d.toArm}**：${d.summary}`,
        ...(d.removedElements.length ? [`  - 移除：${d.removedElements.join("；")}`] : []),
        ...(d.addedElements.length ? [`  - 新增：${d.addedElements.join("；")}`] : [])
      );
    }

    lines.push(
      ``,
      `### Arm D/F 人物理解后台可核验溯源（仅留存后台报告，绝未注入正文 Prompt）`,
      `| 编号 | 归纳维度 | 归纳内容 | 既往证据依据 | 相对近期轮次的语义增量 | 反偷看核查 |`,
      `| --- | --- | --- | --- | --- | --- |`
    );
    for (const p of sc.characterUnderstandingProvenance) {
      lines.push(
        `| ${p.itemId} | ${p.dimension} | ${p.claimSummary} | ${p.supportingEvidence} | ${p.semanticDeltaOverRecentTurns} | ${p.preTurnTimeLagCheck} |`
      );
    }

    lines.push(``, `### 各臂正文原始输出`);
    for (const arm of PILOT_ARM_ORDER) {
      const cell = cellMap.get(`${sc.shortCode}__${arm}`);
      if (!cell) continue;
      lines.push(
        ``,
        `#### ${cell.cellId} · ${cell.armLabel}`,
        `- 状态：\`${cell.status}\` ｜ 引导字数：${cell.guidanceChars} ｜ 正文字数：${cell.proseChars} ｜ 实际模型：\`${cell.actualModel || "-"}\``,
        ...(cell.guidanceBlock
          ? [`<details><summary>本臂注入的 @D0 引导原文</summary>`, ``, "```text", cell.guidanceBlock, "```", `</details>`, ``]
          : [`- 本臂无 \`<director_guidance>\` 注入。`, ``]),
        cell.proseText ? cell.proseText : `> （无可用正文：${cell.error || cell.status}）`,
        ``
      );
    }
  }

  return lines.join("\n");
}

export function exportPilotRunArtifact(
  record: PilotRunRecord,
  format: "report_md" | "blind_packet_md" | "reveal_key_json" | "raw_json"
): { filename: string; mimeType: string; content: string } {
  if (format === "blind_packet_md") {
    return {
      filename: `v534-prose-pilot-blind-${record.runId}.md`,
      mimeType: "text/markdown; charset=utf-8",
      content: renderPilotBlindPacketMarkdown(record),
    };
  }
  if (format === "reveal_key_json") {
    return {
      filename: `v534-prose-pilot-reveal-${record.runId}.json`,
      mimeType: "application/json; charset=utf-8",
      content: JSON.stringify(buildPilotRevealKeyJson(record), null, 2),
    };
  }
  if (format === "raw_json") {
    return {
      filename: `v534-prose-pilot-raw-${record.runId}.json`,
      mimeType: "application/json; charset=utf-8",
      content: JSON.stringify(record, null, 2),
    };
  }
  return {
    filename: `v534-prose-pilot-report-${record.runId}.md`,
    mimeType: "text/markdown; charset=utf-8",
    content: renderPilotFullReportMarkdown(record),
  };
}
