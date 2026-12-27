import type {
  BrainUpdatePayload, FunnelClosedRecord, FunnelLayer, FunnelMode, LedgerFactRecord,
  NarrativeFunnelState, NarrativeProfile, NdeV5State, PlayerStance, SparkItem, SyncCheckResult,
} from "./types";
import type { SyncStageMode as DirectedStageMode } from "../nde-v5/types";
import { applyDirectedSyncStep, sanitizeDirectedState } from "../nde-v5/directed";
import { sanitizeHardLedgers } from "./a02";
import { resolveClockKind } from "./ledger";
import * as playerFocus from "./focus";
import {
  V532_SCHEMA_REVISION, V533_SCHEMA_REVISION, createDefaultFunnelState, sanitizeFunnelLayer,
  type TailConditionalOperatorLens, type AdvanceFunnelSyncOutcome, type ReconcileFunnelEvidence,
} from "../nde-v5/funnel";
export {
  V532_SCHEMA_REVISION, V533_SCHEMA_REVISION, createDefaultFunnelState, sanitizeFunnelLayer,
  applyTracePayoffs, doesFocusMatch, isSparkBoundToFocus,
} from "../nde-v5/funnel";

const VALID_FUNNEL_MODES = new Set<FunnelMode>(["spread", "candidate", "converged", "directed"]);
const LAYER_ORDER: Record<FunnelLayer, number> = {
  L1: 1,
  L2: 2,
  L3: 3,
};

export function sanitizeFunnelState(raw: unknown): NarrativeFunnelState {
  const def = createDefaultFunnelState();
  if (!raw || typeof raw !== "object") return def;
  const obj = raw as Record<string, unknown>;
  const rawMode = typeof obj.mode === "string" ? (obj.mode.trim().toLowerCase() as FunnelMode) : "spread";
  let mode: FunnelMode = VALID_FUNNEL_MODES.has(rawMode) ? rawMode : "spread";

  let candidate: NarrativeFunnelState["candidate"] = null;
  if (obj.candidate && typeof obj.candidate === "object") {
    const c = obj.candidate as Record<string, unknown>;
    const focus = typeof c.focus === "string" ? c.focus.trim() : "";
    if (focus) {
      candidate = {
        focus,
        ...playerFocus.restore(c),
        entities: Array.isArray(c.entities)
          ? c.entities.map((x) => String(x || "").trim()).filter(Boolean)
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
          ? c.evidenceExcerpts.map((x) => String(x || "").trim()).filter(Boolean)
          : [],
        sourceSparkIds: Array.isArray(c.sourceSparkIds)
          ? c.sourceSparkIds.map((x) => String(x || "").trim()).filter(Boolean)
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
    const focus = typeof cv.focus === "string" ? cv.focus.trim() : "";
    if (focus) {
      converged = {
        focus,
        ...playerFocus.restore(cv),
        entities: Array.isArray(cv.entities)
          ? cv.entities.map((x) => String(x || "").trim()).filter(Boolean)
          : [],
        enteredFloor:
          typeof cv.enteredFloor === "number" && Number.isFinite(cv.enteredFloor)
            ? Math.max(0, Math.round(cv.enteredFloor))
            : 0,
        lastActiveFloor:
          typeof cv.lastActiveFloor === "number" && Number.isFinite(cv.lastActiveFloor)
            ? Math.max(0, Math.round(cv.lastActiveFloor))
            : 0,
        landedL0Summary: typeof cv.landedL0Summary === "string" ? cv.landedL0Summary.trim() : "",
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
          const focus = typeof rec.focus === "string" ? rec.focus.trim() : "";
          const floor = typeof rec.floor === "number" && Number.isFinite(rec.floor) ? Math.max(0, Math.round(rec.floor)) : 0;
          const rawOut = typeof rec.outcome === "string" ? rec.outcome.trim() : "pivoted";
          const outcome: FunnelClosedRecord["outcome"] =
            rawOut === "paid_off" || rawOut === "aborted" ? rawOut : "pivoted";
          return { focus, floor, outcome, ...playerFocus.restoreRelease(it) };
        })
        .filter((it) => Boolean(it.focus))
        .slice(-8)
    : [];

  return { mode, candidate, converged, ...(directed ? { directed } : { directed: null }), recentClosedFocuses };
}

export function isSparkPrerequisiteMet(spark: SparkItem, allSparks: SparkItem[]): boolean {
  if (!spark || spark.status !== "available" || spark.blockedLeak || spark.stanceOnly) return false;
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
      if (target && (target.status !== "consumed" || target.stanceOnly)) {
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
      if (other.status !== "available" || other.blockedLeak || other.stanceOnly) continue;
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

export interface AdvanceFunnelSyncInput extends playerFocus.Turn {
  funnel?: NarrativeFunnelState;
  sceneShifted: boolean;
  nextStageMode: string;
  playerStance?: PlayerStance;
  directedStep?: SyncCheckResult["directed_step"];
  isManualOverride?: boolean;
}

// A player-authorised sequence owns the funnel until it ends or pauses.
// Other choices need a ticket from the very Sync that offered the input.
export function advanceFunnelOnSync(input: AdvanceFunnelSyncInput): AdvanceFunnelSyncOutcome {
  const cur = sanitizeFunnelState(input.funnel);

  // Case 0 (V5.3.3): Active player-confirmed Directed sequence owns the funnel.
  // Evaluated even on same-floor Continue (guarded by `lastTransitionFloor` idempotency inside applyDirectedSyncStep).
  if (cur.mode === "directed" && cur.directed?.status === "active") {
    const dirRes = applyDirectedSyncStep(cur, input.directedStep, {
      floorNow: input.floor,
      hasExplicitDirectorNote: input.hasExplicitDirectorNote,
      nextStageMode: input.nextStageMode as DirectedStageMode,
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

  return playerFocus.advance(cur, input);
}

export function reconcileFunnelOnBrainMerge(
  currentFunnel: NarrativeFunnelState | undefined,
  directive: BrainUpdatePayload["funnel_directive"],
  floor: number,
  isInit: boolean,
  _evidence?: ReconcileFunnelEvidence
): NarrativeFunnelState {
  const cur = sanitizeFunnelState(currentFunnel);
  const pushClosed = (rec: FunnelClosedRecord): FunnelClosedRecord[] => {
    const next = Array.isArray(cur.recentClosedFocuses) ? [...cur.recentClosedFocuses] : [];
    next.push(rec);
    return next.slice(-8);
  };

  if (isInit) return createDefaultFunnelState();
  if (cur.mode === "directed" && cur.directed?.status === "active") return cur;
  if (directive?.action === "spread" || directive?.action === "abort") {
    const lead = cur.mode === "converged" ? cur.converged : cur.mode === "candidate" ? cur.candidate : null;
    const keep = directive.action === "spread" && lead?.choice && lead.lastActiveFloor <= floor;
    return {
      mode: "spread",
      candidate: null,
      converged: null,
      directed: cur.directed ?? null,
      recentClosedFocuses: lead?.focus ? pushClosed({
        focus: lead.focus, floor,
        ...(keep && lead.choice ? { outcome: "pivoted", release: "spread",
          lastInputs: [...lead.choice.latest], lastActiveFloor: lead.lastActiveFloor }
          : { outcome: directive.action === "abort" ? "aborted" : "paid_off" }),
      }) : cur.recentClosedFocuses || [],
    };
  }

  // The legacy unengaged-box fallback applies only to old, unlinked saves.
  if (cur.mode === "converged" && cur.converged) {
    const cv = { ...cur.converged };
    if (cv.choice) return { ...cur, converged: { ...cv, engagedInCurrentBox: false } };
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

export interface TailConditionalOperatorOptions {
  isInit?: boolean;
  isRejected?: boolean;
  depthActive?: boolean;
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
  const latestClosedFocus = (funnel.recentClosedFocuses || []).filter(r => r.release !== "spread").at(-1);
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
        "如果玩家只是来认识这里的人，碰上谁正在认真做自己的事，就会有想和他一起试试、或另出主意的兴致？从开局实况里找个能马上参与、又容得下意外做法的相遇。已经有滋味就顺着它，不催添事。",
    });
    if (lenses.length < 2 && (activeHardLedgers.length > 0 || hasAdversarialProfile)) {
      lenses.push({
        id: "C04_MULTIPARTY_STAKES",
        title: "初局多方与世界玩点",
        prompt:
          "若眼下真有多方牵动，谁需要别人手里的一样东西，而对方为何不能轻易给？把这件事放进他们各自本来就会做的事里，看看玩家能遇上什么意想不到的机会。若并无相求或对立，照实写好初遇。",
      });
    }
    return lenses.slice(0, 2);
  }

  // 1. Converged Depth & Anti-Rewind Lens (highest priority whenever actively converged)
  if (options?.depthActive) {
    lenses.push({
      id: "A09_CONVERGE_DEPTH",
      title: "这次选择以后",
      prompt: "对照本人前后选择。对方实际接到了什么？若玩家不再领头，他会拿这份了解办什么自己的事，玩家还能怎样影响他？有意思就把做法和机会编进草稿。没有联系不续，合演不作授权。"
    });
  }

  if (lenses.length < 2 && (hasRecentPivot || options?.hasImprovSeeds)) {
    lenses.push({
      id: "C05_PIVOT_REFRAME",
      title: "转向承接与旧案重估",
      prompt:
        "这次变化是顺手插曲、改了办法，还是已经另有所往？回看受它牵动的人，消息传到谁、谁还照旧打算？若旧路确已走不通，依着各自的处境改办法或作罢，不靠巧合把玩家送回原路。没转向就接着演，别把一次回应定成长期偏好。",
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
        "确有博弈才细推。把自己放在对方的位置，凭什么答应、又能靠什么拒绝？他最有把握的一手会让谁不得不重算？若他抢了先，旁人还能凭什么应对，又有哪件事确实来不及了？有本事挣回的就能挣回。能痛快合作或互不相扰时，别硬设阻力。",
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
      detail: safe.converged.choice
        ? "本次对照 " + safe.converged.choice.origin.map(n => "F" + n).join("、") + " → " +
            safe.converged.choice.latest.map(n => "F" + n).join("、")
        : `聚焦「${safe.converged.focus}」（F${safe.converged.enteredFloor} 起${
        safe.converged.unengagedBoxes > 0
          ? ` · 连续 ${safe.converged.unengagedBoxes} 盒冷处理，达 2 盒自动无痛退回铺开`
          : " · 含低重力退路切口"
      }）`,
    };
  }
  if (safe.mode === "candidate" && safe.candidate) {
    if (safe.candidate.choice) {
      return { modeLabel: "留意玩家选择", detail: "从 " + safe.candidate.focus + " 接起，尚未认定长期兴趣" };
    }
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
