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
  OffscreenActorDossier,
  PlayerSafeChronicleInput,
  PlayerVisibleEpistemicTier,
} from "./types";

function hashStable(input: string): string {
  let h = 2166136261;
  const str = String(input || "");
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Deterministic structural digest for proving zero mutation of production NdeV5State.
 */
export function computeProductionStateDigest(state: NdeV5State): string {
  return hashStable(JSON.stringify(state));
}

/**
 * Cleans raw chat message prose for player-side Chronicle reading without calling any host globals.
 */
export function cleanChatProseForChronicle(rawMes: string): string {
  const withoutComments = stripSillyTavernComments(String(rawMes || ""));
  const withoutInternalTags = withoutComments
    .replace(/<(?:summary|wave_summary|thinking|thought|analysis|status|statusbar|mvu)[^>]*>[\s\S]*?<\/(?:summary|wave_summary|thinking|thought|analysis|status|statusbar|mvu)>/gi, "")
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

/**
 * Builds the canonical branch fingerprint (`chatBindingKey + anchorFloor + swipeId + branchSig + proseDigest`)
 * used to guard async Curator runs against Swipe, reroll, floor delete, rollback, and chat branching.
 */
export function computeChronicleFingerprint(input: {
  chatBindingKey: string;
  turns: CuratorChatTurn[];
  anchorFloor?: number;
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
  const proseAnchor = anchorTurn ? anchorTurn.prose.slice(0, 120) : "";
  const branchSig = computeBranchSig({
    chatBindingKey: input.chatBindingKey,
    floor: actualFloor,
    swipeId,
    proseAnchor,
  });

  // Digest up to anchorFloor so any earlier floor edit/rewrite is also caught deterministically.
  const prefixChain = sorted
    .filter((t) => t.floor <= actualFloor)
    .map((t) => `${t.floor}:${t.swipeId}:${hashStable(t.prose.slice(0, 160))}`)
    .join("|");

  return {
    chatBindingKey: input.chatBindingKey,
    anchorFloor: actualFloor,
    swipeId,
    branchSig,
    proseDigest: hashStable(prefixChain),
  };
}

/**
 * Validates whether an async Chronicle curation patch anchored at `anchor` may be committed
 * against the live chat timeline (`liveChatBindingKey`, `liveTurns`).
 *
 * Rules:
 * 1) Different chatBindingKey (chat switched / branch forked) -> REJECT.
 * 2) Live max floor < anchorFloor (floor deleted / rolled back) -> REJECT.
 * 3) Live swipeId at anchorFloor != anchor.swipeId (Swipe / reroll) -> REJECT.
 * 4) Prefix prose digest up to anchorFloor diverged (edited/rewritten earlier floor) -> REJECT.
 * 5) Live max floor > anchorFloor (player continued playing during async run) ->
 *    ACCEPT via Cold/Hot merge: patch updates cold segment `<= anchorFloor`,
 *    while preserving all live hot-tail floors `> anchorFloor` untouched.
 */
export function validateAsyncCommitAgainstLiveTimeline(
  anchor: ChronicleBranchFingerprint,
  live: {
    chatBindingKey: string;
    turns: CuratorChatTurn[];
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
  });

  if (
    liveAtAnchorFp.branchSig !== anchor.branchSig ||
    liveAtAnchorFp.proseDigest !== anchor.proseDigest
  ) {
    return {
      ok: false,
      outcome: "rejected_prose_diverged",
      reason: `F0–F${anchor.anchorFloor} 正文指纹已发生变化（发生重生成或手改正文），已拒绝写入避免污染当前分支。`,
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
      reason: `冷热分区安全合入：F0–F${anchor.anchorFloor} 写入绘卷冷段，同时无损保留玩家新推进的热尾楼层（${preservedHotFloors.map((f) => `F${f}`).join("、")}）。`,
      coldBoundaryFloor: anchor.anchorFloor,
      preservedHotFloors,
    };
  }

  return {
    ok: true,
    outcome: "accepted_exact",
    reason: `时间线指纹完全匹配（F${anchor.anchorFloor} · S${anchor.swipeId} · ${anchor.branchSig}），已安全合入。`,
    coldBoundaryFloor: anchor.anchorFloor,
    preservedHotFloors: [],
  };
}

/**
 * Maps an NDE ledger record to one of the 3 player-visible epistemic tiers, or returns null
 * if the record represents an unoccurred plan (`plan`) that must be excluded from historical Chronicle.
 */
export function mapLedgerRecordToPlayerTier(
  rec: LedgerFactRecord,
  userName: string
): PlayerVisibleEpistemicTier | null {
  const eType: EpistemicType = sanitizeEpistemicType(rec.epistemicType, "fact");
  if (eType === "plan") {
    // Unoccurred plans belong to tier 5 (planned_unoccurred) — never written as occurred history.
    return null;
  }
  if (eType === "belief" || eType === "hypothesis") {
    return "npc_belief";
  }
  const holders = Array.isArray(rec.holders) ? rec.holders : [];
  const normUser = userName.trim().toLowerCase();
  const explicitlyHeldByPc =
    holders.length > 0 &&
    holders.some((h) => {
      const low = h.trim().toLowerCase();
      return low === normUser || low === "玩家" || low === "主角" || low === "pc" || low === "你";
    });
  return explicitlyHeldByPc ? "pc_known" : "reader_observed";
}

/**
 * PHYSICAL INPUT-SIDE PERMISSION FIREWALL (Track A):
 * Constructs a strictly player-safe input package BEFORE any Chronicle extraction or prompt assembly.
 * Backstage secrets (`backstageVault`, `secret_truth`, `secret_consequence`, `backstageVerdict`,
 * `latestBrainNotes`, unlanded `sparks`, `nextCatalyst`, `nextShift`, `plan` records) are NEVER copied.
 */
export function buildPlayerSafeChronicleInput(
  source: CuratorSourceBundle
): PlayerSafeChronicleInput {
  const turns = extractCuratorChatTurns(source.chat);
  const fingerprint = computeChronicleFingerprint({
    chatBindingKey: source.chatBindingKey,
    turns,
  });

  const macro = source.state.macro;
  const micro = source.state.micro;

  const combinedFacts: LedgerFactRecord[] = [
    ...(Array.isArray(macro.dormantFacts) ? macro.dormantFacts : []),
    ...(Array.isArray(micro.recentFacts) ? micro.recentFacts : []),
  ];

  let unoccurredPlansStripped = 0;
  const seenFactKey = new Set<string>();
  const publicFacts: PlayerSafeChronicleInput["publicFacts"] = [];

  for (let i = 0; i < combinedFacts.length; i++) {
    const rec = combinedFacts[i];
    if (!rec || !String(rec.fact || "").trim()) continue;
    const tier = mapLedgerRecordToPlayerTier(rec, source.userName);
    if (!tier) {
      unoccurredPlansStripped += 1;
      continue;
    }
    const id = rec.id?.trim() || `EV_F${rec.floor}_${i + 1}`;
    const dedupeKey = `${rec.floor}::${rec.fact.trim()}`;
    if (seenFactKey.has(dedupeKey)) continue;
    seenFactKey.add(dedupeKey);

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
      epistemicTier: tier,
      originalEpistemicType: sanitizeEpistemicType(rec.epistemicType, "fact"),
      certainty: sanitizeFactCertainty(rec.certainty, "confirmed"),
      involvedEntities: Array.isArray(rec.involvedEntities) ? [...rec.involvedEntities] : [],
      holders: Array.isArray(rec.holders) ? [...rec.holders] : [],
      evidence: String(rec.evidence || "").trim(),
      relatedIds: Array.isArray(rec.relatedIds) ? [...rec.relatedIds] : [],
      supersededById: rec.supersededById,
    });
  }

  publicFacts.sort((a, b) => a.floor - b.floor || a.id.localeCompare(b.id));

  const milestones = (Array.isArray(macro.coldMilestones) ? macro.coldMilestones : []).map((m) => ({
    id: m.id,
    volume: m.volume,
    floor: m.floor,
    inscription: m.inscription,
  }));

  const relationNotes = (Array.isArray(macro.relationNotes) ? macro.relationNotes : []).map((r) => ({
    id: r.id,
    subject: r.subject,
    note: r.note,
    floor: r.floor,
    status: r.status,
  }));

  const landedTraces = (Array.isArray(macro.plantedTraces) ? macro.plantedTraces : []).map((t) => ({
    id: t.id,
    focus: t.focus,
    echo: t.echo,
    floor: t.floor,
    swipeId: t.swipeId,
    status: t.status ?? "planted",
    payoffFloor: t.payoffFloor,
    payoffNote: t.payoffNote,
    relatedFactIds: Array.isArray(t.relatedFactIds) ? [...t.relatedFactIds] : [],
  }));

  const seedSecretsStripped = (macro.seeds || []).filter((s) => Boolean(s.secret_truth?.trim())).length;
  const clockSecretsStripped = (macro.clocks || []).filter(
    (c) => Boolean(c.secret_consequence?.trim() || c.spilloverHint?.trim())
  ).length;
  const hardLedgerVerdictsStripped = (macro.hardLedgers || []).filter((h) =>
    Boolean(h.backstageVerdict?.trim())
  ).length;
  const unlandedSparksStripped = (macro.sparks || []).filter((s) => s.status !== "consumed").length;

  return {
    channel: "player_chronicle_safe",
    chatBindingKey: source.chatBindingKey,
    userName: source.userName,
    charName: source.charName,
    fingerprint,
    volumeNumber: macro.arcWave?.volumeNumber || 1,
    volumeTitle: macro.arcWave?.volumeTitle || source.title,
    inWorldTimeAnchor: micro.inWorldTimeAnchor || "",
    turns,
    publicFacts,
    milestones,
    relationNotes,
    landedTraces,
    strippedBackstageStats: {
      backstageVaultChars: String(macro.backstageVault || "").trim().length,
      brainNotesChars: String(macro.latestBrainNotes || "").trim().length,
      seedSecretsStripped,
      clockSecretsStripped,
      hardLedgerVerdictsStripped,
      unlandedSparksStripped,
      unoccurredPlansStripped,
    },
  };
}

/**
 * Audits any serialized player-side payload/prompt/store against forbidden backstage secret strings.
 * Returns any leaked secret substrings (must be empty [] to pass isolation verification).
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
 * Builds the authorized backstage-only input for Track B (Isolated Offscreen Ecology Simulation).
 * Physically separate channel from Track A — NEVER fed back into World Chronicle.
 */
export function buildBackstageOffscreenInput(
  source: CuratorSourceBundle,
  actors: OffscreenActorDossier[],
  elapsedDays: number,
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
    elapsedDays,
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
    actors: actors.map((a) => ({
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
