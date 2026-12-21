import { clonePlain } from "../nde-v5/state";
import { buildBackstageOffscreenInput, computeProductionStateDigest } from "./isolation";
import type {
  BackstageOffscreenInput,
  BrainReunionCandidate,
  CuratorSourceBundle,
  OffscreenActorDossier,
  OffscreenAttentionDecision,
  OffscreenEcologyStore,
  OffscreenEvolutionItem,
  OffscreenSimulationRun,
  ParticipationPolicy,
  ProductionIsolationReceipt,
} from "./types";

function mintId(prefix: string, seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}_${(h >>> 0).toString(36)}`;
}

/**
 * Attention Allocation Engine for Track B (Offscreen Ecology):
 * Decides WHICH offscreen NPCs/situations deserve evolution during a period of elapsed in-world time,
 * without freezing everything mechanically and without generating mundane filler for unrelated passerby.
 *
 * Principles:
 * - Unrelated background passersby with no active goals/stakes -> `quiet_skip`.
 * - Actors with active own goals + unresolved stakes or ticking world clocks -> `simulate` (capped to top 2~3 per run).
 * - Actors with independent life momentum but lower immediate tension -> `light_check` (subtle life shift only).
 */
export function evaluateOffscreenAttention(
  actors: OffscreenActorDossier[],
  elapsedDays: number,
  activeClocks: BackstageOffscreenInput["activeClocks"],
  maxPrimarySimulations = 2
): OffscreenAttentionDecision[] {
  const clockById = new Map(activeClocks.map((c) => [c.id, c]));
  const elapsedFactor = Math.min(3, Math.max(0.5, elapsedDays / 3));

  const scored: OffscreenAttentionDecision[] = actors.map((actor) => {
    const hasUnresolvedStake = actor.unresolvedStakesWithPc.length > 0;
    const linkedClock = actor.linkedClockId ? clockById.get(actor.linkedClockId) : undefined;
    const hasActiveClock = Boolean(
      linkedClock && (linkedClock.status === "ticking" || linkedClock.status === "ready")
    );
    const autonomyAgencyFactor =
      (actor.ownGoals.length > 0 ? 2 : 0) + (actor.resources.length > 0 ? 1 : 0);

    if (actor.playerRelevance === "background_passerby" && !hasUnresolvedStake && !hasActiveClock) {
      return {
        actorId: actor.id,
        actorName: actor.name,
        action: "quiet_skip" as const,
        priorityScore: 0,
        rationale: "仅为过场熟人且无未竟纠葛或关联态势时钟，安静略过，避免编造无关流水账。",
        signals: {
          hasUnresolvedStake,
          hasActiveClock,
          elapsedDaysFactor: Number(elapsedFactor.toFixed(2)),
          autonomyAgencyFactor,
        },
      };
    }

    const baseScore =
      (actor.playerRelevance === "high_unresolved" ? 4 : 2) +
      (hasUnresolvedStake ? 3 : 0) +
      (hasActiveClock ? 3 : 0) +
      autonomyAgencyFactor +
      elapsedFactor;

    return {
      actorId: actor.id,
      actorName: actor.name,
      action: "light_check" as const,
      priorityScore: Number(baseScore.toFixed(2)),
      rationale: "",
      signals: {
        hasUnresolvedStake,
        hasActiveClock,
        elapsedDaysFactor: Number(elapsedFactor.toFixed(2)),
        autonomyAgencyFactor,
      },
    };
  });

  // Allocate primary simulation budget to highest-priority non-skipped actors
  const candidates = scored
    .filter((d) => d.action !== "quiet_skip")
    .sort((a, b) => b.priorityScore - a.priorityScore);

  let primaryUsed = 0;
  for (const dec of candidates) {
    if (primaryUsed < maxPrimarySimulations && dec.priorityScore >= 7) {
      dec.action = "simulate";
      primaryUsed += 1;
      dec.rationale = dec.signals.hasActiveClock
        ? `拥有明确自主目标、未竟牵连且关联活跃时钟，在流逝 ${elapsedDays} 天内必然继续行动。`
        : `存在未竟约定/矛盾与独立诉求，流逝 ${elapsedDays} 天后值得推演其自主选择与新处境。`;
    } else {
      dec.action = "light_check";
      dec.rationale = `保留其独立生活轨迹，但当前注意力配额优先给主矛盾，仅做轻量状态位移，不强行制造戏剧化转折。`;
    }
  }

  return scored;
}

/**
 * Builds the inspectable Track B (Backstage Offscreen Ecology) prompt.
 * Physically separate from Track A World Chronicle; enforces NPC autonomy + player participation entry rules.
 */
export function buildOffscreenEcologyPrompt(
  backstageInput: BackstageOffscreenInput,
  attentionPlan: OffscreenAttentionDecision[]
): {
  systemPrompt: string;
  userPrompt: string;
} {
  const systemPrompt = [
    "你是 NDE V5「幕后场外生态推演器（Track B · 隔离草稿）」。",
    "【隔离声明】你的输出仅落盘到隔离区（OffscreenEcologyStore），严禁直接写入生产 recentFacts、MacroBoard、@D0 或玩家侧世界绘卷。",
    "【推导原则】场外人物的变化必须严格从其自身目标、能力、掌握信息、信息盲区、资源、关系网与已流逝的故事时间自然推出，禁止为了制造悬念而让人物强行围绕玩家旋转。",
    "【参与入口与代价平衡】每项推演必须明确归类以下四种策略之一：",
    "1) preserve_entry（保留参与入口）：让人物按自身逻辑推进到关键节点/前夜，留出未来重逢时玩家介入、合作、误解澄清或正面交锋的入口，绝不替玩家在场外把高光对手戏演完。",
    "2) discoverable_shift（可自然发现的变化）：人物沿着自己的生活/处境发生真实改变，重逢时可通过衣着细节、口风、口碑或旧物自然察觉。",
    "3) irreversible_cost（错过窗口的真实代价）：若明确的客观期限已过或他人已做出不可逆抉择，如实结算代价，不机械冻结世界，但仍为重逢留出善后与新局。",
    "4) quiet_skip（安静略过）：对无未竟牵连的路人/无关线程明确留白，严禁编造流水账。",
  ].join("\n");

  const clockLines =
    backstageInput.activeClocks.length > 0
      ? backstageInput.activeClocks
          .map(
            (c) =>
              `- [${c.id}] ${c.title}（${c.progress}/${c.maxSteps} · ${c.status}）｜台面征兆：${c.onstageSign}｜幕后后果：${c.secretConsequence}`
          )
          .join("\n")
      : "（当前无活跃态势时钟）";

  const actorLines = backstageInput.actors
    .map((a) => {
      const dec = attentionPlan.find((d) => d.actorId === a.id);
      return [
        `### ${a.name}（离开于 F${a.departedAtFloor} · 最后已知位置：${a.lastKnownLocation} · 调度判定：${dec?.action || "light_check"}）`,
        `- 自身目标：${a.ownGoals.join("；") || "无"}`,
        `- 能力与资源：${[...a.capabilities, ...a.resources].join("；") || "常规"}`,
        `- 已知信息：${a.knownInfo.join("；") || "有限"}`,
        `- 信息盲区：${a.blindSpots.join("；") || "无明确标注"}`,
        `- 与主角未竟牵连：${a.unresolvedStakesWithPc.join("；") || "无（安静略过候选）"}`,
        `- 当前轨迹：${a.currentTrajectory}`,
      ].join("\n");
    })
    .join("\n\n");

  const userPrompt = [
    `【基准楼层与时间流逝】F${backstageInput.baseFloor}｜当前锚点：${backstageInput.inWorldTimeAnchor || "未标注"}｜本次场外流逝：${backstageInput.elapsedTimeLabel}（约 ${backstageInput.elapsedDays} 天）`,
    "",
    "【授权幕后暗库摘要（仅 Track B 可见）】",
    backstageInput.backstageVaultSummary || "（无额外幕后暗库）",
    "",
    "【关联态势时钟】",
    clockLines,
    "",
    "【场外人物档案与注意力分配】",
    actorLines,
    "",
    "请为非 quiet_skip 人物生成结构化场外演化草稿（含 participationPolicy、futurePlayerEntryHook、discoverableCues）以及最多 2 条隔离待审的 Brain 重逢提案。",
  ].join("\n");

  return { systemPrompt, userPrompt };
}

export function createInitialOffscreenStore(
  source: CuratorSourceBundle
): OffscreenEcologyStore {
  return {
    schemaVersion: "curator_offscreen_v1",
    chatBindingKey: source.chatBindingKey,
    actors: clonePlain(source.offscreenActors || []),
    runs: [],
    reunionCandidates: [],
  };
}

/**
 * Isolated Offline Offscreen Ecology Simulation Runner (0 LLM calls, 0 production state writes).
 * Proves mathematically via before/after SHA-style digest that `source.state` is untouched.
 */
export function runIsolatedOffscreenSimulation(
  source: CuratorSourceBundle,
  existingStore: OffscreenEcologyStore,
  params: {
    elapsedDays: number;
    elapsedTimeLabel: string;
  }
): {
  store: OffscreenEcologyStore;
  latestRun: OffscreenSimulationRun;
} {
  const productionStateDigestBefore = computeProductionStateDigest(source.state);
  const runId = mintId(
    "OFFRUN",
    `${source.chatBindingKey}:${params.elapsedDays}:${existingStore.runs.length + 1}`
  );

  // Build isolated read-only backstage input from deep-cloned state snapshot
  const readonlySourceClone: CuratorSourceBundle = {
    ...source,
    state: clonePlain(source.state),
    chat: clonePlain(source.chat),
  };

  const actors = existingStore.actors.length > 0
    ? clonePlain(existingStore.actors)
    : clonePlain(source.offscreenActors || []);

  const backstageInput = buildBackstageOffscreenInput(
    readonlySourceClone,
    actors,
    params.elapsedDays,
    params.elapsedTimeLabel
  );

  const attentionPlan = evaluateOffscreenAttention(
    backstageInput.actors,
    params.elapsedDays,
    backstageInput.activeClocks
  );

  const promptPreview = buildOffscreenEcologyPrompt(backstageInput, attentionPlan);
  const clockById = new Map(backstageInput.activeClocks.map((c) => [c.id, c]));

  const evolutions: OffscreenEvolutionItem[] = [];
  const newCandidates: BrainReunionCandidate[] = [];

  for (const actor of backstageInput.actors) {
    const dec = attentionPlan.find((d) => d.actorId === actor.id);
    if (!dec) continue;

    if (dec.action === "quiet_skip") {
      evolutions.push({
        id: mintId("EVOL", `${runId}:${actor.id}`),
        runId,
        actorIds: [actor.id],
        actorNames: [actor.name],
        title: `${actor.name}：维持安静留白`,
        elapsedTimeLabel: params.elapsedTimeLabel,
        derivedFrom: {
          goals: actor.ownGoals,
          resources: actor.resources,
          information: actor.knownInfo,
          elapsedTime: params.elapsedTimeLabel,
        },
        offscreenChange: `${actor.name}继续过着与当前主线无关的日常生计，未发生需要记录的剧变。`,
        participationPolicy: "quiet_skip",
        futurePlayerEntryHook: "无需预设重逢钩子；仅当玩家主动回到原地点闲逛时，仍可作为熟悉的市井底色自然出现。",
        discoverableCues: [],
        epistemicTier: "backstage_unrevealed",
        promotedToChronicle: false,
      });
      continue;
    }

    const linkedClock = actor.linkedClockId ? clockById.get(actor.linkedClockId) : undefined;
    const isDeadlineOverflow =
      Boolean(linkedClock) &&
      (linkedClock!.status === "ready" ||
        linkedClock!.progress + Math.floor(params.elapsedDays / 3) >= linkedClock!.maxSteps);

    let policy: ParticipationPolicy;
    let offscreenChange: string;
    let entryHook: string;
    let cues: string[];

    if (dec.action === "simulate" && isDeadlineOverflow && params.elapsedDays >= 6) {
      policy = "irreversible_cost";
      offscreenChange =
        `${params.elapsedTimeLabel}过去，因「${linkedClock!.title}」窗口届满，${actor.name}在「${actor.blindSpots[0] || "未等到回音"}」的处境下被迫先自行止损：` +
        `动用了手头有限资源（${actor.resources[0] || "旧日人脉"}）改走备选退路，原本最稳妥的旧渠道已关闭。`;
      entryHook =
        `旧窗口已不可逆地错过，但${actor.name}尚未彻底撤离——重逢时不再是“等玩家来救急”，而是面对善后残局、解释失约与决定是否改换合作方式的新局面。`;
      cues = [
        `${actor.lastKnownLocation}原本的联络记号已经撤下，只留下一笔匆忙结清的旧账。`,
        `若再遇${actor.name}，其措辞会明显转向审慎防备，不再轻易交付核心筹码。`,
      ];
    } else if (dec.action === "simulate") {
      policy = "preserve_entry";
      offscreenChange =
        `在未依赖主角的 ${params.elapsedTimeLabel} 里，${actor.name}按自身目标（${actor.ownGoals[0] || actor.currentTrajectory}）` +
        `凭借「${actor.capabilities[0] || "固有手段"}」自行推进了外围准备，现已摸到关键门槛，但因「${actor.blindSpots[0] || "缺关键拼图"}」仍卡在最后一步之前。`;
      entryHook =
        `推进停在决策与交锋前夜：未来重逢时，玩家可直接补上信息缺口、提出不同条件，或与${actor.name}围绕各自目标产生真实博弈，不会出现“精彩冲突已在场外自动演完”的落空感。`;
      cues = [
        `旁人闲谈中偶尔提及${actor.name}近来频繁出入「${actor.lastKnownLocation}」附近打听动静。`,
        `重逢开场时，${actor.name}手里已多出自行查到的一半筹码，言行带着赶时间前的紧绷感。`,
      ];
    } else {
      policy = "discoverable_shift";
      offscreenChange =
        `${params.elapsedTimeLabel}间，${actor.name}沿着自己的生活节奏推进了「${actor.ownGoals[0] || actor.currentTrajectory}」，` +
        `处境与心气都有了细微而真实的位移，但并未强行把生活重心绑在主角身上。`;
      entryHook =
        `下次自然碰面时，可作为“故人亦有自己的人生”的鲜活切口——无需强行派发任务，玩家顺口一问即可聊出对方这段日子的变化。`;
      cues = [
        `${actor.name}手边换了新物件或改了旧习惯，熟人一眼就能看出这阵子并不清闲。`,
      ];
    }

    const evolId = mintId("EVOL", `${runId}:${actor.id}`);
    evolutions.push({
      id: evolId,
      runId,
      actorIds: [actor.id],
      actorNames: [actor.name],
      title: `${actor.name} · ${policy === "irreversible_cost" ? "窗口届满后的自主止损" : policy === "preserve_entry" ? "独立推进至关键前夜" : "独立生活的悄然位移"}`,
      elapsedTimeLabel: params.elapsedTimeLabel,
      derivedFrom: {
        goals: actor.ownGoals,
        resources: actor.resources,
        information: actor.knownInfo,
        elapsedTime: params.elapsedTimeLabel,
      },
      offscreenChange,
      participationPolicy: policy,
      futurePlayerEntryHook: entryHook,
      discoverableCues: cues,
      epistemicTier: "backstage_unrevealed",
      promotedToChronicle: false,
    });

    if (dec.action === "simulate" && newCandidates.length < 2) {
      newCandidates.push({
        id: mintId("REU", `${evolId}:brain`),
        evolutionId: evolId,
        targetFocus: `${actor.name}（${actor.lastKnownLocation}）`,
        naturalTriggerCondition: `当玩家返回「${actor.lastKnownLocation}」、打听${actor.name}消息，或故事进入可自然重逢/收信的场景窗口时。`,
        spoilerSafeSurfaceCue: cues[0] || `${actor.name}近来行踪与神态已有明显变化。`,
        backstageContextForBrain: `${offscreenChange}｜保留入口：${entryHook}`,
        reviewStatus: "quarantined_draft",
      });
    }
  }

  // Verify mathematical zero-mutation against live production state object
  const productionStateDigestAfter = computeProductionStateDigest(source.state);
  const isolationReceipt: ProductionIsolationReceipt = {
    runId,
    checkedAt: Date.now(),
    productionStateDigestBefore,
    productionStateDigestAfter,
    productionStateMutated: productionStateDigestBefore !== productionStateDigestAfter,
    writtenProductionFields: [],
  };

  const latestRun: OffscreenSimulationRun = {
    runId,
    timestamp: Date.now(),
    baseFloor: backstageInput.baseFloor,
    elapsedDays: params.elapsedDays,
    elapsedTimeLabel: params.elapsedTimeLabel,
    attentionPlan,
    evolutions,
    reunionCandidates: newCandidates,
    isolationReceipt,
    promptPreview,
  };

  const nextStore = clonePlain(existingStore);
  nextStore.actors = actors;
  nextStore.runs = [latestRun, ...nextStore.runs].slice(0, 10);
  nextStore.reunionCandidates = [
    ...newCandidates,
    ...nextStore.reunionCandidates.filter(
      (old) => !newCandidates.some((n) => n.targetFocus === old.targetFocus)
    ),
  ].slice(0, 12);

  return { store: nextStore, latestRun };
}

export function updateReunionCandidateStatus(
  store: OffscreenEcologyStore,
  candidateId: string,
  status: BrainReunionCandidate["reviewStatus"]
): OffscreenEcologyStore {
  const next = clonePlain(store);
  const target = next.reunionCandidates.find((c) => c.id === candidateId);
  if (target) target.reviewStatus = status;
  for (const run of next.runs) {
    const rTarget = run.reunionCandidates.find((c) => c.id === candidateId);
    if (rTarget) rTarget.reviewStatus = status;
  }
  return next;
}
