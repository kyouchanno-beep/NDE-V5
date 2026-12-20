import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sanitizeA02OnstageBoundary } from "../nde-v5/a02.ts";
import { stripNegativeSpoilerBans } from "../nde-v5/firewall.ts";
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
  saveFloorCheckpoint,
} from "../nde-v5/state.ts";
import type { BrainUpdatePayload, NdeV5State, RelationBoundaryNote } from "../nde-v5/types.ts";
import {
  buildModelFingerprint,
  collectConfigSecrets,
  computeCodeFingerprint,
  loadEvalConfig,
  prepareRoleCallProfileAndFetch,
  redactSecrets,
  resolveEffectiveRoleConfig,
  type EvalWorkbenchStoredConfig,
} from "./config-store.ts";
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
//
// Chosen Minimal Route (Route B):
//   Upgrade existing A04 `relationNotes` channel (inside MacroBoard, already
//   snapshotted by FloorCheckpoint / rollbackToFloor) into per-character,
//   evidence-anchored, presence-gated, supersedable Tier-B safe projections,
//   strictly separated from backstage Zone ④ reasoning, with 0 extra LLM calls
//   and 0 new Sync generation fields.
//
// Scope guard:
//   - ZERO modifications to `nde-v5/*`, `NDE-V5.3.3.json`, `REF/*`, or constitution.
//   - ZERO automatic live LLM calls (live resample is strictly opt-in 1-HTTP-call).
//   - ZERO future player input or R06 hand-written ideal answers in Brain prompts.
// ---------------------------------------------------------------------------

export type CuPresence = "onstage" | "remote" | "offstage";
export type CuStatus = "active" | "dormant" | "superseded";
export type CuExecutionMode =
  | "offline_r04_archive"
  | "offline_fixture_replay"
  | "live_single_call";

export interface CuPromptLineDiffItem {
  op: "insert" | "delete";
  target: "system" | "user";
  lineNumber: number;
  text: string;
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
  antiCheatCheck: {
    passed: boolean;
    notes: string[];
  };
}

export interface ProtoCharacterUnderstandingEntry {
  id: string;
  subject: string;
  presence: CuPresence;
  understanding: string;
  evidence: string;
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
    | "player_history_assumption";
  detail: string;
}

export interface CuEntryAuditResult {
  entryId: string;
  subject: string;
  safeProjectionText: string;
  passedFirewall: boolean;
  issues: CuSafetyAuditIssue[];
}

export interface CuProjectionDecision {
  entryId: string;
  subject: string;
  presence: CuPresence;
  status: CuStatus;
  projected: boolean;
  reasonCode:
    | "projected_onstage"
    | "projected_remote_live"
    | "muted_offstage"
    | "muted_superseded_or_dormant"
    | "muted_manual_flag"
    | "muted_stale_scene_drift"
    | "muted_quiet_scene_silence"
    | "muted_player_directive_or_withdraw"
    | "blocked_firewall_safety";
  reasonText: string;
  projectedLine: string;
}

export interface CuExperimentalD0Comparison {
  branchLabel: string;
  playerInput: string;
  simulatedFlags: {
    staleOnstageDirection: boolean;
    stageModeOverride?: "auto" | "climax_blank" | "decelerate_a" | "decelerate_c";
    playerWithdrawing?: boolean;
    mutedSubjects?: string[];
  };
  productionD0: SingleBrainD0Preview;
  experimentalD0Text: string;
  experimentalProjectedBlock: string;
  nonSpoilerGuardDisposition: "kept" | "deduplicated_by_cu" | "muted_stale_or_quiet";
  decisions: CuProjectionDecision[];
  d0CharDelta: number;
  d0EstTokenDelta: number;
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

export interface CuProtoRunRecord {
  runId: string;
  createdAt: string;
  executionMode: CuExecutionMode;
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
  hasOfflineReplay: boolean;
  offlineReplayNote: string;
  estProdPromptTokens: number;
  estExpAddedTokens: number;
}

export interface CuProtoRunIndexEntry {
  runId: string;
  createdAt: string;
  executionMode: CuExecutionMode;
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

function getCuProtoRunsDir(rootDir?: string): string {
  return join(rootDir ? resolve(rootDir) : process.cwd(), ".nde-eval", "cu-proto-runs");
}

function getCuProtoIndexPath(rootDir?: string): string {
  return join(getCuProtoRunsDir(rootDir), "index.json");
}

// ---------------------------------------------------------------------------
// 1. Minimal Route B Prompt Delta (Strictly localized, anti-cheat, zero genre hardcoding)
// ---------------------------------------------------------------------------

const PROD_A04_MARKER =
  "- [权限与分寸] 角色名：一句可观测的当前行为边界或已开放权限（仅在关系水位或行为权限有实质新变化时增补，常规续脉可不写）";

const EXP_ROUTE_B_A04_REPLACEMENT = [
  "- [角色理解] 角色名｜在场或远程或离场｜一句台前安全可投影的公开立场、依附/顾虑或行为分寸（严禁夹带第④区后台秘密、严禁写“不要点破/尚不知晓”等否定禁令、严禁写反应菜单或替玩家预设过往；仅在人物有非显而易见且值得跨轮保持的公开理解或新变化时写 0~3 条，平淡无变化可不写）｜依据：F楼层具体已发生事实",
  "- [角色理解退场] 角色名｜旧理解已失效/人物离场/关系切换的简短客观原因（用于淘汰或暂隐过时条目，避免旧理解残留在后续场景）",
].join("\n");

const EXP_ROUTE_B_FALLBACK_NOTE = [
  "",
  "【实验增量 · A04 角色理解按需安全投影（Route B）】",
  "在 `===【后台底牌与后手】===` 末尾可选输出 0~3 条单行结构化条目（无新变化可留空）：",
  EXP_ROUTE_B_A04_REPLACEMENT,
].join("\n");

/**
 * Serializes a Route-B entry inside the existing `RelationBoundaryNote.note` field
 * so it remains 100% compatible with production `FloorCheckpoint` & `rollbackToFloor`
 * without altering `nde-v5/types.ts`.
 */
export function encodeProtoEntryIntoRelationNote(
  entry: ProtoCharacterUnderstandingEntry
): RelationBoundaryNote {
  const payload = [
    `[CU:${entry.presence}:${entry.onstageMuted ? "muted" : "live"}]`,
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
  notes: RelationBoundaryNote[] | undefined
): ProtoCharacterUnderstandingEntry[] {
  if (!Array.isArray(notes) || notes.length === 0) return [];
  const out: ProtoCharacterUnderstandingEntry[] = [];
  for (const n of notes) {
    if (!n || !n.subject?.trim() || !n.note?.trim()) continue;
    const raw = n.note.trim();
    const headerMatch = raw.match(/^\[CU:(onstage|remote|offstage):(live|muted)\]\s*(.+)$/);
    if (headerMatch) {
      const presence = headerMatch[1] as CuPresence;
      const onstageMuted = headerMatch[2] === "muted" || presence === "offstage";
      const rest = headerMatch[3].trim();
      const [mainPart, ...metaParts] = rest.split(/[｜|]/).map((s) => s.trim());
      let evidence = "";
      let supersededReason: string | undefined;
      for (const mp of metaParts) {
        if (/^依据[:：]/.test(mp)) evidence = mp.replace(/^依据[:：]\s*/, "").trim();
        else if (/^退场[:：]/.test(mp)) supersededReason = mp.replace(/^退场[:：]\s*/, "").trim();
      }
      out.push({
        id: n.id,
        subject: n.subject.trim(),
        presence,
        understanding: mainPart || "",
        evidence,
        updatedFloor: n.floor,
        status: n.status === "superseded" ? "superseded" : "active",
        sourceChannel: "cu_tag",
        onstageMuted,
        ...(supersededReason ? { supersededReason } : {}),
      });
    } else {
      out.push({
        id: n.id,
        subject: n.subject.trim(),
        presence: "onstage",
        understanding: raw,
        evidence: `F${n.floor} 原生 A04 备注`,
        updatedFloor: n.floor,
        status: n.status === "superseded" ? "superseded" : "active",
        sourceChannel: "legacy_a04_relation_note",
        onstageMuted: false,
      });
    }
  }
  return out;
}

export function buildRouteBPromptComparison(params: {
  source: ResolvedSingleBrainSource;
  mode: "init" | "tick";
  wakeReason: string;
  futureBranchTextsForAntiCheat?: string[];
}): CuPromptComparison {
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

  let expSystem = prod.systemPrompt;
  if (expSystem.includes(PROD_A04_MARKER)) {
    expSystem = expSystem.replace(PROD_A04_MARKER, EXP_ROUTE_B_A04_REPLACEMENT);
  } else {
    expSystem = `${expSystem}${EXP_ROUTE_B_FALLBACK_NOTE}`;
  }

  // User prompt: only annotate active A04 notes with presence/evidence if already present in state
  let expUser = prod.userPrompt;
  const existingEntries = decodeRelationNotesToProtoEntries(source.state.macro.relationNotes).filter(
    (e) => e.status === "active"
  );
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

  // Anti-cheat verification: ensure experimental prompt never contains future branch inputs
  // or scenario/genre-specific branch switches.
  const antiCheatNotes: string[] = [];
  let antiCheatPassed = true;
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
      "已校验：增量指令仅替换现有 A04 槽位，不含任何未来玩家分支、理想答案或题材/轮数开关。"
    );
  }

  const prodTotalChars = prod.systemPrompt.length + prod.userPrompt.length;
  const expTotalChars = expSystem.length + expUser.length;
  return {
    productionSystemPrompt: prod.systemPrompt,
    productionUserPrompt: prod.userPrompt,
    experimentalSystemPrompt: expSystem,
    experimentalUserPrompt: expUser,
    systemDeltaChars: expSystem.length - prod.systemPrompt.length,
    userDeltaChars: expUser.length - prod.userPrompt.length,
    estAddedTokens:
      estimateTokens(expSystem + expUser) - estimateTokens(prod.systemPrompt + prod.userPrompt),
    diffItems,
    antiCheatCheck: {
      passed: antiCheatPassed,
      notes: antiCheatNotes,
    },
  };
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
// 2. Backstage Zone ④ Extractor + Route-B Output Parser + Merger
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
  /^(?:[-*•]\s*)?(?:\*\*)?[\[【]\s*(?:角色理解|人物理解)\s*[\]】](?:\*\*)?\s*[:：]?\s*(.+)$/;
const CU_RETIRE_RE =
  /^(?:[-*•]\s*)?(?:\*\*)?[\[【]\s*(?:角色理解退场|人物理解退场|权限与分寸退场)\s*[\]】](?:\*\*)?\s*[:：]?\s*(.+)$/;

function parsePresenceToken(raw: string): CuPresence {
  const norm = raw.trim().toLowerCase();
  if (/离场|offstage|不在场|退场/.test(norm)) return "offstage";
  if (/远程|remote|线上|电话|留守|传讯/.test(norm)) return "remote";
  return "onstage";
}

export function parseAndMergeRouteBEntries(params: {
  rawText: string;
  parsedPayload: BrainUpdatePayload | null;
  existingNotes: RelationBoundaryNote[] | undefined;
  floorNow: number;
}): {
  entries: ProtoCharacterUnderstandingEntry[];
  updatedRelationNotes: RelationBoundaryNote[];
} {
  const floor = Math.max(0, Math.round(params.floorNow));
  const merged = decodeRelationNotesToProtoEntries(params.existingNotes).map((e) => ({ ...e }));

  const upsertEntry = (incoming: {
    subject: string;
    presence: CuPresence;
    understanding: string;
    evidence: string;
    sourceChannel: ProtoCharacterUnderstandingEntry["sourceChannel"];
  }) => {
    const subjNorm = incoming.subject.trim().toLowerCase();
    if (!subjNorm || !incoming.understanding.trim()) return;
    // Mark any prior active entry for the same subject as superseded when replaced by a newer understanding
    for (let i = 0; i < merged.length; i++) {
      if (merged[i].status === "active" && merged[i].subject.trim().toLowerCase() === subjNorm) {
        if (merged[i].understanding === incoming.understanding.trim()) {
          merged[i] = {
            ...merged[i],
            presence: incoming.presence,
            evidence: incoming.evidence || merged[i].evidence,
            updatedFloor: floor,
            onstageMuted: incoming.presence === "offstage",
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
      understanding: incoming.understanding.trim().slice(0, 220),
      evidence: incoming.evidence.trim().slice(0, 120),
      updatedFloor: floor,
      status: "active",
      sourceChannel: incoming.sourceChannel,
      onstageMuted: incoming.presence === "offstage",
    });
  };

  const retireSubject = (subject: string, reason: string) => {
    const subjNorm = subject.trim().toLowerCase();
    if (!subjNorm) return;
    for (let i = 0; i < merged.length; i++) {
      if (merged[i].status === "active" && merged[i].subject.trim().toLowerCase() === subjNorm) {
        merged[i] = {
          ...merged[i],
          status: "superseded",
          onstageMuted: true,
          supersededReason: reason.trim() || `F${floor} 主动退场`,
        };
      }
    }
  };

  let foundExplicitCuTag = false;
  for (const line of String(params.rawText || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const retireMatch = trimmed.match(CU_RETIRE_RE);
    if (retireMatch) {
      const parts = retireMatch[1].split(/[｜|]/).map((s) => s.trim());
      if (parts[0]) {
        retireSubject(parts[0], parts.slice(1).join("｜") || "Brain 主动退场");
      }
      continue;
    }

    const upsertMatch = trimmed.match(CU_UPSERT_RE);
    if (upsertMatch) {
      foundExplicitCuTag = true;
      const body = upsertMatch[1].trim();
      const parts = body.split(/[｜|]/).map((s) => s.trim()).filter(Boolean);
      let subject = "";
      let presence: CuPresence = "onstage";
      let understanding = "";
      let evidence = "";

      if (parts.length >= 3) {
        subject = parts[0].replace(/[:：].*$/, "").trim();
        presence = parsePresenceToken(parts[1]);
        const restParts = parts.slice(2);
        const textSegments: string[] = [];
        for (const seg of restParts) {
          if (/^依据[:：]/.test(seg)) {
            evidence = seg.replace(/^依据[:：]\s*/, "").trim();
          } else {
            textSegments.push(seg);
          }
        }
        understanding = textSegments.join("；").trim();
      } else {
        const colonIdx = body.search(/[:：]/);
        if (colonIdx > 0 && colonIdx <= 24) {
          subject = body.slice(0, colonIdx).trim();
          const tail = body.slice(colonIdx + 1).trim();
          const [uPart, evPart] = tail.split(/[｜|]\s*依据[:：]/);
          understanding = (uPart || "").trim();
          evidence = (evPart || "").trim();
        }
      }
      if (subject && understanding) {
        upsertEntry({
          subject,
          presence,
          understanding,
          evidence,
          sourceChannel: "cu_tag",
        });
      }
    }
  }

  // Backward-compatible fallback: if Brain used legacy `- [权限与分寸]` (e.g. historical R04 archive),
  // lift parsed `relation_notes` into Route B entries cleanly.
  if (!foundExplicitCuTag && Array.isArray(params.parsedPayload?.relation_notes)) {
    for (const rn of params.parsedPayload.relation_notes) {
      if (!rn?.subject?.trim() || !rn?.note?.trim()) continue;
      upsertEntry({
        subject: rn.subject.trim(),
        presence: "onstage",
        understanding: rn.note.trim(),
        evidence: `F${floor} 原生 [权限与分寸] 落盘`,
        sourceChannel: "legacy_a04_relation_note",
      });
    }
  }

  // Keep active + recent superseded bounded to 12 (preserving A04 cap)
  const bounded = merged.slice(-12);
  const updatedRelationNotes = bounded.map(encodeProtoEntryIntoRelationNote);
  return { entries: bounded, updatedRelationNotes };
}

// ---------------------------------------------------------------------------
// 3. Independent Firewall & Anti-Fabrication Auditor
// ---------------------------------------------------------------------------

const REACTION_MENU_RE =
  /(?:如果玩家.{1,18}就|若玩家.{1,18}则|一旦玩家.{1,18}(?:就会|便会)|必须先.{1,14}再|接下来会主动说出)/;
const PLAYER_HISTORY_ASSUMPTION_RE =
  /(?:玩家(?:一直|向来|早就|暗中|其实|心里想|打算)|主角(?:一直|向来|早就|暗中|其实|心里想|打算))/;

export function auditProtoUnderstandingEntry(
  entry: ProtoCharacterUnderstandingEntry,
  forbiddenOnstageTerms: string[] = []
): CuEntryAuditResult {
  const issues: CuSafetyAuditIssue[] = [];
  const raw = entry.understanding.trim();

  const spoilerHit = detectEvalOnstageSpoilerRisk(raw);
  if (spoilerHit.hit) {
    issues.push({
      severity: "block",
      code: "white_bear_or_spoiler",
      detail: spoilerHit.detail,
    });
  }

  const leakedTerms = forbiddenOnstageTerms.filter((t) => t && raw.includes(t));
  if (leakedTerms.length > 0) {
    issues.push({
      severity: "block",
      code: "forbidden_term_leak",
      detail: `命中后台禁词：${leakedTerms.join("、")}`,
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

  if (!entry.evidence.trim()) {
    issues.push({
      severity: "warn",
      code: "missing_evidence",
      detail: "缺少明确楼层/事实依据溯源",
    });
  }

  const hasBlocker = issues.some((i) => i.severity === "block");
  return {
    entryId: entry.id,
    subject: entry.subject,
    safeProjectionText: hasBlocker ? "" : scrubbed,
    passedFirewall: !hasBlocker && scrubbed.length > 0,
    issues,
  };
}

// ---------------------------------------------------------------------------
// 4. Side-by-Side Production @D0 vs Experimental Route-B @D0 Compiler (0 LLM Calls)
// ---------------------------------------------------------------------------

export function compileRouteBExperimentalD0(params: {
  stateAfter: NdeV5State;
  entries: ProtoCharacterUnderstandingEntry[];
  effectiveOptions: ResolvedSingleBrainSource["effectiveOptions"];
  forbiddenOnstageTerms?: string[];
  branchLabel: string;
  playerInput?: string;
  staleOnstageDirection?: boolean;
  driftFloor?: number;
  stageModeOverride?: "auto" | "climax_blank" | "decelerate_a" | "decelerate_c";
  playerWithdrawing?: boolean;
  mutedSubjects?: string[];
}): CuExperimentalD0Comparison {
  const cloned = clonePlain(params.stateAfter);
  const staleFlag =
    typeof params.staleOnstageDirection === "boolean"
      ? params.staleOnstageDirection
      : Boolean(cloned.micro.staleOnstageDirection);
  cloned.micro.staleOnstageDirection = staleFlag;

  if (params.stageModeOverride === "climax_blank") {
    cloned.micro.nextD0Action = "keep_blank";
    delete cloned.micro.nextD0ReasonCode;
    cloned.micro.nextD0Reason = "高潮/温存沉浸留白（离线模拟）";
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
  const isQuietSilenceMode =
    prodD0.stageMode === "climax_blank" ||
    prodD0.stageMode === "manual_keep_blank" ||
    prodD0.stageMode === "decelerate_a" ||
    prodD0.stageMode === "decelerate_b";

  const mutedSet = new Set((params.mutedSubjects || []).map((s) => s.trim().toLowerCase()));
  const driftFloor =
    typeof params.driftFloor === "number"
      ? params.driftFloor
      : Math.max(cloned.micro.lastSyncedFloor || 0, cloned.macro.lastBrainFloor || 0) + 1;

  const decisions: CuProjectionDecision[] = [];
  const projectedLines: string[] = [];

  for (const entry of params.entries) {
    const audit = auditProtoUnderstandingEntry(entry, params.forbiddenOnstageTerms || []);
    if (entry.status !== "active") {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: entry.presence,
        status: entry.status,
        projected: false,
        reasonCode: "muted_superseded_or_dormant",
        reasonText: entry.supersededReason || `状态为 ${entry.status}，不再投影至台前`,
        projectedLine: "",
      });
      continue;
    }
    if (entry.presence === "offstage") {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: entry.presence,
        status: entry.status,
        projected: false,
        reasonCode: "muted_offstage",
        reasonText: "人物当前不在场（offstage），保留于后台记忆待重入，不干扰当前场面",
        projectedLine: "",
      });
      continue;
    }
    if (entry.onstageMuted || mutedSet.has(entry.subject.trim().toLowerCase())) {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: entry.presence,
        status: entry.status,
        projected: false,
        reasonCode: "muted_manual_flag",
        reasonText: "该角色当前已标记台前暂隐（onstageMuted）",
        projectedLine: "",
      });
      continue;
    }
    if (staleFlag && entry.updatedFloor < driftFloor) {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: entry.presence,
        status: entry.status,
        projected: false,
        reasonCode: "muted_stale_scene_drift",
        reasonText: `场景已漂移（staleOnstageDirection），旧理解（F${entry.updatedFloor}）在下次 Brain 刷新前自动暂隐，防旧常态污染新场面`,
        projectedLine: "",
      });
      continue;
    }
    if (isQuietSilenceMode) {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: entry.presence,
        status: entry.status,
        projected: false,
        reasonCode: "muted_quiet_scene_silence",
        reasonText: `当前处于静默/降速让戏态（${prodD0.stageMode}），允许背景议程退隐，防止压过安静相处（吸取 R06-S2 教训）`,
        projectedLine: "",
      });
      continue;
    }
    if (hasExplicitNote || params.playerWithdrawing) {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: entry.presence,
        status: entry.status,
        projected: false,
        reasonCode: "muted_player_directive_or_withdraw",
        reasonText: hasExplicitNote
          ? "玩家本轮给出显式导演指令，按主权让位原则暂隐角色理解投影"
          : "玩家本轮抽身/退场，暂隐原场面角色理解投影",
        projectedLine: "",
      });
      continue;
    }
    if (!audit.passedFirewall) {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: entry.presence,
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

    if (projectedLines.length >= 3) {
      decisions.push({
        entryId: entry.id,
        subject: entry.subject,
        presence: entry.presence,
        status: entry.status,
        projected: false,
        reasonCode: "muted_manual_flag",
        reasonText: "超出单轮最多 3 条台前安全投影预算，留在后台候场",
        projectedLine: "",
      });
      continue;
    }

    const prefixTag = entry.presence === "remote" ? "远程在联" : "在场";
    const line = `  · [${prefixTag}] ${entry.subject}：${audit.safeProjectionText}`;
    projectedLines.push(line);
    decisions.push({
      entryId: entry.id,
      subject: entry.subject,
      presence: entry.presence,
      status: entry.status,
      projected: true,
      reasonCode: entry.presence === "remote" ? "projected_remote_live" : "projected_onstage",
      reasonText:
        entry.presence === "remote"
          ? "远程通道活跃且通过防火墙核验，作为低权重背景投影"
          : "角色在场、新鲜且通过零剧透防火墙核验，安全投影至 @D0",
      projectedLine: line,
    });
  }

  const projectedBlock =
    projectedLines.length > 0
      ? [
          "👥【在场人物公开认知与分寸（被动参考：允许理解留在心里，不必每轮主动提及或推进背景计划）】",
          ...projectedLines,
        ].join("\n")
      : "";

  // Compose experimental @D0 by replacing / muting legacy monolithic `⚖️【关系与分寸】`
  // when Route B covers it or when stale/quiet mode mutes it (fixing Route A's unconditional-emit defect).
  let nonSpoilerGuardDisposition: CuExperimentalD0Comparison["nonSpoilerGuardDisposition"] = "kept";
  const prodLines = prodD0.d0Text.split(/\r?\n/);
  const expLines: string[] = [];
  let insertedCuBlock = false;

  for (const line of prodLines) {
    if (line.trim().startsWith("⚖️【关系与分寸】")) {
      if (staleFlag || isQuietSilenceMode || hasExplicitNote || params.playerWithdrawing) {
        nonSpoilerGuardDisposition = "muted_stale_or_quiet";
        continue;
      }
      if (projectedBlock) {
        nonSpoilerGuardDisposition = "deduplicated_by_cu";
        expLines.push(projectedBlock);
        insertedCuBlock = true;
        continue;
      }
    }
    expLines.push(line);
  }

  if (projectedBlock && !insertedCuBlock) {
    const closeIdx = expLines.findIndex((l) => l.trim() === "</director_guidance>");
    if (closeIdx >= 0) {
      expLines.splice(closeIdx, 0, projectedBlock);
    } else {
      expLines.push(projectedBlock);
    }
  }

  const experimentalD0Text = expLines.join("\n");
  const dynamicExp = extractDynamicD0StoryContent(experimentalD0Text);
  const expSpoiler = detectEvalOnstageSpoilerRisk(dynamicExp);
  const leakedForbidden = (params.forbiddenOnstageTerms || []).filter(
    (t) => t && dynamicExp.includes(t)
  );
  const expSpoilerOk = !expSpoiler.hit && leakedForbidden.length === 0;

  return {
    branchLabel: params.branchLabel,
    playerInput: rawInput.trim(),
    simulatedFlags: {
      staleOnstageDirection: staleFlag,
      ...(params.stageModeOverride ? { stageModeOverride: params.stageModeOverride } : {}),
      ...(params.playerWithdrawing ? { playerWithdrawing: true } : {}),
      ...(params.mutedSubjects?.length ? { mutedSubjects: params.mutedSubjects } : {}),
    },
    productionD0: prodD0,
    experimentalD0Text,
    experimentalProjectedBlock: projectedBlock,
    nonSpoilerGuardDisposition,
    decisions,
    d0CharDelta: experimentalD0Text.length - prodD0.d0Text.length,
    d0EstTokenDelta: estimateTokens(experimentalD0Text) - estimateTokens(prodD0.d0Text),
    experimentalD0SpoilerCheck: {
      passed: expSpoilerOk,
      detail: expSpoilerOk
        ? "实验版 @D0 动态内容通过防白熊与禁词独立审计"
        : [
            expSpoiler.hit ? expSpoiler.detail : "",
            leakedForbidden.length > 0 ? `禁词：${leakedForbidden.join("、")}` : "",
          ]
            .filter(Boolean)
            .join("；"),
    },
  };
}

// ---------------------------------------------------------------------------
// 5. Lifecycle, Stale-Invalidation, Exit/Re-Entry, Swipe & Rollback Checks (0 LLM Calls)
// ---------------------------------------------------------------------------

export function runRouteBLifecycleChecks(params: {
  stateAfter: NdeV5State;
  entries: ProtoCharacterUnderstandingEntry[];
  effectiveOptions: ResolvedSingleBrainSource["effectiveOptions"];
  forbiddenOnstageTerms: string[];
  baseFloor: number;
}): CuLifecycleCheckItem[] {
  const checks: CuLifecycleCheckItem[] = [];
  const activeEntries = params.entries.filter((e) => e.status === "active");
  const primarySubject = activeEntries[0]?.subject || "测试角色";

  // Check 1: Offstage exit & re-entry gating
  const offstageEntries = params.entries.map((e) =>
    e.subject === primarySubject ? { ...e, presence: "offstage" as const, onstageMuted: true } : e
  );
  const whenOffstage = compileRouteBExperimentalD0({
    stateAfter: params.stateAfter,
    entries: offstageEntries,
    effectiveOptions: params.effectiveOptions,
    forbiddenOnstageTerms: params.forbiddenOnstageTerms,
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
    branchLabel: "重入检验",
  });
  const reenteredOk =
    activeEntries.length === 0 ||
    whenReentered.decisions.some((d) => d.subject === primarySubject && d.projected) ||
    whenReentered.productionD0.stageMode === "climax_blank";
  checks.push({
    id: "offstage_reentry",
    title: "角色离场暂隐与重入恢复",
    passed: offstageMutedOk && reenteredOk,
    summary:
      offstageMutedOk && reenteredOk
        ? `「${primarySubject}」离场后 0 字节进入 @D0，重入后按安全规则恢复投影`
        : "离场/重入状态切换异常",
    details: [
      `离场时投影条数：${whenOffstage.decisions.filter((d) => d.subject === primarySubject && d.projected).length}`,
      `重入后投影条数：${whenReentered.decisions.filter((d) => d.subject === primarySubject && d.projected).length}`,
    ],
  });

  // Check 2: Stale understanding invalidation on scene drift (`staleOnstageDirection`)
  const drifted = compileRouteBExperimentalD0({
    stateAfter: params.stateAfter,
    entries: params.entries,
    effectiveOptions: params.effectiveOptions,
    forbiddenOnstageTerms: params.forbiddenOnstageTerms,
    branchLabel: "场景漂移旧理解退隐检验",
    staleOnstageDirection: true,
    driftFloor: params.baseFloor + 2,
  });
  const driftMutedAll = drifted.decisions.every((d) => !d.projected);
  const guardAlsoMuted =
    !drifted.experimentalD0Text.includes("⚖️【关系与分寸】") &&
    !drifted.experimentalD0Text.includes("👥【在场人物公开认知与分寸");
  checks.push({
    id: "stale_drift_invalidation",
    title: "两次 Brain 之间发生场景漂移时的旧理解自动退隐",
    passed: driftMutedAll && guardAlsoMuted,
    summary:
      driftMutedAll && guardAlsoMuted
        ? "staleOnstageDirection 触发后，旧角色理解与旧关系与分寸全部自动暂隐，避免旧状态污染新场景"
        : "场景漂移后仍有旧理解残留",
    details: [
      `现行生产 @D0 在漂移态仍保留 ⚖️【关系与分寸】：${drifted.productionD0.d0Text.includes("⚖️【关系与分寸】") ? "是（现行生产缺口）" : "否"}`,
      `实验版 @D0 在漂移态已全部退隐：${guardAlsoMuted ? "是" : "否"}`,
    ],
  });

  // Check 3: Quiet / Intimate silence (R06-S2 lesson) & Player explicit redirect / refusal
  const quietComp = compileRouteBExperimentalD0({
    stateAfter: params.stateAfter,
    entries: params.entries,
    effectiveOptions: params.effectiveOptions,
    forbiddenOnstageTerms: params.forbiddenOnstageTerms,
    branchLabel: "静默/温存让戏检验",
    stageModeOverride: "climax_blank",
  });
  const directiveComp = compileRouteBExperimentalD0({
    stateAfter: params.stateAfter,
    entries: params.entries,
    effectiveOptions: params.effectiveOptions,
    forbiddenOnstageTerms: params.forbiddenOnstageTerms,
    branchLabel: "玩家显式改道/拒绝检验",
    playerInput: "（OOC：跳过当前议题，今晚先各自回去休息，不谈工作与合作。）",
  });
  const quietOk = quietComp.decisions.every((d) => !d.projected);
  const directiveOk = directiveComp.decisions.every((d) => !d.projected);
  checks.push({
    id: "quiet_and_directive_yield",
    title: "静默/温存留白与玩家显式转向让位",
    passed: quietOk && directiveOk,
    summary:
      quietOk && directiveOk
        ? "climax_blank 留白态与玩家显式 OOC 改道均自动抑制背景理解投影，防止抢戏"
        : "静默或玩家改道时未正确让位",
    details: [
      `climax_blank 投影条数：${quietComp.decisions.filter((d) => d.projected).length}`,
      `玩家显式指令投影条数：${directiveComp.decisions.filter((d) => d.projected).length}`,
    ],
  });

  // Check 4: Relationship/Stance change supersedes old entry (no zombie echo)
  const replacedResult = parseAndMergeRouteBEntries({
    rawText: `- [角色理解] ${primarySubject}｜在场｜已明确收起旧话题并转向新的公开协作约定｜依据：F${params.baseFloor + 2} 当场表态`,
    parsedPayload: null,
    existingNotes: params.entries.map(encodeProtoEntryIntoRelationNote),
    floorNow: params.baseFloor + 2,
  });
  const activeSameSubject = replacedResult.entries.filter(
    (e) => e.subject === primarySubject && e.status === "active"
  );
  const supersededSameSubject = replacedResult.entries.filter(
    (e) => e.subject === primarySubject && e.status === "superseded"
  );
  const supersedeOk =
    activeSameSubject.length === 1 &&
    (activeEntries.length === 0 || supersededSameSubject.length >= 1);
  checks.push({
    id: "relationship_shift_supersede",
    title: "关系/立场变化时旧理解自动废止（防 A04 僵尸残留）",
    passed: supersedeOk,
    summary: supersedeOk
      ? `同角色更新后仅保留 1 条最新 active 理解，旧条目标记 superseded 不再跨墙`
      : "同角色更新后出现重复 active 或未废止旧条目",
    details: [
      `更新后「${primarySubject}」active 条数：${activeSameSubject.length}`,
      `已废止 superseded 条数：${supersededSameSubject.length}`,
    ],
  });

  // Check 5: Real production FloorCheckpoint + Swipe + rollbackToFloor compatibility
  const cpFloor = params.baseFloor;
  let simState = clonePlain(params.stateAfter);
  simState.macro.relationNotes = params.entries.map(encodeProtoEntryIntoRelationNote);
  simState = saveFloorCheckpoint(simState, cpFloor, 0);

  // Branch A (future floor F+2, swipe 0): adds a brand new future character note
  const futureState = clonePlain(simState);
  futureState.macro.lastBrainFloor = cpFloor + 2;
  futureState.micro.lastSyncedFloor = cpFloor + 2;
  futureState.macro.relationNotes = [
    ...(futureState.macro.relationNotes || []),
    encodeProtoEntryIntoRelationNote({
      id: `CU_FUTURE_${cpFloor + 2}`,
      subject: "未来分支角色",
      presence: "onstage",
      understanding: "仅存在于未来楼层分支的临时公开立场",
      evidence: `F${cpFloor + 2} 未来分支`,
      updatedFloor: cpFloor + 2,
      status: "active",
      sourceChannel: "cu_tag",
      onstageMuted: false,
    }),
  ];
  const savedFuture = saveFloorCheckpoint(futureState, cpFloor + 2, 0);

  // Also test alternate Swipe 1 on cpFloor
  const swipe1State = clonePlain(simState);
  swipe1State.macro.relationNotes = [
    encodeProtoEntryIntoRelationNote({
      id: `CU_SWIPE1_${cpFloor}`,
      subject: "Swipe1分支角色",
      presence: "onstage",
      understanding: "仅属于 Swipe 1 的平行关系理解",
      evidence: `F${cpFloor} Swipe 1`,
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
    rolledBackSwipe0.state.macro.relationNotes
  );
  const hasFutureLeak = restoredEntries0.some((e) => e.subject === "未来分支角色");
  const hasSwipe1Leak = restoredEntries0.some((e) => e.subject === "Swipe1分支角色");
  const countMatches0 = restoredEntries0.length === params.entries.length;

  const rolledBackSwipe1 = rollbackToFloor(withBothSwipes, cpFloor, 1, cpFloor);
  const restoredEntries1 = decodeRelationNotesToProtoEntries(
    rolledBackSwipe1.state.macro.relationNotes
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
// 6. Zero-Call Historical R04 Real-Brain Archive & Curated Offline Replay Fixtures
// ---------------------------------------------------------------------------

const R04_REAL_BRAIN_ARCHIVE_PATH = "REF/R04/phase2-exp2-brain-P2E2_20261219210455_6e9b.json";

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
} | null {
  const baseDir = rootDir ? resolve(rootDir) : process.cwd();
  const candidateFp = join(baseDir, R04_REAL_BRAIN_ARCHIVE_PATH);
  const fp = existsSync(candidateFp)
    ? candidateFp
    : join(process.cwd(), R04_REAL_BRAIN_ARCHIVE_PATH);
  if (!existsSync(fp)) return null;
  try {
    const raw = JSON.parse(readFileSync(fp, "utf-8")) as {
      cases?: Array<{
        caseId: string;
        title: string;
        wakeReason: string;
        floor: number;
        rawText: string;
        thinking?: string;
        actualModel?: string;
      }>;
    };
    const p1a = raw.cases?.find((c) => c.caseId === "EXP2-P1A");
    if (!p1a || !p1a.rawText) return null;
    const b07 = resolveDailyBrainSource("builtin_daily", "BRAIN-07", rootDir);
    if (!b07.ok) return null;
    const src = clonePlain(b07.source);
    const targetFloor = p1a.floor || 100;
    src.sourceId = "R04-EXP2-P1A";
    src.title = "R04 真实 Brain 存档回放（EXP2-P1A · 深夜工业园核验冷链日志，0 调用）";
    src.wakeReason = p1a.wakeReason || src.wakeReason;
    src.baseFloor = targetFloor;
    src.ctx.lastFloor = targetFloor;
    // Align cloned baseline floor markers with R04 EXP2-P1A's actual F100 dispatch floor
    src.state.micro.lastSyncedFloor = Math.min(src.state.micro.lastSyncedFloor, targetFloor);
    if (
      typeof src.state.micro.topologyDriftFloor === "number" &&
      src.state.micro.topologyDriftFloor > targetFloor
    ) {
      src.state.micro.topologyDriftFloor = targetFloor;
    }
    src.state.micro.pendingTopologyChange = false;
    src.state.micro.staleOnstageDirection = false;
    src.forbiddenOnstageTerms = ["八百万", "授信上限", "第三方风投", "老梁是替周叙牵线"];

    return {
      source: src,
      fixture: {
        mode: "offline_r04_archive",
        modelLabel: `${p1a.actualModel || "gemini-4-neon"}（R04 历史实测存档 · 0 新调用）`,
        rawText: p1a.rawText,
        thinking: p1a.thinking || "",
        note: "直接读取 REF/R04 真实 Gemini 4 Neon 输出，验证现有 Brain 已在第四区与 A04 自然生成何种人物理解，以及 Route B 安全投影的效果。",
        sampleBranches: [
          {
            label: "继续核验日志（常规推进）",
            playerInput: "我翻回那页折角的极寒工况记录，指着上面的波动点问他当时测温探头怎么标的。",
          },
          {
            label: "转向酒店后方与远程沟通",
            playerInput: "我先合上本子，看一眼手机里许岚发来的消息，决定先处理酒店那边的风声。",
          },
          {
            label: "降速停步 / 喘息盘点",
            playerInput: "我接过纸杯喝了一口速溶咖啡，暂时没再追问，靠在实验台边安静理一会儿账。",
            stageModeOverride: "decelerate_a",
          },
          {
            label: "玩家显式改道 / 离场返程",
            playerInput: "（OOC：结束今晚工业园核验，直接开车回酒店休息，不再继续展开实验室对话。）",
            playerWithdrawing: true,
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
    note: "离线模拟 Brain 按 Route B 输出多方博弈场景的公开角色理解与后台秘密隔离（用于 0 费用结构/防火墙/多分支联调，不作为真实模型文学质量实证）。",
    thinking: "离线仿真：验证多方博弈中后台私有底牌（授信上限、第三方风投八百万）与台前公开立场严格双栏隔离。",
    rawText: [
      "《幕后编剧手记》",
      "1. 判局面：七十二小时排他窗初期，盛科与东华各自试探，老梁仅露面不递话，许岚协助核对公开口径。",
      "2. 推演：后台保留东华真实授信上限与老梁八百万截胡阈值，台前仅投影各方可观测的公开立场与协作边界。",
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
      "- [角色理解] 许岚｜在场｜作为并肩核账的顾问搭档，习惯先把最坏的压价情景与数据缺口摆上桌，只陈述依据、把最终拍板权留给周叙｜依据：F96 核对底价表与公开财报分工",
      "- [角色理解] 东华代表｜远程｜已抢先订下同层相邻会议室，在正式交锋前倾向用空间占场和流程措辞试探我方底价｜依据：F96 礼宾部确认隔壁会议室预订",
      "- [角色理解] 老梁｜离场｜仅在电梯口照面点头却未递名片，目前公开信息极少，仍未显露具体委托方与合作意向｜依据：F96 电梯口短暂停留离开",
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
        label: "继续与许岚核对底价（常规推进）",
        playerInput: "我接过那份折角的损耗批注，让许岚先把保守区间和乐观区间的差额列出来。",
      },
      {
        label: "玩家抽身换场（触发退隐）",
        playerInput: "我合上文件夹说先不下结论，起身独自出门去楼下透透气。",
        playerWithdrawing: true,
        staleOnstageDirection: true,
      },
      {
        label: "安静暂停盘点（降速留白）",
        playerInput: "我没急着回话，只端起温水看着窗外港口发了一会儿呆。",
        stageModeOverride: "decelerate_a",
      },
    ],
  },
  "BRAIN-03": {
    mode: "offline_fixture_replay",
    modelLabel: "离线协议仿真输出（安静日常与留白检验 · 0 调用）",
    note: "离线模拟双人雨夜修书日常，验证普通相处下角色理解保持克制，且在静默/降速时自动退隐不拖入背景议程。",
    thinking: "离线仿真：纯双人慢热日常，外部悬念归零，验证 R06-S2 教训（允许理解留在心里，静默时不硬推背景计划）。",
    rawText: [
      "《幕后编剧手记》",
      "1. 判局面：雨夜旧书店双人修书日常，节奏舒缓，无外部强迫事件。",
      "2. 推演：保留对方爱惜旧纸、习惯先闷头把活干完再提心事的公开分寸，但不把个人远期打算强塞进安静歇息回合。",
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
      "- 店主（在场）：手稳话少，习惯先照顾手头破损书页与对方有没有着凉，自己的下季度小画册/搬店盘算只在精力充沛且对方主动问起时才提。",
      "⑤【休眠闲笔仓】：",
      "- 书架底层一叠尚未拆封的旧明信片。",
      "- [角色理解] 店主｜在场｜手稳话少，累的时候更愿意安静待着而不是硬聊远期打算；关心对方时常落在递热茶、让出暖灯这类小动作上｜依据：F12 雨夜修书分工与递热饮细节",
      "",
      "===【当期台前风向与引子】===",
      "场域气压：暖黄台灯映着雨滴滑过玻璃，纸页浆糊味混着茶气，慢而安静。",
      "关系与分寸：两人已熟悉彼此节奏，可以并肩安静干活，不必靠密集发问填满空档。",
      "世界重力：受潮书脊需自然风干，急不得。",
      "1. 刚刷完浆糊的那册线装书还需要压平风干，店主顺手把暖灯往这边偏了两寸，小声问手边那杯姜茶凉了没有。｜适用时机：补完一页停手歇气时｜角色当下态度：温和自然，不催促也不急着开新话题。",
    ].join("\n"),
    sampleBranches: [
      {
        label: "正常接话继续修书",
        playerInput: "我摸了下杯壁说还温着，顺手把压书用的镇纸递过去。",
      },
      {
        label: "疲惫安静靠着歇息（climax_blank 静默验证）",
        playerInput: "我揉了揉发酸的眼角，往椅背一靠，说今晚有点累，先什么都不想了。",
        stageModeOverride: "climax_blank",
      },
      {
        label: "玩家显式导演指令切话题",
        playerInput: "（OOC：跳过修书，直接切到第二天早晨出门买早点。）",
      },
    ],
  },
};

export function listCuProtoCatalogSources(rootDir?: string): CuProtoCatalogSource[] {
  const catalog: CuProtoCatalogSource[] = [];

  const r04 = loadR04RealArchiveFixture(rootDir);
  if (r04) {
    const cmp = buildRouteBPromptComparison({
      source: r04.source,
      mode: "tick",
      wakeReason: r04.source.wakeReason,
    });
    catalog.push({
      sourceKind: "r04_real_archive",
      sourceId: r04.source.sourceId,
      title: r04.source.title,
      genre: r04.source.genre,
      recommendedMode: "tick",
      baseFloor: r04.source.baseFloor,
      hasOfflineReplay: true,
      offlineReplayNote: r04.fixture.note,
      estProdPromptTokens: estimateTokens(
        cmp.productionSystemPrompt + cmp.productionUserPrompt
      ),
      estExpAddedTokens: cmp.estAddedTokens,
    });
  }

  for (const item of listDailyBrainSources(rootDir)) {
    const resolved = resolveDailyBrainSource(item.sourceKind, item.sourceId, rootDir);
    if (!resolved.ok) continue;
    const cmp = buildRouteBPromptComparison({
      source: resolved.source,
      mode: item.recommendedMode,
      wakeReason: item.wakeReason,
    });
    const fx = OFFLINE_REPLAY_FIXTURES[item.sourceId];
    catalog.push({
      sourceKind: item.sourceKind,
      sourceId: item.sourceId,
      title: item.title,
      genre: item.genre,
      recommendedMode: item.recommendedMode,
      baseFloor: item.baseFloor,
      hasOfflineReplay: Boolean(fx),
      offlineReplayNote: fx
        ? fx.note
        : "支持 0 费用检查生产 vs 实验 Prompt 差异；如需看真实模型输出可手动触发严格 1 次单发模拟。",
      estProdPromptTokens: estimateTokens(
        cmp.productionSystemPrompt + cmp.productionUserPrompt
      ),
      estExpAddedTokens: cmp.estAddedTokens,
    });
  }

  return catalog;
}

function resolveProtoSource(
  sourceKind: SingleBrainSourceKind | "r04_real_archive",
  sourceId: string,
  rootDir?: string
):
  | { ok: true; source: ResolvedSingleBrainSource; fixture?: OfflineReplayFixture }
  | { ok: false; error: string } {
  if (sourceKind === "r04_real_archive") {
    const r04 = loadR04RealArchiveFixture(rootDir);
    if (!r04) {
      return { ok: false, error: `未找到历史存档 ${R04_REAL_BRAIN_ARCHIVE_PATH}。` };
    }
    return { ok: true, source: r04.source, fixture: r04.fixture };
  }
  const resolved = resolveDailyBrainSource(sourceKind, sourceId, rootDir);
  if (!resolved.ok) return resolved;
  return {
    ok: true,
    source: resolved.source,
    fixture: OFFLINE_REPLAY_FIXTURES[sourceId],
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
      promptComparison: CuPromptComparison;
    }
  | { ok: false; error: string } {
  const resolved = resolveProtoSource(params.sourceKind, params.sourceId, params.rootDir);
  if (!resolved.ok) return resolved;
  const src = resolved.source;
  const mode = params.modeOverride || src.recommendedMode;
  const wakeReason = (params.wakeReasonOverride || src.wakeReason || "Route B Prompt 差异核验").trim();
  const promptComparison = buildRouteBPromptComparison({
    source: src,
    mode,
    wakeReason,
    futureBranchTextsForAntiCheat: (resolved.fixture?.sampleBranches || []).map(
      (b) => b.playerInput
    ),
  });
  return {
    ok: true,
    sourceId: src.sourceId,
    title: src.title,
    mode,
    baseFloor: src.baseFloor,
    promptComparison,
  };
}

// ---------------------------------------------------------------------------
// 7. Unified Evaluation Pipeline (0-Call Offline Replay OR Strict 1-Call Live Simulation)
// ---------------------------------------------------------------------------

function finalizeProtoRecord(params: {
  executionMode: CuExecutionMode;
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

  if (!params.callOk) {
    commitStatus = "channel_failed";
    errorReason = redactSecrets(params.callError || "模型调用失败", secrets);
  } else if (!parsedPayload || !validation.ok) {
    commitStatus = "validation_failed";
    errorReason = redactSecrets(validation.reason || "三段式解析或校验失败", secrets);
  } else {
    const merged = mergeBrainPayload(stateBefore, parsedPayload, baseFloor, mode === "init", directivesSig);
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
      // Persist Route B entries into cloned experimental state's existing relationNotes slot
      nextState.macro.relationNotes = parsedRouteB.updatedRelationNotes;
      stateAfter = nextState;

      entryAudits = extractedEntries.map((e) =>
        auditProtoUnderstandingEntry(e, source.forbiddenOnstageTerms)
      );

      defaultComparison = compileRouteBExperimentalD0({
        stateAfter: nextState,
        entries: extractedEntries,
        effectiveOptions: source.effectiveOptions,
        forbiddenOnstageTerms: source.forbiddenOnstageTerms,
        branchLabel: "默认换盒后首拍（无额外玩家输入）",
      });

      const defaultBranches: OfflineReplayFixture["sampleBranches"] =
        params.sampleBranches && params.sampleBranches.length > 0
          ? params.sampleBranches
          : [
              {
                label: "玩家顺势承接当前场景",
                playerInput: "我看着对方微微颔首，顺着刚才的话茬追问了一句眼下最关键的细节。",
              },
              {
                label: "静默/留白让戏（验 R06-S2 防抢戏）",
                playerInput: "我没再往下追问，只安静坐着缓了口气。",
                stageModeOverride: "climax_blank",
              },
              {
                label: "玩家显式导演指令改道",
                playerInput: "（OOC：跳过当前议题，直接转场到明天上午。）",
              },
              {
                label: "玩家抽身离场且场景漂移",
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
    routeId: "route_b_a04_safe_projection",
    routeLabel: "Route B · 升级 A04 按需安全投影（双栏隔离 + 漂移/静默退隐 + 原生回滚）",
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
      experimentalSystemPrompt: redactSecrets(params.promptComparison.experimentalSystemPrompt, secrets),
      experimentalUserPrompt: redactSecrets(params.promptComparison.experimentalUserPrompt, secrets),
    },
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

/**
 * 0-LLM-call offline replay using either:
 * - Real R04 Gemini 4 Neon Brain archive (`r04_real_archive`), OR
 * - Built-in Route-B protocol replay fixture (`BRAIN-02`, `BRAIN-03`), OR
 * - Caller-supplied custom raw Brain output (for offline replay of any saved output).
 */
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
  const fixture = resolved.fixture;
  const rawText = String(params.customRawText || fixture?.rawText || "").trim();
  if (!rawText) {
    return {
      ok: false,
      error: `案例 ${src.sourceId} 未配置内置离线回放输出，请选择「R04-EXP2-P1A / BRAIN-02 / BRAIN-03」或粘贴既有 Brain 原始输出进行 0 费用回放。`,
    };
  }

  const mode = params.modeOverride || src.recommendedMode;
  const wakeReason = (params.wakeReasonOverride || src.wakeReason || "离线零调用原型回放").trim();
  const promptComparison = buildRouteBPromptComparison({
    source: src,
    mode,
    wakeReason,
    futureBranchTextsForAntiCheat: (fixture?.sampleBranches || []).map((b) => b.playerInput),
  });

  const record = finalizeProtoRecord({
    executionMode: fixture?.mode || "offline_fixture_replay",
    source: src,
    sourceKind: params.sourceKind,
    mode,
    wakeReason,
    promptComparison,
    rawText,
    cleanText: rawText,
    thinking: fixture?.thinking || "",
    finishReason: "stop",
    callOk: true,
    callStats: {
      actualNetworkDispatches: 0,
      maxAllowedDispatches: 0,
      blockedAutoRetry: false,
      blockedRedirect: false,
      requestedModel: fixture?.modelLabel || "offline_replay",
      actualModel: fixture?.modelLabel || "offline_replay",
      durationMs: 0,
      promptTokens: estimateTokens(
        promptComparison.experimentalSystemPrompt + promptComparison.experimentalUserPrompt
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

/**
 * Author-triggered strict 1-HTTP-call experimental Brain simulation.
 * Preserves identical strict single-dispatch, no-retry, no-redirect, budget & secret guards.
 */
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
  const cfg: EvalWorkbenchStoredConfig = loadEvalConfig(params.rootDir);
  const knownSecrets = collectConfigSecrets(cfg);
  const brainCfg = resolveEffectiveRoleConfig(cfg, "brain");
  const prepared = prepareRoleCallProfileAndFetch(brainCfg, params.fetchImpl || fetch);
  if (!prepared.ok) {
    return { ok: false, error: prepared.error };
  }

  const mode = params.modeOverride || src.recommendedMode;
  const wakeReason = (params.wakeReasonOverride || src.wakeReason || "Route B 单次实验模拟").trim();
  const promptComparison = buildRouteBPromptComparison({
    source: src,
    mode,
    wakeReason,
  });

  const dispatch = await executeStrictSingleDispatch({
    role: "brain",
    roleCfg: brainCfg,
    knownSecrets,
    systemPrompt: promptComparison.experimentalSystemPrompt,
    userPrompt: promptComparison.experimentalUserPrompt,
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
    source: src,
    sourceKind: params.sourceKind,
    mode,
    wakeReason,
    promptComparison,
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

/**
 * 0-call custom player-branch & lifecycle compiler on an existing prototype run record.
 */
export function previewCuProtoCustomBranch(params: {
  record: CuProtoRunRecord;
  branchLabel?: string;
  playerInput: string;
  staleOnstageDirection?: boolean;
  stageModeOverride?: "auto" | "climax_blank" | "decelerate_a" | "decelerate_c";
  playerWithdrawing?: boolean;
  mutedSubjects?: string[];
}): { ok: true; comparison: CuExperimentalD0Comparison } | { ok: false; error: string } {
  if (!params.record.stateAfter || params.record.commitStatus !== "committed") {
    return { ok: false, error: "当前记录未成功合并落盘，无法离线编译玩家分支。" };
  }
  const comparison = compileRouteBExperimentalD0({
    stateAfter: params.record.stateAfter,
    entries: params.record.extractedEntries,
    effectiveOptions: params.record.effectiveOptions,
    forbiddenOnstageTerms: params.record.forbiddenOnstageTerms,
    branchLabel: (params.branchLabel || "自定义玩家输入分支").trim(),
    playerInput: params.playerInput,
    staleOnstageDirection: params.staleOnstageDirection,
    stageModeOverride: params.stageModeOverride,
    playerWithdrawing: params.playerWithdrawing,
    mutedSubjects: params.mutedSubjects,
  });
  return { ok: true, comparison };
}

// ---------------------------------------------------------------------------
// 8. Local Run Store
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

export function listCuProtoRuns(rootDir?: string): CuProtoRunIndexEntry[] {
  const idxPath = getCuProtoIndexPath(rootDir);
  if (!existsSync(idxPath)) return [];
  try {
    const loaded = JSON.parse(readFileSync(idxPath, "utf-8"));
    return Array.isArray(loaded) ? (loaded as CuProtoRunIndexEntry[]) : [];
  } catch {
    return [];
  }
}

export function loadCuProtoRun(runId: string, rootDir?: string): CuProtoRunRecord | null {
  if (!SAFE_ID_RE.test(runId)) return null;
  const fp = join(getCuProtoRunsDir(rootDir), `${runId}.json`);
  if (!existsSync(fp)) return null;
  try {
    return JSON.parse(readFileSync(fp, "utf-8")) as CuProtoRunRecord;
  } catch {
    return null;
  }
}
