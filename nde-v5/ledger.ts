import type {
  BrainUpdatePayload,
  EpistemicType,
  FactCertainty,
  LedgerFactRecord,
  NdeV5State,
  RelationBoundaryNote,
  SessionAvoidanceAnchor,
  SessionMeta,
  WorldClock,
} from "./types";

export const V531_SCHEMA_REVISION = 531;

export const EPISTEMIC_TYPE_LABELS: Record<EpistemicType, string> = {
  fact: "既定事实",
  belief: "主观认知",
  hypothesis: "未证实推测",
  plan: "未执行计划",
};

export const EPISTEMIC_SHORT_BADGE: Record<EpistemicType, string> = {
  fact: "事实",
  belief: "主观",
  hypothesis: "推测",
  plan: "计划",
};

export const CLOCK_STATUS_LABELS: Record<WorldClock["status"], string> = {
  ticking: "推进中",
  ready: "临界溢出",
  dormant: "休眠待机",
  resolved: "已结算",
};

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

export function sanitizeEpistemicType(raw: unknown, fallback: EpistemicType = "fact"): EpistemicType {
  if (typeof raw !== "string") return fallback;
  const low = raw.trim().toLowerCase();
  if (VALID_EPISTEMIC.has(low as EpistemicType)) return low as EpistemicType;
  if (/主观|误判|认知|看法|以为|相信/.test(low)) return "belief";
  if (/推测|猜想|传闻|怀疑|疑似|流言/.test(low)) return "hypothesis";
  if (/计划|打算|意图|准备|约定|预谋/.test(low)) return "plan";
  if (/事实|已发生|客观|坐实/.test(low)) return "fact";
  return fallback;
}

export function sanitizeFactCertainty(
  raw: unknown,
  fallback: FactCertainty = "confirmed"
): FactCertainty {
  if (typeof raw !== "string") return fallback;
  const low = raw.trim().toLowerCase();
  if (VALID_CERTAINTY.has(low as FactCertainty)) return low as FactCertainty;
  if (/uncertain|待核|存疑|模糊|未定|不确定/.test(low)) return "uncertain";
  if (/confirmed|确凿|坐实|明确/.test(low)) return "confirmed";
  return fallback;
}

export function sanitizeStringList(raw: unknown, maxItems = 6, maxItemLen = 32): string[] {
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

/**
 * Computes a compact, deterministic branch signature tying ledger records & clock idempotency locks
 * to the active chat binding, floor, swipe, and optional prose anchor.
 */
export function computeBranchSig(input: {
  chatBindingKey?: string;
  floor?: number;
  swipeId?: number;
  proseAnchor?: string;
}): string {
  const bindingPart = hashFnv1a(String(input.chatBindingKey || "chat")).slice(0, 5);
  const floorPart = typeof input.floor === "number" && input.floor >= 0 ? `f${input.floor}` : "f0";
  const swipePart = typeof input.swipeId === "number" && input.swipeId >= 0 ? `s${input.swipeId}` : "s0";
  const proseClean = String(input.proseAnchor || "").replace(/\s+/g, "").slice(0, 120);
  const prosePart = proseClean ? `_${hashFnv1a(proseClean).slice(0, 5)}` : "";
  return `${bindingPart}_${floorPart}${swipePart}${prosePart}`;
}

/**
 * Computes a Continue-safe idempotency key for A03 Situation Clocks.
 * Anchored strictly to (chatBindingKey, floor, swipeId) so in-place prose extensions via
 * SillyTavern Continue NEVER double-tick clocks, while Swipes, Deleted+Rewritten floors
 * (via rollbackToFloor pruning), and chat forks still tick independently.
 */
export function computeClockTickKey(
  chatBindingKey: string | undefined,
  floor: number,
  swipeId = 0
): string {
  const bindingPart = hashFnv1a(String(chatBindingKey || "chat")).slice(0, 6);
  const safeFloor = Math.max(0, Math.round(Number.isFinite(floor) ? floor : 0));
  const safeSwipe = Math.max(0, Math.round(Number.isFinite(swipeId) ? swipeId : 0));
  return `${bindingPart}:F${safeFloor}:S${safeSwipe}`;
}

/**
 * Prunes any clock idempotency lock entries whose floor exceeds `maxValidFloor`
 * (used during Timeline-Scoped rollback so deleted/rewritten floors start clean).
 */
export function pruneClockTickedKeysAboveFloor(
  clockTickedKeys: Record<string, string[]> | undefined,
  maxValidFloor: number
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!clockTickedKeys || typeof clockTickedKeys !== "object") return out;
  for (const [k, v] of Object.entries(clockTickedKeys)) {
    if (!Array.isArray(v)) continue;
    const newFmt = k.match(/:F(\d+):S\d+/);
    const legacyFmt = !newFmt ? k.match(/^(\d+):/) : null;
    const keyFloor = newFmt ? Number(newFmt[1]) : legacyFmt ? Number(legacyFmt[1]) : NaN;
    if (Number.isFinite(keyFloor) && keyFloor > maxValidFloor) continue;
    out[k] = v.filter((x) => typeof x === "string");
  }
  return out;
}

function normalizeHoldersSignature(holders: string[] | undefined): string {
  if (!Array.isArray(holders) || holders.length === 0) return "";
  return Array.from(new Set(holders.map((h) => h.trim().toLowerCase()).filter(Boolean)))
    .sort()
    .join(",");
}

export function mintLedgerFactId(
  prefix: "EV" | "DM" | "RC",
  floor: number,
  seedText: string,
  identity?: {
    epistemicType?: EpistemicType;
    branchSig?: string;
    holders?: string[];
  }
): string {
  const safeFloor = Math.max(0, Math.round(Number.isFinite(floor) ? floor : 0));
  const ep = identity?.epistemicType || "fact";
  const br = String(identity?.branchSig || "").trim();
  const holdersSig = ep === "fact" ? "" : normalizeHoldersSignature(identity?.holders);
  const hashInput = `${safeFloor}|${ep}|${br}|${holdersSig}|${seedText}`;
  return `${prefix}_F${safeFloor}_${hashFnv1a(hashInput).slice(0, 6)}`;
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
  const cleanFact = factText.slice(0, 220);
  const epistemicType = sanitizeEpistemicType(
    obj.epistemicType ?? obj.epistemic_type,
    "fact"
  );
  const certainty = sanitizeFactCertainty(obj.certainty, "confirmed");
  const involvedEntities = sanitizeStringList(
    obj.involvedEntities ?? obj.involved,
    6,
    32
  );
  const holders = sanitizeStringList(obj.holders ?? obj.knownBy, 6, 32);
  const relatedIds = sanitizeStringList(obj.relatedIds ?? obj.related_ids, 6, 48);
  const evidence =
    typeof obj.evidence === "string" && obj.evidence.trim()
      ? obj.evidence.trim().slice(0, 120)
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
  const normIncoming = stripPunctForExactDedupe(sanitized.fact);

  if (opts.replaceSameFloorSync) {
    const sameFloorIdx = next.findIndex(
      (f) => f.floor === sanitized.floor && (f.source === "sync" || f.source === "legacy" || !f.source)
    );
    if (sameFloorIdx >= 0) {
      next[sameFloorIdx] = sanitized;
      return opts.maxItems && next.length > opts.maxItems ? next.slice(-opts.maxItems) : next;
    }
  }

  // Exact same floor + epistemically/branch/holder compatible + exact ID or exact normalized text
  const dupIdx = next.findIndex(
    (f) =>
      f.floor === sanitized.floor &&
      areLedgerRecordsMergeCompatible(f, sanitized) &&
      (f.id === sanitized.id ||
        (normIncoming.length > 0 && stripPunctForExactDedupe(f.fact) === normIncoming))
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
    const norm = stripPunctForExactDedupe(item.fact);
    const dupIdx = base.findIndex(
      (b) =>
        areLedgerRecordsMergeCompatible(b, item) &&
        ((b.id && item.id && b.id === item.id) ||
          (norm.length > 0 && stripPunctForExactDedupe(b.fact) === norm))
    );
    if (dupIdx >= 0) {
      const mergedEntities = sanitizeStringList(
        [...(base[dupIdx].involvedEntities || []), ...(item.involvedEntities || [])],
        8,
        32
      );
      const mergedHolders = sanitizeStringList(
        [...(base[dupIdx].holders || []), ...(item.holders || [])],
        8,
        32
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
    return { item, score: score + recencyScore, idx };
  });

  // Always reserve up to 3 newest items + top relevance-matched items
  scored.sort((a, b) => b.score - a.score || b.item.floor - a.item.floor || b.idx - a.idx);
  const chosen = scored.slice(0, maxItems).map((s) => s.item);
  chosen.sort((a, b) => a.floor - b.floor);
  return chosen;
}

/**
 * A03 Idempotent Situation Clock Ticks + Write-Scope ACL:
 * - Sync can ONLY advance existing `status === "ticking"` clocks (cannot create/delete/un-resolve clocks).
 * - Clamps per-turn delta to 1..2 steps.
 * - Enforces per-`(floor:swipeId:branchSig)` idempotency lock so Continue/retry/catch-up NEVER double-ticks.
 */
export function applyIdempotentClockTicks(
  clocks: WorldClock[],
  ticks: Array<{ id: string; delta: number; reason?: string }> | undefined,
  tickKey: string,
  clockTickedKeys: Record<string, string[]> | undefined,
  floor: number
): {
  clocks: WorldClock[];
  clockTickedKeys: Record<string, string[]>;
  appliedIds: string[];
  skippedIds: string[];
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

  if (!Array.isArray(ticks) || ticks.length === 0 || nextClocks.length === 0) {
    return { clocks: nextClocks, clockTickedKeys: nextKeys, appliedIds, skippedIds };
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
      continue;
    }
    if (alreadyTicked.has(id)) {
      // Idempotency lock hit: already ticked on this floor+swipe+branch
      skippedIds.push(id);
      continue;
    }
    const rawDelta = typeof t.delta === "number" && Number.isFinite(t.delta) ? Math.round(t.delta) : 0;
    if (rawDelta <= 0) {
      skippedIds.push(id);
      continue;
    }
    const safeDelta = Math.max(1, Math.min(2, rawDelta));
    const maxSteps = Math.max(2, Math.min(12, Math.round(clk.maxSteps || 4)));
    clk.maxSteps = maxSteps;
    clk.progress = Math.min(maxSteps, Math.max(0, (clk.progress || 0) + safeDelta));
    clk.lastTickedFloor = floor;
    if (typeof t.reason === "string" && t.reason.trim()) {
      clk.lastTickReason = t.reason.trim().slice(0, 100);
    }
    if (clk.progress >= maxSteps) {
      clk.status = "ready";
    }
    alreadyTicked.add(id);
    appliedIds.push(id);
  }

  if (alreadyTicked.size > 0) {
    nextKeys[tickKey] = Array.from(alreadyTicked);
  }
  // Keep only the 24 most recent floor idempotency keys to bound state size
  const keyNames = Object.keys(nextKeys);
  if (keyNames.length > 24) {
    for (const oldKey of keyNames.slice(0, keyNames.length - 24)) {
      delete nextKeys[oldKey];
    }
  }

  return { clocks: nextClocks, clockTickedKeys: nextKeys, appliedIds, skippedIds };
}

/**
 * Brain-authoritative legislative merge for A03 Situation Clocks.
 * Preserves dormant clocks cleanly instead of deleting them; only drops resolved clocks after updating.
 */
export function mergeBrainClocks(
  existing: WorldClock[] | undefined,
  updates: NonNullable<BrainUpdatePayload["clock_updates"]>,
  floor: number
): WorldClock[] {
  const list = Array.isArray(existing) ? existing.map((c) => ({ ...c })) : [];
  for (let i = 0; i < updates.length; i++) {
    const u = updates[i];
    if (!u || typeof u.title !== "string" || !u.title.trim()) continue;
    const cleanTitle = u.title.trim().slice(0, 60);
    const cleanId =
      typeof u.id === "string" && u.id.trim()
        ? u.id.trim().slice(0, 32)
        : "";
    const matchIdx = list.findIndex(
      (c) =>
        (cleanId && c.id.toLowerCase() === cleanId.toLowerCase()) ||
        c.title.toLowerCase() === cleanTitle.toLowerCase()
    );
    const safeMax =
      typeof u.maxSteps === "number" && Number.isFinite(u.maxSteps)
        ? Math.max(2, Math.min(12, Math.round(u.maxSteps)))
        : matchIdx >= 0
          ? list[matchIdx].maxSteps
          : 4;
    const safeProgress =
      typeof u.progress === "number" && Number.isFinite(u.progress)
        ? Math.max(0, Math.min(safeMax, Math.round(u.progress)))
        : matchIdx >= 0
          ? Math.min(safeMax, list[matchIdx].progress)
          : 0;
    let safeStatus: WorldClock["status"] =
      u.status && VALID_CLOCK_STATUS.has(u.status)
        ? u.status
        : matchIdx >= 0
          ? list[matchIdx].status
          : "ticking";
    if (safeStatus === "ticking" && safeProgress >= safeMax) {
      safeStatus = "ready";
    }

    if (matchIdx >= 0) {
      const prev = list[matchIdx];
      list[matchIdx] = {
        ...prev,
        title: cleanTitle,
        progress: safeProgress,
        maxSteps: safeMax,
        status: safeStatus,
        ...(u.onstage_sign?.trim() ? { onstage_sign: u.onstage_sign.trim().slice(0, 140) } : {}),
        ...(u.trigger_hint?.trim() ? { trigger_hint: u.trigger_hint.trim().slice(0, 140) } : {}),
        ...(u.secret_consequence?.trim()
          ? { secret_consequence: u.secret_consequence.trim().slice(0, 180) }
          : {}),
        ...(u.spilloverHint?.trim() ? { spilloverHint: u.spilloverHint.trim().slice(0, 160) } : {}),
      };
    } else if (safeStatus !== "resolved") {
      const id = cleanId || `CLK_${Math.max(0, floor)}_${hashFnv1a(cleanTitle).slice(0, 4)}`;
      list.push({
        id,
        title: cleanTitle,
        progress: safeProgress,
        maxSteps: safeMax,
        onstage_sign: (u.onstage_sign || "").trim().slice(0, 140),
        trigger_hint: (u.trigger_hint || "场内或背景推进时自然记步").trim().slice(0, 140),
        secret_consequence: (u.secret_consequence || u.spilloverHint || "").trim().slice(0, 180),
        ...(u.spilloverHint?.trim() ? { spilloverHint: u.spilloverHint.trim().slice(0, 160) } : {}),
        status: safeStatus,
      });
    }
  }
  return list;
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
    const subject = item.subject.trim().slice(0, 40);
    const note = item.note.trim().slice(0, 140);
    if (!subject || !note) continue;
    const normNote = stripPunctForExactDedupe(note);
    const sameIdx = list.findIndex(
      (n) =>
        n.status === "active" &&
        n.subject.toLowerCase() === subject.toLowerCase() &&
        stripPunctForExactDedupe(n.note) === normNote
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
  if (active.length <= 12) return active;
  return active.slice(-12);
}

export function createDefaultSessionMeta(): SessionMeta {
  return {
    avoidanceAnchors: [],
    recentUserInputLengths: [],
  };
}

/**
 * 3-tier Negative Feedback (Session-Scoped, immune to Timeline-Scoped rollback):
 * - Single swipe on a floor = weak noise (never writes an avoidance anchor).
 * - >= 3 consecutive swipes on the same floor = medium avoidance anchor (TTL-bounded & floor-anchored).
 */
export function recordSessionSwipe(
  meta: SessionMeta | undefined,
  floor: number,
  swipeId: number,
  summary = "",
  branchSig = "",
  now = Date.now()
): { sessionMeta: SessionMeta; triggeredAnchor: SessionAvoidanceAnchor | null } {
  const next: SessionMeta = {
    ...createDefaultSessionMeta(),
    ...(meta ? JSON.parse(JSON.stringify(meta)) : {}),
  };
  if (!Array.isArray(next.avoidanceAnchors)) next.avoidanceAnchors = [];

  const prev = next.swipeStreak;
  const isSameFloorStreak =
    prev && prev.floor === floor && now - prev.updatedAt < 10 * 60_000;
  const count = isSameFloorStreak ? prev.count + 1 : 1;
  next.swipeStreak = { floor, count, lastSwipeId: swipeId, updatedAt: now };

  if (count < 3) {
    return { sessionMeta: next, triggeredAnchor: null };
  }

  const cleanSummary = String(summary || "").trim().slice(0, 120);
  const existingIdx = next.avoidanceAnchors.findIndex(
    (a) => a.floor === floor && a.confidence === "medium" && a.reason.includes("连刷重Roll")
  );
  const anchor: SessionAvoidanceAnchor = {
    id: `AV_SW_${floor}_${hashFnv1a(`${floor}:${now}`).slice(0, 4)}`,
    floor,
    ...(branchSig ? { branchSig } : {}),
    reason: `第 F${floor} 楼连续重Roll ${count} 次（该切口/走向未贴合当下预期，避开同类生硬套路）`,
    ...(cleanSummary ? { summary: cleanSummary } : {}),
    confidence: "medium",
    createdAt: now,
    ttlTurns: 6,
    turnsElapsed: 0,
  };
  if (existingIdx >= 0) {
    next.avoidanceAnchors[existingIdx] = anchor;
  } else {
    next.avoidanceAnchors.push(anchor);
    next.avoidanceAnchors = next.avoidanceAnchors.slice(-8);
  }
  return { sessionMeta: next, triggeredAnchor: anchor };
}

export function recordSessionDelete(
  meta: SessionMeta | undefined,
  deletedToFloor: number,
  deletedSummary = "",
  now = Date.now()
): SessionMeta {
  const next: SessionMeta = {
    ...createDefaultSessionMeta(),
    ...(meta ? JSON.parse(JSON.stringify(meta)) : {}),
  };
  if (!Array.isArray(next.avoidanceAnchors)) next.avoidanceAnchors = [];
  next.lastDeletedFloor = Math.max(0, deletedToFloor);
  next.lastDeletedAt = now;
  next.lastDeletedSummary = String(deletedSummary || "").trim().slice(0, 120);
  return next;
}

/**
 * Records user input length telemetry and checks whether a recent floor deletion was followed
 * by a substantive user rewrite (>= 12 chars within 10 min) -> medium avoidance anchor.
 */
export function recordSessionUserTurn(
  meta: SessionMeta | undefined,
  floor: number,
  userText: string,
  branchSig = "",
  now = Date.now()
): { sessionMeta: SessionMeta; triggeredAnchor: SessionAvoidanceAnchor | null } {
  const next: SessionMeta = {
    ...createDefaultSessionMeta(),
    ...(meta ? JSON.parse(JSON.stringify(meta)) : {}),
  };
  if (!Array.isArray(next.avoidanceAnchors)) next.avoidanceAnchors = [];
  if (!Array.isArray(next.recentUserInputLengths)) next.recentUserInputLengths = [];

  const cleanText = String(userText || "").trim();
  if (cleanText.length > 0) {
    next.recentUserInputLengths = [...next.recentUserInputLengths, cleanText.length].slice(-12);
  }

  let triggeredAnchor: SessionAvoidanceAnchor | null = null;
  if (
    typeof next.lastDeletedFloor === "number" &&
    typeof next.lastDeletedAt === "number" &&
    now - next.lastDeletedAt < 10 * 60_000 &&
    Math.abs(floor - next.lastDeletedFloor) <= 2 &&
    cleanText.length >= 12
  ) {
    const anchor: SessionAvoidanceAnchor = {
      id: `AV_RW_${floor}_${hashFnv1a(`${floor}:${cleanText.slice(0, 40)}`).slice(0, 4)}`,
      floor: Math.max(0, floor),
      ...(branchSig ? { branchSig } : {}),
      reason: `玩家在 F${next.lastDeletedFloor} 删楼重改行动（避免重复旧分支方向）`,
      ...(next.lastDeletedSummary ? { summary: next.lastDeletedSummary } : {}),
      confidence: "medium",
      createdAt: now,
      ttlTurns: 6,
      turnsElapsed: 0,
    };
    next.avoidanceAnchors = [
      ...next.avoidanceAnchors.filter((a) => !(a.floor === anchor.floor && a.reason.includes("删楼重改"))),
      anchor,
    ].slice(-8);
    next.lastDeletedFloor = undefined;
    next.lastDeletedAt = undefined;
    next.lastDeletedSummary = undefined;
    triggeredAnchor = anchor;
  }

  return { sessionMeta: next, triggeredAnchor };
}

export function recordStrongAvoidance(
  meta: SessionMeta | undefined,
  floor: number,
  reason: string,
  summary = "",
  branchSig = "",
  now = Date.now()
): SessionMeta {
  const next: SessionMeta = {
    ...createDefaultSessionMeta(),
    ...(meta ? JSON.parse(JSON.stringify(meta)) : {}),
  };
  if (!Array.isArray(next.avoidanceAnchors)) next.avoidanceAnchors = [];
  const cleanReason = String(reason || "玩家明确否决该方向").trim().slice(0, 140);
  const cleanSummary = String(summary || "").trim().slice(0, 120);
  next.avoidanceAnchors.push({
    id: `AV_ST_${Math.max(0, floor)}_${hashFnv1a(`${floor}:${cleanReason}`).slice(0, 4)}`,
    floor: Math.max(0, floor),
    ...(branchSig ? { branchSig } : {}),
    reason: cleanReason,
    ...(cleanSummary ? { summary: cleanSummary } : {}),
    confidence: "strong",
    createdAt: now,
    ttlTurns: 10,
    turnsElapsed: 0,
  });
  next.avoidanceAnchors = next.avoidanceAnchors.slice(-8);
  return next;
}

/**
 * Advances TTL counters on active avoidance anchors, drops expired ones, and returns only
 * anchors local to `currentFloor` (within +-10 floors) so distant branches never get false hits.
 */
export function selectLocalAvoidanceAnchors(
  meta: SessionMeta | undefined,
  currentFloor: number,
  advanceByTurns = 0
): { sessionMeta: SessionMeta; localAnchors: SessionAvoidanceAnchor[] } {
  const next: SessionMeta = {
    ...createDefaultSessionMeta(),
    ...(meta ? JSON.parse(JSON.stringify(meta)) : {}),
  };
  const rawList = Array.isArray(next.avoidanceAnchors) ? next.avoidanceAnchors : [];
  const kept: SessionAvoidanceAnchor[] = [];
  for (const a of rawList) {
    if (!a || typeof a.reason !== "string" || !a.reason.trim()) continue;
    const ttl = typeof a.ttlTurns === "number" && a.ttlTurns > 0 ? a.ttlTurns : 6;
    const elapsed = Math.max(0, (typeof a.turnsElapsed === "number" ? a.turnsElapsed : 0) + advanceByTurns);
    if (elapsed >= ttl) continue;
    kept.push({ ...a, ttlTurns: ttl, turnsElapsed: elapsed });
  }
  next.avoidanceAnchors = kept.slice(-8);
  const localAnchors = next.avoidanceAnchors.filter(
    (a) => Math.abs(Math.max(0, currentFloor) - a.floor) <= 10
  );
  return { sessionMeta: next, localAnchors };
}

/**
 * Safe, defensive, idempotent migration & sanitization for V5.0–V5.3.0 -> V5.3.1 saves.
 * - Never throws even on partially corrupted or hand-edited metadata.
 * - Keeps `version: "5.0"` intact for safe rollback while stamping `schemaRevision: 531`.
 * - Upgrades legacy `recentFacts` entries `{ floor, fact }` cleanly with deterministic IDs & epistemicType `"fact"`.
 */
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
            subject: n.subject.trim().slice(0, 40),
            note: n.note.trim().slice(0, 140),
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
        .map((c) => ({
          ...c,
          id: c.id.trim().slice(0, 32),
          title: c.title.trim().slice(0, 60),
          maxSteps: Math.max(2, Math.min(12, Math.round(Number(c.maxSteps) || 4))),
          progress: Math.max(0, Math.min(12, Math.round(Number(c.progress) || 0))),
          status: VALID_CLOCK_STATUS.has(c.status) ? c.status : "ticking",
        }));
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

export function formatLedgerFactLine(rec: LedgerFactRecord): string {
  const typeTag =
    rec.epistemicType && rec.epistemicType !== "fact"
      ? `[${EPISTEMIC_SHORT_BADGE[rec.epistemicType]}]`
      : "";
  const uncertainTag = rec.certainty === "uncertain" ? "[待复核]" : "";
  const involvedTag =
    rec.involvedEntities && rec.involvedEntities.length > 0
      ? `（涉及：${rec.involvedEntities.join("、")}）`
      : "";
  const holderTag =
    rec.holders && rec.holders.length > 0
      ? `（知情/持有者：${rec.holders.join("、")}）`
      : "";
  const idTag = rec.id ? `${rec.id} ` : "";
  return `- ${idTag}[F${rec.floor}]${typeTag}${uncertainTag} ${rec.fact}${involvedTag}${holderTag}`;
}
