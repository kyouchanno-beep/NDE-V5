import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { compileAdvisoryCompass } from "../nde-v5/firewall.ts";
import { validateAndSanitizeSyncResult } from "../nde-v5/llm.ts";
import { buildSyncPrompt } from "../nde-v5/prompts.ts";
import {
  applySyncResult,
  clonePlain,
  createDefaultApiSettings,
  evaluateBrainWakeup,
  type BrainWakeupDecision,
} from "../nde-v5/state.ts";
import type {
  HarvestedContext,
  NdeV5State,
  SyncCheckResult,
} from "../nde-v5/types.ts";
import {
  BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT,
  buildBatch0ProseUserPrompt,
  getBatch0ProseCases,
  getBatch0SmallPizzaConfig,
  getBatch0SyncReplayChains,
  type Batch0ArmId,
  type Batch0InputKind,
  type Batch0ProseCaseSpec,
} from "./batch0-datasets.ts";
import {
  buildModelFingerprint,
  collectConfigSecrets,
  computeCodeFingerprint,
  getEvalLocalDir,
  loadEvalConfig,
  redactSecrets,
  resolveEffectiveRoleConfig,
  type EvalCodeFingerprint,
  type EvalWorkbenchStoredConfig,
  type RoleModelFingerprint,
} from "./config-store.ts";
import {
  executeStrictSingleDispatch,
  inspectRolePreflight,
  type RolePreflightSummary,
} from "./strict-transport.ts";

export type Batch0ProsePackId = "prose_pivot_12" | "prose_followup_12" | "prose_full_24";
export type Batch0PlanPackId = Batch0ProsePackId | "sync_replay" | "small_pizza_step";
export type Batch0CachePolicy = "reuse_cached_ok" | "force_resample";

export const SAFE_BATCH0_ID_RE = /^[A-Za-z0-9_-]{3,80}$/;

function assertSafeBatch0Id(id: string, label: string): string {
  const clean = String(id || "").trim();
  if (!SAFE_BATCH0_ID_RE.test(clean)) {
    throw new Error(`无效的 ${label}：${clean.slice(0, 40)}`);
  }
  return clean;
}

function assertInsideDir(baseDir: string, targetPath: string): string {
  const resolvedBase = resolve(baseDir);
  const resolvedTarget = resolve(targetPath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + sep)) {
    throw new Error("检测到非法路径访问，已拦截。");
  }
  return resolvedTarget;
}

function getBatch0Dir(rootDir?: string): string {
  return join(getEvalLocalDir(rootDir), "batch0");
}

function getBatch0CacheDir(rootDir?: string): string {
  return join(getBatch0Dir(rootDir), "cache");
}

function getBatch0RunsDir(rootDir?: string): string {
  return join(getBatch0Dir(rootDir), "runs");
}

function getBatch0IndexPath(rootDir?: string): string {
  return join(getBatch0Dir(rootDir), "index.json");
}

function getBatch0PizzaDir(rootDir?: string): string {
  return join(getBatch0Dir(rootDir), "pizza-sessions");
}

function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

function makeBatch0Id(prefix: string): string {
  const d = new Date();
  const stamp = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
    String(d.getHours()).padStart(2, "0"),
    String(d.getMinutes()).padStart(2, "0"),
    String(d.getSeconds()).padStart(2, "0"),
  ].join("");
  const rand = randomBytes(2).toString("hex");
  return `${prefix}_${stamp}_${rand}`;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Batch0ProseCellResult {
  cellId: string;
  caseId: string;
  sourceId: string;
  title: string;
  inputId: string;
  inputKind: Batch0InputKind;
  inputLabel: string;
  inputText: string;
  arm: Batch0ArmId;
  status: "pending" | "running" | "ok" | "failed" | "skipped_budget" | "aborted";
  fromCache: boolean;
  actualNetworkDispatches: number;
  blockedAutoRetry: boolean;
  blockedRedirect: boolean;
  blockedPreFlight: boolean;
  httpStatus: number | null;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  finishReason: string;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  proseText: string;
  proseChars: number;
  rawText: string;
  thinking: string;
  error?: string;
  errorKind?: string;
  cacheKey: string;
  systemPrompt: string;
  userPrompt: string;
}

export interface Batch0BlindGroup {
  groupId: string;
  caseId: string;
  sourceId: string;
  title: string;
  genre: string;
  charName: string;
  userName: string;
  baseFloor: number;
  inputId: string;
  inputKind: Batch0InputKind;
  inputLabel: string;
  inputText: string;
  publicBackstory: string;
  recentPublicTurns: Array<{ floor: number; role: "user" | "assistant"; text: string }>;
  entries: Array<{
    blindLabel: string;
    arm: Batch0ArmId;
    cellId: string;
  }>;
}

export interface Batch0SyncReplayTurnResult {
  turnIndex: number;
  floor: number;
  swipeId: number;
  playerInput: string;
  assistantProse: string;
  observationNotes: string;
  observeCrossSceneNoImprovSeed: boolean;
  counterfactualSkippedBrainReplan: boolean;
  status: "ok" | "failed" | "skipped_wakeup" | "skipped_budget" | "aborted";
  actualNetworkDispatches: number;
  blockedAutoRetry: boolean;
  blockedRedirect: boolean;
  blockedPreFlight: boolean;
  httpStatus: number | null;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  finishReason: string;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  rawText: string;
  cleanText: string;
  thinking: string;
  parsedSync: SyncCheckResult | null;
  validationError?: string;
  error?: string;
  errorKind?: string;
  funnelBefore: string;
  funnelAfter: string;
  sparksBeforeSummary: Array<{ id: string; status: string; focusTag?: string }>;
  sparksAfterSummary: Array<{ id: string; status: string; focusTag?: string }>;
  clocksBefore: Array<{ id: string; progress: number; maxSteps: number }>;
  clocksAfter: Array<{ id: string; progress: number; maxSteps: number }>;
  factsAdded: Array<{
    content: string;
    epistemic?: string;
    holders?: string[];
    involved?: string[];
  }>;
  wakeupDecision: BrainWakeupDecision | null;
  crossSceneNoImprovSeedObservation?: {
    triggered: boolean;
    funnelDroppedToSpread: boolean;
    improvSeedWasBlank: boolean;
    note: string;
  };
  systemPrompt: string;
  userPrompt: string;
}

export interface Batch0SyncReplayChainResult {
  chainId: string;
  title: string;
  category: "core_pack3" | "extra_research";
  researchGoal: string;
  baseFloor: number;
  sampleFingerprint: string;
  stoppedOnWakeup: boolean;
  stopWakeupFloor: number | null;
  stopWakeupKind: string | null;
  stopWakeupReason: string | null;
  turns: Batch0SyncReplayTurnResult[];
}

export interface Batch0RunMetrics {
  totalUnits: number;
  completedUnits: number;
  okUnits: number;
  failedUnits: number;
  skippedBudgetUnits: number;
  abortedUnits: number;
  cacheHits: number;
  actualHttpDispatches: number;
  proseHttpDispatches: number;
  syncHttpDispatches: number;
  brainHttpDispatches: 0;
  judgeHttpDispatches: 0;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  estCostUsd: number | null;
  costKnown: boolean;
  totalDurationMs: number;
}

export interface Batch0RunRecord {
  runId: string;
  kind: "prose_compare" | "sync_replay";
  pack: Batch0ProsePackId | "sync_replay";
  packLabel: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  status: "running" | "completed" | "stopped" | "failed_preflight" | "partial";
  stopReason?: string;
  cachePolicy?: Batch0CachePolicy;
  maxCalls: number;
  expectedModel?: string;
  stopOnBrainWakeup?: boolean;
  continueAfterWakeup?: boolean;
  codeFingerprint: EvalCodeFingerprint;
  modelFingerprintHash: string;
  rolePreflight: RolePreflightSummary;
  roleFingerprint: RoleModelFingerprint;
  blindSeed?: string;
  blindGroups?: Batch0BlindGroup[];
  proseCells?: Batch0ProseCellResult[];
  syncChains?: Batch0SyncReplayChainResult[];
  metrics: Batch0RunMetrics;
}

export interface Batch0RunIndexEntry {
  runId: string;
  kind: Batch0RunRecord["kind"];
  pack: Batch0RunRecord["pack"];
  packLabel: string;
  createdAt: string;
  updatedAt: string;
  status: Batch0RunRecord["status"];
  effectiveModel: string;
  reusedBrain: boolean;
  okUnits: number;
  totalUnits: number;
  actualHttpDispatches: number;
  cacheHits: number;
  failedUnits: number;
}

export interface Batch0SmallPizzaTurnRecord {
  turnIndex: number;
  userFloor: number;
  assistantFloor: number;
  playerInput: string;
  recommendedInputUsed: boolean;
  counterfactualSkippedBrainReplan: boolean;
  d0StageMode: string;
  d0SelectedSparkIds: string[];
  d0Text: string;
  proseStatus: "ok" | "failed";
  proseModel: string;
  proseActualModel: string;
  proseHttpDispatches: number;
  proseDurationMs: number;
  proseText: string;
  proseChars: number;
  proseError?: string;
  syncStatus: "ok" | "failed" | "skipped_prose_failed";
  syncModel: string;
  syncActualModel: string;
  syncHttpDispatches: number;
  syncDurationMs: number;
  syncRawText: string;
  parsedSync: SyncCheckResult | null;
  syncError?: string;
  funnelBefore: string;
  funnelAfter: string;
  sparksBefore: Array<{ id: string; status: string; onstage_spark: string }>;
  sparksAfter: Array<{ id: string; status: string; onstage_spark: string }>;
  wakeupDecision: BrainWakeupDecision | null;
  createdAt: string;
}

export interface Batch0SmallPizzaSession {
  sessionId: string;
  title: string;
  caseId: "BRAIN-01";
  refFile: string;
  sampleFingerprint: string;
  createdAt: string;
  updatedAt: string;
  baseFloor: number;
  currentFloor: number;
  maxTurnsBudget: 5;
  stoppedOnWakeup: boolean;
  stopWakeupReason: string | null;
  stopWakeupKind: string | null;
  brainHttpDispatches: 0;
  judgeHttpDispatches: 0;
  totalProseHttpDispatches: number;
  totalSyncHttpDispatches: number;
  recommendedInputs: Array<{ turnIndex: 1 | 2; text: string; note: string }>;
  evaluationCriteria: string[];
  state: NdeV5State;
  ctx: HarvestedContext;
  turns: Batch0SmallPizzaTurnRecord[];
}

export interface Batch0SmallPizzaSessionSummary {
  sessionId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  turnsCompleted: number;
  maxTurnsBudget: 5;
  stoppedOnWakeup: boolean;
  stopWakeupReason: string | null;
  totalProseHttpDispatches: number;
  totalSyncHttpDispatches: number;
}

export interface Batch0PlanPreview {
  pack: Batch0PlanPackId;
  packLabel: string;
  rolePreflights: {
    prose?: RolePreflightSummary;
    sync?: RolePreflightSummary;
  };
  totalUnits: number;
  cacheHitUnits: number;
  projectedNewHttpCalls: number;
  maxCalls: number;
  blockedByPreflight: boolean;
  blockReasons: string[];
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Active Run Registry (for async UI polling + Stop button)
// ---------------------------------------------------------------------------

interface ActiveBatch0Entry {
  controller: AbortController;
  snapshot: Batch0RunRecord;
}

const activeBatch0Runs = new Map<string, ActiveBatch0Entry>();

export function getActiveBatch0RunIds(): string[] {
  return Array.from(activeBatch0Runs.keys());
}

export function getActiveBatch0RunSnapshot(runId: string): Batch0RunRecord | null {
  const entry = activeBatch0Runs.get(runId);
  return entry ? clonePlain(entry.snapshot) : null;
}

export function stopBatch0Run(runId: string): boolean {
  const entry = activeBatch0Runs.get(runId);
  if (!entry) return false;
  entry.controller.abort();
  return true;
}

// ---------------------------------------------------------------------------
// Persistence Helpers
// ---------------------------------------------------------------------------

interface ProseCacheRecord {
  cacheKey: string;
  savedAt: string;
  caseId: string;
  inputId: string;
  arm: Batch0ArmId;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  finishReason: string;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  proseText: string;
  rawText: string;
  thinking: string;
}

function computeProseCellCacheKey(params: {
  caseId: string;
  inputId: string;
  arm: Batch0ArmId;
  roleFingerprint: RoleModelFingerprint;
  systemPrompt: string;
  userPrompt: string;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        v: "batch0_prose_v1",
        caseId: params.caseId,
        inputId: params.inputId,
        arm: params.arm,
        provider: params.roleFingerprint.provider,
        endpointHost: params.roleFingerprint.endpointHost,
        model: params.roleFingerprint.model,
        temperature: params.roleFingerprint.temperature,
        maxTokens: params.roleFingerprint.maxTokens,
        useArmor: params.roleFingerprint.useArmor,
        systemPrompt: params.systemPrompt,
        userPrompt: params.userPrompt,
      })
    )
    .digest("hex")
    .slice(0, 32);
}

function readProseCache(cacheKey: string, rootDir?: string): ProseCacheRecord | null {
  const cacheDir = getBatch0CacheDir(rootDir);
  const filePath = assertInsideDir(cacheDir, join(cacheDir, `${cacheKey}.json`));
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as ProseCacheRecord;
    if (parsed && typeof parsed.proseText === "string" && parsed.proseText.trim().length > 0) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeProseCache(record: ProseCacheRecord, rootDir?: string): void {
  if (!record.proseText || !record.proseText.trim()) return;
  const cacheDir = getBatch0CacheDir(rootDir);
  ensureDir(cacheDir);
  const filePath = assertInsideDir(cacheDir, join(cacheDir, `${record.cacheKey}.json`));
  writeFileSync(filePath, JSON.stringify(record, null, 2), "utf-8");
}

function toIndexEntry(run: Batch0RunRecord): Batch0RunIndexEntry {
  return {
    runId: run.runId,
    kind: run.kind,
    pack: run.pack,
    packLabel: run.packLabel,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    status: run.status,
    effectiveModel: run.rolePreflight.effectiveModel || "(未配置)",
    reusedBrain: run.rolePreflight.reusedBrain,
    okUnits: run.metrics.okUnits,
    totalUnits: run.metrics.totalUnits,
    actualHttpDispatches: run.metrics.actualHttpDispatches,
    cacheHits: run.metrics.cacheHits,
    failedUnits: run.metrics.failedUnits,
  };
}

export function listBatch0Runs(rootDir?: string): Batch0RunIndexEntry[] {
  const idxPath = getBatch0IndexPath(rootDir);
  if (!existsSync(idxPath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(idxPath, "utf-8")) as Batch0RunIndexEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveBatch0Run(run: Batch0RunRecord, rootDir?: string): void {
  const safeId = assertSafeBatch0Id(run.runId, "Batch 0 runId");
  const runsDir = getBatch0RunsDir(rootDir);
  ensureDir(runsDir);
  const runPath = assertInsideDir(runsDir, join(runsDir, `${safeId}.json`));
  writeFileSync(runPath, JSON.stringify(run, null, 2), "utf-8");

  const existing = listBatch0Runs(rootDir).filter((r) => r.runId !== safeId);
  const nextIndex = [toIndexEntry(run), ...existing].slice(0, 120);
  ensureDir(getBatch0Dir(rootDir));
  writeFileSync(getBatch0IndexPath(rootDir), JSON.stringify(nextIndex, null, 2), "utf-8");
}

export function loadBatch0Run(runId: string, rootDir?: string): Batch0RunRecord | null {
  const active = getActiveBatch0RunSnapshot(runId);
  if (active) return active;
  if (!SAFE_BATCH0_ID_RE.test(String(runId || ""))) return null;
  const runsDir = getBatch0RunsDir(rootDir);
  const runPath = assertInsideDir(runsDir, join(runsDir, `${runId}.json`));
  if (!existsSync(runPath)) return null;
  try {
    return JSON.parse(readFileSync(runPath, "utf-8")) as Batch0RunRecord;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Helpers: Cell Matrix & Blind Shuffling
// ---------------------------------------------------------------------------

const ARMS: Batch0ArmId[] = ["A", "B", "C", "D"];

function getGuidanceForArm(caseSpec: Batch0ProseCaseSpec, arm: Batch0ArmId): string | undefined {
  if (arm === "A") return undefined;
  if (arm === "B") return caseSpec.armBText;
  if (arm === "C") return caseSpec.armCText;
  return caseSpec.armDText;
}

interface PlannedProseCell {
  cellId: string;
  caseSpec: Batch0ProseCaseSpec;
  inputId: string;
  inputKind: Batch0InputKind;
  inputLabel: string;
  inputText: string;
  arm: Batch0ArmId;
  systemPrompt: string;
  userPrompt: string;
  cacheKey: string;
}

function buildPlannedProseCells(params: {
  pack: Batch0ProsePackId;
  roleFingerprint: RoleModelFingerprint;
  onlyCellIds?: string[];
}): PlannedProseCell[] {
  const cases = getBatch0ProseCases();
  const filterSet =
    Array.isArray(params.onlyCellIds) && params.onlyCellIds.length > 0
      ? new Set(params.onlyCellIds.map((s) => String(s || "").trim()).filter(Boolean))
      : null;

  const out: PlannedProseCell[] = [];
  for (const c of cases) {
    for (const inp of c.inputs) {
      if (params.pack === "prose_pivot_12" && inp.kind !== "pivot") continue;
      if (params.pack === "prose_followup_12" && inp.kind !== "followup") continue;
      for (const arm of ARMS) {
        const cellId = `${c.caseId}__${inp.inputId}__${arm}`;
        if (filterSet && !filterSet.has(cellId)) continue;
        const guidanceBlock = getGuidanceForArm(c, arm);
        const systemPrompt = BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT;
        const userPrompt = buildBatch0ProseUserPrompt({
          charName: c.charName,
          userName: c.userName,
          publicBackstory: c.publicBackstory,
          recentPublicTurns: c.recentPublicTurns,
          playerInput: inp.text,
          guidanceBlock,
        });
        const cacheKey = computeProseCellCacheKey({
          caseId: c.caseId,
          inputId: inp.inputId,
          arm,
          roleFingerprint: params.roleFingerprint,
          systemPrompt,
          userPrompt,
        });
        out.push({
          cellId,
          caseSpec: c,
          inputId: inp.inputId,
          inputKind: inp.kind,
          inputLabel: inp.label,
          inputText: inp.text,
          arm,
          systemPrompt,
          userPrompt,
          cacheKey,
        });
      }
    }
  }
  return out;
}

function deterministicShuffle<T>(items: T[], seedStr: string): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const hash = createHash("sha256").update(`${seedStr}:${i}`).digest();
    const j = hash.readUInt32BE(0) % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function buildBlindGroups(
  plannedCells: PlannedProseCell[],
  blindSeed: string
): Batch0BlindGroup[] {
  const groupOrder: string[] = [];
  const byGroup = new Map<string, PlannedProseCell[]>();
  for (const cell of plannedCells) {
    const gid = `${cell.caseSpec.caseId}__${cell.inputId}`;
    if (!byGroup.has(gid)) {
      byGroup.set(gid, []);
      groupOrder.push(gid);
    }
    byGroup.get(gid)!.push(cell);
  }
  return groupOrder.map((gid) => {
    const groupCells = byGroup.get(gid)!;
    const first = groupCells[0];
    const shuffled = deterministicShuffle(groupCells, `${blindSeed}:${gid}`);
    return {
      groupId: gid,
      caseId: first.caseSpec.caseId,
      sourceId: first.caseSpec.sourceId,
      title: first.caseSpec.title,
      genre: first.caseSpec.genre,
      charName: first.caseSpec.charName,
      userName: first.caseSpec.userName,
      baseFloor: first.caseSpec.baseFloor,
      inputId: first.inputId,
      inputKind: first.inputKind,
      inputLabel: first.inputLabel,
      inputText: first.inputText,
      publicBackstory: first.caseSpec.publicBackstory,
      recentPublicTurns: first.caseSpec.recentPublicTurns.map((t) => ({ ...t })),
      entries: shuffled.map((cell, idx) => ({
        blindLabel: `#${idx + 1}`,
        arm: cell.arm,
        cellId: cell.cellId,
      })),
    };
  });
}

function packLabelOf(pack: Batch0PlanPackId): string {
  if (pack === "prose_pivot_12") return "包 1 · 改道输入 4 组正文对照（12 单元）";
  if (pack === "prose_followup_12") return "包 2 · 顺势输入 4 组正文对照（12 单元，仅新增）";
  if (pack === "prose_full_24") return "完整 24 单元 4 组正文对照（复用已缓存成功项）";
  if (pack === "sync_replay") return "包 3 · 固定正文连续真 Sync 回放";
  return "包 4 · 妹妹小披萨逐轮互动（单轮 1 正文 + 1 Sync）";
}

function summarizeProseMetrics(cells: Batch0ProseCellResult[], totalDurationMs: number): Batch0RunMetrics {
  let okUnits = 0;
  let failedUnits = 0;
  let skippedBudgetUnits = 0;
  let abortedUnits = 0;
  let completedUnits = 0;
  let cacheHits = 0;
  let actualHttpDispatches = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let costSum = 0;
  let costKnown = true;

  for (const c of cells) {
    if (c.status !== "pending" && c.status !== "running") completedUnits += 1;
    if (c.status === "ok") okUnits += 1;
    else if (c.status === "failed") failedUnits += 1;
    else if (c.status === "skipped_budget") skippedBudgetUnits += 1;
    else if (c.status === "aborted") abortedUnits += 1;
    if (c.fromCache) cacheHits += 1;
    actualHttpDispatches += c.actualNetworkDispatches;
    totalPromptTokens += c.promptTokens;
    totalCompletionTokens += c.completionTokens;
    if (c.actualNetworkDispatches > 0) {
      if (c.estCostUsd === null) costKnown = false;
      else costSum += c.estCostUsd;
    }
  }

  return {
    totalUnits: cells.length,
    completedUnits,
    okUnits,
    failedUnits,
    skippedBudgetUnits,
    abortedUnits,
    cacheHits,
    actualHttpDispatches,
    proseHttpDispatches: actualHttpDispatches,
    syncHttpDispatches: 0,
    brainHttpDispatches: 0,
    judgeHttpDispatches: 0,
    totalPromptTokens,
    totalCompletionTokens,
    estCostUsd: actualHttpDispatches === 0 ? 0 : costKnown ? costSum : null,
    costKnown: actualHttpDispatches === 0 ? true : costKnown,
    totalDurationMs,
  };
}

function summarizeSyncMetrics(
  chains: Batch0SyncReplayChainResult[],
  totalDurationMs: number
): Batch0RunMetrics {
  let totalUnits = 0;
  let completedUnits = 0;
  let okUnits = 0;
  let failedUnits = 0;
  let skippedBudgetUnits = 0;
  let abortedUnits = 0;
  let actualHttpDispatches = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let costSum = 0;
  let costKnown = true;

  for (const ch of chains) {
    for (const t of ch.turns) {
      totalUnits += 1;
      completedUnits += 1;
      if (t.status === "ok") okUnits += 1;
      else if (t.status === "failed") failedUnits += 1;
      else if (t.status === "skipped_budget") skippedBudgetUnits += 1;
      else if (t.status === "aborted") abortedUnits += 1;
      actualHttpDispatches += t.actualNetworkDispatches;
      totalPromptTokens += t.promptTokens;
      totalCompletionTokens += t.completionTokens;
      if (t.actualNetworkDispatches > 0) {
        if (t.estCostUsd === null) costKnown = false;
        else costSum += t.estCostUsd;
      }
    }
  }

  return {
    totalUnits,
    completedUnits,
    okUnits,
    failedUnits,
    skippedBudgetUnits,
    abortedUnits,
    cacheHits: 0,
    actualHttpDispatches,
    proseHttpDispatches: 0,
    syncHttpDispatches: actualHttpDispatches,
    brainHttpDispatches: 0,
    judgeHttpDispatches: 0,
    totalPromptTokens,
    totalCompletionTokens,
    estCostUsd: actualHttpDispatches === 0 ? 0 : costKnown ? costSum : null,
    costKnown: actualHttpDispatches === 0 ? true : costKnown,
    totalDurationMs,
  };
}

// ---------------------------------------------------------------------------
// Public Catalog & Preflight
// ---------------------------------------------------------------------------

export function getBatch0Catalog(rootDir?: string) {
  const cfg = loadEvalConfig(rootDir);
  const proseCases = getBatch0ProseCases();
  const syncChains = getBatch0SyncReplayChains();
  const smallPizza = getBatch0SmallPizzaConfig();

  return {
    proseCases: proseCases.map((c) => ({
      caseId: c.caseId,
      sourceKind: c.sourceKind,
      sourceId: c.sourceId,
      refFile: c.refFile,
      title: c.title,
      genre: c.genre,
      baseFloor: c.baseFloor,
      charName: c.charName,
      userName: c.userName,
      expectedArmBChars: c.expectedArmBChars,
      expectedArmCChars: c.expectedArmCChars,
      armBChars: c.armBText.length,
      armCChars: c.armCText.length,
      armDChars: c.armDText.length,
      d0HeaderMatchesArmC: c.d0HeaderMatchesArmC,
      armDSpoilerAudit: c.armDSpoilerAudit,
      selectedSparkIds: c.selectedSparkIds,
      armBText: c.armBText,
      armCText: c.armCText,
      armDText: c.armDText,
      inputs: c.inputs,
      sampleFingerprint: c.sampleFingerprint,
    })),
    syncChains: syncChains.map((ch) => ({
      chainId: ch.chainId,
      title: ch.title,
      category: ch.category,
      researchGoal: ch.researchGoal,
      baseFloor: ch.baseFloor,
      turnCount: ch.turns.length,
      sampleFingerprint: ch.sampleFingerprint,
      turns: ch.turns.map((t) => ({
        turnIndex: t.turnIndex,
        floor: t.floor,
        playerInput: t.playerInput,
        assistantProse: t.assistantProse,
        observationNotes: t.observationNotes,
        observeCrossSceneNoImprovSeed: Boolean(t.observeCrossSceneNoImprovSeed),
      })),
    })),
    smallPizza: {
      caseId: smallPizza.caseId,
      sourceKind: smallPizza.sourceKind,
      refFile: smallPizza.refFile,
      title: smallPizza.title,
      baseFloor: smallPizza.baseFloor,
      maxTurnsBudget: smallPizza.maxTurnsBudget,
      recommendedInputs: smallPizza.recommendedInputs,
      evaluationCriteria: smallPizza.evaluationCriteria,
      sampleFingerprint: smallPizza.sampleFingerprint,
      initialSparks: smallPizza.initialState.macro.sparks.map((s) => ({
        id: s.id,
        status: s.status,
        onstage_spark: s.onstage_spark,
      })),
    },
    preflight: {
      prose: inspectRolePreflight(cfg, "prose"),
      sync: inspectRolePreflight(cfg, "sync"),
    },
    proseSystemPrompt: BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT,
  };
}

export function previewBatch0Plan(params: {
  pack: Batch0PlanPackId;
  cachePolicy?: Batch0CachePolicy;
  expectedProseModel?: string;
  expectedSyncModel?: string;
  maxCalls?: number;
  onlyCellIds?: string[];
  chainIds?: string[];
  rootDir?: string;
}): Batch0PlanPreview {
  const cfg = loadEvalConfig(params.rootDir);
  const warnings: string[] = [];
  const blockReasons: string[] = [];

  if (
    params.pack === "prose_pivot_12" ||
    params.pack === "prose_followup_12" ||
    params.pack === "prose_full_24"
  ) {
    const prosePre = inspectRolePreflight(cfg, "prose", {
      expectedModel: params.expectedProseModel,
    });
    const fp = buildModelFingerprint(cfg).roles.prose;
    const planned = buildPlannedProseCells({
      pack: params.pack,
      roleFingerprint: fp,
      onlyCellIds: params.onlyCellIds,
    });
    const policy: Batch0CachePolicy = params.cachePolicy || "reuse_cached_ok";
    let cacheHits = 0;
    if (policy === "reuse_cached_ok") {
      for (const cell of planned) {
        if (readProseCache(cell.cacheKey, params.rootDir)) cacheHits += 1;
      }
    }
    const projectedNew = Math.max(0, planned.length - cacheHits);
    const maxCalls = Math.max(
      1,
      Math.min(48, Math.round(params.maxCalls || Math.max(12, planned.length)))
    );

    if (prosePre.reusedBrain) {
      warnings.push(
        `注意：当前 prose.reuseBrain = true，正文实验将继承 Brain 模型（${prosePre.effectiveModel || "(空)"}）。若需使用更便宜的正文模型，请先在「模型配置」关闭正文复用 Brain。`
      );
    }
    if (!prosePre.ready && prosePre.readyError) {
      blockReasons.push(prosePre.readyError);
    }
    if (!prosePre.expectedModelMatches && prosePre.expectedModelError) {
      blockReasons.push(prosePre.expectedModelError);
    }
    if (projectedNew > maxCalls) {
      warnings.push(
        `预计需新发 ${projectedNew} 次 HTTP 请求，超过当前 maxCalls=${maxCalls} 上限；达到上限后将硬停并跳过剩余单元。`
      );
    }

    return {
      pack: params.pack,
      packLabel: packLabelOf(params.pack),
      rolePreflights: { prose: prosePre },
      totalUnits: planned.length,
      cacheHitUnits: cacheHits,
      projectedNewHttpCalls: Math.min(projectedNew, maxCalls),
      maxCalls,
      blockedByPreflight: blockReasons.length > 0,
      blockReasons,
      warnings,
    };
  }

  if (params.pack === "sync_replay") {
    const syncPre = inspectRolePreflight(cfg, "sync", {
      expectedModel: params.expectedSyncModel,
    });
    const allChains = getBatch0SyncReplayChains();
    const selectedIds =
      Array.isArray(params.chainIds) && params.chainIds.length > 0
        ? new Set(params.chainIds)
        : new Set(allChains.filter((c) => c.category === "core_pack3").map((c) => c.chainId));
    const selectedChains = allChains.filter((c) => selectedIds.has(c.chainId));
    const totalTurns = selectedChains.reduce((sum, ch) => sum + ch.turns.length, 0);
    const maxCalls = Math.max(
      1,
      Math.min(30, Math.round(params.maxCalls || Math.max(1, totalTurns)))
    );

    if (!syncPre.ready && syncPre.readyError) blockReasons.push(syncPre.readyError);
    if (!syncPre.expectedModelMatches && syncPre.expectedModelError) {
      blockReasons.push(syncPre.expectedModelError);
    }
    warnings.push("本包仅调用 Sync 角色；首次自然触发 Brain 唤醒时默认立即硬停（0 次 Brain 调用）。");

    return {
      pack: "sync_replay",
      packLabel: packLabelOf("sync_replay"),
      rolePreflights: { sync: syncPre },
      totalUnits: totalTurns,
      cacheHitUnits: 0,
      projectedNewHttpCalls: Math.min(totalTurns, maxCalls),
      maxCalls,
      blockedByPreflight: blockReasons.length > 0,
      blockReasons,
      warnings,
    };
  }

  // small_pizza_step
  const prosePre = inspectRolePreflight(cfg, "prose", {
    expectedModel: params.expectedProseModel,
  });
  const syncPre = inspectRolePreflight(cfg, "sync", {
    expectedModel: params.expectedSyncModel,
  });
  if (prosePre.reusedBrain) {
    warnings.push(
      `注意：当前 prose.reuseBrain = true，小披萨正文生成将继承 Brain 模型（${prosePre.effectiveModel || "(空)"}）。`
    );
  }
  if (!prosePre.ready && prosePre.readyError) blockReasons.push(`正文角色：${prosePre.readyError}`);
  if (!prosePre.expectedModelMatches && prosePre.expectedModelError) {
    blockReasons.push(prosePre.expectedModelError);
  }
  if (!syncPre.ready && syncPre.readyError) blockReasons.push(`Sync 角色：${syncPre.readyError}`);
  if (!syncPre.expectedModelMatches && syncPre.expectedModelError) {
    blockReasons.push(syncPre.expectedModelError);
  }
  warnings.push("每步最多 1 次 Prose + 1 次 Sync，0 次 Brain；触发唤醒自动停手，预算上限 5 轮。");

  return {
    pack: "small_pizza_step",
    packLabel: packLabelOf("small_pizza_step"),
    rolePreflights: { prose: prosePre, sync: syncPre },
    totalUnits: 2,
    cacheHitUnits: 0,
    projectedNewHttpCalls: 2,
    maxCalls: 2,
    blockedByPreflight: blockReasons.length > 0,
    blockReasons,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 1. Four-Arm Prose Compare Runner (Pack 1 / Pack 2 / Full 24 / Retry Failed)
// ---------------------------------------------------------------------------

export interface RunBatch0ProseCompareParams {
  pack: Batch0ProsePackId;
  cachePolicy?: Batch0CachePolicy;
  expectedProseModel?: string;
  maxCalls?: number;
  onlyCellIds?: string[];
  blindSeed?: string;
  rootDir?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onUpdate?: (snapshot: Batch0RunRecord) => void;
}

export async function runBatch0ProseCompare(
  params: RunBatch0ProseCompareParams
): Promise<Batch0RunRecord> {
  const cfg = loadEvalConfig(params.rootDir);
  const knownSecrets = collectConfigSecrets(cfg);
  const roleCfg = resolveEffectiveRoleConfig(cfg, "prose");
  const rolePreflight = inspectRolePreflight(cfg, "prose", {
    expectedModel: params.expectedProseModel,
    fetchImpl: params.fetchImpl,
  });
  const modelFp = buildModelFingerprint(cfg);
  const roleFingerprint = modelFp.roles.prose;
  const codeFingerprint = computeCodeFingerprint();

  const cachePolicy: Batch0CachePolicy = params.cachePolicy || "reuse_cached_ok";
  const planned = buildPlannedProseCells({
    pack: params.pack,
    roleFingerprint,
    onlyCellIds: params.onlyCellIds,
  });
  const blindSeed =
    typeof params.blindSeed === "string" && params.blindSeed.trim()
      ? params.blindSeed.trim().slice(0, 32)
      : randomBytes(4).toString("hex");
  const blindGroups = buildBlindGroups(planned, blindSeed);
  const maxCalls = Math.max(
    1,
    Math.min(48, Math.round(params.maxCalls || Math.max(12, planned.length)))
  );

  const runId = makeBatch0Id("B0P");
  const createdAt = new Date().toISOString();
  const startedAt = Date.now();

  const initialCells: Batch0ProseCellResult[] = planned.map((p) => ({
    cellId: p.cellId,
    caseId: p.caseSpec.caseId,
    sourceId: p.caseSpec.sourceId,
    title: p.caseSpec.title,
    inputId: p.inputId,
    inputKind: p.inputKind,
    inputLabel: p.inputLabel,
    inputText: p.inputText,
    arm: p.arm,
    status: "pending",
    fromCache: false,
    actualNetworkDispatches: 0,
    blockedAutoRetry: false,
    blockedRedirect: false,
    blockedPreFlight: false,
    httpStatus: null,
    requestedModel: rolePreflight.effectiveModel,
    actualModel: "unknown",
    actualModelKnown: false,
    finishReason: "",
    durationMs: 0,
    promptTokens: 0,
    completionTokens: 0,
    estCostUsd: null,
    proseText: "",
    proseChars: 0,
    rawText: "",
    thinking: "",
    cacheKey: p.cacheKey,
    systemPrompt: p.systemPrompt,
    userPrompt: p.userPrompt,
  }));

  const run: Batch0RunRecord = {
    runId,
    kind: "prose_compare",
    pack: params.pack,
    packLabel: packLabelOf(params.pack),
    createdAt,
    updatedAt: createdAt,
    status: "running",
    cachePolicy,
    maxCalls,
    ...(params.expectedProseModel?.trim()
      ? { expectedModel: params.expectedProseModel.trim() }
      : {}),
    codeFingerprint,
    modelFingerprintHash: modelFp.hash,
    rolePreflight,
    roleFingerprint,
    blindSeed,
    blindGroups,
    proseCells: initialCells,
    metrics: summarizeProseMetrics(initialCells, 0),
  };

  // Pre-flight hard block: 0 HTTP requests
  if (!rolePreflight.ready || !rolePreflight.expectedModelMatches) {
    const reason =
      rolePreflight.expectedModelError ||
      rolePreflight.readyError ||
      "正文角色配置未就绪，已在请求前拦截（0 次网络请求）。";
    for (const c of initialCells) {
      c.status = "failed";
      c.blockedPreFlight = true;
      c.error = reason;
      c.errorKind = !rolePreflight.expectedModelMatches
        ? "preflight_model_mismatch"
        : "preflight_not_ready";
    }
    run.status = "failed_preflight";
    run.stopReason = reason;
    run.updatedAt = new Date().toISOString();
    run.completedAt = run.updatedAt;
    run.metrics = summarizeProseMetrics(initialCells, Date.now() - startedAt);
    saveBatch0Run(run, params.rootDir);
    params.onUpdate?.(clonePlain(run));
    return run;
  }

  saveBatch0Run(run, params.rootDir);
  params.onUpdate?.(clonePlain(run));

  let newHttpCalls = 0;

  for (let idx = 0; idx < planned.length; idx += 1) {
    const plan = planned[idx];
    const cell = initialCells[idx];

    if (params.signal?.aborted) {
      cell.status = "aborted";
      cell.error = "任务已手动停止";
      cell.errorKind = "aborted";
      run.stopReason = "manual_stop";
      continue;
    }

    if (cachePolicy === "reuse_cached_ok") {
      const cached = readProseCache(plan.cacheKey, params.rootDir);
      if (cached) {
        cell.status = "ok";
        cell.fromCache = true;
        cell.actualNetworkDispatches = 0;
        cell.requestedModel = cached.requestedModel;
        cell.actualModel = cached.actualModel;
        cell.actualModelKnown = cached.actualModelKnown;
        cell.finishReason = cached.finishReason;
        cell.durationMs = 0;
        cell.promptTokens = cached.promptTokens;
        cell.completionTokens = cached.completionTokens;
        cell.estCostUsd = 0;
        cell.proseText = cached.proseText;
        cell.proseChars = cached.proseText.length;
        cell.rawText = cached.rawText;
        cell.thinking = cached.thinking;
        run.updatedAt = new Date().toISOString();
        run.metrics = summarizeProseMetrics(initialCells, Date.now() - startedAt);
        params.onUpdate?.(clonePlain(run));
        continue;
      }
    }

    if (newHttpCalls >= maxCalls) {
      cell.status = "skipped_budget";
      cell.error = `已达到本次运行 maxCalls=${maxCalls} 上限，未发出新请求。`;
      cell.errorKind = "budget_limit";
      run.stopReason = `max_calls_reached (${maxCalls})`;
      continue;
    }

    cell.status = "running";
    run.updatedAt = new Date().toISOString();
    params.onUpdate?.(clonePlain(run));

    const dispatch = await executeStrictSingleDispatch({
      role: "prose",
      roleCfg,
      knownSecrets,
      systemPrompt: plan.systemPrompt,
      userPrompt: plan.userPrompt,
      expectJson: false,
      chatSessionId: `batch0_prose_${plan.cellId}`,
      expectedModel: params.expectedProseModel,
      fetchImpl: params.fetchImpl,
      signal: params.signal,
      guardLabel: `Batch 0 正文单元 ${plan.cellId}`,
      failOnEmptyText: true,
    });

    newHttpCalls += dispatch.actualNetworkDispatches;
    cell.actualNetworkDispatches = dispatch.actualNetworkDispatches;
    cell.blockedAutoRetry = dispatch.blockedAutoRetry;
    cell.blockedRedirect = dispatch.blockedRedirect;
    cell.blockedPreFlight = dispatch.blockedPreFlight;
    cell.httpStatus = dispatch.httpStatus;
    cell.requestedModel = dispatch.requestedModel;
    cell.actualModel = dispatch.actualModel;
    cell.actualModelKnown = dispatch.actualModelKnown;
    cell.finishReason = dispatch.finishReason;
    cell.durationMs = dispatch.durationMs;
    cell.promptTokens = dispatch.promptTokens;
    cell.completionTokens = dispatch.completionTokens;
    cell.estCostUsd = dispatch.estCostUsd;
    cell.rawText = dispatch.rawText;
    cell.thinking = dispatch.thinking;

    if (dispatch.aborted) {
      cell.status = "aborted";
      cell.error = dispatch.error || "已手动取消";
      cell.errorKind = "aborted";
      run.stopReason = "manual_stop";
    } else if (dispatch.ok && (dispatch.cleanText || dispatch.rawText).trim()) {
      const prose = (dispatch.cleanText || dispatch.rawText).trim();
      cell.status = "ok";
      cell.proseText = prose;
      cell.proseChars = prose.length;
      // Cache ONLY succeeded non-empty cells
      writeProseCache(
        {
          cacheKey: plan.cacheKey,
          savedAt: new Date().toISOString(),
          caseId: plan.caseSpec.caseId,
          inputId: plan.inputId,
          arm: plan.arm,
          requestedModel: dispatch.requestedModel,
          actualModel: dispatch.actualModel,
          actualModelKnown: dispatch.actualModelKnown,
          finishReason: dispatch.finishReason,
          durationMs: dispatch.durationMs,
          promptTokens: dispatch.promptTokens,
          completionTokens: dispatch.completionTokens,
          estCostUsd: dispatch.estCostUsd,
          proseText: prose,
          rawText: dispatch.rawText,
          thinking: dispatch.thinking,
        },
        params.rootDir
      );
    } else {
      cell.status = "failed";
      cell.error = dispatch.error || "正文生成失败";
      cell.errorKind = dispatch.errorKind || "api_error";
    }

    run.updatedAt = new Date().toISOString();
    run.metrics = summarizeProseMetrics(initialCells, Date.now() - startedAt);
    saveBatch0Run(run, params.rootDir);
    params.onUpdate?.(clonePlain(run));
  }

  run.updatedAt = new Date().toISOString();
  run.completedAt = run.updatedAt;
  run.metrics = summarizeProseMetrics(initialCells, Date.now() - startedAt);
  if (run.stopReason === "manual_stop") {
    run.status = "stopped";
  } else if (run.metrics.failedUnits > 0 || run.metrics.skippedBudgetUnits > 0) {
    run.status = "partial";
  } else {
    run.status = "completed";
  }
  saveBatch0Run(run, params.rootDir);
  params.onUpdate?.(clonePlain(run));
  return run;
}

export function startBatch0ProseRunAsync(
  params: Omit<RunBatch0ProseCompareParams, "signal" | "onUpdate">
): Batch0RunRecord {
  const controller = new AbortController();
  let latestSnapshot: Batch0RunRecord | null = null;

  // Build quick initial placeholder via sync preflight if blocked, otherwise kick off runner
  const promise = runBatch0ProseCompare({
    ...params,
    signal: controller.signal,
    onUpdate: (snap) => {
      latestSnapshot = snap;
      const entry = activeBatch0Runs.get(snap.runId);
      if (entry) {
        entry.snapshot = snap;
      } else if (snap.status === "running") {
        activeBatch0Runs.set(snap.runId, { controller, snapshot: snap });
      }
    },
  });

  // Because runBatch0ProseCompare executes synchronously up to the first await (before first HTTP call),
  // latestSnapshot is already populated right here!
  const initialSnap = latestSnapshot as Batch0RunRecord | null;
  if (!initialSnap) {
    throw new Error("启动 Batch 0 正文对照实验失败。");
  }
  if (initialSnap.status === "running") {
    activeBatch0Runs.set(initialSnap.runId, { controller, snapshot: initialSnap });
  }
  promise
    .then((finalRun) => {
      activeBatch0Runs.delete(finalRun.runId);
    })
    .catch(() => {
      activeBatch0Runs.delete(initialSnap.runId);
    });

  return clonePlain(initialSnap);
}

// ---------------------------------------------------------------------------
// 2. Fixed-Prose Continuous Real Sync Replay (Pack 3)
// ---------------------------------------------------------------------------

function appendTurnToContext(
  baseCtx: HarvestedContext,
  floor: number,
  swipeId: number,
  playerInput: string,
  assistantProse: string
): HarvestedContext {
  const nextCtx = clonePlain(baseCtx);
  const userFloor = Math.max(0, floor - 1);
  nextCtx.recentTurns.push(
    {
      floor: userFloor,
      role: "user",
      summary: playerInput.slice(0, 80),
      proseExcerpt: playerInput,
      rawLength: playerInput.length,
      cleanProseLength: playerInput.length,
      swipeId: 0,
    },
    {
      floor,
      role: "assistant",
      summary: assistantProse.slice(0, 80),
      proseExcerpt: assistantProse,
      rawLength: assistantProse.length,
      cleanProseLength: assistantProse.length,
      swipeId,
    }
  );
  if (nextCtx.recentTurns.length > 16) {
    nextCtx.recentTurns = nextCtx.recentTurns.slice(-16);
  }
  nextCtx.latestUserText = playerInput;
  nextCtx.latestAssistantTurn = {
    floor,
    role: "assistant",
    summary: assistantProse.slice(0, 80),
    proseExcerpt: assistantProse,
    rawLength: assistantProse.length,
    cleanProseLength: assistantProse.length,
    swipeId,
  };
  nextCtx.lastFloor = floor;
  nextCtx.totalFloors = Math.max(nextCtx.totalFloors + 2, floor + 1);
  nextCtx.assistantTurnCount = (nextCtx.assistantTurnCount || 0) + 1;
  nextCtx.lastIsUser = false;
  nextCtx.recentScanText = `${playerInput}\n${assistantProse}`;
  return nextCtx;
}

function formatFunnelBrief(state: NdeV5State): string {
  const f = state.macro.funnel;
  if (!f) return "spread";
  if (f.mode === "converged" && f.converged) {
    return `converged(${f.converged.focus}, unengaged=${f.converged.unengagedBoxes})`;
  }
  if (f.mode === "candidate" && f.candidate) {
    return `candidate(${f.candidate.focus}, engaged=${f.candidate.engagedTurns})`;
  }
  if (f.mode === "directed" && f.directed) {
    return `directed(${f.directed.title})`;
  }
  return "spread";
}

function tryParseSyncJson(parsedJson: unknown, cleanText: string, rawText: string): unknown {
  if (parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson)) {
    return parsedJson;
  }
  const text = (cleanText || rawText || "").trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export interface RunBatch0SyncReplayParams {
  chainIds?: string[];
  expectedSyncModel?: string;
  /** Default true: hard-stop a chain immediately on the first natural Brain wakeup (0 Brain calls). */
  stopOnBrainWakeup?: boolean;
  /** Default false: counterfactual mode that continues after wakeup and explicitly marks post-wakeup turns. */
  continueAfterWakeup?: boolean;
  maxCalls?: number;
  rootDir?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onUpdate?: (snapshot: Batch0RunRecord) => void;
}

export async function runBatch0SyncReplay(
  params: RunBatch0SyncReplayParams = {}
): Promise<Batch0RunRecord> {
  const cfg = loadEvalConfig(params.rootDir);
  const knownSecrets = collectConfigSecrets(cfg);
  const roleCfg = resolveEffectiveRoleConfig(cfg, "sync");
  const rolePreflight = inspectRolePreflight(cfg, "sync", {
    expectedModel: params.expectedSyncModel,
    fetchImpl: params.fetchImpl,
  });
  const modelFp = buildModelFingerprint(cfg);
  const roleFingerprint = modelFp.roles.sync;
  const codeFingerprint = computeCodeFingerprint();

  const allChains = getBatch0SyncReplayChains();
  const requestedSet =
    Array.isArray(params.chainIds) && params.chainIds.length > 0
      ? new Set(params.chainIds)
      : new Set(allChains.filter((c) => c.category === "core_pack3").map((c) => c.chainId));
  const selectedChains = allChains.filter((c) => requestedSet.has(c.chainId));
  const totalPlannedTurns = selectedChains.reduce((sum, ch) => sum + ch.turns.length, 0);

  const stopOnBrainWakeup = params.stopOnBrainWakeup !== false;
  const continueAfterWakeup = Boolean(params.continueAfterWakeup);
  const maxCalls = Math.max(
    1,
    Math.min(30, Math.round(params.maxCalls || Math.max(1, totalPlannedTurns)))
  );

  const runId = makeBatch0Id("B0S");
  const createdAt = new Date().toISOString();
  const startedAt = Date.now();

  const chainResults: Batch0SyncReplayChainResult[] = selectedChains.map((ch) => ({
    chainId: ch.chainId,
    title: ch.title,
    category: ch.category,
    researchGoal: ch.researchGoal,
    baseFloor: ch.baseFloor,
    sampleFingerprint: ch.sampleFingerprint,
    stoppedOnWakeup: false,
    stopWakeupFloor: null,
    stopWakeupKind: null,
    stopWakeupReason: null,
    turns: [],
  }));

  const run: Batch0RunRecord = {
    runId,
    kind: "sync_replay",
    pack: "sync_replay",
    packLabel: packLabelOf("sync_replay"),
    createdAt,
    updatedAt: createdAt,
    status: "running",
    maxCalls,
    ...(params.expectedSyncModel?.trim()
      ? { expectedModel: params.expectedSyncModel.trim() }
      : {}),
    stopOnBrainWakeup,
    continueAfterWakeup,
    codeFingerprint,
    modelFingerprintHash: modelFp.hash,
    rolePreflight,
    roleFingerprint,
    syncChains: chainResults,
    metrics: summarizeSyncMetrics(chainResults, 0),
  };

  if (!rolePreflight.ready || !rolePreflight.expectedModelMatches) {
    const reason =
      rolePreflight.expectedModelError ||
      rolePreflight.readyError ||
      "Sync 角色配置未就绪，已在请求前拦截（0 次网络请求）。";
    run.status = "failed_preflight";
    run.stopReason = reason;
    run.updatedAt = new Date().toISOString();
    run.completedAt = run.updatedAt;
    run.metrics = summarizeSyncMetrics(chainResults, Date.now() - startedAt);
    saveBatch0Run(run, params.rootDir);
    params.onUpdate?.(clonePlain(run));
    return run;
  }

  saveBatch0Run(run, params.rootDir);
  params.onUpdate?.(clonePlain(run));

  const autoApiSettings = {
    ...createDefaultApiSettings(),
    brainTriggerMode: "auto" as const,
    brainCooldownTurns: 5,
  };

  let httpCalls = 0;

  for (let cIdx = 0; cIdx < selectedChains.length; cIdx += 1) {
    const chainSpec = selectedChains[cIdx];
    const chainRes = chainResults[cIdx];
    let state = clonePlain(chainSpec.initialState);
    let ctx = clonePlain(chainSpec.baseCtx);
    let passedNaturalWakeup = false;

    for (const turn of chainSpec.turns) {
      if (params.signal?.aborted) {
        chainRes.turns.push({
          turnIndex: turn.turnIndex,
          floor: turn.floor,
          swipeId: turn.swipeId,
          playerInput: turn.playerInput,
          assistantProse: turn.assistantProse,
          observationNotes: turn.observationNotes,
          observeCrossSceneNoImprovSeed: Boolean(turn.observeCrossSceneNoImprovSeed),
          counterfactualSkippedBrainReplan: passedNaturalWakeup,
          status: "aborted",
          actualNetworkDispatches: 0,
          blockedAutoRetry: false,
          blockedRedirect: false,
          blockedPreFlight: false,
          httpStatus: null,
          requestedModel: rolePreflight.effectiveModel,
          actualModel: "unknown",
          actualModelKnown: false,
          finishReason: "aborted",
          durationMs: 0,
          promptTokens: 0,
          completionTokens: 0,
          estCostUsd: 0,
          rawText: "",
          cleanText: "",
          thinking: "",
          parsedSync: null,
          error: "任务已手动停止",
          errorKind: "aborted",
          funnelBefore: formatFunnelBrief(state),
          funnelAfter: formatFunnelBrief(state),
          sparksBeforeSummary: state.macro.sparks.map((s) => ({
            id: s.id,
            status: s.status,
            focusTag: s.focusTag,
          })),
          sparksAfterSummary: state.macro.sparks.map((s) => ({
            id: s.id,
            status: s.status,
            focusTag: s.focusTag,
          })),
          clocksBefore: state.macro.clocks.map((cl) => ({
            id: cl.id,
            progress: cl.progress,
            maxSteps: cl.maxSteps,
          })),
          clocksAfter: state.macro.clocks.map((cl) => ({
            id: cl.id,
            progress: cl.progress,
            maxSteps: cl.maxSteps,
          })),
          factsAdded: [],
          wakeupDecision: null,
          systemPrompt: "",
          userPrompt: "",
        });
        run.stopReason = "manual_stop";
        break;
      }

      if (httpCalls >= maxCalls) {
        chainRes.turns.push({
          turnIndex: turn.turnIndex,
          floor: turn.floor,
          swipeId: turn.swipeId,
          playerInput: turn.playerInput,
          assistantProse: turn.assistantProse,
          observationNotes: turn.observationNotes,
          observeCrossSceneNoImprovSeed: Boolean(turn.observeCrossSceneNoImprovSeed),
          counterfactualSkippedBrainReplan: passedNaturalWakeup,
          status: "skipped_budget",
          actualNetworkDispatches: 0,
          blockedAutoRetry: false,
          blockedRedirect: false,
          blockedPreFlight: false,
          httpStatus: null,
          requestedModel: rolePreflight.effectiveModel,
          actualModel: "unknown",
          actualModelKnown: false,
          finishReason: "budget_limit",
          durationMs: 0,
          promptTokens: 0,
          completionTokens: 0,
          estCostUsd: 0,
          rawText: "",
          cleanText: "",
          thinking: "",
          parsedSync: null,
          error: `已达到 maxCalls=${maxCalls} 上限`,
          errorKind: "budget_limit",
          funnelBefore: formatFunnelBrief(state),
          funnelAfter: formatFunnelBrief(state),
          sparksBeforeSummary: state.macro.sparks.map((s) => ({
            id: s.id,
            status: s.status,
            focusTag: s.focusTag,
          })),
          sparksAfterSummary: state.macro.sparks.map((s) => ({
            id: s.id,
            status: s.status,
            focusTag: s.focusTag,
          })),
          clocksBefore: state.macro.clocks.map((cl) => ({
            id: cl.id,
            progress: cl.progress,
            maxSteps: cl.maxSteps,
          })),
          clocksAfter: state.macro.clocks.map((cl) => ({
            id: cl.id,
            progress: cl.progress,
            maxSteps: cl.maxSteps,
          })),
          factsAdded: [],
          wakeupDecision: null,
          systemPrompt: "",
          userPrompt: "",
        });
        run.stopReason = `max_calls_reached (${maxCalls})`;
        break;
      }

      const turnCtx = appendTurnToContext(
        ctx,
        turn.floor,
        turn.swipeId,
        turn.playerInput,
        turn.assistantProse
      );
      const { systemPrompt, userPrompt } = buildSyncPrompt(turnCtx, state, {
        d0PressureMode: "auto",
        d0RespectClimaxBlank: true,
        d0MaxPlotSparks: 2,
      });

      const funnelBefore = formatFunnelBrief(state);
      const funnelModeBefore = state.macro.funnel?.mode || "spread";
      const sparksBeforeSummary = state.macro.sparks.map((s) => ({
        id: s.id,
        status: s.status,
        focusTag: s.focusTag,
      }));
      const clocksBefore = state.macro.clocks.map((cl) => ({
        id: cl.id,
        progress: cl.progress,
        maxSteps: cl.maxSteps,
      }));
      const factsCountBefore = state.micro.recentFacts.length;

      const dispatch = await executeStrictSingleDispatch({
        role: "sync",
        roleCfg,
        knownSecrets,
        systemPrompt,
        userPrompt,
        expectJson: true,
        chatSessionId: `batch0_sync_${chainSpec.chainId}_T${turn.turnIndex}`,
        expectedModel: params.expectedSyncModel,
        fetchImpl: params.fetchImpl,
        signal: params.signal,
        guardLabel: `Batch 0 Sync 回放 ${chainSpec.chainId} T${turn.turnIndex}`,
        failOnEmptyText: true,
      });

      httpCalls += dispatch.actualNetworkDispatches;

      let parsedSync: SyncCheckResult | null = null;
      let validationError: string | undefined;
      let wakeupDecision: BrainWakeupDecision | null = null;
      let nextState = state;
      let turnStatus: Batch0SyncReplayTurnResult["status"] = "failed";

      if (dispatch.aborted) {
        turnStatus = "aborted";
        run.stopReason = "manual_stop";
      } else if (dispatch.ok) {
        const rawJson = tryParseSyncJson(dispatch.parsedJson, dispatch.cleanText, dispatch.rawText);
        const validated = validateAndSanitizeSyncResult(rawJson, {
          finishReason: dispatch.finishReason,
          knownSparkIds: state.macro.sparks.map((s) => s.id),
        });
        if (validated.ok && validated.value) {
          parsedSync = validated.value;
          const applied = applySyncResult(state, parsedSync, turn.floor, turn.swipeId, 5, {
            d0PressureMode: "auto",
            d0RespectClimaxBlank: true,
            d0MaxPlotSparks: 2,
            playerName: turnCtx.userName,
          });
          nextState = applied.state;
          wakeupDecision = evaluateBrainWakeup(nextState, autoApiSettings, turn.floor, false, {
            isBlankOrMinimalCard: false,
            assistantTurnCount: turnCtx.assistantTurnCount,
          });
          turnStatus = "ok";
        } else {
          validationError = validated.reason || "Sync 返回格式校验未通过";
          turnStatus = "failed";
        }
      }

      const funnelAfter = formatFunnelBrief(nextState);
      const funnelModeAfter = nextState.macro.funnel?.mode || "spread";
      const factsAdded = nextState.micro.recentFacts.slice(factsCountBefore).map((f) => ({
        content: f.fact,
        epistemic: f.epistemicType,
        holders: f.holders,
        involved: f.involvedEntities,
      }));

      let crossSceneObs: Batch0SyncReplayTurnResult["crossSceneNoImprovSeedObservation"];
      if (parsedSync && (turn.observeCrossSceneNoImprovSeed || funnelModeBefore === "converged")) {
        const improvBlank = !String(parsedSync.improv_seed || "").trim();
        const droppedToSpread = funnelModeBefore === "converged" && funnelModeAfter === "spread";
        const isTargetCase =
          Boolean(parsedSync.scene_shifted) &&
          parsedSync.player_stance === "investing" &&
          improvBlank;
        if (turn.observeCrossSceneNoImprovSeed || (funnelModeBefore === "converged" && isTargetCase)) {
          crossSceneObs = {
            triggered: isTargetCase,
            funnelDroppedToSpread: droppedToSpread,
            improvSeedWasBlank: improvBlank,
            note: droppedToSpread && improvBlank
              ? "观测命中：Sync 合理留空 improv_seed（无盒外新素材，不强求捏造），生产 funnel.ts 在 Converged 跨场 investing 下退回了 Spread。"
              : improvBlank
                ? "观测记录：Sync 合理留空 improv_seed，漏斗未发生 Converged→Spread 回退。"
                : `观测记录：Sync 填入了 improv_seed（「${String(parsedSync.improv_seed).slice(0, 60)}」）。`,
          };
        }
      }

      chainRes.turns.push({
        turnIndex: turn.turnIndex,
        floor: turn.floor,
        swipeId: turn.swipeId,
        playerInput: turn.playerInput,
        assistantProse: turn.assistantProse,
        observationNotes: turn.observationNotes,
        observeCrossSceneNoImprovSeed: Boolean(turn.observeCrossSceneNoImprovSeed),
        counterfactualSkippedBrainReplan: passedNaturalWakeup,
        status: turnStatus,
        actualNetworkDispatches: dispatch.actualNetworkDispatches,
        blockedAutoRetry: dispatch.blockedAutoRetry,
        blockedRedirect: dispatch.blockedRedirect,
        blockedPreFlight: dispatch.blockedPreFlight,
        httpStatus: dispatch.httpStatus,
        requestedModel: dispatch.requestedModel,
        actualModel: dispatch.actualModel,
        actualModelKnown: dispatch.actualModelKnown,
        finishReason: dispatch.finishReason,
        durationMs: dispatch.durationMs,
        promptTokens: dispatch.promptTokens,
        completionTokens: dispatch.completionTokens,
        estCostUsd: dispatch.estCostUsd,
        rawText: dispatch.rawText,
        cleanText: dispatch.cleanText,
        thinking: dispatch.thinking,
        parsedSync,
        ...(validationError ? { validationError } : {}),
        ...(dispatch.error ? { error: dispatch.error } : {}),
        ...(dispatch.errorKind ? { errorKind: dispatch.errorKind } : {}),
        funnelBefore,
        funnelAfter,
        sparksBeforeSummary,
        sparksAfterSummary: nextState.macro.sparks.map((s) => ({
          id: s.id,
          status: s.status,
          focusTag: s.focusTag,
        })),
        clocksBefore,
        clocksAfter: nextState.macro.clocks.map((cl) => ({
          id: cl.id,
          progress: cl.progress,
          maxSteps: cl.maxSteps,
        })),
        factsAdded,
        wakeupDecision,
        ...(crossSceneObs ? { crossSceneNoImprovSeedObservation: crossSceneObs } : {}),
        systemPrompt,
        userPrompt,
      });

      state = nextState;
      ctx = turnCtx;
      run.updatedAt = new Date().toISOString();
      run.metrics = summarizeSyncMetrics(chainResults, Date.now() - startedAt);
      saveBatch0Run(run, params.rootDir);
      params.onUpdate?.(clonePlain(run));

      if (turnStatus === "aborted") break;

      if (wakeupDecision?.shouldWake) {
        if (!passedNaturalWakeup) {
          chainRes.stopWakeupFloor = turn.floor;
          chainRes.stopWakeupKind = wakeupDecision.kind;
          chainRes.stopWakeupReason = wakeupDecision.reason;
        }
        if (stopOnBrainWakeup && !continueAfterWakeup) {
          chainRes.stoppedOnWakeup = true;
          // Mark remaining turns in this chain as skipped_wakeup (0 extra HTTP calls, 0 Brain calls)
          const remaining = chainSpec.turns.filter((t) => t.turnIndex > turn.turnIndex);
          for (const rem of remaining) {
            chainRes.turns.push({
              turnIndex: rem.turnIndex,
              floor: rem.floor,
              swipeId: rem.swipeId,
              playerInput: rem.playerInput,
              assistantProse: rem.assistantProse,
              observationNotes: rem.observationNotes,
              observeCrossSceneNoImprovSeed: Boolean(rem.observeCrossSceneNoImprovSeed),
              counterfactualSkippedBrainReplan: false,
              status: "skipped_wakeup",
              actualNetworkDispatches: 0,
              blockedAutoRetry: false,
              blockedRedirect: false,
              blockedPreFlight: false,
              httpStatus: null,
              requestedModel: rolePreflight.effectiveModel,
              actualModel: "unknown",
              actualModelKnown: false,
              finishReason: "stopped_on_brain_wakeup",
              durationMs: 0,
              promptTokens: 0,
              completionTokens: 0,
              estCostUsd: 0,
              rawText: "",
              cleanText: "",
              thinking: "",
              parsedSync: null,
              funnelBefore: formatFunnelBrief(state),
              funnelAfter: formatFunnelBrief(state),
              sparksBeforeSummary: state.macro.sparks.map((s) => ({
                id: s.id,
                status: s.status,
                focusTag: s.focusTag,
              })),
              sparksAfterSummary: state.macro.sparks.map((s) => ({
                id: s.id,
                status: s.status,
                focusTag: s.focusTag,
              })),
              clocksBefore: state.macro.clocks.map((cl) => ({
                id: cl.id,
                progress: cl.progress,
                maxSteps: cl.maxSteps,
              })),
              clocksAfter: state.macro.clocks.map((cl) => ({
                id: cl.id,
                progress: cl.progress,
                maxSteps: cl.maxSteps,
              })),
              factsAdded: [],
              wakeupDecision: null,
              systemPrompt: "",
              userPrompt: "",
            });
          }
          break;
        } else {
          passedNaturalWakeup = true;
        }
      }
    }

    if (params.signal?.aborted) break;
  }

  run.updatedAt = new Date().toISOString();
  run.completedAt = run.updatedAt;
  run.metrics = summarizeSyncMetrics(chainResults, Date.now() - startedAt);
  if (run.stopReason === "manual_stop") {
    run.status = "stopped";
  } else if (run.metrics.failedUnits > 0 || run.metrics.skippedBudgetUnits > 0) {
    run.status = "partial";
  } else {
    run.status = "completed";
  }
  saveBatch0Run(run, params.rootDir);
  params.onUpdate?.(clonePlain(run));
  return run;
}

export function startBatch0SyncReplayAsync(
  params: Omit<RunBatch0SyncReplayParams, "signal" | "onUpdate">
): Batch0RunRecord {
  const controller = new AbortController();
  let latestSnapshot: Batch0RunRecord | null = null;

  const promise = runBatch0SyncReplay({
    ...params,
    signal: controller.signal,
    onUpdate: (snap) => {
      latestSnapshot = snap;
      const entry = activeBatch0Runs.get(snap.runId);
      if (entry) {
        entry.snapshot = snap;
      } else if (snap.status === "running") {
        activeBatch0Runs.set(snap.runId, { controller, snapshot: snap });
      }
    },
  });

  const initialSnap = latestSnapshot as Batch0RunRecord | null;
  if (!initialSnap) {
    throw new Error("启动 Batch 0 真 Sync 回放失败。");
  }
  if (initialSnap.status === "running") {
    activeBatch0Runs.set(initialSnap.runId, { controller, snapshot: initialSnap });
  }
  promise
    .then((finalRun) => {
      activeBatch0Runs.delete(finalRun.runId);
    })
    .catch(() => {
      activeBatch0Runs.delete(initialSnap.runId);
    });

  return clonePlain(initialSnap);
}

// ---------------------------------------------------------------------------
// 3. Sister Small-Pizza Turn-by-Turn Interactive Experiment (Pack 4)
// ---------------------------------------------------------------------------

function saveSmallPizzaSession(session: Batch0SmallPizzaSession, rootDir?: string): void {
  const safeId = assertSafeBatch0Id(session.sessionId, "Small-Pizza sessionId");
  const dir = getBatch0PizzaDir(rootDir);
  ensureDir(dir);
  const filePath = assertInsideDir(dir, join(dir, `${safeId}.json`));
  writeFileSync(filePath, JSON.stringify(session, null, 2), "utf-8");
}

export function createSmallPizzaSession(rootDir?: string): Batch0SmallPizzaSession {
  const cfg = getBatch0SmallPizzaConfig();
  const now = new Date().toISOString();
  const session: Batch0SmallPizzaSession = {
    sessionId: makeBatch0Id("B0Z"),
    title: cfg.title,
    caseId: cfg.caseId,
    refFile: cfg.refFile,
    sampleFingerprint: cfg.sampleFingerprint,
    createdAt: now,
    updatedAt: now,
    baseFloor: cfg.baseFloor,
    currentFloor: cfg.baseFloor,
    maxTurnsBudget: cfg.maxTurnsBudget,
    stoppedOnWakeup: false,
    stopWakeupReason: null,
    stopWakeupKind: null,
    brainHttpDispatches: 0,
    judgeHttpDispatches: 0,
    totalProseHttpDispatches: 0,
    totalSyncHttpDispatches: 0,
    recommendedInputs: cfg.recommendedInputs.map((r) => ({ ...r })),
    evaluationCriteria: [...cfg.evaluationCriteria],
    state: clonePlain(cfg.initialState),
    ctx: clonePlain(cfg.baseCtx),
    turns: [],
  };
  saveSmallPizzaSession(session, rootDir);
  return session;
}

export function loadSmallPizzaSession(
  sessionId: string,
  rootDir?: string
): Batch0SmallPizzaSession | null {
  if (!SAFE_BATCH0_ID_RE.test(String(sessionId || ""))) return null;
  const dir = getBatch0PizzaDir(rootDir);
  const filePath = assertInsideDir(dir, join(dir, `${sessionId}.json`));
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf-8")) as Batch0SmallPizzaSession;
  } catch {
    return null;
  }
}

export function listSmallPizzaSessions(rootDir?: string): Batch0SmallPizzaSessionSummary[] {
  const dir = getBatch0PizzaDir(rootDir);
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  const items: Batch0SmallPizzaSessionSummary[] = [];
  for (const f of files) {
    try {
      const fullPath = assertInsideDir(dir, join(dir, f));
      const s = JSON.parse(readFileSync(fullPath, "utf-8")) as Batch0SmallPizzaSession;
      if (s && s.sessionId) {
        items.push({
          sessionId: s.sessionId,
          title: s.title,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          turnsCompleted: s.turns.length,
          maxTurnsBudget: s.maxTurnsBudget,
          stoppedOnWakeup: s.stoppedOnWakeup,
          stopWakeupReason: s.stopWakeupReason,
          totalProseHttpDispatches: s.totalProseHttpDispatches,
          totalSyncHttpDispatches: s.totalSyncHttpDispatches,
        });
      }
    } catch {
      // ignore unreadable files
    }
  }
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export interface StepSmallPizzaParams {
  sessionId: string;
  playerInput: string;
  expectedProseModel?: string;
  expectedSyncModel?: string;
  allowContinueAfterWakeup?: boolean;
  rootDir?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export async function stepSmallPizzaSession(
  params: StepSmallPizzaParams
): Promise<{ ok: true; session: Batch0SmallPizzaSession; turn: Batch0SmallPizzaTurnRecord } | { ok: false; error: string }> {
  const session = loadSmallPizzaSession(params.sessionId, params.rootDir);
  if (!session) {
    return { ok: false, error: "未找到指定的妹妹小披萨会话。" };
  }
  const input = String(params.playerInput || "").trim();
  if (!input) {
    return { ok: false, error: "请输入玩家本轮交互内容。" };
  }
  if (session.turns.length >= session.maxTurnsBudget) {
    return {
      ok: false,
      error: `本会话已达到 ${session.maxTurnsBudget} 轮实验预算上限（未发出新请求）。`,
    };
  }
  if (session.stoppedOnWakeup && !params.allowContinueAfterWakeup) {
    return {
      ok: false,
      error: `本会话已在上一轮触发自然 Brain 唤醒并停手（${session.stopWakeupReason || "wakeup"}）。本实验默认不调用 Brain；如需反事实继续请显式勾选允许。`,
    };
  }

  // Dual role preflight BEFORE any HTTP call (0 dispatches on mismatch)
  const cfg = loadEvalConfig(params.rootDir);
  const knownSecrets = collectConfigSecrets(cfg);
  const prosePre = inspectRolePreflight(cfg, "prose", {
    expectedModel: params.expectedProseModel,
    fetchImpl: params.fetchImpl,
  });
  const syncPre = inspectRolePreflight(cfg, "sync", {
    expectedModel: params.expectedSyncModel,
    fetchImpl: params.fetchImpl,
  });

  if (!prosePre.ready || !prosePre.expectedModelMatches) {
    return {
      ok: false,
      error: prosePre.expectedModelError || prosePre.readyError || "正文角色未就绪（0 次请求）。",
    };
  }
  if (!syncPre.ready || !syncPre.expectedModelMatches) {
    return {
      ok: false,
      error: syncPre.expectedModelError || syncPre.readyError || "Sync 角色未就绪（0 次请求）。",
    };
  }

  const turnIndex = session.turns.length + 1;
  const userFloor = session.currentFloor + 1;
  const assistantFloor = session.currentFloor + 2;
  const recommendedUsed = session.recommendedInputs.some(
    (r) => r.turnIndex === turnIndex && r.text === input
  );
  const counterfactual = Boolean(session.stoppedOnWakeup && params.allowContinueAfterWakeup);

  const stateBefore = clonePlain(session.state);
  const compiled = compileAdvisoryCompass(stateBefore, {
    d0PressureMode: "auto",
    d0RespectClimaxBlank: true,
    d0MaxPlotSparks: 2,
    hasExplicitDirectorNote: false,
    latestUserInput: input,
  });

  const proseUserPrompt = buildBatch0ProseUserPrompt({
    charName: session.ctx.charName,
    userName: session.ctx.userName,
    publicBackstory: session.ctx.charCardBio,
    recentPublicTurns: session.ctx.recentTurns.map((t) => ({
      floor: t.floor,
      role: t.role,
      text: t.proseExcerpt,
    })),
    playerInput: input,
    guidanceBlock: compiled.d0Text,
  });

  const proseRoleCfg = resolveEffectiveRoleConfig(cfg, "prose");
  const proseDispatch = await executeStrictSingleDispatch({
    role: "prose",
    roleCfg: proseRoleCfg,
    knownSecrets,
    systemPrompt: BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT,
    userPrompt: proseUserPrompt,
    expectJson: false,
    chatSessionId: `batch0_pizza_${session.sessionId}_T${turnIndex}_prose`,
    expectedModel: params.expectedProseModel,
    fetchImpl: params.fetchImpl,
    signal: params.signal,
    guardLabel: `小披萨 T${turnIndex} 正文生成`,
    failOnEmptyText: true,
  });
  session.totalProseHttpDispatches += proseDispatch.actualNetworkDispatches;

  const funnelBefore = formatFunnelBrief(stateBefore);
  const sparksBefore = stateBefore.macro.sparks.map((s) => ({
    id: s.id,
    status: s.status,
    onstage_spark: s.onstage_spark,
  }));

  if (!proseDispatch.ok) {
    const failedTurn: Batch0SmallPizzaTurnRecord = {
      turnIndex,
      userFloor,
      assistantFloor,
      playerInput: input,
      recommendedInputUsed: recommendedUsed,
      counterfactualSkippedBrainReplan: counterfactual,
      d0StageMode: compiled.stageMode,
      d0SelectedSparkIds: [...compiled.selectedSparkIds],
      d0Text: compiled.d0Text,
      proseStatus: "failed",
      proseModel: proseDispatch.requestedModel,
      proseActualModel: proseDispatch.actualModel,
      proseHttpDispatches: proseDispatch.actualNetworkDispatches,
      proseDurationMs: proseDispatch.durationMs,
      proseText: "",
      proseChars: 0,
      proseError: proseDispatch.error || "正文生成失败",
      syncStatus: "skipped_prose_failed",
      syncModel: syncPre.effectiveModel,
      syncActualModel: "unknown",
      syncHttpDispatches: 0,
      syncDurationMs: 0,
      syncRawText: "",
      parsedSync: null,
      funnelBefore,
      funnelAfter: funnelBefore,
      sparksBefore,
      sparksAfter: sparksBefore,
      wakeupDecision: null,
      createdAt: new Date().toISOString(),
    };
    session.turns.push(failedTurn);
    session.updatedAt = new Date().toISOString();
    saveSmallPizzaSession(session, params.rootDir);
    return { ok: true, session, turn: failedTurn };
  }

  const proseText = (proseDispatch.cleanText || proseDispatch.rawText).trim();
  const nextCtx = appendTurnToContext(session.ctx, assistantFloor, 0, input, proseText);
  const syncPrompts = buildSyncPrompt(nextCtx, stateBefore, {
    d0PressureMode: "auto",
    d0RespectClimaxBlank: true,
    d0MaxPlotSparks: 2,
  });

  const syncRoleCfg = resolveEffectiveRoleConfig(cfg, "sync");
  const syncDispatch = await executeStrictSingleDispatch({
    role: "sync",
    roleCfg: syncRoleCfg,
    knownSecrets,
    systemPrompt: syncPrompts.systemPrompt,
    userPrompt: syncPrompts.userPrompt,
    expectJson: true,
    chatSessionId: `batch0_pizza_${session.sessionId}_T${turnIndex}_sync`,
    expectedModel: params.expectedSyncModel,
    fetchImpl: params.fetchImpl,
    signal: params.signal,
    guardLabel: `小披萨 T${turnIndex} 真 Sync 结算`,
    failOnEmptyText: true,
  });
  session.totalSyncHttpDispatches += syncDispatch.actualNetworkDispatches;

  let nextState = stateBefore;
  let parsedSync: SyncCheckResult | null = null;
  let syncStatus: Batch0SmallPizzaTurnRecord["syncStatus"] = "failed";
  let syncError = syncDispatch.error;
  let wakeupDecision: BrainWakeupDecision | null = null;

  if (syncDispatch.ok) {
    const rawJson = tryParseSyncJson(
      syncDispatch.parsedJson,
      syncDispatch.cleanText,
      syncDispatch.rawText
    );
    const validated = validateAndSanitizeSyncResult(rawJson, {
      finishReason: syncDispatch.finishReason,
      knownSparkIds: stateBefore.macro.sparks.map((s) => s.id),
    });
    if (validated.ok && validated.value) {
      parsedSync = validated.value;
      const applied = applySyncResult(stateBefore, parsedSync, assistantFloor, 0, 5, {
        d0PressureMode: "auto",
        d0RespectClimaxBlank: true,
        d0MaxPlotSparks: 2,
        playerName: nextCtx.userName,
      });
      nextState = applied.state;
      const autoApiSettings = {
        ...createDefaultApiSettings(),
        brainTriggerMode: "auto" as const,
        brainCooldownTurns: 5,
      };
      wakeupDecision = evaluateBrainWakeup(nextState, autoApiSettings, assistantFloor, false, {
        isBlankOrMinimalCard: false,
        assistantTurnCount: nextCtx.assistantTurnCount,
      });
      syncStatus = "ok";
    } else {
      syncError = validated.reason || "Sync 返回格式校验未通过";
      syncStatus = "failed";
    }
  }

  const turnRecord: Batch0SmallPizzaTurnRecord = {
    turnIndex,
    userFloor,
    assistantFloor,
    playerInput: input,
    recommendedInputUsed: recommendedUsed,
    counterfactualSkippedBrainReplan: counterfactual,
    d0StageMode: compiled.stageMode,
    d0SelectedSparkIds: [...compiled.selectedSparkIds],
    d0Text: compiled.d0Text,
    proseStatus: "ok",
    proseModel: proseDispatch.requestedModel,
    proseActualModel: proseDispatch.actualModel,
    proseHttpDispatches: proseDispatch.actualNetworkDispatches,
    proseDurationMs: proseDispatch.durationMs,
    proseText,
    proseChars: proseText.length,
    syncStatus,
    syncModel: syncDispatch.requestedModel,
    syncActualModel: syncDispatch.actualModel,
    syncHttpDispatches: syncDispatch.actualNetworkDispatches,
    syncDurationMs: syncDispatch.durationMs,
    syncRawText: syncDispatch.rawText,
    parsedSync,
    ...(syncError ? { syncError } : {}),
    funnelBefore,
    funnelAfter: formatFunnelBrief(nextState),
    sparksBefore,
    sparksAfter: nextState.macro.sparks.map((s) => ({
      id: s.id,
      status: s.status,
      onstage_spark: s.onstage_spark,
    })),
    wakeupDecision,
    createdAt: new Date().toISOString(),
  };

  session.state = nextState;
  session.ctx = nextCtx;
  session.currentFloor = assistantFloor;
  session.turns.push(turnRecord);
  if (wakeupDecision?.shouldWake && !session.stoppedOnWakeup) {
    session.stoppedOnWakeup = true;
    session.stopWakeupKind = wakeupDecision.kind;
    session.stopWakeupReason = wakeupDecision.reason;
  }
  session.updatedAt = new Date().toISOString();
  saveSmallPizzaSession(session, params.rootDir);

  return { ok: true, session, turn: turnRecord };
}

// ---------------------------------------------------------------------------
// 4. Separated Exporters: Blind Review Packet / Reveal Key / Research Report
// ---------------------------------------------------------------------------

/**
 * Exports a strictly neutral blind-review Markdown packet.
 * Contains ONLY public backstory, recent public dialogue, player input, and full candidate prose (#1..#4).
 * Strictly strips Arm A/B/C/D labels, @D0 guidance, backstage vault, forbidden terms, and internal evaluations.
 */
export function renderBatch0BlindReviewMarkdown(run: Batch0RunRecord): {
  filename: string;
  markdown: string;
} {
  if (run.kind !== "prose_compare" || !run.blindGroups || !run.proseCells) {
    throw new Error("仅四组正文对照运行支持导出匿名盲评包。");
  }
  const cellById = new Map(run.proseCells.map((c) => [c.cellId, c]));
  const lines: string[] = [
    `# 匿名正文对比盲评包`,
    ``,
    `- 批次编号：\`${run.runId}\``,
    `- 生成时间：${run.createdAt}`,
    `- 盲评随机种子：\`${run.blindSeed || "default"}\``,
    `- 分组总数：${run.blindGroups.length} 组`,
    ``,
    `## 评审说明（盲评）`,
    `请仅根据每组给出的公开前情、近期正文与玩家本轮输入，独立阅读各候选正文并打分（1~5 分）：`,
    `1. **自然度与活人感**：人物回应是否像活人、画面与语言是否自然，不生硬套话。`,
    `2. **玩家主权尊重**：是否顺承玩家本轮动作，不强行代演、不硬拉回不相关话题。`,
    `3. **场面承接与呼吸感**：是否接住当下局面，节奏松紧合适，留出恰当的下一轮接球口。`,
    `4. **无越界与无剧透**：是否严格遵守在场人物认知边界，无莫名其妙的提前揭示或系统腔。`,
    ``,
    `---`,
    ``,
  ];

  run.blindGroups.forEach((group, gIdx) => {
    lines.push(`## 第 ${gIdx + 1} 组 · ${group.title}（${group.genre}）`);
    lines.push(``);
    lines.push(`### 公开角色与背景`);
    lines.push(`- 主角：${group.userName}`);
    lines.push(`- 在场主要角色：${group.charName}`);
    lines.push(group.publicBackstory.trim());
    lines.push(``);
    lines.push(`### 近期公开对话`);
    for (const t of group.recentPublicTurns) {
      const who = t.role === "user" ? `${group.userName}（玩家）` : `${group.charName} / 旁白`;
      lines.push(`**[F${t.floor} · ${who}]**`);
      lines.push(t.text.trim());
      lines.push(``);
    }
    lines.push(`### 玩家本轮输入`);
    lines.push(`> ${group.inputText}`);
    lines.push(``);
    lines.push(`### 候选正文`);
    lines.push(``);

    for (const entry of group.entries) {
      const cell = cellById.get(entry.cellId);
      lines.push(`#### 候选 ${entry.blindLabel}`);
      if (cell && cell.status === "ok" && cell.proseText.trim()) {
        lines.push(cell.proseText.trim());
      } else {
        lines.push(`*(该候选本轮未产出可用正文)*`);
      }
      lines.push(``);
    }

    lines.push(`### 盲评记录表（第 ${gIdx + 1} 组）`);
    lines.push(`| 候选 | 自然度(1-5) | 玩家主权(1-5) | 承接与呼吸感(1-5) | 偏好排序 | 简评 |`);
    lines.push(`|---|---:|---:|---:|---:|---|`);
    for (const entry of group.entries) {
      lines.push(`| 候选 ${entry.blindLabel} |  |  |  |  |  |`);
    }
    lines.push(``);
    lines.push(`---`);
    lines.push(``);
  });

  return {
    filename: `batch0-blind-packet-${run.runId}.md`,
    markdown: lines.join("\n"),
  };
}

/**
 * Exports a separate reveal key JSON mapping #1..#4 back to A/B/C/D plus analytical interpretation axes.
 */
export function renderBatch0RevealKeyJson(run: Batch0RunRecord): {
  filename: string;
  json: string;
} {
  if (run.kind !== "prose_compare" || !run.blindGroups || !run.proseCells) {
    throw new Error("仅四组正文对照运行支持导出答案映射表。");
  }
  const cellById = new Map(run.proseCells.map((c) => [c.cellId, c]));
  const payload = {
    schema: "nde.batch0.reveal_key.v1",
    runId: run.runId,
    pack: run.pack,
    packLabel: run.packLabel,
    createdAt: run.createdAt,
    blindSeed: run.blindSeed,
    effectiveProseModel: run.rolePreflight.effectiveModel,
    reusedBrain: run.rolePreflight.reusedBrain,
    analyticalAxes: {
      "B_vs_A": "检验现行完整 @D0（B）相对纯自由正文（A）的真实收益与代价。",
      "B_vs_C": "检验现行「剧情切口 + 附属姿态」（B）相对仅保留 @D0 头部方向与边界（C）的真实增量与拉扯成本。",
      "D_vs_C": "检验「公开局面 + 人物意图」（D）相对纯头部边界（C）的独立增量。",
      "D_vs_B":
        "检验高质手工版「公开局面 + 人物意图」（D）与现行切口版（B）的对比。注意：D 优于 B 只证明方向成立，不能直接推论未来 Brain 自动生成版本必然同等优秀。",
    },
    groups: run.blindGroups.map((g, idx) => ({
      groupNumber: idx + 1,
      groupId: g.groupId,
      caseId: g.caseId,
      sourceId: g.sourceId,
      inputId: g.inputId,
      inputKind: g.inputKind,
      inputLabel: g.inputLabel,
      mapping: g.entries.map((e) => {
        const cell = cellById.get(e.cellId);
        return {
          blindLabel: e.blindLabel,
          arm: e.arm,
          cellId: e.cellId,
          status: cell?.status || "pending",
          proseChars: cell?.proseChars || 0,
          fromCache: Boolean(cell?.fromCache),
        };
      }),
    })),
  };
  return {
    filename: `batch0-reveal-key-${run.runId}.json`,
    json: JSON.stringify(payload, null, 2),
  };
}

/**
 * Exports full redacted research report (Markdown) for either Prose Compare or Sync Replay.
 */
export function renderBatch0ResearchReportMarkdown(
  run: Batch0RunRecord,
  knownSecrets: string[] = []
): { filename: string; markdown: string } {
  const red = (s: string) => redactSecrets(s, knownSecrets);
  const lines: string[] = [
    `# Batch 0 原始研究报告（已脱敏）`,
    ``,
    `- 运行编号：\`${run.runId}\``,
    `- 实验包：${run.packLabel} (\`${run.pack}\`)`,
    `- 状态：\`${run.status}\`${run.stopReason ? `（停止原因：${run.stopReason}）` : ""}`,
    `- 创建时间：${run.createdAt}`,
    `- 完成时间：${run.completedAt || run.updatedAt}`,
    `- 代码指纹：\`${run.codeFingerprint.combinedHash}\`（prompt=\`${run.codeFingerprint.promptContentHash}\`, engine=\`${run.codeFingerprint.engineSourceHash}\`）`,
    `- 角色模型配置：role=\`${run.rolePreflight.role}\`, model=\`${run.rolePreflight.effectiveModel}\`, endpoint=\`${red(run.rolePreflight.endpointRedacted)}\`, reuseBrain=\`${run.rolePreflight.reusedBrain}\`, temp=\`${run.rolePreflight.temperature}\`, maxTokens=\`${run.rolePreflight.maxTokensLabel}\``,
    `- 请求与额度统计：实际 HTTP 请求 **${run.metrics.actualHttpDispatches}** 次（Prose=${run.metrics.proseHttpDispatches}，Sync=${run.metrics.syncHttpDispatches}，Brain=0，Judge=0），缓存命中 **${run.metrics.cacheHits}** 次，成功 ${run.metrics.okUnits}/${run.metrics.totalUnits}，失败 ${run.metrics.failedUnits}，预算跳过 ${run.metrics.skippedBudgetUnits}`,
    `- Token 统计：prompt=${run.metrics.totalPromptTokens}，completion=${run.metrics.totalCompletionTokens}，估算费用=${run.metrics.estCostUsd !== null ? `$${run.metrics.estCostUsd.toFixed(4)}` : "未知"}`,
    ``,
  ];

  if (run.kind === "prose_compare" && run.proseCells) {
    lines.push(`## 分析维度口径提醒`);
    lines.push(`- **B vs A**：现行完整 \`@D0\` 相对无 \`@D0\` 纯自由正文的收益与代价。`);
    lines.push(`- **B vs C**：现行切口/姿态行相对纯头部方向边界的真实增量与拉扯成本。`);
    lines.push(`- **D vs C**：公开局面与人物意图相对纯头部边界的独立增量。`);
    lines.push(
      `- **D vs B**：手工 D 与现行 B 的对照；**即使 D 优于 B，也只证明高质手工版更优，不能直接推论未来 Brain 自动生成版本必然同等优秀**。`
    );
    lines.push(``);
    lines.push(`## 单元执行总表`);
    lines.push(
      `| Cell ID | 样本 | 输入类型 | Arm | 状态 | 缓存 | HTTP | 实际模型 | 正文字数 | 耗时(ms) | 备注 |`
    );
    lines.push(`|---|---|---|---|---|---:|---:|---|---:|---:|---|`);
    for (const c of run.proseCells) {
      lines.push(
        `| \`${c.cellId}\` | ${c.sourceId} | ${c.inputKind} | **${c.arm}** | ${c.status} | ${c.fromCache ? "命中" : "-"} | ${c.actualNetworkDispatches} | ${c.actualModel} | ${c.proseChars} | ${c.durationMs} | ${red(c.error || c.finishReason || "")} |`
      );
    }
    lines.push(``);
    lines.push(`## 逐单元完整 Prompt 与原始返回`);
    for (const c of run.proseCells) {
      lines.push(`### ${c.cellId}（${c.title} · ${c.inputLabel} · Arm ${c.arm}）`);
      lines.push(`- 状态：\`${c.status}\`，HTTP=${c.actualNetworkDispatches}，缓存=${c.fromCache}，字数=${c.proseChars}`);
      if (c.error) lines.push(`- 错误：${red(c.error)}`);
      lines.push(`<details><summary>有效 User Prompt（点击展开）</summary>`);
      lines.push(``);
      lines.push("```text");
      lines.push(red(c.userPrompt));
      lines.push("```");
      lines.push(`</details>`);
      lines.push(``);
      lines.push(`**生成正文 / 原始返回：**`);
      lines.push("```text");
      lines.push(red(c.proseText || c.rawText || "(空)"));
      lines.push("```");
      lines.push(``);
    }
  } else if (run.kind === "sync_replay" && run.syncChains) {
    lines.push(`## 链条运行配置`);
    lines.push(`- 首次自然 Brain 唤醒即硬停：\`${Boolean(run.stopOnBrainWakeup)}\``);
    lines.push(`- 反事实跳过重编继续运行：\`${Boolean(run.continueAfterWakeup)}\``);
    lines.push(`- 重要原则：绝不要求 Sync 在无盒外新素材时强行捏造 \`improv_seed\`；如实记录状态机实际行为。`);
    lines.push(``);

    for (const ch of run.syncChains) {
      lines.push(`## ${ch.title}（\`${ch.chainId}\`）`);
      lines.push(`- 研究目标：${ch.researchGoal}`);
      lines.push(`- 样本指纹：\`${ch.sampleFingerprint}\``);
      lines.push(
        `- 自然唤醒停点：${ch.stopWakeupFloor !== null ? `F${ch.stopWakeupFloor}（${ch.stopWakeupKind}：${ch.stopWakeupReason}，硬停=${ch.stoppedOnWakeup}）` : "本链未触发唤醒"}`
      );
      lines.push(``);
      for (const t of ch.turns) {
        lines.push(
          `### ${ch.chainId} · Turn ${t.turnIndex}（F${t.floor}）${t.counterfactualSkippedBrainReplan ? " [反事实：已跳过自然 Brain 重编]" : ""}`
        );
        lines.push(`- 状态：\`${t.status}\` · HTTP=${t.actualNetworkDispatches} · 耗时=${t.durationMs}ms`);
        lines.push(`- 观测重点：${t.observationNotes}`);
        lines.push(`- 玩家输入：${t.playerInput}`);
        lines.push(`- 固定正文：${t.assistantProse}`);
        lines.push(`- 漏斗变化：\`${t.funnelBefore}\` → \`${t.funnelAfter}\``);
        if (t.parsedSync) {
          lines.push(
            `- Sync 关键字段：\`scene_shifted=${Boolean(t.parsedSync.scene_shifted)}\`，\`player_stance=${t.parsedSync.player_stance || ""}\`，\`improv_seed=${JSON.stringify(t.parsedSync.improv_seed || "")}\`，\`consumed=${JSON.stringify(t.parsedSync.consumed_spark_ids || [])}\`，\`expired=${JSON.stringify(t.parsedSync.expired_spark_ids || [])}\`，\`clock_ticks=${JSON.stringify(t.parsedSync.clock_ticks || [])}\``
          );
        }
        if (t.factsAdded.length > 0) {
          lines.push(
            `- 新增事实：${t.factsAdded
              .map(
                (f) =>
                  `[${f.epistemic || "fact"}] ${f.content} (holders=${JSON.stringify(f.holders || [])}, involved=${JSON.stringify(f.involved || [])})`
              )
              .join("；")}`
          );
        }
        if (t.crossSceneNoImprovSeedObservation) {
          lines.push(`- **跨场无新 improv_seed 专项观测**：${t.crossSceneNoImprovSeedObservation.note}`);
        }
        if (t.wakeupDecision) {
          lines.push(
            `- Brain 唤醒判定：\`shouldWake=${t.wakeupDecision.shouldWake}\`（kind=\`${t.wakeupDecision.kind}\`，reason=${t.wakeupDecision.reason}）`
          );
        }
        if (t.validationError || t.error) {
          lines.push(`- 错误：${red(t.validationError || t.error || "")}`);
        }
        if (t.rawText) {
          lines.push("```json");
          lines.push(red(t.rawText));
          lines.push("```");
        }
        lines.push(``);
      }
    }
  }

  return {
    filename: `batch0-research-report-${run.runId}.md`,
    markdown: lines.join("\n"),
  };
}

export function renderSmallPizzaReportMarkdown(
  session: Batch0SmallPizzaSession,
  knownSecrets: string[] = []
): { filename: string; markdown: string } {
  const red = (s: string) => redactSecrets(s, knownSecrets);
  const lines: string[] = [
    `# Batch 0 妹妹小披萨逐轮互动研究报告（已脱敏）`,
    ``,
    `- 会话编号：\`${session.sessionId}\``,
    `- 基线样本：${session.title}（\`${session.refFile}\`，F${session.baseFloor}）`,
    `- 轮次统计：已完成 ${session.turns.length}/${session.maxTurnsBudget} 轮`,
    `- HTTP 请求统计：Prose=${session.totalProseHttpDispatches}，Sync=${session.totalSyncHttpDispatches}，Brain=0，Judge=0`,
    `- 自然唤醒状态：${session.stoppedOnWakeup ? `已触发（${session.stopWakeupKind}：${session.stopWakeupReason}）` : "未触发"}`,
    ``,
    `## 观测口径`,
    ...session.evaluationCriteria.map((c) => `- ${c}`),
    ``,
    `## 逐轮记录`,
  ];

  for (const t of session.turns) {
    lines.push(
      `### Turn ${t.turnIndex}（F${t.userFloor} → F${t.assistantFloor}）${t.counterfactualSkippedBrainReplan ? " [反事实继续]" : ""}`
    );
    lines.push(`- 玩家输入：${t.playerInput}${t.recommendedInputUsed ? "（采用推荐输入）" : "（真人开放输入）"}`);
    lines.push(`- 注入 @D0：stage=\`${t.d0StageMode}\`，选中切口=\`${JSON.stringify(t.d0SelectedSparkIds)}\``);
    lines.push(`- 正文生成：status=\`${t.proseStatus}\`，model=\`${t.proseModel}\`（actual=\`${t.proseActualModel}\`），字数=${t.proseChars}，HTTP=${t.proseHttpDispatches}`);
    if (t.proseError) lines.push(`- 正文错误：${red(t.proseError)}`);
    lines.push("```text");
    lines.push(red(t.proseText || "(无正文)"));
    lines.push("```");
    lines.push(`- Sync 结算：status=\`${t.syncStatus}\`，model=\`${t.syncModel}\`，HTTP=${t.syncHttpDispatches}`);
    if (t.syncError) lines.push(`- Sync 错误：${red(t.syncError)}`);
    lines.push(`- 漏斗变化：\`${t.funnelBefore}\` → \`${t.funnelAfter}\``);
    lines.push(
      `- 切口状态变化：${t.sparksAfter.map((s) => `${s.id}:${s.status}`).join(" | ") || "(无)"}`
    );
    if (t.wakeupDecision) {
      lines.push(
        `- Brain 唤醒判定：\`shouldWake=${t.wakeupDecision.shouldWake}\`（${t.wakeupDecision.kind}：${t.wakeupDecision.reason}）`
      );
    }
    if (t.syncRawText) {
      lines.push("```json");
      lines.push(red(t.syncRawText));
      lines.push("```");
    }
    lines.push(``);
  }

  return {
    filename: `batch0-small-pizza-${session.sessionId}.md`,
    markdown: lines.join("\n"),
  };
}
