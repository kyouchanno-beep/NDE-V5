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

const PROMISE_HINT_RE = /(?:答应|承诺|约定|托付|带口信|保证|借给|归还|改日|回信|交到|转交|照看|赴约)/;
const BROKEN_OR_EXPIRED_RE = /(?:逾期|错过|爽约|没能|作废|失效|迟了一步)/;
const FULFILLED_RE = /(?:兑现|已交到|归还了|完成了约定|如约|带到了)/;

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

function findTurnQuote(turns: CuratorChatTurn[], floor: number, fallback: string): string {
  if (fallback && fallback.trim().length >= 4) return fallback.trim();
  const hit = turns.find((t) => t.floor === floor);
  if (!hit) return "";
  return hit.prose.slice(0, 88) + (hit.prose.length > 88 ? "…" : "");
}

/**
 * Deterministic L0 World Chronicle Baseline Projection (0 tokens, 0 LLM calls).
 * Reads strictly through `buildPlayerSafeChronicleInput` so backstage secrets never enter even L0.
 */
export function ingestChronicleBaseline(
  source: CuratorSourceBundle,
  opts?: { maxFloor?: number }
): {
  store: WorldChronicleStore;
  safeInput: PlayerSafeChronicleInput;
} {
  const filteredSource: CuratorSourceBundle =
    typeof opts?.maxFloor === "number"
      ? {
          ...source,
          chat: source.chat.slice(0, opts.maxFloor + 1),
          state: {
            ...source.state,
            macro: {
              ...source.state.macro,
              coldMilestones: (source.state.macro.coldMilestones || []).filter(
                (m) => m.floor <= opts.maxFloor!
              ),
              dormantFacts: (source.state.macro.dormantFacts || []).filter(
                (f) => f.floor <= opts.maxFloor!
              ),
              relationNotes: (source.state.macro.relationNotes || []).filter(
                (r) => r.floor <= opts.maxFloor!
              ),
              plantedTraces: (source.state.macro.plantedTraces || []).filter(
                (t) => t.floor <= opts.maxFloor!
              ),
            },
            micro: {
              ...source.state.micro,
              recentFacts: (source.state.micro.recentFacts || []).filter(
                (f) => f.floor <= opts.maxFloor!
              ),
            },
          },
        }
      : source;

  const safeInput = buildPlayerSafeChronicleInput(filteredSource);
  const events: ChronicleEventRecord[] = [];
  const eventIdSet = new Set<string>();

  for (const f of safeInput.publicFacts) {
    const ev: ChronicleEventRecord = {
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
      involvedEntities: f.involvedEntities,
      holders: f.holders,
      evidenceQuote: findTurnQuote(safeInput.turns, f.floor, f.evidence),
      sourceKind: "fact_ledger",
      supersededById: f.supersededById,
    };
    events.push(ev);
    eventIdSet.add(ev.id);
  }

  for (const m of safeInput.milestones) {
    const id = `MS_${m.id}`;
    if (eventIdSet.has(id)) continue;
    events.push({
      id,
      floor: m.floor,
      swipeId: 0,
      branchSig: safeInput.fingerprint.branchSig,
      revealedAtFloor: m.floor,
      volumeNumber: m.volume || safeInput.volumeNumber,
      title: `卷${m.volume || 1}里程碑 · ${summarizeTitle(m.inscription, 16)}`,
      summary: m.inscription,
      epistemicTier: "reader_observed",
      certainty: "confirmed",
      involvedEntities: [],
      holders: [],
      evidenceQuote: findTurnQuote(safeInput.turns, m.floor, m.inscription),
      sourceKind: "milestone",
    });
    eventIdSet.add(id);
  }

  for (const tr of safeInput.landedTraces) {
    const id = `TR_${tr.id}`;
    if (eventIdSet.has(id)) continue;
    events.push({
      id,
      floor: tr.floor,
      swipeId: tr.swipeId,
      branchSig: safeInput.fingerprint.branchSig,
      revealedAtFloor: tr.floor,
      volumeNumber: safeInput.volumeNumber,
      title: `已落细痕 · ${tr.focus}`,
      summary: tr.payoffNote ? `${tr.echo}（后续回响：${tr.payoffNote}）` : tr.echo,
      epistemicTier: "reader_observed",
      certainty: "confirmed",
      involvedEntities: [tr.focus],
      holders: [],
      evidenceQuote: findTurnQuote(safeInput.turns, tr.floor, tr.echo),
      sourceKind: "planted_trace",
    });
    eventIdSet.add(id);
  }

  events.sort((a, b) => a.floor - b.floor || a.id.localeCompare(b.id));

  // Build baseline character dossiers from involvedEntities + A04 relationNotes (zero numeric gauges!)
  const charMap = new Map<string, ChronicleCharacterRecord>();
  const ensureChar = (rawName: string, floor: number): ChronicleCharacterRecord | null => {
    const name = rawName.trim();
    if (!name || name === safeInput.userName || name === "主角" || name === "玩家") return null;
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
      const c = ensureChar(ent, ev.floor);
      if (c && !c.relatedEventIds.includes(ev.id)) {
        c.relatedEventIds.push(ev.id);
      }
    }
    for (const h of ev.holders) {
      const c = ensureChar(h, ev.floor);
      if (c && !c.relatedEventIds.includes(ev.id)) {
        c.relatedEventIds.push(ev.id);
      }
    }
  }

  for (const rn of safeInput.relationNotes) {
    const c = ensureChar(rn.subject, rn.floor);
    if (!c) continue;
    c.relationshipArc.push({
      id: rn.id,
      floor: rn.floor,
      revealedAtFloor: rn.floor,
      summary: rn.note,
      evidenceQuote: findTurnQuote(safeInput.turns, rn.floor, ""),
      status: rn.status,
    });
  }

  const maxFloor = safeInput.fingerprint.anchorFloor;
  for (const c of charMap.values()) {
    c.relationshipArc.sort((a, b) => a.floor - b.floor);
    if (maxFloor - c.lastSeenFloor >= 6) {
      c.presenceStatus = "departed_offscreen";
    }
  }

  // Extract baseline promises / open threads strictly from player-visible events
  const promises: ChroniclePromiseRecord[] = [];
  for (const ev of events) {
    if (ev.epistemicTier === "npc_belief") continue;
    if (!PROMISE_HINT_RE.test(ev.summary)) continue;
    const status = FULFILLED_RE.test(ev.summary)
      ? "fulfilled"
      : BROKEN_OR_EXPIRED_RE.test(ev.summary)
        ? "expired"
        : "open";
    promises.push({
      id: `PRM_${ev.id}`,
      title: summarizeTitle(ev.summary, 24),
      parties: ev.involvedEntities.length > 0 ? [...ev.involvedEntities] : [safeInput.userName],
      madeAtFloor: ev.floor,
      revealedAtFloor: ev.revealedAtFloor,
      status,
      resolvedAtFloor: status !== "open" ? ev.floor : undefined,
      summary: ev.summary,
      evidenceQuote: ev.evidenceQuote,
      epistemicTier: ev.epistemicTier,
    });
  }

  // Extract baseline causal links from explicit relatedIds & landed trace payoffs
  const causalLinks: ChronicleCausalLink[] = [];
  const seenEdge = new Set<string>();
  for (const f of safeInput.publicFacts) {
    for (const relId of f.relatedIds) {
      if (!eventIdSet.has(relId) || relId === f.id) continue;
      const target = events.find((e) => e.id === relId);
      if (!target) continue;
      const [fromEv, toEv] = target.floor <= f.floor ? [target, f] : [f, target];
      const key = `${fromEv.id}->${toEv.id}`;
      if (seenEdge.has(key)) continue;
      seenEdge.add(key);
      causalLinks.push({
        id: slugifyId("CL", key),
        fromEventId: fromEv.id,
        toEventId: toEv.id,
        kind: f.epistemicTier === "npc_belief" ? "echo_dashed" : "confirmed_solid",
        rationale: `F${fromEv.floor} 事态直接牵动 F${toEv.floor} 的后续变化。`,
        evidenceFloor: Math.max(fromEv.floor, toEv.floor),
        revealedAtFloor: Math.max(fromEv.floor, toEv.floor),
      });
    }
  }

  for (const tr of safeInput.landedTraces) {
    const trEventId = `TR_${tr.id}`;
    for (const relId of tr.relatedFactIds) {
      if (!eventIdSet.has(relId)) continue;
      const target = events.find((e) => e.id === relId);
      if (!target) continue;
      const [fromId, toId] =
        tr.floor <= target.floor ? [trEventId, target.id] : [target.id, trEventId];
      const key = `${fromId}->${toId}`;
      if (seenEdge.has(key)) continue;
      seenEdge.add(key);
      causalLinks.push({
        id: slugifyId("CL", key),
        fromEventId: fromId,
        toEventId: toId,
        kind: tr.status === "paid_off" ? "confirmed_solid" : "echo_dashed",
        rationale: tr.payoffNote || `F${tr.floor} 留下的细节在 F${target.floor} 产生呼应。`,
        evidenceFloor: Math.max(tr.floor, target.floor),
        revealedAtFloor: Math.max(tr.floor, target.floor),
      });
    }
  }

  const latestFloor = safeInput.fingerprint.anchorFloor;
  const store: WorldChronicleStore = {
    schemaVersion: "curator_chronicle_v1",
    chatBindingKey: safeInput.chatBindingKey,
    storyTitle: filteredSource.title,
    userName: safeInput.userName,
    charName: safeInput.charName,
    lastCuratedFloor: Math.max(0, latestFloor - 4),
    latestObservedFloor: latestFloor,
    anchorFingerprint: safeInput.fingerprint,
    inWorldTimeAnchor: safeInput.inWorldTimeAnchor,
    turns: safeInput.turns,
    events,
    characters: Array.from(charMap.values()).sort((a, b) => a.firstSeenFloor - b.firstSeenFloor),
    promises,
    causalLinks,
    userOverrides: {
      mergedAliases: {},
      hiddenEventIds: [],
      bookmarkedEventIds: [],
      factCorrections: {},
    },
    strippedBackstageStats: safeInput.strippedBackstageStats,
    curationLog: [
      {
        id: slugifyId("AUD", `${safeInput.chatBindingKey}:init:${latestFloor}`),
        timestamp: Date.now(),
        mode: "baseline_l0",
        anchorFloor: latestFloor,
        liveMaxFloor: latestFloor,
        outcome: "accepted_exact",
        reason: `L0 确定性基线投影完成（0 Token）：已从正文与公开事实账导入 ${events.length} 条记录、${charMap.size} 位人物、${promises.length} 项约定，物理剔除全部幕后字段。`,
        addedEvents: events.length,
        addedPromises: promises.length,
        addedCausalLinks: causalLinks.length,
        preservedHotFloors: [],
      },
    ],
  };

  return { store, safeInput };
}

/**
 * Builds the Track A (Player-Safe) incremental Chronicle curation prompt.
 * Physically receives ONLY `PlayerSafeChronicleInput` — zero backstage vault, secrets, or future plans.
 */
export function buildPlayerChroniclePrompt(
  safeInput: PlayerSafeChronicleInput,
  existingStore: Pick<WorldChronicleStore, "lastCuratedFloor" | "characters" | "events" | "promises">
): {
  systemPrompt: string;
  userPrompt: string;
  deltaFloors: number[];
} {
  const deltaTurns = safeInput.turns.filter((t) => t.floor > existingStore.lastCuratedFloor);
  const deltaFacts = safeInput.publicFacts.filter((f) => f.floor > existingStore.lastCuratedFloor);

  const systemPrompt = [
    "你是 NDE V5「世界绘卷」的玩家侧史官（Track A · 严格只读已发生公开历史）。",
    "【权限硬约束】你收到的全部材料均已剥离幕后设定、未揭秘密与未来计划。严禁脑补未在正文出现的隐藏身份、幕后黑手或未来走向。",
    "【五层认知区分】输出中只允许出现三类玩家可见层：reader_observed（正文已读）、pc_known（角色已知）、npc_belief（他人主观判断，必须标明持有者，绝不写成既定事实）。",
    "【溯源要求】每条事件、人物身份揭示、关系变化、约定与因果边都必须绑定准确的 floor 与 revealedAtFloor（最早在正文揭示的楼层），确保玩家回看早期楼层时不会发生后期信息倒灌。",
    "【非数值关系】人物关系只写可观察的自然语言演变与分寸变化，禁止输出好感度/信任度数值或等级条。",
  ].join("\n");

  const existingCatalog = [
    `已建档人物：${existingStore.characters.map((c) => `${c.canonicalName}(F${c.firstSeenFloor}-F${c.lastSeenFloor})`).join("、") || "暂无"}`,
    `已有未竟约定：${existingStore.promises.filter((p) => p.status === "open").map((p) => `[${p.id}] ${p.title}(F${p.madeAtFloor})`).join("；") || "暂无"}`,
    `近期可引用的历史事件ID：${existingStore.events.slice(-8).map((e) => `${e.id}@F${e.floor}:${e.title}`).join(" | ") || "暂无"}`,
  ].join("\n");

  const deltaProseBlock =
    deltaTurns.length > 0
      ? deltaTurns
          .map((t) => `[F${t.floor} · ${t.role === "user" ? safeInput.userName : "叙事"} · S${t.swipeId}] ${t.prose}`)
          .join("\n\n")
      : "（当前无新增正文楼层，仅对现有公开事实与别名进行增量梳理）";

  const deltaFactBlock =
    deltaFacts.length > 0
      ? deltaFacts
          .map(
            (f) =>
              `- [${f.id} @ F${f.floor} · ${f.epistemicTier}] ${f.fact}` +
              (f.holders.length > 0 ? `（持有者：${f.holders.join("、")}）` : "")
          )
          .join("\n")
      : "（无新增事实条目）";

  const userPrompt = [
    `【绘卷增量窗口】F${existingStore.lastCuratedFloor + 1} ~ F${safeInput.fingerprint.anchorFloor}（锚点签名：${safeInput.fingerprint.branchSig}）`,
    `【卷次与故事时间】第 ${safeInput.volumeNumber} 卷《${safeInput.volumeTitle}》｜${safeInput.inWorldTimeAnchor || "时间未标注"}`,
    "",
    "【已有绘卷索引（用于实体对齐与因果挂载）】",
    existingCatalog,
    "",
    "【新增公开事实账】",
    deltaFactBlock,
    "",
    "【新增正文窗口（玩家亲眼读过）】",
    deltaProseBlock,
    "",
    "请仅输出增量 JSON Patch（newEvents / characterUpdates / promises / causalLinks / factSupersessions），不要复述旧历史。",
  ].join("\n");

  return {
    systemPrompt,
    userPrompt,
    deltaFloors: deltaTurns.map((t) => t.floor),
  };
}

/**
 * Applies a Chronicle curation patch transactionally after verifying the branch fingerprint
 * (`chatBindingKey + anchorFloor + swipeId + branchSig + proseDigest`).
 * Supports Cold/Hot merge when the player kept playing during an async run, and strictly rejects
 * stale patches on Swipe, rollback, floor delete, or branch fork without mutating the store.
 */
export function applyChronicleCurationPatch(
  store: WorldChronicleStore,
  patch: ChronicleCurationPatch,
  liveTimeline: {
    chatBindingKey: string;
    turns: CuratorChatTurn[];
  }
): {
  store: WorldChronicleStore;
  validation: ReturnType<typeof validateAsyncCommitAgainstLiveTimeline>;
} {
  const validation = validateAsyncCommitAgainstLiveTimeline(patch.anchorFingerprint, liveTimeline);
  const nextStore = clonePlain(store);
  const liveSorted = [...liveTimeline.turns].sort((a, b) => a.floor - b.floor);
  const liveMaxFloor = liveSorted.length > 0 ? liveSorted[liveSorted.length - 1].floor : store.latestObservedFloor;

  if (!validation.ok) {
    nextStore.curationLog = [
      {
        id: slugifyId("AUD", `${patch.patchId}:reject:${Date.now()}`),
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
      },
      ...nextStore.curationLog,
    ].slice(0, 24);
    return { store: nextStore, validation };
  }

  // Only allow patch entries anchored in the validated cold segment <= anchorFloor
  const coldCap = validation.coldBoundaryFloor;
  let addedEvents = 0;
  let addedPromises = 0;
  let addedCausalLinks = 0;

  const existingEventMap = new Map(nextStore.events.map((e) => [e.id, e]));
  for (const ev of patch.newEvents || []) {
    if (ev.floor > coldCap) continue;
    if (existingEventMap.has(ev.id)) continue;
    const dupByContent = nextStore.events.some(
      (old) => old.floor === ev.floor && old.summary.trim() === ev.summary.trim()
    );
    if (dupByContent) continue;
    nextStore.events.push({
      ...ev,
      revealedAtFloor: Math.max(ev.floor, ev.revealedAtFloor),
    });
    existingEventMap.set(ev.id, ev);
    addedEvents += 1;
  }

  // Apply fact supersessions (non-destructive history correction)
  for (const sup of patch.factSupersessions || []) {
    const target = nextStore.events.find((e) => e.id === sup.targetEventId);
    if (target && !target.supersededById) {
      target.supersededById = sup.supersededById;
      target.correctionNote = sup.correctionNote;
    }
  }

  // Merge character updates with revealedAtFloor gating
  for (const upd of patch.characterUpdates || []) {
    let ch = nextStore.characters.find((c) => c.canonicalName === upd.canonicalName);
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
      nextStore.characters.push(ch);
    }
    if (upd.presenceStatus) ch.presenceStatus = upd.presenceStatus;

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
    for (const tr of upd.notableTraits || []) {
      if (tr.revealedAtFloor > coldCap) continue;
      if (!ch.notableTraits.some((x) => x.trait === tr.trait)) {
        ch.notableTraits.push(tr);
      }
    }
    for (const shift of upd.relationshipShifts || []) {
      if (shift.floor > coldCap) continue;
      if (!ch.relationshipArc.some((x) => x.id === shift.id || (x.floor === shift.floor && x.summary === shift.summary))) {
        ch.relationshipArc.push(shift);
      }
    }
    ch.relationshipArc.sort((a, b) => a.floor - b.floor);
  }

  // Merge promises (deduplicated by id or title+madeAtFloor)
  for (const prm of patch.promises || []) {
    if (prm.madeAtFloor > coldCap) continue;
    const existingIdx = nextStore.promises.findIndex(
      (p) => p.id === prm.id || (p.madeAtFloor === prm.madeAtFloor && p.title === prm.title)
    );
    if (existingIdx >= 0) {
      nextStore.promises[existingIdx] = {
        ...nextStore.promises[existingIdx],
        ...prm,
      };
    } else {
      nextStore.promises.push(prm);
      addedPromises += 1;
    }
  }

  // Merge causal links with strict referential integrity
  const validIds = new Set(nextStore.events.map((e) => e.id));
  for (const edge of patch.causalLinks || []) {
    if (edge.evidenceFloor > coldCap) continue;
    if (!validIds.has(edge.fromEventId) || !validIds.has(edge.toEventId)) continue;
    if (edge.fromEventId === edge.toEventId) continue;
    const dup = nextStore.causalLinks.some(
      (x) => x.fromEventId === edge.fromEventId && x.toEventId === edge.toEventId
    );
    if (dup) continue;
    nextStore.causalLinks.push(edge);
    addedCausalLinks += 1;
  }

  // Preserve hot-tail turns (> anchorFloor) cleanly so player progress during async run is NEVER lost!
  nextStore.turns = liveSorted;
  if (validation.preservedHotFloors.length > 0) {
    for (const hotFloor of validation.preservedHotFloors) {
      const hotTurn = liveSorted.find((t) => t.floor === hotFloor);
      if (!hotTurn || hotTurn.role !== "assistant") continue;
      const hotId = `HOT_F${hotFloor}_S${hotTurn.swipeId}`;
      if (!nextStore.events.some((e) => e.id === hotId || e.floor === hotFloor)) {
        nextStore.events.push({
          id: hotId,
          floor: hotFloor,
          swipeId: hotTurn.swipeId,
          branchSig: computeChronicleFingerprint({
            chatBindingKey: liveTimeline.chatBindingKey,
            turns: liveSorted,
            anchorFloor: hotFloor,
          }).branchSig,
          revealedAtFloor: hotFloor,
          volumeNumber: nextStore.events[nextStore.events.length - 1]?.volumeNumber || 1,
          title: `热尾新进展 · ${summarizeTitle(hotTurn.prose, 18)}`,
          summary: hotTurn.summary || hotTurn.prose.slice(0, 96),
          epistemicTier: "reader_observed",
          certainty: "confirmed",
          involvedEntities: [],
          holders: [],
          evidenceQuote: hotTurn.prose.slice(0, 88),
          sourceKind: "hot_tail_prose",
        });
      }
    }
  }

  nextStore.events.sort((a, b) => a.floor - b.floor || a.id.localeCompare(b.id));
  nextStore.lastCuratedFloor = Math.max(nextStore.lastCuratedFloor, patch.coveredUpToFloor);
  nextStore.latestObservedFloor = liveMaxFloor;
  nextStore.anchorFingerprint = computeChronicleFingerprint({
    chatBindingKey: liveTimeline.chatBindingKey,
    turns: liveSorted,
  });

  nextStore.curationLog = [
    {
      id: slugifyId("AUD", `${patch.patchId}:ok:${Date.now()}`),
      timestamp: Date.now(),
      mode: "incremental_curate" as const,
      anchorFloor: patch.anchorFingerprint.anchorFloor,
      liveMaxFloor,
      outcome: validation.outcome,
      reason: validation.reason,
      addedEvents,
      addedPromises,
      addedCausalLinks,
      preservedHotFloors: validation.preservedHotFloors,
    },
    ...nextStore.curationLog,
  ].slice(0, 24);

  return { store: nextStore, validation };
}

/**
 * Offline deterministic Chronicle Curation simulator (0 real LLM calls).
 * Generates a realistic incremental patch strictly from `PlayerSafeChronicleInput`
 * (proving zero backstage input dependency) and commits via `applyChronicleCurationPatch`.
 */
export function simulateOfflineChronicleCuration(
  source: CuratorSourceBundle,
  existingStore: WorldChronicleStore,
  opts?: {
    /** Optional simulated live timeline override (e.g. player continued +2 floors, swiped, rolled back, or forked). */
    simulatedLiveTimeline?: {
      chatBindingKey: string;
      turns: CuratorChatTurn[];
    };
    /** Optional anchor floor override (simulates an async job started at an earlier floor). */
    jobAnchorFloor?: number;
  }
): {
  store: WorldChronicleStore;
  validation: ReturnType<typeof validateAsyncCommitAgainstLiveTimeline>;
  promptPreview: { systemPrompt: string; userPrompt: string; deltaFloors: number[] };
  safeInput: PlayerSafeChronicleInput;
  patch: ChronicleCurationPatch;
} {
  const safeInput = buildPlayerSafeChronicleInput(source);
  const anchorFloor =
    typeof opts?.jobAnchorFloor === "number"
      ? opts.jobAnchorFloor
      : safeInput.fingerprint.anchorFloor;
  const anchorFingerprint = computeChronicleFingerprint({
    chatBindingKey: safeInput.chatBindingKey,
    turns: safeInput.turns,
    anchorFloor,
  });

  const promptPreview = buildPlayerChroniclePrompt(safeInput, existingStore);

  // Derive realistic incremental enrichments strictly from sanitized turns & public facts <= anchorFloor
  const turnsInScope = safeInput.turns.filter((t) => t.floor <= anchorFloor);
  const characterUpdates: NonNullable<ChronicleCurationPatch["characterUpdates"]> = [];
  const causalLinks: ChronicleCausalLink[] = [];
  const promises: ChroniclePromiseRecord[] = [];
  const factSupersessions: NonNullable<ChronicleCurationPatch["factSupersessions"]> = [];

  // 1) Detect explicit in-prose alias / identity revelations (anchored strictly to exact reveal floor!)
  const knownCharNames = existingStore.characters.map((c) => c.canonicalName).filter(Boolean);
  for (const turn of turnsInScope) {
    for (const knownName of knownCharNames) {
      if (!turn.prose.includes(knownName)) continue;
      const escaped = knownName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(
        `${escaped}[，、\\s]?(?:(?:其实|原来|暗地里)?(?:本名|真名|原名)(?:叫|是|为|乃)?|(?:其实|原来)(?:就是|是|乃))[「“"]?([\\u4e00-\\u9fa5]{2,4})[」”"]?`
      );
      const aliasMatch = turn.prose.match(re);
      if (aliasMatch && aliasMatch[1] && aliasMatch[1] !== knownName) {
        const revealedAlias = aliasMatch[1];
        characterUpdates.push({
          canonicalName: knownName,
          aliases: [
            {
              label: `曾用/本名：${revealedAlias}`,
              revealedAtFloor: turn.floor,
              evidenceFloor: turn.floor,
            },
          ],
          publicRoles: [
            {
              label: `F${turn.floor} 正文揭示身份关联「${revealedAlias}」`,
              revealedAtFloor: turn.floor,
              evidenceFloor: turn.floor,
            },
          ],
        });
      }
    }
  }

  // 2) Detect chronological causal echo between events sharing same entity across >= 4 floors
  const visibleEvents = existingStore.events.filter((e) => e.floor <= anchorFloor);
  for (let i = 0; i < visibleEvents.length; i++) {
    const earlier = visibleEvents[i];
    if (earlier.epistemicTier === "npc_belief") continue;
    for (let j = i + 1; j < visibleEvents.length; j++) {
      const later = visibleEvents[j];
      if (later.floor - earlier.floor < 4) continue;
      const shared = earlier.involvedEntities.filter((e) => later.involvedEntities.includes(e));
      if (shared.length === 0) continue;
      causalLinks.push({
        id: slugifyId("CL_CUR", `${earlier.id}->${later.id}`),
        fromEventId: earlier.id,
        toEventId: later.id,
        kind: later.epistemicTier === "npc_belief" ? "echo_dashed" : "confirmed_solid",
        rationale: `围绕「${shared[0]}」，F${earlier.floor} 的经过在 F${later.floor} 留下明确回响。`,
        evidenceFloor: later.floor,
        revealedAtFloor: later.floor,
      });
      break;
    }
  }

  // 3) Check if any earlier npc_belief was later clarified by a confirmed fact sharing the same holder/entity
  for (const beliefEv of visibleEvents) {
    if (beliefEv.epistemicTier !== "npc_belief" || beliefEv.supersededById) continue;
    const clarifier = visibleEvents.find(
      (cand) =>
        cand.floor > beliefEv.floor &&
        cand.epistemicTier !== "npc_belief" &&
        cand.certainty === "confirmed" &&
        /(?:澄清|误会解开|证实并非|并非受雇|才明白)/.test(cand.summary) &&
        cand.involvedEntities.some(
          (ent) => beliefEv.involvedEntities.includes(ent) || beliefEv.holders.includes(ent)
        )
    );
    if (clarifier) {
      factSupersessions.push({
        targetEventId: beliefEv.id,
        supersededById: clarifier.id,
        correctionNote: `F${clarifier.floor} 正文已澄清此前的误读（保留旧认知记录以供追溯）。`,
      });
    }
  }

  // 4) Update promise statuses if a later floor fulfilled or expired an earlier promise
  for (const prm of existingStore.promises) {
    if (prm.status !== "open") continue;
    const resolver = visibleEvents.find(
      (ev) =>
        ev.floor > prm.madeAtFloor &&
        ev.involvedEntities.some((ent) => prm.parties.includes(ent)) &&
        (FULFILLED_RE.test(ev.summary) || BROKEN_OR_EXPIRED_RE.test(ev.summary))
    );
    if (resolver) {
      promises.push({
        ...prm,
        status: FULFILLED_RE.test(resolver.summary) ? "fulfilled" : "expired",
        resolvedAtFloor: resolver.floor,
        summary: `${prm.summary} → F${resolver.floor}：${resolver.summary}`,
      });
    }
  }

  const patch: ChronicleCurationPatch = {
    patchId: slugifyId("PATCH", `${safeInput.chatBindingKey}:${anchorFloor}:${existingStore.curationLog.length}`),
    anchorFingerprint,
    coveredUpToFloor: anchorFloor,
    characterUpdates,
    causalLinks: causalLinks.slice(0, 6),
    promises,
    factSupersessions,
  };

  const liveTimeline = opts?.simulatedLiveTimeline ?? {
    chatBindingKey: safeInput.chatBindingKey,
    turns: safeInput.turns,
  };

  const applied = applyChronicleCurationPatch(existingStore, patch, liveTimeline);
  return {
    store: applied.store,
    validation: applied.validation,
    promptPreview,
    safeInput,
    patch,
  };
}

export interface ProjectedChronicleView {
  viewFloor: number;
  events: Array<
    ChronicleEventRecord & {
      isBookmarked: boolean;
      isHidden: boolean;
      userCorrection?: { correctedSummary: string; note: string };
    }
  >;
  characters: ChronicleCharacterRecord[];
  promises: ChroniclePromiseRecord[];
  causalLinks: ChronicleCausalLink[];
  hiddenCount: number;
  deferredFutureRevealCount: number;
}

/**
 * Pure Time-Replay & Epistemic Perspective Selector.
 * Enforces `revealedAtFloor <= viewFloor` across events, aliases, public roles, relationship shifts,
 * promises, and causal links so future information NEVER bleeds backward during time scrubbing.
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
  const filter = opts?.epistemicFilter ?? "all_visible";
  const includeHidden = Boolean(opts?.includeHidden);
  const query = String(opts?.searchQuery || "").trim().toLowerCase();
  const onlyBookmarked = Boolean(opts?.onlyBookmarked);

  const hiddenSet = new Set(store.userOverrides.hiddenEventIds);
  const bookmarkedSet = new Set(store.userOverrides.bookmarkedEventIds);
  const aliasMerges = store.userOverrides.mergedAliases;

  const resolveName = (name: string): string => aliasMerges[name] || name;

  let hiddenCount = 0;
  let deferredFutureRevealCount = 0;

  const visibleEvents: ProjectedChronicleView["events"] = [];
  for (const ev of store.events) {
    if (ev.floor > viewFloor || ev.revealedAtFloor > viewFloor) {
      deferredFutureRevealCount += 1;
      continue;
    }
    const isHidden = hiddenSet.has(ev.id);
    if (isHidden) {
      hiddenCount += 1;
      if (!includeHidden) continue;
    }
    if (filter !== "all_visible" && ev.epistemicTier !== filter) continue;
    const isBookmarked = bookmarkedSet.has(ev.id);
    if (onlyBookmarked && !isBookmarked) continue;

    const correction = store.userOverrides.factCorrections[ev.id];
    const mappedEntities = Array.from(new Set(ev.involvedEntities.map(resolveName)));
    const mappedHolders = Array.from(new Set(ev.holders.map(resolveName)));

    if (query) {
      const hay = `${ev.title} ${correction?.correctedSummary || ev.summary} ${mappedEntities.join(" ")} ${ev.evidenceQuote}`.toLowerCase();
      if (!hay.includes(query)) continue;
    }

    visibleEvents.push({
      ...ev,
      involvedEntities: mappedEntities,
      holders: mappedHolders,
      isBookmarked,
      isHidden,
      userCorrection: correction
        ? { correctedSummary: correction.correctedSummary, note: correction.note }
        : undefined,
    });
  }

  // Merge characters respecting user alias merges AND revealedAtFloor <= viewFloor
  const mergedCharMap = new Map<string, ChronicleCharacterRecord>();
  for (const ch of store.characters) {
    if (ch.firstSeenFloor > viewFloor) continue;
    const canonical = resolveName(ch.canonicalName);
    const revealedAliases = ch.aliases.filter((a) => a.revealedAtFloor <= viewFloor);
    const revealedRoles = ch.publicRoles.filter((r) => r.revealedAtFloor <= viewFloor);
    const revealedTraits = ch.notableTraits.filter((t) => t.revealedAtFloor <= viewFloor);
    const revealedArc = ch.relationshipArc.filter(
      (r) => r.floor <= viewFloor && r.revealedAtFloor <= viewFloor
    );

    const existing = mergedCharMap.get(canonical);
    if (!existing) {
      const extraAlias =
        canonical !== ch.canonicalName
          ? [{ label: `已合并别名：${ch.canonicalName}`, revealedAtFloor: ch.firstSeenFloor, evidenceFloor: ch.firstSeenFloor }]
          : [];
      mergedCharMap.set(canonical, {
        ...ch,
        canonicalName: canonical,
        lastSeenFloor: Math.min(ch.lastSeenFloor, viewFloor),
        aliases: [...revealedAliases, ...extraAlias],
        publicRoles: revealedRoles,
        notableTraits: revealedTraits,
        relationshipArc: revealedArc,
        relatedEventIds: ch.relatedEventIds.filter((id) => visibleEvents.some((e) => e.id === id)),
      });
    } else {
      existing.firstSeenFloor = Math.min(existing.firstSeenFloor, ch.firstSeenFloor);
      existing.lastSeenFloor = Math.max(existing.lastSeenFloor, Math.min(ch.lastSeenFloor, viewFloor));
      if (ch.canonicalName !== canonical && !existing.aliases.some((a) => a.label.includes(ch.canonicalName))) {
        existing.aliases.push({
          label: `已合并别名：${ch.canonicalName}`,
          revealedAtFloor: ch.firstSeenFloor,
          evidenceFloor: ch.firstSeenFloor,
        });
      }
      for (const a of revealedAliases) {
        if (!existing.aliases.some((x) => x.label === a.label)) existing.aliases.push(a);
      }
      for (const r of revealedRoles) {
        if (!existing.publicRoles.some((x) => x.label === r.label)) existing.publicRoles.push(r);
      }
      for (const s of revealedArc) {
        if (!existing.relationshipArc.some((x) => x.id === s.id)) existing.relationshipArc.push(s);
      }
      existing.relationshipArc.sort((a, b) => a.floor - b.floor);
      existing.relatedEventIds = Array.from(
        new Set([
          ...existing.relatedEventIds,
          ...ch.relatedEventIds.filter((id) => visibleEvents.some((e) => e.id === id)),
        ])
      );
    }
  }

  const visibleEventIds = new Set(visibleEvents.map((e) => e.id));
  const promises = store.promises
    .filter((p) => p.madeAtFloor <= viewFloor && p.revealedAtFloor <= viewFloor)
    .map((p) => {
      // Do not leak future resolution status when scrubbing before resolvedAtFloor!
      if (p.resolvedAtFloor && p.resolvedAtFloor > viewFloor) {
        return {
          ...p,
          status: "open" as const,
          resolvedAtFloor: undefined,
          parties: Array.from(new Set(p.parties.map(resolveName))),
        };
      }
      return {
        ...p,
        parties: Array.from(new Set(p.parties.map(resolveName))),
      };
    });

  const causalLinks = store.causalLinks.filter(
    (c) =>
      c.revealedAtFloor <= viewFloor &&
      c.evidenceFloor <= viewFloor &&
      visibleEventIds.has(c.fromEventId) &&
      visibleEventIds.has(c.toEventId)
  );

  return {
    viewFloor,
    events: visibleEvents,
    characters: Array.from(mergedCharMap.values()).sort((a, b) => a.firstSeenFloor - b.firstSeenFloor),
    promises,
    causalLinks,
    hiddenCount,
    deferredFutureRevealCount,
  };
}

/** Non-destructive player-side Chronicle override helpers (NEVER touches production NdeV5State). */
export function mergeCharacterAliasOverride(
  store: WorldChronicleStore,
  sourceAliasName: string,
  targetCanonicalName: string
): WorldChronicleStore {
  const from = sourceAliasName.trim();
  const to = targetCanonicalName.trim();
  if (!from || !to || from === to) return store;
  const next = clonePlain(store);
  next.userOverrides.mergedAliases[from] = to;
  return next;
}

export function correctChronicleEventOverride(
  store: WorldChronicleStore,
  eventId: string,
  correctedSummary: string,
  note: string
): WorldChronicleStore {
  const clean = correctedSummary.trim();
  if (!clean) return store;
  const next = clonePlain(store);
  next.userOverrides.factCorrections[eventId] = {
    correctedSummary: clean,
    note: note.trim() || "玩家手动勘误",
    updatedAt: Date.now(),
  };
  return next;
}

export function toggleHideChronicleEvent(
  store: WorldChronicleStore,
  eventId: string
): WorldChronicleStore {
  const next = clonePlain(store);
  const set = new Set(next.userOverrides.hiddenEventIds);
  if (set.has(eventId)) set.delete(eventId);
  else set.add(eventId);
  next.userOverrides.hiddenEventIds = Array.from(set);
  return next;
}

export function toggleBookmarkChronicleEvent(
  store: WorldChronicleStore,
  eventId: string
): WorldChronicleStore {
  const next = clonePlain(store);
  const set = new Set(next.userOverrides.bookmarkedEventIds);
  if (set.has(eventId)) set.delete(eventId);
  else set.add(eventId);
  next.userOverrides.bookmarkedEventIds = Array.from(set);
  return next;
}

/**
 * Storage Governance: deduplicates events/links and bounds audit log size so long RP saves
 * stay compact and separate from `FloorCheckpoint`.
 */
export function compactChronicleStore(store: WorldChronicleStore): WorldChronicleStore {
  const next = clonePlain(store);
  const seenEvents = new Set<string>();
  next.events = next.events.filter((ev) => {
    const key = `${ev.floor}::${ev.summary.trim()}`;
    if (seenEvents.has(key)) return false;
    seenEvents.add(key);
    return true;
  });
  const validEventIds = new Set(next.events.map((e) => e.id));
  const seenEdges = new Set<string>();
  next.causalLinks = next.causalLinks.filter((edge) => {
    if (!validEventIds.has(edge.fromEventId) || !validEventIds.has(edge.toEventId)) return false;
    const key = `${edge.fromEventId}->${edge.toEventId}`;
    if (seenEdges.has(key)) return false;
    seenEdges.add(key);
    return true;
  });
  next.curationLog = next.curationLog.slice(0, 20);
  return next;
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
 * Imports a real exported `NdeEvalSnapshotV1` JSON into a read-only `CuratorSourceBundle`
 * so users & reviewers can inspect real NDE saves inside World Chronicle v1 without modifying production files.
 */
export function importEvalSnapshotForCurator(raw: unknown): {
  ok: true;
  bundle: CuratorSourceBundle;
} | {
  ok: false;
  error: string;
} {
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

  // Reconstruct RawChatMessage array indexed by floor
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
      auditSecretMarkers: [
        ...(obj.state.macro.backstageVault ? [obj.state.macro.backstageVault.slice(0, 24)] : []),
        ...(obj.state.macro.seeds || []).map((s) => s.secret_truth).filter(Boolean),
      ],
    },
  };
}
