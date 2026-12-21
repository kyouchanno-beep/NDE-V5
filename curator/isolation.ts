import { computeBranchSig, sanitizeEpistemicType, sanitizeFactCertainty } from "../nde-v5/ledger";
import { extractSummaryFromMessage, stripSillyTavernComments } from "../nde-v5/harvester";
import type { EpistemicType, LedgerFactRecord, NdeV5State } from "../nde-v5/types";
import type { RawChatMessage } from "../nde-v5/harvester";
import type {
  AsyncCommitValidation,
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

function normalizeForLookup(text: string): string {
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

/**
 * Splits a public chat_prose turn into complete readable sentences (preserving quotes/punctuation)
 * so candidate lookup can return an authentic verbatim prose excerpt.
 */
function splitProseIntoSentences(prose: string): string[] {
  const rawParts = String(prose || "")
    .split(/(?<=[。！？!?\n])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);
  if (rawParts.length === 0 && prose.trim()) {
    return [prose.trim()];
  }
  return rawParts;
}

/**
 * CANDIDATE PROSE LOCATOR (NEVER authorizes unverified backend commentary!).
 *
 * Strict invariants:
 * 1. Searches ONLY `sourceKind === "chat_prose"` (NEVER `historical_summary_only`!).
 * 2. Searches ONLY `turn.floor === targetFloor` or `(turn.floor === targetFloor - 1 && turn.role === "user")`.
 *    STRICTLY `<= targetFloor` — NEVER looks ahead to `targetFloor + 1`!
 *    This guarantees 100% consistency between `ingest(maxFloor: K)` and `project(ingest().store, K)`.
 * 3. Strips entity/holder names from overlap scoring so pure name mention never matches unrelated prose.
 * 4. Returns:
 *    - `exactFactVerbatimInProse`: true ONLY when the ENTIRE `rec.fact` (normalized) appears verbatim
 *      inside the matched floor's `chat_prose`!
 *    - `verifiedProseExcerpt`: the actual verbatim sentence(s) from `chat_prose` (guaranteed 0 backend secrets!).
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
  verifiedProseExcerpt: string;
  matchedTurn: CuratorChatTurn | null;
} {
  const { evidence, fact, targetFloor, turnsUpToAsOf } = params;

  // STRICT <= targetFloor boundary: ONLY exact targetFloor, or immediately preceding user prompt (targetFloor - 1).
  // NEVER targetFloor + 1 (eliminates F5 borrowing F6 premature reveal!) and NEVER historical_summary_only!
  const candidateTurns = turnsUpToAsOf
    .filter(
      (t) =>
        t.sourceKind === "chat_prose" &&
        t.prose.length > 0 &&
        (t.floor === targetFloor || (t.floor === targetFloor - 1 && t.role === "user"))
    )
    .sort((a, b) => b.floor - a.floor); // prefer exact targetFloor first

  if (candidateTurns.length === 0) {
    return {
      matched: false,
      exactFactVerbatimInProse: false,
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

  const scoreProbeAgainstSentence = (
    probe: string,
    sentence: string
  ): { score: number; nonEntityHits: number; directSpan: boolean } => {
    const normProbe = normalizeForLookup(probe);
    const normSent = normalizeForLookup(sentence);
    if (!normProbe || !normSent) return { score: 0, nonEntityHits: 0, directSpan: false };

    let directSpan = false;
    if (normProbe.length >= 6) {
      for (let i = 0; i <= normProbe.length - 6; i += 2) {
        const seg = normProbe.slice(i, i + 6);
        if (normSent.includes(seg) && !entityNames.has(seg)) {
          directSpan = true;
          break;
        }
      }
    }
    const tokens = extractLookupTokens(probe).filter((tok) => !isPureEntityToken(tok));
    if (tokens.length === 0) return { score: directSpan ? 1 : 0, nonEntityHits: 0, directSpan };

    let hits = 0;
    for (const tok of tokens) {
      if (normSent.includes(tok)) hits += 1;
    }
    const ratio = hits / tokens.length;
    return {
      score: (directSpan ? 1 : 0) + ratio + Math.min(0.5, hits * 0.05),
      nonEntityHits: hits,
      directSpan,
    };
  };

  const normFact = normalizeForLookup(fact);

  for (const turn of candidateTurns) {
    const normTurnProse = normalizeForLookup(turn.prose);
    const exactFactVerbatimInProse =
      normFact.length >= 4 && normTurnProse.includes(normFact);

    const sentences = splitProseIntoSentences(turn.prose);
    const scoredSentences: Array<{ idx: number; sentence: string; score: number }> = [];

    for (let i = 0; i < sentences.length; i++) {
      const sent = sentences[i];
      const evScore =
        evidence.trim().length >= 4
          ? scoreProbeAgainstSentence(evidence, sent)
          : { score: 0, nonEntityHits: 0, directSpan: false };
      const factScore =
        fact.trim().length >= 4
          ? scoreProbeAgainstSentence(fact, sent)
          : { score: 0, nonEntityHits: 0, directSpan: false };

      const evOk = evScore.directSpan || evScore.nonEntityHits >= 3;
      const factOk = factScore.directSpan || factScore.nonEntityHits >= 3;
      if (evOk || factOk) {
        scoredSentences.push({
          idx: i,
          sentence: sent,
          score: Math.max(evScore.score, factScore.score),
        });
      }
    }

    if (exactFactVerbatimInProse) {
      const excerpt =
        scoredSentences.length > 0
          ? scoredSentences
              .sort((a, b) => b.score - a.score)
              .slice(0, 2)
              .sort((a, b) => a.idx - b.idx)
              .map((s) => s.sentence)
              .join("")
          : turn.prose.slice(0, 180);
      return {
        matched: true,
        exactFactVerbatimInProse: true,
        verifiedProseExcerpt: excerpt,
        matchedTurn: turn,
      };
    }

    if (scoredSentences.length > 0) {
      // Pick up to 2 best matching verbatim sentences in original reading order
      const best = scoredSentences
        .sort((a, b) => b.score - a.score)
        .slice(0, 2)
        .sort((a, b) => a.idx - b.idx)
        .map((s) => s.sentence)
        .join("");
      return {
        matched: true,
        exactFactVerbatimInProse: false,
        verifiedProseExcerpt: best,
        matchedTurn: turn,
      };
    }
  }

  return {
    matched: false,
    exactFactVerbatimInProse: false,
    verifiedProseExcerpt: "",
    matchedTurn: null,
  };
}

/**
 * PROVENANCE-FIRST PUBLIC EVIDENCE BOUNDARY (Round-3 Redesign):
 *
 * Core Principle:
 * "A verbatim prose excerpt can ONLY prove ITSELF — it can NEVER authorize unverified
 *  backend motives, secret identities, codewords, or commentary attached to a LedgerFactRecord!"
 *
 * Rules:
 * 1) `plan` -> ALWAYS withheld (`planned_unoccurred`).
 * 2) Locate matching verbatim sentence(s) ONLY in `chat_prose` at `<= rec.floor` (exact floor or floor-1 user turn).
 * 3) If NO matching `chat_prose` sentence exists -> CONSERVATIVELY WITHHOLD entire record!
 *    (Covers private NPC secrets, unexpressed NPC beliefs, F5-borrowing-F6, and summary-only floors.)
 * 4) If a matching `chat_prose` sentence IS found:
 *    - If `rec.fact` itself is verbatim in that floor's `chat_prose`:
 *      admit with `provenanceKind: "direct_chat_prose"` and `publicText: rec.fact`.
 *    - Otherwise (`rec.fact` is backend paraphrase/commentary which COULD carry Trojan-Horse backstage text!):
 *      - STRIP `rec.fact` completely and log `backend_semantics_unverified_prose_only_emitted` in audit!
 *      - Emit ONLY `verifiedProseExcerpt` drawn verbatim from `chat_prose` (`provenanceKind: "prose_excerpt_only"`)!
 *      - Filter `involvedEntities` and `holders` so ONLY names actually present in `<= rec.floor` `chat_prose`
 *        (or PC) are preserved — preventing secret names tucked into metadata from leaking!
 */
export function assessPublicFactVisibility(params: {
  rec: LedgerFactRecord;
  userName: string;
  turnsUpToAsOf: CuratorChatTurn[];
}):
  | {
      admitted: true;
      tier: PlayerVisibleEpistemicTier;
      provenanceKind: "direct_chat_prose" | "prose_excerpt_only";
      publicText: string;
      evidenceQuote: string;
      verifiedEntities: string[];
      verifiedHolders: string[];
      backendSemanticsWithheld: boolean;
    }
  | {
      admitted: false;
      reason: WithheldFactReason;
    } {
  const { rec, userName, turnsUpToAsOf } = params;
  const eType: EpistemicType = sanitizeEpistemicType(rec.epistemicType, "fact");

  if (eType === "plan") {
    return { admitted: false, reason: "planned_unoccurred" };
  }

  const evidence = String(rec.evidence || "").trim();
  const fact = String(rec.fact || "").trim();
  const holders = Array.isArray(rec.holders) ? rec.holders : [];
  const normUser = userName.trim().toLowerCase();
  const isPcHolder =
    holders.length > 0 &&
    holders.some((h) => {
      const low = h.trim().toLowerCase();
      return low === normUser || low === "玩家" || low === "主角" || low === "pc" || low === "你";
    });

  const located = locatePublicProseCandidate({
    evidence,
    fact,
    targetFloor: rec.floor,
    turnsUpToAsOf,
    involvedEntities: rec.involvedEntities,
    holders: rec.holders,
  });

  if (!located.matched || !located.matchedTurn) {
    if (eType === "belief" || eType === "hypothesis") {
      return { admitted: false, reason: "npc_belief_unexpressed_in_prose" };
    }
    if (!isPcHolder) {
      return { admitted: false, reason: "npc_only_no_public_prose_grounding" };
    }
    return { admitted: false, reason: "unverified_backend_ledger_no_prose" };
  }

  // Verify entity & holder names strictly against <= rec.floor chat_prose so unrevealed names can't leak via metadata!
  const proseUpToRecFloor = turnsUpToAsOf
    .filter((t) => t.sourceKind === "chat_prose" && t.floor <= rec.floor)
    .map((t) => t.prose)
    .join("\n");

  const isPublicEntityName = (name: string): boolean => {
    const trimmed = name.trim();
    if (!trimmed) return false;
    const low = trimmed.toLowerCase();
    if (low === normUser || low === "玩家" || low === "主角") return true;
    return proseUpToRecFloor.includes(trimmed);
  };

  const verifiedEntities = (Array.isArray(rec.involvedEntities) ? rec.involvedEntities : []).filter(
    isPublicEntityName
  );
  const verifiedHolders = holders.filter(isPublicEntityName);

  const tier: PlayerVisibleEpistemicTier =
    eType === "belief" || eType === "hypothesis"
      ? "npc_belief"
      : isPcHolder
        ? "pc_known"
        : "reader_observed";

  if (located.exactFactVerbatimInProse) {
    return {
      admitted: true,
      tier,
      provenanceKind: "direct_chat_prose",
      publicText: fact,
      evidenceQuote: located.verifiedProseExcerpt,
      verifiedEntities,
      verifiedHolders,
      backendSemanticsWithheld: false,
    };
  }

  // ANTI-TROJAN-HORSE GUARANTEE:
  // Backend `rec.fact` is NOT verbatim in chat_prose -> NEVER expose `rec.fact`!
  // Expose ONLY the verified verbatim excerpt directly from chat_prose!
  return {
    admitted: true,
    tier,
    provenanceKind: "prose_excerpt_only",
    publicText: located.verifiedProseExcerpt,
    evidenceQuote: located.verifiedProseExcerpt,
    verifiedEntities,
    verifiedHolders,
    backendSemanticsWithheld: true,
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
}): unknown {
  return {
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
 *
 * FAIL-CLOSED invariants:
 * 1) Branch / chat switch (`rejected_binding_mismatch`)
 * 2) Floor deletion / rollback (`rejected_floor_rollback`)
 * 3) Swipe / reroll at anchorFloor (`rejected_swipe_mismatch`)
 * 4) Continue growth on anchorFloor (`rejected_anchor_continued`)
 * 5) ANY character edit anywhere in `F0..anchorFloor` (`rejected_prose_diverged`)
 * 6) Required structured state input OMITTED by caller (`rejected_state_input_missing`) — NEVER skipped!
 * 7) Structured state input changed up to `anchorFloor` (`rejected_state_input_diverged`)
 * 8) Pure append (`liveMaxFloor > anchorFloor` with intact `F0..anchorFloor` & state) -> `accepted_cold_hot_merge`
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

  // FAIL-CLOSED: If the anchor depends on a structured state digest, omitting `stateInputPayloadAtAnchor`
  // MUST reject rather than silently passing!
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
 * PHYSICAL INPUT-SIDE PERMISSION, PROVENANCE & TIME-BOUNDARY FIREWALL (Track A):
 * Constructs a strictly player-safe, time-bounded (`<= effectiveAsOfFloor`) input package
 * BEFORE any Chronicle extraction, indexing, or prompt assembly.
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
  const withheldFactsAudit: WithheldFactAuditEntry[] = [];
  const seenFactKey = new Set<string>();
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
    });

    if (!visibility.admitted) {
      if (visibility.reason === "planned_unoccurred") {
        unoccurredPlansStripped += 1;
      } else {
        ungroundedFactsWithheld += 1;
      }
      withheldFactsAudit.push({ id, floor: rec.floor, reason: visibility.reason });
      continue;
    }

    if (visibility.backendSemanticsWithheld) {
      backendSemanticsStrippedToProse += 1;
      withheldFactsAudit.push({
        id,
        floor: rec.floor,
        reason: "backend_semantics_unverified_prose_only_emitted",
      });
    }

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
      // Strictly verified public prose text (NEVER unverified backend commentary!)
      fact: visibility.publicText,
      epistemicTier: visibility.tier,
      originalEpistemicType: sanitizeEpistemicType(rec.epistemicType, "fact"),
      certainty: sanitizeFactCertainty(rec.certainty, "confirmed"),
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

  const milestones = (Array.isArray(macro.coldMilestones) ? macro.coldMilestones : [])
    .filter((m) => m.floor <= effectiveAsOfFloor)
    .map((m) => ({
      id: m.id,
      volume: m.volume,
      floor: m.floor,
      inscription: m.inscription,
    }));

  const allRelationNotes = Array.isArray(macro.relationNotes) ? macro.relationNotes : [];
  const relationNotes = allRelationNotes
    .filter((r) => r.floor <= effectiveAsOfFloor)
    .map((r) => {
      const laterSameSubject = allRelationNotes
        .filter((other) => other.subject === r.subject && other.floor > r.floor)
        .sort((a, b) => a.floor - b.floor)[0];
      const supersededWithinWindow =
        r.status === "superseded" &&
        (!laterSameSubject || laterSameSubject.floor <= effectiveAsOfFloor);
      return {
        id: r.id,
        subject: r.subject,
        note: r.note,
        floor: r.floor,
        status: supersededWithinWindow ? ("superseded" as const) : ("active" as const),
        supersededAtFloor:
          supersededWithinWindow && laterSameSubject ? laterSameSubject.floor : undefined,
      };
    });

  let futurePayoffsWithheld = 0;
  const landedTraces = (Array.isArray(macro.plantedTraces) ? macro.plantedTraces : [])
    .filter((tr) => tr.floor <= effectiveAsOfFloor)
    .map((tr) => {
      const payoffVisible =
        typeof tr.payoffFloor === "number" && tr.payoffFloor <= effectiveAsOfFloor;
      if (tr.payoffNote && !payoffVisible) {
        futurePayoffsWithheld += 1;
      }
      const safeRelatedFactIds = (Array.isArray(tr.relatedFactIds) ? tr.relatedFactIds : []).filter(
        (fid) => {
          const ff = rawFactFloorById.get(fid);
          return typeof ff === "number" && ff <= effectiveAsOfFloor && admittedFactIdSet.has(fid);
        }
      );
      return {
        id: tr.id,
        focus: tr.focus,
        echo: tr.echo,
        floor: tr.floor,
        swipeId: tr.swipeId,
        status: payoffVisible
          ? (tr.status ?? "paid_off")
          : tr.status === "retired"
            ? "retired"
            : ("planted" as const),
        payoffFloor: payoffVisible ? tr.payoffFloor : undefined,
        payoffNote: payoffVisible ? tr.payoffNote : undefined,
        relatedFactIds: safeRelatedFactIds,
      };
    });

  const seedSecretsStripped = (macro.seeds || []).filter((s) => Boolean(s.secret_truth?.trim())).length;
  const clockSecretsStripped = (macro.clocks || []).filter((c) =>
    Boolean(c.secret_consequence?.trim() || c.spilloverHint?.trim())
  ).length;
  const hardLedgerVerdictsStripped = (macro.hardLedgers || []).filter((h) =>
    Boolean(h.backstageVerdict?.trim())
  ).length;
  const unlandedSparksStripped = (macro.sparks || []).filter((s) => s.status !== "consumed").length;

  const stateInputPayload = buildChronicleStateInputPayload({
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
  // NEVER backfill latest future Volume 2 title/number into an earlier floor view (e.g. F8)!
  const isAtLatestFloor = effectiveAsOfFloor === maxAvailableFloor;
  const derivedVolumeNumber = isAtLatestFloor
    ? macro.arcWave?.volumeNumber || 1
    : milestones.length > 0
      ? Math.max(...milestones.map((m) => m.volume))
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
