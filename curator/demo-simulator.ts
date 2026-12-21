/**
 * STRICTLY ISOLATED OFFLINE DEMO SIMULATOR (`origin: "offline_demo_mock"`).
 *
 * Hard Architectural Boundary:
 * 1) NOT part of deterministic L0 production projection (`chronicle.ts` / `offscreen.ts`).
 * 2) Every record emitted here is explicitly tagged `origin: "offline_demo_mock"`.
 * 3) ZERO keyword regexes, ZERO entity co-occurrence causal heuristics, ZERO mechanical day-step formulas.
 * 4) Passes through real `buildPlayerSafeChronicleInput`, `buildPlayerChroniclePrompt`,
 *    `applyChronicleCurationPatch`, and `commitOffscreenSimulationProposal`.
 * 5) When run at an earlier historical `jobAnchorFloor` against a store that already committed newer
 *    semantic progress, the live store is NEVER overwritten (`rejected_historical_watermark_regressed`),
 *    while an isolated `historicalPreviewStore` is returned separately for read-only inspection!
 */

import {
  applyChronicleCurationPatch,
  buildPlayerChroniclePrompt,
  ingestChronicleBaseline,
} from "./chronicle";
import {
  buildChronicleStateInputPayload,
  buildPlayerSafeChronicleInput,
  extractCuratorChatTurns,
} from "./isolation";
import {
  commitOffscreenSimulationProposal,
  runDeterministicOffscreenReadinessCheck,
} from "./offscreen";
import type {
  AsyncCommitValidation,
  BrainReunionCandidate,
  ChronicleCausalLink,
  ChronicleCurationPatch,
  ChroniclePromiseRecord,
  CuratorChatTurn,
  CuratorSourceBundle,
  OffscreenAttentionDecision,
  OffscreenEcologyStore,
  OffscreenEvolutionItem,
  OffscreenSimulationRun,
  WorldChronicleStore,
} from "./types";

function slugifyDemo(prefix: string, raw: string): string {
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}_${(h >>> 0).toString(36)}`;
}

function buildDemoMockPatch(
  source: CuratorSourceBundle,
  anchorFloor: number,
  safeInput: ReturnType<typeof buildPlayerSafeChronicleInput>
): ChronicleCurationPatch {
  const promises: ChroniclePromiseRecord[] = [];
  const causalLinks: ChronicleCausalLink[] = [];
  const eventAnnotations: NonNullable<ChronicleCurationPatch["eventAnnotations"]> = [];
  const factSupersessions: NonNullable<ChronicleCurationPatch["factSupersessions"]> = [];
  const characterUpdates: NonNullable<ChronicleCurationPatch["characterUpdates"]> = [];

  if (source.sourceOrigin === "builtin_demo" && source.scenarioId === "mist_harbor") {
    if (anchorFloor >= 6) {
      characterUpdates.push({
        canonicalName: "林砚",
        relationshipShifts: [
          {
            id: "DEMO_RN_MIST_LY_F6",
            floor: 6,
            revealedAtFloor: 6,
            summary:
              "（离线演示示例）初次登门修表时言语克制、保持礼貌距离，只在提及旧船号时略顿一瞬。",
            status: anchorFloor >= 24 ? "superseded" : "active",
            supersededAtFloor: anchorFloor >= 24 ? 24 : undefined,
            origin: "offline_demo_mock",
          },
        ],
      });
    }

    if (anchorFloor >= 10) {
      eventAnnotations.push({
        targetEventId: "EV_F10_1",
        epistemicTier: "pc_known",
        holders: ["陈屿"],
        annotatedAtFloor: 10,
        origin: "offline_demo_mock",
      });
      characterUpdates.push({
        canonicalName: "周叙",
        relationshipShifts: [
          {
            id: "DEMO_RN_MIST_ZX_F10",
            floor: 10,
            revealedAtFloor: 10,
            summary: "（离线演示示例）在雨巷中托付带口信给城南药铺，显露出谨慎试探中的托付意愿。",
            status: "active",
            origin: "offline_demo_mock",
          },
        ],
      });
      const resolvedAt22 = anchorFloor >= 22;
      promises.push({
        id: "DEMO_PRM_MIST_F10",
        title: "城南济生药铺口信与七日老茶楼交割之约",
        parties: ["陈屿", "周叙"],
        madeAtFloor: 10,
        revealedAtFloor: 10,
        observedUpToFloor: anchorFloor,
        status: resolvedAt22 ? "ambiguous" : "open",
        resolvedAtFloor: resolvedAt22 ? 22 : undefined,
        resolvedSummary: resolvedAt22
          ? "陈屿已按约送达口信，但 F22 稽查队贴出清账告示，周叙未现身老茶楼，仅留船形白纸。"
          : undefined,
        summary: "替周叙向城南济生药铺带口信“账期宽限三日”，并约定七日后在老茶楼核对旧盐票抄本。",
        evidenceQuote: "周叙把折叠的药方角塞进陈屿掌心：“劳烦只说‘账期宽限三日’，别提我的名字。”",
        epistemicTier: "pc_known",
        origin: "offline_demo_mock",
      });
    }

    if (anchorFloor >= 12) {
      eventAnnotations.push({
        targetEventId: "EV_F12_CUTAWAY",
        epistemicTier: "reader_observed",
        holders: [],
        annotatedAtFloor: 12,
        origin: "offline_demo_mock",
      });
    }

    if (anchorFloor >= 14) {
      eventAnnotations.push({
        targetEventId: "EV_F14_1",
        epistemicTier: "npc_belief",
        holders: ["顾明微"],
        annotatedAtFloor: 14,
        origin: "offline_demo_mock",
      });
      characterUpdates.push({
        canonicalName: "顾明微",
        relationshipShifts: [
          {
            id: "DEMO_RN_MIST_GMW_F14",
            floor: 14,
            revealedAtFloor: 14,
            summary: "（离线演示示例）报馆采访中误将陈屿疑作盐务署暗访人员，言辞带戒备。",
            status: anchorFloor >= 18 ? "superseded" : "active",
            supersededAtFloor: anchorFloor >= 18 ? 18 : undefined,
            origin: "offline_demo_mock",
          },
        ],
      });
    }

    if (anchorFloor >= 18) {
      eventAnnotations.push({
        targetEventId: "EV_F18_1",
        epistemicTier: "pc_known",
        holders: ["陈屿"],
        annotatedAtFloor: 18,
        origin: "offline_demo_mock",
      });
      characterUpdates.push({
        canonicalName: "顾明微",
        relationshipShifts: [
          {
            id: "DEMO_RN_MIST_GMW_F18",
            floor: 18,
            revealedAtFloor: 18,
            summary: "（离线演示示例）亲眼见到药铺结账后收起误解，改口递出报馆联系方式。",
            status: "active",
            origin: "offline_demo_mock",
          },
        ],
      });
      factSupersessions.push({
        targetEventId: "EV_F14_1",
        supersededById: "EV_F18_1",
        supersededAtFloor: 18,
        correctionNote: "（离线演示示例）已被 F18 药铺结清药费并由顾明微亲见一事部分澄清。",
      });
    }

    if (anchorFloor >= 22) {
      eventAnnotations.push({
        targetEventId: "EV_F22_1",
        epistemicTier: "pc_known",
        holders: ["陈屿"],
        annotatedAtFloor: 22,
        origin: "offline_demo_mock",
      });
    }

    if (anchorFloor >= 24) {
      eventAnnotations.push({
        targetEventId: "EV_F24_1",
        epistemicTier: "pc_known",
        holders: ["陈屿"],
        annotatedAtFloor: 24,
        origin: "offline_demo_mock",
      });
      characterUpdates.push({
        canonicalName: "林砚",
        aliases: [
          {
            label: "沈砚",
            revealedAtFloor: 24,
            evidenceFloor: 24,
            origin: "offline_demo_mock",
          },
        ],
        publicRoles: [
          {
            label: "三年前沉船案司仪（F24 亲口坦白）",
            revealedAtFloor: 24,
            evidenceFloor: 24,
            origin: "offline_demo_mock",
          },
        ],
        relationshipShifts: [
          {
            id: "DEMO_RN_MIST_LY_F24",
            floor: 24,
            revealedAtFloor: 24,
            summary: "（离线演示示例）临别当面坦白本名沈砚，并托付半枚铜钥匙约定归港共算旧账。",
            status: "active",
            origin: "offline_demo_mock",
          },
        ],
        presenceUpdate:
          anchorFloor >= 26
            ? {
                status: "explicitly_offscreen",
                observedAtFloor: 26,
                evidenceNote: "F26 陈屿乘客轮驶离雾港，与留在雾港修钟铺的沈砚明确分处两地。",
                origin: "offline_demo_mock",
              }
            : {
                status: "explicitly_onstage",
                observedAtFloor: 24,
                evidenceNote: "F24 临行前夜两人在修钟铺柜台当面道别。",
                origin: "offline_demo_mock",
              },
      });
      promises.push({
        id: "DEMO_PRM_MIST_F24",
        title: "保管半枚铜钥匙并归港共算旧账",
        parties: ["陈屿", "林砚"],
        madeAtFloor: 24,
        revealedAtFloor: 24,
        observedUpToFloor: anchorFloor,
        status: "open",
        summary: "林砚（沈砚）将刻着渡轮编号的半枚铜钥匙交予陈屿带离雾港，约定北上归来后共算三年前旧账。",
        evidenceQuote: "林砚把冰凉的半枚铜钥匙推过柜台：“我本名沈砚。这把钥匙你带在身上，比留在雾港稳妥。”",
        epistemicTier: "pc_known",
        origin: "offline_demo_mock",
      });
    }
  } else if (source.sourceOrigin === "builtin_demo" && source.scenarioId === "rainy_bookshop") {
    if (anchorFloor >= 4) {
      eventAnnotations.push({
        targetEventId: "BK_F4_1",
        epistemicTier: "pc_known",
        holders: ["林深"],
        annotatedAtFloor: 4,
        origin: "offline_demo_mock",
      });
      const fulfilledAt12 = anchorFloor >= 12;
      promises.push({
        id: "DEMO_PRM_BOOK_F4",
        title: "修补散页绝版诗集书脊并雨夜归还",
        parties: ["林深", "苏禾"],
        madeAtFloor: 4,
        revealedAtFloor: 4,
        observedUpToFloor: anchorFloor,
        status: fulfilledAt12 ? "fulfilled" : "open",
        resolvedAtFloor: fulfilledAt12 ? 12 : undefined,
        resolvedSummary: fulfilledAt12
          ? "林深于 F12 用棉线与浆糊修平书脊并如约归还，苏禾把阁楼备用钥匙放回明处。"
          : undefined,
        summary: "借走散页绝版诗集，答应下个雨夜前修补好书脊归还。",
        evidenceQuote: "苏禾把牛皮纸书袋折好递过来：“慢点修没关系，别用太硬的胶。”",
        epistemicTier: "pc_known",
        origin: "offline_demo_mock",
      });
    }
    if (anchorFloor >= 8) {
      eventAnnotations.push({
        targetEventId: "BK_F8_1",
        epistemicTier: "npc_belief",
        holders: ["苏禾"],
        annotatedAtFloor: 8,
        origin: "offline_demo_mock",
      });
    }
    if (anchorFloor >= 10) {
      eventAnnotations.push({
        targetEventId: "BK_F10_1",
        epistemicTier: "pc_known",
        holders: ["林深"],
        annotatedAtFloor: 10,
        origin: "offline_demo_mock",
      });
      characterUpdates.push({
        canonicalName: "陆青",
        presenceUpdate: {
          status: "explicitly_offscreen",
          observedAtFloor: 10,
          evidenceNote: "F10 陆青背帆布包明确道别，前往邻市档案馆修补地方志两周。",
          origin: "offline_demo_mock",
        },
        relationshipShifts: [
          {
            id: "DEMO_RN_BOOK_LQ_F10",
            floor: 10,
            revealedAtFloor: 10,
            summary: "（离线演示示例）临行前借出装帧工具盒，并约好回城带炭焙乌龙喝茶。",
            status: "active",
            origin: "offline_demo_mock",
          },
        ],
      });
      promises.push({
        id: "DEMO_PRM_BOOK_F10",
        title: "归还装帧工具盒与共饮炭焙乌龙之约",
        parties: ["林深", "陆青", "苏禾"],
        madeAtFloor: 10,
        revealedAtFloor: 10,
        observedUpToFloor: anchorFloor,
        status: "open",
        summary: "陆青赴邻市修补地方志两周，把装帧工具盒借给林深，约定回来后带新焙乌龙一起喝茶。",
        evidenceQuote: "陆青背起帆布包挥手：“等我把那几函破县志修完，带一罐炭焙茶回来。”",
        epistemicTier: "pc_known",
        origin: "offline_demo_mock",
      });
    }
    if (anchorFloor >= 12) {
      eventAnnotations.push({
        targetEventId: "BK_F12_1",
        epistemicTier: "pc_known",
        holders: ["林深"],
        annotatedAtFloor: 12,
        origin: "offline_demo_mock",
      });
      characterUpdates.push({
        canonicalName: "苏禾",
        relationshipShifts: [
          {
            id: "DEMO_RN_BOOK_SH_F12",
            floor: 12,
            revealedAtFloor: 12,
            summary: "（离线演示示例）接过修平的散页诗集后，把阁楼备用钥匙放回明处挂钩。",
            status: "active",
            origin: "offline_demo_mock",
          },
        ],
      });
    }
  }

  return {
    patchId: slugifyDemo("DEMO_PATCH", `${source.chatBindingKey}_${anchorFloor}_${Date.now()}`),
    origin: "offline_demo_mock",
    anchorFingerprint: safeInput.fingerprint,
    coveredUpToFloor: anchorFloor,
    eventAnnotations,
    characterUpdates,
    promises,
    causalLinks,
    factSupersessions,
  };
}

/**
 * Generates a fixture-scoped, strictly time-bounded (`<= anchorFloor`) offline demo mock patch.
 *
 * CRITICAL non-regression behavior:
 * - If `existingStore` has already committed semantic curation beyond `anchorFloor`
 *   (e.g., Rainy Bookshop curated at F12 then re-run at F6, or Mist Harbor curated at F26 then F12),
 *   `applyChronicleCurationPatch` rejects mutating the newer live store (`rejected_historical_watermark_regressed`),
 *   keeping `store` 100% intact, AND returns a separate read-only `historicalPreviewStore` for F`anchorFloor`!
 */
export function runOfflineDemoChronicleCuration(
  source: CuratorSourceBundle,
  existingStore: WorldChronicleStore,
  opts?: {
    jobAnchorFloor?: number;
    simulatedLiveTimeline?: {
      chatBindingKey: string;
      turns: CuratorChatTurn[];
      stateInputPayloadAtAnchor?: unknown;
    };
  }
): {
  store: WorldChronicleStore;
  /** Non-null ONLY when an older historical anchor was run against a newer store: isolated read-only preview at anchorFloor. */
  historicalPreviewStore: WorldChronicleStore | null;
  patch: ChronicleCurationPatch;
  validation: AsyncCommitValidation;
  promptPreview: { systemPrompt: string; userPrompt: string };
} {
  const allTurns = extractCuratorChatTurns(source.chat);
  const maxTurnFloor =
    allTurns.length > 0 ? allTurns[allTurns.length - 1].floor : existingStore.latestObservedFloor;
  const anchorFloor =
    typeof opts?.jobAnchorFloor === "number"
      ? Math.max(0, Math.min(opts.jobAnchorFloor, maxTurnFloor))
      : maxTurnFloor;

  const safeInput = buildPlayerSafeChronicleInput(source, { asOfFloor: anchorFloor });
  const promptPreview = buildPlayerChroniclePrompt(safeInput, existingStore);
  const patch = buildDemoMockPatch(source, anchorFloor, safeInput);

  const canonicalStatePayload = buildChronicleStateInputPayload(safeInput);
  const liveTimeline = opts?.simulatedLiveTimeline ?? {
    chatBindingKey: source.chatBindingKey,
    turns: allTurns,
    stateInputPayloadAtAnchor: canonicalStatePayload,
  };

  const committed = applyChronicleCurationPatch(existingStore, patch, liveTimeline);

  // If rejected solely because the live store is ahead (historical re-curation), build a strictly
  // isolated point-in-time preview store at `anchorFloor` WITHOUT touching the live store!
  let historicalPreviewStore: WorldChronicleStore | null = null;
  if (committed.validation.outcome === "rejected_historical_watermark_regressed") {
    const isolatedBaseline = ingestChronicleBaseline(source, { maxFloor: anchorFloor });
    const isolatedCommit = applyChronicleCurationPatch(isolatedBaseline.store, patch, {
      chatBindingKey: source.chatBindingKey,
      turns: safeInput.turns,
      stateInputPayloadAtAnchor: canonicalStatePayload,
    });
    if (isolatedCommit.validation.ok) {
      historicalPreviewStore = isolatedCommit.store;
    }
  }

  return {
    store: committed.store,
    historicalPreviewStore,
    patch,
    validation: committed.validation,
    promptPreview,
  };
}

/**
 * Generates an explicitly tagged (`origin: "offline_demo_mock"`) scripted Track B showcase run
 * ONLY for built-in demo scenarios with `demoOffscreenActors`.
 * For real imported snapshots, delegates directly to `runDeterministicOffscreenReadinessCheck`.
 */
export function runOfflineDemoOffscreenPreview(
  source: CuratorSourceBundle,
  existingStore: OffscreenEcologyStore,
  opts?: { elapsedTimeLabel?: string; presetKey?: "short_gap" | "deadline_near" | "long_reunion" }
): {
  store: OffscreenEcologyStore;
  run: OffscreenSimulationRun;
} {
  const presetKey = opts?.presetKey ?? "short_gap";
  const elapsedTimeLabel =
    opts?.elapsedTimeLabel ||
    (presetKey === "short_gap"
      ? "短暂离别（演示档：保留入口）"
      : presetKey === "deadline_near"
        ? "期限迫近（演示档：含客观窗口代价）"
        : "长程重逢（演示档：人物各自转向）");

  if (source.sourceOrigin !== "builtin_demo" || existingStore.demoActors.length === 0) {
    return runDeterministicOffscreenReadinessCheck(source, existingStore, elapsedTimeLabel);
  }

  const runId = slugifyDemo("DEMO_OFF", `${source.scenarioId}_${presetKey}_${Date.now()}`);
  const attentionPlan: OffscreenAttentionDecision[] = [];
  const evolutions: OffscreenEvolutionItem[] = [];
  const reunionCandidates: BrainReunionCandidate[] = [];

  if (source.scenarioId === "mist_harbor") {
    const isDeadlinePassed = presetKey === "deadline_near" || presetKey === "long_reunion";

    attentionPlan.push(
      {
        actorId: "ACT_ZHOUXU",
        actorName: "周叙",
        action: "simulate",
        rationale: "（离线演示示例）存在老茶楼未赴之约，且身处盐运清账窗口核心。",
        origin: "offline_demo_mock",
      },
      {
        actorId: "ACT_LINYAN",
        actorName: "林砚（沈砚）",
        action: "simulate",
        rationale: "（离线演示示例）托付半枚铜钥匙并约定归港共算旧账，具高未竟牵连。",
        origin: "offline_demo_mock",
      },
      {
        actorId: "ACT_GUMINGWEI",
        actorName: "顾明微",
        action: "light_check",
        rationale: "（离线演示示例）按记者独立节奏追查旧档案，只需轻量位移推演。",
        origin: "offline_demo_mock",
      },
      {
        actorId: "ACT_TEAGRANNY",
        actorName: "茶摊阿婆",
        action: "quiet_skip",
        rationale: "（离线演示示例）与主线无未竟纠葛，主动安静略过，不编造流水账。",
        origin: "offline_demo_mock",
      }
    );

    evolutions.push({
      id: slugifyDemo("DEMO_EV_ZX", runId),
      runId,
      actorIds: ["ACT_ZHOUXU"],
      actorNames: ["周叙"],
      title: isDeadlinePassed
        ? "【演示示例】周叙 · 清账窗口关闭后的被动转移（错过窗口的真实代价）"
        : "【演示示例】周叙 · 清账前夜的藏匿准备（保留参与入口）",
      elapsedTimeLabel,
      derivedFrom: {
        goals: ["保住城南病母安稳", "在清账前保住手抄旧盐票底账"],
        resources: ["手抄旧盐票副本", "城南药铺传话渠道"],
        information: ["稽查队贴出清账告示", "不知陈屿何时返港"],
        elapsedTime: elapsedTimeLabel,
      },
      offscreenChange: isDeadlinePassed
        ? "（此条为离线演示脚本，非真实模型或天数公式产出）稽查处封账期过，周叙为保城南病母被迫辞去码头账房差事并烧毁外页明细，只将最关键的三页折角托药铺掌柜转存，本人迁往西岸修船棚避风。"
        : "（此条为离线演示脚本，非真实模型或天数公式产出）周叙趁夜把旧盐票副本抄成两份，仍守在码头旧货栈一带观望风声，把给陈屿的接头暗号留在城南药铺柜台后。",
      participationPolicy: isDeadlinePassed ? "irreversible_cost" : "preserve_entry",
      futurePlayerEntryHook: isDeadlinePassed
        ? "原茶楼交割窗口已错过，但陈屿返港后仍可通过城南药铺找到转移后的周叙，在更紧张的新局势下决定是否兜底。"
        : "陈屿若赶在封账前返港，可直接前往城南药铺接头，参与周叙的藏账与避险抉择。",
      discoverableCues: isDeadlinePassed
        ? ["码头旧账房换了陌生面孔", "城南药铺柜台多出一张折成船形的旧处方角"]
        : ["码头货栈外墙新贴了催交旧票的红纸", "药铺掌柜认得陈屿，眼神略有欲言又止"],
      epistemicTier: "backstage_unrevealed",
      promotedToChronicle: false,
      origin: "offline_demo_mock",
    });

    evolutions.push({
      id: slugifyDemo("DEMO_EV_LY", runId),
      runId,
      actorIds: ["ACT_LINYAN"],
      actorNames: ["林砚（沈砚）"],
      title: "【演示示例】林砚（沈砚） · 借修表收集旧船工口风（保留参与入口）",
      elapsedTimeLabel,
      derivedFrom: {
        goals: ["暗中核实三年前渡轮值班表", "等待陈屿归港共算旧账"],
        resources: ["修钟铺掩护身份", "老船工口风"],
        information: ["陈屿带走了半枚铜钥匙"],
        elapsedTime: elapsedTimeLabel,
      },
      offscreenChange:
        "（此条为离线演示脚本，非真实模型产出）沈砚未独自贸然闯入灯塔旧库，而是借替退休老船工修怀表核出了当年值班轮换的缺口，把半张手绘草图压在停摆黄铜挂钟底壳内，静候归期。",
      participationPolicy: "preserve_entry",
      futurePlayerEntryHook: "陈屿重返修钟铺时，两人可首次拼合半枚铜钥匙与值班表缺口，共同决定下一步调查方式。",
      discoverableCues: ["修钟铺工作台上多出一只老式航海怀表壳", "沈砚眼下青影更重，却已替陈屿留好了热茶"],
      epistemicTier: "backstage_unrevealed",
      promotedToChronicle: false,
      origin: "offline_demo_mock",
    });

    evolutions.push({
      id: slugifyDemo("DEMO_EV_GMW", runId),
      runId,
      actorIds: ["ACT_GUMINGWEI"],
      actorNames: ["顾明微"],
      title: "【演示示例】顾明微 · 报馆专栏风声与档案调阅（可自然发现的变化）",
      elapsedTimeLabel,
      derivedFrom: {
        goals: ["写出经得起对质的沉船赔款深度报道"],
        resources: ["《海风晚报》版面", "市政档案馆借阅证"],
        information: ["已确认陈屿并非盐务署差役"],
        elapsedTime: elapsedTimeLabel,
      },
      offscreenChange:
        "（此条为离线演示脚本，非真实模型产出）顾明微按自己的记者节奏发出了两篇克制但锋利的旧港赔款追问短评，引来港务署来电施压，反而坚定了她继续深挖的念头。",
      participationPolicy: "discoverable_shift",
      futurePlayerEntryHook: "陈屿在街头报亭即可自然读到她的署名短评，选择是否主动上门交换线索。",
      discoverableCues: ["报亭头版折角刊有顾明微署名的旧港短评"],
      epistemicTier: "backstage_unrevealed",
      promotedToChronicle: false,
      origin: "offline_demo_mock",
    });

    reunionCandidates.push(
      {
        id: slugifyDemo("DEMO_RC_ZX", runId),
        evolutionId: evolutions[0].id,
        targetFocus: "周叙 · 城南药铺与旧盐票余波",
        naturalTriggerCondition: "玩家返港后经过城南济生药铺或打听码头旧账房消息时",
        spoilerSafeSurfaceCue: "药铺掌柜听见陈屿声音后微微一怔，从药斗底层摸出一张折成船形的旧纸角。",
        backstageContextForBrain: evolutions[0].offscreenChange,
        reviewStatus: "quarantined_draft",
        origin: "offline_demo_mock",
      },
      {
        id: slugifyDemo("DEMO_RC_LY", runId),
        evolutionId: evolutions[1].id,
        targetFocus: "林砚（沈砚） · 修钟铺重逢拼图",
        naturalTriggerCondition: "玩家推开老巷修钟铺木门或提起半枚铜钥匙时",
        spoilerSafeSurfaceCue: "柜台后的黄铜挂钟表盘擦得极亮，工作台边新放着一只刻有旧港船号的怀表外壳。",
        backstageContextForBrain: evolutions[1].offscreenChange,
        reviewStatus: "quarantined_draft",
        origin: "offline_demo_mock",
      }
    );
  } else if (source.scenarioId === "rainy_bookshop") {
    attentionPlan.push(
      {
        actorId: "ACT_LUQING",
        actorName: "陆青",
        action: "light_check",
        rationale: "（离线演示示例）慢热日常故事：按温和生活节奏推进，绝不人为制造外部危机。",
        origin: "offline_demo_mock",
      },
      {
        actorId: "ACT_DELIVERY",
        actorName: "送信邮差",
        action: "quiet_skip",
        rationale: "（离线演示示例）背景路人，安静略过。",
        origin: "offline_demo_mock",
      }
    );

    evolutions.push({
      id: slugifyDemo("DEMO_EV_LQ", runId),
      runId,
      actorIds: ["ACT_LUQING"],
      actorNames: ["陆青"],
      title: "【演示示例】陆青 · 邻市修完地方志并寻得旧散册（可自然发现的变化）",
      elapsedTimeLabel,
      derivedFrom: {
        goals: ["按期修完清末地方志残卷", "顺路寻访老茶庄带回炭焙乌龙"],
        resources: ["修复室工作台与同行口碑"],
        information: ["与林深、苏禾有共饮新茶之约"],
        elapsedTime: elapsedTimeLabel,
      },
      offscreenChange:
        "（此条为离线演示脚本，非真实模型产出）陆青在邻市踏实补完了残卷书页，临走前在旧书摊意外淘到一本能与雨夜书店阁楼孤本凑成上下册的散刊，连同半斤炭焙乌龙一并塞进了帆布包。",
      participationPolicy: "discoverable_shift",
      futurePlayerEntryHook: "陆青返城推门而入时，正好顺理成章兑现喝茶之约，也给林深与苏禾留出一起整理阁楼旧刊的温和日常。",
      discoverableCues: ["邮局先寄来一张盖着邻市邮戳的明信片，背面写着归期与茶叶烘培火候"],
      epistemicTier: "backstage_unrevealed",
      promotedToChronicle: false,
      origin: "offline_demo_mock",
    });

    reunionCandidates.push({
      id: slugifyDemo("DEMO_RC_LQ", runId),
      evolutionId: evolutions[0].id,
      targetFocus: "陆青 · 归来喝茶与旧刊下册",
      naturalTriggerCondition: "雨夜书店收信或晚秋周末闲坐喝茶时",
      spoilerSafeSurfaceCue: "吧台角压着一张邻市明信片，笔迹潦草地写着“炭焙已封罐，周日傍晚带去蹭灯”。",
      backstageContextForBrain: evolutions[0].offscreenChange,
      reviewStatus: "quarantined_draft",
      origin: "offline_demo_mock",
    });
  }

  return commitOffscreenSimulationProposal(source, existingStore, {
    runId,
    elapsedTimeLabel,
    runMode: "offline_demo_mock",
    attentionPlan,
    evolutions,
    reunionCandidates,
  });
}
