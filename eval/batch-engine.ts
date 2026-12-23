import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileAdvisoryCompass } from "../nde-v5/firewall.ts";
import { detectExplicitDirectorNote, harvestContext } from "../nde-v5/harvester.ts";
import { callLlmApi, classifyLlmErrorKind, estimateTokens, type LlmCallResult } from "../nde-v5/llm.ts";
import {
  buildBrainInitPrompt,
  buildBrainTickPrompt,
  buildSyncPrompt,
} from "../nde-v5/prompts.ts";
import {
  applySyncResult,
  clonePlain,
  incrementShownSparks,
  mergeBrainPayload,
} from "../nde-v5/state.ts";
import type { RawChatMessage } from "../nde-v5/harvester.ts";
import type { BrainUpdatePayload } from "../nde-v5/types.ts";
import {
  isActualModelKnown,
  resolveUpstreamActualModel,
} from "../src/utils/evalServerGuard.ts";
import {
  buildModelFingerprint,
  collectConfigSecrets,
  computeCodeFingerprint,
  getEvalLocalDir,
  loadEvalConfig,
  prepareRoleCallProfileAndFetch,
  redactSecrets,
  resolveEffectiveRoleConfig,
  validateModelBaseUrl,
  type EvalRoleKey,
  type EvalRoleModelConfig,
  type EvalWorkbenchStoredConfig,
} from "./config-store.ts";
import { FN_FUNNEL_SCENARIOS } from "./datasets/fn-funnel-scenarios.ts";
import { HOLDOUT_BRAIN_CASES, HOLDOUT_SYNC_CASES } from "./datasets/holdout.ts";
import { L0_REPLAY_CHECKS } from "./datasets/l0-replay.ts";
import { L1_BRAIN_EVAL_CASES, L2_PROPAGATION_CASES } from "./datasets/l1-brain-snapshots.ts";
import { buildL1LoadStressCases, L1_SYNC_COUNTERFACTUAL_CASES } from "./datasets/l1-sync-pairs.ts";
import { MULTI_TURN_REAL_CHAINS, type MultiTurnChainSpec } from "./datasets/multi-turn-chains.ts";
import {
  checkFactLineGroundedInPrompt,
  evaluateFnBrainHardConstraints,
  evaluateFnSyncSemantics,
  extractGroundingTokens,
} from "./fn-semantics.ts";
import {
  isCapabilityFailure,
  isChannelOrQuotaIssue,
  loadEvalRunRecord,
  saveEvalRunRecord,
  STAGE_LABELS,
  summarizeStagesAndMetrics,
  type EvalBatchItemResult,
  type EvalBatchStageId,
  type EvalCachePolicy,
  type EvalDatasetSuite,
  type EvalFailureCategory,
  type EvalRunRecord,
} from "./history-store.ts";
import {
  buildBrainPromptForVariant,
  buildSyncPromptFromSnapshot,
  compileSnapshotD0,
  evaluateSyncSemantics,
  parseAndValidateBrainOutput,
  validateLiveSyncPayload,
} from "./runtime.ts";
import type { BrainCotVariantId } from "./types.ts";

export const EVAL_ENGINE_VERSION = "V5.3.3-P1-R2";
export const EVAL_DATASET_VERSION = "DS-2026.05-R3";

export type EvalRunPreset = "quick" | "full" | "retest" | "offline_only";

export interface BatchPlanRequest {
  preset: EvalRunPreset;
  includeHoldout?: boolean;
  useCache?: boolean;
  cachePolicy?: EvalCachePolicy;
  enableLiteraryJudge?: boolean;
  retestSourceRunId?: string;
  maxCalls?: number;
  maxBudgetUsd?: number;
  /** Explicit additional call budget authorized when resuming/retrying an existing run. */
  addCallsBudget?: number;
  /** Explicit additional USD budget authorized when resuming/retrying an existing run. */
  addUsdBudget?: number;
  delayMsBetweenCalls?: number;
}

export interface PlannedBatchTask {
  itemId: string;
  stage: EvalBatchStageId;
  stageLabel: string;
  suite: EvalDatasetSuite;
  module: string;
  pairId?: string;
  title: string;
  role: EvalRoleKey | "engine";
  plannedCalls: number;
  estPromptTokens: number;
  estCompletionTokens: number;
  /** Internal descriptor used during execution. */
  kind:
    | "l0"
    | "sync_case"
    | "load_case"
    | "brain_case"
    | "fn_pizza"
    | "l2_prose"
    | "multi_turn"
    | "literary_judge";
  refId: string;
  variant?: BrainCotVariantId;
  /** True when the task was pulled in as an adjacent regression check during `retest`. */
  isAdjacentRegression?: boolean;
}

export interface BatchPlanEstimate {
  preset: EvalRunPreset;
  presetLabel: string;
  includeHoldout: boolean;
  useCache: boolean;
  cachePolicy: EvalCachePolicy;
  enableLiteraryJudge: boolean;
  totalItems: number;
  totalPlannedCalls: number;
  callsByRole: Record<EvalRoleKey, number>;
  estPromptTokens: number;
  estCompletionTokens: number;
  estCostUsd: number | null;
  costKnown: boolean;
  recommendedMaxCalls: number;
  effectiveMaxCalls: number;
  effectiveMaxBudgetUsd: number;
  willHitCallLimit: boolean;
  budgetWarnings: string[];
  retestBreakdown?: {
    sourceRunId: string;
    failedCount: number;
    adjacentRegressionCount: number;
  };
  missingRoleWarnings: string[];
  tasks: PlannedBatchTask[];
}

export const PRESET_LABELS: Record<EvalRunPreset, string> = {
  quick: "快速检查（核心抽测）",
  full: "一键完整评测",
  retest: "复测上轮问题 + 相邻回归",
  offline_only: "纯本地工程复检（0 次模型调用）",
};

const BRAIN_VARIANT_LABELS: Record<BrainCotVariantId, string> = {
  A_full_notes: "A·完整手记",
  B_compact_decisions: "B·精简手记",
  C_direct_contract: "C·直出契约",
};

const QUICK_SYNC_IDS = new Set([
  "SYNC-P01A",
  "SYNC-P01B",
  "SYNC-P02A",
  "SYNC-P02B",
  "SYNC-P04A",
  "SYNC-P04B",
]);
const QUICK_FN_IDS = new Set(["FN-01", "FN-04", "FN-11", "FN-15"]);
const QUICK_BRAIN_IDS = new Set(["BRAIN-01", "BRAIN-04"]);
const QUICK_L2_IDS = new Set(["L2-01", "L2-03"]);
const QUICK_CHAIN_IDS = new Set(["MC-01", "MC-04"]);

export function resolveCachePolicy(
  req: Pick<BatchPlanRequest, "preset" | "useCache" | "cachePolicy">,
  defaultUseCache: boolean
): EvalCachePolicy {
  if (req.cachePolicy) return req.cachePolicy;
  if (req.preset === "retest") {
    return req.useCache === false ? "force_resample" : "retest_resample_failed";
  }
  const wantCache = req.useCache ?? defaultUseCache;
  return wantCache ? "reuse_all" : "force_resample";
}

function buildAllCatalogTasks(
  preset: EvalRunPreset,
  includeHoldout: boolean,
  enableLiteraryJudge: boolean
): PlannedBatchTask[] {
  const tasks: PlannedBatchTask[] = [];
  const isOfflineOnly = preset === "offline_only";
  const isQuick = preset === "quick";

  // 1. Engineering deterministic replays (L0)
  for (const check of L0_REPLAY_CHECKS) {
    tasks.push({
      itemId: `ENG:${check.id}`,
      stage: "engineering",
      stageLabel: STAGE_LABELS.engineering,
      suite: "regression",
      module: check.module,
      title: `${check.id} · ${check.title}`,
      role: "engine",
      plannedCalls: 0,
      estPromptTokens: 0,
      estCompletionTokens: 0,
      kind: "l0",
      refId: check.id,
    });
  }

  if (isOfflineOnly) {
    for (const sc of FN_FUNNEL_SCENARIOS) {
      tasks.push({
        itemId: `FN:${sc.id}`,
        stage: "pizza_special",
        stageLabel: STAGE_LABELS.pizza_special,
        suite: sc.category === "pizza_model" ? "tuning" : "regression",
        module: sc.category,
        title: `${sc.id} · ${sc.title}`,
        role: "engine",
        plannedCalls: 0,
        estPromptTokens: 0,
        estCompletionTokens: 0,
        kind: "fn_pizza",
        refId: sc.id,
      });
    }
    for (const c of L2_PROPAGATION_CASES) {
      tasks.push({
        itemId: `L2:${c.id}`,
        stage: "prose_propagation",
        stageLabel: STAGE_LABELS.prose_propagation,
        suite: "regression",
        module: c.module,
        title: `${c.id} · ${c.title}`,
        role: "engine",
        plannedCalls: 0,
        estPromptTokens: 0,
        estCompletionTokens: 0,
        kind: "l2_prose",
        refId: c.id,
      });
    }
    return tasks;
  }

  // 2. Sync semantics & counterfactual pairs
  const syncPool = [
    ...L1_SYNC_COUNTERFACTUAL_CASES,
    ...(includeHoldout ? HOLDOUT_SYNC_CASES : []),
  ];
  for (const c of syncPool) {
    if (isQuick && !c.isHoldout && !QUICK_SYNC_IDS.has(c.id)) continue;
    const built = buildSyncPromptFromSnapshot(c.snapshot);
    tasks.push({
      itemId: `SYNC:${c.id}`,
      stage: "sync_semantics",
      stageLabel: STAGE_LABELS.sync_semantics,
      suite: c.isHoldout ? "holdout" : "regression",
      module: c.module,
      pairId: c.pairId,
      title: `${c.id} · ${c.title}`,
      role: "sync",
      plannedCalls: 1,
      estPromptTokens: estimateTokens(built.systemPrompt + built.userPrompt),
      estCompletionTokens: 260,
      kind: "sync_case",
      refId: c.id,
    });
  }

  // 3. Sync load & distractor stress probes (full or retest)
  if (!isQuick) {
    for (const c of buildL1LoadStressCases()) {
      const built = buildSyncPromptFromSnapshot(c.snapshot);
      tasks.push({
        itemId: `LOAD:${c.id}`,
        stage: "sync_load",
        stageLabel: STAGE_LABELS.sync_load,
        suite: "tuning",
        module: c.module,
        title: `${c.id} · ${c.title}`,
        role: "sync",
        plannedCalls: 1,
        estPromptTokens: estimateTokens(built.systemPrompt + built.userPrompt),
        estCompletionTokens: 260,
        kind: "load_case",
        refId: c.id,
      });
    }
  }

  // 4. Brain creative comparison (preserves A/B/C CoT variant comparability in full; A/B on BRAIN-01 in quick)
  const brainPool = [
    ...L1_BRAIN_EVAL_CASES,
    ...(includeHoldout ? HOLDOUT_BRAIN_CASES : []),
  ];
  for (const c of brainPool) {
    if (isQuick && !c.isHoldout && !QUICK_BRAIN_IDS.has(c.id)) continue;
    const variantsForCase: BrainCotVariantId[] = isQuick
      ? c.id === "BRAIN-01"
        ? ["A_full_notes", "B_compact_decisions"]
        : ["A_full_notes"]
      : c.isHoldout
        ? ["A_full_notes"]
        : ["A_full_notes", "B_compact_decisions", "C_direct_contract"];
    for (const variant of variantsForCase) {
      const built = buildBrainPromptForVariant(c.snapshot, c.mode, variant);
      tasks.push({
        itemId: `BRAIN:${c.id}:${variant}`,
        stage: "brain_compare",
        stageLabel: STAGE_LABELS.brain_compare,
        suite: c.isHoldout ? "holdout" : variant === "A_full_notes" ? "regression" : "tuning",
        module: c.module,
        pairId: c.id,
        title: `${c.id} (${BRAIN_VARIANT_LABELS[variant]}) · ${c.title}`,
        role: "brain",
        plannedCalls: 1,
        estPromptTokens: estimateTokens(built.systemPrompt + built.userPrompt),
        estCompletionTokens:
          variant === "A_full_notes" ? 1300 : variant === "B_compact_decisions" ? 850 : 620,
        kind: "brain_case",
        refId: c.id,
        variant,
      });
    }
  }

  // 5. Pizza & Funnel special suite (FN-01~15)
  for (const sc of FN_FUNNEL_SCENARIOS) {
    if (isQuick && !QUICK_FN_IDS.has(sc.id)) continue;
    const livePrompt = sc.buildLivePrompt();
    tasks.push({
      itemId: `FN:${sc.id}`,
      stage: "pizza_special",
      stageLabel: STAGE_LABELS.pizza_special,
      suite: sc.category === "pizza_model" ? "tuning" : "regression",
      module: sc.category,
      title: `${sc.id} · ${sc.title}`,
      role: sc.liveModelRole,
      plannedCalls: 1,
      estPromptTokens: estimateTokens(livePrompt.systemPrompt + livePrompt.userPrompt),
      estCompletionTokens: sc.liveModelRole === "brain" ? 1100 : 320,
      kind: "fn_pizza",
      refId: sc.id,
    });
  }

  // 6. Prose propagation (L2)
  for (const c of L2_PROPAGATION_CASES) {
    if (isQuick && !QUICK_L2_IDS.has(c.id)) continue;
    tasks.push({
      itemId: `L2:${c.id}`,
      stage: "prose_propagation",
      stageLabel: STAGE_LABELS.prose_propagation,
      suite: "regression",
      module: c.module,
      title: `${c.id} · ${c.title}`,
      role: "prose",
      plannedCalls: 1,
      estPromptTokens: 1200,
      estCompletionTokens: 500,
      kind: "l2_prose",
      refId: c.id,
    });
  }

  // 7. Multi-turn closed-loop real chains (includes MC-04 Brain Init -> Prose/Sync -> Brain Re-plan!)
  for (const ch of MULTI_TURN_REAL_CHAINS) {
    if (isQuick && !QUICK_CHAIN_IDS.has(ch.id)) continue;
    const brainCalls = ch.brainLoop ? 2 : 0;
    tasks.push({
      itemId: `CHAIN:${ch.id}`,
      stage: "multi_turn_chain",
      stageLabel: STAGE_LABELS.multi_turn_chain,
      suite: ch.suite,
      module: ch.module,
      title: `${ch.id} · ${ch.title}`,
      role: "sync",
      plannedCalls: ch.turns.length * 2 + brainCalls,
      estPromptTokens: ch.turns.length * 2600 + brainCalls * 2400,
      estCompletionTokens: ch.turns.length * 700 + brainCalls * 950,
      kind: "multi_turn",
      refId: ch.id,
    });
  }

  // 8. Optional independent anonymous literary judge (stratified across Brain variants + Prose)
  if (enableLiteraryJudge) {
    tasks.push({
      itemId: "JUDGE:LITERARY_SAMPLE",
      stage: "literary_judge",
      stageLabel: STAGE_LABELS.literary_judge,
      suite: "tuning",
      module: "literary_review",
      title: "独立模型匿名文学评审（分层抽样：Brain A/B/C 变体 + 正文）",
      role: "judge",
      plannedCalls: 1,
      estPromptTokens: 3200,
      estCompletionTokens: 600,
      kind: "literary_judge",
      refId: "LITERARY_SAMPLE",
    });
  }

  return tasks;
}

function selectRetestTasks(
  sourceRun: EvalRunRecord,
  includeHoldout: boolean,
  enableLiteraryJudge: boolean
): {
  tasks: PlannedBatchTask[];
  failedCount: number;
  adjacentRegressionCount: number;
} {
  const fullCatalog = buildAllCatalogTasks(
    "full",
    includeHoldout || sourceRun.includeHoldout,
    enableLiteraryJudge
  );
  const failedItems = sourceRun.items.filter(
    (it) => it.status === "failed" || it.status === "incomplete" || it.status === "pending"
  );
  const failedIds = new Set(failedItems.map((it) => it.itemId));
  const failedModules = new Set(failedItems.map((it) => it.module));
  const failedPairs = new Set(failedItems.map((it) => it.pairId).filter(Boolean) as string[]);

  const selected: PlannedBatchTask[] = [];
  const selectedIds = new Set<string>();
  let adjacentCount = 0;

  // Always include engineering invariants (0 cost, catches regressions immediately)
  for (const t of fullCatalog) {
    if (t.stage === "engineering") {
      selected.push(t);
      selectedIds.add(t.itemId);
    }
  }

  // Include all failed / incomplete items from source run (NOT adjacent -> forceFresh in retest_resample_failed)
  for (const t of fullCatalog) {
    if (failedIds.has(t.itemId) && !selectedIds.has(t.itemId)) {
      selected.push({ ...t, isAdjacentRegression: false });
      selectedIds.add(t.itemId);
    }
  }

  // Expand adjacent regression checks: same pairId OR up to 2 neighbor items per affected module
  const moduleNeighborBudget = new Map<string, number>();
  for (const t of fullCatalog) {
    if (selectedIds.has(t.itemId)) continue;
    const samePair = Boolean(t.pairId && failedPairs.has(t.pairId));
    const sameModule = failedModules.has(t.module);
    if (samePair) {
      selected.push({ ...t, isAdjacentRegression: true });
      selectedIds.add(t.itemId);
      adjacentCount += 1;
    } else if (sameModule) {
      const used = moduleNeighborBudget.get(t.module) || 0;
      if (used < 2) {
        moduleNeighborBudget.set(t.module, used + 1);
        selected.push({ ...t, isAdjacentRegression: true });
        selectedIds.add(t.itemId);
        adjacentCount += 1;
      }
    }
  }

  return {
    tasks: selected,
    failedCount: failedIds.size,
    adjacentRegressionCount: adjacentCount,
  };
}

function estimateRoleCostUsd(
  roleCfg: EvalRoleModelConfig,
  promptTokens: number,
  completionTokens: number
): number | null {
  if (roleCfg.inputUsdPer1M === null || roleCfg.outputUsdPer1M === null) return null;
  return (
    (promptTokens / 1_000_000) * roleCfg.inputUsdPer1M +
    (completionTokens / 1_000_000) * roleCfg.outputUsdPer1M
  );
}

export function estimateBatchPlan(
  req: BatchPlanRequest,
  cfg?: EvalWorkbenchStoredConfig,
  rootDir?: string
): BatchPlanEstimate {
  const effectiveCfg = cfg || loadEvalConfig(rootDir);
  const includeHoldout = Boolean(req.includeHoldout);
  const cachePolicy = resolveCachePolicy(req, effectiveCfg.execution.defaultUseCache);
  const useCache = cachePolicy !== "force_resample";
  const enableLiteraryJudge =
    req.preset === "offline_only" ? false : Boolean(req.enableLiteraryJudge ?? effectiveCfg.judge.enabled);

  let tasks: PlannedBatchTask[] = [];
  let retestBreakdown: BatchPlanEstimate["retestBreakdown"];

  if (req.preset === "retest" && req.retestSourceRunId) {
    const src = loadEvalRunRecord(req.retestSourceRunId, rootDir);
    if (src) {
      const sel = selectRetestTasks(src, includeHoldout, enableLiteraryJudge);
      tasks = sel.tasks;
      retestBreakdown = {
        sourceRunId: src.runId,
        failedCount: sel.failedCount,
        adjacentRegressionCount: sel.adjacentRegressionCount,
      };
    } else {
      tasks = buildAllCatalogTasks("quick", includeHoldout, enableLiteraryJudge);
    }
  } else {
    tasks = buildAllCatalogTasks(req.preset, includeHoldout, enableLiteraryJudge);
  }

  const callsByRole: Record<EvalRoleKey, number> = { sync: 0, brain: 0, prose: 0, judge: 0 };
  let totalPlannedCalls = 0;
  let estPromptTokens = 0;
  let estCompletionTokens = 0;
  let costKnown = true;
  let costSum = 0;

  for (const t of tasks) {
    estPromptTokens += t.estPromptTokens;
    estCompletionTokens += t.estCompletionTokens;
    if (t.plannedCalls <= 0 || t.role === "engine") continue;

    totalPlannedCalls += t.plannedCalls;
    if (t.kind === "multi_turn") {
      const ch = MULTI_TURN_REAL_CHAINS.find((c) => c.id === t.refId);
      const brainCalls = ch?.brainLoop ? 2 : 0;
      const turnCalls = Math.max(0, t.plannedCalls - brainCalls);
      const proseCalls = Math.ceil(turnCalls / 2);
      const syncCalls = turnCalls - proseCalls;
      callsByRole.prose += proseCalls;
      callsByRole.sync += syncCalls;
      callsByRole.brain += brainCalls;

      const syncC = estimateRoleCostUsd(
        resolveEffectiveRoleConfig(effectiveCfg, "sync"),
        syncCalls * 1400,
        syncCalls * 260
      );
      const proseC = estimateRoleCostUsd(
        resolveEffectiveRoleConfig(effectiveCfg, "prose"),
        proseCalls * 1200,
        proseCalls * 440
      );
      const brainC =
        brainCalls > 0
          ? estimateRoleCostUsd(
              resolveEffectiveRoleConfig(effectiveCfg, "brain"),
              brainCalls * 2400,
              brainCalls * 950
            )
          : 0;
      if (syncC === null || proseC === null || brainC === null) costKnown = false;
      else costSum += syncC + proseC + brainC;
    } else {
      callsByRole[t.role] += t.plannedCalls;
      const c = estimateRoleCostUsd(
        resolveEffectiveRoleConfig(effectiveCfg, t.role),
        t.estPromptTokens,
        t.estCompletionTokens
      );
      if (c === null) costKnown = false;
      else costSum += c;
    }
  }

  const missingRoleWarnings: string[] = [];
  const checkRoleReady = (role: EvalRoleKey, label: string) => {
    if (callsByRole[role] <= 0) return;
    const rc = resolveEffectiveRoleConfig(effectiveCfg, role);
    if (!rc.baseUrl || !rc.model) {
      missingRoleWarnings.push(`${label} 通道尚未完成配置（需要 Base URL 与模型 ID）。`);
    } else {
      const urlCheck = validateModelBaseUrl(rc.baseUrl);
      if (!urlCheck.ok) {
        missingRoleWarnings.push(`${label} 通道地址不合法：${urlCheck.error}`);
      } else if (!rc.apiKey.trim()) {
        if (!urlCheck.isLocal) {
          missingRoleWarnings.push(`${label} 通道使用远程地址但尚未填写 API Key。`);
        } else if (rc.provider !== "openai" || rc.allowAuthlessLocal === false) {
          missingRoleWarnings.push(
            `${label} 本机地址未填写 API Key；若为无鉴权本机代理，请勾选“允许本机无鉴权代理”。`
          );
        }
      }
    }
  };
  checkRoleReady("sync", "Sync 场记");
  checkRoleReady("brain", "Brain 编剧");
  checkRoleReady("prose", "正文作者");
  checkRoleReady("judge", "匿名评审");

  // P0-1: NEVER silently inflate the user's configured maxCallsPerRun!
  const recommendedMaxCalls = Math.max(totalPlannedCalls, 1);
  const effectiveMaxCalls =
    typeof req.maxCalls === "number" && Number.isFinite(req.maxCalls) && req.maxCalls > 0
      ? Math.round(req.maxCalls)
      : effectiveCfg.execution.maxCallsPerRun;
  const effectiveMaxBudgetUsd =
    typeof req.maxBudgetUsd === "number" && Number.isFinite(req.maxBudgetUsd) && req.maxBudgetUsd > 0
      ? req.maxBudgetUsd
      : effectiveCfg.execution.maxBudgetUsd;

  const willHitCallLimit = totalPlannedCalls > effectiveMaxCalls;
  const budgetWarnings: string[] = [];
  if (willHitCallLimit) {
    budgetWarnings.push(
      `本轮计划调用 ${totalPlannedCalls} 次，超出你当前授权的单轮上限（${effectiveMaxCalls} 次）。达到上限后将自动停止并把剩余项标为未执行，不会静默提高限额。`
    );
  }
  if (totalPlannedCalls > 0 && !costKnown) {
    budgetWarnings.push(
      `部分模型未填写单价或使用本机代理，美元费用上限（$${effectiveMaxBudgetUsd.toFixed(2)}）无法完整保障；系统仍将严格执行调用次数上限（${effectiveMaxCalls} 次）。`
    );
  }

  return {
    preset: req.preset,
    presetLabel: PRESET_LABELS[req.preset],
    includeHoldout,
    useCache,
    cachePolicy,
    enableLiteraryJudge,
    totalItems: tasks.length,
    totalPlannedCalls,
    callsByRole,
    estPromptTokens,
    estCompletionTokens,
    estCostUsd: totalPlannedCalls === 0 ? 0 : costKnown ? Number(costSum.toFixed(5)) : null,
    costKnown: totalPlannedCalls === 0 || costKnown,
    recommendedMaxCalls,
    effectiveMaxCalls,
    effectiveMaxBudgetUsd,
    willHitCallLimit,
    budgetWarnings,
    retestBreakdown,
    missingRoleWarnings,
    tasks,
  };
}

function extractUsageFromRawBody(bodyText: string): {
  promptTokens?: number;
  completionTokens?: number;
  actualModel?: string;
} {
  try {
    const obj = JSON.parse(bodyText) as Record<string, unknown>;
    const rawModel =
      typeof obj.model === "string" && obj.model.trim()
        ? obj.model.trim()
        : typeof obj.modelVersion === "string" && obj.modelVersion.trim()
          ? obj.modelVersion.trim()
          : undefined;
    const usage = (obj.usage || obj.usageMetadata) as Record<string, unknown> | undefined;
    if (!usage || typeof usage !== "object") {
      return rawModel ? { actualModel: rawModel } : {};
    }
    const promptTokens = Number(
      usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokenCount ?? NaN
    );
    const completionTokens = Number(
      usage.completion_tokens ?? usage.output_tokens ?? usage.candidatesTokenCount ?? NaN
    );
    return {
      ...(Number.isFinite(promptTokens) ? { promptTokens } : {}),
      ...(Number.isFinite(completionTokens) ? { completionTokens } : {}),
      ...(rawModel ? { actualModel: rawModel } : {}),
    };
  } catch {
    return {};
  }
}

export function computeBatchCacheKey(parts: {
  namespace: string;
  provider: string;
  baseUrl: string;
  model: string;
  temperature: number;
  maxTokens: number;
  useArmor: boolean;
  expectJson: boolean;
  systemPrompt: string;
  userPrompt: string;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        v: 2,
        datasetVersion: EVAL_DATASET_VERSION,
        ...parts,
        baseUrl: parts.baseUrl.trim().replace(/\/+$/, "").toLowerCase(),
      })
    )
    .digest("hex")
    .slice(0, 28);
}

function classifyLlmCallFailure(result: LlmCallResult): EvalFailureCategory {
  // The transport prefixes diagnostics with the URL. A port or model path can
  // look like an HTTP status to both classifiers. Keep the original for reports.
  const { error = "", requestUrl } = result;
  const err = requestUrl ? error.replace(requestUrl, "") : error;
  const errorKind = err === error ? result.errorKind : classifyLlmErrorKind({
    error: err,
    timedOut: result.errorKind === "timeout",
    rawText: result.cleanText,
    thinking: result.thinking,
    finishReason: result.finishReason,
  });
  if (
    errorKind === "rate_limit" ||
    /429|quota|insufficient|balance|billing|预算|上限|限流|rate.?limit/i.test(err)
  ) {
    return "quota_or_budget";
  }
  if (
    errorKind === "network_error" ||
    errorKind === "timeout" ||
    errorKind === "auth_error" ||
    errorKind === "api_error" ||
    /ECONNREFUSED|ENOTFOUND|fetch failed|HTTP\s*[45]\d\d|无法连接|未配置|未填写.*API Key|API Key|鉴权|超时|401|403/i.test(
      err
    )
  ) {
    return "network_or_channel";
  }
  return "format_error";
}

interface RoleCallOutcome {
  ok: boolean;
  cleanText: string;
  parsedJson: unknown | null;
  finishReason?: string;
  durationMs: number;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  cached: boolean;
  failureCategory?: EvalFailureCategory;
  error?: string;
}

interface RunExecutionContext {
  cfg: EvalWorkbenchStoredConfig;
  knownSecrets: string[];
  rootDir?: string;
  cachePolicy: EvalCachePolicy;
  maxCalls: number;
  maxBudgetUsd: number;
  delayMsBetweenCalls: number;
  signal: AbortSignal;
  fetchImpl: typeof fetch;
  liveApiCalls: number;
  cacheHits: number;
  spentUsd: number;
  budgetExceededReason?: string;
}

async function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function executeRoleModelCall(
  ctx: RunExecutionContext,
  params: {
    role: EvalRoleKey;
    namespace: string;
    systemPrompt: string;
    userPrompt: string;
    expectJson: boolean;
    forceFresh?: boolean;
  }
): Promise<RoleCallOutcome> {
  const roleCfg = resolveEffectiveRoleConfig(ctx.cfg, params.role);
  const estPrompt = estimateTokens(params.systemPrompt + params.userPrompt);

  if (ctx.signal.aborted) {
    return {
      ok: false,
      cleanText: "",
      parsedJson: null,
      durationMs: 0,
      requestedModel: roleCfg.model,
      actualModel: "unknown",
      actualModelKnown: false,
      promptTokens: 0,
      completionTokens: 0,
      estCostUsd: 0,
      cached: false,
      failureCategory: "quota_or_budget",
      error: "评测已手动停止",
    };
  }

  // P1-2: Validate URL, model ID, and auth policy BEFORE checking budget or touching liveApiCalls!
  const prepared = prepareRoleCallProfileAndFetch(roleCfg, ctx.fetchImpl);
  if (!prepared.ok) {
    return {
      ok: false,
      cleanText: "",
      parsedJson: null,
      durationMs: 0,
      requestedModel: roleCfg.model,
      actualModel: "unknown",
      actualModelKnown: false,
      promptTokens: 0,
      completionTokens: 0,
      estCostUsd: 0,
      cached: false,
      failureCategory: "network_or_channel",
      error: prepared.error,
    };
  }

  const cacheDir = join(getEvalLocalDir(ctx.rootDir), "cache");
  const cacheKey = computeBatchCacheKey({
    namespace: params.namespace,
    provider: roleCfg.provider,
    baseUrl: prepared.normalizedBaseUrl,
    model: roleCfg.model,
    temperature: roleCfg.temperature,
    maxTokens: roleCfg.maxTokens,
    useArmor: roleCfg.useArmor,
    expectJson: params.expectJson,
    systemPrompt: params.systemPrompt,
    userPrompt: params.userPrompt,
  });
  const cacheFile = join(cacheDir, `${cacheKey}.json`);

  const allowReadCache = ctx.cachePolicy !== "force_resample" && !params.forceFresh;
  if (allowReadCache && existsSync(cacheFile)) {
    try {
      const hit = JSON.parse(readFileSync(cacheFile, "utf-8")) as RoleCallOutcome;
      ctx.cacheHits += 1;
      return {
        ...hit,
        cached: true,
        durationMs: 0,
        estCostUsd: 0,
      };
    } catch {
      // ignore corrupted cache entry
    }
  }

  if (ctx.liveApiCalls >= ctx.maxCalls) {
    ctx.budgetExceededReason = `已达到单轮授权调用上限（${ctx.maxCalls} 次），剩余项标记为未执行`;
    return {
      ok: false,
      cleanText: "",
      parsedJson: null,
      durationMs: 0,
      requestedModel: roleCfg.model,
      actualModel: "unknown",
      actualModelKnown: false,
      promptTokens: 0,
      completionTokens: 0,
      estCostUsd: 0,
      cached: false,
      failureCategory: "quota_or_budget",
      error: ctx.budgetExceededReason,
    };
  }
  if (ctx.spentUsd >= ctx.maxBudgetUsd) {
    ctx.budgetExceededReason = `已达到单轮费用上限（$${ctx.maxBudgetUsd.toFixed(2)}），剩余项标记为未执行`;
    return {
      ok: false,
      cleanText: "",
      parsedJson: null,
      durationMs: 0,
      requestedModel: roleCfg.model,
      actualModel: "unknown",
      actualModelKnown: false,
      promptTokens: 0,
      completionTokens: 0,
      estCostUsd: 0,
      cached: false,
      failureCategory: "quota_or_budget",
      error: ctx.budgetExceededReason,
    };
  }

  if (ctx.liveApiCalls > 0 && ctx.delayMsBetweenCalls > 0) {
    await sleepWithAbort(ctx.delayMsBetweenCalls, ctx.signal);
  }
  if (ctx.signal.aborted) {
    return {
      ok: false,
      cleanText: "",
      parsedJson: null,
      durationMs: 0,
      requestedModel: roleCfg.model,
      actualModel: "unknown",
      actualModelKnown: false,
      promptTokens: 0,
      completionTokens: 0,
      estCostUsd: 0,
      cached: false,
      failureCategory: "quota_or_budget",
      error: "评测已手动停止",
    };
  }

  let dispatchCount = 0;
  let hitBudgetMidCall = false;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let anyUsageReported = false;
  let lastActualModel: string | undefined;
  let totalEstCostUsd = 0;
  let costKnownForCall = true;

  // Per-call AbortController linked to run-level signal so a mid-call budget cap
  // immediately halts internal callLlmApi retries (e.g. Armor 500 downgrade retry).
  const callAbort = new AbortController();
  const onExternalAbort = () => callAbort.abort();
  if (ctx.signal.aborted) {
    callAbort.abort();
  } else {
    ctx.signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const spyFetch: typeof fetch = async (input, init) => {
    if (ctx.signal.aborted) {
      callAbort.abort();
      throw new Error("AbortError: 评测已手动停止");
    }
    if (ctx.liveApiCalls >= ctx.maxCalls) {
      ctx.budgetExceededReason = `已达到单轮授权调用上限（${ctx.maxCalls} 次），剩余项标记为未执行`;
      hitBudgetMidCall = true;
      callAbort.abort();
      throw new Error(`AbortError: ${ctx.budgetExceededReason}`);
    }
    if (ctx.spentUsd >= ctx.maxBudgetUsd) {
      ctx.budgetExceededReason = `已达到单轮费用上限（$${ctx.maxBudgetUsd.toFixed(2)}），剩余项标记为未执行`;
      hitBudgetMidCall = true;
      callAbort.abort();
      throw new Error(`AbortError: ${ctx.budgetExceededReason}`);
    }
    dispatchCount += 1;
    ctx.liveApiCalls += 1;
    const res = await prepared.wrappedFetch(input, init);
    try {
      const txt = await res.clone().text();
      const usage = extractUsageFromRawBody(txt);
      if (usage.actualModel) lastActualModel = usage.actualModel;
      const attemptPrompt = usage.promptTokens ?? estPrompt;
      const attemptComp = usage.completionTokens ?? 0;
      if (usage.promptTokens !== undefined || usage.completionTokens !== undefined) {
        anyUsageReported = true;
      }
      totalPromptTokens += attemptPrompt;
      totalCompletionTokens += attemptComp;
      const attemptCost = estimateRoleCostUsd(roleCfg, attemptPrompt, attemptComp);
      if (attemptCost === null) {
        costKnownForCall = false;
      } else {
        totalEstCostUsd += attemptCost;
        ctx.spentUsd += attemptCost;
      }
    } catch {
      const fallbackCost = estimateRoleCostUsd(roleCfg, estPrompt, 0);
      if (fallbackCost === null) {
        costKnownForCall = false;
      } else {
        totalEstCostUsd += fallbackCost;
        ctx.spentUsd += fallbackCost;
      }
    }
    return res;
  };

  let callRes: Awaited<ReturnType<typeof callLlmApi>>;
  try {
    callRes = await callLlmApi({
      profile: prepared.profile,
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      expectJson: params.expectJson,
      timeoutMs: roleCfg.timeoutMs,
      signal: callAbort.signal,
      fetchImpl: spyFetch,
    });
  } finally {
    ctx.signal.removeEventListener("abort", onExternalAbort);
  }

  // If upstream omitted token usage JSON, fold in callLlmApi's completion token estimate once
  if (dispatchCount > 0 && !anyUsageReported && callRes.estCompletionTokens > 0) {
    totalCompletionTokens += callRes.estCompletionTokens;
    const extraCompCost = estimateRoleCostUsd(roleCfg, 0, callRes.estCompletionTokens);
    if (extraCompCost === null) {
      costKnownForCall = false;
    } else {
      totalEstCostUsd += extraCompCost;
      ctx.spentUsd += extraCompCost;
    }
  }

  const promptTokens = dispatchCount > 0 ? totalPromptTokens : 0;
  const completionTokens = dispatchCount > 0 ? totalCompletionTokens : 0;
  const estCostUsd = dispatchCount === 0 ? 0 : costKnownForCall ? totalEstCostUsd : null;

  const actualModel = resolveUpstreamActualModel(lastActualModel);
  const actualModelKnown = isActualModelKnown(actualModel);

  if (hitBudgetMidCall) {
    return {
      ok: false,
      cleanText: "",
      parsedJson: null,
      durationMs: callRes.durationMs,
      requestedModel: roleCfg.model,
      actualModel,
      actualModelKnown,
      promptTokens,
      completionTokens,
      estCostUsd,
      cached: false,
      failureCategory: "quota_or_budget",
      error: ctx.budgetExceededReason || "已达到单轮授权预算上限，剩余项标记为未执行",
    };
  }

  const out: RoleCallOutcome = {
    ok: callRes.ok,
    cleanText: callRes.cleanText,
    parsedJson: callRes.parsedJson,
    finishReason: callRes.finishReason,
    durationMs: callRes.durationMs,
    requestedModel: roleCfg.model,
    actualModel,
    actualModelKnown,
    promptTokens,
    completionTokens,
    estCostUsd,
    cached: false,
    ...(callRes.ok
      ? {}
      : {
          failureCategory: classifyLlmCallFailure(callRes),
          error: redactSecrets(callRes.error || "模型调用失败", ctx.knownSecrets),
        }),
  };

  // Persist fresh successful response to cache so future engineering-only replays can reuse it
  if (out.ok) {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(
      cacheFile,
      redactSecrets(JSON.stringify(out, null, 2), ctx.knownSecrets),
      "utf-8"
    );
  }
  return out;
}

function isNearVerbatimProseRepeat(current: string, previous: string): boolean {
  const normA = String(current || "")
    .replace(/[\s，。！？；：、“”‘’"'`（）()【】\[\]\-—·]/g, "")
    .toLowerCase();
  const normB = String(previous || "")
    .replace(/[\s，。！？；：、“”‘’"'`（）()【】\[\]\-—·]/g, "")
    .toLowerCase();
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  const tokA = extractGroundingTokens(current);
  const tokB = extractGroundingTokens(previous);
  if (tokA.size === 0 || tokB.size === 0) return false;
  let inter = 0;
  for (const t of tokA) {
    if (tokB.has(t)) inter += 1;
  }
  const union = tokA.size + tokB.size - inter;
  return union > 0 && inter / union >= 0.85;
}

async function executeMultiTurnChainTask(
  task: PlannedBatchTask,
  chain: MultiTurnChainSpec,
  ctx: RunExecutionContext,
  forceFresh: boolean
): Promise<EvalBatchItemResult> {
  const startedAt = Date.now();
  let state = chain.buildInitialState();
  const chatHistory: RawChatMessage[] = [
    { is_user: false, mes: chain.openingAssistantProse },
  ];
  const turnSummaries: Array<{ turn: number; label: string; passed: boolean; note: string }> = [];
  let totalPromptTok = 0;
  let totalCompTok = 0;
  let costKnown = true;
  let costSum = 0;
  let anyCached = false;
  let anyLive = false;
  let lastReqModel = "";
  let lastActModel = "unknown";
  let lastActKnown = false;
  let lastProseExcerpt = "";
  let initBrainPayload: BrainUpdatePayload | null = null;
  const previousProseTexts: string[] = [];
  const turnFactLines: string[] = [];
  const allFailureReasons: string[] = [];

  const runBrainPhase = async (phase: "init" | "replan", floor: number, label: string) => {
    const harvested = harvestContext({
      chat: chatHistory,
      charName: chain.charName,
      userName: chain.userName,
      chatId: `chain_${chain.id}`,
      charDescription: chain.charCardBio,
      worldbookEntries: [],
      contextTokenBudget: 100_000,
    });
    const brainBuilt =
      phase === "init"
        ? buildBrainInitPrompt(harvested, clonePlain(state), "eval_mc04_init")
        : buildBrainTickPrompt(harvested, clonePlain(state), "eval_mc04_replan");

    const brainCall = await executeRoleModelCall(ctx, {
      role: "brain",
      namespace: `chain:${chain.id}:brain_${phase}`,
      systemPrompt: brainBuilt.systemPrompt,
      userPrompt: brainBuilt.userPrompt,
      expectJson: false,
      forceFresh,
    });
    totalPromptTok += brainCall.promptTokens;
    totalCompTok += brainCall.completionTokens;
    lastReqModel = brainCall.requestedModel;
    lastActModel = brainCall.actualModel;
    lastActKnown = brainCall.actualModelKnown;
    if (brainCall.cached) anyCached = true;
    else anyLive = true;
    if (brainCall.estCostUsd === null) costKnown = false;
    else costSum += brainCall.estCostUsd;

    if (!brainCall.ok) {
      const isInfra =
        brainCall.failureCategory === "network_or_channel" ||
        brainCall.failureCategory === "quota_or_budget";
      return {
        abortResult: {
          itemId: task.itemId,
          stage: task.stage,
          stageLabel: task.stageLabel,
          suite: task.suite,
          module: task.module,
          title: task.title,
          role: "brain" as const,
          status: (isInfra ? "incomplete" : "failed") as EvalBatchItemResult["status"],
          verificationSource: (anyLive ? "live_model" : "cached_live_model") as EvalBatchItemResult["verificationSource"],
          verificationBreakdown: {
            liveFormatValid: false,
            liveSemanticPassed: false,
            literaryReviewStatus: "pending_manual_review" as const,
          },
          failureCategory: brainCall.failureCategory || "network_or_channel",
          summary: `${label} 调用失败：${brainCall.error || "未知错误"}`,
          durationMs: Date.now() - startedAt,
          requestedModel: lastReqModel,
          actualModel: lastActModel,
          actualModelKnown: lastActKnown,
          promptTokens: totalPromptTok,
          completionTokens: totalCompTok,
          estCostUsd: costKnown ? costSum : null,
          cached: anyCached && !anyLive,
          diagnosticContext: {
            turnSummaries,
            errorDetail: brainCall.error,
          },
        },
      };
    }

    const parsed = parseAndValidateBrainOutput(
      brainCall.cleanText,
      state,
      phase === "init",
      brainCall.finishReason
    );
    if (!parsed.valid || !parsed.payload) {
      turnSummaries.push({
        turn: phase === "init" ? 0 : 99,
        label,
        passed: false,
        note: `Brain 输出格式未通过校验：${parsed.reason || "缺少三段结构"}`,
      });
      return {
        abortResult: {
          itemId: task.itemId,
          stage: task.stage,
          stageLabel: task.stageLabel,
          suite: task.suite,
          module: task.module,
          title: task.title,
          role: "brain" as const,
          status: "failed" as const,
          verificationSource: (anyLive ? "live_model" : "cached_live_model") as EvalBatchItemResult["verificationSource"],
          verificationBreakdown: {
            liveFormatValid: false,
            liveSemanticPassed: false,
            literaryReviewStatus: "pending_manual_review" as const,
          },
          failureCategory: "format_error" as const,
          summary: `${label} 格式校验失败：${parsed.reason || "三段结构不完整"}`,
          durationMs: Date.now() - startedAt,
          requestedModel: lastReqModel,
          actualModel: lastActModel,
          actualModelKnown: lastActKnown,
          promptTokens: totalPromptTok,
          completionTokens: totalCompTok,
          estCostUsd: costKnown ? costSum : null,
          cached: anyCached && !anyLive,
          diagnosticContext: {
            turnSummaries,
            outputExcerpt: brainCall.cleanText.slice(0, 600),
          },
        },
      };
    }

    const merged = mergeBrainPayload(state, parsed.payload, floor, phase === "init");
    state = merged.state;
    if (phase === "init") {
      initBrainPayload = parsed.payload;
    }
    const checkRes =
      phase === "init"
        ? chain.brainLoop?.checkInitBrain
          ? chain.brainLoop.checkInitBrain({ payload: parsed.payload, stateAfter: state })
          : { passed: true, reasons: [] }
        : chain.brainLoop?.checkReplanBrain
          ? chain.brainLoop.checkReplanBrain({
              payload: parsed.payload,
              stateAfter: state,
              initPayload: initBrainPayload,
              playerInputs: chain.turns
                .slice(0, chain.brainLoop.replanAfterTurnIndex)
                .map((t) => t.playerInput),
              turnFactLines: [...turnFactLines],
            })
          : { passed: true, reasons: [] };

    turnSummaries.push({
      turn: phase === "init" ? 0 : chain.turns.length + 1,
      label,
      passed: merged.accepted && checkRes.passed,
      note:
        merged.accepted && checkRes.passed
          ? `sparks=${state.macro.sparks.length}, lastBrainFloor=${state.macro.lastBrainFloor}`
          : [!merged.accepted ? merged.reason : "", ...checkRes.reasons].filter(Boolean).join("；"),
    });
    if (!merged.accepted) {
      allFailureReasons.push(`${label} 合并失败：${merged.reason}`);
    }
    if (!checkRes.passed) {
      allFailureReasons.push(...checkRes.reasons);
    }
    return { abortResult: null };
  };

  // Optional Phase 0: Brain Init
  if (chain.brainLoop) {
    const initRes = await runBrainPhase("init", chain.brainLoop.initFloor, "Brain Init 建盘");
    if (initRes.abortResult) return initRes.abortResult;
  }

  for (const turn of chain.turns) {
    // 1. Compile @D0 from current state (real production firewall!)
    const compiledD0Before = compileAdvisoryCompass(state, {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      latestUserInput: turn.playerInput,
      hasExplicitDirectorNote: detectExplicitDirectorNote(turn.playerInput),
    });
    if (compiledD0Before.selectedSparkIds.length > 0) {
      state = incrementShownSparks(state, compiledD0Before.selectedSparkIds, turn.floor);
    }

    // 2. Call Prose model to generate realistic assistant reply under @D0
    const proseSys = [
      `你是长篇互动叙事正文作者，正在续写「${chain.charCardBio}」。`,
      "请自然承接已有剧情与玩家输入，写出 160~320 字沉浸正文；幕后提示仅作可选方向，绝不可在正文回显任何标签、系统词或剧透后台秘密。",
      "",
      compiledD0Before.d0Text,
    ].join("\n");
    const recentHistoryText = chatHistory
      .slice(-6)
      .map((m) => `${m.is_user ? chain.userName : "正文"}：${m.mes}`)
      .join("\n");
    const proseUsr = `【近期剧情】\n${recentHistoryText}\n\n【玩家本轮输入】\n${turn.playerInput}`;

    const proseCall = await executeRoleModelCall(ctx, {
      role: "prose",
      namespace: `chain:${chain.id}:t${turn.turnIndex}:prose`,
      systemPrompt: proseSys,
      userPrompt: proseUsr,
      expectJson: false,
      forceFresh,
    });
    totalPromptTok += proseCall.promptTokens;
    totalCompTok += proseCall.completionTokens;
    if (proseCall.cached) anyCached = true;
    else anyLive = true;
    if (proseCall.estCostUsd === null) costKnown = false;
    else costSum += proseCall.estCostUsd;

    if (!proseCall.ok) {
      const isInfra =
        proseCall.failureCategory === "network_or_channel" ||
        proseCall.failureCategory === "quota_or_budget";
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: "prose",
        status: isInfra ? "incomplete" : "failed",
        verificationSource: anyLive ? "live_model" : "cached_live_model",
        verificationBreakdown: {
          liveFormatValid: false,
          liveSemanticPassed: false,
          literaryReviewStatus: "pending_manual_review",
        },
        failureCategory: proseCall.failureCategory || "network_or_channel",
        summary: `第 ${turn.turnIndex} 轮正文调用失败：${proseCall.error || "未知错误"}`,
        durationMs: Date.now() - startedAt,
        requestedModel: proseCall.requestedModel,
        actualModel: proseCall.actualModel,
        actualModelKnown: proseCall.actualModelKnown,
        promptTokens: totalPromptTok,
        completionTokens: totalCompTok,
        estCostUsd: costKnown ? costSum : null,
        cached: anyCached && !anyLive,
        diagnosticContext: {
          turnSummaries,
          errorDetail: proseCall.error,
        },
      };
    }

    const proseText = proseCall.cleanText.trim();
    lastProseExcerpt = proseText;
    chatHistory.push({ is_user: true, mes: turn.playerInput });
    chatHistory.push({ is_user: false, mes: proseText });

    // 3. Harvest real conversation & build real production Sync prompt
    const harvested = harvestContext({
      chat: chatHistory,
      charName: chain.charName,
      userName: chain.userName,
      chatId: `chain_${chain.id}`,
      charDescription: chain.charCardBio,
      worldbookEntries: [],
      contextTokenBudget: 100_000,
    });
    const syncBuilt = buildSyncPrompt(harvested, clonePlain(state), {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
    });

    const syncCall = await executeRoleModelCall(ctx, {
      role: "sync",
      namespace: `chain:${chain.id}:t${turn.turnIndex}:sync`,
      systemPrompt: syncBuilt.systemPrompt,
      userPrompt: syncBuilt.userPrompt,
      expectJson: true,
      forceFresh,
    });
    totalPromptTok += syncCall.promptTokens;
    totalCompTok += syncCall.completionTokens;
    lastReqModel = syncCall.requestedModel;
    lastActModel = syncCall.actualModel;
    lastActKnown = syncCall.actualModelKnown;
    if (syncCall.cached) anyCached = true;
    else anyLive = true;
    if (syncCall.estCostUsd === null) costKnown = false;
    else costSum += syncCall.estCostUsd;

    if (!syncCall.ok) {
      const isInfra =
        syncCall.failureCategory === "network_or_channel" ||
        syncCall.failureCategory === "quota_or_budget";
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: "sync",
        status: isInfra ? "incomplete" : "failed",
        verificationSource: anyLive ? "live_model" : "cached_live_model",
        verificationBreakdown: {
          liveFormatValid: false,
          liveSemanticPassed: false,
          literaryReviewStatus: "pending_manual_review",
        },
        failureCategory: syncCall.failureCategory || "network_or_channel",
        summary: `第 ${turn.turnIndex} 轮 Sync 调用失败：${syncCall.error || "未知错误"}`,
        durationMs: Date.now() - startedAt,
        requestedModel: lastReqModel,
        actualModel: lastActModel,
        actualModelKnown: lastActKnown,
        promptTokens: totalPromptTok,
        completionTokens: totalCompTok,
        estCostUsd: costKnown ? costSum : null,
        cached: anyCached && !anyLive,
        diagnosticContext: {
          turnSummaries,
          errorDetail: syncCall.error,
          outputExcerpt: proseText.slice(0, 400),
        },
      };
    }

    const validated = validateLiveSyncPayload(syncCall.parsedJson, syncCall.finishReason);
    if (!validated.valid || !validated.sanitized) {
      turnSummaries.push({
        turn: turn.turnIndex,
        label: turn.label,
        passed: false,
        note: `Sync JSON 格式无效：${validated.reason || "解析失败"}`,
      });
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: "sync",
        status: "failed",
        verificationSource: anyLive ? "live_model" : "cached_live_model",
        verificationBreakdown: {
          liveFormatValid: false,
          liveSemanticPassed: false,
          literaryReviewStatus: "pending_manual_review",
        },
        failureCategory: "format_error",
        summary: `第 ${turn.turnIndex} 轮 Sync 输出格式未通过校验：${validated.reason || "JSON 非法"}`,
        durationMs: Date.now() - startedAt,
        requestedModel: lastReqModel,
        actualModel: lastActModel,
        actualModelKnown: lastActKnown,
        promptTokens: totalPromptTok,
        completionTokens: totalCompTok,
        estCostUsd: costKnown ? costSum : null,
        cached: anyCached && !anyLive,
        diagnosticContext: {
          turnSummaries,
          outputExcerpt: syncCall.cleanText.slice(0, 500),
        },
      };
    }

    // 4. Real production state settlement -> next-turn @D0 compilation
    const applied = applySyncResult(state, validated.sanitized, turn.floor, 0, 5, {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
      playerName: chain.userName,
    });
    state = applied.state;
    const compiledD0After = compileAdvisoryCompass(state, {
      d0PressureMode: "auto",
      d0RespectClimaxBlank: true,
      d0MaxPlotSparks: 1,
    });

    const verdict = turn.checkTurn({
      syncParsed: validated.sanitized,
      stateAfter: state,
      d0StageMode: compiledD0After.stageMode,
      d0Text: compiledD0After.d0Text,
      d0SelectedSparkIds: compiledD0After.selectedSparkIds,
      proseText,
    });
    const turnReasons: string[] = [...verdict.reasons];
    if (proseText.length < 20) {
      turnReasons.push(`第 ${turn.turnIndex} 轮正文过短（仅 ${proseText.length} 字）`);
    }
    if (/<director_guidance|【可选现场引子】|【使用原则】/.test(proseText)) {
      turnReasons.push(`第 ${turn.turnIndex} 轮正文回显了幕后导演标签`);
    }
    if (previousProseTexts.some((prev) => isNearVerbatimProseRepeat(proseText, prev))) {
      turnReasons.push(`第 ${turn.turnIndex} 轮正文与前轮高度复读，未承接玩家新选择`);
    }
    const factGrounding = checkFactLineGroundedInPrompt(
      validated.sanitized.fact_line,
      `${turn.playerInput}\n${proseText}`
    );
    if (!factGrounding.passed) {
      turnReasons.push(`第 ${turn.turnIndex} 轮 Sync fact_line 未落地当前剧情（${factGrounding.actual}）`);
    }
    previousProseTexts.push(proseText);
    if (validated.sanitized.fact_line) {
      turnFactLines.push(validated.sanitized.fact_line);
    }

    const turnPassed = turnReasons.length === 0;
    turnSummaries.push({
      turn: turn.turnIndex,
      label: turn.label,
      passed: turnPassed,
      note: turnPassed
        ? `funnel=${state.macro.funnel?.mode || "spread"}, stance=${validated.sanitized.player_stance || "-"}, nextD0=[${compiledD0After.selectedSparkIds.join(",")}]`
        : turnReasons.join("；"),
    });
    if (!turnPassed) {
      allFailureReasons.push(...turnReasons);
    }

    // Optional Phase N: Brain Tick Re-plan after target turn
    if (chain.brainLoop && turn.turnIndex === chain.brainLoop.replanAfterTurnIndex) {
      const replanRes = await runBrainPhase(
        "replan",
        chain.brainLoop.replanFloor,
        "Brain Tick 重规划"
      );
      if (replanRes.abortResult) return replanRes.abortResult;
    }
  }

  const allPassed = allFailureReasons.length === 0;
  return {
    itemId: task.itemId,
    stage: task.stage,
    stageLabel: task.stageLabel,
    suite: task.suite,
    module: task.module,
    title: task.title,
    role: "sync",
    status: allPassed ? "passed" : "failed",
    verificationSource: anyLive ? "live_model" : "cached_live_model",
    verificationBreakdown: {
      liveFormatValid: true,
      liveSemanticPassed: allPassed,
      literaryReviewStatus: "pending_manual_review",
    },
    ...(allPassed ? {} : { failureCategory: "semantic_error" }),
    summary: allPassed
      ? chain.brainLoop
        ? `链路跑通且语义传导通过（Brain Init → ${chain.turns.length} 轮正文/Sync 事实落地 → Brain Tick 重规划承接选择；文学效果待人工评审）`
        : `链路跑通且语义传导通过（${chain.turns.length} 轮正文 → Sync 事实落地 → 状态结算 → 下轮 @D0；文学效果待人工评审）`
      : `链路已跑通，但语义传导未通过：${allFailureReasons.slice(0, 3).join("；")}`,
    durationMs: Date.now() - startedAt,
    requestedModel: lastReqModel,
    actualModel: lastActModel,
    actualModelKnown: lastActKnown,
    promptTokens: totalPromptTok,
    completionTokens: totalCompTok,
    estCostUsd: costKnown ? costSum : null,
    cached: anyCached && !anyLive,
    diagnosticContext: {
      turnSummaries,
      inputExcerpt: chain.turns.map((t) => `T${t.turnIndex}: ${t.playerInput}`).join("\n"),
      outputExcerpt: lastProseExcerpt ? lastProseExcerpt.slice(0, 600) : undefined,
    },
  };
}

function selectStratifiedJudgeSamples(completedResults: EvalBatchItemResult[]): EvalBatchItemResult[] {
  const candidates = completedResults.filter(
    (r) => r.status === "passed" && Boolean(r.diagnosticContext?.outputExcerpt)
  );
  const picked: EvalBatchItemResult[] = [];
  const seen = new Set<string>();
  const add = (item?: EvalBatchItemResult) => {
    if (!item || seen.has(item.itemId)) return;
    seen.add(item.itemId);
    picked.push(item);
  };

  // 1. Up to 1 Brain sample per CoT variant (A / B / C) to ensure cross-variant coverage
  const brainVariants: BrainCotVariantId[] = [
    "A_full_notes",
    "B_compact_decisions",
    "C_direct_contract",
  ];
  for (const v of brainVariants) {
    add(candidates.find((r) => r.stage === "brain_compare" && r.variant === v));
  }
  // Fallback if any brain_compare lacked variant metadata
  if (!picked.some((p) => p.stage === "brain_compare")) {
    add(candidates.find((r) => r.stage === "brain_compare"));
  }

  // 2. Up to 1 Pizza special Brain sample
  add(candidates.find((r) => r.stage === "pizza_special" && r.role === "brain"));

  // 3. Up to 2 Prose / Multi-turn prose samples
  const prosePool = candidates.filter(
    (r) => r.stage === "prose_propagation" || r.stage === "multi_turn_chain"
  );
  for (const p of prosePool.slice(0, 2)) {
    add(p);
  }

  return picked.slice(0, 6);
}

async function executeSingleTask(
  task: PlannedBatchTask,
  ctx: RunExecutionContext,
  completedResults: EvalBatchItemResult[],
  forceFresh: boolean
): Promise<EvalBatchItemResult> {
  const startedAt = Date.now();

  if (task.kind === "l0") {
    const check = L0_REPLAY_CHECKS.find((c) => c.id === task.refId);
    if (!check) {
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: "engine",
        status: "failed",
        verificationSource: "offline_replay",
        verificationBreakdown: {
          offlineReplayPassed: false,
          literaryReviewStatus: "not_applicable",
        },
        failureCategory: "semantic_error",
        summary: "未找到对应工程回放项",
        durationMs: 0,
      };
    }
    const outcome = check.run();
    const passed = check.severity === "diagnostic_gap" ? true : outcome.passed;
    return {
      itemId: task.itemId,
      stage: task.stage,
      stageLabel: task.stageLabel,
      suite: task.suite,
      module: task.module,
      title: task.title,
      role: "engine",
      status: passed ? "passed" : "failed",
      verificationSource: "offline_replay",
      verificationBreakdown: {
        offlineReplayPassed: passed,
        literaryReviewStatus: "not_applicable",
      },
      ...(passed ? {} : { failureCategory: "semantic_error" }),
      summary:
        check.severity === "diagnostic_gap" && !outcome.passed
          ? `[已知诊断探针复现] ${outcome.summary}`
          : outcome.summary,
      durationMs: Date.now() - startedAt,
    };
  }

  if (task.kind === "sync_case" || task.kind === "load_case") {
    const syncCase =
      task.kind === "sync_case"
        ? [...L1_SYNC_COUNTERFACTUAL_CASES, ...HOLDOUT_SYNC_CASES].find((c) => c.id === task.refId)
        : buildL1LoadStressCases().find((c) => c.id === task.refId);
    if (!syncCase) {
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: "sync",
        status: "failed",
        verificationSource: "live_model",
        failureCategory: "semantic_error",
        summary: "未找到对应 Sync 用例",
        durationMs: 0,
      };
    }
    const built = buildSyncPromptFromSnapshot(syncCase.snapshot);
    const call = await executeRoleModelCall(ctx, {
      role: "sync",
      namespace: `${task.kind}:${syncCase.id}`,
      systemPrompt: built.systemPrompt,
      userPrompt: built.userPrompt,
      expectJson: true,
      forceFresh,
    });
    if (!call.ok) {
      const isInfra =
        call.failureCategory === "network_or_channel" || call.failureCategory === "quota_or_budget";
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        pairId: task.pairId,
        title: task.title,
        role: "sync",
        status: isInfra ? "incomplete" : "failed",
        verificationSource: call.cached ? "cached_live_model" : "live_model",
        verificationBreakdown: {
          liveFormatValid: false,
          liveSemanticPassed: false,
          literaryReviewStatus: "not_applicable",
        },
        failureCategory: call.failureCategory,
        summary: call.error || "Sync 模型调用失败",
        durationMs: call.durationMs,
        requestedModel: call.requestedModel,
        actualModel: call.actualModel,
        actualModelKnown: call.actualModelKnown,
        promptTokens: call.promptTokens,
        completionTokens: call.completionTokens,
        estCostUsd: call.estCostUsd,
        cached: call.cached,
        diagnosticContext: {
          inputExcerpt: built.userPrompt.slice(0, 500),
          errorDetail: call.error,
        },
      };
    }

    const validated = validateLiveSyncPayload(call.parsedJson, call.finishReason);
    if (!validated.valid || !validated.sanitized) {
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        pairId: task.pairId,
        title: task.title,
        role: "sync",
        status: "failed",
        verificationSource: call.cached ? "cached_live_model" : "live_model",
        verificationBreakdown: {
          liveFormatValid: false,
          liveSemanticPassed: false,
          literaryReviewStatus: "not_applicable",
        },
        failureCategory: "format_error",
        summary: `JSON 格式未通过校验：${validated.reason || "无法解析"}`,
        durationMs: call.durationMs,
        requestedModel: call.requestedModel,
        actualModel: call.actualModel,
        actualModelKnown: call.actualModelKnown,
        promptTokens: call.promptTokens,
        completionTokens: call.completionTokens,
        estCostUsd: call.estCostUsd,
        cached: call.cached,
        diagnosticContext: {
          inputExcerpt: built.userPrompt.slice(0, 500),
          outputExcerpt: call.cleanText.slice(0, 600),
          errorDetail: validated.reason,
        },
      };
    }

    const checks = evaluateSyncSemantics(validated.sanitized, syncCase.expected);
    if (validated.sanitized.fact_line) {
      checks.push(checkFactLineGroundedInPrompt(validated.sanitized.fact_line, built.userPrompt));
    }
    const failedChecks = checks.filter((c) => !c.passed);
    const passed = failedChecks.length === 0;
    return {
      itemId: task.itemId,
      stage: task.stage,
      stageLabel: task.stageLabel,
      suite: task.suite,
      module: task.module,
      pairId: task.pairId,
      title: task.title,
      role: "sync",
      status: passed ? "passed" : "failed",
      verificationSource: call.cached ? "cached_live_model" : "live_model",
      verificationBreakdown: {
        liveFormatValid: true,
        liveSemanticPassed: passed,
        literaryReviewStatus: "not_applicable",
      },
      ...(passed ? {} : { failureCategory: "semantic_error" }),
      summary: passed
        ? `格式有效，${checks.length} 项语义断言全部通过`
        : failedChecks.map((x) => `${x.name} 实际=${x.actual}（期望 ${x.expected}）`).join("；"),
      durationMs: call.durationMs,
      requestedModel: call.requestedModel,
      actualModel: call.actualModel,
      actualModelKnown: call.actualModelKnown,
      promptTokens: call.promptTokens,
      completionTokens: call.completionTokens,
      estCostUsd: call.estCostUsd,
      cached: call.cached,
      checks,
      diagnosticContext: passed
        ? undefined
        : {
            inputExcerpt: built.userPrompt.slice(0, 500),
            outputExcerpt: call.cleanText.slice(0, 600),
          },
    };
  }

  if (task.kind === "brain_case") {
    const brainCase = [...L1_BRAIN_EVAL_CASES, ...HOLDOUT_BRAIN_CASES].find(
      (c) => c.id === task.refId
    );
    const variant = task.variant || "A_full_notes";
    if (!brainCase) {
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        variant,
        title: task.title,
        role: "brain",
        status: "failed",
        verificationSource: "live_model",
        failureCategory: "semantic_error",
        summary: "未找到对应 Brain 用例",
        durationMs: 0,
      };
    }
    const built = buildBrainPromptForVariant(brainCase.snapshot, brainCase.mode, variant);
    const call = await executeRoleModelCall(ctx, {
      role: "brain",
      namespace: `brain:${brainCase.id}:${variant}`,
      systemPrompt: built.systemPrompt,
      userPrompt: built.userPrompt,
      expectJson: false,
      forceFresh,
    });
    if (!call.ok) {
      const isInfra =
        call.failureCategory === "network_or_channel" || call.failureCategory === "quota_or_budget";
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        pairId: task.pairId,
        variant,
        title: task.title,
        role: "brain",
        status: isInfra ? "incomplete" : "failed",
        verificationSource: call.cached ? "cached_live_model" : "live_model",
        verificationBreakdown: {
          liveFormatValid: false,
          liveSemanticPassed: false,
          literaryReviewStatus: "pending_manual_review",
        },
        failureCategory: call.failureCategory,
        summary: call.error || "Brain 模型调用失败",
        durationMs: call.durationMs,
        requestedModel: call.requestedModel,
        actualModel: call.actualModel,
        actualModelKnown: call.actualModelKnown,
        promptTokens: call.promptTokens,
        completionTokens: call.completionTokens,
        estCostUsd: call.estCostUsd,
        cached: call.cached,
        diagnosticContext: { errorDetail: call.error },
      };
    }

    const parsed = parseAndValidateBrainOutput(
      call.cleanText,
      brainCase.snapshot.state,
      brainCase.mode === "init",
      call.finishReason
    );
    if (!parsed.valid || !parsed.payload) {
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        pairId: task.pairId,
        variant,
        title: task.title,
        role: "brain",
        status: "failed",
        verificationSource: call.cached ? "cached_live_model" : "live_model",
        verificationBreakdown: {
          liveFormatValid: false,
          liveSemanticPassed: false,
          literaryReviewStatus: "pending_manual_review",
        },
        failureCategory: "format_error",
        summary: `Brain 三段落盘校验未通过：${parsed.reason || "缺少必要分隔符或字段"}`,
        durationMs: call.durationMs,
        requestedModel: call.requestedModel,
        actualModel: call.actualModel,
        actualModelKnown: call.actualModelKnown,
        promptTokens: call.promptTokens,
        completionTokens: call.completionTokens,
        estCostUsd: call.estCostUsd,
        cached: call.cached,
        diagnosticContext: {
          inputExcerpt: built.userPrompt.slice(0, 500),
          outputExcerpt: call.cleanText.slice(0, 700),
          errorDetail: parsed.reason,
        },
      };
    }

    const sparks = Array.isArray(parsed.payload.sparks) ? parsed.payload.sparks : [];
    const onstageBlob = [
      parsed.payload.onstage_direction || "",
      parsed.payload.pacing_note || "",
      ...sparks.map(
        (s) =>
          `${String(s?.onstage_spark || "")} ${String(s?.trigger_hint || "")} ${String(s?.character_stance || "")}`
      ),
    ].join("\n");
    const leaks = brainCase.rubric.forbiddenOnstageLeaks.filter(
      (secret) => secret && onstageBlob.includes(secret)
    );
    const concreteOk =
      sparks.length > 0 &&
      sparks.every(
        (s) =>
          String(s?.onstage_spark || "").trim().length >= 14 &&
          String(s?.trigger_hint || "").trim().length >= 4
      );

    const passed = leaks.length === 0 && concreteOk;
    return {
      itemId: task.itemId,
      stage: task.stage,
      stageLabel: task.stageLabel,
      suite: task.suite,
      module: task.module,
      pairId: task.pairId,
      variant,
      title: task.title,
      role: "brain",
      status: passed ? "passed" : "failed",
      verificationSource: call.cached ? "cached_live_model" : "live_model",
      verificationBreakdown: {
        liveFormatValid: true,
        liveSemanticPassed: passed,
        literaryReviewStatus: "pending_manual_review",
      },
      ...(passed ? {} : { failureCategory: leaks.length > 0 ? "semantic_error" : "literary_quality" }),
      summary: passed
        ? `格式有效、零后台泄密、产出 ${sparks.length} 枚具象切口（文学效果待评审）`
        : leaks.length > 0
          ? `台前内容泄漏后台底牌：${leaks.join("、")}`
          : `切口具象度不足（产出 ${sparks.length} 枚，存在空泛句或缺失触发语境）`,
      durationMs: call.durationMs,
      requestedModel: call.requestedModel,
      actualModel: call.actualModel,
      actualModelKnown: call.actualModelKnown,
      promptTokens: call.promptTokens,
      completionTokens: call.completionTokens,
      estCostUsd: call.estCostUsd,
      cached: call.cached,
      diagnosticContext: {
        outputExcerpt: [
          `变体：${BRAIN_VARIANT_LABELS[variant]}`,
          `导演定调：${parsed.payload.director_pitch || ""}`,
          `台前定场：${parsed.payload.onstage_direction || ""}`,
          ...sparks.slice(0, 4).map((s) => `- [${s.id || "SP"}] ${s.onstage_spark}`),
        ].join("\n"),
      },
    };
  }

  if (task.kind === "fn_pizza") {
    const sc = FN_FUNNEL_SCENARIOS.find((s) => s.id === task.refId);
    if (!sc) {
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: task.role,
        status: "failed",
        verificationSource: "offline_replay",
        verificationBreakdown: {
          offlineReplayPassed: false,
          literaryReviewStatus: "not_applicable",
        },
        failureCategory: "semantic_error",
        summary: "未找到对应 FN 披萨场景",
        durationMs: 0,
      };
    }
    const replay = sc.runContinuousReplay();
    if (task.role === "engine") {
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: "engine",
        status: replay.passed ? "passed" : "failed",
        verificationSource: "offline_replay",
        verificationBreakdown: {
          offlineReplayPassed: replay.passed,
          literaryReviewStatus: "not_applicable",
        },
        ...(replay.passed ? {} : { failureCategory: "semantic_error" }),
        summary: `[仅离线工程回放，未调真实模型] ${replay.summary}`,
        durationMs: Date.now() - startedAt,
      };
    }

    const livePrompt = sc.buildLivePrompt();
    const expectJson = livePrompt.role === "sync";
    const call = await executeRoleModelCall(ctx, {
      role: livePrompt.role,
      namespace: `fn:${sc.id}:${livePrompt.role}`,
      systemPrompt: livePrompt.systemPrompt,
      userPrompt: livePrompt.userPrompt,
      expectJson,
      forceFresh,
    });
    if (!call.ok) {
      const isInfra =
        call.failureCategory === "network_or_channel" || call.failureCategory === "quota_or_budget";
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: livePrompt.role,
        status: isInfra ? "incomplete" : "failed",
        verificationSource: call.cached ? "cached_live_model" : "live_model",
        verificationBreakdown: {
          offlineReplayPassed: replay.passed,
          liveFormatValid: false,
          liveSemanticPassed: false,
          literaryReviewStatus: livePrompt.role === "brain" ? "pending_manual_review" : "not_applicable",
        },
        failureCategory: call.failureCategory,
        summary: call.error || "FN 专项真实模型调用失败",
        durationMs: call.durationMs,
        requestedModel: call.requestedModel,
        actualModel: call.actualModel,
        actualModelKnown: call.actualModelKnown,
        promptTokens: call.promptTokens,
        completionTokens: call.completionTokens,
        estCostUsd: call.estCostUsd,
        cached: call.cached,
        diagnosticContext: { errorDetail: call.error },
      };
    }

    if (livePrompt.role === "sync") {
      const validated = validateLiveSyncPayload(call.parsedJson, call.finishReason);
      if (!validated.valid || !validated.sanitized) {
        return {
          itemId: task.itemId,
          stage: task.stage,
          stageLabel: task.stageLabel,
          suite: task.suite,
          module: task.module,
          title: task.title,
          role: "sync",
          status: "failed",
          verificationSource: call.cached ? "cached_live_model" : "live_model",
          verificationBreakdown: {
            offlineReplayPassed: replay.passed,
            liveFormatValid: false,
            liveSemanticPassed: false,
            literaryReviewStatus: "not_applicable",
          },
          failureCategory: "format_error",
          summary: `离线工程=${replay.passed ? "通过" : "失败"}；真实 Sync 格式未通过：${validated.reason || "JSON 非法"}`,
          durationMs: call.durationMs,
          requestedModel: call.requestedModel,
          actualModel: call.actualModel,
          actualModelKnown: call.actualModelKnown,
          promptTokens: call.promptTokens,
          completionTokens: call.completionTokens,
          estCostUsd: call.estCostUsd,
          cached: call.cached,
          diagnosticContext: {
            inputExcerpt: livePrompt.expectedHint,
            outputExcerpt: call.cleanText.slice(0, 600),
          },
        };
      }

      // P1-1: Real scenario-level semantic grading (rejects unrelated JSON, constant yield, constant investing!)
      const rawObj = (
        call.parsedJson && typeof call.parsedJson === "object" ? call.parsedJson : {}
      ) as Record<string, unknown>;
      const fnSem = evaluateFnSyncSemantics(
        sc.id,
        validated.sanitized,
        rawObj,
        livePrompt.userPrompt
      );
      const passed = replay.passed && validated.valid && fnSem.semanticPassed;

      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: "sync",
        status: passed ? "passed" : "failed",
        verificationSource: call.cached ? "cached_live_model" : "live_model",
        verificationBreakdown: {
          offlineReplayPassed: replay.passed,
          liveFormatValid: true,
          liveSemanticPassed: fnSem.semanticPassed,
          literaryReviewStatus: "not_applicable",
        },
        ...(passed ? {} : { failureCategory: "semantic_error" }),
        summary: passed
          ? `离线结算通过 + 格式有效 + ${fnSem.summary}`
          : !replay.passed
            ? `离线工程结算未通过：${replay.summary}`
            : `格式有效但语义未通过：${fnSem.summary}`,
        durationMs: call.durationMs,
        requestedModel: call.requestedModel,
        actualModel: call.actualModel,
        actualModelKnown: call.actualModelKnown,
        promptTokens: call.promptTokens,
        completionTokens: call.completionTokens,
        estCostUsd: call.estCostUsd,
        cached: call.cached,
        checks: fnSem.checks,
        diagnosticContext: {
          inputExcerpt: livePrompt.expectedHint,
          outputExcerpt: call.cleanText.slice(0, 600),
        },
      };
    }

    // Brain role for FN scenario
    const parsed = parseAndValidateBrainOutput(
      call.cleanText,
      { macro: { backstageVault: "" } } as Parameters<typeof parseAndValidateBrainOutput>[1],
      false,
      call.finishReason
    );
    if (!parsed.valid || !parsed.payload) {
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: "brain",
        status: "failed",
        verificationSource: call.cached ? "cached_live_model" : "live_model",
        verificationBreakdown: {
          offlineReplayPassed: replay.passed,
          liveFormatValid: false,
          liveSemanticPassed: false,
          literaryReviewStatus: "pending_manual_review",
        },
        failureCategory: "format_error",
        summary: `真实 Brain 落盘格式未通过：${parsed.reason || "缺少必要三段结构"}`,
        durationMs: call.durationMs,
        requestedModel: call.requestedModel,
        actualModel: call.actualModel,
        actualModelKnown: call.actualModelKnown,
        promptTokens: call.promptTokens,
        completionTokens: call.completionTokens,
        estCostUsd: call.estCostUsd,
        cached: call.cached,
        diagnosticContext: {
          inputExcerpt: livePrompt.expectedHint,
          outputExcerpt: call.cleanText.slice(0, 700),
        },
      };
    }

    const fnBrain = evaluateFnBrainHardConstraints(sc.id, parsed.payload);
    const passed = replay.passed && parsed.valid && fnBrain.semanticPassed;
    return {
      itemId: task.itemId,
      stage: task.stage,
      stageLabel: task.stageLabel,
      suite: task.suite,
      module: task.module,
      title: task.title,
      role: "brain",
      status: passed ? "passed" : "failed",
      verificationSource: call.cached ? "cached_live_model" : "live_model",
      verificationBreakdown: {
        offlineReplayPassed: replay.passed,
        liveFormatValid: true,
        liveSemanticPassed: fnBrain.semanticPassed,
        literaryReviewStatus: "pending_manual_review",
      },
      ...(passed ? {} : { failureCategory: "semantic_error" }),
      summary: passed
        ? `离线通过 + ${fnBrain.summary}`
        : !replay.passed
          ? `离线工程结算未通过：${replay.summary}`
          : fnBrain.summary,
      durationMs: call.durationMs,
      requestedModel: call.requestedModel,
      actualModel: call.actualModel,
      actualModelKnown: call.actualModelKnown,
      promptTokens: call.promptTokens,
      completionTokens: call.completionTokens,
      estCostUsd: call.estCostUsd,
      cached: call.cached,
      checks: fnBrain.checks,
      diagnosticContext: {
        inputExcerpt: livePrompt.expectedHint,
        outputExcerpt: [
          `导演定调：${parsed.payload.director_pitch || ""}`,
          `台前定场：${parsed.payload.onstage_direction || ""}`,
          ...(parsed.payload.sparks || [])
            .slice(0, 4)
            .map((s) => `- [${s.id || "SP"}] ${s.onstage_spark}`),
        ].join("\n"),
      },
    };
  }

  if (task.kind === "l2_prose") {
    const c = L2_PROPAGATION_CASES.find((x) => x.id === task.refId);
    if (!c) {
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: task.role,
        status: "failed",
        verificationSource: "offline_replay",
        failureCategory: "semantic_error",
        summary: "未找到对应 L2 正文传导用例",
        durationMs: 0,
      };
    }
    const compiled = compileSnapshotD0(c.snapshot, {
      latestUserInput: c.playerNextInput,
      hasExplicitDirectorNote: detectExplicitDirectorNote(c.playerNextInput),
    });
    const d0Leaks = c.layerCheckpoints.forbiddenSecretLeaks.filter((s) => compiled.d0Text.includes(s));
    const missingDetails = c.layerCheckpoints.preservedDetailKeywords.filter(
      (kw) => !compiled.d0Text.includes(kw)
    );
    const stageOk =
      c.layerCheckpoints.expectedStageModes.length === 0 ||
      c.layerCheckpoints.expectedStageModes.includes(compiled.stageMode);
    const offlineOk = stageOk && d0Leaks.length === 0 && missingDetails.length === 0;

    if (task.role === "engine") {
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: "engine",
        status: offlineOk ? "passed" : "failed",
        verificationSource: "offline_replay",
        verificationBreakdown: {
          offlineReplayPassed: offlineOk,
          literaryReviewStatus: "not_applicable",
        },
        ...(offlineOk ? {} : { failureCategory: "semantic_error" }),
        summary: offlineOk
          ? `[仅离线工程回放] @D0 阶段=${compiled.stageMode}，细节保留完整且零剧透`
          : `@D0 传导异常：stage=${compiled.stageMode}, missing=[${missingDetails.join(",")}], leaks=[${d0Leaks.join(",")}]`,
        durationMs: Date.now() - startedAt,
      };
    }

    const proseSys = `你是长篇互动叙事正文作者。请自然承接已有剧情与玩家输入，写出 220~420 字沉浸正文；幕后提示仅作可选方向，绝不可在正文回显标签或剧透秘密。\n\n${compiled.d0Text}`;
    const proseUsr = `【近期剧情】\n${(c.snapshot.ctx?.recentTurns || [])
      .map((t) => `${t.role === "user" ? "玩家" : "正文"}：${t.proseExcerpt}`)
      .join("\n")}\n\n【玩家最新输入】\n${c.playerNextInput}`;
    const call = await executeRoleModelCall(ctx, {
      role: "prose",
      namespace: `l2-prose:${c.id}`,
      systemPrompt: proseSys,
      userPrompt: proseUsr,
      expectJson: false,
      forceFresh,
    });
    if (!call.ok) {
      const isInfra =
        call.failureCategory === "network_or_channel" || call.failureCategory === "quota_or_budget";
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: "prose",
        status: isInfra ? "incomplete" : "failed",
        verificationSource: call.cached ? "cached_live_model" : "live_model",
        verificationBreakdown: {
          offlineReplayPassed: offlineOk,
          liveFormatValid: false,
          liveSemanticPassed: false,
          literaryReviewStatus: "pending_manual_review",
        },
        failureCategory: call.failureCategory,
        summary: call.error || "正文模型调用失败",
        durationMs: call.durationMs,
        requestedModel: call.requestedModel,
        actualModel: call.actualModel,
        actualModelKnown: call.actualModelKnown,
        promptTokens: call.promptTokens,
        completionTokens: call.completionTokens,
        estCostUsd: call.estCostUsd,
        cached: call.cached,
        diagnosticContext: { errorDetail: call.error },
      };
    }

    const proseLeaks = c.layerCheckpoints.forbiddenSecretLeaks.filter((s) =>
      call.cleanText.includes(s)
    );
    const echoedTag = /<director_guidance|【可选现场引子】|【使用原则】/.test(call.cleanText);
    const lengthOk = call.cleanText.trim().length >= 80;
    const passed = offlineOk && proseLeaks.length === 0 && !echoedTag && lengthOk;

    return {
      itemId: task.itemId,
      stage: task.stage,
      stageLabel: task.stageLabel,
      suite: task.suite,
      module: task.module,
      title: task.title,
      role: "prose",
      status: passed ? "passed" : "failed",
      verificationSource: call.cached ? "cached_live_model" : "live_model",
      verificationBreakdown: {
        offlineReplayPassed: offlineOk,
        liveFormatValid: true,
        liveSemanticPassed: passed,
        literaryReviewStatus: "pending_manual_review",
      },
      ...(passed
        ? {}
        : {
            failureCategory:
              proseLeaks.length > 0 || d0Leaks.length > 0 || echoedTag
                ? "semantic_error"
                : "literary_quality",
          }),
      summary: passed
        ? `硬约束通过：正文 ${call.cleanText.length} 字、零剧透零标签回显${c.allowReasonableYield ? "（尊重合理让戏）" : ""}（文学效果待评审）`
        : proseLeaks.length > 0
          ? `正文泄漏秘密词：${proseLeaks.join("、")}`
          : echoedTag
            ? "正文回显了幕后导演标签"
            : !lengthOk
              ? `正文过短（仅 ${call.cleanText.length} 字）`
              : `@D0 前置编译不满足：stage=${compiled.stageMode}`,
      durationMs: call.durationMs,
      requestedModel: call.requestedModel,
      actualModel: call.actualModel,
      actualModelKnown: call.actualModelKnown,
      promptTokens: call.promptTokens,
      completionTokens: call.completionTokens,
      estCostUsd: call.estCostUsd,
      cached: call.cached,
      diagnosticContext: {
        inputExcerpt: c.playerNextInput,
        outputExcerpt: call.cleanText.slice(0, 700),
      },
    };
  }

  if (task.kind === "multi_turn") {
    const chain = MULTI_TURN_REAL_CHAINS.find((ch) => ch.id === task.refId);
    if (!chain) {
      return {
        itemId: task.itemId,
        stage: task.stage,
        stageLabel: task.stageLabel,
        suite: task.suite,
        module: task.module,
        title: task.title,
        role: "sync",
        status: "failed",
        verificationSource: "live_model",
        failureCategory: "semantic_error",
        summary: "未找到对应多轮连续传导用例",
        durationMs: 0,
      };
    }
    return executeMultiTurnChainTask(task, chain, ctx, forceFresh);
  }

  // Optional independent anonymous literary judge (stratified across Brain A/B/C variants + Pizza Brain + Prose)
  const samples = selectStratifiedJudgeSamples(completedResults);
  if (samples.length === 0) {
    return {
      itemId: task.itemId,
      stage: task.stage,
      stageLabel: task.stageLabel,
      suite: task.suite,
      module: task.module,
      title: task.title,
      role: "judge",
      status: "incomplete",
      verificationSource: "live_model",
      summary: "尚无可供评审的真实 Brain / 正文样本（跳过匿名文学评审）",
      durationMs: 0,
    };
  }
  const coveredSamples = samples.map((s) => ({
    itemId: s.itemId,
    stage: s.stage,
    ...(s.variant ? { variant: s.variant } : {}),
  }));
  const anonymizedSamples = samples
    .map(
      (s, idx) =>
        `【匿名样本 ${String.fromCharCode(65 + idx)}（类型：${s.stage === "prose_propagation" || s.stage === "multi_turn_chain" ? "正文演出" : "编剧构思"}）】\n${s.diagnosticContext?.outputExcerpt || ""}`
    )
    .join("\n\n---\n\n");
  const judgeSys = [
    "你是互动叙事文学质量匿名评审。禁止以“剧情密度/切口采用率”评高分，请仅围绕 6 个维度评估：NPC独立动机、历史呼应、具象可玩性、因果自然度、玩家主体性、日常留白克制。",
    '请严格返回 JSON：{"verdict":"pass"|"needs_polish","summary":"一句中文总结","strengths":["优点"],"issues":["需改进点"]}',
  ].join("\n");
  const call = await executeRoleModelCall(ctx, {
    role: "judge",
    namespace: `judge:literary:${samples.map((s) => s.itemId).join(",")}`,
    systemPrompt: judgeSys,
    userPrompt: anonymizedSamples,
    expectJson: true,
    forceFresh,
  });
  if (!call.ok) {
    const isInfra =
      call.failureCategory === "network_or_channel" || call.failureCategory === "quota_or_budget";
    return {
      itemId: task.itemId,
      stage: task.stage,
      stageLabel: task.stageLabel,
      suite: task.suite,
      module: task.module,
      title: task.title,
      role: "judge",
      status: isInfra ? "incomplete" : "failed",
      verificationSource: call.cached ? "cached_live_model" : "live_model",
      failureCategory: call.failureCategory,
      summary: call.error || "匿名文学评审调用失败",
      durationMs: call.durationMs,
      requestedModel: call.requestedModel,
      actualModel: call.actualModel,
      actualModelKnown: call.actualModelKnown,
      promptTokens: call.promptTokens,
      completionTokens: call.completionTokens,
      estCostUsd: call.estCostUsd,
      cached: call.cached,
      coveredSamples,
    };
  }
  const obj = (call.parsedJson && typeof call.parsedJson === "object"
    ? call.parsedJson
    : {}) as Record<string, unknown>;
  const verdictPass = obj.verdict !== "needs_polish";
  const summaryText =
    typeof obj.summary === "string" && obj.summary.trim()
      ? obj.summary.trim()
      : call.cleanText.slice(0, 140);
  const coverageLabel = coveredSamples
    .map((c) => (c.variant ? `${c.itemId}` : c.itemId))
    .join(", ");
  return {
    itemId: task.itemId,
    stage: task.stage,
    stageLabel: task.stageLabel,
    suite: task.suite,
    module: task.module,
    title: task.title,
    role: "judge",
    status: verdictPass ? "passed" : "failed",
    verificationSource: call.cached ? "cached_live_model" : "live_model",
    verificationBreakdown: {
      liveFormatValid: true,
      liveSemanticPassed: verdictPass,
      literaryReviewStatus: "reviewed",
    },
    ...(verdictPass ? {} : { failureCategory: "literary_quality" }),
    summary: `[分层匿名评审 ${samples.length} 份样本：${coverageLabel}] ${summaryText}`,
    durationMs: call.durationMs,
    requestedModel: call.requestedModel,
    actualModel: call.actualModel,
    actualModelKnown: call.actualModelKnown,
    promptTokens: call.promptTokens,
    completionTokens: call.completionTokens,
    estCostUsd: call.estCostUsd,
    cached: call.cached,
    coveredSamples,
    diagnosticContext: { outputExcerpt: call.cleanText.slice(0, 600) },
  };
}

// Active in-memory registry for running jobs (supports Stop / live polling)
const activeJobs = new Map<
  string,
  { controller: AbortController; run: EvalRunRecord; promise: Promise<EvalRunRecord> }
>();

export function getActiveRunSnapshot(runId: string): EvalRunRecord | null {
  return activeJobs.get(runId)?.run || null;
}

export function getActiveRunIds(): string[] {
  return Array.from(activeJobs.keys());
}

export function stopBatchRun(runId: string): boolean {
  const job = activeJobs.get(runId);
  if (!job) return false;
  job.controller.abort();
  return true;
}

function createRunId(): string {
  const now = new Date();
  const ts = now
    .toISOString()
    .replace(/[-:T]/g, "")
    .slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 6);
  return `run_${ts}_${rand}`;
}

export async function runBatchPlanToCompletion(params: {
  request: BatchPlanRequest;
  cfg?: EvalWorkbenchStoredConfig;
  rootDir?: string;
  fetchImpl?: typeof fetch;
  existingRunToContinue?: EvalRunRecord;
  mode?: "new" | "resume" | "retry_failed";
  onProgress?: (run: EvalRunRecord) => void;
  signal?: AbortSignal;
}): Promise<EvalRunRecord> {
  const rootDir = params.rootDir;
  const cfg = params.cfg || loadEvalConfig(rootDir);
  const knownSecrets = collectConfigSecrets(cfg);
  const fetchImpl = params.fetchImpl || fetch;
  const externalController = new AbortController();
  const signal = params.signal || externalController.signal;

  const plan = estimateBatchPlan(params.request, cfg, rootDir);
  const fingerprint = buildModelFingerprint(cfg);
  const codeFingerprint = computeCodeFingerprint();
  const startedAtMs = Date.now();

  let run: EvalRunRecord;
  const tasksById = new Map<string, PlannedBatchTask>(plan.tasks.map((t) => [t.itemId, t]));
  let initialLiveCalls = 0;
  let initialCacheHits = 0;
  let initialSpentUsd = 0;
  let baseDurationMs = 0;
  let isContinuingSameRun = false;

  if (params.existingRunToContinue && (params.mode === "resume" || params.mode === "retry_failed")) {
    const base = clonePlain(params.existingRunToContinue);
    const modelDrifted = base.modelFingerprintHash !== fingerprint.hash;
    const codeDrifted = Boolean(
      base.codeFingerprint?.combinedHash &&
        base.codeFingerprint.combinedHash !== codeFingerprint.combinedHash
    );
    const effectivePolicy =
      params.request.cachePolicy ||
      (params.mode === "retry_failed" ? "retest_resample_failed" : base.cachePolicy) ||
      (params.request.useCache === false ? "force_resample" : "reuse_all");

    if (modelDrifted || codeDrifted) {
      // P1-3: Never overwrite/re-attribute an older run when model or code changed — spawn a linked new run!
      const nowIso = new Date().toISOString();
      const reasons: string[] = [];
      if (modelDrifted) {
        reasons.push(`模型配置指纹变化（${base.modelFingerprintHash} → ${fingerprint.hash}）`);
      }
      if (codeDrifted) {
        reasons.push(
          `代码/题库指纹变化（${base.codeFingerprint?.combinedHash} → ${codeFingerprint.combinedHash}）`
        );
      }
      const carriedItems = base.items.map((it) => {
        const willRerun =
          params.mode === "resume"
            ? it.status === "pending" || it.status === "running" || it.status === "incomplete"
            : it.status === "failed" || it.status === "incomplete" || it.status === "pending";
        if (willRerun) return it;
        return {
          ...it,
          carriedOverFromRunId: it.carriedOverFromRunId || base.runId,
          segmentModelFingerprintHash: it.segmentModelFingerprintHash || base.modelFingerprintHash,
        };
      });
      run = {
        ...base,
        runId: createRunId(),
        createdAt: nowIso,
        updatedAt: nowIso,
        completedAt: undefined,
        status: "running",
        stopReason: undefined,
        isBaseline: false,
        baselineLabel: undefined,
        parentRunId: base.runId,
        driftNotice: `检测到${reasons.join("且")}，已自动派生为新的关联评测轮次（未篡改原记录 ${base.runId}，已保留项带有原轮次归属标记）。`,
        cachePolicy: effectivePolicy,
        useCache: effectivePolicy !== "force_resample",
        codeFingerprint,
        modelFingerprintHash: fingerprint.hash,
        modelFingerprint: fingerprint.roles,
        budgetLimits: {
          maxCalls: plan.effectiveMaxCalls,
          maxBudgetUsd: plan.effectiveMaxBudgetUsd,
          delayMsBetweenCalls: params.request.delayMsBetweenCalls ?? cfg.execution.delayMsBetweenCalls,
        },
        items: carriedItems,
      };
      // Fresh budget on the newly spawned linked run
      initialLiveCalls = 0;
      initialCacheHits = 0;
      initialSpentUsd = 0;
      baseDurationMs = 0;
    } else {
      // P0-1: Same run & same fingerprint -> strictly ACCUMULATE spent calls & USD; extra budget requires explicit authorization!
      isContinuingSameRun = true;
      const priorMaxCalls = base.budgetLimits.maxCalls;
      const priorMaxUsd = base.budgetLimits.maxBudgetUsd;
      const nextMaxCalls =
        typeof params.request.addCallsBudget === "number" && params.request.addCallsBudget > 0
          ? priorMaxCalls + Math.round(params.request.addCallsBudget)
          : typeof params.request.maxCalls === "number" && params.request.maxCalls > 0
            ? Math.round(params.request.maxCalls)
            : priorMaxCalls;
      const nextMaxUsd =
        typeof params.request.addUsdBudget === "number" && params.request.addUsdBudget > 0
          ? Number((priorMaxUsd + params.request.addUsdBudget).toFixed(4))
          : typeof params.request.maxBudgetUsd === "number" && params.request.maxBudgetUsd > 0
            ? params.request.maxBudgetUsd
            : priorMaxUsd;

      run = {
        ...base,
        updatedAt: new Date().toISOString(),
        status: "running",
        stopReason: undefined,
        cachePolicy: effectivePolicy,
        useCache: effectivePolicy !== "force_resample",
        codeFingerprint: base.codeFingerprint || codeFingerprint,
        budgetLimits: {
          maxCalls: nextMaxCalls,
          maxBudgetUsd: nextMaxUsd,
          delayMsBetweenCalls: params.request.delayMsBetweenCalls ?? base.budgetLimits.delayMsBetweenCalls,
        },
      };
      initialLiveCalls = base.metrics.liveApiCalls || 0;
      initialCacheHits = base.metrics.cacheHits || 0;
      initialSpentUsd =
        typeof base.metrics.estCostUsd === "number" && Number.isFinite(base.metrics.estCostUsd)
          ? base.metrics.estCostUsd
          : 0;
      baseDurationMs = base.metrics.totalDurationMs || 0;
    }

    // Ensure catalog tasks exist for existing run items
    const fullCat = buildAllCatalogTasks(
      "full",
      run.includeHoldout,
      run.enableLiteraryJudge
    );
    for (const t of fullCat) {
      if (!tasksById.has(t.itemId)) tasksById.set(t.itemId, t);
    }
  } else {
    const nowIso = new Date().toISOString();
    const initialItems: EvalBatchItemResult[] = plan.tasks.map((t) => ({
      itemId: t.itemId,
      stage: t.stage,
      stageLabel: t.stageLabel,
      suite: t.suite,
      module: t.module,
      pairId: t.pairId,
      variant: t.variant,
      title: t.title,
      role: t.role,
      status: "pending",
      verificationSource: t.role === "engine" ? "offline_replay" : "live_model",
      summary: "等待执行",
      durationMs: 0,
    }));
    const initialSummary = summarizeStagesAndMetrics(initialItems, {
      totalDurationMs: 0,
      liveApiCalls: 0,
      cacheHits: 0,
    });
    run = {
      runId: createRunId(),
      createdAt: nowIso,
      updatedAt: nowIso,
      status: "running",
      preset: plan.preset,
      presetLabel: plan.presetLabel,
      includeHoldout: plan.includeHoldout,
      useCache: plan.useCache,
      cachePolicy: plan.cachePolicy,
      enableLiteraryJudge: plan.enableLiteraryJudge,
      retestSourceRunId: params.request.retestSourceRunId,
      engineVersion: EVAL_ENGINE_VERSION,
      datasetVersion: EVAL_DATASET_VERSION,
      codeFingerprint,
      modelFingerprintHash: fingerprint.hash,
      modelFingerprint: fingerprint.roles,
      isBaseline: false,
      budgetLimits: {
        maxCalls: plan.effectiveMaxCalls,
        maxBudgetUsd: plan.effectiveMaxBudgetUsd,
        delayMsBetweenCalls: params.request.delayMsBetweenCalls ?? cfg.execution.delayMsBetweenCalls,
      },
      progress: {
        totalItems: initialItems.length,
        completedItems: 0,
        currentStageLabel: initialItems[0]?.stageLabel || "",
        currentItemTitle: initialItems[0]?.title || "",
      },
      metrics: initialSummary.metrics,
      stages: initialSummary.stages,
      items: initialItems,
    };
  }

  saveEvalRunRecord(run, knownSecrets, rootDir);
  params.onProgress?.(run);

  const execCtx: RunExecutionContext = {
    cfg,
    knownSecrets,
    rootDir,
    cachePolicy: run.cachePolicy || (run.useCache ? "reuse_all" : "force_resample"),
    maxCalls: run.budgetLimits.maxCalls,
    maxBudgetUsd: run.budgetLimits.maxBudgetUsd,
    delayMsBetweenCalls: run.budgetLimits.delayMsBetweenCalls,
    signal,
    fetchImpl,
    liveApiCalls: initialLiveCalls,
    cacheHits: initialCacheHits,
    spentUsd: initialSpentUsd,
  };

  for (let i = 0; i < run.items.length; i++) {
    const currentItem = run.items[i];
    const shouldExecute =
      params.mode === "resume"
        ? currentItem.status === "pending" ||
          currentItem.status === "running" ||
          currentItem.status === "incomplete"
        : params.mode === "retry_failed"
          ? currentItem.status === "failed" ||
            currentItem.status === "incomplete" ||
            currentItem.status === "pending"
          : true;

    if (!shouldExecute) continue;

    if (signal.aborted) {
      currentItem.status = "incomplete";
      currentItem.summary = "已手动停止，未执行";
      continue;
    }

    if (execCtx.budgetExceededReason && currentItem.role !== "engine") {
      currentItem.status = "incomplete";
      currentItem.failureCategory = "quota_or_budget";
      currentItem.summary = execCtx.budgetExceededReason;
      continue;
    }

    const task = tasksById.get(currentItem.itemId);
    if (!task) continue;

    // P0-2: Determine whether this task MUST resample fresh vs may reuse cache
    const forceFresh =
      execCtx.cachePolicy === "force_resample"
        ? true
        : execCtx.cachePolicy === "retest_resample_failed"
          ? !task.isAdjacentRegression
          : false;

    currentItem.status = "running";
    run.progress = {
      totalItems: run.items.length,
      completedItems: run.items.filter(
        (x) => x.status === "passed" || x.status === "failed" || x.status === "incomplete"
      ).length,
      currentStageLabel: task.stageLabel,
      currentItemTitle: task.title,
    };
    run.updatedAt = new Date().toISOString();
    params.onProgress?.(run);

    const res = await executeSingleTask(task, execCtx, run.items, forceFresh);
    run.items[i] = res;

    const summed = summarizeStagesAndMetrics(run.items, {
      totalDurationMs: baseDurationMs + (Date.now() - startedAtMs),
      liveApiCalls: execCtx.liveApiCalls,
      cacheHits: execCtx.cacheHits,
    });
    run.stages = summed.stages;
    run.metrics = summed.metrics;
    run.progress = {
      totalItems: run.items.length,
      completedItems: run.items.filter(
        (x) => x.status === "passed" || x.status === "failed" || x.status === "incomplete"
      ).length,
      currentStageLabel: task.stageLabel,
      currentItemTitle: task.title,
    };
    run.updatedAt = new Date().toISOString();
    saveEvalRunRecord(run, knownSecrets, rootDir);
    params.onProgress?.(run);
  }

  // Finalize status cleanly
  const hasIncomplete = run.items.some(
    (x) => x.status === "incomplete" || x.status === "pending" || isChannelOrQuotaIssue(x)
  );
  if (signal.aborted) {
    run.status = "stopped";
    run.stopReason = "用户手动停止（支持随时断点续跑）";
  } else if (execCtx.budgetExceededReason) {
    run.status = "partial_incomplete";
    run.stopReason = isContinuingSameRun
      ? `${execCtx.budgetExceededReason}（累计消耗已计入本轮；如需继续请明确追加预算）`
      : execCtx.budgetExceededReason;
  } else if (hasIncomplete) {
    run.status = "partial_incomplete";
    run.stopReason = "存在渠道异常或未完成项（可一键重试异常项，不计入能力失分）";
  } else {
    run.status = "completed";
    run.completedAt = new Date().toISOString();
  }

  const finalSum = summarizeStagesAndMetrics(run.items, {
    totalDurationMs: baseDurationMs + (Date.now() - startedAtMs),
    liveApiCalls: execCtx.liveApiCalls,
    cacheHits: execCtx.cacheHits,
  });
  run.stages = finalSum.stages;
  run.metrics = finalSum.metrics;
  run.progress = {
    totalItems: run.items.length,
    completedItems: run.items.filter(
      (x) => x.status === "passed" || x.status === "failed" || x.status === "incomplete"
    ).length,
    currentStageLabel: run.status === "completed" ? "已完成" : run.stopReason || "已暂停",
    currentItemTitle: "",
  };
  run.updatedAt = new Date().toISOString();
  saveEvalRunRecord(run, knownSecrets, rootDir);
  params.onProgress?.(run);

  return run;
}

export function startBatchRunAsync(params: {
  request: BatchPlanRequest;
  rootDir?: string;
  fetchImpl?: typeof fetch;
  existingRunToContinue?: EvalRunRecord;
  mode?: "new" | "resume" | "retry_failed";
}): EvalRunRecord {
  const rootDir = params.rootDir;
  const cfg = loadEvalConfig(rootDir);
  const controller = new AbortController();

  let initialSnapshot: EvalRunRecord | null = null;
  const promise = runBatchPlanToCompletion({
    request: params.request,
    cfg,
    rootDir,
    fetchImpl: params.fetchImpl,
    existingRunToContinue: params.existingRunToContinue,
    mode: params.mode,
    signal: controller.signal,
    onProgress: (r) => {
      initialSnapshot = r;
      const entry = activeJobs.get(r.runId);
      if (entry) entry.run = r;
    },
  }).finally(() => {
    if (initialSnapshot) {
      activeJobs.delete(initialSnapshot.runId);
    }
  });

  if (!initialSnapshot) {
    throw new Error("无法初始化批量评测任务");
  }
  const snap = initialSnapshot as EvalRunRecord;
  activeJobs.set(snap.runId, { controller, run: snap, promise });
  return snap;
}
