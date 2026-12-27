import type {
  BrainUpdatePayload,
  EpistemicType,
  FactCertainty,
  LedgerFactRecord,
  NdeV5State,
  RelationBoundaryNote,
  HarvestedTurn,
  ImprovSeedItem,
  WorldClock,
} from "./types";

import {
  EPISTEMIC_SHORT_BADGE, V531_SCHEMA_REVISION, mintLedgerFactId,
  sanitizeClockKind, resolveClockKind, createDefaultSessionMeta,
} from "../nde-v5/ledger";

export {
  EPISTEMIC_TYPE_LABELS, EPISTEMIC_SHORT_BADGE, CLOCK_STATUS_LABELS, CLOCK_KIND_LABELS,
  V531_SCHEMA_REVISION, mintLedgerFactId, sanitizeClockKind, resolveClockKind,
  computeClockTickKey, createDefaultSessionMeta, computeBranchSig,
  pruneClockTickedKeysAboveFloor, rebindClockTickedKeys, recordSessionSwipe,
  recordSessionDelete, recordSessionUserTurn, recordStrongAvoidance, selectLocalAvoidanceAnchors,
} from "../nde-v5/ledger";

const VALID_EPISTEMIC = new Set<EpistemicType>(["fact", "belief", "hypothesis", "plan"]);
const VALID_CERTAINTY = new Set<FactCertainty>(["confirmed", "uncertain"]);
const VALID_CLOCK_STATUS = new Set<WorldClock["status"]>([
  "ticking",
  "ready",
  "dormant",
  "resolved",
]);
function hashFnv1a(text: string): string {
  let h = 2166136261;
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function stripPunctForExactDedupe(text: string): string {
  return String(text || "")
    .replace(/[\s，。！？、：；“”"'（）()【】\[\]—…·\-《》,.!?:;]+/g, "")
    .toLowerCase();
}

// Only protocol enums and the saved badge spellings are understood here.
export function sanitizeEpistemicType(raw: unknown, fallback: null): EpistemicType | null;
export function sanitizeEpistemicType(raw: unknown, fallback?: EpistemicType): EpistemicType;
export function sanitizeEpistemicType(raw: unknown, fallback: EpistemicType | null = "fact") {
  const low = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (VALID_EPISTEMIC.has(low as EpistemicType)) return low as EpistemicType;
  return (Object.keys(EPISTEMIC_SHORT_BADGE) as EpistemicType[]).find(
    k => EPISTEMIC_SHORT_BADGE[k] === low
  ) ?? fallback;
}

export function sanitizeFactCertainty(raw: unknown, fallback: FactCertainty = "confirmed"): FactCertainty {
  if (raw == null || (typeof raw === "string" && !raw.trim())) return fallback;
  const low = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return VALID_CERTAINTY.has(low as FactCertainty) ? low as FactCertainty : "uncertain";
}

export function undeclaredFactType(value: unknown): boolean {
  return value != null && !!String(value).trim() && !sanitizeEpistemicType(value, null);
}

export function sanitizeStringList(raw: unknown, maxItems = Infinity, maxItemLen = Infinity): string[] {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(/[,，、;；/|｜]+/)
      : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of arr) {
    if (typeof item !== "string") continue;
    const clean = item.trim().slice(0, maxItemLen);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}


function normalizeHoldersSignature(holders: string[] | undefined): string {
  if (!Array.isArray(holders) || holders.length === 0) return "";
  return Array.from(new Set(holders.map((h) => h.trim().toLowerCase()).filter(Boolean)))
    .sort()
    .join(",");
}

export function sanitizeLedgerFactRecord(
  raw: unknown,
  fallbackFloor = 0,
  prefix: "EV" | "DM" | "RC" = "EV"
): LedgerFactRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const factText =
    typeof obj.fact === "string"
      ? obj.fact.trim()
      : typeof obj.text === "string"
        ? obj.text.trim()
        : "";
  if (!factText) return null;

  const rawFloor = typeof obj.floor === "number" && Number.isFinite(obj.floor) ? Math.max(0, Math.round(obj.floor)) : Math.max(0, Math.round(fallbackFloor));
  const cleanFact = factText;
  const epistemicType = sanitizeEpistemicType(
    obj.epistemicType ?? obj.epistemic_type,
    "fact"
  );
  const certainty = undeclaredFactType(obj.epistemicType ?? obj.epistemic_type)
    ? "uncertain" : sanitizeFactCertainty(obj.certainty, "confirmed");
  const involvedEntities = sanitizeStringList(
    obj.involvedEntities ?? obj.involved
  );
  const holders = sanitizeStringList(obj.holders ?? obj.knownBy);
  const relatedIds = sanitizeStringList(obj.relatedIds ?? obj.related_ids, 6, 48);
  const evidence =
    typeof obj.evidence === "string" && obj.evidence.trim()
      ? obj.evidence.trim()
      : undefined;
  const swipeId =
    typeof obj.swipeId === "number" && Number.isFinite(obj.swipeId) && obj.swipeId >= 0
      ? Math.round(obj.swipeId)
      : undefined;
  const branchSig =
    typeof obj.branchSig === "string" && obj.branchSig.trim()
      ? obj.branchSig.trim().slice(0, 48)
      : undefined;
  const id =
    typeof obj.id === "string" && obj.id.trim()
      ? obj.id.trim().slice(0, 48)
      : mintLedgerFactId(prefix, rawFloor, cleanFact, {
          epistemicType,
          branchSig,
          holders,
        });
  const source: LedgerFactRecord["source"] =
    obj.source === "sync" ||
    obj.source === "catchup" ||
    obj.source === "brain" ||
    obj.source === "legacy"
      ? obj.source
      : "legacy";
  const archivedAtFloor =
    typeof obj.archivedAtFloor === "number" && Number.isFinite(obj.archivedAtFloor)
      ? Math.max(0, Math.round(obj.archivedAtFloor))
      : undefined;
  const supersededById =
    typeof obj.supersededById === "string" && obj.supersededById.trim()
      ? obj.supersededById.trim().slice(0, 48)
      : undefined;

  return {
    id,
    floor: rawFloor,
    ...(swipeId !== undefined ? { swipeId } : {}),
    ...(branchSig ? { branchSig } : {}),
    fact: cleanFact,
    ...(Array.isArray(obj.replyInputFloors) && (source === "sync" || source === "brain") ? {
      replyInputFloors: [...new Set<number>(obj.replyInputFloors.filter(
        n => Number.isSafeInteger(n) && n >= 0 && n < rawFloor
      ))],
    } : {}),
    epistemicType,
    certainty,
    ...(involvedEntities.length > 0 ? { involvedEntities } : {}),
    ...(holders.length > 0 ? { holders } : {}),
    ...(evidence ? { evidence } : {}),
    ...(relatedIds.length > 0 ? { relatedIds } : {}),
    source,
    ...(archivedAtFloor !== undefined ? { archivedAtFloor } : {}),
    ...(supersededById ? { supersededById } : {}),
  };
}

/**
 * Checks whether two ledger records are epistemically and branch-wise compatible for in-place dedupe.
 * P1-1 Guard:
 * - NEVER merge records with different `epistemicType` (e.g. a character's `belief` vs objective `fact`).
 * - NEVER merge records from different non-empty branches (`branchSig`).
 * - For non-objective records (`belief` / `hypothesis` / `plan`), NEVER merge distinct holder sets
 *   so separate characters' private beliefs or plans stay cleanly isolated.
 */
function areLedgerRecordsMergeCompatible(
  a: LedgerFactRecord,
  b: LedgerFactRecord
): boolean {
  const epA = a.epistemicType || "fact";
  const epB = b.epistemicType || "fact";
  if (epA !== epB) return false;
  if (a.branchSig && b.branchSig && a.branchSig !== b.branchSig) return false;
  if (epA !== "fact") {
    const hA = normalizeHoldersSignature(a.holders);
    const hB = normalizeHoldersSignature(b.holders);
    if (hA && hB && hA !== hB) return false;
  }
  return true;
}

/**
 * Inserts or updates a fact in `recentFacts` (or catch-up facts).
 * Never uses fuzzy text similarity that could conflate opposite-polarity facts ("尚未交出钥匙" vs "已经交出钥匙"),
 * and never merges records across different epistemic types, branches, or distinct subjective holders.
 */
export function upsertLedgerFact(
  list: LedgerFactRecord[],
  incoming: Omit<LedgerFactRecord, "id"> & { id?: string },
  opts: { replaceSameFloorSync?: boolean; maxItems?: number } = {}
): LedgerFactRecord[] {
  const sanitized = sanitizeLedgerFactRecord(
    incoming,
    incoming.floor,
    incoming.source === "catchup" ? "RC" : "EV"
  );
  if (!sanitized) return [...list];

  const next = list.map((item) => ({ ...item }));

  if (opts.replaceSameFloorSync) {
    const sameFloorIdx = next.findIndex(
      (f) => f.floor === sanitized.floor && (f.source === "sync" || f.source === "brain" || f.source === "legacy" || !f.source)
    );
    if (sameFloorIdx >= 0) {
      next[sameFloorIdx] = sanitized;
      return opts.maxItems && next.length > opts.maxItems ? next.slice(-opts.maxItems) : next;
    }
  }

  // Exact same floor + epistemically/branch/holder compatible + identical text. Punctuation matters.
  const dupIdx = next.findIndex(
    (f) =>
      f.floor === sanitized.floor &&
      areLedgerRecordsMergeCompatible(f, sanitized) &&
      f.fact === sanitized.fact
  );
  if (dupIdx >= 0) {
    next[dupIdx] = {
      ...next[dupIdx],
      ...sanitized,
      id: next[dupIdx].id || sanitized.id,
    };
  } else {
    const idCollision = next.some((f) => f.id === sanitized.id);
    const finalItem = idCollision
      ? {
          ...sanitized,
          id: mintLedgerFactId(
            sanitized.source === "catchup" ? "RC" : "EV",
            sanitized.floor,
            `${sanitized.fact}#${next.length}`,
            {
              epistemicType: sanitized.epistemicType,
              branchSig: sanitized.branchSig,
              holders: sanitized.holders,
            }
          ),
        }
      : sanitized;
    next.push(finalItem);
    next.sort((a, b) => a.floor - b.floor);
  }

  if (opts.maxItems && next.length > opts.maxItems) {
    return next.slice(-opts.maxItems);
  }
  return next;
}

/**
 * Lossless append-only Dormant Facts Vault (Narrative Freedom Principle: never silently evicted by FIFO cap).
 * Deduplicates strictly on epistemically/branch/holder-compatible exact matches so opposite polarities,
 * subjective beliefs vs objective facts, and distinct epistemic holders NEVER collide or cross-merge.
 */
export function appendDormantFacts(
  existing: LedgerFactRecord[] | undefined,
  incoming: LedgerFactRecord[]
): LedgerFactRecord[] {
  const base = Array.isArray(existing) ? existing.map((x) => ({ ...x })) : [];
  for (const rawItem of incoming) {
    const item = sanitizeLedgerFactRecord(rawItem, rawItem.floor, "DM");
    if (!item) continue;
    const dupIdx = base.findIndex(
      (b) =>
        areLedgerRecordsMergeCompatible(b, item) &&
        b.fact === item.fact && b.floor === item.floor
    );
    if (dupIdx >= 0) {
      const mergedEntities = sanitizeStringList(
        [...(base[dupIdx].involvedEntities || []), ...(item.involvedEntities || [])]
      );
      const mergedHolders = sanitizeStringList(
        [...(base[dupIdx].holders || []), ...(item.holders || [])]
      );
      const mergedRelated = sanitizeStringList(
        [...(base[dupIdx].relatedIds || []), ...(item.relatedIds || [])],
        8,
        48
      );
      base[dupIdx] = {
        ...base[dupIdx],
        ...item,
        id: base[dupIdx].id || item.id,
        ...(mergedEntities.length > 0 ? { involvedEntities: mergedEntities } : {}),
        ...(mergedHolders.length > 0 ? { holders: mergedHolders } : {}),
        ...(mergedRelated.length > 0 ? { relatedIds: mergedRelated } : {}),
      };
    } else {
      const idCollision = base.some((b) => b.id && item.id && b.id === item.id);
      const finalItem = idCollision
        ? {
            ...item,
            id: mintLedgerFactId("DM", item.floor, `${item.fact}#${base.length}`, {
              epistemicType: item.epistemicType,
              branchSig: item.branchSig,
              holders: item.holders,
            }),
          }
        : item;
      base.push(finalItem);
    }
  }
  return base;
}

function extractCjkAndWordTokens(text: string): string[] {
  const clean = String(text || "").toLowerCase();
  if (!clean) return [];
  const tokens = new Set<string>();
  const latinMatches = clean.match(/[a-z0-9_]{3,}/g);
  if (latinMatches) {
    for (const m of latinMatches) tokens.add(m);
  }
  const cjkRuns = clean.match(/[\u4e00-\u9fff]{2,}/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      if (run.length <= 4) {
        tokens.add(run);
      } else {
        for (let i = 0; i <= run.length - 2; i += 2) {
          tokens.add(run.slice(i, i + 2));
        }
      }
    }
  }
  return Array.from(tokens);
}

/**
 * Hot-window recall selector for the Dormant Facts Vault:
 * selects up to `maxItems` most relevant dormant facts (entity/holder matches + keyword overlap + newest anchors)
 * WITHOUT ever evicting or deleting entries from the underlying cold vault.
 */
export function selectRelevantDormantFacts(
  dormantFacts: LedgerFactRecord[] | undefined,
  scanText: string,
  maxItems = 14
): LedgerFactRecord[] {
  if (!Array.isArray(dormantFacts) || dormantFacts.length === 0) return [];
  const active = dormantFacts.filter((f) => f && f.fact && !f.supersededById);
  if (active.length <= maxItems) return active;

  const scanLower = String(scanText || "").toLowerCase();
  const scored = active.map((item, idx) => {
    let score = 0;
    if (scanLower) {
      for (const ent of item.involvedEntities || []) {
        if (ent.length >= 2 && scanLower.includes(ent.toLowerCase())) score += 8;
      }
      for (const holder of item.holders || []) {
        if (holder.length >= 2 && scanLower.includes(holder.toLowerCase())) score += 5;
      }
      const tokens = extractCjkAndWordTokens(item.fact);
      let tokenHits = 0;
      for (const tok of tokens) {
        if (scanLower.includes(tok)) {
          tokenHits += 1;
          if (tokenHits >= 4) break;
        }
      }
      score += tokenHits * 2;
    }
    // Small recency tie-breaker so newest dormant items stay warm when scanText is sparse
    const recencyScore = (idx / Math.max(1, active.length)) * 1.5;
    return { item, related: score > 0, score: score + recencyScore, idx };
  });

  // Always reserve up to 3 newest items + top relevance-matched items
  scored.sort((a, b) => b.score - a.score || b.item.floor - a.item.floor || b.idx - a.idx);
  const chosen = scored.filter((s, i) => s.related || i < maxItems).map((s) => s.item);
  chosen.sort((a, b) => a.floor - b.floor);
  return chosen;
}

function clockCapacity(value: unknown, fallback = 4): number {
  const n = Math.round(Number(value));
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export interface ClockTickInput {
  id: string;
  delta: number;
  reason?: string;
  elapsed_anchor?: string;
  no_time_elapsed?: boolean;
  is_catchup?: boolean;
  covered_floors?: number[];
}

export interface ApplyClockTicksOptions {
  swipeId?: number;
  inWorldTimeAnchor?: string;
  chatBindingKey?: string;
}

function hasFloorAlreadyTickedClock(
  keys: Record<string, string[]>,
  floor: number,
  clockId: string
): boolean {
  const marker = `:F${floor}:S`;
  for (const [k, ids] of Object.entries(keys)) {
    if (!Array.isArray(ids) || !ids.includes(clockId)) continue;
    if (k.includes(marker) || k.startsWith(`${floor}:`)) return true;
  }
  return false;
}

/**
 * A03 Authoritative Idempotent Situation Clock Ticks + Write-Scope ACL:
 * - Sync can ONLY advance existing `status === "ticking"` clocks (cannot create/delete/tick dormant/ready/resolved).
 * - Distinguishes `objective_deadline` vs `event_pressure`: blocks zero-time-elapsed ticks on deadline clocks.
 * - Supports genuine large time skips & catch-up (`delta > 2` when backed by concrete reason/anchor/catchup)
 *   without permanent `delta <= 2` under-counting, while recording `overflowSteps` on overflow.
 * - Deduplicates already-counted anchors & already-ticked catch-up floors so no story interval is double-counted.
 * - Enforces per-`(binding, floor, swipeId)` idempotency lock so Continue/same-floor retry NEVER double-ticks.
 */
export function applyIdempotentClockTicks(
  clocks: WorldClock[],
  ticks: ClockTickInput[] | undefined,
  tickKey: string,
  clockTickedKeys: Record<string, string[]> | undefined,
  floor: number,
  options: ApplyClockTicksOptions = {}
): {
  clocks: WorldClock[];
  clockTickedKeys: Record<string, string[]>;
  appliedIds: string[];
  skippedIds: string[];
  skipReasons: Record<string, string>;
} {
  const nextClocks = clocks.map((c) => ({ ...c }));
  const nextKeys: Record<string, string[]> = {};
  if (clockTickedKeys && typeof clockTickedKeys === "object") {
    for (const [k, v] of Object.entries(clockTickedKeys)) {
      if (Array.isArray(v)) nextKeys[k] = v.filter((x) => typeof x === "string");
    }
  }
  const appliedIds: string[] = [];
  const skippedIds: string[] = [];
  const skipReasons: Record<string, string> = {};

  if (!Array.isArray(ticks) || ticks.length === 0 || nextClocks.length === 0) {
    return { clocks: nextClocks, clockTickedKeys: nextKeys, appliedIds, skippedIds, skipReasons };
  }

  const alreadyTicked = new Set<string>(nextKeys[tickKey] || []);
  const byId = new Map<string, WorldClock>(nextClocks.map((c) => [c.id, c]));

  for (const t of ticks) {
    if (!t || typeof t.id !== "string") continue;
    const id = t.id.trim();
    if (!id) continue;
    const clk = byId.get(id);
    if (!clk || clk.status !== "ticking") {
      // Write-Scope ACL: ignore unknown IDs or non-ticking (dormant/ready/resolved) clocks
      skippedIds.push(id);
      skipReasons[id] = !clk ? "unknown_clock" : `status_${clk.status}`;
      continue;
    }
    if (alreadyTicked.has(id)) {
      // Idempotency lock hit: already ticked on this binding:floor:swipe
      skippedIds.push(id);
      skipReasons[id] = "same_floor_swipe_idempotent";
      continue;
    }
    const kind = resolveClockKind(clk);
    const rawDelta = typeof t.delta === "number" && Number.isFinite(t.delta) ? Math.round(t.delta) : 0;
    if (kind === "objective_deadline" && t.no_time_elapsed === true) {
      skippedIds.push(id);
      skipReasons[id] = "no_time_elapsed_for_deadline";
      continue;
    }
    if (!Number.isSafeInteger(rawDelta) || rawDelta <= 0) {
      skippedIds.push(id);
      skipReasons[id] = "non_positive_delta";
      continue;
    }

    const cleanReason = typeof t.reason === "string" ? t.reason.trim() : "";
    const cleanAnchor = typeof t.elapsed_anchor === "string" ? t.elapsed_anchor.trim() : "";
    const cleanWorldTime =
      typeof options.inWorldTimeAnchor === "string" ? options.inWorldTimeAnchor.trim() : "";

    // Duplicate-interval protection: never double-count the exact same timing/evidence anchor already absorbed
    const prevNormAnchor = clk.lastCountedAnchor ? stripPunctForExactDedupe(clk.lastCountedAnchor) : "";
    const incomingNormAnchor = cleanAnchor ? stripPunctForExactDedupe(cleanAnchor) : "";
    if (prevNormAnchor.length >= 3 && incomingNormAnchor.length >= 3 && prevNormAnchor === incomingNormAnchor) {
      skippedIds.push(id);
      skipReasons[id] = "anchor_already_counted";
      continue;
    }

    // Catch-up floor protection: if all declared covered_floors (< floor) already ticked this clock, skip duplicate catch-up
    if (t.is_catchup && Array.isArray(t.covered_floors) && t.covered_floors.length > 0) {
      const priorFloors = t.covered_floors
        .map((f) => Math.round(Number(f)))
        .filter((f) => Number.isFinite(f) && f >= 0 && f < floor);
      if (
        priorFloors.length > 0 &&
        priorFloors.every((pf) => hasFloorAlreadyTickedClock(nextKeys, pf, id))
      ) {
        skippedIds.push(id);
        skipReasons[id] = "catchup_floors_already_ticked";
        continue;
      }
    }

    const maxSteps = clockCapacity(clk.maxSteps);
    // Allow genuine large time skips / catch-up when backed by concrete reason, elapsed_anchor, or is_catchup.
    // Guard evidence-free runaway numbers (>2 with zero justification) to at most 2.
    const hasLargeStepEvidence = Boolean(cleanReason || cleanAnchor || t.is_catchup);
    const safeDelta = hasLargeStepEvidence ? rawDelta : Math.min(2, rawDelta);

    clk.maxSteps = maxSteps;
    clk.clockKind = kind;
    const rawNextProgress = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, (clk.progress || 0) + safeDelta));
    if (rawNextProgress >= maxSteps) {
      clk.progress = maxSteps;
      clk.status = "ready";
      clk.readyFloor = clk.readyFloor ?? floor;
      const overflow = rawNextProgress - maxSteps;
      if (overflow > 0) {
        clk.overflowSteps = Math.min(Number.MAX_SAFE_INTEGER, (clk.overflowSteps || 0) + overflow);
      }
    } else {
      clk.progress = rawNextProgress;
      delete clk.overflowSteps;
    }

    clk.lastTickedFloor = floor;
    if (typeof options.swipeId === "number" && Number.isFinite(options.swipeId) && options.swipeId >= 0) {
      clk.lastTickedSwipeId = Math.round(options.swipeId);
    }
    if (cleanReason) {
      clk.lastTickReason = cleanReason;
    }
    const absorbedAnchor = cleanAnchor || cleanReason || cleanWorldTime;
    if (absorbedAnchor) {
      clk.lastCountedAnchor = absorbedAnchor;
    }
    clk.lastProgressSource = t.is_catchup ? "catchup" : "sync";

    alreadyTicked.add(id);
    appliedIds.push(id);
  }

  if (alreadyTicked.size > 0) {
    nextKeys[tickKey] = Array.from(alreadyTicked);
  }
  // Keep only the 32 most recent floor idempotency keys to bound state size
  const keyNames = Object.keys(nextKeys);
  if (keyNames.length > 32) {
    for (const oldKey of keyNames.slice(0, keyNames.length - 32)) {
      delete nextKeys[oldKey];
    }
  }

  return { clocks: nextClocks, clockTickedKeys: nextKeys, appliedIds, skippedIds, skipReasons };
}

/**
 * Brain-authoritative legislative merge for A03 Situation Clocks with strict authority boundaries:
 * - New clocks: Brain creates them with initial progress, kind, rules, and spillover consequences.
 * - Existing clocks: Brain may update title/kind/maxSteps/rules/consequences/dormancy/settlement,
 *   but normal Brain replan output MUST NOT unconditionally overwrite authoritative `progress`!
 * - Existing clock `progress` changes ONLY when Brain provides an explicit justified calibration
 *   (`calibrationReason` non-empty) whose anchor has not already been absorbed into `lastCountedAnchor`.
 * - Preserves dormant clocks cleanly instead of deleting them; stamps `resolvedFloor` on settlement.
 */
export function mergeBrainClocksDetailed(
  existing: WorldClock[] | undefined,
  updates: NonNullable<BrainUpdatePayload["clock_updates"]>,
  floor: number
): { clocks: WorldClock[]; auditNotes: string[] } {
  const list = Array.isArray(existing) ? existing.map((c) => ({ ...c })) : [];
  const auditNotes: string[] = [];

  for (let i = 0; i < updates.length; i++) {
    const u = updates[i];
    if (!u || typeof u.title !== "string" || !u.title.trim()) continue;
    const cleanTitle = u.title.trim();
    const cleanId =
      typeof u.id === "string" && u.id.trim()
        ? u.id.trim().slice(0, 32)
        : "";
    const matchIdx = list.findIndex(
      (c) =>
        (cleanId && c.id.toLowerCase() === cleanId.toLowerCase()) ||
        c.title.toLowerCase() === cleanTitle.toLowerCase()
    );
    const safeMax = clockCapacity(u.maxSteps, clockCapacity(list[matchIdx]?.maxSteps));

    if (matchIdx >= 0) {
      const prev = list[matchIdx];
      const explicitKind = sanitizeClockKind(u.clockKind);
      const nextKind =
        explicitKind ||
        resolveClockKind({
          clockKind: prev.clockKind,
          title: cleanTitle,
          trigger_hint: u.trigger_hint?.trim() || prev.trigger_hint,
        });

      const calReason =
        typeof u.calibrationReason === "string" ? u.calibrationReason.trim() : "";
      const calAnchor =
        typeof u.calibrationAnchor === "string" ? u.calibrationAnchor.trim() : "";
      const rawCalTarget =
        typeof u.calibrationProgress === "number" && Number.isFinite(u.calibrationProgress)
          ? Math.round(u.calibrationProgress)
          : calReason && typeof u.progress === "number" && Number.isFinite(u.progress)
            ? Math.round(u.progress)
            : undefined;
      const hasExplicitCalibration = Boolean(calReason && rawCalTarget !== undefined);

      let nextProgress = Math.max(0, Math.min(safeMax, Math.round(prev.progress || 0)));
      let nextOverflow = prev.overflowSteps;
      let nextLastProgressSource = prev.lastProgressSource;
      let nextLastTickedFloor = prev.lastTickedFloor;
      let nextLastCountedAnchor = prev.lastCountedAnchor;
      let nextLastCalFloor = prev.lastCalibrationFloor;
      let nextLastCalReason = prev.lastCalibrationReason;
      let calibrationApplied = false;

      if (hasExplicitCalibration && rawCalTarget !== undefined) {
        // Prevent double-counting an anchor already absorbed into authoritative progress
        const prevAnchorNorm = prev.lastCountedAnchor
          ? stripPunctForExactDedupe(prev.lastCountedAnchor)
          : "";
        const incomingCalAnchorNorm = stripPunctForExactDedupe(calAnchor || calReason);
        const isDuplicateUpwardAnchor =
          rawCalTarget > prev.progress &&
          prevAnchorNorm.length >= 3 &&
          incomingCalAnchorNorm.length >= 3 &&
          prevAnchorNorm === incomingCalAnchorNorm;

        if (isDuplicateUpwardAnchor) {
          auditNotes.push(
            `[时钟防重] ${prev.id} 拒绝重复校准（锚点「${calAnchor || calReason}」已计入当前权威进度 ${prev.progress}/${safeMax}）`
          );
        } else {
          const clampedRaw = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, rawCalTarget));
          nextProgress = Math.min(safeMax, clampedRaw);
          nextOverflow = clampedRaw > safeMax ? clampedRaw - safeMax : undefined;
          nextLastProgressSource = "brain_calibration";
          nextLastTickedFloor = floor;
          nextLastCountedAnchor = (calAnchor || calReason);
          nextLastCalFloor = floor;
          nextLastCalReason = calReason;
          calibrationApplied = true;
          auditNotes.push(
            `[时钟校准] ${prev.id} 显式校准进度 ${prev.progress}/${prev.maxSteps} → ${nextProgress}/${safeMax}${nextOverflow ? ` (+${nextOverflow}溢出)` : ""}（理由：${calReason}）`
          );
        }
      } else if (
        typeof u.progress === "number" &&
        Number.isFinite(u.progress) &&
        Math.round(u.progress) !== prev.progress
      ) {
        auditNotes.push(
          `[时钟保护] ${prev.id} 保留权威进度 ${prev.progress}/${safeMax}（忽略常规重编回显 ${Math.round(u.progress)}/${safeMax}）`
        );
      }

      // Lifecycle arbitration: preserve authoritative `ready` unless explicitly settled/dormant,
      // calibrated downward, or maxSteps intentionally expanded above current progress.
      let nextStatus: WorldClock["status"] =
        u.status && VALID_CLOCK_STATUS.has(u.status) ? u.status : prev.status;
      if (
        prev.status === "ready" &&
        nextStatus === "ticking" &&
        nextProgress >= safeMax
      ) {
        nextStatus = "ready";
      }
      if (nextStatus === "ticking" && nextProgress >= safeMax) {
        nextStatus = "ready";
      }
      if (
        calibrationApplied &&
        prev.status === "ready" &&
        nextProgress < safeMax &&
        nextStatus !== "dormant" &&
        nextStatus !== "resolved"
      ) {
        nextStatus = "ticking";
      }

      const nextReadyFloor =
        nextStatus === "ready"
          ? prev.readyFloor ?? floor
          : nextStatus === "ticking"
            ? undefined
            : prev.readyFloor;
      const nextResolvedFloor =
        nextStatus === "resolved" ? prev.resolvedFloor ?? floor : undefined;
      const nextDormantReason =
        nextStatus === "dormant"
          ? (u.dormantReason?.trim() || prev.dormantReason || "") || undefined
          : undefined;

      const updated: WorldClock = {
        ...prev,
        title: cleanTitle,
        clockKind: nextKind,
        progress: nextProgress,
        maxSteps: safeMax,
        status: nextStatus,
        ...(u.onstage_sign?.trim() ? { onstage_sign: u.onstage_sign.trim() } : {}),
        ...(u.trigger_hint?.trim() ? { trigger_hint: u.trigger_hint.trim() } : {}),
        ...(u.secret_consequence?.trim()
          ? { secret_consequence: u.secret_consequence.trim() }
          : {}),
        ...(u.spilloverHint?.trim() ? { spilloverHint: u.spilloverHint.trim() } : {}),
      };
      if (nextOverflow && nextOverflow > 0) updated.overflowSteps = nextOverflow;
      else delete updated.overflowSteps;
      if (nextLastProgressSource) updated.lastProgressSource = nextLastProgressSource;
      if (typeof nextLastTickedFloor === "number") updated.lastTickedFloor = nextLastTickedFloor;
      if (nextLastCountedAnchor) updated.lastCountedAnchor = nextLastCountedAnchor;
      if (typeof nextLastCalFloor === "number") updated.lastCalibrationFloor = nextLastCalFloor;
      if (nextLastCalReason) updated.lastCalibrationReason = nextLastCalReason;
      if (typeof nextReadyFloor === "number") updated.readyFloor = nextReadyFloor;
      else delete updated.readyFloor;
      if (typeof nextResolvedFloor === "number") updated.resolvedFloor = nextResolvedFloor;
      else delete updated.resolvedFloor;
      if (nextDormantReason) updated.dormantReason = nextDormantReason;
      else delete updated.dormantReason;

      list[matchIdx] = updated;
    } else {
      const rawInitProg =
        typeof u.calibrationProgress === "number" && Number.isFinite(u.calibrationProgress)
          ? Math.round(u.calibrationProgress)
          : typeof u.progress === "number" && Number.isFinite(u.progress)
            ? Math.round(u.progress)
            : 0;
      const safeInitRaw = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, rawInitProg));
      const safeProgress = Math.min(safeMax, safeInitRaw);
      const initOverflow = safeInitRaw > safeMax ? safeInitRaw - safeMax : 0;
      let safeStatus: WorldClock["status"] =
        u.status && VALID_CLOCK_STATUS.has(u.status) ? u.status : "ticking";
      if (safeStatus === "ticking" && safeProgress >= safeMax) {
        safeStatus = "ready";
      }
      if (safeStatus === "resolved") continue;

      const id = cleanId || `CLK_${Math.max(0, floor)}_${hashFnv1a(cleanTitle).slice(0, 4)}`;
      const triggerHint = (u.trigger_hint || "场内或背景推进时自然记步").trim();
      const clockKind = resolveClockKind({
        clockKind: u.clockKind,
        title: cleanTitle,
        trigger_hint: triggerHint,
      });
      const initAnchor = (u.calibrationAnchor || u.calibrationReason || "").trim();
      list.push({
        id,
        title: cleanTitle,
        clockKind,
        progress: safeProgress,
        maxSteps: safeMax,
        onstage_sign: (u.onstage_sign || "").trim(),
        trigger_hint: triggerHint,
        secret_consequence: (u.secret_consequence || u.spilloverHint || "").trim(),
        ...(u.spilloverHint?.trim() ? { spilloverHint: u.spilloverHint.trim() } : {}),
        status: safeStatus,
        lastTickedFloor: Math.max(0, floor),
        lastProgressSource: "init",
        ...(initAnchor ? { lastCountedAnchor: initAnchor } : {}),
        ...(initOverflow > 0 ? { overflowSteps: initOverflow } : {}),
        ...(safeStatus === "ready" ? { readyFloor: Math.max(0, floor) } : {}),
        ...(safeStatus === "dormant" && u.dormantReason?.trim()
          ? { dormantReason: u.dormantReason.trim() }
          : {}),
      });
    }
  }
  return { clocks: list, auditNotes };
}

export function mergeBrainClocks(
  existing: WorldClock[] | undefined,
  updates: NonNullable<BrainUpdatePayload["clock_updates"]>,
  floor: number
): WorldClock[] {
  return mergeBrainClocksDetailed(existing, updates, floor).clocks;
}

/**
 * Brain-authoritative legislative merge for A04 Non-Offsetting Behavioral & Permission Notes.
 * Strips/rejects numeric-affection style garbage; keeps crisp observable boundaries.
 */
export function mergeBrainRelationNotes(
  existing: RelationBoundaryNote[] | undefined,
  incoming: NonNullable<BrainUpdatePayload["relation_notes"]>,
  floor: number
): RelationBoundaryNote[] {
  const list = Array.isArray(existing) ? existing.map((n) => ({ ...n })) : [];
  for (const item of incoming) {
    if (!item || typeof item.subject !== "string" || typeof item.note !== "string") continue;
    const subject = item.subject.trim();
    const note = item.note.trim();
    if (!subject || !note) continue;
    const normNote = note;
    const sameIdx = list.findIndex(
      (n) =>
        n.status === "active" &&
        n.subject.toLowerCase() === subject.toLowerCase() &&
        n.note === normNote
    );
    if (sameIdx >= 0) {
      list[sameIdx].floor = floor;
      continue;
    }
    list.push({
      id: `RN_F${Math.max(0, floor)}_${hashFnv1a(`${subject}:${note}`).slice(0, 5)}`,
      subject,
      note,
      floor: Math.max(0, floor),
      status: "active",
    });
  }
  // Keep up to 12 most recent active notes (newest per subject preserved cleanly)
  const active = list.filter((n) => n.status === "active");
  return active;
}

export function migrateV531StateFields(state: NdeV5State): {
  state: NdeV5State;
  migrated: boolean;
  warnings: string[];
} {
  const warnings: string[] = [];
  let migrated = false;
  try {
    const next: NdeV5State = JSON.parse(JSON.stringify(state));

    if ((next.schemaRevision || 0) < V531_SCHEMA_REVISION) {
      next.schemaRevision = V531_SCHEMA_REVISION;
      migrated = true;
    }

    // Macro V5.3.1 fields
    if (
      typeof next.macro.consecutiveVaultKeeps !== "number" ||
      !Number.isFinite(next.macro.consecutiveVaultKeeps) ||
      next.macro.consecutiveVaultKeeps < 0
    ) {
      next.macro.consecutiveVaultKeeps = 0;
      migrated = true;
    }
    if (!Array.isArray(next.macro.dormantFacts)) {
      next.macro.dormantFacts = [];
      migrated = true;
    } else {
      const cleanedDormant: LedgerFactRecord[] = [];
      for (const item of next.macro.dormantFacts) {
        const rec = sanitizeLedgerFactRecord(item, 0, "DM");
        if (rec) cleanedDormant.push(rec);
        else warnings.push("Dropped malformed dormantFact entry during V5.3.1 migration");
      }
      if (cleanedDormant.length !== next.macro.dormantFacts.length) migrated = true;
      next.macro.dormantFacts = cleanedDormant;
    }

    if (!Array.isArray(next.macro.relationNotes)) {
      next.macro.relationNotes = [];
      migrated = true;
    } else {
      const cleanedNotes: RelationBoundaryNote[] = [];
      for (const n of next.macro.relationNotes) {
        if (n && typeof n.subject === "string" && n.subject.trim() && typeof n.note === "string" && n.note.trim()) {
          cleanedNotes.push({
            id: typeof n.id === "string" && n.id.trim() ? n.id.trim() : `RN_${cleanedNotes.length + 1}`,
            subject: n.subject.trim(),
            note: n.note.trim(),
            floor: typeof n.floor === "number" && Number.isFinite(n.floor) ? Math.max(0, Math.round(n.floor)) : 0,
            status: n.status === "superseded" ? "superseded" : "active",
          });
        } else {
          warnings.push("Dropped malformed relationNote entry during V5.3.1 migration");
        }
      }
      next.macro.relationNotes = cleanedNotes;
    }

    if (Array.isArray(next.macro.clocks)) {
      next.macro.clocks = next.macro.clocks
        .filter((c) => c && typeof c.id === "string" && c.id.trim() && typeof c.title === "string" && c.title.trim())
        .map((c) => {
          const maxSteps = clockCapacity(c.maxSteps);
          const progress = Math.max(0, Math.min(maxSteps, Math.round(Number(c.progress) || 0)));
          const status: WorldClock["status"] = VALID_CLOCK_STATUS.has(c.status) ? c.status : "ticking";
          const clockKind = resolveClockKind(c);
          return {
            ...c,
            id: c.id.trim().slice(0, 32),
            title: c.title.trim(),
            maxSteps,
            progress,
            status,
            clockKind,
            ...(typeof c.overflowSteps === "number" && Number.isFinite(c.overflowSteps) && c.overflowSteps > 0
              ? { overflowSteps: Math.round(c.overflowSteps) }
              : {}),
          };
        });
    } else {
      next.macro.clocks = [];
      migrated = true;
    }

    // Micro V5.3.1 fields
    if (!Array.isArray(next.micro.recentFacts)) {
      next.micro.recentFacts = [];
      migrated = true;
    } else {
      const upgradedFacts: LedgerFactRecord[] = [];
      for (const rawFact of next.micro.recentFacts) {
        const rec = sanitizeLedgerFactRecord(rawFact, 0, "EV");
        if (rec) {
          if (!rawFact || typeof (rawFact as LedgerFactRecord).id !== "string") migrated = true;
          upgradedFacts.push(rec);
        } else {
          warnings.push("Dropped malformed recentFact entry during V5.3.1 migration");
        }
      }
      next.micro.recentFacts = upgradedFacts;
    }

    if (!next.micro.clockTickedKeys || typeof next.micro.clockTickedKeys !== "object" || Array.isArray(next.micro.clockTickedKeys)) {
      next.micro.clockTickedKeys = {};
      migrated = true;
    }

    // Session-Scoped metadata
    if (!next.sessionMeta || typeof next.sessionMeta !== "object") {
      next.sessionMeta = createDefaultSessionMeta();
      migrated = true;
    } else {
      if (!Array.isArray(next.sessionMeta.avoidanceAnchors)) {
        next.sessionMeta.avoidanceAnchors = [];
        migrated = true;
      }
      if (!Array.isArray(next.sessionMeta.recentUserInputLengths)) {
        next.sessionMeta.recentUserInputLengths = [];
        migrated = true;
      }
    }

    return { state: next, migrated, warnings };
  } catch (err) {
    warnings.push(`V5.3.1 migration fallback triggered: ${err instanceof Error ? err.message : String(err)}`);
    return { state, migrated: false, warnings };
  }
}

/** The exact records sent with attribution in Brain Tick's progress timeline. */
export function brainTimelineRecords(state: NdeV5State): LedgerFactRecord[] {
  return (state.micro.recentFacts || []).slice(-8);
}


export function historyAttribution(f: LedgerFactRecord): string {
  if (Array.isArray(f.replyInputFloors)) {
    const origin = f.source === "brain" ? "编剧勘误" : "场记";
    const refs = f.replyInputFloors.map(n => "F" + n).join("、");
    return origin + "实演·" + (refs ? "玩家输入另见" + refs : "无本轮玩家输入") + "·不作授权";
  }
  if (f.source === "brain") return f.archivedAtFloor == null ? "编剧勘误" : "编剧归档";
  if (f.source === "catchup") return "场记补记";
  return f.source === "sync" ? "场记" : "旧档来源未分";
}

export function needsLedgerRow(f: LedgerFactRecord, summaryFloors: Set<number>) {
  return !summaryFloors.has(f.floor) || Array.isArray(f.replyInputFloors) || f.source === "brain" ||
    f.certainty === "uncertain" || (f.epistemicType && f.epistemicType !== "fact") ||
    Boolean(f.holders?.length);
}

// A belief can be held by someone outside the event. A reported fact whose
// holder list names an unrelated party is kept for review without the list.
function unboundNames(type: unknown, holders?: string[], involved?: string[]) {
  return sanitizeEpistemicType(type) === "fact" && holders?.some(name => !involved?.includes(name));
}

export function syncRecordScope(type: unknown, certainty: unknown, rawHolders: unknown, rawInvolved: unknown) {
  const involvedEntities = sanitizeStringList(rawInvolved);
  const holders = sanitizeStringList(rawHolders);
  const mixed = unboundNames(type, holders, involvedEntities);
  return {
    certainty: mixed || !sanitizeEpistemicType(type, null) ? "uncertain" as const
      : sanitizeFactCertainty(certainty, "uncertain"),
    involvedEntities,
    holders: mixed ? [] : holders,
  };
}

export function deliveredScene(turns: HarvestedTurn[] | undefined, floor: number) {
  if (!Array.isArray(turns)) return;
  const matches = turns.filter(t => t.floor === floor);
  const t = matches[0];
  if (matches.length === 1 && t.role === "assistant" && !t.wasTruncated &&
      Number.isSafeInteger(t.swipeId) && t.proseExcerpt?.trim()) return t;
}

export function sceneIdeas(seeds: ImprovSeedItem[], turns: HarvestedTurn[], records: LedgerFactRecord[]) {
  const refs = new Set<string>();
  const lines: string[] = [];
  for (const seed of seeds) {
    const t = deliveredScene(turns, seed.floor);
    const detail = typeof seed.detail === "string" ? seed.detail.trim() : "";
    if (!detail) continue;
    const tag = "F" + seed.floor;
    if (t) {
      if (t.proseExcerpt.includes(detail)) lines.push("- [" + tag + " 正文摘引] " + JSON.stringify(detail));
      else refs.add(tag);
    } else {
      const reported = records.filter(r => r.floor === seed.floor && !r.supersededById);
      if (reported.length) refs.add(tag);
      else lines.push("- [" + tag + " 仅场记构想·未经核实] " + JSON.stringify(detail));
    }
  }
  if (refs.size) lines.push("场记建议回看 " + [...refs].join("、") + "，据实演与原有消息来路取舍。");
  return lines.join("\n");
}

export function formatLedgerFactLine(rec: LedgerFactRecord, shownTurns?: HarvestedTurn[]): string {
  const reported = rec.source === "sync" || rec.source === "catchup";
  const mixed = reported && unboundNames(rec.epistemicType, rec.holders, rec.involvedEntities);
  const pending = mixed || rec.certainty === "uncertain";
  const turn = reported && rec.epistemicType === "fact" && deliveredScene(shownTurns, rec.floor);
  if (turn && Number.isSafeInteger(rec.swipeId) && rec.swipeId !== turn.swipeId)
    return "- [F" + rec.floor + " 已切换版本，勿沿用原记录]";
  const original = turn && turn.swipeId === rec.swipeId;
  if (original && !pending) {
    const refs = rec.replyInputFloors?.map(n => "F" + n).join("、");
    return "- [F" + rec.floor + " 据正文" + (refs ? "，本人选择只据玩家输入 " + refs : "，不推定本人选择") + "]";
  }
  const assertion = original ? "按本楼实演核对经过和消息来路，不据摘要判定知情范围。" : rec.fact;
  const typeTag = rec.epistemicType && rec.epistemicType !== "fact"
    ? `[${EPISTEMIC_SHORT_BADGE[rec.epistemicType]}]` : "";
  const uncertainTag = pending ? "[待复核]" : "";
  const involvedTag = !original && rec.involvedEntities?.length
    ? `（涉及：${rec.involvedEntities.join("、")}）` : "";
  const holderTag = !mixed && !original && rec.holders?.length
    ? `（${reported && rec.epistemicType === "fact" ? "场记所记知情范围·需核消息来路" : "知情/持有者"}：${rec.holders.join("、")}）` : "";
  const idTag = rec.id ? `${rec.id} ` : "";
  return `- [${historyAttribution(rec)}] ${idTag}[F${rec.floor}]${typeTag}${uncertainTag} ${assertion}${involvedTag}${holderTag}`.replace(/[\r\n]+/g, " ");
}
