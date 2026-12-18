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
  NdeV5State,
  PlantedTraceRecord,
  PlayerStance,
  SparkItem,
  SyncCheckResult,
  SyncStageMode,
} from "./types";
import { applyDirectedSyncStep, sanitizeDirectedState } from "./directed";
import { sanitizeHardLedgers } from "./a02";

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
    const raw = structuredSparks[0].onstage_spark
      .replace(/[（(][^）)]{0,30}[）)]/g, "")
      .split(/[，。；！？、]/)[0]
      .trim();
    if (raw.length >= 2) return raw.slice(0, 36);
  }
  if (improvSeed.trim()) {
    const seg = improvSeed.trim().split(/[，。；！？]/)[0].trim();
    if (seg.length >= 2) return seg.slice(0, 36);
  }
  const factSeg = factLine.trim().split(/[，。；！？]/)[0].trim();
  if (factSeg.length >= 4) {
    return factSeg.slice(0, 36);
  }
  if (factInvolved.length > 0) {
    return factInvolved.slice(0, 2).join("·").slice(0, 36);
  }
  return factSeg.slice(0, 36);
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

  if (Array.isArray(spark.requiresSparkIds) && spark.requiresSparkIds.length > 0) {
    for (const reqId of spark.requiresSparkIds) {
      const cleanReq = String(reqId || "").trim().toLowerCase();
      if (!cleanReq) continue;
      const target = byId.get(cleanReq);
      // If prerequisite spark exists in box, it MUST be consumed before unlocking this spark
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

  const turnSignalText = [
    factLine,
    improvSeed,
    ...consumedPlotSparks.map((s) => `${s.focusTag || ""} ${s.onstage_spark}`),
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
    const matchedConvergedSpark = consumedPlotSparks.some(
      (s) =>
        Boolean(s.funnelLayer) ||
        (s.focusTag &&
          hasSemanticOverlap(cv.focus, cv.entities, s.focusTag, [])) ||
        hasSemanticOverlap(cv.focus, cv.entities, s.onstage_spark, [])
    );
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
      turnInProgressPlotSparks.some(
        (s) =>
          Boolean(s.funnelLayer) ||
          (s.focusTag && hasSemanticOverlap(cv.focus, cv.entities, s.focusTag, [])) ||
          hasSemanticOverlap(cv.focus, cv.entities, s.onstage_spark, [])
      );

    // Do NOT count NPC/world activity as player engagement when Sync explicitly reports `uninvolved`.
    if (
      (matchedConvergedSpark || matchedConvergedInProgress || matchedTurnProse) &&
      input.playerStance !== "uninvolved"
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
    const inProgressMatchesCandidate = turnInProgressPlotSparks.some(
      (s) =>
        cand.sourceSparkIds.includes(s.id) ||
        (s.focusTag &&
          hasSemanticOverlap(cand.focus, cand.entities, s.focusTag, [], cand.evidenceExcerpts, 3)) ||
        hasSemanticOverlap(cand.focus, cand.entities, s.onstage_spark, [], cand.evidenceExcerpts, 3)
    );
    // CRITICAL INVARIANT: prose performing an in-progress spark is NEVER equivalent to player investment.
    // Only when Sync ALSO confirms `playerStance === "investing"` can an in-progress match advance/promote Candidate;
    // when `playerStance` is omitted or `"observing"`, an in-progress match merely prevents premature drop back to Spread.
    const inProgressWithPlayerInvesting =
      inProgressMatchesCandidate && input.playerStance === "investing";
    const inProgressHoldWithoutInvesting =
      inProgressMatchesCandidate && input.playerStance !== "investing";

    const hasStructuredSignal =
      cand.sourceSparkIds.length > 0 ||
      Boolean(cand.hasStructuredHook) ||
      consumedPlotSparks.length > 0 ||
      inProgressWithPlayerInvesting ||
      Boolean(improvSeed);
    const overlapsCandidate =
      consumedPlotSparks.some(
        (s) =>
          cand.sourceSparkIds.includes(s.id) ||
          (s.focusTag &&
            hasSemanticOverlap(cand.focus, cand.entities, s.focusTag, [], cand.evidenceExcerpts, 3))
      ) ||
      inProgressWithPlayerInvesting ||
      hasSemanticOverlap(
        cand.focus,
        cand.entities,
        turnSignalText,
        factInvolved,
        cand.evidenceExcerpts,
        hasStructuredSignal ? 3 : 4
      );

    const activeInvestingOnSameFocus =
      inProgressWithPlayerInvesting ||
      (input.playerStance === "investing" && overlapsCandidate);

    const isBreatherWithoutHook =
      isBreatherStage &&
      consumedPlotSparks.length === 0 &&
      !improvSeed &&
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

    if (overlapsCandidate && input.floor > cand.lastActiveFloor) {
      const nextTurns = cand.engagedTurns + 1;
      const mergedEntities = Array.from(new Set([...cand.entities, ...factInvolved])).slice(0, 6);
      const mergedExcerpts = [
        ...cand.evidenceExcerpts,
        ...(factLine ? [`F${input.floor}: ${factLine.slice(0, 110)}`] : []),
      ].slice(-4);
      const mergedSourceSparkIds = Array.from(
        new Set([
          ...cand.sourceSparkIds,
          ...consumedPlotSparks.map((s) => s.id),
          ...(inProgressWithPlayerInvesting ? turnInProgressPlotSparks.map((s) => s.id) : []),
        ])
      ).slice(-4);

      // During climax_blank / decelerate with active same-focus investing (no consumed/improv_seed):
      // let onstage yield cleanly while preserving backstage Candidate focus & progress without firing
      // an eager cooldown-piercing Brain wake mid-breather.
      const holdFocusDuringBreather =
        isBreatherStage &&
        consumedPlotSparks.length === 0 &&
        !improvSeed &&
        activeInvestingOnSameFocus;

      // Semantic guard: pure passive `observing` never promotes Candidate -> Converged or pierces Brain cooldown;
      // similarly, if the ONLY structured signal this turn is `in_progress`, require explicit `playerStance === "investing"`.
      const promotedByInProgressOnly =
        consumedPlotSparks.length === 0 && !improvSeed && inProgressMatchesCandidate;
      const canPromote =
        !holdFocusDuringBreather &&
        nextTurns >= 2 &&
        hasStructuredSignal &&
        input.playerStance !== "observing" &&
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
    // If they actively engaged a DIFFERENT plot spark, in-progress spark, or improv seed, start a fresh Candidate for that instead.
    if (
      consumedPlotSparks.length > 0 ||
      Boolean(improvSeed) ||
      (turnInProgressPlotSparks.length > 0 && !isBreatherStage)
    ) {
      const nextFocus = deriveFocusLabel(
        consumedPlotSparks,
        factInvolved,
        improvSeed,
        factLine,
        turnInProgressPlotSparks
      );
      if (nextFocus) {
        const nextSourceIds = Array.from(
          new Set([
            ...consumedPlotSparks.map((s) => s.id),
            ...turnInProgressPlotSparks.map((s) => s.id),
          ])
        ).slice(-4);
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
              hasStructuredHook: true,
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
    const hasInProgressOpenHook =
      turnInProgressPlotSparks.length > 0 &&
      (!isBreatherStage || input.playerStance === "investing");
    const hasSubstantiveHook =
      consumedPlotSparks.length > 0 ||
      Boolean(improvSeed) ||
      hasInProgressOpenHook ||
      (isConfirmedGroundedTurn &&
        factInvolved.length > 0 &&
        factLine.length >= 12 &&
        !isBreatherStage);

    if (hasSubstantiveHook) {
      const nextFocus = deriveFocusLabel(
        consumedPlotSparks,
        factInvolved,
        improvSeed,
        factLine,
        turnInProgressPlotSparks
      );
      if (nextFocus) {
        const sourceSparkIds = Array.from(
          new Set([
            ...consumedPlotSparks.map((s) => s.id),
            ...turnInProgressPlotSparks.map((s) => s.id),
          ])
        ).slice(-4);
        const hasStructuredHook =
          consumedPlotSparks.length > 0 ||
          turnInProgressPlotSparks.length > 0 ||
          Boolean(improvSeed);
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
          return (
            (f.length >= 2 && (f.includes(query) || query.includes(f))) ||
            (query.length >= 2 && e.includes(query))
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

/**
 * V5.3.2 Brain Tail Recency Conditional Operator Slot:
 * Deterministically selects AT MOST 2 compact, plain-language actionable director lenses
 * to mount in Segment 5 (after recent prose) without busting Segments 1-3 KV prefix cache.
 * Strictly obeys DOC Red Line 6: zero abstract jargon, zero Table-B trope lists.
 */
export function selectTailConditionalOperators(
  state: NdeV5State,
  currentFloor: number
): TailConditionalOperatorLens[] {
  const lenses: TailConditionalOperatorLens[] = [];
  const funnel = sanitizeFunnelState(state.macro.funnel);
  const phase = state.macro.arcWave.tidalPhase;
  const plantedTraces = Array.isArray(state.macro.plantedTraces) ? state.macro.plantedTraces : [];
  const matureUnpaidTraces = plantedTraces.filter(
    (p) =>
      p.status !== "paid_off" &&
      p.status !== "retired" &&
      currentFloor - (p.floor || 0) >= 6
  );
  const readyClocks = (state.macro.clocks || []).filter((c) => c.status === "ready");
  const activeClocks = (state.macro.clocks || []).filter(
    (c) => c.status === "ticking" || c.status === "ready"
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

  // 1. Converged Depth & Anti-Rewind Lens (highest priority whenever actively converged)
  if (funnel.mode === "converged" && funnel.converged) {
    const cv = funnel.converged;
    lenses.push({
      id: "A09_CONVERGE_DEPTH",
      title: `主轴展开与防倒带（当前聚焦：${cv.focus}）`,
      prompt: `玩家已围绕「${cv.focus}」连续实质推进（已落地 L0：${cv.landedL0Summary || "前两轮已演完"}），切忌重演已发生的铺垫或原地试探。请以玩家真实选择为新起点，顺着该焦点原本的题材气质把更多构思权重投向当前主轴（日常相处就写更细的相处质感，悬疑/博弈就推进实质新维度，绝不把普通互动强行扭成恋爱锁线或大阴谋）：盒内主轴切口可按剧情需要自然选用纵向深化（存在明确先后前置时才用 [L1]/[L2]/[L3] 与 ｜前置：L1 标出层级）、围绕当前选择的多向横向分支，或保留 1~2 枚有价值的平行方向与它们组合，不强求每次都排成机械直线阶梯；并保留 1~2 枚标 [退路] 的低重力换气/转场切口，方便玩家随时无痛抽身。`,
    });
  }

  // 2. Aftermath & Mature Foreshadowing Payoff Lens
  if (
    lenses.length < 2 &&
    (phase === "aftermath" ||
      phase === "peak" ||
      matureUnpaidTraces.length > 0 ||
      readyClocks.length > 0)
  ) {
    const matureHint =
      matureUnpaidTraces.length > 0
        ? `当前已有 ${matureUnpaidTraces.length} 条早年落笔微痕（如 F${matureUnpaidTraces[0].floor}「${matureUnpaidTraces[0].focus}」）进入自然回响窗；若与眼下局势顺路，请借具体物件、来客或言行反差自然回收并在后台写 \`- [伏笔回收] 焦点｜回收结果\`。`
        : "大节点前后请留出实在的代价回响与余波沉淀，勿仓促跳进毫无关联的新危机。";
    lenses.push({
      id: "A03_AFTERMATH_PAYOFF",
      title: "因果余波与旧痕回收",
      prompt: `${matureHint}每场实质风波落幕都要在关系分寸、手头筹码或冷库事实里留下真实痕迹，让旧决定在后文真正作数。`,
    });
  }

  // 3. Non-Offsetting Behavioral Boundary & Scar Continuity Lens
  if (lenses.length < 2 && (activeRelNotes.length > 0 || volElapsed >= 8)) {
    lenses.push({
      id: "A04_SCAR_BOUNDARY",
      title: "行为分寸与旧痕留存",
      prompt:
        "关系拉近或风波翻篇后，过往刻下的戒心、代价与称谓/权限变化不会凭空清零；请用具体可观测的日常细节（如留哪扇门、交什么钥匙、避讳什么话题）体现角色真实演变，而非抽象态度突变。",
    });
  }

  // 4. Delayed Offstage Group Echo Lens
  if (lenses.length < 2 && (dormantFacts.length >= 3 || activeClocks.length >= 2)) {
    lenses.push({
      id: "A06_GROUP_ECHO",
      title: "场外群像与延迟回响",
      prompt:
        "检查休眠冷库与活跃态势时钟：按各角色/势力各自真正知情的拼图（切勿把异地秘密当公开情报）推演他们的延迟反应，让早期埋下的冷事实或小人情在当下自然传回一丝余波。",
    });
  }

  return lenses.slice(0, 2);
}

export function formatTailConditionalOperatorsSection(
  state: NdeV5State,
  currentFloor: number
): string {
  const lenses = selectTailConditionalOperators(state, currentFloor);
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
    return {
      modeLabel: "兴趣观察中",
      detail: `观察「${safe.candidate.focus}」（已投入 ${safe.candidate.engagedTurns}/2 轮，转移即自然散开不锁线）`,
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

