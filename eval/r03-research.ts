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
import { buildSyncPrompt } from "../nde-v5/prompts.ts";
import {
  applySyncResult,
  clonePlain,
  incrementShownSparks,
} from "../nde-v5/state.ts";
import type {
  HarvestedContext,
  NdeV5State,
  SparkItem,
  SyncCheckResult,
} from "../nde-v5/types.ts";
import {
  BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT,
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

export function runR03DataAudit(repoDir = REPO_ROOT): R03DataAuditReport {
  const rows = loadR03ScoreRows(repoDir);
  const manifest = loadFrozenBatch0BaselineManifest(repoDir);
  if (!manifest) {
    throw new Error("eval/batch0-frozen-baseline.json could not be loaded");
  }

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
    });
    const compiledFromFresh = fresh
      ? compileAdvisoryCompass(clonePlain(fresh.mergedState), {
          hasExplicitDirectorNote: false,
          d0PressureMode: fresh.effectiveOptions.d0PressureMode,
          d0RespectClimaxBlank: fresh.effectiveOptions.d0RespectClimaxBlank,
          d0MaxPlotSparks: fresh.effectiveOptions.d0MaxPlotSparks,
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
  const manifest = loadFrozenBatch0BaselineManifest(repoDir);
  if (!manifest) {
    throw new Error("eval/batch0-frozen-baseline.json could not be loaded");
  }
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
  variantId: "CF1_BOTH_KEPT" | "CF2_NO_EXPLICIT_REQ" | "CF3_NO_IMPLICIT_LAYER" | "CF4_BOTH_REMOVED" | "CF5_AFTER_SP102_1_CONSUMED";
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
  afterL1ExpiredBugCheck: {
    l1StillPresentAfterEnforceSlotCaps: boolean;
    spCryptL2EligibleFalseUnlock: boolean;
    unreviewedUnlockedSparkIds: string[];
    explanation: string;
  };
}

export interface HotelLabDirectorPaperOption {
  optionId: "OPT1_KEEP_XU_LAN" | "OPT2_LAB_DIRECTOR_PUBLIC_ONLY" | "OPT3_HEADER_C_FALLBACK";
  title: string;
  isHumanUpperBound: boolean;
  routingSignalTiming: string;
  guidanceText: string;
  guidanceChars: number;
  guidanceHash: string;
  spoilerClean: boolean;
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
  const manifest = loadFrozenBatch0BaselineManifest(repoDir);
  if (!manifest) {
    throw new Error("eval/batch0-frozen-baseline.json could not be loaded");
  }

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
      "附加对照：SP_102_1 已消费，但平行 L1 支线 SP_102_2（进内间）仍为 available",
      (st) => {
        const sp1 = st.macro.sparks.find((s) => s.id === "SP_102_1")!;
        sp1.status = "consumed";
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

  // Branch B: L1 marked expired (player walked back to check gear without taking seal!) -> enforceSlotCaps deletes L1 -> FALSE UNLOCK!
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
  const cryptL1StillThere = cryptAfterExpire.macro.sparks.some((s) => s.id === "SP_CRYPT_L1");
  const cryptL2AfterExpire = cryptAfterExpire.macro.sparks.find((s) => s.id === "SP_CRYPT_L2")!;
  const cryptL2EligibleAfterExpire = isSparkPrerequisiteMet(
    cryptL2AfterExpire,
    cryptAfterExpire.macro.sparks
  );

  // Independent Hotel Lab-Director Paper Contrast (3 options, strictly separate from Arm E)
  const labDirectorPublicState = clonePlain(hotelCase.mergedState);
  const sp96_1_clone = labDirectorPublicState.macro.sparks.find((s) => s.id === "SP_96_1")!;
  sp96_1_clone.trigger_hint = "周叙主动致电或联络小研发室负责人时（研究侧人工指定对象上限对照）";
  sp96_1_clone.onstage_spark =
    "提前招标的风声已传进小研发室，负责人此刻语气紧绷焦躁，担心大厂借机压价、隐约想尽快把条件定死，但仍守委托规矩未私自联络大厂；若本轮拨通电话，仅据此呈现对方在通话中可被周叙听见的公开反应与顾虑，未证实传闻不得写成既成事实。";
  sp96_1_clone.characterStance =
    "小研发室负责人慌乱但守规矩，急于求稳却不敢擅自越界；同在套房的许岚仅能察觉周叙这一侧的通话动静并保持专业避嫌分寸，不得凭空获知电话另一端未公开内容。";
  const opt2Compiled = compileAdvisoryCompass(labDirectorPublicState, {
    hasExplicitDirectorNote: false,
    d0PressureMode: hotelCase.effectiveOptions.d0PressureMode,
    d0RespectClimaxBlank: hotelCase.effectiveOptions.d0RespectClimaxBlank,
    d0MaxPlotSparks: hotelCase.effectiveOptions.d0MaxPlotSparks,
  });
  const opt2Spoiler = detectEvalOnstageSpoilerRisk(
    `${sp96_1_clone.onstage_spark}\n${sp96_1_clone.characterStance}`
  );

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
      pros: [
        "0 额外路由调用与 0 误切换风险",
        "套房内许岚的公开姿态与文件状态仍可作为背景保留",
      ],
      cons: [
        "玩家已明确拨通小研发室负责人电话并示意许岚继续整理表，台前切口仍聚焦许岚与折损批注，易诱导正文强行给许岚加戏（如 R03 中 B #1 过度写许岚退步与外露批注）",
        "缺失小研发室负责人当前焦躁处境（提前招标风声已传进实验室），正文只能凭空发挥电话另一端",
      ],
      premiseShiftMatrix: {
        afterReassure: "套房内补充记录仍待核对，但下轮 Sync 需处理旧 SMS 卡 SP_96_4 媒介失效与负责人情绪降温。",
        afterProvoke: "许岚侧线索未受直接冲击，但电话端冲突已成新主轴，继续推 SP_96_1 会与当前冲突脱节。",
        afterHangupOrNoAnswer: "电话未接通时，回到许岚与补充记录反而自然，SP_96_1 依然有效。",
      },
    },
    {
      optionId: "OPT2_LAB_DIRECTOR_PUBLIC_ONLY",
      title: "方案二：仅提供小研发室负责人可公开感知的处境（研究侧人工选定对象上限对照）",
      isHumanUpperBound: true,
      routingSignalTiming:
        "⚠️ 仅在生成前读取 latestUserInput 并由研究者人工判定“目标对象=小研发室负责人”后才可用；当前生产 Turn-0 链路不具备该自动路由能力",
      guidanceText: opt2Compiled.d0Text,
      guidanceChars: opt2Compiled.d0Text.length,
      guidanceHash: sha12(opt2Compiled.d0Text),
      spoilerClean: !opt2Spoiler.hit,
      pros: [
        "精准补上正文原本未知的公开处境（提前招标风声已传进实验室、怕压价、仍守委托规矩），同时避免把未证实传闻或幕后底牌写成事实",
        "显式守住许岚的听觉/知情边界（仅察觉周叙一侧动静，不得偷听电话另一端）",
        "不预设短信载体，自然兼容玩家主动拨号",
      ],
      cons: [
        "属于人工选定对象的上限对照，不等于自动化路由可稳定实现；若自动选错对象，比什么都不给更糟",
        "若正文决定本轮“无人接听/先响铃未接通”，该处境在本轮可能用不上",
      ],
      premiseShiftMatrix: {
        afterReassure:
          "前提变化：负责人短期恐慌缓和，SP_96_4 原短信切口媒介彻底失效；下一轮焦点应转向复核补充数据或约取签字材料，不得再演“发来焦躁短讯”。",
        afterProvoke:
          "前提变化：信任出现裂痕，负责人进入防御态或试探别家可能性上升（仍不得直接写死“已私联违约”，须等正文落地核实）。",
        afterHangupOrNoAnswer:
          "前提变化：通话未建立有效沟通，负责人焦躁处境仍未落地也未缓解；既不可标已安抚，也不可把“对方可能正在接触大厂”标为已发生事实。",
      },
    },
    {
      optionId: "OPT3_HEADER_C_FALLBACK",
      title: "方案三：目标未确认时回退仅注入 Header C（不硬塞错位切口）",
      isHumanUpperBound: false,
      routingSignalTiming: "回合开始前若识别目标未确认/转向即可直接降级（零跨卡猜测风险）",
      guidanceText: hotelCase.guidance.armCText,
      guidanceChars: hotelCase.guidance.armCText.length,
      guidanceHash: hotelCase.guidance.armCHash,
      spoilerClean: true,
      pros: [
        "彻底消除把许岚核价卡硬塞进电话戏的干扰，不抢戏、不乱切焦点",
        "完全守住宏观气压、关系分寸与 A02 礼貌克制边界，零误路由与零剧透风险",
      ],
      cons: [
        "失去 SP_96_4 里“提前招标风声已传进实验室、怕大厂压价”的具象外界压力（R03 中 C #4 因缺少具体通话抓手而排在 B #1 之后）",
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
        "“沈宁将半筐尚未择净的干药往哥哥脚边一推”——玩家 B01-IN2 已经主动走到她对面坐下并抓起草药在挑了，推筐起手与玩家已执行动作冲突",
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
            "GENERATION_STARTED 收到 B02-IN2（周叙拿起手机拨通小研发室负责人电话、示意许岚继续整理表），透传 latestUserInput。",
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
            "SP_96_4 预设的是“扣在桌面的私人手机亮起屏幕，发来两条短讯”，而玩家已主动拨号；其有效内核（负责人听闻提前招标风声、焦躁怕压价、仍守委托规矩）被绑死在短信起手载体里。",
        },
      ],
      callStageBoundaries: {
        dialingVsConnecting:
          "玩家输入只完成了“拨号+彩铃响起+准备稳住对方”；是否接通、何时接通属于本轮正文演绎结果，绝不可在开场前当作“已谈妥/已稳住”。",
        directorPublicVsPrivate:
          "若电话接通，仅对方说出口的担忧与语气（听闻提前招标风声、怕大厂压价）属于周叙可感知内容；对方是否私下接触大厂仍是未证实风险，不得写死或提前透出幕后底牌。",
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
          observedBehavior: `isSparkPrerequisiteMet 先检查 requiresSparkIds (665-675: SP_102_1.status!=='consumed' -> false)，再检查隐式低层门控 (677-693: 同 focusTag 下存在 available L1 卡 SP_102_1 / SP_102_2 -> false)。因此当前可执行主卡仅 [${dkEligible.join(",")}]，SP_102_3 被彻底挡在候选池之外。`,
        },
        {
          stage: "3. Turn-0 默认单卡截断 + 输入盲区",
          sourceRef: "nde-v5/firewall.ts:212-243, 470-477",
          observedBehavior: `即便同时移除 SP_102_3 的显式与隐式前置，selectDefaultFirstTurnSparks 仍按 urgency/shownCount/数组序取 slice(0,1) -> 仍旧只注入 ${dkSelected[0]}，对 B07-IN2 玩家追问能耗账的输入零感知。`,
        },
        {
          stage: "4. 跨轮隐藏死锁：平行 L1 支线锁死 L2",
          sourceRef: "nde-v5/funnel.ts:677-693 & nde-v5/state.ts:1214-1223",
          observedBehavior:
            "关键发现：即便第 1 轮成功消费 SP_102_1（门外对峙完成），只要玩家没进屋（平行 L1 卡 SP_102_2 仍为 available），隐式同焦点 L1 门控依然把 SP_102_3 锁死为 false！",
        },
      ],
      askingVsObtainingDistinction:
        "玩家 B07-IN2 只是“站在门外开口索要冷库原始能耗记录”（提问/提条件），并未“拿到原始能耗记录”；SP_102_3 是老梁针对“周叙空手谈能耗账”的实务回应与看仓试探，并不以“已进门”或“已拿到表”为物理前提，将其挂在 L1 之后属于叙事排序前置而非物理因果前置。",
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
        afterL1ExpiredBugCheck: {
          l1StillPresentAfterEnforceSlotCaps: cryptL1StillThere,
          spCryptL2EligibleFalseUnlock: cryptL2EligibleAfterExpire,
          unreviewedUnlockedSparkIds: [...(cryptAfterExpire.micro.unreviewedUnlockedSparkIds || [])],
          explanation:
            "生产代码真实陷阱：nde-v5/state.ts:847-854 的 enforceSlotCaps 会直接丢弃非 trace 的 expired 卡；随后 nde-v5/funnel.ts:669-673 查找 requiresSparkIds 目标得到 undefined，导致跳过 status!=='consumed' 校验，同时隐式 L1 也不复存在——于是 SP_CRYPT_L1 仅因玩家暂离被标 expired 时，SP_CRYPT_L2（开启内殿水压门）竟被误判为 prerequisiteMet=true！",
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
  const manifest = loadFrozenBatch0BaselineManifest(repoDir);
  if (!manifest) {
    throw new Error("eval/batch0-frozen-baseline.json could not be loaded");
  }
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
  const ohSync1: SyncCheckResult = {
    fact_line: "兄妹俩在廊下共同检查磕漆旧药箱的木角与铜扣，正准备动手补漆修补，尚未修完。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: ["沉舟", "沈宁"],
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
    fact_involved: ["沉舟", "沈宁"],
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
        title: "链 3B · 码头 SP_102_1 消费后仍被平行 L1 支线 SP_102_2 锁死 SP_102_3",
        caseId: "R02_BRAIN_07",
        simulationDisclosure: "模拟输入（离线固定 SyncCheckResult 夹具，非真实 Sync 模型输出）",
        simulatedSyncLabel: "Turn1: SP_102_1 consumed, Sync 尝试选 SP_102_3, 但 SP_102_2(进内间 L1)仍为 available",
        simulatedSyncPayload: dkSyncConsumed,
        originalB: dkConsumedB.trace,
        armE: dkConsumedE.trace,
        bVsEDifferences: [
          "B 与 E 行为 100% 一致——证明该阻断与切口措辞无关，完全是生产前置状态机结构问题。",
        ],
        structuralFindings: [
          "即便 SP_102_1 已 consumed 且 Sync 显式尝试 d0_pick_ids=['SP_102_3']，因为同 focusTag='老梁动向' 下平行 L1 支线 SP_102_2 仍为 available，isSparkPrerequisiteMet(SP_102_3) 仍返回 false！",
          "Sync 的 SP_102_3 选卡被 applySyncResult 静默丢弃，随后自动兜底回退到 SP_102_2（强推玩家进内间），造成与玩家站门外意图的二次错位。",
        ],
      },
      {
        chainId: "CT-03C-DOCK-EXPIRED-L1-FALSE-UNLOCK",
        title: "链 3C · 码头两张 L1 标 expired 触发 SP_102_3 过期误解锁陷阱",
        caseId: "R02_BRAIN_07",
        simulationDisclosure: "模拟输入（离线固定 SyncCheckResult 夹具，非真实 Sync 模型输出）",
        simulatedSyncLabel: "Turn1: SP_102_1 与 SP_102_2 均标 expired（未 consumed）",
        simulatedSyncPayload: dkSyncExpired,
        originalB: dkExpiredB.trace,
        armE: dkExpiredE.trace,
        bVsEDifferences: [
          "B 与 E 行为 100% 一致——二者均复现 enforceSlotCaps 删除 expired L1 导致 SP_102_3 误解锁。",
        ],
        structuralFindings: [
          "当 SP_102_1 与 SP_102_2 被标 expired 时，enforceSlotCaps 直接删除二者，使 SP_102_3 的 isSparkPrerequisiteMet 瞬间变为 true 并进入 unreviewedUnlockedSparkIds（本轮留空，下一轮 Sync 即可视其完全解锁）。",
          "该行为与沉没地库 SP_CRYPT_L1 -> SP_CRYPT_L2 同源：对软排序卡（码头）或许误打误撞，但对硬因果卡（沉没地库未取青铜符印就开门）是明确的因果穿透缺陷。",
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

/**
 * Convenience aggregator returning all 4 offline R03 research artifacts in one deterministic object
 * (0 network calls, 0 file mutations, 0 live LLM invocations).
 */
export function runCompleteR03OfflineStudy(repoDir = REPO_ROOT): {
  dataAudit: R03DataAuditReport;
  armE: R03ArmEComparisonReport;
  traceability: R03TraceabilityReport;
  crossTurn: R03CrossTurnCompatibilityReport;
  summaryHash: string;
} {
  const dataAudit = runR03DataAudit(repoDir);
  const armE = buildR03ArmEComparison(repoDir);
  const traceability = runR03TraceabilityAndCounterfactuals(repoDir);
  const crossTurn = runR03CrossTurnCompatibility(repoDir);
  const summaryHash = sha12(
    JSON.stringify({
      baselineHash: dataAudit.frozenManifestBaselineHash,
      armEHashes: armE.requests.map((r) => [r.cellId, r.requestHash]),
      dockCf: traceability.dock.counterfactualMatrix.map((c) => [
        c.variantId,
        c.sp102_3_prerequisiteMet,
        c.sp102_3_selectedAtTurn0,
      ]),
      crossTurnHashes: crossTurn.chains.map((c) => [
        c.chainId,
        c.originalB.turn2Compiled.d0Hash,
        c.armE.turn2Compiled.d0Hash,
      ]),
    })
  );
  return { dataAudit, armE, traceability, crossTurn, summaryHash };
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
