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
  PublicGroundingStatus,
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

/**
 * Cleans raw chat message prose for player-side Chronicle reading without calling any host globals.
 */
export function cleanChatProseForChronicle(rawMes: string): string {
  const withoutComments = stripSillyTavernComments(String(rawMes || ""));
  const withoutInternalTags = withoutComments
    .replace(
      /<(?:summary|wave_summary|thinking|thought|analysis|status|statusbar|mvu)[^>]*>[\s\S]*?<\/(?:summary|wave_summary|thinking|thought|analysis|status|statusbar|mvu)>/gi,
      ""
    )
    .replace(/<[^>]+>/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return withoutInternalTags;
}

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
      prose,
      summary: summary || undefined,
    });
  }
  return turns;
}

function normalizeForGrounding(text: string): string {
  return String(text || "")
    .replace(/[\s，。！？、：；“”"'（）()【】\[\]—…·\-《》,.!?:;<>]/g, "")
    .toLowerCase();
}

function extractGroundingTokens(text: string): string[] {
  const norm = normalizeForGrounding(text);
  const tokens = new Set<string>();
  // CJK contiguous bigrams
  for (let i = 0; i < norm.length - 1; i++) {
    const a = norm.charCodeAt(i);
    const b = norm.charCodeAt(i + 1);
    const isCjkA = a >= 0x4e00 && a <= 0x9fff;
    const isCjkB = b >= 0x4e00 && b <= 0x9fff;
    if (isCjkA && isCjkB) {
      tokens.add(norm.slice(i, i + 2));
    }
  }
  // Latin / numeric words >= 3 chars
  const latinMatches = String(text || "").toLowerCase().match(/[a-z0-9]{3,}/g) || [];
  for (const w of latinMatches) tokens.add(w);
  return Array.from(tokens);
}

/**
 * Checks whether a fact's evidence (or fact text) is genuinely grounded in actual chat prose
 * at or adjacent to `targetFloor` (strictly `<= asOfFloor`).
 * Uses structural character-bigram & substring overlap — NEVER keyword lists, NEVER fabricating
 * unrelated same-floor prose as evidence.
 */
export function verifyProseGrounding(params: {
  evidence: string;
  fact: string;
  targetFloor: number;
  turnsUpToAsOf: CuratorChatTurn[];
  involvedEntities?: string[];
  holders?: string[];
}): {
  grounded: boolean;
  floorProseExists: boolean;
  matchedFloor: number | null;
} {
  const { evidence, fact, targetFloor, turnsUpToAsOf } = params;
  // Candidate window: exact floor first, then adjacent user/assistant pair (targetFloor - 1 / + 1 <= asOfFloor)
  const localTurns = turnsUpToAsOf.filter(
    (t) => Math.abs(t.floor - targetFloor) <= 1
  );
  const exactFloorTurn = turnsUpToAsOf.find((t) => t.floor === targetFloor);
  const floorProseExists = Boolean(exactFloorTurn && (exactFloorTurn.prose || exactFloorTurn.summary));

  if (localTurns.length === 0) {
    return { grounded: false, floorProseExists: false, matchedFloor: null };
  }

  // Strip pure entity/holder names from overlap denominator so merely mentioning a character name
  // on the same floor can NEVER falsely ground an unrevealed backstage secret about that character!
  const entityNames = new Set(
    [...(params.involvedEntities || []), ...(params.holders || [])]
      .map((n) => normalizeForGrounding(n))
      .filter((n) => n.length >= 2)
  );
  const isPureEntityToken = (tok: string): boolean => {
    for (const name of entityNames) {
      if (name.includes(tok)) return true;
    }
    return false;
  };

  const scoreAgainstText = (
    probe: string,
    corpus: string
  ): { ratio: number; nonEntityHits: number; directSpan: boolean } => {
    const normProbe = normalizeForGrounding(probe);
    const normCorpus = normalizeForGrounding(corpus);
    if (!normProbe || !normCorpus) {
      return { ratio: 0, nonEntityHits: 0, directSpan: false };
    }
    // Check for any direct verbatim span >= 6 chars (excluding pure entity names)
    let directSpan = false;
    if (normProbe.length >= 6) {
      for (let i = 0; i <= normProbe.length - 6; i += 2) {
        const seg = normProbe.slice(i, i + 6);
        if (normCorpus.includes(seg) && !entityNames.has(seg)) {
          directSpan = true;
          break;
        }
      }
    }
    const allTokens = extractGroundingTokens(probe);
    const substantiveTokens = allTokens.filter((tok) => !isPureEntityToken(tok));
    if (substantiveTokens.length === 0) {
      return { ratio: 0, nonEntityHits: 0, directSpan };
    }
    let nonEntityHits = 0;
    for (const tok of substantiveTokens) {
      if (normCorpus.includes(tok)) nonEntityHits += 1;
    }
    return {
      ratio: nonEntityHits / substantiveTokens.length,
      nonEntityHits,
      directSpan,
    };
  };

  for (const turn of localTurns) {
    const corpus = `${turn.prose}\n${turn.summary || ""}`;
    if (evidence.trim().length >= 4) {
      const evScore = scoreAgainstText(evidence, corpus);
      if (evScore.directSpan || (evScore.nonEntityHits >= 3 && evScore.ratio >= 0.22)) {
        return { grounded: true, floorProseExists, matchedFloor: turn.floor };
      }
    }
    if (fact.trim().length >= 4) {
      const factScore = scoreAgainstText(fact, corpus);
      if (factScore.directSpan || (factScore.nonEntityHits >= 4 && factScore.ratio >= 0.28)) {
        return { grounded: true, floorProseExists, matchedFloor: turn.floor };
      }
    }
  }

  return { grounded: false, floorProseExists, matchedFloor: null };
}

/**
 * Separates objective truth, PC knowledge, reader prose observation, public NPC beliefs,
 * and backstage/unverified entries conservatively.
 *
 * Rules:
 * - `plan` -> ALWAYS withheld as `planned_unoccurred`.
 * - `belief` / `hypothesis` -> ONLY admitted as `npc_belief` if genuinely grounded in actual prose <= asOfFloor;
 *   unexpressed private NPC thoughts/suspicions are withheld.
 * - `fact`:
 *   - If grounded in chat prose <= asOfFloor:
 *     - PC in holders -> `pc_known`
 *     - PC NOT in holders -> `reader_observed` (preserves cutaway/third-person scenes player read!)
 *   - If NOT grounded in chat prose:
 *     - If PC NOT in holders (NPC-only fact with no prose proof) -> CONSERVATIVELY WITHHOLD!
 *     - If PC IS in holders AND floor prose IS present in chat -> CONSERVATIVELY WITHHOLD (contradicts/unverified against present prose)!
 *     - If PC IS in holders AND floor prose is MISSING (truncated real snapshot) AND explicit non-empty evidence exists ->
 *       admit as `pc_known` with `groundingStatus: "historical_unverified_prose_missing"`.
 *     - Otherwise -> CONSERVATIVELY WITHHOLD.
 */
export function assessPublicFactVisibility(params: {
  rec: LedgerFactRecord;
  userName: string;
  turnsUpToAsOf: CuratorChatTurn[];
}):
  | {
      admitted: true;
      tier: PlayerVisibleEpistemicTier;
      groundingStatus: PublicGroundingStatus;
      evidenceQuote: string;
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

  const grounding = verifyProseGrounding({
    evidence,
    fact,
    targetFloor: rec.floor,
    turnsUpToAsOf,
    involvedEntities: rec.involvedEntities,
    holders: rec.holders,
  });

  if (eType === "belief" || eType === "hypothesis") {
    if (grounding.grounded) {
      return {
        admitted: true,
        tier: "npc_belief",
        groundingStatus: "prose_grounded",
        evidenceQuote: evidence,
      };
    }
    return { admitted: false, reason: "npc_belief_unexpressed_in_prose" };
  }

  // Objective fact (`eType === "fact"`)
  if (grounding.grounded) {
    return {
      admitted: true,
      tier: isPcHolder ? "pc_known" : "reader_observed",
      groundingStatus: "prose_grounded",
      evidenceQuote: evidence,
    };
  }

  // Not grounded in available prose -> apply conservative boundary rules
  if (!isPcHolder) {
    // Non-PC-held fact with no public prose grounding MUST NOT be assumed reader_observed!
    return { admitted: false, reason: "npc_only_no_public_prose_grounding" };
  }

  if (grounding.floorProseExists) {
    // Floor prose IS present, yet neither fact nor evidence grounds in it -> withhold conservatively
    return { admitted: false, reason: "ungrounded_against_present_floor_prose" };
  }

  // Real truncated snapshot where early floor prose is absent, but PC explicitly holds a confirmed fact with recorded evidence
  if (evidence.length >= 4) {
    return {
      admitted: true,
      tier: "pc_known",
      groundingStatus: "historical_unverified_prose_missing",
      evidenceQuote: evidence,
    };
  }

  return { admitted: false, reason: "missing_prose_and_evidence" };
}

/**
 * Computes full-input branch fingerprint covering:
 * - `chatBindingKey`, `anchorFloor`, `swipeId`, `branchSig`
 * - `fullProseDigest`: hashes ENTIRE prose & summary of EVERY turn <= anchorFloor (zero prefix truncation!)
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
    proseAnchor: hashFullString(fullAnchorProse),
  });

  const prefixChain = sorted
    .filter((t) => t.floor <= actualFloor)
    .map(
      (t) =>
        `${t.floor}:${t.role}:${t.swipeId}:${hashFullString(t.prose)}:${hashFullString(t.summary || "")}`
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
 * against the live chat timeline (and optional live structured state inputs up to `anchor.anchorFloor`).
 *
 * Strictly catches:
 * 1) Branch / chat switch (`chatBindingKey` mismatch)
 * 2) Floor deletion / rollback (`liveMaxFloor < anchorFloor` or anchor floor missing)
 * 3) Swipe / reroll at anchorFloor (`swipeId` mismatch)
 * 4) Continue growth on anchorFloor (`prose.length !== anchorFloorProseLength` with same swipeId)
 * 5) ANY character edit anywhere in `F0..anchorFloor` (including tail edits past char 180!)
 * 6) Structured public state input drift up to `anchorFloor` (when `liveStateInputDigest` supplied)
 * 7) Pure append (`liveMaxFloor > anchorFloor` with intact `F0..anchorFloor`) -> safe Cold/Hot merge!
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

  // Explicitly distinguish anchor-floor Continue growth vs general prose rewrite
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

  if (
    anchor.stateInputDigest !== "none" &&
    liveAtAnchorFp.stateInputDigest !== "none" &&
    liveAtAnchorFp.stateInputDigest !== anchor.stateInputDigest
  ) {
    return {
      ok: false,
      outcome: "rejected_state_input_diverged",
      reason: `F0–F${anchor.anchorFloor} 依赖的公开状态账输入已变更，已拦截过期异步写入。`,
      coldBoundaryFloor: anchor.anchorFloor,
      preservedHotFloors: [],
    };
  }

  const preservedHotFloors = sorted
    .filter((t) => t.floor > anchor.anchorFloor)
    .map((t) => t.floor);

  if (preservedHotFloors.length > 0) {
    return {
      ok: true,
      outcome: "accepted_cold_hot_merge",
      reason: `纯追加冷热合入成功：F0–F${anchor.anchorFloor} 全文与输入指纹一致，已合入冷段并无损保留新增楼层（${preservedHotFloors.map((f) => `F${f}`).join("、")}）。`,
      coldBoundaryFloor: anchor.anchorFloor,
      preservedHotFloors,
    };
  }

  return {
    ok: true,
    outcome: "accepted_exact",
    reason: `全文与输入指纹完全匹配（F${anchor.anchorFloor} · S${anchor.swipeId} · ${anchor.branchSig}），已安全合入。`,
    coldBoundaryFloor: anchor.anchorFloor,
    preservedHotFloors: [],
  };
}

/**
 * PHYSICAL INPUT-SIDE PERMISSION & TIME-BOUNDARY FIREWALL (Track A):
 * Constructs a strictly player-safe, time-bounded (`<= effectiveAsOfFloor`) input package
 * BEFORE any Chronicle extraction, indexing, or prompt assembly.
 *
 * Guarantees:
 * 1) Backstage secrets (`backstageVault`, `secret_truth`, `secret_consequence`, `backstageVerdict`,
 *    `latestBrainNotes`, unlanded `sparks`, `nextCatalyst`, `nextShift`, `plan` records) NEVER enter.
 * 2) Temporal anti-backflow at data-construction layer:
 *    - Any turn, fact, milestone, relationNote, or trace with `floor > asOfFloor` is stripped;
 *    - Any `plantedTrace` whose `payoffFloor > asOfFloor` has `payoffFloor` & `payoffNote` physically stripped!
 *    - Any `supersededById` or `relatedIds` pointing to records with `floor > asOfFloor` is stripped!
 * 3) Objective truth vs. player visibility separation:
 *    - Ungrounded NPC-only facts or unexpressed NPC beliefs are conservatively withheld (never promoted to `reader_observed`).
 *    - Valid reader-observed cutaway facts grounded in prose ARE preserved as `reader_observed`.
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

  // Index floor of every raw fact by ID so we can strip forward-pointing relatedIds / supersededById!
  const rawFactFloorById = new Map<string, number>();
  for (let i = 0; i < allRawFacts.length; i++) {
    const f = allRawFacts[i];
    if (!f) continue;
    const id = f.id?.trim() || `EV_F${f.floor}_${i + 1}`;
    rawFactFloorById.set(id, f.floor);
  }

  let unoccurredPlansStripped = 0;
  let ungroundedFactsWithheld = 0;
  const withheldFactsAudit: WithheldFactAuditEntry[] = [];
  const seenFactKey = new Set<string>();
  const publicFacts: PlayerSafeChronicleInput["publicFacts"] = [];

  for (let i = 0; i < allRawFacts.length; i++) {
    const rec = allRawFacts[i];
    if (!rec || !String(rec.fact || "").trim()) continue;
    if (rec.floor > effectiveAsOfFloor) continue;

    const id = rec.id?.trim() || `EV_F${rec.floor}_${i + 1}`;
    const dedupeKey = `${rec.floor}::${rec.fact.trim()}`;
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

    // Time-bound supersededById & relatedIds so future clarifications NEVER leak backward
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
      fact: rec.fact.trim(),
      epistemicTier: visibility.tier,
      originalEpistemicType: sanitizeEpistemicType(rec.epistemicType, "fact"),
      certainty: sanitizeFactCertainty(rec.certainty, "confirmed"),
      groundingStatus: visibility.groundingStatus,
      involvedEntities: Array.isArray(rec.involvedEntities) ? [...rec.involvedEntities] : [],
      holders: Array.isArray(rec.holders) ? [...rec.holders] : [],
      evidence: visibility.evidenceQuote,
      relatedIds: safeRelatedIds,
      supersededById: safeSupersededById,
      supersededAtFloor: safeSupersededById ? supFloor : undefined,
    });
  }

  publicFacts.sort((a, b) => a.floor - b.floor || a.id.localeCompare(b.id));
  const admittedFactIdSet = new Set(publicFacts.map((f) => f.id));

  // Filter relatedIds to admitted public facts only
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

  // Time-bound relationNotes: if a note was superseded ONLY by a later note > effectiveAsOfFloor,
  // it was still ACTIVE as of effectiveAsOfFloor!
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

  // Time-bound landedTraces: STRICTLY separate first-landing (`floor`) from payoff (`payoffFloor`)!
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
        status: payoffVisible ? (tr.status ?? "paid_off") : tr.status === "retired" ? "retired" : ("planted" as const),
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

  const stateInputPayload = {
    publicFacts: publicFacts.map((f) => ({
      id: f.id,
      floor: f.floor,
      fact: f.fact,
      epistemicTier: f.epistemicTier,
      evidence: f.evidence,
      supersededById: f.supersededById,
    })),
    milestones,
    relationNotes,
    landedTraces,
  };

  const fingerprint = computeChronicleFingerprint({
    chatBindingKey: source.chatBindingKey,
    turns,
    anchorFloor: effectiveAsOfFloor,
    stateInputPayload,
  });

  return {
    channel: "player_chronicle_safe",
    chatBindingKey: source.chatBindingKey,
    userName: source.userName,
    charName: source.charName,
    asOfFloor: effectiveAsOfFloor,
    fingerprint,
    volumeNumber: macro.arcWave?.volumeNumber || 1,
    volumeTitle: macro.arcWave?.volumeTitle || source.title,
    inWorldTimeAnchor: effectiveAsOfFloor === maxAvailableFloor ? micro.inWorldTimeAnchor || "" : "",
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
