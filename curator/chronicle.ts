import { createDefaultState, clonePlain } from "../nde-v5/state";
import type { NdeEvalSnapshotV1 } from "../nde-v5/snapshot-export";
import type { RawChatMessage } from "../nde-v5/harvester";
import {
  buildPlayerSafeChronicleInput,
  computeChronicleFingerprint,
  extractCuratorChatTurns,
  segmentParagraphIntoIntactUnits,
  validateAsyncCommitAgainstLiveTimeline,
} from "./isolation";
import {
  CHRONICLE_ATTRIBUTION_META,
  type AsyncCommitValidation,
  type CharacterPresenceState,
  type ChronicleAttributionKind,
  type ChronicleAttributionNote,
  type ChronicleCausalLink,
  type ChronicleCharacterRecord,
  type ChronicleCurationPatch,
  type ChronicleEventRecord,
  type ChroniclePromiseRecord,
  type ChronicleProseSearchHit,
  type CuratorChatTurn,
  type CuratorSourceBundle,
  type PlayerSafeChronicleInput,
  type PlayerVisibleEpistemicTier,
  type WorldChronicleStore,
} from "./types";

function slugifyId(prefix: string, raw: string): string {
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}_${(h >>> 0).toString(36)}`;
}

/**
 * Produces a compact event title while strictly preserving quotation marks,
 * speaker attribution, and sentence-level punctuation (`？`, `！`, `，`, `“”‘’「」『』`).
 * NEVER strips quotes and NEVER splits at the first comma/question mark in a way that
 * turns a quoted rumor, denial, or question into a bare affirmative headline.
 */
function summarizeTitle(text: string, maxLen = 36): string {
  const clean = String(text || "")
    .replace(/\s*\n+\s*/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen)}…`;
}

/**
 * Deterministic L0 World Chronicle Baseline Projection (0 tokens, 0 LLM calls, schema v4).
 *
 * Enforces:
 * 1) Unified single-gate Track A firewall via `buildPlayerSafeChronicleInput(source, { asOfFloor })`:
 *    - ALL backend channels (`recentFacts`, `dormantFacts`, `relationNotes`, `coldMilestones`,
 *      `plantedTraces.echo`, `plantedTraces.payoffNote`) pass through the same public-prose gate;
 *    - Zero automatic inheritance of backend `epistemicType`, `holders`, or unlanded design details;
 *    - Unindexed public `chat_prose` turns enter directly as `direct_prose_turn` so real read-through
 *      experience is preserved even when backend cards are withheld;
 *    - `historical_summary_only` turns stay transparently segregated and never masquerade as prose.
 * 2) Strict Character vs. Non-Person Entity Separation:
 *    - L0 `characters` derives ONLY from `safeInput.confirmedPublicCharacters` (`charName` +
 *      `characterArcs[].name` literally present in `<= asOfFloor` `chat_prose`).
 *    - Shops, items, organizations, locations, or trace focuses NEVER enter `人物档案`!
 * 3) ZERO regex heuristics, ZERO co-occurrence causal fabrication, ZERO floor-count offscreen rulings!
 */
export function ingestChronicleBaseline(
  source: CuratorSourceBundle,
  opts?: { maxFloor?: number }
): {
  store: WorldChronicleStore;
  safeInput: PlayerSafeChronicleInput;
} {
  const safeInput = buildPlayerSafeChronicleInput(source, { asOfFloor: opts?.maxFloor });
  const events: ChronicleEventRecord[] = [];
  const seenEventIds = new Set<string>();
  const proseCoveredFloors = new Set<number>();
  const confirmedChars = safeInput.confirmedPublicCharacters;

  const extractConfirmedCharsFromText = (text: string): string[] =>
    confirmedChars.filter((name) => text.includes(name));

  const turnByFloor = new Map(safeInput.turns.map((t) => [t.floor, t]));

  for (const f of safeInput.publicFacts) {
    if (seenEventIds.has(f.id)) continue;
    seenEventIds.add(f.id);
    proseCoveredFloors.add(f.floor);
    const floorTurn = turnByFloor.get(f.floor);
    events.push({
      id: f.id,
      floor: f.floor,
      swipeId: f.swipeId,
      branchSig: f.branchSig,
      revealedAtFloor: f.floor,
      volumeNumber: safeInput.volumeNumber,
      title: summarizeTitle(f.fact),
      summary: f.fact,
      epistemicTier: f.epistemicTier,
      certainty: f.certainty,
      provenanceKind: f.provenanceKind,
      turnRole: floorTurn?.role,
      isOpening: floorTurn?.isOpening,
      speakerName: floorTurn?.speakerName,
      swipeCount: floorTurn?.swipeCount,
      involvedEntities: [...f.involvedEntities],
      holders: [...f.holders],
      evidenceQuote: f.evidence,
      sourceKind: "fact_ledger",
      origin: "deterministic_l0",
      supersededById: f.supersededById,
      supersededAtFloor: f.supersededAtFloor,
    });
  }

  // Expose historical_summary_only turns transparently (clearly tagged as non-prose historical summaries!)
  for (const t of safeInput.turns) {
    if (t.sourceKind !== "historical_summary_only" || !t.summary) continue;
    const id = `HS_F${t.floor}`;
    if (seenEventIds.has(id)) continue;
    seenEventIds.add(id);
    events.push({
      id,
      floor: t.floor,
      swipeId: t.swipeId,
      branchSig: safeInput.fingerprint.branchSig,
      revealedAtFloor: t.floor,
      volumeNumber: safeInput.volumeNumber,
      title: `历史摘要（非正文原句）· F${t.floor}`,
      summary: t.summary,
      epistemicTier: "reader_observed",
      certainty: "uncertain",
      provenanceKind: "historical_summary_only",
      turnRole: t.role,
      isOpening: t.isOpening,
      speakerName: t.speakerName,
      swipeCount: t.swipeCount,
      involvedEntities: [],
      holders: [],
      // Never masquerade a historical summary as a verbatim prose quote!
      evidenceQuote: "",
      sourceKind: "historical_summary",
      origin: "deterministic_l0",
    });
  }

  for (const m of safeInput.milestones) {
    const id = `MS_${m.id}`;
    if (seenEventIds.has(id)) continue;
    seenEventIds.add(id);
    proseCoveredFloors.add(m.floor);
    const floorTurn = turnByFloor.get(m.floor);
    events.push({
      id,
      floor: m.floor,
      swipeId: floorTurn?.swipeId ?? 0,
      branchSig: safeInput.fingerprint.branchSig,
      revealedAtFloor: m.floor,
      volumeNumber: m.volume,
      title: `卷${m.volume}里程碑 · ${summarizeTitle(m.inscription, 28)}`,
      summary: m.inscription,
      epistemicTier: "reader_observed",
      certainty: "confirmed",
      provenanceKind: m.provenanceKind,
      turnRole: floorTurn?.role,
      isOpening: floorTurn?.isOpening,
      speakerName: floorTurn?.speakerName,
      swipeCount: floorTurn?.swipeCount,
      involvedEntities: extractConfirmedCharsFromText(m.evidenceQuote),
      holders: [],
      evidenceQuote: m.evidenceQuote,
      sourceKind: "milestone",
      origin: "deterministic_l0",
    });
  }

  const causalLinks: ChronicleCausalLink[] = [];
  const seenLinkKey = new Set<string>();
  const addLink = (link: ChronicleCausalLink) => {
    const k = `${link.fromEventId}->${link.toEventId}`;
    if (seenLinkKey.has(k) || link.fromEventId === link.toEventId) return;
    seenLinkKey.add(k);
    causalLinks.push(link);
  };

  for (const tr of safeInput.landedTraces) {
    const traceId = `TR_${tr.id}`;
    if (!seenEventIds.has(traceId)) {
      seenEventIds.add(traceId);
      proseCoveredFloors.add(tr.floor);
      const floorTurn = turnByFloor.get(tr.floor);
      events.push({
        id: traceId,
        floor: tr.floor,
        swipeId: tr.swipeId,
        branchSig: safeInput.fingerprint.branchSig,
        revealedAtFloor: tr.floor,
        volumeNumber: safeInput.volumeNumber,
        title: tr.focus ? `落地痕迹 · ${tr.focus}` : `落地痕迹 · F${tr.floor}`,
        summary: tr.echo,
        epistemicTier: "reader_observed",
        certainty: "confirmed",
        provenanceKind: tr.provenanceKind,
        turnRole: floorTurn?.role,
        isOpening: floorTurn?.isOpening,
        speakerName: floorTurn?.speakerName,
        swipeCount: floorTurn?.swipeCount,
        // Strictly confirmed public characters present in verified prose — NEVER promote tr.focus (shops/items) to a character!
        involvedEntities: extractConfirmedCharsFromText(tr.echo),
        holders: [],
        evidenceQuote: tr.echo,
        sourceKind: "planted_trace",
        origin: "deterministic_l0",
      });
    }

    if (
      typeof tr.payoffFloor === "number" &&
      tr.payoffNote &&
      tr.payoffFloor <= safeInput.asOfFloor
    ) {
      const payoffId = `TR_PAYOFF_${tr.id}`;
      if (!seenEventIds.has(payoffId)) {
        seenEventIds.add(payoffId);
        proseCoveredFloors.add(tr.payoffFloor);
        const payoffTurn = turnByFloor.get(tr.payoffFloor);
        events.push({
          id: payoffId,
          floor: tr.payoffFloor,
          swipeId: payoffTurn?.swipeId ?? 0,
          branchSig: safeInput.fingerprint.branchSig,
          revealedAtFloor: tr.payoffFloor,
          volumeNumber: safeInput.volumeNumber,
          title: tr.focus ? `伏笔呼应 · ${tr.focus}` : `伏笔呼应 · F${tr.payoffFloor}`,
          summary: tr.payoffNote,
          epistemicTier: "reader_observed",
          certainty: "confirmed",
          provenanceKind: tr.payoffProvenanceKind || "prose_excerpt_only",
          turnRole: payoffTurn?.role,
          isOpening: payoffTurn?.isOpening,
          speakerName: payoffTurn?.speakerName,
          swipeCount: payoffTurn?.swipeCount,
          involvedEntities: extractConfirmedCharsFromText(tr.payoffNote),
          holders: [],
          evidenceQuote: tr.payoffNote,
          sourceKind: "trace_payoff",
          origin: "deterministic_l0",
        });
      }
      addLink({
        id: slugifyId("CL_TP", `${traceId}_${payoffId}`),
        fromEventId: traceId,
        toEventId: payoffId,
        kind: "confirmed_solid",
        rationale: `F${tr.floor} 落地痕迹在 F${tr.payoffFloor} 正文中存在已核验的呼应锚点。`,
        evidenceFloor: tr.payoffFloor,
        revealedAtFloor: tr.payoffFloor,
        origin: "deterministic_l0",
      });
    }
  }

  // First-hand public prose preservation: emit unindexed `chat_prose` turns (both user input
  // and assistant narration) directly as `direct_prose_turn` so real read-through experience,
  // player commitments, and raw SillyTavern JSONL archives without NDE metadata are NEVER lost!
  for (const t of safeInput.turns) {
    if (t.sourceKind !== "chat_prose" || !t.prose.trim()) continue;
    if (proseCoveredFloors.has(t.floor)) continue;
    const id = `PROSE_F${t.floor}`;
    if (seenEventIds.has(id)) continue;
    seenEventIds.add(id);
    proseCoveredFloors.add(t.floor);
    const isUserTurn = t.role === "user";
    const matchedChars = extractConfirmedCharsFromText(t.prose);
    const involvedEntities = isUserTurn
      ? Array.from(new Set([safeInput.userName, ...matchedChars].filter(Boolean)))
      : matchedChars;
    events.push({
      id,
      floor: t.floor,
      swipeId: t.swipeId,
      branchSig: safeInput.fingerprint.branchSig,
      revealedAtFloor: t.floor,
      volumeNumber: safeInput.volumeNumber,
      title: summarizeTitle(t.prose),
      summary: t.prose,
      epistemicTier: isUserTurn ? "pc_known" : "reader_observed",
      certainty: "confirmed",
      provenanceKind: "direct_chat_prose",
      turnRole: t.role,
      isOpening: t.isOpening,
      speakerName: t.speakerName || (isUserTurn ? safeInput.userName : undefined),
      swipeCount: t.swipeCount,
      involvedEntities,
      holders: isUserTurn && safeInput.userName.trim() ? [safeInput.userName.trim()] : [],
      evidenceQuote: t.prose,
      sourceKind: "direct_prose_turn",
      origin: "deterministic_l0",
    });
  }

  events.sort((a, b) => a.floor - b.floor || a.id.localeCompare(b.id));
  const eventById = new Map(events.map((e) => [e.id, e]));

  for (const f of safeInput.publicFacts) {
    const targetEv = eventById.get(f.id);
    if (!targetEv) continue;
    for (const relId of f.relatedIds) {
      const sourceEv = eventById.get(relId);
      if (!sourceEv) continue;
      const fromEv = sourceEv.floor <= targetEv.floor ? sourceEv : targetEv;
      const toEv = sourceEv.floor <= targetEv.floor ? targetEv : sourceEv;
      const involvesBelief =
        fromEv.epistemicTier === "npc_belief" || toEv.epistemicTier === "npc_belief";
      const evidenceFloor = Math.max(fromEv.floor, toEv.floor);
      addLink({
        id: slugifyId("CL", `${fromEv.id}_${toEv.id}`),
        fromEventId: fromEv.id,
        toEventId: toEv.id,
        kind: involvesBelief ? "echo_dashed" : "confirmed_solid",
        rationale: involvesBelief
          ? `生产事实账显式标注 F${fromEv.floor} 与 F${toEv.floor} 存在主观认知关联（虚线）。`
          : `生产事实账显式标注 F${fromEv.floor} 与 F${toEv.floor} 存在前后事件关联（实线）。`,
        evidenceFloor,
        revealedAtFloor: Math.max(fromEv.revealedAtFloor, toEv.revealedAtFloor),
        origin: "deterministic_l0",
      });
    }
  }

  for (const tr of safeInput.landedTraces) {
    const traceEv = eventById.get(`TR_${tr.id}`);
    if (!traceEv) continue;
    for (const fid of tr.relatedFactIds) {
      const factEv = eventById.get(fid);
      if (!factEv || factEv.floor === traceEv.floor) continue;
      const fromEv = traceEv.floor <= factEv.floor ? traceEv : factEv;
      const toEv = traceEv.floor <= factEv.floor ? factEv : traceEv;
      const evidenceFloor = Math.max(fromEv.floor, toEv.floor);
      addLink({
        id: slugifyId("CL_TR", `${fromEv.id}_${toEv.id}`),
        fromEventId: fromEv.id,
        toEventId: toEv.id,
        kind: "echo_dashed",
        rationale: `落地痕迹与 F${factEv.floor} 公开记录存在源账关联。`,
        evidenceFloor,
        revealedAtFloor: Math.max(fromEv.revealedAtFloor, toEv.revealedAtFloor),
        origin: "deterministic_l0",
      });
    }
  }

  // Deterministic L0 character registry:
  // Seeded STRICTLY from `safeInput.confirmedPublicCharacters` (confirmed human character schemas
  // appearing verbatim in <= asOfFloor `chat_prose`). Shops, items, organizations, places, and
  // unverified backend entities NEVER enter `characters` (`人物档案`)!
  const publicProseTurns = safeInput.turns.filter((t) => t.sourceKind === "chat_prose");
  const charMap = new Map<string, ChronicleCharacterRecord>();

  for (const name of confirmedChars) {
    const mentionFloors = publicProseTurns
      .filter((t) => t.prose.includes(name))
      .map((t) => t.floor);
    if (mentionFloors.length === 0) continue;

    const firstSeenFloor = Math.min(...mentionFloors);
    const lastMentionedFloor = Math.max(...mentionFloors);
    const relatedEventIds = events
      .filter(
        (ev) =>
          ev.involvedEntities.includes(name) ||
          ev.evidenceQuote.includes(name) ||
          ev.summary.includes(name)
      )
      .map((ev) => ev.id);

    charMap.set(name, {
      id: slugifyId("CHR", name),
      canonicalName: name,
      aliases: [],
      firstSeenFloor,
      lastMentionedFloor,
      // Honest presence default: NEVER guess "explicitly_offscreen" from floor distance
      // and NEVER claim "explicitly_onstage" solely from name mention!
      presenceStatus: "recently_mentioned",
      presenceHistory: [],
      publicRoles: [],
      notableTraits: [],
      relationshipArc: [],
      relatedEventIds,
    });
  }

  // Attach ONLY prose-verified relationNotes belonging to confirmed public characters
  for (const rn of safeInput.relationNotes) {
    const ch = charMap.get(rn.subject.trim());
    if (!ch) continue;
    ch.relationshipArc.push({
      id: rn.id,
      floor: rn.floor,
      revealedAtFloor: rn.floor,
      summary: rn.note,
      status: rn.status === "superseded" ? "superseded" : "active",
      supersededAtFloor: rn.supersededAtFloor,
      origin: "deterministic_l0",
    });
  }

  const latestFloor = safeInput.asOfFloor;
  const characters = Array.from(charMap.values())
    .map((c) => {
      c.relationshipArc.sort((a, b) => a.floor - b.floor);
      return c;
    })
    .sort((a, b) => b.lastMentionedFloor - a.lastMentionedFloor || a.firstSeenFloor - b.firstSeenFloor);

  const stats = safeInput.strippedBackstageStats;
  const totalStrippedOrWithheld =
    stats.ungroundedFactsWithheld +
    stats.backendRelationNotesWithheld +
    stats.backendMilestonesWithheld +
    stats.backendTracesWithheld;
  const totalDowngradedToProse =
    stats.backendSemanticsStrippedToProse + stats.traceDesignsStrippedToProse;

  const store: WorldChronicleStore = {
    schemaVersion: "curator_chronicle_v4",
    chatBindingKey: safeInput.chatBindingKey,
    storyTitle: source.title,
    userName: safeInput.userName,
    charName: safeInput.charName,
    lastBaselineFloor: latestFloor,
    lastSemanticCuratedFloor: -1,
    lastCuratedFloor: latestFloor,
    latestObservedFloor: latestFloor,
    anchorFingerprint: safeInput.fingerprint,
    inWorldTimeAnchor: safeInput.inWorldTimeAnchor,
    turns: safeInput.turns,
    events,
    characters,
    promises: [],
    causalLinks,
    userOverrides: {
      mergedAliases: {},
      hiddenEventIds: [],
      bookmarkedEventIds: [],
      factCorrections: {},
      attributionNotes: {},
    },
    withheldFactsAudit: safeInput.withheldFactsAudit,
    strippedBackstageStats: stats,
    importReport: source.importReport,
    curationLog: [
      {
        id: slugifyId("AUDIT", `l0_${safeInput.fingerprint.branchSig}_${latestFloor}`),
        timestamp: Date.now(),
        mode: "baseline_l0",
        anchorFloor: latestFloor,
        liveMaxFloor: latestFloor,
        outcome: "accepted_exact",
        reason: `L0 统一来源权限基线已投影（0 Token · F0–F${latestFloor}，含 ${events.length} 条公开依据事件、${characters.length} 位已确认人物；未核验后台记录保守暂存 ${totalStrippedOrWithheld} 条，转纯原文节选 ${totalDowngradedToProse} 条）。`,
        addedEvents: events.length,
        addedPromises: 0,
        addedCausalLinks: causalLinks.length,
        preservedHotFloors: [],
      },
    ],
  };

  return { store, safeInput };
}

/**
 * Builds the strictly player-safe, time-bounded (`<= safeInput.asOfFloor`), provenance-first Track A prompt.
 *
 * Guarantees:
 * 1) Projects `existingStore` strictly at `safeInput.asOfFloor` (including time-bounded `mergedAliases`!),
 *    preventing future names, aliases, promises, or payoffs from backflowing into earlier prompts.
 * 2) Primary source material is `chat_prose` turns; `historical_summary_only` turns are segregated
 *    into a clearly labeled reference section and never presented as verbatim prose.
 * 3) `publicFacts` contain ONLY verified verbatim prose excerpts (NEVER unverified backend commentary!).
 */
export function buildPlayerChroniclePrompt(
  safeInput: PlayerSafeChronicleInput,
  existingStore?: WorldChronicleStore
): {
  systemPrompt: string;
  userPrompt: string;
} {
  const asOf = safeInput.asOfFloor;
  const boundedProjection = existingStore
    ? projectChronicleAtFloor(existingStore, asOf, { includeHidden: true })
    : null;

  const semanticWatermark =
    existingStore && existingStore.lastSemanticCuratedFloor >= 0
      ? existingStore.lastSemanticCuratedFloor
      : -1;
  const isHistoricalReanchor = semanticWatermark > asOf;
  const sinceFloor = !isHistoricalReanchor ? semanticWatermark : -1;

  const proseTurnsAll = safeInput.turns.filter(
    (t) => t.sourceKind === "chat_prose" && t.floor <= asOf
  );
  const deltaProseTurns = proseTurnsAll.filter((t) => t.floor > sinceFloor);
  const proseTurnsToSend =
    deltaProseTurns.length > 0 ? deltaProseTurns.slice(-14) : proseTurnsAll.slice(-8);

  const summaryOnlyTurns = safeInput.turns.filter(
    (t) => t.sourceKind === "historical_summary_only" && t.floor <= asOf && t.summary
  );

  const deltaFacts = safeInput.publicFacts.filter((f) => f.floor > sinceFloor && f.floor <= asOf);

  const systemPrompt = [
    "你是 NDE V5.4「玩家侧史官（Track A · World Chronicle Curator）」。",
    "你的唯一职责：基于玩家已亲眼读到的公开正文（第一手出处），增量维护一份防剧透、可溯源、克制留白的《世界绘卷》。",
    "",
    "【铁律】",
    "1. 只能依据本次提供的 <= 锚点楼层的公开正文整理，严禁猜测幕后动机、后台关系判断、未落地设计细节、未揭示身份或更晚楼层内容。",
    "   正文里出现过某个短语或字面片段，不等于该命题本身成立；凡涉人物否认、疑问、转述、传言或引号内话语，必须保留完整说话人与语境限定，严禁截断为既定事实。",
    "2. 必须严格区分三类玩家可见认知层级（通过 eventAnnotations 显式标注，不盲目沿用后台标签）：",
    "   - reader_observed：正文已读（含玩家读到的第三人称切镜/旁观内容，即便主角本人未必知情）",
    "   - pc_known：主角亲历、亲口发出或经公开正文核验由主角直接掌握的既定信息",
    "   - npc_belief：人物在正文公开表达的主观猜疑或误判，绝不可升格为客观真相",
    "3. 历史摘要参考（若有）仅作背景线索，不可冒充正文原句引用。",
    "4. 人物档案（characterUpdates）仅收录真实人类/有自主意志的角色，严禁将店铺、器物、地点、组织或线索焦点的名称写入人物档案。",
    "5. 人物关系演变必须使用克制自然语言定性描述（A04），严禁好感度数值；人物在场状态严禁按未出现楼层数猜测，缺乏依据请标注 recently_mentioned 或 unknown。",
    "6. 每条约定、身份揭示、澄清覆盖、因果连线与事件认知标注必须标注最早可公开楼层 <= 本次锚点楼层。",
  ].join("\n");

  const existingCatalog = boundedProjection
    ? [
        `已有绘卷边界：<= F${asOf}（可见事件 ${boundedProjection.events.length} 条 · 可见人物 ${boundedProjection.characters.length} 位 · 可见约定 ${boundedProjection.promises.length} 项）`,
        `截至 F${asOf} 已确认人物名录：${boundedProjection.characters.map((c) => c.canonicalName).join("、") || "（空）"}`,
      ].join("\n")
    : "已有绘卷：尚无历史索引（首次整理）。";

  const proseBlock =
    proseTurnsToSend
      .map((t) => `[F${t.floor}][${t.role === "user" ? safeInput.userName : "公开正文"}] ${t.prose}`)
      .join("\n") || "（本段无公开正文）";

  const summaryBlock =
    summaryOnlyTurns.length > 0
      ? [
          "",
          `【二、历史摘要参考（仅来自快照 historicalSummaries，非正文原句 · <= F${asOf}）】`,
          summaryOnlyTurns.map((t) => `- [F${t.floor}][摘要] ${t.summary}`).join("\n"),
        ].join("\n")
      : "";

  const factsBlock =
    (deltaFacts.length > 0 ? deltaFacts : safeInput.publicFacts.slice(-10))
      .map(
        (f) =>
          `- [F${f.floor}][${f.provenanceKind}][id=${f.id}] ${f.fact}`
      )
      .join("\n") || "（无额外摘录锚点，请直接以第一手公开正文为准）";

  const verifiedTraceLines = safeInput.landedTraces
    .filter((tr) => tr.floor <= asOf)
    .map((tr) => {
      const payoffPart =
        typeof tr.payoffFloor === "number" && tr.payoffNote && tr.payoffFloor <= asOf
          ? `；F${tr.payoffFloor} 核验回响原文：${tr.payoffNote}`
          : "";
      const focusLabel = tr.focus ? `${tr.focus}：` : "";
      return `- [F${tr.floor}][${tr.id}][${tr.provenanceKind}] ${focusLabel}${tr.echo}${payoffPart}`;
    });

  const tracesBlock =
    verifiedTraceLines.length > 0
      ? [
          "",
          `【四、已核验落地痕迹原文节选（仅保留 <= F${asOf} 正文实际出现片段，未落地设计细节已剥离）】`,
          verifiedTraceLines.join("\n"),
        ].join("\n")
      : "";

  const userPrompt = [
    `故事卷目：第 ${safeInput.volumeNumber} 卷《${safeInput.volumeTitle}》`,
    `时间锚点：${safeInput.inWorldTimeAnchor || "未标注"} · 严格数据边界：F0 — F${asOf}`,
    `分支指纹：${safeInput.fingerprint.branchSig} · 全文哈希：${safeInput.fingerprint.fullProseDigest}`,
    "",
    "【当前可见绘卷边界】",
    existingCatalog,
    "",
    `【一、玩家已读公开正文（第一手可靠出处 · F0–F${asOf}）】`,
    proseBlock,
    summaryBlock,
    "",
    `【三、已核验原文摘录锚点（仅含正文原句，未核验后台语义、关系判断与私密标签已物理剥离）】`,
    factsBlock,
    tracesBlock,
    "",
    "请输出增量 ChronicleCurationPatch JSON（严格限定于 <= F" + asOf + " 的公开依据）。",
  ].join("\n");

  return { systemPrompt, userPrompt };
}

/**
 * Safely applies a `ChronicleCurationPatch` with:
 * 1) Full-input branch fingerprint + fail-closed structured state input validation;
 * 2) Strict historical watermark guard: if `existingStore.lastSemanticCuratedFloor >= 0` and
 *    `patch.coveredUpToFloor < existingStore.lastSemanticCuratedFloor`, REJECTS writing back into
 *    the newer live store (`rejected_historical_watermark_regressed`) so older curation NEVER
 *    overwrites later progress (e.g., Rainy Bookshop F12->F6 or Mist Harbor F26->F12)!
 * 3) Defense-in-depth monotonic temporal merge for promises, supersessions, character identities,
 *    presence history, relationship shifts, and user overrides.
 */
export function applyChronicleCurationPatch(
  existingStore: WorldChronicleStore,
  patch: ChronicleCurationPatch,
  liveTimeline: {
    chatBindingKey: string;
    turns: CuratorChatTurn[];
    stateInputPayloadAtAnchor?: unknown;
  }
): {
  store: WorldChronicleStore;
  validation: AsyncCommitValidation;
} {
  const liveMaxFloor =
    liveTimeline.turns.length > 0
      ? Math.max(...liveTimeline.turns.map((t) => t.floor))
      : existingStore.latestObservedFloor;

  // Step 1: Full-input fingerprint & fail-closed state-input validation
  const validation = validateAsyncCommitAgainstLiveTimeline(patch.anchorFingerprint, liveTimeline);
  if (!validation.ok) {
    const auditEntry = {
      id: slugifyId("AUDIT_REJ", `${patch.patchId}_${Date.now()}`),
      timestamp: Date.now(),
      mode: "stale_reject_check" as const,
      anchorFloor: patch.anchorFingerprint.anchorFloor,
      liveMaxFloor,
      outcome: validation.outcome,
      reason: validation.reason,
      addedEvents: 0,
      addedPromises: 0,
      addedCausalLinks: 0,
      preservedHotFloors: [],
    };
    return {
      store: {
        ...existingStore,
        curationLog: [auditEntry, ...existingStore.curationLog].slice(0, 20),
      },
      validation,
    };
  }

  const coldCap = Math.min(patch.anchorFingerprint.anchorFloor, patch.coveredUpToFloor);

  // Step 2: Historical Watermark Guard — older semantic curation MUST NOT overwrite a store
  // that already committed newer semantic progress!
  if (
    existingStore.lastSemanticCuratedFloor >= 0 &&
    coldCap < existingStore.lastSemanticCuratedFloor
  ) {
    const regressedValidation: AsyncCommitValidation = {
      ok: false,
      outcome: "rejected_historical_watermark_regressed",
      reason: `主绘卷已完成至 F${existingStore.lastSemanticCuratedFloor} 的语义整理，拒绝将较早锚点 F${coldCap} 的历史整理写回主库（已保留 F${coldCap + 1}–F${existingStore.lastSemanticCuratedFloor} 的全部后续约定、状态与关系进展；如需回看请使用独立历史预览）。`,
      coldBoundaryFloor: coldCap,
      preservedHotFloors: [],
    };
    const auditEntry = {
      id: slugifyId("AUDIT_HIST_REJ", `${patch.patchId}_${Date.now()}`),
      timestamp: Date.now(),
      mode: "stale_reject_check" as const,
      anchorFloor: patch.anchorFingerprint.anchorFloor,
      liveMaxFloor,
      outcome: regressedValidation.outcome,
      reason: regressedValidation.reason,
      addedEvents: 0,
      addedPromises: 0,
      addedCausalLinks: 0,
      preservedHotFloors: [],
    };
    return {
      store: {
        ...existingStore,
        curationLog: [auditEntry, ...existingStore.curationLog].slice(0, 20),
      },
      validation: regressedValidation,
    };
  }

  // Step 3: Monotonic non-regressive merge into live store (defense-in-depth across every record type)
  const nextEvents = [...existingStore.events];
  const eventMap = new Map(nextEvents.map((e) => [e.id, e]));
  let addedEvents = 0;

  for (const ev of patch.newEvents || []) {
    if (ev.floor > coldCap || ev.revealedAtFloor > coldCap) continue;
    if (!eventMap.has(ev.id)) {
      nextEvents.push(ev);
      eventMap.set(ev.id, ev);
      addedEvents += 1;
    }
  }

  // Semantic annotations from Curator model (or offline demo mock) reading ONLY public prose:
  // Separates verbatim prose extraction (L0) from semantic tier/holder classification!
  for (const ann of patch.eventAnnotations || []) {
    if (ann.annotatedAtFloor > coldCap) continue;
    const idx = nextEvents.findIndex((e) => e.id === ann.targetEventId);
    if (idx >= 0 && nextEvents[idx].floor <= coldCap) {
      nextEvents[idx] = {
        ...nextEvents[idx],
        epistemicTier: ann.epistemicTier,
        holders: ann.holders ? [...ann.holders] : nextEvents[idx].holders,
        title: ann.title || nextEvents[idx].title,
        summary: ann.summary || nextEvents[idx].summary,
      };
    }
  }

  // Monotonic fact supersessions: never downgrade a newer supersession with an older one!
  for (const sup of patch.factSupersessions || []) {
    if (sup.supersededAtFloor > coldCap) continue;
    const idx = nextEvents.findIndex((e) => e.id === sup.targetEventId);
    if (idx >= 0) {
      const existingSupFloor = nextEvents[idx].supersededAtFloor;
      if (typeof existingSupFloor === "number" && existingSupFloor > sup.supersededAtFloor) {
        continue;
      }
      nextEvents[idx] = {
        ...nextEvents[idx],
        supersededById: sup.supersededById,
        supersededAtFloor: sup.supersededAtFloor,
        correctionNote: sup.correctionNote,
      };
    }
  }

  // Monotonic character updates: strictly additive union; presenceStatus follows latest observedAtFloor
  const nextChars = existingStore.characters.map((c) => ({
    ...c,
    aliases: [...c.aliases],
    publicRoles: [...c.publicRoles],
    notableTraits: [...c.notableTraits],
    relationshipArc: [...c.relationshipArc],
    presenceHistory: [...c.presenceHistory],
    relatedEventIds: [...c.relatedEventIds],
  }));
  const charByName = new Map(nextChars.map((c) => [c.canonicalName, c]));

  for (const upd of patch.characterUpdates || []) {
    let ch = charByName.get(upd.canonicalName);
    if (!ch) {
      ch = {
        id: slugifyId("CHR", upd.canonicalName),
        canonicalName: upd.canonicalName,
        aliases: [],
        firstSeenFloor: coldCap,
        lastMentionedFloor: coldCap,
        presenceStatus: "unknown",
        presenceHistory: [],
        publicRoles: [],
        notableTraits: [],
        relationshipArc: [],
        relatedEventIds: [],
      };
      nextChars.push(ch);
      charByName.set(upd.canonicalName, ch);
    }
    for (const al of upd.aliases || []) {
      if (al.revealedAtFloor > coldCap) continue;
      if (!ch.aliases.some((x) => x.label === al.label)) {
        ch.aliases.push(al);
      }
    }
    for (const role of upd.publicRoles || []) {
      if (role.revealedAtFloor > coldCap) continue;
      if (!ch.publicRoles.some((x) => x.label === role.label)) {
        ch.publicRoles.push(role);
      }
    }
    for (const trait of upd.notableTraits || []) {
      if (trait.revealedAtFloor > coldCap) continue;
      if (!ch.notableTraits.some((x) => x.trait === trait.trait)) {
        ch.notableTraits.push(trait);
      }
    }
    for (const shift of upd.relationshipShifts || []) {
      if (shift.floor > coldCap || shift.revealedAtFloor > coldCap) continue;
      const existingShiftIdx = ch.relationshipArc.findIndex((x) => x.id === shift.id);
      if (existingShiftIdx < 0) {
        ch.relationshipArc.push(shift);
      } else {
        const cur = ch.relationshipArc[existingShiftIdx];
        // Never regress a newer superseded status back to older state
        const curSup = cur.supersededAtFloor ?? -1;
        const incSup = shift.supersededAtFloor ?? -1;
        if (incSup >= curSup && shift.floor >= cur.floor) {
          ch.relationshipArc[existingShiftIdx] = shift;
        }
      }
    }
    if (upd.presenceUpdate && upd.presenceUpdate.observedAtFloor <= coldCap) {
      const exists = ch.presenceHistory.some(
        (p) =>
          p.observedAtFloor === upd.presenceUpdate!.observedAtFloor &&
          p.status === upd.presenceUpdate!.status
      );
      if (!exists) {
        ch.presenceHistory.push(upd.presenceUpdate);
        ch.presenceHistory.sort((a, b) => a.observedAtFloor - b.observedAtFloor);
      }
      const latestPresence = ch.presenceHistory[ch.presenceHistory.length - 1];
      if (latestPresence) {
        ch.presenceStatus = latestPresence.status;
      }
    }
  }

  // Monotonic promises merge: NEVER regress a promise observed at a higher floor!
  const nextPromises = [...existingStore.promises];
  let addedPromises = 0;
  for (const prm of patch.promises || []) {
    if (prm.madeAtFloor > coldCap || prm.revealedAtFloor > coldCap) continue;
    const boundedPrm: ChroniclePromiseRecord =
      typeof prm.resolvedAtFloor === "number" && prm.resolvedAtFloor > coldCap
        ? {
            ...prm,
            observedUpToFloor: Math.min(prm.observedUpToFloor, coldCap),
            status: "open",
            resolvedAtFloor: undefined,
            resolvedSummary: undefined,
          }
        : {
            ...prm,
            observedUpToFloor: Math.min(
              Math.max(prm.observedUpToFloor ?? coldCap, prm.resolvedAtFloor ?? prm.madeAtFloor),
              coldCap
            ),
          };
    const idx = nextPromises.findIndex((p) => p.id === boundedPrm.id);
    if (idx >= 0) {
      const existingPrm = nextPromises[idx];
      const existingWatermark = Math.max(
        existingPrm.observedUpToFloor ?? existingPrm.madeAtFloor,
        existingPrm.resolvedAtFloor ?? existingPrm.madeAtFloor
      );
      const incomingWatermark = Math.max(
        boundedPrm.observedUpToFloor,
        boundedPrm.resolvedAtFloor ?? boundedPrm.madeAtFloor
      );
      if (incomingWatermark >= existingWatermark) {
        nextPromises[idx] = boundedPrm;
      }
    } else {
      nextPromises.push(boundedPrm);
      addedPromises += 1;
    }
  }

  const nextLinks = [...existingStore.causalLinks];
  let addedCausalLinks = 0;
  for (const link of patch.causalLinks || []) {
    if (link.revealedAtFloor > coldCap || link.evidenceFloor > coldCap) continue;
    const exists = nextLinks.some(
      (x) => x.fromEventId === link.fromEventId && x.toEventId === link.toEventId
    );
    if (!exists) {
      nextLinks.push(link);
      addedCausalLinks += 1;
    }
  }

  const sortedLiveTurns = [...liveTimeline.turns].sort((a, b) => a.floor - b.floor);
  if (validation.outcome === "accepted_cold_hot_merge") {
    for (const hotFloor of validation.preservedHotFloors) {
      const turn = sortedLiveTurns.find((t) => t.floor === hotFloor);
      if (!turn) continue;
      const hotId = `HOT_F${turn.floor}_S${turn.swipeId}`;
      if (!nextEvents.some((e) => e.id === hotId)) {
        const text = turn.sourceKind === "chat_prose" ? turn.prose : turn.summary || "";
        nextEvents.push({
          id: hotId,
          floor: turn.floor,
          swipeId: turn.swipeId,
          branchSig: computeChronicleFingerprint({
            chatBindingKey: liveTimeline.chatBindingKey,
            turns: sortedLiveTurns,
            anchorFloor: turn.floor,
          }).branchSig,
          revealedAtFloor: turn.floor,
          volumeNumber: existingStore.events[existingStore.events.length - 1]?.volumeNumber || 1,
          title:
            turn.sourceKind === "chat_prose"
              ? `热段正文 · F${turn.floor}`
              : `热段摘要 · F${turn.floor}`,
          summary: text.slice(0, 96) + (text.length > 96 ? "…" : ""),
          epistemicTier:
            turn.sourceKind === "chat_prose" && turn.role === "user"
              ? "pc_known"
              : "reader_observed",
          certainty: turn.sourceKind === "chat_prose" ? "confirmed" : "uncertain",
          provenanceKind:
            turn.sourceKind === "chat_prose" ? "direct_chat_prose" : "historical_summary_only",
          involvedEntities: [],
          holders:
            turn.sourceKind === "chat_prose" && turn.role === "user"
              ? [existingStore.userName]
              : [],
          evidenceQuote:
            turn.sourceKind === "chat_prose"
              ? turn.prose.slice(0, 88) + (turn.prose.length > 88 ? "…" : "")
              : "",
          sourceKind: "hot_tail_prose",
          origin: "deterministic_l0",
        });
        addedEvents += 1;
      }
    }
  }

  nextEvents.sort((a, b) => a.floor - b.floor || a.id.localeCompare(b.id));
  nextPromises.sort((a, b) => a.madeAtFloor - b.madeAtFloor);
  nextLinks.sort((a, b) => a.evidenceFloor - b.evidenceFloor);

  const updatedFingerprint = computeChronicleFingerprint({
    chatBindingKey: liveTimeline.chatBindingKey,
    turns: sortedLiveTurns,
    anchorFloor: liveMaxFloor,
  });

  const nextSemanticWatermark = Math.max(existingStore.lastSemanticCuratedFloor, coldCap);
  const auditEntry = {
    id: slugifyId("AUDIT_OK", `${patch.patchId}_${Date.now()}`),
    timestamp: Date.now(),
    mode:
      patch.origin === "offline_demo_mock"
        ? ("offline_demo_mock" as const)
        : ("incremental_curate" as const),
    anchorFloor: patch.anchorFingerprint.anchorFloor,
    liveMaxFloor,
    outcome: validation.outcome,
    reason: validation.reason,
    addedEvents,
    addedPromises,
    addedCausalLinks,
    preservedHotFloors: validation.preservedHotFloors,
  };

  return {
    store: {
      ...existingStore,
      lastSemanticCuratedFloor: nextSemanticWatermark,
      lastCuratedFloor: Math.max(existingStore.lastBaselineFloor, nextSemanticWatermark),
      latestObservedFloor: liveMaxFloor,
      anchorFingerprint: updatedFingerprint,
      turns: sortedLiveTurns,
      events: nextEvents,
      characters: nextChars,
      promises: nextPromises,
      causalLinks: nextLinks,
      curationLog: [auditEntry, ...existingStore.curationLog].slice(0, 20),
    },
    validation,
  };
}

function buildProseSearchExcerpt(prose: string, queryLen: number, firstIdx: number): string {
  const prevNl = prose.lastIndexOf("\n", firstIdx);
  const paraRawStart = prevNl >= 0 ? prevNl + 1 : 0;
  const nextNl = prose.indexOf("\n", firstIdx + queryLen);
  const paraRawEnd = nextNl >= 0 ? nextNl : prose.length;
  const para = prose.slice(paraRawStart, paraRawEnd).trim();
  if (!para) {
    const start = Math.max(0, firstIdx - 70);
    const end = Math.min(prose.length, firstIdx + queryLen + 90);
    return `${start > 0 ? "…" : ""}${prose.slice(start, end).trim()}${end < prose.length ? "…" : ""}`;
  }
  if (para.length <= 220) {
    return para;
  }

  const leadingTrim = prose.slice(paraRawStart, paraRawEnd).indexOf(para);
  const paraStartOffset = paraRawStart + Math.max(0, leadingTrim);
  const relIdx = Math.max(0, firstIdx - paraStartOffset);

  const units = segmentParagraphIntoIntactUnits(para);
  if (units.length > 1) {
    let cursor = 0;
    let matchUnitIdx = -1;
    for (let i = 0; i < units.length; i++) {
      const pos = para.indexOf(units[i], cursor);
      const uStart = pos >= 0 ? pos : cursor;
      const uEnd = uStart + units[i].length;
      if (relIdx >= uStart && relIdx < uEnd) {
        matchUnitIdx = i;
        break;
      }
      cursor = uEnd;
    }

    if (matchUnitIdx >= 0 && units[matchUnitIdx].length <= 220) {
      let winStart = matchUnitIdx;
      let winEnd = matchUnitIdx;
      const startsWithQuote = /^[“‘「『"]/.test(units[winStart].trimStart());
      if (startsWithQuote && winStart > 0 && units[winStart - 1].length + units[winStart].length <= 260) {
        winStart -= 1;
      }
      const spanLen = (s: number, e: number) => {
        let len = 0;
        for (let k = s; k <= e; k++) len += units[k].length;
        return len;
      };
      if (winStart > 0 && spanLen(winStart - 1, winEnd) <= 220) winStart -= 1;
      if (winEnd + 1 < units.length && spanLen(winStart, winEnd + 1) <= 220) winEnd += 1;
      const joined = units.slice(winStart, winEnd + 1).join("");
      return `${winStart > 0 ? "…" : ""}${joined}${winEnd + 1 < units.length ? "…" : ""}`;
    }
  }

  const start = Math.max(0, relIdx - 70);
  const end = Math.min(para.length, relIdx + queryLen + 90);
  return `${start > 0 ? "…" : ""}${para.slice(start, end).trim()}${end < para.length ? "…" : ""}`;
}

export interface ProjectedChronicleView {
  viewFloor: number;
  maxFloor: number;
  events: Array<
    ChronicleEventRecord & {
      isHidden: boolean;
      isBookmarked: boolean;
      userCorrection?: {
        correctedSummary: string;
        note: string;
        effectiveAtFloor: number;
        updatedAt: number;
      };
      attributionNote?: ChronicleAttributionNote;
    }
  >;
  /**
   * Direct cleaned-prose hits strictly `<= viewFloor` (populated ONLY when `searchQuery` is non-empty).
   * Enables locating tail prose on floors already indexed by NDE records without duplicating whole floors
   * as events in default view, without masquerading raw prose as confirmed facts, and without stamping
   * identical hits onto every NDE fact on the same floor.
   */
  proseSearchHits: ChronicleProseSearchHit[];
  characters: ChronicleCharacterRecord[];
  promises: ChroniclePromiseRecord[];
  causalLinks: ChronicleCausalLink[];
  /** Time-bounded player attribution / old-promise verification notes (`effectiveAtFloor <= viewFloor`). */
  verifiedAttributions: Array<{
    eventId: string;
    floor: number;
    eventTitle: string;
    turnRole?: "user" | "assistant";
    note: ChronicleAttributionNote;
  }>;
  deferredFutureRevealCount: number;
  hiddenCount: number;
}

/**
 * Projects World Chronicle strictly as of `viewFloor` (`<= viewFloor`).
 * Enforces unified temporal anti-backflow across:
 * - events (`floor`, `revealedAtFloor`)
 * - fact supersessions (`supersededAtFloor` + target event visibility)
 * - user manual corrections (`effectiveAtFloor`)
 * - user manual alias merges (`effectiveAtFloor` — prevents F24 `林砚 -> 沈砚` leaking into F8!)
 * - character aliases, public roles, traits, relationship shifts (`revealedAtFloor` & `supersededAtFloor`),
 *   `lastMentionedFloor`, and explicit `presenceHistory` (ZERO floor-count offscreen rulings!)
 * - promises (`madeAtFloor`, `revealedAtFloor`, AND `resolvedAtFloor`)
 * - causal links (`evidenceFloor`, `revealedAtFloor`, AND both endpoint events visible)
 * - search index (`searchQuery` runs STRICTLY on masked time-bounded visible text)
 */
export function projectChronicleAtFloor(
  store: WorldChronicleStore,
  viewFloor: number,
  opts?: {
    epistemicFilter?: "all_visible" | PlayerVisibleEpistemicTier;
    includeHidden?: boolean;
    searchQuery?: string;
    onlyBookmarked?: boolean;
  }
): ProjectedChronicleView {
  const clampedFloor = Math.max(0, Math.min(viewFloor, store.latestObservedFloor));
  const hiddenSet = new Set(store.userOverrides.hiddenEventIds);
  const bookmarkSet = new Set(store.userOverrides.bookmarkedEventIds);
  const query = (opts?.searchQuery || "").trim().toLowerCase();

  let deferredFutureRevealCount = 0;

  // Time-bounded alias merge map: ONLY apply merges whose `effectiveAtFloor <= clampedFloor`!
  const activeAliasMerges: Record<string, string> = {};
  for (const [aliasKey, override] of Object.entries(store.userOverrides.mergedAliases)) {
    if (!override) continue;
    if (override.effectiveAtFloor <= clampedFloor) {
      activeAliasMerges[aliasKey] = override.targetName;
    } else {
      deferredFutureRevealCount += 1;
    }
  }

  // Step 1: Identify base visible events <= clampedFloor
  const baseVisibleEventMap = new Map<string, ChronicleEventRecord>();
  for (const ev of store.events) {
    if (ev.floor > clampedFloor || ev.revealedAtFloor > clampedFloor) {
      deferredFutureRevealCount += 1;
      continue;
    }
    baseVisibleEventMap.set(ev.id, ev);
  }

  // Step 2: Apply time-bounded masking of supersessions & user corrections
  const visibleEvents: ProjectedChronicleView["events"] = [];
  let hiddenCount = 0;

  for (const ev of baseVisibleEventMap.values()) {
    const isHidden = hiddenSet.has(ev.id);
    if (isHidden) hiddenCount += 1;
    if (isHidden && !opts?.includeHidden) continue;

    const isBookmarked = bookmarkSet.has(ev.id);
    if (opts?.onlyBookmarked && !isBookmarked) continue;

    if (
      opts?.epistemicFilter &&
      opts.epistemicFilter !== "all_visible" &&
      ev.epistemicTier !== opts.epistemicFilter
    ) {
      continue;
    }

    let maskedSupersededById = ev.supersededById;
    let maskedSupersededAtFloor = ev.supersededAtFloor;
    let maskedCorrectionNote = ev.correctionNote;
    if (maskedSupersededById) {
      const targetVisible = baseVisibleEventMap.has(maskedSupersededById);
      const supFloorFuture =
        typeof maskedSupersededAtFloor === "number" && maskedSupersededAtFloor > clampedFloor;
      if (!targetVisible || supFloorFuture) {
        deferredFutureRevealCount += 1;
        maskedSupersededById = undefined;
        maskedSupersededAtFloor = undefined;
        maskedCorrectionNote = undefined;
      }
    }

    const rawUserCorr = store.userOverrides.factCorrections[ev.id];
    const userCorrection =
      rawUserCorr && rawUserCorr.effectiveAtFloor <= clampedFloor ? rawUserCorr : undefined;
    if (rawUserCorr && !userCorrection) {
      deferredFutureRevealCount += 1;
    }

    const rawAttribution = store.userOverrides.attributionNotes?.[ev.id];
    const attributionNote =
      rawAttribution && rawAttribution.effectiveAtFloor <= clampedFloor
        ? rawAttribution
        : undefined;
    if (rawAttribution && !attributionNote) {
      deferredFutureRevealCount += 1;
    }

    const mappedEntities = ev.involvedEntities.map((ent) => activeAliasMerges[ent] || ent);
    const displaySummary = userCorrection?.correctedSummary || ev.summary;

    if (query) {
      const hay = [
        ev.title,
        displaySummary,
        ev.evidenceQuote,
        maskedCorrectionNote || "",
        userCorrection?.note || "",
        attributionNote ? CHRONICLE_ATTRIBUTION_META[attributionNote.kind].label : "",
        attributionNote?.speakerOrParties || "",
        attributionNote?.note || "",
        ev.speakerName || "",
        ...mappedEntities,
        ...ev.holders,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(query)) continue;
    }

    visibleEvents.push({
      ...ev,
      involvedEntities: Array.from(new Set(mappedEntities)),
      supersededById: maskedSupersededById,
      supersededAtFloor: maskedSupersededAtFloor,
      correctionNote: maskedCorrectionNote,
      isHidden,
      isBookmarked,
      userCorrection,
      attributionNote,
    });
  }

  // Step 3: Project characters strictly <= clampedFloor (ZERO floor-count offscreen rulings!)
  const visibleCharMap = new Map<string, ChronicleCharacterRecord>();
  for (const ch of store.characters) {
    if (ch.firstSeenFloor > clampedFloor) {
      deferredFutureRevealCount += 1;
      continue;
    }
    const targetName = activeAliasMerges[ch.canonicalName] || ch.canonicalName;

    const visibleAliases = ch.aliases.filter((a) => {
      if (a.revealedAtFloor > clampedFloor) {
        deferredFutureRevealCount += 1;
        return false;
      }
      return true;
    });
    const visibleRoles = ch.publicRoles.filter((r) => {
      if (r.revealedAtFloor > clampedFloor) {
        deferredFutureRevealCount += 1;
        return false;
      }
      return true;
    });
    const visibleTraits = ch.notableTraits.filter((tr) => {
      if (tr.revealedAtFloor > clampedFloor) {
        deferredFutureRevealCount += 1;
        return false;
      }
      return true;
    });
    const visibleArc = ch.relationshipArc
      .filter((s) => {
        if (s.floor > clampedFloor || s.revealedAtFloor > clampedFloor) {
          deferredFutureRevealCount += 1;
          return false;
        }
        return true;
      })
      .map((s) => {
        if (
          s.status === "superseded" &&
          typeof s.supersededAtFloor === "number" &&
          s.supersededAtFloor > clampedFloor
        ) {
          deferredFutureRevealCount += 1;
          return { ...s, status: "active" as const, supersededAtFloor: undefined };
        }
        return s;
      });

    const visiblePresenceHistory = ch.presenceHistory.filter((p) => {
      if (p.observedAtFloor > clampedFloor) {
        deferredFutureRevealCount += 1;
        return false;
      }
      return true;
    });

    const visibleRelEventIds = ch.relatedEventIds.filter((eid) => baseVisibleEventMap.has(eid));
    const proseMentionFloorsUpToView = store.turns
      .filter(
        (t) =>
          t.sourceKind === "chat_prose" &&
          t.floor <= clampedFloor &&
          t.prose.includes(ch.canonicalName)
      )
      .map((t) => t.floor);
    const eventFloors = visibleRelEventIds
      .map((eid) => baseVisibleEventMap.get(eid)!.floor)
      .concat(visibleArc.map((s) => s.floor))
      .concat(proseMentionFloorsUpToView);
    const clampedLastMentioned =
      eventFloors.length > 0
        ? Math.max(...eventFloors)
        : Math.min(ch.lastMentionedFloor, clampedFloor);
    const clampedFirstSeen =
      eventFloors.length > 0
        ? Math.min(ch.firstSeenFloor, ...eventFloors)
        : Math.min(ch.firstSeenFloor, clampedFloor);

    // Presence state comes ONLY from explicit `presenceHistory` <= clampedFloor,
    // otherwise honestly reports `"recently_mentioned"` or `"unknown"` — NEVER floor-count inference!
    const derivedPresenceStatus: CharacterPresenceState =
      visiblePresenceHistory.length > 0
        ? visiblePresenceHistory[visiblePresenceHistory.length - 1].status
        : visibleRelEventIds.length > 0 || proseMentionFloorsUpToView.length > 0
          ? "recently_mentioned"
          : "unknown";

    const existingMerged = visibleCharMap.get(targetName);
    if (existingMerged) {
      existingMerged.firstSeenFloor = Math.min(existingMerged.firstSeenFloor, clampedFirstSeen);
      existingMerged.lastMentionedFloor = Math.max(
        existingMerged.lastMentionedFloor,
        clampedLastMentioned
      );
      if (
        ch.canonicalName !== targetName &&
        !existingMerged.aliases.some((a) => a.label === ch.canonicalName)
      ) {
        existingMerged.aliases.push({
          label: ch.canonicalName,
          revealedAtFloor: clampedFirstSeen,
          evidenceFloor: clampedFirstSeen,
          origin: "deterministic_l0",
        });
      }
      for (const a of visibleAliases) {
        if (!existingMerged.aliases.some((x) => x.label === a.label)) existingMerged.aliases.push(a);
      }
      for (const r of visibleRoles) {
        if (!existingMerged.publicRoles.some((x) => x.label === r.label)) {
          existingMerged.publicRoles.push(r);
        }
      }
      for (const tr of visibleTraits) {
        if (!existingMerged.notableTraits.some((x) => x.trait === tr.trait)) {
          existingMerged.notableTraits.push(tr);
        }
      }
      for (const s of visibleArc) {
        if (!existingMerged.relationshipArc.some((x) => x.id === s.id)) {
          existingMerged.relationshipArc.push(s);
        }
      }
      for (const p of visiblePresenceHistory) {
        if (!existingMerged.presenceHistory.some((x) => x.observedAtFloor === p.observedAtFloor && x.status === p.status)) {
          existingMerged.presenceHistory.push(p);
        }
      }
      existingMerged.presenceHistory.sort((a, b) => a.observedAtFloor - b.observedAtFloor);
      if (existingMerged.presenceHistory.length > 0) {
        existingMerged.presenceStatus =
          existingMerged.presenceHistory[existingMerged.presenceHistory.length - 1].status;
      }
      for (const eid of visibleRelEventIds) {
        if (!existingMerged.relatedEventIds.includes(eid)) existingMerged.relatedEventIds.push(eid);
      }
    } else {
      visibleCharMap.set(targetName, {
        ...ch,
        canonicalName: targetName,
        firstSeenFloor: clampedFirstSeen,
        lastMentionedFloor: clampedLastMentioned,
        presenceStatus: derivedPresenceStatus,
        presenceHistory: visiblePresenceHistory,
        aliases: visibleAliases,
        publicRoles: visibleRoles,
        notableTraits: visibleTraits,
        relationshipArc: visibleArc,
        relatedEventIds: visibleRelEventIds,
      });
    }
  }

  // Step 4: Project promises strictly <= clampedFloor
  const visiblePromises: ChroniclePromiseRecord[] = [];
  for (const p of store.promises) {
    if (p.madeAtFloor > clampedFloor || p.revealedAtFloor > clampedFloor) {
      deferredFutureRevealCount += 1;
      continue;
    }
    if (typeof p.resolvedAtFloor === "number" && p.resolvedAtFloor > clampedFloor) {
      deferredFutureRevealCount += 1;
      visiblePromises.push({
        ...p,
        status: "open",
        resolvedAtFloor: undefined,
        resolvedSummary: undefined,
      });
    } else {
      visiblePromises.push(p);
    }
  }

  // Step 5: Project causal links strictly <= clampedFloor & both endpoints visible
  const visibleCausalLinks = store.causalLinks.filter((l) => {
    if (l.revealedAtFloor > clampedFloor || l.evidenceFloor > clampedFloor) {
      deferredFutureRevealCount += 1;
      return false;
    }
    return baseVisibleEventMap.has(l.fromEventId) && baseVisibleEventMap.has(l.toEventId);
  });

  const verifiedAttributions: ProjectedChronicleView["verifiedAttributions"] = [];
  for (const [evId, rawAttr] of Object.entries(store.userOverrides.attributionNotes || {})) {
    if (!rawAttr) continue;
    const ev = baseVisibleEventMap.get(evId);
    if (!ev || rawAttr.effectiveAtFloor > clampedFloor) continue;
    verifiedAttributions.push({
      eventId: ev.id,
      floor: ev.floor,
      eventTitle: ev.title,
      turnRole: ev.turnRole,
      note: rawAttr,
    });
  }
  verifiedAttributions.sort((a, b) => a.floor - b.floor);

  // Step 6: Full-floor cleaned prose search strictly <= clampedFloor (when searchQuery is active)
  const proseSearchHits: ChronicleProseSearchHit[] = [];
  if (query) {
    const baseEventsByFloor = new Map<number, ChronicleEventRecord[]>();
    for (const ev of baseVisibleEventMap.values()) {
      const arr = baseEventsByFloor.get(ev.floor);
      if (arr) arr.push(ev);
      else baseEventsByFloor.set(ev.floor, [ev]);
    }
    const visibleEventMatchedFloors = new Set(visibleEvents.map((ev) => ev.floor));

    const sortedVisibleProseTurns = store.turns
      .filter((t) => t.floor <= clampedFloor && t.sourceKind === "chat_prose" && t.prose.length > 0)
      .sort((a, b) => a.floor - b.floor);

    for (const turn of sortedVisibleProseTurns) {
      const turnTier: "pc_known" | "reader_observed" =
        turn.role === "user" ? "pc_known" : "reader_observed";
      if (
        opts?.epistemicFilter &&
        opts.epistemicFilter !== "all_visible" &&
        opts.epistemicFilter !== turnTier
      ) {
        continue;
      }

      const floorEvents = baseEventsByFloor.get(turn.floor) || [];
      if (
        floorEvents.length > 0 &&
        !opts?.includeHidden &&
        floorEvents.every((ev) => hiddenSet.has(ev.id))
      ) {
        // Strictly honor hidden-floor exclusion: hidden content must NEVER resurface via search!
        continue;
      }

      if (opts?.onlyBookmarked) {
        const hasVisibleBookmarked = floorEvents.some(
          (ev) => bookmarkSet.has(ev.id) && (opts.includeHidden || !hiddenSet.has(ev.id))
        );
        if (!hasVisibleBookmarked) continue;
      }

      const lowerProse = turn.prose.toLowerCase();
      const firstIdx = lowerProse.indexOf(query);
      if (firstIdx < 0) continue;

      let matchCount = 0;
      let searchPos = firstIdx;
      while (searchPos >= 0) {
        matchCount += 1;
        searchPos = lowerProse.indexOf(query, searchPos + query.length);
      }

      const hasIndexedFactsOnFloor = floorEvents.some(
        (ev) =>
          ev.sourceKind === "fact_ledger" ||
          ev.sourceKind === "milestone" ||
          ev.sourceKind === "planted_trace" ||
          ev.sourceKind === "trace_payoff"
      );

      proseSearchHits.push({
        floor: turn.floor,
        swipeId: turn.swipeId,
        role: turn.role,
        isOpening: turn.isOpening,
        speakerName: turn.speakerName,
        swipeCount: turn.swipeCount,
        epistemicTier: turnTier,
        matchedExcerpt: buildProseSearchExcerpt(turn.prose, query.length, firstIdx),
        matchStartOffset: firstIdx,
        matchCount,
        hasIndexedFactsOnFloor,
        coveredByVisibleEventMatch: visibleEventMatchedFloors.has(turn.floor),
      });
    }
  }

  return {
    viewFloor: clampedFloor,
    maxFloor: store.latestObservedFloor,
    events: visibleEvents,
    proseSearchHits,
    characters: Array.from(visibleCharMap.values()).sort(
      (a, b) => b.lastMentionedFloor - a.lastMentionedFloor || a.firstSeenFloor - b.firstSeenFloor
    ),
    promises: visiblePromises,
    causalLinks: visibleCausalLinks,
    verifiedAttributions,
    deferredFutureRevealCount,
    hiddenCount,
  };
}

/* =========================================================================
 * Non-destructive User Controls (never mutates production NdeV5State)
 * ========================================================================= */

export function toggleBookmarkChronicleEvent(
  store: WorldChronicleStore,
  eventId: string
): WorldChronicleStore {
  const exists = store.userOverrides.bookmarkedEventIds.includes(eventId);
  const next = exists
    ? store.userOverrides.bookmarkedEventIds.filter((id) => id !== eventId)
    : [...store.userOverrides.bookmarkedEventIds, eventId];
  return {
    ...store,
    userOverrides: { ...store.userOverrides, bookmarkedEventIds: next },
  };
}

export function toggleHideChronicleEvent(
  store: WorldChronicleStore,
  eventId: string
): WorldChronicleStore {
  const exists = store.userOverrides.hiddenEventIds.includes(eventId);
  const next = exists
    ? store.userOverrides.hiddenEventIds.filter((id) => id !== eventId)
    : [...store.userOverrides.hiddenEventIds, eventId];
  return {
    ...store,
    userOverrides: { ...store.userOverrides, hiddenEventIds: next },
  };
}

export function correctChronicleEventOverride(
  store: WorldChronicleStore,
  eventId: string,
  correctedSummary: string,
  note: string,
  effectiveAtFloor?: number
): WorldChronicleStore {
  const targetEvent = store.events.find((e) => e.id === eventId);
  const floor =
    typeof effectiveAtFloor === "number"
      ? effectiveAtFloor
      : targetEvent
        ? targetEvent.floor
        : store.latestObservedFloor;
  return {
    ...store,
    userOverrides: {
      ...store.userOverrides,
      factCorrections: {
        ...store.userOverrides.factCorrections,
        [eventId]: {
          correctedSummary: correctedSummary.trim(),
          note: note.trim() || "玩家手动勘误",
          effectiveAtFloor: floor,
          updatedAt: Date.now(),
        },
      },
    },
  };
}

/**
 * Non-destructive, time-bounded player attribution / agreement verification override.
 * Enforces `effectiveAtFloor >= targetEvent.floor` so confirming an agreement at F5
 * NEVER backflows into an F2 time-replay view!
 */
export function setChronicleAttributionOverride(
  store: WorldChronicleStore,
  eventId: string,
  params: {
    kind: ChronicleAttributionKind;
    speakerOrParties?: string;
    note?: string;
    effectiveAtFloor?: number;
  }
): WorldChronicleStore {
  const targetEvent = store.events.find((e) => e.id === eventId);
  const baseFloor = targetEvent ? targetEvent.floor : 0;
  const resolvedFloor = Math.max(
    baseFloor,
    typeof params.effectiveAtFloor === "number" ? params.effectiveAtFloor : store.latestObservedFloor
  );
  return {
    ...store,
    userOverrides: {
      ...store.userOverrides,
      attributionNotes: {
        ...(store.userOverrides.attributionNotes || {}),
        [eventId]: {
          kind: params.kind,
          speakerOrParties: String(params.speakerOrParties || "").trim(),
          note: String(params.note || "").trim(),
          effectiveAtFloor: resolvedFloor,
          updatedAt: Date.now(),
        },
      },
    },
  };
}

export function removeChronicleAttributionOverride(
  store: WorldChronicleStore,
  eventId: string
): WorldChronicleStore {
  const current = { ...(store.userOverrides.attributionNotes || {}) };
  delete current[eventId];
  return {
    ...store,
    userOverrides: {
      ...store.userOverrides,
      attributionNotes: current,
    },
  };
}

/**
 * Non-destructive time-bounded manual alias merge.
 * Automatically enforces `effectiveAtFloor >= targetEarliestRevealFloor` (and defaults to
 * `effectiveAtFloor ?? store.latestObservedFloor`) so merging `林砚 -> 沈砚` after F24
 * NEVER leaks `沈砚` backward into F8 views or F8 Track A prompts!
 */
export function mergeCharacterAliasOverride(
  store: WorldChronicleStore,
  aliasName: string,
  targetCanonicalName: string,
  effectiveAtFloor?: number
): WorldChronicleStore {
  const from = aliasName.trim();
  const to = targetCanonicalName.trim();
  if (!from || !to || from === to) return store;

  // Find earliest floor where `to` was revealed in characters/aliases/events
  let targetRevealFloor = 0;
  for (const ch of store.characters) {
    if (ch.canonicalName === to) {
      targetRevealFloor = Math.max(targetRevealFloor, ch.firstSeenFloor);
    }
    for (const al of ch.aliases) {
      if (al.label === to) {
        targetRevealFloor = Math.max(targetRevealFloor, al.revealedAtFloor);
      }
    }
  }
  const proseFirstMention = store.turns
    .filter((t) => t.sourceKind === "chat_prose" && t.prose.includes(to))
    .map((t) => t.floor);
  if (proseFirstMention.length > 0) {
    targetRevealFloor = Math.max(targetRevealFloor, Math.min(...proseFirstMention));
  }

  const resolvedEffectiveFloor = Math.max(
    typeof effectiveAtFloor === "number" ? effectiveAtFloor : store.latestObservedFloor,
    targetRevealFloor
  );

  return {
    ...store,
    userOverrides: {
      ...store.userOverrides,
      mergedAliases: {
        ...store.userOverrides.mergedAliases,
        [from]: {
          targetName: to,
          effectiveAtFloor: resolvedEffectiveFloor,
          updatedAt: Date.now(),
        },
      },
    },
  };
}

/* =========================================================================
 * Storage Governance & Independent Compaction
 * ========================================================================= */

export function compactChronicleStore(
  store: WorldChronicleStore,
  opts?: { maxAuditEntries?: number; maxHotTailProseEvents?: number }
): WorldChronicleStore {
  const maxAudit = opts?.maxAuditEntries ?? 12;
  const maxHotTail = opts?.maxHotTailProseEvents ?? 20;

  const seenEvent = new Set<string>();
  const dedupedEvents: ChronicleEventRecord[] = [];
  for (const ev of store.events) {
    if (seenEvent.has(ev.id)) continue;
    seenEvent.add(ev.id);
    dedupedEvents.push(ev);
  }

  const hotTailEvents = dedupedEvents.filter((e) => e.sourceKind === "hot_tail_prose");
  const keepHotIds = new Set(hotTailEvents.slice(-maxHotTail).map((e) => e.id));
  const compactedEvents = dedupedEvents.filter(
    (e) => e.sourceKind !== "hot_tail_prose" || keepHotIds.has(e.id)
  );

  const seenLink = new Set<string>();
  const compactedLinks = store.causalLinks.filter((l) => {
    const k = `${l.fromEventId}->${l.toEventId}`;
    if (seenLink.has(k)) return false;
    seenLink.add(k);
    return true;
  });

  return {
    ...store,
    events: compactedEvents,
    causalLinks: compactedLinks,
    curationLog: store.curationLog.slice(0, maxAudit),
  };
}

export function measureChronicleFootprint(store: WorldChronicleStore): {
  totalBytes: number;
  eventsCount: number;
  charactersCount: number;
  promisesCount: number;
  causalLinksCount: number;
  turnsStoredCount: number;
} {
  const totalBytes = new TextEncoder().encode(JSON.stringify(store)).length;
  return {
    totalBytes,
    eventsCount: store.events.length,
    charactersCount: store.characters.length,
    promisesCount: store.promises.length,
    causalLinksCount: store.causalLinks.length,
    turnsStoredCount: store.turns.length,
  };
}

/**
 * Imports a real exported `NdeEvalSnapshotV1` JSON into a read-only `CuratorSourceBundle`.
 * Strictly separates `historicalSummaries` (tagged as `<summary>`-only -> `historical_summary_only`)
 * from `recentTurns` (`chat_prose`), and NEVER fabricates fake offscreen actor dossiers.
 */
export function importEvalSnapshotForCurator(raw: unknown):
  | { ok: true; bundle: CuratorSourceBundle }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "导入文件不是有效的 JSON 对象。" };
  }
  const obj = raw as Partial<NdeEvalSnapshotV1>;
  if (obj.kind !== "nde_eval_brain_snapshot" || obj.schemaVersion !== 1 || !obj.ctx || !obj.state) {
    return {
      ok: false,
      error: "仅支持标准 NdeEvalSnapshotV1 快照（kind: nde_eval_brain_snapshot, schemaVersion: 1）。",
    };
  }

  const bindingKey = `snapshot:${obj.snapshotId || "imported"}`;
  const baseState = createDefaultState(bindingKey);
  baseState.chatSessionId = obj.snapshotId || "imported";
  const mergedState = {
    ...baseState,
    enabled: Boolean(obj.state.enabled),
    directives: clonePlain(obj.state.directives || []),
    macro: {
      ...baseState.macro,
      ...clonePlain(obj.state.macro),
      latestBrainNotes: "",
    },
    micro: {
      ...baseState.micro,
      ...clonePlain(obj.state.micro),
    },
  };

  const maxFloor = Math.max(
    obj.baseFloor || 0,
    ...(obj.ctx.recentTurns || []).map((t) => t.floor),
    ...(obj.ctx.historicalSummaries || []).map((s) => s.floor)
  );
  const chat: RawChatMessage[] = Array.from({ length: maxFloor + 1 }, () => ({
    mes: "",
    is_user: false,
    is_system: true,
    swipe_id: 0,
  }));

  // CRITICAL: Keep `historicalSummaries` strictly inside `<summary>...</summary>` (NEVER copy into prose!)
  // so `extractCuratorChatTurns` classifies them honestly as `sourceKind: "historical_summary_only"`.
  for (const hs of obj.ctx.historicalSummaries || []) {
    if (hs.floor >= 0 && hs.floor <= maxFloor && String(hs.summary || "").trim()) {
      chat[hs.floor] = {
        mes: `<summary>${String(hs.summary).trim()}</summary>`,
        is_user: false,
        is_system: false,
        swipe_id: 0,
      };
    }
  }
  for (const t of obj.ctx.recentTurns || []) {
    if (t.floor >= 0 && t.floor <= maxFloor) {
      const prosePart = String(t.proseExcerpt || "").trim();
      const summaryPart = String(t.summary || "").trim();
      chat[t.floor] = {
        mes: summaryPart
          ? prosePart
            ? `<summary>${summaryPart}</summary>\n${prosePart}`
            : `<summary>${summaryPart}</summary>`
          : prosePart,
        is_user: t.role === "user",
        is_system: false,
        swipe_id: t.swipeId || 0,
      };
    }
  }

  extractCuratorChatTurns(chat);

  return {
    ok: true,
    bundle: {
      scenarioId: obj.snapshotId || "imported_snapshot",
      title: obj.title || obj.state.macro.arcWave?.volumeTitle || "导入的 NDE 快照",
      subtitle: `来自真实 NDE Snapshot v1 · 基线楼层 F${obj.baseFloor}`,
      genreLabel: obj.state.macro.genreDNA?.primaryAxis || "已导入存档",
      userName: obj.ctx.userName || "玩家",
      charName: obj.ctx.charName || "角色",
      chatBindingKey: bindingKey,
      state: mergedState,
      chat,
      sourceOrigin: "imported_snapshot",
      auditSecretMarkers: [
        ...(obj.state.macro.backstageVault ? [obj.state.macro.backstageVault.slice(0, 24)] : []),
        ...(obj.state.macro.seeds || []).map((s) => s.secret_truth).filter(Boolean),
        ...(obj.state.macro.hardLedgers || []).map((h) => h.backstageVerdict || "").filter(Boolean),
      ],
      demoOffscreenActors: undefined,
    },
  };
}
