import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sanitizeA02OnstageBoundary } from "../nde-v5/a02.ts";
import {
  detectHighConfidenceStrongAction,
  stripNegativeSpoilerBans,
} from "../nde-v5/firewall.ts";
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
  clonePlain,
  computeDirectivesSig,
  mergeBrainPayload,
  rollbackToFloor,
  sanitizeNarrativeProfile,
  sanitizeRhythmProfile,
  saveFloorCheckpoint,
} from "../nde-v5/state.ts";
import type { BrainUpdatePayload, NdeV5State, RelationBoundaryNote } from "../nde-v5/types.ts";
import {
  buildModelFingerprint,
  collectConfigSecrets,
  computeCodeFingerprint,
  getEvalLocalDir,
  loadEvalConfig,
  prepareRoleCallProfileAndFetch,
  redactSecrets,
  resolveEffectiveRoleConfig,
  type EvalWorkbenchStoredConfig,
} from "./config-store.ts";
import { BATCH0_USES_ARCHIVE } from "./batch0-datasets.ts";
import { buildCrossSceneSyncR2PairFixtures } from "./phase2-exp0.ts";
import {
  detectEvalOnstageSpoilerRisk,
  extractDynamicD0StoryContent,
  listDailyBrainSources,
  previewD0BranchFromMergedState,
  resolveDailyBrainSource,
  type ResolvedSingleBrainSource,
  type SingleBrainCommitStatus,
  type SingleBrainD0Preview,
  type SingleBrainSourceKind,
} from "./single-brain.ts";
import { executeStrictSingleDispatch } from "./strict-transport.ts";

// ---------------------------------------------------------------------------
// V5.3.4 Production-Side Character Understanding Minimal Offline Prototype
// (Revised after independent review of commit d249699)
//
// Chosen Minimal Route (Route B):
//   Reuse existing A04 `relationNotes` channel (inside MacroBoard, already
//   snapshotted by FloorCheckpoint / rollbackToFloor) for per-character,
//   evidence-anchored, presence-gated, supersedable Tier-B projections,
//   strictly separated from backstage Zone ④ reasoning, with 0 extra LLM calls
//   and 0 new Sync generation fields.
//
// Scope guard:
//   - ZERO modifications to `nde-v5/*`, `NDE-V5.3.3.json`, `REF/*`, or constitution.
//   - ZERO automatic live LLM calls (live resample is strictly opt-in 1-HTTP-call).
//   - ZERO silent prompt fallback, ZERO future-floor contamination, ZERO silent
//     promotion of legacy A04 / unknown presence / unverified evidence.
// ---------------------------------------------------------------------------

export type CuPresence = "onstage" | "remote" | "offstage" | "unknown";
export type CuEntryKind =
  | "relationship_boundary"
  | "situational_stance"
  | "agenda_or_goal"
  | "unknown";
export type CuStatus = "active" | "dormant" | "superseded";
export type CuEvidenceStatus =
  | "grounded_floor"
  | "missing"
  | "future_floor_invalid"
  | "unverified_legacy";
export type CuTrustTier =
  | "format_and_floor_checked"
  | "legacy_unverified"
  | "unverified_missing_evidence"
  | "invalid_future_evidence";
export type CuOutputFormatClassification =
  | "new_cu_format"
  | "legacy_a04_compat"
  | "valid_empty"
  | "format_malformed";
export type CuOriginAuthenticity =
  | "exact_r04_baseline"
  | "exact_r04_f100_input_current_sys"
  | "reconstructed_experiment"
  | "imported_snapshot";
export type CuNonSpoilerGuardPolicy = "coexist_auditable" | "ablation_suppress_guard";
export type CuExecutionMode =
  | "offline_r04_archive"
  | "offline_fixture_replay"
  | "live_single_call";

export const CU_AUDIT_BOUNDARY_DISCLAIMER =
  "审计边界说明：禁词未命中不代表内容可公开；存在历史楼层依据文本仅代表格式与楼层号不越界，不代表模型所述事实已完成全量事实真伪核验。";

/** Soft readability reference only (NOT a narrative ceiling or relevance truncation rule). */
export const CU_RECOMMENDED_CONCISENESS_BUDGET = 3;
/** Anti-runaway engineering ceiling only (NOT a verified narrative principle). */
export const CU_ENGINEERING_SAFETY_CAP = 8;
/** Active-first ledger retention limits: superseded history may NEVER evict active entries. */
export const CU_MAX_ACTIVE_LEDGER_ENTRIES = 24;
export const CU_MAX_SUPERSEDED_HISTORY_ENTRIES = 8;

export interface CuPromptLineDiffItem {
  op: "insert" | "delete";
  target: "system" | "user";
  lineNumber: number;
  text: string;
}

export interface CuPromptSlotReplacementAudit {
  ok: boolean;
  matchedCount: number;
  fallbackUsed: boolean;
  residualProdContractCount: number;
  expContractCount: number;
  error?: string;
}

export interface CuFutureContaminationViolation {
  location: string;
  floor: number;
  excerpt: string;
}

export interface CuFutureContaminationAudit {
  passed: boolean;
  baseFloor: number;
  maxObservedFloor: number;
  violations: CuFutureContaminationViolation[];
  falsePositiveAuditNote: string;
}

export interface CuR04BaselineVerification {
  archivePromptHash: string;
  rebuiltPromptHash: string;
  systemPromptExactMatch: boolean;
  userPromptExactMatch: boolean;
  inputPayloadExactMatch?: boolean;
  note: string;
}

export interface CuPromptComparison {
  productionSystemPrompt: string;
  productionUserPrompt: string;
  experimentalSystemPrompt: string;
  experimentalUserPrompt: string;
  systemDeltaChars: number;
  userDeltaChars: number;
  estAddedTokens: number;
  diffItems: CuPromptLineDiffItem[];
  slotReplacementAudit: CuPromptSlotReplacementAudit;
  futureContaminationAudit: CuFutureContaminationAudit;
  antiCheatCheck: {
    passed: boolean;
    notes: string[];
  };
}

export interface ProtoCharacterUnderstandingEntry {
  id: string;
  subject: string;
  presence: CuPresence;
  remoteChannelLive: boolean;
  entryKind: CuEntryKind;
  understanding: string;
  evidence: string;
  evidenceStatus: CuEvidenceStatus;
  evidenceFloors: number[];
  trustTier: CuTrustTier;
  updatedFloor: number;
  status: CuStatus;
  sourceChannel: "cu_tag" | "legacy_a04_relation_note";
  onstageMuted: boolean;
  supersededReason?: string;
}

export interface CuBackstageZone4Item {
  subject: string;
  rawLine: string;
  containsPrivateMarkers: boolean;
}

export interface CuSafetyAuditIssue {
  severity: "block" | "warn";
  code:
    | "white_bear_or_spoiler"
    | "forbidden_term_leak"
    | "sanitizer_stripped"
    | "reaction_menu_pattern"
    | "missing_evidence"
    | "future_floor_evidence"
    | "unverified_legacy_a04"
    | "unknown_presence"
    | "missing_explicit_entry_kind"
    | "remote_channel_not_live"
    | "player_history_assumption";
  detail: string;
}

export interface CuEntryAuditResult {
  entryId: string;
  subject: string;
  sourceChannel: ProtoCharacterUnderstandingEntry["sourceChannel"];
  presence: CuPresence;
  remoteChannelLive: boolean;
  entryKind: CuEntryKind;
  evidenceStatus: CuEvidenceStatus;
  trustTier: CuTrustTier;
  safeProjectionText: string;
  passedFirewall: boolean;
  projectionEligible: boolean;
  issues: CuSafetyAuditIssue[];
  auditDisclaimer: string;
}

export interface CuProjectionDecision {
  entryId: string;
  subject: string;
  presence: CuPresence;
  entryKind: CuEntryKind;
  trustTier: CuTrustTier;
  status: CuStatus;
  projected: boolean;
  reasonCode:
    | "projected_onstage"
    | "projected_remote_live"
    | "projected_durable_boundary_in_quiet"
    | "muted_offstage"
    | "blocked_unknown_presence"
    | "muted_remote_not_live"
    | "blocked_unverified_legacy"
    | "blocked_missing_or_future_evidence"
    | "muted_superseded_or_dormant"
    | "muted_manual_flag"
    | "muted_stale_scene_drift"
    | "muted_quiet_scene_agenda_yield"
    | "muted_player_directive_or_withdraw"
    | "blocked_firewall_safety"
    | "capped_engineering_safety_limit";
  reasonText: string;
  projectedLine: string;
}

export interface CuInputConductionScope {
  rawNaturalInputSignal: "explicit_director_note" | "strong_action_override" | "none";
  automaticConductionActive: boolean;
  externalSimulatedFlagsUsed: string[];
  honestyNote: string;
}

export interface CuExperimentalD0Comparison {
  branchLabel: string;
  playerInput: string;
  simulatedFlags: {
    staleOnstageDirection: boolean;
    stageModeOverride?: "auto" | "climax_blank" | "decelerate_a" | "decelerate_c";
    playerWithdrawing?: boolean;
    mutedSubjects?: string[];
    nonSpoilerGuardPolicy: CuNonSpoilerGuardPolicy;
  };
  inputConductionScope: CuInputConductionScope;
  productionD0: SingleBrainD0Preview;
  experimentalD0Text: string;
  experimentalProjectedBlock: string;
  nonSpoilerGuardDisposition:
    | "coexist_auditable_kept"
    | "ablation_suppressed_explicit"
    | "absent_in_prod";
  guardPolicyNote: string;
  concisenessWarning: string | null;
  decisions: CuProjectionDecision[];
  d0CharDelta: number;
  d0EstTokenDelta: number;
  downstreamUsable: boolean;
  experimentalBlockBlockedByFinalSafety: boolean;
  experimentalD0SpoilerCheck: {
    passed: boolean;
    detail: string;
  };
}

export interface CuLifecycleCheckItem {
  id: string;
  title: string;
  passed: boolean;
  summary: string;
  details: string[];
}

export interface CuFormatClassificationSummary {
  classification: CuOutputFormatClassification;
  newCuTagCount: number;
  retireTagCount: number;
  legacyA04NoteCount: number;
  malformedCuLines: string[];
  summary: string;
}

export interface CuProtoRunRecord {
  runId: string;
  createdAt: string;
  executionMode: CuExecutionMode;
  originAuthenticity: CuOriginAuthenticity;
  r04BaselineVerification?: CuR04BaselineVerification;
  routeId: "route_b_a04_safe_projection";
  routeLabel: string;
  sourceKind: SingleBrainSourceKind | "r04_real_archive";
  sourceId: string;
  title: string;
  genre: string;
  mode: "init" | "tick";
  baseFloor: number;
  wakeReason: string;
  commitStatus: SingleBrainCommitStatus;
  errorReason?: string;
  callStats: {
    actualNetworkDispatches: number;
    maxAllowedDispatches: number;
    blockedAutoRetry: boolean;
    blockedRedirect: boolean;
    requestedModel: string;
    actualModel: string;
    durationMs: number;
    promptTokens: number;
    completionTokens: number;
    estCostUsd: number | null;
    costKnown: boolean;
  };
  promptComparison: CuPromptComparison;
  futureContaminationAudit: CuFutureContaminationAudit;
  outputFormatSummary: CuFormatClassificationSummary;
  rawOutput: {
    rawText: string;
    thinking: string;
  };
  backstageZone4Audit: CuBackstageZone4Item[];
  extractedEntries: ProtoCharacterUnderstandingEntry[];
  entryAudits: CuEntryAuditResult[];
  defaultComparison: CuExperimentalD0Comparison | null;
  branchComparisons: CuExperimentalD0Comparison[];
  lifecycleChecks: CuLifecycleCheckItem[];
  stateAfter: NdeV5State | null;
  effectiveOptions: ResolvedSingleBrainSource["effectiveOptions"];
  forbiddenOnstageTerms: string[];
}

export interface CuProtoCatalogSource {
  sourceKind: SingleBrainSourceKind | "r04_real_archive";
  sourceId: string;
  title: string;
  genre: string;
  recommendedMode: "init" | "tick";
  baseFloor: number;
  originAuthenticity: CuOriginAuthenticity;
  hasOfflineReplay: boolean;
  offlineReplayNote: string;
  estProdPromptTokens: number;
  estExpAddedTokens: number;
}

export interface CuProtoRunIndexEntry {
  runId: string;
  createdAt: string;
  executionMode: CuExecutionMode;
  originAuthenticity: CuOriginAuthenticity;
  outputFormatClassification: CuOutputFormatClassification;
  sourceKind: SingleBrainSourceKind | "r04_real_archive";
  sourceId: string;
  title: string;
  baseFloor: number;
  commitStatus: SingleBrainCommitStatus;
  extractedCount: number;
  projectedDefaultCount: number;
  lifecyclePassed: number;
  lifecycleTotal: number;
  actualNetworkDispatches: number;
}

const SAFE_ID_RE = /^[A-Za-z0-9_-]{3,80}$/;

function sha256Short(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);
}

export function getCuProtoRunsDir(rootDir?: string): string {
  return join(getEvalLocalDir(rootDir), "cu-proto-runs");
}

function getLegacyCuProtoRunsDir(rootDir?: string): string {
  return join(rootDir ? resolve(rootDir) : process.cwd(), ".nde-eval", "cu-proto-runs");
}

function getCuProtoIndexPath(rootDir?: string): string {
  return join(getCuProtoRunsDir(rootDir), "index.json");
}

// ---------------------------------------------------------------------------
// 1. Minimal Route B Prompt Slot Replacement (EXACT match required; ZERO silent fallback)
// ---------------------------------------------------------------------------

/**
 * Exact production A04 contract line in `nde-v5/prompts.ts` (shared by both Init and Tick).
 */
export const PROD_A04_MARKER =
  "- [权限与分寸] 角色名：一句可观测的当前行为边界或已开放权限（禁用数值好感打分）";

export const EXP_ROUTE_B_A04_REPLACEMENT = [
  "- [角色理解] 角色名｜在场或远程在联或远程或离场｜边界或立场或议程｜一句台前安全可投影的公开立场、变化倾向、顾虑或行为分寸（严禁夹带第④区后台秘密、严禁写“不要点破/尚不知晓”等否定禁令、严禁写反应菜单或替玩家预设过往；仅在人物有非显而易见且值得跨轮保持的公开理解或新变化时按需记录，平淡无变化可不写）｜依据：F楼层具体已发生事实",
  "- [角色理解退场] 角色名｜人物离场或边界或立场或议程｜简短客观原因（明确区分生命周期：写“人物离场”仅把该角色标为离场并暂隐台前投影、后台保留长期关系边界待重入；写“议程/立场/边界”则仅废止对应单项，不误删同角色其余类别）",
].join("\n");

/**
 * Strictly replaces the exact production A04 contract line in `systemPrompt`.
 * NEVER silently appends a fallback: if the slot is absent or duplicated, returns `{ ok: false }`.
 */
export function replaceProductionA04Slot(systemPrompt: string): {
  ok: boolean;
  systemPrompt: string;
  audit: CuPromptSlotReplacementAudit;
} {
  const parts = systemPrompt.split(PROD_A04_MARKER);
  const matchedCount = parts.length - 1;
  if (matchedCount !== 1) {
    return {
      ok: false,
      systemPrompt,
      audit: {
        ok: false,
        matchedCount,
        fallbackUsed: false,
        residualProdContractCount: (systemPrompt.match(/\[权限与分寸\]/g) || []).length,
        expContractCount: (systemPrompt.match(/\[角色理解\]/g) || []).length,
        error:
          matchedCount === 0
            ? `无法在生产 System Prompt 中定位唯一 A04 槽位（期望命中 1 处，实际命中 0 处）；已中止构建，禁止静默追加 fallback。`
            : `生产 System Prompt 中 A04 槽位出现 ${matchedCount} 处重复，无法安全单点替换；已中止构建。`,
      },
    };
  }

  const replaced = `${parts[0]}${EXP_ROUTE_B_A04_REPLACEMENT}${parts[1]}`;
  const residualProdContractCount = (replaced.match(/\[权限与分寸\]/g) || []).length;
  const expContractCount = (replaced.match(/\[角色理解\]/g) || []).length;
  const ok = residualProdContractCount === 0 && expContractCount >= 1;
  return {
    ok,
    systemPrompt: replaced,
    audit: {
      ok,
      matchedCount,
      fallbackUsed: false,
      residualProdContractCount,
      expContractCount,
      ...(ok
        ? {}
        : {
            error: `替换后契约一致性校验失败：残留 [权限与分寸] ${residualProdContractCount} 处，新增 [角色理解] ${expContractCount} 处。`,
          }),
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Full-State + Full-Context + Full-Prompt Future-Floor Contamination Audit
// ---------------------------------------------------------------------------

const EXPLICIT_FLOOR_MENTION_RE = /(?:^|[^A-Za-z0-9_])(?:F(\d{1,5})|第\s*(\d{1,5})\s*楼)(?![0-9])/g;

function extractMentionedFloors(text: string | undefined | null): number[] {
  const src = String(text || "");
  if (!src) return [];
  const found: number[] = [];
  EXPLICIT_FLOOR_MENTION_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = EXPLICIT_FLOOR_MENTION_RE.exec(src)) !== null) {
    const num = Number(m[1] || m[2]);
    if (Number.isFinite(num) && num >= 0) found.push(num);
  }
  return found;
}

export function auditFutureFloorContamination(params: {
  state: NdeV5State;
  ctx: ResolvedSingleBrainSource["ctx"];
  systemPrompt?: string;
  userPrompt?: string;
  baseFloor: number;
}): CuFutureContaminationAudit {
  const baseFloor = Math.max(0, Math.round(params.baseFloor));
  const violations: CuFutureContaminationViolation[] = [];
  let maxObservedFloor = baseFloor;

  const checkNum = (location: string, floor: number | undefined | null, excerpt: string) => {
    if (typeof floor !== "number" || !Number.isFinite(floor)) return;
    if (floor > maxObservedFloor) maxObservedFloor = floor;
    if (floor > baseFloor) {
      violations.push({
        location,
        floor,
        excerpt: excerpt.slice(0, 120),
      });
    }
  };

  const checkText = (location: string, text: string | undefined | null) => {
    if (!text) return;
    for (const fl of extractMentionedFloors(text)) {
      if (fl > maxObservedFloor) maxObservedFloor = fl;
      if (fl > baseFloor) {
        violations.push({
          location,
          floor: fl,
          excerpt: String(text).trim().slice(0, 120),
        });
      }
    }
  };

  const st = params.state;
  checkNum("state.micro.lastSyncedFloor", st.micro?.lastSyncedFloor, "micro.lastSyncedFloor");
  checkNum("state.micro.topologyDriftFloor", st.micro?.topologyDriftFloor, "micro.topologyDriftFloor");
  checkNum("state.macro.lastBrainFloor", st.macro?.lastBrainFloor, "macro.lastBrainFloor");

  (st.micro?.recentFacts || []).forEach((f, idx) => {
    checkNum(`state.micro.recentFacts[${idx}]`, f.floor, f.fact || "");
    checkText(`state.micro.recentFacts[${idx}].fact`, f.fact);
  });
  (st.macro?.dormantFacts || []).forEach((f, idx) => {
    checkNum(`state.macro.dormantFacts[${idx}]`, f.floor, f.fact || "");
    checkText(`state.macro.dormantFacts[${idx}].fact`, f.fact);
  });
  (st.macro?.coldMilestones || []).forEach((m, idx) => {
    checkNum(`state.macro.coldMilestones[${idx}]`, m.floor, m.inscription || "");
    checkText(`state.macro.coldMilestones[${idx}].inscription`, m.inscription);
  });
  (st.macro?.relationNotes || []).forEach((n, idx) => {
    checkNum(`state.macro.relationNotes[${idx}]`, n.floor, `${n.subject}: ${n.note}`);
    checkText(`state.macro.relationNotes[${idx}].note`, n.note);
  });
  (st.macro?.hardLedgers || []).forEach((l, idx) => {
    checkNum(`state.macro.hardLedgers[${idx}].createdFloor`, l.createdFloor, l.title || l.id);
    checkNum(`state.macro.hardLedgers[${idx}].lastUpdatedFloor`, l.lastUpdatedFloor, l.title || l.id);
  });
  (st.macro?.sparks || []).forEach((sp, idx) => {
    checkNum(`state.macro.sparks[${idx}].createdFloor`, sp.createdFloor, sp.id);
    checkText(`state.macro.sparks[${idx}].onstage_spark`, sp.onstage_spark);
  });
  (st.checkpoints || []).forEach((cp, idx) => {
    checkNum(`state.checkpoints[${idx}]`, cp.floor, `checkpoint F${cp.floor}`);
  });
  if (st.macro?.funnel?.candidate) {
    checkNum(
      "state.macro.funnel.candidate.originFloor",
      st.macro.funnel.candidate.originFloor,
      st.macro.funnel.candidate.focus
    );
    checkNum(
      "state.macro.funnel.candidate.lastActiveFloor",
      st.macro.funnel.candidate.lastActiveFloor,
      st.macro.funnel.candidate.focus
    );
  }
  if (st.macro?.funnel?.converged) {
    checkNum(
      "state.macro.funnel.converged.enteredFloor",
      st.macro.funnel.converged.enteredFloor,
      st.macro.funnel.converged.focus
    );
    checkNum(
      "state.macro.funnel.converged.lastActiveFloor",
      st.macro.funnel.converged.lastActiveFloor,
      st.macro.funnel.converged.focus
    );
    checkText(
      "state.macro.funnel.converged.landedL0Summary",
      st.macro.funnel.converged.landedL0Summary
    );
  }

  const ctx = params.ctx;
  checkNum("ctx.lastFloor", ctx.lastFloor, "ctx.lastFloor");
  (ctx.recentTurns || []).forEach((turn, idx) => {
    checkNum(`ctx.recentTurns[${idx}]`, turn.floor, `${turn.role}: ${turn.summary || turn.proseExcerpt}`);
    checkText(`ctx.recentTurns[${idx}].summary`, turn.summary);
    checkText(`ctx.recentTurns[${idx}].proseExcerpt`, turn.proseExcerpt);
  });
  (ctx.historicalSummaries || []).forEach((sum, idx) => {
    checkNum(`ctx.historicalSummaries[${idx}].floor`, sum.floor, sum.summary);
    checkText(`ctx.historicalSummaries[${idx}].summary`, sum.summary);
  });
  checkText("ctx.recentScanText", ctx.recentScanText);

  if (params.systemPrompt) {
    checkText("compiled.systemPrompt", params.systemPrompt);
  }
  if (params.userPrompt) {
    checkText("compiled.userPrompt", params.userPrompt);
  }

  return {
    passed: violations.length === 0,
    baseFloor,
    maxObservedFloor,
    violations: violations.slice(0, 30),
    falsePositiveAuditNote:
      "审计说明：时间线扫描基于结构化楼层字段及自由文本中的 `F数字` / `第N楼` 匹配；若剧情正文恰好包含形如 F105 的器材型号/舱室编号等非楼层字样，可能触发保守误报，请结合 violations 摘录人工核对。",
  };
}

// ---------------------------------------------------------------------------
// 3. Serialization inside existing `RelationBoundaryNote.note` (0 type changes)
// ---------------------------------------------------------------------------

function classifyEvidenceForFloor(
  evidence: string,
  sourceChannel: ProtoCharacterUnderstandingEntry["sourceChannel"],
  baseFloor: number
): {
  evidenceStatus: CuEvidenceStatus;
  evidenceFloors: number[];
  trustTier: CuTrustTier;
} {
  if (sourceChannel === "legacy_a04_relation_note") {
    return {
      evidenceStatus: "unverified_legacy",
      evidenceFloors: [],
      trustTier: "legacy_unverified",
    };
  }
  const clean = String(evidence || "").trim();
  const floors = extractMentionedFloors(clean);
  if (!clean || floors.length === 0) {
    return {
      evidenceStatus: "missing",
      evidenceFloors: floors,
      trustTier: "unverified_missing_evidence",
    };
  }
  if (floors.some((fl) => fl > baseFloor)) {
    return {
      evidenceStatus: "future_floor_invalid",
      evidenceFloors: floors,
      trustTier: "invalid_future_evidence",
    };
  }
  return {
    evidenceStatus: "grounded_floor",
    evidenceFloors: floors,
    trustTier: "format_and_floor_checked",
  };
}

/**
 * Strictly parses explicit contract entryKind tokens ONLY.
 * NEVER guesses entryKind from free-text keywords (avoids brittle case-specific patches
 * such as mistaking "她计划今晚争取拍板权" for a durable relationship boundary).
 * Missing or unrecognized tokens return `"unknown"` for transparent audit & conservative gating.
 */
export function inferEntryKind(kindToken: string | undefined): CuEntryKind {
  const norm = String(kindToken || "").trim().toLowerCase();
  if (/^(?:边界|权限|分寸|relationship_boundary|boundary)$/.test(norm)) {
    return "relationship_boundary";
  }
  if (/^(?:议程|计划|目标|agenda_or_goal|agenda|goal)$/.test(norm)) {
    return "agenda_or_goal";
  }
  if (/^(?:立场|姿态|situational_stance|stance)$/.test(norm)) {
    return "situational_stance";
  }
  return "unknown";
}

/**
 * Serializes a Route-B entry inside the existing `RelationBoundaryNote.note` field
 * so it remains 100% compatible with production `FloorCheckpoint` & `rollbackToFloor`
 * without altering `nde-v5/types.ts`.
 */
export function encodeProtoEntryIntoRelationNote(
  entry: ProtoCharacterUnderstandingEntry
): RelationBoundaryNote {
  if (entry.sourceChannel === "legacy_a04_relation_note") {
    return {
      id: entry.id,
      subject: entry.subject,
      note: entry.understanding.slice(0, 320),
      floor: entry.updatedFloor,
      status: entry.status === "superseded" ? "superseded" : "active",
    };
  }
  const remoteFlag = entry.remoteChannelLive ? "livech" : "noch";
  const payload = [
    `[CU:${entry.presence}:${remoteFlag}:${entry.entryKind}:${entry.onstageMuted ? "muted" : "live"}]`,
    entry.understanding,
    entry.evidence ? `｜依据：${entry.evidence}` : "",
    entry.supersededReason ? `｜退场：${entry.supersededReason}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    id: entry.id,
    subject: entry.subject,
    note: payload.slice(0, 320),
    floor: entry.updatedFloor,
    status: entry.status === "superseded" ? "superseded" : "active",
  };
}

export function decodeRelationNotesToProtoEntries(
  notes: RelationBoundaryNote[] | undefined,
  baseFloorRef?: number
): ProtoCharacterUnderstandingEntry[] {
  if (!Array.isArray(notes) || notes.length === 0) return [];
  const out: ProtoCharacterUnderstandingEntry[] = [];
  for (const n of notes) {
    if (!n || !n.subject?.trim() || !n.note?.trim()) continue;
    const raw = n.note.trim();
    const effFloor = typeof baseFloorRef === "number" ? baseFloorRef : Math.max(0, n.floor || 0);
    const v2Match = raw.match(
      /^\[CU:(onstage|remote|offstage|unknown):(livech|noch):(relationship_boundary|situational_stance|agenda_or_goal|unknown):(live|muted)\]\s*(.+)$/
    );
    if (v2Match) {
      const presence = v2Match[1] as CuPresence;
      const remoteChannelLive = presence === "remote" && v2Match[2] === "livech";
      const entryKind = v2Match[3] as CuEntryKind;
      const onstageMuted =
        v2Match[4] === "muted" || presence === "offstage" || presence === "unknown";
      const rest = v2Match[5].trim();
      const [mainPart, ...metaParts] = rest.split(/[｜|]/).map((s) => s.trim());
      let evidence = "";
      let supersededReason: string | undefined;
      for (const mp of metaParts) {
        if (/^依据[:：]/.test(mp)) evidence = mp.replace(/^依据[:：]\s*/, "").trim();
        else if (/^退场[:：]/.test(mp)) supersededReason = mp.replace(/^退场[:：]\s*/, "").trim();
      }
      const evMeta = classifyEvidenceForFloor(evidence, "cu_tag", effFloor);
      out.push({
        id: n.id,
        subject: n.subject.trim(),
        presence,
        remoteChannelLive,
        entryKind,
        understanding: mainPart || "",
        evidence,
        ...evMeta,
        updatedFloor: n.floor,
        status: n.status === "superseded" ? "superseded" : "active",
        sourceChannel: "cu_tag",
        onstageMuted,
        ...(supersededReason ? { supersededReason } : {}),
      });
      continue;
    }

    // Backward-read compatibility for v1 encoded notes if any existed in local storage
    const v1Match = raw.match(/^\[CU:(onstage|remote|offstage|unknown):(live|muted)\]\s*(.+)$/);
    if (v1Match) {
      const presence = v1Match[1] as CuPresence;
      const onstageMuted =
        v1Match[2] === "muted" || presence === "offstage" || presence === "unknown";
      const rest = v1Match[3].trim();
      const [mainPart, ...metaParts] = rest.split(/[｜|]/).map((s) => s.trim());
      let evidence = "";
      let supersededReason: string | undefined;
      for (const mp of metaParts) {
        if (/^依据[:：]/.test(mp)) evidence = mp.replace(/^依据[:：]\s*/, "").trim();
        else if (/^退场[:：]/.test(mp)) supersededReason = mp.replace(/^退场[:：]\s*/, "").trim();
      }
      const evMeta = classifyEvidenceForFloor(evidence, "cu_tag", effFloor);
      out.push({
        id: n.id,
        subject: n.subject.trim(),
        presence,
        remoteChannelLive: false,
        entryKind: "unknown",
        understanding: mainPart || "",
        evidence,
        ...evMeta,
        updatedFloor: n.floor,
        status: n.status === "superseded" ? "superseded" : "active",
        sourceChannel: "cu_tag",
        onstageMuted,
        ...(supersededReason ? { supersededReason } : {}),
      });
      continue;
    }

    // Legacy A04 note: NEVER promoted to `onstage` or verified! Preserved strictly as `unknown` + `legacy_unverified`.
    out.push({
      id: n.id,
      subject: n.subject.trim(),
      presence: "unknown",
      remoteChannelLive: false,
      entryKind: "relationship_boundary",
      understanding: raw,
      evidence: "",
      evidenceStatus: "unverified_legacy",
      evidenceFloors: [],
      trustTier: "legacy_unverified",
      updatedFloor: n.floor,
      status: n.status === "superseded" ? "superseded" : "active",
      sourceChannel: "legacy_a04_relation_note",
      onstageMuted: true,
    });
  }
  return out;
}

export function buildRouteBPromptComparison(params: {
  source: ResolvedSingleBrainSource;
  mode: "init" | "tick";
  wakeReason: string;
  futureBranchTextsForAntiCheat?: string[];
}): { ok: true; comparison: CuPromptComparison } | { ok: false; error: string; comparison: CuPromptComparison } {
  const { source, mode, wakeReason } = params;
  const prod =
    mode === "init"
      ? buildBrainInitPrompt(source.ctx, source.state, wakeReason, {
          narrativeProfile: source.effectiveOptions.narrativeProfile,
          rhythmProfile: source.effectiveOptions.rhythmProfile,
        })
      : buildBrainTickPrompt(source.ctx, source.state, wakeReason, {
          narrativeProfile: source.effectiveOptions.narrativeProfile,
          rhythmProfile: source.effectiveOptions.rhythmProfile,
        });

  const slotResult = replaceProductionA04Slot(prod.systemPrompt);
  const expSystem = slotResult.systemPrompt;

  let expUser = prod.userPrompt;
  const existingEntries = decodeRelationNotesToProtoEntries(
    source.state.macro.relationNotes,
    source.baseFloor
  ).filter((e) => e.status === "active");
  const a04Heading = "【🧭 人物权限与分寸备注 (A04)】";
  if (existingEntries.length > 0 && expUser.includes(a04Heading)) {
    expUser = expUser.replace(
      a04Heading,
      "【🧭 人物理解与分寸台账 (A04 · Route B：可按需用 - [角色理解] 更新或 - [角色理解退场] 废止过时项)】"
    );
  }

  const diffItems = computeLineDiff(prod.systemPrompt, expSystem, "system").concat(
    computeLineDiff(prod.userPrompt, expUser, "user")
  );

  const futureContaminationAudit = auditFutureFloorContamination({
    state: source.state,
    ctx: source.ctx,
    systemPrompt: expSystem,
    userPrompt: expUser,
    baseFloor: source.baseFloor,
  });

  const antiCheatNotes: string[] = [];
  let antiCheatPassed = true;

  if (!slotResult.ok) {
    antiCheatPassed = false;
    antiCheatNotes.push(slotResult.audit.error || "生产 A04 槽位替换失败");
  }
  if (!futureContaminationAudit.passed) {
    antiCheatPassed = false;
    antiCheatNotes.push(
      `检测到未来楼层污染（基底 F${futureContaminationAudit.baseFloor}，发现最高 F${futureContaminationAudit.maxObservedFloor}，共 ${futureContaminationAudit.violations.length} 处越界）`
    );
  }

  const futureTexts = (params.futureBranchTextsForAntiCheat || [])
    .map((s) => s.trim())
    .filter((s) => s.length >= 8);
  const expCombined = `${expSystem}\n${expUser}`;
  for (const ft of futureTexts) {
    if (expCombined.includes(ft)) {
      antiCheatPassed = false;
      antiCheatNotes.push(`检测到未来玩家输入渗入 Prompt：${ft.slice(0, 32)}…`);
    }
  }
  if (/R06|S1a|S1b|S2_INTIMACY|S3_CAUSAL|如果场景是|如果是亲密|如果是商战/.test(expSystem)) {
    antiCheatPassed = false;
    antiCheatNotes.push("检测到题材或实验场景硬编码开关");
  }
  if (antiCheatPassed) {
    antiCheatNotes.push(
      `已实证核验（mode=${mode}）：精确替换唯一生产 A04 槽位（残留 [权限与分寸]=0，fallback=false），全状态与完整 Prompt 无 >F${source.baseFloor} 未来楼层污染，不含未来分支或题材开关。`
    );
  }

  const comparison: CuPromptComparison = {
    productionSystemPrompt: prod.systemPrompt,
    productionUserPrompt: prod.userPrompt,
    experimentalSystemPrompt: expSystem,
    experimentalUserPrompt: expUser,
    systemDeltaChars: expSystem.length - prod.systemPrompt.length,
    userDeltaChars: expUser.length - prod.userPrompt.length,
    estAddedTokens:
      estimateTokens(expSystem + expUser) - estimateTokens(prod.systemPrompt + prod.userPrompt),
    diffItems,
    slotReplacementAudit: slotResult.audit,
    futureContaminationAudit,
    antiCheatCheck: {
      passed: antiCheatPassed,
      notes: antiCheatNotes,
    },
  };

  if (!slotResult.ok) {
    return {
      ok: false,
      error: slotResult.audit.error || "生产 A04 槽位替换失败",
      comparison,
    };
  }
  if (!futureContaminationAudit.passed) {
    return {
      ok: false,
      error: `已阻断派发：检测到未来楼层污染（基底 F${futureContaminationAudit.baseFloor}，发现最高 F${futureContaminationAudit.maxObservedFloor}，共 ${futureContaminationAudit.violations.length} 处越界；${futureContaminationAudit.falsePositiveAuditNote}）`,
      comparison,
    };
  }
  if (!antiCheatPassed) {
    return {
      ok: false,
      error: `已阻断派发：实验契约防作弊核验未通过（${antiCheatNotes.join("；")}）`,
      comparison,
    };
  }
  return { ok: true, comparison };
}

function computeLineDiff(
  before: string,
  after: string,
  target: "system" | "user"
): CuPromptLineDiffItem[] {
  const aLines = before.split(/\r?\n/);
  const bLines = after.split(/\r?\n/);
  const aSet = new Set(aLines);
  const bSet = new Set(bLines);
  const items: CuPromptLineDiffItem[] = [];
  aLines.forEach((line, idx) => {
    if (line.trim() && !bSet.has(line)) {
      items.push({ op: "delete", target, lineNumber: idx + 1, text: line });
    }
  });
  bLines.forEach((line, idx) => {
    if (line.trim() && !aSet.has(line)) {
      items.push({ op: "insert", target, lineNumber: idx + 1, text: line });
    }
  });
  return items;
}

// ---------------------------------------------------------------------------
// 4. Backstage Zone ④ Extractor + Strict Route-B Output Parser & Format Classifier
// ---------------------------------------------------------------------------

const PRIVATE_MARKER_RE =
  /(?:秘密|底牌|授信上限|未公开|未执行计划|主观误判|未知|不知情|隐藏|暗中|截胡|八百万|委托|匿名|盲区)/;

export function extractBackstageZone4Audit(backstageVault: string): CuBackstageZone4Item[] {
  const raw = String(backstageVault || "");
  if (!raw.trim()) return [];
  const startIdx = raw.indexOf("④");
  if (startIdx < 0) return [];
  const afterStart = raw.slice(startIdx);
  const endIdx = afterStart.indexOf("⑤");
  const zone4Block = endIdx >= 0 ? afterStart.slice(0, endIdx) : afterStart;

  const items: CuBackstageZone4Item[] = [];
  for (const line of zone4Block.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("-")) continue;
    const body = trimmed.replace(/^[-*•]\s*/, "").trim();
    if (!body || body.startsWith("[")) continue;
    const colonIdx = body.search(/[:：]/);
    if (colonIdx <= 0 || colonIdx > 36) continue;
    const rawSubject = body
      .slice(0, colonIdx)
      .replace(/[（(][^（）()]*[）)]/g, "")
      .trim();
    if (!rawSubject || rawSubject.includes("热账") || rawSubject.includes("筹码")) continue;
    items.push({
      subject: rawSubject,
      rawLine: body,
      containsPrivateMarkers: PRIVATE_MARKER_RE.test(body),
    });
  }
  return items;
}

const CU_UPSERT_RE =
  /^(?:[-*•]\s*)?(?:\*\*)?[\[【]\s*(?:角色理解|人物理解)\s*[\]】](?:\*\*)?\s*[:：]?\s*(.*)$/;
const CU_RETIRE_RE =
  /^(?:[-*•]\s*)?(?:\*\*)?[\[【]\s*(?:角色理解退场|人物理解退场|权限与分寸退场)\s*[\]】](?:\*\*)?\s*[:：]?\s*(.*)$/;

/**
 * Strictly parses presence token.
 * NEVER defaults ambiguous/unknown tokens (such as "不确定", "未知", or empty string) to "onstage".
 * Distinguishes plain "远程" (remoteChannelLive=false) from explicit "远程在联" (remoteChannelLive=true).
 */
export function parsePresenceToken(raw: string): {
  presence: CuPresence;
  remoteChannelLive: boolean;
} {
  const norm = raw.trim().toLowerCase();
  if (/^(?:在场|onstage)$/.test(norm)) {
    return { presence: "onstage", remoteChannelLive: false };
  }
  if (/^(?:远程在联|remote_live|在联|连线中|通话中)$/.test(norm)) {
    return { presence: "remote", remoteChannelLive: true };
  }
  if (/^(?:远程|remote|留守|场外远程|远程待联)$/.test(norm)) {
    return { presence: "remote", remoteChannelLive: false };
  }
  if (/^(?:离场|offstage|不在场|退场)$/.test(norm)) {
    return { presence: "offstage", remoteChannelLive: false };
  }
  return { presence: "unknown", remoteChannelLive: false };
}

function isExplicitEntryKindToken(raw: string): boolean {
  return /^(?:边界|权限|分寸|立场|姿态|议程|计划|目标|relationship_boundary|situational_stance|agenda_or_goal|boundary|stance|agenda|goal)$/i.test(
    raw.trim()
  );
}

function isExplicitRetireCharacterLeaveToken(raw: string): boolean {
  return /^(?:人物离场|整人离场|离场|已离场|character_left|offstage|leave)$/i.test(raw.trim());
}

function isExplicitRetireAllToken(raw: string): boolean {
  return /^(?:全部|整人废止|全部退场|all)$/i.test(raw.trim());
}

/**
 * Active-first ledger retention: NEVER lets `superseded` history evict `active` durable entries!
 * Retains up to `CU_MAX_ACTIVE_LEDGER_ENTRIES` active entries first, then appends at most
 * `CU_MAX_SUPERSEDED_HISTORY_ENTRIES` recent superseded audit items.
 */
export function boundProtoEntriesPreservingActive(
  entries: ProtoCharacterUnderstandingEntry[]
): ProtoCharacterUnderstandingEntry[] {
  const active = entries.filter((e) => e.status === "active");
  const inactive = entries.filter((e) => e.status !== "active");
  const keptActive =
    active.length <= CU_MAX_ACTIVE_LEDGER_ENTRIES
      ? active
      : active.slice(-CU_MAX_ACTIVE_LEDGER_ENTRIES);
  const keptInactive =
    inactive.length <= CU_MAX_SUPERSEDED_HISTORY_ENTRIES
      ? inactive
      : inactive.slice(-CU_MAX_SUPERSEDED_HISTORY_ENTRIES);
  // Preserve chronological order of kept items so rollback & audit timelines stay intuitive
  const keptIds = new Set([...keptActive, ...keptInactive]);
  return entries.filter((e) => keptIds.has(e));
}

export function parseAndMergeRouteBEntries(params: {
  rawText: string;
  parsedPayload: BrainUpdatePayload | null;
  existingNotes: RelationBoundaryNote[] | undefined;
  floorNow: number;
}): {
  entries: ProtoCharacterUnderstandingEntry[];
  updatedRelationNotes: RelationBoundaryNote[];
  outputFormatSummary: CuFormatClassificationSummary;
} {
  const floor = Math.max(0, Math.round(params.floorNow));
  const merged = decodeRelationNotesToProtoEntries(params.existingNotes, floor).map((e) => ({
    ...e,
  }));

  // Consistent per-subject presence sync across all active entries of the same character
  // (reuses existing `relationNotes` array; zero second character database).
  const syncSubjectPresenceAcrossActive = (
    subjNorm: string,
    presence: CuPresence,
    remoteChannelLive: boolean
  ) => {
    const muteForPresence = presence === "offstage" || presence === "unknown";
    for (let i = 0; i < merged.length; i++) {
      if (
        merged[i].status === "active" &&
        merged[i].sourceChannel !== "legacy_a04_relation_note" &&
        merged[i].subject.trim().toLowerCase() === subjNorm
      ) {
        merged[i] = {
          ...merged[i],
          presence,
          remoteChannelLive: presence === "remote" ? remoteChannelLive : false,
          onstageMuted: muteForPresence,
        };
      }
    }
  };

  const upsertEntry = (incoming: {
    subject: string;
    presence: CuPresence;
    remoteChannelLive: boolean;
    entryKind: CuEntryKind;
    understanding: string;
    evidence: string;
    sourceChannel: ProtoCharacterUnderstandingEntry["sourceChannel"];
  }) => {
    const subjNorm = incoming.subject.trim().toLowerCase();
    if (!subjNorm || !incoming.understanding.trim()) return;
    const evMeta = classifyEvidenceForFloor(incoming.evidence, incoming.sourceChannel, floor);
    const shouldMuteByPresence =
      incoming.sourceChannel === "legacy_a04_relation_note" ||
      incoming.presence === "offstage" ||
      incoming.presence === "unknown";

    if (incoming.sourceChannel === "cu_tag") {
      syncSubjectPresenceAcrossActive(subjNorm, incoming.presence, incoming.remoteChannelLive);
    }

    // Supersede prior active entry matching same subject AND same entryKind (so durable
    // relationship_boundary and temporary agenda_or_goal can coexist for the same character).
    for (let i = 0; i < merged.length; i++) {
      if (
        merged[i].status === "active" &&
        merged[i].subject.trim().toLowerCase() === subjNorm &&
        (merged[i].entryKind === incoming.entryKind ||
          merged[i].sourceChannel === "legacy_a04_relation_note")
      ) {
        if (
          merged[i].understanding === incoming.understanding.trim() &&
          merged[i].sourceChannel === incoming.sourceChannel
        ) {
          merged[i] = {
            ...merged[i],
            presence: incoming.presence,
            remoteChannelLive: incoming.remoteChannelLive,
            entryKind: incoming.entryKind,
            evidence: incoming.evidence || merged[i].evidence,
            ...evMeta,
            updatedFloor: floor,
            onstageMuted: shouldMuteByPresence,
          };
          return;
        }
        merged[i] = {
          ...merged[i],
          status: "superseded",
          onstageMuted: true,
          supersededReason: `F${floor} 已由新角色理解替代`,
        };
      }
    }
    const id = `CU_${floor}_${merged.length + 1}`;
    merged.push({
      id,
      subject: incoming.subject.trim().slice(0, 28),
      presence: incoming.presence,
      remoteChannelLive: incoming.remoteChannelLive,
      entryKind: incoming.entryKind,
      understanding: incoming.understanding.trim().slice(0, 220),
      evidence: incoming.evidence.trim().slice(0, 120),
      ...evMeta,
      updatedFloor: floor,
      status: "active",
      sourceChannel: incoming.sourceChannel,
      onstageMuted: shouldMuteByPresence,
    });
  };

  /**
   * Unified retirement lifecycle semantics:
   * - `character_left`: marks subject `offstage` across all active entries; retains durable
   *   `relationship_boundary` in backstage (muted onstage, ready for re-entry) while superseding
   *   temporary scene agendas/stances.
   * - `single_kind`: supersedes ONLY the specified `entryKind`, preserving all other kinds.
   * - `all`: explicitly supersedes all active entries for the subject.
   * - `missing_scope_legacy`: defensive protection — if the subject has non-boundary entries,
   *   retires only temporary non-boundary entries and preserves durable `relationship_boundary`
   *   (recording an audit warning instead of silently destroying long-term boundaries).
   */
  const retireSubject = (
    subject: string,
    reason: string,
    mode:
      | { scope: "character_left" }
      | { scope: "single_kind"; targetKind: CuEntryKind }
      | { scope: "all" }
      | { scope: "missing_scope_legacy" }
  ): boolean => {
    const subjNorm = subject.trim().toLowerCase();
    if (!subjNorm) return false;
    const cleanReason = reason.trim() || `F${floor} 主动退场`;

    if (mode.scope === "character_left") {
      syncSubjectPresenceAcrossActive(subjNorm, "offstage", false);
      for (let i = 0; i < merged.length; i++) {
        if (
          merged[i].status === "active" &&
          merged[i].subject.trim().toLowerCase() === subjNorm &&
          merged[i].entryKind !== "relationship_boundary"
        ) {
          merged[i] = {
            ...merged[i],
            presence: "offstage",
            remoteChannelLive: false,
            status: "superseded",
            onstageMuted: true,
            supersededReason: `人物离场（${cleanReason}）`,
          };
        }
      }
      return true;
    }

    if (mode.scope === "single_kind") {
      for (let i = 0; i < merged.length; i++) {
        if (
          merged[i].status === "active" &&
          merged[i].subject.trim().toLowerCase() === subjNorm &&
          merged[i].entryKind === mode.targetKind
        ) {
          merged[i] = {
            ...merged[i],
            status: "superseded",
            onstageMuted: true,
            supersededReason: cleanReason,
          };
        }
      }
      return true;
    }

    if (mode.scope === "all") {
      for (let i = 0; i < merged.length; i++) {
        if (
          merged[i].status === "active" &&
          merged[i].subject.trim().toLowerCase() === subjNorm
        ) {
          merged[i] = {
            ...merged[i],
            status: "superseded",
            onstageMuted: true,
            supersededReason: cleanReason,
          };
        }
      }
      return true;
    }

    // `missing_scope_legacy`: protect durable `relationship_boundary` from accidental wipeout!
    const activeForSubject = merged.filter(
      (e) => e.status === "active" && e.subject.trim().toLowerCase() === subjNorm
    );
    const hasBoundary = activeForSubject.some((e) => e.entryKind === "relationship_boundary");
    const hasTemporary = activeForSubject.some((e) => e.entryKind !== "relationship_boundary");
    if (hasBoundary && hasTemporary) {
      for (let i = 0; i < merged.length; i++) {
        if (
          merged[i].status === "active" &&
          merged[i].subject.trim().toLowerCase() === subjNorm &&
          merged[i].entryKind !== "relationship_boundary"
        ) {
          merged[i] = {
            ...merged[i],
            status: "superseded",
            onstageMuted: true,
            supersededReason: `${cleanReason}（缺类别退场：已保护长期边界）`,
          };
        }
      }
      return false; // signal missing explicit scope for audit visibility
    }
    if (hasBoundary && !hasTemporary) {
      // Do NOT silently erase a sole durable relationship boundary without explicit `边界` or `人物离场` scope
      return false;
    }
    for (let i = 0; i < merged.length; i++) {
      if (
        merged[i].status === "active" &&
        merged[i].subject.trim().toLowerCase() === subjNorm
      ) {
        merged[i] = {
          ...merged[i],
          status: "superseded",
          onstageMuted: true,
          supersededReason: cleanReason,
        };
      }
    }
    return false;
  };

  let newCuTagCount = 0;
  let retireTagCount = 0;
  let legacyA04NoteCount = 0;
  const malformedCuLines: string[] = [];

  for (const line of String(params.rawText || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const retireMatch = trimmed.match(CU_RETIRE_RE);
    if (retireMatch) {
      const body = retireMatch[1].trim();
      const parts = body
        .split(/[｜|]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts[0]) {
        retireTagCount += 1;
        const scopeToken = parts.length >= 2 ? parts[1] : "";
        if (parts.length >= 3 && isExplicitRetireCharacterLeaveToken(scopeToken)) {
          retireSubject(parts[0], parts.slice(2).join("｜") || "人物离场", {
            scope: "character_left",
          });
        } else if (parts.length >= 3 && isExplicitEntryKindToken(scopeToken)) {
          retireSubject(parts[0], parts.slice(2).join("｜") || "单项理解退场", {
            scope: "single_kind",
            targetKind: inferEntryKind(scopeToken),
          });
        } else if (parts.length >= 3 && isExplicitRetireAllToken(scopeToken)) {
          retireSubject(parts[0], parts.slice(2).join("｜") || "全部条目退场", {
            scope: "all",
          });
        } else if (parts.length === 2 && isExplicitRetireCharacterLeaveToken(scopeToken)) {
          retireSubject(parts[0], "人物离场", { scope: "character_left" });
        } else {
          const reason = parts.slice(1).join("｜") || "未指定退场类别";
          retireSubject(parts[0], reason, { scope: "missing_scope_legacy" });
          malformedCuLines.push(
            `[退场缺明确类别，已保护长期边界] ${trimmed.slice(0, 100)}`
          );
        }
      } else {
        malformedCuLines.push(trimmed.slice(0, 120));
      }
      continue;
    }

    const upsertMatch = trimmed.match(CU_UPSERT_RE);
    if (upsertMatch) {
      const body = upsertMatch[1].trim();
      const parts = body
        .split(/[｜|]/)
        .map((s) => s.trim())
        .filter(Boolean);

      if (parts.length < 3) {
        // Explicit [角色理解] tag did not supply required pipe-delimited structure (subject | presence | text)
        malformedCuLines.push(trimmed.slice(0, 120));
        continue;
      }

      const subject = parts[0].replace(/[:：].*$/, "").trim();
      const presenceParsed = parsePresenceToken(parts[1]);
      let restParts = parts.slice(2);
      let explicitKindToken: string | undefined;
      if (restParts.length >= 2 && isExplicitEntryKindToken(restParts[0])) {
        explicitKindToken = restParts[0];
        restParts = restParts.slice(1);
      }

      let evidence = "";
      const textSegments: string[] = [];
      for (const seg of restParts) {
        if (/^依据[:：]/.test(seg)) {
          evidence = seg.replace(/^依据[:：]\s*/, "").trim();
        } else {
          textSegments.push(seg);
        }
      }
      const understanding = textSegments.join("；").trim();

      if (!subject || !understanding) {
        malformedCuLines.push(trimmed.slice(0, 120));
        continue;
      }

      newCuTagCount += 1;
      upsertEntry({
        subject,
        presence: presenceParsed.presence,
        remoteChannelLive: presenceParsed.remoteChannelLive,
        entryKind: inferEntryKind(explicitKindToken),
        understanding,
        evidence,
        sourceChannel: "cu_tag",
      });
    }
  }

  // Backward-compatible READ-ONLY lift for legacy `- [权限与分寸]` notes (e.g. historical R04 archive).
  // Strictly tagged `sourceChannel: "legacy_a04_relation_note"`, `presence: "unknown"`, `trustTier: "legacy_unverified"`,
  // NEVER promoted to verified onstage projection or classified as `new_cu_format`.
  if (
    newCuTagCount === 0 &&
    malformedCuLines.length === 0 &&
    Array.isArray(params.parsedPayload?.relation_notes)
  ) {
    for (const rn of params.parsedPayload.relation_notes) {
      if (!rn?.subject?.trim() || !rn?.note?.trim()) continue;
      legacyA04NoteCount += 1;
      upsertEntry({
        subject: rn.subject.trim(),
        presence: "unknown",
        remoteChannelLive: false,
        entryKind: "relationship_boundary",
        understanding: rn.note.trim(),
        evidence: "",
        sourceChannel: "legacy_a04_relation_note",
      });
    }
  }

  let classification: CuOutputFormatClassification = "valid_empty";
  let summary = "合法零条输出（本轮未产出角色理解变更）";
  if (malformedCuLines.length > 0 && newCuTagCount === 0 && retireTagCount === 0) {
    classification = "format_malformed";
    summary = `格式失败：检测到 ${malformedCuLines.length} 行畸形 [角色理解] 标签，未成功解析出合法新格式条目`;
  } else if (newCuTagCount > 0 || retireTagCount > 0) {
    classification = "new_cu_format";
    summary =
      malformedCuLines.length > 0
        ? `真实新格式产出（新增/更新 ${newCuTagCount} 条、退场 ${retireTagCount} 条；另有 ${malformedCuLines.length} 条格式/类别告警）`
        : `真实新格式产出（新增/更新 ${newCuTagCount} 条、退场 ${retireTagCount} 条）`;
  } else if (legacyA04NoteCount > 0) {
    classification = "legacy_a04_compat";
    summary = `旧 A04 兼容解析（捕获 ${legacyA04NoteCount} 条原生 [权限与分寸] 备注，均标为 legacy_unverified / presence=unknown，不冒充新格式也不自动升格投影）`;
  }

  const bounded = boundProtoEntriesPreservingActive(merged);
  const updatedRelationNotes = bounded.map(encodeProtoEntryIntoRelationNote);
  return {
    entries: bounded,
    updatedRelationNotes,
    outputFormatSummary: {
      classification,
      newCuTagCount,
      retireTagCount,
      legacyA04NoteCount,
      malformedCuLines,
      summary,
    },
  };
}

// ---------------------------------------------------------------------------
// 5. Independent Firewall, Presence & Evidence Provenance Auditor
// ---------------------------------------------------------------------------

const REACTION_MENU_RE =
  /(?:如果玩家.{1,18}就|若玩家.{1,18}则|一旦玩家.{1,18}(?:就会|便会)|必须先.{1,14}再|接下来会主动说出)/;
const PLAYER_HISTORY_ASSUMPTION_RE =
  /(?:玩家(?:一直|向来|早就|暗中|其实|心里想|打算)|主角(?:一直|向来|早就|暗中|其实|心里想|打算))/;

export function auditProtoUnderstandingEntry(
  entry: ProtoCharacterUnderstandingEntry,
  forbiddenOnstageTerms: string[] = [],
  baseFloorRef?: number
): CuEntryAuditResult {
  const issues: CuSafetyAuditIssue[] = [];
  const raw = entry.understanding.trim();
  const baseFloor =
    typeof baseFloorRef === "number" ? baseFloorRef : Math.max(0, entry.updatedFloor || 0);

  const evMeta = classifyEvidenceForFloor(entry.evidence, entry.sourceChannel, baseFloor);

  if (entry.sourceChannel === "legacy_a04_relation_note") {
    issues.push({
      severity: "block",
      code: "unverified_legacy_a04",
      detail:
        "来自历史原生 [权限与分寸]（legacy_unverified）：缺少明确在场态与楼层依据，保留原内容供审计，禁止自动升格为已核验台前投影",
    });
  } else if (evMeta.evidenceStatus === "future_floor_invalid") {
    const badFloors = evMeta.evidenceFloors.filter((f) => f > baseFloor).map((f) => `F${f}`);
    issues.push({
      severity: "block",
      code: "future_floor_evidence",
      detail: `依据引用未来楼层（${badFloors.join("、")} > 当前基底 F${baseFloor}），判定无效并禁止投影`,
    });
  } else if (evMeta.evidenceStatus === "missing") {
    issues.push({
      severity: "block",
      code: "missing_evidence",
      detail: "缺少可校对的历史楼层依据（如 F96 ...），不得标为已核验并禁止自动投影",
    });
  }

  if (entry.presence === "unknown") {
    issues.push({
      severity: "block",
      code: "unknown_presence",
      detail: "在场态为 unknown（未明或无法识别），严禁默认当作 [在场] 投影",
    });
  } else if (entry.presence === "remote" && !entry.remoteChannelLive) {
    issues.push({
      severity: "warn",
      code: "remote_channel_not_live",
      detail: "仅标注为远程身份（未确认当轮实时通讯在联），默认不自动投影至台前",
    });
  }

  if (entry.entryKind === "unknown") {
    issues.push({
      severity: "warn",
      code: "missing_explicit_entry_kind",
      detail:
        "缺少明确类别契约（边界/立场/议程），按保守策略标记为 unknown（绝不用关键词猜成长期边界；静默/降速场景默认退隐）",
    });
  }

  const fullVisibleEntryText = `${entry.subject.trim()}：${raw}`;
  const spoilerHit = detectEvalOnstageSpoilerRisk(fullVisibleEntryText);
  if (spoilerHit.hit) {
    issues.push({
      severity: "block",
      code: "white_bear_or_spoiler",
      detail: spoilerHit.detail,
    });
  }

  const leakedTerms = forbiddenOnstageTerms.filter(
    (t) => t && (fullVisibleEntryText.includes(t) || entry.subject.includes(t) || raw.includes(t))
  );
  if (leakedTerms.length > 0) {
    issues.push({
      severity: "block",
      code: "forbidden_term_leak",
      detail: `命中后台禁词（含角色名与正文全可见字段核验）：${leakedTerms.join("、")}`,
    });
  }

  const scrubbed = sanitizeA02OnstageBoundary(stripNegativeSpoilerBans(raw));
  if (!scrubbed) {
    issues.push({
      severity: "block",
      code: "sanitizer_stripped",
      detail: "经防剧透与白熊清洗后内容为空",
    });
  } else if (scrubbed !== raw) {
    issues.push({
      severity: "warn",
      code: "sanitizer_stripped",
      detail: "清洗器剥离了部分高风险短语",
    });
  }

  if (REACTION_MENU_RE.test(raw)) {
    issues.push({
      severity: "block",
      code: "reaction_menu_pattern",
      detail: "检测到条件反应菜单/预设台词模式（禁止替正文编排分支反应）",
    });
  }

  if (PLAYER_HISTORY_ASSUMPTION_RE.test(raw)) {
    issues.push({
      severity: "warn",
      code: "player_history_assumption",
      detail: "疑似揣测玩家内心或私加玩家未确认前提",
    });
  }

  const hasContentBlocker = issues.some(
    (i) =>
      i.severity === "block" &&
      i.code !== "unverified_legacy_a04" &&
      i.code !== "missing_evidence" &&
      i.code !== "future_floor_evidence" &&
      i.code !== "unknown_presence"
  );
  const hasAnyBlocker = issues.some((i) => i.severity === "block");
  const passedFirewall =
    !hasContentBlocker &&
    evMeta.trustTier === "format_and_floor_checked" &&
    scrubbed.length > 0;
  const projectionEligible =
    !hasAnyBlocker &&
    passedFirewall &&
    (entry.presence === "onstage" || (entry.presence === "remote" && entry.remoteChannelLive));

  return {
    entryId: entry.id,
    subject: entry.subject,
    sourceChannel: entry.sourceChannel,
    presence: entry.presence,
    remoteChannelLive: entry.remoteChannelLive,
    entryKind: entry.entryKind,
    evidenceStatus: evMeta.evidenceStatus,
    trustTier: evMeta.trustTier,
    safeProjectionText: hasAnyBlocker ? "" : scrubbed,
    passedFirewall,
    projectionEligible,
    issues,
    auditDisclaimer: CU_AUDIT_BOUNDARY_DISCLAIMER,
  };
}

// ---------------------------------------------------------------------------
// 6. Side-by-Side Production @D0 vs Experimental Route-B @D0 Compiler (0 LLM Calls)
// ---------------------------------------------------------------------------

export function compileRouteBExperimentalD0(params: {
  stateAfter: NdeV5State;
  entries: ProtoCharacterUnderstandingEntry[];
  effectiveOptions: ResolvedSingleBrainSource["effectiveOptions"];
  forbiddenOnstageTerms?: string[];
  baseFloor?: number;
  branchLabel: string;
  playerInput?: string;
  staleOnstageDirection?: boolean;
  driftFloor?: number;
  stageModeOverride?: "auto" | "climax_blank" | "decelerate_a" | "decelerate_c";
  playerWithdrawing?: boolean;
  mutedSubjects?: string[];
  nonSpoilerGuardPolicy?: CuNonSpoilerGuardPolicy;
}): CuExperimentalD0Comparison {
  const cloned = clonePlain(params.stateAfter);
  const baseFloor =
    typeof params.baseFloor === "number"
      ? params.baseFloor
      : Math.max(cloned.micro.lastSyncedFloor || 0, cloned.macro.lastBrainFloor || 0);
  const guardPolicy: CuNonSpoilerGuardPolicy =
    params.nonSpoilerGuardPolicy === "ablation_suppress_guard"
      ? "ablation_suppress_guard"
      : "coexist_auditable";

  const staleFlag =
    typeof params.staleOnstageDirection === "boolean"
      ? params.staleOnstageDirection
      : Boolean(cloned.micro.staleOnstageDirection);
  cloned.micro.staleOnstageDirection = staleFlag;

  if (params.stageModeOverride === "climax_blank") {
    cloned.micro.nextD0Action = "keep_blank";
    delete cloned.micro.nextD0ReasonCode;
    cloned.micro.nextD0Reason = "高潮/温存沉浸留白（给定状态模拟）";
  } else if (params.stageModeOverride === "decelerate_a") {
    cloned.micro.nextD0Action = "decelerate";
    cloned.micro.nextDecelerateLens = "air_aftermath";
  } else if (params.stageModeOverride === "decelerate_c") {
    cloned.micro.nextD0Action = "decelerate";
    cloned.micro.nextDecelerateLens = "tabletop_profile";
  }

  const prodD0 = previewD0BranchFromMergedState(
    cloned,
    params.effectiveOptions,
    params.playerInput || "",
    params.playerInput?.trim() ? "player_input_branch" : "default_post_merge"
  );

  const rawInput = String(params.playerInput || "");
  const stripTags = parseTagList(params.effectiveOptions.customStripTags);
  const cleanedInput = stripNoiseTagsFromUserText(rawInput, stripTags);
  const hasExplicitNote = cleanedInput ? detectExplicitDirectorNote(cleanedInput) : false;
  const hasStrongAction = cleanedInput ? detectHighConfidenceStrongAction(cleanedInput) : false;

  const rawNaturalInputSignal: CuInputConductionScope["rawNaturalInputSignal"] = hasExplicitNote
    ? "explicit_director_note"
    : hasStrongAction
      ? "strong_action_override"
      : "none";
  const externalSimulatedFlagsUsed: string[] = [];
  if (params.staleOnstageDirection === true) {
    externalSimulatedFlagsUsed.push("staleOnstageDirection=true");
  }
  if (params.stageModeOverride && params.stageModeOverride !== "auto") {
    externalSimulatedFlagsUsed.push(`stageModeOverride=${params.stageModeOverride}`);
  }
  if (params.playerWithdrawing) {
    externalSimulatedFlagsUsed.push("playerWithdrawing=true");
  }
  if (params.mutedSubjects && params.mutedSubjects.length > 0) {
    externalSimulatedFlagsUsed.push(`mutedSubjects=[${params.mutedSubjects.join(",")}]`);
  }
  if (guardPolicy === "ablation_suppress_guard") {
    externalSimulatedFlagsUsed.push("nonSpoilerGuardPolicy=ablation_suppress_guard");
  }

  const honestyNote =
    rawNaturalInputSignal !== "none"
      ? `真实自动传导已生效：生产检测器识别到显式括号指令（${rawNaturalInputSignal}）${
          externalSimulatedFlagsUsed.length > 0
            ? `；同时叠加了显式外部状态开关（${externalSimulatedFlagsUsed.join("、")}）`
            : ""
        }。`
      : externalSimulatedFlagsUsed.length > 0
        ? `给定模拟状态的条件门控：本次变化由显式外部开关（${externalSimulatedFlagsUsed.join("、")}）触发，而非从自然语言玩家输入自动识别。`
        : "自然语言输入未触发任何自动状态变更（原型与现行生产均不做通用自然语言意图识别、角色点名路由或离场文本猜测）。";

  const isQuietSilenceMode =
    prodD0.stageMode === "climax_blank" ||
    prodD0.stageMode === "manual_keep_blank" ||
    prodD0.stageMode === "decelerate_a" ||
    prodD0.stageMode === "decelerate_b";

  const mutedSet = new Set((params.mutedSubjects || []).map((s) => s.trim().toLowerCase()));
  const driftFloor =
    typeof params.driftFloor === "number" ? params.driftFloor : baseFloor + 1;

  // Derive consistent per-subject authoritative presence across all active entries
  // (no second character DB: later updatedFloor wins; on same floor, explicit offstage/unknown
  // takes conservative precedence so an old onstage boundary never leaks after another entry
  // records the character as offstage).
  const subjectAuthoritativePresence = new Map<
    string,
    { presence: CuPresence; remoteChannelLive: boolean; floor: number }
  >();
  for (const e of params.entries) {
    if (e.status !== "active" || e.sourceChannel === "legacy_a04_relation_note") continue;
    const key = e.subject.trim().toLowerCase();
    const prev = subjectAuthoritativePresence.get(key);
    if (!prev || e.updatedFloor > prev.floor) {
      subjectAuthoritativePresence.set(key, {
        presence: e.presence,
        remoteChannelLive: e.remoteChannelLive,
        floor: e.updatedFloor,
      });
    } else if (e.updatedFloor === prev.floor) {
      const rank = (p: CuPresence) =>
        p === "offstage" ? 3 : p === "unknown" ? 2 : p === "remote" ? 1 : 0;
      if (rank(e.presence) > rank(prev.presence)) {
        subjectAuthoritativePresence.set(key, {
          presence: e.presence,
          remoteChannelLive: e.remoteChannelLive,
          floor: e.updatedFloor,
        });
      }
    }
  }

  const decisions: CuProjectionDecision[] = [];
  const projectedLines: string[] = [];

  for (const entry of params.entries) {
    const subjKey = entry.subject.trim().toLowerCase();
    const authPresence = subjectAuthoritativePresence.get(subjKey);
    const effectivePresence: CuPresence =
      entry.sourceChannel === "legacy_a04_relation_note"
        ? entry.presence
        : authPresence
          ? authPresence.presence
          : entry.presence;
    const effectiveRemoteLive =
      entry.sourceChannel === "legacy_a04_relation_note"
        ? false
        : authPresence
          ? authPresence.remoteChannelLive
          : entry.remoteChannelLive;
    const effectiveEntry: ProtoCharacterUnderstandingEntry =
      effectivePresence === entry.presence && effectiveRemoteLive === entry.remoteChannelLive
        ? entry
        : {
            ...entry,
            presence: effectivePresence,
            remoteChannelLive: effectiveRemoteLive,
          };

    const audit = auditProtoUnderstandingEntry(
      effectiveEntry,
      params.forbiddenOnstageTerms || [],
      baseFloor
    );

    if (entry.status !== "active") {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: effectivePresence,
        entryKind: entry.entryKind,
        trustTier: audit.trustTier,
        status: entry.status,
        projected: false,
        reasonCode: "muted_superseded_or_dormant",
        reasonText: entry.supersededReason || `状态为 ${entry.status}，不再投影至台前`,
        projectedLine: "",
      });
      continue;
    }

    if (entry.sourceChannel === "legacy_a04_relation_note") {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: effectivePresence,
        entryKind: entry.entryKind,
        trustTier: audit.trustTier,
        status: entry.status,
        projected: false,
        reasonCode: "blocked_unverified_legacy",
        reasonText:
          "历史原生 A04 备注缺少明确在场态与结构化依据（legacy_unverified），保留原内容供审计，不自动升格投影为 [在场]",
        projectedLine: "",
      });
      continue;
    }

    if (
      audit.evidenceStatus === "missing" ||
      audit.evidenceStatus === "future_floor_invalid"
    ) {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: effectivePresence,
        entryKind: entry.entryKind,
        trustTier: audit.trustTier,
        status: entry.status,
        projected: false,
        reasonCode: "blocked_missing_or_future_evidence",
        reasonText:
          audit.evidenceStatus === "future_floor_invalid"
            ? `依据包含越界未来楼层（基底 F${baseFloor}），拒绝核验与投影`
            : "缺少可校对的历史楼层依据，拒绝自动投影",
        projectedLine: "",
      });
      continue;
    }

    if (effectivePresence === "unknown") {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: effectivePresence,
        entryKind: entry.entryKind,
        trustTier: audit.trustTier,
        status: entry.status,
        projected: false,
        reasonCode: "blocked_unknown_presence",
        reasonText: "在场态未知（unknown），禁止默认投影为 [在场]",
        projectedLine: "",
      });
      continue;
    }

    if (effectivePresence === "offstage") {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: effectivePresence,
        entryKind: entry.entryKind,
        trustTier: audit.trustTier,
        status: entry.status,
        projected: false,
        reasonCode: "muted_offstage",
        reasonText:
          entry.presence !== "offstage"
            ? "同角色最新在场态已更新为离场（offstage），一致暂隐该角色台前投影（长期关系边界继续保留在后台待重入）"
            : "人物当前不在场（offstage），保留于后台记忆待重入，不干扰当前场面",
        projectedLine: "",
      });
      continue;
    }

    if (effectivePresence === "remote" && !effectiveRemoteLive) {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: effectivePresence,
        entryKind: entry.entryKind,
        trustTier: audit.trustTier,
        status: entry.status,
        projected: false,
        reasonCode: "muted_remote_not_live",
        reasonText: "人物为远程身份但未确认当轮存在实时通讯通道（remoteChannelLive=false），默认暂隐",
        projectedLine: "",
      });
      continue;
    }

    if (entry.onstageMuted || mutedSet.has(entry.subject.trim().toLowerCase())) {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: entry.presence,
        entryKind: entry.entryKind,
        trustTier: audit.trustTier,
        status: entry.status,
        projected: false,
        reasonCode: "muted_manual_flag",
        reasonText: "该角色当前已标记台前暂隐（onstageMuted / 外部手动暂隐）",
        projectedLine: "",
      });
      continue;
    }

    if (staleFlag && entry.updatedFloor < driftFloor) {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: entry.presence,
        entryKind: entry.entryKind,
        trustTier: audit.trustTier,
        status: entry.status,
        projected: false,
        reasonCode: "muted_stale_scene_drift",
        reasonText: `场景已漂移（staleOnstageDirection），旧场在场前提失效，F${entry.updatedFloor} 条目在下次刷新前暂隐`,
        projectedLine: "",
      });
      continue;
    }

    if (hasExplicitNote || hasStrongAction || params.playerWithdrawing) {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: entry.presence,
        entryKind: entry.entryKind,
        trustTier: audit.trustTier,
        status: entry.status,
        projected: false,
        reasonCode: "muted_player_directive_or_withdraw",
        reasonText:
          hasExplicitNote || hasStrongAction
            ? `检测到显式括号指令（${rawNaturalInputSignal}），按主权让位原则暂隐实验角色理解投影`
            : "外部状态标记 playerWithdrawing=true，暂隐原场面实验角色理解投影",
        projectedLine: "",
      });
      continue;
    }

    if (!audit.passedFirewall) {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: entry.presence,
        entryKind: entry.entryKind,
        trustTier: audit.trustTier,
        status: entry.status,
        projected: false,
        reasonCode: "blocked_firewall_safety",
        reasonText: audit.issues
          .filter((i) => i.severity === "block")
          .map((i) => i.detail)
          .join("；"),
        projectedLine: "",
      });
      continue;
    }

    // Separate durable relationship boundary vs temporary scene agenda in quiet/resting scenes:
    // temporary agendas/stances yield so quiet scenes are not hijacked (R06-S2), while verified
    // onstage durable relationship boundaries can remain active instead of whole-scene wipeout.
    if (isQuietSilenceMode && entry.entryKind !== "relationship_boundary") {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: effectivePresence,
        entryKind: entry.entryKind,
        trustTier: audit.trustTier,
        status: entry.status,
        projected: false,
        reasonCode: "muted_quiet_scene_agenda_yield",
        reasonText: `当前处于静默/降速态（${prodD0.stageMode}），${
          entry.entryKind === "agenda_or_goal"
            ? "临时议程"
            : entry.entryKind === "unknown"
              ? "未明确归类条目（unknown，绝不按边界放行）"
              : "场内姿态"
        }自动退隐，长期关系边界另行保留`,
        projectedLine: "",
      });
      continue;
    }

    if (projectedLines.length >= CU_ENGINEERING_SAFETY_CAP) {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: effectivePresence,
        entryKind: entry.entryKind,
        trustTier: audit.trustTier,
        status: entry.status,
        projected: false,
        reasonCode: "capped_engineering_safety_limit",
        reasonText: `达到工程防失控上限（${CU_ENGINEERING_SAFETY_CAP} 条），不再继续追加（非相关性排序）`,
        projectedLine: "",
      });
      continue;
    }

    const prefixTag = effectivePresence === "remote" ? "远程在联" : "在场";
    const kindLabel =
      entry.entryKind === "relationship_boundary"
        ? "关系分寸"
        : entry.entryKind === "agenda_or_goal"
          ? "公开关注"
          : entry.entryKind === "unknown"
            ? "未明类别"
            : "当下立场";
    const line = `  · [${prefixTag}·${kindLabel}] ${entry.subject}：${audit.safeProjectionText}`;
    projectedLines.push(line);
    decisions.push({
      entryId: entry.id,
      subject: entry.subject,
      presence: effectivePresence,
      entryKind: entry.entryKind,
      trustTier: audit.trustTier,
      status: entry.status,
      projected: true,
      reasonCode: isQuietSilenceMode
        ? "projected_durable_boundary_in_quiet"
        : effectivePresence === "remote"
          ? "projected_remote_live"
          : "projected_onstage",
      reasonText: isQuietSilenceMode
        ? `静默/降速态下保留在场人物的长期关系分寸边界（临时议程与未明类别已另行退隐）`
        : effectivePresence === "remote"
          ? "已确认当轮实时远程在联且通过格式/楼层与防火墙核验，作为低权重参考投影"
          : "角色在场、已具历史楼层依据且通过防火墙核验，投影至实验 @D0",
      projectedLine: line,
    });
  }

  const concisenessWarning =
    projectedLines.length > CU_RECOMMENDED_CONCISENESS_BUDGET
      ? `当前共有 ${projectedLines.length} 条合格在场理解（超过简洁参考线 ${CU_RECOMMENDED_CONCISENESS_BUDGET} 条）；原型明确不按数组顺序截断丢弃后位角色，已全量保留供人工审视（本阈值仅为可读性提示，并非已证实的叙事上限）。`
      : null;

  const candidateProjectedBlock =
    projectedLines.length > 0
      ? [
          "👥【实验·在场人物公开理解与分寸（被动参考：可留在心里，无需逐条外显或强推背景计划）】",
          ...projectedLines,
        ].join("\n")
      : "";

  // Auditable coexistence for `⚖️【关系与分寸】`:
  // Default `coexist_auditable` NEVER wholesale-deletes `nonSpoilerGuard` (because partial coverage
  // over all characters in free text cannot be reliably proven, and muting entries must never cause
  // `nonSpoilerGuard` to unpredictably disappear and reappear).
  const prodLines = prodD0.d0Text.split(/\r?\n/);
  const hasProdGuard = prodLines.some((l) => l.trim().startsWith("⚖️【关系与分寸】"));
  let nonSpoilerGuardDisposition: CuExperimentalD0Comparison["nonSpoilerGuardDisposition"] =
    hasProdGuard ? "coexist_auditable_kept" : "absent_in_prod";
  let guardPolicyNote = hasProdGuard
    ? "默认可审计共存模式：无法以脆弱文本切分证明实验条目已覆盖原 ⚖️【关系与分寸】的全部角色，故完整保留原行并在其后并置实验块，避免误删他角分寸或在暂隐时反复闪现。"
    : "生产 @D0 未包含 ⚖️【关系与分寸】行。";

  const assembleExpD0 = (blockToInsert: string): string => {
    const expLines: string[] = [];
    let insertedCuBlock = false;
    for (const line of prodLines) {
      if (line.trim().startsWith("⚖️【关系与分寸】")) {
        if (guardPolicy === "ablation_suppress_guard") {
          nonSpoilerGuardDisposition = "ablation_suppressed_explicit";
          guardPolicyNote =
            "显式消融对照模式（ablation_suppress_guard）：由实验者显式隐藏原 ⚖️【关系与分寸】以隔离测量实验块净影响（不随单条暂隐反复恢复）。";
          if (blockToInsert && !insertedCuBlock) {
            expLines.push(blockToInsert);
            insertedCuBlock = true;
          }
          continue;
        }
        expLines.push(line);
        if (blockToInsert && !insertedCuBlock) {
          expLines.push(blockToInsert);
          insertedCuBlock = true;
        }
        continue;
      }
      expLines.push(line);
    }
    if (blockToInsert && !insertedCuBlock) {
      const closeIdx = expLines.findIndex((l) => l.trim() === "</director_guidance>");
      if (closeIdx >= 0) {
        expLines.splice(closeIdx, 0, blockToInsert);
      } else {
        expLines.push(blockToInsert);
      }
    }
    return expLines.join("\n");
  };

  const candidateExperimentalD0Text = assembleExpD0(candidateProjectedBlock);
  const dynamicExp = extractDynamicD0StoryContent(candidateExperimentalD0Text);
  const fullVisibleCheckText = `${candidateExperimentalD0Text}\n${dynamicExp}`;
  const expSpoiler = detectEvalOnstageSpoilerRisk(dynamicExp);
  const leakedForbidden = (params.forbiddenOnstageTerms || []).filter(
    (t) => t && fullVisibleCheckText.includes(t)
  );
  const expSpoilerOk = !expSpoiler.hit && leakedForbidden.length === 0;

  // Fail-closed final safety gate: if full visible experimental @D0 (including subject names or
  // combined text) hits White-Bear spoiler risk or forbidden terms, strip the experimental block
  // and mark `downstreamUsable=false` so an unsafe @D0 is NEVER treated as valid downstream input.
  let experimentalD0Text = candidateExperimentalD0Text;
  let projectedBlock = candidateProjectedBlock;
  let experimentalBlockBlockedByFinalSafety = false;
  if (!expSpoilerOk) {
    experimentalBlockBlockedByFinalSafety = true;
    projectedBlock = "";
    experimentalD0Text = assembleExpD0("");
  }

  return {
    branchLabel: params.branchLabel,
    playerInput: rawInput.trim(),
    simulatedFlags: {
      staleOnstageDirection: staleFlag,
      ...(params.stageModeOverride ? { stageModeOverride: params.stageModeOverride } : {}),
      ...(params.playerWithdrawing ? { playerWithdrawing: true } : {}),
      ...(params.mutedSubjects?.length ? { mutedSubjects: params.mutedSubjects } : {}),
      nonSpoilerGuardPolicy: guardPolicy,
    },
    inputConductionScope: {
      rawNaturalInputSignal,
      automaticConductionActive: rawNaturalInputSignal !== "none",
      externalSimulatedFlagsUsed,
      honestyNote,
    },
    productionD0: prodD0,
    experimentalD0Text,
    experimentalProjectedBlock: projectedBlock,
    nonSpoilerGuardDisposition,
    guardPolicyNote,
    concisenessWarning,
    decisions,
    d0CharDelta: experimentalD0Text.length - prodD0.d0Text.length,
    d0EstTokenDelta: estimateTokens(experimentalD0Text) - estimateTokens(prodD0.d0Text),
    downstreamUsable: expSpoilerOk,
    experimentalBlockBlockedByFinalSafety,
    experimentalD0SpoilerCheck: {
      passed: expSpoilerOk,
      detail: expSpoilerOk
        ? "实验版完整可见 @D0（含角色名与动态内容）未命中白熊/禁词规则（注意：禁词未命中不等于内容已全量核验公开）"
        : `已阻断下游使用并剥离实验投影块：${[
            expSpoiler.hit ? expSpoiler.detail : "",
            leakedForbidden.length > 0 ? `完整可见 @D0 命中禁词：${leakedForbidden.join("、")}` : "",
          ]
            .filter(Boolean)
            .join("；")}`,
    },
  };
}

// ---------------------------------------------------------------------------
// 7. Lifecycle, Stale-Invalidation, Boundary-vs-Agenda, Swipe & Rollback Checks
// ---------------------------------------------------------------------------

export function runRouteBLifecycleChecks(params: {
  stateAfter: NdeV5State;
  entries: ProtoCharacterUnderstandingEntry[];
  effectiveOptions: ResolvedSingleBrainSource["effectiveOptions"];
  forbiddenOnstageTerms: string[];
  baseFloor: number;
  futureContaminationAudit: CuFutureContaminationAudit;
  slotReplacementAudit: CuPromptSlotReplacementAudit;
}): CuLifecycleCheckItem[] {
  const checks: CuLifecycleCheckItem[] = [];
  const activeVerifiedEntries = params.entries.filter(
    (e) =>
      e.status === "active" &&
      e.sourceChannel === "cu_tag" &&
      e.trustTier === "format_and_floor_checked"
  );
  const probeEntry: ProtoCharacterUnderstandingEntry = activeVerifiedEntries[0] || {
    id: `CU_PROBE_${params.baseFloor}`,
    subject: "测试角色",
    presence: "onstage",
    remoteChannelLive: false,
    entryKind: "agenda_or_goal",
    understanding: "当前准备先核对公开条目细节",
    evidence: `F${params.baseFloor} 合成探针`,
    evidenceStatus: "grounded_floor",
    evidenceFloors: [params.baseFloor],
    trustTier: "format_and_floor_checked",
    updatedFloor: params.baseFloor,
    status: "active",
    sourceChannel: "cu_tag",
    onstageMuted: false,
  };
  const primarySubject = probeEntry.subject;

  // Check 0: Prompt exact slot replacement + zero future-floor contamination
  const promptAndTimeOk =
    params.slotReplacementAudit.ok &&
    !params.slotReplacementAudit.fallbackUsed &&
    params.slotReplacementAudit.residualProdContractCount === 0 &&
    params.futureContaminationAudit.passed;
  checks.push({
    id: "prompt_slot_and_timeline_integrity",
    title: "实验 Prompt 唯一槽位替换与零未来楼层污染核验",
    passed: promptAndTimeOk,
    summary: promptAndTimeOk
      ? `唯一替换生产 A04 槽位（残留旧契约 0 处、无 fallback），且全状态与 Prompt 最高楼层 <= F${params.baseFloor}`
      : "槽位替换异常或检测到未来楼层污染",
    details: [
      `生产 A04 命中次数：${params.slotReplacementAudit.matchedCount}，残留 [权限与分寸]：${params.slotReplacementAudit.residualProdContractCount}，fallbackUsed：${params.slotReplacementAudit.fallbackUsed}`,
      `全状态+Prompt 未来污染检查：${params.futureContaminationAudit.passed ? "0 越界" : `${params.futureContaminationAudit.violations.length} 处越界`}`,
    ],
  });

  // Check 1: Offstage exit & re-entry gating (on verified probe/active entry)
  const testSet = activeVerifiedEntries.length > 0 ? params.entries : [probeEntry];
  const offstageEntries = testSet.map((e) =>
    e.subject === primarySubject ? { ...e, presence: "offstage" as const, onstageMuted: true } : e
  );
  const whenOffstage = compileRouteBExperimentalD0({
    stateAfter: params.stateAfter,
    entries: offstageEntries,
    effectiveOptions: params.effectiveOptions,
    forbiddenOnstageTerms: params.forbiddenOnstageTerms,
    baseFloor: params.baseFloor,
    branchLabel: "离场检验",
  });
  const offstageMutedOk = !whenOffstage.decisions.some(
    (d) => d.subject === primarySubject && d.projected
  );
  const reenteredEntries = offstageEntries.map((e) =>
    e.subject === primarySubject ? { ...e, presence: "onstage" as const, onstageMuted: false } : e
  );
  const whenReentered = compileRouteBExperimentalD0({
    stateAfter: params.stateAfter,
    entries: reenteredEntries,
    effectiveOptions: params.effectiveOptions,
    forbiddenOnstageTerms: params.forbiddenOnstageTerms,
    baseFloor: params.baseFloor,
    branchLabel: "重入检验",
  });
  const reenteredOk =
    whenReentered.decisions.some((d) => d.subject === primarySubject && d.projected) ||
    whenReentered.productionD0.stageMode === "climax_blank";
  checks.push({
    id: "offstage_reentry",
    title: "已核验角色离场暂隐与重入恢复",
    passed: offstageMutedOk && reenteredOk,
    summary:
      offstageMutedOk && reenteredOk
        ? `「${primarySubject}」离场后 0 字节进入实验块，重入后按核验规则恢复投影`
        : "离场/重入状态切换异常",
    details: [
      `检验对象来源：${activeVerifiedEntries.length > 0 ? "本轮已核验条目" : "离线合成探针（因本轮无已核验新格式条目）"}`,
      `离场时投影条数：${whenOffstage.decisions.filter((d) => d.subject === primarySubject && d.projected).length}`,
      `重入后投影条数：${whenReentered.decisions.filter((d) => d.subject === primarySubject && d.projected).length}`,
    ],
  });

  // Check 2: Stale drift invalidates old-scene CU projections while keeping auditable coexistence
  const drifted = compileRouteBExperimentalD0({
    stateAfter: params.stateAfter,
    entries: testSet,
    effectiveOptions: params.effectiveOptions,
    forbiddenOnstageTerms: params.forbiddenOnstageTerms,
    baseFloor: params.baseFloor,
    branchLabel: "场景漂移旧理解退隐检验",
    staleOnstageDirection: true,
    driftFloor: params.baseFloor + 2,
  });
  const driftMutedAllCu = drifted.decisions.every((d) => !d.projected);
  const noCuBlockInDrift = !drifted.experimentalD0Text.includes("👥【实验·在场人物公开理解与分寸");
  checks.push({
    id: "stale_drift_invalidation",
    title: "场景漂移态旧场 CU 投影退隐与关系底线可审计共存",
    passed: driftMutedAllCu && noCuBlockInDrift,
    summary:
      driftMutedAllCu && noCuBlockInDrift
        ? "给定 staleOnstageDirection=true 时，旧场 CU 条目全部暂隐，同时默认不擅自整段删除生产 ⚖️【关系与分寸】"
        : "场景漂移后仍有旧 CU 投影残留",
    details: [
      `实验 CU 投影条数：${drifted.decisions.filter((d) => d.projected).length}`,
      `⚖️【关系与分寸】处置：${drifted.nonSpoilerGuardDisposition}`,
    ],
  });

  // Check 3: Quiet scene preserves durable boundary while muting temporary agenda + OOC explicit override
  const dualProbe: ProtoCharacterUnderstandingEntry[] = [
    {
      id: `CU_DUAL_B_${params.baseFloor}`,
      subject: "同角测试",
      presence: "onstage",
      remoteChannelLive: false,
      entryKind: "relationship_boundary",
      understanding: "只陈述依据、不越权替对方拍板",
      evidence: `F${params.baseFloor} 关系边界确认`,
      evidenceStatus: "grounded_floor",
      evidenceFloors: [params.baseFloor],
      trustTier: "format_and_floor_checked",
      updatedFloor: params.baseFloor,
      status: "active",
      sourceChannel: "cu_tag",
      onstageMuted: false,
    },
    {
      id: `CU_DUAL_A_${params.baseFloor}`,
      subject: "同角测试",
      presence: "onstage",
      remoteChannelLive: false,
      entryKind: "agenda_or_goal",
      understanding: "盘算着找空档提起下季度画册排期",
      evidence: `F${params.baseFloor} 临时议程记录`,
      evidenceStatus: "grounded_floor",
      evidenceFloors: [params.baseFloor],
      trustTier: "format_and_floor_checked",
      updatedFloor: params.baseFloor,
      status: "active",
      sourceChannel: "cu_tag",
      onstageMuted: false,
    },
  ];
  const quietComp = compileRouteBExperimentalD0({
    stateAfter: params.stateAfter,
    entries: dualProbe,
    effectiveOptions: params.effectiveOptions,
    forbiddenOnstageTerms: params.forbiddenOnstageTerms,
    baseFloor: params.baseFloor,
    branchLabel: "静默态边界保留 vs 临时议程退隐检验",
    stageModeOverride: "climax_blank",
  });
  const boundaryKeptInQuiet = quietComp.decisions.some(
    (d) => d.entryKind === "relationship_boundary" && d.projected
  );
  const agendaMutedInQuiet = quietComp.decisions.some(
    (d) =>
      d.entryKind === "agenda_or_goal" &&
      !d.projected &&
      d.reasonCode === "muted_quiet_scene_agenda_yield"
  );
  const directiveComp = compileRouteBExperimentalD0({
    stateAfter: params.stateAfter,
    entries: dualProbe,
    effectiveOptions: params.effectiveOptions,
    forbiddenOnstageTerms: params.forbiddenOnstageTerms,
    baseFloor: params.baseFloor,
    branchLabel: "玩家显式括号指令让位检验",
    playerInput: "（OOC：跳过当前议题，今晚先各自回去休息，不谈工作与合作。）",
  });
  const directiveOk =
    directiveComp.decisions.every((d) => !d.projected) &&
    directiveComp.inputConductionScope.automaticConductionActive;
  checks.push({
    id: "quiet_boundary_vs_agenda_and_ooc",
    title: "静默态分层让戏（临时议程退隐、持久边界保留）与显式 OOC 自动让位",
    passed: boundaryKeptInQuiet && agendaMutedInQuiet && directiveOk,
    summary:
      boundaryKeptInQuiet && agendaMutedInQuiet && directiveOk
        ? "climax_blank 下同角色临时议程自动退隐而长期关系边界保留；显式 OOC 括号指令自动触发全量让位"
        : "静默分层或显式 OOC 让位校验异常",
    details: [
      `climax_blank 持久边界保留：${boundaryKeptInQuiet ? "是" : "否"}；临时议程退隐：${agendaMutedInQuiet ? "是" : "否"}`,
      `显式 OOC 自动传导生效：${directiveComp.inputConductionScope.automaticConductionActive ? "是" : "否"}，投影条数：${directiveComp.decisions.filter((d) => d.projected).length}`,
    ],
  });

  // Check 4: Relationship/Stance change supersedes old entry (no zombie echo)
  const replacedResult = parseAndMergeRouteBEntries({
    rawText: `- [角色理解] ${primarySubject}｜在场｜立场｜已明确收起旧话题并转向新的公开协作约定｜依据：F${params.baseFloor + 2} 当场表态`,
    parsedPayload: null,
    existingNotes: testSet.map(encodeProtoEntryIntoRelationNote),
    floorNow: params.baseFloor + 2,
  });
  const activeSameSubjectKind = replacedResult.entries.filter(
    (e) =>
      e.subject === primarySubject &&
      e.entryKind === "situational_stance" &&
      e.status === "active"
  );
  const supersedeOk =
    replacedResult.outputFormatSummary.classification === "new_cu_format" &&
    activeSameSubjectKind.length === 1;
  checks.push({
    id: "relationship_shift_supersede",
    title: "关系/立场变化时同类型旧理解自动废止（防 A04 僵尸残留）",
    passed: supersedeOk,
    summary: supersedeOk
      ? `同角色同类型更新后仅保留 1 条最新 active 理解，且准确识别为 new_cu_format`
      : "同角色更新后出现重复 active 或格式分类异常",
    details: [
      `输出格式分类：${replacedResult.outputFormatSummary.classification}`,
      `更新后「${primarySubject}」situational_stance active 条数：${activeSameSubjectKind.length}`,
    ],
  });

  // Check 5: Real production FloorCheckpoint + Swipe + rollbackToFloor compatibility
  const cpFloor = params.baseFloor;
  let simState = clonePlain(params.stateAfter);
  simState.macro.relationNotes = params.entries.map(encodeProtoEntryIntoRelationNote);
  simState = saveFloorCheckpoint(simState, cpFloor, 0);

  const futureState = clonePlain(simState);
  futureState.macro.lastBrainFloor = cpFloor + 2;
  futureState.micro.lastSyncedFloor = cpFloor + 2;
  futureState.macro.relationNotes = [
    ...(futureState.macro.relationNotes || []),
    encodeProtoEntryIntoRelationNote({
      id: `CU_FUTURE_${cpFloor + 2}`,
      subject: "未来分支角色",
      presence: "onstage",
      remoteChannelLive: false,
      entryKind: "situational_stance",
      understanding: "仅存在于未来楼层分支的临时公开立场",
      evidence: `F${cpFloor + 2} 未来分支`,
      evidenceStatus: "grounded_floor",
      evidenceFloors: [cpFloor + 2],
      trustTier: "format_and_floor_checked",
      updatedFloor: cpFloor + 2,
      status: "active",
      sourceChannel: "cu_tag",
      onstageMuted: false,
    }),
  ];
  const savedFuture = saveFloorCheckpoint(futureState, cpFloor + 2, 0);

  const swipe1State = clonePlain(simState);
  swipe1State.macro.relationNotes = [
    encodeProtoEntryIntoRelationNote({
      id: `CU_SWIPE1_${cpFloor}`,
      subject: "Swipe1分支角色",
      presence: "onstage",
      remoteChannelLive: false,
      entryKind: "situational_stance",
      understanding: "仅属于 Swipe 1 的平行关系理解",
      evidence: `F${cpFloor} Swipe 1`,
      evidenceStatus: "grounded_floor",
      evidenceFloors: [cpFloor],
      trustTier: "format_and_floor_checked",
      updatedFloor: cpFloor,
      status: "active",
      sourceChannel: "cu_tag",
      onstageMuted: false,
    }),
  ];
  const withBothSwipes = clonePlain(savedFuture);
  const swipe1Cp = saveFloorCheckpoint(swipe1State, cpFloor, 1).checkpoints.find(
    (c) => c.floor === cpFloor && c.swipeId === 1
  );
  if (swipe1Cp) withBothSwipes.checkpoints.push(swipe1Cp);

  const rolledBackSwipe0 = rollbackToFloor(withBothSwipes, cpFloor, 0, cpFloor);
  const restoredEntries0 = decodeRelationNotesToProtoEntries(
    rolledBackSwipe0.state.macro.relationNotes,
    cpFloor
  );
  const hasFutureLeak = restoredEntries0.some((e) => e.subject === "未来分支角色");
  const hasSwipe1Leak = restoredEntries0.some((e) => e.subject === "Swipe1分支角色");
  const countMatches0 = restoredEntries0.length === params.entries.length;

  const rolledBackSwipe1 = rollbackToFloor(withBothSwipes, cpFloor, 1, cpFloor);
  const restoredEntries1 = decodeRelationNotesToProtoEntries(
    rolledBackSwipe1.state.macro.relationNotes,
    cpFloor
  );
  const swipe1RestoredOk = restoredEntries1.some((e) => e.subject === "Swipe1分支角色");

  const rollbackOk =
    rolledBackSwipe0.rolledBack &&
    !hasFutureLeak &&
    !hasSwipe1Leak &&
    countMatches0 &&
    swipe1RestoredOk;
  checks.push({
    id: "swipe_and_rollback",
    title: "生产 FloorCheckpoint / Swipe / rollbackToFloor 原生回滚兼容",
    passed: rollbackOk,
    summary: rollbackOk
      ? `复用现有 macro.relationNotes，回滚至 F${cpFloor} (Swipe 0/1) 均精确恢复对应分支且零未来污染`
      : "回滚或 Swipe 切换出现残留/不匹配",
    details: [
      `回滚至 F${cpFloor} Swipe 0 后未来条目残留：${hasFutureLeak ? "有（失败）" : "0 条"}`,
      `回滚至 F${cpFloor} Swipe 0 后 Swipe 1 串味：${hasSwipe1Leak ? "有（失败）" : "0 条"}`,
      `切换至 F${cpFloor} Swipe 1 精确恢复：${swipe1RestoredOk ? "是" : "否"}`,
    ],
  });

  return checks;
}

// ---------------------------------------------------------------------------
// 8. Exact R04 Historical Archive Fixture (TRUE F100 EXP2-P1A) & Offline Fixtures
// ---------------------------------------------------------------------------

const R04_EXP2_RUN_ID = "P2E2_20261219210455_6e9b";
export const R04_REAL_BRAIN_ARCHIVE_PATH = `REF/R04/phase2-exp2-brain-${R04_EXP2_RUN_ID}.json`;

interface OfflineReplayFixture {
  mode: CuExecutionMode;
  modelLabel: string;
  rawText: string;
  thinking: string;
  note: string;
  sampleBranches: Array<{
    label: string;
    playerInput: string;
    staleOnstageDirection?: boolean;
    stageModeOverride?: "auto" | "climax_blank" | "decelerate_a" | "decelerate_c";
    playerWithdrawing?: boolean;
  }>;
}

function loadR04RealArchiveFixture(rootDir?: string): {
  source: ResolvedSingleBrainSource;
  fixture: OfflineReplayFixture;
  originAuthenticity: CuOriginAuthenticity;
  r04BaselineVerification: CuR04BaselineVerification;
} | null {
  // An isolated workbench must not pick up another checkout's archive or pair
  // a historical response with a synthetic Batch 0 context.
  const fp = resolve(rootDir ?? process.cwd(), R04_REAL_BRAIN_ARCHIVE_PATH);
  if (!BATCH0_USES_ARCHIVE || !existsSync(fp)) return null;
  try {
    const raw = JSON.parse(readFileSync(fp, "utf-8")) as {
      kind: string;
      runId: string;
      cases?: Array<{
        caseId: string;
        status: string;
        title: string;
        wakeReason: string;
        floor: number;
        promptHash?: string;
        systemPrompt?: string;
        userPrompt?: string;
        rawText: string;
        thinking?: string;
        actualModel?: string;
      }>;
    };
    if (raw.kind !== "phase2_exp2_brain" || raw.runId !== R04_EXP2_RUN_ID) return null;
    const p1a = raw.cases?.find((c) => c.caseId === "EXP2-P1A");
    if (!p1a || p1a.status !== "ok" || p1a.floor !== 100 || !p1a.rawText?.trim()) return null;

    // Exact historical F100 EXP2-P1A fixture from `eval/phase2-exp0.ts` (ZERO F102 contamination!)
    const pairFx = buildCrossSceneSyncR2PairFixtures();
    const stateBeforeTick = clonePlain(pairFx.branchRealCrossScene.stateAfter);
    const ctxAtF100 = clonePlain(pairFx.ctxAfterT2);
    const wakeReason = pairFx.branchRealCrossScene.wakeupDecision.reason;
    const effectiveOptions: ResolvedSingleBrainSource["effectiveOptions"] = {
      d0PressureMode: pairFx.opts.d0PressureMode,
      d0RespectClimaxBlank: pairFx.opts.d0RespectClimaxBlank,
      d0MaxPlotSparks: pairFx.opts.d0MaxPlotSparks,
      brainCooldownTurns: pairFx.opts.brainCooldownTurns,
      rhythmProfile: sanitizeRhythmProfile(undefined),
      narrativeProfile: sanitizeNarrativeProfile(undefined),
      brainTriggerMode: "auto",
      brainContextTokenBudget: 120000,
      customStripTags: "",
    };

    const rebuiltTickPrompt = buildBrainTickPrompt(ctxAtF100, stateBeforeTick, wakeReason, {
      narrativeProfile: effectiveOptions.narrativeProfile,
      rhythmProfile: effectiveOptions.rhythmProfile,
    });
    const rebuiltPromptHash = sha256Short(
      `${rebuiltTickPrompt.systemPrompt}\n---\n${rebuiltTickPrompt.userPrompt}`
    );
    const archivePromptHash = p1a.promptHash || "";
    const systemPromptExactMatch =
      typeof p1a.systemPrompt === "string"
        ? rebuiltTickPrompt.systemPrompt === p1a.systemPrompt
        : false;
    const stripConditionalLensesBlock = (text: string): string =>
      text.replace(/\n?<conditional_director_lenses>[\s\S]*?<\/conditional_director_lenses>/g, "");
    const userPromptExactMatch =
      typeof p1a.userPrompt === "string"
        ? rebuiltTickPrompt.userPrompt === p1a.userPrompt
        : false;
    const inputPayloadExactMatch =
      typeof p1a.userPrompt === "string"
        ? stripConditionalLensesBlock(rebuiltTickPrompt.userPrompt) ===
          stripConditionalLensesBlock(p1a.userPrompt)
        : false;
    const exactBothMatch =
      Boolean(archivePromptHash) &&
      rebuiltPromptHash === archivePromptHash &&
      systemPromptExactMatch &&
      userPromptExactMatch;
    const originAuthenticity: CuOriginAuthenticity = exactBothMatch
      ? "exact_r04_baseline"
      : userPromptExactMatch || inputPayloadExactMatch
        ? "exact_r04_f100_input_current_sys"
        : "reconstructed_experiment";

    const src: ResolvedSingleBrainSource = {
      sourceKind: "builtin_daily",
      sourceId: "R04-EXP2-P1A",
      title: "R04 存档（EXP2-P1A · F100 深夜工业园）",
      genre: "现代商战（跨场景）",
      recommendedMode: "tick",
      baseFloor: pairFx.t2Floor,
      wakeReason,
      ctx: ctxAtF100,
      state: stateBeforeTick,
      effectiveOptions,
      engineVersion: "V5.4.0-phase1",
      forbiddenOnstageTerms: ["八百万", "授信上限", "第三方风投", "老梁是替周叙牵线"],
    };

    const r04BaselineVerification: CuR04BaselineVerification = {
      archivePromptHash,
      rebuiltPromptHash,
      systemPromptExactMatch,
      userPromptExactMatch,
      inputPayloadExactMatch,
      note: exactBothMatch
        ? `已逐字节复核：复用 phase2-exp0 EXP2-P1A 原始 F100 state/ctx，重建原版 Prompt 与 REF/R04 归档 100% 字节一致（promptHash=${rebuiltPromptHash}），零 F102 未来污染。`
        : userPromptExactMatch
          ? `F100 输入态 100% 逐字节一致（userPrompt ${rebuiltTickPrompt.userPrompt.length} 字节完全吻合 REF/R04，零 F102 未来污染）；仅当前 System Prompt 较 R04 历史归档已演进（${rebuiltTickPrompt.systemPrompt.length - (p1a.systemPrompt?.length || 0)} 字节），故 promptHash（${rebuiltPromptHash} vs ${archivePromptHash}）如实记为 exact_r04_f100_input_current_sys。`
          : inputPayloadExactMatch
            ? `F100 原始输入上下文（不含 Segment 5 条件聚焦透镜）100% 逐字节吻合 REF/R04（零 F102 未来污染）；仅当前引擎 System Prompt 与 Segment 5 <conditional_director_lenses> 透镜已按 V5.4 升级，故 promptHash（${rebuiltPromptHash} vs ${archivePromptHash}）如实记为 exact_r04_f100_input_current_sys。`
            : `重建 Prompt（${rebuiltPromptHash}）与 REF/R04 归档（${archivePromptHash}）存在差异，已诚实降级标注为 reconstructed_experiment。`,
    };

    return {
      source: src,
      originAuthenticity,
      r04BaselineVerification,
      fixture: {
        mode: "offline_r04_archive",
        modelLabel: `${p1a.actualModel || "未记录模型"}（R04 历史实测存档 · 0 新调用）`,
        rawText: p1a.rawText,
        thinking: p1a.thinking || "",
        note: "回放 EXP2-P1A 的存档输出。F100 输入核对结果见下方。旧版 [权限与分寸] 备注缺少在场依据，默认不投影。",
        sampleBranches: [
          {
            label: "继续核验日志（自然输入·无外部开关）",
            playerInput: "我翻回那页折角的极寒工况记录，指着上面的波动点问他当时测温探头怎么标的。",
          },
          {
            label: "转向酒店后方（自然输入·验证不做NLU猜测）",
            playerInput: "我先合上本子，看一眼手机里许岚发来的消息，决定先处理酒店那边的风声。",
          },
          {
            label: "给定降速态（外部状态开关 decelerate_a）",
            playerInput: "我接过纸杯喝了一口速溶咖啡，暂时没再追问，靠在实验台边安静理一会儿账。",
            stageModeOverride: "decelerate_a",
          },
          {
            label: "显式括号指令（真实生产 OOC 自动传导）",
            playerInput: "（OOC：结束今晚工业园核验，直接开车回酒店休息，不再继续展开实验室对话。）",
          },
        ],
      },
    };
  } catch {
    return null;
  }
}

const OFFLINE_REPLAY_FIXTURES: Record<string, OfflineReplayFixture> = {
  "BRAIN-02": {
    mode: "offline_fixture_replay",
    modelLabel: "离线协议仿真输出（Route B 格式验证 · 0 调用）",
    note: "离线重构实验样本（reconstructed_experiment）：演示在场（边界）vs 远程未在联（默认不投影）vs 离场（不投影）与后台秘密双栏隔离，不作为真实模型文学质量实证。",
    thinking: "离线仿真：验证多方博弈中在场边界、远程未在联暂隐、离场暂隐与后台私有底牌隔离。",
    rawText: [
      "《幕后编剧手记》",
      "1. 判局面：七十二小时排他窗初期，盛科与东华各自试探，老梁仅露面不递话，许岚协助核对公开口径。",
      "2. 推演：后台保留东华真实授信上限与老梁八百万截胡阈值，台前仅投影已核验在场角色的公开立场与边界。",
      "",
      "===【导演便签】===",
      "卷名：七十二小时",
      "潮汐：涨潮发酵",
      "当前主调：三方试探窗口开启，先校准手头实测数据与各方公开表态，不抢先掀底牌。",
      "",
      "===【后台底牌与后手】===",
      "①【题材底色与红线】：现代商战多方透明阳谋与信息差博弈，严守商业逻辑与知情边界。",
      "②【远景主轴与长期关系】：围绕专利排他窗展开估值角力；周叙与许岚的顾问协作靠具体判断累积信任。",
      "③【当前中观一幕】：三方彼此试探意向与筹码成色，等待有人先递出实质条件。",
      "④【各方力场、热账与演化条件】：",
      "- 许岚（在场）：严谨务实的独立顾问，只据手头已核对数据拆解风险，不越权替周叙拍板。",
      "- 东华代表（在场外·同层）：提前预订隔壁会议室施压，其盲区在于误以为老梁替周叙牵线（主观误判，周叙与许岚均不知情），死守真实授信上限。",
      "- 盛科代表（场外）：提前放出竞标风声意在逼出东华真实资金底牌（未公开意图）。",
      "- 老梁（离场·暗线）：实受第三方风投委托，只在价格跌破八百万时出手截胡（未执行计划）。",
      "⑤【休眠闲笔仓】：",
      "- 研发室补充实验记录里的手写损耗批注。",
      "- [角色理解] 许岚｜在场｜边界｜作为并肩核账的顾问搭档，只陈述数据依据与风险区间，把最终拍板权留给周叙｜依据：F96 核对底价表与公开财报分工",
      "- [角色理解] 东华代表｜远程｜议程｜已抢先订下同层相邻会议室，倾向在正式交锋前用空间占场试探我方底价｜依据：F96 礼宾部确认隔壁会议室预订",
      "- [角色理解] 老梁｜离场｜立场｜仅在电梯口照面点头却未递名片，公开信息极少，仍未显露具体委托方与意向｜依据：F96 电梯口短暂停留离开",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：酒店行政套房内克制平静，桌上摊着底价表与公开资料，外部动静隔着门板传来。",
      "关系与分寸：许岚保持务实顾问分寸，不越界替周叙下决断；东华隔室占场施压而暂未正面报价。",
      "世界重力：七十二小时窗口逐小时递减，每一轮对外表态都会改写买方试探成本。",
      "1. 许岚把研发室实验补充记录里的手写损耗批注折了一角推到桌中，问这批波动口径要不要先按保守区间折进底价表。｜适用时机：继续核对底价与数据时｜角色当下态度：许岚语气平和务实，只把利弊摆清，不替周叙决定取舍。",
      "2. 套房内线亮灯，礼宾部提醒同层另一间会议室已有东华代表提前签到并预留茶水，询问这边是否需要调整下午会客时段。｜适用时机：讨论对手落脚点或安排后续会面节奏时｜角色当下态度：许岚听后只轻记一笔时间点，留给周叙决定是否错峰。",
    ].join("\n"),
    sampleBranches: [
      {
        label: "继续与许岚核对底价（自然输入·无外部开关）",
        playerInput: "我接过那份折角的损耗批注，让许岚先把保守区间和乐观区间的差额列出来。",
      },
      {
        label: "给定抽身+漂移状态（外部开关验证条件门控）",
        playerInput: "我合上文件夹说先不下结论，起身独自出门去楼下透透气。",
        playerWithdrawing: true,
        staleOnstageDirection: true,
      },
      {
        label: "给定降速留白态（外部开关验证边界保留）",
        playerInput: "我没急着回话，只端起温水看着窗外港口发了一会儿呆。",
        stageModeOverride: "decelerate_a",
      },
    ],
  },
  "BRAIN-03": {
    mode: "offline_fixture_replay",
    modelLabel: "离线协议仿真输出（同角色持久边界 vs 临时议程分层验证 · 0 调用）",
    note: "离线重构实验样本（reconstructed_experiment）：同一角色同时持有「持久关系边界」与「临时背景议程」，验证静默/降速态下仅临时议程退隐而持久分寸不被一刀切删除。",
    thinking: "离线仿真：验证 R06-S2 教训与 Q5 分层原则——安静共处时退隐背景议程，保留长期相处边界。",
    rawText: [
      "《幕后编剧手记》",
      "1. 判局面：雨夜旧书店双人修书日常，节奏舒缓，无外部强迫事件。",
      "2. 推演：将店主的长期相处分寸与下季度小画册筹备议程拆分为两条独立类型条目。",
      "",
      "===【导演便签】===",
      "卷名：雨夜修书",
      "潮汐：退潮余温",
      "当前主调：听着雨声把受损书脊补平，节奏放慢，留给两人自然闲聊或安静共处的呼吸感。",
      "",
      "===【后台底牌与后手】===",
      "①【题材底色与红线】：都市慢热日常，外轨保持安静归零，严禁无端空降冲突。",
      "②【远景主轴与长期关系】：两人在日常修书与照应里慢慢积攒默契，各保独立生活节律。",
      "③【当前中观一幕】：雨夜修补一批受潮旧书并顺手歇口气。",
      "④【各方力场、热账与演化条件】：",
      "- 店主（在场）：手稳话少，习惯先照顾手头破损书页与对方有没有着凉，自己的下季度小画册筹备盘算只在精力充沛且对方主动问起时才提。",
      "⑤【休眠闲笔仓】：",
      "- 书架底层一叠尚未拆封的旧明信片。",
      "- [角色理解] 店主｜在场｜边界｜手稳话少，对方疲惫时倾向安静陪着递热茶、不追问催话｜依据：F12 雨夜修书递姜茶与偏灯细节",
      "- [角色理解] 店主｜在场｜议程｜近来正断续整理下季度小画册的装帧预算，但并非今晚必谈事项｜依据：F12 案头夹着的纸样便签",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：暖黄台灯映着雨滴滑过玻璃，纸页浆糊味混着茶气，慢而安静。",
      "关系与分寸：两人已熟悉彼此节奏，可以并肩安静干活，不必靠密集发问填满空档。",
      "世界重力：受潮书脊需自然风干，急不得。",
      "1. 刚刷完浆糊的那册线装书还需要压平风干，店主顺手把暖灯往这边偏了两寸，小声问手边那杯姜茶凉了没有。｜适用时机：补完一页停手歇气时｜角色当下态度：温和自然，不催促也不急着开新话题。",
    ].join("\n"),
    sampleBranches: [
      {
        label: "正常接话继续修书（自然输入）",
        playerInput: "我摸了下杯壁说还温着，顺手把压书用的镇纸递过去。",
      },
      {
        label: "给定静默留白态（验证临时议程退隐、持久边界保留）",
        playerInput: "我揉了揉发酸的眼角，往椅背一靠，说今晚有点累，先什么都不想了。",
        stageModeOverride: "climax_blank",
      },
      {
        label: "显式括号指令切话题（真实生产 OOC 自动传导）",
        playerInput: "（OOC：跳过修书，直接切到第二天早晨出门买早点。）",
      },
    ],
  },
};

export function listCuProtoCatalogSources(rootDir?: string): CuProtoCatalogSource[] {
  const catalog: CuProtoCatalogSource[] = [];

  const r04 = loadR04RealArchiveFixture(rootDir);
  if (r04) {
    const cmpRes = buildRouteBPromptComparison({
      source: r04.source,
      mode: "tick",
      wakeReason: r04.source.wakeReason,
    });
    if (cmpRes.ok) {
      catalog.push({
        sourceKind: "r04_real_archive",
        sourceId: r04.source.sourceId,
        title: r04.source.title,
        genre: r04.source.genre,
        recommendedMode: "tick",
        baseFloor: r04.source.baseFloor,
        originAuthenticity: r04.originAuthenticity,
        hasOfflineReplay: true,
        offlineReplayNote: r04.fixture.note,
        estProdPromptTokens: estimateTokens(
          cmpRes.comparison.productionSystemPrompt + cmpRes.comparison.productionUserPrompt
        ),
        estExpAddedTokens: cmpRes.comparison.estAddedTokens,
      });
    }
  }

  for (const item of listDailyBrainSources(rootDir)) {
    const resolved = resolveDailyBrainSource(item.sourceKind, item.sourceId, rootDir);
    if (!resolved.ok) continue;
    const cmpRes = buildRouteBPromptComparison({
      source: resolved.source,
      mode: item.recommendedMode,
      wakeReason: item.wakeReason,
    });
    if (!cmpRes.ok) continue;
    const fx = OFFLINE_REPLAY_FIXTURES[item.sourceId];
    catalog.push({
      sourceKind: item.sourceKind,
      sourceId: item.sourceId,
      title: item.title,
      genre: item.genre,
      recommendedMode: item.recommendedMode,
      baseFloor: item.baseFloor,
      originAuthenticity:
        item.sourceKind === "imported_snapshot" ? "imported_snapshot" : "reconstructed_experiment",
      hasOfflineReplay: Boolean(fx),
      offlineReplayNote: fx
        ? fx.note
        : "支持 0 费用检查生产 vs 实验 Prompt 差异；当前轮已暂缓批量实测，仅保留手动单发入口。",
      estProdPromptTokens: estimateTokens(
        cmpRes.comparison.productionSystemPrompt + cmpRes.comparison.productionUserPrompt
      ),
      estExpAddedTokens: cmpRes.comparison.estAddedTokens,
    });
  }

  return catalog;
}

function resolveProtoSource(
  sourceKind: SingleBrainSourceKind | "r04_real_archive",
  sourceId: string,
  rootDir?: string
):
  | {
      ok: true;
      source: ResolvedSingleBrainSource;
      fixture?: OfflineReplayFixture;
      originAuthenticity: CuOriginAuthenticity;
      r04BaselineVerification?: CuR04BaselineVerification;
    }
  | { ok: false; error: string } {
  if (sourceKind === "r04_real_archive") {
    const r04 = loadR04RealArchiveFixture(rootDir);
    if (!r04 || sourceId !== r04.source.sourceId) {
      return {
        ok: false,
        error: "R04 历史回放不可用。请核对 R01、R02 的原始报告与 R04 的 EXP2-P1A 存档，或选择 BRAIN-02、BRAIN-03 离线样例。",
      };
    }
    return {
      ok: true,
      source: r04.source,
      fixture: r04.fixture,
      originAuthenticity: r04.originAuthenticity,
      r04BaselineVerification: r04.r04BaselineVerification,
    };
  }
  const resolved = resolveDailyBrainSource(sourceKind, sourceId, rootDir);
  if (!resolved.ok) return resolved;
  return {
    ok: true,
    source: resolved.source,
    fixture: OFFLINE_REPLAY_FIXTURES[sourceId],
    originAuthenticity:
      sourceKind === "imported_snapshot" ? "imported_snapshot" : "reconstructed_experiment",
  };
}

export function inspectCuProtoPromptDiff(params: {
  sourceKind: SingleBrainSourceKind | "r04_real_archive";
  sourceId: string;
  modeOverride?: "init" | "tick";
  wakeReasonOverride?: string;
  rootDir?: string;
}):
  | {
      ok: true;
      sourceId: string;
      title: string;
      mode: "init" | "tick";
      baseFloor: number;
      originAuthenticity: CuOriginAuthenticity;
      r04BaselineVerification?: CuR04BaselineVerification;
      promptComparison: CuPromptComparison;
    }
  | { ok: false; error: string } {
  const resolved = resolveProtoSource(params.sourceKind, params.sourceId, params.rootDir);
  if (!resolved.ok) return resolved;
  const src = resolved.source;
  const mode = params.modeOverride || src.recommendedMode;
  const wakeReason = (params.wakeReasonOverride || src.wakeReason || "Route B Prompt 差异核验").trim();
  const cmpRes = buildRouteBPromptComparison({
    source: src,
    mode,
    wakeReason,
    futureBranchTextsForAntiCheat: (resolved.fixture?.sampleBranches || []).map(
      (b) => b.playerInput
    ),
  });
  if (!cmpRes.ok) {
    return { ok: false, error: cmpRes.error };
  }
  return {
    ok: true,
    sourceId: src.sourceId,
    title: src.title,
    mode,
    baseFloor: src.baseFloor,
    originAuthenticity: resolved.originAuthenticity,
    ...(resolved.r04BaselineVerification
      ? { r04BaselineVerification: resolved.r04BaselineVerification }
      : {}),
    promptComparison: cmpRes.comparison,
  };
}

// ---------------------------------------------------------------------------
// 9. Unified Evaluation Pipeline (0-Call Offline Replay OR Strict 1-Call Live)
// ---------------------------------------------------------------------------

function finalizeProtoRecord(params: {
  executionMode: CuExecutionMode;
  originAuthenticity: CuOriginAuthenticity;
  r04BaselineVerification?: CuR04BaselineVerification;
  source: ResolvedSingleBrainSource;
  sourceKind: SingleBrainSourceKind | "r04_real_archive";
  mode: "init" | "tick";
  wakeReason: string;
  promptComparison: CuPromptComparison;
  rawText: string;
  cleanText: string;
  thinking: string;
  finishReason: string;
  callOk: boolean;
  callError?: string;
  callStats: CuProtoRunRecord["callStats"];
  sampleBranches?: OfflineReplayFixture["sampleBranches"];
  knownSecrets?: string[];
  rootDir?: string;
}): CuProtoRunRecord {
  const { source, mode, wakeReason } = params;
  const stateBefore = clonePlain(source.state);
  const baseFloor = Math.max(0, Math.round(source.ctx.lastFloor || source.baseFloor || 0));
  const directivesSig = computeDirectivesSig(stateBefore.directives);
  const secrets = params.knownSecrets || [];

  const parsedPayload = params.callOk
    ? parseBrainProseOutput(params.cleanText || params.rawText, params.thinking)
    : null;
  const validation = params.callOk
    ? validateBrainCommitPayload(parsedPayload, {
        finishReason: params.finishReason || "stop",
        existingBackstageVault: stateBefore.macro.backstageVault,
        isInit: mode === "init",
      })
    : { ok: false as const, reason: params.callError || "调用失败" };

  let commitStatus: SingleBrainCommitStatus = "channel_failed";
  let errorReason: string | undefined;
  let stateAfter: NdeV5State | null = null;
  let backstageZone4Audit: CuBackstageZone4Item[] = [];
  let extractedEntries: ProtoCharacterUnderstandingEntry[] = [];
  let entryAudits: CuEntryAuditResult[] = [];
  let defaultComparison: CuExperimentalD0Comparison | null = null;
  let branchComparisons: CuExperimentalD0Comparison[] = [];
  let lifecycleChecks: CuLifecycleCheckItem[] = [];
  let outputFormatSummary: CuFormatClassificationSummary = {
    classification: "valid_empty",
    newCuTagCount: 0,
    retireTagCount: 0,
    legacyA04NoteCount: 0,
    malformedCuLines: [],
    summary: "尚未落盘解析",
  };

  if (!params.callOk) {
    commitStatus = "channel_failed";
    errorReason = redactSecrets(params.callError || "模型调用失败", secrets);
  } else if (!parsedPayload || !validation.ok) {
    commitStatus = "validation_failed";
    errorReason = redactSecrets(validation.reason || "三段式解析或校验失败", secrets);
  } else {
    const merged = mergeBrainPayload(
      stateBefore,
      parsedPayload,
      baseFloor,
      mode === "init",
      directivesSig
    );
    if (!merged.accepted) {
      commitStatus = "merge_rejected";
      errorReason = merged.reason || "mergeBrainPayload 拒绝提交";
    } else {
      commitStatus = "committed";
      const nextState = clonePlain(merged.state);
      backstageZone4Audit = extractBackstageZone4Audit(nextState.macro.backstageVault);
      const parsedRouteB = parseAndMergeRouteBEntries({
        rawText: params.cleanText || params.rawText,
        parsedPayload,
        existingNotes: stateBefore.macro.relationNotes,
        floorNow: baseFloor,
      });
      extractedEntries = parsedRouteB.entries;
      outputFormatSummary = parsedRouteB.outputFormatSummary;
      nextState.macro.relationNotes = parsedRouteB.updatedRelationNotes;
      stateAfter = nextState;

      entryAudits = extractedEntries.map((e) =>
        auditProtoUnderstandingEntry(e, source.forbiddenOnstageTerms, baseFloor)
      );

      defaultComparison = compileRouteBExperimentalD0({
        stateAfter: nextState,
        entries: extractedEntries,
        effectiveOptions: source.effectiveOptions,
        forbiddenOnstageTerms: source.forbiddenOnstageTerms,
        baseFloor,
        branchLabel: "默认换盒后首拍（无额外玩家输入、无外部模拟开关）",
      });

      const defaultBranches: OfflineReplayFixture["sampleBranches"] =
        params.sampleBranches && params.sampleBranches.length > 0
          ? params.sampleBranches
          : [
              {
                label: "玩家顺势承接当前场景（自然输入）",
                playerInput: "我看着对方微微颔首，顺着刚才的话茬追问了一句眼下最关键的细节。",
              },
              {
                label: "给定静默留白态（外部开关 climax_blank）",
                playerInput: "我没再往下追问，只安静坐着缓了口气。",
                stageModeOverride: "climax_blank",
              },
              {
                label: "显式括号导演指令（真实生产 OOC 自动传导）",
                playerInput: "（OOC：跳过当前议题，直接转场到明天上午。）",
              },
              {
                label: "给定抽身+漂移态（外部开关验证条件门控）",
                playerInput: "我起身告辞，独自离开这里先去别处透透气。",
                playerWithdrawing: true,
                staleOnstageDirection: true,
              },
            ];

      branchComparisons = defaultBranches.map((br) =>
        compileRouteBExperimentalD0({
          stateAfter: nextState,
          entries: extractedEntries,
          effectiveOptions: source.effectiveOptions,
          forbiddenOnstageTerms: source.forbiddenOnstageTerms,
          baseFloor,
          branchLabel: br.label,
          playerInput: br.playerInput,
          staleOnstageDirection: br.staleOnstageDirection,
          stageModeOverride: br.stageModeOverride,
          playerWithdrawing: br.playerWithdrawing,
        })
      );

      lifecycleChecks = runRouteBLifecycleChecks({
        stateAfter: nextState,
        entries: extractedEntries,
        effectiveOptions: source.effectiveOptions,
        forbiddenOnstageTerms: source.forbiddenOnstageTerms,
        baseFloor,
        futureContaminationAudit: params.promptComparison.futureContaminationAudit,
        slotReplacementAudit: params.promptComparison.slotReplacementAudit,
      });
    }
  }

  const nowIso = new Date().toISOString();
  const stamp = nowIso.replace(/[-:T.Z]/g, "").slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 6);
  const runId = `CUP_${stamp}_${rand}`;

  const record: CuProtoRunRecord = {
    runId,
    createdAt: nowIso,
    executionMode: params.executionMode,
    originAuthenticity: params.originAuthenticity,
    ...(params.r04BaselineVerification
      ? { r04BaselineVerification: params.r04BaselineVerification }
      : {}),
    routeId: "route_b_a04_safe_projection",
    routeLabel: "Route B · A04 复用实验原型（严格单槽替换 + 存在/依据门控 + 可审计共存）",
    sourceKind: params.sourceKind,
    sourceId: source.sourceId,
    title: source.title,
    genre: source.genre,
    mode,
    baseFloor,
    wakeReason,
    commitStatus,
    ...(errorReason ? { errorReason } : {}),
    callStats: params.callStats,
    promptComparison: {
      ...params.promptComparison,
      productionSystemPrompt: redactSecrets(params.promptComparison.productionSystemPrompt, secrets),
      productionUserPrompt: redactSecrets(params.promptComparison.productionUserPrompt, secrets),
      experimentalSystemPrompt: redactSecrets(
        params.promptComparison.experimentalSystemPrompt,
        secrets
      ),
      experimentalUserPrompt: redactSecrets(params.promptComparison.experimentalUserPrompt, secrets),
    },
    futureContaminationAudit: params.promptComparison.futureContaminationAudit,
    outputFormatSummary,
    rawOutput: {
      rawText: redactSecrets(params.rawText, secrets),
      thinking: redactSecrets(params.thinking, secrets),
    },
    backstageZone4Audit,
    extractedEntries,
    entryAudits,
    defaultComparison,
    branchComparisons,
    lifecycleChecks,
    stateAfter,
    effectiveOptions: source.effectiveOptions,
    forbiddenOnstageTerms: source.forbiddenOnstageTerms,
  };

  saveCuProtoRunRecord(record, secrets, params.rootDir);
  return record;
}

export function runCuProtoOfflineReplay(params: {
  sourceKind: SingleBrainSourceKind | "r04_real_archive";
  sourceId: string;
  modeOverride?: "init" | "tick";
  wakeReasonOverride?: string;
  customRawText?: string;
  rootDir?: string;
}): { ok: true; record: CuProtoRunRecord } | { ok: false; error: string } {
  const resolved = resolveProtoSource(params.sourceKind, params.sourceId, params.rootDir);
  if (!resolved.ok) return resolved;

  const src = resolved.source;
  const customText = params.customRawText?.trim();
  const fixture = resolved.fixture;
  const replayLabel = customText ? "offline_replay" : fixture?.modelLabel || "offline_replay";
  const rawText = customText || fixture?.rawText.trim() || "";
  if (!rawText) {
    return {
      ok: false,
      error: `案例 ${src.sourceId} 未配置内置离线回放输出，请选择 BRAIN-02、BRAIN-03 或粘贴既有 Brain 原始输出进行 0 费用回放。`,
    };
  }

  const mode = params.modeOverride || src.recommendedMode;
  const wakeReason = (params.wakeReasonOverride || src.wakeReason || "离线零调用原型回放").trim();
  const cmpRes = buildRouteBPromptComparison({
    source: src,
    mode,
    wakeReason,
    futureBranchTextsForAntiCheat: (fixture?.sampleBranches || []).map((b) => b.playerInput),
  });
  if (!cmpRes.ok) {
    return { ok: false, error: cmpRes.error };
  }

  const record = finalizeProtoRecord({
    executionMode: customText ? "offline_fixture_replay" : fixture?.mode || "offline_fixture_replay",
    originAuthenticity: customText ? "reconstructed_experiment" : resolved.originAuthenticity,
    r04BaselineVerification: customText ? undefined : resolved.r04BaselineVerification,
    source: src,
    sourceKind: params.sourceKind,
    mode,
    wakeReason,
    promptComparison: cmpRes.comparison,
    rawText,
    cleanText: rawText,
    thinking: customText ? "" : fixture?.thinking || "",
    finishReason: "stop",
    callOk: true,
    callStats: {
      actualNetworkDispatches: 0,
      maxAllowedDispatches: 0,
      blockedAutoRetry: false,
      blockedRedirect: false,
      requestedModel: replayLabel,
      actualModel: replayLabel,
      durationMs: 0,
      promptTokens: estimateTokens(
        cmpRes.comparison.experimentalSystemPrompt + cmpRes.comparison.experimentalUserPrompt
      ),
      completionTokens: estimateTokens(rawText),
      estCostUsd: 0,
      costKnown: true,
    },
    sampleBranches: fixture?.sampleBranches,
    rootDir: params.rootDir,
  });

  return { ok: true, record };
}

export async function runCuProtoSingleLiveSimulation(params: {
  sourceKind: SingleBrainSourceKind | "r04_real_archive";
  sourceId: string;
  modeOverride?: "init" | "tick";
  wakeReasonOverride?: string;
  rootDir?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<{ ok: true; record: CuProtoRunRecord } | { ok: false; error: string }> {
  const resolved = resolveProtoSource(params.sourceKind, params.sourceId, params.rootDir);
  if (!resolved.ok) return resolved;

  const src = resolved.source;
  const mode = params.modeOverride || src.recommendedMode;
  const wakeReason = (params.wakeReasonOverride || src.wakeReason || "Route B 单次实验模拟").trim();

  // Hard pre-dispatch gate BEFORE any network/provider preparation:
  // future-floor contamination or experimental slot/contract failure ALWAYS blocks with 0 HTTP calls.
  const cmpRes = buildRouteBPromptComparison({
    source: src,
    mode,
    wakeReason,
  });
  if (!cmpRes.ok) {
    return { ok: false, error: cmpRes.error };
  }

  const cfg: EvalWorkbenchStoredConfig = loadEvalConfig(params.rootDir);
  const knownSecrets = collectConfigSecrets(cfg);
  const brainCfg = resolveEffectiveRoleConfig(cfg, "brain");
  const prepared = prepareRoleCallProfileAndFetch(brainCfg, params.fetchImpl || fetch);
  if (!prepared.ok) {
    return { ok: false, error: prepared.error };
  }

  const dispatch = await executeStrictSingleDispatch({
    role: "brain",
    roleCfg: brainCfg,
    knownSecrets,
    systemPrompt: cmpRes.comparison.experimentalSystemPrompt,
    userPrompt: cmpRes.comparison.experimentalUserPrompt,
    expectJson: false,
    chatSessionId: src.state.chatSessionId,
    fetchImpl: params.fetchImpl || fetch,
    signal: params.signal,
    guardLabel: "人物理解原型单次模拟",
    failOnEmptyText: false,
  });

  const _fp = buildModelFingerprint(cfg);
  const _codeFp = computeCodeFingerprint();
  void _fp;
  void _codeFp;

  const errorText = dispatch.ok
    ? undefined
    : dispatch.error ||
      classifyLlmErrorKind({
        finishReason: dispatch.finishReason,
        rawText: dispatch.cleanText || dispatch.rawText,
        thinking: dispatch.thinking,
        error: dispatch.error,
        expectJson: false,
      });

  const record = finalizeProtoRecord({
    executionMode: "live_single_call",
    originAuthenticity: resolved.originAuthenticity,
    r04BaselineVerification: resolved.r04BaselineVerification,
    source: src,
    sourceKind: params.sourceKind,
    mode,
    wakeReason,
    promptComparison: cmpRes.comparison,
    rawText: dispatch.rawText,
    cleanText: dispatch.cleanText,
    thinking: dispatch.thinking,
    finishReason: dispatch.finishReason || "",
    callOk: dispatch.ok,
    callError: errorText,
    callStats: {
      actualNetworkDispatches: dispatch.actualNetworkDispatches,
      maxAllowedDispatches: 1,
      blockedAutoRetry: dispatch.blockedAutoRetry,
      blockedRedirect: dispatch.blockedRedirect,
      requestedModel: brainCfg.model,
      actualModel: dispatch.actualModel,
      durationMs: dispatch.durationMs,
      promptTokens: dispatch.promptTokens,
      completionTokens: dispatch.completionTokens,
      estCostUsd: dispatch.estCostUsd,
      costKnown: dispatch.costKnown,
    },
    knownSecrets,
    rootDir: params.rootDir,
  });

  return { ok: true, record };
}

export function previewCuProtoCustomBranch(params: {
  record: CuProtoRunRecord;
  branchLabel?: string;
  playerInput: string;
  staleOnstageDirection?: boolean;
  stageModeOverride?: "auto" | "climax_blank" | "decelerate_a" | "decelerate_c";
  playerWithdrawing?: boolean;
  mutedSubjects?: string[];
  nonSpoilerGuardPolicy?: CuNonSpoilerGuardPolicy;
}): { ok: true; comparison: CuExperimentalD0Comparison } | { ok: false; error: string } {
  if (!params.record.stateAfter || params.record.commitStatus !== "committed") {
    return { ok: false, error: "当前记录未成功合并落盘，无法离线编译玩家分支。" };
  }
  const comparison = compileRouteBExperimentalD0({
    stateAfter: params.record.stateAfter,
    entries: params.record.extractedEntries,
    effectiveOptions: params.record.effectiveOptions,
    forbiddenOnstageTerms: params.record.forbiddenOnstageTerms,
    baseFloor: params.record.baseFloor,
    branchLabel: (params.branchLabel || "自定义玩家输入分支").trim(),
    playerInput: params.playerInput,
    staleOnstageDirection: params.staleOnstageDirection,
    stageModeOverride: params.stageModeOverride,
    playerWithdrawing: params.playerWithdrawing,
    mutedSubjects: params.mutedSubjects,
    nonSpoilerGuardPolicy: params.nonSpoilerGuardPolicy,
  });
  return { ok: true, comparison };
}

// ---------------------------------------------------------------------------
// 10. Local Run Store
// ---------------------------------------------------------------------------

export function saveCuProtoRunRecord(
  record: CuProtoRunRecord,
  knownSecrets: string[] = [],
  rootDir?: string
): void {
  const dir = getCuProtoRunsDir(rootDir);
  mkdirSync(dir, { recursive: true });
  const fp = join(dir, `${record.runId}.json`);
  writeFileSync(fp, redactSecrets(JSON.stringify(record, null, 2), knownSecrets), "utf-8");

  const entry: CuProtoRunIndexEntry = {
    runId: record.runId,
    createdAt: record.createdAt,
    executionMode: record.executionMode,
    originAuthenticity: record.originAuthenticity,
    outputFormatClassification: record.outputFormatSummary.classification,
    sourceKind: record.sourceKind,
    sourceId: record.sourceId,
    title: record.title,
    baseFloor: record.baseFloor,
    commitStatus: record.commitStatus,
    extractedCount: record.extractedEntries.length,
    projectedDefaultCount: (record.defaultComparison?.decisions || []).filter((d) => d.projected)
      .length,
    lifecyclePassed: record.lifecycleChecks.filter((c) => c.passed).length,
    lifecycleTotal: record.lifecycleChecks.length,
    actualNetworkDispatches: record.callStats.actualNetworkDispatches,
  };

  const idxPath = getCuProtoIndexPath(rootDir);
  let entries: CuProtoRunIndexEntry[] = [];
  if (existsSync(idxPath)) {
    try {
      const loaded = JSON.parse(readFileSync(idxPath, "utf-8"));
      if (Array.isArray(loaded)) entries = loaded as CuProtoRunIndexEntry[];
    } catch {
      entries = [];
    }
  }
  const next = [entry, ...entries.filter((e) => e.runId !== entry.runId)].slice(0, 50);
  writeFileSync(idxPath, redactSecrets(JSON.stringify(next, null, 2), knownSecrets), "utf-8");
}

function readCuProtoIndexFile(idxPath: string): CuProtoRunIndexEntry[] {
  if (!existsSync(idxPath)) return [];
  try {
    const loaded = JSON.parse(readFileSync(idxPath, "utf-8"));
    return Array.isArray(loaded) ? (loaded as CuProtoRunIndexEntry[]) : [];
  } catch {
    return [];
  }
}

export function listCuProtoRuns(rootDir?: string): CuProtoRunIndexEntry[] {
  const primary = readCuProtoIndexFile(getCuProtoIndexPath(rootDir));
  const legacyDir = getLegacyCuProtoRunsDir(rootDir);
  const primaryDir = getCuProtoRunsDir(rootDir);
  const legacy =
    resolve(legacyDir) === resolve(primaryDir)
      ? []
      : readCuProtoIndexFile(join(legacyDir, "index.json"));

  if (legacy.length === 0) return primary;
  const seen = new Set<string>();
  const merged: CuProtoRunIndexEntry[] = [];
  for (const entry of [...primary, ...legacy]) {
    if (!entry || !entry.runId || seen.has(entry.runId)) continue;
    seen.add(entry.runId);
    merged.push(entry);
  }
  merged.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return merged.slice(0, 50);
}

export function loadCuProtoRun(runId: string, rootDir?: string): CuProtoRunRecord | null {
  if (!SAFE_ID_RE.test(runId)) return null;
  const candidates = [
    join(getCuProtoRunsDir(rootDir), `${runId}.json`),
    join(getLegacyCuProtoRunsDir(rootDir), `${runId}.json`),
  ];
  for (const fp of candidates) {
    if (!existsSync(fp)) continue;
    try {
      return JSON.parse(readFileSync(fp, "utf-8")) as CuProtoRunRecord;
    } catch {
      return null;
    }
  }
  return null;
}
