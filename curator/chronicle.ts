import { createDefaultState, clonePlain } from "../nde-v5/state";
import type { NdeEvalSnapshotV1 } from "../nde-v5/snapshot-export";
import type { RawChatMessage } from "../nde-v5/harvester";
import {
  buildPlayerSafeChronicleInput,
  computeChronicleFingerprint,
  extractCuratorChatTurns,
  validateAsyncCommitAgainstLiveTimeline,
} from "./isolation";
import type {
  AsyncCommitValidation,
  ChronicleCausalLink,
  ChronicleCharacterRecord,
  ChronicleCurationPatch,
  ChronicleEventRecord,
  ChroniclePromiseRecord,
  CuratorChatTurn,
  CuratorSourceBundle,
  PlayerSafeChronicleInput,
  PlayerVisibleEpistemicTier,
  WorldChronicleStore,
} from "./types";

function slugifyId(prefix: string, raw: string): string {
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}_${(h >>> 0).toString(36)}`;
}

function summarizeTitle(text: string, maxLen = 22): string {
  const clean = text.replace(/[「」『』“”"（）()]/g, "").trim();
  const firstClause = clean.split(/[，。；！？\n]/)[0] || clean;
  return firstClause.length > maxLen ? `${firstClause.slice(0, maxLen)}…` : firstClause;
}

/**
 * Deterministic L0 World Chronicle Baseline Projection (0 tokens, 0 LLM calls).
 *
 * Strictly enforces:
 * 1) Reads ONLY through `buildPlayerSafeChronicleInput(source, { asOfFloor: opts?.maxFloor })`,
 *    so backstage secrets, ungrounded NPC-only facts, and future payoffs NEVER enter even L0.
 * 2) Separates plantedTrace first-landing (`floor`) from payoff (`payoffFloor`) as distinct events,
 *    eliminating temporal backflow at the data-construction layer.
 * 3) ZERO regex/keyword inference for promises, fulfillment, clarification, or identity reveals,
 *    and ZERO entity-co-occurrence causal fabrication.
 * 4) NEVER slices unrelated same-floor prose as fake evidence.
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

  for (const f of safeInput.publicFacts) {
    if (seenEventIds.has(f.id)) continue;
    seenEventIds.add(f.id);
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
      groundingStatus: f.groundingStatus,
      involvedEntities: [...f.involvedEntities],
      holders: [...f.holders],
      // Strictly use verified evidence only; NEVER fabricate unrelated same-floor prose!
      evidenceQuote: f.evidence,
      sourceKind: "fact_ledger",
      origin: "deterministic_l0",
      supersededById: f.supersededById,
      supersededAtFloor: f.supersededAtFloor,
    });
  }

  for (const m of safeInput.milestones) {
    const id = `MS_${m.id}`;
    if (seenEventIds.has(id)) continue;
    seenEventIds.add(id);
    events.push({
      id,
      floor: m.floor,
      swipeId: 0,
      branchSig: safeInput.fingerprint.branchSig,
      revealedAtFloor: m.floor,
      volumeNumber: m.volume,
      title: `卷${m.volume}里程碑 · ${summarizeTitle(m.inscription, 16)}`,
      summary: m.inscription,
      epistemicTier: "reader_observed",
      certainty: "confirmed",
      groundingStatus: "prose_grounded",
      involvedEntities: [],
      holders: [safeInput.userName],
      evidenceQuote: "",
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

  // Separate first-landing trace (`TR_${tr.id}` at `tr.floor`) from payoff (`TR_PAYOFF_${tr.id}` at `tr.payoffFloor`)
  for (const tr of safeInput.landedTraces) {
    const traceId = `TR_${tr.id}`;
    if (!seenEventIds.has(traceId)) {
      seenEventIds.add(traceId);
      events.push({
        id: traceId,
        floor: tr.floor,
        swipeId: tr.swipeId,
        branchSig: safeInput.fingerprint.branchSig,
        revealedAtFloor: tr.floor,
        volumeNumber: safeInput.volumeNumber,
        title: `落地痕迹 · ${tr.focus}`,
        // NEVER concatenate tr.payoffNote onto the earlier floor event!
        summary: tr.echo,
        epistemicTier: "reader_observed",
        certainty: "confirmed",
        groundingStatus: "prose_grounded",
        involvedEntities: [tr.focus],
        holders: [safeInput.userName],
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
        events.push({
          id: payoffId,
          floor: tr.payoffFloor,
          swipeId: 0,
          branchSig: safeInput.fingerprint.branchSig,
          revealedAtFloor: tr.payoffFloor,
          volumeNumber: safeInput.volumeNumber,
          title: `伏笔呼应 · ${tr.focus}`,
          summary: tr.payoffNote,
          epistemicTier: "reader_observed",
          certainty: "confirmed",
          groundingStatus: "prose_grounded",
          involvedEntities: [tr.focus],
          holders: [safeInput.userName],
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
        rationale: `F${tr.floor} 落地痕迹在 F${tr.payoffFloor} 得到明确回收呼应。`,
        evidenceFloor: tr.payoffFloor,
        revealedAtFloor: tr.payoffFloor,
        origin: "deterministic_l0",
      });
    }
  }

  events.sort((a, b) => a.floor - b.floor || a.id.localeCompare(b.id));
  const eventById = new Map(events.map((e) => [e.id, e]));

  // L0 deterministic causal links come ONLY from explicit source `relatedIds` and `plantedTraces.relatedFactIds`
  // (NEVER from entity co-occurrence or floor-distance heuristics!)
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

  // Build deterministic L0 character registry (strictly from <= asOfFloor public facts, relationNotes & traces)
  const charMap = new Map<string, ChronicleCharacterRecord>();
  const ensureChar = (rawName: string, floor: number): ChronicleCharacterRecord | null => {
    const name = rawName.trim();
    if (!name || name === safeInput.userName || name === "玩家" || name === "主角") return null;
    const existing = charMap.get(name);
    if (existing) {
      existing.firstSeenFloor = Math.min(existing.firstSeenFloor, floor);
      existing.lastSeenFloor = Math.max(existing.lastSeenFloor, floor);
      return existing;
    }
    const created: ChronicleCharacterRecord = {
      id: slugifyId("CHR", name),
      canonicalName: name,
      aliases: [],
      firstSeenFloor: floor,
      lastSeenFloor: floor,
      presenceStatus: "active_onstage",
      publicRoles: [],
      notableTraits: [],
      relationshipArc: [],
      relatedEventIds: [],
    };
    charMap.set(name, created);
    return created;
  };

  for (const ev of events) {
    for (const ent of ev.involvedEntities) {
      const ch = ensureChar(ent, ev.floor);
      if (ch && !ch.relatedEventIds.includes(ev.id)) {
        ch.relatedEventIds.push(ev.id);
      }
    }
  }

  for (const rn of safeInput.relationNotes) {
    const ch = ensureChar(rn.subject, rn.floor);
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
      const floorsSinceSeen = latestFloor - c.lastSeenFloor;
      c.presenceStatus = floorsSinceSeen >= 6 ? "departed_offscreen" : "active_onstage";
      return c;
    })
    .sort((a, b) => b.lastSeenFloor - a.lastSeenFloor || a.firstSeenFloor - b.firstSeenFloor);

  const store: WorldChronicleStore = {
    schemaVersion: "curator_chronicle_v2",
    chatBindingKey: safeInput.chatBindingKey,
    storyTitle: source.title,
    userName: safeInput.userName,
    charName: safeInput.charName,
    lastCuratedFloor: latestFloor,
    latestObservedFloor: latestFloor,
    anchorFingerprint: safeInput.fingerprint,
    inWorldTimeAnchor: safeInput.inWorldTimeAnchor,
    turns: safeInput.turns,
    events,
    characters,
    // Promises are semantic judgments — L0 deterministic baseline NEVER guesses promises via keyword regex!
    promises: [],
    causalLinks,
    userOverrides: {
      mergedAliases: {},
      hiddenEventIds: [],
      bookmarkedEventIds: [],
      factCorrections: {},
    },
    withheldFactsAudit: safeInput.withheldFactsAudit,
    strippedBackstageStats: safeInput.strippedBackstageStats,
    curationLog: [
      {
        id: slugifyId("AUDIT", `l0_${safeInput.fingerprint.branchSig}_${latestFloor}`),
        timestamp: Date.now(),
        mode: "baseline_l0",
        anchorFloor: latestFloor,
        liveMaxFloor: latestFloor,
        outcome: "accepted_exact",
        reason: `L0 确定性基线已投影（0 Token · F0–F${latestFloor}，含 ${events.length} 条事件、${characters.length} 位人物、${causalLinks.length} 条显式源账关联；保守暂存 ${safeInput.withheldFactsAudit.length} 条缺乏公开正文依据的条目）。`,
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
 * Builds the strictly player-safe, time-bounded (`<= safeInput.asOfFloor`) Track A prompt
 * for future Curator model runs.
 *
 * CRITICAL anti-backflow rule:
 * Even if `existingStore` has already seen later floors (e.g. F26), it is ALWAYS projected
 * strictly at `safeInput.asOfFloor` (e.g. F8) before assembling the prompt catalog —
 * guaranteeing zero future names, future payoffs, or future prose leak into the model prompt!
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

  const isHistoricalReanchor = Boolean(existingStore && existingStore.lastCuratedFloor > asOf);
  const sinceFloor =
    existingStore && !isHistoricalReanchor ? existingStore.lastCuratedFloor : -1;

  const deltaFacts = safeInput.publicFacts.filter((f) => f.floor > sinceFloor && f.floor <= asOf);
  const rawDeltaTurns = safeInput.turns.filter((t) => t.floor > sinceFloor && t.floor <= asOf);
  const deltaTurns =
    rawDeltaTurns.length > 0
      ? rawDeltaTurns.slice(-12)
      : safeInput.turns.filter((t) => t.floor <= asOf).slice(-6);

  const systemPrompt = [
    "你是 NDE V5.4「玩家侧史官（Track A · World Chronicle Curator）」。",
    "你的唯一职责：基于玩家已亲眼读到的公开正文与公开事实账，增量维护一份防剧透、可溯源、克制留白的《世界绘卷》。",
    "",
    "【铁律】",
    "1. 你只能依据本次提供的 <= 锚点楼层的公开正文与公开事实整理，严禁猜测任何幕后真相、未发生计划或更晚楼层的揭示。",
    "2. 必须严格保留三类玩家可见认知层级：",
    "   - reader_observed：正文已读（含玩家读到的旁观视角/切镜内容，即便主角本人未必知情）",
    "   - pc_known：主角已知且有公开正文依据",
    "   - npc_belief：他人在正文公开流露的主观判断/误读，绝不可升格为客观真相",
    "3. 人物关系演变必须使用克制的自然语言定性描述（A04），严禁输出任何好感度、信任值、百分比或分数。",
    "4. 每条约定、身份揭示、澄清覆盖、因果连线都必须标注最早可公开楼层 revealedAtFloor / supersededAtFloor <= 本次锚点楼层，且附真实原文依据。",
    "5. 仅输出确认成立的少量必要因果（实线 confirmed_solid / 虚线 echo_dashed），不可把“人物再次同场出现”强行编成因果。",
  ].join("\n");

  const existingCatalog = boundedProjection
    ? [
        `已有绘卷边界：<= F${asOf}（可见事件 ${boundedProjection.events.length} 条 · 可见人物 ${boundedProjection.characters.length} 位 · 可见约定 ${boundedProjection.promises.length} 项）`,
        `人物名录：${boundedProjection.characters.map((c) => c.canonicalName).join("、") || "（空）"}`,
      ].join("\n")
    : "已有绘卷：尚无历史索引（首次整理）。";

  const factsBlock =
    (deltaFacts.length > 0 ? deltaFacts : safeInput.publicFacts.slice(-10))
      .map(
        (f) =>
          `- [F${f.floor}][${f.epistemicTier}][${f.groundingStatus}][id=${f.id}] ${f.fact}（涉事：${f.involvedEntities.join("、") || "无"}；知情：${f.holders.join("、") || "公开"}；原文依据：${f.evidence || "无"}）`
      )
      .join("\n") || "（本段无新增公开事实）";

  const tracesBlock =
    safeInput.landedTraces
      .map((tr) => {
        const payoffPart =
          typeof tr.payoffFloor === "number" && tr.payoffNote && tr.payoffFloor <= asOf
            ? `；F${tr.payoffFloor} 呼应：${tr.payoffNote}`
            : "";
        return `- [F${tr.floor}][${tr.id}] ${tr.focus}：${tr.echo}${payoffPart}`;
      })
      .join("\n") || "（无）";

  const turnsBlock =
    deltaTurns
      .map((t) => `[F${t.floor}][${t.role === "user" ? safeInput.userName : "正文"}] ${t.prose}`)
      .join("\n") || "（无正文摘录）";

  const userPrompt = [
    `故事卷目：第 ${safeInput.volumeNumber} 卷《${safeInput.volumeTitle}》`,
    `时间锚点：${safeInput.inWorldTimeAnchor || "未标注"} · 严格数据边界：F0 — F${asOf}`,
    `分支指纹：${safeInput.fingerprint.branchSig} · 全文哈希：${safeInput.fingerprint.fullProseDigest}`,
    "",
    "【当前可见绘卷边界】",
    existingCatalog,
    "",
    `【本次 F0–F${asOf} 公开事实账】`,
    factsBlock,
    "",
    `【本次 F0–F${asOf} 已落地痕迹】`,
    tracesBlock,
    "",
    `【本次 F0–F${asOf} 公开正文摘录】`,
    turnsBlock,
    "",
    "请输出增量 ChronicleCurationPatch JSON（严格限定于 <= F" + asOf + " 的公开依据）。",
  ].join("\n");

  return { systemPrompt, userPrompt };
}

/**
 * Safely applies a `ChronicleCurationPatch` (from a future Curator model OR an explicitly tagged
 * offline demo mock) with full-input branch fingerprint validation & Cold/Hot split merging.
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
  const validation = validateAsyncCommitAgainstLiveTimeline(patch.anchorFingerprint, liveTimeline);
  const liveMaxFloor =
    liveTimeline.turns.length > 0
      ? Math.max(...liveTimeline.turns.map((t) => t.floor))
      : existingStore.latestObservedFloor;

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

  // Apply time-bounded fact supersessions (only when supersededAtFloor <= coldCap!)
  for (const sup of patch.factSupersessions || []) {
    if (sup.supersededAtFloor > coldCap) continue;
    const idx = nextEvents.findIndex((e) => e.id === sup.targetEventId);
    if (idx >= 0) {
      nextEvents[idx] = {
        ...nextEvents[idx],
        supersededById: sup.supersededById,
        supersededAtFloor: sup.supersededAtFloor,
        correctionNote: sup.correctionNote,
      };
    }
  }

  // Merge character updates strictly bounded by coldCap
  const nextChars = existingStore.characters.map((c) => ({
    ...c,
    aliases: [...c.aliases],
    publicRoles: [...c.publicRoles],
    notableTraits: [...c.notableTraits],
    relationshipArc: [...c.relationshipArc],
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
        lastSeenFloor: coldCap,
        presenceStatus: upd.presenceStatus || "active_onstage",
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
      if (!ch.relationshipArc.some((x) => x.id === shift.id)) {
        ch.relationshipArc.push(shift);
      }
    }
    if (upd.presenceStatus) ch.presenceStatus = upd.presenceStatus;
  }

  // Merge promises strictly bounded by coldCap
  const nextPromises = [...existingStore.promises];
  let addedPromises = 0;
  for (const prm of patch.promises || []) {
    if (prm.madeAtFloor > coldCap || prm.revealedAtFloor > coldCap) continue;
    const boundedPrm: ChroniclePromiseRecord =
      typeof prm.resolvedAtFloor === "number" && prm.resolvedAtFloor > coldCap
        ? {
            ...prm,
            status: "open",
            resolvedAtFloor: undefined,
            resolvedSummary: undefined,
          }
        : prm;
    const idx = nextPromises.findIndex((p) => p.id === boundedPrm.id);
    if (idx >= 0) {
      nextPromises[idx] = boundedPrm;
    } else {
      nextPromises.push(boundedPrm);
      addedPromises += 1;
    }
  }

  // Merge causal links strictly bounded by coldCap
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

  // Cold/Hot merge: preserve newly appended hot floors (> anchorFloor) untouched!
  const sortedLiveTurns = [...liveTimeline.turns].sort((a, b) => a.floor - b.floor);
  if (validation.outcome === "accepted_cold_hot_merge") {
    for (const hotFloor of validation.preservedHotFloors) {
      const turn = sortedLiveTurns.find((t) => t.floor === hotFloor);
      if (!turn) continue;
      const hotId = `HOT_F${turn.floor}_S${turn.swipeId}`;
      if (!nextEvents.some((e) => e.id === hotId)) {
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
          title: `热段正文 · F${turn.floor}`,
          summary: turn.summary || turn.prose.slice(0, 96) + (turn.prose.length > 96 ? "…" : ""),
          epistemicTier: "reader_observed",
          certainty: "confirmed",
          groundingStatus: "prose_grounded",
          involvedEntities: [],
          holders: [existingStore.userName],
          evidenceQuote: turn.prose.slice(0, 88) + (turn.prose.length > 88 ? "…" : ""),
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
      lastCuratedFloor: Math.max(existingStore.lastCuratedFloor, coldCap),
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
    }
  >;
  characters: ChronicleCharacterRecord[];
  promises: ChroniclePromiseRecord[];
  causalLinks: ChronicleCausalLink[];
  deferredFutureRevealCount: number;
  hiddenCount: number;
}

/**
 * Projects World Chronicle strictly as of `viewFloor` (`<= viewFloor`).
 * Enforces unified temporal anti-backflow across:
 * - events (`floor`, `revealedAtFloor`)
 * - fact supersessions & clarifications (`supersededAtFloor` + target event visibility)
 * - user manual corrections (`effectiveAtFloor`)
 * - character aliases, public roles, traits, relationship shifts (`revealedAtFloor` & `supersededAtFloor`), and `lastSeenFloor`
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
  const aliasMerges = store.userOverrides.mergedAliases;
  const query = (opts?.searchQuery || "").trim().toLowerCase();

  let deferredFutureRevealCount = 0;

  // Step 1: Identify base visible events <= clampedFloor
  const baseVisibleEventMap = new Map<string, ChronicleEventRecord>();
  for (const ev of store.events) {
    if (ev.floor > clampedFloor || ev.revealedAtFloor > clampedFloor) {
      deferredFutureRevealCount += 1;
      continue;
    }
    baseVisibleEventMap.set(ev.id, ev);
  }

  // Step 2: Apply time-bounded masking of supersessions & user corrections, then filter/search strictly on masked fields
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

    // Mask future supersession / clarification!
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

    // Mask future user correction!
    const rawUserCorr = store.userOverrides.factCorrections[ev.id];
    const userCorrection =
      rawUserCorr && rawUserCorr.effectiveAtFloor <= clampedFloor ? rawUserCorr : undefined;
    if (rawUserCorr && !userCorrection) {
      deferredFutureRevealCount += 1;
    }

    const mappedEntities = ev.involvedEntities.map((ent) => aliasMerges[ent] || ent);
    const displaySummary = userCorrection?.correctedSummary || ev.summary;

    if (query) {
      // Search strictly over time-bounded visible text (never leaking future notes/summaries!)
      const hay = [
        ev.title,
        displaySummary,
        ev.evidenceQuote,
        maskedCorrectionNote || "",
        userCorrection?.note || "",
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
    });
  }

  // Step 3: Project characters strictly <= clampedFloor
  const visibleCharMap = new Map<string, ChronicleCharacterRecord>();
  for (const ch of store.characters) {
    if (ch.firstSeenFloor > clampedFloor) {
      deferredFutureRevealCount += 1;
      continue;
    }
    const targetName = aliasMerges[ch.canonicalName] || ch.canonicalName;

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
        // If a relationship note was superseded ONLY at a later floor > clampedFloor, restore it as active!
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

    const visibleRelEventIds = ch.relatedEventIds.filter((eid) => baseVisibleEventMap.has(eid));
    const eventFloors = visibleRelEventIds
      .map((eid) => baseVisibleEventMap.get(eid)!.floor)
      .concat(visibleArc.map((s) => s.floor));
    const clampedLastSeen =
      eventFloors.length > 0 ? Math.max(...eventFloors) : Math.min(ch.lastSeenFloor, clampedFloor);
    const clampedFirstSeen =
      eventFloors.length > 0
        ? Math.min(ch.firstSeenFloor, ...eventFloors)
        : Math.min(ch.firstSeenFloor, clampedFloor);

    const existingMerged = visibleCharMap.get(targetName);
    if (existingMerged) {
      existingMerged.firstSeenFloor = Math.min(existingMerged.firstSeenFloor, clampedFirstSeen);
      existingMerged.lastSeenFloor = Math.max(existingMerged.lastSeenFloor, clampedLastSeen);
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
      for (const eid of visibleRelEventIds) {
        if (!existingMerged.relatedEventIds.includes(eid)) existingMerged.relatedEventIds.push(eid);
      }
      existingMerged.presenceStatus =
        clampedFloor - existingMerged.lastSeenFloor >= 6 ? "departed_offscreen" : "active_onstage";
    } else {
      visibleCharMap.set(targetName, {
        ...ch,
        canonicalName: targetName,
        firstSeenFloor: clampedFirstSeen,
        lastSeenFloor: clampedLastSeen,
        presenceStatus:
          clampedFloor - clampedLastSeen >= 6 ? "departed_offscreen" : "active_onstage",
        aliases: visibleAliases,
        publicRoles: visibleRoles,
        notableTraits: visibleTraits,
        relationshipArc: visibleArc,
        relatedEventIds: visibleRelEventIds,
      });
    }
  }

  // Step 4: Project promises strictly <= clampedFloor (masking future resolutions!)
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

  return {
    viewFloor: clampedFloor,
    maxFloor: store.latestObservedFloor,
    events: visibleEvents,
    characters: Array.from(visibleCharMap.values()).sort(
      (a, b) => b.lastSeenFloor - a.lastSeenFloor || a.firstSeenFloor - b.firstSeenFloor
    ),
    promises: visiblePromises,
    causalLinks: visibleCausalLinks,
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

export function mergeCharacterAliasOverride(
  store: WorldChronicleStore,
  aliasName: string,
  targetCanonicalName: string
): WorldChronicleStore {
  const from = aliasName.trim();
  const to = targetCanonicalName.trim();
  if (!from || !to || from === to) return store;
  return {
    ...store,
    userOverrides: {
      ...store.userOverrides,
      mergedAliases: {
        ...store.userOverrides.mergedAliases,
        [from]: to,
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
 * Strictly sets `sourceOrigin: "imported_snapshot"` and NEVER fabricates fake offscreen actor dossiers.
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

  for (const hs of obj.ctx.historicalSummaries || []) {
    if (hs.floor >= 0 && hs.floor <= maxFloor) {
      chat[hs.floor] = {
        mes: `<summary>${hs.summary}</summary>\n${hs.summary}`,
        is_user: false,
        is_system: false,
        swipe_id: 0,
      };
    }
  }
  for (const t of obj.ctx.recentTurns || []) {
    if (t.floor >= 0 && t.floor <= maxFloor) {
      chat[t.floor] = {
        mes: t.summary ? `<summary>${t.summary}</summary>\n${t.proseExcerpt}` : t.proseExcerpt,
        is_user: t.role === "user",
        is_system: false,
        swipe_id: t.swipeId || 0,
      };
    }
  }

  // Re-run clean turn check just to ensure chat array is valid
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
      // Strictly undefined for real snapshots — offscreen context is derived honestly from state evidence!
      demoOffscreenActors: undefined,
    },
  };
}
