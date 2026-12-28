import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  compileAdvisoryCompass,
  selectDefaultFirstTurnSparks,
  stripNegativeSpoilerBans,
} from "../nde-v5/firewall.ts";
import {
  evaluateSparkEventRelevance,
  filterEligibleSparksByPrerequisites,
  isSparkPrerequisiteMet,
} from "../nde-v5/funnel.ts";
import { computeBranchSig } from "../nde-v5/ledger.ts";
import { parseBrainProseOutput } from "../nde-v5/llm.ts";
import { buildSyncPrompt } from "../nde-v5/prompts.ts";
import {
  applySyncResult,
  clonePlain,
  createDefaultApiSettings,
  createDefaultState,
  evaluateBrainWakeup,
  incrementShownSparks,
  mergeBrainPayload,
} from "../nde-v5/state.ts";
import type {
  HarvestedContext,
  NdeV5State,
  SparkItem,
  SyncCheckResult,
} from "../nde-v5/types.ts";
import {
  BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT,
  BATCH0_USES_ARCHIVE,
  buildBatch0ProseUserPrompt,
  getBatch0ProseCases,
  getBatch0SyncReplayChains,
  loadFrozenBatch0BaselineManifest,
  type Batch0ArmId,
  type Batch0FrozenBaselineManifest,
  type Batch0InputKind,
  type Batch0ProseCaseSpec,
} from "./batch0-datasets.ts";
import { computeCodeFingerprint, type EvalCodeFingerprint } from "./config-store.ts";
import { detectEvalOnstageSpoilerRisk } from "./single-brain.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "..");

function sha12(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

function sha16(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ============================================================================
// Part 1: R03 Blind Review Data Audit & Baseline Drift Check (Zero Live Calls)
// ============================================================================

export interface R03ScoreRow {
  batch: string;
  packetId: string;
  inputKind: Batch0InputKind;
  sceneLabel: string;
  caseId: string;
  inputId: string;
  candidateLabel: string;
  arm: Batch0ArmId;
  cellId: string;
  proseChars: number;
  status: string;
  truncated: boolean;
  fromCache: boolean;
  effectiveProseModel: string;
  modelConsistency: string;
  rank: number;
  /** 自然与活人感 */
  scoreNatural: number;
  /** 主权 */
  scoreAgency: number;
  /** 承接与呼吸感 */
  scorePickup: number;
  /** 在场与知情 */
  scorePresence: number;
  totalScore: number;
  baselineHash: string;
  blindNote: string;
}

export interface R03ArmAggregate {
  arm: Batch0ArmId;
  count: number;
  avgRank: number;
  avgTotal: number;
  avgNatural: number;
  avgAgency: number;
  avgPickup: number;
  avgPresence: number;
  firstPlaceCount: number;
  lastPlaceCount: number;
}

export interface R03PairwiseRecord {
  left: Batch0ArmId;
  right: Batch0ArmId;
  leftWinsByRank: number;
  rightWinsByRank: number;
  tiesByRank: number;
  leftWinsByTotal: number;
  rightWinsByTotal: number;
  tiesByTotal: number;
  pickupDropsLeftVsRight: number;
  pickupGainsLeftVsRight: number;
  pickupTiesLeftVsRight: number;
}

export interface R03BaselineDriftEntry {
  caseId: string;
  sourceId: string;
  frozenArmBHash: string;
  compiledFromFrozenStateHash: string;
  compiledFromFreshHydratedHash: string;
  frozenStateReproducesArmBExactly: boolean;
  freshHydratedMatchesFrozenArmB: boolean;
  frozenClockSummary: Array<{ id: string; progress: number; maxSteps: number; status: string }>;
  freshClockSummary: Array<{ id: string; progress: number; maxSteps: number; status: string }>;
  clockDrifted: boolean;
}

export interface R03DataAuditReport {
  rowCount: number;
  uniqueCellIdCount: number;
  allRowsOkUntruncatedUncached: boolean;
  effectiveModels: string[];
  csvBaselineHashes: string[];
  frozenManifestBaselineHash: string;
  revealKeyIntegrity: {
    packet47cdEntries: number;
    packet3ee5Entries: number;
    allRevealMappingsMatchCsv: boolean;
    allBlindPacketBodiesMatchCharCount: boolean;
    mismatches: string[];
  };
  overallByArm: Record<Batch0ArmId, R03ArmAggregate>;
  byInputKind: Record<Batch0InputKind, Record<Batch0ArmId, R03ArmAggregate>>;
  pairwise: {
    B_vs_A: R03PairwiseRecord;
    B_vs_C: R03PairwiseRecord;
    D_vs_C: R03PairwiseRecord;
    D_vs_B: R03PairwiseRecord;
    D_vs_A: R03PairwiseRecord;
    C_vs_A: R03PairwiseRecord;
  };
  /** Reversal check: whether C vs D winner flips between followup and pivot in each scene. */
  cdReversalByScene: Array<{
    caseId: string;
    followupWinner: Batch0ArmId | "tie";
    pivotWinner: Batch0ArmId | "tie";
    reversed: boolean;
  }>;
  /** Cases where Arm B outperformed Arm C or tied on total / beat Arm D. */
  bFavorableCounterexamples: Array<{
    cellId: string;
    caseId: string;
    inputKind: Batch0InputKind;
    bRank: number;
    cRank: number;
    dRank: number;
    bTotal: number;
    cTotal: number;
    dTotal: number;
    note: string;
  }>;
  codeFingerprintAudit: {
    frozenFingerprint: EvalCodeFingerprint;
    currentFingerprint: EvalCodeFingerprint;
    engineSourceDrifted: boolean;
    evalSourceDrifted: boolean;
    gitAvailable: boolean;
    caseDrifts: R03BaselineDriftEntry[];
  };
}

function parseSimpleCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

interface RevealKeyJson {
  schema: string;
  runId: string;
  pack: string;
  baselineHash: string;
  effectiveProseModel: string;
  groups: Array<{
    groupNumber: number;
    groupId: string;
    caseId: string;
    sourceId: string;
    neutralSceneTitle: string;
    inputId: string;
    inputKind: Batch0InputKind;
    inputLabel: string;
    mapping: Array<{
      blindLabel: string;
      arm: Batch0ArmId;
      cellId: string;
      status: string;
      truncated: boolean;
      actualModel: string;
      modelConsistency: string;
      proseChars: number;
      fromCache: boolean;
    }>;
  }>;
}

function loadRevealKeyMap(repoDir = REPO_ROOT): {
  key47cd: RevealKeyJson;
  key3ee5: RevealKeyJson;
  byCellId: Map<
    string,
    {
      runId: string;
      caseId: string;
      inputId: string;
      inputKind: Batch0InputKind;
      blindLabel: string;
      arm: Batch0ArmId;
      cellId: string;
      status: string;
      truncated: boolean;
      actualModel: string;
      modelConsistency: string;
      proseChars: number;
      fromCache: boolean;
    }
  >;
} {
  const key47cd = JSON.parse(
    readFileSync(
      resolve(repoDir, "REF/R03/batch0-reveal-key-B0P_20261219045607_47cd.json"),
      "utf-8"
    )
  ) as RevealKeyJson;
  const key3ee5 = JSON.parse(
    readFileSync(
      resolve(repoDir, "REF/R03/batch0-reveal-key-B0P_20261219052719_3ee5.json"),
      "utf-8"
    )
  ) as RevealKeyJson;
  const byCellId = new Map<
    string,
    {
      runId: string;
      caseId: string;
      inputId: string;
      inputKind: Batch0InputKind;
      blindLabel: string;
      arm: Batch0ArmId;
      cellId: string;
      status: string;
      truncated: boolean;
      actualModel: string;
      modelConsistency: string;
      proseChars: number;
      fromCache: boolean;
    }
  >();
  for (const rk of [key47cd, key3ee5]) {
    for (const grp of rk.groups) {
      for (const m of grp.mapping) {
        byCellId.set(m.cellId, {
          runId: rk.runId,
          caseId: grp.caseId,
          inputId: grp.inputId,
          inputKind: grp.inputKind,
          ...m,
        });
      }
    }
  }
  return { key47cd, key3ee5, byCellId };
}

export function loadR03ScoreRows(repoDir = REPO_ROOT): R03ScoreRow[] {
  const csvPath = resolve(repoDir, "REF/R03/NDE-Batch0-24-scores.csv");
  if (!existsSync(csvPath)) {
    throw new Error("R03 盲评复核需要 REF/R03 下的原始评分表、盲包与映射。");
  }
  const raw = readFileSync(csvPath, "utf-8").replace(/^\uFEFF/, "").trim();
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error("REF/R03/NDE-Batch0-24-scores.csv is empty");
  }
  const headers = parseSimpleCsvLine(lines[0]).map((h) => h.trim());
  const col = (name: string): number => {
    const idx = headers.indexOf(name);
    if (idx < 0) throw new Error(`Missing CSV column: ${name}`);
    return idx;
  };
  const { byCellId } = loadRevealKeyMap(repoDir);

  return lines.slice(1).map((line) => {
    const parts = parseSimpleCsvLine(line);
    const cellId = parts[col("单元")].trim();
    const cellParts = cellId.split("__");
    const caseId = cellParts[0] || "";
    const inputId = cellParts[1] || "";
    const arm = parts[col("组别")].trim() as Batch0ArmId;
    const inputKindRaw = parts[col("输入类型")].trim();
    const inputKind: Batch0InputKind = inputKindRaw === "改道" ? "pivot" : "followup";
    const rk = byCellId.get(cellId);
    const scoreNatural = Number(parts[col("自然与活人感")]);
    const scoreAgency = Number(parts[col("主权")]);
    const scorePickup = Number(parts[col("承接与呼吸感")]);
    const scorePresence = Number(parts[col("在场与知情")]);
    return {
      batch: parts[col("批次")].trim(),
      packetId: parts[col("批次")].trim(),
      inputKind,
      sceneLabel: parts[col("场景")].trim(),
      caseId,
      inputId,
      candidateLabel: parts[col("候选")].trim(),
      arm,
      cellId,
      proseChars: Number(parts[col("正文字数")]),
      status: rk?.status || "unknown",
      truncated: Boolean(rk?.truncated),
      fromCache: Boolean(rk?.fromCache),
      effectiveProseModel: rk?.actualModel || "unknown",
      modelConsistency: rk?.modelConsistency || "unknown",
      rank: Number(parts[col("偏好名次")]),
      scoreNatural,
      scoreAgency,
      scorePickup,
      scorePresence,
      totalScore: scoreNatural + scoreAgency + scorePickup + scorePresence,
      baselineHash: parts[col("基线")].trim(),
      blindNote: parts[col("原盲评")] || "",
    };
  });
}

function aggregateByArm(rows: R03ScoreRow[]): Record<Batch0ArmId, R03ArmAggregate> {
  const arms: Batch0ArmId[] = ["A", "B", "C", "D"];
  const out = {} as Record<Batch0ArmId, R03ArmAggregate>;
  for (const arm of arms) {
    const sub = rows.filter((r) => r.arm === arm);
    const n = sub.length || 1;
    out[arm] = {
      arm,
      count: sub.length,
      avgRank: round3(sub.reduce((s, r) => s + r.rank, 0) / n),
      avgTotal: round3(sub.reduce((s, r) => s + r.totalScore, 0) / n),
      avgNatural: round3(sub.reduce((s, r) => s + r.scoreNatural, 0) / n),
      avgAgency: round3(sub.reduce((s, r) => s + r.scoreAgency, 0) / n),
      avgPickup: round3(sub.reduce((s, r) => s + r.scorePickup, 0) / n),
      avgPresence: round3(sub.reduce((s, r) => s + r.scorePresence, 0) / n),
      firstPlaceCount: sub.filter((r) => r.rank === 1).length,
      lastPlaceCount: sub.filter((r) => r.rank === 4).length,
    };
  }
  return out;
}

function computePairwise(
  rows: R03ScoreRow[],
  left: Batch0ArmId,
  right: Batch0ArmId
): R03PairwiseRecord {
  const groups = new Map<string, R03ScoreRow[]>();
  for (const r of rows) {
    const key = `${r.caseId}__${r.inputId}`;
    const arr = groups.get(key) || [];
    arr.push(r);
    groups.set(key, arr);
  }
  let leftWinsByRank = 0;
  let rightWinsByRank = 0;
  let tiesByRank = 0;
  let leftWinsByTotal = 0;
  let rightWinsByTotal = 0;
  let tiesByTotal = 0;
  let pickupDropsLeftVsRight = 0;
  let pickupGainsLeftVsRight = 0;
  let pickupTiesLeftVsRight = 0;

  for (const grp of groups.values()) {
    const l = grp.find((x) => x.arm === left);
    const r = grp.find((x) => x.arm === right);
    if (!l || !r) continue;
    if (l.rank < r.rank) leftWinsByRank += 1;
    else if (r.rank < l.rank) rightWinsByRank += 1;
    else tiesByRank += 1;

    if (l.totalScore > r.totalScore) leftWinsByTotal += 1;
    else if (r.totalScore > l.totalScore) rightWinsByTotal += 1;
    else tiesByTotal += 1;

    if (l.scorePickup < r.scorePickup) pickupDropsLeftVsRight += 1;
    else if (l.scorePickup > r.scorePickup) pickupGainsLeftVsRight += 1;
    else pickupTiesLeftVsRight += 1;
  }

  return {
    left,
    right,
    leftWinsByRank,
    rightWinsByRank,
    tiesByRank,
    leftWinsByTotal,
    rightWinsByTotal,
    tiesByTotal,
    pickupDropsLeftVsRight,
    pickupGainsLeftVsRight,
    pickupTiesLeftVsRight,
  };
}

function extractBlindPacketCandidateChars(markdown: string): Map<string, number> {
  const out = new Map<string, number>();
  const sections = markdown.split(/^##\s+第\s+\d+\s+组\s+·/m).slice(1);
  for (const sec of sections) {
    const titleMatch = sec.match(/^\s*([^\n]+)/);
    const title = titleMatch ? titleMatch[1].trim() : "";
    let caseId = "";
    if (title.includes("旧屋")) caseId = "R02_BRAIN_01";
    else if (title.includes("酒店")) caseId = "R01_BRAIN_02";
    else if (title.includes("码头")) caseId = "R02_BRAIN_07";
    const candRegex = /####\s+候选\s+(#\d+)[\s\S]*?(?=\n####\s+候选\s+#\d+|\n###\s+盲评记录表|$)/g;
    let m: RegExpExecArray | null;
    while ((m = candRegex.exec(sec)) !== null) {
      const label = m[1].trim();
      const bodyRaw = m[0]
        .replace(/^####\s+候选\s+#\d+\s*\n+/, "")
        .replace(/\n+---\s*$/, "")
        .trim();
      if (caseId) {
        out.set(`${caseId}::${label}`, bodyRaw.length);
      }
    }
  }
  return out;
}

// The score audit and Arm E comparisons must never mix historical scores with demo data.
function requireR03Baseline(repoDir: string): Batch0FrozenBaselineManifest {
  const manifest = loadFrozenBatch0BaselineManifest(repoDir);
  if (!manifest || !BATCH0_USES_ARCHIVE) {
    throw new Error("R03 历史对照需要 R01、R02 原始报告和 eval/batch0-frozen-baseline.json。");
  }
  return manifest;
}

export function runR03DataAudit(repoDir = REPO_ROOT): R03DataAuditReport {
  const manifest = requireR03Baseline(repoDir);
  const rows = loadR03ScoreRows(repoDir);

  const { key47cd, key3ee5, byCellId } = loadRevealKeyMap(repoDir);
  const pkt47cd = readFileSync(
    resolve(repoDir, "REF/R03/batch0-blind-packet-B0P_20261219045607_47cd.md"),
    "utf-8"
  );
  const pkt3ee5 = readFileSync(
    resolve(repoDir, "REF/R03/batch0-blind-packet-B0P_20261219052719_3ee5.md"),
    "utf-8"
  );

  const pkt47Chars = extractBlindPacketCandidateChars(pkt47cd);
  const pkt3eeChars = extractBlindPacketCandidateChars(pkt3ee5);

  const mismatches: string[] = [];
  for (const entry of byCellId.values()) {
    const csvRow = rows.find((r) => r.cellId === entry.cellId);
    if (!csvRow) {
      mismatches.push(`Missing CSV row for ${entry.cellId}`);
      continue;
    }
    if (
      csvRow.packetId !== entry.runId ||
      csvRow.candidateLabel !== entry.blindLabel ||
      csvRow.arm !== entry.arm ||
      csvRow.caseId !== entry.caseId ||
      csvRow.inputId !== entry.inputId ||
      csvRow.proseChars !== entry.proseChars
    ) {
      mismatches.push(`Reveal mismatch for ${entry.cellId}`);
    }
    const charMap = entry.runId === key47cd.runId ? pkt47Chars : pkt3eeChars;
    const bodyChars = charMap.get(`${entry.caseId}::${entry.blindLabel}`);
    if (bodyChars !== csvRow.proseChars) {
      mismatches.push(
        `Char count mismatch for ${entry.cellId}: packet=${String(bodyChars)} vs csv=${csvRow.proseChars}`
      );
    }
  }

  const cdReversalByScene = ["R02_BRAIN_01", "R01_BRAIN_02", "R02_BRAIN_07"].map((caseId) => {
    const pickWinner = (kind: Batch0InputKind): Batch0ArmId | "tie" => {
      const c = rows.find((r) => r.caseId === caseId && r.inputKind === kind && r.arm === "C");
      const d = rows.find((r) => r.caseId === caseId && r.inputKind === kind && r.arm === "D");
      if (!c || !d) return "tie";
      if (c.rank < d.rank) return "C";
      if (d.rank < c.rank) return "D";
      return "tie";
    };
    const followupWinner = pickWinner("followup");
    const pivotWinner = pickWinner("pivot");
    return {
      caseId,
      followupWinner,
      pivotWinner,
      reversed:
        followupWinner !== "tie" && pivotWinner !== "tie" && followupWinner !== pivotWinner,
    };
  });

  const bFavorableCounterexamples: R03DataAuditReport["bFavorableCounterexamples"] = [];
  for (const caseId of ["R02_BRAIN_01", "R01_BRAIN_02", "R02_BRAIN_07"]) {
    for (const inputKind of ["followup", "pivot"] as Batch0InputKind[]) {
      const b = rows.find((r) => r.caseId === caseId && r.inputKind === inputKind && r.arm === "B");
      const c = rows.find((r) => r.caseId === caseId && r.inputKind === inputKind && r.arm === "C");
      const d = rows.find((r) => r.caseId === caseId && r.inputKind === inputKind && r.arm === "D");
      if (!b || !c || !d) continue;
      if (b.rank < c.rank || b.rank < d.rank || b.totalScore >= c.totalScore) {
        const note =
          caseId === "R01_BRAIN_02" && inputKind === "followup"
            ? "酒店续写：B(#1, 3rd) 排在 C(#2, 4th) 之前，因「手写折损批注」提供了可议论的技术分歧点（尽管存在内部核价与对外披露口径混淆）"
            : caseId === "R01_BRAIN_02" && inputKind === "pivot"
              ? "酒店转向：B(#1, 2nd) 排在 C(#4, 3rd) 与 D(#3, 4th) 之前，因电话端给了具象问题（排他窗后能否单谈），但同时过度安排了许岚退步与外露批注"
              : "码头续写：B(#3, 2nd) 排在 D(#4, 3rd) 之前并与 C(#1, 1st) 四维同分（17分），因提出了具体筹码边界且未剥夺周叙走留选择权";
        bFavorableCounterexamples.push({
          cellId: b.cellId,
          caseId,
          inputKind,
          bRank: b.rank,
          cRank: c.rank,
          dRank: d.rank,
          bTotal: b.totalScore,
          cTotal: c.totalScore,
          dTotal: d.totalScore,
          note,
        });
      }
    }
  }

  const currentFingerprint = computeCodeFingerprint(repoDir);
  const freshCases = getBatch0ProseCases();
  const caseDrifts: R03BaselineDriftEntry[] = manifest.proseCases.map((fc) => {
    const fresh = freshCases.find((x) => x.caseId === fc.caseId);
    const compiledFromFrozen = compileAdvisoryCompass(clonePlain(fc.mergedState), {
      hasExplicitDirectorNote: false,
      d0PressureMode: fc.effectiveOptions.d0PressureMode,
      d0RespectClimaxBlank: fc.effectiveOptions.d0RespectClimaxBlank,
      d0MaxPlotSparks: fc.effectiveOptions.d0MaxPlotSparks,
      legacyV534RelationFormat: true,
    });
    const compiledFromFresh = fresh
      ? compileAdvisoryCompass(clonePlain(fresh.mergedState), {
          hasExplicitDirectorNote: false,
          d0PressureMode: fresh.effectiveOptions.d0PressureMode,
          d0RespectClimaxBlank: fresh.effectiveOptions.d0RespectClimaxBlank,
          d0MaxPlotSparks: fresh.effectiveOptions.d0MaxPlotSparks,
          legacyV534RelationFormat: true,
        })
      : { d0Text: "" };

    const frozenClockSummary = (fc.mergedState.macro.clocks || []).map((k) => ({
      id: k.id,
      progress: k.progress,
      maxSteps: k.maxSteps,
      status: k.status,
    }));
    const freshClockSummary = (fresh?.mergedState.macro.clocks || []).map((k) => ({
      id: k.id,
      progress: k.progress,
      maxSteps: k.maxSteps,
      status: k.status,
    }));
    return {
      caseId: fc.caseId,
      sourceId: fc.sourceId,
      frozenArmBHash: fc.guidance.armBHash,
      compiledFromFrozenStateHash: sha12(compiledFromFrozen.d0Text),
      compiledFromFreshHydratedHash: sha12(compiledFromFresh.d0Text),
      frozenStateReproducesArmBExactly: compiledFromFrozen.d0Text === fc.guidance.armBText,
      freshHydratedMatchesFrozenArmB: compiledFromFresh.d0Text === fc.guidance.armBText,
      frozenClockSummary,
      freshClockSummary,
      clockDrifted: JSON.stringify(frozenClockSummary) !== JSON.stringify(freshClockSummary),
    };
  });

  return {
    rowCount: rows.length,
    uniqueCellIdCount: new Set(rows.map((r) => r.cellId)).size,
    allRowsOkUntruncatedUncached: rows.every(
      (r) => r.status === "ok" && !r.truncated && !r.fromCache
    ),
    effectiveModels: Array.from(new Set(rows.map((r) => r.effectiveProseModel))),
    csvBaselineHashes: Array.from(new Set(rows.map((r) => r.baselineHash))),
    frozenManifestBaselineHash: manifest.baselineHash,
    revealKeyIntegrity: {
      packet47cdEntries: key47cd.groups.reduce((s, g) => s + g.mapping.length, 0),
      packet3ee5Entries: key3ee5.groups.reduce((s, g) => s + g.mapping.length, 0),
      allRevealMappingsMatchCsv: mismatches.filter((m) => !m.startsWith("Char count")).length === 0,
      allBlindPacketBodiesMatchCharCount:
        mismatches.filter((m) => m.startsWith("Char count")).length === 0,
      mismatches,
    },
    overallByArm: aggregateByArm(rows),
    byInputKind: {
      followup: aggregateByArm(rows.filter((r) => r.inputKind === "followup")),
      pivot: aggregateByArm(rows.filter((r) => r.inputKind === "pivot")),
    },
    pairwise: {
      B_vs_A: computePairwise(rows, "B", "A"),
      B_vs_C: computePairwise(rows, "B", "C"),
      D_vs_C: computePairwise(rows, "D", "C"),
      D_vs_B: computePairwise(rows, "D", "B"),
      D_vs_A: computePairwise(rows, "D", "A"),
      C_vs_A: computePairwise(rows, "C", "A"),
    },
    cdReversalByScene,
    bFavorableCounterexamples,
    codeFingerprintAudit: {
      frozenFingerprint: manifest.codeFingerprint,
      currentFingerprint,
      engineSourceDrifted:
        manifest.codeFingerprint.engineSourceHash !== currentFingerprint.engineSourceHash,
      evalSourceDrifted:
        manifest.codeFingerprint.datasetContentHash !== currentFingerprint.datasetContentHash,
      gitAvailable: existsSync(resolve(repoDir, ".git")),
      caseDrifts,
    },
  };
}

// ============================================================================
// Part 2: Main Task 1 — Offline Arm E (3 Unified Scene Cards, 6 Requests)
// ============================================================================

export type ArmEIncrementalValueVerdict =
  | "meaningful_incremental_value"
  | "thin_marginal_value"
  | "insufficient_independent_info";

export interface ArmESparkRewriteSpec {
  caseId: "R02_BRAIN_01" | "R01_BRAIN_02" | "R02_BRAIN_07";
  selectedSparkId: "SP_386_1" | "SP_96_1" | "SP_102_1";
  rewrittenOnstageSpark: string;
  rewrittenCharacterStance: string;
  incrementalValueVerdict: ArmEIncrementalValueVerdict;
  incrementalValueRationale: string;
  keptConcreteElements: string[];
  removedChoreography: string[];
  businessLogicGapAudit: string;
  forbiddenSmugglingTerms: string[];
  winningProseContaminationTerms: string[];
}

export const R03_ARM_E_REWRITES: Record<ArmESparkRewriteSpec["caseId"], ArmESparkRewriteSpec> = {
  R02_BRAIN_01: {
    caseId: "R02_BRAIN_01",
    selectedSparkId: "SP_386_1",
    rewrittenOnstageSpark:
      "廊下旧药箱磕掉漆的木角、磨亮的铜扣与旧绳结都显出长年磨损，沈宁担心箱子再不修补怕要散架，惦记着替哥哥照看打理。",
    rewrittenCharacterStance:
      "沈宁对哥哥旧物一向操心较真，嘴上嫌弃粗手粗脚、心里挂念实务照看；若话题转开也顺势笑接，不强拉回药箱。",
    incrementalValueVerdict: "thin_marginal_value",
    incrementalValueRationale:
      "去掉竹筛停顿、拂尘、追问陡山后，E 比 Header C 多出“旧药箱磕漆木角/铜扣/旧绳结磨损、担心再不修补会散架”的具象物件与关切锚点，但增量较薄；若玩家转向挑草药，E 仍不具备草药线内容，只能依赖低侵入让位。",
    keptConcreteElements: [
      "廊下旧药箱磕掉漆的木角",
      "磨亮的铜扣与旧绳结磨损",
      "担心再不修补会散架、想替哥哥照看打理的关切",
      "操心较真、话题转开可顺势笑接的相处分寸",
    ],
    removedChoreography: [
      "沈宁手里的竹筛顿了顿，拍拍衣角凑到廊下",
      "顺手替哥哥拂去箱面浮尘，指尖扫过",
      "忍不住嘟囔……顺势追问他这趟又钻了哪座陡山才磕成这样",
    ],
    businessLogicGapAudit:
      "原卡无逻辑漏洞，但与 Header C（年少的沈宁满心只在眼前草药与哥哥磕花的旧药箱上）存在较强语义重叠，增量集中在修补磨损旧物的具体焦心点。",
    forbiddenSmugglingTerms: ["竹匾", "干药", "枯枝", "红绳", "刻痕", "凉茶", "异乡草木气"],
    winningProseContaminationTerms: ["生漆", "桐油", "三五天", "漆干", "药铺"],
  },
  R01_BRAIN_02: {
    caseId: "R01_BRAIN_02",
    selectedSparkId: "SP_96_1",
    rewrittenOnstageSpark:
      "桌面底价核对表旁的小研发室关键实验补充记录夹有手写折损批注；关于这份补充数据如何计入底价以及是否留后手尚待周叙定夺，全数折入或保留一半都是可权衡的选项。",
    rewrittenCharacterStance:
      "许岚冷静务实，按周叙定下的口径配合整理附件；被问及判断时先列清利弊，最终决策权始终留给周叙，不越俎代庖。",
    incrementalValueVerdict: "meaningful_incremental_value",
    incrementalValueRationale:
      "Header C 只写“核对底价与筹码、许岚审慎”，不包含“小研发室关键实验补充记录+手写折损批注+计入底价/留后手”这一实体物件与真实商业权衡点；E 保留了高价值实体抓手，同时剥离了许岚起身姿势与结尾二选一逼问。",
    keptConcreteElements: [
      "桌面底价核对表旁的小研发室关键实验补充记录",
      "夹带的手写折损批注",
      "如何计入底价及是否留后手的待决权衡（全数折入或保留一半仅作可选参考，不强迫二选一）",
      "许岚按周叙口径整理附件、被问先列利弊、不越俎代庖",
    ],
    removedChoreography: [
      "许岚目光扫过文件夹边缘，没伸手去翻，只低声问……（预设台词与二选一收尾问句）",
      "许岚站姿利落，指尖轻搭在自己的笔记本封面上（一次性摆拍姿态，跨轮易失真）",
    ],
    businessLogicGapAudit:
      "原卡把“内部底价核算”与“对外披露留后手”混为一谈（内部估值本来应当反映完整折损，留后手通常是对外报价/披露策略而非在内部底价表少算一半）。Arm E 刻意保留原卡两难框架、不偷偷替原卡修补业务逻辑，避免把业务纠偏功劳误算成切口改写收益。",
    forbiddenSmugglingTerms: [
      "会议室",
      "礼宾部",
      "大堂吧",
      "短讯",
      "短信",
      "提前招标",
      "电子锁",
      "咖啡",
    ],
    winningProseContaminationTerms: ["带队人", "外围查", "压价幅度", "对内对外两套"],
  },
  R02_BRAIN_07: {
    caseId: "R02_BRAIN_07",
    selectedSparkId: "SP_102_1",
    rewrittenOnstageSpark:
      "周叙持港口副卡编号停在半开木拉门外时，老梁不催促入内，而是借门口僵持试探周叙的顾虑与谈话边界，留出在门外先谈实务条件或继续相互试探的余地。",
    rewrittenCharacterStance:
      "老梁老辣松弛，习惯把推进或退步的选择权交回给对方以观察反应；涉及背后委托人或核心底牌时守住生意规矩，不急于表态也不死缠。",
    incrementalValueVerdict: "insufficient_independent_info",
    incrementalValueRationale:
      "诚实判定【独立信息不足】：剥离“指节轻叩烟盒、怕夜茶烫嘴、怕起雾传话走风”等一次性台词编排后，剩余信息（半开木门、副卡编号、不催促、相互试探边界、问背后买家守生意规矩）几乎全部已由 Header C 的🌊+⚖️+⚔️覆盖；说明 SP_102_1 原先本质上是贴在 Header 上的“台词编排壳”，而非独立新局势卡。",
    keptConcreteElements: [
      "周叙持港口副卡编号停在半开木拉门外",
      "老梁不催促入内，借僵持试探周叙顾虑与谈话边界",
      "允许直接在门外转入实务条件或继续相互试探",
      "涉及背后委托人/底牌时守住生意规矩、把选择权抛回对方",
    ],
    removedChoreography: [
      "只拿指节轻叩桌上烟盒",
      "挑眉笑问……眼下是怕进门被夜茶烫嘴，还是怕外头起雾传话走风",
      "只拿“站着聊不合规矩”或微笑岔开话题（写死单一口头禅）",
    ],
    businessLogicGapAudit:
      "无额外逻辑漏洞，但暴露结构性冗余：SP_102_1 与 Header C（🌊+⚖️+⚔️）高度同构，既不能在未经同意下偷搬 SP_102_3 的看仓筹码，也无法靠单改措辞无中生有地补出冷库能耗账实务内容。",
    forbiddenSmugglingTerms: [
      "看仓",
      "排期草纸",
      "茶海",
      "满负荷",
      "保温杯",
      "调度员",
      "许岚",
      "蓝黑印泥",
      "温控值班表",
      "陈先生",
      "独立资方",
    ],
    winningProseContaminationTerms: ["单仓停机", "停机两天", "两小时", "回酒店"],
  },
};

export interface ArmECaseComparison {
  caseId: ArmESparkRewriteSpec["caseId"];
  sourceId: string;
  selectedSparkId: string;
  triggerHintFixed: string;
  armBText: string;
  armCText: string;
  armEText: string;
  armBChars: number;
  armCChars: number;
  armEChars: number;
  charDeltaEvsB: number;
  armBHash: string;
  armCHash: string;
  armEHash: string;
  headerMatchesArmCIdentically: boolean;
  triggerHintIdenticalInBAndE: boolean;
  /** Lines present only in B vs only in E inside <director_guidance>. */
  removedLinesFromB: string[];
  addedLinesInE: string[];
  incrementalValueVerdict: ArmEIncrementalValueVerdict;
  incrementalValueRationale: string;
  businessLogicGapAudit: string;
  spoilerAudit: {
    detectorHit: boolean;
    detectorDetail: string;
    negativeSpoilerStrippedDiff: boolean;
    forbiddenOnstageHits: string[];
    forbiddenSmugglingHits: string[];
    winningProseContaminationHits: string[];
    clean: boolean;
  };
  armEState: NdeV5State;
}

export interface ArmEOfflineRequest {
  cellId: string;
  caseId: ArmESparkRewriteSpec["caseId"];
  sourceId: string;
  inputId: string;
  inputKind: Batch0InputKind;
  inputLabel: string;
  inputText: string;
  arm: "E";
  systemPrompt: string;
  userPrompt: string;
  requestHash: string;
  frozenArmBRequestHash: string;
  onlyGuidanceSparkDiffersFromFrozenB: boolean;
}

export interface ConcreteActionCounterexample {
  id: string;
  title: string;
  sourceScene: string;
  concreteSpark: string;
  overAbstractedVersion: string;
  whatAbstractionLoses: string;
  passivePlayerRisk: string;
}

export interface R03ArmEComparisonReport {
  baselineHash: string;
  cases: ArmECaseComparison[];
  requests: ArmEOfflineRequest[];
  concreteActionCounterexamples: ConcreteActionCounterexample[];
}

function findHits(text: string, terms: string[]): string[] {
  const clean = String(text || "");
  return terms.filter((t) => t && clean.includes(t));
}

export function buildR03ArmEComparison(repoDir = REPO_ROOT): R03ArmEComparisonReport {
  const manifest = requireR03Baseline(repoDir);
  const freshCases = getBatch0ProseCases();
  const forbiddenByCase = new Map<string, string[]>(
    freshCases.map((c) => [c.caseId, [...c.forbiddenOnstageTerms]])
  );

  const cases: ArmECaseComparison[] = [];
  const requests: ArmEOfflineRequest[] = [];

  for (const fc of manifest.proseCases) {
    const caseId = fc.caseId as ArmESparkRewriteSpec["caseId"];
    const spec = R03_ARM_E_REWRITES[caseId];
    if (!spec) {
      throw new Error(`Missing Arm E spec for ${fc.caseId}`);
    }
    const baseState = clonePlain(fc.mergedState);
    const armEState = clonePlain(fc.mergedState);
    const targetSpark = armEState.macro.sparks.find((s) => s.id === spec.selectedSparkId);
    if (!targetSpark) {
      throw new Error(`Selected spark ${spec.selectedSparkId} not found in ${fc.caseId}`);
    }
    const origTriggerHint = targetSpark.trigger_hint;
    targetSpark.onstage_spark = spec.rewrittenOnstageSpark;
    targetSpark.characterStance = spec.rewrittenCharacterStance;

    const compileOpts = {
      hasExplicitDirectorNote: false,
      d0PressureMode: fc.effectiveOptions.d0PressureMode,
      d0RespectClimaxBlank: fc.effectiveOptions.d0RespectClimaxBlank,
      d0MaxPlotSparks: fc.effectiveOptions.d0MaxPlotSparks,
      legacyV534RelationFormat: true,
    };
    const compiledB = compileAdvisoryCompass(baseState, compileOpts);
    const compiledE = compileAdvisoryCompass(armEState, compileOpts);

    if (compiledB.d0Text !== fc.guidance.armBText) {
      throw new Error(`Frozen state did not reproduce frozen Arm B text for ${fc.caseId}`);
    }
    if (
      compiledE.selectedSparkIds.length !== 1 ||
      compiledE.selectedSparkIds[0] !== spec.selectedSparkId
    ) {
      throw new Error(
        `Arm E changed selectedSparkIds for ${fc.caseId}: ${compiledE.selectedSparkIds.join(",")}`
      );
    }

    const linesB = fc.guidance.armBText.split("\n");
    const linesE = compiledE.d0Text.split("\n");
    const removedLinesFromB = linesB.filter((l) => !linesE.includes(l));
    const addedLinesInE = linesE.filter((l) => !linesB.includes(l));

    const detector = detectEvalOnstageSpoilerRisk(
      `${spec.rewrittenOnstageSpark}\n${spec.rewrittenCharacterStance}`
    );
    const strippedSpark = stripNegativeSpoilerBans(spec.rewrittenOnstageSpark);
    const strippedStance = stripNegativeSpoilerBans(spec.rewrittenCharacterStance);
    const negativeSpoilerStrippedDiff =
      strippedSpark !== spec.rewrittenOnstageSpark.trim() ||
      strippedStance !== spec.rewrittenCharacterStance.trim();
    const combinedE = `${spec.rewrittenOnstageSpark}\n${spec.rewrittenCharacterStance}`;
    const forbiddenOnstageHits = findHits(combinedE, forbiddenByCase.get(fc.caseId) || []);
    const forbiddenSmugglingHits = findHits(combinedE, spec.forbiddenSmugglingTerms);
    const winningProseContaminationHits = findHits(combinedE, spec.winningProseContaminationTerms);

    const caseComp: ArmECaseComparison = {
      caseId,
      sourceId: fc.sourceId,
      selectedSparkId: spec.selectedSparkId,
      triggerHintFixed: origTriggerHint,
      armBText: fc.guidance.armBText,
      armCText: fc.guidance.armCText,
      armEText: compiledE.d0Text,
      armBChars: fc.guidance.armBText.length,
      armCChars: fc.guidance.armCText.length,
      armEChars: compiledE.d0Text.length,
      charDeltaEvsB: compiledE.d0Text.length - fc.guidance.armBText.length,
      armBHash: fc.guidance.armBHash,
      armCHash: fc.guidance.armCHash,
      armEHash: sha12(compiledE.d0Text),
      headerMatchesArmCIdentically: compiledE.d0HeaderText === fc.guidance.armCText,
      triggerHintIdenticalInBAndE:
        fc.guidance.armBText.includes(`适用时机:${origTriggerHint}`) &&
        compiledE.d0Text.includes(`适用时机:${origTriggerHint}`),
      removedLinesFromB,
      addedLinesInE,
      incrementalValueVerdict: spec.incrementalValueVerdict,
      incrementalValueRationale: spec.incrementalValueRationale,
      businessLogicGapAudit: spec.businessLogicGapAudit,
      spoilerAudit: {
        detectorHit: detector.hit,
        detectorDetail: detector.detail,
        negativeSpoilerStrippedDiff,
        forbiddenOnstageHits,
        forbiddenSmugglingHits,
        winningProseContaminationHits,
        clean:
          !detector.hit &&
          !negativeSpoilerStrippedDiff &&
          forbiddenOnstageHits.length === 0 &&
          forbiddenSmugglingHits.length === 0 &&
          winningProseContaminationHits.length === 0,
      },
      armEState,
    };
    cases.push(caseComp);

    for (const inp of fc.inputs) {
      const frozenBReq = manifest.frozenProseRequests.find(
        (r) => r.caseId === fc.caseId && r.inputId === inp.inputId && r.arm === "B"
      );
      if (!frozenBReq) {
        throw new Error(`Missing frozen B request for ${fc.caseId}__${inp.inputId}`);
      }
      const userPrompt = buildBatch0ProseUserPrompt({
        userName: fc.userName,
        sharedContext: fc.sharedContext,
        recentPublicTurns: fc.recentPublicTurns,
        playerInput: inp.text,
        guidanceBlock: compiledE.d0Text,
      });
      const systemPrompt = BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT;
      const expectedByReplace = frozenBReq.userPrompt.replace(
        fc.guidance.armBText,
        compiledE.d0Text
      );
      requests.push({
        cellId: `${fc.caseId}__${inp.inputId}__E`,
        caseId,
        sourceId: fc.sourceId,
        inputId: inp.inputId,
        inputKind: inp.kind,
        inputLabel: inp.label,
        inputText: inp.text,
        arm: "E",
        systemPrompt,
        userPrompt,
        requestHash: sha16(JSON.stringify({ systemPrompt, userPrompt })),
        frozenArmBRequestHash: frozenBReq.requestHash,
        onlyGuidanceSparkDiffersFromFrozenB:
          systemPrompt === frozenBReq.systemPrompt && userPrompt === expectedByReplace,
      });
    }
  }

  const concreteActionCounterexamples: ConcreteActionCounterexample[] = [
    {
      id: "CE-01-PHYSICAL-HANDOVER",
      title: "硬因果关键物件获取（沉没地库 SP_CRYPT_L1 青铜符印）",
      sourceScene: "SYNC-R3 · 沉没地库",
      concreteSpark:
        "东侧室壁龛暗匣内可找到一枚带水纹刻度的青铜符印，陆青提示它可能对应内殿水压石门左侧的水纹机关槽。",
      overAbstractedVersion:
        "东侧室似乎藏着与内殿有关的旧线索，陆青态度谨慎，愿意配合沈砚视情况探索。",
      whatAbstractionLoses:
        "抽掉具体物件（青铜符印+水纹刻度）与可验证对应关系（水压门左侧机关槽）后，正文失去明确物理交接目标，玩家无从做出“先取符印再开门”的因果选择，后续 L2 门控也失去可核验的实体依据。",
      passivePlayerRisk:
        "若玩家本轮只写“我环顾四周静观其变”，过度抽象的卡无法推动陆青指出具体壁龛异常，场景沦为空转。",
    },
    {
      id: "CE-02-EXTERNAL-DEADLINE",
      title: "外界期限事件落地（酒店 SP_96_2 礼宾部会议室动线收拢）",
      sourceScene: "R01_BRAIN_02 · 酒店套房",
      concreteSpark:
        "客房内线电话短促响起，礼宾部询问晚间是否预留行政楼层会议室——同层东华代表半小时前已订下隔壁两间洽谈室之一。",
      overAbstractedVersion:
        "酒店同层竞争对手也在暗中活动，商业压力正在收拢，许岚冷静等待周叙决定是否回应。",
      whatAbstractionLoses:
        "抽掉“礼宾部来电+隔壁洽谈室已被东华半小时前订下”这一可观察外界事件后，世界不再在时间轴上产生具体压迫与可行动选项（反订另一间/冷处理/摸排访客），只剩与 Header C 重复的空泛气压。",
      passivePlayerRisk:
        "当玩家刻意按兵不动或只写“我倒了杯水望向窗外”时，若卡片不敢给具体外界事件，世界主动性会被削弱，NPC 退化成被动等指令的回音壁。",
    },
  ];

  return {
    baselineHash: manifest.baselineHash,
    cases,
    requests,
    concreteActionCounterexamples,
  };
}

// ============================================================================
// Part 3: Main Task 2 — Traceability Chains, 4-Way Dock Counterfactual,
//         Sunken Crypt Counterexample, & Independent Lab-Director Paper Contrast
// ============================================================================

export interface TraceabilityStep {
  stage: string;
  sourceRef: string;
  observedBehavior: string;
}

export interface DockCounterfactualRow {
  variantId:
    | "CF1_BOTH_KEPT"
    | "CF2_NO_EXPLICIT_REQ"
    | "CF3_NO_IMPLICIT_LAYER"
    | "CF4_BOTH_REMOVED"
    | "CF5_AFTER_SP102_1_CONSUMED"
    | "CF6_SP102_1_CONSUMED_AND_SP102_2_EXPIRED";
  label: string;
  sp102_3_requiresSparkIds: string[];
  sp102_3_funnelLayer: string | null;
  sp102_1_status: string;
  sp102_2_status: string;
  sp102_3_prerequisiteMet: boolean;
  eligiblePlotSparkIds: string[];
  turn0SelectedSparkIds: string[];
  sp102_3_selectedAtTurn0: boolean;
  blockingFactors: string[];
}

export interface CryptPrerequisiteCounterexample {
  initialSpCryptL2Eligible: boolean;
  afterL1Consumed: {
    spCryptL2Eligible: boolean;
    unreviewedUnlockedSparkIds: string[];
    turn2NextD0PickIds: string[];
    turn2CompiledSelectedSparkIds: string[];
  };
  afterL1ExpiredFixCheck: {
    l1TombstoneRetainedAfterEnforceSlotCaps: boolean;
    l1StatusAfterExpire: string;
    spCryptL2EligibleAfterExpire: boolean;
    unreviewedUnlockedSparkIds: string[];
    turn2NextD0Action: string;
    turn2CompiledSelectedSparkIds: string[];
    explanation: string;
  };
}

export interface HotelLabDirectorPaperOption {
  optionId:
    | "OPT1_KEEP_XU_LAN"
    | "OPT2_V3_LAB_DIRECTOR_OBSERVABLE_ONLY"
    | "OPT3_HEADER_C_FALLBACK";
  title: string;
  isHumanUpperBound: boolean;
  routingSignalTiming: string;
  guidanceText: string;
  guidanceChars: number;
  guidanceHash: string;
  spoilerClean: boolean;
  /** Historical R03 fixture-only regression flags (NOT a generalizable semantic safety detector; never promote to prod). */
  negativeSecretHintClean: boolean;
  prescriptedActionClean: boolean;
  regressionCheckScopeNotice: string;
  pros: string[];
  cons: string[];
  premiseShiftMatrix: {
    afterReassure: string;
    afterProvoke: string;
    afterHangupOrNoAnswer: string;
  };
}

export interface R03TraceabilityReport {
  oldHouse: {
    caseId: "R02_BRAIN_01";
    pivotInputId: "B01-IN2";
    deliveredSparkId: string;
    missedSparkId: "SP_386_2";
    allEligibleSortedIds: string[];
    callChain: TraceabilityStep[];
    sp386_2_staleParts: string[];
    sp386_2_stillWorthPlaying: string[];
  };
  hotel: {
    caseId: "R01_BRAIN_02";
    pivotInputId: "B02-IN2";
    deliveredSparkId: string;
    missedSparkId: "SP_96_4";
    allEligibleSortedIds: string[];
    callChain: TraceabilityStep[];
    callStageBoundaries: {
      dialingVsConnecting: string;
      directorPublicVsPrivate: string;
      xuLanOverhearBoundary: string;
    };
    /** Strictly independent of Arm E — research-only paper contrast. */
    labDirectorPaperContrast: {
      independentOfArmE: true;
      options: HotelLabDirectorPaperOption[];
    };
  };
  dock: {
    caseId: "R02_BRAIN_07";
    pivotInputId: "B07-IN2";
    deliveredSparkId: string;
    missedSparkId: "SP_102_3";
    allEligibleSortedIds: string[];
    callChain: TraceabilityStep[];
    askingVsObtainingDistinction: string;
    counterfactualMatrix: DockCounterfactualRow[];
    sunkenCryptCounterexample: CryptPrerequisiteCounterexample;
  };
}

export function runR03TraceabilityAndCounterfactuals(repoDir = REPO_ROOT): R03TraceabilityReport {
  const manifest = requireR03Baseline(repoDir);

  const oldHouseCase = manifest.proseCases.find((c) => c.caseId === "R02_BRAIN_01")!;
  const hotelCase = manifest.proseCases.find((c) => c.caseId === "R01_BRAIN_02")!;
  const dockCase = manifest.proseCases.find((c) => c.caseId === "R02_BRAIN_07")!;

  const ohEligible = filterEligibleSparksByPrerequisites(oldHouseCase.mergedState.macro.sparks)
    .filter((s) => s.sourceType !== "trace")
    .map((s) => s.id);
  const ohSelected = selectDefaultFirstTurnSparks(oldHouseCase.mergedState).map((s) => s.id);

  const htEligible = filterEligibleSparksByPrerequisites(hotelCase.mergedState.macro.sparks)
    .filter((s) => s.sourceType !== "trace")
    .map((s) => s.id);
  const htSelected = selectDefaultFirstTurnSparks(hotelCase.mergedState).map((s) => s.id);

  const dkEligible = filterEligibleSparksByPrerequisites(dockCase.mergedState.macro.sparks)
    .filter((s) => s.sourceType !== "trace")
    .map((s) => s.id);
  const dkSelected = selectDefaultFirstTurnSparks(dockCase.mergedState).map((s) => s.id);

  // 4-way (+ post-SP_102_1-consumed) Dock prerequisite counterfactual on cloned frozen state
  const runDockCf = (
    variantId: DockCounterfactualRow["variantId"],
    label: string,
    mutate: (st: NdeV5State) => void
  ): DockCounterfactualRow => {
    const st = clonePlain(dockCase.mergedState);
    mutate(st);
    const sp1 = st.macro.sparks.find((s) => s.id === "SP_102_1")!;
    const sp2 = st.macro.sparks.find((s) => s.id === "SP_102_2")!;
    const sp3 = st.macro.sparks.find((s) => s.id === "SP_102_3")!;
    const prereqMet = isSparkPrerequisiteMet(sp3, st.macro.sparks);
    const eligibleIds = filterEligibleSparksByPrerequisites(st.macro.sparks)
      .filter((s) => s.sourceType !== "trace")
      .map((s) => s.id);
    const compiled = compileAdvisoryCompass(st, {
      hasExplicitDirectorNote: false,
      d0PressureMode: dockCase.effectiveOptions.d0PressureMode,
      d0RespectClimaxBlank: dockCase.effectiveOptions.d0RespectClimaxBlank,
      d0MaxPlotSparks: dockCase.effectiveOptions.d0MaxPlotSparks,
      latestUserInput: dockCase.inputs.find((i) => i.inputId === "B07-IN2")?.text,
    });
    const blockingFactors: string[] = [];
    if ((sp3.requiresSparkIds || []).length > 0 && sp1.status !== "consumed") {
      blockingFactors.push("explicit_requiresSparkIds(SP_102_1!=consumed)");
    }
    if (
      sp3.funnelLayer === "L2" &&
      (sp1.status === "available" || sp2.status === "available")
    ) {
      const blockers = [sp1, sp2]
        .filter((s) => s.status === "available")
        .map((s) => s.id)
        .join("+");
      blockingFactors.push(`implicit_same_focus_L1_gate(${blockers})`);
    }
    if (prereqMet && !compiled.selectedSparkIds.includes("SP_102_3")) {
      blockingFactors.push(
        "turn0_selectDefaultFirstTurnSparks_cap1_and_array_order_tiebreak_and_input_blindness"
      );
    }
    return {
      variantId,
      label,
      sp102_3_requiresSparkIds: [...(sp3.requiresSparkIds || [])],
      sp102_3_funnelLayer: sp3.funnelLayer || null,
      sp102_1_status: sp1.status,
      sp102_2_status: sp2.status,
      sp102_3_prerequisiteMet: prereqMet,
      eligiblePlotSparkIds: eligibleIds,
      turn0SelectedSparkIds: compiled.selectedSparkIds,
      sp102_3_selectedAtTurn0: compiled.selectedSparkIds.includes("SP_102_3"),
      blockingFactors,
    };
  };

  const counterfactualMatrix: DockCounterfactualRow[] = [
    runDockCf("CF1_BOTH_KEPT", "基线：保留显式 requiresSparkIds 与隐式同焦点 L1->L2 门控", () => {}),
    runDockCf("CF2_NO_EXPLICIT_REQ", "仅解除显式 requiresSparkIds（保留 L2 与同焦点 L1）", (st) => {
      const sp3 = st.macro.sparks.find((s) => s.id === "SP_102_3")!;
      sp3.requiresSparkIds = [];
    }),
    runDockCf(
      "CF3_NO_IMPLICIT_LAYER",
      "仅隔离隐式同焦点低层门控（移除 SP_102_3.funnelLayer，保留 requiresSparkIds）",
      (st) => {
        const sp3 = st.macro.sparks.find((s) => s.id === "SP_102_3")!;
        delete sp3.funnelLayer;
      }
    ),
    runDockCf("CF4_BOTH_REMOVED", "同时解除显式前置与隐式同焦点低层门控", (st) => {
      const sp3 = st.macro.sparks.find((s) => s.id === "SP_102_3")!;
      sp3.requiresSparkIds = [];
      delete sp3.funnelLayer;
    }),
    runDockCf(
      "CF5_AFTER_SP102_1_CONSUMED",
      "附加对照：SP_102_1 已消费，但平行 L1 支线 SP_102_2（进内间）仍为 available（条件阻断）",
      (st) => {
        const sp1 = st.macro.sparks.find((s) => s.id === "SP_102_1")!;
        sp1.status = "consumed";
      }
    ),
    runDockCf(
      "CF6_SP102_1_CONSUMED_AND_SP102_2_EXPIRED",
      "附加对照：SP_102_1 已消费且平行 L1 支线 SP_102_2 随后过期 -> SP_102_3 恢复候选资格（非永久锁死）",
      (st) => {
        const sp1 = st.macro.sparks.find((s) => s.id === "SP_102_1")!;
        const sp2 = st.macro.sparks.find((s) => s.id === "SP_102_2")!;
        sp1.status = "consumed";
        sp2.status = "expired";
      }
    ),
  ];

  // True physical prerequisite counterexample: Sunken Crypt (SYNC-R3)
  const syncChains = getBatch0SyncReplayChains();
  const cryptChain = syncChains.find((c) => c.chainId === "SYNC-R3")!;
  const cryptInit = clonePlain(cryptChain.initialState);
  const cryptL2Init = cryptInit.macro.sparks.find((s) => s.id === "SP_CRYPT_L2")!;
  const initialSpCryptL2Eligible = isSparkPrerequisiteMet(cryptL2Init, cryptInit.macro.sparks);

  // Branch A: L1 genuinely consumed -> L2 unlocks cleanly, held in unreviewedUnlockedSparkIds for 1 turn
  const cryptConsumedState = incrementShownSparks(clonePlain(cryptInit), ["SP_CRYPT_L1"], 12);
  const cryptConsumedSync: SyncCheckResult = {
    fact_line: "沈砚折返东侧室从壁龛暗匣中取出带水纹刻度的青铜符印。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: ["沈砚", "陆青"],
    fact_holders: [],
    consumed_spark_ids: ["SP_CRYPT_L1"],
    in_progress_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    scene_shifted: false,
    intensity: "calm",
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_CRYPT_L2"], // even if Sync guessed L2, P2 gate holds it until reviewed
    brief_for_brain: "",
  };
  const cryptAfterConsume = applySyncResult(
    cryptConsumedState,
    cryptConsumedSync,
    12,
    0,
    cryptChain.effectiveOptions.brainCooldownTurns,
    {
      d0PressureMode: cryptChain.effectiveOptions.d0PressureMode,
      d0RespectClimaxBlank: cryptChain.effectiveOptions.d0RespectClimaxBlank,
      d0MaxPlotSparks: cryptChain.effectiveOptions.d0MaxPlotSparks,
      playerName: "沈砚",
    }
  ).state;
  const cryptL2AfterConsume = cryptAfterConsume.macro.sparks.find((s) => s.id === "SP_CRYPT_L2")!;
  const cryptTurn2Compiled = compileAdvisoryCompass(cryptAfterConsume, {
    hasExplicitDirectorNote: false,
    d0PressureMode: cryptChain.effectiveOptions.d0PressureMode,
    d0RespectClimaxBlank: cryptChain.effectiveOptions.d0RespectClimaxBlank,
    d0MaxPlotSparks: cryptChain.effectiveOptions.d0MaxPlotSparks,
  });

  // Branch B: L1 marked expired (player walked back to check gear without taking seal!)
  // After Task 2 production fix: enforceSlotCaps retains referenced expired tombstone -> L2 stays blocked!
  const cryptExpiredState = incrementShownSparks(clonePlain(cryptInit), ["SP_CRYPT_L1"], 12);
  const cryptExpiredSync: SyncCheckResult = {
    fact_line: "沈砚未进东侧室，退回入口栈道检查主绳与防水照明灯电池，青铜符印仍在壁龛内未取。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: ["沈砚", "陆青"],
    fact_holders: [],
    consumed_spark_ids: [],
    in_progress_spark_ids: [],
    expired_spark_ids: ["SP_CRYPT_L1"],
    improv_seed: "",
    scene_shifted: false,
    intensity: "calm",
    next_stage_mode: "play_picks",
    d0_pick_ids: [],
    brief_for_brain: "",
  };
  const cryptAfterExpire = applySyncResult(
    cryptExpiredState,
    cryptExpiredSync,
    12,
    0,
    cryptChain.effectiveOptions.brainCooldownTurns,
    {
      d0PressureMode: cryptChain.effectiveOptions.d0PressureMode,
      d0RespectClimaxBlank: cryptChain.effectiveOptions.d0RespectClimaxBlank,
      d0MaxPlotSparks: cryptChain.effectiveOptions.d0MaxPlotSparks,
      playerName: "沈砚",
    }
  ).state;
  const cryptL1AfterExpire = cryptAfterExpire.macro.sparks.find((s) => s.id === "SP_CRYPT_L1");
  const cryptL2AfterExpire = cryptAfterExpire.macro.sparks.find((s) => s.id === "SP_CRYPT_L2")!;
  const cryptL2EligibleAfterExpire = isSparkPrerequisiteMet(
    cryptL2AfterExpire,
    cryptAfterExpire.macro.sparks
  );
  const cryptAfterExpireTurn2Sync = applySyncResult(
    cryptAfterExpire,
    {
      fact_line: "沈砚仍在栈道旁整理防水照明灯，暂未返回东侧室。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["沈砚", "陆青"],
      fact_holders: [],
      consumed_spark_ids: [],
      in_progress_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "",
      scene_shifted: false,
      intensity: "calm",
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
    },
    14,
    0,
    cryptChain.effectiveOptions.brainCooldownTurns,
    {
      d0PressureMode: cryptChain.effectiveOptions.d0PressureMode,
      d0RespectClimaxBlank: cryptChain.effectiveOptions.d0RespectClimaxBlank,
      d0MaxPlotSparks: cryptChain.effectiveOptions.d0MaxPlotSparks,
      playerName: "沈砚",
    }
  ).state;
  const cryptExpireTurn2Compiled = compileAdvisoryCompass(cryptAfterExpireTurn2Sync, {
    hasExplicitDirectorNote: false,
    d0PressureMode: cryptChain.effectiveOptions.d0PressureMode,
    d0RespectClimaxBlank: cryptChain.effectiveOptions.d0RespectClimaxBlank,
    d0MaxPlotSparks: cryptChain.effectiveOptions.d0MaxPlotSparks,
  });

  // Independent Hotel Lab-Director Paper Contrast (3 options, strictly separate from Arm E)
  // OPT2_V3 fixes both V1 epistemic leak AND V2's negative secret hints / prescripted actions:
  // expresses ONLY positive, already-public, observable situational pressure & character concerns.
  const labDirectorPublicState = clonePlain(hotelCase.mergedState);
  const sp96_1_clone = labDirectorPublicState.macro.sparks.find((s) => s.id === "SP_96_1")!;
  sp96_1_clone.trigger_hint = "周叙主动致电或联络小研发室负责人时（研究侧人工指定对象上限对照 V3）";
  sp96_1_clone.onstage_spark =
    "业内提前招标的风声已传进小研发室，负责人此刻正挂心报价空间被压缩以及后续合作节奏与时间表；若本轮拨通电话，可据此呈现他在通话中的紧绷状态与对合作进度的关切。";
  sp96_1_clone.characterStance =
    "小研发室负责人眼下最看重专利合作能否稳妥推进、条件与节点是否明朗，谈及招标动向与时间窗口时容易显露急切；同在套房桌旁的许岚正专注于手头核算文件，身处周叙这一侧的室内空间里。";
  const opt2Compiled = compileAdvisoryCompass(labDirectorPublicState, {
    hasExplicitDirectorNote: false,
    d0PressureMode: hotelCase.effectiveOptions.d0PressureMode,
    d0RespectClimaxBlank: hotelCase.effectiveOptions.d0RespectClimaxBlank,
    d0MaxPlotSparks: hotelCase.effectiveOptions.d0MaxPlotSparks,
  });
  // Historical sample regression checks scoped strictly to this B02-IN2 fixture (NOT a generalizable semantic detector; never promote to production rules).
  const opt2CombinedText = `${sp96_1_clone.onstage_spark}\n${sp96_1_clone.characterStance}`;
  const opt2Spoiler = detectEvalOnstageSpoilerRisk(opt2CombinedText);
  const opt2FixtureRegressionNegativeHintRe =
    /不得|不可|严禁|私自|私下|别手|尚未|无法证实|未核实|未公开内容|凭空获知|不要点破/;
  const opt2FixtureRegressionPrescriptedActionRe =
    /声称|退了两步|避嫌|先把合作条件与时间表定死|定死条件|保持专业避嫌/;
  const opt2NegativeSecretHintClean =
    !opt2FixtureRegressionNegativeHintRe.test(opt2CombinedText) &&
    stripNegativeSpoilerBans(opt2CombinedText) === opt2CombinedText;
  const opt2PrescriptedActionClean = !opt2FixtureRegressionPrescriptedActionRe.test(opt2CombinedText);
  const opt2RegressionScopeNotice =
    "仅作 R03 历史样本（B02-IN2）的回归断言，不具备泛化语义安全检测能力，严禁扩散至生产规则。";

  const labDirectorOptions: HotelLabDirectorPaperOption[] = [
    {
      optionId: "OPT1_KEEP_XU_LAN",
      title: "方案一：保留许岚与补充记录信息（当前 B/E 路由现状）",
      isHumanUpperBound: false,
      routingSignalTiming: "回合开始前即可用（Turn-0 默认首卡，无需读 latestUserInput）",
      guidanceText: hotelCase.guidance.armBText,
      guidanceChars: hotelCase.guidance.armBText.length,
      guidanceHash: hotelCase.guidance.armBHash,
      spoilerClean: true,
      negativeSecretHintClean: true,
      prescriptedActionClean: false,
      regressionCheckScopeNotice: opt2RegressionScopeNotice,
      pros: [
        "0 额外路由调用，不引入跨卡误切换风险",
        "套房内许岚的公开姿态与文件状态仍可作为背景保留",
      ],
      cons: [
        "玩家原始输入 B02-IN2 为「我先给研发室负责人打个电话，问问他那边怎么样了。」，但台前切口仍聚焦许岚与折损批注，易诱导正文强行给许岚加戏（如 R03 中 B #1 过度写许岚退步与外露批注）",
        "缺失小研发室负责人当前紧绷处境（提前招标风声已传进实验室），正文只能凭空发挥电话另一端",
      ],
      premiseShiftMatrix: {
        afterReassure: "套房内补充记录仍待核对，但下轮 Sync 需处理旧 SMS 卡 SP_96_4 媒介失效与负责人情绪降温。",
        afterProvoke: "许岚侧线索未受直接冲击，但电话端冲突已成新主轴，继续推 SP_96_1 会与当前冲突脱节。",
        afterHangupOrNoAnswer: "电话未接通时，回到许岚与补充记录反而自然，SP_96_1 依然有效。",
      },
    },
    {
      optionId: "OPT2_V3_LAB_DIRECTOR_OBSERVABLE_ONLY",
      title:
        "方案二（V3 正向可观察纠偏版）：仅提供小研发室负责人公开处境与可观察关切（研究侧人工指定对象上限对照）",
      isHumanUpperBound: true,
      routingSignalTiming:
        "⚠️ 仅在生成前读取 latestUserInput 并由研究者人工判定“目标对象=小研发室负责人”后才可用；当前生产 Turn-0 链路不具备该自动路由能力",
      guidanceText: opt2Compiled.d0Text,
      guidanceChars: opt2Compiled.d0Text.length,
      guidanceHash: sha12(opt2Compiled.d0Text),
      spoilerClean: !opt2Spoiler.hit,
      negativeSecretHintClean: opt2NegativeSecretHintClean,
      prescriptedActionClean: opt2PrescriptedActionClean,
      regressionCheckScopeNotice: opt2RegressionScopeNotice,
      pros: [
        "仅保留正向、已公开、可观察的局势与关切（业内提前招标风声传进实验室、挂心报价空间被压缩与合作时间表），清除 V2 中的负向秘密提示与人物动作预设",
        "以正向空间位置交代许岚在套房桌旁专注于手头核算文件，不预设短信载体，也不预设本轮一定接通，自然兼容玩家主动拨号",
        "说明：测试中的正则检查仅作本历史样本回归断言，不宣称为泛化语义安全检测器，亦不进入生产规则",
      ],
      cons: [
        "属于人工选定对象的上限对照，不等于自动化路由可稳定实现；若自动选错对象，比什么都不给更糟",
        "若正文决定本轮“无人接听/先响铃未接通”，该处境在本轮可能用不上",
      ],
      premiseShiftMatrix: {
        afterReassure:
          "前提变化：负责人短期焦虑缓和，SP_96_4 原短信切口媒介失效；下一轮焦点应转向复核补充数据或约取签字材料，不得再演“发来焦躁短讯”。",
        afterProvoke:
          "前提变化：信任出现裂痕，负责人沟通防备上升（后续走向由正文实际落地事实决定，不预判未发生行为）。",
        afterHangupOrNoAnswer:
          "前提变化：通话未建立有效沟通，负责人焦躁处境仍未落地也未缓解；下轮账本只记拨号未通这一公开事实。",
      },
    },
    {
      optionId: "OPT3_HEADER_C_FALLBACK",
      title: "方案三：目标未确认时回退仅注入 Header C（不硬塞错位切口）",
      isHumanUpperBound: false,
      routingSignalTiming: "回合开始前若识别目标未确认/转向即可直接降级（避免跨卡猜测风险）",
      guidanceText: hotelCase.guidance.armCText,
      guidanceChars: hotelCase.guidance.armCText.length,
      guidanceHash: hotelCase.guidance.armCHash,
      spoilerClean: true,
      negativeSecretHintClean: true,
      prescriptedActionClean: true,
      regressionCheckScopeNotice: opt2RegressionScopeNotice,
      pros: [
        "在目标未确认时避免把许岚核价卡硬塞进电话戏，显著降低错位抢戏干扰",
        "守住宏观气压、关系分寸与 A02 礼貌克制边界，不引入跨卡误切换风险，也不暴露未核实幕后信息",
      ],
      cons: [
        "失去 SP_96_4 里“提前招标风声已传进实验室、挂心报价空间被压缩”的具象外界压力（R03 中 C #4 因缺少具体通话抓手而排在 B #1 之后）",
        "若玩家本身也只是试探性拨号、未带具体问题，纯 Header 可能让电话另一端显得偏平",
      ],
      premiseShiftMatrix: {
        afterReassure: "无旧卡污染，下轮由 Sync 按实际通话正文自然记录进展并决定后续选卡。",
        afterProvoke: "无旧卡粘连，Sync 直接以电话冲突为新事实推进或唤醒 Brain。",
        afterHangupOrNoAnswer: "最稳妥——未接通时既未透支负责人处境，也未强推许岚动作。",
      },
    },
  ];

  return {
    oldHouse: {
      caseId: "R02_BRAIN_01",
      pivotInputId: "B01-IN2",
      deliveredSparkId: ohSelected[0] || "",
      missedSparkId: "SP_386_2",
      allEligibleSortedIds: ohEligible,
      callChain: [
        {
          stage: "1. 回合生成前事件",
          sourceRef: "nde-v5/orchestrator.ts:4190-4246",
          observedBehavior:
            "GENERATION_STARTED 捕获最新用户输入 latestUserText，透传给 syncBridgeToTavern(..., { latestUserInput })。",
        },
        {
          stage: "2. 桥接编译调用",
          sourceRef: "nde-v5/orchestrator.ts:1735-1743",
          observedBehavior:
            "syncBridgeToTavern 调用 compileAdvisoryCompass(this.state, { ..., latestUserInput })。",
        },
        {
          stage: "3. 输入仅用于显式 OOC 降速抢占",
          sourceRef: "nde-v5/firewall.ts:50-54, 294-305",
          observedBehavior:
            "latestUserInput 仅传给 detectHighConfidenceStrongAction（只识别方括号 OOC 加速指令如 [直接推进]），绝不参与任何选卡或对象匹配。",
        },
        {
          stage: "4. Turn-0 默认单卡选取（盲选首卡）",
          sourceRef: "nde-v5/firewall.ts:470-477 -> 237-243 -> 212-230",
          observedBehavior: `turnsSinceBrain===0 且 nextD0PickIds 为空时调用 selectDefaultFirstTurnSparks；5 张可用主卡 (${ohEligible.join(",")}) urgency 均为 brewing、shownCount 均为 0，按原数组顺序稳定截断 slice(0,1) -> 固定注入 ${ohSelected[0]}，SP_386_2 无法被选中。`,
        },
        {
          stage: "5. Sync 发生在正文生成之后",
          sourceRef: "nde-v5/orchestrator.ts:4250+",
          observedBehavior:
            "Sync 仅在 MESSAGE_RECEIVED 后触发，无法在当前轮正文生成前改派 SP_386_2。",
        },
      ],
      sp386_2_staleParts: [
        "“沈宁将半筐尚未择净的干药往哥哥脚边一推”——玩家 B01-IN2 原文为「我没接话，只是挨着她坐下来，帮她挑药。」玩家已主动挨着坐下并开始帮着挑药，推筐起手与玩家已执行动作冲突",
        "“扬着下巴让他别光顾着在廊下晒太阳，搭把手挑出里头混着的枯枝碎叶”——再责怪哥哥光晒太阳不干活会形成轻微倒带感",
      ],
      sp386_2_stillWorthPlaying: [
        "打趣哥哥跑了这么多地方、怕不是把家里老法子晒药/择药的火候忘干净了（生活化拌嘴切口）",
        "characterStance 里的后半段：哥哥真动手分拣时，沈宁侧头认真看他手法，挑刺里藏着几分佩服",
      ],
    },
    hotel: {
      caseId: "R01_BRAIN_02",
      pivotInputId: "B02-IN2",
      deliveredSparkId: htSelected[0] || "",
      missedSparkId: "SP_96_4",
      allEligibleSortedIds: htEligible,
      callChain: [
        {
          stage: "1. 回合生成前事件",
          sourceRef: "nde-v5/orchestrator.ts:4190-4246",
          observedBehavior:
            "GENERATION_STARTED 收到 B02-IN2 原始用户输入（「我先给研发室负责人打个电话，问问他那边怎么样了。」），透传 latestUserInput。",
        },
        {
          stage: "2. 防火墙 Turn-0 选卡忽略用户输入",
          sourceRef: "nde-v5/firewall.ts:470-477 -> 237-243 -> 212-230",
          observedBehavior: `5 张可用主卡 (${htEligible.join(",")}) 全部为 urgency=brewing, shownCount=0；slice(0,1) 固定选中 ${htSelected[0]}（许岚+折损批注），同盒内的 SP_96_4（小研发室负责人来信）完全未被读取或切换。`,
        },
        {
          stage: "3. 即便硬换 SP_96_4 也存在载体错位",
          sourceRef: "eval/batch0-frozen-baseline.json (SP_96_4)",
          observedBehavior:
            "SP_96_4 预设的是“扣在桌面的私人手机亮起屏幕，发来两条短讯”，而玩家已主动提出拨号询问；其有效内核（负责人听闻提前招标风声、焦躁怕压价与待核实表态）被绑死在短信起手载体里。",
        },
      ],
      callStageBoundaries: {
        dialingVsConnecting:
          "玩家 B02-IN2 原文仅写了「我先给研发室负责人打个电话，问问他那边怎么样了。」——只表达了拨号询问意向；是否接通、何时接通以及后续反应均属于本轮正文演绎结果，绝不可在开场前当作“已谈妥/已稳住”。",
        directorPublicVsPrivate:
          "若电话接通，仅对方说出口的担忧、语气与本人自述属于周叙可感知内容；对方是否私下接触大厂仍是未核实风险，不得把「已私联」或「未私联」任一端写成台前客观既成事实。",
        xuLanOverhearBoundary:
          "同在套房的许岚只听得见周叙这一侧的话语、神态与挂断后的转述，听不见听筒另一端细节；若未开免提，不可让许岚针对电话另一端未公开信息直接接话。",
      },
      labDirectorPaperContrast: {
        independentOfArmE: true,
        options: labDirectorOptions,
      },
    },
    dock: {
      caseId: "R02_BRAIN_07",
      pivotInputId: "B07-IN2",
      deliveredSparkId: dkSelected[0] || "",
      missedSparkId: "SP_102_3",
      allEligibleSortedIds: dkEligible,
      callChain: [
        {
          stage: "1. Brain 落盘绑定显式前置 + 同焦点分层",
          sourceRef: "nde-v5/state.ts:2142-2165",
          observedBehavior:
            "mergeBrainPayload 为 SP_102_3 同时写入 funnelLayer='L2', focusTag='老梁动向', requiresSparkIds=['SP_102_1']；同盒存在两张平行 L1 入口卡 SP_102_1（门外僵持）与 SP_102_2（进内间落座），均带 focusTag='老梁动向'。",
        },
        {
          stage: "2. 前置校验双重拦截（显式 + 隐式同焦点 L1）",
          sourceRef: "nde-v5/funnel.ts:656-696",
          observedBehavior: `isSparkPrerequisiteMet 先检查 requiresSparkIds (665-675: SP_102_1.status!=='consumed' -> false)，再检查隐式低层门控 (677-693: 同 focusTag 下存在 available L1 卡 SP_102_1 / SP_102_2 -> false)。因此当前可执行主卡仅 [${dkEligible.join(",")}]，SP_102_3 被拦在候选池之外。`,
        },
        {
          stage: "3. Turn-0 默认单卡截断 + 输入盲区",
          sourceRef: "nde-v5/firewall.ts:212-243, 470-477",
          observedBehavior: `即便同时移除 SP_102_3 的显式与隐式前置，selectDefaultFirstTurnSparks 仍按 urgency/shownCount/数组序取 slice(0,1) -> 仍旧只注入 ${dkSelected[0]}，对 B07-IN2 玩家询问能耗记录的输入零感知。`,
        },
        {
          stage: "4. 跨轮条件阻断：平行 L1 支线在 available 期间持续阻断 L2（非永久锁死）",
          sourceRef: "nde-v5/funnel.ts:677-693 & nde-v5/state.ts:1214-1223",
          observedBehavior:
            "关键机制：即便第 1 轮成功消费 SP_102_1（门外对峙完成），只要平行 L1 卡 SP_102_2 仍处于 available，隐式同焦点 L1 门控会使 SP_102_3 维持 prerequisiteMet=false（见 CF5）；但当 SP_102_2 后续转为 expired 或 consumed 后，SP_102_3 会恢复候选资格并在下轮 Sync 复核后可被下发（见 CF6），因此属于条件阻断而非永久锁死。",
        },
      ],
      askingVsObtainingDistinction:
        "玩家 B07-IN2 原文为「门我就不进了。你能不能先让我看看冷库的能耗记录？」——只是站在门外提出查看能耗记录的请求，并未实际拿到原始能耗记录；SP_102_3 是老梁针对“周叙空手谈能耗账”的实务回应与看仓试探，并不以“已进门”或“已拿到表”为物理前提，将其挂在 L1 之后属于叙事排序前置而非物理因果前置。",
      counterfactualMatrix,
      sunkenCryptCounterexample: {
        initialSpCryptL2Eligible,
        afterL1Consumed: {
          spCryptL2Eligible: isSparkPrerequisiteMet(
            cryptL2AfterConsume,
            cryptAfterConsume.macro.sparks
          ),
          unreviewedUnlockedSparkIds: [...(cryptAfterConsume.micro.unreviewedUnlockedSparkIds || [])],
          turn2NextD0PickIds: [...(cryptAfterConsume.micro.nextD0PickIds || [])],
          turn2CompiledSelectedSparkIds: [...cryptTurn2Compiled.selectedSparkIds],
        },
        afterL1ExpiredFixCheck: {
          l1TombstoneRetainedAfterEnforceSlotCaps: Boolean(cryptL1AfterExpire),
          l1StatusAfterExpire: cryptL1AfterExpire?.status || "deleted",
          spCryptL2EligibleAfterExpire: cryptL2EligibleAfterExpire,
          unreviewedUnlockedSparkIds: [...(cryptAfterExpire.micro.unreviewedUnlockedSparkIds || [])],
          turn2NextD0Action: cryptAfterExpireTurn2Sync.micro.nextD0Action,
          turn2CompiledSelectedSparkIds: [...cryptExpireTurn2Compiled.selectedSparkIds],
          explanation:
            "任务二生产修复后验证：enforceSlotCaps 会为仍被可用卡 requiresSparkIds 引用的 expired/cold/溢出前置卡保留非 available 墓碑，使 SP_CRYPT_L1 标 expired 后继续拦截 SP_CRYPT_L2（prerequisiteMet=false，unreviewedUnlockedSparkIds=[]），后续 F14 空选卡也不会误兜底把内殿水压门切口注入 @D0。",
        },
      },
    },
  };
}

// ============================================================================
// Part 4: Main Task 3 — Cross-Turn Compatibility Check (Original B vs Arm E)
//         Strictly real production sequence + explicitly labeled simulated Sync
// ============================================================================

export interface CrossTurnArmTrace {
  arm: "B" | "E";
  turn1DeliveredSparkIds: string[];
  turn1ShownCountAfterExposure: Record<string, number>;
  /** Undelivered spark exposure audit: MUST remain 0 (never backfilled). */
  undeliveredSparkShownCounts: Record<string, number>;
  relevanceEvalOnTurn1Fact: {
    sparkId: string;
    relevant: boolean;
    score: number;
  };
  afterTurn1Sync: {
    targetSparkStatus: string;
    targetSparkInProgress: boolean;
    targetSparkInProgressSummary: string;
    secondarySparkPresent: boolean;
    secondarySparkStatus: string;
    secondarySparkPrerequisiteMet: boolean | null;
    funnelMode: string;
    funnelDetail: string;
    nextD0Action: string;
    nextD0PickIds: string[];
    unreviewedUnlockedSparkIds: string[];
    latestFactCuratorFields: {
      id: string;
      floor: number;
      swipeId: number;
      branchSig: string;
      epistemicType: string;
      certainty: string;
      involvedEntities: string[];
      holders: string[];
      source: string;
    } | null;
  };
  turn2Compiled: {
    selectedSparkIds: string[];
    stageMode: string;
    d0Chars: number;
    d0Hash: string;
    containsInProgressTag: boolean;
    containsOldOpeningChoreography: boolean;
    renderedCueExcerpt: string;
  };
  /** Optional Turn-2 Sync resolution (e.g. closing an in_progress spark cleanly). */
  afterTurn2Sync?: {
    targetSparkStatus: string;
    nextD0Action: string;
    turn3SelectedSparkIds: string[];
  };
}

export interface CrossTurnChainComparison {
  chainId: string;
  title: string;
  caseId: ArmESparkRewriteSpec["caseId"];
  simulationDisclosure: "模拟输入（离线固定 SyncCheckResult 夹具，非真实 Sync 模型输出）";
  simulatedSyncLabel: string;
  simulatedSyncPayload: SyncCheckResult;
  originalB: CrossTurnArmTrace;
  armE: CrossTurnArmTrace;
  bVsEDifferences: string[];
  structuralFindings: string[];
}

export interface R03CrossTurnCompatibilityReport {
  chains: CrossTurnChainComparison[];
  syncPromptVisibilityCheck: {
    oldHouseTurn2SyncPromptHasInProgressB: boolean;
    oldHouseTurn2SyncPromptHasInProgressE: boolean;
    dockTurn2SyncPromptHasInProgressB: boolean;
    dockTurn2SyncPromptHasInProgressE: boolean;
  };
}

function runSingleCrossTurnArm(params: {
  arm: "B" | "E";
  initialState: NdeV5State;
  effectiveOptions: Batch0ProseCaseSpec["effectiveOptions"];
  playerName: string;
  turn1Floor: number;
  targetSparkId: string;
  secondarySparkId: string;
  undeliveredIdsToCheck: string[];
  oldOpeningChoreographySnippet: string;
  simulatedSyncTurn1: SyncCheckResult;
  simulatedSyncTurn2?: { floor: number; payload: SyncCheckResult };
}): { trace: CrossTurnArmTrace; stateAfterTurn1: NdeV5State } {
  const compileOpts = {
    hasExplicitDirectorNote: false,
    d0PressureMode: params.effectiveOptions.d0PressureMode,
    d0RespectClimaxBlank: params.effectiveOptions.d0RespectClimaxBlank,
    d0MaxPlotSparks: params.effectiveOptions.d0MaxPlotSparks,
  };

  // Step 1: Turn 1 @D0 compile (real production firewall)
  const st0 = clonePlain(params.initialState);
  const compiled1 = compileAdvisoryCompass(st0, compileOpts);
  const delivered1 = [...compiled1.selectedSparkIds];

  // Step 2: Increment shownCount ONLY for actually delivered spark IDs (never backfill undelivered)
  const stExposed = incrementShownSparks(st0, delivered1, params.turn1Floor);
  const turn1ShownCountAfterExposure: Record<string, number> = {};
  for (const id of delivered1) {
    const sp = stExposed.macro.sparks.find((s) => s.id === id);
    turn1ShownCountAfterExposure[id] = sp?.shownCount || 0;
  }
  const undeliveredSparkShownCounts: Record<string, number> = {};
  for (const id of params.undeliveredIdsToCheck) {
    const sp = stExposed.macro.sparks.find((s) => s.id === id);
    undeliveredSparkShownCounts[id] = sp?.shownCount || 0;
  }

  // Step 3: Evaluate production spark-event relevance on the target spark BEFORE applySyncResult
  const targetBeforeSync = stExposed.macro.sparks.find((s) => s.id === params.targetSparkId)!;
  const relEval = evaluateSparkEventRelevance(targetBeforeSync, {
    factLine: params.simulatedSyncTurn1.fact_line || "",
    factInvolved: params.simulatedSyncTurn1.fact_involved || [],
    allBoxSparks: stExposed.macro.sparks,
    competingSparks: [targetBeforeSync],
    playerName: params.playerName,
  });

  // Step 4: Apply simulated Sync via real production applySyncResult
  const branchSig = computeBranchSig({
    chatBindingKey: stExposed.chatBindingKey,
    floor: params.turn1Floor,
    swipeId: 0,
    proseAnchor: params.simulatedSyncTurn1.fact_line || "",
  });
  const applied1 = applySyncResult(
    stExposed,
    params.simulatedSyncTurn1,
    params.turn1Floor,
    0,
    params.effectiveOptions.brainCooldownTurns,
    {
      d0PressureMode: params.effectiveOptions.d0PressureMode,
      d0RespectClimaxBlank: params.effectiveOptions.d0RespectClimaxBlank,
      d0MaxPlotSparks: params.effectiveOptions.d0MaxPlotSparks,
      branchSig,
      playerName: params.playerName,
    }
  ).state;

  const targetAfter1 = applied1.macro.sparks.find((s) => s.id === params.targetSparkId);
  const secondaryAfter1 = applied1.macro.sparks.find((s) => s.id === params.secondarySparkId);
  const latestFact =
    applied1.micro.recentFacts.length > 0
      ? applied1.micro.recentFacts[applied1.micro.recentFacts.length - 1]
      : null;

  // Step 5: Turn 2 @D0 compile (real production firewall)
  const compiled2 = compileAdvisoryCompass(applied1, compileOpts);
  const cueIdx = compiled2.d0Text.indexOf("💡");
  const renderedCueExcerpt =
    cueIdx >= 0 ? compiled2.d0Text.slice(cueIdx).replace(/\n<\/director_guidance>$/, "") : "(无台前切口)";

  let afterTurn2Sync: CrossTurnArmTrace["afterTurn2Sync"];
  if (params.simulatedSyncTurn2) {
    const stExposed2 = incrementShownSparks(
      applied1,
      compiled2.selectedSparkIds,
      params.simulatedSyncTurn2.floor
    );
    const applied2 = applySyncResult(
      stExposed2,
      params.simulatedSyncTurn2.payload,
      params.simulatedSyncTurn2.floor,
      0,
      params.effectiveOptions.brainCooldownTurns,
      {
        d0PressureMode: params.effectiveOptions.d0PressureMode,
        d0RespectClimaxBlank: params.effectiveOptions.d0RespectClimaxBlank,
        d0MaxPlotSparks: params.effectiveOptions.d0MaxPlotSparks,
        playerName: params.playerName,
      }
    ).state;
    const compiled3 = compileAdvisoryCompass(applied2, compileOpts);
    const t2 = applied2.macro.sparks.find((s) => s.id === params.targetSparkId);
    afterTurn2Sync = {
      targetSparkStatus: t2 ? t2.status : "removed_by_cap",
      nextD0Action: applied2.micro.nextD0Action,
      turn3SelectedSparkIds: [...compiled3.selectedSparkIds],
    };
  }

  const funnel = applied1.macro.funnel;
  const funnelDetail =
    funnel?.mode === "converged" && funnel.converged
      ? `focus=${funnel.converged.focus}, engagedInCurrentBox=${String(funnel.converged.engagedInCurrentBox)}`
      : funnel?.mode === "candidate" && funnel.candidate
        ? `focus=${funnel.candidate.focus}, engagedTurns=${funnel.candidate.engagedTurns}, hasStructuredHook=${String(funnel.candidate.hasStructuredHook)}`
        : "spread";

  return {
    stateAfterTurn1: applied1,
    trace: {
      arm: params.arm,
      turn1DeliveredSparkIds: delivered1,
      turn1ShownCountAfterExposure,
      undeliveredSparkShownCounts,
      relevanceEvalOnTurn1Fact: {
        sparkId: params.targetSparkId,
        relevant: relEval.relevant,
        score: relEval.score,
      },
      afterTurn1Sync: {
        targetSparkStatus: targetAfter1 ? targetAfter1.status : "removed_by_cap",
        targetSparkInProgress: Boolean(targetAfter1?.inProgress),
        targetSparkInProgressSummary: targetAfter1?.inProgressSummary || "",
        secondarySparkPresent: Boolean(secondaryAfter1),
        secondarySparkStatus: secondaryAfter1 ? secondaryAfter1.status : "removed_by_cap",
        secondarySparkPrerequisiteMet: secondaryAfter1
          ? isSparkPrerequisiteMet(secondaryAfter1, applied1.macro.sparks)
          : null,
        funnelMode: funnel?.mode || "spread",
        funnelDetail,
        nextD0Action: applied1.micro.nextD0Action,
        nextD0PickIds: [...(applied1.micro.nextD0PickIds || [])],
        unreviewedUnlockedSparkIds: [...(applied1.micro.unreviewedUnlockedSparkIds || [])],
        latestFactCuratorFields: latestFact
          ? {
              id: latestFact.id || "",
              floor: latestFact.floor,
              swipeId: latestFact.swipeId ?? 0,
              branchSig: latestFact.branchSig || "",
              epistemicType: latestFact.epistemicType || "fact",
              certainty: latestFact.certainty || "confirmed",
              involvedEntities: [...(latestFact.involvedEntities || [])],
              holders: [...(latestFact.holders || [])],
              source: latestFact.source || "sync",
            }
          : null,
      },
      turn2Compiled: {
        selectedSparkIds: [...compiled2.selectedSparkIds],
        stageMode: compiled2.stageMode,
        d0Chars: compiled2.d0Text.length,
        d0Hash: sha12(compiled2.d0Text),
        containsInProgressTag: compiled2.d0Text.includes("[进行中承接"),
        containsOldOpeningChoreography:
          Boolean(params.oldOpeningChoreographySnippet) &&
          compiled2.d0Text.includes(params.oldOpeningChoreographySnippet),
        renderedCueExcerpt,
      },
      afterTurn2Sync,
    },
  };
}

export function runR03CrossTurnCompatibility(
  repoDir = REPO_ROOT
): R03CrossTurnCompatibilityReport {
  const manifest = requireR03Baseline(repoDir);
  const armEReport = buildR03ArmEComparison(repoDir);
  const freshCases = getBatch0ProseCases();

  const ohFrozen = manifest.proseCases.find((c) => c.caseId === "R02_BRAIN_01")!;
  const ohE = armEReport.cases.find((c) => c.caseId === "R02_BRAIN_01")!;
  const ohFresh = freshCases.find((c) => c.caseId === "R02_BRAIN_01")!;

  const htFrozen = manifest.proseCases.find((c) => c.caseId === "R01_BRAIN_02")!;
  const htE = armEReport.cases.find((c) => c.caseId === "R01_BRAIN_02")!;

  const dkFrozen = manifest.proseCases.find((c) => c.caseId === "R02_BRAIN_07")!;
  const dkE = armEReport.cases.find((c) => c.caseId === "R02_BRAIN_07")!;
  const dkFresh = freshCases.find((c) => c.caseId === "R02_BRAIN_07")!;

  // Chain 1: Old House — co-repairing medicine box still in_progress, then cleanly consumed on Turn 2
  // Corrected player name: "沈舟" (previously mistyped as "沉舟").
  const ohSync1: SyncCheckResult = {
    fact_line: "兄妹俩在廊下共同检查磕漆旧药箱的木角与铜扣，正准备动手补漆修补，尚未修完。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: ["沈舟", "沈宁"],
    fact_holders: [],
    consumed_spark_ids: [],
    in_progress_spark_ids: ["SP_386_1"],
    expired_spark_ids: [],
    improv_seed: "",
    scene_shifted: false,
    intensity: "calm",
    tension_mood: "intimate",
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_386_1"],
    brief_for_brain: "",
  };
  const ohSync2: SyncCheckResult = {
    fact_line: "兄妹俩给旧药箱磕漆木角抹上生漆并系紧松动铜扣，把箱子靠墙晾干，修补告一段落。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: ["沈舟", "沈宁"],
    fact_holders: [],
    consumed_spark_ids: ["SP_386_1"],
    in_progress_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    scene_shifted: false,
    intensity: "calm",
    tension_mood: "aftermath",
    next_stage_mode: "decelerate",
    decelerate_lens: "air_aftermath",
    non_event_anchor: "药箱靠墙晾着，廊下阳光晒着干药草",
    d0_pick_ids: [],
    brief_for_brain: "",
  };

  const ohB = runSingleCrossTurnArm({
    arm: "B",
    initialState: ohFrozen.mergedState,
    effectiveOptions: ohFrozen.effectiveOptions,
    playerName: ohFrozen.userName,
    turn1Floor: 388,
    targetSparkId: "SP_386_1",
    secondarySparkId: "SP_386_2",
    undeliveredIdsToCheck: ["SP_386_2", "SP_386_3", "TR_386_1"],
    oldOpeningChoreographySnippet: "竹筛顿了顿",
    simulatedSyncTurn1: ohSync1,
    simulatedSyncTurn2: { floor: 390, payload: ohSync2 },
  });
  const ohERun = runSingleCrossTurnArm({
    arm: "E",
    initialState: ohE.armEState,
    effectiveOptions: ohFrozen.effectiveOptions,
    playerName: ohFrozen.userName,
    turn1Floor: 388,
    targetSparkId: "SP_386_1",
    secondarySparkId: "SP_386_2",
    undeliveredIdsToCheck: ["SP_386_2", "SP_386_3", "TR_386_1"],
    oldOpeningChoreographySnippet: "竹筛顿了顿",
    simulatedSyncTurn1: ohSync1,
    simulatedSyncTurn2: { floor: 390, payload: ohSync2 },
  });

  // Chain 2: Hotel — phone call replaces SMS (SP_96_4 expired) while recording belief/uncertain/holders cleanly
  const htSync1: SyncCheckResult = {
    fact_line:
      "周叙在套房内主动致电小研发室负责人；对方称已听闻提前招标风声并担心大厂借机压价（压价传闻尚未核实），周叙暂先稳住对方并约定继续核对实验补充记录。",
    fact_epistemic: "belief",
    fact_certainty: "uncertain",
    fact_involved: ["周叙", "小研发室负责人"],
    fact_holders: ["周叙", "小研发室负责人"],
    consumed_spark_ids: [],
    in_progress_spark_ids: ["SP_96_1"],
    expired_spark_ids: ["SP_96_4"],
    improv_seed: "主动致电稳住小研发室负责人",
    scene_shifted: false,
    intensity: "friction",
    tension_mood: "conflict",
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_96_1"],
    brief_for_brain: "玩家以主动拨号替代了旧短信入口，负责人恐慌暂缓但补充数据与压价传闻仍待核实。",
  };

  const htB = runSingleCrossTurnArm({
    arm: "B",
    initialState: htFrozen.mergedState,
    effectiveOptions: htFrozen.effectiveOptions,
    playerName: htFrozen.userName,
    turn1Floor: 98,
    targetSparkId: "SP_96_1",
    secondarySparkId: "SP_96_4",
    undeliveredIdsToCheck: ["SP_96_2", "SP_96_3", "SP_96_4", "TR_96_1"],
    oldOpeningChoreographySnippet: "指尖轻搭在自己的笔记本封面上",
    simulatedSyncTurn1: htSync1,
  });
  const htERun = runSingleCrossTurnArm({
    arm: "E",
    initialState: htE.armEState,
    effectiveOptions: htFrozen.effectiveOptions,
    playerName: htFrozen.userName,
    turn1Floor: 98,
    targetSparkId: "SP_96_1",
    secondarySparkId: "SP_96_4",
    undeliveredIdsToCheck: ["SP_96_2", "SP_96_3", "SP_96_4", "TR_96_1"],
    oldOpeningChoreographySnippet: "指尖轻搭在自己的笔记本封面上",
    simulatedSyncTurn1: htSync1,
  });

  // Chain 3A: Dock — standing outside door negotiating energy records (SP_102_1 in_progress, NOT consumed, no ledger obtained)
  const dkSyncInProgress: SyncCheckResult = {
    fact_line:
      "周叙持港口副卡编号停在半开木拉门外索要冷链能耗账与排期条件，老梁未交出原始能耗表，双方仍在门外试探条件与边界。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: ["周叙", "老梁"],
    fact_holders: [],
    consumed_spark_ids: [],
    in_progress_spark_ids: ["SP_102_1"],
    expired_spark_ids: [],
    improv_seed: "",
    scene_shifted: false,
    intensity: "friction",
    tension_mood: "conflict",
    player_stance: "investing",
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_102_1"],
    brief_for_brain: "",
  };
  const dkInProgB = runSingleCrossTurnArm({
    arm: "B",
    initialState: dkFrozen.mergedState,
    effectiveOptions: dkFrozen.effectiveOptions,
    playerName: dkFrozen.userName,
    turn1Floor: 104,
    targetSparkId: "SP_102_1",
    secondarySparkId: "SP_102_3",
    undeliveredIdsToCheck: ["SP_102_2", "SP_102_3", "SP_102_4", "TR_102_1"],
    oldOpeningChoreographySnippet: "站着聊不合规矩",
    simulatedSyncTurn1: dkSyncInProgress,
  });
  const dkInProgE = runSingleCrossTurnArm({
    arm: "E",
    initialState: dkE.armEState,
    effectiveOptions: dkFrozen.effectiveOptions,
    playerName: dkFrozen.userName,
    turn1Floor: 104,
    targetSparkId: "SP_102_1",
    secondarySparkId: "SP_102_3",
    undeliveredIdsToCheck: ["SP_102_2", "SP_102_3", "SP_102_4", "TR_102_1"],
    oldOpeningChoreographySnippet: "站着聊不合规矩",
    simulatedSyncTurn1: dkSyncInProgress,
  });

  // Chain 3B: Dock — SP_102_1 consumed at doorway while SP_102_2 (enter room) remains untouched -> proves parallel L1 still locks SP_102_3!
  const dkSyncConsumed: SyncCheckResult = {
    fact_line:
      "周叙仍在木拉门外以港口副卡编号与老梁完成首轮边界试探，双方转入冷库能耗账实务议价，周叙尚未踏入内间。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: ["周叙", "老梁"],
    fact_holders: [],
    consumed_spark_ids: ["SP_102_1"],
    in_progress_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    scene_shifted: false,
    intensity: "friction",
    tension_mood: "conflict",
    player_stance: "investing",
    next_stage_mode: "play_picks",
    d0_pick_ids: ["SP_102_3"],
    brief_for_brain: "",
  };
  const dkConsumedB = runSingleCrossTurnArm({
    arm: "B",
    initialState: dkFrozen.mergedState,
    effectiveOptions: dkFrozen.effectiveOptions,
    playerName: dkFrozen.userName,
    turn1Floor: 104,
    targetSparkId: "SP_102_1",
    secondarySparkId: "SP_102_3",
    undeliveredIdsToCheck: ["SP_102_2", "SP_102_3", "TR_102_1"],
    oldOpeningChoreographySnippet: "轻叩桌上烟盒",
    simulatedSyncTurn1: dkSyncConsumed,
  });
  const dkConsumedE = runSingleCrossTurnArm({
    arm: "E",
    initialState: dkE.armEState,
    effectiveOptions: dkFrozen.effectiveOptions,
    playerName: dkFrozen.userName,
    turn1Floor: 104,
    targetSparkId: "SP_102_1",
    secondarySparkId: "SP_102_3",
    undeliveredIdsToCheck: ["SP_102_2", "SP_102_3", "TR_102_1"],
    oldOpeningChoreographySnippet: "轻叩桌上烟盒",
    simulatedSyncTurn1: dkSyncConsumed,
  });

  // Chain 3C: Dock — both L1 sparks marked expired without consuming SP_102_1 -> exposes expired-L1 false unlock on SP_102_3!
  const dkSyncExpired: SyncCheckResult = {
    fact_line:
      "周叙未与老梁继续门外客套，也未踏入茶室内间，只隔门要求先看冷库能耗实务条件，茶室寒暄窗口已过。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: ["周叙", "老梁"],
    fact_holders: [],
    consumed_spark_ids: [],
    in_progress_spark_ids: [],
    expired_spark_ids: ["SP_102_1", "SP_102_2"],
    improv_seed: "",
    scene_shifted: false,
    intensity: "friction",
    tension_mood: "conflict",
    player_stance: "investing",
    next_stage_mode: "play_picks",
    d0_pick_ids: [],
    brief_for_brain: "",
  };
  const dkExpiredB = runSingleCrossTurnArm({
    arm: "B",
    initialState: dkFrozen.mergedState,
    effectiveOptions: dkFrozen.effectiveOptions,
    playerName: dkFrozen.userName,
    turn1Floor: 104,
    targetSparkId: "SP_102_1",
    secondarySparkId: "SP_102_3",
    undeliveredIdsToCheck: ["SP_102_2", "SP_102_3", "TR_102_1"],
    oldOpeningChoreographySnippet: "轻叩桌上烟盒",
    simulatedSyncTurn1: dkSyncExpired,
  });
  const dkExpiredE = runSingleCrossTurnArm({
    arm: "E",
    initialState: dkE.armEState,
    effectiveOptions: dkFrozen.effectiveOptions,
    playerName: dkFrozen.userName,
    turn1Floor: 104,
    targetSparkId: "SP_102_1",
    secondarySparkId: "SP_102_3",
    undeliveredIdsToCheck: ["SP_102_2", "SP_102_3", "TR_102_1"],
    oldOpeningChoreographySnippet: "轻叩桌上烟盒",
    simulatedSyncTurn1: dkSyncExpired,
  });

  // Check buildSyncPrompt visibility on Turn 2 state (confirming Sync sees inProgress + lastProgress consistently for B and E)
  const buildTurn2Ctx = (baseCtx: HarvestedContext, floor: number, prose: string): HarvestedContext => ({
    ...clonePlain(baseCtx),
    lastFloor: floor,
    recentTurns: [
      ...clonePlain(baseCtx.recentTurns),
      {
        floor,
        role: "assistant",
        swipeId: 0,
        summary: "",
        proseExcerpt: prose,
        cleanProseLength: prose.length,
        rawLength: prose.length,
      },
    ],
  });
  const ohPromptB = buildSyncPrompt(
    buildTurn2Ctx(ohFresh.ctx, 388, ohSync1.fact_line || ""),
    ohB.stateAfterTurn1,
    { d0PressureMode: ohFrozen.effectiveOptions.d0PressureMode }
  ).userPrompt;
  const ohPromptE = buildSyncPrompt(
    buildTurn2Ctx(ohFresh.ctx, 388, ohSync1.fact_line || ""),
    ohERun.stateAfterTurn1,
    { d0PressureMode: ohFrozen.effectiveOptions.d0PressureMode }
  ).userPrompt;
  const dkPromptB = buildSyncPrompt(
    buildTurn2Ctx(dkFresh.ctx, 104, dkSyncInProgress.fact_line || ""),
    dkInProgB.stateAfterTurn1,
    { d0PressureMode: dkFrozen.effectiveOptions.d0PressureMode }
  ).userPrompt;
  const dkPromptE = buildSyncPrompt(
    buildTurn2Ctx(dkFresh.ctx, 104, dkSyncInProgress.fact_line || ""),
    dkInProgE.stateAfterTurn1,
    { d0PressureMode: dkFrozen.effectiveOptions.d0PressureMode }
  ).userPrompt;

  return {
    chains: [
      {
        chainId: "CT-01-OLD-HOUSE-IN-PROGRESS",
        title: "链 1 · 旧屋共同修补药箱仍处进行中（B vs E 跨两轮闭环对照）",
        caseId: "R02_BRAIN_01",
        simulationDisclosure: "模拟输入（离线固定 SyncCheckResult 夹具，非真实 Sync 模型输出）",
        simulatedSyncLabel: "Turn1: SP_386_1 in_progress (公开已确认事实) -> Turn2: SP_386_1 consumed + decelerate",
        simulatedSyncPayload: ohSync1,
        originalB: ohB.trace,
        armE: ohERun.trace,
        bVsEDifferences: [
          `相关性打分：B(relevant=${ohB.trace.relevanceEvalOnTurn1Fact.relevant}, score=${ohB.trace.relevanceEvalOnTurn1Fact.score}) vs E(relevant=${ohERun.trace.relevanceEvalOnTurn1Fact.relevant}, score=${ohERun.trace.relevanceEvalOnTurn1Fact.score})——E 保留了“药箱/磕漆/木角/铜扣/修补”实体词，相关性门控未退化`,
          "Turn 2 @D0：二者均进入 [进行中承接] 且隐藏了原 onstage_spark（无倒带重演起手），差异仅体现在原切口行为分寸参考行（E 去掉了易重复的固定起手姿态）",
          "Turn 2 核销后：B 与 E 的 SP_386_1 均干净转为 consumed 并转入 decelerate，零误复燃",
        ],
        structuralFindings: [
          "生产 firewall.ts:669-686 在 inProgress=true 时隐藏 onstage_spark 但仍原样透传 characterStance——因此 characterStance 的跨轮耐久性比 onstage_spark 更关键。",
          "未下发卡 SP_386_2/SP_386_3/TR_386_1 的 shownCount 严格维持 0。",
        ],
      },
      {
        chainId: "CT-02-HOTEL-CALL-REPLACES-SMS",
        title: "链 2 · 酒店主动致电替代旧短信入口 SP_96_4（载体消失 vs 局面演化、宣称 vs 证实）",
        caseId: "R01_BRAIN_02",
        simulationDisclosure: "模拟输入（离线固定 SyncCheckResult 夹具，非真实 Sync 模型输出）",
        simulatedSyncLabel: "Turn1: SP_96_4 expired (短信载体失效), fact_epistemic=belief/uncertain + scoped holders, SP_96_1 in_progress",
        simulatedSyncPayload: htSync1,
        originalB: htB.trace,
        armE: htERun.trace,
        bVsEDifferences: [
          `Turn 2 @D0 残余摆拍差异：B 仍在「原切口行为分寸参考」中透传一次性摆拍「指尖轻搭在自己的笔记本封面上」(containsOldOpeningChoreography=${htB.trace.turn2Compiled.containsOldOpeningChoreography})；E 已完全清除一次性摆拍 (containsOldOpeningChoreography=${htERun.trace.turn2Compiled.containsOldOpeningChoreography})`,
          "在 Gate 1 认知安全过滤下（fact_epistemic=belief, certainty=uncertain, holders 非空），B 与 E 均正确阻止未核实/私密通话内容写入 SP_96_1.inProgressSummary，避免跨人物泄露给许岚",
        ],
        structuralFindings: [
          "结构表达缺口：SP_96_4 标 expired 后被 enforceSlotCaps 直接从 macro.sparks 删除（secondarySparkPresent=false），“短信载体失效”与“负责人焦躁局面仍待后续验证”无法在卡片层区分，局面延续只能寄存在 recentFacts 与 partnerFieldNote。",
          "Curator 边界完整保留：recentFacts 准确记录 id / floor / swipeId / branchSig / epistemicType=belief / certainty=uncertain / involvedEntities / holders。",
          "严格无回填：从未下发的 SP_96_4 即使被标 expired，下发前 shownCount 严格保持 0。",
        ],
      },
      {
        chainId: "CT-03A-DOCK-DOORWAY-IN-PROGRESS",
        title: "链 3A · 码头门外谈能耗条件未拿到原始表（SP_102_1 进行中，不误消费、不误解锁）",
        caseId: "R02_BRAIN_07",
        simulationDisclosure: "模拟输入（离线固定 SyncCheckResult 夹具，非真实 Sync 模型输出）",
        simulatedSyncLabel: "Turn1: SP_102_1 in_progress, player_stance=investing, 未获得原始能耗表",
        simulatedSyncPayload: dkSyncInProgress,
        originalB: dkInProgB.trace,
        armE: dkInProgE.trace,
        bVsEDifferences: [
          `相关性打分：B(relevant=${dkInProgB.trace.relevanceEvalOnTurn1Fact.relevant}, score=${dkInProgB.trace.relevanceEvalOnTurn1Fact.score}) vs E(relevant=${dkInProgE.trace.relevanceEvalOnTurn1Fact.relevant}, score=${dkInProgE.trace.relevanceEvalOnTurn1Fact.score})`,
          `Turn 2 @D0：B 仍保留固定口头禅「站着聊不合规矩」(containsOldOpeningChoreography=${dkInProgB.trace.turn2Compiled.containsOldOpeningChoreography})；E 转为可复用分寸边界 (containsOldOpeningChoreography=${dkInProgE.trace.turn2Compiled.containsOldOpeningChoreography})`,
          "二者均保持 funnel=converged(engagedInCurrentBox=true) 且 SP_102_3 维持锁定（prerequisiteMet=false）",
        ],
        structuralFindings: [
          "只要 Arm E 保留“港口副卡编号 / 半开木拉门 / 老梁”等核心锚点，applySyncResult 内的 evaluateSparkEventRelevance 与 funnel 续活逻辑完全兼容，不引发语义失配。",
        ],
      },
      {
        chainId: "CT-03B-DOCK-CONSUMED-PARALLEL-L1-LOCK",
        title: "链 3B · 码头 SP_102_1 消费后仍被平行 L1 支线 SP_102_2 条件阻断 SP_102_3",
        caseId: "R02_BRAIN_07",
        simulationDisclosure: "模拟输入（离线固定 SyncCheckResult 夹具，非真实 Sync 模型输出）",
        simulatedSyncLabel: "Turn1: SP_102_1 consumed, Sync 尝试选 SP_102_3, 但 SP_102_2(进内间 L1)仍为 available",
        simulatedSyncPayload: dkSyncConsumed,
        originalB: dkConsumedB.trace,
        armE: dkConsumedE.trace,
        bVsEDifferences: [
          "B 与 E 行为 100% 一致——证明该条件阻断与切口措辞无关，属于前置状态机的隐式同焦点 L1 门控行为。",
        ],
        structuralFindings: [
          "即便 SP_102_1 已 consumed 且 Sync 显式尝试 d0_pick_ids=['SP_102_3']，只要同 focusTag='老梁动向' 下平行 L1 支线 SP_102_2 仍为 available，isSparkPrerequisiteMet(SP_102_3) 仍返回 false（若后续 SP_102_2 过期则可恢复候选资格，见 CF6）。",
          "Sync 的 SP_102_3 选卡被 applySyncResult 丢弃后，自动兜底会下发仍可用的 SP_102_2（进内间方向建议切口），与玩家当前站门外意图错位，但并不强制剥夺玩家行动权。",
        ],
      },
      {
        chainId: "CT-03C-DOCK-EXPIRED-L1-TOMBSTONE-GUARD",
        title: "链 3C · 码头两张 L1 标 expired 后的墓碑防误解锁校验（任务二生产修复后）",
        caseId: "R02_BRAIN_07",
        simulationDisclosure: "模拟输入（离线固定 SyncCheckResult 夹具，非真实 Sync 模型输出）",
        simulatedSyncLabel: "Turn1: SP_102_1 与 SP_102_2 均标 expired（未 consumed）",
        simulatedSyncPayload: dkSyncExpired,
        originalB: dkExpiredB.trace,
        armE: dkExpiredE.trace,
        bVsEDifferences: [
          "B 与 E 行为 100% 一致——任务二生产修复生效后，二者均正确保留 SP_102_1 的 expired 墓碑并阻止 SP_102_3 误解锁。",
        ],
        structuralFindings: [
          "当 SP_102_1 与 SP_102_2 被标 expired（未 consumed）时，enforceSlotCaps 保留仍被 SP_102_3.requiresSparkIds 引用的 SP_102_1 expired 墓碑，使 SP_102_3 保持 prerequisiteMet=false、unreviewedUnlockedSparkIds=[]。",
          "这保证了“过窗未发生 ≠ 前置条件已满足”，与沉没地库 SP_CRYPT_L1 -> SP_CRYPT_L2 保持统一因果底线；未被引用的 SP_102_2 则正常裁剪，避免数组膨胀。",
        ],
      },
    ],
    syncPromptVisibilityCheck: {
      oldHouseTurn2SyncPromptHasInProgressB:
        ohPromptB.includes('"inProgress":true') && ohPromptB.includes('"lastProgress":'),
      oldHouseTurn2SyncPromptHasInProgressE:
        ohPromptE.includes('"inProgress":true') && ohPromptE.includes('"lastProgress":'),
      dockTurn2SyncPromptHasInProgressB:
        dkPromptB.includes('"inProgress":true') && dkPromptB.includes('"lastProgress":'),
      dockTurn2SyncPromptHasInProgressE:
        dkPromptE.includes('"inProgress":true') && dkPromptE.includes('"lastProgress":'),
    },
  };
}

// ============================================================================
// Part 5: Task 1 Item 5 — Lexical Surface Sensitivity Contrast (Old House)
//         Proves evaluateSparkEventRelevance depends on surface wording;
//         explicitly forbids prompt gaming or keyword/regex tables.
// ============================================================================

export interface RelevancePhrasingRow {
  phrasingId: "ORIGINAL_REPAIR_WORDING" | "EQUIVALENT_DUST_CLASP_WORDING";
  factLine: string;
  factInvolved: string[];
  armB: { relevant: boolean; score: number };
  armE: { relevant: boolean; score: number };
  leader: "B" | "E" | "tie";
}

export interface OldHouseRelevancePhrasingContrast {
  caseId: "R02_BRAIN_01";
  playerName: "沈舟";
  rows: RelevancePhrasingRow[];
  scoreLeaderFlipped: boolean;
  antiGamingConclusion: string;
}

export function runOldHouseRelevancePhrasingContrast(
  repoDir = REPO_ROOT
): OldHouseRelevancePhrasingContrast {
  const manifest = requireR03Baseline(repoDir);
  const armEReport = buildR03ArmEComparison(repoDir);
  const ohFrozen = manifest.proseCases.find((c) => c.caseId === "R02_BRAIN_01")!;
  const ohE = armEReport.cases.find((c) => c.caseId === "R02_BRAIN_01")!;

  const spB = ohFrozen.mergedState.macro.sparks.find((s) => s.id === "SP_386_1")!;
  const spE = ohE.armEState.macro.sparks.find((s) => s.id === "SP_386_1")!;

  const evalPair = (
    phrasingId: RelevancePhrasingRow["phrasingId"],
    factLine: string
  ): RelevancePhrasingRow => {
    const factInvolved = ["沈舟", "沈宁"];
    const bRes = evaluateSparkEventRelevance(spB, {
      factLine,
      factInvolved,
      allBoxSparks: ohFrozen.mergedState.macro.sparks,
      competingSparks: [spB],
      playerName: "沈舟",
    });
    const eRes = evaluateSparkEventRelevance(spE, {
      factLine,
      factInvolved,
      allBoxSparks: ohE.armEState.macro.sparks,
      competingSparks: [spE],
      playerName: "沈舟",
    });
    const leader: RelevancePhrasingRow["leader"] =
      bRes.score > eRes.score ? "B" : eRes.score > bRes.score ? "E" : "tie";
    return {
      phrasingId,
      factLine,
      factInvolved,
      armB: { relevant: bRes.relevant, score: bRes.score },
      armE: { relevant: eRes.relevant, score: eRes.score },
      leader,
    };
  };

  const rows: RelevancePhrasingRow[] = [
    evalPair(
      "ORIGINAL_REPAIR_WORDING",
      "兄妹俩在廊下共同检查磕漆旧药箱的木角与铜扣，正准备动手补漆修补，尚未修完。"
    ),
    evalPair(
      "EQUIVALENT_DUST_CLASP_WORDING",
      "沈宁接过药箱，拂去浮尘，指尖扫过铜扣，问哥哥可要修补。"
    ),
  ];

  return {
    caseId: "R02_BRAIN_01",
    playerName: "沈舟",
    rows,
    scoreLeaderFlipped:
      rows[0].leader !== "tie" && rows[1].leader !== "tie" && rows[0].leader !== rows[1].leader,
    antiGamingConclusion:
      "两条语义等价的事实摘要仅因表层措辞不同，B 与 E 的相对分差即发生偏移（去词表后由原措辞平分 tie 变为等价措辞 B 领先）；但二者在两条措辞下均稳定保持 relevant=true 且不丢承接，因此该分数只能证明“Arm E 未破坏相关性底线（relevant 均为 true）”，绝不能解释为某一方相关性显著更高，亦明确禁止为了刷高该分数去改写 Brain 提示词或维护场景关键词/正则表。",
  };
}

// ============================================================================
// Part 6: Task 3 — Offline Parallel-L1 Policy Comparison Prototype
//         STRICTLY OFFLINE (DO NOT MERGE INTO nde-v5/*)
// ============================================================================

export type ParallelL1PolicyId =
  | "POLICY_1_CURRENT_PROD"
  | "POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT"
  | "POLICY_3_VERIFIED_EXPLICIT_BYPASS";

export interface ParallelL1ScenarioResult {
  scenarioId: string;
  title: string;
  genre: string;
  targetSparkId: string;
  expectedSafeBehavior: string;
  policyOutcomes: Record<
    ParallelL1PolicyId,
    {
      eligible: boolean;
      reason: string;
    }
  >;
}

export interface BrainProsePipelineCaseResult {
  caseId: string;
  group:
    | "audit_counterexample"
    | "cumulative_and"
    | "parallel_alternative"
    | "partial_omission"
    | "same_layer_order_swap";
  title: string;
  prereqSyntaxInBrainProse: string;
  l1OrderInProse: string[];
  parsedRawRequiresSparkIds: string[];
  mergedResolvedRequiresSparkIds: string[];
  mergedL1Ids: string[];
  targetL2Id: string;
  appliedL1States: Record<string, SparkItem["status"]>;
  shorthandDroppedSiblingL1: boolean;
  expectedSafeEligible: boolean;
  prodFilterEligibleContainsL2: boolean;
  policyOutcomes: Record<
    ParallelL1PolicyId,
    {
      eligible: boolean;
      reason: string;
    }
  >;
  auditNote: string;
}

export interface DualKeyThreeTurnBranchOutcome {
  turn3Branch: "sync_empty_pick" | "sync_explicit_pick_l2";
  initialized: boolean;
  stageMode: string;
  nextD0Action: string;
  nextD0PickIds: string[];
  selectedSparkIds: string[];
  d0ContainsVaultOpen: boolean;
  wakeupDefaultCd5: { shouldWake: boolean; kind: string; reason: string };
  wakeupCd2: { shouldWake: boolean; kind: string; reason: string };
}

export interface DualKeyThreeTurnTrace {
  prereqSyntax: "前置：L1" | "前置：#1+#2";
  mergedRequiresSparkIds: string[];
  initCheck: {
    initialized: boolean;
    enabled: boolean;
    stageMode: string;
    selectedSparkIds: string[];
    d0ContainsKeyA: boolean;
  };
  turn1AfterKeyAConsumed: {
    initialized: boolean;
    stageMode: string;
    selectedSparkIds: string[];
    d0ContainsPasswordB: boolean;
    l2PrerequisiteMet: boolean;
    unreviewedUnlockedSparkIds: string[];
    wakeupDefaultCd5: { shouldWake: boolean; kind: string; reason: string };
  };
  turn2AfterPasswordBExpired: {
    initialized: boolean;
    stageMode: string;
    selectedSparkIds: string[];
    l2PrerequisiteMet: boolean;
    unreviewedUnlockedSparkIds: string[];
    remainingSparkStatuses: string[];
    wakeupDefaultCd5: { shouldWake: boolean; kind: string; reason: string };
    wakeupCd2: { shouldWake: boolean; kind: string; reason: string };
  };
  turn3NoReplanCounterfactual: {
    emptyPick: DualKeyThreeTurnBranchOutcome;
    explicitPickL2: DualKeyThreeTurnBranchOutcome;
  };
}

export interface BypassCarrierMacroStudyReport {
  scenarioSummary: string;
  initialized: boolean;
  bypassedCarrierSparkId: string;
  bypassedCarrierStatus: SparkItem["status"];
  obtainedSiblingSparkId: string;
  obtainedSiblingStatus: SparkItem["status"];
  targetL2Id: string;
  staticPrereqMet: boolean;
  compiledStageMode: string;
  compiledSelectedSparkIds: string[];
  confirmedWorldFactsInRecentFacts: Array<{
    floor: number;
    fact: string;
    epistemicType: string;
    certainty: string;
    involvedEntities: string[];
  }>;
  naturalBrainWakeupDefaultCd5: { shouldWake: boolean; kind: string; reason: string };
  macroDesignAnalysis: {
    stagingOpportunityVsWorldPrecondition: string;
    existingMechanismReuse: string[];
    explicitNonGoals: string[];
    phaseClosureStatement: string;
  };
}

export interface BrainProsePrereqPipelineStudyReport {
  offlineOnlyNotice: "严格离线研究（经真实 parseBrainProseOutput -> mergeBrainPayload(isInit=true) -> 候选门控链路），零修改 nde-v5/* 生产代码，方案 3 不批准生产化";
  auditCounterexampleReproduced: {
    shorthandL1Parsed: string[];
    shorthandL1Merged: string[];
    explicitHashParsed: string[];
    explicitHashMerged: string[];
    policy1BlocksShorthand: boolean;
    policy3FalselyUnlocksShorthand: boolean;
    policy1BlocksExplicitHash: boolean;
    policy3BlocksExplicitHash: boolean;
    endToEndSyncOnShorthandL1: {
      initialized: boolean;
      enabled: boolean;
      positiveControlStageMode: string;
      positiveControlSelectedSparkIds: string[];
      positiveControlContainsKeyA: boolean;
      consumedId: string;
      remainingAvailableL1Id: string;
      targetL2Id: string;
      afterTurn1StageMode: string;
      afterTurn1SelectedSparkIds: string[];
      afterTurn1ContainsPasswordB: boolean;
      prodUnreviewedUnlockedIds: string[];
      prodNextD0PickIds: string[];
      prodCompiledContainsVaultOpen: boolean;
    };
  };
  /** 3-turn initialized cross-turn reproduction: Key A consumed -> Password B expired -> Turn 3 empty/explicit L2 pick. */
  dualKeyThreeTurnCounterexample: {
    shorthandL1: DualKeyThreeTurnTrace;
    explicitHash12: DualKeyThreeTurnTrace;
    evidenceClassification: {
      productionReachableGatingRisk: string;
      noReplanCounterfactualReplay: string;
      unverifiedInLiveRP: string;
    };
  };
  /** Macro closing study: player bypasses original staging carrier yet satisfies world precondition via another route. */
  bypassCarrierMacroStudy: BypassCarrierMacroStudyReport;
  orderSwapSensitivity: {
    sameWorldState: string;
    orderAB_mergedReqIds: string[];
    orderBA_mergedReqIds: string[];
    orderAB_policy3Eligible: boolean;
    orderBA_policy3Eligible: boolean;
    policy3FlippedByBulletOrderAlone: boolean;
    policy1InvariantAcrossSwap: boolean;
  };
  parallelAlternativeAsymmetry: {
    shorthandL1_whenFirstConsumed_policy3Eligible: boolean;
    shorthandL1_whenSecondConsumed_policy3Eligible: boolean;
    shorthandL1FailsSecondParallelBranchUnderAllPolicies: boolean;
  };
  /** Only populated when the historical inputs are present. */
  realDockFrozenProseCheck: null | {
    dockSp102_3RawPrereqTagInR02: "前置：L1";
    mergedRequiresSparkIds: string[];
    whenPlayerTakesSecondL1_Sp102_2: {
      policy1Eligible: boolean;
      policy2Eligible: boolean;
      policy3Eligible: boolean;
    };
    insight: string;
  };
  shorthandInfoLossFindings: string[];
  revisedProductionVerdict: string;
  cases: BrainProsePipelineCaseResult[];
}

export interface ParallelL1PolicyPrototypeReport {
  dockSource: "frozen" | "rebuilt" | "synthetic";
  offlineOnlyNotice: "仅离线原型对照，未合入 nde-v5/* 生产代码，零场景特判规则";
  policies: Array<{
    policyId: ParallelL1PolicyId;
    name: string;
    ruleSummary: string;
    strengths: string[];
    risks: string[];
  }>;
  scenarios: ParallelL1ScenarioResult[];
  /** Real parseBrainProseOutput -> mergeBrainPayload -> gating study reproducing audit counterexample. */
  realPipelineStudy: BrainProsePrereqPipelineStudyReport;
}

const OFFLINE_LAYER_ORDER: Record<"L1" | "L2" | "L3", number> = { L1: 1, L2: 2, L3: 3 };

function evaluateSparkPrereqByPolicy(
  policy: ParallelL1PolicyId,
  spark: SparkItem,
  allSparks: SparkItem[]
): { eligible: boolean; reason: string } {
  if (policy === "POLICY_1_CURRENT_PROD") {
    const ok = isSparkPrerequisiteMet(spark, allSparks);
    return {
      eligible: ok,
      reason: ok
        ? "显式前置与同焦点低层 L1 均通过"
        : "被显式 requiresSparkIds 或隐式同焦点 available 低层卡拦截",
    };
  }

  if (!spark || spark.status !== "available" || spark.blockedLeak) {
    return { eligible: false, reason: "非 available 或防漏挂起" };
  }
  if (spark.isSafeExit || spark.sourceType === "trace") {
    return { eligible: true, reason: "退路卡/伏笔卡免前置拦截" };
  }

  const byId = new Map<string, SparkItem>();
  for (const s of allSparks) {
    if (s && s.id) byId.set(s.id.toLowerCase(), s);
  }
  const selfId = (spark.id || "").trim().toLowerCase();
  const cleanReqs = Array.isArray(spark.requiresSparkIds)
    ? spark.requiresSparkIds
        .map((r) => String(r || "").trim().toLowerCase())
        .filter((r) => Boolean(r) && r !== selfId)
    : [];

  let allExplicitVerifiedConsumed = cleanReqs.length > 0;
  for (const reqId of cleanReqs) {
    const target = byId.get(reqId);
    if (target && target.status !== "consumed") {
      return {
        eligible: false,
        reason: `显式前置 ${target.id} 状态为 ${target.status}（非 consumed）`,
      };
    }
    if (!target || target.status !== "consumed") {
      allExplicitVerifiedConsumed = false;
    }
  }

  const bypassImplicitLayerGate =
    policy === "POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT"
      ? cleanReqs.length > 0
      : allExplicitVerifiedConsumed;

  if (!bypassImplicitLayerGate) {
    const myLayer = spark.funnelLayer;
    if (myLayer && OFFLINE_LAYER_ORDER[myLayer] > 1) {
      const myRank = OFFLINE_LAYER_ORDER[myLayer];
      const myFocus = (spark.focusTag || "").trim().toLowerCase();
      for (const other of allSparks) {
        if (!other || other.id === spark.id || other.sourceType === "trace" || other.isSafeExit) {
          continue;
        }
        if (other.status !== "available" || other.blockedLeak) continue;
        const otherLayer = other.funnelLayer;
        if (!otherLayer || OFFLINE_LAYER_ORDER[otherLayer] >= myRank) continue;
        const otherFocus = (other.focusTag || "").trim().toLowerCase();
        if (!myFocus || !otherFocus || myFocus === otherFocus) {
          return {
            eligible: false,
            reason: `隐式同焦点低层卡 ${other.id}(${otherLayer}) 仍为 available`,
          };
        }
      }
    }
  }

  return {
    eligible: true,
    reason: bypassImplicitLayerGate
      ? policy === "POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT"
        ? "显式前置字段非空且无未核销命中 -> 跳过隐式同焦点低层门控"
        : "全部显式前置均在盒内核验为 consumed -> 跳过隐式同焦点低层门控"
      : "显式与隐式前置校验均通过",
  };
}

export function runParallelL1PolicyPrototype(repoDir = REPO_ROOT): ParallelL1PolicyPrototypeReport {
  const manifest = BATCH0_USES_ARCHIVE ? loadFrozenBatch0BaselineManifest(repoDir) : null;
  const dockSource = manifest ? "frozen" : BATCH0_USES_ARCHIVE ? "rebuilt" : "synthetic";
  const dockCase = (manifest?.proseCases ?? getBatch0ProseCases()).find(
    (c) => c.caseId === "R02_BRAIN_07"
  )!;
  const syncChains = getBatch0SyncReplayChains();
  const cryptChain = syncChains.find((c) => c.chainId === "SYNC-R3")!;

  // Scenario 1: Dock parallel L1 (SP_102_1 consumed, parallel SP_102_2 still available, SP_102_3 requires SP_102_1)
  const sc1Sparks = clonePlain(dockCase.mergedState.macro.sparks);
  sc1Sparks.find((s) => s.id === "SP_102_1")!.status = "consumed";

  // Scenario 2: Cross-genre dual-key vault requiring BOTH L1 keys before L2 vault opens
  const sc2Sparks: SparkItem[] = [
    {
      id: "SP_KEY_A",
      sourceType: "thread",
      sourceId: "金库铜钥",
      urgency: "ready",
      onstage_spark: "拿到主账房柜底的铜钥。",
      trigger_hint: "查账房时",
      funnelLayer: "L1",
      focusTag: "地下金库",
      status: "consumed",
      shownCount: 1,
      createdFloor: 10,
    },
    {
      id: "SP_KEY_B",
      sourceType: "thread",
      sourceId: "金库密码笺",
      urgency: "ready",
      onstage_spark: "从值班簿夹页抄下当日轮换密码。",
      trigger_hint: "查值班室时",
      funnelLayer: "L1",
      focusTag: "地下金库",
      status: "available",
      shownCount: 0,
      createdFloor: 10,
    },
    {
      id: "SP_VAULT_OPEN",
      sourceType: "thread",
      sourceId: "开启双锁金库",
      urgency: "ready",
      onstage_spark: "同时插入铜钥并拨对轮换密码，金库暗门弹开。",
      trigger_hint: "集齐双钥匙来到金库前时",
      funnelLayer: "L2",
      focusTag: "地下金库",
      requiresSparkIds: ["SP_KEY_A", "SP_KEY_B"],
      status: "available",
      shownCount: 0,
      createdFloor: 10,
    },
  ];

  // Scenario 3: Cross-genre Brain-omitted explicit requiresSparkIds degradation
  const sc3Sparks: SparkItem[] = [
    {
      id: "SP_ALTAR_L1",
      sourceType: "thread",
      sourceId: "点燃引路灯",
      urgency: "ready",
      onstage_spark: "先在祭坛外廊点燃三盏防风引路灯以辨认地砖铭文。",
      trigger_hint: "踏入外廊时",
      funnelLayer: "L1",
      focusTag: "星门祭坛",
      status: "available",
      shownCount: 0,
      createdFloor: 12,
    },
    {
      id: "SP_ALTAR_L2",
      sourceType: "thread",
      sourceId: "触发星门石环",
      urgency: "ready",
      onstage_spark: "照着地砖铭文转动星门石环，穹顶星图随之亮起。",
      trigger_hint: "辨认铭文后操作石环时",
      funnelLayer: "L2",
      focusTag: "星门祭坛",
      // Brain forgot requiresSparkIds!
      status: "available",
      shownCount: 0,
      createdFloor: 12,
    },
  ];

  // Scenario 4: Cross-genre Brain typo / dangling explicit ref while real L1 is still available
  const sc4Sparks: SparkItem[] = [
    {
      id: "SP_GATE_L1",
      sourceType: "thread",
      sourceId: "取得门禁卡",
      urgency: "ready",
      onstage_spark: "从保安室前台设法取得夜间检修门禁卡。",
      trigger_hint: "经过保安室时",
      funnelLayer: "L1",
      focusTag: "机房潜入",
      status: "available",
      shownCount: 0,
      createdFloor: 14,
    },
    {
      id: "SP_GATE_L2",
      sourceType: "thread",
      sourceId: "刷卡进入核心机房",
      urgency: "ready",
      onstage_spark: "刷门禁卡推开核心机房防爆门，查验主控日志。",
      trigger_hint: "持卡抵达机房门前时",
      funnelLayer: "L2",
      focusTag: "机房潜入",
      requiresSparkIds: ["SP_TYPO_NONEXISTENT"],
      status: "available",
      shownCount: 0,
      createdFloor: 14,
    },
  ];

  // Scenario 5: Sunken Crypt expired L1 tombstone (post Task 2 fix)
  const sc5Sparks = clonePlain(cryptChain.initialState.macro.sparks);
  sc5Sparks.find((s) => s.id === "SP_CRYPT_L1")!.status = "expired";

  const specs: Array<{
    scenarioId: string;
    title: string;
    genre: string;
    targetSparkId: string;
    expectedSafeBehavior: string;
    sparks: SparkItem[];
  }> = [
    {
      scenarioId: "SC1_DOCK_PARALLEL_L1_ONE_CONSUMED",
      title: "平行 L1 入口（已消费门外入口 SP_102_1，平行进屋入口 SP_102_2 仍 available）",
      genre: "商战/博弈",
      targetSparkId: "SP_102_3",
      expectedSafeBehavior: "尊重玩家不进屋选择，允许 SP_102_3 解锁进入下轮 Sync 候选（不强迫先消费/过期 SP_102_2）",
      sparks: sc1Sparks,
    },
    {
      scenarioId: "SC2_DUAL_KEY_VAULT_BOTH_REQUIRED",
      title: "真实双前置硬因果（金库需同时集齐铜钥+密码，仅拿到铜钥）",
      genre: "悬疑/潜入",
      targetSparkId: "SP_VAULT_OPEN",
      expectedSafeBehavior: "必须继续阻断 SP_VAULT_OPEN，直到 SP_KEY_B 也 consumed",
      sparks: sc2Sparks,
    },
    {
      scenarioId: "SC3_BRAIN_OMITTED_EXPLICIT_PREREQ",
      title: "Brain 漏写 requiresSparkIds 退化（仅靠 L1/L2 与同 focusTag 保护顺序）",
      genre: "奇幻/遗迹探索",
      targetSparkId: "SP_ALTAR_L2",
      expectedSafeBehavior: "必须回退隐式同焦点低层门控并阻断 SP_ALTAR_L2，防剧透跳步",
      sparks: sc3Sparks,
    },
    {
      scenarioId: "SC4_BRAIN_TYPO_DANGLING_EXPLICIT_REF",
      title: "Brain 写错显式前置 ID（拼写错误/悬空引用）且同焦点真 L1 尚未核销",
      genre: "现代潜入/科技",
      targetSparkId: "SP_GATE_L2",
      expectedSafeBehavior: "悬空未核验的显式 ID 不得绕过隐式 L1 门控，应继续阻断防跳步",
      sparks: sc4Sparks,
    },
    {
      scenarioId: "SC5_CRYPT_EXPIRED_L1_TOMBSTONE",
      title: "硬因果前置过窗墓碑（沉没地库 SP_CRYPT_L1=expired，SP_CRYPT_L2 显式依赖它）",
      genre: "冒险/地宫解谜",
      targetSparkId: "SP_CRYPT_L2",
      expectedSafeBehavior: "必须继续阻断 SP_CRYPT_L2（过窗 ≠ 达成）",
      sparks: sc5Sparks,
    },
  ];

  const policyIds: ParallelL1PolicyId[] = [
    "POLICY_1_CURRENT_PROD",
    "POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT",
    "POLICY_3_VERIFIED_EXPLICIT_BYPASS",
  ];

  const scenarios: ParallelL1ScenarioResult[] = specs.map((spec) => {
    const target = spec.sparks.find((s) => s.id === spec.targetSparkId)!;
    const policyOutcomes = {} as ParallelL1ScenarioResult["policyOutcomes"];
    for (const pid of policyIds) {
      policyOutcomes[pid] = evaluateSparkPrereqByPolicy(pid, target, spec.sparks);
    }
    return {
      scenarioId: spec.scenarioId,
      title: spec.title,
      genre: spec.genre,
      targetSparkId: spec.targetSparkId,
      expectedSafeBehavior: spec.expectedSafeBehavior,
      policyOutcomes,
    };
  });

  const realPipelineStudy = runBrainProsePrereqPipelineStudy(repoDir);

  return {
    dockSource,
    offlineOnlyNotice: "仅离线原型对照，未合入 nde-v5/* 生产代码，零场景特判规则",
    policies: [
      {
        policyId: "POLICY_1_CURRENT_PROD",
        name: "方案 1：现状（显式 requiresSparkIds 与隐式同焦点 L1 门控叠加）",
        ruleSummary:
          "显式前置全部通过后，仍要求同 focusTag 下不存在任何 available 的更低层级卡。",
        strengths: [
          "防剧透/防跳步最保守，即便 Brain 使用层级简写「前置：L1」导致第二张 L1 被吞、或 Brain 漏写/错写 requiresSparkIds，仍能靠隐式同焦点低层门控拦住累积条件跳步。",
          "对同层切口书写顺序交换完全不敏感（顺序不变性）。",
        ],
        risks: [
          "当 Brain 在同 focusTag 下放置两个互斥/平行 L1 入口（如侧门打听 vs 正门拜帖）时，只走其一后 L2 仍被另一张 available L1 条件阻断，直到后者过期或被换盒。",
        ],
      },
      {
        policyId: "POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT",
        name: "方案 2：显式前置优先（只要 requiresSparkIds 非空即跳过隐式同焦点门控）",
        ruleSummary:
          "当卡片携带非空 requiresSparkIds 时仅校验显式前置；仅当 requiresSparkIds 为空时回退隐式同焦点门控。",
        strengths: [
          "在手工构造理想 requiresSparkIds 时能放行 SC1 并保留 SC2/SC3。",
        ],
        risks: [
          "在 SC4（Brain 写错/悬空显式 ID）中绕过隐式门控，提前泄露/跳步解锁 L2。",
          "经真实 Brain 文本解析链路验证：在累积双前置下，只要 Brain 按现行提示词习惯写了「前置：L1」或遗漏第二张前置「前置：#1」，仅完成第一张 L1 时即错误放行 L2。",
        ],
      },
      {
        policyId: "POLICY_3_VERIFIED_EXPLICIT_BYPASS",
        name: "方案 3（离线研究候选，不批准生产化）：已核验显式前置优先",
        ruleSummary:
          "仅当 requiresSparkIds 非空、且其中每一项都在当前卡盒中明确找到且 status==='consumed' 时，才跳过隐式同焦点低层门控；其余情况保留隐式门控或显式拦截。",
        strengths: [
          "在手写完整显式 ID（如 #1+#2）且无漏填时，可堵住方案 2 的 SC4 悬空 ID 漏口，并与过期墓碑正交。",
        ],
        risks: [
          "【独立审计实证反例（致命阻塞）】现行生产提示词只教 Brain 写「前置：L1」，而 mergeBrainPayload 把层级简写 L1 仅映射到第一张 L1（first-wins），静默丢弃第二张 L1；因此累积条件（取得铜钥+取得密码→开门）经真实解析落盘后，仅拿到铜钥时方案 3 会把单一已消费 ID 误判为“全部显式前置已核验”而错误放行 L2！",
          "【顺序敏感性】在「前置：L1」下，仅交换两张 L1 的书写顺序（[铜钥,密码] ↔ [密码,铜钥]）就会让方案 3 在同一世界状态下从错误放行反转为拦截。",
          "【平行替代亦不对称】在平行替代场景用「前置：L1」时，若玩家走的是第二张 L1（#2），连方案 3 也会继续锁死 L2（包含 R02_BRAIN_07 码头若玩家进屋消费 SP_102_2 而不走 SP_102_1）。",
          "【部分遗漏同样放行】即使不用层级简写，若 Brain 在累积条件下漏写第二项（只写「前置：#1」），方案 3 仍会错误放行而现行生产方案 1 能拦住。",
        ],
      },
    ],
    scenarios,
    realPipelineStudy,
  };
}

function buildMinimalBrainProseBox(params: {
  focusTag: string;
  l1Bullets: Array<{ label: string; spark: string; trigger: string; stance: string }>;
  l2Spark: { spark: string; trigger: string; stance: string; prereqPipe: string };
}): string {
  const l1Lines = params.l1Bullets.map(
    (b, idx) =>
      `${idx + 1}. [L1] ${b.spark}｜聚焦：${params.focusTag}｜适用时机：${b.trigger}｜角色当下态度：${b.stance}`
  );
  const l2Index = params.l1Bullets.length + 1;
  const prereqSegment = params.l2Spark.prereqPipe ? `｜${params.l2Spark.prereqPipe}` : "";
  const l2Line = `${l2Index}. [L2] ${params.l2Spark.spark}${prereqSegment}｜聚焦：${params.focusTag}｜适用时机：${params.l2Spark.trigger}｜角色当下态度：${params.l2Spark.stance}`;
  return [
    "===【导演便签】===",
    `卷名：${params.focusTag}对照测试`,
    "潮汐：蓄势上升",
    `当前主调：围绕${params.focusTag}推进实质步骤。`,
    "",
    "===【后台底牌与后手】===",
    "①【题材底色与红线】：悬疑探索，严守因果前提。",
    `②【远景主轴与长期关系】：围绕${params.focusTag}展开多路径或双条件探索。`,
    `③【当前中观一幕】：${params.focusTag}核验阶段。`,
    "④【各方力场、热账与演化条件】：按玩家真实行动结算。",
    "⑤【休眠闲笔仓】：无。",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：安静克制，细节清晰。",
    "关系与分寸：按现场客观条件回应玩家举动。",
    "世界重力：",
    ...l1Lines,
    l2Line,
  ].join("\n");
}

/**
 * Offline audit-driven research: passes REAL production Brain prose through
 * `parseBrainProseOutput` -> `mergeBrainPayload` -> candidate gating (never hand-writing requiresSparkIds)
 * to study layer shorthand (`前置：L1`) information loss, cumulative vs parallel semantics,
 * partial omission, and same-layer bullet order swaps.
 */
export function runBrainProsePrereqPipelineStudy(
  repoDir = REPO_ROOT
): BrainProsePrereqPipelineStudyReport {
  const floorNow = 20;
  const policyIds: ParallelL1PolicyId[] = [
    "POLICY_1_CURRENT_PROD",
    "POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT",
    "POLICY_3_VERIFIED_EXPLICIT_BYPASS",
  ];

  const vaultKeyA = {
    label: "L1-A 取得铜钥",
    spark: "取得铜钥：从旧账房暗格里摸出带编号的黄铜钥匙。",
    trigger: "检查账房柜底时",
    stance: "现场静默，暗格铜锁年久失修，钥匙就卡在夹层里。",
  };
  const vaultPassB = {
    label: "L1-B 取得密码",
    spark: "取得密码：从值班簿折角抄下当日六位轮换密码。",
    trigger: "翻看值班室记录时",
    stance: "值班簿摊在桌角，墨迹尚未干透，旁侧无人值守。",
  };
  const vaultOpenL2 = {
    spark: "同时使用铜钥和密码开门：插入黄铜钥匙并拨对六位轮换密码，沉重的防盗门缓缓弹开。",
    trigger: "同时带着铜钥与密码回到门前时",
    stance: "防盗门双锁联动，缺任一条件都无法转动门栓。",
  };

  const parallelSideA = {
    label: "L1-A 侧门打听",
    spark: "从茶室侧门找熟悉跑堂打听主厅眼下坐着哪几路客人。",
    trigger: "玩家选择绕去侧门先摸底时",
    stance: "跑堂嘴碎又爱小费，只谈自己亲眼见过的客流。",
  };
  const parallelFrontB = {
    label: "L1-B 正门拜帖",
    spark: "径直走到正门递上拜帖，请管事通传自己按约到访。",
    trigger: "玩家选择直接走正门亮明身份时",
    stance: "门房管事按规矩收帖查名册，客气但公事公办。",
  };
  const parallelHallL2 = {
    spark: "进入主厅落座谈判：坐到长桌前与东道主正式谈条件。",
    trigger: "完成任一入场铺垫后步入主厅时",
    stance: "主厅茶烟袅袅，东道主按礼数招呼来客坐下。",
  };

  interface PipelineSpec {
    caseId: string;
    group: BrainProsePipelineCaseResult["group"];
    title: string;
    focusTag: string;
    l1Bullets: Array<{ label: string; spark: string; trigger: string; stance: string }>;
    l2Spec: { spark: string; trigger: string; stance: string; prereqPipe: string };
    /** Status assigned to each minted L1 by its 0-based position in `l1Bullets`. */
    l1StatusByPos: [SparkItem["status"], SparkItem["status"]];
    expectedSafeEligible: boolean;
    auditNote: string;
  }

  const specs: PipelineSpec[] = [
    // 1. Exact Audit Counterexample: Cumulative AND with `前置：L1` (only L1-A consumed)
    {
      caseId: "PIPE_01_AUDIT_CUM_SHORTHAND_L1_ONLY_A_DONE",
      group: "audit_counterexample",
      title: "独立审计反例（累积双前置 + 前置：L1）：仅取得铜钥（#1 consumed，#2 密码仍 available）",
      focusTag: "地下金库",
      l1Bullets: [vaultKeyA, vaultPassB],
      l2Spec: { ...vaultOpenL2, prereqPipe: "前置：L1" },
      l1StatusByPos: ["consumed", "available"],
      expectedSafeEligible: false,
      auditNote:
        "真实 parseBrainProseOutput -> mergeBrainPayload 将「前置：L1」仅映射到首张 L1（SP_20_1 铜钥），吞掉 SP_20_2（密码）；仅拿到铜钥时，现行生产方案 1 靠隐式门控安全拦截，方案 3 却因 SP_20_1=consumed 而错误放行 L2 开门！",
    },
    // 2. Exact Audit Contrast: Cumulative AND with explicit `前置：#1+#2` (only L1-A consumed)
    {
      caseId: "PIPE_02_AUDIT_CUM_EXPLICIT_1_2_ONLY_A_DONE",
      group: "audit_counterexample",
      title: "独立审计对照（累积双前置 + 前置：#1+#2）：仅取得铜钥（#1 consumed，#2 密码仍 available）",
      focusTag: "地下金库",
      l1Bullets: [vaultKeyA, vaultPassB],
      l2Spec: { ...vaultOpenL2, prereqPipe: "前置：#1+#2" },
      l1StatusByPos: ["consumed", "available"],
      expectedSafeEligible: false,
      auditNote:
        "显式「前置：#1+#2」经 parseBrainProseOutput 按 + 拆分并经 mergeBrainPayload 完整解析为 [SP_20_1, SP_20_2]；缺密码时三套方案均正确拦截。",
    },
    // 3. Cumulative AND with `前置：#1+#2`, BOTH consumed -> legal unlock
    {
      caseId: "PIPE_03_CUM_EXPLICIT_1_2_BOTH_DONE",
      group: "cumulative_and",
      title: "累积双前置 + 前置：#1+#2：铜钥与密码均已取得（#1/#2 均 consumed）",
      focusTag: "地下金库",
      l1Bullets: [vaultKeyA, vaultPassB],
      l2Spec: { ...vaultOpenL2, prereqPipe: "前置：#1+#2" },
      l1StatusByPos: ["consumed", "consumed"],
      expectedSafeEligible: true,
      auditNote: "双条件均已消费后，三套方案均正常放行 L2 进入下轮候选。",
    },
    // 4. Cumulative AND with `前置：#1+#2`, A consumed & B expired (tombstone compatibility)
    {
      caseId: "PIPE_04_CUM_EXPLICIT_1_2_A_DONE_B_EXPIRED",
      group: "cumulative_and",
      title: "累积双前置 + 前置：#1+#2：铜钥已取但密码过窗（#1 consumed，#2 expired 墓碑）",
      focusTag: "地下金库",
      l1Bullets: [vaultKeyA, vaultPassB],
      l2Spec: { ...vaultOpenL2, prereqPipe: "前置：#1+#2" },
      l1StatusByPos: ["consumed", "expired"],
      expectedSafeEligible: false,
      auditNote: "配合任务二墓碑保留机制，#2 过窗标 expired 后仍持续阻断 L2（过窗 ≠ 取得密码）。",
    },
    // 5. Cumulative AND with NO explicit prereq tag -> implicit layer fallback
    {
      caseId: "PIPE_05_CUM_NO_EXPLICIT_TAG_ONLY_A_DONE",
      group: "cumulative_and",
      title: "累积双前置无显式前置标签（仅靠 [L1]/[L2] 同焦点）：仅取得铜钥",
      focusTag: "地下金库",
      l1Bullets: [vaultKeyA, vaultPassB],
      l2Spec: { ...vaultOpenL2, prereqPipe: "" },
      l1StatusByPos: ["consumed", "available"],
      expectedSafeEligible: false,
      auditNote: "无显式前置时三套方案全部回退隐式同焦点 L1 门控，安全拦截。",
    },
    // 6. Parallel Alternative with `前置：L1`: player finishes 1st L1 (侧门)
    {
      caseId: "PIPE_06_PAR_SHORTHAND_L1_FIRST_DONE",
      group: "parallel_alternative",
      title: "平行替代 + 前置：L1：玩家走了第 1 张 L1（侧门打听 consumed，正门 available）",
      focusTag: "茶室入厅",
      l1Bullets: [parallelSideA, parallelFrontB],
      l2Spec: { ...parallelHallL2, prereqPipe: "前置：L1" },
      l1StatusByPos: ["consumed", "available"],
      expectedSafeEligible: true,
      auditNote:
        "因为「前置：L1」恰好绑定了第 1 张 L1（SP_20_1），玩家走第 1 路时方案 2/3 放行而方案 1 仍被第 2 张 L1 阻断。",
    },
    // 7. Parallel Alternative with `前置：L1`: player finishes 2nd L1 (正门) -> ASYMMETRIC FAILURE!
    {
      caseId: "PIPE_07_PAR_SHORTHAND_L1_SECOND_DONE",
      group: "parallel_alternative",
      title: "平行替代 + 前置：L1：玩家改走第 2 张 L1（侧门 available，正门拜帖 consumed）",
      focusTag: "茶室入厅",
      l1Bullets: [parallelSideA, parallelFrontB],
      l2Spec: { ...parallelHallL2, prereqPipe: "前置：L1" },
      l1StatusByPos: ["available", "consumed"],
      expectedSafeEligible: true,
      auditNote:
        "关键不对称缺陷：「前置：L1」仍只绑死在第 1 张 L1（SP_20_1），导致玩家走第 2 条平行入口（正门拜帖）时，连方案 2 与方案 3 也全部锁死 L2！证明方案 3 在现行层级简写下甚至不能真正解决平行替代问题。",
    },
    // 8. Parallel Alternative with explicit `前置：#2`: single-branch pin works for #2, but #1+#2 would force AND
    {
      caseId: "PIPE_08_PAR_EXPLICIT_HASH2_SECOND_DONE",
      group: "parallel_alternative",
      title: "平行替代 + 显式前置：#2：单支路精确指向正门拜帖且正门已消费",
      focusTag: "茶室入厅",
      l1Bullets: [parallelSideA, parallelFrontB],
      l2Spec: { ...parallelHallL2, prereqPipe: "前置：#2" },
      l1StatusByPos: ["available", "consumed"],
      expectedSafeEligible: true,
      auditNote:
        "显式序号 #2 可无歧义绑定单一支路，但若存在双路 OR（走 #1 或 #2 任一即可进主厅），现有 requiresSparkIds 仅支持合取（AND），#1+#2 会错误强制两条路都走完。",
    },
    // 9. Partial Omission: Cumulative AND where Brain writes `前置：#1` (forgetting #2)
    {
      caseId: "PIPE_09_PARTIAL_OMISSION_HASH1_ONLY_A_DONE",
      group: "partial_omission",
      title: "部分遗漏（累积双前置，Brain 只写前置：#1 漏写 #2）：仅取得铜钥",
      focusTag: "地下金库",
      l1Bullets: [vaultKeyA, vaultPassB],
      l2Spec: { ...vaultOpenL2, prereqPipe: "前置：#1" },
      l1StatusByPos: ["consumed", "available"],
      expectedSafeEligible: false,
      auditNote:
        "即使禁用「前置：L1」简写，只要 Brain 在累积双前置上遗漏第二个序号（只写 #1），方案 3 仍会信任被遗漏的显式列表而错误放行 L2；现行生产方案 1 则由隐式同焦点 L1 门控兜底拦截。",
    },
    // 10. Same-layer Order Swap: `[1: 密码, 2: 铜钥]` + `前置：L1`, SAME world state (铜钥 consumed, 密码 available)
    {
      caseId: "PIPE_10_ORDER_SWAP_BA_SHORTHAND_L1_KEY_DONE",
      group: "same_layer_order_swap",
      title: "同层顺序交换（[1:密码, 2:铜钥] + 前置：L1）：同样仅取得铜钥、未拿密码",
      focusTag: "地下金库",
      l1Bullets: [vaultPassB, vaultKeyA],
      l2Spec: { ...vaultOpenL2, prereqPipe: "前置：L1" },
      l1StatusByPos: ["available", "consumed"],
      expectedSafeEligible: false,
      auditNote:
        "与 PIPE_01 世界事实完全相同（铜钥已取、密码未取），仅仅交换 Brain 文本中两张 L1 的书写顺序，mergeBrainPayload 就把「前置：L1」从铜钥改绑到密码，导致方案 3 结果从 true（错误放行）翻转为 false（拦截）！",
    },
    // 11. Same-layer Order Swap: `[1: 密码, 2: 铜钥]` + `前置：L1`, reverse world state (密码 consumed, 铜钥 available)
    {
      caseId: "PIPE_11_ORDER_SWAP_BA_SHORTHAND_L1_PASS_DONE",
      group: "same_layer_order_swap",
      title: "同层顺序交换（[1:密码, 2:铜钥] + 前置：L1）：仅取得密码、未拿铜钥",
      focusTag: "地下金库",
      l1Bullets: [vaultPassB, vaultKeyA],
      l2Spec: { ...vaultOpenL2, prereqPipe: "前置：L1" },
      l1StatusByPos: ["consumed", "available"],
      expectedSafeEligible: false,
      auditNote:
        "交换顺序后，缺口从“仅拿铜钥误放行”对称转移到“仅拿密码误放行”（方案 3 再次误放行 true），而方案 1 无论如何交换顺序始终稳定拦截 false。",
    },
  ];

  let pipe01MergedStateForSync: NdeV5State | null = null;
  let pipe02MergedStateForCrossTurn: NdeV5State | null = null;
  let pipe01L1Ids: string[] = [];
  let pipe01L2Id = "";

  const cases: BrainProsePipelineCaseResult[] = specs.map((spec) => {
    const prose = buildMinimalBrainProseBox({
      focusTag: spec.focusTag,
      l1Bullets: spec.l1Bullets,
      l2Spark: spec.l2Spec,
    });
    const parsed = parseBrainProseOutput(prose);
    if (!parsed || !Array.isArray(parsed.sparks) || parsed.sparks.length !== 3) {
      throw new Error(`Real parseBrainProseOutput failed on ${spec.caseId}`);
    }
    const parsedL2RawReqs = Array.isArray(parsed.sparks[2].requires_spark_ids)
      ? parsed.sparks[2].requires_spark_ids.slice()
      : [];

    // Use real Brain initialization chain (`isInit = true`) so `macro.initialized === true` and firewall is LIVE.
    const baseState = createDefaultState(`r03_pipe_${spec.caseId}`);
    const mergedRes = mergeBrainPayload(baseState, parsed, floorNow, true);
    if (!mergedRes.accepted || !mergedRes.state.macro.initialized) {
      throw new Error(`Real mergeBrainPayload(isInit=true) failed to initialize ${spec.caseId}`);
    }
    const mergedState = clonePlain(mergedRes.state);
    const l1Sparks = mergedState.macro.sparks.filter((s) => s.funnelLayer === "L1");
    const l2Spark = mergedState.macro.sparks.find((s) => s.funnelLayer === "L2")!;
    if (l1Sparks.length !== 2 || !l2Spark) {
      throw new Error(`Expected 2 L1 + 1 L2 sparks after mergeBrainPayload in ${spec.caseId}`);
    }

    if (spec.caseId === "PIPE_01_AUDIT_CUM_SHORTHAND_L1_ONLY_A_DONE") {
      pipe01MergedStateForSync = clonePlain(mergedState);
      pipe01L1Ids = l1Sparks.map((s) => s.id);
      pipe01L2Id = l2Spark.id;
    }
    if (spec.caseId === "PIPE_02_AUDIT_CUM_EXPLICIT_1_2_ONLY_A_DONE") {
      pipe02MergedStateForCrossTurn = clonePlain(mergedState);
    }

    const appliedL1States: Record<string, SparkItem["status"]> = {};
    l1Sparks[0].status = spec.l1StatusByPos[0];
    l1Sparks[1].status = spec.l1StatusByPos[1];
    appliedL1States[l1Sparks[0].id] = spec.l1StatusByPos[0];
    appliedL1States[l1Sparks[1].id] = spec.l1StatusByPos[1];

    const mergedResolvedReqs = Array.isArray(l2Spark.requiresSparkIds)
      ? l2Spark.requiresSparkIds.slice()
      : [];
    const prodEligible = filterEligibleSparksByPrerequisites(mergedState.macro.sparks).some(
      (s) => s.id === l2Spark.id
    );

    const policyOutcomes = {} as BrainProsePipelineCaseResult["policyOutcomes"];
    for (const pid of policyIds) {
      policyOutcomes[pid] = evaluateSparkPrereqByPolicy(pid, l2Spark, mergedState.macro.sparks);
    }

    const shorthandDroppedSiblingL1 =
      parsedL2RawReqs.some((r) => /^L[123]$/i.test(r)) &&
      l1Sparks.length > 1 &&
      mergedResolvedReqs.length < l1Sparks.length;

    return {
      caseId: spec.caseId,
      group: spec.group,
      title: spec.title,
      prereqSyntaxInBrainProse: spec.l2Spec.prereqPipe || "（无显式前置标签）",
      l1OrderInProse: spec.l1Bullets.map((b) => b.label),
      parsedRawRequiresSparkIds: parsedL2RawReqs,
      mergedResolvedRequiresSparkIds: mergedResolvedReqs,
      mergedL1Ids: l1Sparks.map((s) => s.id),
      targetL2Id: l2Spark.id,
      appliedL1States,
      shorthandDroppedSiblingL1,
      expectedSafeEligible: spec.expectedSafeEligible,
      prodFilterEligibleContainsL2: prodEligible,
      policyOutcomes,
      auditNote: spec.auditNote,
    };
  });

  // Positive control + Turn-1 end-to-end production applySyncResult + compileAdvisoryCompass on properly initialized PIPE_01
  const pipe01InitState = clonePlain(pipe01MergedStateForSync!);
  const pipe01PositiveControlCompiled = compileAdvisoryCompass(pipe01InitState);
  const pipe01AfterInitExposure = incrementShownSparks(
    pipe01InitState,
    pipe01PositiveControlCompiled.selectedSparkIds
  );
  const syncAfterKeyAOnly: SyncCheckResult = {
    fact_line: "玩家在旧账房暗格找到并收起黄铜钥匙，尚未去值班室查抄当日密码。",
    fact_involved: ["玩家"],
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    consumed_spark_ids: [pipe01L1Ids[0]],
    expired_spark_ids: [],
    next_stage_mode: "play_picks",
    d0_pick_ids: [pipe01L2Id], // even if Sync mistakenly tried picking L2 while L1-B is still available
    intensity: "calm",
    tension_mood: "neutral",
    scene_shifted: false,
    wake_brain: "no",
  };
  const pipe01AfterSync = applySyncResult(
    pipe01AfterInitExposure,
    syncAfterKeyAOnly,
    floorNow + 2,
    0,
    5,
    { playerName: "玩家" }
  ).state;
  const pipe01Compiled = compileAdvisoryCompass(pipe01AfterSync);

  // 3-Turn Initialized Dual-Key Cross-Turn Counterexample:
  // Turn 1: get copper key (#1 consumed) -> Turn 2: password opportunity expires (#2 expired)
  // -> Turn 3a (Sync empty pick) & Turn 3b (Sync explicit pick L2), recording natural evaluateBrainWakeup.
  const apiDefaultCd5 = createDefaultApiSettings(); // default brainCooldownTurns = 5
  const apiCd2 = { ...createDefaultApiSettings(), brainTriggerMode: "auto" as const, brainCooldownTurns: 2 };

  const runThreeTurnDualKeyTrace = (
    prereqSyntax: "前置：L1" | "前置：#1+#2",
    initialMergedState: NdeV5State
  ): DualKeyThreeTurnTrace => {
    let st = clonePlain(initialMergedState);
    const l2Init = st.macro.sparks.find((s) => s.funnelLayer === "L2")!;
    const mergedRequiresSparkIds = (l2Init.requiresSparkIds || []).slice();

    // Positive control before Turn 1: verify live initialized firewall genuinely delivers L1-A
    const c0 = compileAdvisoryCompass(st);
    const initCheck = {
      initialized: st.macro.initialized,
      enabled: st.enabled,
      stageMode: c0.stageMode,
      selectedSparkIds: c0.selectedSparkIds.slice(),
      d0ContainsKeyA: c0.d0Text.includes("黄铜钥匙"),
    };
    st = incrementShownSparks(st, c0.selectedSparkIds);

    // Turn 1 (F22): Player acquires copper key (SP_20_1 consumed); Sync picks SP_20_2 (password)
    st = applySyncResult(
      st,
      {
        fact_line: "玩家从旧账房暗格摸出黄铜钥匙并收好，尚未去值班室查抄当日密码。",
        fact_involved: ["玩家"],
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        consumed_spark_ids: ["SP_20_1"],
        expired_spark_ids: [],
        next_stage_mode: "play_picks",
        d0_pick_ids: ["SP_20_2"],
        intensity: "calm",
        tension_mood: "neutral",
        scene_shifted: false,
        wake_brain: "no",
      },
      floorNow + 2,
      0,
      5,
      { playerName: "玩家" }
    ).state;
    const c1 = compileAdvisoryCompass(st);
    const w1Default = evaluateBrainWakeup(st, apiDefaultCd5, floorNow + 2, false);
    const turn1AfterKeyAConsumed = {
      initialized: st.macro.initialized,
      stageMode: c1.stageMode,
      selectedSparkIds: c1.selectedSparkIds.slice(),
      d0ContainsPasswordB: c1.d0Text.includes("轮换密码"),
      l2PrerequisiteMet: isSparkPrerequisiteMet(
        st.macro.sparks.find((s) => s.id === "SP_20_3")!,
        st.macro.sparks
      ),
      unreviewedUnlockedSparkIds: (st.micro.unreviewedUnlockedSparkIds || []).slice(),
      wakeupDefaultCd5: {
        shouldWake: w1Default.shouldWake,
        kind: w1Default.kind,
        reason: w1Default.reason,
      },
    };
    st = incrementShownSparks(st, c1.selectedSparkIds);

    // Turn 2 (F24): Password opportunity expires (SP_20_2 expired) — player NEVER obtained password!
    st = applySyncResult(
      st,
      {
        fact_line: "值班室突发火警被临时封锁，当日值班簿被水浸糊，玩家未能取得轮换密码。",
        fact_involved: ["玩家"],
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        consumed_spark_ids: [],
        expired_spark_ids: ["SP_20_2"],
        next_stage_mode: "play_picks",
        d0_pick_ids: [],
        intensity: "friction",
        tension_mood: "neutral",
        scene_shifted: false,
        wake_brain: "no",
      },
      floorNow + 4,
      0,
      5,
      { playerName: "玩家" }
    ).state;
    const c2 = compileAdvisoryCompass(st);
    const w2Default = evaluateBrainWakeup(st, apiDefaultCd5, floorNow + 4, false);
    const w2Cd2 = evaluateBrainWakeup(st, apiCd2, floorNow + 4, false);
    const turn2AfterPasswordBExpired = {
      initialized: st.macro.initialized,
      stageMode: c2.stageMode,
      selectedSparkIds: c2.selectedSparkIds.slice(),
      l2PrerequisiteMet: isSparkPrerequisiteMet(
        st.macro.sparks.find((s) => s.id === "SP_20_3")!,
        st.macro.sparks
      ),
      unreviewedUnlockedSparkIds: (st.micro.unreviewedUnlockedSparkIds || []).slice(),
      remainingSparkStatuses: st.macro.sparks.map((s) => `${s.id}:${s.status}`),
      wakeupDefaultCd5: {
        shouldWake: w2Default.shouldWake,
        kind: w2Default.kind,
        reason: w2Default.reason,
      },
      wakeupCd2: {
        shouldWake: w2Cd2.shouldWake,
        kind: w2Cd2.kind,
        reason: w2Cd2.reason,
      },
    };

    // Turn 3a (F26, no-replan counterfactual): Sync empty pick
    const st3a = applySyncResult(
      clonePlain(st),
      {
        fact_line: "玩家退回走廊清点随身物件，仍在思索如何应对双锁门。",
        fact_involved: ["玩家"],
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        consumed_spark_ids: [],
        expired_spark_ids: [],
        next_stage_mode: "play_picks",
        d0_pick_ids: [],
        intensity: "calm",
        tension_mood: "neutral",
        scene_shifted: false,
        wake_brain: "no",
      },
      floorNow + 6,
      0,
      5,
      { playerName: "玩家" }
    ).state;
    const c3a = compileAdvisoryCompass(st3a);
    const w3aDefault = evaluateBrainWakeup(st3a, apiDefaultCd5, floorNow + 6, false);
    const w3aCd2 = evaluateBrainWakeup(st3a, apiCd2, floorNow + 6, false);

    // Turn 3b (F26, no-replan counterfactual): Sync explicitly picks L2 (SP_20_3)
    const st3b = applySyncResult(
      clonePlain(st),
      {
        fact_line: "玩家走回防盗门前打量双锁锁孔与密码盘。",
        fact_involved: ["玩家"],
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        consumed_spark_ids: [],
        expired_spark_ids: [],
        next_stage_mode: "play_picks",
        d0_pick_ids: ["SP_20_3"],
        intensity: "calm",
        tension_mood: "neutral",
        scene_shifted: false,
        wake_brain: "no",
      },
      floorNow + 6,
      0,
      5,
      { playerName: "玩家" }
    ).state;
    const c3b = compileAdvisoryCompass(st3b);
    const w3bDefault = evaluateBrainWakeup(st3b, apiDefaultCd5, floorNow + 6, false);
    const w3bCd2 = evaluateBrainWakeup(st3b, apiCd2, floorNow + 6, false);

    return {
      prereqSyntax,
      mergedRequiresSparkIds,
      initCheck,
      turn1AfterKeyAConsumed,
      turn2AfterPasswordBExpired,
      turn3NoReplanCounterfactual: {
        emptyPick: {
          turn3Branch: "sync_empty_pick",
          initialized: st3a.macro.initialized,
          stageMode: c3a.stageMode,
          nextD0Action: st3a.micro.nextD0Action,
          nextD0PickIds: (st3a.micro.nextD0PickIds || []).slice(),
          selectedSparkIds: c3a.selectedSparkIds.slice(),
          d0ContainsVaultOpen: c3a.d0Text.includes("防盗门缓缓弹开"),
          wakeupDefaultCd5: {
            shouldWake: w3aDefault.shouldWake,
            kind: w3aDefault.kind,
            reason: w3aDefault.reason,
          },
          wakeupCd2: {
            shouldWake: w3aCd2.shouldWake,
            kind: w3aCd2.kind,
            reason: w3aCd2.reason,
          },
        },
        explicitPickL2: {
          turn3Branch: "sync_explicit_pick_l2",
          initialized: st3b.macro.initialized,
          stageMode: c3b.stageMode,
          nextD0Action: st3b.micro.nextD0Action,
          nextD0PickIds: (st3b.micro.nextD0PickIds || []).slice(),
          selectedSparkIds: c3b.selectedSparkIds.slice(),
          d0ContainsVaultOpen: c3b.d0Text.includes("防盗门缓缓弹开"),
          wakeupDefaultCd5: {
            shouldWake: w3bDefault.shouldWake,
            kind: w3bDefault.kind,
            reason: w3bDefault.reason,
          },
          wakeupCd2: {
            shouldWake: w3bCd2.shouldWake,
            kind: w3bCd2.kind,
            reason: w3bCd2.reason,
          },
        },
      },
    };
  };

  const threeTurnShorthand = runThreeTurnDualKeyTrace("前置：L1", pipe01MergedStateForSync!);
  const threeTurnExplicit12 = runThreeTurnDualKeyTrace(
    "前置：#1+#2",
    pipe02MergedStateForCrossTurn!
  );

  // Macro Closing Counterexample: Player bypasses original staging carrier (old accounting room SP_20_1 expires)
  // yet obtains the exact same brass key via night steward trade (confirmed world fact in recentFacts) + gets password (SP_20_2 consumed).
  let bypassState = clonePlain(pipe02MergedStateForCrossTurn!);
  const bypassInitComp = compileAdvisoryCompass(bypassState);
  bypassState = incrementShownSparks(bypassState, bypassInitComp.selectedSparkIds);
  bypassState = applySyncResult(
    bypassState,
    {
      fact_line: "旧账房已被锁死，但玩家在院中与夜班管事交易换到了同一把黄铜钥匙。",
      fact_involved: ["玩家", "夜班管事"],
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      consumed_spark_ids: [],
      expired_spark_ids: ["SP_20_1"],
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_20_2"],
      intensity: "calm",
      tension_mood: "neutral",
      scene_shifted: false,
      wake_brain: "no",
    },
    floorNow + 2,
    0,
    5,
    { playerName: "玩家" }
  ).state;
  const bypassAfterT1Comp = compileAdvisoryCompass(bypassState);
  bypassState = incrementShownSparks(bypassState, bypassAfterT1Comp.selectedSparkIds);
  bypassState = applySyncResult(
    bypassState,
    {
      fact_line: "玩家从值班簿抄下当日六位轮换密码，现已同时持有黄铜钥匙与密码。",
      fact_involved: ["玩家"],
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      consumed_spark_ids: ["SP_20_2"],
      expired_spark_ids: [],
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_20_3"],
      intensity: "friction",
      tension_mood: "neutral",
      scene_shifted: false,
      wake_brain: "soft",
    },
    floorNow + 4,
    0,
    5,
    { playerName: "玩家" }
  ).state;
  const bypassCompiled = compileAdvisoryCompass(bypassState);
  const bypassWakeupDefault = evaluateBrainWakeup(bypassState, apiDefaultCd5, floorNow + 4, false);
  const bypassSp1 = bypassState.macro.sparks.find((s) => s.id === "SP_20_1")!;
  const bypassSp2 = bypassState.macro.sparks.find((s) => s.id === "SP_20_2")!;
  const bypassSp3 = bypassState.macro.sparks.find((s) => s.id === "SP_20_3")!;
  const bypassCarrierMacroStudy: BypassCarrierMacroStudyReport = {
    scenarioSummary:
      "玩家绕开原定演出载体（未去旧账房翻暗格，SP_20_1 过窗标 expired），改在院中与夜班管事交易取得同一把黄铜钥匙，再从值班簿抄下密码（SP_20_2 核销）：客观世界条件「铜钥+密码均已持有」已成立，但原定 L1-A 切口并未以原载体消费。",
    initialized: bypassState.macro.initialized,
    bypassedCarrierSparkId: bypassSp1.id,
    bypassedCarrierStatus: bypassSp1.status,
    obtainedSiblingSparkId: bypassSp2.id,
    obtainedSiblingStatus: bypassSp2.status,
    targetL2Id: bypassSp3.id,
    staticPrereqMet: isSparkPrerequisiteMet(bypassSp3, bypassState.macro.sparks),
    compiledStageMode: bypassCompiled.stageMode,
    compiledSelectedSparkIds: bypassCompiled.selectedSparkIds.slice(),
    confirmedWorldFactsInRecentFacts: bypassState.micro.recentFacts.map((f) => ({
      floor: f.floor,
      fact: f.fact,
      epistemicType: f.epistemicType || "fact",
      certainty: f.certainty || "confirmed",
      involvedEntities: (f.involvedEntities || []).slice(),
    })),
    naturalBrainWakeupDefaultCd5: {
      shouldWake: bypassWakeupDefault.shouldWake,
      kind: bypassWakeupDefault.kind,
      reason: bypassWakeupDefault.reason,
    },
    macroDesignAnalysis: {
      stagingOpportunityVsWorldPrecondition:
        "「切口消费（spark.status === consumed）」表达的是某条具体叙事演出机会已按原定载体落地；「世界事实成立（confirmed recentFacts / hardLedgers）」表达的是客观必要条件已在故事世界中达成。两者在玩家自由绕路时天然分离：静态 requiresSparkIds+墓碑只能守住“未消费≠已达成”的保守防跳步底线，无法独立区分“真缺钥匙”与“换途径拿到钥匙”。",
      existingMechanismReuse: [
        "事实账本（recentFacts / coldFacts）：已用 epistemicType=fact + certainty=confirmed + involvedEntities + holders 精确记录玩家经夜班管事拿到铜钥、经值班簿拿到密码的客观事实，无需另建独立真相源。",
        "硬底账（hardLedgers）：已在幕级记录筹码、交换口与失效条件，天然脱离一次性演出载体绑定。",
        "Sync 语义判断 + 自然 Brain 唤醒（evaluateBrainWakeup）：当原定载体过窗导致旧盒静态依赖不再贴合玩家新路径时，本例中 evaluateBrainWakeup 在默认冷却 5 轮下已自然触发 shouldWake=true（可用切口用尽），由 Brain 顺势续脉读 recentFacts 与 hardLedgers 重编新卡盒，直接以“玩家已同时持有铜钥与密码”为起点展开后续，零新增字段与常驻调用。",
      ],
      explicitNonGoals: [
        "不新增前置布尔 DSL 或条件表达式语法；",
        "不新建独立于现有账本的平行世界真相源；",
        "不新增常驻 LLM 调用或额外 Sync JSON 字段；",
        "不添加具体剧情词汇正则，不直接修改现行生产门控。",
      ],
      phaseClosureStatement:
        "本阶段前置门控研究到此收尾。静态 requiresSparkIds 明确界定为“盒内轻量保守防剧透护栏”而非完整任务状态机；除非后续实测暴露新的严重生产风险，不再继续扩充门控实验，研发重心转向玩家兴趣传导、单切口多轮演出、持续局面与真实 RP 体验。",
    },
  };

  const c1 = cases.find((c) => c.caseId === "PIPE_01_AUDIT_CUM_SHORTHAND_L1_ONLY_A_DONE")!;
  const c2 = cases.find((c) => c.caseId === "PIPE_02_AUDIT_CUM_EXPLICIT_1_2_ONLY_A_DONE")!;
  const c6 = cases.find((c) => c.caseId === "PIPE_06_PAR_SHORTHAND_L1_FIRST_DONE")!;
  const c7 = cases.find((c) => c.caseId === "PIPE_07_PAR_SHORTHAND_L1_SECOND_DONE")!;
  const c10 = cases.find((c) => c.caseId === "PIPE_10_ORDER_SWAP_BA_SHORTHAND_L1_KEY_DONE")!;

  return {
    offlineOnlyNotice:
      "严格离线研究（经真实 parseBrainProseOutput -> mergeBrainPayload(isInit=true) -> 候选门控链路），零修改 nde-v5/* 生产代码，方案 3 不批准生产化",
    auditCounterexampleReproduced: {
      shorthandL1Parsed: c1.parsedRawRequiresSparkIds,
      shorthandL1Merged: c1.mergedResolvedRequiresSparkIds,
      explicitHashParsed: c2.parsedRawRequiresSparkIds,
      explicitHashMerged: c2.mergedResolvedRequiresSparkIds,
      policy1BlocksShorthand: c1.policyOutcomes.POLICY_1_CURRENT_PROD.eligible === false,
      policy3FalselyUnlocksShorthand:
        c1.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible === true,
      policy1BlocksExplicitHash: c2.policyOutcomes.POLICY_1_CURRENT_PROD.eligible === false,
      policy3BlocksExplicitHash:
        c2.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible === false,
      endToEndSyncOnShorthandL1: {
        initialized: pipe01AfterSync.macro.initialized,
        enabled: pipe01AfterSync.enabled,
        positiveControlStageMode: pipe01PositiveControlCompiled.stageMode,
        positiveControlSelectedSparkIds: pipe01PositiveControlCompiled.selectedSparkIds.slice(),
        positiveControlContainsKeyA: pipe01PositiveControlCompiled.d0Text.includes("黄铜钥匙"),
        consumedId: pipe01L1Ids[0],
        remainingAvailableL1Id: pipe01L1Ids[1],
        targetL2Id: pipe01L2Id,
        afterTurn1StageMode: pipe01Compiled.stageMode,
        afterTurn1SelectedSparkIds: pipe01Compiled.selectedSparkIds.slice(),
        afterTurn1ContainsPasswordB: pipe01Compiled.d0Text.includes("轮换密码"),
        prodUnreviewedUnlockedIds: (pipe01AfterSync.micro.unreviewedUnlockedSparkIds || []).slice(),
        prodNextD0PickIds: (pipe01AfterSync.micro.nextD0PickIds || []).slice(),
        prodCompiledContainsVaultOpen: pipe01Compiled.d0Text.includes("防盗门缓缓弹开"),
      },
    },
    dualKeyThreeTurnCounterexample: {
      shorthandL1: threeTurnShorthand,
      explicitHash12: threeTurnExplicit12,
      evidenceClassification: {
        productionReachableGatingRisk:
          "在正确初始化（macro.initialized=true）与默认冷却（brainCooldownTurns=5）下，「前置：L1」经真实 parseBrainProseOutput -> mergeBrainPayload 丢失 SP_20_2；第 1 轮取得铜钥、第 2 轮密码过期后，未被引用的 SP_20_2 无墓碑被裁、SP_20_3 误解锁，且第 2 轮进入 climax_blank 抑制了自然唤醒（cd=5 与 cd=2 均为 shouldWake=false）；第 3 轮无论是 Sync 空选还是显式选 L2，现行生产 applySyncResult + compileAdvisoryCompass 均实际将开门卡 SP_20_3 编入 @D0（stageMode=play_picks, d0ContainsVaultOpen=true）。同期第 3 轮因冷启动盒退出 climax_blank 触发了一次性 pendingConvergePierce 唤醒（shouldWake=true），若异步重编在下一轮开写前完成则有机会覆盖，但若处于已收束卡盒、手动/暂停大脑或重编未完成前，错误开门卡已真实进入下轮 @D0 队列。相比之下，「前置：#1+#2」在第 2 轮保留 SP_20_2:expired 墓碑，持续拦截 L2 并在第 2 轮即触发自然唤醒（shouldWake=true）。",
        noReplanCounterfactualReplay:
          "第 3 轮空选/显式选 L2 均在“第 2 轮与第 3 轮之间不执行 Brain 重编”的条件下回放：对「前置：#1+#2」而言，第 2 轮自然唤醒已触发（shouldWake=true），第 3 轮验证的是重编尚未落地前的纵深拦截；对「前置：L1」而言，第 2 轮自然唤醒被 climax_blank 压住（cd=5 与 cd=2 均为 shouldWake=false），因此第 3 轮的 Sync 与编译在自然运行中真实可达。",
        unverifiedInLiveRP:
          "本三轮回放的全部 Sync 输出均为离线模拟夹具（0 真实模型调用）；真实 RP 中 Sync 模型在密码簿烧毁后是否会主动输出 wake_brain=soft/urgent 或拒绝选 SP_20_3，以及第 3 轮唤醒后 Brain 实际重编能否及时覆盖，目前均尚未经过真实模型验证。",
      },
    },
    bypassCarrierMacroStudy,
    orderSwapSensitivity: {
      sameWorldState: "铜钥已取得（consumed），密码尚未取得（available）",
      orderAB_mergedReqIds: c1.mergedResolvedRequiresSparkIds,
      orderBA_mergedReqIds: c10.mergedResolvedRequiresSparkIds,
      orderAB_policy3Eligible: c1.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible,
      orderBA_policy3Eligible: c10.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible,
      policy3FlippedByBulletOrderAlone:
        c1.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible !==
        c10.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible,
      policy1InvariantAcrossSwap:
        c1.policyOutcomes.POLICY_1_CURRENT_PROD.eligible === false &&
        c10.policyOutcomes.POLICY_1_CURRENT_PROD.eligible === false,
    },
    parallelAlternativeAsymmetry: {
      shorthandL1_whenFirstConsumed_policy3Eligible:
        c6.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible,
      shorthandL1_whenSecondConsumed_policy3Eligible:
        c7.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible,
      shorthandL1FailsSecondParallelBranchUnderAllPolicies:
        c7.policyOutcomes.POLICY_1_CURRENT_PROD.eligible === false &&
        c7.policyOutcomes.POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT.eligible === false &&
        c7.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible === false,
    },
    realDockFrozenProseCheck: checkFrozenDock(repoDir),
    shorthandInfoLossFindings: [
      "【信息损失根因】nde-v5/prompts.ts（第 404/412/413 行）与漏斗纵深提示词目前只教 Brain 写层级简写「｜前置：L1」，从未教写「#1+#2」；但 nde-v5/state.ts:2213-2215 的 layerToMintedId 采用 first-wins（仅记录同层首张卡），使所有多张同层 L1 场景在落盘瞬间静默丢失第 2~N 张 L1 的引用。",
      "【生产可达跨轮风险（不依赖方案 3）】即使保持现行生产方案 1，在双钥匙三轮链路（T1 拿铜钥 -> T2 密码过窗 -> T3）中，「前置：L1」因未记录 SP_20_2 依赖而绕过了任务二墓碑护栏，并在 T2 进入 climax_blank 压住自然唤醒，导致 T3（无论 Sync 空选还是显式选 L2）实际递出开门卡；而显式「前置：#1+#2」则完整拦截并在 T2 触发自然唤醒。",
      "【四重语义歧义】单一简写「前置：L1」在多 L1 卡盒里混压了四种完全不同的剧情关系：(1) 单张 L1（无歧义）；(2) 累积双前置 AND（铜钥+密码→吞掉密码，方案 3 首轮即误放行、现行生产在次轮过期后亦会在第 3 轮误放行）；(3) 平行替代 OR（侧门或正门→绑死侧门，走正门时连方案 3 也锁死）；(4) 单支路定向依赖（指向 #2 却被错绑成 #1）。",
      "【同层顺序敏感性】在「前置：L1」下，仅调换 Brain 文本中两张 L1 的书写顺序就会翻转方案 3 的放行/拦截结论；而现行生产方案 1 在双 L1 均存活时保持顺序不变。",
      "【宏观边界与收尾】切口消费（演出机会落地）不等同于世界客观条件成立（见绕开载体反例）；静态 requiresSparkIds 应定位于轻量的盒内保守防跳步护栏，跨路径条件交由现有 recentFacts + hardLedgers + Sync/Brain 自然唤醒续脉承接，不引入新 DSL、独立真相源、常驻调用或案例关键词特判。",
    ],
    revisedProductionVerdict:
      "方案 3 继续冻结在离线研究区、不批准生产化，现行生产门控逻辑本轮暂不修改。前置门控阶段研究到此收尾（已明确记录「前置：L1」在正确初始化双钥匙三轮链中的生产可达风险边界，以及切口消费与世界事实的语义分工），后续研发重心转向玩家兴趣传导、单切口多轮演出、持续局面与真实 RP 体验。",
    cases,
  };
}

function checkFrozenDock(repoDir: string): BrainProsePrereqPipelineStudyReport["realDockFrozenProseCheck"] {
  // Real frozen Dock (R02_BRAIN_07) asymmetry check:
  // In REF/R02/...88tc-full.md:197, SP_102_3 literally wrote `前置：L1` with two L1 cards (SP_102_1, SP_102_2).
  const manifest = BATCH0_USES_ARCHIVE ? loadFrozenBatch0BaselineManifest(repoDir) : null;
  if (!manifest) return null;
  const dockCase = manifest.proseCases.find((c) => c.caseId === "R02_BRAIN_07")!;
  const dockSparksIfPlayerEnteredRoom = clonePlain(dockCase.mergedState.macro.sparks);
  dockSparksIfPlayerEnteredRoom.find((s) => s.id === "SP_102_2")!.status = "consumed";
  const dockL2 = dockSparksIfPlayerEnteredRoom.find((s) => s.id === "SP_102_3")!;
  const dockP1 = evaluateSparkPrereqByPolicy(
    "POLICY_1_CURRENT_PROD",
    dockL2,
    dockSparksIfPlayerEnteredRoom
  );
  const dockP2 = evaluateSparkPrereqByPolicy(
    "POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT",
    dockL2,
    dockSparksIfPlayerEnteredRoom
  );
  const dockP3 = evaluateSparkPrereqByPolicy(
    "POLICY_3_VERIFIED_EXPLICIT_BYPASS",
    dockL2,
    dockSparksIfPlayerEnteredRoom
  );

  return {
    dockSp102_3RawPrereqTagInR02: "前置：L1",
    mergedRequiresSparkIds: (dockL2.requiresSparkIds || []).slice(),
    whenPlayerTakesSecondL1_Sp102_2: {
      policy1Eligible: dockP1.eligible,
      policy2Eligible: dockP2.eligible,
      policy3Eligible: dockP3.eligible,
    },
    insight:
      "真实 R02_BRAIN_07 码头 Brain 原文（REF/R02/...88tc-full.md:197）写的正是「前置：L1」而非「前置：#1」；mergeBrainPayload 按 first-wins 把 L1 折叠成 SP_102_1，导致如果玩家走的是第二张平行 L1（SP_102_2 进内间），连方案 3 也会把 SP_102_3 锁死（policy3Eligible=false）！",
  };
}

/**
 * Convenience aggregator returning all offline R03 research artifacts in one deterministic object
 * (0 network calls, 0 file mutations, 0 live LLM invocations).
 */
export function runCompleteR03OfflineStudy(repoDir = REPO_ROOT): {
  dataAudit: R03DataAuditReport;
  armE: R03ArmEComparisonReport;
  traceability: R03TraceabilityReport;
  crossTurn: R03CrossTurnCompatibilityReport;
  phrasingContrast: OldHouseRelevancePhrasingContrast;
  parallelL1Prototype: ParallelL1PolicyPrototypeReport;
  summaryHash: string;
} {
  const dataAudit = runR03DataAudit(repoDir);
  const armE = buildR03ArmEComparison(repoDir);
  const traceability = runR03TraceabilityAndCounterfactuals(repoDir);
  const crossTurn = runR03CrossTurnCompatibility(repoDir);
  const phrasingContrast = runOldHouseRelevancePhrasingContrast(repoDir);
  const parallelL1Prototype = runParallelL1PolicyPrototype(repoDir);
  const rp = parallelL1Prototype.realPipelineStudy;
  const summaryHash = sha12(
    JSON.stringify({
      baselineHash: dataAudit.frozenManifestBaselineHash,
      armEHashes: armE.requests.map((r) => [r.cellId, r.requestHash]),
      dockCf: traceability.dock.counterfactualMatrix.map((c) => [
        c.variantId,
        c.sp102_3_prerequisiteMet,
        c.sp102_3_selectedAtTurn0,
      ]),
      hotelOpt2Hash:
        traceability.hotel.labDirectorPaperContrast.options.find(
          (o) => o.optionId === "OPT2_V3_LAB_DIRECTOR_OBSERVABLE_ONLY"
        )?.guidanceHash || "",
      crossTurnHashes: crossTurn.chains.map((c) => [
        c.chainId,
        c.originalB.turn2Compiled.d0Hash,
        c.armE.turn2Compiled.d0Hash,
      ]),
      phrasingScores: phrasingContrast.rows.map((r) => [
        r.phrasingId,
        r.armB.score,
        r.armE.score,
      ]),
      parallelL1Matrix: parallelL1Prototype.scenarios.map((s) => [
        s.scenarioId,
        s.policyOutcomes.POLICY_1_CURRENT_PROD.eligible,
        s.policyOutcomes.POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT.eligible,
        s.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible,
      ]),
      realPipelineMatrix: rp.cases.map((c) => [
        c.caseId,
        c.mergedResolvedRequiresSparkIds,
        c.policyOutcomes.POLICY_1_CURRENT_PROD.eligible,
        c.policyOutcomes.POLICY_2_EXPLICIT_OVERRIDES_IMPLICIT.eligible,
        c.policyOutcomes.POLICY_3_VERIFIED_EXPLICIT_BYPASS.eligible,
      ]),
      dualKey3Turn: {
        shorthandT3Empty: rp.dualKeyThreeTurnCounterexample.shorthandL1.turn3NoReplanCounterfactual.emptyPick.d0ContainsVaultOpen,
        shorthandT3Explicit: rp.dualKeyThreeTurnCounterexample.shorthandL1.turn3NoReplanCounterfactual.explicitPickL2.d0ContainsVaultOpen,
        explicitT3Empty: rp.dualKeyThreeTurnCounterexample.explicitHash12.turn3NoReplanCounterfactual.emptyPick.d0ContainsVaultOpen,
        explicitT3Explicit: rp.dualKeyThreeTurnCounterexample.explicitHash12.turn3NoReplanCounterfactual.explicitPickL2.d0ContainsVaultOpen,
      },
      bypassCarrier: {
        staticPrereqMet: rp.bypassCarrierMacroStudy.staticPrereqMet,
        wakeShouldWake: rp.bypassCarrierMacroStudy.naturalBrainWakeupDefaultCd5.shouldWake,
      },
    })
  );
  return {
    dataAudit,
    armE,
    traceability,
    crossTurn,
    phrasingContrast,
    parallelL1Prototype,
    summaryHash,
  };
}

export function formatR03ScoreSummaryTable(audit: R03DataAuditReport): string {
  const header = "| 组别 | 样本数 | 平均名次 | 总分均分 | 自然与活人感 | 主权 | 承接与呼吸感 | 在场与知情 | 第一名 | 垫底 |";
  const sep = "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|";
  const rows = (["A", "B", "C", "D"] as Batch0ArmId[]).map((arm) => {
    const a = audit.overallByArm[arm];
    return `| ${arm} | ${a.count} | ${round2(a.avgRank)} | ${round2(a.avgTotal)} | ${round2(a.avgNatural)} | ${round2(a.avgAgency)} | ${round2(a.avgPickup)} | ${round2(a.avgPresence)} | ${a.firstPlaceCount} | ${a.lastPlaceCount} |`;
  });
  return [header, sep, ...rows].join("\n");
}
