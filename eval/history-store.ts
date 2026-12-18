import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  getEvalLocalDir,
  redactSecrets,
  type EvalRoleKey,
  type RoleModelFingerprint,
} from "./config-store.ts";

export type EvalDatasetSuite = "regression" | "tuning" | "holdout";

export type EvalBatchStageId =
  | "engineering"
  | "sync_semantics"
  | "sync_load"
  | "brain_compare"
  | "pizza_special"
  | "prose_propagation"
  | "multi_turn_chain"
  | "literary_judge";

export type EvalFailureCategory =
  | "network_or_channel"
  | "quota_or_budget"
  | "format_error"
  | "semantic_error"
  | "literary_quality";

export type EvalItemStatus = "pending" | "running" | "passed" | "failed" | "incomplete";

export type EvalVerificationSource = "offline_replay" | "live_model" | "cached_live_model";

export interface EvalBatchItemResult {
  itemId: string;
  stage: EvalBatchStageId;
  stageLabel: string;
  suite: EvalDatasetSuite;
  module: string;
  pairId?: string;
  title: string;
  role: EvalRoleKey | "engine";
  status: EvalItemStatus;
  verificationSource: EvalVerificationSource;
  failureCategory?: EvalFailureCategory;
  summary: string;
  durationMs: number;
  requestedModel?: string;
  actualModel?: string;
  actualModelKnown?: boolean;
  promptTokens?: number;
  completionTokens?: number;
  estCostUsd?: number | null;
  cached?: boolean;
  checks?: Array<{ name: string; passed: boolean; expected: string; actual: string }>;
  /** Redacted diagnostic context strictly for developer iteration reports. */
  diagnosticContext?: {
    inputExcerpt?: string;
    outputExcerpt?: string;
    errorDetail?: string;
    turnSummaries?: Array<{
      turn: number;
      label: string;
      passed: boolean;
      note: string;
    }>;
  };
}

export interface EvalStageSummary {
  stage: EvalBatchStageId;
  label: string;
  verificationSource: "offline_replay" | "live_model" | "mixed";
  total: number;
  passed: number;
  failedCapability: number;
  incompleteOrChannel: number;
  pending: number;
  failureBreakdown: Record<EvalFailureCategory, number>;
}

export interface EvalRunRecord {
  runId: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  status: "running" | "completed" | "stopped" | "partial_incomplete";
  stopReason?: string;
  preset: "quick" | "full" | "retest" | "offline_only";
  presetLabel: string;
  includeHoldout: boolean;
  useCache: boolean;
  enableLiteraryJudge: boolean;
  retestSourceRunId?: string;
  engineVersion: string;
  datasetVersion: string;
  modelFingerprintHash: string;
  modelFingerprint: Record<EvalRoleKey, RoleModelFingerprint>;
  isBaseline: boolean;
  baselineLabel?: string;
  budgetLimits: {
    maxCalls: number;
    maxBudgetUsd: number;
    delayMsBetweenCalls: number;
  };
  progress: {
    totalItems: number;
    completedItems: number;
    currentStageLabel: string;
    currentItemTitle: string;
  };
  metrics: {
    totalDurationMs: number;
    liveApiCalls: number;
    cacheHits: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
    /** Null when any executed live call lacked pricing configuration. */
    estCostUsd: number | null;
    costKnown: boolean;
    passedCount: number;
    capabilityFailureCount: number;
    channelOrQuotaCount: number;
    incompleteCount: number;
  };
  stages: EvalStageSummary[];
  items: EvalBatchItemResult[];
}

export interface EvalRunIndexEntry {
  runId: string;
  createdAt: string;
  updatedAt: string;
  status: EvalRunRecord["status"];
  preset: EvalRunRecord["preset"];
  presetLabel: string;
  includeHoldout: boolean;
  useCache: boolean;
  engineVersion: string;
  datasetVersion: string;
  modelFingerprintHash: string;
  syncModel: string;
  brainModel: string;
  proseModel: string;
  isBaseline: boolean;
  baselineLabel?: string;
  metrics: EvalRunRecord["metrics"];
  stages: EvalStageSummary[];
}

export interface EvalRunDiffItem {
  itemId: string;
  stageLabel: string;
  module: string;
  title: string;
  beforeStatus: EvalItemStatus | "missing";
  afterStatus: EvalItemStatus | "missing";
  beforeCategory?: EvalFailureCategory;
  afterCategory?: EvalFailureCategory;
  note: string;
}

export interface EvalRunComparison {
  referenceRunId: string;
  referenceLabel: string;
  referenceCreatedAt: string;
  improved: EvalRunDiffItem[];
  regressed: EvalRunDiffItem[];
  unchangedCount: number;
  newIssues: EvalRunDiffItem[];
  incomplete: EvalRunDiffItem[];
  modelChanged: boolean;
}

export const STAGE_LABELS: Record<EvalBatchStageId, string> = {
  engineering: "工程底座回放（确定性）",
  sync_semantics: "场记理解与反事实（Sync）",
  sync_load: "长文与干扰负载（Sync）",
  brain_compare: "编剧构思与方案对照（Brain）",
  pizza_special: "披萨与漏斗专项（FN-01~15）",
  prose_propagation: "正文落地与零剧透传导",
  multi_turn_chain: "多轮真实连续传导（3~4 轮）",
  literary_judge: "独立模型匿名文学评审",
};

export const FAILURE_CATEGORY_LABELS: Record<EvalFailureCategory, string> = {
  network_or_channel: "网络或渠道异常",
  quota_or_budget: "额度或预算上限",
  format_error: "输出格式错误",
  semantic_error: "语义或规则错误",
  literary_quality: "文学表现待改进",
};

export function isCapabilityFailure(item: EvalBatchItemResult): boolean {
  if (item.status !== "failed") return false;
  return (
    item.failureCategory === "format_error" ||
    item.failureCategory === "semantic_error" ||
    item.failureCategory === "literary_quality" ||
    !item.failureCategory
  );
}

export function isChannelOrQuotaIssue(item: EvalBatchItemResult): boolean {
  return (
    item.failureCategory === "network_or_channel" ||
    item.failureCategory === "quota_or_budget"
  );
}

export function summarizeStagesAndMetrics(
  items: EvalBatchItemResult[],
  extra: {
    totalDurationMs: number;
    liveApiCalls: number;
    cacheHits: number;
  }
): { stages: EvalStageSummary[]; metrics: EvalRunRecord["metrics"] } {
  const stageOrder: EvalBatchStageId[] = [
    "engineering",
    "sync_semantics",
    "sync_load",
    "brain_compare",
    "pizza_special",
    "prose_propagation",
    "multi_turn_chain",
    "literary_judge",
  ];

  const byStage = new Map<EvalBatchStageId, EvalBatchItemResult[]>();
  for (const item of items) {
    const arr = byStage.get(item.stage) || [];
    arr.push(item);
    byStage.set(item.stage, arr);
  }

  const stages: EvalStageSummary[] = [];
  for (const stageId of stageOrder) {
    const group = byStage.get(stageId);
    if (!group || group.length === 0) continue;
    const breakdown: Record<EvalFailureCategory, number> = {
      network_or_channel: 0,
      quota_or_budget: 0,
      format_error: 0,
      semantic_error: 0,
      literary_quality: 0,
    };
    let passed = 0;
    let failedCap = 0;
    let incOrChan = 0;
    let pending = 0;
    let hasOffline = false;
    let hasLive = false;

    for (const it of group) {
      if (it.verificationSource === "offline_replay") hasOffline = true;
      else hasLive = true;
      if (it.failureCategory) breakdown[it.failureCategory] += 1;
      if (it.status === "passed") passed += 1;
      else if (it.status === "pending" || it.status === "running") pending += 1;
      else if (it.status === "incomplete" || isChannelOrQuotaIssue(it)) incOrChan += 1;
      else failedCap += 1;
    }

    stages.push({
      stage: stageId,
      label: STAGE_LABELS[stageId],
      verificationSource: hasOffline && hasLive ? "mixed" : hasLive ? "live_model" : "offline_replay",
      total: group.length,
      passed,
      failedCapability: failedCap,
      incompleteOrChannel: incOrChan,
      pending,
      failureBreakdown: breakdown,
    });
  }

  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let costKnown = true;
  let estCostSum = 0;
  let hasAnyLivePricedOrUnpriced = false;
  let passedCount = 0;
  let capabilityFailureCount = 0;
  let channelOrQuotaCount = 0;
  let incompleteCount = 0;

  for (const it of items) {
    totalPromptTokens += it.promptTokens || 0;
    totalCompletionTokens += it.completionTokens || 0;
    if (it.role !== "engine" && it.status !== "pending" && !it.cached) {
      hasAnyLivePricedOrUnpriced = true;
      if (typeof it.estCostUsd === "number" && Number.isFinite(it.estCostUsd)) {
        estCostSum += it.estCostUsd;
      } else {
        costKnown = false;
      }
    }
    if (it.status === "passed") passedCount += 1;
    else if (it.status === "pending" || it.status === "running") incompleteCount += 1;
    else if (isChannelOrQuotaIssue(it) || it.status === "incomplete") {
      channelOrQuotaCount += isChannelOrQuotaIssue(it) ? 1 : 0;
      incompleteCount += 1;
    } else {
      capabilityFailureCount += 1;
    }
  }

  return {
    stages,
    metrics: {
      totalDurationMs: extra.totalDurationMs,
      liveApiCalls: extra.liveApiCalls,
      cacheHits: extra.cacheHits,
      totalPromptTokens,
      totalCompletionTokens,
      estCostUsd: hasAnyLivePricedOrUnpriced ? (costKnown ? Number(estCostSum.toFixed(6)) : null) : 0,
      costKnown: !hasAnyLivePricedOrUnpriced || costKnown,
      passedCount,
      capabilityFailureCount,
      channelOrQuotaCount,
      incompleteCount,
    },
  };
}

function getRunsDir(rootDir = process.cwd()): string {
  return join(getEvalLocalDir(rootDir), "runs");
}

function getIndexPath(rootDir = process.cwd()): string {
  return join(getEvalLocalDir(rootDir), "runs-index.json");
}

function toIndexEntry(run: EvalRunRecord): EvalRunIndexEntry {
  return {
    runId: run.runId,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    status: run.status,
    preset: run.preset,
    presetLabel: run.presetLabel,
    includeHoldout: run.includeHoldout,
    useCache: run.useCache,
    engineVersion: run.engineVersion,
    datasetVersion: run.datasetVersion,
    modelFingerprintHash: run.modelFingerprintHash,
    syncModel: run.modelFingerprint.sync?.model || "(未配置)",
    brainModel: run.modelFingerprint.brain?.model || "(未配置)",
    proseModel: run.modelFingerprint.prose?.reusedBrain
      ? `${run.modelFingerprint.brain?.model || "(未配置)"} (复用 Brain)`
      : run.modelFingerprint.prose?.model || "(未配置)",
    isBaseline: run.isBaseline,
    baselineLabel: run.baselineLabel,
    metrics: run.metrics,
    stages: run.stages,
  };
}

export function saveEvalRunRecord(
  run: EvalRunRecord,
  knownSecrets: string[] = [],
  rootDir = process.cwd()
): void {
  const runsDir = getRunsDir(rootDir);
  mkdirSync(runsDir, { recursive: true });
  const serialized = redactSecrets(JSON.stringify(run, null, 2), knownSecrets);
  writeFileSync(join(runsDir, `${run.runId}.json`), serialized, "utf-8");

  const index = listEvalRuns(rootDir).filter((r) => r.runId !== run.runId);
  index.unshift(toIndexEntry(run));
  index.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  writeFileSync(getIndexPath(rootDir), JSON.stringify(index.slice(0, 100), null, 2), "utf-8");
}

export function listEvalRuns(rootDir = process.cwd()): EvalRunIndexEntry[] {
  const indexPath = getIndexPath(rootDir);
  if (!existsSync(indexPath)) return [];
  try {
    const raw = JSON.parse(readFileSync(indexPath, "utf-8"));
    return Array.isArray(raw) ? (raw as EvalRunIndexEntry[]) : [];
  } catch {
    return [];
  }
}

export function loadEvalRunRecord(runId: string, rootDir = process.cwd()): EvalRunRecord | null {
  const safeId = String(runId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safeId) return null;
  const filePath = join(getRunsDir(rootDir), `${safeId}.json`);
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf-8")) as EvalRunRecord;
  } catch {
    return null;
  }
}

export function pinRunAsBaseline(
  runId: string,
  opts: { isBaseline: boolean; baselineLabel?: string },
  rootDir = process.cwd()
): EvalRunRecord | null {
  const target = loadEvalRunRecord(runId, rootDir);
  if (!target) return null;

  // When pinning a new stable baseline, keep at most one active default baseline by unpinning prior ones
  if (opts.isBaseline) {
    const all = listEvalRuns(rootDir);
    for (const entry of all) {
      if (entry.isBaseline && entry.runId !== target.runId) {
        const old = loadEvalRunRecord(entry.runId, rootDir);
        if (old) {
          old.isBaseline = false;
          saveEvalRunRecord(old, [], rootDir);
        }
      }
    }
  }

  target.isBaseline = opts.isBaseline;
  target.baselineLabel = opts.isBaseline
    ? (opts.baselineLabel || "").trim() || `稳定基线 (${target.createdAt.slice(0, 10)})`
    : undefined;
  target.updatedAt = new Date().toISOString();
  saveEvalRunRecord(target, [], rootDir);
  return target;
}

export function findLatestBaselineRun(
  excludeRunId?: string,
  rootDir = process.cwd()
): EvalRunRecord | null {
  const all = listEvalRuns(rootDir);
  const hit = all.find((r) => r.isBaseline && r.runId !== excludeRunId);
  return hit ? loadEvalRunRecord(hit.runId, rootDir) : null;
}

export function findPreviousRun(currentRunId: string, rootDir = process.cwd()): EvalRunRecord | null {
  const all = listEvalRuns(rootDir);
  const idx = all.findIndex((r) => r.runId === currentRunId);
  if (idx >= 0 && idx + 1 < all.length) {
    return loadEvalRunRecord(all[idx + 1].runId, rootDir);
  }
  const fallback = all.find((r) => r.runId !== currentRunId);
  return fallback ? loadEvalRunRecord(fallback.runId, rootDir) : null;
}

export function compareEvalRuns(
  current: EvalRunRecord,
  reference: EvalRunRecord,
  referenceLabel?: string
): EvalRunComparison {
  const refMap = new Map<string, EvalBatchItemResult>();
  for (const it of reference.items) {
    refMap.set(it.itemId, it);
  }

  const improved: EvalRunDiffItem[] = [];
  const regressed: EvalRunDiffItem[] = [];
  const newIssues: EvalRunDiffItem[] = [];
  const incomplete: EvalRunDiffItem[] = [];
  let unchangedCount = 0;

  for (const cur of current.items) {
    const prev = refMap.get(cur.itemId);
    const isCurIncomplete =
      cur.status === "incomplete" ||
      cur.status === "pending" ||
      cur.status === "running" ||
      isChannelOrQuotaIssue(cur);

    if (isCurIncomplete) {
      incomplete.push({
        itemId: cur.itemId,
        stageLabel: cur.stageLabel,
        module: cur.module,
        title: cur.title,
        beforeStatus: prev?.status || "missing",
        afterStatus: cur.status,
        beforeCategory: prev?.failureCategory,
        afterCategory: cur.failureCategory,
        note: cur.summary || "未完成或渠道异常（不计入模型能力退步）",
      });
      continue;
    }

    if (!prev) {
      if (cur.status === "failed") {
        newIssues.push({
          itemId: cur.itemId,
          stageLabel: cur.stageLabel,
          module: cur.module,
          title: cur.title,
          beforeStatus: "missing",
          afterStatus: cur.status,
          afterCategory: cur.failureCategory,
          note: cur.summary,
        });
      } else {
        unchangedCount += 1;
      }
      continue;
    }

    const prevFailedCap = isCapabilityFailure(prev);
    const curFailedCap = isCapabilityFailure(cur);

    if (prevFailedCap && cur.status === "passed") {
      improved.push({
        itemId: cur.itemId,
        stageLabel: cur.stageLabel,
        module: cur.module,
        title: cur.title,
        beforeStatus: prev.status,
        afterStatus: cur.status,
        beforeCategory: prev.failureCategory,
        note: `已修复（原问题：${prev.summary}）`,
      });
    } else if (prev.status === "passed" && curFailedCap) {
      regressed.push({
        itemId: cur.itemId,
        stageLabel: cur.stageLabel,
        module: cur.module,
        title: cur.title,
        beforeStatus: prev.status,
        afterStatus: cur.status,
        afterCategory: cur.failureCategory,
        note: cur.summary,
      });
    } else if (prev.status === "incomplete" && curFailedCap) {
      newIssues.push({
        itemId: cur.itemId,
        stageLabel: cur.stageLabel,
        module: cur.module,
        title: cur.title,
        beforeStatus: prev.status,
        afterStatus: cur.status,
        afterCategory: cur.failureCategory,
        note: cur.summary,
      });
    } else {
      unchangedCount += 1;
    }
  }

  return {
    referenceRunId: reference.runId,
    referenceLabel:
      referenceLabel ||
      (reference.isBaseline ? reference.baselineLabel || "稳定基线" : `历史轮次 ${reference.runId}`),
    referenceCreatedAt: reference.createdAt,
    improved,
    regressed,
    unchangedCount,
    newIssues,
    incomplete,
    modelChanged: current.modelFingerprintHash !== reference.modelFingerprintHash,
  };
}

function formatCost(metrics: EvalRunRecord["metrics"]): string {
  if (metrics.liveApiCalls === 0) return "$0.0000（零实时调用）";
  if (!metrics.costKnown || metrics.estCostUsd === null) {
    return "费用未知（未填写模型单价或使用本地代理）";
  }
  return `约 $${metrics.estCostUsd.toFixed(4)}`;
}

/**
 * Plain-Chinese author-readable summary report.
 * Deliberately avoids a single vanity composite score and separates channel/budget anomalies from capability defects.
 */
export function renderAuthorSummaryMarkdown(
  run: EvalRunRecord,
  comparisons?: { previous?: EvalRunComparison | null; baseline?: EvalRunComparison | null },
  knownSecrets: string[] = []
): string {
  const lines: string[] = [
    `# NDE 评测结论摘要（${run.presetLabel}）`,
    "",
    `- **评测编号**：\`${run.runId}\`（${run.createdAt.replace("T", " ").slice(0, 19)}）`,
    `- **完成状态**：${
      run.status === "completed"
        ? "全部完成"
        : run.status === "stopped"
          ? `已手动停止（${run.stopReason || "部分结果"}）`
          : run.status === "partial_incomplete"
            ? `部分未完成（${run.stopReason || "存在渠道异常或预算上限拦截"}）`
            : "运行中"
    }`,
    `- **版本与题库**：引擎 \`${run.engineVersion}\` ｜ 题库 \`${run.datasetVersion}\` ｜ 隐藏验收集：${run.includeHoldout ? "已包含" : "已隔离"}`,
    `- **模型指纹**（\`${run.modelFingerprintHash}\`）：`,
    `  - Sync：\`${run.modelFingerprint.sync.model}\` @ ${run.modelFingerprint.sync.endpointHost}`,
    `  - Brain：\`${run.modelFingerprint.brain.model}\` @ ${run.modelFingerprint.brain.endpointHost}`,
    `  - 正文：${run.modelFingerprint.prose.reusedBrain ? "复用 Brain 配置" : `\`${run.modelFingerprint.prose.model}\` @ ${run.modelFingerprint.prose.endpointHost}`}`,
    `- **调用与成本**：真实采样 ${run.metrics.liveApiCalls} 次 ｜ 复用缓存 ${run.metrics.cacheHits} 次 ｜ Token（输入 ${run.metrics.totalPromptTokens} / 输出 ${run.metrics.totalCompletionTokens}）｜ 费用：${formatCost(run.metrics)} ｜ 总耗时 ${(run.metrics.totalDurationMs / 1000).toFixed(1)}s`,
    "",
    "> 说明：本报告不以“切口采用率”或单一综合分评价 RP 质量；渠道/额度异常已单独隔离，不计入模型能力失分。",
    "",
    "## 一、分维度表现",
    "",
    "| 评测维度 | 验证来源 | 通过 | 能力待改进 | 未完成 / 渠道异常 |",
    "|---|---|---:|---:|---:|",
  ];

  for (const st of run.stages) {
    const srcLabel =
      st.verificationSource === "offline_replay"
        ? "本地工程回放（零模型）"
        : st.verificationSource === "live_model"
          ? "真实模型验证"
          : "工程 + 真模型混合";
    lines.push(
      `| ${st.label} | ${srcLabel} | ${st.passed}/${st.total} | ${st.failedCapability} | ${st.incompleteOrChannel + st.pending} |`
    );
  }
  lines.push("");

  const renderDiffBlock = (title: string, diff: EvalRunComparison) => {
    lines.push(`### ${title}（对比 \`${diff.referenceRunId}\` · ${diff.referenceLabel}）`);
    if (diff.modelChanged) {
      lines.push("- 注意：本轮与对照轮次的**模型或参数指纹不同**，对比结果同时反映配置变化。");
    }
    lines.push(
      `- 改善 **${diff.improved.length}** 项 ｜ 退步 **${diff.regressed.length}** 项 ｜ 新增问题 **${diff.newIssues.length}** 项 ｜ 未完成/渠道异常 **${diff.incomplete.length}** 项 ｜ 持平 ${diff.unchangedCount} 项`
    );
    if (diff.regressed.length > 0) {
      lines.push("- **重点退步项**：");
      for (const r of diff.regressed.slice(0, 8)) {
        lines.push(`  - [${r.itemId}] ${r.title}：${r.note}`);
      }
    }
    if (diff.improved.length > 0) {
      lines.push("- **已改善项**：");
      for (const r of diff.improved.slice(0, 8)) {
        lines.push(`  - [${r.itemId}] ${r.title}：${r.note}`);
      }
    }
    lines.push("");
  };

  if (comparisons?.previous || comparisons?.baseline) {
    lines.push("## 二、与历史版本对比");
    lines.push("");
    if (comparisons.previous) renderDiffBlock("对比上一轮", comparisons.previous);
    if (comparisons.baseline) renderDiffBlock("对比稳定基线", comparisons.baseline);
  }

  const capFailures = run.items.filter((i) => isCapabilityFailure(i));
  const channelIssues = run.items.filter((i) => isChannelOrQuotaIssue(i) || i.status === "incomplete");

  lines.push("## 三、需要关注的问题清单");
  lines.push("");
  if (capFailures.length === 0 && channelIssues.length === 0) {
    lines.push("- 本轮所有已执行项目均通过，未发现能力问题或渠道异常。");
  } else {
    if (capFailures.length > 0) {
      lines.push(`### 模型能力 / 工程问题（${capFailures.length} 项）`);
      for (const item of capFailures) {
        const cat = item.failureCategory
          ? FAILURE_CATEGORY_LABELS[item.failureCategory]
          : "能力未通过";
        lines.push(`- **[${item.itemId}] ${item.title}**（${item.stageLabel} · ${cat}）：${item.summary}`);
      }
      lines.push("");
    }
    if (channelIssues.length > 0) {
      lines.push(`### 渠道 / 额度 / 未完成项（${channelIssues.length} 项，不计入能力失分）`);
      for (const item of channelIssues) {
        const cat = item.failureCategory
          ? FAILURE_CATEGORY_LABELS[item.failureCategory]
          : "未完成";
        lines.push(`- **[${item.itemId}] ${item.title}**（${cat}）：${item.summary}`);
      }
      lines.push("");
    }
  }

  return redactSecrets(lines.join("\n"), knownSecrets);
}

/**
 * Redacted, high-signal diagnostic bundle designed to be handed directly to a coding/dev LLM for iteration.
 */
export function renderDeveloperDiagnosticMarkdown(
  run: EvalRunRecord,
  comparisons?: { previous?: EvalRunComparison | null; baseline?: EvalRunComparison | null },
  knownSecrets: string[] = []
): string {
  const lines: string[] = [
    "# NDE Eval 脱敏开发诊断报告（供开发模型迭代修复）",
    "",
    "> 已执行自动脱敏：不含任何 API Key、Bearer Token 或本机私密凭据。",
    "",
    "## 1. 运行指纹与范围",
    `- runId: \`${run.runId}\``,
    `- status: \`${run.status}\`${run.stopReason ? ` (${run.stopReason})` : ""}`,
    `- preset: \`${run.preset}\` | includeHoldout: \`${run.includeHoldout}\` | useCache: \`${run.useCache}\``,
    `- engineVersion: \`${run.engineVersion}\` | datasetVersion: \`${run.datasetVersion}\``,
    `- modelFingerprintHash: \`${run.modelFingerprintHash}\``,
    `- roles:`,
    `  - sync: provider=\`${run.modelFingerprint.sync.provider}\`, model=\`${run.modelFingerprint.sync.model}\`, temp=\`${run.modelFingerprint.sync.temperature}\`, maxTokens=\`${run.modelFingerprint.sync.maxTokens}\`, armor=\`${run.modelFingerprint.sync.useArmor}\`, endpoint=\`${run.modelFingerprint.sync.endpointHost}\``,
    `  - brain: provider=\`${run.modelFingerprint.brain.provider}\`, model=\`${run.modelFingerprint.brain.model}\`, temp=\`${run.modelFingerprint.brain.temperature}\`, maxTokens=\`${run.modelFingerprint.brain.maxTokens}\`, armor=\`${run.modelFingerprint.brain.useArmor}\`, endpoint=\`${run.modelFingerprint.brain.endpointHost}\``,
    `  - prose: ${run.modelFingerprint.prose.reusedBrain ? "reuses brain" : `provider=\`${run.modelFingerprint.prose.provider}\`, model=\`${run.modelFingerprint.prose.model}\`, temp=\`${run.modelFingerprint.prose.temperature}\``}`,
    `- calls: live=${run.metrics.liveApiCalls}, cacheHits=${run.metrics.cacheHits}, tokens=${run.metrics.totalPromptTokens}/${run.metrics.totalCompletionTokens}, cost=${formatCost(run.metrics)}`,
    "",
  ];

  if (comparisons?.previous) {
    lines.push("## 2. 相对上一轮回归变化");
    lines.push(
      `- 对比 \`${comparisons.previous.referenceRunId}\`：improved=${comparisons.previous.improved.length}, regressed=${comparisons.previous.regressed.length}, newIssues=${comparisons.previous.newIssues.length}, incomplete=${comparisons.previous.incomplete.length}`
    );
    for (const r of comparisons.previous.regressed) {
      lines.push(`- [REGRESSED] \`${r.itemId}\` (${r.module}): ${r.note}`);
    }
    lines.push("");
  }

  if (comparisons?.baseline) {
    lines.push("## 3. 相对稳定基线变化");
    lines.push(
      `- 对比基线 \`${comparisons.baseline.referenceRunId}\` (${comparisons.baseline.referenceLabel})：improved=${comparisons.baseline.improved.length}, regressed=${comparisons.baseline.regressed.length}, newIssues=${comparisons.baseline.newIssues.length}, incomplete=${comparisons.baseline.incomplete.length}`
    );
    for (const r of comparisons.baseline.regressed) {
      lines.push(`- [BASE_REGRESSED] \`${r.itemId}\` (${r.module}): ${r.note}`);
    }
    lines.push("");
  }

  const actionable = run.items.filter((i) => i.status === "failed" || i.status === "incomplete");
  lines.push(`## 4. 失败与异常用例复现明细（共 ${actionable.length} 项）`);
  lines.push("");

  if (actionable.length === 0) {
    lines.push("本轮无失败或未完成项。");
  } else {
    for (const item of actionable) {
      lines.push(`### [${item.itemId}] ${item.title}`);
      lines.push(
        `- 阶段：\`${item.stage}\` ｜ 题库：\`${item.suite}\` ｜ 模块：\`${item.module}\`${item.pairId ? ` ｜ 对照组：\`${item.pairId}\`` : ""}`
      );
      lines.push(
        `- 判定：\`${item.status}\` ｜ 分类：\`${item.failureCategory || "unknown"}\` ｜ 来源：\`${item.verificationSource}\``
      );
      if (item.requestedModel || item.actualModel) {
        lines.push(
          `- 模型：requested=\`${item.requestedModel || "-"}\` ｜ actual=\`${item.actualModelKnown === false ? "unknown（上游未返回）" : item.actualModel || "-"}\``
        );
      }
      lines.push(`- 摘要：${item.summary}`);
      if (item.checks && item.checks.length > 0) {
        const failedChecks = item.checks.filter((c) => !c.passed);
        if (failedChecks.length > 0) {
          lines.push("- 未通过断言：");
          for (const ch of failedChecks) {
            lines.push(`  - \`${ch.name}\`: expected=\`${ch.expected}\`, actual=\`${ch.actual}\``);
          }
        }
      }
      if (item.diagnosticContext?.turnSummaries && item.diagnosticContext.turnSummaries.length > 0) {
        lines.push("- 多轮轨迹：");
        for (const ts of item.diagnosticContext.turnSummaries) {
          lines.push(`  - Turn ${ts.turn} (${ts.label}) [${ts.passed ? "PASS" : "FAIL"}]: ${ts.note}`);
        }
      }
      if (item.diagnosticContext?.errorDetail) {
        lines.push(`- 错误详情：\`${item.diagnosticContext.errorDetail.slice(0, 320)}\``);
      }
      if (item.diagnosticContext?.inputExcerpt) {
        lines.push("- 输入摘要：");
        lines.push("```text");
        lines.push(item.diagnosticContext.inputExcerpt.slice(0, 600));
        lines.push("```");
      }
      if (item.diagnosticContext?.outputExcerpt) {
        lines.push("- 模型实际返回片段：");
        lines.push("```text");
        lines.push(item.diagnosticContext.outputExcerpt.slice(0, 700));
        lines.push("```");
      }
      lines.push("");
    }
  }

  lines.push("## 5. 迭代修复后的复测建议");
  lines.push(
    "1. 修复完成后，在 Eval 工作台点击「复测上轮问题」，系统将自动复测上述失败项及同模块/同对照组相邻回归用例。"
  );
  lines.push("2. 请同时运行 `npx --yes tsx --test nde-v5/engine.test.ts nde-v5/v533-p1-pizza.test.ts` 确保工程单测零退步。");
  lines.push("");

  return redactSecrets(lines.join("\n"), knownSecrets);
}
