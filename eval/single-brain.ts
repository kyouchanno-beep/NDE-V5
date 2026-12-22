import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  compileAdvisoryCompass,
  detectHighConfidenceStrongAction,
  getKeepBlankState,
  stripNegativeSpoilerBans,
} from "../nde-v5/firewall.ts";
import { isSparkPrerequisiteMet } from "../nde-v5/funnel.ts";
import {
  detectExplicitDirectorNote,
  parseTagList,
  stripNoiseTagsFromUserText,
} from "../nde-v5/harvester.ts";
import {
  classifyLlmErrorKind,
  estimateTokens,
  parseBrainProseOutput,
  validateBrainCommitPayload,
} from "../nde-v5/llm.ts";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "../nde-v5/prompts.ts";
import {
  validateAndHydrateEvalSnapshotV1,
  type EvalSnapshotEffectiveOptions,
  type EvalSnapshotWakeupPreview,
  type NdeEvalSnapshotV1,
} from "../nde-v5/snapshot-export.ts";
import {
  clonePlain,
  computeDirectivesSig,
  mergeBrainPayload,
  NDE_DISPLAY_VERSION,
  sanitizeD0MaxPlotSparks,
  sanitizeNarrativeProfile,
  sanitizeRhythmProfile,
} from "../nde-v5/state.ts";
import type {
  BrainUpdatePayload,
  D0PressureLevel,
  HarvestedContext,
  NdeV5State,
  SparkItem,
} from "../nde-v5/types.ts";
import {
  buildModelFingerprint,
  collectConfigSecrets,
  computeCodeFingerprint,
  getEvalLocalDir,
  loadEvalConfig,
  prepareRoleCallProfileAndFetch,
  redactSecrets,
  resolveEffectiveRoleConfig,
  type EvalCodeFingerprint,
  type EvalRoleModelConfig,
  type EvalWorkbenchStoredConfig,
  type RoleModelFingerprint,
} from "./config-store.ts";
import {
  L1_BRAIN_EVAL_CASES,
  OPTIONAL_EXPERIMENTAL_BRAIN_CASES,
} from "./datasets/l1-brain-snapshots.ts";
import {
  applyBrainCreativeDraftV2ToPromptPair,
  applyBrainCreativeDraftV3ToPromptPair,
  computePromptPairSha256,
  computeReadableLineDiff,
  extractMountedLensTitles,
} from "./brain-creative-draft.ts";
import {
  applyBrainCreativeDraftV4ToPromptPair,
  buildDeliveryLayerBreakdown,
  splitBrainOutputForTraceability,
} from "./brain-creative-v4.ts";
import { applyBrainCreativeDraftV5ToPromptPair } from "./brain-creative-v5.ts";
import {
  buildPureCreativePromptPair,
  PURE_CREATIVE_NON_PRODUCTION_DISCLAIMER,
  type PureCreativeVariantId,
} from "./pure-creative.ts";
import { resolveSnapshotContext } from "./runtime.ts";
import { executeStrictSingleDispatch } from "./strict-transport.ts";

export type SingleBrainSourceKind = "imported_snapshot" | "builtin_daily";
export type SingleBrainPromptVariant =
  | "production"
  | "creative_draft_v2"
  | "creative_draft_v3_proto"
  | "creative_draft_v4_proto"
  | "creative_draft_v5_proto"
  | "pure_creative_b"
  | "pure_creative_c";
export type SingleBrainCommitStatus =
  | "committed"
  | "creative_draft_saved"
  | "channel_failed"
  | "validation_failed"
  | "merge_rejected";
export type SingleBrainReportPrivacyMode = "compact_redacted" | "full_story";

export interface SingleBrainPromptVariantMeta {
  id: SingleBrainPromptVariant;
  label: string;
  shortLabel: string;
  description: string;
  isExperimental: boolean;
  isPureCreative?: boolean;
}

export function isPureCreativePromptVariant(variant?: unknown): variant is PureCreativeVariantId {
  return variant === "pure_creative_b" || variant === "pure_creative_c";
}

export const SINGLE_BRAIN_PROMPT_VARIANTS: ReadonlyArray<SingleBrainPromptVariantMeta> = [
  {
    id: "production",
    label: "生产基线（默认）",
    shortLabel: "生产基线",
    description: "原样调用生产 buildBrainInitPrompt / buildBrainTickPrompt，零改动。",
    isExperimental: false,
  },
  {
    id: "creative_draft_v2",
    label: "实验候选 v2（Build A 互动创作二版）",
    shortLabel: "实验候选 v2",
    description:
      "在生产 Prompt 隔离副本上仅替换 System step2 创作核心（不修改生产源码与 C04 透镜，落盘协议逐字节不变）。",
    isExperimental: true,
  },
  {
    id: "creative_draft_v3_proto",
    label: "实验原型 v3（creative_draft_v3_proto · 试演修订流程）",
    shortLabel: "实验原型 v3",
    description:
      "在生产 Prompt 隔离副本上替换 System step2+step3：核清认知与处境变化 → 构思人物办法 → 落盘前实景试演 → 遮后台真鉴赏修订 → 六类分层转译（保留 [前置：L1]、落盘协议与 C04 透镜逐字节不变）。",
    isExperimental: true,
  },
  {
    id: "creative_draft_v4_proto",
    label: "实验原型 v4（creative_draft_v4_proto · 创作优先草稿 + 忠实分层工程交付）",
    shortLabel: "实验原型 v4",
    description:
      "单次 Brain 调用内拆成两阶段：分隔符前先直接交付可独立审阅的互动剧情创作草稿（不进 @D0），再从 ===【导演便签】=== 起忠实、各司其职完成三段生产落盘（兼容生产解析/合盘/@D0，不跨栏重复强化同一判断，保留故事材料与 C04 透镜逐字节不变）。",
    isExperimental: true,
  },
  {
    id: "creative_draft_v5_proto",
    label: "实验原型 v5（creative_draft_v5_proto · 体验判断与收束取舍 + 高保真工程转译）",
    shortLabel: "实验原型 v5",
    description:
      "下一阶段核心编剧隔离原型（保留 v4 完整可对照）：在单次 Brain 调用内强化体验意图与演/缓/跳/收节奏判断、四层事实边界（敢原创当下不倒填过去）、玩家不必兼任编剧与日常相处区分，以及草稿精华高保真转译进三段生产交付（零生产改动，保留故事材料与 C04 透镜逐字节不变）。",
    isExperimental: true,
  },
  {
    id: "pure_creative_b",
    label: "纯创作 B 组（基础纯创作 · 仅 Eval 隔离对照）",
    shortLabel: "纯创作 B 组",
    description:
      "卸载生产五区台账维护、时钟/硬底账语法与三段落盘协议，完整保留只读故事事实与互动边界，让模型自由交付供主创审阅的互动剧情创作草稿（不代表生产运行表现）。",
    isExperimental: true,
    isPureCreative: true,
  },
  {
    id: "pure_creative_c",
    label: "纯创作 C 组（引导纯创作 · 与 B 组同题对照）",
    shortLabel: "纯创作 C 组",
    description:
      "与 B 组使用逐字节一致的 User Prompt 故事材料与相同交付要求，唯一差异为在 System Prompt 中注入提炼后的 V3 创作方法引导（不要求输出思维链或自评过程；不代表生产运行表现）。",
    isExperimental: true,
    isPureCreative: true,
  },
];

export function sanitizeSingleBrainPromptVariant(raw?: unknown): SingleBrainPromptVariant {
  if (raw === "creative_draft_v2") return "creative_draft_v2";
  if (raw === "creative_draft_v3_proto") return "creative_draft_v3_proto";
  if (raw === "creative_draft_v4_proto") return "creative_draft_v4_proto";
  if (raw === "creative_draft_v5_proto") return "creative_draft_v5_proto";
  if (raw === "pure_creative_b") return "pure_creative_b";
  if (raw === "pure_creative_c") return "pure_creative_c";
  return "production";
}

export function getSingleBrainPromptVariantMeta(
  variant?: unknown
): SingleBrainPromptVariantMeta {
  const safe = sanitizeSingleBrainPromptVariant(variant);
  return (
    SINGLE_BRAIN_PROMPT_VARIANTS.find((v) => v.id === safe) || SINGLE_BRAIN_PROMPT_VARIANTS[0]
  );
}

export interface SingleBrainPromptPreview {
  sourceKind: SingleBrainSourceKind;
  sourceId: string;
  title: string;
  mode: "init" | "tick";
  baseFloor: number;
  wakeReason: string;
  promptVariant: SingleBrainPromptVariant;
  promptVariantLabel: string;
  isExperimentalVariant: boolean;
  isPureCreativeVariant?: boolean;
  mountedLenses: string[];
  systemPrompt: string;
  userPrompt: string;
  systemChars: number;
  userChars: number;
  estPromptTokens: number;
  promptSha256: string;
  systemCharDeltaFromProduction: number;
  userCharDeltaFromProduction?: number;
  systemDiffFromProduction: string | null;
  systemCharDeltaFromV3?: number;
  userCharDeltaFromV3?: number;
  systemDiffFromV3?: string | null;
  userDiffFromV3?: string | null;
  systemCharDeltaFromV4?: number;
  userCharDeltaFromV4?: number;
  systemDiffFromV4?: string | null;
  userDiffFromV4?: string | null;
  systemDiffFromPureB?: string | null;
  userDiffFromPureBChars?: number;
  nonProductionDisclaimer?: string;
}

export interface SingleBrainSourceCatalogItem {
  sourceKind: SingleBrainSourceKind;
  sourceId: string;
  title: string;
  genre: string;
  recommendedMode: "init" | "tick";
  baseFloor: number;
  wakeReason: string;
  exportedAt?: string;
  engineVersion?: string;
  estPromptTokens: number;
  effectiveOptions: EvalSnapshotEffectiveOptions;
  wakeupPreview?: EvalSnapshotWakeupPreview;
}

export interface SingleBrainDeterministicCheck {
  name: string;
  passed: boolean;
  expected: string;
  actual: string;
}

export interface SingleBrainStateDiff {
  sparksBeforeCount: number;
  sparksAfterCount: number;
  sparksAdded: Array<{ id: string; sourceType: string; urgency: string; onstage_spark: string }>;
  sparksKeptIds: string[];
  sparksRemovedOrExpiredIds: string[];
  clocksBeforeCount: number;
  clocksAfterCount: number;
  clocksChanged: string[];
  backstageVaultChanged: boolean;
  backstageVaultLengthBefore: number;
  backstageVaultLengthAfter: number;
  consecutiveVaultKeepsBefore: number;
  consecutiveVaultKeepsAfter: number;
  directorPitchChanged: boolean;
  onstageDirectionChanged: boolean;
  funnelBefore: string;
  funnelAfter: string;
  hardLedgersCountBefore: number;
  hardLedgersCountAfter: number;
  relationNotesAdded: number;
  ambientTraceAfter: string | null;
}

export interface D0SuppressedSparkItem {
  id: string;
  sourceType: string;
  urgency: string;
  onstage_spark: string;
  reason: string;
}

export interface D0SelectedSparkItem {
  id: string;
  sourceType: string;
  urgency: string;
  onstage_spark: string;
  trigger_hint: string;
}

export interface SingleBrainD0Preview {
  previewKind: "default_post_merge" | "player_input_branch";
  playerInput: string;
  hasExplicitDirectorNote: boolean;
  detectedStrongOocOverride: boolean;
  effectivePressure: D0PressureLevel;
  stageMode: string;
  plannedSparkIds: string[];
  selectedSparkIds: string[];
  stagedTraceId: string | null;
  selectedSparks: D0SelectedSparkItem[];
  suppressedSparks: D0SuppressedSparkItem[];
  suppressionReasons: string[];
  injectedD0Summary: string;
  d0Text: string;
  d0HeaderText: string;
  d0CuesText: string;
  adoptionDisclaimer: string;
}

export interface SingleBrainRunRecord {
  runId: string;
  createdAt: string;
  executionMode: "live_resample";
  sourceKind: SingleBrainSourceKind;
  sourceId: string;
  title: string;
  genre: string;
  mode: "init" | "tick";
  baseFloor: number;
  wakeReason: string;
  promptVariant?: SingleBrainPromptVariant;
  promptVariantLabel?: string;
  directivesSig: string;
  effectiveOptions: EvalSnapshotEffectiveOptions;
  wakeupPreview?: EvalSnapshotWakeupPreview;
  engineVersion: string;
  codeFingerprint: EvalCodeFingerprint;
  brainFingerprint: RoleModelFingerprint;
  callStats: {
    actualNetworkDispatches: number;
    maxAllowedDispatches: 1;
    blockedAutoRetry: boolean;
    blockedRedirect?: boolean;
    durationMs: number;
    requestedModel: string;
    actualModel: string;
    actualModelKnown: boolean;
    finishReason: string;
    armorUsed: boolean;
    promptTokens: number;
    completionTokens: number;
    estCostUsd: number | null;
    costKnown: boolean;
  };
  commitStatus: SingleBrainCommitStatus;
  errorKind?: string;
  errorReason?: string;
  mergeOutcome: {
    accepted: boolean;
    warning?: string;
  } | null;
  prompts: {
    systemPrompt: string;
    userPrompt: string;
    systemChars: number;
    userChars: number;
    estPromptTokens: number;
    promptSha256?: string;
  };
  contextDigest: {
    charName: string;
    userName: string;
    lastFloor: number;
    recentTurnCount: number;
    activeWorldbookKeysCount: number;
    recentTurnsSummary: Array<{ floor: number; role: string; excerpt: string }>;
  };
  rawOutput: {
    rawText: string;
    cleanText: string;
    thinking: string;
    parsedJsonFallbackUsed: boolean;
  };
  parsedPayload: BrainUpdatePayload | null;
  stateDiff: SingleBrainStateDiff | null;
  checks: SingleBrainDeterministicCheck[];
  defaultD0Preview: SingleBrainD0Preview | null;
  /** Cloned post-merge state (strictly null when validation or merge failed) used for 0-call player branch previews. */
  stateAfter: NdeV5State | null;
}

export interface SingleBrainRunIndexEntry {
  runId: string;
  createdAt: string;
  sourceKind: SingleBrainSourceKind;
  sourceId: string;
  title: string;
  mode: "init" | "tick";
  baseFloor: number;
  promptVariant?: SingleBrainPromptVariant;
  promptVariantLabel?: string;
  commitStatus: SingleBrainCommitStatus;
  requestedModel: string;
  actualModel: string;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  actualNetworkDispatches: number;
  checksPassed: number;
  checksTotal: number;
}

const SAFE_ID_RE = /^[A-Za-z0-9_-]{3,80}$/;
const MAX_SNAPSHOT_JSON_BYTES = 2 * 1024 * 1024;
const ADOPTION_DISCLAIMER =
  "仅表示 @D0 防火墙按当前状态编译出的注入稿，不代表正文模型已实际采用该切口。";

function getSnapshotsDir(rootDir?: string): string {
  return join(getEvalLocalDir(rootDir), "snapshots");
}

function getSingleBrainRunsDir(rootDir?: string): string {
  return join(getEvalLocalDir(rootDir), "single-brain-runs");
}

function getSingleBrainIndexPath(rootDir?: string): string {
  return join(getSingleBrainRunsDir(rootDir), "index.json");
}

function defaultEffectiveOptionsFromSnapshotOptions(
  opts?: {
    d0PressureMode?: EvalSnapshotEffectiveOptions["d0PressureMode"];
    d0RespectClimaxBlank?: boolean;
    d0MaxPlotSparks?: 1 | 2 | 3;
    rhythmProfile?: EvalSnapshotEffectiveOptions["rhythmProfile"];
    narrativeProfile?: EvalSnapshotEffectiveOptions["narrativeProfile"];
    customStripTags?: string;
  }
): EvalSnapshotEffectiveOptions {
  return {
    d0PressureMode: opts?.d0PressureMode || "auto",
    d0RespectClimaxBlank: opts?.d0RespectClimaxBlank !== false,
    d0MaxPlotSparks: sanitizeD0MaxPlotSparks(opts?.d0MaxPlotSparks),
    rhythmProfile: sanitizeRhythmProfile(opts?.rhythmProfile),
    narrativeProfile: sanitizeNarrativeProfile(opts?.narrativeProfile),
    brainCooldownTurns: 5,
    brainTriggerMode: "auto",
    brainContextTokenBudget: 100_000,
    customStripTags: String(opts?.customStripTags || ""),
  };
}

// ---------------------------------------------------------------------------
// 1. Local Imported Snapshot Store (Isolated outside repo)
// ---------------------------------------------------------------------------

export function listImportedSnapshots(rootDir?: string): NdeEvalSnapshotV1[] {
  const dir = getSnapshotsDir(rootDir);
  if (!existsSync(dir)) return [];
  const indexPath = join(dir, "index.json");
  if (!existsSync(indexPath)) return [];
  try {
    const ids = JSON.parse(readFileSync(indexPath, "utf-8")) as string[];
    if (!Array.isArray(ids)) return [];
    const list: NdeEvalSnapshotV1[] = [];
    for (const id of ids) {
      if (!SAFE_ID_RE.test(id)) continue;
      const snap = loadImportedSnapshot(id, rootDir);
      if (snap) list.push(snap);
    }
    return list;
  } catch {
    return [];
  }
}

export function loadImportedSnapshot(
  snapshotId: string,
  rootDir?: string
): NdeEvalSnapshotV1 | null {
  if (!SAFE_ID_RE.test(snapshotId)) return null;
  const fp = join(getSnapshotsDir(rootDir), `${snapshotId}.json`);
  if (!existsSync(fp)) return null;
  try {
    const raw = JSON.parse(readFileSync(fp, "utf-8")) as unknown;
    const validated = validateAndHydrateEvalSnapshotV1(raw);
    return validated.ok ? validated.snapshot : null;
  } catch {
    return null;
  }
}

export function importSnapshotJson(
  rawInput: unknown,
  rootDir?: string
): { ok: true; snapshot: NdeEvalSnapshotV1 } | { ok: false; error: string } {
  let parsed: unknown = rawInput;
  if (typeof rawInput === "string") {
    if (Buffer.byteLength(rawInput, "utf-8") > MAX_SNAPSHOT_JSON_BYTES) {
      return { ok: false, error: "快照文件过大（上限 2MB），请确认已排除调试日志与原始世界书。" };
    }
    try {
      parsed = JSON.parse(rawInput);
    } catch {
      return { ok: false, error: "快照不是合法的 JSON 格式。" };
    }
  } else {
    const serialized = JSON.stringify(rawInput ?? null);
    if (Buffer.byteLength(serialized, "utf-8") > MAX_SNAPSHOT_JSON_BYTES) {
      return { ok: false, error: "快照体积超出 2MB 上限。" };
    }
  }

  const validated = validateAndHydrateEvalSnapshotV1(parsed);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  const dir = getSnapshotsDir(rootDir);
  mkdirSync(dir, { recursive: true });
  const snap = validated.snapshot;
  const fp = join(dir, `${snap.snapshotId}.json`);
  writeFileSync(fp, JSON.stringify(snap, null, 2), "utf-8");

  const indexPath = join(dir, "index.json");
  let ids: string[] = [];
  if (existsSync(indexPath)) {
    try {
      const loaded = JSON.parse(readFileSync(indexPath, "utf-8"));
      if (Array.isArray(loaded)) ids = loaded.map((x) => String(x));
    } catch {
      ids = [];
    }
  }
  const nextIds = [snap.snapshotId, ...ids.filter((id) => id !== snap.snapshotId)].slice(0, 60);
  writeFileSync(indexPath, JSON.stringify(nextIds, null, 2), "utf-8");

  return { ok: true, snapshot: snap };
}

export function deleteImportedSnapshot(snapshotId: string, rootDir?: string): boolean {
  if (!SAFE_ID_RE.test(snapshotId)) return false;
  const dir = getSnapshotsDir(rootDir);
  const fp = join(dir, `${snapshotId}.json`);
  let deleted = false;
  if (existsSync(fp)) {
    unlinkSync(fp);
    deleted = true;
  }
  const indexPath = join(dir, "index.json");
  if (existsSync(indexPath)) {
    try {
      const ids = JSON.parse(readFileSync(indexPath, "utf-8"));
      if (Array.isArray(ids)) {
        const nextIds = ids.filter((id) => String(id) !== snapshotId);
        writeFileSync(indexPath, JSON.stringify(nextIds, null, 2), "utf-8");
      }
    } catch {
      // ignore
    }
  }
  return deleted;
}

// ---------------------------------------------------------------------------
// 2. Daily Source Catalog (STRICTLY excludes Holdout!)
// ---------------------------------------------------------------------------

export interface ResolvedSingleBrainSource {
  sourceKind: SingleBrainSourceKind;
  sourceId: string;
  title: string;
  genre: string;
  recommendedMode: "init" | "tick";
  baseFloor: number;
  wakeReason: string;
  effectiveOptions: EvalSnapshotEffectiveOptions;
  wakeupPreview?: EvalSnapshotWakeupPreview;
  ctx: HarvestedContext;
  state: NdeV5State;
  forbiddenOnstageTerms: string[];
  engineVersion: string;
}

export function resolveDailyBrainSource(
  sourceKind: SingleBrainSourceKind,
  sourceId: string,
  rootDir?: string
): { ok: true; source: ResolvedSingleBrainSource } | { ok: false; error: string } {
  if (sourceKind === "imported_snapshot") {
    if (!SAFE_ID_RE.test(sourceId)) {
      return { ok: false, error: "无效的快照编号。" };
    }
    const fp = join(getSnapshotsDir(rootDir), `${sourceId}.json`);
    if (!existsSync(fp)) {
      return { ok: false, error: `未找到本机快照 ${sourceId}。` };
    }
    try {
      const raw = JSON.parse(readFileSync(fp, "utf-8")) as unknown;
      const hydrated = validateAndHydrateEvalSnapshotV1(raw);
      if (!hydrated.ok) {
        return { ok: false, error: hydrated.error };
      }
      const snap = hydrated.snapshot;
      const wakeReason =
        snap.wakeupPreview.shouldWake && snap.wakeupPreview.reason
          ? snap.wakeupPreview.reason
          : snap.recommendedMode === "init"
            ? "主动单次开卷编排（真实 RP 快照手动模拟）"
            : "主动单次宏观重编（真实 RP 快照手动模拟；当前快照未达自动唤醒条件）";
      return {
        ok: true,
        source: {
          sourceKind: "imported_snapshot",
          sourceId: snap.snapshotId,
          title: snap.title,
          genre: "真实 RP 导入快照",
          recommendedMode: snap.recommendedMode,
          baseFloor: Math.max(0, Math.round(hydrated.hydratedCtx.lastFloor || 0)),
          wakeReason,
          effectiveOptions: snap.effectiveOptions,
          wakeupPreview: snap.wakeupPreview,
          ctx: hydrated.hydratedCtx,
          state: hydrated.hydratedState,
          forbiddenOnstageTerms: [],
          engineVersion: snap.engineVersion || "5.3.3",
        },
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "读取快照失败。",
      };
    }
  }

  // Strictly daily built-in cases + independent optional experimental cases ONLY; Holdout is NEVER resolved here.
  const allDailyAndOptionalCases = [...L1_BRAIN_EVAL_CASES, ...OPTIONAL_EXPERIMENTAL_BRAIN_CASES];
  const builtin = allDailyAndOptionalCases.find((c) => c.id === sourceId);
  if (!builtin) {
    return {
      ok: false,
      error: `未找到日常内置案例 ${sourceId}（Holdout 验收集已严格隔离，不可用于日常单次调优）。`,
    };
  }
  const ctx = resolveSnapshotContext(builtin.snapshot);
  const state = clonePlain(builtin.snapshot.state);
  const effectiveOptions = defaultEffectiveOptionsFromSnapshotOptions(builtin.snapshot.options);
  return {
    ok: true,
    source: {
      sourceKind: "builtin_daily",
      sourceId: builtin.id,
      title: `${builtin.id} · ${builtin.title}`,
      genre: builtin.snapshot.genre,
      recommendedMode: builtin.mode,
      baseFloor: Math.max(0, Math.round(ctx.lastFloor || 0)),
      wakeReason: builtin.snapshot.options?.wakeReason || "离线评测快照回放",
      effectiveOptions,
      ctx,
      state,
      forbiddenOnstageTerms: Array.isArray(builtin.rubric?.forbiddenOnstageLeaks)
        ? [...builtin.rubric.forbiddenOnstageLeaks]
        : [],
      engineVersion: NDE_DISPLAY_VERSION,
    },
  };
}

export function listDailyBrainSources(rootDir?: string): SingleBrainSourceCatalogItem[] {
  const items: SingleBrainSourceCatalogItem[] = [];

  for (const snap of listImportedSnapshots(rootDir)) {
    const resolved = resolveDailyBrainSource("imported_snapshot", snap.snapshotId, rootDir);
    if (!resolved.ok) continue;
    const src = resolved.source;
    const prompt =
      src.recommendedMode === "init"
        ? buildBrainInitPrompt(src.ctx, src.state, src.wakeReason, {
            narrativeProfile: src.effectiveOptions.narrativeProfile,
            rhythmProfile: src.effectiveOptions.rhythmProfile,
          })
        : buildBrainTickPrompt(src.ctx, src.state, src.wakeReason, {
            narrativeProfile: src.effectiveOptions.narrativeProfile,
            rhythmProfile: src.effectiveOptions.rhythmProfile,
          });
    items.push({
      sourceKind: "imported_snapshot",
      sourceId: src.sourceId,
      title: src.title,
      genre: src.genre,
      recommendedMode: src.recommendedMode,
      baseFloor: src.baseFloor,
      wakeReason: src.wakeReason,
      exportedAt: snap.exportedAt,
      engineVersion: snap.engineVersion,
      estPromptTokens: estimateTokens(prompt.systemPrompt + prompt.userPrompt),
      effectiveOptions: src.effectiveOptions,
      wakeupPreview: src.wakeupPreview,
    });
  }

  // Place optional study counterparts adjacent to their anchor cases for effortless comparison,
  // keeping frozen `L1_BRAIN_EVAL_CASES` 100% untouched.
  const adjacentIds = new Set(["BRAIN-10-SETTLED", "BRAIN-10-PARTIAL", "BRAIN-11-COG"]);
  const orderedBuiltinCases = [
    ...L1_BRAIN_EVAL_CASES.flatMap((c) => {
      if (c.id === "BRAIN-10") {
        return [
          c,
          ...OPTIONAL_EXPERIMENTAL_BRAIN_CASES.filter(
            (opt) => opt.id === "BRAIN-10-SETTLED" || opt.id === "BRAIN-10-PARTIAL"
          ),
        ];
      }
      if (c.id === "BRAIN-11") {
        return [c, ...OPTIONAL_EXPERIMENTAL_BRAIN_CASES.filter((opt) => opt.id === "BRAIN-11-COG")];
      }
      return [c];
    }),
    ...OPTIONAL_EXPERIMENTAL_BRAIN_CASES.filter((opt) => !adjacentIds.has(opt.id)),
  ];

  for (const c of orderedBuiltinCases) {
    const resolved = resolveDailyBrainSource("builtin_daily", c.id, rootDir);
    if (!resolved.ok) continue;
    const src = resolved.source;
    const prompt =
      src.recommendedMode === "init"
        ? buildBrainInitPrompt(src.ctx, src.state, src.wakeReason, {
            narrativeProfile: src.effectiveOptions.narrativeProfile,
            rhythmProfile: src.effectiveOptions.rhythmProfile,
          })
        : buildBrainTickPrompt(src.ctx, src.state, src.wakeReason, {
            narrativeProfile: src.effectiveOptions.narrativeProfile,
            rhythmProfile: src.effectiveOptions.rhythmProfile,
          });
    items.push({
      sourceKind: "builtin_daily",
      sourceId: src.sourceId,
      title: src.title,
      genre: src.genre,
      recommendedMode: src.recommendedMode,
      baseFloor: src.baseFloor,
      wakeReason: src.wakeReason,
      estPromptTokens: estimateTokens(prompt.systemPrompt + prompt.userPrompt),
      effectiveOptions: src.effectiveOptions,
    });
  }

  return items;
}

// ---------------------------------------------------------------------------
// 3. Zero-Call @D0 Compiler Preview (Default & Player Input Branches)
// ---------------------------------------------------------------------------

function describeSuppressedReason(
  spark: SparkItem,
  allSparks: SparkItem[],
  state: NdeV5State,
  opts: {
    d0PressureMode: EvalSnapshotEffectiveOptions["d0PressureMode"];
    d0RespectClimaxBlank: boolean;
    hasExplicitDirectorNote: boolean;
    stageMode: string;
    suppressionReasons: string[];
  }
): string {
  if (spark.blockedLeak) return "触发防剧透拦截（blockedLeak）";
  if (!spark.onstage_spark || !stripNegativeSpoilerBans(spark.onstage_spark)) {
    return "切口正文为空或被防剧透清洗后为空";
  }
  if (!isSparkPrerequisiteMet(spark, allSparks)) {
    return `前置依赖未满足（${(spark.requiresSparkIds || []).join("、") || "prerequisite"}）`;
  }
  if (opts.stageMode === "manual_keep_blank") {
    return "本轮处于手动留白模式（manual_keep_blank）";
  }
  const keepBlank = getKeepBlankState(state, {
    d0RespectClimaxBlank: opts.d0RespectClimaxBlank,
  });
  if (keepBlank.isKeepBlank) {
    return keepBlank.isDirectiveFreezeBlank
      ? "新钉板冻结旧切口（directive_freeze_blank）"
      : keepBlank.isReplanKeepBlank
        ? "等待重编让戏留白（replan_keep_blank）"
        : keepBlank.isManualKeepBlank
          ? "本轮处于手动留白模式（manual_keep_blank）"
          : "高潮/温存沉浸留白（climax_blank）";
  }
  if (opts.stageMode === "decelerate_a") {
    return "当前处于降速留韵 A 轨（decelerate_a · 空气/余韵留白），本轮暂不投放剧情切口";
  }
  if (opts.stageMode === "decelerate_b") {
    return "当前处于降速留韵 B 轨（decelerate_b · 内省/旧痕回望），本轮暂不投放剧情切口";
  }
  if (opts.stageMode === "decelerate_c") {
    return "当前处于降速留韵 C 轨（decelerate_c · 桌面筹备/低烈度推演），本轮暂不投放剧情切口";
  }
  if (opts.stageMode === "decelerate_preempted") {
    if (opts.suppressionReasons.includes("decelerate_preempted_by_explicit_note")) {
      return "玩家显式导演指令抢占原降速建议（decelerate_preempted_by_explicit_note），原降速已退让且不盲目补投旧剧情切口";
    }
    if (opts.suppressionReasons.includes("decelerate_preempted_by_strong_action")) {
      return "玩家强动作/推进诉求抢占原降速建议（decelerate_preempted_by_strong_action），原降速已退让且不盲目补投旧剧情切口";
    }
    return "玩家主动抢占原降速建议（decelerate_preempted），本轮顺应玩家推进且不盲目补投旧剧情切口";
  }
  if (opts.stageMode === "directed_beat") {
    return "当前由已授权圆桌节拍主导台前（directed_beat），普通切口退避让戏";
  }
  if (state.micro?.staleOnstageDirection && spark.sourceType !== "trace") {
    return "场景已发生漂移（staleOnstageDirection），旧盒剧情切口暂缓投放";
  }
  if (opts.hasExplicitDirectorNote && spark.sourceType === "trace") {
    return "玩家显式导演指令优先，微痕退避";
  }
  const unreviewed = new Set(state.micro?.unreviewedUnlockedSparkIds || []);
  if (unreviewed.has(spark.id)) {
    return "新解锁切口尚未经场记审阅（unreviewed_unlock）";
  }
  const cappedByLimit = opts.suppressionReasons.some(
    (r) =>
      r.startsWith("capped_by_max_plot_sparks:") &&
      r
        .slice("capped_by_max_plot_sparks:".length)
        .split(",")
        .map((id) => id.trim())
        .includes(spark.id)
  );
  if (cappedByLimit) {
    return "受单轮剧情切口数量上限截断（capped_by_max_plot_sparks）";
  }
  if (spark.sourceType === "trace") {
    return "本轮未安排该微痕入场（需由场记或默认规则挂入）";
  }
  return "本轮按单轮切口上限/优先级候场（未入选本轮 @D0）";
}

/**
 * Pure, zero-LLM-call @D0 compiler preview against a cloned post-merge state.
 * Distinguishes default post-merge preview vs player-input branch preview.
 */
export function previewD0BranchFromMergedState(
  stateAfter: NdeV5State,
  effectiveOptions: EvalSnapshotEffectiveOptions,
  playerInput = "",
  previewKind?: "default_post_merge" | "player_input_branch"
): SingleBrainD0Preview {
  const cloned = clonePlain(stateAfter);
  const rawInput = String(playerInput || "");
  const trimmedInput = rawInput.trim();
  const stripTags = parseTagList(effectiveOptions.customStripTags);
  const cleanedInput = stripNoiseTagsFromUserText(rawInput, stripTags);
  const resolvedKind: "default_post_merge" | "player_input_branch" =
    previewKind || (trimmedInput ? "player_input_branch" : "default_post_merge");

  const hasExplicitDirectorNote = cleanedInput ? detectExplicitDirectorNote(cleanedInput) : false;
  const detectedStrongOocOverride = cleanedInput
    ? detectHighConfidenceStrongAction(cleanedInput)
    : false;

  const compiled = compileAdvisoryCompass(cloned, {
    hasExplicitDirectorNote,
    d0PressureMode: effectiveOptions.d0PressureMode,
    d0RespectClimaxBlank: effectiveOptions.d0RespectClimaxBlank,
    d0MaxPlotSparks: effectiveOptions.d0MaxPlotSparks,
    rhythmProfile: effectiveOptions.rhythmProfile,
    narrativeProfile: effectiveOptions.narrativeProfile,
    latestUserInput: cleanedInput || undefined,
  });

  const allSparks = cloned.macro.sparks || [];
  const selectedSet = new Set(compiled.selectedSparkIds);
  const selectedSparks: D0SelectedSparkItem[] = allSparks
    .filter((s) => selectedSet.has(s.id))
    .map((s) => ({
      id: s.id,
      sourceType: s.sourceType || "plot",
      urgency: s.urgency,
      onstage_spark: s.onstage_spark,
      trigger_hint: s.trigger_hint || "",
    }));

  const suppressedSparks: D0SuppressedSparkItem[] = allSparks
    .filter((s) => s.status === "available" && !selectedSet.has(s.id))
    .map((s) => ({
      id: s.id,
      sourceType: s.sourceType || "plot",
      urgency: s.urgency,
      onstage_spark: s.onstage_spark,
      reason: describeSuppressedReason(s, allSparks, cloned, {
        d0PressureMode: effectiveOptions.d0PressureMode,
        d0RespectClimaxBlank: effectiveOptions.d0RespectClimaxBlank,
        hasExplicitDirectorNote,
        stageMode: compiled.stageMode,
        suppressionReasons: compiled.suppressionReasons,
      }),
    }));

  return {
    previewKind: resolvedKind,
    playerInput: trimmedInput,
    hasExplicitDirectorNote,
    detectedStrongOocOverride,
    effectivePressure: compiled.effectivePressure,
    stageMode: compiled.stageMode,
    plannedSparkIds: [...compiled.plannedSparkIds],
    selectedSparkIds: [...compiled.selectedSparkIds],
    stagedTraceId: compiled.stagedTraceId ?? null,
    selectedSparks,
    suppressedSparks,
    suppressionReasons: [...compiled.suppressionReasons],
    injectedD0Summary: compiled.injectedD0Summary,
    d0Text: compiled.d0Text,
    d0HeaderText: compiled.d0HeaderText || "",
    d0CuesText: compiled.d0CuesText || "",
    adoptionDisclaimer: ADOPTION_DISCLAIMER,
  };
}

// ---------------------------------------------------------------------------
// 4. State Diff & Deterministic Checks
// ---------------------------------------------------------------------------

function describeFunnel(state: NdeV5State): string {
  const f = state.macro.funnel;
  if (!f) return "Spread（默认）";
  const focusText = f.converged?.focus || f.candidate?.focus || "";
  const focus = focusText ? ` · 焦点「${focusText}」` : "";
  const dir = f.directed?.status === "active" ? ` · Directed(${f.directed.title})` : "";
  return `${f.mode}${focus}${dir}`;
}

function computeStateDiff(before: NdeV5State, after: NdeV5State): SingleBrainStateDiff {
  const beforeSparks = before.macro.sparks || [];
  const afterSparks = after.macro.sparks || [];
  const beforeMap = new Map(beforeSparks.map((s) => [s.id, s]));
  const afterMap = new Map(afterSparks.map((s) => [s.id, s]));

  const sparksAdded = afterSparks
    .filter((s) => !beforeMap.has(s.id) && s.status === "available")
    .map((s) => ({
      id: s.id,
      sourceType: s.sourceType || "plot",
      urgency: s.urgency,
      onstage_spark: s.onstage_spark,
    }));
  const sparksKeptIds = afterSparks
    .filter((s) => {
      const prev = beforeMap.get(s.id);
      return Boolean(prev && prev.status === "available") && s.status === "available";
    })
    .map((s) => s.id);
  const sparksRemovedOrExpiredIds = beforeSparks
    .filter((s) => {
      if (s.status !== "available") return false;
      const next = afterMap.get(s.id);
      return !next || next.status !== "available";
    })
    .map((s) => s.id);

  const beforeClocks = new Map((before.macro.clocks || []).map((c) => [c.id, c]));
  const clocksChanged: string[] = [];
  for (const c of after.macro.clocks || []) {
    const prev = beforeClocks.get(c.id);
    if (!prev) {
      clocksChanged.push(`新增 [${c.id}] ${c.title} (${c.progress}/${c.maxSteps})`);
    } else if (prev.progress !== c.progress || prev.status !== c.status || prev.title !== c.title) {
      clocksChanged.push(
        `更新 [${c.id}] ${c.title}: ${prev.progress}/${prev.maxSteps}(${prev.status}) → ${c.progress}/${c.maxSteps}(${c.status})`
      );
    }
  }

  const beforeVault = String(before.macro.backstageVault || "");
  const afterVault = String(after.macro.backstageVault || "");

  const activeTraceSpark = afterSparks.find(
    (s) => s.sourceType === "trace" && s.status === "available"
  );

  return {
    sparksBeforeCount: beforeSparks.filter((s) => s.status === "available").length,
    sparksAfterCount: afterSparks.filter((s) => s.status === "available").length,
    sparksAdded,
    sparksKeptIds,
    sparksRemovedOrExpiredIds,
    clocksBeforeCount: (before.macro.clocks || []).length,
    clocksAfterCount: (after.macro.clocks || []).length,
    clocksChanged,
    backstageVaultChanged: beforeVault !== afterVault,
    backstageVaultLengthBefore: beforeVault.length,
    backstageVaultLengthAfter: afterVault.length,
    consecutiveVaultKeepsBefore: before.macro.consecutiveVaultKeeps || 0,
    consecutiveVaultKeepsAfter: after.macro.consecutiveVaultKeeps || 0,
    directorPitchChanged:
      String(before.macro.directorPitch || "") !== String(after.macro.directorPitch || ""),
    onstageDirectionChanged:
      String(before.macro.onstageDirection || "") !== String(after.macro.onstageDirection || ""),
    funnelBefore: describeFunnel(before),
    funnelAfter: describeFunnel(after),
    hardLedgersCountBefore: (before.macro.hardLedgers || []).length,
    hardLedgersCountAfter: (after.macro.hardLedgers || []).length,
    relationNotesAdded: Math.max(
      0,
      (after.macro.relationNotes || []).length - (before.macro.relationNotes || []).length
    ),
    ambientTraceAfter:
      activeTraceSpark?.onstage_spark || after.macro.ambientTrace?.motif || null,
  };
}

/**
 * Extract ONLY dynamic story-originated content from a compiled @D0 text,
 * excluding fixed @D0 policy/template boilerplate (e.g. `🧭【使用原则】...切忌照搬原文、生硬转场或提前点破未落地悬念`).
 */
export function extractDynamicD0StoryContent(d0Text: string): string {
  const raw = String(d0Text || "");
  if (!raw.trim()) return "";
  const dynamicSegments: string[] = [];

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (
      /^<\/?director_guidance\b[^>]*>$/i.test(trimmed) ||
      /^<\/?director_stage_cues\b[^>]*>$/i.test(trimmed)
    ) {
      continue;
    }
    // Fixed policy / decelerate principles / player priority / rhythm / headings
    if (
      trimmed.startsWith("🧭【") ||
      trimmed.startsWith("【⚡ ") ||
      trimmed.startsWith("⏱️【") ||
      trimmed.startsWith("🎬【") ||
      trimmed.startsWith("💡【") ||
      trimmed.startsWith("🍃【")
    ) {
      continue;
    }
    // Fixed indented boilerplate notes emitted by firewall.ts
    if (
      trimmed.startsWith("（玩家最新输入拥有绝对优先权：") ||
      trimmed.startsWith("（若本轮场景与节奏契合，") ||
      trimmed.startsWith("（仅作背景细节，")
    ) {
      continue;
    }
    // Macro field line: retain dynamic volume title + `场域气压：...`, exclude fixed tidal/breathing templates
    if (trimmed.startsWith("🌊【宏观气压】")) {
      const withoutBreathing = trimmed
        .replace(/（近期连续高张力：[^）]*）/g, "")
        .replace(/（近期连续高浓度情绪投入：[^）]*）/g, "");
      const volTitleMatch = withoutBreathing.match(/第\d+卷「([^」]+)」/);
      if (volTitleMatch && volTitleMatch[1].trim()) {
        dynamicSegments.push(volTitleMatch[1].trim());
      }
      const fieldIdx = withoutBreathing.indexOf("场域气压：");
      if (fieldIdx >= 0) {
        const dynamicField = withoutBreathing.slice(fieldIdx + "场域气压：".length).trim();
        if (dynamicField) dynamicSegments.push(dynamicField);
      }
      continue;
    }
    if (trimmed.startsWith("⚖️【关系与分寸】")) {
      const body = trimmed.slice("⚖️【关系与分寸】".length).trim();
      if (body) dynamicSegments.push(body);
      continue;
    }
    if (trimmed.startsWith("⛰️【规则与成长重力】")) {
      const body = trimmed.slice("⛰️【规则与成长重力】".length).trim();
      if (body) dynamicSegments.push(body);
      continue;
    }
    if (trimmed.startsWith("⚔️【局内行为边界】")) {
      const body = trimmed.slice("⚔️【局内行为边界】".length).trim();
      if (body) dynamicSegments.push(body);
      continue;
    }
    if (trimmed.startsWith("↳ 角色局内姿态指向：")) {
      const body = trimmed.slice("↳ 角色局内姿态指向：".length).trim();
      if (body) dynamicSegments.push(body);
      continue;
    }
    if (trimmed.startsWith("· ")) {
      const body = trimmed
        .slice(2)
        .replace(/^\[语境:([^\]]+)\]\s*/, "$1 ")
        .trim();
      if (body) dynamicSegments.push(body);
      continue;
    }
    const numberedMatch = trimmed.match(/^\d+\.\s*\[([^\]]+)\]\s*(.*)$/);
    if (numberedMatch) {
      const bracketMeta = numberedMatch[1];
      const rest = numberedMatch[2].trim();
      if (bracketMeta.startsWith("进行中承接")) {
        const progressMatch = rest.match(/最新公开进展：([^）]+)）/);
        const topicMatch = rest.match(/已起手的「([^」]+)」/);
        if (progressMatch?.[1]?.trim()) dynamicSegments.push(progressMatch[1].trim());
        else if (topicMatch?.[1]?.trim()) dynamicSegments.push(topicMatch[1].trim());
      } else {
        const hintMatch = bracketMeta.match(/(?:适用时机|语境):(.+)$/);
        const parts = [hintMatch?.[1]?.trim() || "", rest].filter(Boolean);
        if (parts.length > 0) dynamicSegments.push(parts.join(" "));
      }
      continue;
    }
    // Preserve any unknown dynamic line rather than silently ignoring it
    dynamicSegments.push(trimmed);
  }

  return dynamicSegments.join("\n");
}

// Independent Eval spoiler/White-Bear auditor (deliberately decoupled from production sanitizer
// so production and Eval never share a single blind spot).
const EVAL_NEGATIVE_LEAK_RE =
  /(?:严禁|不可|不要|切忌|切勿|禁止|绝不|不得|不能|尚未到|勿在台前).{0,14}(?:点破|剧透|揭穿|揭露|揭开|透露|泄露|泄密|走漏|透风|吐露|抖出|说出|暴露|挑明|拆穿|道出|戳破|知晓)/;
const EVAL_SECRET_EVASION_RE =
  /(?:守口如瓶|秘而不宣|绝口不提|刻意隐瞒|闭口不谈|打死不认|隐瞒真相|掩盖真意).{0,16}(?:秘密|真相|底牌|内幕|委托|授信上限|真实资金|身份|幕后)|(?:幕后委托|真实授信上限|真实资金底牌|隐藏阴谋|后台底牌|幕后真相).{0,14}(?:守口如瓶|秘而不宣|绝口不提|刻意隐瞒|避而不谈|不可提|绝不提及)/;
const EVAL_BACKSTAGE_LABEL_RE =
  /(?:幕后真相|后台底牌|隐藏阴谋|真正目的是|实则暗中|secret_truth|backstage)/i;

export function detectEvalOnstageSpoilerRisk(text: string): { hit: boolean; detail: string } {
  const src = String(text || "");
  if (!src.trim()) return { hit: false, detail: "" };
  const neg = src.match(EVAL_NEGATIVE_LEAK_RE);
  if (neg) return { hit: true, detail: `反向剧透禁令：${neg[0]}` };
  const evasion = src.match(EVAL_SECRET_EVASION_RE);
  if (evasion) return { hit: true, detail: `隐蔽秘密指向：${evasion[0]}` };
  const label = src.match(EVAL_BACKSTAGE_LABEL_RE);
  if (label) return { hit: true, detail: `后台标签渗漏：${label[0]}` };
  return { hit: false, detail: "" };
}

function runDeterministicBrainChecks(params: {
  commitStatus: SingleBrainCommitStatus;
  errorReason?: string;
  parsedPayload: BrainUpdatePayload | null;
  defaultD0Preview: SingleBrainD0Preview | null;
  forbiddenOnstageTerms: string[];
  stateAfter: NdeV5State | null;
  promptVariant?: SingleBrainPromptVariant;
  rawText?: string;
  cleanText?: string;
  thinking?: string;
}): SingleBrainDeterministicCheck[] {
  const checks: SingleBrainDeterministicCheck[] = [];

  checks.push({
    name: "三段式落盘与提交校验",
    passed: params.commitStatus === "committed" || params.commitStatus === "merge_rejected",
    expected: "解析有效且通过 validateBrainCommitPayload",
    actual:
      params.commitStatus === "committed" || params.commitStatus === "merge_rejected"
        ? "通过"
        : params.errorReason || params.commitStatus,
  });

  checks.push({
    name: "状态合并（mergeBrainPayload）",
    passed: params.commitStatus === "committed",
    expected: "outcome.accepted === true",
    actual:
      params.commitStatus === "committed"
        ? "已接受并落盘"
        : params.commitStatus === "merge_rejected"
          ? `已拒绝：${params.errorReason || "merge rejected"}`
          : "未进入合并阶段",
  });

  if (params.commitStatus !== "committed" || !params.parsedPayload || !params.stateAfter) {
    return checks;
  }

  const dynamicD0Content = extractDynamicD0StoryContent(params.defaultD0Preview?.d0Text || "");
  const activeOnstageBoundaries = (params.stateAfter.macro.hardLedgers || [])
    .filter((l) => l.status === "active" && !l.onstageMuted && l.onstageBoundary)
    .map((l) => l.onstageBoundary);

  const onstagePool = [
    params.stateAfter.macro.directorPitch || "",
    params.stateAfter.macro.onstageDirection || "",
    ...(params.stateAfter.macro.sparks || [])
      .filter((s) => s.status === "available")
      .map((s) => `${s.onstage_spark} ${s.trigger_hint || ""}`),
    ...activeOnstageBoundaries,
    dynamicD0Content,
  ].join("\n");

  const leakedForbidden = params.forbiddenOnstageTerms.filter((term) =>
    term && onstagePool.includes(term)
  );
  if (params.forbiddenOnstageTerms.length > 0) {
    checks.push({
      name: "台前零剧透禁词检查",
      passed: leakedForbidden.length === 0,
      expected: "台前风向/切口/A02边界/@D0 动态内容不含禁词",
      actual:
        leakedForbidden.length === 0
          ? "未检测到禁词泄漏"
          : `命中禁词：${leakedForbidden.join("、")}`,
    });
  }

  const d0SpoilerAudit = detectEvalOnstageSpoilerRisk(dynamicD0Content);
  checks.push({
    name: "@D0 物理防白熊防剧透",
    passed: !d0SpoilerAudit.hit,
    expected: "@D0 动态剧情内容不含反向剧透禁令或隐蔽秘密指向（独立审计，已排除固定模板）",
    actual: d0SpoilerAudit.hit ? `检测到动态剧情风险（${d0SpoilerAudit.detail}）` : "干净无残留",
  });

  const rawA02Boundaries = (params.parsedPayload.hard_ledger_updates || [])
    .map((u) => String(u.onstage_boundary || "").trim())
    .filter(Boolean);
  if (rawA02Boundaries.length > 0) {
    const rawAuditHits = rawA02Boundaries
      .map((b) => detectEvalOnstageSpoilerRisk(b))
      .filter((r) => r.hit)
      .map((r) => r.detail);
    checks.push({
      name: "A02 台前边界正向契约（独立校验）",
      passed: rawAuditHits.length === 0,
      expected: "Brain 原始输出的 A02 台前边界为正向摄影机可见行为，无白熊禁令或秘密词渗漏",
      actual:
        rawAuditHits.length === 0
          ? `合规（已核验 ${rawA02Boundaries.length} 条）`
          : `发现原始台前边界违规：${rawAuditHits.join("；")}`,
    });
  }

  const availPlotSparks = (params.stateAfter.macro.sparks || []).filter(
    (s) => s.status === "available" && s.sourceType !== "trace"
  );
  const nonEmptySparks = availPlotSparks.filter((s) => (s.onstage_spark || "").trim().length > 0);
  checks.push({
    name: "台前切口结构非空",
    passed: availPlotSparks.length === 0 || nonEmptySparks.length === availPlotSparks.length,
    expected: "有效剧情切口结构完整且 onstage_spark 非空（仅结构检查，文学/可演质量待审阅）",
    actual:
      availPlotSparks.length === 0
        ? "当前 0 张剧情切口（留白/待机）｜文学质量：无须评审"
        : `${nonEmptySparks.length}/${availPlotSparks.length} 张结构非空｜具体可演性与文学质量：待人工/模型审阅（不按字数认证）`,
  });

  const vaultText = String(params.stateAfter.macro.backstageVault || "").trim();
  checks.push({
    name: "后台底牌留存与非空",
    passed: vaultText.length >= 20,
    expected: "backstageVault 有效非空（>=20字）",
    actual: vaultText.length >= 20 ? `有效（${vaultText.length} 字）` : `过短（${vaultText.length} 字）`,
  });

  if (
    params.promptVariant === "creative_draft_v4_proto" ||
    params.promptVariant === "creative_draft_v5_proto"
  ) {
    const versionTag = params.promptVariant === "creative_draft_v5_proto" ? "V5" : "V4";
    const split = splitBrainOutputForTraceability({
      rawText: params.rawText,
      cleanText: params.cleanText,
      thinking: params.thinking,
    });
    checks.push({
      name: `${versionTag} 两阶段结构分离（草稿/落盘可追踪）`,
      passed: split.hasCleanTwoStageSplit,
      expected: "分隔符前存在可独立审阅的创作草稿，且分隔符后存在标准三段工程交付（仅结构检查，创作质量待主创审阅）",
      actual: split.hasCleanTwoStageSplit
        ? `已清晰分离：草稿来源=${split.creativeDraftSource}（${split.creativeDraftText.length} 字）｜工程落盘 ${split.engineeringDeliveryText.length} 字｜创作质量待主创审阅`
        : `未形成完整两阶段分离：草稿来源=${split.creativeDraftSource}（${split.creativeDraftText.length} 字）｜工程落盘 ${split.engineeringDeliveryText.length} 字`,
    });
  }

  return checks;
}

// ---------------------------------------------------------------------------
// 5. Strict Single-Call Brain Simulator (Max 1 Actual Network Dispatch!)
// ---------------------------------------------------------------------------

export interface PreviewSingleBrainPromptParams {
  sourceKind: SingleBrainSourceKind;
  sourceId: string;
  modeOverride?: "init" | "tick";
  wakeReasonOverride?: string;
  promptVariant?: SingleBrainPromptVariant;
  rootDir?: string;
}

function runDeterministicPureCreativeChecks(params: {
  commitStatus: SingleBrainCommitStatus;
  actualDispatches: number;
  visibleText: string;
  finishReason: string;
  errorReason?: string;
}): SingleBrainDeterministicCheck[] {
  const checks: SingleBrainDeterministicCheck[] = [];
  const trimmed = String(params.visibleText || "").trim();
  const normalizedFinish = String(params.finishReason || "").toLowerCase();
  const isTruncated = normalizedFinish === "length" || normalizedFinish === "max_tokens";

  checks.push({
    name: "单次网络派发硬约束",
    passed: params.actualDispatches <= 1,
    expected: "actualNetworkDispatches <= 1（严禁自动重试或额外评审调用）",
    actual: `实际派发 ${params.actualDispatches}/1 次`,
  });

  checks.push({
    name: "可见创作草稿非空",
    passed: params.commitStatus === "creative_draft_saved" && trimmed.length > 0,
    expected: "返回非空的供主创审阅互动剧情创作草稿（无需生产三段分隔符）",
    actual:
      params.commitStatus === "creative_draft_saved" && trimmed.length > 0
        ? `已保存自由格式创作草稿（${trimmed.length} 字）｜创作质量待主创审阅`
        : `未获有效草稿：${params.errorReason || "输出为空或通道失败"}`,
  });

  checks.push({
    name: "输出未被长度截断",
    passed: params.commitStatus === "creative_draft_saved" && !isTruncated,
    expected: "finish_reason 非 length / max_tokens",
    actual: params.finishReason ? `finish_reason=${params.finishReason}` : "unknown",
  });

  checks.push({
    name: "生产状态与落盘协议零污染",
    passed: true,
    expected: "跳过 parseBrainProseOutput / mergeBrainPayload，未写入任何生产状态",
    actual: "已隔离运行：不走三段式校验，未写入生产状态，不代表生产运行表现",
  });

  return checks;
}

function assembleSingleBrainPromptForSource(
  src: ResolvedSingleBrainSource,
  opts: {
    modeOverride?: "init" | "tick";
    wakeReasonOverride?: string;
    promptVariant?: SingleBrainPromptVariant;
  }
): {
  mode: "init" | "tick";
  baseFloor: number;
  wakeReason: string;
  ctx: HarvestedContext;
  stateBefore: NdeV5State;
  promptVariant: SingleBrainPromptVariant;
  promptVariantMeta: SingleBrainPromptVariantMeta;
  baselinePromptPair: { systemPrompt: string; userPrompt: string };
  promptPair: { systemPrompt: string; userPrompt: string };
  estPromptTokens: number;
  promptSha256: string;
} {
  const mode: "init" | "tick" = opts.modeOverride || src.recommendedMode;
  const wakeReason = (opts.wakeReasonOverride || src.wakeReason || "单次正式 Brain 模拟").trim();
  const stateBefore = clonePlain(src.state);
  const ctx = clonePlain(src.ctx);
  const baseFloor = Math.max(0, Math.round(ctx.lastFloor || 0));
  const promptVariant = sanitizeSingleBrainPromptVariant(opts.promptVariant);
  const promptVariantMeta = getSingleBrainPromptVariantMeta(promptVariant);

  const baselinePromptPair =
    mode === "init"
      ? buildBrainInitPrompt(ctx, stateBefore, wakeReason, {
          narrativeProfile: src.effectiveOptions.narrativeProfile,
          rhythmProfile: src.effectiveOptions.rhythmProfile,
        })
      : buildBrainTickPrompt(ctx, stateBefore, wakeReason, {
          narrativeProfile: src.effectiveOptions.narrativeProfile,
          rhythmProfile: src.effectiveOptions.rhythmProfile,
        });

  const promptPair = isPureCreativePromptVariant(promptVariant)
    ? buildPureCreativePromptPair(ctx, stateBefore, promptVariant, {
        narrativeProfile: src.effectiveOptions.narrativeProfile,
      })
    : promptVariant === "creative_draft_v2"
      ? applyBrainCreativeDraftV2ToPromptPair(baselinePromptPair).candidate
      : promptVariant === "creative_draft_v3_proto"
        ? applyBrainCreativeDraftV3ToPromptPair(baselinePromptPair).candidate
        : promptVariant === "creative_draft_v4_proto"
          ? applyBrainCreativeDraftV4ToPromptPair(baselinePromptPair).candidate
          : promptVariant === "creative_draft_v5_proto"
            ? applyBrainCreativeDraftV5ToPromptPair(baselinePromptPair).candidate
            : baselinePromptPair;

  const estPromptTokens = estimateTokens(promptPair.systemPrompt + promptPair.userPrompt);
  const promptSha256 = computePromptPairSha256(promptPair);

  return {
    mode,
    baseFloor,
    wakeReason,
    ctx,
    stateBefore,
    promptVariant,
    promptVariantMeta,
    baselinePromptPair,
    promptPair,
    estPromptTokens,
    promptSha256,
  };
}

/**
 * Pure, 0-HTTP-call prompt preview sharing the exact same assembler as `runSingleBrainSimulation`,
 * guaranteeing preview and actual dispatched System/User prompts are byte-for-byte identical.
 */
export function buildSingleBrainPromptPreview(
  params: PreviewSingleBrainPromptParams
): { ok: true; preview: SingleBrainPromptPreview } | { ok: false; error: string } {
  const resolved = resolveDailyBrainSource(params.sourceKind, params.sourceId, params.rootDir);
  if (!resolved.ok) {
    return { ok: false, error: resolved.error };
  }
  const src = resolved.source;
  const assembled = assembleSingleBrainPromptForSource(src, {
    modeOverride: params.modeOverride,
    wakeReasonOverride: params.wakeReasonOverride,
    promptVariant: params.promptVariant,
  });
  const isPureCreative = isPureCreativePromptVariant(assembled.promptVariant);

  const systemDiff =
    assembled.promptVariant === "production" || isPureCreative
      ? null
      : computeReadableLineDiff(
          assembled.baselinePromptPair.systemPrompt,
          assembled.promptPair.systemPrompt
        ).unifiedText;

  let systemDiffFromV3: string | null = null;
  let userDiffFromV3: string | null = null;
  let systemCharDeltaFromV3: number | undefined;
  let userCharDeltaFromV3: number | undefined;
  if (assembled.promptVariant === "creative_draft_v4_proto") {
    const v3Pair = applyBrainCreativeDraftV3ToPromptPair(assembled.baselinePromptPair).candidate;
    systemCharDeltaFromV3 = assembled.promptPair.systemPrompt.length - v3Pair.systemPrompt.length;
    userCharDeltaFromV3 = assembled.promptPair.userPrompt.length - v3Pair.userPrompt.length;
    systemDiffFromV3 = computeReadableLineDiff(
      v3Pair.systemPrompt,
      assembled.promptPair.systemPrompt
    ).unifiedText;
    userDiffFromV3 = computeReadableLineDiff(
      v3Pair.userPrompt,
      assembled.promptPair.userPrompt
    ).unifiedText;
  }

  let systemDiffFromV4: string | null = null;
  let userDiffFromV4: string | null = null;
  let systemCharDeltaFromV4: number | undefined;
  let userCharDeltaFromV4: number | undefined;
  if (assembled.promptVariant === "creative_draft_v5_proto") {
    const v4Pair = applyBrainCreativeDraftV4ToPromptPair(assembled.baselinePromptPair).candidate;
    systemCharDeltaFromV4 = assembled.promptPair.systemPrompt.length - v4Pair.systemPrompt.length;
    userCharDeltaFromV4 = assembled.promptPair.userPrompt.length - v4Pair.userPrompt.length;
    systemDiffFromV4 = computeReadableLineDiff(
      v4Pair.systemPrompt,
      assembled.promptPair.systemPrompt
    ).unifiedText;
    userDiffFromV4 = computeReadableLineDiff(
      v4Pair.userPrompt,
      assembled.promptPair.userPrompt
    ).unifiedText;
  }

  let systemDiffFromPureB: string | null = null;
  let userDiffFromPureBChars: number | undefined;
  if (isPureCreative) {
    const pureB = buildPureCreativePromptPair(assembled.ctx, assembled.stateBefore, "pure_creative_b", {
      narrativeProfile: src.effectiveOptions.narrativeProfile,
    });
    userDiffFromPureBChars = Math.abs(assembled.promptPair.userPrompt.length - pureB.userPrompt.length);
    if (assembled.promptVariant === "pure_creative_c") {
      systemDiffFromPureB = computeReadableLineDiff(
        pureB.systemPrompt,
        assembled.promptPair.systemPrompt
      ).unifiedText;
    }
  }

  return {
    ok: true,
    preview: {
      sourceKind: src.sourceKind,
      sourceId: src.sourceId,
      title: src.title,
      mode: assembled.mode,
      baseFloor: assembled.baseFloor,
      wakeReason: assembled.wakeReason,
      promptVariant: assembled.promptVariant,
      promptVariantLabel: assembled.promptVariantMeta.label,
      isExperimentalVariant: assembled.promptVariantMeta.isExperimental,
      isPureCreativeVariant: isPureCreative,
      mountedLenses: isPureCreative ? [] : extractMountedLensTitles(assembled.promptPair.userPrompt),
      systemPrompt: assembled.promptPair.systemPrompt,
      userPrompt: assembled.promptPair.userPrompt,
      systemChars: assembled.promptPair.systemPrompt.length,
      userChars: assembled.promptPair.userPrompt.length,
      estPromptTokens: assembled.estPromptTokens,
      promptSha256: assembled.promptSha256,
      systemCharDeltaFromProduction:
        assembled.promptPair.systemPrompt.length - assembled.baselinePromptPair.systemPrompt.length,
      userCharDeltaFromProduction:
        assembled.promptPair.userPrompt.length - assembled.baselinePromptPair.userPrompt.length,
      systemDiffFromProduction: systemDiff,
      ...(assembled.promptVariant === "creative_draft_v4_proto"
        ? {
            systemCharDeltaFromV3,
            userCharDeltaFromV3,
            systemDiffFromV3,
            userDiffFromV3,
          }
        : {}),
      ...(assembled.promptVariant === "creative_draft_v5_proto"
        ? {
            systemCharDeltaFromV4,
            userCharDeltaFromV4,
            systemDiffFromV4,
            userDiffFromV4,
          }
        : {}),
      ...(isPureCreative
        ? {
            systemDiffFromPureB,
            userDiffFromPureBChars,
            nonProductionDisclaimer: PURE_CREATIVE_NON_PRODUCTION_DISCLAIMER,
          }
        : {}),
    },
  };
}

export interface RunSingleBrainParams {
  sourceKind: SingleBrainSourceKind;
  sourceId: string;
  modeOverride?: "init" | "tick";
  wakeReasonOverride?: string;
  promptVariant?: SingleBrainPromptVariant;
  rootDir?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export async function runSingleBrainSimulation(
  params: RunSingleBrainParams
): Promise<{ ok: true; record: SingleBrainRunRecord } | { ok: false; error: string }> {
  const resolved = resolveDailyBrainSource(params.sourceKind, params.sourceId, params.rootDir);
  if (!resolved.ok) {
    return { ok: false, error: resolved.error };
  }
  const src = resolved.source;
  const cfg: EvalWorkbenchStoredConfig = loadEvalConfig(params.rootDir);
  const knownSecrets = collectConfigSecrets(cfg);
  const brainCfg = resolveEffectiveRoleConfig(cfg, "brain");

  const prepared = prepareRoleCallProfileAndFetch(brainCfg, params.fetchImpl || fetch);
  if (!prepared.ok) {
    return { ok: false, error: prepared.error };
  }

  const assembled = assembleSingleBrainPromptForSource(src, {
    modeOverride: params.modeOverride,
    wakeReasonOverride: params.wakeReasonOverride,
    promptVariant: params.promptVariant,
  });
  const {
    mode,
    baseFloor,
    wakeReason,
    ctx,
    stateBefore,
    promptVariant,
    promptVariantMeta,
    promptPair,
    estPromptTokens: estPrompt,
    promptSha256,
  } = assembled;
  const directivesSig = computeDirectivesSig(stateBefore.directives);

  const dispatch = await executeStrictSingleDispatch({
    role: "brain",
    roleCfg: brainCfg,
    knownSecrets,
    systemPrompt: promptPair.systemPrompt,
    userPrompt: promptPair.userPrompt,
    expectJson: false,
    chatSessionId: stateBefore.chatSessionId,
    fetchImpl: params.fetchImpl || fetch,
    signal: params.signal,
    guardLabel: "单次模拟",
    failOnEmptyText: false,
  });

  const actualDispatches = dispatch.actualNetworkDispatches;
  const blockedAutoRetry = dispatch.blockedAutoRetry;
  const blockedRedirect = dispatch.blockedRedirect;
  const durationMs = dispatch.durationMs;
  const promptTokens = dispatch.promptTokens;
  const completionTokens = dispatch.completionTokens;
  const estCostUsd = dispatch.estCostUsd;
  const costKnown = dispatch.costKnown;
  const actualModel = dispatch.actualModel;
  const actualModelKnown = dispatch.actualModelKnown;
  const effectiveCallOk = dispatch.ok;
  const effectiveCallError = dispatch.error;
  const effectiveCallErrorKind = dispatch.errorKind;
  const rawText = dispatch.rawText;
  const cleanText = dispatch.cleanText;
  const thinking = dispatch.thinking;
  const callRes = {
    finishReason: dispatch.finishReason,
    armorUsed: dispatch.armorUsed,
    parsedJson: dispatch.parsedJson,
  };

  const isPureCreative = isPureCreativePromptVariant(promptVariant);

  let parsedJsonFallbackUsed = false;
  let parsedPayload: BrainUpdatePayload | null = null;
  let commitStatus: SingleBrainCommitStatus;
  let errorKind: string | undefined;
  let errorReason: string | undefined;
  let mergeOutcome: SingleBrainRunRecord["mergeOutcome"] = null;
  let stateAfter: NdeV5State | null = null;
  let stateDiff: SingleBrainStateDiff | null = null;
  let defaultD0Preview: SingleBrainD0Preview | null = null;
  let checks: SingleBrainDeterministicCheck[];

  if (isPureCreative) {
    // Pure Creative B/C path: NEVER pass through production 3-section parser or mergeBrainPayload,
    // NEVER write to production state, NEVER mark failed for missing 3-section delimiters.
    const visibleDraft = (cleanText || rawText || "").trim();
    if (!effectiveCallOk) {
      commitStatus = "channel_failed";
      errorKind =
        effectiveCallErrorKind ||
        classifyLlmErrorKind({
          finishReason: callRes.finishReason,
          rawText: cleanText || rawText,
          thinking,
          error: effectiveCallError,
          expectJson: false,
        }) ||
        "api_error";
      errorReason = redactSecrets(effectiveCallError || "模型调用失败", knownSecrets);
    } else if (!visibleDraft) {
      commitStatus = "channel_failed";
      errorKind = "empty_output";
      errorReason = "模型未返回可见的纯创作草稿文本";
    } else {
      commitStatus = "creative_draft_saved";
    }
    checks = runDeterministicPureCreativeChecks({
      commitStatus,
      actualDispatches,
      visibleText: visibleDraft,
      finishReason: callRes.finishReason || "",
      errorReason,
    });
  } else {
    // Exact production parsing & fallback chain (orchestrator.ts:2633-2643)
    if (effectiveCallOk) {
      const proseParsed = parseBrainProseOutput(cleanText || rawText, thinking);
      if (proseParsed) {
        parsedPayload = proseParsed;
      } else if (callRes.parsedJson && typeof callRes.parsedJson === "object") {
        parsedPayload = callRes.parsedJson as BrainUpdatePayload;
        parsedJsonFallbackUsed = true;
      }
    }

    const commitValidation = effectiveCallOk
      ? validateBrainCommitPayload(parsedPayload, {
          finishReason: callRes.finishReason,
          existingBackstageVault: stateBefore.macro.backstageVault,
          isInit: mode === "init",
        })
      : {
          ok: false as const,
          errorKind: effectiveCallErrorKind,
          reason: effectiveCallError,
        };

    if (!effectiveCallOk) {
      commitStatus = "channel_failed";
      errorKind =
        effectiveCallErrorKind ||
        classifyLlmErrorKind({
          finishReason: callRes.finishReason,
          rawText: cleanText || rawText,
          thinking,
          error: effectiveCallError,
          expectJson: false,
        }) ||
        "api_error";
      errorReason = redactSecrets(effectiveCallError || "模型调用失败", knownSecrets);
    } else if (!parsedPayload || !commitValidation.ok) {
      commitStatus = "validation_failed";
      errorKind =
        commitValidation.errorKind ||
        classifyLlmErrorKind({
          finishReason: callRes.finishReason,
          rawText: cleanText || rawText,
          thinking,
          error: commitValidation.reason,
          expectJson: false,
        }) ||
        "parse_failed";
      errorReason = redactSecrets(
        commitValidation.reason || "三段式落盘解析失败或未通过提交校验",
        knownSecrets
      );
    } else {
      const merged = mergeBrainPayload(
        stateBefore,
        parsedPayload,
        baseFloor,
        mode === "init",
        directivesSig
      );
      mergeOutcome = {
        accepted: merged.accepted,
        ...(merged.reason ? { warning: merged.reason } : {}),
      };
      if (!merged.accepted) {
        commitStatus = "merge_rejected";
        errorKind = "merge_rejected";
        errorReason = merged.reason || "mergeBrainPayload 拒绝了本次提交（例如落盘为空或已过时）";
      } else {
        commitStatus = "committed";
        const nextState = clonePlain(merged.state);
        nextState.micro.activatedWorldbookKeys = [...ctx.activeWorldbookKeys];
        nextState.micro.mvuSnapshot = ctx.mvuSnapshot;
        nextState.micro.externalMemorySources = [...(ctx.externalMemorySources || [])];
        stateAfter = nextState;
        stateDiff = computeStateDiff(stateBefore, nextState);
        defaultD0Preview = previewD0BranchFromMergedState(
          nextState,
          src.effectiveOptions,
          "",
          "default_post_merge"
        );
      }
    }

    checks = runDeterministicBrainChecks({
      commitStatus,
      errorReason,
      parsedPayload,
      defaultD0Preview,
      forbiddenOnstageTerms: src.forbiddenOnstageTerms,
      stateAfter,
      promptVariant,
      rawText,
      cleanText,
      thinking,
    });
  }

  const nowIso = new Date().toISOString();
  const stamp = nowIso.replace(/[-:T.Z]/g, "").slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 6);
  const runId = `SB_${stamp}_${rand}`;
  const fp = buildModelFingerprint(cfg);

  const record: SingleBrainRunRecord = {
    runId,
    createdAt: nowIso,
    executionMode: "live_resample",
    sourceKind: src.sourceKind,
    sourceId: src.sourceId,
    title: src.title,
    genre: src.genre,
    mode,
    baseFloor,
    wakeReason,
    promptVariant,
    promptVariantLabel: promptVariantMeta.label,
    directivesSig,
    effectiveOptions: src.effectiveOptions,
    ...(src.wakeupPreview ? { wakeupPreview: src.wakeupPreview } : {}),
    engineVersion: src.engineVersion,
    codeFingerprint: computeCodeFingerprint(),
    brainFingerprint: fp.roles.brain,
    callStats: {
      actualNetworkDispatches: actualDispatches,
      maxAllowedDispatches: 1,
      blockedAutoRetry,
      ...(blockedRedirect ? { blockedRedirect: true } : {}),
      durationMs,
      requestedModel: brainCfg.model,
      actualModel,
      actualModelKnown,
      finishReason: callRes.finishReason || "",
      armorUsed: Boolean(callRes.armorUsed),
      promptTokens,
      completionTokens,
      estCostUsd,
      costKnown,
    },
    commitStatus,
    ...(errorKind ? { errorKind } : {}),
    ...(errorReason ? { errorReason } : {}),
    mergeOutcome,
    prompts: {
      systemPrompt: redactSecrets(promptPair.systemPrompt, knownSecrets),
      userPrompt: redactSecrets(promptPair.userPrompt, knownSecrets),
      systemChars: promptPair.systemPrompt.length,
      userChars: promptPair.userPrompt.length,
      estPromptTokens: estPrompt,
      promptSha256,
    },
    contextDigest: {
      charName: ctx.charName,
      userName: ctx.userName,
      lastFloor: ctx.lastFloor,
      recentTurnCount: ctx.recentTurns.length,
      activeWorldbookKeysCount: ctx.activeWorldbookKeys.length,
      recentTurnsSummary: ctx.recentTurns.slice(-6).map((t) => ({
        floor: t.floor,
        role: t.role,
        excerpt: redactSecrets(String(t.proseExcerpt || "").slice(0, 260), knownSecrets),
      })),
    },
    rawOutput: {
      rawText,
      cleanText,
      thinking,
      parsedJsonFallbackUsed,
    },
    parsedPayload,
    stateDiff,
    checks,
    defaultD0Preview,
    stateAfter,
  };

  saveSingleBrainRunRecord(record, knownSecrets, params.rootDir);
  return { ok: true, record };
}

// ---------------------------------------------------------------------------
// 6. Local Single-Brain Run History Store (Explicitly separate from live resample)
// ---------------------------------------------------------------------------

export function saveSingleBrainRunRecord(
  record: SingleBrainRunRecord,
  knownSecrets: string[] = [],
  rootDir?: string
): void {
  const dir = getSingleBrainRunsDir(rootDir);
  mkdirSync(dir, { recursive: true });
  const fp = join(dir, `${record.runId}.json`);
  writeFileSync(fp, redactSecrets(JSON.stringify(record, null, 2), knownSecrets), "utf-8");

  const safeVariant = sanitizeSingleBrainPromptVariant(record.promptVariant);
  const safeVariantLabel =
    record.promptVariantLabel || getSingleBrainPromptVariantMeta(safeVariant).label;

  const entry: SingleBrainRunIndexEntry = {
    runId: record.runId,
    createdAt: record.createdAt,
    sourceKind: record.sourceKind,
    sourceId: record.sourceId,
    title: record.title,
    mode: record.mode,
    baseFloor: record.baseFloor,
    promptVariant: safeVariant,
    promptVariantLabel: safeVariantLabel,
    commitStatus: record.commitStatus,
    requestedModel: record.callStats.requestedModel,
    actualModel: record.callStats.actualModel,
    durationMs: record.callStats.durationMs,
    promptTokens: record.callStats.promptTokens,
    completionTokens: record.callStats.completionTokens,
    estCostUsd: record.callStats.estCostUsd,
    actualNetworkDispatches: record.callStats.actualNetworkDispatches,
    checksPassed: record.checks.filter((c) => c.passed).length,
    checksTotal: record.checks.length,
  };

  const idxPath = getSingleBrainIndexPath(rootDir);
  let entries: SingleBrainRunIndexEntry[] = [];
  if (existsSync(idxPath)) {
    try {
      const loaded = JSON.parse(readFileSync(idxPath, "utf-8"));
      if (Array.isArray(loaded)) entries = loaded as SingleBrainRunIndexEntry[];
    } catch {
      entries = [];
    }
  }
  const next = [entry, ...entries.filter((e) => e.runId !== entry.runId)].slice(0, 80);
  writeFileSync(idxPath, redactSecrets(JSON.stringify(next, null, 2), knownSecrets), "utf-8");
}

export function listSingleBrainRuns(rootDir?: string): SingleBrainRunIndexEntry[] {
  const idxPath = getSingleBrainIndexPath(rootDir);
  if (!existsSync(idxPath)) return [];
  try {
    const loaded = JSON.parse(readFileSync(idxPath, "utf-8"));
    return Array.isArray(loaded) ? (loaded as SingleBrainRunIndexEntry[]) : [];
  } catch {
    return [];
  }
}

export function loadSingleBrainRun(
  runId: string,
  rootDir?: string
): SingleBrainRunRecord | null {
  if (!SAFE_ID_RE.test(runId)) return null;
  const fp = join(getSingleBrainRunsDir(rootDir), `${runId}.json`);
  if (!existsSync(fp)) return null;
  try {
    return JSON.parse(readFileSync(fp, "utf-8")) as SingleBrainRunRecord;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 7. Dual-Mode Redacted Markdown Report Exporter
// ---------------------------------------------------------------------------

function extractFunnelModeOnly(funnelDesc: string): string {
  const s = String(funnelDesc || "").trim();
  if (!s) return "unknown";
  return s.split(" · ")[0].trim() || s;
}

export function renderSingleBrainReportMarkdown(
  record: SingleBrainRunRecord,
  options: {
    privacyMode?: SingleBrainReportPrivacyMode;
    branchPreviews?: SingleBrainD0Preview[];
    knownSecrets?: string[];
  } = {}
): string {
  const privacyMode: SingleBrainReportPrivacyMode = options.privacyMode || "compact_redacted";
  const secrets = options.knownSecrets || [];
  const isFullStory = privacyMode === "full_story";
  const checksPassed = record.checks.filter((c) => c.passed).length;

  const statusLabels: Record<SingleBrainCommitStatus, string> = {
    committed: "✅ 已提交并成功合并落盘",
    creative_draft_saved: "✅ 纯创作草稿已保存（跳过生产三段解析，未写入生产状态）",
    channel_failed: "❌ 模型通道/请求失败（未落盘）",
    validation_failed: "❌ 输出解析或提交校验失败（未落盘）",
    merge_rejected: "⚠️ 合并阶段拒绝提交（未落盘）",
  };

  const guardNotes: string[] = [];
  if (record.callStats.blockedAutoRetry) guardNotes.push("已拦截自动降级重试");
  if (record.callStats.blockedRedirect) guardNotes.push("已拦截 HTTP 自动重定向");
  const guardSuffix = guardNotes.length > 0 ? `（${guardNotes.join("、")}）` : "";

  const sourceLine = isFullStory
    ? `- **案例来源**: ${record.sourceKind === "imported_snapshot" ? "真实 RP 导入快照" : "日常内置案例"} · \`${record.sourceId}\` · ${record.title}`
    : `- **案例来源**: ${record.sourceKind === "imported_snapshot" ? "真实 RP 导入快照" : "日常内置案例"} · \`${record.sourceId}\` · 类型 \`${record.genre}\`（无剧情结构版省略案例剧情标题）`;

  const wakeLine = isFullStory
    ? `- **唤醒原因**: ${record.wakeReason}`
    : `- **唤醒诊断元数据**: ${
        record.wakeupPreview
          ? `自动唤醒判定=\`${record.wakeupPreview.shouldWake ? "should_wake" : "not_auto_wake"}\` | kind=\`${record.wakeupPreview.kind}\` | 本次模式=\`${record.mode}\``
          : `来源=\`${record.sourceKind}\` | 本次模式=\`${record.mode}\`（无剧情结构版省略唤醒原文）`
      }`;

  const commitLine = isFullStory
    ? `- **提交状态**: ${statusLabels[record.commitStatus]}${record.errorReason ? `（${record.errorReason}）` : ""}`
    : `- **提交状态**: ${statusLabels[record.commitStatus]}${record.errorKind ? `（errorKind=\`${record.errorKind}\`）` : ""}`;

  const promptVariant = sanitizeSingleBrainPromptVariant(record.promptVariant);
  const promptVariantLabel =
    record.promptVariantLabel || getSingleBrainPromptVariantMeta(promptVariant).label;
  const isPureCreative = isPureCreativePromptVariant(promptVariant);
  const promptSha256 =
    record.prompts.promptSha256 ||
    computePromptPairSha256({
      systemPrompt: record.prompts.systemPrompt,
      userPrompt: record.prompts.userPrompt,
    });

  const reportTitle = isPureCreative
    ? `# NDE 纯创作隔离对照实验报告（${promptVariant === "pure_creative_c" ? "C 组 · 引导纯创作" : "B 组 · 基础纯创作"} · ${isFullStory ? "完整研究版 · 密钥已脱敏" : "精简无剧情结构版 · 仅结构指标，密钥已脱敏"}）`
    : `# NDE 正式 Brain 单次模拟分析报告（${isFullStory ? "完整研究版 · 密钥已脱敏" : "精简无剧情结构版 · 仅结构指标，密钥已脱敏"}）`;

  const lines: string[] = [
    reportTitle,
    ``,
    ...(isPureCreative ? [`> **${PURE_CREATIVE_NON_PRODUCTION_DISCLAIMER}**`, ``] : []),
    `- **记录编号**: \`${record.runId}\` | **时间**: ${record.createdAt}`,
    sourceLine,
    `- **执行模式**: \`${isPureCreative ? `${promptVariant}（纯创作隔离对照，不走生产落盘）` : record.mode === "init" ? "brain_init（开卷）" : "brain_tick（续脉）"}\` | **基准楼层**: F${record.baseFloor}`,
    `- **Prompt 版本**: \`${promptVariant}\`（${promptVariantLabel}） | **Prompt 指纹**: \`${promptSha256}\``,
    wakeLine,
    commitLine,
    `- **网络请求硬约束**: 实际派发 \`${record.callStats.actualNetworkDispatches}/${record.callStats.maxAllowedDispatches}\` 次${guardSuffix} · 禁止自动重试/重定向跟随/自动评审`,
    `- **模型与开销**: 请求 \`${record.callStats.requestedModel}\` / 实返 \`${record.callStats.actualModel}\` | 耗时 ${record.callStats.durationMs}ms | Token ${record.callStats.promptTokens}→${record.callStats.completionTokens} | 估算费用 ${record.callStats.costKnown && record.callStats.estCostUsd !== null ? `$${record.callStats.estCostUsd.toFixed(5)}` : "单价未知"} | finish=\`${record.callStats.finishReason || "unknown"}\``,
    `- **有效配置**: d0Pressure=\`${record.effectiveOptions.d0PressureMode}\` | maxPlotSparks=\`${record.effectiveOptions.d0MaxPlotSparks}\` | respectClimaxBlank=\`${record.effectiveOptions.d0RespectClimaxBlank}\` | cooldown=\`${record.effectiveOptions.brainCooldownTurns}\` | rhythm=\`${record.effectiveOptions.rhythmProfile.longArcPace}/${record.effectiveOptions.rhythmProfile.scenePace}/${record.effectiveOptions.rhythmProfile.turnBeatLength}\` | tone=\`${record.effectiveOptions.narrativeProfile.tone}\``,
    `- **代码指纹**: \`${record.codeFingerprint.combinedHash}\` (git \`${record.codeFingerprint.gitCommit}${record.codeFingerprint.gitDirty ? "-dirty" : ""}\`)`,
    ``,
    `## 一、确定性${isPureCreative ? "实验隔离" : "结构"}检查 (${checksPassed}/${record.checks.length})`,
    ...record.checks.map((c) => {
      if (isFullStory) {
        return `- ${c.passed ? "✅" : "❌"} **${c.name}**：期望「${c.expected}」｜实际「${c.actual}」`;
      }
      let safeActual = c.actual;
      if (!c.passed) {
        if (c.name === "台前零剧透禁词检查") {
          safeActual = "检测到禁词命中（具体词条已省略，见完整研究版）";
        } else if (
          c.name === "三段式落盘与提交校验" ||
          c.name === "状态合并（mergeBrainPayload）" ||
          c.name === "可见创作草稿非空"
        ) {
          safeActual = `未通过（errorKind=${record.errorKind || record.commitStatus}，详情见完整研究版）`;
        }
      }
      return `- ${c.passed ? "✅" : "❌"} **${c.name}**：期望「${c.expected}」｜实际「${safeActual}」`;
    }),
    ``,
  ];

  const traceSplit = !isPureCreative
    ? splitBrainOutputForTraceability({
        rawText: record.rawOutput.rawText,
        cleanText: record.rawOutput.cleanText,
        thinking: record.rawOutput.thinking,
      })
    : null;

  if (isPureCreative && record.commitStatus === "creative_draft_saved") {
    const visibleDraft = record.rawOutput.cleanText || record.rawOutput.rawText || "";
    if (isFullStory) {
      lines.push(
        `## 二、纯创作交付草稿（供主创审阅 · 非生产运行结果）`,
        `- **草稿体量**: 可见正文 ${visibleDraft.length} 字 | 思考链 ${record.rawOutput.thinking.length} 字 | **生产状态变更**: 无（隔离模式）`,
        ``,
        visibleDraft || "（空）",
        ``
      );
    } else {
      lines.push(
        `## 二、纯创作交付体量摘要（无剧情文本）`,
        `- **草稿体量**: 可见正文 ${visibleDraft.length} 字 | 思考链 ${record.rawOutput.thinking.length} 字 | **生产状态变更**: 无（隔离模式）`,
        `- **说明**: 当前为精简无剧情结构版，未包含具体创作草稿全文；请导出「完整研究版」查看完整创作成果与发送 Prompt。`,
        ``
      );
    }
  } else {
    // 5-link full_story traceability (Link 1: Creative Draft -> Link 2: Engineering Delivery -> Link 3: Parsed & Merged Layers -> Link 4: @D0 -> Link 5: Player Branches)
    if (isFullStory && traceSplit) {
      const sourceLabel =
        traceSplit.creativeDraftSource === "pre_delimiter"
          ? "分隔符前原文（===【导演便签】=== 之前）"
          : traceSplit.creativeDraftSource === "thinking_fallback"
            ? "思考链回落（Tool Armor / Thinking 通道）"
            : traceSplit.creativeDraftSource === "unsplit_full_output"
              ? "未检出三段分隔符（完整可见输出）"
              : "无（模型直接从分隔符起输出）";
      lines.push(
        `## 二、环节 1：可独立审阅的创作草稿 / 落盘前手记（供主创审阅，绝不进入 @D0）`,
        `- **提取来源**: ${sourceLabel} | **体量**: ${traceSplit.creativeDraftText.length} 字`,
        ``,
        traceSplit.creativeDraftText || "（空：本次返回未包含分隔符前的创作草稿或编剧手记）",
        ``,
        `## 三、环节 2：实际生产工程交付原文（三段自然分隔符）`,
        `- **首段命中**: ${traceSplit.firstDelimiterLabel ? `\`${traceSplit.firstDelimiterLabel}\`` : "未命中"} | **体量**: ${traceSplit.engineeringDeliveryText.length} 字`,
        "```text",
        traceSplit.engineeringDeliveryText || "（空：未检出三段式工程交付内容）",
        "```",
        ``
      );
    }

    if (record.stateDiff) {
      const d = record.stateDiff;
      if (isFullStory) {
        lines.push(
          `## 四、环节 3：解析与合并后的结构及各层职责落位（Before → After）`,
          `- **有效切口数**: ${d.sparksBeforeCount} → ${d.sparksAfterCount}（新增 ${d.sparksAdded.length} / 保留 ${d.sparksKeptIds.length} / 退场或淘汰 ${d.sparksRemovedOrExpiredIds.length}）`,
          `- **后台底牌**: ${d.backstageVaultChanged ? "已更新" : "沿用旧底牌"}（${d.backstageVaultLengthBefore} → ${d.backstageVaultLengthAfter} 字，连续沿用 ${d.consecutiveVaultKeepsBefore} → ${d.consecutiveVaultKeepsAfter} 盒）`,
          `- **漏斗状态**: ${d.funnelBefore} → ${d.funnelAfter}`,
          `- **时钟台账**: ${d.clocksBeforeCount} → ${d.clocksAfterCount}${d.clocksChanged.length > 0 ? `（${d.clocksChanged.join("；")}）` : ""}`,
          `- **硬底账 / 关系边界 / 微痕**: 硬底账 ${d.hardLedgersCountBefore}→${d.hardLedgersCountAfter} | 新增关系边界 ${d.relationNotesAdded} | 挂起微痕：${d.ambientTraceAfter || "无"}`,
          ``
        );
      } else {
        lines.push(
          `## 二、状态落盘结构变化（Before → After）`,
          `- **有效切口数**: ${d.sparksBeforeCount} → ${d.sparksAfterCount}（新增 ${d.sparksAdded.length} [${d.sparksAdded.map((s) => s.id).join(",") || "无"}] / 保留 ${d.sparksKeptIds.length} [${d.sparksKeptIds.join(",") || "无"}] / 退场或淘汰 ${d.sparksRemovedOrExpiredIds.length} [${d.sparksRemovedOrExpiredIds.join(",") || "无"}]）`,
          `- **后台底牌**: ${d.backstageVaultChanged ? "已更新" : "沿用旧底牌"}（${d.backstageVaultLengthBefore} → ${d.backstageVaultLengthAfter} 字，连续沿用 ${d.consecutiveVaultKeepsBefore} → ${d.consecutiveVaultKeepsAfter} 盒）`,
          `- **导演便签 / 台前风向变动**: directorPitch=${d.directorPitchChanged ? "changed" : "unchanged"} | onstageDirection=${d.onstageDirectionChanged ? "changed" : "unchanged"}`,
          `- **漏斗状态模式**: \`${extractFunnelModeOnly(d.funnelBefore)}\` → \`${extractFunnelModeOnly(d.funnelAfter)}\``,
          `- **时钟台账**: ${d.clocksBeforeCount} → ${d.clocksAfterCount}（发生变动 ${d.clocksChanged.length} 项）`,
          `- **硬底账 / 关系边界 / 微痕**: 硬底账 ${d.hardLedgersCountBefore}→${d.hardLedgersCountAfter} | 新增关系边界 ${d.relationNotesAdded} | 挂起微痕：${d.ambientTraceAfter ? "有（1 条，正文已省略）" : "无"}`,
          ``
        );
      }
    } else {
      lines.push(
        isFullStory
          ? `## 四、环节 3：失败现场保留（未执行或未接受状态落盘）`
          : `## 二、失败现场保留（未执行或未接受状态落盘）`,
        `- **错误类别**: \`${record.errorKind || "unknown"}\``,
        isFullStory
          ? `- **错误说明**: ${record.errorReason || "无"}`
          : `- **错误说明**: 长度 ${(record.errorReason || "").length} 字（无剧情结构版不回显原始响应摘录，详情见完整研究版）`,
        `- **落盘声明**: 本次调用未成功落盘，因此不存在合并后状态或 @D0 编译结果。`,
        ``
      );
    }
  }

  if (record.parsedPayload) {
    const p = record.parsedPayload;
    const sparks = Array.isArray(p.sparks) ? p.sparks : [];
    if (isFullStory) {
      const layers = buildDeliveryLayerBreakdown(p, record.stateAfter);
      lines.push(
        `### 各层职责落位对照（排查跨栏重复强化）`,
        `- **导演便签**: ${p.director_pitch || "（无）"}`,
        `- **当期台前风向（场域气压）**: ${p.onstage_direction || "（无）"}`,
        `- **① 长期客观规则（世界重力）**: ${layers?.worldGravity || "（空）"}`,
        `- **② 跨场关系基线（关系与分寸）**: ${layers?.relationBaseline || "（空）"}`,
        `- **②b 角色权限与分寸（[权限与分寸]）**: ${
          layers && layers.permissionNotes.length > 0
            ? layers.permissionNotes.map((r) => `${r.target}：${r.note}`).join("；")
            : "（无）"
        }`,
        `- **③ 当下临时策略与局势边界（[硬底账] 活跃条目 ${layers?.activeHardLedgers.length || 0}）**:`,
        ...(layers && layers.activeHardLedgers.length > 0
          ? layers.activeHardLedgers.map(
              (l) =>
                `  - [${l.id}｜${l.title}｜${l.onstageMuted ? "暂隐（仅后台保活）" : "在场（注入台前）"}] 台前边界：${l.onstageBoundary || "（无）"}${l.exchangeDoor ? `｜交换口：${l.exchangeDoor}` : ""}${l.invalidationCondition ? `｜失效条件：${l.invalidationCondition}` : ""}`
            )
          : [`  - （无活跃硬底账）`]),
        `- **④ 眼前可演切口与当下姿态（共 ${layers?.sparksWithStance.length ?? sparks.length} 张）**:`,
        ...(layers && layers.sparksWithStance.length > 0
          ? layers.sparksWithStance.map(
              (s) =>
                `  - [${s.id} · ${s.sourceType} · ${s.urgency}] ${s.onstageSpark}${s.triggerHint ? `（时机：${s.triggerHint}）` : ""}${s.characterStance ? `｜角色当下态度：${s.characterStance}` : ""}`
            )
          : sparks.length > 0
            ? sparks.map(
                (s) =>
                  `  - [${s.id || "?"} · ${s.sourceType || "plot"} · ${s.urgency || "casual"}] ${s.onstage_spark}${s.trigger_hint ? `（时机：${s.trigger_hint}）` : ""}${s.character_stance ? `｜角色当下态度：${s.character_stance}` : ""}`
              )
            : [`  - （空）`]),
        `- **挂起微痕**: ${layers?.ambientTrace || "（无）"}`,
        ...(p.backstage_vault
          ? [`- **后台底牌原文（物理隔离，不进 @D0）**:`, "```text", p.backstage_vault, "```"]
          : []),
        ``
      );
    } else {
      lines.push(
        `## 三、解析产出结构摘要（无剧情文本）`,
        `- **字段体量**: director_pitch=${p.director_pitch ? `${p.director_pitch.length}字` : "0字"} | onstage_direction=${p.onstage_direction ? `${p.onstage_direction.length}字` : "0字"} | backstage_vault=${p.backstage_vault ? `${p.backstage_vault.length}字` : "沿用/0字"}`,
        `- **解析切口结构 (${sparks.length} 张，不含剧情正文)**:`,
        ...(sparks.length > 0
          ? sparks.map(
              (s) =>
                `  - \`${s.id || "?"}\` | sourceType=\`${s.sourceType || "plot"}\` | urgency=\`${s.urgency || "casual"}\` | sparkChars=${(s.onstage_spark || "").length} | triggerHintChars=${(s.trigger_hint || "").length}`
            )
          : [`  - （空）`]),
        ``
      );
    }
  }

  if (record.defaultD0Preview) {
    const d0 = record.defaultD0Preview;
    if (isFullStory) {
      lines.push(
        `## 五、环节 4：最终默认合盘后 @D0 台前编译预览（未代入下一轮玩家输入）`,
        `> ${d0.adoptionDisclaimer}`,
        `- **stageMode**: \`${d0.stageMode}\` | **有效推力**: \`${d0.effectivePressure}\` | **入选切口**: ${d0.selectedSparkIds.join("、") || "（无）"} | **抑制原因**: ${d0.suppressionReasons.join("、") || "无"}`,
        ...(d0.suppressedSparks.length > 0
          ? [
              `- **被抑制/候场切口**:`,
              ...d0.suppressedSparks.map((s) => `  - \`${s.id}\`：${s.reason}`),
            ]
          : []),
        "```xml",
        d0.d0Text || "（本轮留白，无 @D0 注入）",
        "```",
        ``
      );
    } else {
      lines.push(
        `## 四、默认合盘后 @D0 编译结构摘要（无剧情文本）`,
        `> ${d0.adoptionDisclaimer}`,
        `- **stageMode**: \`${d0.stageMode}\` | **有效推力**: \`${d0.effectivePressure}\` | **@D0 总字数**: ${d0.d0Text.length} 字 | **微痕**: ${d0.stagedTraceId ? `\`${d0.stagedTraceId}\`` : "无"}`,
        `- **入选切口 ID**: ${d0.selectedSparkIds.join("、") || "（无）"} | **计划切口 ID**: ${d0.plannedSparkIds.join("、") || "（无）"} | **抑制标记**: ${d0.suppressionReasons.join("、") || "无"}`,
        ...(d0.suppressedSparks.length > 0
          ? [
              `- **被抑制/候场切口归因**:`,
              ...d0.suppressedSparks.map(
                (s) => `  - \`${s.id}\` (${s.sourceType}/${s.urgency})：${s.reason}`
              ),
            ]
          : []),
        ``
      );
    }
  }

  const branches = options.branchPreviews || [];
  if (branches.length > 0) {
    lines.push(
      isFullStory
        ? `## 六、环节 5：自然玩家输入分支 @D0 离线编译结果（0 次额外模型调用）`
        : `## 五、玩家输入分支 @D0 编译结构摘要（0 次额外模型调用 · 无剧情文本）`
    );
    for (let i = 0; i < branches.length; i++) {
      const b = branches[i];
      if (isFullStory) {
        lines.push(
          `### 分支 ${i + 1}：${b.playerInput}`,
          `> ${b.adoptionDisclaimer}`,
          `- **显式导演指令**: ${b.hasExplicitDirectorNote ? "是" : "否"} | **显式 OOC 推进覆盖**: ${b.detectedStrongOocOverride ? "是" : "否"} | **stageMode**: \`${b.stageMode}\` | **推力**: \`${b.effectivePressure}\``,
          `- **入选切口**: ${b.selectedSparkIds.join("、") || "（无）"} | **抑制原因**: ${b.suppressionReasons.join("、") || "无"}`,
          ...(b.suppressedSparks.length > 0
            ? [
                `- **被抑制/候场切口**:`,
                ...b.suppressedSparks.map((s) => `  - \`${s.id}\`：${s.reason}`),
              ]
            : []),
          "```xml",
          b.d0Text || "（本轮留白，无 @D0 注入）",
          "```",
          ``
        );
      } else {
        lines.push(
          `### 分支 ${i + 1}（输入长度 ${b.playerInput.length} 字，输入原文已省略）`,
          `> ${b.adoptionDisclaimer}`,
          `- **显式导演指令**: ${b.hasExplicitDirectorNote ? "是" : "否"} | **强动作/OOC 推进**: ${b.detectedStrongOocOverride ? "是" : "否"} | **stageMode**: \`${b.stageMode}\` | **推力**: \`${b.effectivePressure}\` | **@D0 总字数**: ${b.d0Text.length} 字`,
          `- **入选切口 ID**: ${b.selectedSparkIds.join("、") || "（无）"} | **抑制标记**: ${b.suppressionReasons.join("、") || "无"}`,
          ...(b.suppressedSparks.length > 0
            ? [
                `- **被抑制/候场切口归因**:`,
                ...b.suppressedSparks.map(
                  (s) => `  - \`${s.id}\` (${s.sourceType}/${s.urgency})：${s.reason}`
                ),
              ]
            : []),
          ``
        );
      }
    }
  } else if (isFullStory && !isPureCreative && record.commitStatus === "committed") {
    lines.push(
      `## 六、环节 5：自然玩家输入分支 @D0 离线编译结果（0 次额外模型调用）`,
      `- 本次导出尚未代入玩家输入分支；可在工作台「@D0 传导与玩家输入分支」页签中任选自然玩家回应（0 费用离线编译）后再导出即可完整附带。`,
      ``
    );
  }

  if (isFullStory) {
    lines.push(
      `## 附录 A：完整可见模型输出`,
      ...(record.rawOutput.thinking
        ? [`### 思考链 / 编剧思考`, "```text", record.rawOutput.thinking, "```", ``]
        : []),
      `### 原始可见返回`,
      "```text",
      record.rawOutput.rawText || record.rawOutput.cleanText || "（空）",
      "```",
      ``,
      `## 附录 B：发送给 Brain 的完整 Prompt`,
      `- **实际采用版本**: \`${promptVariant}\`（${promptVariantLabel}）｜**Prompt 指纹**: \`${promptSha256}\``,
      `### System Prompt (${record.prompts.systemChars} 字)`,
      "```text",
      record.prompts.systemPrompt,
      "```",
      `### User Prompt (${record.prompts.userChars} 字)`,
      "```text",
      record.prompts.userPrompt,
      "```",
      ``
    );
  } else {
    lines.push(
      `## 附录：无剧情结构报告说明与体量统计`,
      `- **Prompt 版本与体量**: variant=\`${promptVariant}\`（${promptVariantLabel}） / sha256=\`${promptSha256}\` / system=${record.prompts.systemChars} 字 / user=${record.prompts.userChars} 字 / 估算 ${record.prompts.estPromptTokens} tokens`,
      `- **模型输出体量**: rawText=${record.rawOutput.rawText.length} 字 / cleanText=${record.rawOutput.cleanText.length} 字 / thinking=${record.rawOutput.thinking.length} 字 / jsonFallback=${record.rawOutput.parsedJsonFallbackUsed}`,
      `- **隐私边界声明**: 当前为默认**精简无剧情结构版**，不包含后台底牌、原始模型回复、玩家输入、切口正文、导演便签、台前风向或完整 @D0 原文；如需结合具体文学细节做深度复盘，请在工作台主动选择导出**完整研究版**（两版均已自动脱敏所有 API Key）。`,
      ``
    );
  }

  return redactSecrets(lines.join("\n"), secrets);
}
