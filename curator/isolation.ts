import { computeBranchSig, sanitizeEpistemicType } from "../nde-v5/ledger";
import { extractSummaryFromMessage, stripSillyTavernComments } from "../nde-v5/harvester";
import type { EpistemicType, LedgerFactRecord, NdeV5State } from "../nde-v5/types";
import type { RawChatMessage } from "../nde-v5/harvester";
import type {
  AsyncCommitValidation,
  BackendSourceChannel,
  BackstageOffscreenInput,
  ChronicleBranchFingerprint,
  CuratorChatTurn,
  CuratorSourceBundle,
  DerivedOffscreenContextReport,
  OffscreenActorDossier,
  PlayerSafeChronicleInput,
  PlayerVisibleEpistemicTier,
  WithheldFactAuditEntry,
  WithheldFactReason,
} from "./types";

/**
 * Dual independent 32-bit FNV-1a + DJB2-xor digest over the ENTIRE string + exact byte length.
 * Never truncates input, so a 1-character change at the tail of a long floor is always detected.
 */
export function hashFullString(input: string): string {
  const s = String(input || "");
  let h1 = 2166136261;
  let h2 = 5381;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 16777619);
    h2 = ((h2 << 5) + h2) ^ c;
  }
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}_${s.length}`;
}

/**
 * Deterministic full-state digest for proving zero mutation of production NdeV5State.
 */
export function computeProductionStateDigest(state: NdeV5State): string {
  return hashFullString(JSON.stringify(state));
}

const INTERNAL_BLOCK_TAG_NAMES =
  "think|thinking|thought|reasoning|reflection|scratchpad|cot|analysis|summary|wave_summary|status|statusbar|mvu|nde_state|nde_internal|system_note";

/**
 * Cleans raw chat message prose for player-side Chronicle reading:
 * - Strips SillyTavern HTML comments
 * - Strips ALL reasoning / CoT / internal tags (`<think>`, `<thinking>`, `<thought>`, `<reasoning>`,
 *   `<scratchpad>`, `<cot>`, `<analysis>`, `<summary>`, `<wave_summary>`, `<status>`, `<mvu>`, etc.)
 * - Strips CoT `<details><summary>Thinking...</summary>...</details>` wrappers
 * - Strips unclosed trailing `<think>` / `<thinking>` / `<thought>` blocks
 * - NEVER duplicates `<summary>` content into chat prose!
 */
export function cleanChatProseForChronicle(rawMes: string): string {
  const withoutComments = stripSillyTavernComments(String(rawMes || ""));
  const pairedTagRe = new RegExp(
    `<(?:${INTERNAL_BLOCK_TAG_NAMES})(?:\\s[^>]*)?>[\\s\\S]*?<\\/(?:${INTERNAL_BLOCK_TAG_NAMES})>`,
    "gi"
  );
  const cotDetailsRe =
    /<details[^>]*>\s*<summary[^>]*>[^<]*(?:think|thought|reason|cot|思考|推理|思维|内部|摘要|summary)[^<]*<\/summary>[\s\S]*?<\/details>/gi;
  const unclosedThinkRe = /<(?:think|thinking|thought|reasoning|scratchpad)(?:\s[^>]*)?>[\s\S]*$/gi;

  return withoutComments
    .replace(cotDetailsRe, "")
    .replace(pairedTagRe, "")
    .replace(unclosedThinkRe, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Extracts chat turns while strictly preserving source provenance:
 * - If cleaned public prose exists -> `sourceKind: "chat_prose"`
 * - If ONLY `<summary>` exists (e.g., imported historicalSummaries) -> `sourceKind: "historical_summary_only"`, `prose: ""`
 */
export function extractCuratorChatTurns(chat: RawChatMessage[]): CuratorChatTurn[] {
  const turns: CuratorChatTurn[] = [];
  for (let i = 0; i < chat.length; i++) {
    const msg = chat[i];
    if (!msg || msg.is_system) continue;
    const raw = String(msg.mes || "");
    const prose = cleanChatProseForChronicle(raw);
    const summary = extractSummaryFromMessage(raw);
    if (!prose && !summary) continue;
    turns.push({
      floor: i,
      role: msg.is_user ? "user" : "assistant",
      swipeId: typeof msg.swipe_id === "number" && msg.swipe_id >= 0 ? msg.swipe_id : 0,
      sourceKind: prose ? "chat_prose" : "historical_summary_only",
      prose,
      summary: summary || undefined,
    });
  }
  return turns;
}

export function normalizeForLookup(text: string): string {
  return String(text || "")
    .replace(/[\s，。！？、：；“”"'（）()【】\[\]—…·\-《》,.!?:;<>]/g, "")
    .toLowerCase();
}

function extractLookupTokens(text: string): string[] {
  const norm = normalizeForLookup(text);
  const tokens = new Set<string>();
  for (let i = 0; i < norm.length - 1; i++) {
    const a = norm.charCodeAt(i);
    const b = norm.charCodeAt(i + 1);
    if (a >= 0x4e00 && a <= 0x9fff && b >= 0x4e00 && b <= 0x9fff) {
      tokens.add(norm.slice(i, i + 2));
    }
  }
  const latinMatches = String(text || "").toLowerCase().match(/[a-z0-9]{3,}/g) || [];
  for (const w of latinMatches) tokens.add(w);
  return Array.from(tokens);
}

const OPENING_QUOTE_TO_CLOSING: Record<string, string> = {
  "“": "”",
  "‘": "’",
  "「": "」",
  "『": "』",
  "（": "）",
  "(": ")",
};
const CLOSING_DELIMITERS = new Set(Object.values(OPENING_QUOTE_TO_CLOSING));
const SENTENCE_TERMINATOR_RE = /[。！？!?]/;
const HAS_QUOTE_CHAR_RE = /[“”‘’「」『』"]/;
const HAS_QUESTION_CHAR_RE = /[?？]/;
const ENDS_WITH_QUESTION_RE = /[?？][”’」』"）)]*$/;

function startsWithOpeningQuote(text: string): boolean {
  const first = text.trimStart()[0] || "";
  return first === "“" || first === "‘" || first === "「" || first === "『" || first === '"';
}

/**
 * Segments a single paragraph into intact, quote-balanced prose units WITHOUT breaking
 * inside paired quotes (`“...”`, `‘...’`, `「...」`, `『...』`, `"..."`) or parentheses,
 * WITHOUT chopping closing quotation marks, WITHOUT discarding short sentences (e.g. `不是。`),
 * and WITHOUT detaching post-quote speaker attribution from a quote-initial sentence.
 *
 * If quotes/brackets in the paragraph are unbalanced, safely falls back to returning
 * the entire paragraph as one intact unit.
 */
export function segmentParagraphIntoIntactUnits(paragraph: string): string[] {
  const trimmed = String(paragraph || "").trim();
  if (!trimmed) return [];

  let asciiQuoteCount = 0;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '"') asciiQuoteCount += 1;
  }
  if (asciiQuoteCount % 2 !== 0) {
    return [trimmed];
  }

  const units: string[] = [];
  const stack: string[] = [];
  let inAsciiQuote = false;
  let startIdx = 0;

  const currentSliceStartsWithQuote = (from: number, to: number): boolean =>
    startsWithOpeningQuote(trimmed.slice(from, to));

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];

    if (ch === '"') {
      const wasInQuote = inAsciiQuote;
      inAsciiQuote = !inAsciiQuote;
      if (wasInQuote && !inAsciiQuote && stack.length === 0) {
        const prev = i > startIdx ? trimmed[i - 1] : "";
        if (
          SENTENCE_TERMINATOR_RE.test(prev) &&
          !currentSliceStartsWithQuote(startIdx, i + 1)
        ) {
          const piece = trimmed.slice(startIdx, i + 1).trim();
          if (piece) units.push(piece);
          startIdx = i + 1;
        }
      }
      continue;
    }

    if (OPENING_QUOTE_TO_CLOSING[ch]) {
      stack.push(OPENING_QUOTE_TO_CLOSING[ch]);
      continue;
    }

    if (CLOSING_DELIMITERS.has(ch)) {
      if (stack.length === 0 || stack[stack.length - 1] !== ch) {
        return [trimmed];
      }
      stack.pop();
      if (stack.length === 0 && !inAsciiQuote) {
        const prev = i > startIdx ? trimmed[i - 1] : "";
        // When a speaker-prefixed utterance closes a quote after sentence-ending punctuation
        // (e.g. `林砚说：“……。”`), keep the closing quote attached and close the unit cleanly.
        // When the unit ITSELF opened with a quote (e.g. `“沈砚已经上船。”茶摊阿婆压低声音……`),
        // keep reading so post-quote speaker attribution stays bound to the quote!
        if (
          SENTENCE_TERMINATOR_RE.test(prev) &&
          !currentSliceStartsWithQuote(startIdx, i + 1)
        ) {
          const piece = trimmed.slice(startIdx, i + 1).trim();
          if (piece) units.push(piece);
          startIdx = i + 1;
        }
      }
      continue;
    }

    if (stack.length === 0 && !inAsciiQuote && SENTENCE_TERMINATOR_RE.test(ch)) {
      // Absorb immediately consecutive terminators (e.g. `！？`) and trailing closing quotes/brackets
      let endIdx = i;
      while (endIdx + 1 < trimmed.length && SENTENCE_TERMINATOR_RE.test(trimmed[endIdx + 1])) {
        endIdx += 1;
      }
      const piece = trimmed.slice(startIdx, endIdx + 1).trim();
      if (piece) units.push(piece);
      i = endIdx;
      startIdx = endIdx + 1;
    }
  }

  if (stack.length > 0 || inAsciiQuote) {
    return [trimmed];
  }

  const tail = trimmed.slice(startIdx).trim();
  if (tail) units.push(tail);
  return units.length > 0 ? units : [trimmed];
}

const INTACT_PARAGRAPH_PASS_THROUGH_CHARS = 260;
const CONTIGUOUS_WINDOW_MAX_CHARS = 280;

/**
 * Builds a strictly contiguous, intact-unit excerpt from a single paragraph around `bestUnitIdx`.
 * - If the whole paragraph is `<= INTACT_PARAGRAPH_PASS_THROUGH_CHARS`, returns the intact paragraph.
 * - Otherwise expands left/right strictly across adjacent units within `CONTIGUOUS_WINDOW_MAX_CHARS`,
 *   always pulling in `winStart - 1` when `units[winStart]` begins with an opening quote.
 * - NEVER skips intermediate units (non-contiguous cross-sentence splicing is structurally impossible!).
 */
function buildContiguousProseExcerpt(
  paragraph: string,
  units: string[],
  bestUnitIdx: number,
  scoreByUnitIdx: Map<number, number>
): string {
  if (paragraph.length <= INTACT_PARAGRAPH_PASS_THROUGH_CHARS || units.length <= 1) {
    return paragraph;
  }

  let winStart = Math.max(0, Math.min(bestUnitIdx, units.length - 1));
  let winEnd = winStart;

  // Never detach a quote-initial unit from its immediately preceding speaker/context unit
  if (winStart > 0 && startsWithOpeningQuote(units[winStart])) {
    winStart -= 1;
  }

  const sliceLen = (s: number, e: number): number => {
    let total = 0;
    for (let k = s; k <= e; k++) total += units[k].length;
    return total;
  };

  while (true) {
    const canLeft =
      winStart > 0 && sliceLen(winStart - 1, winEnd) <= CONTIGUOUS_WINDOW_MAX_CHARS;
    const canRight =
      winEnd + 1 < units.length && sliceLen(winStart, winEnd + 1) <= CONTIGUOUS_WINDOW_MAX_CHARS;
    if (!canLeft && !canRight) break;

    if (canLeft && canRight) {
      const leftScore = scoreByUnitIdx.get(winStart - 1) || 0;
      const rightScore = scoreByUnitIdx.get(winEnd + 1) || 0;
      if (rightScore > leftScore) {
        winEnd += 1;
      } else {
        winStart -= 1;
      }
    } else if (canLeft) {
      winStart -= 1;
    } else {
      winEnd += 1;
    }
  }

  return units.slice(winStart, winEnd + 1).join("");
}

/**
 * CANDIDATE PROSE LOCATOR (NEVER authorizes unverified backend commentary or bare substring claims!).
 *
 * Strict structural invariants (zero keyword/negation/name/genre dictionaries):
 * 1. Searches ONLY `sourceKind === "chat_prose"` (NEVER `historical_summary_only`!).
 * 2. Searches ONLY `turn.floor === targetFloor` or `(turn.floor === targetFloor - 1 && turn.role === "user")`.
 *    STRICTLY `<= targetFloor` — NEVER looks ahead to `targetFloor + 1`!
 * 3. Strips entity/holder/focus names from overlap scoring so pure name mention never matches unrelated prose.
 * 4. `exactFactVerbatimInProse` is `true` ONLY when `normFact` matches a **complete contiguous span
 *    of intact prose units** inside one paragraph AND preserves quotation frames, question marks, and
 *    preceding speaker context! A proper substring inside a negated/interrogative/reported sentence or
 *    a cross-sentence boundary splice NEVER qualifies as `exactFactVerbatimInProse`.
 * 5. `verifiedProseExcerpt` is ALWAYS an intact verbatim substring from `chat_prose` (full short
 *    paragraph or strictly contiguous intact-unit window — NEVER non-contiguous cross-sentence gluing!).
 */
export function locatePublicProseCandidate(params: {
  evidence: string;
  fact: string;
  targetFloor: number;
  turnsUpToAsOf: CuratorChatTurn[];
  involvedEntities?: string[];
  holders?: string[];
}): {
  matched: boolean;
  exactFactVerbatimInProse: boolean;
  matchedVerbatimSpan: string;
  verifiedProseExcerpt: string;
  matchedTurn: CuratorChatTurn | null;
} {
  const { evidence, fact, targetFloor, turnsUpToAsOf } = params;

  const candidateTurns = turnsUpToAsOf
    .filter(
      (t) =>
        t.sourceKind === "chat_prose" &&
        t.prose.length > 0 &&
        (t.floor === targetFloor || (t.floor === targetFloor - 1 && t.role === "user"))
    )
    .sort((a, b) => b.floor - a.floor);

  if (candidateTurns.length === 0) {
    return {
      matched: false,
      exactFactVerbatimInProse: false,
      matchedVerbatimSpan: "",
      verifiedProseExcerpt: "",
      matchedTurn: null,
    };
  }

  const entityNames = new Set(
    [...(params.involvedEntities || []), ...(params.holders || [])]
      .map((n) => normalizeForLookup(n))
      .filter((n) => n.length >= 2)
  );
  const isPureEntityToken = (tok: string): boolean => {
    for (const name of entityNames) {
      if (name.includes(tok)) return true;
    }
    return false;
  };

  const scoreProbeAgainstUnit = (
    probe: string,
    unit: string
  ): { score: number; nonEntityHits: number; directSpan: boolean } => {
    const normProbe = normalizeForLookup(probe);
    const normUnit = normalizeForLookup(unit);
    if (!normProbe || !normUnit) return { score: 0, nonEntityHits: 0, directSpan: false };

    let directSpan = false;
    if (normProbe.length >= 6) {
      for (let i = 0; i <= normProbe.length - 6; i += 2) {
        const seg = normProbe.slice(i, i + 6);
        if (normUnit.includes(seg) && !entityNames.has(seg)) {
          directSpan = true;
          break;
        }
      }
    }
    const tokens = extractLookupTokens(probe).filter((tok) => !isPureEntityToken(tok));
    if (tokens.length === 0) return { score: directSpan ? 1 : 0, nonEntityHits: 0, directSpan };

    let hits = 0;
    for (const tok of tokens) {
      if (normUnit.includes(tok)) hits += 1;
    }
    const ratio = hits / tokens.length;
    return {
      score: (directSpan ? 1 : 0) + ratio + Math.min(0.5, hits * 0.05),
      nonEntityHits: hits,
      directSpan,
    };
  };

  const cleanFact = String(fact || "").trim();
  const normFact = normalizeForLookup(cleanFact);

  for (const turn of candidateTurns) {
    const paragraphs = String(turn.prose || "")
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    const segmentedParagraphs = paragraphs.map((para) => ({
      para,
      units: segmentParagraphIntoIntactUnits(para),
    }));

    // Pass 1: Strict intact-unit boundary verbatim match (NEVER bare substring inclusion!)
    if (normFact.length >= 4) {
      for (const { units } of segmentedParagraphs) {
        const normUnits = units.map((u) => normalizeForLookup(u));
        for (let start = 0; start < units.length; start++) {
          let acc = "";
          for (let end = start; end < units.length; end++) {
            acc += normUnits[end];
            if (acc.length > normFact.length) break;
            if (acc !== normFact) continue;

            const spanText = units.slice(start, end + 1).join("");
            // Structural integrity guards:
            // 1. Never allow an unquoted backend claim to strip quotation marks off quoted prose.
            if (HAS_QUOTE_CHAR_RE.test(spanText) && !HAS_QUOTE_CHAR_RE.test(cleanFact)) {
              continue;
            }
            // 2. Never allow a declarative backend claim to drop question framing off an interrogative unit.
            if (ENDS_WITH_QUESTION_RE.test(spanText) && !HAS_QUESTION_CHAR_RE.test(cleanFact)) {
              continue;
            }
            // 3. Never detach a quote-initial unit from its preceding speaker/context unit in the paragraph.
            if (start > 0 && startsWithOpeningQuote(spanText)) {
              continue;
            }

            return {
              matched: true,
              exactFactVerbatimInProse: true,
              matchedVerbatimSpan: spanText,
              verifiedProseExcerpt: spanText,
              matchedTurn: turn,
            };
          }
        }
      }
    }

    // Pass 2: Candidate prose-unit scoring -> intact paragraph or strictly contiguous unit window
    let bestMatch: {
      para: string;
      units: string[];
      bestUnitIdx: number;
      bestScore: number;
      scoreByUnitIdx: Map<number, number>;
    } | null = null;

    for (const { para, units } of segmentedParagraphs) {
      const scoreByUnitIdx = new Map<number, number>();
      let paraBestIdx = -1;
      let paraBestScore = -1;

      for (let i = 0; i < units.length; i++) {
        const unit = units[i];
        const evScore =
          evidence.trim().length >= 4
            ? scoreProbeAgainstUnit(evidence, unit)
            : { score: 0, nonEntityHits: 0, directSpan: false };
        const factScore =
          cleanFact.length >= 4
            ? scoreProbeAgainstUnit(cleanFact, unit)
            : { score: 0, nonEntityHits: 0, directSpan: false };

        const evOk = evScore.directSpan || evScore.nonEntityHits >= 3;
        const factOk = factScore.directSpan || factScore.nonEntityHits >= 3;
        if (evOk || factOk) {
          const combined = Math.max(evScore.score, factScore.score);
          scoreByUnitIdx.set(i, combined);
          if (combined > paraBestScore) {
            paraBestScore = combined;
            paraBestIdx = i;
          }
        }
      }

      if (paraBestIdx >= 0 && (!bestMatch || paraBestScore > bestMatch.bestScore)) {
        bestMatch = {
          para,
          units,
          bestUnitIdx: paraBestIdx,
          bestScore: paraBestScore,
          scoreByUnitIdx,
        };
      }
    }

    if (bestMatch) {
      const excerpt = buildContiguousProseExcerpt(
        bestMatch.para,
        bestMatch.units,
        bestMatch.bestUnitIdx,
        bestMatch.scoreByUnitIdx
      );
      return {
        matched: true,
        exactFactVerbatimInProse: false,
        matchedVerbatimSpan: "",
        verifiedProseExcerpt: excerpt,
        matchedTurn: turn,
      };
    }
  }

  return {
    matched: false,
    exactFactVerbatimInProse: false,
    matchedVerbatimSpan: "",
    verifiedProseExcerpt: "",
    matchedTurn: null,
  };
}

export interface UnifiedPublicVerificationResult {
  admitted: boolean;
  exactVerbatimInProse: boolean;
  /** Strictly verbatim text from <= targetFloor chat_prose (empty when withheld). */
  publicText: string;
  verifiedProseExcerpt: string;
  matchedFloor: number | null;
  matchedTurnRole: "user" | "assistant" | null;
  /**
   * Provenance-derived epistemic tier ONLY (NEVER inherited from unverified backend metadata!):
   * - matchedTurn.role === "user" -> "pc_known"
   * - matchedTurn.role === "assistant" -> "reader_observed"
   */
  provenanceTier: PlayerVisibleEpistemicTier;
  provenanceKind: "direct_chat_prose" | "prose_excerpt_only" | null;
  /** True when the original backend text was stripped down to verbatim prose excerpt only. */
  backendTextStripped: boolean;
  auditReason?: WithheldFactReason;
}

/**
 * UNIFIED PLAYER-SIDE PUBLIC EVIDENCE GATE (v4 — Single Gate Across ALL Backend Channels):
 *
 * Every non-prose backend channel (`fact_ledger`, `relation_note`, `milestone`, `planted_trace`,
 * `trace_payoff`) MUST pass through this single provenance gate before entering Track A.
 *
 * Architectural Guarantees:
 * 1) `requireExactVerbatim` (used for `relation_note` backend judgments): ONLY complete intact-unit
 *    verbatim `chat_prose` passes; any substring ambush or unverified Brain judgment is strictly
 *    withheld (`backend_judgment_no_public_prose_grounding`).
 * 2) For `fact_ledger`, `milestone`, `planted_trace`, `trace_payoff`:
 *    - If NO `<= targetFloor` `chat_prose` unit matches -> CONSERVATIVELY WITHHELD.
 *    - If matched at exact intact-unit boundaries (`exactFactVerbatimInProse === true`) -> emit the
 *      exact verbatim span from `chat_prose` (`provenanceKind: "direct_chat_prose"`).
 *    - Otherwise (any substring inside negation/question/rumor/reported speech, cross-sentence
 *      boundary mismatch, paraphrase, or partial-landing trace) -> backend wording is STRIPPED
 *      completely; ONLY the intact contiguous `chat_prose` excerpt is emitted
 *      (`provenanceKind: "prose_excerpt_only"`).
 * 3) SEPARATION OF PROSE EXTRACTION FROM SEMANTIC AUTHORIZATION:
 *    - `provenanceTier` is determined STRICTLY by the matched `chat_prose` turn's role
 *      (`user` -> `"pc_known"`, `assistant` -> `"reader_observed"`).
 *    - Backend `epistemicType` (`belief`/`hypothesis`), `holders`, `certainty`, and unverified
 *      entity roles are NEVER automatically inherited onto a prose excerpt!
 */
export function verifyBackendCandidateAgainstPublicProse(params: {
  sourceChannel: BackendSourceChannel;
  text: string;
  evidenceHint?: string;
  targetFloor: number;
  turnsUpToAsOf: CuratorChatTurn[];
  entityHints?: string[];
  requireExactVerbatim?: boolean;
}): UnifiedPublicVerificationResult {
  const {
    sourceChannel,
    text,
    evidenceHint = "",
    targetFloor,
    turnsUpToAsOf,
    entityHints = [],
    requireExactVerbatim = false,
  } = params;

  const cleanText = String(text || "").trim();
  const cleanEvidence = String(evidenceHint || "").trim();

  const unmatchedReason: WithheldFactReason =
    sourceChannel === "relation_note"
      ? "backend_judgment_no_public_prose_grounding"
      : sourceChannel === "milestone"
        ? "backend_milestone_no_public_prose_grounding"
        : sourceChannel === "planted_trace" || sourceChannel === "trace_payoff"
          ? "trace_design_no_public_prose_grounding"
          : "unverified_backend_ledger_no_prose";

  if (!cleanText && !cleanEvidence) {
    return {
      admitted: false,
      exactVerbatimInProse: false,
      publicText: "",
      verifiedProseExcerpt: "",
      matchedFloor: null,
      matchedTurnRole: null,
      provenanceTier: "reader_observed",
      provenanceKind: null,
      backendTextStripped: false,
      auditReason: unmatchedReason,
    };
  }

  const located = locatePublicProseCandidate({
    evidence: cleanEvidence,
    fact: cleanText,
    targetFloor,
    turnsUpToAsOf,
    involvedEntities: entityHints,
  });

  if (!located.matched || !located.matchedTurn) {
    return {
      admitted: false,
      exactVerbatimInProse: false,
      publicText: "",
      verifiedProseExcerpt: "",
      matchedFloor: null,
      matchedTurnRole: null,
      provenanceTier: "reader_observed",
      provenanceKind: null,
      backendTextStripped: false,
      auditReason: unmatchedReason,
    };
  }

  const provenanceTier: PlayerVisibleEpistemicTier =
    located.matchedTurn.role === "user" ? "pc_known" : "reader_observed";

  if (located.exactFactVerbatimInProse && located.matchedVerbatimSpan) {
    return {
      admitted: true,
      exactVerbatimInProse: true,
      publicText: located.matchedVerbatimSpan,
      verifiedProseExcerpt: located.verifiedProseExcerpt,
      matchedFloor: located.matchedTurn.floor,
      matchedTurnRole: located.matchedTurn.role,
      provenanceTier,
      provenanceKind: "direct_chat_prose",
      backendTextStripped: false,
    };
  }

  // Backend judgments (e.g. Brain relationNotes) must NEVER be replaced with unrelated prose or emitted unverified!
  if (requireExactVerbatim) {
    return {
      admitted: false,
      exactVerbatimInProse: false,
      publicText: "",
      verifiedProseExcerpt: "",
      matchedFloor: null,
      matchedTurnRole: null,
      provenanceTier: "reader_observed",
      provenanceKind: null,
      backendTextStripped: false,
      auditReason: unmatchedReason,
    };
  }

  // Partial landing / paraphrased backend record: STRIP backend text completely, emit ONLY verified prose excerpt!
  const strippedReason: WithheldFactReason =
    sourceChannel === "planted_trace" || sourceChannel === "trace_payoff"
      ? "trace_design_partially_landed_prose_only"
      : "backend_semantics_unverified_prose_only_emitted";

  return {
    admitted: true,
    exactVerbatimInProse: false,
    publicText: located.verifiedProseExcerpt,
    verifiedProseExcerpt: located.verifiedProseExcerpt,
    matchedFloor: located.matchedTurn.floor,
    matchedTurnRole: located.matchedTurn.role,
    provenanceTier,
    provenanceKind: "prose_excerpt_only",
    backendTextStripped: true,
    auditReason: strippedReason,
  };
}

/**
 * Ledger fact visibility adapter built strictly on top of `verifyBackendCandidateAgainstPublicProse`.
 *
 * CRITICAL (Separation of Prose Excerpt from Semantic Authorization):
 * - NEVER inherits `rec.epistemicType` (`npc_belief`), `rec.holders`, or unverified entity-as-character
 *   roles onto the matched prose excerpt!
 * - `tier` is strictly `pc_known` (if matched `chat_prose` turn is `role === "user"`) or
 *   `reader_observed` (if matched `chat_prose` turn is `role === "assistant"`).
 * - `verifiedHolders` is strictly `[userName]` for user prose and `[]` for assistant prose.
 * - `verifiedEntities` includes ONLY names from `confirmedPublicCharacters` appearing verbatim in
 *   the verified prose excerpt (plus `userName` on user prose).
 */
export function assessPublicFactVisibility(params: {
  rec: LedgerFactRecord;
  userName: string;
  turnsUpToAsOf: CuratorChatTurn[];
  confirmedPublicCharacters?: string[];
}):
  | {
      admitted: true;
      tier: PlayerVisibleEpistemicTier;
      provenanceKind: "direct_chat_prose" | "prose_excerpt_only";
      publicText: string;
      evidenceQuote: string;
      matchedFloor: number;
      verifiedEntities: string[];
      verifiedHolders: string[];
      backendSemanticsWithheld: boolean;
    }
  | {
      admitted: false;
      reason: WithheldFactReason;
    } {
  const { rec, userName, turnsUpToAsOf, confirmedPublicCharacters = [] } = params;
  const eType: EpistemicType = sanitizeEpistemicType(rec.epistemicType, "fact");

  if (eType === "plan") {
    return { admitted: false, reason: "planned_unoccurred" };
  }

  const holders = Array.isArray(rec.holders) ? rec.holders : [];
  const normUser = userName.trim().toLowerCase();
  const isPcHolder =
    holders.length > 0 &&
    holders.some((h) => {
      const low = h.trim().toLowerCase();
      return low === normUser || low === "玩家" || low === "主角" || low === "pc" || low === "你";
    });

  const check = verifyBackendCandidateAgainstPublicProse({
    sourceChannel: "fact_ledger",
    text: String(rec.fact || ""),
    evidenceHint: String(rec.evidence || ""),
    targetFloor: rec.floor,
    turnsUpToAsOf,
    entityHints: [
      ...(Array.isArray(rec.involvedEntities) ? rec.involvedEntities : []),
      ...holders,
    ],
  });

  if (!check.admitted || !check.provenanceKind || check.matchedFloor === null) {
    if (eType === "belief" || eType === "hypothesis") {
      return { admitted: false, reason: "npc_belief_unexpressed_in_prose" };
    }
    if (!isPcHolder) {
      return { admitted: false, reason: "npc_only_no_public_prose_grounding" };
    }
    return { admitted: false, reason: "unverified_backend_ledger_no_prose" };
  }

  // Strictly provenance-derived entities: ONLY confirmed public characters actually present in this verbatim excerpt!
  const confirmedSet = new Set(confirmedPublicCharacters.map((c) => c.trim()).filter(Boolean));
  const verifiedEntities: string[] = [];
  if (check.matchedTurnRole === "user" && userName.trim()) {
    verifiedEntities.push(userName.trim());
  }
  for (const chName of confirmedSet) {
    if (check.verifiedProseExcerpt.includes(chName) && !verifiedEntities.includes(chName)) {
      verifiedEntities.push(chName);
    }
  }

  // Strictly provenance-derived holders (ZERO unverified inheritance from rec.holders or rec.epistemicType!)
  const verifiedHolders =
    check.matchedTurnRole === "user" && userName.trim() ? [userName.trim()] : [];

  return {
    admitted: true,
    tier: check.provenanceTier,
    provenanceKind: check.provenanceKind,
    publicText: check.publicText,
    evidenceQuote: check.verifiedProseExcerpt,
    matchedFloor: check.matchedFloor,
    verifiedEntities,
    verifiedHolders,
    backendSemanticsWithheld: check.backendTextStripped,
  };
}

/**
 * Canonical structured state payload builder used for `stateInputDigest` calculation & validation.
 * Shared across `buildPlayerSafeChronicleInput` and callers verifying live state consistency.
 */
export function buildChronicleStateInputPayload(input: {
  publicFacts: PlayerSafeChronicleInput["publicFacts"];
  milestones: PlayerSafeChronicleInput["milestones"];
  relationNotes: PlayerSafeChronicleInput["relationNotes"];
  landedTraces: PlayerSafeChronicleInput["landedTraces"];
  confirmedPublicCharacters?: string[];
}): unknown {
  return {
    confirmedPublicCharacters: input.confirmedPublicCharacters || [],
    publicFacts: input.publicFacts.map((f) => ({
      id: f.id,
      floor: f.floor,
      fact: f.fact,
      epistemicTier: f.epistemicTier,
      provenanceKind: f.provenanceKind,
      evidence: f.evidence,
      supersededById: f.supersededById,
    })),
    milestones: input.milestones,
    relationNotes: input.relationNotes,
    landedTraces: input.landedTraces,
  };
}

/**
 * Computes full-input branch fingerprint covering:
 * - `chatBindingKey`, `anchorFloor`, `swipeId`, `branchSig`
 * - `fullProseDigest`: hashes ENTIRE prose, summary & sourceKind of EVERY turn <= anchorFloor
 * - `anchorFloorProseLength`: detects Continue growth on anchorFloor
 * - `stateInputDigest`: hashes all public structured inputs <= anchorFloor
 */
export function computeChronicleFingerprint(input: {
  chatBindingKey: string;
  turns: CuratorChatTurn[];
  anchorFloor?: number;
  stateInputPayload?: unknown;
}): ChronicleBranchFingerprint {
  const sorted = [...input.turns].sort((a, b) => a.floor - b.floor);
  const targetFloor =
    typeof input.anchorFloor === "number"
      ? input.anchorFloor
      : sorted.length > 0
        ? sorted[sorted.length - 1].floor
        : 0;
  const anchorTurn =
    sorted.find((t) => t.floor === targetFloor) ??
    [...sorted].reverse().find((t) => t.floor <= targetFloor) ??
    null;

  const actualFloor = anchorTurn ? anchorTurn.floor : Math.max(0, targetFloor);
  const swipeId = anchorTurn ? anchorTurn.swipeId : 0;
  const fullAnchorProse = anchorTurn ? anchorTurn.prose : "";
  const branchSig = computeBranchSig({
    chatBindingKey: input.chatBindingKey,
    floor: actualFloor,
    swipeId,
    proseAnchor: hashFullString(`${anchorTurn?.sourceKind || "none"}:${fullAnchorProse}:${anchorTurn?.summary || ""}`),
  });

  const prefixChain = sorted
    .filter((t) => t.floor <= actualFloor)
    .map(
      (t) =>
        `${t.floor}:${t.role}:${t.swipeId}:${t.sourceKind}:${hashFullString(t.prose)}:${hashFullString(t.summary || "")}`
    )
    .join("|");

  const stateInputDigest =
    input.stateInputPayload !== undefined
      ? hashFullString(JSON.stringify(input.stateInputPayload))
      : "none";

  return {
    chatBindingKey: input.chatBindingKey,
    anchorFloor: actualFloor,
    swipeId,
    branchSig,
    fullProseDigest: hashFullString(prefixChain),
    anchorFloorProseLength: fullAnchorProse.length,
    stateInputDigest,
  };
}

/**
 * Validates whether an async Chronicle curation patch anchored at `anchor` may be committed
 * against the live chat timeline & live structured state inputs up to `anchor.anchorFloor`.
 */
export function validateAsyncCommitAgainstLiveTimeline(
  anchor: ChronicleBranchFingerprint,
  live: {
    chatBindingKey: string;
    turns: CuratorChatTurn[];
    stateInputPayloadAtAnchor?: unknown;
  }
): AsyncCommitValidation {
  if (live.chatBindingKey !== anchor.chatBindingKey) {
    return {
      ok: false,
      outcome: "rejected_binding_mismatch",
      reason: `分支绑定已切换（任务锚定 ${anchor.chatBindingKey}，当前激活 ${live.chatBindingKey}），已拦截过期异步结果。`,
      coldBoundaryFloor: anchor.anchorFloor,
      preservedHotFloors: [],
    };
  }

  const sorted = [...live.turns].sort((a, b) => a.floor - b.floor);
  const liveMaxFloor = sorted.length > 0 ? sorted[sorted.length - 1].floor : -1;
  if (liveMaxFloor < anchor.anchorFloor) {
    return {
      ok: false,
      outcome: "rejected_floor_rollback",
      reason: `当前最高楼层 F${Math.max(0, liveMaxFloor)} 低于任务锚定楼层 F${anchor.anchorFloor}（发生删楼或回滚），已丢弃过期异步结果。`,
      coldBoundaryFloor: anchor.anchorFloor,
      preservedHotFloors: [],
    };
  }

  const liveAnchorTurn = sorted.find((t) => t.floor === anchor.anchorFloor);
  if (!liveAnchorTurn) {
    return {
      ok: false,
      outcome: "rejected_floor_rollback",
      reason: `锚定楼层 F${anchor.anchorFloor} 在当前时间线上已不存在，已丢弃过期异步结果。`,
      coldBoundaryFloor: anchor.anchorFloor,
      preservedHotFloors: [],
    };
  }

  if (liveAnchorTurn.swipeId !== anchor.swipeId) {
    return {
      ok: false,
      outcome: "rejected_swipe_mismatch",
      reason: `锚定楼层 F${anchor.anchorFloor} 已切换 Swipe（任务锚定 S${anchor.swipeId}，当前为 S${liveAnchorTurn.swipeId}），已拦截过期写入。`,
      coldBoundaryFloor: anchor.anchorFloor,
      preservedHotFloors: [],
    };
  }

  const liveAtAnchorFp = computeChronicleFingerprint({
    chatBindingKey: live.chatBindingKey,
    turns: sorted,
    anchorFloor: anchor.anchorFloor,
    stateInputPayload: live.stateInputPayloadAtAnchor,
  });

  if (
    liveAnchorTurn.prose.length > anchor.anchorFloorProseLength &&
    liveAtAnchorFp.fullProseDigest !== anchor.fullProseDigest
  ) {
    return {
      ok: false,
      outcome: "rejected_anchor_continued",
      reason: `锚定楼层 F${anchor.anchorFloor} 发生了续写（Continue，字数 ${anchor.anchorFloorProseLength} → ${liveAnchorTurn.prose.length}），旧整理结果已过期并被拦截。`,
      coldBoundaryFloor: anchor.anchorFloor,
      preservedHotFloors: [],
    };
  }

  if (
    liveAtAnchorFp.branchSig !== anchor.branchSig ||
    liveAtAnchorFp.fullProseDigest !== anchor.fullProseDigest
  ) {
    return {
      ok: false,
      outcome: "rejected_prose_diverged",
      reason: `F0–F${anchor.anchorFloor} 全文指纹已变化（含旧楼尾部改写、重生成或摘要变更），已拒绝过期写入。`,
      coldBoundaryFloor: anchor.anchorFloor,
      preservedHotFloors: [],
    };
  }

  if (anchor.stateInputDigest !== "none") {
    if (liveAtAnchorFp.stateInputDigest === "none") {
      return {
        ok: false,
        outcome: "rejected_state_input_missing",
        reason: `任务锚点依赖 F0–F${anchor.anchorFloor} 结构化公开状态输入校验，但提交方未提供当前状态输入（禁止跳过校验），已拒绝写入。`,
        coldBoundaryFloor: anchor.anchorFloor,
        preservedHotFloors: [],
      };
    }
    if (liveAtAnchorFp.stateInputDigest !== anchor.stateInputDigest) {
      return {
        ok: false,
        outcome: "rejected_state_input_diverged",
        reason: `F0–F${anchor.anchorFloor} 依赖的公开状态账输入已变更，已拦截过期异步写入。`,
        coldBoundaryFloor: anchor.anchorFloor,
        preservedHotFloors: [],
      };
    }
  }

  const preservedHotFloors = sorted
    .filter((t) => t.floor > anchor.anchorFloor)
    .map((t) => t.floor);

  if (preservedHotFloors.length > 0) {
    return {
      ok: true,
      outcome: "accepted_cold_hot_merge",
      reason: `纯追加冷热合入成功：F0–F${anchor.anchorFloor} 全文与状态输入指纹一致，已合入冷段并无损保留新增楼层（${preservedHotFloors.map((f) => `F${f}`).join("、")}）。`,
      coldBoundaryFloor: anchor.anchorFloor,
      preservedHotFloors,
    };
  }

  return {
    ok: true,
    outcome: "accepted_exact",
    reason: `全文与状态输入指纹完全匹配（F${anchor.anchorFloor} · S${anchor.swipeId} · ${anchor.branchSig}），已安全合入。`,
    coldBoundaryFloor: anchor.anchorFloor,
    preservedHotFloors: [],
  };
}

/**
 * PHYSICAL INPUT-SIDE UNIFIED SOURCE-PERMISSION & TIME-BOUNDARY FIREWALL (Track A v4):
 *
 * Enforces ONE consistent provenance gate across ALL backend channels:
 * - `recentFacts` / `dormantFacts` -> `assessPublicFactVisibility` (deduplicated per floor+excerpt, ZERO semantic inheritance!)
 * - `coldMilestones` -> `verifyBackendCandidateAgainstPublicProse`
 * - `relationNotes` -> `verifyBackendCandidateAgainstPublicProse({ requireExactVerbatim: true })`
 * - `plantedTraces.echo` & `plantedTraces.payoffNote` -> `verifyBackendCandidateAgainstPublicProse`
 * - `confirmedPublicCharacters` -> strictly `charName` + `characterArcs[].name` appearing in `<= asOfFloor` `chat_prose`!
 */
export function buildPlayerSafeChronicleInput(
  source: CuratorSourceBundle,
  opts?: { asOfFloor?: number }
): PlayerSafeChronicleInput {
  const allTurns = extractCuratorChatTurns(source.chat);
  const maxAvailableFloor =
    allTurns.length > 0
      ? allTurns[allTurns.length - 1].floor
      : Math.max(0, source.state.micro.lastSyncedFloor || 0);
  const effectiveAsOfFloor =
    typeof opts?.asOfFloor === "number"
      ? Math.max(0, Math.min(opts.asOfFloor, maxAvailableFloor))
      : maxAvailableFloor;

  const turns = allTurns.filter((t) => t.floor <= effectiveAsOfFloor);
  const macro = source.state.macro;
  const micro = source.state.micro;

  // Build confirmed public human character registry strictly from explicit character schemas
  // (`charName` + `characterArcs[].name`) AND require actual presence in `<= effectiveAsOfFloor` `chat_prose`!
  // Shops (`东街阵器铺`), items (`黄铜挂钟`), organizations, locations, or future unrevealed names NEVER enter!
  const allPublicProseUpToAsOf = turns
    .filter((t) => t.sourceKind === "chat_prose")
    .map((t) => t.prose)
    .join("\n");
  const normUser = source.userName.trim().toLowerCase();
  const candidatePersonNames = new Set<string>();
  if (source.charName?.trim()) candidatePersonNames.add(source.charName.trim());
  for (const arc of macro.characterArcs || []) {
    if (arc?.name?.trim()) candidatePersonNames.add(arc.name.trim());
  }
  const confirmedPublicCharacters = Array.from(candidatePersonNames).filter((name) => {
    const low = name.toLowerCase();
    if (!name || low === normUser || low === "玩家" || low === "主角") return false;
    return allPublicProseUpToAsOf.includes(name);
  });

  const allRawFacts: LedgerFactRecord[] = [
    ...(Array.isArray(macro.dormantFacts) ? macro.dormantFacts : []),
    ...(Array.isArray(micro.recentFacts) ? micro.recentFacts : []),
  ];

  const rawFactFloorById = new Map<string, number>();
  for (let i = 0; i < allRawFacts.length; i++) {
    const f = allRawFacts[i];
    if (!f) continue;
    const id = f.id?.trim() || `EV_F${f.floor}_${i + 1}`;
    rawFactFloorById.set(id, f.floor);
  }

  let unoccurredPlansStripped = 0;
  let ungroundedFactsWithheld = 0;
  let backendSemanticsStrippedToProse = 0;
  let backendRelationNotesWithheld = 0;
  let backendMilestonesWithheld = 0;
  let backendTracesWithheld = 0;
  let traceDesignsStrippedToProse = 0;
  let futurePayoffsWithheld = 0;

  const withheldFactsAudit: WithheldFactAuditEntry[] = [];
  const seenFactKey = new Set<string>();
  const seenExcerptKey = new Set<string>();
  const publicFacts: PlayerSafeChronicleInput["publicFacts"] = [];

  for (let i = 0; i < allRawFacts.length; i++) {
    const rec = allRawFacts[i];
    if (!rec || !String(rec.fact || "").trim()) continue;
    if (rec.floor > effectiveAsOfFloor) continue;

    const id = rec.id?.trim() || `EV_F${rec.floor}_${i + 1}`;
    const dedupeKey = `${rec.floor}::${id}`;
    if (seenFactKey.has(dedupeKey)) continue;
    seenFactKey.add(dedupeKey);

    const visibility = assessPublicFactVisibility({
      rec,
      userName: source.userName,
      turnsUpToAsOf: turns,
      confirmedPublicCharacters,
    });

    if (!visibility.admitted) {
      if (visibility.reason === "planned_unoccurred") {
        unoccurredPlansStripped += 1;
      } else {
        ungroundedFactsWithheld += 1;
      }
      withheldFactsAudit.push({
        id,
        floor: rec.floor,
        sourceChannel: "fact_ledger",
        reason: visibility.reason,
      });
      continue;
    }

    if (visibility.backendSemanticsWithheld) {
      backendSemanticsStrippedToProse += 1;
      withheldFactsAudit.push({
        id,
        floor: rec.floor,
        sourceChannel: "fact_ledger",
        reason: "backend_semantics_unverified_prose_only_emitted",
      });
    }

    // Deduplicate conflicting backend records that point to the exact same verified prose sentence on the same floor!
    const excerptDedupeKey = `${visibility.matchedFloor}::${normalizeForLookup(visibility.evidenceQuote)}`;
    if (seenExcerptKey.has(excerptDedupeKey)) {
      continue;
    }
    seenExcerptKey.add(excerptDedupeKey);

    const supFloor = rec.supersededById ? rawFactFloorById.get(rec.supersededById) : undefined;
    const safeSupersededById =
      rec.supersededById && typeof supFloor === "number" && supFloor <= effectiveAsOfFloor
        ? rec.supersededById
        : undefined;
    const safeRelatedIds = (Array.isArray(rec.relatedIds) ? rec.relatedIds : []).filter((rid) => {
      const rf = rawFactFloorById.get(rid);
      return typeof rf === "number" && rf <= effectiveAsOfFloor;
    });

    publicFacts.push({
      id,
      floor: rec.floor,
      swipeId: typeof rec.swipeId === "number" ? rec.swipeId : 0,
      branchSig:
        rec.branchSig ||
        computeBranchSig({
          chatBindingKey: source.chatBindingKey,
          floor: rec.floor,
          swipeId: rec.swipeId ?? 0,
        }),
      fact: visibility.publicText,
      epistemicTier: visibility.tier,
      // Confirmed ONLY as "this prose excerpt appeared on screen", never inheriting backend certainty semantics!
      certainty: "confirmed",
      provenanceKind: visibility.provenanceKind,
      involvedEntities: visibility.verifiedEntities,
      holders: visibility.verifiedHolders,
      evidence: visibility.evidenceQuote,
      relatedIds: safeRelatedIds,
      supersededById: safeSupersededById,
      supersededAtFloor: safeSupersededById ? supFloor : undefined,
    });
  }

  publicFacts.sort((a, b) => a.floor - b.floor || a.id.localeCompare(b.id));
  const admittedFactIdSet = new Set(publicFacts.map((f) => f.id));

  for (const pf of publicFacts) {
    pf.relatedIds = pf.relatedIds.filter((rid) => admittedFactIdSet.has(rid));
    if (pf.supersededById && !admittedFactIdSet.has(pf.supersededById)) {
      pf.supersededById = undefined;
      pf.supersededAtFloor = undefined;
    }
  }

  // Unified gate for `macro.coldMilestones` (Brain inscriptions NEVER bypass public prose verification!)
  const milestones: PlayerSafeChronicleInput["milestones"] = [];
  for (const m of Array.isArray(macro.coldMilestones) ? macro.coldMilestones : []) {
    if (!m || m.floor > effectiveAsOfFloor) continue;
    const check = verifyBackendCandidateAgainstPublicProse({
      sourceChannel: "milestone",
      text: m.inscription,
      targetFloor: m.floor,
      turnsUpToAsOf: turns,
      entityHints: confirmedPublicCharacters,
    });
    if (!check.admitted || !check.provenanceKind) {
      backendMilestonesWithheld += 1;
      withheldFactsAudit.push({
        id: m.id,
        floor: m.floor,
        sourceChannel: "milestone",
        reason: check.auditReason || "backend_milestone_no_public_prose_grounding",
      });
      continue;
    }
    if (check.backendTextStripped) {
      backendSemanticsStrippedToProse += 1;
      withheldFactsAudit.push({
        id: m.id,
        floor: m.floor,
        sourceChannel: "milestone",
        reason: "backend_semantics_unverified_prose_only_emitted",
      });
    }
    milestones.push({
      id: m.id,
      volume: m.volume,
      floor: m.floor,
      inscription: check.publicText,
      provenanceKind: check.provenanceKind,
      evidenceQuote: check.verifiedProseExcerpt,
    });
  }

  // Unified gate for `macro.relationNotes` (Brain relationship judgments MUST NOT leak unverified into Track A!)
  const allRelationNotes = Array.isArray(macro.relationNotes) ? macro.relationNotes : [];
  const relationNotes: PlayerSafeChronicleInput["relationNotes"] = [];
  for (const r of allRelationNotes) {
    if (!r || r.floor > effectiveAsOfFloor) continue;
    const check = verifyBackendCandidateAgainstPublicProse({
      sourceChannel: "relation_note",
      text: r.note,
      targetFloor: r.floor,
      turnsUpToAsOf: turns,
      entityHints: [r.subject],
      requireExactVerbatim: true,
    });
    if (!check.admitted || !check.exactVerbatimInProse) {
      backendRelationNotesWithheld += 1;
      withheldFactsAudit.push({
        id: r.id,
        floor: r.floor,
        sourceChannel: "relation_note",
        reason: "backend_judgment_no_public_prose_grounding",
      });
      continue;
    }
    const laterSameSubject = allRelationNotes
      .filter((other) => other.subject === r.subject && other.floor > r.floor)
      .sort((a, b) => a.floor - b.floor)[0];
    const supersededWithinWindow =
      r.status === "superseded" &&
      (!laterSameSubject || laterSameSubject.floor <= effectiveAsOfFloor);
    relationNotes.push({
      id: r.id,
      subject: r.subject,
      note: check.publicText,
      floor: r.floor,
      status: supersededWithinWindow ? "superseded" : "active",
      provenanceKind: "direct_chat_prose",
      supersededAtFloor:
        supersededWithinWindow && laterSameSubject ? laterSameSubject.floor : undefined,
    });
  }

  // Unified gate for `macro.plantedTraces` (`echo` & `payoffNote`):
  // Sync resolving a trace proves ONLY that its narrative function may have occurred — NEVER that every detail
  // in the original design card appeared verbatim in prose!
  const landedTraces: PlayerSafeChronicleInput["landedTraces"] = [];
  for (const tr of Array.isArray(macro.plantedTraces) ? macro.plantedTraces : []) {
    if (!tr || tr.floor > effectiveAsOfFloor) continue;

    const echoCheck = verifyBackendCandidateAgainstPublicProse({
      sourceChannel: "planted_trace",
      text: tr.echo,
      targetFloor: tr.floor,
      turnsUpToAsOf: turns,
      entityHints: [tr.focus, ...confirmedPublicCharacters],
    });

    if (!echoCheck.admitted || !echoCheck.provenanceKind) {
      backendTracesWithheld += 1;
      withheldFactsAudit.push({
        id: tr.id,
        floor: tr.floor,
        sourceChannel: "planted_trace",
        reason: echoCheck.auditReason || "trace_design_no_public_prose_grounding",
      });
      continue;
    }

    if (echoCheck.backendTextStripped) {
      traceDesignsStrippedToProse += 1;
      withheldFactsAudit.push({
        id: tr.id,
        floor: tr.floor,
        sourceChannel: "planted_trace",
        reason: "trace_design_partially_landed_prose_only",
      });
    }

    let safePayoffFloor: number | undefined;
    let safePayoffNote: string | undefined;
    let safePayoffProvenance: "direct_chat_prose" | "prose_excerpt_only" | undefined;

    if (tr.payoffNote) {
      const payoffInWindow =
        typeof tr.payoffFloor === "number" && tr.payoffFloor <= effectiveAsOfFloor;
      if (!payoffInWindow) {
        futurePayoffsWithheld += 1;
      } else {
        const payoffCheck = verifyBackendCandidateAgainstPublicProse({
          sourceChannel: "trace_payoff",
          text: tr.payoffNote,
          targetFloor: tr.payoffFloor!,
          turnsUpToAsOf: turns,
          entityHints: [tr.focus, ...confirmedPublicCharacters],
        });
        if (payoffCheck.admitted && payoffCheck.provenanceKind) {
          safePayoffFloor = tr.payoffFloor;
          safePayoffNote = payoffCheck.publicText;
          safePayoffProvenance = payoffCheck.provenanceKind;
          if (payoffCheck.backendTextStripped) {
            traceDesignsStrippedToProse += 1;
            withheldFactsAudit.push({
              id: `${tr.id}_PAYOFF`,
              floor: tr.payoffFloor!,
              sourceChannel: "trace_payoff",
              reason: "trace_design_partially_landed_prose_only",
            });
          }
        } else {
          backendTracesWithheld += 1;
          withheldFactsAudit.push({
            id: `${tr.id}_PAYOFF`,
            floor: tr.payoffFloor!,
            sourceChannel: "trace_payoff",
            reason: "trace_design_no_public_prose_grounding",
          });
        }
      }
    }

    const safeRelatedFactIds = (Array.isArray(tr.relatedFactIds) ? tr.relatedFactIds : []).filter(
      (fid) => {
        const ff = rawFactFloorById.get(fid);
        return typeof ff === "number" && ff <= effectiveAsOfFloor && admittedFactIdSet.has(fid);
      }
    );

    // Focus label is kept ONLY if it literally appeared in <= tr.floor public prose (never leaked from backstage!)
    const proseUpToTraceFloor = turns
      .filter((t) => t.sourceKind === "chat_prose" && t.floor <= tr.floor)
      .map((t) => t.prose)
      .join("\n");
    const safeFocus =
      tr.focus?.trim() && proseUpToTraceFloor.includes(tr.focus.trim())
        ? tr.focus.trim()
        : "";

    landedTraces.push({
      id: tr.id,
      focus: safeFocus,
      echo: echoCheck.publicText,
      floor: tr.floor,
      swipeId: tr.swipeId,
      status: safePayoffFloor !== undefined
        ? (tr.status ?? "paid_off")
        : tr.status === "retired"
          ? "retired"
          : "planted",
      provenanceKind: echoCheck.provenanceKind,
      payoffFloor: safePayoffFloor,
      payoffNote: safePayoffNote,
      payoffProvenanceKind: safePayoffProvenance,
      relatedFactIds: safeRelatedFactIds,
    });
  }

  const seedSecretsStripped = (macro.seeds || []).filter((s) => Boolean(s.secret_truth?.trim())).length;
  const clockSecretsStripped = (macro.clocks || []).filter((c) =>
    Boolean(c.secret_consequence?.trim() || c.spilloverHint?.trim())
  ).length;
  const hardLedgerVerdictsStripped = (macro.hardLedgers || []).filter((h) =>
    Boolean(h.backstageVerdict?.trim())
  ).length;
  const unlandedSparksStripped = (macro.sparks || []).filter((s) => s.status !== "consumed").length;

  const stateInputPayload = buildChronicleStateInputPayload({
    confirmedPublicCharacters,
    publicFacts,
    milestones,
    relationNotes,
    landedTraces,
  });

  const fingerprint = computeChronicleFingerprint({
    chatBindingKey: source.chatBindingKey,
    turns,
    anchorFloor: effectiveAsOfFloor,
    stateInputPayload,
  });

  // Anti-backflow for volumeNumber & volumeTitle:
  const isAtLatestFloor = effectiveAsOfFloor === maxAvailableFloor;
  const rawMilestonesUpToAsOf = (Array.isArray(macro.coldMilestones) ? macro.coldMilestones : []).filter(
    (m) => m.floor <= effectiveAsOfFloor
  );
  const derivedVolumeNumber = isAtLatestFloor
    ? macro.arcWave?.volumeNumber || 1
    : rawMilestonesUpToAsOf.length > 0
      ? Math.max(...rawMilestonesUpToAsOf.map((m) => m.volume))
      : 1;
  const derivedVolumeTitle = isAtLatestFloor
    ? macro.arcWave?.volumeTitle || source.title
    : source.title;

  return {
    channel: "player_chronicle_safe",
    chatBindingKey: source.chatBindingKey,
    userName: source.userName,
    charName: source.charName,
    asOfFloor: effectiveAsOfFloor,
    fingerprint,
    volumeNumber: derivedVolumeNumber,
    volumeTitle: derivedVolumeTitle,
    inWorldTimeAnchor: isAtLatestFloor ? micro.inWorldTimeAnchor || "" : "",
    turns,
    confirmedPublicCharacters,
    publicFacts,
    milestones,
    relationNotes,
    landedTraces,
    withheldFactsAudit,
    strippedBackstageStats: {
      backstageVaultChars: String(macro.backstageVault || "").trim().length,
      brainNotesChars: String(macro.latestBrainNotes || "").trim().length,
      seedSecretsStripped,
      clockSecretsStripped,
      hardLedgerVerdictsStripped,
      unlandedSparksStripped,
      unoccurredPlansStripped,
      ungroundedFactsWithheld,
      backendSemanticsStrippedToProse,
      backendRelationNotesWithheld,
      backendMilestonesWithheld,
      backendTracesWithheld,
      traceDesignsStrippedToProse,
      futurePayoffsWithheld,
    },
  };
}

/**
 * Audits any serialized player-side payload/prompt/store against forbidden secret or future-reveal strings.
 */
export function auditPayloadForSecretLeaks(
  payload: unknown,
  forbiddenSecretMarkers: string[]
): string[] {
  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload || "");
  const leaks: string[] = [];
  for (const rawMarker of forbiddenSecretMarkers) {
    const marker = String(rawMarker || "").trim();
    if (!marker) continue;
    if (serialized.includes(marker)) {
      leaks.push(marker);
    }
  }
  return leaks;
}

/**
 * Builds the authorized backstage-only input for Track B (Isolated Offscreen Ecology).
 * Physically separate channel from Track A — NEVER fed back into World Chronicle.
 */
export function buildBackstageOffscreenInput(
  source: CuratorSourceBundle,
  derivedEvidence: DerivedOffscreenContextReport,
  demoActorDossiers: OffscreenActorDossier[],
  elapsedTimeLabel: string
): BackstageOffscreenInput {
  const macro = source.state.macro;
  const micro = source.state.micro;
  const turns = extractCuratorChatTurns(source.chat);
  const baseFloor = turns.length > 0 ? turns[turns.length - 1].floor : micro.lastSyncedFloor;

  return {
    channel: "backstage_isolated_only",
    chatBindingKey: source.chatBindingKey,
    baseFloor,
    inWorldTimeAnchor: micro.inWorldTimeAnchor || "",
    elapsedTimeLabel,
    backstageVaultSummary: String(macro.backstageVault || "").trim().slice(0, 1200),
    activeClocks: (macro.clocks || []).map((c) => ({
      id: c.id,
      title: c.title,
      progress: c.progress,
      maxSteps: c.maxSteps,
      status: c.status,
      onstageSign: c.onstage_sign,
      secretConsequence: c.secret_consequence,
    })),
    hardLedgersSummary: (macro.hardLedgers || []).map((h) => ({
      id: h.id,
      title: h.title,
      parties: [...h.parties],
      status: h.status,
      backstageVerdict: String(h.backstageVerdict || "").trim(),
    })),
    derivedEvidence,
    demoActorDossiers: demoActorDossiers.map((a) => ({
      ...a,
      ownGoals: [...a.ownGoals],
      capabilities: [...a.capabilities],
      knownInfo: [...a.knownInfo],
      blindSpots: [...a.blindSpots],
      resources: [...a.resources],
      relationships: [...a.relationships],
      unresolvedStakesWithPc: [...a.unresolvedStakesWithPc],
    })),
  };
}
