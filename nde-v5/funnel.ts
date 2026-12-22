import type {
  BrainUpdatePayload,
  ConditionalOperatorId,
  EpistemicType,
  FactCertainty,
  FunnelClosedRecord,
  FunnelLayer,
  FunnelMode,
  LedgerFactRecord,
  NarrativeFunnelState,
  NarrativeProfile,
  NdeV5State,
  PlantedTraceRecord,
  PlayerStance,
  SparkItem,
  SyncCheckResult,
  SyncStageMode,
} from "./types";
import { applyDirectedSyncStep, sanitizeDirectedState } from "./directed";
import { sanitizeHardLedgers } from "./a02";
import { resolveClockKind } from "./ledger";

export const V532_SCHEMA_REVISION = 532;
export const V533_SCHEMA_REVISION = 533;

const VALID_FUNNEL_MODES = new Set<FunnelMode>(["spread", "candidate", "converged", "directed"]);
const VALID_FUNNEL_LAYERS = new Set<FunnelLayer>(["L1", "L2", "L3"]);

const LAYER_ORDER: Record<FunnelLayer, number> = {
  L1: 1,
  L2: 2,
  L3: 3,
};

export function createDefaultFunnelState(): NarrativeFunnelState {
  return {
    mode: "spread",
    candidate: null,
    converged: null,
    directed: null,
    recentClosedFocuses: [],
  };
}

export function sanitizeFunnelLayer(raw: unknown): FunnelLayer | undefined {
  if (typeof raw !== "string") return undefined;
  const upper = raw.trim().toUpperCase() as FunnelLayer;
  return VALID_FUNNEL_LAYERS.has(upper) ? upper : undefined;
}

export function sanitizeFunnelState(raw: unknown): NarrativeFunnelState {
  const def = createDefaultFunnelState();
  if (!raw || typeof raw !== "object") return def;
  const obj = raw as Record<string, unknown>;
  const rawMode = typeof obj.mode === "string" ? (obj.mode.trim().toLowerCase() as FunnelMode) : "spread";
  let mode: FunnelMode = VALID_FUNNEL_MODES.has(rawMode) ? rawMode : "spread";

  let candidate: NarrativeFunnelState["candidate"] = null;
  if (obj.candidate && typeof obj.candidate === "object") {
    const c = obj.candidate as Record<string, unknown>;
    const focus = typeof c.focus === "string" ? c.focus.trim().slice(0, 80) : "";
    if (focus) {
      candidate = {
        focus,
        entities: Array.isArray(c.entities)
          ? c.entities.map((x) => String(x || "").trim().slice(0, 32)).filter(Boolean).slice(0, 6)
          : [],
        originFloor: typeof c.originFloor === "number" && Number.isFinite(c.originFloor) ? Math.max(0, Math.round(c.originFloor)) : 0,
        lastActiveFloor:
          typeof c.lastActiveFloor === "number" && Number.isFinite(c.lastActiveFloor)
            ? Math.max(0, Math.round(c.lastActiveFloor))
            : 0,
        engagedTurns:
          typeof c.engagedTurns === "number" && Number.isFinite(c.engagedTurns)
            ? Math.max(1, Math.round(c.engagedTurns))
            : 1,
        evidenceExcerpts: Array.isArray(c.evidenceExcerpts)
          ? c.evidenceExcerpts.map((x) => String(x || "").trim().slice(0, 140)).filter(Boolean).slice(-4)
          : [],
        sourceSparkIds: Array.isArray(c.sourceSparkIds)
          ? c.sourceSparkIds.map((x) => String(x || "").trim()).filter(Boolean).slice(-4)
          : [],
        hasStructuredHook:
          typeof c.hasStructuredHook === "boolean"
            ? c.hasStructuredHook
            : Array.isArray(c.sourceSparkIds) && c.sourceSparkIds.filter(Boolean).length > 0,
      };
    }
  }

  let converged: NarrativeFunnelState["converged"] = null;
  if (obj.converged && typeof obj.converged === "object") {
    const cv = obj.converged as Record<string, unknown>;
    const focus = typeof cv.focus === "string" ? cv.focus.trim().slice(0, 80) : "";
    if (focus) {
      converged = {
        focus,
        entities: Array.isArray(cv.entities)
          ? cv.entities.map((x) => String(x || "").trim().slice(0, 32)).filter(Boolean).slice(0, 6)
          : [],
        enteredFloor:
          typeof cv.enteredFloor === "number" && Number.isFinite(cv.enteredFloor)
            ? Math.max(0, Math.round(cv.enteredFloor))
            : 0,
        lastActiveFloor:
          typeof cv.lastActiveFloor === "number" && Number.isFinite(cv.lastActiveFloor)
            ? Math.max(0, Math.round(cv.lastActiveFloor))
            : 0,
        landedL0Summary: typeof cv.landedL0Summary === "string" ? cv.landedL0Summary.trim().slice(0, 260) : "",
        landedL0Floors: Array.isArray(cv.landedL0Floors)
          ? cv.landedL0Floors
              .filter((f): f is number => typeof f === "number" && Number.isFinite(f) && f >= 0)
              .map((f) => Math.round(f))
              .slice(-4)
          : [],
        unengagedBoxes:
          typeof cv.unengagedBoxes === "number" && Number.isFinite(cv.unengagedBoxes)
            ? Math.max(0, Math.round(cv.unengagedBoxes))
            : 0,
        engagedInCurrentBox: Boolean(cv.engagedInCurrentBox),
        pierceConsumed: Boolean(cv.pierceConsumed),
      };
    }
  }

  const directed = sanitizeDirectedState(obj.directed);

  if (mode === "directed" && (!directed || directed.status !== "active")) {
    mode = converged ? "converged" : candidate ? "candidate" : "spread";
  }
  if (mode === "candidate" && !candidate) mode = "spread";
  if (mode === "converged" && !converged) mode = candidate ? "candidate" : "spread";

  const recentClosedFocuses: FunnelClosedRecord[] = Array.isArray(obj.recentClosedFocuses)
    ? obj.recentClosedFocuses
        .filter((it): it is FunnelClosedRecord => Boolean(it && typeof it === "object"))
        .map((it) => {
          const rec = it as unknown as Record<string, unknown>;
          const focus = typeof rec.focus === "string" ? rec.focus.trim().slice(0, 80) : "";
          const floor = typeof rec.floor === "number" && Number.isFinite(rec.floor) ? Math.max(0, Math.round(rec.floor)) : 0;
          const rawOut = typeof rec.outcome === "string" ? rec.outcome.trim() : "pivoted";
          const outcome: FunnelClosedRecord["outcome"] =
            rawOut === "paid_off" || rawOut === "aborted" ? rawOut : "pivoted";
          return { focus, floor, outcome };
        })
        .filter((it) => Boolean(it.focus))
        .slice(-8)
    : [];

  return { mode, candidate, converged, ...(directed ? { directed } : { directed: null }), recentClosedFocuses };
}

/**
 * Checks whether two entity-stripped text spans share a substantive contiguous topic phrase
 * (either an alphanumeric identifier >= 4 chars or a contiguous CJK run >= `minCjkLen` chars)
 * after stripping pronoun+preposition scaffolds and splitting on core Chinese grammatical particles
 * (`的/了/着/过/得`). Avoids brittle stopword lists and prevents repeated sentence frames like
 * "玩家向XX询问..." or "XX点了点头，..." from causing false convergence.
 */
function hasSharedContiguousTopic(aText: string, bText: string, minCjkLen = 4): boolean {
  const normalize = (s: string): string =>
    String(s || "")
      .toLowerCase()
      .replace(
        /(?:玩家|主角|角色|对方|自己|彼此|双方|众人|大家|他|她|它|你|我)[向对朝给把将请与和跟同]?/g,
        " "
      )
      .replace(/[，。！？、：；“”"'（）()【】\[\]—…·\-《》|｜\s的了着过得]+/g, " ")
      .trim();

  const segsA = normalize(aText).split(/\s+/).filter(Boolean);
  const segsB = normalize(bText).split(/\s+/).filter(Boolean);
  if (segsA.length === 0 || segsB.length === 0) return false;

  // 1. Shared alphanumeric identifier (>= 4 chars)
  const alphaA = new Set<string>();
  for (const seg of segsA) {
    for (const m of seg.matchAll(/[a-z0-9_]{4,}/g)) alphaA.add(m[0]);
  }
  if (alphaA.size > 0) {
    for (const seg of segsB) {
      for (const m of seg.matchAll(/[a-z0-9_]{4,}/g)) {
        if (alphaA.has(m[0])) return true;
      }
    }
  }

  // 2. Shared contiguous CJK topic phrase of length >= minCjkLen
  const cjkGramsA = new Set<string>();
  for (const seg of segsA) {
    for (const m of seg.matchAll(/[\u4e00-\u9fff]+/g)) {
      const run = m[0];
      if (run.length < minCjkLen) continue;
      for (let i = 0; i <= run.length - minCjkLen; i++) {
        cjkGramsA.add(run.slice(i, i + minCjkLen));
      }
    }
  }
  if (cjkGramsA.size === 0) return false;

  for (const seg of segsB) {
    for (const m of seg.matchAll(/[\u4e00-\u9fff]+/g)) {
      const run = m[0];
      if (run.length < minCjkLen) continue;
      for (let i = 0; i <= run.length - minCjkLen; i++) {
        if (cjkGramsA.has(run.slice(i, i + minCjkLen))) return true;
      }
    }
  }
  return false;
}

function stripMentions(text: string, tokens: string[]): string {
  let out = String(text || "").toLowerCase();
  const sorted = [...tokens].sort((a, b) => b.length - a.length);
  for (const tok of sorted) {
    if (tok.length >= 2) {
      out = out.split(tok).join(" ");
    }
  }
  return out;
}

/**
 * Checks substantive topic/object/event continuity between a focus and a turn/spark.
 * - Character/participant entity overlap (`aEntities` / `bEntities`) is NEVER sufficient on its own.
 * - Sentence-scaffold repetition ("玩家向X询问...", "X点了点头...") is NEVER sufficient on its own.
 * - Prefers deterministic clean focus tags; falls back to contiguous non-entity topic phrase match
 *   (`minCjkLen`: 4 for free-text turns, 3 when backed by structured spark/improv evidence).
 */
function hasSemanticOverlap(
  aFocus: string,
  aEntities: string[],
  bText: string,
  bEntities: string[],
  aExtraContexts: string[] = [],
  minCjkLen = 4
): boolean {
  const normEntitiesA = aEntities.map((e) => e.trim().toLowerCase()).filter((e) => e.length >= 2);
  const normEntitiesB = bEntities.map((e) => e.trim().toLowerCase()).filter((e) => e.length >= 2);
  const lowerA = String(aFocus || "").trim().toLowerCase();
  const lowerB = String(bText || "").trim().toLowerCase();
  if (!lowerA || !lowerB) return false;

  // Identify shared participant entities (to exclude from standalone topic matching)
  const sharedEntities: string[] = [];
  for (const ea of normEntitiesA) {
    if (
      normEntitiesB.some((eb) => eb === ea || eb.includes(ea) || ea.includes(eb)) ||
      lowerB.includes(ea)
    ) {
      sharedEntities.push(ea);
    }
  }
  for (const eb of normEntitiesB) {
    if (lowerA.includes(eb) && !sharedEntities.includes(eb)) {
      sharedEntities.push(eb);
    }
  }

  // Only strip entities that are NOT identical to an explicit short topic focus itself
  // (e.g. if focusTag is "盐税账本" and Sync also listed it in fact_involved, keep it as topic).
  const entitiesToStrip = sharedEntities.filter((e) => e !== lowerA);
  const topicFocusA = stripMentions(lowerA, entitiesToStrip).trim();
  const topicB = stripMentions(lowerB, entitiesToStrip).trim();
  if (!topicB) return false;

  // 1. Clean short non-sentence focus tag verbatim match (e.g. "玉佩", "盐税账本", "青铜徽记")
  // Explicitly excludes clauses containing punctuation or aspect/structural particles ("点了点头", etc.)
  const focusIsPureEntity = normEntitiesA.includes(lowerA) && aExtraContexts.length === 0;
  const isCleanShortTag =
    topicFocusA.length >= 2 &&
    topicFocusA.length <= 10 &&
    !focusIsPureEntity &&
    !/[，。！？、：；\s的了着过得]/.test(topicFocusA) &&
    !/^(?:玩家|主角|对方|自己)/.test(topicFocusA);
  if (isCleanShortTag && topicB.includes(topicFocusA)) {
    return true;
  }

  // 2. Contiguous non-entity topic phrase match across focus + optional prior evidence excerpts
  const combinedSourceA = [
    topicFocusA,
    ...aExtraContexts.map((c) => stripMentions(c.replace(/^F\d+:\s*/i, ""), entitiesToStrip)),
  ]
    .filter(Boolean)
    .join(" ");

  return hasSharedContiguousTopic(combinedSourceA, topicB, minCjkLen);
}

/**
 * Checks whether two focus labels represent the same narrative focus (exact match or
 * structured 3-char non-entity topic overlap). Shared by `reconcileFunnelOnBrainMerge`
 * and `mergeBrainPayload` so accepted vs. rejected converge directives use identical semantics.
 */
export function doesFocusMatch(
  aFocus: string,
  aEntities: string[],
  bFocus: string,
  aExtraContexts: string[] = []
): boolean {
  const cleanA = String(aFocus || "").trim().toLowerCase();
  const cleanB = String(bFocus || "").trim().toLowerCase();
  if (!cleanA || !cleanB) return false;
  if (cleanA === cleanB) return true;
  return hasSemanticOverlap(cleanA, aEntities, cleanB, [], aExtraContexts, 3);
}

/**
 * Returns true if a plot spark belongs to a converged focus (used on soft-exit to retire
 * obsolete depth cards from auto-pick / fallback / next Sync candidate pool while preserving
 * ledger facts and planted traces).
 */
export function isSparkBoundToFocus(
  spark: SparkItem,
  focus: string,
  entities: string[] = []
): boolean {
  if (!spark || spark.sourceType === "trace" || spark.isSafeExit) return false;
  const cleanFocus = String(focus || "").trim();
  const hasLayer = Boolean(sanitizeFunnelLayer(spark.funnelLayer));
  if (!cleanFocus) return hasLayer;
  const focusLow = cleanFocus.toLowerCase();
  const tagLow = (spark.focusTag || "").trim().toLowerCase();

  if (hasLayer) {
    if (!tagLow) return true;
    return tagLow === focusLow || hasSemanticOverlap(cleanFocus, entities, tagLow, []);
  }
  if (tagLow) {
    if (tagLow === focusLow || hasSemanticOverlap(cleanFocus, entities, tagLow, [])) {
      return true;
    }
  }
  return hasSemanticOverlap(cleanFocus, entities, spark.onstage_spark || "", []);
}

function normalizeTopicFragments(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(
      /(?:玩家|主角|角色|对方|自己|彼此|双方|众人|大家|他|她|它|你|我)[向对朝给把将请与和跟同]?/g,
      " "
    )
    .replace(/[，。！？、：；“”"'（）()【】\[\]—…·\-《》|｜\s的了着过得在是有不也就都正才刚再已向对朝给把将请与和跟同]+/g, " ")
    .trim();
}

function collectSubstantiveBigrams(text: string): Set<string> {
  const out = new Set<string>();
  const norm = normalizeTopicFragments(text);
  for (const seg of norm.split(/\s+/).filter(Boolean)) {
    for (const m of seg.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
      const run = m[0];
      for (let i = 0; i <= run.length - 2; i++) {
        out.add(run.slice(i, i + 2));
      }
    }
    for (const m of seg.matchAll(/[a-z0-9_]{4,}/g)) {
      out.add(m[0]);
    }
  }
  return out;
}

function countNonOverlappingSharedBigrams(aText: string, bText: string): number {
  const gramsA = collectSubstantiveBigrams(aText);
  if (gramsA.size === 0) return 0;
  const normB = normalizeTopicFragments(bText);
  let count = 0;
  const seen = new Set<string>();
  for (const seg of normB.split(/\s+/).filter(Boolean)) {
    for (const m of seg.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
      const run = m[0];
      let i = 0;
      while (i <= run.length - 2) {
        const bg = run.slice(i, i + 2);
        if (gramsA.has(bg) && !seen.has(bg)) {
          seen.add(bg);
          count += 1;
          i += 2; // advance non-overlapping so a single 3-char run does not double count
        } else {
          i += 1;
        }
      }
    }
  }
  return count;
}

/**
 * Wordlist-free structural cross-field subject anchor:
 * Extracts a leading 2-char CJK subject ONLY when `characterStance` opens with it AND
 * `onstage_spark` also contains it (structural agreement across two separate fields,
 * avoiding any scene/time/action wordlists).
 */
function extractCrossFieldSubjectAnchor(spark: SparkItem): string {
  const stance = String(spark.characterStance || "")
    .trim()
    .replace(/^[「『《【"'“”（(]+/, "")
    .trim();
  if (!stance) return "";
  const m = stance.match(/^([\u4e00-\u9fff]{2})/);
  if (!m) return "";
  const candidate = m[1].toLowerCase();
  const onstageLow = String(spark.onstage_spark || "").toLowerCase();
  return onstageLow.includes(candidate) ? candidate : "";
}

export interface SparkEventRelevanceParams {
  factLine: string;
  factInvolved: string[];
  allBoxSparks?: SparkItem[];
  competingSparks?: SparkItem[];
  d0PickIds?: string[];
  playerName?: string;
}

export interface SparkEventRelevanceResult {
  /** Strictly order-independent discriminative score for multi-spark focus attribution. */
  score: number;
  /** True ONLY when `factLine` has genuine, non-protagonist-only event relevance to this spark. */
  relevant: boolean;
}

/**
 * Evaluates event-level relevance between a Sync `fact_line` / `fact_involved` and a specific plot spark.
 * - Automatically identifies ubiquitous/protagonist entities (from `playerName` or entities shared across
 *   multiple distinct plot sparks) so high-frequency protagonist co-occurrence never causes cross-talk.
 * - Strictly independent of spark array ordering.
 */
export function evaluateSparkEventRelevance(
  spark: SparkItem,
  params: SparkEventRelevanceParams
): SparkEventRelevanceResult {
  const cleanFact = String(params.factLine || "").trim();
  const cleanFactLow = cleanFact.toLowerCase();
  if (!cleanFactLow) return { score: 0, relevant: false };

  const sparkCoreText = [
    spark.focusTag || "",
    spark.sourceId || "",
    spark.onstage_spark || "",
    spark.characterStance || "",
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const normInvolved = Array.isArray(params.factInvolved)
    ? Array.from(
        new Set(
          params.factInvolved
            .map((e) => String(e || "").trim().toLowerCase())
            .filter((e) => e.length >= 2)
        )
      )
    : [];

  // Identify ubiquitous / protagonist entities that cannot disambiguate between parallel events
  const ubiquitous = new Set<string>();
  const cleanPlayer = String(params.playerName || "").trim().toLowerCase();
  if (cleanPlayer.length >= 2) ubiquitous.add(cleanPlayer);

  const competingPlot = (params.competingSparks || []).filter(
    (s) => s && s.sourceType !== "trace" && !s.isSafeExit
  );
  const allBoxPlot = (params.allBoxSparks || []).filter(
    (s) => s && s.sourceType !== "trace" && !s.isSafeExit
  );
  const entityPool = normInvolved.length > 0 ? normInvolved : [];
  const sparkTextOf = (s: SparkItem): string =>
    `${s.focusTag || ""} ${s.sourceId || ""} ${s.onstage_spark || ""} ${s.characterStance || ""}`.toLowerCase();

  for (const ent of entityPool) {
    if (competingPlot.length >= 2) {
      const hits = competingPlot.filter((s) => sparkTextOf(s).includes(ent)).length;
      if (hits >= 2) ubiquitous.add(ent);
    }
    if (allBoxPlot.length >= 2) {
      const hits = allBoxPlot.filter((s) => sparkTextOf(s).includes(ent)).length;
      if (hits >= 2) ubiquitous.add(ent);
    }
  }
  // Also detect ubiquitous 2-char subjects across competing sparks or all box plot sparks
  // (e.g., the main NPC on a 1-on-1 character card who appears across multiple sparks in the box)
  if (competingPlot.length >= 2) {
    const firstGrams = collectSubstantiveBigrams(sparkTextOf(competingPlot[0]));
    for (const bg of firstGrams) {
      if (competingPlot.every((s) => sparkTextOf(s).includes(bg))) {
        ubiquitous.add(bg);
      }
    }
  }
  if (allBoxPlot.length >= 2) {
    const anchorCounts = new Map<string, number>();
    for (const sp of allBoxPlot) {
      const a = extractCrossFieldSubjectAnchor(sp);
      if (a) anchorCounts.set(a, (anchorCounts.get(a) || 0) + 1);
    }
    for (const [anchor, count] of anchorCounts.entries()) {
      if (count >= 2) ubiquitous.add(anchor);
    }
  }

  const matchedDiscriminativeEntities = normInvolved.filter(
    (e) => !ubiquitous.has(e) && sparkCoreText.includes(e)
  );
  const unmatchedNonUbiqEntities = normInvolved.filter(
    (e) => !ubiquitous.has(e) && !sparkCoreText.includes(e)
  );

  const ubiquitousArr = Array.from(ubiquitous);
  const factNoUbiq = stripMentions(cleanFactLow, ubiquitousArr);
  const factNoEntities = stripMentions(cleanFactLow, [...normInvolved, ...ubiquitousArr]);
  const sparkNoEntities = stripMentions(sparkCoreText, [...normInvolved, ...ubiquitousArr]);

  // 1) Tag / sourceId match (after stripping ubiquitous protagonist entities)
  const tagSourceRaw = `${spark.focusTag || ""} ${spark.sourceId || ""}`.toLowerCase().trim();
  const tagSourceNoUbiq = stripMentions(tagSourceRaw, ubiquitousArr);
  const tagGrams = collectSubstantiveBigrams(tagSourceNoUbiq);
  let tagMatch = false;
  for (const tg of tagGrams) {
    if (factNoUbiq.includes(tg)) {
      tagMatch = true;
      break;
    }
  }

  // 2) Non-entity contiguous 3+ char topic phrase match (e.g. "失踪弟子", "拍卖行底细", "暗中搭伙")
  const topicPhrase3 = hasSharedContiguousTopic(factNoEntities, sparkNoEntities, 3);

  // 3) >= 2 distinct non-overlapping 2-char non-entity stems (e.g. "周转" + "女修")
  const distinctBigrams = countNonOverlappingSharedBigrams(factNoEntities, sparkNoEntities);
  const multiBigramMatch = distinctBigrams >= 2;

  // 4) Non-ubiquitous structural cross-field subject anchor match
  const leadAnchor = extractCrossFieldSubjectAnchor(spark);
  const leadAnchorMatch =
    Boolean(leadAnchor) &&
    !ubiquitous.has(leadAnchor) &&
    factNoUbiq.includes(leadAnchor) &&
    unmatchedNonUbiqEntities.length === 0;

  // Event relevance (strictly independent of d0PickIds so an unrelated beat cannot hijack a picked spark).
  // Shared ubiquitous protagonist+main-NPC co-occurrence MUST NOT imply topic relevance (same NPC can
  // talk about two different matters at the same table); non-ubiquitous leadAnchor / discriminative entity still works.
  const hasTopicEvidence = tagMatch || topicPhrase3 || multiBigramMatch;
  const hasExclusiveCounterparty =
    matchedDiscriminativeEntities.length >= 1 &&
    unmatchedNonUbiqEntities.length === 0 &&
    (competingPlot.length >= 2 || allBoxPlot.length >= 2 || leadAnchorMatch);

  const relevant = hasTopicEvidence || hasExclusiveCounterparty || leadAnchorMatch;

  // Discriminative score (strictly order-independent)
  let score = 0;
  if (tagMatch) score += 4;
  if (topicPhrase3) score += 4;
  if (multiBigramMatch) score += 3;
  score += matchedDiscriminativeEntities.length * 3;
  if (leadAnchorMatch) score += 3;

  // Continuity preference signal: if d0_pick_ids uniquely selects a strict subset of competing sparks
  const pickSet = new Set(
    (params.d0PickIds || []).map((id) => String(id || "").trim().toLowerCase()).filter(Boolean)
  );
  if (pickSet.size > 0 && competingPlot.length >= 2) {
    const pickedCompetingCount = competingPlot.filter((s) =>
      pickSet.has(s.id.toLowerCase())
    ).length;
    if (pickedCompetingCount > 0 && pickedCompetingCount < competingPlot.length) {
      if (pickSet.has(spark.id.toLowerCase())) {
        score += 2;
      }
    }
  }

  return { score, relevant };
}

function selectAttributedSparks(
  candidates: SparkItem[],
  params: {
    factLine: string;
    factInvolved: string[];
    allBoxSparks: SparkItem[];
    d0PickIds?: string[];
    playerName?: string;
  }
): { attributed: SparkItem[]; ambiguous: boolean } {
  if (candidates.length <= 1) {
    return { attributed: candidates, ambiguous: false };
  }
  const scored = candidates.map((sp) => ({
    sp,
    evalRes: evaluateSparkEventRelevance(sp, {
      factLine: params.factLine,
      factInvolved: params.factInvolved,
      allBoxSparks: params.allBoxSparks,
      competingSparks: candidates,
      d0PickIds: params.d0PickIds,
      playerName: params.playerName,
    }),
  }));
  let maxScore = 0;
  for (const item of scored) {
    if (item.evalRes.score > maxScore) maxScore = item.evalRes.score;
  }
  if (maxScore <= 0) {
    return { attributed: [], ambiguous: true };
  }
  const winners = scored.filter((item) => item.evalRes.score === maxScore).map((item) => item.sp);
  if (winners.length === 1) {
    return { attributed: winners, ambiguous: false };
  }
  return { attributed: [], ambiguous: true };
}

/**
 * Wordlist-free context normalizer for focus labels when no structured `focusTag`/`sourceId` exists.
 * Preserves enough original card/fact context (up to `maxLen`, fitting within the 80-char funnel field)
 * so the actual matter remains identifiable without guessing clause roles via wordlists or truncating
 * at the first comma.
 */
function compactFocusContext(text: string, maxLen = 72): string {
  const cleaned = String(text || "")
    .replace(/[（(][^）)]{0,30}[）)]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[。；]+$/, "")
    .trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxLen) return cleaned;
  const head = cleaned.slice(0, maxLen);
  const minBreak = Math.floor(maxLen * 0.5);
  for (let i = head.length - 1; i >= minBreak; i--) {
    if ("，。！？；".includes(head[i])) {
      return head.slice(0, i).replace(/[，、；：—\-]+$/, "").trim();
    }
  }
  return head.replace(/[，、；：—\-]+$/, "").trim();
}

function deriveFocusLabel(
  consumedPlotSparks: SparkItem[],
  factInvolved: string[],
  improvSeed: string,
  factLine: string,
  turnInProgressPlotSparks: SparkItem[] = []
): string {
  const structuredSparks =
    consumedPlotSparks.length > 0 ? consumedPlotSparks : turnInProgressPlotSparks;
  for (const sp of structuredSparks) {
    if (sp.focusTag && sp.focusTag.trim()) {
      return sp.focusTag.trim().slice(0, 48);
    }
  }
  if (structuredSparks.length > 0) {
    const first = structuredSparks[0];
    if (first.sourceId && first.sourceId.trim().length >= 2) {
      return first.sourceId.trim().slice(0, 36);
    }
    const ctx = compactFocusContext(first.onstage_spark, 72);
    if (ctx.length >= 2) return ctx;
  }
  if (improvSeed.trim()) {
    const seg = compactFocusContext(improvSeed, 72);
    if (seg.length >= 2) return seg;
  }
  const factSeg = compactFocusContext(factLine, 72);
  if (factSeg.length >= 4) {
    return factSeg;
  }
  if (factInvolved.length > 0) {
    return factInvolved.slice(0, 2).join("·").slice(0, 36);
  }
  return factSeg;
}

/**
 * Enforces explicit prerequisite dependencies (`requiresSparkIds`) and backend `L1 -> L2 -> L3`
 * layer ordering so deeper convergence beats never spoil or skip prerequisite beats.
 * - Safe-exit / breather sparks (`isSafeExit: true`) and ambient trace cards are NEVER blocked.
 * - Explicit `requiresSparkIds` must have `status === "consumed"` if still present in `allSparks`.
 * - Implicit layer gating: an `L2` (or `L3`) spark is gated while any unconsumed `available`
 *   earlier-layer spark (`L1` for `L2`, or `L1`/`L2` for `L3`) shares the same `focusTag`
 *   (or both are untagged in the same box).
 */
export function isSparkPrerequisiteMet(spark: SparkItem, allSparks: SparkItem[]): boolean {
  if (!spark || spark.status !== "available" || spark.blockedLeak) return false;
  if (spark.isSafeExit || spark.sourceType === "trace") return true;

  const byId = new Map<string, SparkItem>();
  for (const s of allSparks) {
    if (s && s.id) byId.set(s.id.toLowerCase(), s);
  }

  const selfId = (spark.id || "").trim().toLowerCase();
  if (Array.isArray(spark.requiresSparkIds) && spark.requiresSparkIds.length > 0) {
    for (const reqId of spark.requiresSparkIds) {
      const cleanReq = String(reqId || "").trim().toLowerCase();
      if (!cleanReq || cleanReq === selfId) continue;
      const target = byId.get(cleanReq);
      // If prerequisite spark exists in box (including retained expired/cold/evicted tombstones),
      // it MUST have status === "consumed" before unlocking this spark.
      if (target && target.status !== "consumed") {
        return false;
      }
    }
  }

  const myLayer = sanitizeFunnelLayer(spark.funnelLayer);
  if (myLayer && LAYER_ORDER[myLayer] > 1) {
    const myRank = LAYER_ORDER[myLayer];
    const myFocus = (spark.focusTag || "").trim().toLowerCase();
    for (const other of allSparks) {
      if (!other || other.id === spark.id || other.sourceType === "trace" || other.isSafeExit) {
        continue;
      }
      if (other.status !== "available" || other.blockedLeak) continue;
      const otherLayer = sanitizeFunnelLayer(other.funnelLayer);
      if (!otherLayer || LAYER_ORDER[otherLayer] >= myRank) continue;
      const otherFocus = (other.focusTag || "").trim().toLowerCase();
      if (!myFocus || !otherFocus || myFocus === otherFocus) {
        return false;
      }
    }
  }

  return true;
}

export function filterEligibleSparksByPrerequisites(sparks: SparkItem[]): SparkItem[] {
  const list = Array.isArray(sparks) ? sparks : [];
  return list.filter((s) => isSparkPrerequisiteMet(s, list));
}

export interface AdvanceFunnelSyncInput {
  funnel: NarrativeFunnelState | undefined;
  sparks: SparkItem[];
  consumedIds: string[];
  /** V5.3.3+ P1: regular sparks confirmed in-progress by Sync (prose started ≠ player invested). */
  inProgressIds?: string[];
  factLine: string;
  factInvolved: string[];
  factEpistemic?: EpistemicType;
  factCertainty?: FactCertainty;
  improvSeed: string;
  sceneShifted: boolean;
  nextStageMode: string;
  floor: number;
  isNewFloorAdvance: boolean;
  /** V5.3.3 sparse semantic player stance (investing / observing / withdrawing / uninvolved). */
  playerStance?: PlayerStance;
  /** V5.3.3 sparse Directed step verdict when mode === "directed". */
  directedStep?: SyncCheckResult["directed_step"];
  /** V5.3.3+ validated next-turn d0_pick_ids used as an order-independent continuity signal when disambiguating parallel sparks. */
  d0PickIds?: string[];
  /** Optional player character name excluded from discriminative entity attribution. */
  playerName?: string;
  hasExplicitDirectorNote?: boolean;
  isManualOverride?: boolean;
}

export interface AdvanceFunnelSyncOutcome {
  funnel: NarrativeFunnelState;
  /** True ONLY on the single turn where Candidate promotes to Converged (one-shot cooldown pierce). */
  convergePierceTriggered: boolean;
  convergePierceReason: string;
  /** True when the player cleanly exited a Converged focus via a safe-exit spark or scene pivot. */
  softExitTriggered: boolean;
  /** Focus label that was exited when `softExitTriggered` is true (used to retire obsolete depth cards). */
  exitedFocus?: string;
  exitedEntities?: string[];
  /** Diagnostic label when a Directed sequence transitioned on this Sync turn. */
  directedTransition?: string;
}

/**
 * Pure deterministic V5.3.2/V5.3.3 funnel transition executed on Sync:
 * - Directed (V5.3.3): runs player-confirmed 2~4 beat lifecycle & autonomous drift governance
 *   (including same-floor Continue idempotency via `lastTransitionFloor`).
 * - Spread -> Candidate -> Converged -> Spread: honors sparse semantic `playerStance` when present.
 */
export function advanceFunnelOnSync(input: AdvanceFunnelSyncInput): AdvanceFunnelSyncOutcome {
  const cur = sanitizeFunnelState(input.funnel);

  // Case 0 (V5.3.3): Active player-confirmed Directed sequence owns the funnel.
  // Evaluated even on same-floor Continue (guarded by `lastTransitionFloor` idempotency inside applyDirectedSyncStep).
  if (cur.mode === "directed" && cur.directed?.status === "active") {
    const dirRes = applyDirectedSyncStep(cur, input.directedStep, {
      floorNow: input.floor,
      hasExplicitDirectorNote: input.hasExplicitDirectorNote,
      nextStageMode: input.nextStageMode as SyncStageMode,
      isManualOverride: input.isManualOverride,
      playerStance: input.playerStance,
      sceneShifted: input.sceneShifted,
    });
    return {
      funnel: dirRes.funnel,
      convergePierceTriggered: false,
      convergePierceReason: "",
      softExitTriggered: false,
      directedTransition: dirRes.transition,
    };
  }

  const consumedSet = new Set(input.consumedIds.map((x) => String(x || "").trim().toLowerCase()));
  const consumedSparks = (input.sparks || []).filter((s) => consumedSet.has(s.id.toLowerCase()));
  const consumedSafeExit = consumedSparks.some((s) => Boolean(s.isSafeExit));
  const consumedPlotSparks = consumedSparks.filter(
    (s) => s.sourceType !== "trace" && !s.isSafeExit
  );
  // Strictly distinguish CURRENT-TURN in_progress_spark_ids reported by Sync from historical `sp.inProgress`
  // leftover on spark objects, so stale inProgress + unrelated investing can NEVER falsely converge.
  const inProgressSet = new Set(
    (input.inProgressIds || []).map((x) => String(x || "").trim().toLowerCase()).filter(Boolean)
  );
  const turnInProgressPlotSparks = (input.sparks || []).filter(
    (s) =>
      s.sourceType !== "trace" &&
      !s.isSafeExit &&
      inProgressSet.has(s.id.toLowerCase())
  );

  const factLine = String(input.factLine || "").trim();
  const improvSeed = String(input.improvSeed || "").trim();
  const factInvolved = Array.isArray(input.factInvolved)
    ? input.factInvolved.map((x) => String(x || "").trim()).filter(Boolean)
    : [];

  // Order-independent disambiguation when multiple parallel plot sparks are reported in the same turn:
  // never let `input.sparks` array order decide player focus or merge parallel sparks into one Candidate.
  const consumedAttr = selectAttributedSparks(consumedPlotSparks, {
    factLine,
    factInvolved,
    allBoxSparks: input.sparks || [],
    d0PickIds: input.d0PickIds,
    playerName: input.playerName,
  });
  const inProgressAttr = selectAttributedSparks(turnInProgressPlotSparks, {
    factLine,
    factInvolved,
    allBoxSparks: input.sparks || [],
    d0PickIds: input.d0PickIds,
    playerName: input.playerName,
  });
  const attributedConsumedPlotSparks = consumedAttr.attributed;
  const attributedInProgressPlotSparks = inProgressAttr.attributed;

  const turnSignalText = [
    factLine,
    improvSeed,
    ...attributedConsumedPlotSparks.map((s) => `${s.focusTag || ""} ${s.onstage_spark}`),
  ]
    .filter(Boolean)
    .join(" ");

  const pushClosed = (
    list: FunnelClosedRecord[] | undefined,
    rec: FunnelClosedRecord
  ): FunnelClosedRecord[] => {
    const next = Array.isArray(list) ? [...list] : [];
    next.push(rec);
    return next.slice(-8);
  };

  // Same-floor Continue/re-run: do not artificially double-increment debounce turns
  if (!input.isNewFloorAdvance) {
    return {
      funnel: cur,
      convergePierceTriggered: false,
      convergePierceReason: "",
      softExitTriggered: false,
    };
  }

  // Case 1: Currently in Converged depth-first exploration
  if (cur.mode === "converged" && cur.converged) {
    const cv = { ...cur.converged };
    // Semantic player stance override (V5.3.3): explicit withdrawal immediately releases Converged
    // without waiting for regex heuristics or 2-box timeout.
    if (input.playerStance === "withdrawing") {
      return {
        funnel: {
          mode: "spread",
          candidate: null,
          converged: null,
          directed: cur.directed ?? null,
          recentClosedFocuses: pushClosed(cur.recentClosedFocuses, {
            focus: cv.focus,
            floor: input.floor,
            outcome: "pivoted",
          }),
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: true,
        exitedFocus: cv.focus,
        exitedEntities: [...cv.entities],
      };
    }
    const sparkMatchesConvergedFocus = (s: SparkItem): boolean =>
      Boolean(s.funnelLayer) ||
      Boolean(s.focusTag && doesFocusMatch(cv.focus, cv.entities, s.focusTag)) ||
      Boolean(s.sourceId && doesFocusMatch(cv.focus, cv.entities, s.sourceId)) ||
      hasSemanticOverlap(cv.focus, cv.entities, s.onstage_spark, []);

    const matchedConvergedSpark = consumedPlotSparks.some(sparkMatchesConvergedFocus);
    const matchedConvergedImprov =
      Boolean(improvSeed) &&
      hasSemanticOverlap(
        cv.focus,
        cv.entities,
        improvSeed,
        factInvolved,
        cv.landedL0Summary ? [cv.landedL0Summary] : [],
        3
      );
    const matchedTurnProse = hasSemanticOverlap(
      cv.focus,
      cv.entities,
      turnSignalText,
      factInvolved,
      cv.landedL0Summary ? [cv.landedL0Summary] : []
    );

    // Player took a safe-exit / breather spark -> smooth soft rebound back to Spread!
    if (consumedSafeExit && !matchedConvergedSpark) {
      return {
        funnel: {
          mode: "spread",
          candidate: null,
          converged: null,
          recentClosedFocuses: pushClosed(cur.recentClosedFocuses, {
            focus: cv.focus,
            floor: input.floor,
            outcome: "pivoted",
          }),
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: true,
        exitedFocus: cv.focus,
        exitedEntities: [...cv.entities],
      };
    }

    // Player shifted scene or explicitly abandoned the converged focus (`scene_shifted: true`):
    // Stay Converged ONLY if this turn produced structured forward continuation on the SAME focus
    // (consumed a converged plot spark or a matching improv_seed — e.g. moving from hall exterior
    // into hall interior while pursuing the arc). Otherwise honor `scene_shifted: true` cleanly
    // even if withdrawal prose still mentions the abandoned location/object ("撤去虚天殿外的隐匿阵，放弃入殿").
    if (input.sceneShifted && !matchedConvergedSpark && !matchedConvergedImprov) {
      return {
        funnel: {
          mode: "spread",
          candidate: null,
          converged: null,
          recentClosedFocuses: pushClosed(cur.recentClosedFocuses, {
            focus: cv.focus,
            floor: input.floor,
            outcome: "pivoted",
          }),
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: true,
        exitedFocus: cv.focus,
        exitedEntities: [...cv.entities],
      };
    }

    const matchedConvergedInProgress =
      input.playerStance === "investing" &&
      turnInProgressPlotSparks.some(sparkMatchesConvergedFocus);

    // Do NOT count NPC/world activity as active player engagement when Sync explicitly reports `uninvolved` or `observing`.
    if (
      (matchedConvergedSpark || matchedConvergedInProgress || matchedTurnProse) &&
      input.playerStance !== "uninvolved" &&
      input.playerStance !== "observing"
    ) {
      cv.lastActiveFloor = input.floor;
      cv.engagedInCurrentBox = true;
      cv.unengagedBoxes = 0;
      if (factInvolved.length > 0) {
        cv.entities = Array.from(new Set([...cv.entities, ...factInvolved])).slice(0, 6);
      }
    }

    return {
      funnel: {
        ...cur,
        mode: "converged",
        converged: cv,
      },
      convergePierceTriggered: false,
      convergePierceReason: "",
      softExitTriggered: false,
    };
  }

  // Case 2: Currently in Sync-local Candidate debounce buffer
  if (cur.mode === "candidate" && cur.candidate) {
    const cand = cur.candidate;
    const isBreatherStage =
      input.nextStageMode === "decelerate" || input.nextStageMode === "climax_blank";

    // Evaluate CURRENT-TURN structured & semantic match BEFORE checking breather decay,
    // so climax_blank / decelerate does NOT wipe backstage focus when the player is actively
    // investing in the same ongoing interaction (onstage yields while backstage retains focus).
    const matchesCandidateSpark = (s: SparkItem): boolean =>
      cand.sourceSparkIds.includes(s.id) ||
      Boolean(
        s.focusTag &&
          hasSemanticOverlap(cand.focus, cand.entities, s.focusTag, [], cand.evidenceExcerpts, 3)
      ) ||
      hasSemanticOverlap(cand.focus, cand.entities, s.onstage_spark, [], cand.evidenceExcerpts, 3);

    const matchedInProgressSparks = attributedInProgressPlotSparks.filter(matchesCandidateSpark);
    const matchedConsumedSparks = attributedConsumedPlotSparks.filter(matchesCandidateSpark);
    const inProgressMatchesCandidate = matchedInProgressSparks.length > 0;
    const rawInProgressMentionsCandidate = turnInProgressPlotSparks.some(matchesCandidateSpark);

    // CRITICAL INVARIANT: prose performing OR unilaterally closing/consuming a spark is NEVER
    // equivalent to confirmed player investment!
    // - When Candidate has no prior confirmed investment (`!cand.hasStructuredHook`), neither
    //   `in_progress` nor `consumed` can confirm investment, increment `engagedTurns`, promote to
    //   Converged, or pierce cooldown unless Sync explicitly confirms `playerStance === "investing"`.
    // - Conversely, an already-confirmed Candidate (`cand.hasStructuredHook === true`) retains its
    //   prior investment evidence even if a single turn omits `player_stance`.
    const consumedWithPlayerInvesting =
      matchedConsumedSparks.length > 0 && input.playerStance === "investing";
    const consumedWithPriorConfirmedHook =
      matchedConsumedSparks.length > 0 &&
      Boolean(cand.hasStructuredHook) &&
      input.playerStance === undefined;
    const inProgressWithPlayerInvesting =
      inProgressMatchesCandidate && input.playerStance === "investing";
    const inProgressHoldWithoutInvesting =
      (inProgressMatchesCandidate && input.playerStance !== "investing") ||
      (inProgressAttr.ambiguous && rawInProgressMentionsCandidate);

    // Only count an improv_seed as structured evidence for THIS Candidate when it actually overlaps this Candidate
    // (prevents an improv_seed about a separate topic B from falsely confirming/promoting Candidate A).
    const improvMatchesCandidate =
      Boolean(improvSeed) &&
      hasSemanticOverlap(
        cand.focus,
        cand.entities,
        improvSeed,
        factInvolved,
        cand.evidenceExcerpts,
        3
      );

    // P1-3 Strict Guard: `cand.sourceSparkIds` tracks identity ONLY, NOT confirmed player investment!
    const hasPreOverlapStructuredBasis =
      Boolean(cand.hasStructuredHook) ||
      consumedWithPlayerInvesting ||
      inProgressWithPlayerInvesting ||
      improvMatchesCandidate ||
      (input.playerStance === "investing" && cand.sourceSparkIds.length > 0);
    const overlapsCandidate =
      matchedConsumedSparks.length > 0 ||
      inProgressWithPlayerInvesting ||
      hasSemanticOverlap(
        cand.focus,
        cand.entities,
        turnSignalText,
        factInvolved,
        cand.evidenceExcerpts,
        hasPreOverlapStructuredBasis ? 3 : 4
      );

    const confirmedByInvesting = input.playerStance === "investing" && overlapsCandidate;
    const hasStructuredSignal =
      Boolean(cand.hasStructuredHook) ||
      consumedWithPlayerInvesting ||
      inProgressWithPlayerInvesting ||
      improvMatchesCandidate ||
      confirmedByInvesting;

    const activeInvestingOnSameFocus =
      consumedWithPlayerInvesting ||
      inProgressWithPlayerInvesting ||
      confirmedByInvesting;

    const isBreatherWithoutHook =
      isBreatherStage &&
      !consumedWithPlayerInvesting &&
      !consumedWithPriorConfirmedHook &&
      !improvMatchesCandidate &&
      !activeInvestingOnSameFocus;

    if (
      input.sceneShifted ||
      consumedSafeExit ||
      isBreatherWithoutHook ||
      input.playerStance === "withdrawing" ||
      input.playerStance === "uninvolved"
    ) {
      return {
        funnel: {
          ...cur,
          mode: "spread",
          candidate: null,
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: false,
      };
    }

    if (inProgressAttr.ambiguous && rawInProgressMentionsCandidate && input.floor > cand.lastActiveFloor) {
      // Multiple parallel sparks are active with ambiguous attribution: keep observing without promoting.
      return {
        funnel: {
          ...cur,
          mode: "candidate",
          candidate: {
            ...cand,
            lastActiveFloor: input.floor,
          },
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: false,
      };
    }

    if (overlapsCandidate && input.floor > cand.lastActiveFloor) {
      // Passive observation NEVER increments engagedTurns, NEVER upgrades hasStructuredHook,
      // and NEVER promotes Candidate -> Converged. If an unconfirmed spark-seeded Candidate's
      // bound spark(s) were unilaterally closed/consumed while the player stayed observing,
      // release cleanly back to Spread rather than keeping an unconfirmed ghost Candidate.
      if (input.playerStance === "observing") {
        const boundSparksAllClosed =
          cand.sourceSparkIds.length > 0 &&
          cand.sourceSparkIds.every((id) => {
            const sp = (input.sparks || []).find((s) => s.id === id);
            return Boolean(sp && sp.status !== "available");
          });
        if (!cand.hasStructuredHook && matchedConsumedSparks.length > 0 && boundSparksAllClosed) {
          return {
            funnel: {
              ...cur,
              mode: "spread",
              candidate: null,
            },
            convergePierceTriggered: false,
            convergePierceReason: "",
            softExitTriggered: false,
          };
        }
        return {
          funnel: {
            ...cur,
            mode: "candidate",
            candidate: {
              ...cand,
              lastActiveFloor: input.floor,
            },
          },
          convergePierceTriggered: false,
          convergePierceReason: "",
          softExitTriggered: false,
        };
      }

      // If Candidate was seeded from a spark card without confirmed investment yet, AND this turn ALSO lacks
      // confirmed investing or matching improv_seed (even if the spark was consumed or repeated with omitted/invalid
      // player_stance), stay in unconfirmed Candidate observation without incrementing engagedTurns, flipping
      // hasStructuredHook, promoting, or piercing cooldown.
      const unconfirmedSparkRepetition =
        cand.sourceSparkIds.length > 0 &&
        !cand.hasStructuredHook &&
        !consumedWithPlayerInvesting &&
        !improvMatchesCandidate &&
        input.playerStance !== "investing";
      if (unconfirmedSparkRepetition) {
        return {
          funnel: {
            ...cur,
            mode: "candidate",
            candidate: {
              ...cand,
              lastActiveFloor: input.floor,
            },
          },
          convergePierceTriggered: false,
          convergePierceReason: "",
          softExitTriggered: false,
        };
      }

      const nextTurns = cand.engagedTurns + 1;
      const mergedEntities = Array.from(new Set([...cand.entities, ...factInvolved])).slice(0, 6);
      const mergedExcerpts = [
        ...cand.evidenceExcerpts,
        ...(factLine ? [`F${input.floor}: ${factLine.slice(0, 110)}`] : []),
      ].slice(-4);
      const mergedSourceSparkIds = Array.from(
        new Set([
          ...cand.sourceSparkIds,
          ...matchedConsumedSparks.map((s) => s.id),
          ...(inProgressWithPlayerInvesting ? matchedInProgressSparks.map((s) => s.id) : []),
        ])
      ).slice(-4);

      // During climax_blank / decelerate without explicit investing consumption or matching improv_seed:
      // let onstage yield cleanly while preserving backstage Candidate focus & progress without firing
      // an eager cooldown-piercing Brain wake mid-breather.
      const improvUnlocksBreather =
        Boolean(improvSeed) && (cand.sourceSparkIds.length === 0 || improvMatchesCandidate);
      const holdFocusDuringBreather =
        isBreatherStage &&
        !consumedWithPlayerInvesting &&
        !improvUnlocksBreather &&
        (activeInvestingOnSameFocus || consumedWithPriorConfirmedHook);

      // Semantic guard: passive `observing` and unconfirmed spark turns already returned early above;
      // similarly, if the ONLY structured signal this turn is `in_progress`, require explicit `playerStance === "investing"`.
      const promotedByInProgressOnly =
        !consumedWithPlayerInvesting && !improvMatchesCandidate && inProgressMatchesCandidate;
      const canPromote =
        !holdFocusDuringBreather &&
        nextTurns >= 2 &&
        hasStructuredSignal &&
        (!promotedByInProgressOnly || input.playerStance === "investing");
      if (canPromote) {
        // Promote Candidate -> Converged with Anti-Rewind L0 acknowledgment + one-shot pierce!
        const landedSummary = mergedExcerpts.join("；").slice(0, 260) || `已围绕「${cand.focus}」连续实质推进两轮`;
        const landedFloors = Array.from(new Set([cand.originFloor, input.floor])).sort((a, b) => a - b);
        return {
          funnel: {
            mode: "converged",
            candidate: null,
            converged: {
              focus: cand.focus,
              entities: mergedEntities,
              enteredFloor: input.floor,
              lastActiveFloor: input.floor,
              landedL0Summary: landedSummary,
              landedL0Floors: landedFloors,
              unengagedBoxes: 0,
              engagedInCurrentBox: true,
              pierceConsumed: false,
            },
            directed: cur.directed ?? null,
            recentClosedFocuses: cur.recentClosedFocuses || [],
          },
          convergePierceTriggered: true,
          convergePierceReason: `玩家已围绕「${cand.focus}」连续实质投入（F${cand.originFloor}→F${input.floor}），自然收束纵深并首次穿盾唤醒总编剧`,
          softExitTriggered: false,
        };
      }

      return {
        funnel: {
          ...cur,
          mode: "candidate",
          candidate: {
            ...cand,
            entities: mergedEntities,
            lastActiveFloor: input.floor,
            engagedTurns: nextTurns,
            evidenceExcerpts: mergedExcerpts,
            sourceSparkIds: mergedSourceSparkIds,
            hasStructuredHook: hasStructuredSignal,
          },
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: false,
      };
    }

    // Hold Candidate without incrementing engagedTurns or promoting when the card is merely in-progress
    // without confirmed player investment (prevents Case B oscillation while honoring prose != player invested).
    if (inProgressHoldWithoutInvesting && input.floor > cand.lastActiveFloor) {
      return {
        funnel: {
          ...cur,
          mode: "candidate",
          candidate: {
            ...cand,
            lastActiveFloor: input.floor,
          },
        },
        convergePierceTriggered: false,
        convergePierceReason: "",
        softExitTriggered: false,
      };
    }

    // Player shifted away on the next turn -> silent decay to Spread (ZERO Brain cost, ZERO lock-in!)
    // If they actively engaged a DIFFERENT unambiguous plot spark, in-progress spark, or improv seed, start a fresh Candidate for that instead.
    if (
      attributedConsumedPlotSparks.length > 0 ||
      Boolean(improvSeed) ||
      (attributedInProgressPlotSparks.length > 0 && !isBreatherStage)
    ) {
      const nextFocus = deriveFocusLabel(
        attributedConsumedPlotSparks,
        factInvolved,
        improvSeed,
        factLine,
        attributedInProgressPlotSparks
      );
      if (nextFocus) {
        const nextSourceIds = Array.from(
          new Set(
            attributedConsumedPlotSparks.length > 0
              ? attributedConsumedPlotSparks.map((s) => s.id)
              : attributedInProgressPlotSparks.map((s) => s.id)
          )
        ).slice(-4);
        // Unilateral consumption or prose opening without explicit `investing` records spark identity
        // in `sourceSparkIds` while keeping `hasStructuredHook = false` (never pre-confirming investment).
        const nextHasStructuredHook =
          input.playerStance !== "observing" &&
          (Boolean(improvSeed) ||
            ((attributedConsumedPlotSparks.length > 0 ||
              attributedInProgressPlotSparks.length > 0) &&
              input.playerStance === "investing"));
        return {
          funnel: {
            ...cur,
            mode: "candidate",
            candidate: {
              focus: nextFocus,
              entities: factInvolved.slice(0, 6),
              originFloor: input.floor,
              lastActiveFloor: input.floor,
              engagedTurns: 1,
              evidenceExcerpts: factLine ? [`F${input.floor}: ${factLine.slice(0, 110)}`] : [],
              sourceSparkIds: nextSourceIds,
              hasStructuredHook: nextHasStructuredHook,
            },
          },
          convergePierceTriggered: false,
          convergePierceReason: "",
          softExitTriggered: false,
        };
      }
    }

    return {
      funnel: {
        ...cur,
        mode: "spread",
        candidate: null,
      },
      convergePierceTriggered: false,
      convergePierceReason: "",
      softExitTriggered: false,
    };
  }

  // Case 3: Currently in Spread (breadth-first opening)
  if (
    cur.mode === "spread" &&
    !input.sceneShifted &&
    !consumedSafeExit &&
    input.playerStance !== "withdrawing" &&
    input.playerStance !== "uninvolved"
  ) {
    // Unconfirmed rumors, speculations, or unexecuted plans MUST NOT seed a free-text Candidate
    // without an explicit player spark or improv_seed (world activity != player participation).
    const isConfirmedGroundedTurn =
      (!input.factEpistemic || input.factEpistemic === "fact" || input.factEpistemic === "belief") &&
      input.factCertainty !== "uncertain";
    const isBreatherStage =
      input.nextStageMode === "climax_blank" || input.nextStageMode === "decelerate";

    // When multiple parallel sparks opened/consumed simultaneously with ambiguous evidence (and no improv_seed),
    // stay in Spread observing rather than letting array order decide player interest.
    const blockedByAmbiguousParallelSparks =
      !improvSeed &&
      ((consumedPlotSparks.length > 1 && consumedAttr.ambiguous) ||
        (consumedPlotSparks.length === 0 &&
          turnInProgressPlotSparks.length > 1 &&
          inProgressAttr.ambiguous));

    const hasInProgressOpenHook =
      attributedInProgressPlotSparks.length > 0 &&
      (!isBreatherStage || input.playerStance === "investing");
    const hasSubstantiveHook =
      !blockedByAmbiguousParallelSparks &&
      (attributedConsumedPlotSparks.length > 0 ||
        Boolean(improvSeed) ||
        hasInProgressOpenHook ||
        (consumedPlotSparks.length === 0 &&
          turnInProgressPlotSparks.length === 0 &&
          isConfirmedGroundedTurn &&
          factInvolved.length > 0 &&
          factLine.length >= 12 &&
          !isBreatherStage));

    if (hasSubstantiveHook) {
      const nextFocus = deriveFocusLabel(
        attributedConsumedPlotSparks,
        factInvolved,
        improvSeed,
        factLine,
        attributedInProgressPlotSparks
      );
      if (nextFocus) {
        const sourceSparkIds = Array.from(
          new Set(
            attributedConsumedPlotSparks.length > 0
              ? attributedConsumedPlotSparks.map((s) => s.id)
              : attributedInProgressPlotSparks.map((s) => s.id)
          )
        ).slice(-4);
        // Unilateral consumption or prose opening from Spread (where player_stance is omitted or observing)
        // records spark identity in `sourceSparkIds` while keeping `hasStructuredHook = false` so the
        // next turn does NOT inherit unconfirmed investment proof.
        const hasStructuredHook =
          input.playerStance !== "observing" &&
          (Boolean(improvSeed) ||
            ((attributedConsumedPlotSparks.length > 0 ||
              attributedInProgressPlotSparks.length > 0) &&
              input.playerStance === "investing"));
        return {
          funnel: {
            ...cur,
            mode: "candidate",
            candidate: {
              focus: nextFocus,
              entities: factInvolved.slice(0, 6),
              originFloor: input.floor,
              lastActiveFloor: input.floor,
              engagedTurns: 1,
              evidenceExcerpts: factLine ? [`F${input.floor}: ${factLine.slice(0, 110)}`] : [],
              sourceSparkIds,
              hasStructuredHook,
            },
          },
          convergePierceTriggered: false,
          convergePierceReason: "",
          softExitTriggered: false,
        };
      }
    }
  }

  return {
    funnel: cur,
    convergePierceTriggered: false,
    convergePierceReason: "",
    softExitTriggered: false,
  };
}

/**
 * Reconciles funnel state when Brain merges a new box:
 * - Honors Brain's explicit `- [聚焦状态]` directive (`spread` / `abort` / `converge`).
 * - Enforces the Anti-Sunk-Cost Painless Abortion Valve: if 2 consecutive Brain boxes pass in
 *   `Converged` without player engagement (`unengagedBoxes >= 2`), automatically dissolves back
 *   to `Spread` and logs `outcome: "aborted"`.
 * - Marks `pierceConsumed = true` once Brain responds to the convergence wake.
 */
export interface ReconcileFunnelEvidence {
  recentFacts?: LedgerFactRecord[];
  consumedSparks?: SparkItem[];
}

export function reconcileFunnelOnBrainMerge(
  currentFunnel: NarrativeFunnelState | undefined,
  directive: BrainUpdatePayload["funnel_directive"],
  floor: number,
  isInit: boolean,
  evidence?: ReconcileFunnelEvidence
): NarrativeFunnelState {
  const cur = sanitizeFunnelState(currentFunnel);
  const pushClosed = (rec: FunnelClosedRecord): FunnelClosedRecord[] => {
    const next = Array.isArray(cur.recentClosedFocuses) ? [...cur.recentClosedFocuses] : [];
    next.push(rec);
    return next.slice(-8);
  };

  if (isInit) {
    if (directive && directive.action === "converge" && directive.focus?.trim()) {
      return {
        mode: "converged",
        candidate: null,
        converged: {
          focus: directive.focus.trim().slice(0, 80),
          entities: [],
          enteredFloor: floor,
          lastActiveFloor: floor,
          landedL0Summary: directive.reason?.trim().slice(0, 260) || "",
          landedL0Floors: [floor],
          unengagedBoxes: 0,
          engagedInCurrentBox: false,
          pierceConsumed: true,
        },
        directed: null,
        recentClosedFocuses: cur.recentClosedFocuses || [],
      };
    }
    return createDefaultFunnelState();
  }

  // V5.3.3 protection: Brain periodic box refresh MUST NEVER delete, overwrite, or hijack an
  // active player-confirmed Directed sequence.
  if (cur.mode === "directed" && cur.directed?.status === "active") {
    return cur;
  }

  if (directive) {
    if (directive.action === "spread" || directive.action === "abort") {
      const closedFocus =
        cur.converged?.focus || directive.focus?.trim() || cur.candidate?.focus || "";
      return {
        mode: "spread",
        candidate: null,
        converged: null,
        directed: cur.directed ?? null,
        recentClosedFocuses: closedFocus
          ? pushClosed({
              focus: closedFocus,
              floor,
              outcome: directive.action === "abort" ? "aborted" : "paid_off",
            })
          : cur.recentClosedFocuses || [],
      };
    }
    if (directive.action === "converge" && directive.focus?.trim()) {
      const focusName = directive.focus.trim().slice(0, 80);
      const keepSame = Boolean(
        cur.converged &&
          (cur.converged.focus.trim().toLowerCase() === focusName.toLowerCase() ||
            hasSemanticOverlap(
              cur.converged.focus,
              cur.converged.entities,
              focusName,
              [],
              cur.converged.landedL0Summary ? [cur.converged.landedL0Summary] : [],
              3
            ))
      );
      if (keepSame && cur.converged) {
        // Brain repeating `- [聚焦状态] 收束｜原焦点` MUST NOT bypass TS-authoritative player engagement tracking
        // or reset `unengagedBoxes` (prevents sunk-cost lock-in when the player is ignoring the arc).
        const cv = { ...cur.converged };
        if (!cv.pierceConsumed) {
          cv.pierceConsumed = true;
          cv.engagedInCurrentBox = false;
          cv.unengagedBoxes = 0;
          return { ...cur, mode: "converged", converged: cv };
        }
        const nextUnengaged = cv.engagedInCurrentBox ? 0 : cv.unengagedBoxes + 1;
        if (nextUnengaged >= 2) {
          return {
            mode: "spread",
            candidate: null,
            converged: null,
            recentClosedFocuses: pushClosed({
              focus: cv.focus,
              floor,
              outcome: "aborted",
            }),
          };
        }
        cv.unengagedBoxes = nextUnengaged;
        cv.engagedInCurrentBox = false;
        return { ...cur, mode: "converged", converged: cv };
      }

      // P1-3 (V5.3.2 Final Seal): Decouple world activity from player participation.
      // Prevent Brain from unilaterally re-activating a recently aborted/pivoted focus across ALL
      // non-same-focus states (both `spread` AND unrelated `candidate`, e.g. chatting with family).
      // NPC rumors/hypotheses, offstage world facts, or 1-turn abandonment/destruction facts MUST NOT
      // count as player re-engagement. Only positive post-exit player funnel evidence unlocks return:
      // 1) a consumed plot spark bound to `focusName` minted after exit, OR
      // 2) a post-exit `candidate` matching `focusName` backed by a structured hook or >= 2 engaged turns.
      const latestClosedMatch = [...(cur.recentClosedFocuses || [])]
        .reverse()
        .find(
          (rec) =>
            rec.focus.trim().toLowerCase() === focusName.toLowerCase() ||
            hasSemanticOverlap(rec.focus, [], focusName, [], [], 3)
        );
      if (
        latestClosedMatch &&
        (latestClosedMatch.outcome === "aborted" || latestClosedMatch.outcome === "pivoted")
      ) {
        const hasPostExitSpark = (evidence?.consumedSparks || []).some(
          (sp) =>
            sp.status === "consumed" &&
            (sp.createdFloor || 0) > latestClosedMatch.floor &&
            isSparkBoundToFocus(sp, focusName, [])
        );
        const hasPostExitMatchingCandidate = Boolean(
          cur.mode === "candidate" &&
            cur.candidate &&
            cur.candidate.originFloor > latestClosedMatch.floor &&
            (Boolean(cur.candidate.hasStructuredHook) || cur.candidate.engagedTurns >= 2) &&
            (cur.candidate.focus.trim().toLowerCase() === focusName.toLowerCase() ||
              hasSemanticOverlap(
                focusName,
                [],
                cur.candidate.focus,
                cur.candidate.entities,
                [],
                3
              ) ||
              hasSemanticOverlap(
                focusName,
                [],
                cur.candidate.evidenceExcerpts.join(" "),
                cur.candidate.entities,
                [],
                3
              ))
        );
        if (!hasPostExitSpark && !hasPostExitMatchingCandidate) {
          return cur;
        }
      }

      return {
        mode: "converged",
        candidate: null,
        converged: {
          focus: focusName,
          entities: [],
          enteredFloor: floor,
          lastActiveFloor: floor,
          landedL0Summary: directive.reason?.trim().slice(0, 260) || "",
          landedL0Floors: [floor],
          unengagedBoxes: 0,
          engagedInCurrentBox: false,
          pierceConsumed: true,
        },
        recentClosedFocuses: cur.recentClosedFocuses || [],
      };
    }
  }

  // Automatic Anti-Sunk-Cost Painless Abortion check on Brain Tick while in Converged
  if (cur.mode === "converged" && cur.converged) {
    const cv = { ...cur.converged };
    if (!cv.pierceConsumed) {
      // First Brain box built right after Candidate -> Converged promotion
      cv.pierceConsumed = true;
      cv.engagedInCurrentBox = false;
      cv.unengagedBoxes = 0;
      return { ...cur, mode: "converged", converged: cv };
    }
    const nextUnengaged = cv.engagedInCurrentBox ? 0 : cv.unengagedBoxes + 1;
    if (nextUnengaged >= 2) {
      return {
        mode: "spread",
        candidate: null,
        converged: null,
        recentClosedFocuses: pushClosed({
          focus: cv.focus,
          floor,
          outcome: "aborted",
        }),
      };
    }
    cv.unengagedBoxes = nextUnengaged;
    cv.engagedInCurrentBox = false;
    return { ...cur, mode: "converged", converged: cv };
  }

  return cur;
}

/**
 * Applies Brain's legislative `- [伏笔回收]` directives to `plantedTraces`,
 * transitioning matched traces to `status: "paid_off"` while preserving complete history.
 * Uses strict disambiguation: unique TR_ID > unique exact focus > unique fuzzy match.
 * Ambiguous fuzzy queries (>1 candidate) are intentionally skipped to prevent false multi-payoffs.
 */
export function applyTracePayoffs(
  plantedTraces: PlantedTraceRecord[] | undefined,
  payoffs: BrainUpdatePayload["trace_payoffs"],
  floor: number
): PlantedTraceRecord[] {
  const list = Array.isArray(plantedTraces) ? plantedTraces.map((p) => ({ ...p })) : [];
  if (!Array.isArray(payoffs) || payoffs.length === 0 || list.length === 0) return list;

  for (const po of payoffs) {
    if (!po || typeof po.note !== "string" || !po.note.trim()) continue;
    const targetId = typeof po.id === "string" ? po.id.trim().toLowerCase() : "";
    const targetFocus = typeof po.focus === "string" ? po.focus.trim().toLowerCase() : "";
    const note = po.note.trim().slice(0, 160);
    const activeTraces = list.filter((tr) => tr.status !== "paid_off" && tr.status !== "retired");
    if (activeTraces.length === 0) break;

    let chosen: PlantedTraceRecord | null = null;

    // Priority 1: Unique TR_ID exact match
    if (targetId) {
      chosen = activeTraces.find((tr) => tr.id.trim().toLowerCase() === targetId) || null;
    }

    // Priority 2: Unique exact focus match; Priority 3: Fuzzy substring ONLY when uniquely matching 1 trace
    const query = targetFocus || targetId;
    if (!chosen && query) {
      const exactMatches = activeTraces.filter(
        (tr) => tr.focus.trim().toLowerCase() === query
      );
      if (exactMatches.length === 1) {
        chosen = exactMatches[0];
      } else if (exactMatches.length === 0) {
        const fuzzyMatches = activeTraces.filter((tr) => {
          const f = tr.focus.trim().toLowerCase();
          const e = tr.echo.trim().toLowerCase();
          const archivedProse = Array.isArray(tr.proseRefs)
            ? tr.proseRefs.map((r) => r.excerpt).join(" ").toLowerCase()
            : "";
          return (
            (f.length >= 2 && (f.includes(query) || query.includes(f))) ||
            (query.length >= 2 && (e.includes(query) || archivedProse.includes(query)))
          );
        });
        if (fuzzyMatches.length === 1) {
          chosen = fuzzyMatches[0];
        }
      }
    }

    if (chosen) {
      chosen.status = "paid_off";
      chosen.payoffFloor = floor;
      chosen.payoffNote = note;
    }
  }
  return list;
}

export interface TailConditionalOperatorLens {
  id: ConditionalOperatorId;
  title: string;
  prompt: string;
}

export interface TailConditionalOperatorOptions {
  isInit?: boolean;
  isRejected?: boolean;
  hasImprovSeeds?: boolean;
  narrativeProfile?: NarrativeProfile | null;
  hasWorldbook?: boolean;
}

/**
 * V5.3.2 / V5.4 Brain Tail Recency Conditional Operator Slot:
 * Deterministically selects AT MOST 2 compact, plain-language interrogative director lenses
 * to mount in Segment 5 (after recent prose) without busting Segments 1-3 KV prefix cache.
 * Strictly obeys DOC Red Line 6: zero abstract jargon, zero Table-B trope lists.
 */
export function selectTailConditionalOperators(
  state: NdeV5State,
  currentFloor: number,
  options?: TailConditionalOperatorOptions
): TailConditionalOperatorLens[] {
  const lenses: TailConditionalOperatorLens[] = [];
  const funnel = sanitizeFunnelState(state.macro.funnel);
  const phase = state.macro.arcWave.tidalPhase;
  const plantedTraces = Array.isArray(state.macro.plantedTraces) ? state.macro.plantedTraces : [];
  const matureUnpaidTraces = plantedTraces.filter(
    (p) =>
      p.status !== "paid_off" &&
      p.status !== "retired" &&
      !(p.provenanceVersion === 2 && p.provenanceStatus === "prose_unavailable") &&
      currentFloor - (p.floor || 0) >= 6
  );
  const readyClocks = (state.macro.clocks || []).filter((c) => c.status === "ready");
  const readyEventPressureClocks = readyClocks.filter(
    (c) => resolveClockKind(c) === "event_pressure"
  );
  const activeClocks = (state.macro.clocks || []).filter(
    (c) => c.status === "ticking" || c.status === "ready"
  );
  const activeHardLedgers = (state.macro.hardLedgers || []).filter(
    (l) => l && l.status === "active"
  );
  const activeRelNotes = (state.macro.relationNotes || []).filter((n) => n.status === "active");
  const dormantFacts: LedgerFactRecord[] = Array.isArray(state.macro.dormantFacts)
    ? state.macro.dormantFacts
    : [];
  const volStart =
    typeof state.macro.volumeStartFloor === "number" && state.macro.volumeStartFloor >= 0
      ? state.macro.volumeStartFloor
      : Math.max(0, state.macro.initializedAtFloor);
  const volElapsed = Math.max(0, currentFloor - volStart);

  const recentTension = (state.micro.tensionHistory || []).slice(-3);
  const latestTension = recentTension[recentTension.length - 1];
  // Separate confrontational conflict tension from emotional/intimate/aftermath intensity:
  // `friction`/`peak` with `mood === "intimate"` or `"aftermath"` reflects emotional density, NOT conflict stakes.
  const hasConflictTension = recentTension.some(
    (t) =>
      t.mood === "conflict" ||
      ((t.level === "friction" || t.level === "peak") &&
        t.mood !== "intimate" &&
        t.mood !== "aftermath")
  );
  const hasAftermathMood = latestTension?.mood === "aftermath";
  const isCalmNonConflictTension =
    recentTension.length > 0 &&
    recentTension.every((t) => t.level === "calm" && t.mood !== "conflict");
  const isCalmDailyContext =
    isCalmNonConflictTension ||
    (recentTension.length === 0 &&
      (phase === "seeding" ||
        options?.narrativeProfile?.tone === "slow_healing" ||
        options?.narrativeProfile?.tone === "light_humor"));
  // Separate adversarial/high-stakes user preferences from social/relationship texture preferences:
  // `social_depth` (人物关系与组织人情) does NOT imply adversarial multiparty plotting and must not suppress C03 in calm daily saves.
  const hasAdversarialProfile = Boolean(
    options?.narrativeProfile?.focuses?.includes("scheme_tactics") ||
      options?.narrativeProfile?.tone === "dark_pressure"
  );
  const latestClosedFocus = (funnel.recentClosedFocuses || []).at(-1);
  const hasRecentPivot = Boolean(
    state.micro.pendingTopologyChange ||
      state.micro.staleOnstageDirection ||
      (latestClosedFocus &&
        currentFloor - latestClosedFocus.floor <= 4 &&
        (latestClosedFocus.outcome === "pivoted" || latestClosedFocus.outcome === "aborted"))
  );

  // 0a. Rejected Replan Breakout Lens (highest priority when breaking out of a rejected draft)
  if (options?.isRejected) {
    lenses.push({
      id: "C02_REJECTED_BREAKOUT",
      title: "破案换路追问",
      prompt:
        "旧草案究竟卡在方向乏味、越权代决，还是人物失真？如果把发起方、互动方式或当下最值得体验的切面整个换掉，哪一个完全不同的新局面能既避开旧病灶、又立刻让眼前这一拍活起来？",
    });
  }

  // 0b. Cold-Start Opening Lens (Init only: proactively ignite early character charm & playable experience)
  // NOTE: Never mount C04_MULTIPARTY_STAKES merely because an ordinary save has a worldbook or social_depth!
  if (options?.isInit) {
    lenses.push({
      id: "C01_OPENING_SPARK",
      title: "开局立人设与体验点火",
      prompt:
        "新档不必等几十轮才出彩：眼下角色设定、世界土壤与开局实况里，哪一个只属于眼前人物的生活重心、做事标准、具体偏好、手头小事或待解好奇，能借真实选择与自然互动（而非硬演性格标签或替玩家编造过往与情感），立刻长出让玩家愿意接招、试探或同行的鲜活首幕？同时审视：开局这一刻更适合主动抛出一拍有生命力的桥段，还是先留出干净自在的相处与观察空间？",
    });
    if (lenses.length < 2 && (activeHardLedgers.length > 0 || hasAdversarialProfile)) {
      lenses.push({
        id: "C04_MULTIPARTY_STAKES",
        title: "初局多方与世界玩点",
        prompt:
          "先核对眼下世界土壤与设定里是否真存在多方利益牵动、职责交错或信息差（若其实只是平实生活或单线初遇，或立场一致的善意相处，直接按原样展开，绝不硬造阴谋与对立）；若确有多方运转，哪些只需在后台立住暗流、哪一处小渗漏适合在不喧宾夺主的前提下埋下首轮可探的钩子？",
      });
    }
    return lenses.slice(0, 2);
  }

  // 1. Converged Depth & Anti-Rewind Lens (highest priority whenever actively converged)
  if (lenses.length < 2 && funnel.mode === "converged" && funnel.converged) {
    const cv = funnel.converged;
    lenses.push({
      id: "A09_CONVERGE_DEPTH",
      title: `主轴展开与防倒带（当前聚焦：${cv.focus}）`,
      prompt: `玩家已围绕「${cv.focus}」连续实质推进（已落地 L0：${cv.landedL0Summary || "前两轮已演完"}），切忌重演已发生的铺垫或只做同场景表层换皮，也不要为了刻意“换节奏”打断玩家依然投入的戏。请追问：顺着玩家真实选择往下走，哪一层更深的关系变化、新筹码结构、人物未露侧面或意外后果正要浮出水面？盒内主轴切口可按剧情价值自然选用纵向深化（存在明确先后前置时才用 [L1]/[L2]/[L3] 与 [前置：L1] 标出层级）、围绕当前选择的多向横向分支，或按需保留少量有价值的平行方向与它们组合，绝不把普通互动强行扭成恋爱锁线或大阴谋；同时按需留出标 [退路] 的低重力换气/转场空间（不设死板条数配额），若玩家换方式推进、提前解决或抽身，请分清哪些底层动机与现实约束仍在、哪些旧载体或安排已随前提消失，顺势承接或体面松手。`,
    });
  }

  // 2. Pivot / Topology Drift / Fresh Improv Reframe Lens (explicitly allows null premise: not every shift is a pivot)
  if (lenses.length < 2 && (hasRecentPivot || options?.hasImprovSeeds)) {
    lenses.push({
      id: "C05_PIVOT_REFRAME",
      title: "转向承接与旧案重估",
      prompt:
        "先判断：眼下的场景变动或正文新冒出的即兴细节，究竟说明玩家已经转向、改换做法、提前解决旧题或长出了更有潜力的新方向，还是只是原线里的顺手插曲与自然延续？若旧前提已经变化或出现更有生命力的新动向，请分清哪些底层人物动机与现实约束依然成立、哪些旧安排已随前提失效而应体面退场，果断让位重编而不硬护旧案或强造替代巧合；若并非真正改道，就按原脉络顺推，不必强行另起炉灶。",
    });
  }

  // 3. Multi-Party Stakes / Active Ledgers / Conflict-Backed Clocks Lens
  // Cross-genre structural guard: intensity, intimate mood, and social_depth alone NEVER prove multiparty stakes;
  // an ordinary objective_deadline clock only signals multiparty stakes when backed by genuine conflict or adversarial world state.
  const hasGenuineMultiPartySignal = Boolean(
    activeHardLedgers.length > 0 ||
      readyEventPressureClocks.length > 0 ||
      (activeClocks.length > 0 && hasAdversarialProfile) ||
      (readyClocks.length > 0 && hasConflictTension)
  );
  if (lenses.length < 2 && hasGenuineMultiPartySignal) {
    lenses.push({
      id: "C04_MULTIPARTY_STAKES",
      title: "多方利益与筹码纵深",
      prompt:
        "先核对眼下是否真存在多方利益拉扯、职责碰撞或信息差博弈（若其实只是立场一致的顺畅合作、单纯善意或平静日常，按原样展开即可，绝不硬造阴谋或反派）；若确有多方牵动，再追问：各方哪怕并无敌意，各自合理的行动、信息盲区与现实掣肘会共同造成怎样的合作、摩擦或无一方完整策划过的局势？除了正面对峙，有没有更贴合各方处境的局部交换口、次生后果或信息落差，把真正的取舍权交到玩家手里？",
    });
  }

  // 4. Aftermath & Mature Foreshadowing Payoff Lens
  // Strictly separates "already substantively landed in prose -> - [伏笔回收]" from "preparing future echo / object reappearance".
  // Intimate friction/peak with an ordinary objective_deadline clock does NOT falsely trigger crisis aftermath.
  const hasGenuineAftermathSignal = Boolean(
    phase === "aftermath" ||
      hasAftermathMood ||
      matureUnpaidTraces.length > 0 ||
      (phase === "peak" && (hasConflictTension || activeHardLedgers.length > 0)) ||
      readyEventPressureClocks.length > 0 ||
      (readyClocks.length > 0 && (hasConflictTension || activeHardLedgers.length > 0))
  );
  if (lenses.length < 2 && hasGenuineAftermathSignal) {
    const hasV2MatureTrace = matureUnpaidTraces.some((p) => p.provenanceVersion === 2);
    const matureHint =
      matureUnpaidTraces.length > 0
        ? hasV2MatureTrace
          ? `当前有 ${matureUnpaidTraces.length} 条早年已核销微痕索引（如 F${matureUnpaidTraces[0].floor}「${matureUnpaidTraces[0].focus}」）进入回查窗：请先核对④中对应楼层原始正文留档确认早年正文究竟写出了什么（切口核销不等于原案成立，当年未写或被否定者切勿硬按原案回收）；确有已在正文落下的有效细节且在近轮**实质兑现**时，才在后台写 \`- [伏笔回收] 焦点｜回收结果\`（单纯物件重现或准备下轮再提都不算回收）；其余未兑现有效细节若顺路可准备自然呼应载体，不顺路就继续静置不硬凑。`
          : `当前有 ${matureUnpaidTraces.length} 条早年历史微痕记录（如 F${matureUnpaidTraces[0].floor}「${matureUnpaidTraces[0].focus}」）进入自然回响窗：先核对前情并确认是否已有某条微痕的悬念、情感呼应或因果作用在近轮正文里**实质兑现**（仅当已在正文实质兑现时，才在后台写 \`- [伏笔回收] 焦点｜回收结果\`；单纯物件重现或准备下轮再提都不算回收）；其余未兑现微痕若顺路可准备自然呼应载体（同一旧物在新阶段也可改变含义继续保留），不顺路就继续静置不硬凑。`
        : "若眼前刚经历实质风波或关键节点临近，玩家和角色最需要消化哪一笔实在代价与情绪余震，而非仓促跳进毫无关联的新危机？（若并无实质余波待消化，照常推进即可，不硬造沉重感。）";
    lenses.push({
      id: "A03_AFTERMATH_PAYOFF",
      title: "因果余波与旧痕回收",
      prompt: `${matureHint}每场真正落幕的风波都在关系分寸、手头筹码或冷库事实里留下实在痕迹，让旧决定在后文作数。`,
    });
  }

  // 5. Daily / Calm Low-Conflict Texture Lens
  // Calm daily saves (even with an ordinary objective_deadline clock OR social_depth enabled) retain C03_DAILY_TEXTURE.
  // High-intensity intimate turns (`friction`/`peak` + `intimate`) are NOT forced into C03 either.
  if (
    lenses.length < 2 &&
    activeHardLedgers.length === 0 &&
    !hasConflictTension &&
    !hasAdversarialProfile &&
    isCalmDailyContext
  ) {
    lenses.push({
      id: "C03_DAILY_TEXTURE",
      title: "无外冲突日常与留白质地",
      prompt:
        "眼下未必需要外部风波或人为反派：人物顺着自己的生活重心、做事标准、生活品味、小习惯与双方已经长出的相处方式，能不能自发带出一段单凭当下本身就完整成立的鲜活互动（不必强求每场日常都留下伏笔或关系剧变）？同时自问：此刻是轻抛一个有生命力的小主动更佳，还是克制留白、顺着自然收束边界让双方安稳呼吸更有价值？",
    });
  }

  // 6. Non-Offsetting Behavioral Boundary & Experience-Driven Continuity Lens
  if (lenses.length < 2 && (activeRelNotes.length > 0 || volElapsed >= 8)) {
    lenses.push({
      id: "A04_SCAR_BOUNDARY",
      title: "行为分寸与旧痕留存",
      prompt:
        "回头看走过的经历：过往刻下的戒心、默契、代价与称谓/权限变化不会凭空清零；哪一段真实经历悄悄改变了角色此刻看人、下判断或出手的尺度与可能选项，又有哪些旧习惯与保留依然没变？（若并无新变化，保持既有自然分寸即可，不必为了显演变而硬写态度突变。）",
    });
  }

  // 7. Delayed Offstage Group Echo Lens
  if (lenses.length < 2 && (dormantFacts.length >= 3 || activeClocks.length >= 2)) {
    lenses.push({
      id: "A06_GROUP_ECHO",
      title: "场外群像与延迟回响",
      prompt:
        "检查休眠冷库与活跃态势时钟：按各角色/势力各自真正知情的拼图（切勿把异地秘密当公开情报）推演他们在玩家暂未参与时，哪些事按现实条件继续推进、哪些因缺少条件自然停留、哪些机会已变化或失效；是否确有一桩顺理成章的场外涟漪或早期冷事实适合自然传回？（若暂无顺路回响或眼前正宜专注当下，留在后台静置即可，不强行串联。）",
    });
  }

  return lenses.slice(0, 2);
}

export function formatTailConditionalOperatorsSection(
  state: NdeV5State,
  currentFloor: number,
  options?: TailConditionalOperatorOptions
): string {
  const lenses = selectTailConditionalOperators(state, currentFloor, options);
  if (lenses.length === 0) return "";
  const lines = [
    "<conditional_director_lenses>",
    "（按当前盘面自动挂载的 1~2 枚局内聚焦透镜；贴合时自然借力，不合则略，绝不强行打卡）",
    ...lenses.map((l) => `- 【${l.title}】${l.prompt}`),
    "</conditional_director_lenses>",
  ];
  return `\n${lines.join("\n")}`;
}

export function formatFunnelBoardSummary(funnel: NarrativeFunnelState | undefined): {
  modeLabel: string;
  detail: string;
} {
  const safe = sanitizeFunnelState(funnel);
  if (safe.mode === "directed" && safe.directed && safe.directed.status === "active") {
    const beatNum = Math.min(safe.directed.beats.length, safe.directed.currentBeatIndex + 1);
    const curBeat = safe.directed.beats[safe.directed.currentBeatIndex];
    return {
      modeLabel: "圆桌授权序列",
      detail: `「${safe.directed.title}」第 ${beatNum}/${safe.directed.beats.length} 拍：${
        curBeat?.goal || "推进中"
      }${safe.directed.deferCount > 0 ? `（顺延 ${safe.directed.deferCount}/2）` : ""}`,
    };
  }
  if (safe.mode === "converged" && safe.converged) {
    return {
      modeLabel: "纵深聚焦",
      detail: `聚焦「${safe.converged.focus}」（F${safe.converged.enteredFloor} 起${
        safe.converged.unengagedBoxes > 0
          ? ` · 连续 ${safe.converged.unengagedBoxes} 盒冷处理，达 2 盒自动无痛退回铺开`
          : " · 含低重力退路切口"
      }）`,
    };
  }
  if (safe.mode === "candidate" && safe.candidate) {
    const isProseOnlyOpen =
      !safe.candidate.hasStructuredHook && (safe.candidate.sourceSparkIds?.length || 0) > 0;
    return {
      modeLabel: "兴趣观察中",
      detail: isProseOnlyOpen
        ? `观察「${safe.candidate.focus}」（正文已起手，待确认玩家是否投入，转移即自然散开不锁线）`
        : `观察「${safe.candidate.focus}」（已投入 ${safe.candidate.engagedTurns}/2 轮，转移即自然散开不锁线）`,
    };
  }
  if (safe.directed && safe.directed.status === "paused") {
    return {
      modeLabel: "自然铺开",
      detail: `圆桌序列「${safe.directed.title}」已暂停，当前自由生态接管（可随时恢复或结束）`,
    };
  }
  return {
    modeLabel: "自然铺开",
    detail: "多向平行探索中，随玩家兴趣自然收束与松开",
  };
}

/**
 * Lossless, idempotent V5.3.2 schema migration:
 * - Preserves `version: "5.0"` for safe rollback to V5.3.0 / V5.3.1.
 * - Initializes `macro.funnel` and `micro.pendingConvergePierce` without losing any prior data.
 * - Stamps `schemaRevision: 532`.
 */
export function migrateV532StateFields(state: NdeV5State): {
  state: NdeV5State;
  migrated: boolean;
} {
  let migrated = false;
  const next: NdeV5State = JSON.parse(JSON.stringify(state));

  try {
    if ((next.schemaRevision || 0) < V532_SCHEMA_REVISION) {
      next.schemaRevision = V532_SCHEMA_REVISION;
      migrated = true;
    }
    if (!next.macro.funnel || typeof next.macro.funnel !== "object") {
      next.macro.funnel = createDefaultFunnelState();
      migrated = true;
    } else {
      const sanitized = sanitizeFunnelState(next.macro.funnel);
      if (JSON.stringify(sanitized) !== JSON.stringify(next.macro.funnel)) {
        next.macro.funnel = sanitized;
        migrated = true;
      }
    }
    if (typeof next.micro.pendingConvergePierce !== "boolean") {
      next.micro.pendingConvergePierce = false;
      migrated = true;
    }
    if (typeof next.micro.convergePierceReason !== "string") {
      next.micro.convergePierceReason = "";
      migrated = true;
    }
    if (Array.isArray(next.macro.plantedTraces)) {
      for (const tr of next.macro.plantedTraces) {
        if (tr && !tr.status) {
          tr.status = "planted";
          migrated = true;
        }
      }
    }
    return { state: next, migrated };
  } catch {
    return { state, migrated: false };
  }
}

/**
 * Lossless, idempotent V5.3.3 additive migration:
 * - Preserves `version: "5.0"` for safe rollback.
 * - Ensures `macro.hardLedgers` and `macro.funnel.directed` are initialized cleanly.
 */
export function migrateV533StateFields(state: NdeV5State): {
  state: NdeV5State;
  migrated: boolean;
} {
  const base = migrateV532StateFields(state);
  let migrated = base.migrated;
  const next: NdeV5State = base.state;

  try {
    if ((next.schemaRevision || 0) < V533_SCHEMA_REVISION) {
      next.schemaRevision = V533_SCHEMA_REVISION;
      migrated = true;
    }
    if (!Array.isArray(next.macro.hardLedgers)) {
      next.macro.hardLedgers = [];
      migrated = true;
    } else {
      const cleanLedgers = sanitizeHardLedgers(next.macro.hardLedgers);
      if (JSON.stringify(cleanLedgers) !== JSON.stringify(next.macro.hardLedgers)) {
        next.macro.hardLedgers = cleanLedgers;
        migrated = true;
      }
    }
    return { state: next, migrated };
  } catch {
    return { state: base.state, migrated: base.migrated };
  }
}

